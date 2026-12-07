"""A photo the student chose on their screen, sent as its pixels (``contracts/photo``).

The screen decodes the picture and sends its RGBA rows, so nothing here reads
an image format. One photo is held at a time, in memory, until the tutor looks
at it or a newer one arrives; nothing is stored. A photo is handed out only
with the faces in it covered (``faces.cover``), as a camera frame is.
"""

import asyncio
import contextlib
import re
import time
from collections.abc import Callable, Mapping

from livekit import rtc

from aule_agent import faces

TOPIC = "aule.photo"
MAX_SIDE = 1024
TAKE_POLL_SECONDS = 0.05
_SIDE = re.compile(r"^[1-9][0-9]{0,3}$")


def size_of(attributes: Mapping[str, str]) -> tuple[int, int] | None:
    """The photo's width and height from the stream's attributes, or None
    when they are not the contract's: both, digits only, none over 1024."""
    if set(attributes) != {"width", "height"}:
        return None
    width, height = attributes["width"], attributes["height"]
    if not (_SIDE.match(width) and _SIDE.match(height)):
        return None
    if int(width) > MAX_SIDE or int(height) > MAX_SIDE:
        return None
    return int(width), int(height)


class Photos:
    def __init__(
        self,
        room: rtc.Room,
        cover: Callable[[rtc.VideoFrame], rtc.VideoFrame | None] = faces.cover,
    ) -> None:
        self._room = room
        self._cover = cover
        self._latest: tuple[str, rtc.VideoFrame] | None = None
        self._reading: set[asyncio.Task[None]] = set()

    def start(self) -> None:
        self._room.register_byte_stream_handler(TOPIC, self._on_stream)

    def stop(self) -> None:
        with contextlib.suppress(Exception):
            self._room.unregister_byte_stream_handler(TOPIC)
        for task in self._reading:
            task.cancel()
        self._latest = None

    def _on_stream(self, reader: rtc.ByteStreamReader, _identity: str) -> None:
        task = asyncio.create_task(self._read(reader))
        self._reading.add(task)
        task.add_done_callback(self._reading.discard)

    async def _read(self, reader: rtc.ByteStreamReader) -> None:
        size = size_of(reader.info.attributes or {})
        if size is None:
            return
        width, height = size
        expected = width * height * 4
        pixels = bytearray()
        async for chunk in reader:
            pixels.extend(chunk)
            # More than the size said is not this contract's photo.
            if len(pixels) > expected:
                return
        if len(pixels) == expected:
            frame = rtc.VideoFrame(width, height, rtc.VideoBufferType.RGBA, bytes(pixels))
            self._latest = (reader.info.stream_id, frame)

    async def take(self, stream_id: str, timeout: float) -> rtc.VideoFrame | None:
        """The photo of this stream, once, or None if it has not arrived in
        time. The screen asks right after sending it, so its last bytes may
        still be on their way."""
        asked = time.monotonic()
        while time.monotonic() - asked < timeout:
            if self._latest is not None and self._latest[0] == stream_id:
                frame = self._latest[1]
                self._latest = None
                # Off the event loop: a photo is up to 1024 pixels a side.
                return await asyncio.to_thread(self._cover, frame)
            await asyncio.sleep(TAKE_POLL_SECONDS)
        return None
