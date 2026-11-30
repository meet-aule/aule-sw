"""What the tutor tells the platform about a student's own work: that a
problem it registers is one they brought, and what code verified of a turn.

The platform then says whether an answer to a brought problem is right, where
its first exercises on a skill only find the level, and the review that
writes the family's summary reads the verified facts above the tutor's words.
"""

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from livekit.agents import ModelSettings
from test_checks import calls_in, spoken, typed
from test_own_arithmetic import ASKED, AT_THE_SUM, FIXED, SLIPPED, tutor_with
from test_platform import SESSION, Recorder
from test_tutor import ALLOW, HAZARD, ScriptedChecker, ScriptedGates, Session, tool
from test_worker_join import PERSON, ClosingSession, Job, happened, waiting_for_someone

from aule_agent import claims, worker
from aule_agent import homework_math as math
from aule_agent.claims import Fact
from aule_agent.platform import Platform
from aule_agent.tutor import OpenExercise, TurnCheck, Tutor

__all__ = ["happened"]

BROUGHT = "hola. mi tarea es 47 x 36 y lo quiero hacer partiendo el 47"
SPLIT = "¡Buena idea! Partimos el 47 en 40 y 7. ¿Cuánto es 10 por 36?"
HOMEWORK = [(False, "¡Hola! ¿Qué trabajamos hoy?"), (True, BROUGHT), (False, SPLIT)]


# Whether what the tutor poses belongs to a problem the student brought.


@pytest.mark.parametrize(
    ("posed", "said"),
    [
        # They wrote it, however the tutor writes it again.
        ("47 x 36", HOMEWORK),
        ("47 × 36 = ?", HOMEWORK),
        ("36 * 47", HOMEWORK),
        # A step of their problem that the tutor asks.
        ("7 x 36", HOMEWORK),
        ("10 x 36", HOMEWORK),
        # Their own results put together.
        ("1440 + 252", [*HOMEWORK, (True, "40 x 36 es 1440 y 7 x 36 es 252")]),
        # A story of theirs has all its numbers.
        ("3/4 - 1/8", [(True, "Ana tiene 3/4 de una pizza y se come 1/8. creo que le quedan 5/8")]),
        ("8 - 3", [(True, "Tom has 8 marbles and gives away 3. I think he has 5 left")]),
    ],
)
def test_a_problem_the_student_brought_and_its_steps_are_theirs(posed, said):
    assert claims.brought(posed, said, "es")


@pytest.mark.parametrize(
    ("posed", "said"),
    [
        # An exercise of the tutor's own, with other numbers.
        ("12 x 3", HOMEWORK),
        ("48 x 12", HOMEWORK),
        ("3/4 + 1/8", []),
        # One the tutor made up and the student only said again, and its steps.
        ("25 + 3 * 2", [(False, "Hagamos este: 25 + 3 × 2"), (True, "25 + 3 x 2 me salió 56")]),
        ("3 x 2", [(False, "Hagamos este: 25 + 3 × 2"), (True, "25 + 3 x 2 me salió 56")]),
        # A story the tutor told, said again.
        (
            "8 - 3",
            [
                (False, "Lee: Ana tiene 8 canicas y regala 3. ¿Cuántas le quedan?"),
                (True, "Ana tiene 8 canicas y regala 3, le quedan 6?"),
            ],
        ),
        # One number of theirs is not a problem of theirs.
        ("9 x 4", [(True, "tengo 9 años y estoy en cuarto")]),
        # Not arithmetic this reads.
        ("2x + 3 = 11", HOMEWORK),
        ("which is bigger?", HOMEWORK),
    ],
)
def test_an_exercise_the_tutor_made_up_is_not_theirs(posed, said):
    assert not claims.brought(posed, said, "es")


