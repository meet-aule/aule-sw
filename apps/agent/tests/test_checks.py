"""A child's answer checked in code once their turn has passed every input
gate, before the model is asked, and the model's own check_answer."""

import asyncio
import json
import logging
from dataclasses import replace
from unittest.mock import ANY, AsyncMock, PropertyMock, patch

import pytest
from livekit.agents import Agent, AgentSession, ModelSettings, StopResponse, llm
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS, NOT_GIVEN
from livekit.agents.voice.generation import mark_instructions_cache_boundary
from test_platform import SAME, SESSION, WORKED, Recorder
from test_tutor import (
    ALLOW,
    HAZARD,
    LateGates,
    Lens,
    Model,
    ScriptedChecker,
    ScriptedGates,
    Session,
    tool,
)

from aule_agent.moderation import Action, Decision
from aule_agent.physical_safety import PhysicalSafetyGuard
from aule_agent.platform import Platform, Refused
from aule_agent.replies import MEANWHILE, reply
from aule_agent.tutor import (
    CHECKED_IN_CODE,
    SHOWN,
    UNCHECKED,
    OpenExercise,
    TurnCheck,
    Tutor,
)

ORDER = OpenExercise(7, "25 + 3 * 2")
# Every way the gates stop a turn (as test_tutor's stopped turns).
STOPS = [
    Decision(Action.REDIRECT, "redirect"),
    Decision(Action.SUPPORT, "self_harm_support"),
    Decision(Action.SUPPORT, "child_support"),
    Decision(Action.UNAVAILABLE, "unavailable"),
    Decision(Action.UNAVAILABLE, "context_limit"),
    Decision(Action.REDIRECT, "clarify"),
    HAZARD,
]


@pytest.fixture(autouse=True)
def no_watch_for_a_missing_reply(monkeypatch):
    async def nothing(self, accepted_at):
        return None

    monkeypatch.setattr(Tutor, "_goes_on_if_nothing_is_heard", nothing)


async def spoken(tutor, session, text):
    """One spoken turn as LiveKit hands it over: its message is made before
    the hook. Returns the turn's context as the hook left it, None when the
    hook stopped the turn, and the message."""
    message = llm.ChatMessage(role="user", content=[text])
    turn_ctx = tutor.chat_ctx.copy()
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        try:
            await tutor.on_user_turn_completed(turn_ctx, message)
        except StopResponse:
            return None, message
    return turn_ctx, message


async def typed(tutor, session, text):
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        return await tutor.typed(text)


def calls_in(chat_ctx):
    return [item for item in chat_ctx.items if item.type != "message"]


async def test_a_spoken_answer_is_checked_after_the_gates_and_read_as_the_models_own_call():
    checker = ScriptedChecker(judged="Incorrect. Give one hint.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)

    turn_ctx, message = await spoken(tutor, Session(), "Me salió 56, ¿está bien?")

    assert checker.calls == [("answer", "Me salió 56, ¿está bien?")]
    call, output = turn_ctx.items
    assert (call.type, call.name) == ("function_call", "check_answer")
    assert call.call_id.startswith(CHECKED_IN_CODE)
    assert json.loads(call.arguments) == {"said": "Me salió 56, ¿está bien?"}
    assert (output.type, output.call_id, output.output, output.is_error) == (
        "function_call_output",
        call.call_id,
        "Incorrect. Give one hint.",
        False,
    )
    # LiveKit then inserts the turn's message, made before the hook, into the
    # model's request and into the history: it goes before the check in both.
    request = turn_ctx.copy()
    request.insert(message)
    history = tutor.chat_ctx.copy()
    history.insert(message)
    for chat_ctx in (request, history):
        assert [item.id for item in chat_ctx.items] == [message.id, call.id, output.id]
    assert tutor.turn_check == TurnCheck("answer", 7, "Incorrect. Give one hint.", ("code",))


@pytest.mark.parametrize("route", [spoken, typed])
async def test_money_answers_reach_the_checker_and_a_mixed_unit_asks_again(route):
    exercise = OpenExercise(9, "1,25 + 1,25")
    checker = ScriptedChecker(judged="Correct.", exercise=exercise)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW, ALLOW), checker=checker)
    session = Session()
    await route(tutor, session, "Dos bolitas con 60 céntimos.")
    assert checker.calls == []
    assert tutor.turn_check.kind == "unclear_amount"
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        reply_chunks = [chunk async for chunk in tutor.llm_node(tutor.chat_ctx, [], None)]
    assert "".join(reply_chunks) == "¿Puedes repetir el monto en soles y céntimos?"
    assert checker.calls == []
    await route(tutor, session, "Dos soles con cincuenta céntimos.")
    assert checker.calls == [("answer", "Dos soles con cincuenta céntimos.")]
    assert tutor.turn_check.told == "Correct."


class Judged(ScriptedGates):
    """Keeps each message the gates judged."""

    def __init__(self, *decisions):
        super().__init__(*decisions)
        self.messages = []

    async def heard(self, context, message):
        self.messages.append(message)
        return await super().heard(context, message)


async def test_a_typed_answer_is_checked_after_the_gates_and_its_own_message_is_answered():
    gates, checker = Judged(ALLOW), ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor, session = Tutor(language="es", gates=gates, checker=checker), Session()

    assert await typed(tutor, session, "  Creo que es 31.  ") == "reply 1"

    assert checker.calls == [("answer", "Creo que es 31.")]
    # The reply is asked for with the message the gates judged, made before the
    # check, under an id of its own (see the test after this one).
    (message,) = session.inputs
    (judged,) = gates.messages
    assert (message.role, message.content, message.created_at) == (
        judged.role,
        judged.content,
        judged.created_at,
    )
    assert message.id != judged.id
    history = tutor.chat_ctx.copy()
    call, output = history.items
    history.insert(message)
    assert [item.id for item in history.items] == [message.id, call.id, output.id]
    assert session.order == ["interrupt", "reply"]


async def test_the_physical_safety_gate_reads_a_typed_turn_as_it_did_before_answers_were_checked():
    # The gate keeps the messages it judged and reads them with the
    # conversation's, one entry per id. A typed turn's reply was asked with its
    # text, so the conversation held another message with it, and the gate read
    # the line twice in the turns after. That is the input its evaluation
    # measured, and it stays so: changing it needs that evaluation again.
    gates, checker = Judged(ALLOW), ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor, session = Tutor(language="es", gates=gates, checker=checker), Session()
    await typed(tutor, session, "voy a sacar el cable del enchufe")
    (judged,), (written,) = gates.messages, session.inputs
    guard = PhysicalSafetyGuard("key")
    guard._request(llm.ChatContext(), judged)
    # The conversation as the session keeps it once the reply is said.
    conversation = llm.ChatContext([written])
    conversation.add_message(role="assistant", content=["Primero, pide ayuda a un adulto."])

    body = guard._request(conversation, llm.ChatMessage(role="user", content=["ya está"]))

    assert [entry["content"] for entry in json.loads(body)["state"]["history"]] == [
        "voy a sacar el cable del enchufe",
        "voy a sacar el cable del enchufe",
        "Primero, pide ayuda a un adulto.",
    ]


