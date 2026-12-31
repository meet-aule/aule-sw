"""A table and the chart of bars the student reads, taken one for the other
(``chart_tables``). Every case here is invented."""

from unittest.mock import PropertyMock, patch

import pytest
from test_backing import PLOT, Model, calls, conversation, step, words
from test_board import Page
from test_board_in_free_practice import goes_on, practising
from test_homework_accepted import PAGE, accept
from test_tutor import Session, hear, tool

from aule_agent.backing import Again, State, resolve
from aule_agent.homework_sheet import turn_of
from aule_agent.tutor import SHOWN, SHOWN_WORK, WORK_AT_HAND_MESSAGES, Tutor


@pytest.fixture(autouse=True)
def no_waiting_for_a_missing_reply(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)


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


# Regression: #1002. Refused, the table left the reply that spoke of it to be held again and
# the table to be drawn after all, or with nothing said of it but the line that offers help
# with their homework. It is refused once, and what the tutor has to say is said.
@pytest.mark.parametrize("sent_first", [False, True])
@pytest.mark.parametrize(
    ("language", "read", "reply", "then"),
    [
        (
            "es",
            "Siete.",
            "¡Muy bien! Aquí tienes la tabla: ¿cuántas tapas juntó el Grupo Sol el jueves?",
            "Cuatro.",
        ),
        (
            "es",
            "Siete.",
            "¡Muy bien! Te puse una tabla, mírala: ¿cuántas tapas juntó el Grupo Sol el jueves?",
            "Cuatro.",
        ),
        (
            "en",
            "Seven.",
            "Very good! Here is the table. How many caps did the Sun group collect on Thursday?",
            "Four.",
        ),
        # In one sentence, which does not read as a question of a bar in English (``bars``).
        (
            "en",
            "Seven.",
            "Very good! Here is the table: how many caps did the Sun group collect on Thursday?",
            None,
        ),
    ],
)
async def test_a_refused_table_costs_no_turn(language, read, reply, then, sent_first):
    page, up = Page(), chart(language)
    tutor = await practising(page, up, language=language)
    assert await hear(tutor, Session(), read)

    # The model sends the table with no word, or is made to when it speaks of it.
    model = Model(*([] if sent_first else [reply]), same(language), reply)
    first = await step(tutor, model, conversation(("user", read)))
    assert calls(first) == ["show"] and reply not in words(first)
    assert (await tool(tutor, "show")(same(language))).startswith("Not drawn")
    second = await step(tutor, model, conversation(("user", read)))

    # Two requests, or three when the reply was held: never one more.
    assert words(second) == reply and calls(second) == []
    assert model.steps == [] and len(model.asked) == (2 if sent_first else 3)
    assert page.up == up and page.drawn == []

    if then is None:
        return
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=read)
    context.add_message(role="assistant", content=reply)
    await tutor.update_chat_ctx(context)
    assert await hear(tutor, Session(), then)
    assert tutor.turn_check is not None and tutor.turn_check.by == ("code",)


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


SHEET = {
    "revision": 1,
    "photo": {"source": "phone", "width": 768, "height": 1024},
    "title": "Tapas juntadas",
    "items": [
        {"label": "1", "read": "clear", "text": "Según la tabla, ¿qué día juntó más el Grupo Sol?"}
    ],
}
TYPED = (
    "La tabla muestra las tapas de cada grupo: lunes 3 y 5, martes 6 y 2, miércoles 7 y 4, "
    "jueves 4 y 9, viernes 8 y 6."
)


async def answered(tutor, said, *steps):
    """The tutor's reply to a turn it has heard, asked with the whole conversation, which
    keeps both; and how many times the model was asked."""
    context, model = tutor.chat_ctx.copy(), Model(*steps)
    if said is not None:
        context.add_message(role="user", content=said)
    chunks = await step(tutor, model, context.copy())
    assert model.steps == []
    context.add_message(role="assistant", content=words(chunks))
    await tutor.update_chat_ctx(context)
    return chunks, len(model.asked)


async def bring(tutor, how):
    """The student brings a problem: a sheet they accept, a photo, or its words. Or only
    says what to practise."""
    said = None
    if how == "sheet":
        assert (await accept(tutor, Session(), SHEET, None)).allowed
        assert tutor.chat_ctx.items[-1].text_content == turn_of(SHEET, "es")
    elif how == "photo":
        said = SHOWN_WORK["es"]
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
            assert await tutor.show_work(PAGE)
    else:
        said = TYPED if how == "words" else "Quiero practicar tablas y gráficos de barras."
        assert await hear(tutor, Session(), said)
    await answered(tutor, said, "Muy bien. ¿Empezamos?")