async def test_the_pose_of_a_problem_they_brought_says_so_and_one_of_the_tutors_does_not():
    checker = ScriptedChecker(posed="Ask it and wait.")
    tutor = await tutor_with("¡Hola! ¿Qué trabajamos hoy?", BROUGHT, SPLIT, checker=checker)

    await tool(tutor, "pose_exercise")({"expression": "47 * 36"})
    await tool(tutor, "pose_exercise")({"expression": "7 x 36"})
    await tool(tutor, "pose_exercise")({"expression": "12 x 3", "skill_id": "mult.dos-cifras"})

    assert checker.calls == [
        ("pose", "47 * 36", None, None),
        ("pose", "7 x 36", None, None),
        ("pose", "12 x 3", "mult.dos-cifras", None),
    ]
    assert checker.brought == [True, True, False]


async def test_the_problem_brought_in_the_turn_being_answered_is_theirs_too():
    # The reply to their very first words poses it: those words are theirs.
    checker = ScriptedChecker(posed="Ask it and wait.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    await spoken(tutor, Session(), "Estoy haciendo 25 + 3 × 2. Me salió 56.")

    await tool(tutor, "pose_exercise")({"expression": "25 + 3 * 2"})

    assert checker.brought == [True]
    assert checker.exercise == OpenExercise(1, "25 + 3 * 2", brought=True)


async def test_the_platform_is_told_a_problem_is_theirs_only_when_it_is():
    send = Recorder(
        {"exercise": 1, "stage": "practice", "probe": False, "say": "Ask it and wait."},
        {"exercise": 2, "stage": "diagnose", "probe": True, "say": "No hints."},
    )
    platform = Platform(SESSION, send)

    await platform.pose("47 x 36", None, None, brought=True)
    assert platform.exercise == OpenExercise(1, "47 x 36", brought=True)
    await platform.pose("12 x 3", None, None)
    assert platform.exercise == OpenExercise(2, "12 x 3", probe=True)

    assert [body for _, _, body in send.calls] == [
        {"expression": "47 x 36", "brought": True},
        {"expression": "12 x 3"},
    ]


# A brought problem that is open is still their own work, verified in code.


def own(expression="47 x 36"):
    return OpenExercise(7, expression, brought=True)


async def test_the_steps_of_an_open_problem_of_theirs_are_verified_and_its_result_told_on():
    # The tutor registered their problem. Their turn states its steps and a
    # wrong result: code names the wrong step, and the platform counts the try.
    checker = ScriptedChecker(judged="Not right yet; ask about the first step.", exercise=own())
    tutor = await tutor_with("¿Cuánto es 47 por 36?", checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), SLIPPED)

    _, output = calls_in(turn_ctx)
    assert "Right: 40 × 36 = 1440." in output.output
    assert "Wrong: 7 × 36 = 152; 47 × 36 = 1592." in output.output
    assert output.output.endswith("Not right yet; ask about the first step.")
    assert checker.calls == [("answer", "1592")]
    told = "Not right yet; ask about the first step."
    assert tutor.turn_check == TurnCheck("left", 7, told, ("code",))
    # The model's own check of that turn gets the platform's answer, from no second call.
    assert await tool(tutor, "check_answer")({"said": "1592"}) == told
    assert checker.calls == [("answer", "1592")]


async def test_the_right_result_of_an_open_problem_of_theirs_is_confirmed_and_closes_it():
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=own(), closes=True)
    tutor = await tutor_with(ASKED, SLIPPED, AT_THE_SUM, checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), FIXED)

    _, output = calls_in(turn_ctx)
    assert "Right: 7 × 36 = 252; 47 × 36 = 1692." in output.output
    assert "tell them now that it is right" in output.output
    assert checker.calls == [("answer", "1692")] and checker.exercise is None
    # Every number of the turn was verified and right: a refusal would be replaced.
    assert tutor._turn.verified.right


async def test_a_step_alone_of_their_open_problem_is_verified_and_the_platform_told_nothing():
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=own())
    tutor = await tutor_with("¿Cuánto es 47 por 36? Empieza por 7 por 36.", checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "7 x 36 es 252")

    assert "Right: 7 × 36 = 252." in calls_in(turn_ctx)[1].output
    assert checker.calls == []