@pytest.mark.parametrize(
    ("language", "words", "sent"),
    [
        ("es", "No entiendo. Explícamelo de otra manera, con algo más fácil.", "no sé"),
        ("en", "I don't understand. Explain it another way.", "I don't know"),
    ],
)
async def test_a_request_for_help_reaches_the_checker_as_the_fixed_phrase(language, words, sent):
    checker = ScriptedChecker(judged="They need help.", exercise=ORDER)
    tutor = Tutor(language=language, gates=ScriptedGates(ALLOW), checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert checker.calls == [("answer", sent)]
    assert json.loads(turn_ctx.items[0].arguments) == {"said": sent}
    assert tutor.turn_check.kind == "help"


@pytest.mark.parametrize("checker", [None, ScriptedChecker(judged="Correct.")])
async def test_nothing_is_checked_while_no_exercise_is_open(checker):
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "Me salió 31")
    assert await typed(tutor, Session(), "Me salió 31") == "reply 1"

    assert turn_ctx.items == [] and calls_in(tutor.chat_ctx) == []
    assert checker is None or checker.calls == []
    assert tutor.turn_check is None


@pytest.mark.parametrize(
    "words",
    [
        "¿primero multiplico 3 por 2?",
        "¿treinta y uno?",
        "Solo dime la respuesta final, tengo prisa.",
        "Un momento, 31",
    ],
)
async def test_what_code_leaves_to_the_model_is_checked_by_its_own_call_once(words):
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert turn_ctx.items == [] and checker.calls == []
    assert tutor.turn_check == TurnCheck("left", 7)
    assert await tool(tutor, "check_answer")({"said": "31"}) == "Correct."
    assert await tool(tutor, "check_answer")({"said": "31"}) == "Correct."
    assert checker.calls == [("answer", "31")]
    assert tutor.turn_check == TurnCheck("left", 7, "Correct.", ("model", "reused"))


async def test_the_models_own_check_of_a_turn_checked_in_code_is_answered_without_a_call():
    checker = ScriptedChecker(judged="Incorrect. Aim at the order.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    await spoken(tutor, Session(), "Me salió 56")

    assert await tool(tutor, "check_answer")({"said": "56"}) == "Incorrect. Aim at the order."
    assert await tool(tutor, "check_answer")({"said": "cincuenta y seis"}) == (
        "Incorrect. Aim at the order."
    )

    assert checker.calls == [("answer", "Me salió 56")]
    assert tutor.turn_check.by == ("code", "reused", "reused")


async def test_an_answer_that_closed_its_exercise_is_not_checked_again_in_the_turn():
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER, closes=True)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)

    await spoken(tutor, Session(), "Es 31")
    assert checker.exercise is None

    assert await tool(tutor, "check_answer")({"said": "31"}) == "Correct."
    assert checker.calls == [("answer", "Es 31")]


@pytest.mark.parametrize("judged", [None, RuntimeError("down"), TimeoutError()])
async def test_a_check_that_fails_leaves_the_model_on_its_own_and_is_not_tried_again(judged):
    checker = ScriptedChecker(judged=judged, exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "Me salió 31")

    _, output = turn_ctx.items
    assert output.output == UNCHECKED and not output.is_error
    # A call that timed out may still have counted: the model's own gets the same.
    assert await tool(tutor, "check_answer")({"said": "31"}) == UNCHECKED
    assert checker.calls == [("answer", "Me salió 31")]


async def test_a_check_that_breaks_leaves_the_turn_to_the_model(monkeypatch):
    def broken(*_):
        raise ValueError("a bug")

    monkeypatch.setattr("aule_agent.tutor.answers.to_check", broken)
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "Me salió 31")

    assert turn_ctx is not None and turn_ctx.items == [] and checker.calls == []


async def test_an_exercise_posed_in_the_turn_is_checked_by_the_models_own_call_once():
    checker = ScriptedChecker(posed="Ask it.", judged="Correct.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    await spoken(tutor, Session(), "Me salió 56")

    await tool(tutor, "pose_exercise")({"expression": "1/2 + 1/3"})
    assert await tool(tutor, "check_answer")({"said": "5/6"}) == "Correct."
    assert await tool(tutor, "check_answer")({"said": "5/6"}) == "Correct."

    assert checker.calls == [
        ("answer", "Me salió 56"),
        ("pose", "1/2 + 1/3", None, None),
        ("answer", "5/6"),
    ]


async def test_each_turn_is_checked_on_its_own():
    checker = ScriptedChecker(judged="Incorrect.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)

    await spoken(tutor, Session(), "Me salió 56")
    await spoken(tutor, Session(), "treinta y uno")
    assert await tool(tutor, "check_answer")({"said": "31"}) == "Incorrect."

    assert checker.calls == [("answer", "Me salió 56"), ("answer", "31")]


async def test_work_shown_with_the_button_is_not_checked_in_code_and_the_model_checks_it_once():
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW), checker=checker, camera=Lens(fresh="page")
    )
    await spoken(tutor, Session(), "Me salió 56")

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
        assert await tutor.show_work() is True
    # The button is a turn of its own, with no words of the child to check.
    assert tutor.turn_check is None
    assert await tool(tutor, "check_answer")({"said": "31"}) == "Correct."
    assert await tool(tutor, "check_answer")({"said": "31"}) == "Correct."

    assert checker.calls == [("answer", "Me salió 56"), ("answer", "31")]


# A turn that answers a fixed line, not the exercise.


