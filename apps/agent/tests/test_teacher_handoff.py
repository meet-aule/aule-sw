"""Synthetic voices and learner, without a network, microphone or provider."""

import asyncio
import json
from types import SimpleNamespace as Obj
from unittest.mock import AsyncMock, Mock

import pytest
from livekit import rtc
from livekit.agents import llm, stt

from aule_agent import teacher
from aule_agent import teacher_audio as audio
from aule_agent.moderation import Action, Decision
from aule_agent.platform import Platform, PlatformSession

CALL = "22222222-2222-4222-8222-222222222222"
OTHER = "33333333-3333-4333-8333-333333333333"
PENDING = {"state": "pending", "call": CALL}
ACTIVE = {"state": "active", "call": CALL}
PCM = bytes([0, 1, 255, 254]) * 700
FINAL = stt.SpeechEventType.FINAL_TRANSCRIPT
INTERIM = stt.SpeechEventType.INTERIM_TRANSCRIPT
ALLOW = Decision(Action.ALLOW)


@pytest.mark.parametrize(
    "first,flag,eligible",
    [(False, None, False), (False, "1", False), (True, True, False), (False, True, True)],
)
async def test_no_poll_unless_the_platform_opts_in(first, flag, eligible):
    send = AsyncMock(side_effect=[{"teacher_handoff": flag}, PENDING])
    p = Platform(PlatformSession("http://platform", "synthetic", first), send=send)
    await p.start()
    assert p.teacher_handoff is eligible
    answer = await p.teacher({"action": "poll"})
    if eligible:
        assert answer == PENDING
        send.assert_awaited_with("POST", "/v1/agent/session/teacher", {"action": "poll"}, 3.0)
    else:
        assert answer is None and send.await_count == 1


def voice():
    hearing = Obj(
        capabilities=Obj(streaming=False),
        recognize=AsyncMock(return_value=event("dos")),
        aclose=AsyncMock(),
    )
    link = audio.VoiceLink(
        local=Obj(unpublish_track=AsyncMock()),
        learner=Obj(),
        hearing=hearing,
        gates=Obj(
            complete=True, spoken=AsyncMock(return_value=ALLOW), heard=AsyncMock(return_value=ALLOW)
        ),
        context=llm.ChatContext.empty,
        deliver=AsyncMock(return_value=True),
        connected=Mock(return_value=True),
        present=Mock(),
    )
    link._source = Obj(clear_queue=Mock(), capture_frame=AsyncMock(), aclose=AsyncMock())
    return link


def event(text, kind=FINAL):
    return Obj(type=kind, alternatives=[Obj(text=text)])


@pytest.mark.parametrize("value", ["", None, "!", "AA==", "AAA", "AA A=", "AAAA", "A" * 426_672])
def test_voice_requires_bounded_complete_pcm(value):
    with pytest.raises(ValueError):
        audio.decode(value)


def test_complete_sample_range_and_last_short_frame():
    raw = bytes(range(256)) * 1250
    assert len(raw) == audio.MAX_BYTES
    assert audio.decode(audio.encode(raw)) == raw
    assert b"".join(f.data.tobytes() for f in audio.frames(PCM)) == PCM
    with pytest.raises(ValueError):
        audio.decode(audio.encode(raw + b"00"))


@pytest.mark.parametrize(
    "events, expected",
    [
        ([event("a", INTERIM), event("dos"), event("más dos")], "dos más dos"),
        ([event("dos"), event("más", INTERIM)], ""),
        ([event("dos"), event("")], ""),
        ([event("a", INTERIM)], ""),
        ([Obj(type=FINAL, alternatives=[])], ""),
    ],
)
async def test_stream_drains_and_checks_the_whole_final(events, expected):
    class Stream:
        def __init__(self):
            self.data = bytearray()
            self.ended = self.closed = False

        def push_frame(self, frame):
            self.data.extend(frame.data.cast("B"))

        def end_input(self):
            self.ended = True

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            self.closed = True

        async def __aiter__(self):
            assert self.ended
            for answer in events:
                yield answer

    stream = Stream()
    hearing = Obj(capabilities=Obj(streaming=True), stream=lambda: stream)
    assert await audio.recognize(hearing, PCM) == expected
    assert stream.closed and stream.data == PCM