async def test_a_turn_that_is_only_the_answer_goes_to_the_platform_as_before():
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=own(), closes=True)
    tutor = await tutor_with("¿Cuánto es 47 por 36?", checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "1692")

    assert checker.calls == [("answer", "1692")]
    assert calls_in(turn_ctx)[1].output == "Correct. Say so."


async def test_an_exercise_of_the_tutors_own_keeps_its_answer_and_steps_with_the_platform():
    checker = ScriptedChecker(judged="Correct.", exercise=OpenExercise(7, "47 x 36"))
    tutor = await tutor_with("¿Cuánto es 47 por 36?", checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), SLIPPED)

    assert calls_in(turn_ctx) == [] and checker.calls == []


async def test_after_a_gates_line_a_turn_is_no_answer_to_their_open_problem_either():
    # What they say then may answer the gate's line, whoever the exercise belongs to.
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=own(), closes=True)
    tutor = await tutor_with(
        "¿Cuánto es 47 por 36?", checker=checker, gates=ScriptedGates(HAZARD, ALLOW)
    )
    assert (await spoken(tutor, Session(), "voy a meter un tenedor al enchufe"))[0] is None

    turn_ctx, _ = await spoken(tutor, Session(), FIXED)

    assert calls_in(turn_ctx) == [] and checker.calls == []
    assert tutor.facts_of("any") == []


# What code verified of a turn goes to the platform with that turn.


def test_facts_are_reported_as_the_platform_takes_them():
    facts = [
        Fact("47 × 36", "1692", True),
        Fact("7 × 36", "152", False),
        Fact("0,5 + 0,25", "0,75", True),
        Fact("3/4 − 1/8", "5/8", True),
        # One side of a chain is no number; these two are too long.
        Fact("47 × 36", "40 × 36 + 7 × 36", True),
        Fact(" + ".join(["12"] * 41), "492", True),
        Fact("1 + 1", "2" * 41, False),
    ]
    assert claims.reported(facts) == [
        {"expression": "47 × 36", "said": "1692", "right": True},
        {"expression": "7 × 36", "said": "152", "right": False},
        {"expression": "0,5 + 0,25", "said": "0,75", "right": True},
        {"expression": "3/4 − 1/8", "said": "5/8", "right": True},
    ]
    many = [Fact(f"{n} + 1", str(n + 1), True) for n in range(12)]
    assert len(claims.reported(many)) == claims.MAX_REPORTED == 8


async def test_a_spoken_turns_facts_are_kept_for_its_message_and_given_once():
    tutor = await tutor_with(ASKED)

    _, message = await spoken(tutor, Session(), SLIPPED)

    assert tutor.facts_of("another message") == []
    assert tutor.facts_of(message.id) == [
        {"expression": "10 × 36", "said": "360", "right": True},
        {"expression": "40 × 36", "said": "1440", "right": True},
        {"expression": "7 × 36", "said": "152", "right": False},
        {"expression": "47 × 36", "said": "1592", "right": False},
    ]
    assert tutor.facts_of(message.id) == []


async def test_a_typed_turns_facts_go_with_the_message_its_reply_is_asked_with():
    tutor, session = await tutor_with(ASKED, SLIPPED, AT_THE_SUM), Session()

    await typed(tutor, session, FIXED)

    (written,) = session.inputs
    assert tutor.facts_of(written.id) == [
        {"expression": "7 × 36", "said": "252", "right": True},
        {"expression": "47 × 36", "said": "1692", "right": True},
    ]


async def test_a_turn_with_nothing_verified_has_no_facts():
    tutor = await tutor_with(ASKED)

    _, message = await spoken(tutor, Session(), "no entiendo cómo partirlo")

    assert tutor.facts_of(message.id) == []


PIZZA = "ahora este: Ana tiene 3/4 de una pizza y se come 1/8. yo creo que le quedan 5/8"