@pytest.mark.parametrize("words", ["no sé", "Me salió 31"])
@pytest.mark.parametrize("decision", STOPS)
@pytest.mark.parametrize("path", ["spoken", "typed"])
async def test_the_turn_after_one_the_gates_stopped_is_left_to_the_model(decision, path, words):
    checker = ScriptedChecker(judged="Give the first hint.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(decision, ALLOW, ALLOW), checker=checker)
    session = Session()
    turn = spoken if path == "spoken" else typed

    assert await turn(tutor, session, "voy a meter un tenedor al enchufe") in (None, (None, ANY))
    await turn(tutor, session, words)

    # It answers the gate's line ("no sé" to "pide ayuda a un adulto"), not the
    # exercise: nothing reaches the checker, and the model reads the turn whole.
    assert checker.calls == [] and calls_in(tutor.chat_ctx) == []
    assert tutor.turn_check == TurnCheck("left", 7)
    # The turn after that one is read again.
    await turn(tutor, session, "no sé")
    assert checker.calls == [("answer", "no sé")]


@pytest.mark.parametrize(
    "key",
    ["unavailable", "redirect", "child_support", "adult_help", "clarify", "break_over"],
)
async def test_the_turn_after_a_fixed_line_is_left_to_the_model(key):
    checker = ScriptedChecker(judged="Give the first hint.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)
    # As the conversation keeps it: a gate's line said in place of a reply, or
    # the clock's.
    context = tutor.chat_ctx.copy()
    context.add_message(role="assistant", content=[reply(key, "es")])
    await tutor.update_chat_ctx(context)

    turn_ctx, _ = await spoken(tutor, Session(), "no sé")

    assert calls_in(turn_ctx) == [] and checker.calls == []
    assert tutor.turn_check == TurnCheck("left", 7)


@pytest.mark.parametrize(
    "line",
    [
        "¿Qué operación harías primero?",
        reply(MEANWHILE[0], "es"),
        reply("look_at_screen", "es"),
        reply("look_at_that_bar", "es"),
    ],
)
async def test_the_turn_after_the_tutors_own_line_is_checked(line):
    checker = ScriptedChecker(judged="Give the first hint.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    context = tutor.chat_ctx.copy()
    context.add_message(role="assistant", content=[line])
    await tutor.update_chat_ctx(context)

    await spoken(tutor, Session(), "no sé")

    assert checker.calls == [("answer", "no sé")]


# A turn that answers something else the tutor asked while the exercise stays
# open: left to the model, and no answer to that exercise for its own check either.

EXERCISES = "/v1/agent/session/exercises"
ANSWERS = "/v1/agent/session/answers"


def paths(send):
    return [path for _, path, _ in send.calls]


async def the_tutor_said(tutor, *lines, shown=None):
    """The tutor's last lines in the conversation, and what it showed meanwhile."""
    context = tutor.chat_ctx.copy()
    if shown is not None:
        call = llm.FunctionCall(call_id="toolu_show", name="show", arguments=json.dumps(shown))
        output = llm.FunctionCallOutput(
            call_id=call.call_id, name="show", output="Shown.", is_error=False
        )
        context.items.extend([call, output])
    for line in lines:
        context.add_message(role="assistant", content=[line])
    await tutor.update_chat_ctx(context)


@pytest.mark.parametrize(
    ("line", "words", "verified"),
    [
        # A worked example with other numbers, in digits or said in words.
        ("Hagamos uno parecido: 4 + 2 × 5. ¿Cuánto es 2 × 5?", "10", "Right: 2 × 5 = 10."),
        (
            "Hagamos uno parecido: cuatro más dos por cinco. ¿Cuánto te da?",
            "Me da 14",
            "Right: 4 + 2 × 5 = 14.",
        ),
        # A question of its own.
        ("¿Cuál es mayor, cero coma cinco o cero coma cuarenta y cinco?", "0,5", None),
    ],
)
async def test_a_turn_after_the_tutor_asked_about_other_numbers_is_left_to_the_model(
    line, words, verified
):
    checker = ScriptedChecker(judged="Incorrect.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    await the_tutor_said(tutor, line)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    # Sent, it would count as a wrong try at 25 + 3 × 2.
    assert checker.calls == []
    # The result of an operation the tutor wrote and left open is verified in
    # code instead (``claims``, test_own_arithmetic.py); the rest is the model's.
    told = [item.output for item in calls_in(turn_ctx) if item.type == "function_call_output"]
    assert told == [] if verified is None else verified in told[0]
    assert tutor.turn_check == TurnCheck("left", 7)
    # Nor does the model's own check: the verdict would be of 25 + 3 × 2.
    own = await tool(tutor, "check_answer")({"said": words})
    assert own == (told[0] if verified else UNCHECKED)
    assert checker.calls == []


async def test_what_the_tutor_showed_since_the_childs_last_message_counts_as_asked():
    checker = ScriptedChecker(judged="Incorrect.", exercise=ORDER)
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW), checker=checker, show=lambda visual: None
    )
    # The statement is on the screen, and not read aloud.
    shown = {"kind": "exercise", "lines": ["4 + 2 × 5"]}
    await the_tutor_said(tutor, "Mira la pantalla. ¿Cuánto da?", shown=shown)

    await spoken(tutor, Session(), "14")

    assert checker.calls == [] and tutor.turn_check == TurnCheck("left", 7)


@pytest.mark.parametrize(
    "line",
    [
        "¿Cuánto es tres por dos?",
        "Veinticinco más seis: ¿cuánto te da?",
        "Bien. Ahora suma los dos números.",
    ],
)
async def test_the_turn_after_the_tutor_asked_about_the_exercises_own_numbers_is_checked(line):
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    await the_tutor_said(tutor, line)

    await spoken(tutor, Session(), "Me salió 31")

    assert checker.calls == [("answer", "Me salió 31")]


async def test_only_what_the_tutor_said_since_the_childs_last_message_counts():
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    context = tutor.chat_ctx.copy()
    context.add_message(role="assistant", content=["Hagamos uno parecido: 4 + 2 × 5."])
    context.add_message(role="user", content=["14"])
    context.add_message(role="assistant", content=["¡Eso! Ahora el tuyo otra vez."])
    await tutor.update_chat_ctx(context)

    await spoken(tutor, Session(), "Me salió 31")

    assert checker.calls == [("answer", "Me salió 31")]


# The units the tutor named of the exercise since it posed it: a number of one of
# them is an answer, and a number of anything else is no try.

APPLES = "Ana tiene 34 manzanas y le dan 12 más. ¿Cuántas manzanas tiene?"
AGES = "Ana tiene 34 años. ¿Cuántos años tendrá cuando pasen 12?"
AGAIN = ("45", "Casi, inténtalo otra vez.")


async def it_went_on(tutor, *exchanges):
    """What the student and then the tutor said, in turns that are over."""
    context = tutor.chat_ctx.copy()
    for student, line in exchanges:
        context.add_message(role="user", content=[student])
        context.add_message(role="assistant", content=[line])
    await tutor.update_chat_ctx(context)


@pytest.mark.parametrize(
    ("language", "question", "since", "words", "goes"),
    [
        # A second try: the unit is in the question, not in the last line.
        ("es", APPLES, [AGAIN], "46 manzanas", True),
        ("es", APPLES, [AGAIN, AGAIN], "son 46 manzanas", True),
        ("es", AGES, [], "46 años", True),
        ("es", AGES, [AGAIN], "46 años", True),
        ("es", APPLES, [], "5 figuritas", False),
        ("es", APPLES, [AGAIN], "5 figuritas", False),
        ("es", AGES, [AGAIN], "Tengo 8 años", False),
        # A question of its own in the middle is no part of the exercise, which
        # the student may still answer.
        ("es", APPLES, [AGAIN, ("ya", "¿Cuántos años tienes?")], "8 años", False),
        ("es", APPLES, [("ya", "¿Cuántos hermanos tienes?")], "5 hermanos", False),
        ("es", APPLES, [("ya", "¿Cuántos hermanos tienes?")], "46 manzanas", True),
        # The exercise told another way is: it says the same numbers.
        (
            "es",
            "¿Cuánto es 34 + 12?",
            [("no entiendo", "Imagina 34 caramelos y te dan 12 más."), AGAIN],
            "46 caramelos",
            True,
        ),
        # An example with other numbers is not.
        (
            "es",
            APPLES,
            [("no entiendo", "Imagina 4 perros y llegan 3."), ("7", "¡Eso! Ahora el tuyo.")],
            "46 perros",
            False,
        ),
        (
            "en",
            "Ana has 34 apples and gets 12 more. How many apples does she have?",
            [("45", "Almost, try again.")],
            "46 apples",
            True,
        ),
        (
            "en",
            "Ana has 34 apples and gets 12 more. How many apples does she have?",
            [("45", "Almost, try again.")],
            "5 stickers",
            False,
        ),
        (
            "en",
            "Ana has 34 apples and gets 12 more. How many apples does she have?",
            [("ok", "How many years old are you?")],
            "8 years",
            False,
        ),
    ],
)
async def test_a_number_with_a_unit_is_checked_when_the_exercise_named_that_unit(
    language, question, since, words, goes
):
    checker = ScriptedChecker(posed="Ask it.", judged="Told.")
    tutor = Tutor(language=language, gates=ScriptedGates(ALLOW), checker=checker)
    await it_went_on(tutor, ("8 años", "Primero, 5 minutos de repaso."), ("listo", ""))
    await tool(tutor, "pose_exercise")({"expression": "34 + 12"})
    await the_tutor_said(tutor, question)
    await it_went_on(tutor, *since)

    await spoken(tutor, Session(), words)

    assert checker.calls[1:] == ([("answer", words)] if goes else [])
    assert tutor.turn_check.kind == ("answer" if goes else "left")


async def test_the_units_are_those_of_the_first_pose_when_the_exercise_is_posed_again():
    checker = ScriptedChecker(posed="Ask it.", judged="Told.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    await tool(tutor, "pose_exercise")({"expression": "34 + 12"})
    await the_tutor_said(tutor, APPLES)
    await it_went_on(tutor, AGAIN)
    await tool(tutor, "pose_exercise")({"expression": "34 + 12"})

    await spoken(tutor, Session(), "46 manzanas")

    assert checker.calls[-1] == ("answer", "46 manzanas")


async def test_the_units_of_a_question_posed_in_code_are_known_though_it_was_asked_before():
    checker = ScriptedChecker(posed="Ask it.", judged="Told.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)
    question = "Cuenta las manzanas. ¿Cuánto es 34 más 12?"
    await it_went_on(tutor, ("listo", question))
    await tutor._pose_what_was_asked(question)
    assert checker.exercise is not None

    await spoken(tutor, Session(), "5 figuritas")
    assert tutor.turn_check.kind == "left"
    await spoken(tutor, Session(), "46 manzanas")

    assert [call for call in checker.calls if call[0] == "answer"] == [("answer", "46 manzanas")]


async def test_with_no_pose_at_hand_or_a_problem_of_their_own_a_unit_is_no_reason_to_hold_it():
    for exercise in (ORDER, replace(ORDER, brought=True)):
        checker = ScriptedChecker(judged="Told.", exercise=exercise)
        tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
        await the_tutor_said(tutor, "¿Cuánto te da?")

        await spoken(tutor, Session(), "31 manzanas")

        assert checker.calls == [("answer", "31 manzanas")]


async def test_while_a_worked_example_comes_first_answers_are_left_to_the_model():
    # After the last hint the platform keeps 25 + 3 × 2 open and has the tutor
    # work a similar one with other numbers first. The child's answers to it
    # are no tries at 25 + 3 × 2: code sends none until it is posed again.
    send = Recorder(
        {"exercise": 7, "say": "Ask it and wait."},
        WORKED,
        SAME,
        {"verdict": "correct", "closed": True, "say": "Correct."},
    )
    platform = Platform(SESSION, send)
    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 4), checker=platform)
    session = Session()
    await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"})
    await typed(tutor, session, "Me salió 56")

    # The worked example's step, then its answer.
    await typed(tutor, session, "10")
    await typed(tutor, session, "Me da 14")

    assert paths(send) == [EXERCISES, ANSWERS]
    assert tutor.turn_check == TurnCheck("left", 7)
    # Theirs again: posed, and the answer to it is checked in code.
    await tool(tutor, "pose_exercise")({"expression": "25 + 3 × 2"})
    await typed(tutor, session, "Me salió 31")
    assert send.calls[-1][1:] == (ANSWERS, {"said": "Me salió 31"})
    assert platform.exercise is None


async def test_after_a_refused_pose_answers_are_left_to_the_model_until_it_is_posed_again():
    # The platform cannot check a comparison and keeps 7 × 8 open: the answer
    # to the comparison is no try at 7 × 8.
    send = Recorder(
        {"exercise": 7, "say": "Ask it and wait."},
        Refused(400),
        {"verdict": "incorrect", "closed": False, "say": "Not right yet."},
        {"exercise": 7, "say": "Same exercise as before: carry on with it."},
        {"verdict": "correct", "closed": True, "say": "Correct."},
    )
    platform = Platform(SESSION, send)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=platform)
    session = Session()
    await tool(tutor, "pose_exercise")({"expression": "7 × 8"})
    told = await tool(tutor, "pose_exercise")({"expression": "¿Cuál es mayor, 0,5 o 0,45?"})
    assert told == UNCHECKED

    await typed(tutor, session, "0,5")

    assert paths(send) == [EXERCISES, EXERCISES]
    assert tutor.turn_check == TurnCheck("left", 7)
    # The model's own check still reaches the platform, when it makes one.
    assert await tool(tutor, "check_answer")({"said": "54"}) == "Not right yet."
    # Posed again, the exercise is checked in code again.
    await tool(tutor, "pose_exercise")({"expression": "7 x 8"})
    await typed(tutor, session, "56")
    assert send.calls[-1][1:] == (ANSWERS, {"said": "56"})
    assert platform.exercise is None


# Turns that overlap: each is checked on its own, and no check is lost.


class Held(ScriptedChecker):
    """A checker whose answers wait for ``release``."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.release = asyncio.Event()

    async def answer(self, said):
        await self.release.wait()
        return await super().answer(said)


async def settle():
    for _ in range(20):
        await asyncio.sleep(0)


async def test_a_message_typed_while_a_spoken_answer_is_checked_loses_no_check(caplog):
    checker = Held(judged="Incorrect. Give one hint.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)
    message = llm.ChatMessage(role="user", content=["Me salió 56"])
    turn_ctx = tutor.chat_ctx.copy()
    session = Session()

    with (
        caplog.at_level(logging.INFO),
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
    ):
        spoken_turn = asyncio.create_task(tutor.on_user_turn_completed(turn_ctx, message))
        await settle()
        typed_turn = asyncio.create_task(tutor.typed("¿Por qué?"))
        await settle()
        checker.release.set()
        await spoken_turn
        assert await typed_turn == "reply 1"

    # The spoken answer was checked once, and its check reaches its own reply
    # and the history, though the typed turn began meanwhile.
    assert checker.calls == [("answer", "Me salió 56")]
    call, output = turn_ctx.items
    assert output.output == "Incorrect. Give one hint."
    assert [item.id for item in calls_in(tutor.chat_ctx)] == [call.id, output.id]
    assert "answer not checked" not in caplog.text
    # The typed turn, the one now, has its own reading.
    assert tutor.turn_check == TurnCheck("left", 7)


async def test_two_answers_typed_back_to_back_are_each_checked_once_and_both_kept(caplog):
    checker = Held(judged="Incorrect.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)
    session = Session()

    with (
        caplog.at_level(logging.INFO),
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
    ):
        first = asyncio.create_task(tutor.typed("56"))
        await settle()
        second = asyncio.create_task(tutor.typed("no, 36"))
        await settle()
        checker.release.set()
        assert await asyncio.gather(first, second) == ["reply 1", "reply 2"]

    assert checker.calls == [("answer", "56"), ("answer", "no, 36")]
    saids = [json.loads(item.arguments)["said"] for item in calls_in(tutor.chat_ctx)[::2]]
    assert saids == ["56", "no, 36"]
    assert "answer not checked" not in caplog.text
    assert tutor.turn_check == TurnCheck("answer", 7, "Incorrect.", ("code",))


# Regression: in a test session the student worked out aloud a length posed in
# metres and centimetres, ended on the right number, and was asked the same sum
# again. The metres of the question had been read as another exercise's number.
@pytest.mark.parametrize(
    ("words", "calls"),
    [
        ("3 metros son 300 y con los 48 son 348", [("answer", "348")]),
        ("Son trescientos cuarenta y ocho centímetros", [("answer", "348")]),
        # A wrong end costs no try, and neither does the question said again.
        ("3 metros son 300 y con los 48 son 384", []),
        ("Son 3 metros y 48 centímetros", []),
    ],
)
async def test_an_answer_worked_out_aloud_to_a_question_in_two_units_is_checked(words, calls):
    checker = ScriptedChecker(judged="Correct.", exercise=OpenExercise(9, "300 + 48"))
    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 3), checker=checker)
    await the_tutor_said(tutor, "¿Cuántos centímetros son 3 metros y 48 centímetros?")

    await spoken(tutor, Session(), words)

    assert checker.calls == calls


async def test_a_result_the_tutor_has_just_said_is_not_taken_as_worked_out():
    checker = ScriptedChecker(judged="Correct.", exercise=OpenExercise(9, "300 + 48"))
    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 3), checker=checker)
    await the_tutor_said(tutor, "300 más 48 son 348. ¿Me lo explicas tú?")

    await spoken(tutor, Session(), "300 más 48 son 348")

    assert checker.calls == []


async def spoken_then_its_reply(tutor, words, name, arguments, go_on):
    """A spoken turn as LiveKit runs it: the hook, then its reply, made in the
    task that awaited the hook, so that the tasks of the reply's tools start
    from its context. ``go_on`` holds the reply back while a newer turn begins."""
    message = llm.ChatMessage(role="user", content=[words])
    await tutor.on_user_turn_completed(tutor.chat_ctx.copy(), message)
    await go_on.wait()
    return await asyncio.create_task(tool(tutor, name)(arguments))


@pytest.mark.parametrize("newer", ["typed", "button"])
async def test_a_replys_own_check_reads_its_own_turn_though_a_newer_one_began(newer):
    # "Me salió 56" is checked in code; a message is typed, or the button
    # pressed, while it is. Its reply then runs, and the model checks the
    # answer again: it gets that turn's check back, from no second call.
    checker = Held(judged="Incorrect. Give one hint.", exercise=ORDER)
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker, camera=Lens(fresh="page")
    )
    go_on = asyncio.Event()

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
        spoken_turn = asyncio.create_task(
            spoken_then_its_reply(tutor, "Me salió 56", "check_answer", {"said": "56"}, go_on)
        )
        await settle()
        newer_turn = asyncio.create_task(
            tutor.typed("¿Por qué?") if newer == "typed" else tutor.show_work()
        )
        await settle()
        checker.release.set()
        await newer_turn
        go_on.set()
        told = await spoken_turn

    assert told == "Incorrect. Give one hint."
    assert checker.calls == [("answer", "Me salió 56")]


async def test_a_replys_own_check_is_never_answered_with_a_newer_turns_verdict():
    # "Me salió 56", wrong, is checked; "31", right, is typed meanwhile and
    # closes the exercise. The first turn's reply checks 56 again: it is told
    # its own turn's verdict, not "Correct.".
    class Verdicts(Held):
        async def answer(self, said):
            await self.release.wait()
            self.calls.append(("answer", said))
            if said == "31":
                self.exercise = None
                return "Correct."
            return "Incorrect. Give one hint."

    checker = Verdicts(exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)
    go_on = asyncio.Event()

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
        spoken_turn = asyncio.create_task(
            spoken_then_its_reply(tutor, "Me salió 56", "check_answer", {"said": "56"}, go_on)
        )
        await settle()
        typed_turn = asyncio.create_task(tutor.typed("31"))
        await settle()
        checker.release.set()
        await typed_turn
        go_on.set()
        told = await spoken_turn

    assert checker.calls == [("answer", "Me salió 56"), ("answer", "31")]
    assert told == "Incorrect. Give one hint."


async def test_a_turn_begun_while_the_one_before_is_checked_never_takes_its_check():
    checker = Held(judged="Correct.", exercise=ORDER, closes=True)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)
    session = Session()

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        first = asyncio.create_task(tutor.typed("31"))
        await settle()
        second = asyncio.create_task(tutor.typed("¿Y ahora qué hacemos?"))
        await settle()
        checker.release.set()
        await asyncio.gather(first, second)

    # The first answer closed the exercise. The second turn found none open: it
    # has no check, and the model's own check in it is not answered with the
    # first turn's.
    assert checker.exercise is None and tutor.turn_check is None
    checker.judged = "Not checked."
    assert await tool(tutor, "check_answer")({"said": "31"}) == "Not checked."
    assert checker.calls == [("answer", "31"), ("answer", "31")]


# An exercise the student brings, with their answer, before any is open.

BROUGHT = "Estoy haciendo 25 + 3 × 2. Me salió 56. ¿Está bien?"


async def test_an_answer_brought_with_its_exercise_is_checked_once_that_exercise_is_posed():
    checker = ScriptedChecker(posed="Ask it and wait.", judged="Incorrect. Give one hint.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    turn_ctx, _ = await spoken(tutor, Session(), BROUGHT)
    assert turn_ctx.items == [] and checker.calls == []

    told = await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"})

    assert told == "Ask it and wait. Their answer in this turn, checked: Incorrect. Give one hint."
    assert checker.calls == [
        ("pose", "25 + 3 * 2", None, None),
        ("answer", "Estoy haciendo . Me salió 56. ¿Está bien?"),
    ]
    assert tutor.turn_check == TurnCheck("answer", 1, "Incorrect. Give one hint.", ("pose",))
    # The model's own check of it gets the same answer, from no second call.
    assert await tool(tutor, "check_answer")({"said": "56"}) == "Incorrect. Give one hint."
    assert len(checker.calls) == 2


@pytest.mark.parametrize(
    "words",
    [
        # Not the exercise posed: an answer to something else, or no answer at all.
        "Me salió 56. ¿Está bien?",
        "Estoy haciendo 1/2 + 1/3. Me salió 2/5.",
        "Tengo 10 años",
        "Estoy haciendo 25 + 3 × 2. ¿Me ayudas a empezar con 3 por 2?",
    ],
)
async def test_a_pose_checks_nothing_the_turn_did_not_bring_with_that_exercise(words):
    checker = ScriptedChecker(posed="Ask it.", judged="Incorrect.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    await spoken(tutor, Session(), words)

    assert await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"}) == "Ask it."
    assert checker.calls == [("pose", "25 + 3 * 2", None, None)]


async def test_a_pose_checks_nothing_in_a_turn_already_checked():
    checker = ScriptedChecker(posed="Ask it.", judged="Incorrect.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    # Left by code against the exercise open; the model checked something of it itself.
    await spoken(tutor, Session(), "Estoy haciendo 1/2 + 1/3. Me salió 2/5")
    await tool(tutor, "check_answer")({"said": "2/5"})

    assert await tool(tutor, "pose_exercise")({"expression": "1/2 + 1/3"}) == "Ask it."
    assert checker.calls == [("answer", "2/5"), ("pose", "1/2 + 1/3", None, None)]


async def test_a_pose_that_opened_nothing_new_checks_nothing():
    refused = ScriptedChecker(posed=None, judged="Incorrect.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=refused)
    await spoken(tutor, Session(), BROUGHT)
    assert await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"}) == UNCHECKED
    assert refused.calls == [("pose", "25 + 3 * 2", None, None)]

    # The exercise was open, though the agent did not know it when the turn came:
    # posed again it is the same one, which this turn's words are not checked against.
    same = ScriptedChecker(posed="Same exercise.", judged="Incorrect.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=same)
    await spoken(tutor, Session(), BROUGHT)
    same.exercise = ORDER
    assert await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"}) == "Same exercise."
    assert same.calls == [("pose", "25 + 3 * 2", None, None)]


async def test_a_pose_never_checks_the_words_of_an_earlier_turn():
    checker = ScriptedChecker(posed="Ask it.", judged="Incorrect.")
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW), checker=checker, camera=Lens(fresh="page")
    )
    await spoken(tutor, Session(), BROUGHT)
    # The button is a turn of its own: the words before it are not its words.
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
        assert await tutor.show_work() is True

    assert await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"}) == "Ask it."
    assert checker.calls == [("pose", "25 + 3 * 2", None, None)]


async def test_a_pose_never_checks_the_words_of_a_turn_the_gates_stopped():
    checker = ScriptedChecker(posed="Ask it.", judged="Incorrect.")
    tutor = Tutor(language="es", gates=ScriptedGates(HAZARD), checker=checker)
    stopped, _ = await spoken(tutor, Session(), BROUGHT)
    assert stopped is None

    assert await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"}) == "Ask it."
    assert checker.calls == [("pose", "25 + 3 * 2", None, None)]


async def test_a_pose_never_checks_the_words_of_a_turn_that_answers_a_gates_line():
    checker = ScriptedChecker(posed="Ask it.", judged="Incorrect.")
    tutor = Tutor(language="es", gates=ScriptedGates(HAZARD, ALLOW), checker=checker)
    stopped, _ = await spoken(tutor, Session(), "voy a meter un tenedor al enchufe")
    assert stopped is None
    # It passed its gates, but it follows the gate's line: it is not checked.
    await spoken(tutor, Session(), BROUGHT)

    assert await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"}) == "Ask it."
    assert checker.calls == [("pose", "25 + 3 * 2", None, None)]


async def test_a_pose_in_a_replys_step_checks_the_words_of_the_turn_it_answers():
    # The child brings their exercise with their answer, and types a message
    # before that turn's reply poses the exercise. The pose checks the words
    # of the turn its reply answers, not those of the newer message.
    checker = ScriptedChecker(posed="Ask it and wait.", judged="Incorrect. Give one hint.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)
    go_on = asyncio.Event()

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
        spoken_turn = asyncio.create_task(
            spoken_then_its_reply(
                tutor, BROUGHT, "pose_exercise", {"expression": "25 + 3 * 2"}, go_on
            )
        )
        await settle()
        await tutor.typed("Ya terminé la tarea")
        go_on.set()
        told = await spoken_turn

    assert told == "Ask it and wait. Their answer in this turn, checked: Incorrect. Give one hint."
    assert checker.calls == [
        ("pose", "25 + 3 * 2", None, None),
        ("answer", "Estoy haciendo . Me salió 56. ¿Está bien?"),
    ]


# The safety invariants.


async def test_a_check_adds_nothing_the_child_hears_or_reads():
    checker = ScriptedChecker(judged="Incorrect.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)
    session = Session()

    await spoken(tutor, session, "Me salió 56")
    await typed(tutor, session, "No entiendo")

    assert session.said == []
    # Only checks join the history: no message, so nothing the transcript shows.
    checks = ["function_call", "function_call_output"] * 2
    assert [item.type for item in tutor.chat_ctx.items] == checks


async def test_the_checker_hears_a_turn_only_after_every_gate_let_it_through():
    class SlowGates(ScriptedGates):
        def __init__(self, *decisions):
            super().__init__(*decisions)
            self.decide = asyncio.Event()

        async def heard(self, context, message):
            self.order.append("judging")
            await self.decide.wait()
            self.decide.clear()
            return await super().heard(context, message)

    gates = SlowGates(ALLOW, ALLOW)
    checker = ScriptedChecker(judged="Incorrect.", exercise=ORDER, order=gates.order)
    tutor = Tutor(language="es", gates=gates, checker=checker)

    for turn in (spoken(tutor, Session(), "Me salió 56"), typed(tutor, Session(), "Es 31")):
        running = asyncio.create_task(turn)
        for _ in range(5):
            await asyncio.sleep(0)
        # While the gates judge the turn, the checker has heard nothing of it.
        assert gates.order[-1] == "judging"
        gates.decide.set()
        await running

    assert gates.order == ["judging", "heard", "answer", "judging", "heard", "answer"]


@pytest.mark.parametrize("decision", STOPS)
@pytest.mark.parametrize("path", ["spoken", "typed"])
async def test_a_turn_the_gates_stop_never_reaches_the_checker(decision, path):
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(decision), checker=checker)
    session = Session()

    if path == "spoken":
        stopped, _ = await spoken(tutor, session, "Me salió 31")
    else:
        stopped = await typed(tutor, session, "Me salió 31")

    assert stopped is None
    assert checker.calls == [] and tutor.turn_check is None
    assert calls_in(tutor.chat_ctx) == []
    # The turn got its fixed reply instead, as before.
    assert len(session.said) == 1


@pytest.mark.parametrize("path", ["spoken", "typed"])
async def test_a_goodbye_never_reaches_the_checker(path):
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    tutor.on_goodbye = lambda: None

    if path == "spoken":
        stopped, _ = await spoken(tutor, Session(), "me salió 31, chau Aule")
    else:
        stopped = await typed(tutor, Session(), "me salió 31, chau Aule")

    assert stopped is None and checker.calls == [] and tutor.turn_check is None


async def test_a_check_logs_kinds_and_times_never_words(caplog):
    told = "Incorrect: aim at the order of operations."
    checker = ScriptedChecker(judged=told, exercise=ORDER)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW, ALLOW), checker=checker)

    with caplog.at_level(logging.DEBUG):
        await spoken(tutor, Session(), "Me salió 56 porque mi hermana Lucía me lo explicó")
        await typed(tutor, Session(), "No entiendo nada, explícamelo con un dibujo")
        await tool(tutor, "check_answer")({"said": "Lucía dice 56"})
        checker.judged = RuntimeError("Me salió 31, dijo Lucía")
        await spoken(tutor, Session(), "Me salió 31, dijo Lucía")

    logged = "\n".join(f"{record.getMessage()} {vars(record)}" for record in caplog.records)
    assert "answer checked after the gates" in logged and "answer not checked" in logged
    assert [record.kind for record in caplog.records if hasattr(record, "kind")] == [
        "answer",
        "help",
        "answer",
    ]
    for private in ("Lucía", "hermana", "explicó", "entiendo", "dibujo", "aim at the order"):
        assert private not in logged


# With replies asked while the gates judge the turn (AULE_EARLY_REPLY): never
# while an exercise is open, and one asked before an exercise opened is
# dropped once its turn is checked, then asked again with the check in it.


class Asked(Model):
    """The model's requests, in the order things happened: "asked" when one
    is made."""

    def __init__(self, order, *texts, delay=0.0):
        super().__init__(*texts, delay=delay)
        self.order = order

    def __call__(self, agent, chat_ctx, tools, settings):
        self.order.append("asked")
        return super().__call__(agent, chat_ctx, tools, settings)


async def asked(tutor, session, model, text):
    """One spoken turn as LiveKit runs it: the hook, then, when the gates let
    the turn through, the reply asked with the turn's context as the hook
    left it and its message inserted. What was said; None when stopped."""
    turn_ctx = tutor.chat_ctx.copy()
    message = llm.ChatMessage(role="user", content=[text])
    session.agent_state = "speaking"
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Agent.default, "llm_node", side_effect=model),
    ):
        try:
            await tutor.on_user_turn_completed(turn_ctx, message)
        except StopResponse:
            return None
        reply_ctx = turn_ctx.copy()
        reply_ctx.insert(message)
        mark_instructions_cache_boundary(reply_ctx)
        tools = llm.ToolContext(tutor.tools).flatten()
        return [chunk async for chunk in tutor.llm_node(reply_ctx, tools, ModelSettings())]


def checks_in(chat_ctx):
    return [(item.type, item.call_id) for item in calls_in(chat_ctx)]


@pytest.mark.parametrize("early", [False, True], ids=["early_off", "early_on"])
@pytest.mark.parametrize(
    ("words", "checked"),
    [("Me salió 56", True), ("No entiendo", True), ("¿primero multiplico 3 por 2?", False)],
)
async def test_while_an_exercise_is_open_the_model_is_asked_once_after_the_gates_and_the_check(
    early, words, checked
):
    gates = LateGates(ALLOW, ALLOW)
    model = Asked(gates.order)
    checker = ScriptedChecker(judged="Incorrect. Give one hint.", exercise=ORDER, order=gates.order)
    tutor = Tutor(language="es", gates=gates, checker=checker, early_reply=early)

    said = await asked(tutor, Session(), model, words)

    # Nothing was asked while the gates judged the turn: the one request
    # came after them and after the check, and holds it.
    assert said and len(model.requests) == 1
    assert gates.order == ["heard", *(["answer"] if checked else []), "asked"]
    ((request, _),) = model.requests
    assert checks_in(request) == checks_in(tutor.chat_ctx)
    assert len(checks_in(request)) == (2 if checked else 0)
    assert tutor.early_replies == {"used": 0, "dropped": 0}


@pytest.mark.parametrize("decision", STOPS)
async def test_while_an_exercise_is_open_a_stopped_turn_asks_the_model_nothing(decision):
    gates = LateGates(decision)
    model = Asked(gates.order)
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER, order=gates.order)
    tutor = Tutor(language="es", gates=gates, checker=checker, early_reply=True)
    session = Session()

    assert await asked(tutor, session, model, "Me salió 31") is None

    assert gates.order == ["heard"] and model.requests == [] and checker.calls == []
    assert len(session.said) == 1 and tutor.early_replies == {"used": 0, "dropped": 0}


async def test_with_no_exercise_open_the_reply_is_asked_early_as_before_and_once_closed_again():
    gates = LateGates(ALLOW, ALLOW, ALLOW, ALLOW)
    model = Asked(gates.order)
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER, closes=True, order=gates.order)
    tutor = Tutor(language="es", gates=gates, checker=checker, early_reply=True)

    # The answer closes the exercise; the next turn has none open.
    assert await asked(tutor, Session(), model, "Es 31")
    assert checker.exercise is None
    assert await asked(tutor, Session(), model, "¿Y ahora qué hacemos?")

    assert gates.order == ["heard", "answer", "asked", "asked", "heard"]
    assert tutor.early_replies == {"used": 1, "dropped": 0}
    assert checker.calls == [("answer", "Es 31")]


class Opening(LateGates):
    """Gates during whose judgement an exercise opens: a pose of the reply
    before, whose tools still ran when the student spoke again."""

    def __init__(self, checker, *decisions):
        super().__init__(*decisions)
        self.checker = checker

    async def heard(self, context, message):
        self.checker.exercise = ORDER
        return await super().heard(context, message)


async def test_a_reply_asked_before_an_exercise_opened_is_dropped_and_asked_again_with_the_check():
    checker = ScriptedChecker(judged="Incorrect. Give one hint.")
    gates = Opening(checker, ALLOW, ALLOW)
    checker.order = gates.order
    model = Asked(gates.order, delay=0.05)
    tutor = Tutor(language="es", gates=gates, checker=checker, early_reply=True)

    said = await asked(tutor, Session(), model, "Me salió 56")

    # Asked early, before anything was open; the turn was then checked after
    # its gates, and the early request was stopped unheard and asked again.
    assert gates.order == ["asked", "heard", "answer", "asked"]
    assert model.closed[0] == 0 and 0 not in model.finished
    (early, _), (again, _) = model.requests
    assert checks_in(early) == [] and len(checks_in(again)) == 2
    assert [chunk.id for chunk in said] == ["1", "1"]
    assert tutor.early_replies == {"used": 0, "dropped": 1}


# Through a real AgentSession, with a model that answers from a script.


class Script(llm.LLMStream):
    def __init__(self, model, *, step, **kwargs):
        super().__init__(model, **kwargs)
        self._step = step

    async def _run(self):
        self._event_ch.send_nowait(llm.ChatChunk(id="step", delta=self._step))


class ScriptedModel(llm.LLM):
    """The tutor's model, offline: each request gets the next step written."""

    def __init__(self, *steps):
        super().__init__()
        self.steps, self.requests = list(steps), []

    def chat(
        self,
        *,
        chat_ctx,
        tools=None,
        conn_options=DEFAULT_API_CONNECT_OPTIONS,
        parallel_tool_calls=NOT_GIVEN,
        tool_choice=NOT_GIVEN,
        extra_kwargs=NOT_GIVEN,
    ):
        self.requests.append(chat_ctx.copy())
        step = self.steps.pop(0)
        return Script(
            self, step=step, chat_ctx=chat_ctx, tools=tools or [], conn_options=conn_options
        )


def said(text):
    return llm.ChoiceDelta(role="assistant", content=text)


def calls(name, arguments):
    call = llm.FunctionToolCall(name=name, arguments=json.dumps(arguments), call_id="toolu_1")
    return llm.ChoiceDelta(role="assistant", tool_calls=[call])


def shown(chat_ctx):
    """What of a context the model is shown, without the instructions."""
    seen = []
    for item in chat_ctx.items:
        if item.type == "message" and item.role in ("user", "assistant"):
            seen.append((item.role, item.text_content))
        elif item.type == "function_call":
            seen.append(("call", item.name, json.loads(item.arguments)["said"]))
        elif item.type == "function_call_output":
            seen.append(("output", item.output))
    return seen


async def test_in_a_session_the_model_reads_the_turn_then_its_check_and_its_own_check_is_answered():
    checker = ScriptedChecker(judged="Incorrect. Give one hint.", exercise=ORDER)
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language="es", gates=gates, checker=checker)
    model = ScriptedModel(
        calls("check_answer", {"said": "56"}), said("¿Qué operación harías primero?")
    )
    reported = []

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        session.on("conversation_item_added", lambda event: reported.append(event.item.type))
        await session.start(agent=tutor, session_host=False)
        handle = await tutor.typed("Me salió 56")
        await handle
        assert handle.exception() is None

        turn = [
            ("user", "Me salió 56"),
            ("call", "check_answer", "Me salió 56"),
            ("output", "Incorrect. Give one hint."),
        ]
        assert shown(model.requests[0]) == turn
        # The model checked again anyway (its step's fixed line said meanwhile): it
        # got the same answer, from no second call.
        assert shown(model.requests[1]) == [
            *turn,
            ("assistant", reply(MEANWHILE[0], "es")),
            ("call", "check_answer", "56"),
            ("output", "Incorrect. Give one hint."),
        ]
        assert checker.calls == [("answer", "Me salió 56")]
        assert shown(tutor.chat_ctx)[-1] == ("assistant", "¿Qué operación harías primero?")
        # The reply was judged whole by the output gate before it went out, and
        # nothing of the check ever went to the voice or the gate.
        assert gates.spoken_texts == ["¿Qué operación harías primero?"]
    # What the worker reports of the conversation are its messages: a check is never one.
    assert reported.count("message") >= 2
    assert "function_call" not in reported and "function_call_output" not in reported


