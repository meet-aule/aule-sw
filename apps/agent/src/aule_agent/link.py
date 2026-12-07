"""How the audio travelled, in numbers only.

Two measures, of two different hops:

``ClientLink`` is the family's own link, the one a child hears a voice break
up on (AUL-8): the page reads its browser's WebRTC statistics every ten
seconds and sends what they add up to over the ``client_link`` RPC
(apps/playground/public/link-stats.js). Of the child's microphone, the share
of its packets lost on the way to LiveKit's server, the most jitter and the
longest round trip; of the tutor's voice, the share lost on the way to the
child, the share the browser had to fill in, the most jitter and how long the
audio waited in the browser's buffer. And the browser's family, one of four
names. Each report replaces the last: the page sends its totals so far. They
go with the session's other measures when it ends, as ``client_*``.

``Link`` reads the agent's own room statistics. The agent and LiveKit's server
run on the same machine, so these describe the agent's hop to the SFU and
nothing of the family's network: a round trip of a few milliseconds and no
loss, whatever the child heard (2026-12-07, session 01a252b3). They are
written to the agent's log as ``sfu_*``, to tell a server that falls behind
from a network that does, and are not sent with the session's measures.

The counters are each stream's own totals since it started, so the latest
reading of each stream is kept; a child who joins again sends a new stream,
and the session sums them. Readings are taken while the room is connected:
once it closes, its statistics are gone. With one peer connection for both
directions (livekit 1.2.1's default, ``RoomOptions.single_peer_connection``,
where the server takes it) the Rust SDK's ``get_stats`` returns every stream
in ``publisher_stats`` and an empty ``subscriber_stats``: reading the streams
the agent receives from the latter found none (2026-12-07). Both lists are
read: each kind of statistic is only ever one direction's.
"""

import asyncio
import contextlib
import json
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
    """The agent's hop to LiveKit's server (see the module's docstring)."""

    def __init__(self) -> None:
        self._inbound: dict[int, _Inbound] = {}
        self._outbound: dict[int, _Outbound] = {}
        self._inbound_jitter = 0.0
        self._outbound_jitter = 0.0
        self._outbound_fraction_lost = 0.0
        self._round_trip = 0.0

    def take(self, publisher: list[Any], subscriber: list[Any]) -> None:
        """One reading of the room: ``rtc.RtcStats``' two lists."""
        for stats in [*publisher, *subscriber]:
            kind = stats.WhichOneof("stats")
            if kind == "inbound_rtp":
                rtp = stats.inbound_rtp
                if rtp.stream.kind != "audio":
                    continue
                self._inbound[rtp.stream.ssrc] = _Inbound(
                    received=rtp.received.packets_received,
                    lost=max(0, rtp.received.packets_lost),
                    samples=rtp.inbound.total_samples_received,
                    concealed=rtp.inbound.concealed_samples,
                )
                self._inbound_jitter = max(self._inbound_jitter, rtp.received.jitter)
            elif kind == "remote_inbound_rtp":
                rtp = stats.remote_inbound_rtp
                if rtp.stream.kind != "audio":
                    continue
                self._outbound[rtp.stream.ssrc] = _Outbound(lost=max(0, rtp.received.packets_lost))
                self._outbound_jitter = max(self._outbound_jitter, rtp.received.jitter)
                self._outbound_fraction_lost = max(
                    self._outbound_fraction_lost, rtp.remote_inbound.fraction_lost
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
        """The agent↔SFU hop, for the log only."""
        out: dict[str, float] = {}
        if self._inbound:
            received = sum(s.received for s in self._inbound.values())
            lost = sum(s.lost for s in self._inbound.values())
            samples = sum(s.samples for s in self._inbound.values())
            concealed = sum(s.concealed for s in self._inbound.values())
            out["sfu_in_packets_lost"] = lost
            if received + lost:
                out["sfu_in_loss_share"] = round(lost / (received + lost), 4)
            if samples:
                out["sfu_in_concealed_share"] = round(concealed / samples, 4)
            out["sfu_in_jitter_ms_max"] = round(self._inbound_jitter * 1000)
        if self._outbound:
            out["sfu_out_packets_lost"] = sum(s.lost for s in self._outbound.values())
            out["sfu_out_loss_max"] = round(self._outbound_fraction_lost, 4)
            out["sfu_out_jitter_ms_max"] = round(self._outbound_jitter * 1000)
            out["sfu_rtt_ms_max"] = round(self._round_trip * 1000)
        return out


# What the page may report, and the largest value each can have. A share is
# between 0 and 1; a time is in whole milliseconds, a minute at most.
CLIENT_SHARES = (
    "client_mic_loss_share",
    "client_voice_loss_share",
    "client_voice_concealed_share",
)
CLIENT_MILLISECONDS = (
    "client_mic_jitter_ms_max",
    "client_rtt_ms_max",
    "client_voice_jitter_ms_max",
    "client_voice_buffer_ms",
)
CLIENT_MAX_MS = 60_000
# The browser's family, by its engine: every browser on an iPhone or an iPad
# is Safari's. Nothing else of the browser, its version or the device is kept.
CLIENT_BROWSERS = frozenset({"chrome", "safari", "firefox", "other"})
# A report is a handful of numbers; anything longer is not one.
MAX_CLIENT_PAYLOAD = 1_000


def client_measures(payload: str) -> dict[str, float | str] | None:
    """The page's report, as kept: only the names above, each a number
    within its range, and the browser's family. None when the payload is not
    such a report. Never raises: the payload is whatever a browser sent."""
    if len(payload) > MAX_CLIENT_PAYLOAD:
        return None
    try:
        report = json.loads(payload)
    except (ValueError, RecursionError):
        return None
    if not isinstance(report, dict):
        return None
    out: dict[str, float | str] = {}
    for name, top in [
        *((name, 1.0) for name in CLIENT_SHARES),
        *((name, float(CLIENT_MAX_MS)) for name in CLIENT_MILLISECONDS),
    ]:
        value = report.get(name)
        if isinstance(value, bool) or not isinstance(value, int | float):
            continue
        # Not a number, an infinity and a number too large for a float are all out of range.
        if 0 <= value <= top:
            out[name] = round(value, 4) if top == 1.0 else round(value)
    if not out:
        return None
    browser = report.get("client_browser")
    if browser in CLIENT_BROWSERS:
        out["client_browser"] = browser
    return out


class ClientLink:
    """The family's link, as the page last reported it (see the module's docstring)."""

    def __init__(self) -> None:
        self._latest: dict[str, float | str] = {}

    def take(self, payload: str) -> str:
        """One report from the page; ``ok``, or ``ignored`` when it was not one."""
        measures = client_measures(payload)
        if measures is None:
            return "ignored"
        self._latest = measures
        return "ok"

    def summary(self) -> dict[str, float | str]:
        return dict(self._latest)
