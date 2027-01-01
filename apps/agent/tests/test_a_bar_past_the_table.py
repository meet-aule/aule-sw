"""A bar asked with a table up that does not have it: the chart whose place the table took
goes back up (``chart_tables.asks_past_it``). Every case here is invented."""

import json

import pytest
from test_a_table_over_the_chart import DAY, DAYS, GROUPS, HEADERS, ROWS, chart, table
from test_backing import Model, step, words
from test_board import Page
from test_board_answers import answer_of
from test_board_in_free_practice import Watched, practising
from test_tutor import Session, hear, tool

from aule_agent import chart_tables
from aule_agent.tutor import SHOWN


@pytest.fixture(autouse=True)
def no_wait(monkeypatch):
    # What tells of a reply that never came would hold each turn for seconds.
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)


def to_fill(language="es", **more):
    """The table with Monday filled in, and Tuesday to fill."""
    monday, tuesday = DAYS[language][:2]
    headers = [DAY[language], *GROUPS[language]]
    return table(headers, [monday, "3", "5"], [tuesday, "?", "?"], **more)


def filled(language="es"):
    monday, tuesday = DAYS[language][:2]
    return table([DAY[language], *GROUPS[language]], [monday, "3", "5"], [tuesday, "6", "2"])


async def says(tutor, heard, reply, draws=None, *, asked=1):
    """The student's turn, what the model draws in it, and its reply, asked for as many
    times as ``asked``; all of it in the conversation, as it is in a class."""
    context = tutor.chat_ctx.copy()
    assert await hear(tutor, Session(), heard)
    context.add_message(role="user", content=heard)
    await tutor.update_chat_ctx(context)
    if draws is not None:
        assert (await tool(tutor, "show")(dict(draws))).startswith(SHOWN)
    model = Model(reply)
    told = words(await step(tutor, model, context.copy()))
    assert len(model.asked) == asked
    context.add_message(role="assistant", content=told)
    await tutor.update_chat_ctx(context)
    return told


TUESDAY = {
    "es": "Ahora te toca una tabla con el lunes ya llenado. ¿Cuántas tapas juntó el Grupo Sol el "
    "martes?",
    "en": "Now a table with Monday filled in. How many caps did the Sun group collect on Tuesday?",
}
WEDNESDAY = {
    "es": "Muy bien. Ahora mira el miércoles y dime cuántas tapas juntó el Grupo Sol ese día.",
    "en": "Very good. Now look at Wednesday and tell me how many caps the Sun group collected "
    "that day.",
}
SEVEN = {"es": "Siete.", "en": "Seven."}
SIX = {"es": "Seis.", "en": "Six."}


async def with_the_table(page, language="es", drawn=None):
    """The chart up, and the model's table in its place."""
    tutor = await practising(page, chart(language), language=language)
    drawn = drawn or to_fill(language)
    said = {"es": "Listo.", "en": "Ready."}[language]
    assert await says(tutor, said, TUESDAY[language], drawn) == TUESDAY[language]
    # The cell asked for is on the table.
    assert page.up == drawn
    return tutor


# Regression: #1007. The tutor put up a table with Monday and Tuesday in the place of a chart
# of five days, and then asked for Wednesday: the student had nowhere to read it.
@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("again", [False, True])
async def test_the_chart_goes_back_up_for_a_bar_the_table_does_not_have(language, again):
    page = Page()
    tutor = await with_the_table(page, language)
    # The model may draw the table again, with what they said, in the turn that asks.
    draws = filled(language) if again else None

    assert await says(tutor, SIX[language], WEDNESDAY[language], draws) == WEDNESDAY[language]
    assert page.up == chart(language) and page.drawn[-1] == chart(language)


# Regression: #1007. With the table up, their right answer was held to nothing.
@pytest.mark.parametrize(
    ("language", "reply"),
    [
        ("es", "¡Muy bien! ¿Cuántas tapas juntó el Grupo Sol el miércoles?"),
        ("en", "Very good! How many caps did the Sun group collect on Wednesday?"),
    ],
)
async def test_the_answer_is_held_to_the_bar_of_the_chart(language, reply):
    page = Page()
    tutor = await with_the_table(page, language)
    assert await says(tutor, SIX[language], reply) == reply
    assert page.up == chart(language)
    assert await hear(tutor, Session(), SEVEN[language])
    assert tutor.turn_check is not None and tutor.turn_check.by == ("code",)


# Regression: #1007. The chart is up again for the bars that follow, and is sent once.
async def test_the_board_does_not_go_back_and_forth():
    page = Page()
    tutor = await with_the_table(page)
    await says(tutor, "Seis.", WEDNESDAY["es"])
    sent = len(page.drawn)
    await says(tutor, "Siete.", "¡Muy bien! ¿Y el jueves?")
    await says(tutor, "Cuatro.", "¡Eso es! ¿Cuántas tapas juntó el Grupo Mar el viernes?")
    assert page.up == chart() and len(page.drawn) == sent