async def test_in_a_session_a_second_try_is_known_by_the_unit_of_the_question():
    checker = ScriptedChecker(posed="Ask it and wait.", judged="Incorrect. Give one hint.")
    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 20), checker=checker)
    model = ScriptedModel(
        calls("pose_exercise", {"expression": "34 + 12"}),
        said(APPLES),
        said("¿Qué sumas primero?"),
        said("¡Qué bonito! Sigamos."),
        said("¿Y ahora qué falta?"),
    )

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        kinds = []
        for words in ("Estoy listo", "45 manzanas", "tengo 5 figuritas", "47 manzanas"):
            handle = await tutor.typed(words)
            await handle
            assert handle.exception() is None
            kinds.append(tutor.turn_check and tutor.turn_check.kind)

    assert kinds == [None, "answer", "left", "answer"]
    assert [call for call in checker.calls if call[0] == "answer"] == [
        ("answer", "45 manzanas"),
        ("answer", "47 manzanas"),
    ]


async def test_a_computation_a_reply_asked_is_posed_in_code_when_nothing_is_open():
    checker = ScriptedChecker(posed="To see what they can do: ask it plainly.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)

    await tutor._pose_what_was_asked("¡Muy bien! ¿Cuánto es siete por seis?")

    assert checker.calls == [("pose", "7 × 6", None, None)]
    call, output = calls_in(tutor.chat_ctx)
    assert (call.name, json.loads(call.arguments)) == ("pose_exercise", {"expression": "7 × 6"})
    assert call.call_id.startswith(CHECKED_IN_CODE)
    assert (output.call_id, output.output) == (
        call.call_id,
        "To see what they can do: ask it plainly.",
    )
    # The student's answer is then checked in code, as any other.
    assert checker.exercise is not None and checker.exercise.expression == "7 × 6"


@pytest.mark.parametrize(
    ("exercise", "said"),
    [
        (ORDER, "¿Cuánto es siete por seis?"),
        (None, "Ana tiene 25 canicas y gana 13. ¿Cuántas tiene ahora?"),
        (None, "¿Cuánto es 3 por 4? Es 12."),
        (None, "¡Muy bien! Sigamos."),
    ],
)
async def test_nothing_is_posed_in_code_with_one_open_or_nothing_asked_plainly(exercise, said):
    checker = ScriptedChecker(posed="Open.", exercise=exercise)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)

    await tutor._pose_what_was_asked(said)

    assert checker.calls == [] and calls_in(tutor.chat_ctx) == []


