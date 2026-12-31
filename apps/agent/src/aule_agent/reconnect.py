"""Keep the same tutor briefly after the child leaves, without keeping a turn open.

And tell, when the session then ends, whether they dropped or someone closed
it: the page's «Terminar» leaves the room first and then has the server delete
it, which is no lost connection.
"""

import asyncio
from collections.abc import Callable

from livekit import rtc
from livekit.agents import AgentSession

GRACE_SECONDS = 120.0


class ReconnectGrace:
    def __init__(
        self, room: rtc.Room, session: AgentSession, *, back: Callable[[], None] | None = None
    ) -> None:
        self.room = room
        self.session = session
        # Told each time the person comes back in time.
        self.back = back
        self.absent: str | None = None
        self.timer: asyncio.TimerHandle | None = None
        # Whether nobody came back in time, and why the tutor's own room went:
        # the first reason LiveKit gave, None while it has given none.
        self.gave_up = False
        self.room_lost: int | None = None
        room.on("participant_disconnected", self.left)
        room.on("participant_connected", self.returned)
        room.on("disconnected", self.room_closed)

    @property
    def dropped(self) -> bool:
        """Whether the person left and nobody closed the session for them:
        they did not come back in time, or were away when the room went some
        other way (LiveKit closes a room its last person left; the tutor's own
        connection or process can go too).

        A room deleted while they were away, before the grace ran out, was
        closed on purpose. Only two things delete a room: the page's end
        (``apps/playground`` ``/api/session/end``) and the tutor's own close,
        which comes after the grace and is told apart by ``gave_up``."""
        deleted = self.room_lost == rtc.DisconnectReason.ROOM_DELETED
        return self.absent is not None and (self.gave_up or not deleted)

    @property
    def end_reason(self) -> str:
        """Attribute a transport failure to the side that actually disconnected."""
        if self.dropped:
            return "device_offline"
        if self.room_lost in (
            rtc.DisconnectReason.SERVER_SHUTDOWN,
            rtc.DisconnectReason.SIGNAL_CLOSE,
            rtc.DisconnectReason.CONNECTION_TIMEOUT,
            rtc.DisconnectReason.MEDIA_FAILURE,
            rtc.DisconnectReason.AGENT_ERROR,
            rtc.DisconnectReason.STATE_MISMATCH,
        ):
            return "agent_lost"
        return "child_ended"

    def seen(self) -> dict[str, object]:
        """What ``dropped`` is read from, for the log: never who the person is."""
        lost = self.room_lost
        named = lost in rtc.DisconnectReason.values()
        return {
            "person_away": self.absent is not None,
            "grace_ran_out": self.gave_up,
            "room_lost": rtc.DisconnectReason.Name(lost) if named else lost,
        }

    def left(self, participant: rtc.RemoteParticipant) -> None:
        if participant.kind == rtc.ParticipantKind.PARTICIPANT_KIND_AGENT:
            return
        if self.timer:
            self.timer.cancel()
        self.absent = participant.identity
        # A button released while offline must not commit a partial utterance.
        # Each may raise: interrupt when the line being said may not be cut,
        # both when the session already stopped (the child left as it closed).
        for cancel in (self.session.interrupt, self.session.clear_user_turn):
            try:
                cancel()
            except RuntimeError:
                pass
        self.timer = asyncio.get_running_loop().call_later(GRACE_SECONDS, self.expired)

    def returned(self, participant: rtc.RemoteParticipant) -> None:
        if participant.identity != self.absent:
            return
        self.absent = None
        if self.timer:
            self.timer.cancel()
            self.timer = None
        if self.back is not None:
            self.back()

    def expired(self) -> None:
        self.timer = None
        if self.absent is not None:
            self.gave_up = True
            self.session.shutdown()

    def room_closed(self, reason: int | None = None) -> None:
        # The job disconnects once more as it shuts down: the first reason stands.
        if self.room_lost is None:
            self.room_lost = rtc.DisconnectReason.UNKNOWN_REASON if reason is None else reason

    def close(self) -> None:
        if self.timer:
            self.timer.cancel()
            self.timer = None
        self.room.off("participant_disconnected", self.left)
        self.room.off("participant_connected", self.returned)
        self.room.off("disconnected", self.room_closed)
