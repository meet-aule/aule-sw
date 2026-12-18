"""Choose the tutor's voice once per room and keep word timings when shifting pitch."""

from collections import deque
from collections.abc import AsyncIterable, AsyncIterator, Iterator
from dataclasses import replace

import av
from livekit import rtc

from .config import Settings

_BRIGHT = {"es": "aai-amara", "en": "aai-lawanda", "pt": "aai-bruna"}
_WARM = {"es": "aai-danisa", "en": "aai-selena", "pt": "aai-isadora"}
_CALM = {"es": "aai-carlosjesus", "en": "aai-jason", "pt": "aai-caio"}
_DEEP = {"es": "aai-franciscorafael", "en": "aai-gregorio", "pt": "aai-brendo"}

# Voice group, semitones on that voice, original semitones on a shared voice.
# The deepest voices already sit low. Keep both dinosaurs close to their natural pitch.
CHARACTERS = {
    "hummingbird": (_BRIGHT, 1.75, 3.5),
    "axolotl": (_BRIGHT, 1.375, 2.75),
    "cuy": (_WARM, 1.125, 2.25),
    "hop": (_WARM, 0.875, 1.75),
    "miso": (_WARM, 0.625, 1.25),
    "platypus": (_CALM, 0.375, 0.75),
    "velociraptor": (_CALM, -0.25, -0.5),
    "bao": (_CALM, -0.75, -1.5),
    "rex": (_DEEP, 0.5, -2.25),
    "spinosaurus": (_DEEP, -0.5, -3.0),
}


def for_session(
    settings: Settings, language: str, mascot: object, *, by_character: bool
) -> tuple[Settings, float]:
    """Use only catalog IDs from this table. Older rooms keep their shared voice."""
    if not isinstance(mascot, str) or mascot not in CHARACTERS:
        return settings, 0.0
    voices, shift, shared_shift = CHARACTERS[mascot]
    if not by_character or settings.tts != "assemblyai" or language not in voices:
        return settings, shared_shift
    if language == "es":
        return replace(settings, assemblyai_voice_es=voices[language]), shift
    return replace(settings, tts_voice=voices[language]), shift


class _Pitch:
    """One continuous filter per utterance. Resampling changes the pitch and
    atempo restores the original pace without undoing that change.
    """

    def __init__(self, rate: int, semitones: float) -> None:
        self.rate = rate
        self.shifted = round(rate * 2 ** (semitones / 12))
        self.graph = av.filter.Graph()
        self.graph.threads = 1
        self.graph.link_nodes(
            self.graph.add_abuffer(sample_rate=self.shifted, format="s16", layout="mono"),
            self.graph.add("aresample", str(rate)),
            self.graph.add("atempo", str(rate / self.shifted)),
            self.graph.add("abuffersink"),
        )
        self.graph.configure()
        self.audio = bytearray()

    def push(self, data: memoryview, *, last: bool = False) -> None:
        frame = av.AudioFrame(format="s16", layout="mono", samples=data.nbytes // 2)
        frame.sample_rate = self.shifted
        frame.planes[0].update(data.cast("B"))
        self.graph.push(frame)
        if last:
            self.graph.push(None)
        while True:
            try:
                part = self.graph.pull()
            except (av.error.BlockingIOError, av.error.EOFError):
                break
            self.audio.extend(memoryview(part.planes[0])[: part.samples * 2])

    def ready(self, waiting: deque[rtc.AudioFrame]) -> Iterator[rtc.AudioFrame]:
        # Preserve LiveKit's frame boundaries, word timings and total sample count.
        while waiting and len(self.audio) >= waiting[0].data.nbytes:
            original = waiting.popleft()
            size = original.data.nbytes
            yield rtc.AudioFrame(
                self.audio[:size],
                self.rate,
                1,
                original.samples_per_channel,
                userdata=original.userdata,
            )
            del self.audio[:size]


async def spoken(
    frames: AsyncIterable[rtc.AudioFrame], semitones: float
) -> AsyncIterator[rtc.AudioFrame]:
    """Filter only the tutor's outgoing audio. Unsupported streams pass through."""
    shift = semitones
    pitch = None
    waiting: deque[rtc.AudioFrame] = deque()
    async for frame in frames:
        waiting.append(frame)
        if shift and frame.num_channels == 1 and (pitch is None or frame.sample_rate == pitch.rate):
            try:
                if pitch is None:
                    pitch = _Pitch(frame.sample_rate, shift)
                pitch.push(frame.data)
            except (av.FFmpegError, ValueError):
                pass
            else:
                for ready in pitch.ready(waiting):
                    yield ready
                continue
        shift = 0.0
        while waiting:
            yield waiting.popleft()

    if shift and pitch and waiting:
        # Advance the last analysis window past the final consonant. Only the
        # original number of samples can leave ready(), even for a short word.
        try:
            pitch.push(memoryview(bytes(2 * (pitch.rate // 10))), last=True)
        except (av.FFmpegError, ValueError):
            pass
        for ready in pitch.ready(waiting):
            yield ready
        for original in waiting:
            yield original