@pytest.mark.parametrize("student", [True, False])
async def test_the_gate_gets_words_and_the_listener_gets_only_the_original_pcm(student):
    link = voice()
    source = link._source.capture_frame
    link._enqueue(link._outgoing if student else link._incoming, PCM)
    relay = asyncio.create_task(link._relay(student=student))
    try:
        async with asyncio.timeout(2):
            while not link.deliver.await_count if student else source.await_count < 5:
                await asyncio.sleep(0)
        if student:
            link.gates.spoken.assert_not_called()
            context, msg = link.gates.heard.call_args.args
            assert not context.items and msg.role == "user" and msg.text_content == "dos"
            link.deliver.assert_awaited_once_with(audio.encode(PCM))
            source.assert_not_called()
        else:
            link.gates.heard.assert_not_called()
            link.gates.spoken.assert_awaited_once_with("dos")
            assert b"".join(c.args[0].data.tobytes() for c in source.await_args_list) == PCM
            link.deliver.assert_not_called()
    finally:
        relay.cancel()
        await asyncio.gather(relay, return_exceptions=True)
        await link.close()


@pytest.mark.parametrize("student", [True, False])
@pytest.mark.parametrize("fault", ["refuse", "malformed", "missing", "provider", "timeout", "left"])
async def test_a_broken_check_or_a_late_answer_cannot_release_either_voice(
    student, fault, monkeypatch, caplog
):
    link = voice()
    check = link.gates.heard if student else link.gates.spoken
    if fault == "refuse":
        check.return_value = Decision(Action.SUPPORT, "adult_help")
    elif fault == "malformed":
        check.return_value = Obj(allowed="yes")
    elif fault == "missing":
        link.gates.complete = False
    elif fault == "provider":
        link.hearing.recognize.side_effect = RuntimeError("synthetic-private-speech")
    elif fault == "timeout":
        monkeypatch.setattr(audio, "MAX_WAIT", 0.05)

        async def stall(*args):
            await asyncio.Event().wait()

        check.side_effect = stall
    else:

        async def disconnect(*args):
            link.connected.return_value = False
            return ALLOW

        check.side_effect = disconnect
    link._enqueue(link._outgoing if student else link._incoming, PCM)
    await asyncio.wait_for(link._relay(student=student), 2)
    assert link.failed or fault == "left"
    link.deliver.assert_not_called()
    link._source.capture_frame.assert_not_called()
    assert "synthetic-private-speech" not in caplog.text
    assert audio.encode(PCM) not in caplog.text
    await link.close()


async def test_only_a_held_and_completed_turn_crosses_and_close_erases_the_queue():
    link = voice()
    link.button("end")
    assert link._outgoing.empty()
    link.button("start")
    link._held.extend(PCM)
    link.button("cancel")
    assert link._outgoing.empty()
    link.button("start")
    link._held.extend(PCM)
    link.button("end")
    assert link._outgoing.qsize() == 1
    link.receive(audio.encode(PCM))
    assert link._incoming.qsize() == 1
    link.receive(audio.encode(PCM))
    assert link.failed
    await link.close()
    await link.close()
    assert link._incoming.empty() and link._outgoing.empty() and link._held is None
    link.hearing.aclose.assert_awaited_once()


def rpc(action, call=CALL, who="learner"):
    return Obj(payload=json.dumps({"action": action, "call": call}), caller_identity=who)


def control(monkeypatch):
    local = Obj(set_attributes=AsyncMock())
    learner = Obj(identity="learner")
    room = Obj(
        local_participant=local,
        remote_participants={"learner": learner},
        connection_state=rtc.ConnectionState.CONN_CONNECTED,
    )

    def io():
        scope = Obj(audio_enabled=True, transcription_enabled=True)
        scope.set_audio_enabled = lambda value: setattr(scope, "audio_enabled", value)
        scope.set_transcription_enabled = lambda value: setattr(
            scope, "transcription_enabled", value
        )
        return scope

    session = Obj(
        input=io(),
        output=io(),
        room_io=Obj(linked_participant=learner),
        interrupt=AsyncMock(),
        clear_user_turn=Mock(),
        say=AsyncMock(),
    )
    platform = Obj(teacher=AsyncMock(return_value=PENDING), gone=False)
    link = Obj(
        failed=None,
        start=Mock(),
        open=AsyncMock(),
        receive=Mock(),
        close=AsyncMock(),
        button=Mock(),
    )
    monkeypatch.setattr(teacher, "VoiceLink", Mock(return_value=link))
    handoff = teacher.TeacherHandoff(
        room=room,
        session=session,
        platform=platform,
        gates=Obj(complete=True),
        language="es",
        hearing=Mock(),
        context=llm.ChatContext.empty,
        present=Mock(),
    )
    return handoff, session, platform.teacher, link


