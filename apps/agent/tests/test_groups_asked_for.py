"""A chart asked for over several days or months, sent with only one of them
(``groups``). Every case here is invented."""

from unittest.mock import AsyncMock

import pytest
from test_tutor import ALLOW, ScriptedGates, Session, hear, tool

from aule_agent import groups
from aule_agent.tutor import SHOWN, Tutor

DAYS = {
    "es": ("Lunes", "Martes", "Miércoles", "Jueves", "Viernes"),
    "en": ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday"),
}
TEAMS = {"es": ["Equipo Sol", "Equipo Luna"], "en": ["Sun team", "Moon team"]}
ASKED = {
    "es": "Hazme un gráfico de barras dobles de lunes a viernes, de dos equipos.",
    "en": "Make me a double bar chart from Monday to Friday, with two teams.",
}


def pairs(language: str, *labels: str) -> dict:
    return {
        "kind": "bar_chart",
        "series": TEAMS[language],
        "bars": [{"label": label, "values": [6 + at, 9 - at]} for at, label in enumerate(labels)],
    }


# Regression: asked for a double bar chart from Monday to Friday, the tutor drew a
# single pair, «Día 1», and stayed with it.
@pytest.mark.parametrize(("language", "only"), [("es", "Día 1"), ("en", "Monday")])
async def test_one_pair_for_a_week_goes_back_to_the_model_once(language, only):
    screen = AsyncMock(return_value=None)
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language=language, gates=gates, show=screen)
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), ASKED[language])

    refused = await show(pairs(language, only))

    # Nothing went up, and the note says what the chart is short of.
    named = ", ".join(DAYS[language][:4])
    assert refused.startswith("Not drawn") and named.lower() in refused.lower()
    screen.assert_not_awaited()
    assert not gates.spoken_texts
    # The one with the five days goes up; and so does the same one, sent again.
    assert (await show(pairs(language, *DAYS[language]))).startswith(SHOWN)
    screen.assert_awaited_once()
    assert await hear(tutor, Session(), ASKED[language])
    assert (await show(pairs(language, only))).startswith("Not drawn")
    assert (await show(pairs(language, only))).startswith(SHOWN)


@pytest.mark.parametrize(
    ("words", "drawn"),
    [
        (ASKED["es"], pairs("es", *DAYS["es"])),
        ("Hazme un gráfico de barras dobles de dos equipos.", pairs("es", "Día 1")),
        ("Hazme un gráfico de barras dobles del lunes.", pairs("es", "Lunes")),
        (ASKED["es"], {"kind": "exercise", "title": "Datos", "lines": ["Lunes: 6 y 9"]}),
    ],
)
async def test_any_other_chart_goes_up_at_once(words, drawn):
    screen = AsyncMock(return_value=None)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), show=screen)
    assert await hear(tutor, Session(), words)

    assert (await tool(tutor, "show")(drawn)).startswith(SHOWN)
    screen.assert_awaited_once()


# --- the days and months the words ask for -------------------------------------

WEEK = DAYS["en"]


@pytest.mark.parametrize(
    ("words", "named"),
    [
        (ASKED["es"], WEEK),
        (ASKED["en"], WEEK),
        ("¿Me haces un gráfico de barras dobles, de dos equipos, de lunes a viernes?", WEEK),
        # Named alone, as what to work on, and with the days in a sentence of their own.
        ("Un gráfico de barras dobles de lunes a viernes, de dos equipos.", WEEK),
        ("Sí, un gráfico de barras dobles. De lunes a viernes, de dos equipos.", WEEK),
        ("Can I have a bar chart? From Monday to Friday.", WEEK),
        ("A double bar chart, Monday to Friday, please.", WEEK),
        ("Dibuja un gráfico de barras de enero a marzo.", ("January", "February", "March")),
        ("Quiero un gráfico de líneas entre agosto y setiembre.", ("August", "September")),
        ("Let’s do a bar graph between May and July.", ("May", "June", "July")),
        ("Hazme barras dobles del sábado al lunes.", ("Saturday", "Sunday", "Monday")),
        ("Ponme lunes, martes y jueves en un gráfico de barras.", (*WEEK[:2], "Thursday")),
        ("Hazme un gráfico de los lunes y los miércoles.", ("Monday", "Wednesday")),
        ("Draw a bar chart for Monday, Tuesday, and Thursday.", (*WEEK[:2], "Thursday")),
    ],
)
def test_a_range_or_a_list_is_read_whole(words, named):
    assert groups.asked(words) == (named,)


