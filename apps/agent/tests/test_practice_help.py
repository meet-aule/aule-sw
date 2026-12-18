"""Synthetic student turns, through the same spoken and typed hooks as a lesson."""

import asyncio
from unittest.mock import AsyncMock

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer
from test_checks import ORDER, STOPS, calls_in, spoken, typed
from test_jev_moderation import JevAPI
from test_tutor import ALLOW, ScriptedChecker, ScriptedEngine, ScriptedGates, Session

from aule_agent import jev, practice_help
from aule_agent.practice_help import ASK, STEP, WAIT, PracticeHelp
from aule_agent.prompts import response_language
from aule_agent.tutor import OpenExercise, Tutor


@pytest.fixture(autouse=True)
def no_watch(monkeypatch):
    monkeypatch.setattr(Tutor, "_report_a_missing_reply", AsyncMock())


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
