"""A learner's own arithmetic, verified in code while nothing is registered
with the checker.

The team's test session of 2026-11-30, with a synthetic fourth-grader and
typed turns: they brought 47 × 36 as homework, the tutor never registered it,
pointed at the sum when the wrong step was 7 × 36, refused the right 1692
three times, and read the checker's refusal (409, no exercise open) as "carry
on by yourself". The parent's summary and a memory then said the child could
not add 1440 and 252.
"""

import json
import logging
import time

import pytest
from livekit.agents import AgentSession, llm
from test_checks import ScriptedModel, calls, calls_in, said, shown, spoken, typed
from test_tutor import ALLOW, HAZARD, ScriptedChecker, ScriptedGates, Session, tool

from aule_agent import claims
from aule_agent.claims import Checked, Fact
from aule_agent.next_step import LINES
from aule_agent.replies import MEANWHILE, reply
from aule_agent.tutor import CHECKED_IN_CODE, UNCHECKED, OpenExercise, Tutor

# The session as it went: the tutor's lines as production said them, without
# the test student's name. ASKED stands for the tutor's question before them.
ASKED = "¡Buena idea partirlo! Primero, ¿cuánto es 10 por 36?"
SLIPPED = "360. y 40 x 36 es 1440 y 7 x 36 es 152, entonces 47 x 36 = 1592, verdad?"
AT_THE_SUM = (
    "Tu idea de partir el 47 en 40 y 7 es correcta. Ahora revisa la suma: 1440 más 152, "
    "¿cuánto te da?"
)
FIXED = "ah 7 x 36 es 252. entonces es 1692"
ADD_AGAIN = (
    "Fíjate que corregiste el 7 por 36. Ahora vuelve a sumar 1440 más 252, con calma, y dime "
    "cuánto te da."
)
INSISTS = "pero está bien 1692 o no?? dime si o no"
NOT_YET = "Todavía no. Revisa la suma de 1440 más 252 y dime cuánto te da."
UNITS = "Revisa bien: 1440 más 252. Empieza sumando las unidades, 0 más 2, y dime qué te da."

# A test session of 2026-12-23, with a synthetic sixth-grader: 25 for 25 % of
# 80, worked out well from the wrong parts. The model's objection was replaced
# by "Sí, está bien: 20 más 5 es 25.", and she went on with 25.
PARTS = (
    "Sí, el 25 % de 80 son 20 unidades. Ahora usa tus partes del 10 % y del 5 %: ¿cuánto sería "
    "el 25 %, sumando 10 %, 10 % y 5 %?"
)
TOO_MANY = "Creo que serían 25 unidades, ¿no? Porque 20 más 5 son 25."
BOXES = "Hay 3 cajas con 12 lápices cada una. ¿Cuántos lápices hay?"

RIGHT_NOW = "tell them now that it is right"


class Unregistered(ScriptedChecker):
    """The platform as it answered that session: no exercise was ever posed,
    so every answer sent to it was refused (409), which the agent reads as
    nothing."""

    def __init__(self):
        super().__init__(posed=None, judged=None)


async def tutor_with(*lines, checker=None, gates=None, language="es"):
    """A tutor whose conversation so far is ``lines``, the tutor's first."""
    tutor = Tutor(
        language=language,
        gates=gates or ScriptedGates(*[ALLOW] * 8),
        checker=Unregistered() if checker is None else checker,
    )
    chat = tutor.chat_ctx.copy()
    for index, line in enumerate(lines):
        chat.add_message(role="assistant" if index % 2 == 0 else "user", content=line)
    await tutor.update_chat_ctx(chat)
    return tutor


def told_in(turn_ctx):
    """What the model reads of a check made in code, in the turn's request."""
    call, output = calls_in(turn_ctx)
    assert (call.type, call.name) == ("function_call", "check_answer")
    assert call.call_id.startswith(CHECKED_IN_CODE) and not output.is_error
    return output.output


# 1. A right final answer to a problem the child brought is verified in its turn.


@pytest.mark.parametrize(
    ("before", "words", "right"),
    [
        ((ASKED, SLIPPED, AT_THE_SUM), FIXED, "Right: 7 × 36 = 252; 47 × 36 = 1692."),
        (
            (ASKED, SLIPPED, AT_THE_SUM, FIXED, ADD_AGAIN),
            INSISTS,
            "Right: 1440 + 252 = 1692; 47 × 36 = 1692.",
        ),
        (
            (ASKED, SLIPPED, AT_THE_SUM, FIXED, ADD_AGAIN, INSISTS, NOT_YET),
            "1692",
            "Right: 1440 + 252 = 1692; 47 × 36 = 1692.",
        ),
    ],
)
async def test_the_right_answer_to_their_own_problem_is_verified_in_the_turn_they_give_it(
    before, words, right
):
    tutor = await tutor_with(*before)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    told = told_in(turn_ctx)
    assert right in told and "Wrong" not in told and RIGHT_NOW in told
    # Nothing was registered, so the platform was asked nothing: it would refuse.
    assert tutor._checker.calls == []


