"""The screen is told when an answer was checked and is not right yet: by code,
once an answer, after the input gates and before the voice, as a right answer
is told; and never for "I don't know", another form, an answer nothing could
check, a question that finds the student's level, numbers picked out of free
talk or a first meeting.

The first part drives the tutor's own paths with stand-ins for the checker,
the board and the gates. The last runs whole sessions through the real worker
(``latency_harness``) and reads what it sent to the room.
"""

import asyncio
import json
from unittest.mock import AsyncMock, MagicMock, PropertyMock, patch

import latency_harness as harness
import pytest
from fakes import World
from jsonschema import Draft202012Validator
from test_board_answers import LINE, QUESTION, AnswerScreen, answer_of, checks_in, press_done
from test_checks import ORDER, spoken, typed
from test_latency_invariants import FAST, ORDINARY, POSE, scripted
from test_own_arithmetic import ASKED, SLIPPED
from test_platform import SESSION, Recorder
from test_right_answer import PIZZA, RIGHT, WRONG, Screen, after, engine_turns
from test_tutor import (
    ALLOW,
    HAZARD,
    ScriptedChecker,
    ScriptedEngine,
    ScriptedGates,
    Session,
    hear,
    tool,
)

from aule_agent import homework_math as math
from aule_agent import not_yet, right_answer, tutor
from aule_agent.events import contracts_dir
from aule_agent.platform import Platform
from aule_agent.script import Line
from aule_agent.tutor import SHOWN, OpenExercise, Tutor

CONTRACT = contracts_dir() / "not-yet"
VALID = Draft202012Validator(json.loads((CONTRACT / "not-yet.v1.schema.json").read_text()))


@pytest.fixture(autouse=True)
def no_watch_for_a_missing_reply(monkeypatch):
    async def nothing(self, accepted_at):
        return None

    monkeypatch.setattr(Tutor, "_goes_on_if_nothing_is_heard", nothing)


def wrong_checker(judged="Incorrect. Give one hint.", exercise=ORDER):
    """The platform's checker, finding each answer wrong on an exercise that
    is no question to find the level."""
    checker = ScriptedChecker(judged=judged, exercise=exercise)
    checker.wrong = True
    return checker


# The message itself.


def test_the_message_follows_the_contract_and_is_an_id_and_nothing_else():
    first, second = not_yet.message(), not_yet.message()

    assert list(VALID.iter_errors(first)) == [] and list(first) == ["id"]
    assert first["id"] != second["id"], "unique to the answer"
    assert not_yet.TOPIC == "aule.not_yet" and not_yet.TOPIC != right_answer.TOPIC
    # The examples the screens are tested with are what the agent sends.
    for example in (CONTRACT / "examples").iterdir():
        assert list(VALID.iter_errors(json.loads(example.read_text()))) == [], example.name
    # Nothing of what was said, of the answer, or of how wrong it was.
    for more in ({"said": "5/8"}, {"answer": "7/8"}, {"verdict": "incorrect"}, {"light": True}):
        assert list(VALID.iter_errors({**first, **more})), more


# The platform's checker: its own verdict, never for a question that finds the level.


@pytest.mark.parametrize(
    ("answer", "wrong"),
    [
        ({"verdict": "incorrect", "probe": False, "closed": False, "say": "Not yet."}, True),
        # A question that finds the level: its result is never told.
        ({"verdict": "incorrect", "probe": True, "closed": False, "say": "Noted."}, False),
        # A reply that does not say it is no such question, as an older platform's.
        ({"verdict": "incorrect", "closed": False, "say": "Not yet."}, False),
        ({"verdict": "correct", "probe": False, "closed": True, "say": "Correct."}, False),
        # The right amount in another form, "I don't know", and no answer to judge.
        ({"verdict": "wrong_form", "probe": False, "closed": False, "say": "Right amount."}, False),
        ({"verdict": "dont_know", "probe": False, "closed": False, "say": "A hint."}, False),
        ({"verdict": "unreadable", "probe": False, "closed": False, "say": "Again."}, False),
        ({"verdict": "not_an_answer", "probe": False, "closed": False, "say": "Go on."}, False),
        ({"verdict": "ambiguous", "probe": False, "closed": False, "say": "Which one?"}, False),
        ({"verdict": False, "probe": False, "say": "Not yet."}, False),
        # No answer from it at all.
        (RuntimeError("down"), False),
    ],
)
async def test_the_checker_found_it_wrong_only_with_its_own_verdict_outside_a_probe(answer, wrong):
    platform = Platform(SESSION, Recorder(answer))

    await platform.answer("cinco octavos")

    assert platform.wrong is wrong


