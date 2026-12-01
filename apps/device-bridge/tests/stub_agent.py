"""A stand-in for the tutor in the room: what the bridge relies on of the agent
(apps/agent/src/aule_agent/worker.py), and nothing else.

It joins as an agent participant, says how turns are taken (``aule.turns``)
and its state (``lk.agent.state``), answers the turn RPCs, and when a turn
ends it says back what it heard, with its words on ``lk.transcription`` and a
visual on ``aule.visual``, as LiveKit Agents and the tutor do.
"""

import asyncio
import json

import numpy as np
from livekit import rtc

RATE = 16_000
HEARD_WORDS = "hola aule"
SAID_WORDS = "Muy bien. ¿Cuánto es dos más dos?"
VISUAL = {"kind": "exercise", "lines": ["2 + 2 = ?"]}


class StubAgent:
    def __init__(self, *, manual: bool = True) -> None:
        self.manual = manual
        self.room = rtc.Room()
        self.calls: list[str] = []
        self.heard = bytearray()
        self.holding = False
        self.speaking = False
        self.device_left = asyncio.Event()
        self.device_mic: str | None = None
        self.device_identity: str | None = None
        self._source = rtc.AudioSource(RATE, 1)
        self._voice: rtc.LocalTrackPublication | None = None
        self._tasks: set[asyncio.Task[None]] = set()
        self._cut = asyncio.Event()

    async def join(self, url: str, token: str) -> None:
        self.room.on("track_subscribed", self._subscribed)
        self.room.on("participant_disconnected", lambda _: self.device_left.set())
        await self.room.connect(url, token)
        track = rtc.LocalAudioTrack.create_audio_track("agent-voice", self._source)
        self._voice = await self.room.local_participant.publish_track(
            track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
        )
        attributes = {"lk.agent.state": "listening"}
        if self.manual:
            attributes["aule.turns"] = "manual"
        await self.room.local_participant.set_attributes(attributes)
        local = self.room.local_participant
        for method in ("start_turn", "end_turn", "cancel_turn"):
            local.register_rpc_method(method, self._rpc_handler(method))

    def _rpc_handler(self, method: str):
        async def handle(_: rtc.RpcInvocationData) -> str:
            self.calls.append(method)
            if method == "start_turn":
                self._cut.set()
                self._source.clear_queue()
                self.heard.clear()
                self.holding = True
            elif method == "cancel_turn":
                self.holding = False
            else:
                self.holding = False
                self._spawn(self._answer())
            return "ok"

        return handle

    def _subscribed(
        self,
        track: rtc.Track,
        publication: rtc.RemoteTrackPublication,
        participant: rtc.RemoteParticipant,
    ) -> None:
        if track.kind == rtc.TrackKind.KIND_AUDIO:
            self.device_mic = publication.sid
            self.device_identity = participant.identity
            self._spawn(self._listen(track))

    async def _listen(self, track: rtc.Track) -> None:
        async for event in rtc.AudioStream.from_track(
            track=track, sample_rate=RATE, num_channels=1
        ):
            if self.holding or not self.manual:
                self.heard += bytes(event.frame.data)

    async def _answer(self) -> None:
        await self.room.local_participant.set_attributes({"lk.agent.state": "thinking"})
        # As LiveKit Agents' room_io does: on the child's behalf, sent as them.
        writer = await self.room.local_participant.stream_text(
            topic="lk.transcription",
            sender_identity=self.device_identity,
            attributes={
                "lk.transcribed_track_id": self.device_mic or "",
                "lk.transcription_final": "true",
            },
        )
        await writer.write(HEARD_WORDS)
        await writer.aclose()
        await self.say(bytes(self.heard), SAID_WORDS)
        await self.room.local_participant.send_text(json.dumps(VISUAL), topic="aule.visual")

    async def say(self, pcm: bytes, words: str) -> None:
        """Says ``pcm`` (16 kHz) in real time, its words streamed along."""
        self._cut.clear()
        self.speaking = True
        local = self.room.local_participant
        await local.set_attributes({"lk.agent.state": "speaking"})
        assert self._voice is not None
        writer = await local.stream_text(
            topic="lk.transcription",
            attributes={
                "lk.transcribed_track_id": self._voice.sid,
                "lk.transcription_final": "true",
            },
        )
        pieces = words.split(" ")
        step = 960 * 2
        frames = range(0, len(pcm), step)
        for index, offset in enumerate(frames):
            if self._cut.is_set():
                break
            chunk = pcm[offset : offset + step].ljust(step, b"\0")
            await self._source.capture_frame(rtc.AudioFrame(chunk, RATE, 1, len(chunk) // 2))
            if pieces and index % max(1, len(frames) // len(words.split(" "))) == 0:
                await writer.write(pieces.pop(0) + " ")
        if pieces and not self._cut.is_set():
            await writer.write(" ".join(pieces))
        await writer.aclose()
        if not self._cut.is_set():
            await self._source.wait_for_playout()
        self.speaking = False
        await local.set_attributes({"lk.agent.state": "listening"})

    def _spawn(self, work) -> None:
        task = asyncio.ensure_future(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def leave(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        await self.room.disconnect()
        await self._source.aclose()


def tone(seconds: float, hz: float = 440.0, rate: int = RATE) -> bytes:
    """A loud sine, for the tutor's voice when what it says does not matter."""
    t = np.arange(int(seconds * rate)) / rate
    return (np.sin(2 * np.pi * hz * t) * 12000).astype(np.int16).tobytes()


def rms(pcm: bytes) -> float:
    samples = np.frombuffer(pcm, dtype=np.int16).astype(np.float64)
    return float(np.sqrt(np.mean(samples**2))) if samples.size else 0.0
