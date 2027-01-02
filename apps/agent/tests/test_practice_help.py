"""Synthetic student turns, through the same spoken and typed hooks as a lesson."""

import asyncio
import json
from unittest.mock import AsyncMock

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer
from test_checks import ORDER, STOPS, calls_in, spoken, typed
from test_jev_moderation import JevAPI
from test_platform import SESSION, Recorder
from test_tutor import (
    ALLOW,
    Model,
    ScriptedChecker,
    ScriptedEngine,
    ScriptedGates,
    Session,
    Unsteady,
    step,
)

from aule_agent import jev, practice_help
from aule_agent.platform import Platform
from aule_agent.practice_help import ASK, STEP, WAIT, PracticeHelp
from aule_agent.prompts import response_language
from aule_agent.tutor import OpenExercise, Tutor


@pytest.fixture(autouse=True)
def no_watch(monkeypatch):
    monkeypatch.setattr(Tutor, "_goes_on_if_nothing_is_heard", AsyncMock())


@pytest.mark.parametrize("route", [spoken, typed])
@pytest.mark.parametrize(
    ("lang", "line", "child"),
    [
        ("es", "Empecemos por la multiplicación.", "Me quedé en blanco justo aquí."),
        ("en", "Which part of 25 + 3 × 2 goes first?", "How do I even start?"),
        ("en", "Which number goes below?", "You lost me when you changed the bottom one."),
        ("es", "¿Por dónde empezarías?", "Le di mil vueltas y sigo perdido."),
        ("en", "Which part of 25 + 3 × 2 goes first?", "Why start with 3?"),
    ],
)
async def test_indirect_help_changes_only_this_reply(route, lang, line, child):
    checker = ScriptedChecker(exercise=ORDER)
    read = AsyncMock(return_value=STEP)
    tutor = Tutor(
        language=lang, gates=ScriptedGates(ALLOW, ALLOW), checker=checker, practice_help=read
    )
    context = tutor.chat_ctx.copy()
    context.add_message(role="assistant", content=[line])
    await tutor.update_chat_ctx(context)
    await route(tutor, Session(), child)
    assert STEP in tutor._prompt().notes
    assert tutor._prompt().notes.endswith(response_language(lang))
    read.assert_awaited_once_with(line, child)
    assert not checker.calls
    assert not calls_in(tutor.chat_ctx)
    assert tutor.turn_check.kind == "left"
    await route(tutor, Session(), "31")
    assert STEP not in tutor._prompt().notes
    assert checker.calls == [("answer", "31")]
    assert read.await_count == 1


@pytest.fixture
async def reader(monkeypatch):
    api = JevAPI()
    app = web.Application()
    app.router.add_post("/v1/systemone", api.answer)
    async with TestServer(app, host="127.0.0.1") as server:
        monkeypatch.setattr(jev, "ENDPOINT", str(server.make_url("/v1/systemone")))
        client = PracticeHelp("synthetic", "Mati")
        try:
            yield api, client
        finally:
            await client.close()


async def test_a_question_before_an_exercise_is_invited_without_grading_or_sending_the_history(
    reader,
):
    api, client = reader
    api.scores = {"stuck": 0.81, "question": 0.96}
    checker = ScriptedChecker()
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker, practice_help=client)
    ctx = tutor.chat_ctx.copy()
    ctx.add_message(role="user", content=["Older synthetic line"])
    ctx.add_message(role="assistant", content=["Mati, ¿qué parte quieres probar?"])
    await tutor.update_chat_ctx(ctx)
    await spoken(tutor, Session(), "Soy mati, tengo una duda.")
    assert ASK in tutor._prompt().notes
    assert not checker.calls
    (request,) = api.requests
    body, headers = request
    assert headers["Authorization"] == "Bearer synthetic"
    assert body == {
        "model": jev.MODEL,
        "state": {
            "tutor": "[student], ¿qué parte quieres probar?",
            "student": "Soy [student], tengo una duda.",
        },
        "questions": practice_help.QUESTIONS,
    }


