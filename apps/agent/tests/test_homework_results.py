"""A result said for a problem of the learner's own, any way the platform reads one.

Regression: #525, the homework campaign of 7 Dec 2026. «Me salen 165 libros», «creo
que es 165», «la respuesta es 165» and «165» never reached the verifier: the
agent heard only a few phrases followed by a bare number. Now the platform
reads the words with math-check, as it reads every answer of the learner's,
and a number said in a later turn, which may answer a step the tutor asked,
is told only when it is the result.

The cases in ``evals/pedagogy/fixtures/homework-results.json`` run whole: here
what the agent sends the platform and what the tutor says once the platform
read it and the verifier compared it; in the checker's tests
(``checker/src/bin/aule-homework-check.rs``) what the platform reads in those
words and what the verifier finds. They are synthetic, as the file says.
"""

import json
from fractions import Fraction
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
from livekit.agents import ModelSettings
from test_platform import SESSION, Recorder
from test_tutor import ALLOW, Model, ScriptedGates, Session, hear

from aule_agent import homework_math as math
from aule_agent.platform import Platform
from aule_agent.tutor import OpenExercise, Tutor

FIXTURE = Path(__file__).parents[1] / "evals/pedagogy/fixtures/homework-results.json"
CASES = json.loads(FIXTURE.read_text())
PROBLEMS = CASES["problems"]
# What the tutor said between two turns of the learner: nothing it asked.
BETWEEN = {"es": "Muy bien, sigue.", "en": "Good, go on."}


def turns(case: dict) -> list[str]:
    text = PROBLEMS[case["problem"]]["text"]
    return [turn.replace("{problem}", text) for turn in case["turns"]]


@pytest.mark.parametrize("case", CASES["cases"], ids=lambda case: case["id"])
def test_what_the_agent_sends_the_platform_to_read(case):
    *previous, words = turns(case)
    language = case.get("language", "es")

    # None of these says a phrase ``proposal`` reads: they are what it missed.
    assert math.proposal(words, previous, language) is None
    expected = (
        None
        if case["said"] is None
        else math.ResultSaid(PROBLEMS[case["problem"]]["text"], case["said"], case["later"])
    )
    assert math.result_said(words, previous, language) == expected


def tutor_for(monkeypatch, case: dict, checker: MagicMock) -> tuple[Tutor, AsyncMock, Model]:
    problem = PROBLEMS[case["problem"]]
    solution = math.Solution(problem["expression"], problem["cross_check"], "¿Qué operación?")
    solve = AsyncMock(return_value=solution)
    monkeypatch.setattr(math, "solve", solve)
    model = Model("Sigamos con tu problema.")
    monkeypatch.setattr("aule_agent.tutor.Agent.default.llm_node", model)
    tutor = Tutor(
        language=case.get("language", "es"),
        gates=ScriptedGates(ALLOW, ALLOW, ALLOW),
        checker=checker,
        homework_model=MagicMock(),
    )
    return tutor, solve, model


async def reply_to(tutor: Tutor, case: dict, between: str | None = None) -> str:
    *previous, words = turns(case)
    chat = tutor.chat_ctx.copy()
    for earlier in previous:
        chat.add_message(role="user", content=earlier)
        chat.add_message(role="assistant", content=between or BETWEEN[tutor._language])
    await tutor.update_chat_ctx(chat)
    assert await hear(tutor, Session(), words)
    chat = tutor.chat_ctx.copy()
    chat.add_message(role="user", content=words)
    # A fixed line comes as text, the model's reply as chunks.
    return "".join(
        [
            part if isinstance(part, str) else (part.delta and part.delta.content) or ""
            async for part in tutor.llm_node(chat, [], ModelSettings())
        ]
    )


def platform_for(case: dict) -> MagicMock:
    """The platform as the checker's tests find it on the same cases: what it
    reads in the words, and the verifier's comparison of a consistent
    calculation."""
    checker = MagicMock(exercise=None)
    checker.read_homework = AsyncMock(return_value=case.get("read"))
    checker.verify_homework = AsyncMock(
        side_effect=lambda expression, cross_check, proposed: (
            Fraction(proposed) == Fraction(cross_check)
        )
    )
    return checker


@pytest.mark.parametrize("case", CASES["cases"], ids=lambda case: case["id"])
async def test_what_the_tutor_says_once_the_platform_read_and_compared_it(monkeypatch, case):
    language = case.get("language", "es")
    checker = platform_for(case)
    tutor, solve, model = tutor_for(monkeypatch, case, checker)

    said = await reply_to(tutor, case)

    right = math.feedback(True, "", language)
    wrong = math.feedback(False, "", language).strip()
    if case["told"] == "right":
        assert said.startswith(right) and not model.requests
    elif case["told"] == "wrong":
        assert said.startswith(wrong) and not model.requests
    else:
        # The conversation goes on as for any turn: the model answers it.
        assert model.requests and not said.startswith((right, wrong))
    if case["said"] is None:
        checker.read_homework.assert_not_awaited()
    else:
        checker.read_homework.assert_awaited_once_with(case["said"])
    if case.get("read") is None:
        checker.verify_homework.assert_not_awaited()
        solve.assert_not_awaited()
    else:
        assert checker.verify_homework.await_args_list[0].args[-1] == case["read"]
    if case.get("later") and case["told"] == "nothing" and case.get("read"):
        # Not the result: nothing is told, and nothing is worked out twice.
        assert solve.await_count == 1 and checker.verify_homework.await_count == 1