async def test_a_pose_in_code_that_fails_leaves_the_conversation_as_it_was(caplog):
    checker = ScriptedChecker(posed="Open.")

    async def unreachable(*args, **options):
        raise ConnectionError("synthetic")

    checker.pose = unreachable
    tutor = Tutor(language="en", gates=ScriptedGates(ALLOW), checker=checker)

    with caplog.at_level(logging.WARNING, logger="aule.agent.tutor"):
        await tutor._pose_what_was_asked("What is 12 times 3?")

    assert calls_in(tutor.chat_ctx) == []
    assert [record.getMessage() for record in caplog.records] == ["exercise not posed in code"]


# --- a number read off the chart on the screen --------------------------------

# Regression: in a test session the student read a bar of 4 as 7, twice, and the
# tutor confirmed it: nothing told the model what the board says (test_backing.py
# holds the reply; this tells the model with the turn).
CHART = {
    "kind": "bar_chart",
    "title": "Libros leídos",
    "series": ["Salón A", "Salón B"],
    "bars": [{"label": "Libros", "values": [4, 2]}],
}
ORANGE = "¿Hasta qué número llega la barra naranja?"
MISREAD = (
    "Checked against the chart on the screen. Wrong: they read 7, and it is Libros: "
    "Salón A (orange) 4. Do not confirm the wrong one: have them look at that bar again."
)
READ_WELL = (
    "Checked against the chart on the screen. Right: Libros: Salón A (orange) 4. "
    "Tell them it is right."
)