# Regression: #1007. Sent to the chart by its name, the model was asked again to draw one.
async def test_a_reply_that_names_the_chart_is_said_and_no_other_is_drawn():
    page = Page()
    tutor = await with_the_table(page)
    reply = "Muy bien. Mira el gráfico y dime cuántas tapas juntó el Grupo Sol el miércoles."
    assert await says(tutor, "Seis.", reply) == reply
    assert page.up == chart()


@pytest.mark.parametrize(
    "reply",
    [
        # The table goes on.
        "¡Muy bien! ¿Qué día crees que falta?",
        "¡Muy bien! Agrega el miércoles a tu tabla.",
        # What they are asked is on it.
        "Casi. ¿Cuántas tapas juntó el Grupo Mar el martes?",
        # A story of the same day.
        "¡Muy bien! El miércoles compraste 5 tapas y regalaste 2. ¿Cuántas te quedan?",
    ],
)
async def test_the_table_stays_for_what_is_not_asked_of_the_chart(reply):
    page = Page()
    tutor = await with_the_table(page)
    sent = len(page.drawn)
    assert await says(tutor, "Seis.", reply) == reply
    assert page.up == to_fill() and len(page.drawn) == sent


class Filling(Watched):
    """A screen whose tables are filled by the student."""

    async def exchange(self, request):
        told = json.loads(await super().exchange(request))
        return json.dumps({**told, "answers": ["table.cells"]})


# What they are writing on the table is not taken from them.
@pytest.mark.parametrize("sent", [False, True])
async def test_the_chart_waits_while_they_fill_the_table(monkeypatch, sent):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_TRIES", 0)
    page = Filling()
    fills = to_fill(respond={"mode": "cells"}, answer={"blanks": ["6", "2"]})
    tutor = await practising(page, chart())
    await says(tutor, "Listo.", TUESDAY["es"], fills)
    up = page.up
    assert up["respond"] == {"mode": "cells"}

    page.answer = answer_of(fills, page.revision, {"blanks": ["6", ""]}, submitted=sent)
    await says(tutor, "Seis.", WEDNESDAY["es"])
    assert page.up == (chart() if sent else up)
    page.answer = None
    await says(tutor, "Ya.", "Tómate tu tiempo.")
    assert page.up == chart()


# A table of anything else is no table of that chart.
async def test_the_chart_does_not_go_back_over_a_table_of_something_else():
    page = Page()
    other = table(["Día", "Páginas"], ["Lunes", "12"], ["Martes", "?"])
    tutor = await practising(page, chart())
    reply = "Una tabla de páginas leídas. ¿Cuántas crees que van el martes?"
    await says(tutor, "Listo.", reply, other)
    await says(tutor, "Quince.", "¡Muy bien! ¿Y el miércoles?")
    assert page.up == other


@pytest.mark.parametrize(
    ("drawn", "made"),
    [
        (to_fill(), True),
        (filled(), True),
        (table(HEADERS, *ROWS), True),
        # With every cell to fill, by what it names.
        (table(["Día", "Grupo Sol"], ["Lunes", "?"], ["Martes", "?"]), True),
        (table(["Día", "Tapas"], ["Lunes", "?"], ["Martes", "?"]), True),
        (table(["Día", "Páginas"], ["Lunes", "?"], ["Martes", "?"]), False),
        # Most of its numbers are of the bars, or not.
        (table(HEADERS, ["Lunes", "3", "5"], ["Martes", "6", "3"]), True),
        (table(HEADERS, ["Lunes", "9", "1"], ["Martes", "6", "?"]), False),
        ({"kind": "clock", "hour": 3}, False),
    ],
)
def test_a_table_made_of_the_bars_of_the_chart(drawn, made):
    assert chart_tables.comes_from(drawn, chart()) is made


def past_it(said, language="es", drawn=None):
    return chart_tables.asks_past_it(
        said,
        drawn or filled(language),
        chart(language),
        language,
        over=[(False, TUESDAY[language]), (True, SIX[language])],
        before=TUESDAY[language],
    )


@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "¡Muy bien! ¿Y el miércoles?"),
        ("es", "¡Muy bien! ¿Y el Grupo Mar el miércoles?"),
        ("es", "¿Y cuántas juntó el miércoles?"),
        ("es", "Ahora el miércoles: ¿cuántas tapas juntó el Grupo Sol?"),
        ("es", "Vamos con el miércoles. ¿Cuántas juntó el Grupo Sol?"),
        ("es", "Correcto: 6 tapas. Ahora mira el miércoles."),
        ("es", "Mira la barra del miércoles. ¿Hasta dónde llega?"),
        ("es", "¿Cuántas tapas más juntó el Grupo Sol el miércoles que el martes?"),
        ("es", "¿Qué grupo juntó más tapas el jueves?"),
        ("es", "¡Muy bien, ya completaste la tabla! ¿Cuántas tapas juntó el Grupo Sol el jueves?"),
        # The number told is of another bar.
        ("es", "El miércoles el Grupo Sol juntó 7 tapas. ¿Y el jueves?"),
        # A row to add, which they are to read on the chart.
        ("es", "Agrega el miércoles. Mira el gráfico: ¿cuántas tapas juntó el Grupo Sol?"),
        ("en", "Very good! And on Wednesday?"),
        ("en", "And how many did they collect on Wednesday?"),
        ("en", "Now Wednesday: how many caps did the Sun group collect?"),
        ("en", "Look at the bar for Wednesday. How high does it go?"),
        ("en", "Which group collected more caps on Thursday?"),
    ],
)
def test_a_bar_that_only_the_chart_has(language, said):
    assert past_it(said, language)