async def test_what_the_checker_found_wrong_is_the_last_answers_alone():
    incorrect = {"verdict": "incorrect", "probe": False, "closed": False, "say": "Not yet."}
    correct = {"verdict": "correct", "probe": False, "closed": True, "say": "Correct."}
    platform = Platform(SESSION, Recorder(incorrect, correct))
    assert platform.wrong is False, "before any answer"

    await platform.answer("5/8")
    assert (platform.wrong, platform.right) == (True, False)
    await platform.answer("7/8")
    assert (platform.wrong, platform.right) == (False, True)


async def test_an_answer_the_checker_finds_wrong_is_told_after_the_gates_and_before_the_model():
    checker = wrong_checker()
    gates, session = ScriptedGates(ALLOW), Session()
    screen, praised = Screen(session), Screen()
    told_to = Tutor(language="es", gates=gates, checker=checker, right=praised, not_yet=screen)

    turn_ctx, _ = await spoken(told_to, session, "Me salió 56")

    # Once, by the time the turn is handed to the model: nothing was said yet.
    (message,) = screen.told
    assert list(VALID.iter_errors(message)) == [] and message["id"].startswith("not_yet_")
    assert screen.said_before == [[]] and not hasattr(session, "replies_to")
    # The gates had heard the turn, and the checker had judged it.
    assert gates.heard_texts == ["Me salió 56"] and checker.calls == [("answer", "Me salió 56")]
    assert turn_ctx is not None and praised.told == []


async def test_a_turn_is_told_once_though_the_model_checks_it_again_and_each_turn_on_its_own():
    checker = wrong_checker()
    screen = Screen()
    told_to = Tutor(
        language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker, not_yet=screen
    )
    session = Session()

    async def turn_and_its_reply():
        # As LiveKit runs a turn: the hook, then its reply's tools, in one context.
        await spoken(told_to, session, "Me salió 56")
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
            return await tool(told_to, "check_answer")({"said": "56"})

    assert await asyncio.create_task(turn_and_its_reply()) == "Incorrect. Give one hint."
    assert len(screen.told) == 1
    await typed(told_to, Session(), "57")
    first, second = screen.told
    assert first["id"] != second["id"]


@pytest.mark.parametrize("right", [True, False])
async def test_an_answer_the_checker_did_not_find_wrong_tells_no_not_yet(right):
    # Found right, and told so; or no verdict of wrong: a hint, another form, nothing to read.
    judged = "Correct. Say so." if right else "Give one hint."
    checker = ScriptedChecker(judged=judged, exercise=ORDER, right=right)
    praised, screen = Screen(), Screen()
    told_to = Tutor(
        language="es", gates=ScriptedGates(ALLOW), checker=checker, right=praised, not_yet=screen
    )

    await spoken(told_to, Session(), "Me salió 31")

    assert checker.calls == [("answer", "Me salió 31")]
    assert screen.told == [] and len(praised.told) == int(right)


async def test_a_turn_the_gates_stop_is_never_checked_and_tells_nothing():
    checker = wrong_checker()
    screen = Screen()
    told_to = Tutor(language="es", gates=ScriptedGates(HAZARD), checker=checker, not_yet=screen)

    turn_ctx, _ = await spoken(told_to, Session(), "Me salió 56")

    assert turn_ctx is None and checker.calls == [] and screen.told == []