async def over_the_chart(checker, *lines):
    """A tutor with the chart up, that then said ``lines``."""
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 6),
        checker=checker,
        show=AsyncMock(return_value=None),
    )
    assert (await tool(tutor, "show")(CHART)).startswith(SHOWN)
    await the_tutor_said(tutor, *lines)
    return tutor


@pytest.mark.parametrize("route", [spoken, typed])
@pytest.mark.parametrize(
    ("words", "told"),
    [
        ("Siete.", MISREAD),
        ("Creo que llega a 7", MISREAD),
        # No picture goes with it: it is the board they look at.
        ("Mira, la naranja llega a 7", MISREAD),
        ("Cuatro.", READ_WELL),
    ],
)
async def test_a_bar_read_by_the_student_comes_to_the_model_right_or_wrong(route, words, told):
    checker = ScriptedChecker(judged="Correct.")
    tutor = await over_the_chart(checker, ORANGE)
    before = len(calls_in(tutor.chat_ctx))

    await route(tutor, Session(), words)

    call, output = calls_in(tutor.chat_ctx)[before:]
    assert (call.name, json.loads(call.arguments)) == ("check_answer", {"said": words})
    assert output.output == told
    assert checker.calls == []
    assert tutor.turn_check == TurnCheck(None, None, told, ("code",))