async def test_a_typed_right_answer_is_verified_before_its_reply_is_asked():
    tutor, session = await tutor_with(ASKED, SLIPPED, AT_THE_SUM), Session()

    assert await typed(tutor, session, FIXED) == "reply 1"

    call, output = calls_in(tutor.chat_ctx)
    assert json.loads(call.arguments) == {"said": FIXED}
    assert "Right: 7 × 36 = 252; 47 × 36 = 1692." in output.output


async def test_the_models_own_check_of_a_verified_turn_gets_the_verdict_not_a_refusal():
    # The last turn of that session: the model called check_answer, the platform
    # answered 409, and the model read "Not checked: carry on by yourself."
    tutor = await tutor_with(ASKED, SLIPPED, AT_THE_SUM, FIXED, ADD_AGAIN, INSISTS, NOT_YET)
    await spoken(tutor, Session(), "1692")

    told = await tool(tutor, "check_answer")({"said": "1692"})

    assert "Right: 1440 + 252 = 1692; 47 × 36 = 1692." in told and RIGHT_NOW in told
    assert tutor._checker.calls == []


async def test_the_models_own_check_is_verified_in_code_when_the_platform_has_nothing_open():
    # A number cut by a pause may be two: it is left to the model, which passes it in digits.
    tutor = await tutor_with(ASKED, SLIPPED, AT_THE_SUM, FIXED, ADD_AGAIN)
    turn_ctx, _ = await spoken(tutor, Session(), "mil seiscientos... noventa y dos")
    assert calls_in(turn_ctx) == []

    told = await tool(tutor, "check_answer")({"said": "1692"})

    assert "Right: 1440 + 252 = 1692; 47 × 36 = 1692." in told
    # The platform was asked first, as before, and could not tell.
    assert tutor._checker.calls == [("answer", "1692")]
    # Asked again in the same turn, it gets the same answer from no second call.
    assert await tool(tutor, "check_answer")({"said": "1692"}) == told
    assert tutor._checker.calls == [("answer", "1692")]


@pytest.mark.parametrize("judged", [None, RuntimeError("down"), TimeoutError()])
async def test_a_check_that_could_not_run_is_told_as_no_verdict(judged):
    # Refused, unreachable or nothing registered: the model reads that it is
    # not a verdict, never something to turn into "not yet".
    checker = ScriptedChecker(judged=judged)
    tutor = await tutor_with("¿Cuántas manzanas le quedan a Ana?", checker=checker)
    await spoken(tutor, Session(), "le quedan cinco")

    told = await tool(tutor, "check_answer")({"said": "5"})

    assert told == UNCHECKED
    assert told.startswith("Not verifiable") and "no verdict" in told
    assert 'wrong or "not yet"' in told


async def test_an_answer_to_one_of_the_lines_on_the_board_is_verified():
    tutor = await tutor_with("Mira la pizarra. ¿Cuánto da la segunda?")
    chat = tutor.chat_ctx.copy()
    board = {"kind": "steps", "title": "Reto 5", "lines": ["7 x 36", "40 x 36"]}
    chat.insert(
        [
            llm.FunctionCall(call_id="toolu_1", name="show", arguments=json.dumps(board)),
            llm.FunctionCallOutput(call_id="toolu_1", name="show", output="ok", is_error=False),
        ]
    )
    await tutor.update_chat_ctx(chat, exclude_invalid_function_calls=False)

    turn_ctx, _ = await spoken(tutor, Session(), "1440")

    assert "Right: 40 × 36 = 1440." in calls_in(turn_ctx)[-1].output


# 2. The wrong step is the one pointed at, never a step that is right.


async def test_the_wrong_step_is_named_and_the_right_ones_are_not_doubted():
    tutor = await tutor_with(ASKED)

    turn_ctx, _ = await spoken(tutor, Session(), SLIPPED)

    told = told_in(turn_ctx)
    assert "Right: 10 × 36 = 360; 40 × 36 = 1440." in told
    assert "Wrong: 7 × 36 = 152; 47 × 36 = 1592." in told
    assert "Point them at the first wrong one without saying its result" in told
    assert "do not question the right ones" in told
    # No result the child did not give: the tutor still cannot hand it out.
    assert "252" not in told and "1692" not in told


# 3. What the family's summary is written from never refuses a verified answer.


@pytest.mark.parametrize("refusal", [ADD_AGAIN, NOT_YET, UNITS])
async def test_a_reply_that_refuses_a_verified_answer_is_not_said_kept_or_reported(refusal):
    # The review that writes the parent's summary and the memories reads only
    # the conversation the worker reports: the messages added to it.
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = await tutor_with(ASKED, SLIPPED, AT_THE_SUM, FIXED, ADD_AGAIN, gates=gates)
    model, reported = ScriptedModel(said(refusal)), []

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        session.on(
            "conversation_item_added",
            lambda event: (
                event.item.type == "message"
                and reported.append((event.item.role, event.item.text_content))
            ),
        )
        await session.start(agent=tutor, session_host=False)
        handle = await tutor.typed(INSISTS)
        await handle
        assert handle.exception() is None

    confirmed = f"Sí, está bien: 47 por 36 es 1692. {LINES['es']['unsure'][0]}"
    assert shown(tutor.chat_ctx)[-1] == ("assistant", confirmed)
    assert reported[-2:] == [("user", INSISTS), ("assistant", confirmed)]
    # The output gate judged what is said, as it judges any reply.
    assert gates.spoken_texts[-1] == confirmed
    assert not any(refusal in (text or "") for _, text in reported)