async def test_only_the_linked_learner_can_accept_and_each_turn_is_bound_to_that_call(monkeypatch):
    handoff, session, platform, link = control(monkeypatch)
    await handoff._poll()
    handoff.room.local_participant.set_attributes.assert_awaited_once_with(
        {"aule.teacher": "pending:" + CALL}
    )
    assert not handoff.paused and session.input.audio_enabled
    for request in [
        rpc("accept", who="other"),
        rpc("accept", OTHER),
        rpc("unexpected"),
        Obj(payload="bad"),
    ]:
        assert await handoff.answer(request) == "unavailable"
    assert handoff.hearing.call_count == 0
    platform.return_value = ACTIVE
    assert await handoff.answer(rpc("accept")) == "ok"
    assert handoff.paused and not session.input.audio_enabled
    assert not session.output.audio_enabled and not session.output.transcription_enabled
    assert await handoff.answer(rpc("accept")) == "unavailable"
    assert await handoff.answer(rpc("leave", who="other")) == "unavailable"
    link.start.assert_called_once()
    pressed = Obj(payload=CALL, caller_identity="learner")
    assert handoff.button(Obj(payload=CALL, caller_identity="other"), "start") == "unavailable"
    assert handoff.button(Obj(payload="", caller_identity="learner"), "start") == "unavailable"
    assert handoff.button(pressed, "start") == "ok"
    link.button.assert_called_once_with("start")
    assert await handoff.answer(rpc("leave")) == "ok"
    link.close.assert_awaited_once()
    assert handoff.button(pressed, "end") == "unavailable"
    assert handoff.button(Obj(payload=""), "start") is None
    assert not handoff.paused and session.input.audio_enabled and session.output.audio_enabled
    handoff.room.local_participant.set_attributes.assert_awaited_with({"aule.teacher": ""})


@pytest.mark.parametrize(
    "fault",
    [
        "declined",
        "lost",
        "rejoin",
        "replacement",
        "bad_id",
        "missing",
        "expiry",
        "stop",
        "sdk_error",
        "unsafe",
    ],
)
async def test_each_exit_restores_the_previous_controls(monkeypatch, fault):
    handoff, session, platform, link = control(monkeypatch)
    session.output.transcription_enabled = False
    await handoff._poll()
    platform.return_value = ACTIVE
    if fault == "declined":
        assert await handoff.answer(rpc("leave")) == "ok"
        link.open.assert_not_called()
    elif fault == "sdk_error":
        link.open.side_effect = RuntimeError("cannot open track")
        assert await handoff.answer(rpc("accept")) == "unavailable"
        link.close.assert_awaited_once()
    else:
        assert await handoff.answer(rpc("accept")) == "ok"
        if fault == "lost":
            handoff.room.connection_state = rtc.ConnectionState.CONN_DISCONNECTED
        if fault == "rejoin":
            handoff.room.remote_participants["learner"] = Obj(identity="learner")
        if fault == "replacement":
            session.room_io.linked_participant = Obj(identity="other")
        if fault == "bad_id":
            platform.return_value = {**ACTIVE, "call": OTHER, "audio": audio.encode(PCM)}
        if fault == "missing":
            platform.return_value = None
        if fault == "expiry":
            handoff._until = 0
        if fault == "unsafe":
            link.failed = "adult_help"
        if fault == "stop":
            handoff.platform.gone = True
            await handoff.run()
        else:
            await handoff._poll()
        link.close.assert_awaited_once()
        link.receive.assert_not_called()
    assert not handoff.paused
    assert session.input.audio_enabled and session.output.audio_enabled
    assert not session.output.transcription_enabled
    assert bool(session.say.call_count) == (fault == "unsafe")


async def test_a_lost_return_notice_is_retried_without_reopening_the_call(monkeypatch):
    handoff, session, platform, link = control(monkeypatch)
    await handoff._poll()
    platform.return_value = ACTIVE
    assert await handoff.answer(rpc("accept")) == "ok"
    notices = handoff.room.local_participant.set_attributes
    notices.reset_mock()
    notices.side_effect = [ConnectionError(), None]
    platform.return_value = {"state": "idle"}
    await handoff._poll()
    assert not handoff.paused and session.input.audio_enabled
    assert notices.await_count == 1
    await handoff._poll()
    await handoff._poll()
    assert notices.await_count == 2
    assert all(args.args == ({"aule.teacher": ""},) for args in notices.await_args_list)
    link.close.assert_awaited_once()
    assert await handoff.answer(rpc("accept")) == "unavailable"


async def test_audio_on_the_accept_response_cannot_start_a_call(monkeypatch):
    handoff, session, platform, link = control(monkeypatch)
    await handoff._poll()
    platform.return_value = {**ACTIVE, "audio": audio.encode(PCM)}
    assert await handoff.answer(rpc("accept")) == "unavailable"
    link.start.assert_not_called()
    link.receive.assert_not_called()
    link.close.assert_awaited_once()
    assert not handoff.paused and session.input.audio_enabled
