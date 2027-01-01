"""A chart asked for over several days or months, sent with only one of them or
without some (``groups``). Every case here is invented."""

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


# Regression: asked for the same, the tutor drew the first few days, and stayed with them.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_some_of_the_days_go_back_to_the_model_once(language):
    screen = AsyncMock(return_value=None)
    tutor = Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 4), show=screen)
    show = tool(tutor, "show")
    some = pairs(language, *DAYS[language][:4])
    assert await hear(tutor, Session(), ASKED[language])

    refused = await show(some)

    assert refused.startswith("Not drawn")
    assert f"leaves out {DAYS[language][4].lower()}." in refused.lower()
    screen.assert_not_awaited()
    # The one with the five goes up; and so does the same one, sent again.
    assert (await show(pairs(language, *DAYS[language]))).startswith(SHOWN)
    screen.assert_awaited_once()
    assert await hear(tutor, Session(), ASKED[language])
    assert (await show(some)).startswith("Not drawn")
    assert (await show(some)).startswith(SHOWN)


WITHOUT_WEDNESDAY = pairs("es", "Lunes", "Martes", "Jueves", "Viernes")


@pytest.mark.parametrize(
    ("words", "drawn"),
    [
        # All that is left once a day is taken out, and the two that are compared.
        (
            "Hazme un gráfico de barras dobles de lunes a viernes, pero sin el miércoles.",
            WITHOUT_WEDNESDAY,
        ),
        ("Hazme un gráfico que compare el lunes con el viernes.", pairs("es", "Lunes", "Viernes")),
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


# Regression: what they say of the five days on their screen asks for no other chart.
async def test_two_days_told_of_the_chart_on_the_screen_ask_for_nothing():
    screen = AsyncMock(return_value=None)
    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 4), show=screen)
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), ASKED["es"])
    assert (await show(pairs("es", *DAYS["es"]))).startswith(SHOWN)

    assert await hear(tutor, Session(), "El lunes y el martes juntaron igual.")

    assert (await show(pairs("es", "Lunes", "Martes", "Miércoles"))).startswith(SHOWN)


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
        # One of them taken out, or two compared.
        "Hazme un gráfico de lunes a viernes, pero sin el miércoles.",
        "Hazme un gráfico de lunes a viernes menos el jueves.",
        "Hazme un gráfico de lunes a viernes. Quita el viernes.",
        "Draw a bar chart from Monday to Friday, but without Wednesday.",
        "Hazme un gráfico que compare el lunes con el viernes.",
        # Denied.
        "No quiero un gráfico de lunes a viernes.",
        "Don’t draw a chart from Monday to Friday.",
        # The week of something else.
        "Tengo clases de lunes a viernes. Hazme un gráfico de barras.",
        "Hazme un gráfico de barras. Voy al colegio de lunes a viernes.",
        "Voy al cole de lunes a viernes, hazme un gráfico de frutas.",
        "I have class from Monday to Friday, can you draw a bar chart?",
        # No request for a chart.
        "¿Cuánto juntaron de lunes a viernes?",
        "El lunes y el martes juntaron igual.",
        "Quita el viernes.",
        "Compara el lunes con el viernes.",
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
        # Some of them, and not the rest.
        (pairs("es", "Lunes", "Martes"), True),
        (pairs("es", "Lunes", "Martes", "Miércoles"), True),
        (single("Lun", "Mar", "Mié", "Jue"), True),
        (single("Lunes", "Total"), True),
        (plot("Lunes", "Viernes"), True),
        (plot(*DAYS["es"]), False),
        # As many names as days, whatever they are.
        (single("Lun", "Mar", "X", "J", "V"), False),
        # A name for two of them, and a chart of something else.
        (single("Lunes a miércoles", "Jueves y viernes"), False),
        (single("Manzanas", "Peras", "Uvas"), False),
        (single("Equipo Mar", "Equipo Sol"), False),
        # Both days are there, as the two groups or in the one name.
        ({**pairs("es", "Equipo Sol"), "series": ["Lunes", "Martes"]}, False),
        (single("Lunes a viernes"), False),
        # No chart, or one the contract does not take.
        ({"kind": "table", "headers": ["Lunes"], "cells": []}, False),
        ({"kind": "bar_chart"}, False),
        ({"kind": "bar_chart", "bars": 3}, False),
    ],
)
def test_a_chart_with_a_single_name_or_without_some_of_them_is_short(drawn, short):
    assert bool(groups.refusal((WEEK,), drawn, "es")) is short
    assert groups.refusal((), drawn, "es") == ""


def test_the_note_names_them_in_the_students_language_and_no_more_than_fit():
    assert groups.refusal((WEEK,), pairs("es", "Día 1"), "es") == (
        "Not drawn: the student's turn names lunes, martes, miércoles, jueves and viernes, and "
        "this chart has a single name under it. If they asked for a chart of those, draw it with "
        "one for each; otherwise send it again as it is."
    )
    assert groups.refusal((WEEK,), pairs("en", *WEEK[:3]), "en") == (
        "Not drawn: the student's turn names Monday, Tuesday, Wednesday, Thursday and Friday, "
        "and this chart leaves out Thursday and Friday. If they asked for a chart of those, draw "
        "it with one for each; otherwise send it again as it is."
    )
    months = groups.asked("Draw a bar chart from January to September.")
    assert "one for each, 5 at most;" in groups.refusal(months, pairs("en", "January"), "en")
    assert "one for each, 8 at most;" in groups.refusal(months, single("January"), "en")


@pytest.mark.parametrize(
    ("words", "names", "left_out"),
    [
        ("Hazme un gráfico de barras de enero a abril.", ("Enero", "Febrero"), "marzo and abril"),
        ("Hazme un gráfico de lunes, martes y jueves.", ("Lunes", "Martes"), "jueves"),
        ("Hazme un gráfico de lunes, martes y jueves.", ("Lunes", "Martes", "Jueves"), ""),
        # More than a chart holds: 8, or 5 with two series.
        ("Hazme un gráfico de barras de enero a diciembre.", ("Enero", "Febrero"), ""),
        # Two charts: each goes up with its own.
        ("Hazme un gráfico de lunes a viernes y otro de enero a abril.", DAYS["es"], ""),
        (
            "Hazme un gráfico de lunes a viernes y otro de enero a abril.",
            ("Enero", "Febrero", "Marzo"),
            "abril",
        ),
        # Some of them named again: left out, or a chart of their own.
        (
            "Hazme un gráfico de lunes a viernes, sin el martes y el jueves.",
            ("Lunes", "Miércoles", "Viernes"),
            "",
        ),
        (
            "Hazme un gráfico de lunes a viernes y otro de lunes a miércoles.",
            ("Lunes", "Martes", "Miércoles"),
            "",
        ),
    ],
)
def test_the_note_names_what_a_chart_leaves_out(words, names, left_out):
    refused = groups.refusal(groups.asked(words), single(*names), "es")
    assert f"leaves out {left_out}." in refused if left_out else refused == ""


def test_seven_days_do_not_fit_in_a_chart_of_two_series():
    days = groups.asked("Hazme barras dobles de lunes a domingo.")
    assert groups.refusal(days, pairs("es", "Lunes", "Martes", "Miércoles"), "es") == ""
    assert "leaves out" in groups.refusal(days, single("Lunes", "Martes", "Miércoles"), "es")