async def test_a_reply_that_confirms_a_verified_answer_is_said_as_the_model_wrote_it():
    tutor = await tutor_with(ASKED, SLIPPED, AT_THE_SUM, FIXED, ADD_AGAIN)
    confirms = "¡Sí, 1692! Corregiste muy bien el 7 por 36."
    model = ScriptedModel(said(confirms))

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        await (await tutor.typed(INSISTS))

        # The model read the turn and then its verdict, as its own check.
        assert shown(model.requests[0])[-3:-1] == [
            ("user", INSISTS),
            ("call", "check_answer", INSISTS),
        ]
    # With what comes next after it, which it did not ask.
    assert shown(tutor.chat_ctx)[-1] == ("assistant", f"{confirms} {LINES['es']['unsure'][0]}")


async def test_a_reply_to_a_turn_with_a_wrong_step_is_the_models_to_word():
    # Only a turn in which everything stated was right is held to its verdict.
    tutor = await tutor_with(ASKED)
    model = ScriptedModel(said("Casi. Revisa 7 por 36: ¿cuánto te da?"))

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        await (await tutor.typed(SLIPPED))

    assert shown(tutor.chat_ctx)[-1] == ("assistant", "Casi. Revisa 7 por 36: ¿cuánto te da?")


async def test_a_reply_that_says_a_right_sum_is_not_the_answer_is_said_as_written():
    tutor = await tutor_with(PARTS)
    doubts = "Todavía no: 20 más 5 son 25, pero ¿cuántas unidades son el 10 % y el 5 %?"
    model = ScriptedModel(said(doubts))

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        await (await tutor.typed(TOO_MANY))

    assert tutor._turn.verified.right
    assert shown(tutor.chat_ctx)[-1] == ("assistant", doubts)


async def test_a_check_the_model_makes_itself_holds_its_reply_to_the_verdict_too():
    tutor = await tutor_with(ASKED, SLIPPED, AT_THE_SUM, FIXED, ADD_AGAIN)
    model = ScriptedModel(calls("check_answer", {"said": "1692"}), said(UNITS))

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        await (await tutor.typed("mil seiscientos... noventa y dos"))

    heard = [line for role, *line in shown(tutor.chat_ctx) if role == "assistant"]
    confirmed = f"Sí, está bien: 47 por 36 es 1692. {LINES['es']['unsure'][0]}"
    assert heard[-2:] == [[reply(MEANWHILE[0], "es")], [confirmed]]


# 4. What works today stays as it is.


async def test_an_answer_to_an_open_exercise_goes_to_the_platform_as_before():
    checker = ScriptedChecker(judged="Correct.", exercise=OpenExercise(7, "47 x 36"))
    tutor = await tutor_with("¿Cuánto es 47 por 36?", checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "47 x 36 = 1692")

    assert checker.calls == [("answer", "= 1692")]
    assert told_in(turn_ctx) == "Correct."


async def test_while_the_tutor_is_on_its_exercise_nothing_else_is_verified_here():
    # Reasoning with the exercise's own numbers is the model's to check with
    # the platform, as before: a verdict here could keep it from doing so.
    checker = ScriptedChecker(judged="Incorrect.", exercise=OpenExercise(7, "25 + 3 * 2"))
    tutor = await tutor_with("¿Cuánto es 25 + 3 × 2?", checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "3 x 2 = 6 y 25 + 6 = 32")

    assert calls_in(turn_ctx) == [] and checker.calls == []
    assert await tool(tutor, "check_answer")({"said": "32"}) == "Incorrect."


async def test_a_reasoning_that_ends_on_the_exercises_result_goes_to_the_platform():
    # It is the platform that says it is right, and not the check made here.
    checker = ScriptedChecker(judged="Correct.", exercise=OpenExercise(7, "25 + 3 * 2"))
    tutor = await tutor_with("¿Cuánto es 25 + 3 × 2?", checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "3 x 2 = 6 y 25 + 6 = 31")

    assert checker.calls == [("answer", "31")]
    assert told_in(turn_ctx) == "Correct."


async def test_off_its_exercise_the_learners_own_work_is_verified_and_the_exercise_stays_open():
    # An exercise posed earlier stays open behind homework the child brings.
    checker = ScriptedChecker(judged="Correct.", exercise=OpenExercise(7, "3/4 + 1/8"))
    tutor = await tutor_with(ASKED, SLIPPED, AT_THE_SUM, checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), FIXED)

    assert "Right: 7 × 36 = 252; 47 × 36 = 1692." in told_in(turn_ctx)
    assert checker.calls == [] and checker.exercise == OpenExercise(7, "3/4 + 1/8")
    # The model's own check gets that same verdict: the platform's is of 3/4 + 1/8.
    assert await tool(tutor, "check_answer")({"said": "1692"}) == told_in(turn_ctx)
    assert checker.calls == []


