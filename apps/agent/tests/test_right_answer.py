"""The screen is told when an answer was checked and found right: by code, once
an answer, after the input gates and before the voice, and never for a wrong
answer or for a question that finds the student's level.

The first part drives the tutor's own paths with stand-ins for the checker,
the engine and the gates. The last runs whole sessions through the real
worker (``latency_harness``) and reads what it sent to the room.
"""

import asyncio
import json
from unittest.mock import AsyncMock, MagicMock, PropertyMock, patch

import latency_harness as harness
import pytest
from fakes import TRIGGERS, World, answer_of, words_of
from jsonschema import Draft202012Validator
from livekit.agents import ModelSettings
from test_checks import ORDER, spoken, typed
from test_latency_invariants import FAST, ORDINARY, POSE, Spec, scripted
from test_own_arithmetic import ASKED, PARTS, SLIPPED, TOO_MANY
from test_platform import SESSION, Recorder
from test_tutor import (
    ALLOW,
    HAZARD,
    ScriptedChecker,
    ScriptedEngine,
    ScriptedGates,
    Session,
    scripted_turn,
    tool,
)

from aule_agent import homework_math as math
from aule_agent import right_answer, tutor
from aule_agent.events import contracts_dir
from aule_agent.platform import Platform
from aule_agent.script import Line, Reply, reply_from
from aule_agent.tutor import OpenExercise, Tutor

CONTRACT = contracts_dir() / "right-answer"
VALID = Draft202012Validator(json.loads((CONTRACT / "right-answer.v1.schema.json").read_text()))
PIZZA = "Ana tiene 3/4 de una pizza y se come 1/8. Yo creo que le quedan {}."


@pytest.fixture(autouse=True)
def no_watch_for_a_missing_reply(monkeypatch):
    async def nothing(self, accepted_at):
        return None

    monkeypatch.setattr(Tutor, "_goes_on_if_nothing_is_heard", nothing)


class Screen:
    """Stands in for the room: every message the tutor sent it, and what the
    voice had said by then."""

    def __init__(self, session=None):
        self.told, self.said_before, self.session = [], [], session

    async def __call__(self, message):
        self.told.append(message)
        self.said_before.append(list(self.session.said) if self.session is not None else [])


async def after(tutor, *lines):
    """The tutor with ``lines`` as its conversation so far, the tutor's first."""
    chat = tutor.chat_ctx.copy()
    for index, line in enumerate(lines):
        chat.add_message(role="assistant" if index % 2 == 0 else "user", content=line)
    await tutor.update_chat_ctx(chat)
    return tutor


# The message itself.


def test_the_message_follows_the_contract_and_is_an_id_and_nothing_else():
    first, second = right_answer.message(), right_answer.message()

    assert list(VALID.iter_errors(first)) == [] and list(first) == ["id"]
    light = right_answer.message(light=True)
    assert list(VALID.iter_errors(light)) == [] and light["light"] is True
    assert first["id"] != second["id"], "unique to the answer"
    assert right_answer.TOPIC == "aule.right_answer"
    # The examples the screens are tested with are what the agent sends.
    for example in (CONTRACT / "examples").iterdir():
        assert list(VALID.iter_errors(json.loads(example.read_text()))) == [], example.name
    # Nothing but "right" can be said: no verdict, and none of the student's words.
    assert list(VALID.iter_errors({**first, "right": False}))
    assert list(VALID.iter_errors({**first, "said": "3/4"}))


# (a) The platform's checker: its verdict is kept, a probe's too.


@pytest.mark.parametrize(
    ("answer", "right"),
    [
        ({"verdict": "correct", "probe": False, "closed": True, "say": "Correct. Say so."}, True),
        # A question that finds the level, answered right, is praised and told.
        ({"verdict": "correct", "probe": True, "closed": True, "say": "Right: say so."}, True),
        ({"verdict": "wrong_form", "probe": False, "closed": False, "say": "Right amount."}, False),
        ({"verdict": "incorrect", "probe": False, "closed": False, "say": "Not yet."}, False),
        ({"verdict": "dont_know", "probe": False, "closed": False, "say": "A hint."}, False),
        # Whether it was a probe does not matter.
        ({"verdict": "correct", "closed": True, "say": "Correct."}, True),
        ({"verdict": "correct", "probe": None, "closed": True, "say": "Correct."}, True),
        ({"verdict": True, "probe": False, "say": "Correct."}, False),
        # No answer from it at all.
        (RuntimeError("down"), False),
    ],
)
async def test_the_checker_found_it_right_only_with_its_own_verdict(answer, right):
    platform = Platform(SESSION, Recorder(answer))

    await platform.answer("siete octavos")

    assert platform.right is right