@pytest.mark.parametrize(
    ("language", "said"),
    [
        # On the table, or of all it has.
        ("es", "¿Cuántas tapas juntó el Grupo Sol el lunes?"),
        ("es", "¿Cuántas tapas juntó el Grupo Sol en total?"),
        # The table goes on.
        ("es", "Agrega el miércoles a tu tabla. ¿Cuántas tapas juntó el Grupo Sol?"),
        ("es", "¿Qué número pones en el miércoles?"),
        ("es", "Completa la fila del miércoles. ¿Qué pones para el Grupo Sol?"),
        ("es", "¿Qué fila falta: el miércoles o el jueves?"),
        # A story, or no question about the bars.
        ("es", "El miércoles compraste 3 cuadernos. ¿Cuántos cuadernos compraste?"),
        ("es", "El miércoles el Grupo Sol juntó 7 tapas y regaló 3. ¿Cuántas le quedan?"),
        ("es", "Otra más: el Grupo Sol junta 9 el miércoles y 5 el jueves. ¿Cuántas son en total?"),
        ("es", "Nuevo problema: el miércoles Ana leyó 5 páginas. ¿Cuántas páginas leyó Ana?"),
        ("es", "Imagina que el miércoles el Grupo Sol junta 2 más. ¿Cuántas tendría?"),
        ("es", "¿Cuántos días hay entre el lunes y el miércoles?"),
        ("es", "¿Qué te gustó de la clase del miércoles?"),
        ("es", "Mira lo que pasó el miércoles en mi casa."),
        ("en", "Add a row for Wednesday. How many caps did the Sun group collect?"),
        ("en", "What number goes in Wednesday?"),
        ("en", "On Wednesday you bought 5 caps and gave away 2. How many are left?"),
        ("en", "Which day do you think is missing?"),
    ],
)
def test_a_reply_that_leaves_the_table(language, said):
    assert not past_it(said, language)


def test_a_group_the_table_leaves_out():
    of_one = table(["Día", "Grupo Sol"], ["Lunes", "3"], ["Martes", "6"])
    assert past_it("¿Cuántas tapas juntó el Grupo Mar el lunes?", drawn=of_one)
    assert not past_it("¿Cuántas tapas juntó el Grupo Sol el lunes?", drawn=of_one)


# The day is on the table, with nothing in its row yet: it is there that it is asked.
@pytest.mark.parametrize("empty", ["", "?", " "])
async def test_the_table_stays_for_a_row_that_is_still_empty(empty):
    page = Page()
    rows = [["Lunes", "3", "5"], ["Martes", "6", "2"], ["Miércoles", empty, empty]]
    drawn = table(HEADERS, *rows)
    tutor = await with_the_table(page, drawn=drawn)
    reply = "Muy bien. Ahora dime cuántas tapas juntó el Grupo Sol el miércoles."
    assert await says(tutor, "Seis.", reply) == reply
    assert page.up == drawn and page.drawn == [drawn]


# Regression: #1007. Sent to the chart that the table had just taken the place of, the
# student heard of the table and no question: it was left out with «mira el gráfico».
@pytest.mark.parametrize(
    ("language", "reply", "said"),
    [
        (
            "es",
            "Ahora te toca una tabla. Mira el gráfico y dime cuántas tapas juntó el Grupo Sol el "
            "martes.",
            "Ahora te toca una tabla. Dime cuántas tapas juntó el Grupo Sol el martes.",
        ),
        (
            "es",
            "Ahora te toca una tabla. Mira el gráfico: ¿cuántas tapas juntó el Grupo Sol el "
            "martes?",
            "Ahora te toca una tabla. ¿Cuántas tapas juntó el Grupo Sol el martes?",
        ),
        (
            "en",
            "Now a table. Look at the chart and tell me how many caps the Sun group collected on "
            "Tuesday.",
            "Now a table. Tell me how many caps the Sun group collected on Tuesday.",
        ),
    ],
)
async def test_the_cell_is_asked_for_without_the_chart_it_was_to_be_read_on(language, reply, said):
    page = Page()
    tutor = await practising(page, chart(language), language=language)
    heard = {"es": "Listo.", "en": "Ready."}[language]
    assert await says(tutor, heard, reply, to_fill(language)) == said
    assert page.up == to_fill(language)


@pytest.mark.parametrize(
    "said",
    [
        # Nothing on the table answers it, or it sends them nowhere.
        "Mira el gráfico y dime cuántas tapas juntó el Grupo Sol el miércoles.",
        "Mira el gráfico y dime qué te parece.",
        "Dime cuántas tapas juntó el Grupo Sol el martes.",
    ],
)
def test_no_other_question_is_kept(said):
    assert chart_tables.asked_without_it(said, to_fill(), chart(), "es") == ""
