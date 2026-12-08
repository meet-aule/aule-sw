"""The latest frame of the person's camera, so the tutor can look at their work.

Frames are held in memory one at a time and never stored: a new frame replaces
the previous one, and a frame older than a few seconds (camera off or muted)
is not used. A frame is handed out only with the faces in it covered
(``faces.cover``), so no model or provider gets a face; one that could not be
read is not handed out.
"""

import asyncio
import time
from collections.abc import Callable

from livekit import rtc

from aule_agent import faces

MAX_AGE_SECONDS = 3.0
FRESH_POLL_SECONDS = 0.05


class Camera:
    def __init__(
        self,
        room: rtc.Room,
        cover: Callable[[rtc.VideoFrame], rtc.VideoFrame | None] = faces.cover,
    ) -> None:
        self._room = room
        self._cover = cover
        # The last frame handed out, covered, so a frame looked at on several
        # turns is read for faces once.
        self._covered: tuple[rtc.VideoFrame, rtc.VideoFrame | None] | None = None
        self._frame: rtc.VideoFrame | None = None
        self._frame_at = 0.0
        self._reader: asyncio.Task[None] | None = None

    def start(self) -> None:
        self._room.on("track_subscribed", self._on_track_subscribed)
        for participant in self._room.remote_participants.values():
            for publication in participant.track_publications.values():
                if publication.track is not None:
                    self._on_track_subscribed(publication.track, publication, participant)

    def stop(self) -> None:
        self._room.off("track_subscribed", self._on_track_subscribed)
        if self._reader is not None:
            self._reader.cancel()
        self._frame = None
        self._covered = None

    def latest(self) -> rtc.VideoFrame | None:
        if self._frame is None or time.monotonic() - self._frame_at > MAX_AGE_SECONDS:
            return None
        return self._covered_frame(self._frame)

    async def fresh(self, timeout: float) -> rtc.VideoFrame | None:
        """The first frame that arrives from now on, or None if none does in
        time. For a camera that is only turned on to show something: the frame
        from before the person pointed it at their work is not the one wanted."""
        asked = time.monotonic()
        while time.monotonic() - asked < timeout:
            if self._frame is not None and self._frame_at > asked:
                # Off the event loop: finding faces reads every pixel.
                return await asyncio.to_thread(self._covered_frame, self._frame)
            await asyncio.sleep(FRESH_POLL_SECONDS)
        return None

    def _covered_frame(self, frame: rtc.VideoFrame) -> rtc.VideoFrame | None:
        if self._covered is None or self._covered[0] is not frame:
            self._covered = (frame, self._cover(frame))
        return self._covered[1]

    def _on_track_subscribed(
        self,
        track: rtc.Track,
        publication: rtc.RemoteTrackPublication,
        participant: rtc.RemoteParticipant,
    ) -> None:
        if publication.source != rtc.TrackSource.SOURCE_CAMERA:
            return
        if self._reader is not None:
            self._reader.cancel()
        self._reader = asyncio.create_task(self._read(track))

    async def _read(self, track: rtc.Track) -> None:
        stream = rtc.VideoStream(track, capacity=1)
        try:
            async for event in stream:
                self._frame = event.frame
                self._frame_at = time.monotonic()
        finally:
            self._frame = None
            await stream.aclose()