async def test_what_the_checker_found_is_the_last_answers_alone():
    correct = {"verdict": "correct", "probe": False, "closed": True, "say": "Correct."}
    platform = Platform(SESSION, Recorder(correct, {"verdict": "incorrect", "probe": False}))
    assert platform.right is False, "before any answer"

    await platform.answer("7/8")
    assert platform.right is True
    await platform.answer("4/12")
    assert platform.right is False


async def test_an_answer_the_checker_finds_right_is_told_after_the_gates_and_before_the_model():
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=ORDER, closes=True, right=True)
    gates, session = ScriptedGates(ALLOW), Session()
    screen = Screen(session)
    told_to = Tutor(language="es", gates=gates, checker=checker, right=screen)

    turn_ctx, _ = await spoken(told_to, session, "Me salió 31")

    # Once, by the time the turn is handed to the model: nothing was said yet.
    (message,) = screen.told
    assert list(VALID.iter_errors(message)) == []
    assert screen.said_before == [[]] and not hasattr(session, "replies_to")
    # The gates had heard the turn, and the checker had judged it.
    assert gates.heard_texts == ["Me salió 31"] and checker.calls == [("answer", "Me salió 31")]
    assert turn_ctx is not None


@pytest.mark.parametrize("judged", ["Incorrect. Give one hint.", "Right amount. Ask the form."])
async def test_a_wrong_answer_or_one_in_another_form_tells_the_screen_nothing(judged):
    checker = ScriptedChecker(judged=judged, exercise=ORDER, right=False)
    screen = Screen()
    told_to = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker, right=screen)

    await spoken(told_to, Session(), "Me salió 56")

    assert checker.calls == [("answer", "Me salió 56")] and screen.told == []


async def test_a_turn_the_gates_stop_is_never_checked_and_tells_nothing():
    checker = ScriptedChecker(judged="Correct.", exercise=ORDER, right=True)
    screen = Screen()
    told_to = Tutor(language="es", gates=ScriptedGates(HAZARD), checker=checker, right=screen)

    turn_ctx, _ = await spoken(told_to, Session(), "Me salió 31")

    assert turn_ctx is None and checker.calls == [] and screen.told == []


async def test_a_turn_is_told_once_though_the_model_checks_it_again():
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=ORDER, right=True)
    screen = Screen()
    told_to = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker, right=screen)
    session = Session()

    async def turn_and_its_reply():
        # As LiveKit runs a turn: the hook, then its reply's tools, in one context.
        await spoken(told_to, session, "Me salió 31")
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
            return await tool(told_to, "check_answer")({"said": "31"})

    assert await asyncio.create_task(turn_and_its_reply()) == "Correct. Say so."
    assert len(screen.told) == 1


async def test_each_turn_found_right_has_a_message_of_its_own():
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=ORDER, right=True)
    screen = Screen()
    told_to = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker, right=screen)

    await spoken(told_to, Session(), "Me salió 31")
    await typed(told_to, Session(), "31")

    first, second = screen.told
    assert first["id"] != second["id"]


async def test_the_models_own_check_tells_the_screen_what_the_checker_found():
    # Nothing in the turn read as an answer in code: the model checks it itself.
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=ORDER, right=True)
    screen = Screen()
    told_to = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker, right=screen)
    session = Session()

    async def turn_and_its_reply():
        await spoken(told_to, session, "¿puedo usar los dedos?")
        assert screen.told == [], "no answer was read in the turn"
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
            return await tool(told_to, "check_answer")({"said": "31"})

    assert await asyncio.create_task(turn_and_its_reply()) == "Correct. Say so."
    assert len(screen.told) == 1