# Regression: #1002. «La tabla» may be the one on the page the chart was drawn from: the
# reply and the drawing go on as they did.
@pytest.mark.parametrize(
    ("how", "ago", "theirs"),
    [
        ("sheet", 0, True),
        ("photo", 0, True),
        ("words", 0, True),
        # Homework is theirs for all of the session; the rest, while it is at hand.
        ("sheet", WORK_AT_HAND_MESSAGES, True),
        ("photo", WORK_AT_HAND_MESSAGES, False),
        ("words", WORK_AT_HAND_MESSAGES, False),
        # A table named is no table of theirs.
        ("topic", 0, False),
    ],
)
async def test_over_a_chart_of_a_page_of_theirs_a_table_is_what_it_was(how, ago, theirs):
    page = Page()
    tutor = await practising(page, {"kind": "clock", "hour": 3})
    await bring(tutor, how)
    context = tutor.chat_ctx.copy()
    for at in range(ago):
        context.add_message(role="assistant" if at % 2 else "user", content="Sigamos.")
    await tutor.update_chat_ctx(context)

    assert await hear(tutor, Session(), "Sí.")
    assert (await tool(tutor, "show")(chart())).startswith(SHOWN)
    asks = "¿Cuántas tapas juntó el Grupo Sol el miércoles?"
    assert words((await answered(tutor, "Sí.", asks))[0]) == asks

    assert await hear(tutor, Session(), "Siete.")
    reply = "¡Muy bien! Mira la tabla. ¿Cuántas tapas juntó el Grupo Sol el jueves?"
    chunks, asked = await answered(tutor, "Siete.", reply, *([same()] if theirs else []))
    assert (calls(chunks), asked) == ((["show"], 2) if theirs else ([], 1))
    told = await tool(tutor, "show")(same())
    assert told.startswith(SHOWN if theirs else "Not drawn")
    assert page.up == (same() if theirs else chart())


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


# Regression: #1002. What a chart counts was held for a drawing of it, and one of them still
# was: «la pizza del lunes».
@pytest.mark.parametrize(
    ("language", "title", "said"),
    [
        ("es", "Pizzas vendidas", "Mira la pizza del lunes. ¿Cuántas fueron?"),
        ("es", "Pizzas vendidas", "La pizza se vendió más el viernes. ¿Cuántas fueron?"),
        ("en", "Pizzas sold", "Look at the pizzas for Monday. How many were there?"),
        ("en", "Pizzas sold", "The pizza sold best on Friday. How many were there?"),
        ("en", "Counters collected", "Look at the counters for the Sun group. Which day had more?"),
        ("es", "Porciones de pizza", "El lunes fueron tres porciones de la pizza. ¿Y el martes?"),
    ],
)
def test_what_the_chart_counts_is_no_drawing_to_look_for(language, title, said):
    assert not held(said, chart(language, title), language)


# Regression: #1002. And with that, one said to be drawn, or cut in parts, went unseen.
@pytest.mark.parametrize(
    ("language", "title", "said"),
    [
        ("es", "Pizzas vendidas", "Te dibujo unas pizzas. ¿Cuántas ves?"),
        ("es", "Pizzas vendidas", "Te dibujé tres pizzas. ¿Cuántas ves?"),
        ("es", "Pizzas vendidas", "Mira las pizzas que dibujé. ¿Cuántas ves?"),
        ("es", "Pizzas vendidas", "La pizza está partida en ocho partes."),
        ("es", "Pizzas vendidas", "Mira la pizza: tiene ocho porciones."),
        ("es", "Pizzas vendidas", "¿Qué parte de la pizza está pintada?"),
        ("es", "Pizzas vendidas", "Queda un cuarto de la pizza. ¿Cuánto nos comimos?"),
        ("es", "Pizzas vendidas", "Dividamos la pizza en cuartos."),
        ("en", "Pizzas sold", "Look at the pizza: one fourth is shaded."),
        ("en", "Pizzas sold", "I drew some pizzas. How many can you see?"),
        ("en", "Pizzas sold", "I drew a pizza. How many can you see?"),
        ("en", "Pizzas sold", "Look at the pizzas I drew. How many can you see?"),
        ("en", "Pizzas sold", "The pizza is cut into eight slices."),
        ("en", "Counters collected", "I drew three counters. How many are blue?"),
    ],
)
def test_what_the_chart_counts_said_to_be_drawn_is_still_a_drawing_missing(language, title, said):
    assert held(said, chart(language, title), language)


# A bar of a chart is that bar: no fraction bars are asked for.
@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "Mira la barra del jueves. ¿Hasta dónde llega?"),
        ("es", "Fíjate en esta barra. ¿Qué día es?"),
        ("es", "La barra es más alta que las demás. ¿Qué día es?"),
        ("es", "Aquí tienes las barras. ¿Cuál es la más alta?"),
        ("es", "Mira la barra en la tabla. ¿Qué día es?"),
        ("en", "Look at this bar. Which day is it?"),
        ("en", "The bar is taller than the others. Which day is it?"),
        ("en", "Here are the bars. Which one is the tallest?"),
    ],
)
def test_a_bar_of_a_chart_asks_for_no_fraction_bars(language, said):
    for drawn in (chart(language), PLOT):
        assert not held(said, drawn, language)


@pytest.mark.parametrize(
    ("said", "drawn"),
    [
        # A table said to be drawn, read by its rows, or of something else.
        ("Aquí tienes la tabla. ¿Qué día juntó más?", chart()),
        ("Mira la fila del jueves en la tabla.", chart()),
        ("En la tabla de precios, ¿cuánto cuesta el pan?", chart()),
        ("Mira la tabla: 20, 30 y 40. ¿Qué número sigue?", chart()),
        # What the chart does not count.
        ("Las pizzas del miércoles son siete.", chart()),
        # Over any other drawing, a table is a table.
        ("Mira la tabla. ¿Qué dice?", {"kind": "clock", "hour": 3}),
    ],
)
def test_a_reply_about_what_is_not_up_is_still_held(said, drawn):
    assert held(said, drawn)
