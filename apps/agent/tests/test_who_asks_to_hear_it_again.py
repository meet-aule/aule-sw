"""Who asks to hear the exam's question again, or what its chart gives, hears it: in its own
words, said by code. That is no try of theirs, so it takes no hint, no step of who is stuck
and no offer to leave it, however many times they ask. Every question here is invented."""

from dataclasses import replace

import pytest
from test_a_way_out_for_who_is_stuck import over
from test_backing import Model
from test_checks import spoken
from test_review import BOXES, CAKE, replying
from test_tutor import Session
from test_who_is_stuck_moves_on import GIVES
from test_written import ADDED, CRATES, GENERAL, hears, no_wait  # noqa: F401

from aule_agent import said_again
from aule_agent.review import Question, Review
from aule_agent.written import IN_PARTS, Written

CHART = {
    "kind": "bar_chart",
    "title": "Mascotas del edificio",
    "bars": [
        {"label": "Perros", "value": 4},
        {"label": "Gatos", "value": 7},
        {"label": "Loros", "value": 7},
        {"label": "Peces", "value": 2},
    ],
}
ASKS = "¿Qué mascotas empatan?"
HINT = "Busca dos barras que lleguen a la misma altura."
PETS = Question(4, ASKS, "Gatos y loros", show=CHART, written=Written({}, HINT))
# What the model tells when it is asked for the chart: the answer is among it.
TELLS = ("Los gatos y los loros empatan.", "Gatos y loros: 7 cada uno.")
CHOICE = replace(PETS, options=("Gatos y loros", "Perros y peces"))

DATA = "Estos son los datos: Perros, 4; Gatos, 7; Loros, 7; Peces, 2."
ONCE, TWICE = f"La pregunta dice: {ASKS}", f"Te la leo otra vez: {ASKS}"

CANNOT_SEE = "no vi bien la pizarra, ¿me lo repites?"
NO_NUMBERS = "pero no me dijiste los números"
ALL_OF_IT = "no escuché bien la pregunta completa, ¿me la repites?"


async def told(tutor, said, *replies):
    """What they hear after ``said``, whether the model is asked for these or not."""
    await spoken(tutor, Session(), said)
    return await replying(tutor, Model(*replies), said)


async def at_the_pets(question=PETS):
    """A tutor that has just put the one of the pets, after a right answer to the one before."""
    tutor, page, marked = over(BOXES, question, CAKE)
    await hears(tutor, "Son 24.", "¡Muy bien, 24! Hay 5 cajas con 7 lápices. ¿Cuántos hay?")
    await hears(tutor, "35", f"¡Muy bien, 35! Vamos con la pregunta 4. {ASKS}")
    assert len(marked) >= 1
    return tutor, page


# Regression: seen in a simulated class. The three turns got a hint, «vamos por partes» and an
# offer to leave the question, which they lost without one wrong answer.
async def test_who_asks_for_it_three_times_hears_it_three_times():
    tutor, _ = await at_the_pets()
    heard = [await told(tutor, said, *TELLS) for said in (CANNOT_SEE, NO_NUMBERS, ALL_OF_IT)]
    assert heard == [f"{DATA} {ONCE}", f"{DATA} {TWICE}", f"{DATA} {ONCE}"]
    review = tutor._review
    assert review.asked == PETS and not review.given
    assert (review.missed, review.parts, review.offered, review.stayed) == (0, 0, False, 0)


async def test_the_model_is_not_asked_and_the_drawing_goes_up_again():
    tutor, page = await at_the_pets()
    page.drawn.clear()
    tutor._showing, tutor._drawn = "exercise", {"kind": "exercise", "lines": ["4 + 7"]}
    assert await hears(tutor, "¿Me repites la pregunta?") == ONCE
    assert page.drawn == [CHART]
    assert await hears(tutor, NO_NUMBERS) == f"{DATA} {TWICE}"
    assert page.drawn == [CHART]


@pytest.mark.parametrize("times", [1, 3, 7])
async def test_it_counts_for_nothing_however_many_times(times):
    tutor, _ = await at_the_pets(CHOICE)
    for _ in range(times):
        assert ASKS in await told(tutor, "¿Me repites la pregunta?", *TELLS)
    # The first wrong answer is the first one.
    assert await told(tutor, "Los perros y los peces.", "Todavía no. ¿Qué barras ves?") == HINT
    assert tutor._review.missed == 1