async def test_nothing_is_told_while_a_question_that_finds_the_level_is_open():
    # Even a checker that says wrong: while a probe is open nothing says right or wrong.
    checker = wrong_checker(exercise=OpenExercise(7, "25 + 3 * 2", probe=True))
    screen = Screen()
    told_to = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker, not_yet=screen)

    await spoken(told_to, Session(), "Me salió 56")

    assert checker.calls == [("answer", "Me salió 56")] and screen.told == []


async def test_a_turn_told_right_is_never_told_not_yet_after_it():
    praised, screen = Screen(), Screen()
    told_to = Tutor(language="es", gates=ScriptedGates(), right=praised, not_yet=screen)
    turn = tutor._Turn(passed=True)

    await told_to._found_right(turn, "own_work")
    await told_to._found_not_yet(turn, "checker")

    assert len(praised.told) == 1 and screen.told == []


async def test_a_first_meeting_never_marks_an_answer_right_or_not_yet():
    # A meeting has no checker or board to find one; whatever asked, nothing is told.
    praised, screen = Screen(), Screen()
    told_to = Tutor(
        language="es",
        gates=ScriptedGates(),
        engine=ScriptedEngine([Line("Hola.")]),
        first_session=True,
        checker=wrong_checker(),
        right=praised,
        not_yet=screen,
    )
    turn = tutor._Turn(passed=True)

    await told_to._found_right(turn, "engine")
    await told_to._found_not_yet(turn, "checker")

    assert praised.told == [] and screen.told == []


async def test_a_screen_that_fails_or_does_not_answer_costs_the_mark_and_never_the_turn(
    monkeypatch,
):
    monkeypatch.setattr(tutor, "RIGHT_SEND_SECONDS", 0.01)

    async def fails(message):
        raise RuntimeError("the room is gone")

    async def hangs(message):
        await asyncio.Event().wait()

    for screen in (fails, hangs):
        told_to = Tutor(
            language="es", gates=ScriptedGates(ALLOW), checker=wrong_checker(), not_yet=screen
        )

        turn_ctx, _ = await spoken(told_to, Session(), "Me salió 56")

        # The check still reaches the model, as its own call.
        assert [item.type for item in turn_ctx.items] == ["function_call", "function_call_output"]


# Numbers picked out of free talk are not marked wrong: a misheard one would mark a right answer.


async def test_a_slip_in_their_own_arithmetic_is_never_marked_not_yet():
    screen = Screen()
    told_to = Tutor(
        language="es", gates=ScriptedGates(ALLOW), checker=ScriptedChecker(), not_yet=screen
    )
    await after(told_to, "¡Hola!", "mi tarea es 47 x 36", ASKED)

    await spoken(told_to, Session(), SLIPPED)

    # Verified in code, one result wrong: the tutor knows, the screen hears nothing.
    assert told_to._turn.verified.facts and not told_to._turn.verified.right
    assert screen.told == []


async def test_a_result_the_homework_verifier_disagrees_with_is_never_marked_not_yet(monkeypatch):
    checker = MagicMock(exercise=None)
    checker.verify_homework = AsyncMock(side_effect=[False, True])
    solve = AsyncMock(return_value=math.Solution("3/4 - 1/8", "5/8", "¿Cuántos octavos son 3/4?"))
    monkeypatch.setattr(math, "solve", solve)
    screen = Screen()
    told_to = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, ALLOW),
        checker=checker,
        homework_model=MagicMock(),
        not_yet=screen,
    )

    await spoken(told_to, Session(), PIZZA.format("2/8"))

    assert checker.verify_homework.await_count >= 1 and screen.told == []


# The board: an answer the student sent, judged in code.


async def drawn(visual, language="en"):
    screen, session = AnswerScreen(), Session()
    praised, wrong = AsyncMock(), AsyncMock()
    told_to = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 12),
        show=AsyncMock(),
        board_exchange=screen.exchange,
        right=praised,
        not_yet=wrong,
        checker=ScriptedChecker(),
    )
    assert await hear(told_to, session, "Give me one to do on the board.")
    assert await tool(told_to, "show")(dict(visual)) == SHOWN
    return told_to, screen, session, praised, wrong


