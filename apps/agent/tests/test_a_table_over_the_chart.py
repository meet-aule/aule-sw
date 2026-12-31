"""A table and the chart of bars the student reads, taken one for the other
(``chart_tables``). Every case here is invented."""

import pytest
from test_backing import Model, calls, conversation, step, words
from test_board import Page
from test_board_in_free_practice import goes_on, practising
from test_tutor import Session, hear, tool

from aule_agent.backing import Again, State, resolve
from aule_agent.tutor import SHOWN

DAYS = {
    "es": ("Lunes", "Martes", "Miércoles", "Jueves", "Viernes"),
    "en": ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday"),
}
GROUPS = {"es": ["Grupo Sol", "Grupo Mar"], "en": ["Sun group", "Sea group"]}
DAY = {"es": "Día", "en": "Day"}
VALUES = ((3, 5), (6, 2), (7, 4), (4, 9), (8, 6))


def chart(language="es", title=None):
    title = title or {"es": "Tapas juntadas", "en": "Caps collected"}[language]
    bars = [
        {"label": day, "values": list(values)}
        for day, values in zip(DAYS[language], VALUES, strict=True)
    ]
    return {"kind": "bar_chart", "title": title, "series": GROUPS[language], "bars": bars}


def table(headers, *cells, **more):
    return {"kind": "table", "headers": headers, "cells": [list(row) for row in cells], **more}


ROWS = [(day, str(sol), str(mar)) for day, (sol, mar) in zip(DAYS["es"], VALUES, strict=True)]
HEADERS = ["Día", *GROUPS["es"]]


def same(language="es"):
    """The table of the chart's own days, groups and values."""
    rows = [(day, *map(str, each)) for day, each in zip(DAYS[language], VALUES, strict=True)]
    return table([DAY[language], *GROUPS[language]], *rows)


# Regression: #993. A right reply called the chart «la tabla». It was held, the model was
# told to draw a table, and that table took the place of the bars being read: the student's
# next right answer was held to nothing.
@pytest.mark.parametrize(
    ("language", "read", "reply", "then"),
    [
        (
            "es",
            "El miércoles el Grupo Sol juntó siete.",
            "¡Exacto! Así dice la tabla. Ahora dime: ¿cuántas tapas juntó el Grupo Sol el jueves?",
            "El jueves del Grupo Sol marca cuatro tapas.",
        ),
        (
            "es",
            "Siete.",
            "¡Muy bien! Mira otra vez la tabla. ¿Cuántas tapas juntó el Grupo Sol el jueves?",
            "Cuatro.",
        ),
        (
            "en",
            "On Wednesday the Sun group got seven.",
            "Exactly! That is what the table says. How many caps did the Sun group collect on "
            "Thursday?",
            "Four.",
        ),
    ],
)
async def test_the_chart_called_a_table_stays_and_the_next_bar_is_read(language, read, reply, then):
    page, up = Page(), chart(language)
    tutor = await practising(page, up, language=language)

    # The model is asked once, with nothing to draw.
    assert await goes_on(tutor, read, reply) == reply
    assert page.up == up and page.drawn == []

    assert await hear(tutor, Session(), then)
    assert tutor.turn_check is not None and tutor.turn_check.by == ("code",)


# Regression: #993. Nothing held a table to the chart whose place it took.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_table_of_the_same_numbers_does_not_take_the_charts_place(language):
    page, up = Page(), chart(language)
    tutor = await practising(page, up, language=language)
    show = tool(tutor, "show")

    assert await hear(tutor, Session(), {"es": "Siete.", "en": "Seven."}[language])
    assert (await show(same(language))).startswith("Not drawn")
    assert page.up == up and page.drawn == []
    # As any drawing refused for what was asked, the same one sent again goes up.
    assert (await show(same(language))).startswith(SHOWN)
    assert page.up == same(language)


@pytest.mark.parametrize(
    "drawn",
    [
        # Short names, and on its side.
        table(["Día", "Sol", "Mar"], *((row[0][:3], *row[1:]) for row in ROWS)),
        table(["Grupo", *DAYS["es"][:4]], ["Grupo Sol", *"3674"], ["Grupo Mar", *"5249"]),
        # A part of it, or one group, which only the title tells.
        table(HEADERS, *ROWS[:2]),
        table(["Día", "Tapas"], *(row[:2] for row in ROWS), title="Tapas del Grupo Sol"),
        # A row for each bar, a unit in each cell.
        table(["Día", "Grupo", "Tapas"], ["Lunes", "Grupo Sol", "3"], ["Martes", "Grupo Mar", "2"]),
        table(HEADERS, *((day, f"{sol} tapas", f"{mar} tapas") for day, sol, mar in ROWS)),
        # What is worked out of the bars tells even more.
        table(HEADERS, *ROWS, ["Total", "28", "26"]),
        table([*HEADERS, "Diferencia"], *((*row, "2") for row in ROWS[:1])),
    ],
)
async def test_however_it_is_laid_out_it_is_the_same_table(drawn):
    page = Page()
    tutor = await practising(page, chart())
    assert await hear(tutor, Session(), "Siete.")
    assert (await tool(tutor, "show")(drawn)).startswith("Not drawn")
    assert page.up == chart()