async def test_nor_between_two_wrong_answers():
    tutor, _, _ = over(CRATES, CAKE)
    assert await hears(tutor, "10") == ADDED
    for _ in range(4):
        before = tutor._review
        assert CRATES.text in await hears(tutor, "No te oí, ¿me repites la pregunta?")
        now = tutor._review
        assert (now.missed, now.parts, now.given) == (before.missed, before.parts, before.given)
    assert await hears(tutor, "10", *GIVES) == GENERAL
    assert tutor._review.missed == 2


# An answer with it is an answer.
@pytest.mark.parametrize(
    ("said", "news", "read"),
    [
        ("Es 24, ¿me repites la pregunta?", "reached", ""),
        ("¿Me repites la pregunta? Creo que es 24.", "reached", ""),
        ("Es 10, ¿me repites la pregunta?", "", "wrong"),
        ("No escuché bien la pregunta completa, pero sale 10.", "", "wrong"),
        # Nor is who says that they do not know it only asking to hear it.
        ("No sé. ¿Me repites la pregunta?", "", "unknown"),
    ],
)
def test_an_answer_with_it_is_still_read(said, news, read):
    review = Review((CRATES, CAKE)).heard(said, CRATES.text, "es")
    assert (review.news, review.hears) == (news, "")
    assert review.read == read or review.misses


@pytest.mark.parametrize(
    "said",
    [
        "Gatos y loros, ¿me repites la pregunta?",
        "Los perros, ¿me lo repites?",
        "La B, ¿me repites la pregunta?",
        "¿Cuántos gatos hay? No veo la pizarra.",
        "¿Me repites la pregunta 3?",
        "¿Me repites la pregunta anterior?",
        "¿Tengo que sumar los números? Repíteme la pregunta.",
        "¿Me explicas la pregunta?",
        "No quiero que me repitas la pregunta.",
        "Ya me repetiste la pregunta.",
    ],
)
def test_who_asks_or_says_something_else_does_not_only_ask_for_it(said):
    assert Review((PETS, CAKE)).heard(said, ASKS, "es").hears == ""


@pytest.mark.parametrize(
    "said",
    [
        "¿Me la repites una vez más?",
        "Espera un momento, no te escuché bien.",
        "No, ¿me repites la pregunta 4?",
        "No veo los números de los gatos.",
        "Mi hermano está gritando, no escuché la pregunta.",
    ],
)
def test_however_they_say_it(said):
    review, words = Review((PETS, CAKE)).heard(said, ASKS, "es").follows(hurry=False)
    assert words.endswith(ONCE) and review.fresh is False


# With no name it is what was said last: the question, or something since then.
async def test_what_was_said_last_is_the_question_only_when_it_was():
    tutor, _ = await at_the_pets()
    again = "¿Me lo repites?"
    assert await hears(tutor, again) == ONCE
    await hears(tutor, "mmm", "Mira las barras. ¿Cuál es la más alta?")
    step = "¿Cuál de las barras es la más alta?"
    assert await hears(tutor, again, step) == step
    # And one that gives the answer away is the question again, with no hint.
    assert await hears(tutor, again, *TELLS) == TWICE
    assert not tutor._review.given and tutor._review.parts == 0


async def test_a_hint_they_ask_to_hear_again_is_not_the_question():
    tutor, _, _ = over(CRATES, CAKE)
    assert await hears(tutor, "10") == ADDED
    assert await hears(tutor, "¿Qué?", ADDED) == ADDED
    assert tutor._review.missed == 1


# A reply that gave the answer away to who was not wrong nor at a loss: the question again.
async def test_who_was_not_wrong_is_not_taken_for_stuck():
    tutor, _ = await at_the_pets(CHOICE)
    assert await hears(tutor, "Hay cuatro barras.", TELLS[0]) == HINT
    for line in (ONCE, TWICE, ONCE):
        assert await hears(tutor, "Hay cuatro barras.", *TELLS) == line
    assert tutor._review.parts == 0 and not tutor._review.offered
    # Who is wrong goes on as before.
    assert await hears(tutor, "Los perros y los peces.", *TELLS) == IN_PARTS


def heard_over(show, said, **changes):
    review = Review((replace(PETS, show=show, **changes), CAKE)).heard(said, ASKS, "es")
    return review.hears, review.follows(hurry=False)[1]