@pytest.mark.parametrize("probe", [True, False])
async def test_the_open_exercises_own_answer_is_never_told_here(probe):
    # The platform counts the try, and says nothing of right or wrong while it
    # finds the level: its exercise is left to it, the rest is verified.
    posed = OpenExercise(7, "7 x 36", probe=probe)
    tutor = await tutor_with(ASKED, SLIPPED, AT_THE_SUM, checker=ScriptedChecker(exercise=posed))

    turn_ctx, _ = await spoken(tutor, Session(), FIXED)

    told = told_in(turn_ctx)
    assert "Right: 47 × 36 = 1692." in told and "252" not in told


async def test_a_turn_that_waits_for_its_exercise_to_be_posed_is_left_as_before():
    # The answer comes in a sentence of its own: the exercise is posed, and
    # the platform judges it (``Tutor._checked_after_a_pose``).
    tutor = await tutor_with(checker=ScriptedChecker(posed="Ask it and wait.", judged="Incorrect."))

    turn_ctx, _ = await spoken(tutor, Session(), "Estoy haciendo 25 + 3 × 2. Me salió 56.")

    assert calls_in(turn_ctx) == []
    told = await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"})
    assert told == "Ask it and wait. Their answer in this turn, checked: Incorrect."


async def after_a_line(stopped):
    """A tutor whose last word was a gate's line: for a turn it stopped, or in
    place of a reply of its own."""
    tutor = await tutor_with(ASKED, gates=ScriptedGates(HAZARD, ALLOW) if stopped else None)
    if stopped:
        assert (await spoken(tutor, Session(), "voy a meter un tenedor al enchufe"))[0] is None
    else:
        chat = tutor.chat_ctx.copy()
        chat.add_message(role="assistant", content=reply("redirect", "es"))
        await tutor.update_chat_ctx(chat)
    return tutor


@pytest.mark.parametrize("stopped", [True, False])
async def test_a_turn_after_a_gates_line_is_read_on_its_own(stopped):
    # What it says may answer the gate's line, so nothing said before is at
    # hand: «360» alone would be right for «10 por 36», asked before the line.
    alone, _ = await spoken(await after_a_line(stopped), Session(), "360")
    assert calls_in(alone) == []

    # What it states whole is their own arithmetic all the same.
    words = "10 x 36 = 350, entonces 47 x 36 = 1692"
    whole, _ = await spoken(await after_a_line(stopped), Session(), words)
    told = told_in(whole)
    assert "Right: 47 × 36 = 1692." in told and "Wrong: 10 × 36 = 350." in told

    # And right as it is, nobody knows here whether it is what was asked.
    tutor = await after_a_line(stopped)
    await spoken(tutor, Session(), "12 x 12 = 144")
    assert tutor._turn.verified.right and not tutor._turn.verified.direct


async def test_without_a_checker_nothing_is_verified_here():
    # As in a session the engine runs, which poses and grades its own exercises.
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW))

    turn_ctx, _ = await spoken(tutor, Session(), "7 x 36 = 252")

    assert calls_in(turn_ctx) == []


async def test_the_log_says_how_many_results_were_verified_and_never_which(caplog):
    tutor = await tutor_with(ASKED)
    with caplog.at_level(logging.INFO, logger="aule.agent.tutor"):
        await spoken(tutor, Session(), SLIPPED)

    (record,) = [r for r in caplog.records if r.message == "own arithmetic verified"]
    assert record.results == 4
    # Nothing else is logged with it: no words, operations or verdicts.
    extra = set(vars(record)) - set(vars(logging.makeLogRecord({}))) - {"message"}
    assert extra == {"results"}


# What is read as theirs, and what is left unjudged.


def facts(words, theirs=(), tutors=(), language="es", **more):
    checked = claims.check(words, list(theirs), list(tutors), language, **more)
    return [(fact.expression, fact.said, fact.right) for fact in checked.facts]


@pytest.mark.parametrize(
    ("words", "expected"),
    [
        ("7 x 36 = 252", [("7 × 36", "252", True)]),
        ("7x36=252", [("7 × 36", "252", True)]),
        ("7 X 36 es 252", [("7 × 36", "252", True)]),
        ("7 por 36 me da 252", [("7 × 36", "252", True)]),
        ("7×36=253.", [("7 × 36", "253", False)]),
        ("12 dividido entre 4 es 3", [("12 ÷ 4", "3", True)]),
        ("3/4 - 1/8 = 5/8", [("3/4 − 1/8", "5/8", True)]),
        ("3/4 menos 1/8 son 4/8", [("3/4 − 1/8", "4/8", False)]),
        ("1/2 + 1/4 = 0,75", [("1/2 + 1/4", "0,75", True)]),
        ("(40 + 7) x 36 = 1692", [("(40 + 7) × 36", "1692", True)]),
        ("6 : 8 son 3 cuartos", [("6 ÷ 8", "3/4", True)]),
        ("3 x 4 son 12 manzanas", [("3 × 4", "12", True)]),
        ("3 x 4 son 13 manzanas", [("3 × 4", "13", False)]),
        ("7 x 36 es 152 creo", [("7 × 36", "152", False)]),
        # A chain of equal sides, and a result written on into the next step.
        (
            "47 x 36 = 40 x 36 + 7 x 36 = 1692",
            [("47 × 36", "40 × 36 + 7 × 36", True), ("40 × 36 + 7 × 36", "1692", True)],
        ),
        ("5 x 3 = 15 + 2 = 17", [("5 × 3", "15", True), ("15 + 2", "17", True)]),
        ("5 x 3 = 16 + 2 = 18", [("5 × 3", "16 + 2", False), ("16 + 2", "18", True)]),
    ],
)
def test_a_result_given_for_an_operation_is_right_or_wrong(words, expected):
    assert facts(words) == expected


