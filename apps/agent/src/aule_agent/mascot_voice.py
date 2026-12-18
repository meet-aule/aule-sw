"""Give each mascot a pitch relative to the tutor voice selected by the team."""

from collections import deque
from collections.abc import AsyncIterable, AsyncIterator, Iterator

import av
from livekit import rtc

# Semitones. Keep the shifts modest so words stay clear in either language.
PITCH = {
    "hummingbird": 3.5,
    "axolotl": 2.75,
    "cuy": 2.25,
    "hop": 1.75,
    "miso": 1.25,
    "platypus": 0.75,
    "velociraptor": -0.5,
    "bao": -1.5,
    "rex": -2.25,
    "spinosaurus": -3.0,
}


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
    frames: AsyncIterable[rtc.AudioFrame], mascot: object
) -> AsyncIterator[rtc.AudioFrame]:
    """Filter only the tutor's outgoing audio. Unsupported streams pass through."""
    shift = PITCH.get(mascot) if isinstance(mascot, str) else None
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
        shift = None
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
