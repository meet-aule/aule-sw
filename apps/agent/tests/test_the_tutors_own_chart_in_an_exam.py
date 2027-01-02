"""The tutor puts up a drawing of its own while a question of the exam is still open: what
answers it is no answer to the exam's, though both charts have the same numbers. With the
exam's own drawing up, one that helps with it or none, a wrong answer is read as before.
Every question, chart and number here is invented."""

from dataclasses import replace

import pytest
from test_board import Page
from test_review import CAKE, reviewing
from test_written import hears, no_wait  # noqa: F401

from aule_agent.review import STUCK_AFTER, Question, Review
from aule_agent.written import IN_PARTS, Written


def chart(title, groups, **rows):
    bars = [{"label": label, "values": list(values)} for label, values in rows.items()]
    return {"kind": "bar_chart", "title": title, "series": list(groups), "bars": bars}


def of_one_group(title, **bars):
    bars = [{"label": label, "value": value} for label, value in bars.items()]
    return {"kind": "bar_chart", "title": title, "bars": bars}


SECTIONS = chart("Votos por sección", ("Sección A", "Sección B"), Rojo=(8, 3), Azul=(6, 2))
ROW, GENERAL = "Sumaste la fila del rojo. Mira solo la sección A.", "Mira de quién es cada barra."
VOTES = Question(
    7,
    "¿Cuántos votos tuvo la sección A en total?",
    "14 votos",
    ("8 votos", "11 votos", "14 votos", "19 votos"),
    SECTIONS,
    written=Written({"11 votos": ROW}, GENERAL),
)
# With nothing written for it.
PLAIN = replace(VOTES, written=None)
# The tutor's own, with the same numbers.
SPORTS = chart("Votos por deporte", ("Niños", "Niñas"), Fútbol=(8, 3), Vóley=(2, 6))
IN_ALL = "¿Cuál es el total de votos por fútbol?"
RIGHT = "¡Muy bien, son 11! ¿Y ahora la de tu examen?"


# Regression: #1060. They asked for other charts, added the tutor's own right, and heard the
# hint for who adds the wrong bars of the exam's.
@pytest.mark.parametrize("question", [VOTES, PLAIN], ids=["with a hint", "nothing written"])
@pytest.mark.parametrize("said", ["Son 11", "11"])
async def test_what_answers_the_tutors_own_chart_hears_no_hint_of_the_exam(question, said):
    page = Page()
    tutor, _, marked = reviewing(question, CAKE, board_exchange=page.exchange)
    page.up, tutor._showing, tutor._drawn = SPORTS, "bar_chart", dict(SPORTS)
    assert await hears(tutor, "¿Podemos ver otros gráficos?", IN_ALL) == IN_ALL

    assert await hears(tutor, said, RIGHT) == RIGHT

    review = tutor._review
    assert (review.at, review.reached, review.read, review.missed) == (0, False, "", 0)
    assert review.answers_another and page.up == SPORTS and marked == []


def after(said, asked, drawn, question=VOTES):
    """The session after one more turn of who was wrong at the question again and again."""
    stuck = Review((question, CAKE), begun=True, missed=STUCK_AFTER - 1)
    return replace(stuck, wrongs=frozenset({"11 votos"}), given=(ROW, GENERAL)).heard(
        said, asked, "es", drawn=drawn
    )


OTHERS = [
    SPORTS,
    # Another of the same sections, and the tutor's as a table, a card and a few groups.
    chart("Votos por sección", ("Sección A", "Sección B"), Rojo=(9, 4), Azul=(5, 1)),
    of_one_group("Votos", Fútbol=8, Vóley=3),
    {
        "kind": "table",
        "headers": ["Deporte", "Niños", "Niñas"],
        "cells": [["Fútbol", "8", "3"], ["Vóley", "2", "6"]],
    },
    {"kind": "exercise", "lines": ["Fútbol tiene 8 votos de niños y 3 de niñas."]},
    {"kind": "counters", "groups": [{"count": 5}, {"count": 4}]},
]


@pytest.mark.parametrize("drawn", OTHERS)
@pytest.mark.parametrize("question", [VOTES, PLAIN], ids=["with a hint", "nothing written"])
@pytest.mark.parametrize("said", ["Son 11", "no sé", "son 19"])
def test_over_a_drawing_of_the_tutors_own_nothing_is_read_of_the_question(drawn, question, said):
    now = after(said, IN_ALL, drawn, question)

    assert now.answers_another and not now.misses and now.missed == STUCK_AFTER - 1
    assert (now.read, now.option) == ("", "")
    assert now.follows(hurry=False)[1] == "" and not now.going_nowhere


HELPS = [
    None,
    SECTIONS,
    of_one_group("Votos de la sección A", Rojo=8, Azul=6),
    {"kind": "counters", "groups": [{"count": 8}, {"count": 6}]},
    {"kind": "exercise", "lines": ["8 + 6 = ?"]},
    {"kind": "number_line", "from": 0, "to": 20, "step": 1},
    {
        "kind": "table",
        "headers": ["Color", "Sección A", "Sección B"],
        "cells": [["Rojo", "8", "3"], ["Azul", "6", "2"]],
    },
]


@pytest.mark.parametrize("drawn", HELPS)
@pytest.mark.parametrize(("said", "read"), [("Son 11", "wrong"), ("no sé", "unknown")])
def test_with_a_drawing_of_the_question_who_is_stuck_gets_the_way_out(drawn, said, read):
    now = after(said, "¿Cuántos votos son en total?", drawn)

    assert now.read == read and now.misses and not now.answers_another
    assert now.follows(hurry=False)[1] == IN_PARTS


@pytest.mark.parametrize(
    "asked",
    ["¿Cuántos votos tuvo la sección A en total?", "Volvamos a la pregunta 7. ¿Cómo la pensaste?"],
)
def test_back_at_the_question_with_its_own_chart_still_up_it_is_read(asked):
    now = after("Son 11", asked, SPORTS)

    assert (now.read, now.option) == ("wrong", "11 votos") and now.misses


# --- the numbers of code's own lines ----------------------------------------------------

GREATER = Question(4, "¿Qué fracción es mayor, 3/4 o 3/8?", "3/4", ("3/4", "3/8"))


# «La pregunta 5» is no number of another problem, whoever says it.
@pytest.mark.parametrize(
    "asked", ["¿Dejamos esta por ahora y vamos con la pregunta 5?", "¿O prefieres ver la 5?"]
)
def test_the_number_of_a_question_is_of_no_problem(asked):
    now = Review((GREATER, CAKE), begun=True).heard("3/8", asked, "es")

    assert now.read == "wrong" and now.misses and not now.answers_another


# Nor are those of a hint that is written for the question.
def test_the_numbers_of_a_written_hint_are_of_no_other_problem():
    hint = "Dibuja 2 tortas iguales. ¿Cuál tiene las tajadas más grandes?"
    asked = replace(GREATER, written=Written({}, hint))
    now, line = Review((asked, CAKE)).heard("3/8", GREATER.text, "es").follows(hurry=False)
    assert line == hint

    now = now.heard("3/8", line, "es")

    assert now.read == "wrong" and now.missed == 2