def test_english_is_read_the_same_way():
    words = "I think 7 times 36 is 252, so 47 times 36 is 1592"
    assert facts(words, language="en") == [("7 × 36", "252", True), ("47 × 36", "1592", False)]


@pytest.mark.parametrize(
    "words",
    [
        # Division with a remainder, and a decimal cut or rounded.
        "25 entre 4 es 6 y sobra 1",
        "10 : 3 = 3,33",
        "2 : 3 = 0,67",
        # A mixed number, an amount that goes on.
        "7 : 2 = 3 1/2",
        "7 : 2 = 3 y 1/2",
        "3 + 3,5 es 6 y medio",
        "2 : 8 es 1 de 4",
        # A thousands separator is a decimal point to some and not to others.
        "40 x 36 = 1.440",
        "40 x 36 = 1,440",
        # A negative result, algebra, a date, a number that counts something else.
        "3 - 5 = -2",
        "2x + 3 = 11",
        "el 30-11-2026 es feriado",
        "47 x 36 son 2 multiplicaciones",
        # The answer in a sentence of its own waits for its exercise to be posed.
        "Estoy haciendo 25 + 3 × 2. Me salió 56. ¿Está bien?",
        "Me salió 31",
    ],
)
def test_what_cannot_be_judged_exactly_is_left_unjudged_never_called_wrong(words):
    assert facts(words) == []


@pytest.mark.parametrize(
    ("words", "language", "wrong"),
    [
        ("40 menos 28 son 14 patas de más", "es", ("40 − 28", "14")),
        ("si todos fueran cuyes, 10 por 4 son 48 patas, seguro", "es", ("10 × 4", "48")),
        ("5 más 4 son 10 cabezas, ¿no?", "es", ("5 + 4", "10")),
        ("20 entre 4 son 6 bolsas y ya", "es", ("20 ÷ 4", "6")),
        ("3 por 4,20 son 12,80 soles", "es", ("3 × 4,20", "12,80")),
        ("3/4 menos 1/8 son 4/8 litros", "es", ("3/4 − 1/8", "4/8")),
        ("40 menos 28 son 14 porque presté", "es", ("40 − 28", "14")),
        ("7 times 6 is 48 candies", "en", ("7 × 6", "48")),
    ],
)
def test_a_slip_said_with_what_it_counts_is_a_mistake_all_the_same(words, language, wrong):
    assert facts(words, language=language) == [(*wrong, False)]


@pytest.mark.parametrize(
    "words",
    [
        # Another unit, the steps, pairs.
        "30 más 30 son 1 hora",
        "5 por 200 son 1 kilo",
        "47 x 36 son 5 pasos",
        "4 más 2 son 3 pares",
        "11 más 3 son 2 pm",
        # As many as it takes, and rounded for what it counts.
        "25 entre 4 son 7 autos",
        "7,5 más 3 son 11 soles",
        # A part of the result, and what a story comes to as it is told.
        "8 más 7 son 10 más otros 5",
        "5 más 3 por 2 son 16 patas",
        # One of the operation's own numbers, and nothing to be near of.
        "6 entre 2 son 2 partes",
        "5 menos 5 son 1 manzana",
    ],
)
def test_a_number_that_counts_something_else_is_left_unjudged(words):
    assert facts(words) == []


@pytest.mark.parametrize(
    "words",
    [
        # All right, and "8 + 5 = 17", "5 + 1 = 11" or "40 ÷ 2 = 30" would not be.
        "tenía 20 soles menos 8 más 5 son 17",
        "tenía 20 soles, menos 8 más 5 son 17 soles",
        "corrí 2 vueltas por 5 más 1 me sale 11 vueltas",
        "100 soles menos 40 entre 2 me da 30",
        "veinte soles menos 8 más 5 son 17",
    ],
)
def test_the_end_of_a_longer_operation_is_not_called_wrong(words):
    assert facts(words) == []


@pytest.mark.parametrize(
    "words",
    [
        "4 por 4 son 16 patas más 6 por 2 son 13",
        "4 por 4 son 16, más 6 por 2 son 13 patas",
        "Cuyes: 4 por 4 son 16 patas. Más 6 por 2 son 13",
        "4 por 4 son 16. Es más, 6 por 2 son 13",
    ],
)
def test_a_sign_between_two_whole_operations_hides_neither(words):
    assert facts(words) == [("4 × 4", "16", True), ("6 × 2", "13", False)]


@pytest.mark.parametrize(
    "changed",
    [
        "14 patas, no, 12 patas",
        "14 patas de más, no, 12",
        "14 patas no espera 12 patas",
        "14 patas. Ay no, me equivoqué, son 12",
    ],
)
def test_a_slip_they_put_right_after_its_noun_is_no_mistake(changed):
    assert facts(f"40 menos 28 son {changed}") == [("40 − 28", "12", True)]
    assert facts("40 menos 28 son 14 patas, digo, doce patas") == []


