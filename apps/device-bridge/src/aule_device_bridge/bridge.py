"""One device's connection: the room it joins and what crosses between them.

The bridge takes the device's place in its session's room, as the family's
page takes the child's: it joins with the device's room token, publishes the
device's microphone and plays the tutor's voice and words back to it. The
talk button becomes the agent's turn RPCs, as the page's button does
(``apps/playground/public/app.js``: ``startTalking``, ``stopTalking``).

Nothing the child or the tutor says is logged or kept: audio and text cross
in memory and are gone.
"""

import asyncio
import json
import logging
import time
from collections import deque
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

import numpy as np
from livekit import rtc

from . import protocol
from .opus import Decoder, Encoder, OpusError

logger = logging.getLogger("aule_device_bridge")

# What the agent tells a screen (apps/agent: worker.py, LiveKit Agents).
AGENT_STATE = "lk.agent.state"
TURNS = "aule.turns"
TRANSCRIPTION = "lk.transcription"
TRANSCRIBED_TRACK = "lk.transcribed_track_id"
TRANSCRIPTION_FINAL = "lk.transcription_final"
SCREEN_TOPICS = ("aule.visual", "aule.choices")

# The page keeps its microphone open this long after the button is let go
# (TALK_TAIL_MS). The device stops capturing at once, so the tail is silence.
TALK_TAIL_SECONDS = 0.2
RPC_SECONDS = 5.0
JOIN_SECONDS = 8.0
# How long a press waits for the tutor to be in the room.
TUTOR_WAIT_SECONDS = 10.0
# The tutor's audio: a frame whose loudest sample is under this (of 32767) is
# silence. Speech starts with the first loud frame, plus the frames before it.
SILENT_PEAK = 64
PREROLL_FRAMES = 2
# The tutor has finished once its state is no longer "speaking" and this many
# frames (60 ms each) were silent, or after a pause this long in any state.
QUIET_FRAMES = 5
LONGEST_PAUSE_FRAMES = 50
# How long the tutor's audio may be silent before the loop checks the state.
TUTOR_TICK_SECONDS = 0.12
KEEPALIVE_SECONDS = 30.0
# What may wait to reach the room, at most: about 36 s of 60 ms frames.
MOST_QUEUED = 600
# Bad audio frames tolerated in one connection before it is closed.
MOST_BAD_FRAMES = 50
MOST_TEXT = 600

TUTOR_FRAME_BYTES = protocol.TUTOR_SAMPLE_RATE * protocol.TUTOR_FRAME_MS // 1000 * 2


class Refused(Exception):
    """LiveKit did not admit the device's token."""


Send = Callable[[str | bytes], Awaitable[None]]


@dataclass
class Counters:
    uplink_bytes: int = 0
    downlink_bytes: int = 0
    dropped_frames: int = 0
    bad_frames: int = 0
    turns: int = 0
    rpc_failures: int = 0


@dataclass(frozen=True)
class _Audio:
    packet: bytes


_Item = _Audio | protocol.Listen | protocol.Abort


def _loud(pcm: bytes) -> bool:
    samples = np.frombuffer(pcm, dtype=np.int16)
    return bool(samples.size) and int(np.abs(samples.astype(np.int32)).max()) >= SILENT_PEAK