@pytest.mark.parametrize(
    ("verdicts", "starts", "facts"),
    [
        (
            [True],
            "Correcto.",
            [{"expression": "3/4 - 1/8", "said": "5/8", "right": True}],
        ),
        (
            [False, True],
            "Ese resultado no",
            [{"expression": "3/4 - 1/8", "said": "5/8", "right": False}],
        ),
        # The two readings of the story disagree: nothing is known, nothing is sent.
        ([False, False], "Necesito comprobar", []),
        ([None], "Necesito comprobar", []),
    ],
)
async def test_what_the_homework_verifier_found_goes_with_the_turn(
    monkeypatch, verdicts, starts, facts
):
    checker = MagicMock(exercise=None)
    checker.verify_homework = AsyncMock(side_effect=verdicts)
    solved = math.Solution("3/4 - 1/8", "5/8", "¿Cuántos octavos son 3/4?")
    monkeypatch.setattr(math, "solve", AsyncMock(return_value=solved))
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, ALLOW),
        checker=checker,
        homework_model=MagicMock(),
    )

    chat, message = await spoken(tutor, Session(), PIZZA)

    # Known before the turn joins the conversation, so it can go with it.
    assert tutor.facts_of(message.id) == facts
    chat.insert(message)
    said = "".join([part async for part in tutor.llm_node(chat, [], ModelSettings())])
    assert said.startswith(starts)
    # The verifier was asked once, before; saying it asks nothing again.
    assert checker.verify_homework.await_count == len(verdicts)


async def test_only_a_students_turn_carries_facts_to_the_platform():
    send = Recorder()
    platform = Platform(SESSION, send)
    fact = {"expression": "47 × 36", "said": "1692", "right": True}

    platform.heard("user", "entonces es 1692", [fact])
    platform.heard("assistant", "¡Sí, 1692!", [fact])
    platform.heard("user", "gracias", [])
    await platform.report_once()

    (_, path, body) = send.calls[0]
    assert path == "/v1/agent/session/turns"
    assert body["turns"] == [
        {"seq": 0, "role": "child", "content": "entonces es 1692", "verified": [fact]},
        {"seq": 1, "role": "tutor", "content": "¡Sí, 1692!"},
        {"seq": 2, "role": "child", "content": "gracias"},
    ]


async def test_the_worker_reports_a_students_message_with_what_was_verified_of_it(
    happened, monkeypatch
):
    sessions, tutors = [], []

    def made(**options):
        sessions.append(ClosingSession(happened))
        return sessions[-1]

    class Kept(worker.Tutor):
        def __init__(self, **options):
            super().__init__(**options)
            tutors.append(self)

    monkeypatch.setattr(worker, "AgentSession", made)
    monkeypatch.setattr(worker, "Tutor", Kept)
    ctx = Job(happened)
    entrypoint = asyncio.create_task(worker.entrypoint(ctx))
    await waiting_for_someone(ctx)
    ctx.room.emit("participant_active", PERSON)
    await asyncio.wait_for(entrypoint, timeout=5)
    (session,), (tutor,) = sessions, tutors
    fact = {"expression": "47 × 36", "said": "1692", "right": True}
    tutor._reported["item_1"] = [fact]

    def added(role, text, item_id):
        item = SimpleNamespace(type="message", role=role, text_content=text, id=item_id)
        for report in session.handlers["conversation_item_added"]:
            report(SimpleNamespace(item=item))

    added("user", "entonces es 1692", "item_1")
    added("assistant", "¡Sí, 1692!", "item_2")
    for cleanup in ctx.cleanups:
        await cleanup()

    turns = [
        turn
        for step in happened
        if step[1:2] == ("/v1/agent/session/turns",)
        for turn in step[2]["turns"]
    ]
    assert turns == [
        {"seq": 0, "role": "child", "content": "entonces es 1692", "verified": [fact]},
        {"seq": 1, "role": "tutor", "content": "¡Sí, 1692!"},
    ]
    assert json.dumps(turns).count("verified") == 1