@pytest.mark.parametrize(
    "words",
    [
        "",
        # One day, or none.
        "Hazme un gráfico de barras dobles del lunes.",
        "Hazme un gráfico de barras dobles de dos equipos.",
        # A day apart from the rest, one or another, or a bar of them all.
        "Hazme un gráfico de lunes a viernes, pero primero solo el lunes.",
        "Hazme un gráfico: el lunes vendí 5 y el martes 8.",
        "Hazme un gráfico del lunes o del martes.",
        "Hazme un gráfico de lunes, martes o miércoles.",
        "Draw a bar chart for Monday or Tuesday.",
        "Hazme un gráfico de barras con el total de lunes a viernes.",
        "Hazme un gráfico de barras de lunes a viernes en total.",
        # Denied.
        "No quiero un gráfico de lunes a viernes.",
        "Don’t draw a chart from Monday to Friday.",
        # The week of something else.
        "Tengo clases de lunes a viernes. Hazme un gráfico de barras.",
        "Hazme un gráfico de barras. Voy al colegio de lunes a viernes.",
        "I have class from Monday to Friday, can you draw a bar chart?",
        # No request for a chart.
        "¿Cuánto juntaron de lunes a viernes?",
        "De lunes a viernes suben las barras.",
        "Un gráfico de lunes a viernes tiene cinco barras.",
        "Mi libro muestra un gráfico de lunes a viernes.",
        "My book shows a chart from Monday to Friday.",
        "Hazme un problema de lunes a viernes.",
    ],
)
def test_a_doubt_asks_for_nothing(words):
    assert groups.asked(words) == ()


def single(*labels: str) -> dict:
    return {"kind": "bar_chart", "bars": [{"label": label, "value": 4} for label in labels]}


def plot(*names: str) -> dict:
    values = [4] * len(names)
    return {"kind": "plot", "chart": "line", "categories": list(names), "values": values}


@pytest.mark.parametrize(
    ("drawn", "short"),
    [
        (pairs("es", "Día 1"), True),
        (pairs("es", "Lunes"), True),
        (single("Lun"), True),
        (plot("Lunes"), True),
        (pairs("es", "Lunes", "Martes"), False),
        (plot(*DAYS["es"]), False),
        # Both days are there, as the two groups or in the one name.
        ({**pairs("es", "Equipo Sol"), "series": ["Lunes", "Martes"]}, False),
        (single("Lunes a viernes"), False),
        # No chart, or one the contract does not take.
        ({"kind": "table", "headers": ["Lunes"], "cells": []}, False),
        ({"kind": "bar_chart"}, False),
        ({"kind": "bar_chart", "bars": 3}, False),
    ],
)
def test_only_a_chart_with_a_single_name_is_short_of_them(drawn, short):
    assert bool(groups.refusal((WEEK,), drawn, "es")) is short
    assert groups.refusal((), drawn, "es") == ""


def test_the_note_names_them_in_the_students_language_and_no_more_than_fit():
    assert groups.refusal((WEEK,), pairs("es", "Día 1"), "es") == (
        "Not drawn: the student's turn names lunes, martes, miércoles, jueves and viernes, and "
        "this chart has a single name under it. If they asked for a chart of those, draw it with "
        "one for each; otherwise send it again as it is."
    )
    months = groups.asked("Draw a bar chart from January to September.")
    assert "one for each, 5 at most;" in groups.refusal(months, pairs("en", "January"), "en")
    assert "one for each, 8 at most;" in groups.refusal(months, single("January"), "en")