class Session:
    def __init__(self, connection_id: str, send: Send, room: rtc.Room | None = None) -> None:
        self.id = connection_id
        self.counters = Counters()
        self.ended = asyncio.Event()
        self.end_reason = "device_closed"
        self._send_raw = send
        self._room = room if room is not None else rtc.Room()
        self._decoder = Decoder(protocol.DEVICE_SAMPLE_RATE)
        self._encoder = Encoder(protocol.TUTOR_SAMPLE_RATE)
        self._source = rtc.AudioSource(protocol.DEVICE_SAMPLE_RATE, 1)
        self._mic: rtc.LocalTrackPublication | None = None
        self._tutor: rtc.RemoteParticipant | None = None
        self._tutor_came = asyncio.Event()
        self._inbox: asyncio.Queue[_Item] = asyncio.Queue(MOST_QUEUED)
        self._tasks: set[asyncio.Task[None]] = set()
        self._voice: asyncio.Task[None] | None = None
        # Set as messages arrive, so audio follows the button in the order sent.
        self._listening = False
        # A turn the agent was told of with start_turn and not yet ended.
        self._held = False
        # The device is playing the tutor (between tts start and stop).
        self._speaking = False
        # The rest of a tutor's line the child cut off is not sent.
        self._cut = False
        self._last_sent = time.monotonic()
        self._closed = False

    # --- joining and leaving ---------------------------------------------------------

    async def join(self, livekit_url: str, token: str) -> None:
        room = self._room
        room.on("participant_connected", self._consider)
        room.on(
            "participant_attributes_changed", lambda _, participant: self._consider(participant)
        )
        room.on("participant_disconnected", self._gone)
        room.on("track_subscribed", self._subscribed)
        room.on("disconnected", self._disconnected)
        room.register_text_stream_handler(TRANSCRIPTION, self._on_transcription)
        for topic in SCREEN_TOPICS:
            room.register_text_stream_handler(
                topic,
                lambda reader, identity, topic=topic: self._on_screen(topic, reader, identity),
            )
        try:
            async with asyncio.timeout(JOIN_SECONDS):
                await room.connect(livekit_url, token, rtc.RoomOptions(auto_subscribe=True))
        except (rtc.ConnectError, TimeoutError) as error:
            raise Refused(type(error).__name__) from error
        track = rtc.LocalAudioTrack.create_audio_track("device-microphone", self._source)
        options = rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
        self._mic = await room.local_participant.publish_track(track, options)
        # Open only while the child holds the button, as the page's microphone.
        track.mute()
        for participant in room.remote_participants.values():
            self._consider(participant)
            for publication in participant.track_publications.values():
                if publication.track is not None:
                    self._subscribed(publication.track, publication, participant)
        self._spawn(self._run_inbox())
        self._spawn(self._keep_alive())

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self._held and self._room.isconnected():
            # The child let go of nothing: the words of a turn cut short are dropped.
            await self._rpc("cancel_turn")
            self._held = False
        for task in list(self._tasks):
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        try:
            await self._room.disconnect()
        finally:
            await self._source.aclose()
            self._decoder.close()
            self._encoder.close()

    def _spawn(self, work: Awaitable[None]) -> asyncio.Task[None]:
        task = asyncio.ensure_future(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        task.add_done_callback(self._failed)
        return task

    def _failed(self, task: asyncio.Task[None]) -> None:
        if not task.cancelled() and task.exception() is not None:
            logger.error("task failed id=%s kind=%s", self.id, type(task.exception()).__name__)
            self.end_reason = "bridge_error"
            self.ended.set()

    def _disconnected(self, reason: object) -> None:
        if not self._closed:
            self.end_reason = "room_closed"
            self.ended.set()

    # --- what the device sends ----------------------------------------------------------

    def on_audio(self, packet: bytes) -> None:
        self.counters.uplink_bytes += len(packet)
        if not self._listening:
            # The firmware sends audio only while listening; anything else is dropped.
            self.counters.dropped_frames += 1
            return
        self._put(_Audio(packet))

    def on_text(self, raw: str) -> None:
        self.counters.uplink_bytes += len(raw)
        control = protocol.parse_control(raw)
        if isinstance(control, protocol.Listen):
            self._listening = control.state == "start"
            self._put(control)
        elif isinstance(control, protocol.Abort):
            self._listening = False
            self._put(control)

    def _put(self, item: _Item) -> None:
        try:
            self._inbox.put_nowait(item)
        except asyncio.QueueFull:
            self.counters.dropped_frames += 1

    async def _run_inbox(self) -> None:
        while True:
            item = await self._inbox.get()
            if isinstance(item, _Audio):
                await self._uplink(item.packet)
            elif isinstance(item, protocol.Listen) and item.state == "start":
                await self._start_turn()
            elif isinstance(item, protocol.Listen):
                await self._end_turn()
            else:
                await self._abort()

    async def _uplink(self, packet: bytes) -> None:
        try:
            pcm = self._decoder.decode(packet)
        except OpusError:
            self.counters.bad_frames += 1
            if self.counters.bad_frames > MOST_BAD_FRAMES:
                raise
            return
        await self._capture(pcm)

    async def _capture(self, pcm: bytes) -> None:
        frame = rtc.AudioFrame(pcm, protocol.DEVICE_SAMPLE_RATE, 1, len(pcm) // 2)
        await self._source.capture_frame(frame)

    def _manual(self) -> bool:
        return self._tutor is not None and self._tutor.attributes.get(TURNS) == "manual"

    async def _start_turn(self) -> None:
        if self._tutor is None:
            try:
                async with asyncio.timeout(TUTOR_WAIT_SECONDS):
                    await self._tutor_came.wait()
            except TimeoutError:
                logger.warning("no tutor id=%s", self.id)
        self._set_microphone(True)
        if not self._manual():
            # The agent's own voice detection takes the turns: audio is enough.
            return
        if self._held:
            return
        # The child takes the turn: what is left of the tutor's line is not played.
        await self._cut_tutor()
        self._held = await self._rpc("start_turn")
        if self._held:
            self.counters.turns += 1

    async def _end_turn(self) -> None:
        if self._held:
            await self._capture(bytes(int(protocol.DEVICE_SAMPLE_RATE * TALK_TAIL_SECONDS) * 2))
            await self._source.wait_for_playout()
            self._held = False
            await self._rpc("end_turn")
        self._set_microphone(False)

    async def _abort(self) -> None:
        self._set_microphone(False)
        if self._held:
            self._held = False
            await self._rpc("cancel_turn")
        elif self._manual() and (self._speaking or self._tutor_state() == "speaking"):
            # Stop the tutor mid-line, so it knows what was not heard: a press
            # interrupts it, and nothing is said in the turn it opens.
            if await self._rpc("start_turn"):
                await self._rpc("cancel_turn")
        await self._cut_tutor()

    def _set_microphone(self, on: bool) -> None:
        track = self._mic.track if self._mic is not None else None
        if isinstance(track, rtc.LocalAudioTrack):
            track.unmute() if on else track.mute()

    async def _rpc(self, method: str) -> bool:
        tutor = self._tutor
        if tutor is None:
            self.counters.rpc_failures += 1
            return False
        try:
            await self._room.local_participant.perform_rpc(
                destination_identity=tutor.identity,
                method=method,
                payload="",
                response_timeout=RPC_SECONDS,
            )
        except (rtc.RpcError, ConnectionError, TimeoutError) as error:
            self.counters.rpc_failures += 1
            logger.warning(
                "turn rpc failed id=%s method=%s kind=%s", self.id, method, type(error).__name__
            )
            return False
        return True

    # --- the tutor ------------------------------------------------------------------------

    def _consider(self, participant: rtc.RemoteParticipant) -> None:
        if participant.kind == rtc.ParticipantKind.PARTICIPANT_KIND_AGENT:
            self._tutor = participant
            self._tutor_came.set()

    def _gone(self, participant: rtc.RemoteParticipant) -> None:
        if self._tutor is not None and participant.identity == self._tutor.identity:
            self._tutor = None
            self._tutor_came.clear()

    def _tutor_state(self) -> str | None:
        return self._tutor.attributes.get(AGENT_STATE) if self._tutor is not None else None

    def _from_tutor(self, identity: str) -> bool:
        return self._tutor is not None and identity == self._tutor.identity

    def _subscribed(
        self,
        track: rtc.Track,
        publication: rtc.RemoteTrackPublication,
        participant: rtc.RemoteParticipant,
    ) -> None:
        if (
            participant.kind != rtc.ParticipantKind.PARTICIPANT_KIND_AGENT
            or track.kind != rtc.TrackKind.KIND_AUDIO
        ):
            return
        if self._voice is not None:
            self._voice.cancel()
        self._voice = self._spawn(self._play_tutor(track))

    async def _play_tutor(self, track: rtc.Track) -> None:
        stream = rtc.AudioStream.from_track(
            track=track,
            sample_rate=protocol.TUTOR_SAMPLE_RATE,
            num_channels=1,
            frame_size_ms=protocol.TUTOR_FRAME_MS,
        )
        frames = aiter(stream)
        before: deque[bytes] = deque(maxlen=PREROLL_FRAMES)
        quiet = 0
        pending = b""
        try:
            while True:
                try:
                    async with asyncio.timeout(TUTOR_TICK_SECONDS):
                        event = await anext(frames)
                except TimeoutError:
                    chunks: list[bytes | None] = [None]
                except StopAsyncIteration:
                    return
                else:
                    pending += bytes(event.frame.data)
                    chunks = []
                    while len(pending) >= TUTOR_FRAME_BYTES:
                        chunks.append(pending[:TUTOR_FRAME_BYTES])
                        pending = pending[TUTOR_FRAME_BYTES:]
                for pcm in chunks:
                    quiet = await self._tutor_frame(pcm, before, quiet)
        finally:
            await stream.aclose()

    async def _tutor_frame(self, pcm: bytes | None, before: deque[bytes], quiet: int) -> int:
        """Plays one frame of the tutor's audio (None: none came) and returns how
        many silent frames have come in a row."""
        loud = pcm is not None and _loud(pcm)
        talking = self._tutor_state() == "speaking"
        if self._cut:
            if loud or talking:
                return 0
            self._cut = False
        if not self._speaking:
            if pcm is None:
                return 0
            if not loud:
                before.append(pcm)
                return 0
            self._speaking = True
            await self._send(protocol.tts(self.id, "start"))
            for earlier in before:
                await self._send(self._encoder.encode(earlier))
            before.clear()
        if pcm is not None:
            await self._send(self._encoder.encode(pcm))
        quiet = 0 if loud else quiet + 1
        if (quiet >= QUIET_FRAMES and not talking) or quiet >= LONGEST_PAUSE_FRAMES:
            self._speaking = False
            await self._send(protocol.tts(self.id, "stop"))
            return 0
        return quiet

    async def _cut_tutor(self) -> None:
        self._cut = True
        if self._speaking:
            self._speaking = False
            await self._send(protocol.tts(self.id, "stop"))

    # --- the tutor's words and what it shows ------------------------------------------------

    def _on_transcription(self, reader: rtc.TextStreamReader, identity: str) -> None:
        # LiveKit Agents sends the child's words on the child's behalf: the
        # stream names this participant as its sender (room_io's
        # ``sender_identity``), not the agent. The tutor's own come from it.
        if self._from_tutor(identity) or identity == self._room.local_participant.identity:
            self._spawn(self._words(reader))

    async def _words(self, reader: rtc.TextStreamReader) -> None:
        attributes = reader.info.attributes or {}
        mine = self._mic is not None and attributes.get(TRANSCRIBED_TRACK) == self._mic.sid
        text = ""
        async for chunk in reader:
            text += chunk
            if not mine:
                said, text = protocol.sentences(text)
                for line in said:
                    await self._send(protocol.sentence(self.id, line[:MOST_TEXT]))
        text = text.strip()
        if not text:
            return
        if not mine:
            await self._send(protocol.sentence(self.id, text[:MOST_TEXT]))
        elif (reader.info.attributes or {}).get(TRANSCRIPTION_FINAL) != "false":
            await self._send(protocol.heard(self.id, text[:MOST_TEXT]))

    def _on_screen(self, topic: str, reader: rtc.TextStreamReader, identity: str) -> None:
        if self._from_tutor(identity):
            self._spawn(self._show(topic, reader))

    async def _show(self, topic: str, reader: rtc.TextStreamReader) -> None:
        try:
            data = json.loads(await reader.read_all())
        except ValueError:
            return
        await self._send(protocol.custom(self.id, topic, data))

    # --- sending -------------------------------------------------------------------------

    async def _send(self, message: str | bytes) -> None:
        self._last_sent = time.monotonic()
        self.counters.downlink_bytes += len(message)
        await self._send_raw(message)

    async def _keep_alive(self) -> None:
        while True:
            await asyncio.sleep(KEEPALIVE_SECONDS / 6)
            if time.monotonic() - self._last_sent >= KEEPALIVE_SECONDS:
                await self._send(protocol.keepalive(self.id))