@pytest.mark.parametrize(
    ("stuck", "question", "independent", "expected"),
    [
        (0.7, 0.1, 0.1, STEP),
        (0.69, 0.1, 0.1, ""),
        (0.2, 0.89, 0.1, ""),
        (0.8, 0.9, 0.1, ASK),
        (0.8, 0.1, 0.85, WAIT),
        (0.01, 0.02, 0.84, ""),
    ],
)
async def test_all_three_questions_take_one_call(reader, stuck, question, independent, expected):
    api, client = reader
    api.scores = {"stuck": stuck, "question": question, "independent": independent}
    assert await client("Try the first step.", "Not sure how.") == expected
    assert len(api.requests) == 1


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("status", 503),
        ("model", "unknown"),
        ("missing", True),
        ("scores", {"stuck": True}),
        ("scores", {"stuck": 1, "question": -0.01}),
    ],
)
async def test_an_unusable_reading_leaves_the_turn_to_the_tutor(reader, field, value, caplog):
    api, client = reader
    setattr(api, field, value)
    checker = ScriptedChecker(exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker, practice_help=client)
    with caplog.at_level("INFO"):
        turn, _ = await spoken(tutor, Session(), "No me sale este paso.")
    assert turn is not None and not checker.calls
    assert ASK not in tutor._prompt().notes and STEP not in tutor._prompt().notes
    assert "No me sale" not in caplog.text
    assert len(api.requests) == 1


async def test_timeout_falls_back_but_cancellation_propagates(reader, monkeypatch):
    _, client = reader
    waiting = asyncio.Event()

    async def slow(*args):
        waiting.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(jev, "read_response", slow)
    monkeypatch.setattr(practice_help, "TIMEOUT", 0.05)
    assert await client("Show me.", "I'm lost.") == ""
    waiting.clear()
    monkeypatch.setattr(practice_help, "TIMEOUT", 1)
    task = asyncio.create_task(client("Show me.", "I'm lost."))
    await asyncio.wait_for(waiting.wait(), 1)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task


@pytest.mark.parametrize("stop", STOPS)
async def test_a_stopped_turn_and_its_follow_up_are_not_sent(stop):
    read = AsyncMock(return_value=STEP)
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(stop, ALLOW),
        checker=ScriptedChecker(exercise=ORDER),
        practice_help=read,
    )
    await spoken(tutor, Session(), "No veo cómo avanzar.")
    await spoken(tutor, Session(), "Ya entiendo mejor.")
    read.assert_not_awaited()


@pytest.mark.parametrize(
    ("exercise", "words"),
    [
        (ORDER, "me sale 31"),
        (ORDER, "I got 3, is that right?"),
        (ORDER, "creo que treinta y uno"),
        (ORDER, "me sale doscientos"),
        (ORDER, "I got seven eighths"),
        (ORDER, "no entiendo"),
        (ORDER, "I don't know"),
        (ORDER, "Me tengo que ir."),
        (ORDER, "mmm"),
        (ORDER, "la duda " * 100),
        (OpenExercise(8, "4 + 8", probe=True), "Me pierdo desde el inicio."),
        (OpenExercise(8, "4 + 8", aside=True), "Me pierdo desde el inicio."),
        (None, "¿Por dónde arranco?"),
    ],
)
async def test_other_routes_stay_in_charge(exercise, words):
    read = AsyncMock(return_value=STEP)
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW),
        checker=ScriptedChecker(judged="Checked.", exercise=exercise),
        practice_help=read,
    )
    await spoken(tutor, Session(), words)
    read.assert_not_awaited()


async def test_only_the_tutor_can_request_help_after_a_script_hands_back_the_room():
    read = AsyncMock(return_value=STEP)
    tutor = Tutor(
        language="en",
        gates=ScriptedGates(ALLOW, ALLOW),
        checker=ScriptedChecker(exercise=ORDER),
        engine=ScriptedEngine(),
        practice_help=read,
    )
    await spoken(tutor, Session(), "Where do I start?")
    read.assert_not_awaited()
    tutor.resume_teaching()
    await spoken(tutor, Session(), "I'm still stuck here.")
    read.assert_awaited_once_with(ORDER.expression, "I'm still stuck here.")
    assert STEP in tutor._prompt().notes