async def test_an_answer_sent_wrong_from_the_board_is_told_each_time_and_a_right_one_is_not():
    told_to, screen, session, praised, wrong = await drawn(LINE)

    for value, times in ((1.25, 1), (1.5, 2)):
        await press_done(told_to, session, answer_of(LINE, screen.revision, {"value": value}))
        assert wrong.await_count == times, value
    await press_done(told_to, session, answer_of(LINE, screen.revision, {"value": 0.75}))

    assert wrong.await_count == 2 and praised.await_count == 1
    for (message,), _ in wrong.await_args_list:
        assert list(VALID.iter_errors(message)) == []


async def test_an_answer_still_being_placed_is_never_told_wrong_until_it_is_sent():
    told_to, screen, session, _, wrong = await drawn(QUESTION, language="es")
    screen.answer = answer_of(QUESTION, screen.revision, {"chosen": [0]}, submitted=False)

    # Read with what the student says, which may be that they do not know.
    assert await hear(told_to, session, "no sé")
    (check,) = checks_in(told_to)
    assert "has not sent it yet: the answer is not there" in check
    wrong.assert_not_awaited()
    # Sent, it is an answer: told once.
    screen.answer = answer_of(QUESTION, screen.revision, {"chosen": [0]}, submitted=True)
    assert await hear(told_to, session, "ya lo puse")
    assert await hear(told_to, session, "¿está bien?")
    wrong.assert_awaited_once()


# Whole sessions through the real worker: what it sent to the room, and when.

SESSIONS = {
    # The model poses 3/4 + 1/8 and the platform opens it: a wrong answer, then the right one.
    "practice": [ORDINARY, POSE, WRONG, RIGHT],
    # The same answers to a question that finds the level.
    "probe": [ORDINARY, POSE, WRONG, RIGHT],
}


def sent_on(world, topic):
    return [(at, json.loads(text)) for at, sent, text in world.sent if sent == topic]


@pytest.fixture(scope="module")
def runs():
    async def run():
        with harness.offline():
            worlds = {name: World(seed=index, delays=FAST) for index, name in enumerate(SESSIONS)}
            for name, world in worlds.items():
                world.platform.opens_exercises = True
                world.platform.probes = name == "probe"
            worlds["engine"] = World(seed=7, delays=FAST, mix="engine")
            sessions = await asyncio.gather(
                *(
                    harness.run_session(worlds[name], scripted(worlds[name], SESSIONS[name]))
                    for name in SESSIONS
                ),
                harness.run_session(worlds["engine"], engine_turns(worlds["engine"])),
            )
        return dict(zip(worlds, sessions, strict=True))

    return asyncio.run(run())


def test_the_worker_tells_the_room_of_a_wrong_answer_once_after_the_gates_and_before_the_voice(
    runs,
):
    run = runs["practice"]
    wrong, right = run.results[2], run.results[3]
    # The checker heard both answers; the wrong one is told as not right yet.
    assert [len(result.checks) for result in run.results] == [0, 0, 1, 1]
    ((at, message),) = sent_on(run.world, not_yet.TOPIC)
    assert list(VALID.iter_errors(message)) == []
    assert wrong.allowed and wrong.decided_at <= at, "after every input gate"
    assert wrong.played and at < min(segment.started_at for segment in wrong.played)
    # And the right one after it as right, and only so.
    ((praised_at, _),) = sent_on(run.world, right_answer.TOPIC)
    assert right.played and at < praised_at < min(segment.started_at for segment in right.played)
    assert run.world.api_errors == []


def test_the_worker_tells_nothing_wrong_of_a_question_that_finds_the_level_nor_in_the_engines(
    runs,
):
    probe = runs["probe"]
    # The wrong answer was checked, and found wrong: the student is never told.
    assert [len(result.checks) for result in probe.results] == [0, 0, 1, 1]
    assert sent_on(probe.world, not_yet.TOPIC) == []
    # The engine tells right answers only: its hint for a wrong one sends nothing.
    assert sent_on(runs["engine"].world, not_yet.TOPIC) == []
    assert len(sent_on(runs["engine"].world, right_answer.TOPIC)) == 1