def test_what_is_told_of_each_drawing():
    asks = "No veo la pregunta."
    two = {
        "kind": "bar_chart",
        "series": ["Norte", "Sur"],
        "bars": [{"label": "Lunes", "values": [3, 5]}, {"label": "Martes", "values": [6, 1]}],
    }
    given = "Estos son los datos: Lunes, Norte 3, Sur 5; Martes, Norte 6, Sur 1."
    assert heard_over(two, asks) == ("data", f"{given} {ONCE}")
    table = {"kind": "table", "headers": ["Día", "Pan"], "cells": [["Lunes", "3"], ["Martes", "6"]]}
    given = "Estos son los datos: Día, Pan; Lunes, 3; Martes, 6."
    assert heard_over(table, asks) == ("data", f"{given} {ONCE}")
    assert heard_over(None, asks) == ("data", ONCE)
    options = ("Gatos y loros", "Perros y peces")
    given = "Las opciones son: Gatos y loros; Perros y peces."
    assert heard_over(None, asks, options=options) == ("data", f"{ONCE} {given}")
    assert heard_over(None, "¿Me repites la pregunta?", options=options) == ("question", ONCE)
    # A cell to find, or a drawing with no list of what it has, is told by the model.
    for more in ({**table, "cells": [["Lunes", "?"]]}, {"kind": "clock", "hour": 4, "minute": 10}):
        assert heard_over(more, asks) == ("question", ONCE)
        assert heard_over(more, "No veo la pizarra.") == ("it", "")


@pytest.mark.parametrize(
    ("said", "hears"),
    [
        (CANNOT_SEE, "data"),
        (NO_NUMBERS, "data"),
        (ALL_OF_IT, "data"),
        ("¿Cuáles eran los datos?", "data"),
        ("dime los números otra vez", "data"),
        ("la pizarra no carga", "data"),
        ("no me sale el gráfico", "data"),
        ("no la veo", "data"),
        ("¿me pones otra vez el gráfico?", "data"),
        ("no me has dicho los números", "data"),
        ("no puedo ver bien la pregunta", "data"),
        ("¿me repites la pregunta, por favor?", "question"),
        ("léeme la pregunta otra vez", "question"),
        ("no me leíste la pregunta", "question"),
        ("se me olvidó la pregunta", "question"),
        ("no me acuerdo cuál era la pregunta", "question"),
        ("¿me muestras otra vez esa pregunta?", "question"),
        ("no escuché, repite por favor", "it"),
        ("no te entendí, ¿me lo repites?", "it"),
        ("¿Qué dijiste?", "it"),
        ("Perdón, ¿cómo?", "it"),
        # How to do it, as likely as not.
        ("¿Cómo?", ""),
        ("el siete se repite", ""),
        ("no me sale el ejercicio", ""),
        ("ya vi la pregunta", ""),
        ("no veo la diferencia", ""),
        ("dime otra pregunta", ""),
        ("leí los números y son iguales", ""),
        ("creo que los números son iguales", ""),
        ("¿por qué me repites la pregunta?", ""),
        ("me dijiste lo mismo otra vez", ""),
        ("no repitas la pregunta", ""),
        ("otra pregunta", ""),
    ],
)
def test_what_they_ask_to_hear_is_read_in_one_place(said, hears):
    assert said_again.what_to_hear(said)[0] == hears
    assert not hears or said_again.asks_to_hear_it(said)


@pytest.mark.parametrize(
    ("line", "what"),
    [
        ("¿Te lo repito?", "it"),
        ("¿Quieres que te repita la pregunta?", "question"),
        ("¿Quieres que te diga los números?", "data"),
        ("¿Te repito la pregunta o vamos con la siguiente?", ""),
        ("¿Me repites la pregunta?", ""),
        ("¿Vamos con la siguiente pregunta?", ""),
    ],
)
def test_so_is_a_yes_to_hearing_it(line, what):
    assert said_again.what_to_hear("Sí, por favor.", line)[0] == what
    assert said_again.what_to_hear("No.", line)[0] == ""


# Who was wrong twice before is stuck, and that turn is still none of it.
def test_it_is_no_step_of_who_is_stuck_already():
    review = Review((CRATES, CAKE), missed=4, parts=1, stayed=2, offered=True, begun=True)
    for said, hears_it in (("¿Me repites la pregunta?", "question"), ("¿Me lo repites?", "it")):
        now = review.heard(said, "¿Cuántas cajas ves?", "es")
        assert now.hears == hears_it and not (now.misses or now.brings or now.takes_offer)
        assert not now.needs_news and not now.going_nowhere
        after = now.follows(hurry=False)[0]
        assert (after.missed, after.parts, after.stayed, after.offered) == (4, 1, 2, True)