@pytest.mark.parametrize(
    "words",
    [
        # All right, and "20 × 5 = 21" or "500 × 2 = 5000" would not be.
        "4 con 20 por 5 son 21",
        "4 soles 20 por 5 son 21",
        "cuatro soles con 20 por 5 son 21",
        "4 soles y 20 por 5 son 21",
        "2 metros 50 por 2 son 5",
        "una hora 30 por 2 son 3",
        "2 mil 500 por 2 son 5000",
        "3 coma 5 por 2 es 7",
        "veinte 5 por 2 son 50",
        "1 y 1/2 por 2 son 3",
        "2 enteros 1/2 por 2 son 5",
        # Wrong, and "12 ÷ 3 = 4" would not be.
        "12 entre 3 son 4 soles 20",
        "10 menos 4 con 20 son 6",
    ],
)
def test_an_amount_said_in_two_parts_is_not_read_by_one_of_them(words):
    assert facts(words) == []


def test_part_of_an_amount_confirms_no_answer():
    assert facts("100", theirs=["tengo que hacer 4 con 20 por 5"]) == []
    assert facts("6", theirs=["tengo que hacer 10 menos 4 con 20"]) == []
    assert facts("me sale 4 con 20", theirs=["4 por 5"]) == []
    assert facts("4 dollars 20 times 5 is 21", language="en") == []


def test_two_things_said_in_a_sentence_are_still_two():
    assert facts("7 por 4 son 28 y 3 por 2 son 7") == [("7 × 4", "28", True), ("3 × 2", "7", False)]
    assert facts("7 por 4 son 28 patas y 3 por 2 son 6") == [
        ("7 × 4", "28", True),
        ("3 × 2", "6", True),
    ]
    assert facts("empiezo con 20 por 5 es 100") == [("20 × 5", "100", True)]
    assert facts("4 soles, 20 por 5 es 100") == [("20 × 5", "100", True)]


@pytest.mark.parametrize(
    ("words", "language"),
    [
        ("8 por 7 son 54, no, 56", "es"),
        ("8 por 7 son 54. No, espera, son 56", "es"),
        ("8 por 7 son 52, no, 54... perdón, 56", "es"),
        ("8 por 7 son 54 digo 56", "es"),
        ("8 por 7 son 54... ay no, me equivoqué, me da 56", "es"),
        ("8 por 7 son 54, digo, 8 por 7 son 56", "es"),
        ("7 por 8 son 54. No, 8 por 7 son 56", "es"),
        ("8 times 7 is 54, sorry, 56", "en"),
        ("8 times 7 is 54, no wait, it's 56", "en"),
    ],
)
def test_a_result_they_put_right_in_the_same_turn_is_no_mistake(words, language):
    assert facts(words, language=language) == [("8 × 7", "56", True)]


def test_a_right_result_they_change_for_another_is_not_told_as_right():
    asked = "¿Cuánto es 8 por 7?"
    assert facts("8 por 7 son 56, no, 54") == []
    assert facts("56, no, 54", tutors=[asked], last=asked) == []
    assert facts("54, no, 56", tutors=[asked], last=asked) == [("8 × 7", "56", True)]
    assert facts("8 por 7 son 56, digo, 8 por 7 son 54") == [("8 × 7", "54", False)]
    # What counts something else takes the place of nothing, nor does what
    # answers another question.
    assert facts("8 por 7 son 56. Espera, 12 cajas") == [("8 × 7", "56", True)]
    asked = "¿Cuánto es 8 por 7? ¿Y 3 por 4?"
    for both in ("8 por 7 son 56. Espera, 12", "56, espera, 12"):
        assert facts(both, tutors=[asked], last=asked) == [
            ("8 × 7", "56", True),
            ("3 × 4", "12", True),
        ]
    # Changed for the whole part, for a rounding or for one cut in two: nothing to tell.
    assert facts("10 entre 3 son 4, no, 3") == facts("10 : 3 = 4, no, 3.33") == []
    assert facts("8 por 7 son 54, no, cincuenta... y seis") == []
    assert facts("8 por 7 son 54, no, cincuenta y seis") == [("8 × 7", "56", True)]


@pytest.mark.parametrize("again", [", no", " ay no,", " espera no", " 54, no,"])
def test_a_change_of_mind_that_goes_on_and_on_is_read_at_once(again):
    # Read with one pattern, twenty of them held the event loop for seconds.
    started = time.perf_counter()
    assert facts(f"8 por 7 son 54{again * 500} x 57") == facts(f"8 por 7 son 54{again} x 57")
    assert time.perf_counter() - started < 1


@pytest.mark.parametrize(
    "words",
    [
        "2 por 3 son 5 y tengo 6 cajas",
        "2 por 3 son 5, 6 cajas",
        "2 por 3 son 5. Son 6 cajas",
        "2 x 3 = 5\n6",
        "2 por 3 son 5, no 6",
        "2 por 3 son 5, ¿no? Son 6",
        "2 por 3 son 5\n3 por 2 son 6",
        "2 por 3 son 5 pero mi hermana dice que 2 por 3 son 6",
    ],
)
def test_a_right_number_after_a_wrong_one_does_not_hide_it(words):
    assert ("2 × 3", "5", False) in facts(words)