LATER = next(case for case in CASES["cases"] if case["id"] == "bare-later")


async def test_a_later_number_answers_the_exercise_that_is_open(monkeypatch):
    checker = platform_for(LATER)
    checker.exercise = OpenExercise(id=1, expression="15 × 11", brought=True)
    checker.answer = AsyncMock(return_value=None)
    tutor, solve, _ = tutor_for(monkeypatch, LATER, checker)

    await reply_to(tutor, LATER)

    checker.read_homework.assert_not_awaited()
    solve.assert_not_awaited()


async def test_a_later_number_answers_the_computation_the_tutor_asked(monkeypatch):
    checker = platform_for(LATER)
    tutor, solve, model = tutor_for(monkeypatch, LATER, checker)

    await reply_to(tutor, LATER, between="Primero los vagones. ¿Cuánto es quince por once?")

    checker.read_homework.assert_not_awaited()
    solve.assert_not_awaited()
    assert model.requests


async def test_the_platform_reads_the_words_and_says_when_it_read_nothing():
    recorder = Recorder({"read": "165"}, {"read": None}, {}, {"read": 165}, RuntimeError("down"))
    platform = Platform(SESSION, recorder)

    assert await platform.read_homework("Me salen 165 cajas.") == "165"
    for _ in range(4):
        assert await platform.read_homework("Tengo 8 años.") is None
    assert recorder.calls[0] == (
        "POST",
        "/v1/agent/session/homework/read",
        {"said": "Me salen 165 cajas."},
    )


@pytest.mark.parametrize(
    ("said", "read", "expression", "right"),
    [
        ("Me salen 1200 gramos.", "1200", "3*400", True),
        ("Me salen 1200 kilogramos.", "1200", "(3*400)/1000", False),
        ("Me salen 1,2 kg.", "1.2", "(3*400)/1000", True),
        ("Mi respuesta es 1200.", "1200", "3*400", True),
        ("Me salen 1200 litros.", "1200", None, None),
        ("Me salen 1200 g por litro.", "1200", None, None),
    ],
)
async def test_a_measured_homework_answer_is_reported_with_the_number_actually_said(
    monkeypatch, said, read, expression, right
):
    from aule_agent import answers

    problem = "Hay 3 sobres de 400 gramos. ¿Cuántos gramos hay en total?"
    checker = MagicMock(exercise=None)
    checker.read_homework = AsyncMock(return_value=read)
    checker.verify_homework = AsyncMock(
        side_effect=lambda expression, cross, proposed: (
            Fraction(cross) == answers.value(expression) == Fraction(proposed)
        )
    )
    solve = AsyncMock(return_value=math.Solution("3*400", "1200", "¿Cuánto pesa un sobre?", "g"))
    monkeypatch.setattr(math, "solve", solve)
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW), checker=checker, homework_model=MagicMock()
    )
    assert await hear(tutor, Session(), problem + " " + said)
    if right is None:
        assert tutor._homework_verdict is None
        assert not tutor._turn.reported
        assert tutor._turn.homework_reply == math.feedback(None, "", "es")
        checker.verify_homework.assert_not_awaited()
    else:
        assert tutor._homework_verdict == (expression, read, right)
        assert tutor._turn.reported == ({"expression": expression, "said": read, "right": right},)
        if "1,2" in said:
            assert tutor._turn.homework_reply.startswith("La cantidad es correcta.")
        assert solve.await_count == (1 if said == "Mi respuesta es 1200." else 2)


@pytest.mark.parametrize(
    ("said", "expected"),
    [
        ("1.2kg", "kg"),
        ("My answer is 1200 grams.", "g"),
        ("Me salen doscientos gramos de harina.", "g"),
        ("Me salen 1 kg y 200 g.", "unclear"),
        ("1200 g/kg", "unclear"),
        ("Me salen 1200 mg.", "other"),
    ],
)
def test_only_the_unit_attached_to_a_single_mass_is_used(said, expected):
    assert math.result_mass_unit(said, "¿Cuántos gramos hay?", "es") == expected


def test_exact_conversion_also_works_from_kilograms_to_grams():
    solution = math.Solution("1/3", "1/3", "hint", "kg")
    assert solution.in_answer_unit("g") == math.Solution("(1/3)*1000", "1000/3", "hint", "g")
    assert solution.in_answer_unit("") is solution
    assert math.Solution("3*400", "1200", "hint").in_answer_unit("kg") is None


@pytest.mark.parametrize(
    ("words", "explicit"),
    [("Mi respuesta final es 1200 kg.", True), ("Me salen 1200 kg.", False)],
)
async def test_a_wrong_measured_value_in_a_later_turn_is_graded_only_as_an_explicit_final_answer(
    monkeypatch, words, explicit
):
    checker = platform_for({"read": "1200"})
    tutor, solve, _ = tutor_for(monkeypatch, LATER, checker)
    chat = tutor.chat_ctx.copy()
    chat.add_message(role="user", content="Hay 3 sobres de 400 g. ¿Cuántos gramos hay en total?")
    chat.add_message(role="assistant", content="Muy bien, sigue.")
    await tutor.update_chat_ctx(chat)
    solve.return_value = math.Solution("3*400", "1200", "¿Cuánto pesa un sobre?", "g")
    assert await hear(tutor, Session(), words)
    if explicit:
        assert tutor._homework_verdict == ("(3*400)/1000", "1200", False)
        assert tutor._turn.homework_reply.startswith("Ese resultado no coincide.")
    else:
        assert tutor._homework_verdict is None
        assert not tutor._turn.homework_reply