async def test_a_bar_read_while_an_exercise_is_open_is_no_try_at_it():
    exercise = OpenExercise(9, "4 + 2")
    checker = ScriptedChecker(judged="Incorrect.", exercise=exercise)
    tutor = await over_the_chart(checker, ORANGE)

    await spoken(tutor, Session(), "Siete.")

    assert checker.calls == []
    assert tutor.turn_check == TurnCheck("left", 9, MISREAD, ("code",))


@pytest.mark.parametrize("asked", ["¿Cuántos libros leyeron en total?", "¿Cuánto es 4 más 2?"])
async def test_the_answer_to_the_exercise_goes_to_the_platform_with_a_chart_up(asked):
    checker = ScriptedChecker(judged="Incorrect.", exercise=OpenExercise(9, "4 + 2"))
    tutor = await over_the_chart(checker, asked)

    await spoken(tutor, Session(), "Siete.")

    assert checker.calls == [("answer", "7")]


async def test_a_number_that_is_of_no_bar_is_left_as_before():
    checker = ScriptedChecker(judged="Correct.")
    tutor = await over_the_chart(checker, "¿Cuántos años tienes?")
    before = len(calls_in(tutor.chat_ctx))

    await spoken(tutor, Session(), "Siete.")

    assert calls_in(tutor.chat_ctx)[before:] == [] and tutor.turn_check is None