def test_a_number_on_its_own_is_matched_with_the_operations_at_hand():
    # The tutor's question, left without a result; and their own operation.
    assert facts("39", tutors=["¿Cuánto es 13 por 3?"]) == [("13 × 3", "39", True)]
    assert facts("6. entonces le quedan 5/8", theirs=["tengo que hacer 3/4 - 1/8"]) == [
        ("3/4 − 1/8", "5/8", True)
    ]
    assert facts("Estoy haciendo 25 + 3 × 2. Me salió 31. ¿Está bien?") == [
        ("25 + 3 × 2", "31", True)
    ]
    # Never called wrong: a number may answer something else.
    assert facts("40", tutors=["¿Cuánto es 13 por 3?"]) == []
    assert facts("tengo 12 años", theirs=["47 x 36"]) == []


def test_each_line_is_read_on_its_own():
    for board in ("Reto 5\n40 x 36", "7 x 36\n40 x 36", "Cuesta 4 soles\n40 x 36 = ?"):
        assert facts("1440", tutors=[board]) == [("40 × 36", "1440", True)]
    assert facts("7 x 36 = 252\n- 40 x 36 = 1440") == [("7 × 36", "252", True)]
    assert facts("7 x 36 = 250\n40 x 36 = 1440") == [
        ("7 × 36", "250", False),
        ("40 × 36", "1440", True),
    ]
    # The number of the next exercise is no result of the one before.
    assert facts("1) 7 x 36 =\n2) 40 x 36 =") == []
    # But for a result under its operation, which is read as its result.
    for written in (
        "7 x 36\n= 250",
        "7 x 36 =\n250",
        "7 x 36 =\n250, creo.",
        "7 x 36\n\n=\n250",
        "7 por 36 son\n250",
        "7 x\n36 = 250",
        "7\nx 36\n= 250",
    ):
        assert facts(written) == [("7 × 36", "250", False)]
    assert facts("12 -\n5 = 7") == [("12 − 5", "7", True)]
    assert facts("Reto 5:\n40 x 36 = 1440") == [("40 × 36", "1440", True)]
    for solved in ("7 x 36\n= 252", "7 x 36 =\n\n252"):
        assert facts("252", tutors=[solved], last=solved) == []


def test_a_result_the_tutor_stated_itself_is_not_an_operation_left_open():
    example = ["Mira: 12 por 3 es 36. Ahora tú: ¿cuánto es 13 por 3?"]
    assert facts("36", tutors=example) == []
    assert facts("39", tutors=example) == [("13 × 3", "39", True)]


def test_an_operation_left_out_is_never_spoken_of_however_it_is_written():
    assert facts("7 x 36 es 252, entonces 47 x 36 = 1692", leave="7 x 36") == [
        ("47 × 36", "1692", True)
    ]
    assert facts("252", tutors=["¿Cuánto es 7 por 36?"], leave="7 × 36 = ?") == []
    assert facts("36 por 7 son 252", leave="7 * 36") == []
    # Something that is no arithmetic leaves nothing out.
    assert facts("7 x 36 = 252", leave="2x + 3 = 11") == [("7 × 36", "252", True)]


def test_only_a_reply_to_a_turn_verified_whole_and_right_can_contradict_it():
    facts = (Fact("1440 + 252", "1692", True), Fact("47 × 36", "1692", True))
    right = Checked(facts, whole=True, awaited=facts)
    mixed = Checked((Fact("40 × 36", "1440", True), Fact("7 × 36", "152", False)), whole=True)
    for refusal in (ADD_AGAIN, NOT_YET, UNITS, "Not yet. Check 1440 plus 252 again."):
        assert claims.contradicts(refusal, right, "es")
        assert not claims.contradicts(refusal, mixed, "es")
        # Something else they said was not read: the reply may be about that.
        assert not claims.contradicts(refusal, Checked(facts, whole=False, awaited=facts), "es")
        assert not claims.contradicts(refusal, Checked(), "es")
    for fine in (
        "¡Sí, 1692! Corregiste muy bien el 7 por 36.",
        "¡Correcto! Sumaste 1440 más 252 sin ayuda.",
        "Exacto. ¿Cuánto es 48 por 36, entonces?",
        "¡Eso es! ¿Seguimos con otra vez una multiplicación?",
    ):
        assert not claims.contradicts(fine, right, "es")


def test_a_refusal_that_names_no_operation_counts_only_for_what_was_asked_last():
    # «5» to «¿Cuánto es 3 por 2?» is wrong, though they wrote 2 + 3 before.
    earlier = claims.check("5", ["hice 2 + 3"], [], "es", last="¿Cuánto es 3 por 2?")
    assert earlier.right and not earlier.direct
    assert not claims.contradicts("Todavía no. Inténtalo otra vez.", earlier, "es")
    assert not claims.contradicts("Todavía no. ¿Cuánto es 3 por 2?", earlier, "es")
    asked = claims.check("6", ["hice 2 + 3"], [], "es", last="¿Cuánto es 3 por 2?")
    assert asked.right and asked.direct
    assert claims.contradicts("Todavía no. Inténtalo otra vez.", asked, "es")
    assert claims.contradicts("Todavía no. ¿Cuánto es 3 por 2?", asked, "es")
    # Moving on to another operation is no refusal.
    assert not claims.contradicts("Todavía no terminamos: ¿cuánto es 6 más 25?", asked, "es")
    written = claims.check("3 x 2 = 6", [], [], "es")
    assert written.direct and claims.contradicts("Aún no.", written, "es")