async def test_a_screen_that_fails_or_does_not_answer_costs_the_mark_and_never_the_turn(
    monkeypatch,
):
    monkeypatch.setattr(tutor, "RIGHT_SEND_SECONDS", 0.01)

    async def fails(message):
        raise RuntimeError("the room is gone")

    async def hangs(message):
        await asyncio.Event().wait()

    for screen in (fails, hangs):
        checker = ScriptedChecker(judged="Correct. Say so.", exercise=ORDER, right=True)
        told_to = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker, right=screen)

        turn_ctx, _ = await spoken(told_to, Session(), "Me salió 31")

        # The check still reaches the model, as its own call.
        assert [item.type for item in turn_ctx.items] == ["function_call", "function_call_output"]
    # And a tutor with no screen to tell checks as before.
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=ORDER, right=True)
    turn_ctx, _ = await spoken(
        Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker), Session(), "Me salió 31"
    )
    assert len(turn_ctx.items) == 2


# (b) Their own arithmetic, verified exactly: every number of the turn right,
# and the answer to what was asked, or all there is when nothing was.


async def own_work(words, *lines, exercise=None):
    screen = Screen()
    told_to = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW),
        checker=ScriptedChecker(exercise=exercise),
        right=screen,
    )
    await after(told_to, *lines)
    await spoken(told_to, Session(), words)
    return told_to, screen


@pytest.mark.parametrize(
    ("words", "lines"),
    [
        # The answer to what the tutor has just asked aloud.
        ("360", ("¡Hola!", "mi tarea es 47 x 36", ASKED)),
        # A sum of their own, when nothing was asked in numbers.
        ("12 x 12 = 144", ("¡Hola! ¿Qué trabajamos hoy?",)),
        # The parts their problem was split in, which come to its result.
        ("40 x 36 es 1440 y 7 x 36 es 252", ("¡Hola!", "mi tarea es 47 x 36", ASKED)),
    ],
)
async def test_own_arithmetic_whole_and_right_is_told(words, lines):
    told_to, screen = await own_work(words, *lines)

    assert told_to._turn.verified.right and told_to._turn.verified.direct
    assert len(screen.told) == 1


@pytest.mark.parametrize(
    ("words", "lines"),
    [
        # One result wrong among right ones.
        (SLIPPED, ("¡Hola!", "mi tarea es 47 x 36", ASKED)),
        ("12 x 12 = 124", ("¡Hola! ¿Qué trabajamos hoy?",)),
        # Nothing to verify.
        ("no sé cómo empezar", ("¡Hola! ¿Qué trabajamos hoy?",)),
    ],
)
async def test_own_arithmetic_with_a_slip_or_nothing_to_verify_tells_nothing(words, lines):
    told_to, screen = await own_work(words, *lines)

    assert not told_to._turn.verified.right and screen.told == []


async def test_a_number_that_only_matches_an_earlier_operation_tells_nothing():
    # Right for 47 × 36, which nobody asked just now: it may be a wrong answer
    # to what was asked, and the model may say so. The screen stays quiet.
    told_to, screen = await own_work(
        "1692",
        "¡Hola! ¿Qué trabajamos hoy?",
        "mi tarea es 47 x 36",
        "¡Buena idea! Antes, cuéntame: ¿cómo se llama tu mascota?",
    )

    assert told_to._turn.verified.right and not told_to._turn.verified.direct
    assert screen.told == []


async def test_a_right_sum_that_does_not_answer_what_was_asked_tells_nothing():
    # 25 % of 80 is 20: the sum is right and the answer is not, so the screen
    # celebrates nothing.
    told_to, screen = await own_work(TOO_MANY, PARTS)

    assert told_to._turn.verified.right and screen.told == []


async def test_own_arithmetic_tells_nothing_while_a_question_that_finds_the_level_is_open():
    # The tutor stepped aside from a probe; their own sum is right, and the
    # model reads so, but nothing marks right or wrong while the probe is open.
    probe = OpenExercise(3, "25 + 3 * 2", aside=True, probe=True)
    told_to, screen = await own_work("12 x 12 = 144", "¡Hola! ¿Qué trabajamos hoy?", exercise=probe)

    assert told_to._turn.verified.right and screen.told == []
    # The same turn with an exercise of the tutor's that is no probe is told.
    practice = OpenExercise(3, "25 + 3 * 2", aside=True)
    _, screen = await own_work("12 x 12 = 144", "¡Hola! ¿Qué trabajamos hoy?", exercise=practice)
    assert len(screen.told) == 1