@pytest.mark.parametrize(
    "drawn",
    [
        # With a cell to find, or to fill.
        table(HEADERS, *ROWS[:4], ["Viernes", "?", "6"]),
        table(HEADERS, ["Lunes", "3", ""], ["Martes", "", "2"]),
        # Other numbers, other groups, one more group, or each other's numbers.
        table(HEADERS, ["Lunes", "9", "1"], ["Martes", "6", "2"]),
        table(["Día", "Grupo Luz", "Grupo Río"], ["Lunes", "3", "5"], ["Martes", "6", "2"]),
        table([*HEADERS, "Grupo Luz"], *((*row, "1") for row in ROWS)),
        table(["Día", "Grupo Mar", "Grupo Sol"], *ROWS),
        table(["Cajas", "Lápices"], ["1", "3"], ["2", "6"]),
    ],
)
async def test_a_table_with_something_of_its_own_is_drawn(drawn):
    page = Page()
    tutor = await practising(page, chart())
    assert await hear(tutor, Session(), "Siete.")
    assert (await tool(tutor, "show")(drawn)).startswith(SHOWN)
    assert page.up == drawn


@pytest.mark.parametrize(
    ("language", "offered", "said", "drawn"),
    [
        ("es", "", "Ponlo en una tabla.", True),
        ("es", "", "No entiendo el gráfico, mejor una tabla.", True),
        ("es", "", "¿Y la tabla?", True),
        ("en", "", "Can you put it in a table?", True),
        ("es", "Muy bien. ¿Quieres verlo en una tabla?", "Sí.", True),
        ("en", "Very good. Do you want to see it in a table?", "Yes.", True),
        # Not wanted, or only what they call the chart.
        ("es", "Muy bien. ¿Quieres verlo en una tabla?", "No, sigamos.", False),
        ("es", "", "No me hagas una tabla.", False),
        ("es", "", "En la tabla dice siete.", False),
        ("en", "", "The table says seven.", False),
        ("es", "En la tabla, ¿cuántas tapas juntó el Grupo Sol el jueves?", "Cuatro.", False),
    ],
)
async def test_a_table_the_student_wants_is_drawn(language, offered, said, drawn):
    page, up = Page(), chart(language)
    tutor = await practising(page, up, language=language)
    if offered:
        assert await goes_on(tutor, {"es": "Siete.", "en": "Seven."}[language], offered) == offered
    assert await hear(tutor, Session(), said)
    told = await tool(tutor, "show")(same(language))
    assert told.startswith(SHOWN if drawn else "Not drawn")
    assert page.up == (same(language) if drawn else up)


# Asked for, it is drawn before the reply speaks of it, as it always was.
async def test_a_table_asked_for_and_only_spoken_of_is_drawn_first():
    page = Page()
    tutor = await practising(page, chart())
    wants, reply = "Ponlo en una tabla.", "¡Claro! Mira la tabla. ¿Qué día juntó más el Grupo Sol?"
    assert await hear(tutor, Session(), wants)
    model = Model(reply, same())
    first = await step(tutor, model, conversation(("user", wants)))
    assert calls(first) == ["show"] and reply not in words(first)
    assert "show(kind=table)" in model.asked[1][0].notes
    assert (await tool(tutor, "show")(same())).startswith(SHOWN)
    assert page.up == same()


def held(said, drawn, language="es", **more):
    state = State(
        showing=drawn["kind"],
        drawn=drawn,
        screen=True,
        tools=frozenset({"show"}),
        language=language,
        **more,
    )
    told = resolve(said, state, asked_again=False)
    assert isinstance(told, Again) or told == said
    return isinstance(told, Again)


@pytest.mark.parametrize(
    ("said", "drawn"),
    [
        ("En la tabla, ¿cuántas tapas juntó el Grupo Sol el jueves?", chart()),
        ("Mira la tabla de tapas. ¿Quién juntó más el lunes?", chart()),
        # What the chart counts is no drawing to look for.
        ("Las pizzas del miércoles son siete. ¿Y las del jueves?", chart(title="Pizzas vendidas")),
        ("Mira las fichas del Grupo Sol. ¿Qué día juntó más?", chart(title="Fichas juntadas")),
    ],
)
def test_a_reply_that_holds_with_the_chart_up_is_said(said, drawn):
    assert not held(said, drawn)


@pytest.mark.parametrize(
    ("said", "drawn"),
    [
        # A table said to be drawn, read by its rows, or of something else.
        ("Aquí tienes la tabla. ¿Qué día juntó más?", chart()),
        ("Mira la fila del jueves en la tabla.", chart()),
        ("En la tabla de precios, ¿cuánto cuesta el pan?", chart()),
        ("Mira la tabla: 20, 30 y 40. ¿Qué número sigue?", chart()),
        # What the chart does not count, or one of it cut in parts.
        ("Las pizzas del miércoles son siete.", chart()),
        ("La pizza está partida en ocho partes.", chart(title="Pizzas vendidas")),
        # Over any other drawing, a table is a table.
        ("Mira la tabla. ¿Qué dice?", {"kind": "clock", "hour": 3}),
    ],
)
def test_a_reply_about_what_is_not_up_is_still_held(said, drawn):
    assert held(said, drawn)
