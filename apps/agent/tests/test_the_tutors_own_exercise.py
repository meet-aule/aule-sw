"""An exercise that the tutor sets between two steps of the exam's review: they are told
of their answer to it before anything written goes on. Every case is invented."""

import pytest
from test_backing import Model
from test_board import Page
from test_checks import calls_in, spoken
from test_review import CAKE, replying, reviewing
from test_tutor import ScriptedChecker, Session, tool
from test_written import ALIKE, CRATES, FIRST, NEXT_ONE, TEACH, follow, hears, no_wait  # noqa: F401

from aule_agent.review import Review

VOTES = "Rojos sacó 9 votos y Verdes 4. ¿Cuántos votos más tuvo Rojos?"
ASKS = "¿Me preguntas por cuánto ganó uno?"
# The turns that lead to each step where code goes on by itself, and what it goes on to.
SOLVED = {
    "truth": (("24", "15", "15", ASKS), NEXT_ONE),
    "question": (("24, ¿por qué se multiplica?",), ALIKE.text),
    "alike": (("24", "15, ¿por qué?"), TEACH.says),
}


def replies(step, *turns):
    """What code says to each of these turns, after ``VOTES`` was asked there."""
    before = [(said, VOTES) for said in SOLVED[step][0]]
    return follow(Review((CRATES, CAKE)), *before, *turns)[1][len(before) :]


# Regression: #992. «13» was answered with the next question, and at the other two steps
# with «¡Eso es, está bien!» and «¡Correcto!».
@pytest.mark.parametrize("step", SOLVED)
@pytest.mark.parametrize("said", ["13", "Son 13.", "5", "no sé", "la suma", "trece votos más"])
def test_what_is_written_waits_for_an_exercise_of_the_tutors_own(step, said):
    assert replies(step, said) == [""]


@pytest.mark.parametrize("step", SOLVED)
@pytest.mark.parametrize(
    ("told", "then"),
    [
        ("¡Eso es!", "ok"),
        ("No, 13 es la suma. ¿Seguimos?", "sí"),
        ("¡Exacto! ¿Listo para lo que sigue?", "sí"),
        ("¡Muy bien! ¿Qué tal si seguimos?", "ya"),
    ],
)
def test_once_they_are_told_it_goes_on_at_the_next_turn(step, told, then):
    first, after = replies(step, ("5", told), then)
    assert first == "" and after.endswith(SOLVED[step][1])


def test_or_once_the_tutor_offers_the_next_question():
    for told in ("Sí, son 5.", "No: 9 menos 4 son 5."):
        offers = f"{told} ¿Vamos con la pregunta 5?"
        assert replies("truth", ("13", offers), "dale") == ["", NEXT_ONE]


@pytest.mark.parametrize("step", SOLVED)
@pytest.mark.parametrize(
    "told",
    [
        "No, 13 es la suma. ¿Lo intentas otra vez?",
        "Casi. ¿Estás sumando o restando?",
        "Mira otra vez las dos barras.",
        "Vas bien, pero cuenta otra vez.",
        "¡Buen intento! Quita los 4 de los 9.",
        "¡Eso es! Y con 8 y 3 votos, ¿cuántos más son?",
        "¡Muy bien! ¿Cuántos votos son si seguimos y entran 6 más?",
    ],
)
def test_it_waits_until_they_have_it(step, told):
    assert replies(step, ("13", told), "11", "a ver") == ["", "", ""]


def test_they_may_leave_it():
    for said in ("Dame la siguiente pregunta.", "¿Y la 5?", "la siguiente"):
        assert replies("truth", ("13", "No, 13 es la suma."), said)[1] == NEXT_ONE, said


@pytest.mark.parametrize(
    "told", ["Porque hay 4 cajas de 6.", "Son 4 veces 6. ¿Cómo la pensaste?", "¿Por qué crees tú?"]
)
def test_a_why_and_what_they_thought_are_no_exercise(told):
    turns = ("24, ¿por qué se multiplica?", told), "porque son cajas iguales"
    assert follow(Review((CRATES, CAKE)), *turns)[1] == ["", FIRST]


def test_a_step_of_the_question_does_not_hold_back_what_follows_its_answer():
    turns = ("a ver", "¿Cuántos lápices traen 2 cajas?"), ("12", "¿Y las 4 cajas?"), "24"
    assert follow(Review((CRATES, CAKE)), *turns)[1][-1] == FIRST


async def test_they_hear_that_it_is_wrong_and_the_next_question_comes_later():
    page, checker = Page(), ScriptedChecker(posed="Ask it.", judged="Incorrect. Give one hint.")
    tutor, _, _ = reviewing(CRATES, CAKE, checker=checker, board_exchange=page.exchange)
    for said in ("24", "15", "15"):
        await hears(tutor, said)
    # Asked with no question mark: that it was registered tells it.
    await hears(tutor, ASKS, "Rojos sacó 9 votos y Verdes 4. Calcula por cuánto ganó Rojos.")
    await tool(tutor, "pose_exercise")({"expression": "9 - 4"})
    drawn = len(page.drawn)

    turn_ctx, _ = await spoken(tutor, Session(), "13")
    assert calls_in(turn_ctx)[-1].output == "Incorrect. Give one hint."
    told = "No, 13 es la suma. ¿Cuánto le falta a 4 para llegar a 9?"
    assert await replying(tutor, Model(told), "13") == told
    assert tutor._review.step == "truth" and len(page.drawn) == drawn

    checker.exercise = None
    assert await hears(tutor, "5", "¡Eso es! ¿Vamos con la pregunta 5?")
    assert await hears(tutor, "sí") == NEXT_ONE
    assert page.up == CAKE.show