async def test_a_turn_found_right_twice_over_is_told_once():
    # Their own problem, open with the platform: its steps are verified here
    # and its result is told to the checker, which finds it right too.
    theirs = OpenExercise(7, "47 x 36", brought=True)
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=theirs, closes=True, right=True)
    screen = Screen()
    told_to = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker, right=screen)
    await after(told_to, "¡Hola!", "mi tarea es 47 x 36", ASKED)

    await spoken(told_to, Session(), "40 x 36 es 1440 y 7 x 36 es 252, entonces 47 x 36 = 1692")

    assert told_to._turn.verified.right and checker.calls == [("answer", "1692")]
    assert len(screen.told) == 1


# (c) The homework verifier agreed with the result they proposed.


async def proposed(monkeypatch, number, verdicts):
    checker = MagicMock(exercise=None)
    checker.verify_homework = AsyncMock(side_effect=verdicts)
    solve = AsyncMock(return_value=math.Solution("3/4 - 1/8", "5/8", "¿Cuántos octavos son 3/4?"))
    monkeypatch.setattr(math, "solve", solve)
    gates, session = ScriptedGates(ALLOW, ALLOW), Session()
    screen = Screen(session)
    told_to = Tutor(
        language="es", gates=gates, checker=checker, homework_model=MagicMock(), right=screen
    )
    words = PIZZA.format(number)
    await spoken(told_to, session, words)
    told_by_then = len(screen.told)
    chat = told_to.chat_ctx.copy()
    chat.add_message(role="user", content=words)
    said = "".join([part async for part in told_to.llm_node(chat, [], ModelSettings())])
    return screen, said, told_by_then


async def test_a_homework_answer_the_verifier_agrees_with_is_told_before_the_reply(monkeypatch):
    screen, said, told_by_then = await proposed(monkeypatch, "5/8", [True])

    assert said.startswith("Correcto.")
    # Told in the turn's hook, before its reply was made, and once.
    assert told_by_then == 1 and len(screen.told) == 1 and screen.said_before == [[]]


@pytest.mark.parametrize(
    ("number", "verdicts", "starts"),
    [
        # Wrong, and the second reading of the problem agrees it is.
        ("2/8", [False, True], "Ese resultado no"),
        # The verifier could not tell: no verdict, no mark.
        ("5/8", [None], "Necesito comprobar"),
    ],
)
async def test_a_homework_answer_that_is_wrong_or_unresolved_tells_nothing(
    monkeypatch, number, verdicts, starts
):
    screen, said, _ = await proposed(monkeypatch, number, verdicts)

    assert said.startswith(starts) and screen.told == []


# The session engine: its own check, said in its reply.


def test_the_engines_reply_says_right_only_with_a_plain_yes():
    lines = [{"say": "¡Muy bien!", "echoes": False}]
    assert reply_from({"lines": lines, "right": True}).right is True
    for other in ({}, {"right": False}, {"right": "true"}, {"right": 1}, {"right": None}):
        assert reply_from({"lines": lines, **other}).right is False
    assert Reply().right is False


async def test_an_answer_the_engine_found_right_is_told_before_its_lines_are_said():
    praise = Reply(lines=(Line("¡Muy bien!"), Line("Ejercicio 2.")), right=True)
    session = Session()
    screen = Screen(session)
    told_to = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW),
        engine=ScriptedEngine([Line("hola")], praise),
        right=screen,
    )

    to_the_model, _ = await scripted_turn(told_to, session, "tres cuartos")

    assert not to_the_model
    assert len(screen.told) == 1 and screen.said_before == [[]]
    assert [text for text, *_ in session.said] == ["¡Muy bien!", "Ejercicio 2."]


async def test_what_the_engine_did_not_find_right_tells_nothing():
    hint = Reply(lines=(Line("¿Un medio y un tercio son pedazos del mismo tamaño?"),))
    noted = Reply(lines=(Line("¡Gracias! Lo anoto."),))
    screen = Screen()
    told_to = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, ALLOW, HAZARD),
        engine=ScriptedEngine([Line("hola")], hint, noted, Reply(lines=(Line("x"),), right=True)),
        right=screen,
    )

    for words in ("cinco sextos", "tres octavos"):
        await scripted_turn(told_to, Session(), words)
    assert screen.told == []
    # Nor a turn the gates stop, which never reaches the engine.
    await scripted_turn(told_to, Session(), "dos cuartos")
    assert screen.told == []


