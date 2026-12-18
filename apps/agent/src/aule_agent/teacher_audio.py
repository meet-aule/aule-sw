"""Original voices for one accepted lesson. Keep speech in bounded memory only."""

import asyncio
import base64
import contextlib
from collections.abc import AsyncGenerator, Awaitable, Callable, Iterator

from livekit import rtc
from livekit.agents import llm, stt

from .moderation import Decision
from .safety import Gates

RATE = 16_000
MAX_BYTES = RATE * 2 * 10
BLOCK = RATE * 2 // 50  # 20 ms
MAX_WAIT = 8.0
type Pending = asyncio.Queue[tuple[float, bytes]]


def decode(audio: object) -> bytes:
    if not isinstance(audio, str) or not 0 < len(audio) <= ((MAX_BYTES + 2) // 3) * 4:
        raise ValueError("invalid voice")
    raw = base64.b64decode(audio, validate=True)
    if not 0 < len(raw) <= MAX_BYTES or len(raw) % 2 or encode(raw) != audio:
        raise ValueError("invalid voice")
    return raw


def encode(audio: bytes) -> str:
    return base64.b64encode(audio).decode("ascii")


def frames(audio: bytes) -> Iterator[rtc.AudioFrame]:
    for i in range(0, len(audio), BLOCK):
        data = audio[i : i + BLOCK]
        yield rtc.AudioFrame(data, RATE, 1, len(data) // 2)


async def _events(hearing: stt.STT, audio: bytes) -> AsyncGenerator[stt.SpeechEvent]:
    if not hearing.capabilities.streaming:
        yield await hearing.recognize(buffer=list(frames(audio)))
        return
    # A new stream for each phrase. Close the input and drain all final results,
    # including a manual recognizer's last turn. Never approve an interim alone.
    async with hearing.stream() as stream:
        for frame in frames(audio):
            stream.push_frame(frame)
        stream.end_input()
        async for event in stream:
            yield event


async def recognize(hearing: stt.STT, audio: bytes) -> str:
    words: list[str] = []
    interim = False
    # Leaving on a malformed final must close the stream synchronously.
    async with contextlib.aclosing(_events(hearing, audio)) as events:
        async for event in events:
            if event.type == stt.SpeechEventType.INTERIM_TRANSCRIPT:
                interim = True
            if event.type == stt.SpeechEventType.FINAL_TRANSCRIPT:
                if not event.alternatives or not isinstance(event.alternatives[0].text, str):
                    return ""
                text = event.alternatives[0].text.strip()
                if not text:
                    return ""
                words.append(text)
                interim = False
    return "" if interim else " ".join(words)


class VoiceLink:
    """Two independent directions. No playback or forwarding before approval."""

    def __init__(
        self,
        *,
        local: rtc.LocalParticipant,
        learner: rtc.RemoteParticipant,
        hearing: stt.STT,
        gates: Gates,
        context: Callable[[], llm.ChatContext],
        deliver: Callable[[str], Awaitable[bool]],
        connected: Callable[[], bool],
        present: Callable[[], None],
    ) -> None:
        self.local = local
        self.learner = learner
        self.hearing = hearing
        self.gates = gates
        self.context = context
        self.deliver = deliver
        self.connected = connected
        self.present = present
        self.failed: str | None = None
        self._tasks: list[asyncio.Task[None]] = []
        self._source: rtc.AudioSource | None = None
        self._stream: rtc.AudioStream | None = None
        self._publication: rtc.LocalTrackPublication | None = None
        self._held: bytearray | None = None
        self._incoming: Pending = asyncio.Queue(maxsize=1)
        self._outgoing: Pending = asyncio.Queue(maxsize=1)
        self._closed = False

    async def open(self) -> None:
        self._source = rtc.AudioSource(RATE, 1, queue_size_ms=100)
        track = rtc.LocalAudioTrack.create_audio_track("teacher", self._source)
        self._publication = await self.local.publish_track(track)
        self._stream = rtc.AudioStream.from_participant(
            participant=self.learner,
            track_source=rtc.TrackSource.SOURCE_MICROPHONE,
            sample_rate=RATE,
            num_channels=1,
            capacity=20,
            frame_size_ms=20,
        )

    def start(self) -> None:
        self._tasks = [
            asyncio.create_task(self._listen()),
            asyncio.create_task(self._relay(student=True)),
            asyncio.create_task(self._relay(student=False)),
        ]

    def _live(self) -> bool:
        return not self._closed and self.failed is None and self.connected()

    def _fail(self, reason: str = "unavailable") -> None:
        self.failed = self.failed or reason
        self._held = None
        if self._source is not None:
            self._source.clear_queue()

    async def _listen(self) -> None:
        assert self._stream is not None
        try:
            async for event in self._stream:
                if not self._live():
                    return
                if self._held is None:
                    continue
                data = event.frame.data
                if len(self._held) + data.nbytes > MAX_BYTES:
                    # Never judge the start of a sentence and play the remainder.
                    self._held = None
                    continue
                self._held.extend(data.cast("B"))
        except Exception:
            pass  # SDK/provider exceptions can carry speech.
        self._fail()

    def button(self, action: str) -> None:
        if not self._live():
            return
        if action == "start":
            self._held = bytearray()
            self.present()
            return
        raw, self._held = self._held, None
        if action == "end" and raw:
            self.present()
            self._enqueue(self._outgoing, bytes(raw))

    def receive(self, audio: object) -> None:
        if self._live():
            self._enqueue(self._incoming, decode(audio))

    def _enqueue(self, queue: Pending, audio: bytes) -> None:
        try:
            queue.put_nowait((asyncio.get_running_loop().time(), audio))
        except asyncio.QueueFull:
            self._fail()

    async def _phrase(self, student: bool, audio: bytes) -> None:
        # Keep the recognized words and message local to this one check. No
        # audio, text or chat message stays in a worker waiting for another turn.
        async with asyncio.timeout(MAX_WAIT):
            if not self.gates.complete:
                self._fail()
                return
            text = await recognize(self.hearing, audio)
            if not text or not self._live():
                return
            if student:
                message = llm.ChatMessage(role="user", content=[text])
                decision = await self.gates.heard(self.context(), message)
            else:
                decision = await self.gates.spoken(text)
            if not isinstance(decision, Decision):
                self._fail()
                return
            if not decision.allowed:
                self._fail(decision.reply or "unavailable")
                return
            if not self._live():
                return
            if student:
                if not await self.deliver(encode(audio)):
                    self._fail()
                return
            self.present()
        assert self._source is not None
        async with asyncio.timeout(len(audio) / (2 * RATE) + 1):
            for frame in frames(audio):
                if not self._live():
                    return
                await self._source.capture_frame(frame)

    async def _relay(self, *, student: bool) -> None:
        queue = self._outgoing if student else self._incoming
        try:
            while self._live():
                enqueued, audio = await queue.get()
                if asyncio.get_running_loop().time() - enqueued > MAX_WAIT:
                    self._fail()
                    return
                await self._phrase(student, audio)
                del audio
        except Exception:
            self._fail()

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._held = None
        for task in self._tasks:
            task.cancel()
        if self._source is not None:
            self._source.clear_queue()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()
        for queue in (self._incoming, self._outgoing):
            while not queue.empty():
                queue.get_nowait()
        for resource in (self._stream, self._source, self.hearing):
            if resource is not None:
                with contextlib.suppress(Exception):
                    async with asyncio.timeout(1):
                        await resource.aclose()
        if self._publication:
            with contextlib.suppress(Exception):
                async with asyncio.timeout(1):
                    await self.local.unpublish_track(self._publication.sid)
