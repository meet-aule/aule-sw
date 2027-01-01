"""A doubt about the tutor's exercise is not a problem that the student brings.

The tutor asked an exercise with numbers of its own, and the student thought aloud with a
question before the answer: «los pedazos son de 5 y tengo 4 pedazos? entonces 4/5». Their
own question was taken for the problem, solved without the tutor's story, and a right
answer heard «Necesito comprobar qué cantidad pide el problema».
"""

from unittest.mock import AsyncMock, MagicMock

import pytest
from test_backing import Model, words
from test_checks import asked
from test_own_arithmetic import Unregistered, tutor_with
from test_tutor import Session

from aule_agent import homework_math as math
from aule_agent.next_step import LINES

CAKE = {
    "es": "Tengo 1/5 de una torta y me dan 3/5 más. ¿Qué fracción tengo ahora?",
    "en": "I have 1/5 of a cake and get 3/5 more. What fraction do I have now?",
}
REPLY = {"es": "¡Eso! Los pedazos no cambian de tamaño.", "en": "Yes! The pieces stay the same."}
UNRESOLVED = {language: math.feedback(None, "", language) for language in ("es", "en")}


async def said_after(monkeypatch, lines, text, language, *, read, verdict=None):
    """What the tutor says to ``text`` after ``lines``, and the problems sent to be solved."""
    checker = Unregistered()
    checker.read_homework = AsyncMock(return_value=read)
    checker.verify_homework = AsyncMock(return_value=verdict)
    solve = AsyncMock(return_value=math.Solution("12 + 5", "17", "?"))
    monkeypatch.setattr(math, "solve", solve)
    tutor = await tutor_with(*lines, checker=checker, language=language)
    tutor._homework_model = MagicMock()
    said = words(await asked(tutor, Session(), Model(REPLY[language], REPLY[language]), text))
    return said, [call.args[1] for call in solve.await_args_list]


@pytest.mark.parametrize(
    ("text", "language"),
    [
        ("los pedazos son de 5 y tengo 4 pedazos? entonces 4/5", "es"),
        ("¿el 5 se queda igual y sumo 1 y 3? entonces 4/5", "es"),
        ("¿qué hago con el 5, lo sumo también? me sale 4/5", "es"),
        ("the pieces are fifths and I have 4 pieces? so 4/5", "en"),
        ("do I leave the 5 and add 1 and 3? so 4/5", "en"),
    ],
)
async def test_a_doubt_about_the_tutors_exercise_is_left_to_the_tutor(monkeypatch, text, language):
    said, solved = await said_after(monkeypatch, [CAKE[language]], text, language, read="4/5")
    assert said == f"{REPLY[language]} {LINES[language]['unsure'][0]}"
    # Nor is a model called to solve it.
    assert solved == []


@pytest.mark.parametrize(
    ("doubt", "then", "language"),
    [
        ("los pedazos son de 5 y tengo 4 pedazos?", "me sale 4/5", "es"),
        ("the pieces are fifths and I have 4 pieces?", "I got 4/5", "en"),
    ],
)
async def test_nor_is_a_later_answer_judged_against_it(monkeypatch, doubt, then, language):
    again = {"es": "Piensa en la torta. ¿Cuánto tienes?", "en": "Think of the cake. How much?"}
    lines = [CAKE[language], doubt, again[language]]
    said, solved = await said_after(monkeypatch, lines, then, language, read="4/5")
    assert (said, solved) == (f"{REPLY[language]} {LINES[language]['unsure'][0]}", [])


@pytest.mark.parametrize(
    ("text", "language"),
    [
        (
            "oye y en mi tarea dice: Ana tiene 12 y le dan 5, ¿cuántos tiene? Mi respuesta es 17.",
            "es",
        ),
        ("Ana tiene 12 lápices y le dan 7. ¿Cuál es el total? Mi respuesta es 19.", "es"),
        (
            "hey and my homework says: Ana has 12 and gets 5, how many does she have? "
            "My answer is 17.",
            "en",
        ),
    ],
)
async def test_a_problem_they_bring_after_it_still_goes_to_the_verifier(
    monkeypatch, text, language
):
    lines = [CAKE[language]]
    said, solved = await said_after(monkeypatch, lines, text, language, read=None, verdict=True)
    assert len(solved) == 1 and "Ana" in solved[0]
    assert said not in (REPLY[language], UNRESOLVED[language])

    # The fixed line stays for it when the verifier cannot tell.
    said, _ = await said_after(monkeypatch, lines, text, language, read=None)
    assert said == UNRESOLVED[language]


@pytest.mark.parametrize(
    ("problem", "step", "text", "language"),
    [
        (
            "Ana tiene 12 canicas y le dan 5. ¿Cuántas canicas tiene?",
            "Vamos por partes: ¿cuánto es 10 más 5?",
            "Mi respuesta es 15.",
            "es",
        ),
        (
            "Ana has 12 marbles and gets 5. How many marbles does she have?",
            "One step at a time: how much is 10 plus 5?",
            "My answer is 15.",
            "en",
        ),
    ],
)
async def test_an_answer_to_the_tutors_step_that_is_not_known_is_left_to_the_tutor(
    monkeypatch, problem, step, text, language
):
    lines = ["¡Hola!", problem, step]
    said, solved = await said_after(monkeypatch, lines, text, language, read="15")
    assert solved == [problem]
    assert said == f"{REPLY[language]} {LINES[language]['unsure'][0]}"


@pytest.mark.parametrize(
    ("text", "language"),
    [
        ("¿qué hago con el 5?", "es"),
        ("¿por qué se queda el 5?", "es"),
        ("y el 5 se queda igual, ¿no?", "es"),
        ("¿cuánto es 3 más 1?", "es"),
        ("tengo 1/5 y me dan 3/5, ¿cuánto es?", "es"),
        ("what do I do with the 5?", "en"),
        ("why does the 5 stay?", "en"),
    ],
)
def test_what_is_a_doubt(text, language):
    assert math.is_a_doubt(text, CAKE[language], language)


@pytest.mark.parametrize(
    ("text", "language"),
    [
        ("oye y en mi tarea dice: Ana tiene 12 y le dan 5, ¿cuántos tiene?", "es"),
        ("tengo 12 soles y gasto 5, ¿qué me queda?", "es"),
        ("Calcula el área de un rectángulo de 4 por 7.", "es"),
        ("Ana has 12 and gets 7. What is the total?", "en"),
        ("I had 20 and gave away 6, what's left?", "en"),
    ],
)
def test_what_is_a_problem_of_theirs(text, language):
    assert not math.is_a_doubt(text, CAKE[language], language)


@pytest.mark.parametrize(
    ("line", "language", "exercise"),
    [
        (CAKE["es"], "es", True),
        (CAKE["en"], "en", True),
        ("¿Cuánto es 7 por 6?", "es", True),
        ("¡Hola! ¿Qué hacemos hoy?", "es", False),
        ("Mira los pedazos. ¿De qué tamaño son?", "es", False),
    ],
)
def test_what_is_an_exercise_of_the_tutors(line, language, exercise):
    assert math.is_an_exercise(line, language) is exercise
