"""How the audio travelled each way, from the room's WebRTC statistics. Sent
with the session's other measures when it ends; only numbers.

The child's microphone is the tutor's inbound audio: what was lost on the way,
the most jitter seen, and how much of what the speech recognition got was
filled in by the receiver because packets were missing. The tutor's voice is
the child's: its device reports, over RTCP, what it lost of it and how long
a round trip took.

The counters are the stream's own totals since it started, so the latest
reading of each stream is kept; a child who joins again sends a new stream,
and the session sums them. Readings are taken while the room is connected:
once it closes, its statistics are gone.
"""

import asyncio
import contextlib
import logging
from dataclasses import dataclass
from typing import Any

logger = logging.getLogger("aule.agent.link")

# How often the room's statistics are read.
SAMPLE_SECONDS = 10.0
# How long one reading may take; the last one is read as the session closes.
READ_SECONDS = 2.0


@dataclass
class _Inbound:
    received: int = 0
    lost: int = 0
    samples: int = 0
    concealed: int = 0


@dataclass
class _Outbound:
    lost: int = 0


class Link:
    def __init__(self) -> None:
        self._child: dict[int, _Inbound] = {}
        self._tutor: dict[int, _Outbound] = {}
        self._child_jitter = 0.0
        self._tutor_jitter = 0.0
        self._tutor_fraction_lost = 0.0
        self._round_trip = 0.0

    def take(self, publisher: list[Any], subscriber: list[Any]) -> None:
        """One reading of the room: ``rtc.RtcStats``' two lists."""
        for stats in subscriber:
            if stats.WhichOneof("stats") != "inbound_rtp":
                continue
            rtp = stats.inbound_rtp
            if rtp.stream.kind != "audio":
                continue
            self._child[rtp.stream.ssrc] = _Inbound(
                received=rtp.received.packets_received,
                lost=max(0, rtp.received.packets_lost),
                samples=rtp.inbound.total_samples_received,
                concealed=rtp.inbound.concealed_samples,
            )
            self._child_jitter = max(self._child_jitter, rtp.received.jitter)
        for stats in publisher:
            if stats.WhichOneof("stats") != "remote_inbound_rtp":
                continue
            rtp = stats.remote_inbound_rtp
            if rtp.stream.kind != "audio":
                continue
            self._tutor[rtp.stream.ssrc] = _Outbound(lost=max(0, rtp.received.packets_lost))
            self._tutor_jitter = max(self._tutor_jitter, rtp.received.jitter)
            self._tutor_fraction_lost = max(
                self._tutor_fraction_lost, rtp.remote_inbound.fraction_lost
            )
            self._round_trip = max(self._round_trip, rtp.remote_inbound.round_trip_time)

    async def follow(self, room: Any) -> None:
        """Reads ``room`` every ``SAMPLE_SECONDS`` until cancelled."""
        while True:
            await asyncio.sleep(SAMPLE_SECONDS)
            await self.read(room)

    async def read(self, room: Any) -> None:
        """One reading, if the room is still connected. Never raises: a
        measure never stops a session."""
        try:
            if not room.isconnected():
                return
            async with asyncio.timeout(READ_SECONDS):
                stats = await room.get_rtc_stats()
        except Exception as error:  # a reading that fails is skipped, not retried
            logger.warning("room statistics unreadable", extra={"error": type(error).__name__})
            return
        with contextlib.suppress(Exception):
            self.take(list(stats.publisher_stats), list(stats.subscriber_stats))

    def summary(self) -> dict[str, float]:
        out: dict[str, float] = {}
        if self._child:
            received = sum(s.received for s in self._child.values())
            lost = sum(s.lost for s in self._child.values())
            samples = sum(s.samples for s in self._child.values())
            concealed = sum(s.concealed for s in self._child.values())
            out["child_audio_packets_lost"] = lost
            if received + lost:
                out["child_audio_loss_share"] = round(lost / (received + lost), 4)
            if samples:
                out["child_audio_concealed_share"] = round(concealed / samples, 4)
            out["child_audio_jitter_ms_max"] = round(self._child_jitter * 1000)
        if self._tutor:
            out["tutor_audio_packets_lost"] = sum(s.lost for s in self._tutor.values())
            out["tutor_audio_loss_max"] = round(self._tutor_fraction_lost, 4)
            out["tutor_audio_jitter_ms_max"] = round(self._tutor_jitter * 1000)
            out["round_trip_ms_max"] = round(self._round_trip * 1000)
        return out
