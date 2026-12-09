import asyncio
from types import SimpleNamespace
from unittest.mock import Mock

from livekit import rtc

from aule_agent.reconnect import ReconnectGrace


def participant(identity: str = "synthetic-child", agent: bool = False):
    return SimpleNamespace(
        identity=identity,
        kind=(
            rtc.ParticipantKind.PARTICIPANT_KIND_AGENT
            if agent
            else rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD
        ),
    )


async def test_reload_cancels_partial_input_and_preserves_the_session_until_return():
    room, session = Mock(), Mock()
    grace = ReconnectGrace(room, session)
    grace.left(participant())
    session.interrupt.assert_called_once()
    session.clear_user_turn.assert_called_once()
    session.shutdown.assert_not_called()
    timer = grace.timer
    assert 119 < timer.when() - asyncio.get_running_loop().time() <= 120
    grace.returned(participant("another-identity"))
    assert grace.absent is not None
    grace.returned(participant())
    assert timer.cancelled() and grace.absent is None
    grace.expired()
    session.shutdown.assert_not_called()
    grace.close()
    # The two it listens to for the person, and the one for its own room.
    assert room.off.call_count == 3


async def test_leaving_during_a_line_that_may_not_be_cut_or_after_the_end_raises_nothing():
    room, session = Mock(), Mock()
    session.interrupt.side_effect = RuntimeError(
        "This generation handle does not allow interruptions"
    )
    grace = ReconnectGrace(room, session)
    grace.left(participant())
    # The partial utterance is still dropped, and the grace still starts.
    session.clear_user_turn.assert_called_once()
    assert grace.timer is not None
    grace.close()

    session = Mock()
    session.interrupt.side_effect = session.clear_user_turn.side_effect = RuntimeError(
        "AgentSession isn't running"
    )
    grace = ReconnectGrace(room, session)
    grace.left(participant())
    grace.close()


async def test_an_abandoned_session_stops_and_cleanup_cancels_the_timer():
    room, session = Mock(), Mock()
    grace = ReconnectGrace(room, session)
    grace.left(participant(agent=True))
    assert grace.timer is None
    grace.left(participant())
    old = grace.timer
    grace.left(participant())
    assert old.cancelled()
    timer = grace.timer
    grace.close()
    assert timer.cancelled()
    grace.expired()
    session.shutdown.assert_called_once()


# Why a session ended for someone who was away: «Terminar» on the page leaves
# the room and then has the server delete it, which is no lost connection.


async def test_a_person_who_did_not_come_back_in_time_dropped():
    room, session = Mock(), Mock()
    grace = ReconnectGrace(room, session)
    assert not grace.dropped
    grace.left(participant())
    grace.expired()
    session.shutdown.assert_called_once()
    # The tutor's own close then deletes the room: still a lost connection.
    grace.room_closed(rtc.DisconnectReason.ROOM_DELETED)
    assert grace.dropped


async def test_a_room_deleted_while_the_person_is_away_was_closed_on_purpose():
    room, session = Mock(), Mock()
    grace = ReconnectGrace(room, session)
    grace.left(participant())
    grace.room_closed(rtc.DisconnectReason.ROOM_DELETED)
    assert grace.absent is not None and not grace.dropped
    assert grace.end_reason == "child_ended"
    # The job disconnects once more as it shuts down: the first reason stands.
    grace.room_closed(rtc.DisconnectReason.CLIENT_INITIATED)
    grace.close()
    assert not grace.dropped
    assert room.off.call_count == 3


async def test_a_room_lost_any_other_way_while_the_person_is_away_is_a_lost_connection():
    for reason in (
        # LiveKit closes a room its last person left, at the end of the same grace.
        rtc.DisconnectReason.ROOM_CLOSED,
        rtc.DisconnectReason.SIGNAL_CLOSE,
        rtc.DisconnectReason.SERVER_SHUTDOWN,
        rtc.DisconnectReason.CLIENT_INITIATED,
    ):
        grace = ReconnectGrace(Mock(), Mock())
        grace.left(participant())
        grace.room_closed(reason)
        grace.room_closed(rtc.DisconnectReason.ROOM_DELETED)
        assert grace.dropped
    # Away, and the job ended with no word from the room at all.
    grace = ReconnectGrace(Mock(), Mock())
    grace.left(participant())
    assert grace.dropped


async def test_a_person_who_is_there_or_came_back_never_dropped():
    grace = ReconnectGrace(Mock(), Mock())
    grace.room_closed(rtc.DisconnectReason.ROOM_CLOSED)
    assert not grace.dropped
    grace = ReconnectGrace(Mock(), Mock())
    grace.left(participant())
    grace.returned(participant())
    grace.room_closed(rtc.DisconnectReason.SIGNAL_CLOSE)
    assert not grace.dropped
    assert grace.end_reason == "agent_lost"


# Regression: fix(agent): preserve active sessions and report tutor disconnects.
async def test_a_tutor_connection_timeout_is_not_reported_as_a_student_ending_the_session():
    grace = ReconnectGrace(Mock(), Mock())
    grace.room_closed(rtc.DisconnectReason.CONNECTION_TIMEOUT)
    assert grace.end_reason == "agent_lost"

    grace = ReconnectGrace(Mock(), Mock())
    grace.left(participant())
    try:
        grace.room_closed(rtc.DisconnectReason.CONNECTION_TIMEOUT)
        assert grace.end_reason == "device_offline"
    finally:
        grace.close()


async def test_what_was_seen_is_logged_without_the_person():
    grace = ReconnectGrace(Mock(), Mock())
    assert grace.seen() == {"person_away": False, "grace_ran_out": False, "room_lost": None}
    grace.left(participant("child-identity"))
    grace.room_closed(rtc.DisconnectReason.ROOM_DELETED)
    seen = grace.seen()
    assert seen == {"person_away": True, "grace_ran_out": False, "room_lost": "ROOM_DELETED"}
    assert "child-identity" not in str(seen)
    # A reason this SDK has no name for is logged as its number.
    unknown = ReconnectGrace(Mock(), Mock())
    unknown.room_closed(987)
    assert unknown.seen()["room_lost"] == 987