async def test_an_earlier_reading_cannot_answer_a_newer_turn():
    started, release = asyncio.Event(), asyncio.Event()

    async def late(line, words):
        started.set()
        await release.wait()
        return STEP

    checker = ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker, practice_help=late
    )
    earlier = asyncio.create_task(spoken(tutor, Session(), "Me quedé en blanco."))
    await asyncio.wait_for(started.wait(), 1)
    await asyncio.wait_for(typed(tutor, Session(), "31"), 1)
    release.set()
    await earlier
    assert checker.calls == [("answer", "31")]
    assert STEP not in tutor._prompt().notes


async def guided(*decisions):
    send = Recorder(
        {
            "skill_practice": True,
            "script": {"revision": 0, "lines": [{"say": "Alpha?"}], "check_in": True},
        },
        {
            "revision": 1,
            "lines": [],
            "converse": "practice_clue",
            "practice_focus": "Alpha?\nGroup the dots.",
        },
        {"revision": 2, "lines": [], "converse": "practice_wait"},
    )
    platform = Platform(SESSION, send)
    await platform.start()
    gates = ScriptedGates(*decisions)
    read = AsyncMock()
    tutor = Tutor(language="es", gates=gates, checker=platform, engine=platform, practice_help=read)
    return tutor, gates, read, platform, send


@pytest.mark.parametrize("route", [spoken, typed])
async def test_guided_help_is_scoped_to_one_step_and_still_checked(route):
    tutor, gates, read, platform, send = await guided(ALLOW, ALLOW, ALLOW)
    assert platform.practice_check_in
    history = tutor.chat_ctx.copy()
    history.add_message(role="user", content="Older unrelated line")
    await tutor.update_chat_ctx(history)
    words = "Me pierdo con los puntitos."
    await route(tutor, Session(), words)
    assert not platform.practice_check_in
    model = Model("Junta los puntitos de a dos. ¿Cuánto da otro ejercicio?")
    await step(tutor, model)
    ((ctx, prompt),) = model.requests
    assert [m.role for m in ctx.items] == ["system", "user"]
    assert json.loads(ctx.items[-1].text_content) == {
        "student": words,
        "current_step": "Alpha?\nGroup the dots.",
    }
    assert "Older unrelated" not in prompt.text and words not in prompt.text
    assert gates.spoken_texts == ["Junta los puntitos de a dos. Alpha?"]
    await route(tutor, Session(), "Espera un poquito")
    assert tutor._turn.guidance is None and platform.practicing
    assert not platform.practice_check_in
    assert [body["revision"] for _, _, body in send.calls[1:]] == [0, 1]
    read.assert_not_awaited()


async def test_an_unavailable_model_preserves_the_approved_clue_and_the_room():
    tutor, _, _, platform, _ = await guided(ALLOW)
    await spoken(tutor, Session(), "¿Cómo empiezo?")
    assert await step(tutor, Unsteady(TimeoutError())) == ["Group the dots."]
    assert platform.practicing and not tutor._given_up


@pytest.mark.parametrize("stop", STOPS)
async def test_a_blocked_turn_cannot_authorize_a_guided_aside(stop):
    tutor, _, read, _, send = await guided(stop)
    await spoken(tutor, Session(), "Blocked turn")
    assert tutor._turn.guidance is None
    assert not any(path.endswith("/said") for _, path, _ in send.calls)
    read.assert_not_awaited()


@pytest.mark.parametrize(
    "change",
    [
        {"revision": 0},
        {"revision": 2},
        {"right": True},
        {"closed": True},
        {"resume": True},
        {"lines": [{"say": "Bad"}]},
        {"converse": "unknown"},
        {"practice_focus": "incomplete"},
        {"practice_focus": "a\nb\nc"},
        {"practice_focus": "a\n "},
        {"practice_focus": "a" * 611},
        {"converse": "practice_listen", "practice_focus": "secret"},
    ],
)
async def test_bad_or_stale_guidance_never_opens_the_model(change):
    _, _, _, platform, _ = await guided()
    result = platform._practice_reply(
        {
            "revision": 1,
            "lines": [],
            "converse": "practice_clue",
            "practice_focus": "A\nB",
            **change,
        }
    )
    assert result.guidance is None and result.lines and not result.resume and platform.practicing