async def test_an_answer_typed_on_the_page_that_the_engine_found_right_is_told_before_its_lines():
    session = Session()
    screen = Screen(session)
    told_to = Tutor(
        language="es", gates=ScriptedGates(), engine=ScriptedEngine([Line("hola")]), right=screen
    )

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await told_to.scripted_lines(Reply(lines=(Line("¡Muy bien!"),), right=True))
        await told_to.scripted_lines(Reply(lines=(Line("Casi. Mira otra vez."),)))

    assert len(screen.told) == 1 and screen.said_before == [[]]
    assert [text for text, *_ in session.said] == ["¡Muy bien!", "Casi. Mira otra vez."]


# Whole sessions through the real worker: what it sent to the room, and when.

PRAISE = "¡Muy bien! Ahora el ejercicio dos."
RIGHT = Spec(words=answer_of(9, TRIGGERS["correct"]), reply="¡Eso es! Lo lograste.")
WRONG = Spec(words=answer_of(5), reply="Revisa los octavos.")
FREE = {
    # The model poses 3/4 + 1/8 and the platform opens it: a wrong answer, then the right one.
    "practice": [ORDINARY, POSE, WRONG, RIGHT],
    # The same answers to a question that finds the level.
    "probe": [ORDINARY, POSE, RIGHT],
}


def told(world):
    return [(at, json.loads(text)) for at, topic, text in world.sent if topic == right_answer.TOPIC]


def engine_turns(world):
    """A line of the engine's for a wrong answer, then its praise for a right one."""
    turns = []
    for number, reply in (
        (1, {"lines": [{"say": "Casi. Mira otra vez.", "echoes": False}]}),
        (2, {"lines": [{"say": PRAISE, "echoes": False}], "right": True}),
    ):
        world.platform.scripted_turns[words_of(number)] = reply
        turns.append(harness.Turn(number, "scripted", words_of(number), 0.4, 0.1))
    return turns


@pytest.fixture(scope="module")
def runs():
    async def run():
        with harness.offline():
            worlds = {name: World(seed=index, delays=FAST) for index, name in enumerate(FREE)}
            for name, world in worlds.items():
                world.platform.opens_exercises = True
                world.platform.probes = name == "probe"
            worlds["engine"] = World(seed=7, delays=FAST, mix="engine")
            sessions = await asyncio.gather(
                *(
                    harness.run_session(worlds[name], scripted(worlds[name], FREE[name]))
                    for name in FREE
                ),
                harness.run_session(worlds["engine"], engine_turns(worlds["engine"])),
            )
        return dict(zip(worlds, sessions, strict=True))

    return asyncio.run(run())


def test_the_worker_tells_the_room_once_after_the_gates_and_before_the_voice(runs):
    run = runs["practice"]
    wrong, right = run.results[2], run.results[3]
    # The checker heard both answers; only the right one was told.
    assert [len(result.checks) for result in run.results] == [0, 0, 1, 1]
    ((at, message),) = told(run.world)
    assert list(VALID.iter_errors(message)) == []
    assert right.allowed and right.decided_at <= at, "after every input gate"
    assert right.played and at < min(segment.started_at for segment in right.played)
    assert wrong.played and at > max(segment.started_at for segment in wrong.played)
    assert run.world.api_errors == []


def test_the_worker_tells_the_room_of_a_question_that_finds_the_level_answered_right(runs):
    run = runs["probe"]
    # Answered right, and the checker said so: the room is told, before the voice.
    right = run.results[2]
    assert [said for _, said, _ in right.checks] == [RIGHT.words]
    ((at, message),) = told(run.world)
    assert list(VALID.iter_errors(message)) == [] and message["light"] is True, "a softer mark"
    assert right.played and at < min(segment.started_at for segment in right.played)


def test_the_worker_tells_the_room_what_the_engine_found_right_before_its_line(runs):
    run = runs["engine"]
    hint, praise = run.results
    ((at, message),) = told(run.world)
    assert list(VALID.iter_errors(message)) == []
    assert praise.decided_at <= at
    assert PRAISE.split()[0] in praise.heard()
    assert at < min(segment.started_at for segment in praise.played)
    assert at > max(segment.started_at for segment in hint.played)