@pytest.mark.parametrize(
    ("words", "theirs", "asked", "operation"),
    [
        (TOO_MANY, ["80 entre 4 es 20"], PARTS, "20 más 5"),
        ("25, porque sumé 20 más 5", ["80 entre 4 es 20"], PARTS, "20 más 5"),
        # The wrong operation for the story, said with its result or announced before.
        ("15, porque 3 más 12 son 15", [], BOXES, "3 más 12"),
        ("3 más 12 son 15", ["voy a hacer 3 más 12"], BOXES, "3 más 12"),
        # The wrong step first, in a problem they brought.
        ("25 más 3 son 28", ["mi tarea es 25 + 3 × 2"], "¿Qué haces primero?", "25 más 3"),
        # Tops and bottoms added across.
        (
            "1 más 1 son 2 y 2 más 4 son 6",
            ["sumé 1 más 1 y 2 más 4"],
            "¿Cuánto es 1/2 + 1/4?",
            "2 más 4",
        ),
    ],
)
def test_a_right_sum_that_does_not_answer_what_was_asked_is_the_models_to_judge(
    words, theirs, asked, operation
):
    checked = claims.check(words, theirs, [asked], "es", last=asked)

    # The sum is right, and the model reads so. Whether it answers, code cannot tell.
    assert checked.right and not checked.direct and checked.awaited == ()
    for doubt in (
        "Todavía no.",
        "No es correcto: piensa otra vez en lo que te pregunté.",
        f"Todavía no. Revisa: ¿por qué {operation}?",
    ):
        assert not claims.contradicts(doubt, checked, "es")


@pytest.mark.parametrize(
    ("words", "theirs", "asked"),
    [
        # What was asked, on its own or with its reason.
        ("25", [], "¿Cuánto es 20 más 5?"),
        ("Son 25, ¿no? Porque 20 más 5 son 25.", [], "¿Cuánto es 20 más 5?"),
        # Their own problem: its last step, all its steps, or the parts it was split in.
        ("Son 1692, porque 1440 más 252 es 1692", ["mi tarea es 47 x 36"], "¿Cómo te quedó?"),
        ("3 por 2 son 6 y 25 más 6 son 31", ["mi tarea es 25 + 3 × 2"], "¿Qué haces primero?"),
        ("40 x 36 es 1440 y 7 x 36 es 252", ["mi tarea es 47 x 36"], ASKED),
        # The problem as the tutor named it, with its result.
        ("47 x 36 = 1692", ["mi tarea es 47 x 36"], "Vamos con 47 × 36. ¿Cómo empiezas?"),
        # A result they had got wrong, put right.
        ("7 x 36 es 252", [SLIPPED], "¿Qué cambiarías?"),
        # Nothing else was said in numbers.
        ("12 x 12 = 144", [], "¡Hola! ¿Qué trabajamos hoy?"),
    ],
)
def test_a_right_result_that_was_waited_for_cannot_be_refused(words, theirs, asked):
    checked = claims.check(words, theirs, [asked], "es", last=asked)

    assert checked.right and checked.direct and checked.awaited
    assert claims.contradicts("Todavía no.", checked, "es")


def test_the_line_said_in_place_of_a_refusal_is_about_what_was_asked():
    # Not about the last thing they worked out, which nobody had asked.
    words, asked = "40 menos 28 son 12, y 12 entre 2 son 6", "Revisa: 40 menos 28, ¿cuánto da?"
    checked = claims.check(words, [], [asked], "es", last=asked)

    assert checked.facts[-1] == Fact("12 ÷ 2", "6", True)
    assert claims.confirmation(checked.awaited, "es") == "Sí, está bien: 40 menos 28 es 12."


def test_a_turn_is_verified_whole_only_when_no_number_of_it_is_left_unread():
    before = ["tengo que hacer 47 x 36"]
    for words in (FIXED, INSISTS, "1692", "47 x 36 = 1692"):
        assert claims.check(words, before, [], "es").right
    for words in (
        # A number that matched nothing, one cut in two, a wrong one, a result left unjudged.
        "360. y 40 x 36 es 1440",
        "7 x 36 es 252, entonces 47 x 36 es mil... quinientos",
        "7 x 36 es 252, entonces 47 x 36 es mil quinientos",
        "7 x 36 es 252 y 252 : 5 = 50",
    ):
        checked = claims.check(words, before, [], "es")
        assert checked.facts and not checked.right
    # Two results and none chosen: neither is verified.
    assert not claims.check("1692 creo, o 1700", before, [], "es").facts
    assert not claims.check(SLIPPED, before, [ASKED], "es").right


@pytest.mark.parametrize(
    ("language", "line"),
    [
        ("es", "Sí, está bien: 3/4 menos 1/8 es 5/8."),
        ("en", "Yes, that is right: 3/4 minus 1/8 is 5/8."),
    ],
)
def test_the_fixed_confirmation_says_the_last_right_result_back(language, line):
    said_right = [Fact("6 ÷ 2", "3", True), Fact("3/4 − 1/8", "5/8", True)]
    assert claims.confirmation(said_right, language) == line
