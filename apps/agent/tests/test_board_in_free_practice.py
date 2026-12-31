"""The board goes with the exercise that the tutor asks aloud, which it neither
posed nor drew: what is up is of the question asked, or it is taken off, and code
draws what it can (``Tutor._brings_the_board``). Every case here is invented."""

import json
from unittest.mock import AsyncMock

import pytest
from test_backing import Model, conversation, step, words
from test_board import Page, until, written
from test_board_answers import LINE as PLACE_IT
from test_board_answers import answer_of
from test_review import BOXES, CAKE, SAID, reads, reviewing, spoken
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, hear, tool
from test_written import CRATES, FIRST, HINTED, SECOND, TEACH, hears, no_wait  # noqa: F401

from aule_agent import answers, board_refresh
from aule_agent.tutor import SHOWN, Tutor

SOLVED = written("Son 18 metros de cinta en total.")
FIELD = {"kind": "rectangle", "width": 5, "height": 3, "unit": "cm"}
# A grid drawn by hand, with one word beside it.
GRID = {
    "kind": "diagram",
    "items": [
        {"part": "d1", "shape": "box", "points": [[10, 10], [60, 50]]},
        {"part": "d2", "shape": "line", "points": [[10, 30], [60, 30]]},
        {"part": "d3", "shape": "text", "points": [[30, 60]], "label": "Largo"},
    ],
}
PENCILS = written("Ana tiene 47 cajas con 36 lápices cada una.", "¿Cuántos lápices tiene?")
DOZENS = written("Ana tiene 47 cajas con 12 lápices cada una.", "¿Cuántos lápices tiene?")
EN_PENCILS = written("Ana has 47 boxes with 36 pencils each.", "How many pencils does she have?")
TIMES = written("47 × 36 = ?")
PATTERN = written("3, 7, 11, ?")
EIGHTHS = written("3/4 + 1/8 = ?")
THIRDS = written("1/3 + 1/6 = ?")
TENTHS = written("2,5 + 1,3 = ?")
CHANGE = written("S/ 10,00 − S/ 3,40 = ?")
# Solved, with nothing left to find on them.
SIX_FOURS = written("6 × 4 = 24")
CHANGED = written("S/ 10,00 − S/ 3,40 = S/ 6,60")
ONE_THIRD = {"kind": "fraction_bars", "fractions": [{"numerator": 1, "denominator": 3}]}
ONE_FOURTH = {"kind": "fraction_bars", "fractions": [{"numerator": 1, "denominator": 4}]}
TERMS = {
    "kind": "table",
    "headers": ["Término", "1", "2", "3", "4"],
    "cells": [["Valor", "3", "6", "9", "12"]],
}
LINE = {"kind": "number_line", "from": 0, "to": 20, "step": 2, "marks": [8]}
CLOCK = {"kind": "clock", "title": "¿Qué hora es?", "hour": 3}
TEAMS = {
    "kind": "bar_chart",
    "title": "Latas de la semana",
    "bars": [{"label": "Equipo Sol", "value": 8}, {"label": "Equipo Luna", "value": 12}],
}
KITES = {"kind": "counters", "title": "Cometas", "groups": [{"count": 6, "label": "azules"}]}
DOTS = {"kind": "dot_array", "rows": 4, "columns": 5}
FRUIT = {"kind": "bar_chart", "categories": ["Peras", "Uvas"], "values": [8, 12]}
BY_GROUP = {
    "kind": "bar_chart",
    "title": "Fruta favorita",
    "series": ["Niñas", "Niños"],
    "bars": [{"label": "Mango", "values": [6, 8]}, {"label": "Uva", "values": [11, 5]}],
}
EN_BY_GROUP = {
    "kind": "bar_chart",
    "title": "Favorite fruit",
    "series": ["Girls", "Boys"],
    "bars": [{"label": "Mango", "values": [6, 8]}, {"label": "Grape", "values": [11, 5]}],
}

NINE_BY_FOUR = "Ahora un rectángulo de 9 metros de largo y 4 de ancho. ¿Cuál es su área?"
SEQUENCE = "Escucha esta secuencia: 3, 7, 11. ¿Qué número sigue?"
EQUALITY = "¿Qué número falta en esta igualdad: 12 + 8 = ? + 5?"
SHARING = "Repartes 48 canicas entre 6 amigos. ¿Cuántas le tocan a cada uno?"
SQUARE = "Un cuadrado tiene 9 cm de lado. ¿Cuál es su perímetro?"
WEIGHTS = "Una bolsa pesa 3 kilos y otra 12. ¿Cuánto pesan juntas?"
PRICES = (
    "Un cuaderno cuesta S/ 3,40 y pagas con S/ 10,00. ¿Cuánto te deben devolver? "
    "¿Qué cuentas primero, los soles o los céntimos?"
)
EN_PRICES = (
    "A notebook costs $3.40 and you pay with $10.00. How much change do you get? "
    "What do you count first, the dollars or the cents?"
)
TENTH_TERM = "Mira esta sucesión: 5, 9, 13, 17. ¿Cuál es el término 10?"
NEW_CHART = (
    "Muy bien. Ahora un gráfico nuevo: el equipo Rayos anotó 19 puntos y el equipo Brisas 13. "
    "¿Por cuántos puntos ganó Rayos?"
)
EN_NEW_CHART = (
    "Very good. Now a new chart: the Rays team scored 19 points and the Breeze team 13. "
    "By how many points did the Rays win?"
)
EN_TENTH_TERM = "Look at this sequence: 5, 9, 13, 17. What is the 10th term?"
LAST = "Una última: 4 × 9, ¿cuánto da?"
EN_LAST = "One last one: 4 × 9, what is it?"


def rectangle(width, height, unit=None):
    return {"kind": "rectangle", "width": width, "height": height} | (
        {"unit": unit} if unit else {}
    )


async def practising(page, drawn, *, gates=None, checker=None, language="es"):
    """A tutor in free practice, with this drawing of its own on the board."""
    tutor = Tutor(
        language=language,
        gates=gates or ScriptedGates(*[ALLOW] * 40),
        show=AsyncMock(),
        board_exchange=page.exchange,
        checker=checker or ScriptedChecker(posed="Exercise open."),
    )
    assert await hear(tutor, Session(), "Empecemos.")
    # Kept as the tutor keeps what goes up, however it was drawn.
    page.up = drawn
    tutor._showing, tutor._drawn = drawn["kind"], dict(drawn)
    tutor._sent = board_refresh.Sent({"replace": drawn}, dict(drawn), tutor._turn, page.revision)
    return tutor


async def goes_on(tutor, said, *steps):
    """The student's turn, and the tutor's reply to it, joined to the conversation."""
    assert await hear(tutor, Session(), said)
    model = Model(*steps)
    chunks = await step(tutor, model, conversation(("user", said)))
    assert model.steps == [] and len(model.asked) == len(steps)
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=said)
    context.add_message(role="assistant", content=words(chunks))
    await tutor.update_chat_ctx(context)
    return words(chunks)


# Regression: #952. An exercise the model made up aloud, neither posed nor drawn, was
# compared with nothing: the drawing of the one before stayed for the next ten turns.
@pytest.mark.parametrize(
    ("drawn", "asked"),
    [
        # The card of the last right answer, under three other exercises.
        (SOLVED, [(NINE_BY_FOUR, rectangle(9, 4, "m")), (SEQUENCE, None), (EQUALITY, None)]),
        # A rectangle, under two others.
        (
            FIELD,
            [
                ("Ahora uno de 8 por 2. ¿Cuál es su área?", rectangle(8, 2)),
                (
                    "Imagina un rectángulo de 6 cm de largo y 4 cm de ancho. ¿Cuánto mide su borde"
                    "?",
                    rectangle(6, 4, "cm"),
                ),
            ],
        ),
        # A drawing with no number to compare.
        (GRID, [(SHARING, None), (SQUARE, None), (WEIGHTS, None)]),
        (GRID, [("Ahora dime: ¿cuánto es 48 entre 6?", written("48 ÷ 6 = ?"))]),
        (GRID, [(SQUARE, None)]),
        (GRID, [(WEIGHTS, None)]),
        (SOLVED, [(SEQUENCE, None)]),
        (SOLVED, [(EQUALITY, None)]),
    ],
)
async def test_the_board_follows_the_exercise_made_up_aloud(drawn, asked):
    page = Page()
    gates = ScriptedGates(*[ALLOW] * 40)
    tutor = await practising(page, drawn, gates=gates)
    for reply, up in asked:
        assert await goes_on(tutor, "Listo.", reply) == reply
        assert page.up == up and tutor._drawn == up
        # A follow-up is of that same exercise.
        assert await goes_on(tutor, "Mmm.", "¿Qué harías primero?")
        assert page.up == up
    # Nothing more was asked of any model, the gate of what is said included.
    follow_ups = ["¿Qué harías primero?"] * len(asked)
    assert gates.spoken_texts == [
        line
        for pair in zip([reply for reply, _ in asked], follow_ups, strict=True)
        for line in pair
    ]


# Regression: #958. The card of two fractions stayed for three turns under a problem about
# prices, and the one just solved to the end, under the last exercise.
@pytest.mark.parametrize(
    ("language", "drawn", "asked", "up"),
    [
        ("es", THIRDS, "Muy bien, 1/2 es correcto. " + PRICES, None),
        ("en", THIRDS, "Well done, 1/2 is right. " + EN_PRICES, None),
        ("es", SIX_FOURS, LAST, written("4 × 9 = ?")),
        ("en", SIX_FOURS, EN_LAST, written("4 × 9 = ?")),
    ],
)
async def test_a_number_in_common_by_chance_does_not_hold_the_card(language, drawn, asked, up):
    page = Page()
    tutor = await practising(page, drawn, language=language)
    assert await goes_on(tutor, "Ok.", asked) == asked
    assert page.up == up and tutor._drawn == up


# Regression: #958. A bar of one third stayed for 27 turns: the 1 is in every fraction there
# is, and what was said for the exercises it outlived was taken for its own.
@pytest.mark.parametrize(
    ("language", "asked", "up"),
    [
        ("es", "¿Cuánto es 2/5 + 1/5?", written("2/5 + 1/5 = ?")),
        ("en", "What is 1/2 + 1/6?", written("1/2 + 1/6 = ?")),
        ("es", "¿Cuánto es 1/4 + 1/8?", written("1/4 + 1/8 = ?")),
        ("es", TENTH_TERM, None),
        ("en", EN_TENTH_TERM, None),
    ],
)
async def test_a_bar_goes_at_the_first_exercise_that_is_not_its_own(language, asked, up):
    page = Page()
    tutor = await practising(page, ONE_THIRD, language=language)
    assert await goes_on(tutor, "Ok.", asked) == asked
    assert page.up == up and tutor._drawn == up


async def was_said(tutor, *lines):
    """Joins to the conversation what was said over the drawing up, the tutor first."""
    context = tutor.chat_ctx.copy()
    for at, line in enumerate(lines):
        context.add_message(role="user" if at % 2 else "assistant", content=line)
    await tutor.update_chat_ctx(context)


# Regression: #958. The same bar, once it had outlived an exercise that was not its own.
@pytest.mark.parametrize(
    ("language", "over", "asked", "up"),
    [
        (
            "es",
            (
                "¿Qué parte de la barra está pintada?",
                "1/4",
                "¿Cuánto es 2/5 + 1/5?",
                "3/5",
                "¡Eso es! ¿Cuánto es 1/2 + 1/6?",
                "Sale 4/6.",
            ),
            "¿Cuánto es 1/2 + 1/3?",
            written("1/2 + 1/3 = ?"),
        ),
        (
            "en",
            (
                "What part of the bar is shaded?",
                "1/4",
                "What is 1/2 + 1/6?",
                "It is 4/6.",
                "Great! What is 1/5 + 3/5?",
                "4/5",
            ),
            "What is 2/5 + 1/5?",
            written("2/5 + 1/5 = ?"),
        ),
        # Said of its own exercise, it still counts.
        ("es", ("¿Cuánto es 1/4 + 1/4?", "Sale 1/2."), "¿Y cuánto es 1/2 + 1/8?", ONE_FOURTH),
        # So does what it went up with, whatever its numbers.
        ("es", ("¿Cuánto es 3/5 + 1/5?", "No sé."), "Mira los quintos. ¿3/5 + 1/5?", ONE_FOURTH),
        (
            "es",
            (
                "¿Qué parte de la barra está pintada?",
                "1/4",
                "¿Cuánto es 2/5 + 1/5?",
                "3/5",
                "Volvamos a 1/4. ¿Cuánto es 1/4 + 1/4?",
                "Sale 1/2.",
            ),
            "¿Y cuánto es 1/2 + 1/8?",
            ONE_FOURTH,
        ),
    ],
)
async def test_what_was_said_for_another_exercise_is_not_of_the_drawing(language, over, asked, up):
    page = Page()
    tutor = await practising(page, ONE_FOURTH, language=language)
    await was_said(tutor, *over)
    assert await goes_on(tutor, "Ok.", asked) == asked
    assert page.up == up


# «64 más 20» is a step of theirs: only the tutor asks another exercise.
async def test_a_step_the_student_says_does_not_begin_another_exercise():
    page = Page()
    tutor = await practising(page, TIMES)
    await was_said(tutor, "¿Cómo lo partirías?", "¿64 más 20?", "Sigue.", "Mmm.")
    assert await goes_on(tutor, "Ok.", "¿Cuánto es 64 más 20?")
    assert page.up == TIMES


@pytest.mark.parametrize(
    ("language", "asked"),
    [("es", "24 entre 4, ¿cuánto da?"), ("en", "And 24 plus 6?")],
)
async def test_a_solved_card_stays_for_a_step_with_its_result(language, asked):
    page = Page()
    tutor = await practising(page, SIX_FOURS, language=language)
    assert await goes_on(tutor, "Ok.", asked) == asked
    assert page.up == SIX_FOURS and page.cleared == 0


# Regression: #952. With an exercise left open behind it, nothing asked aloud was read.
async def test_an_exercise_left_open_does_not_hold_the_board():
    page = Page()
    tutor = await practising(page, FIELD)
    await tool(tutor, "pose_exercise")({"expression": "5 × 3"})
    assert page.up == FIELD
    await goes_on(tutor, "No sé.", SHARING)
    assert tutor._checker.exercise is not None and page.up is None


# Regression: #952. The last question of the exam left its card up for the practice after
# it: with nothing written for it, it was never over, and with it, code went no further.
async def test_the_card_of_the_last_exam_question_goes_with_it():
    page = Page()
    tutor, _, _ = reviewing(BOXES, board_exchange=page.exchange)
    page.up = BOXES.show
    tutor._showing, tutor._drawn = "exercise", dict(BOXES.show)

    # Not while it is still to be answered.
    assert await goes_on(tutor, "a ver", SHARING) == SHARING
    assert page.up == BOXES.show
    assert await goes_on(tutor, "24", f"¡Eso es! {NINE_BY_FOUR}")
    assert page.up == rectangle(9, 4, "m")


# Regression: #952. With nothing written to come after its last question, the exam never
# was over: the one more like it is the tutor's own, as any other practice is.
@pytest.mark.parametrize("last", [BOXES, HINTED])
async def test_the_exam_is_over_after_its_last_right_answer(last):
    tutor, _, marked = reviewing(last)
    await spoken(tutor, Session(), "a ver")
    assert not tutor._review.done
    await spoken(tutor, Session(), "24")
    # The turn that gives it is still the exam's: the reply has to say that it is right.
    assert len(marked) == 1 and not tutor._review.done
    await spoken(tutor, Session(), "diez")
    assert tutor._review.done
    # The tutor is told the same as before: the one more is still to be solved.
    ending = "say in one short line what they can do now and call end_session"
    assert SAID.format(3, ending) in await reads(tutor)


@pytest.mark.parametrize("questions", [(BOXES, CAKE), (CRATES,)])
async def test_the_exam_goes_on_with_something_of_it_to_come(questions):
    tutor, _, _ = reviewing(*questions)
    await spoken(tutor, Session(), "24")
    await spoken(tutor, Session(), "a ver")
    assert tutor._review.reached or tutor._review.step == "alike"
    assert not tutor._review.done


# Announced with its own numbers it takes the card off, and with one of the card it does
# not, as in any doubt. Either way the next question waits for it.
@pytest.mark.parametrize(
    ("told", "up"), [("3 cajas con 7 lápices", None), ("4 cajas con 2 lápices", BOXES.show)]
)
async def test_one_more_like_the_question_leaves_the_exam_there(told, up):
    page = Page()
    tutor, sent, _ = reviewing(BOXES, CAKE, board_exchange=page.exchange)
    page.up = BOXES.show
    tutor._showing, tutor._drawn = "exercise", dict(BOXES.show)

    one_more = f"¡Eso es! Una más antes de la pregunta 5: {told}. ¿Cuántos hay?"
    assert await goes_on(tutor, "24", one_more) == one_more
    assert page.up == up and page.drawn == [] and sent == []


async def test_the_card_of_what_is_right_goes_once_the_exam_is_over():
    page = Page()
    tutor, _, _ = reviewing(CRATES, board_exchange=page.exchange)
    assert await hears(tutor, "24") == FIRST
    assert await hears(tutor, "5 por 3, 15 lápices") == SECOND
    assert page.up == TEACH.show
    await hears(tutor, "No, son 15.")
    assert page.up == TEACH.show_truth

    assert await goes_on(tutor, "Sí, clarísimo.", SHARING) == SHARING
    assert tutor._review.done and page.up is None


STAYS = [
    # A smaller step of what is up.
    ("es", TIMES, "Vamos por partes. ¿Cuánto es 40 por 36?"),
    ("es", TIMES, "Primero las decenas: ¿cuánto es 40 por 30?"),
    ("es", TIMES, "47 es 40 más 7. ¿Cuánto es 7 por 36?"),
    ("en", TIMES, "Let's go by parts. What is 40 times 36?"),
    ("es", PENCILS, "Piensa en 2 cajas con 36 lápices. ¿Cuántos lápices hay?"),
    ("es", FIELD, "Suma 5 más 3. ¿Cuánto es?"),
    ("es", FIELD, "Eso, 8. ¿Y cuánto es 8 por 2?"),
    ("es", FIELD, "Si quitas una fila de 5, ¿cuántos cuadraditos quedan?"),
    ("es", FIELD, "Bien. ¿Cuánto es 10 más 6?"),
    ("es", PATTERN, "Si sumas 4 cada vez, ¿qué número sigue después de 15?"),
    ("es", EIGHTHS, "Pasa 3/4 a octavos. ¿Cuántos octavos son?"),
    ("es", LINE, "Desde el 8, avanza 6. ¿A qué número llegas?"),
    ("en", FIELD, "Count by 5, 3 times. Where do you get?"),
    ("es", written("1 250 + 375 = ?"), "Primero 1000 más 300. ¿Cuánto es?"),
    # It is asked about with no number, or with those worked out of it.
    ("es", FIELD, "¿Cuánto mide el borde?"),
    ("es", FIELD, "No, son 15. ¿Cuántos cuadraditos hay en cada fila?"),
    ("es", FIELD, "El área es 15 y el borde mide 16. ¿Cuál es mayor?"),
    ("es", FIELD, "Ahora imagina que lo cortas por la mitad. ¿Qué figura queda?"),
    ("es", FRUIT, "Cada raya vale 2 y la barra llega a la 6. ¿Cuántas uvas son?"),
    ("en", FRUIT, "How many more grapes than pears are there?"),
    # The same exercise, told in other words or begun again.
    ("es", PENCILS, "Ahora este problema: 47 cajas con 36 lápices. ¿Qué operación harías?"),
    ("es", FIELD, "Ahora un rectángulo de 5 cm de largo y 3 de ancho. ¿Cuál es su área?"),
    ("es", GRID, "El largo tiene 7 cuadraditos y el ancho 4. ¿Cuántos hay en total?"),
    ("es", GRID, "El largo mide 7 y el ancho 4. ¿Cuál es el área?"),
    # A story that starts from the drawing, with numbers it does not have.
    ("es", TEAMS, "El Equipo Sol junta 5 latas más después del martes. ¿Cuántas tiene ahora?"),
    ("es", TEAMS, "El Equipo Sol junta 5 latas el martes y 3 el jueves. ¿Cuántas tiene ahora?"),
    ("es", TEAMS, "Otro problema: Sol gana 5 puntos más y pierde 3. ¿Con cuántos queda?"),
    ("en", TEAMS, "Equipo Luna gets 5 more on Tuesday and 3 on Friday. How many is that?"),
    ("es", KITES, "Imagina que le quitas 2. ¿Cuántas quedan?"),
    ("es", KITES, "Imagina que le quitas 2 y después 1. ¿Cuántas quedan?"),
    ("es", DOTS, "Imagina que le quitas 2 fichas y le pones 7 botones. ¿Cuántos hay?"),
    ("es", DOTS, "Si llegan 3 fichas más y luego 7 fichas, ¿cuántas hay?"),
    ("en", DOTS, "Imagine you take away 2 counters and put 7 buttons. How many are there?"),
    # It may be another one, but it is not whole, or it shares something with the drawing.
    ("es", FIELD, "Otro problema: ya quedan 7. ¿Cuántos había?"),
    ("es", FIELD, "Tienes 5 caramelos y te dan 9. ¿Cuántos tienes?"),
    ("es", CLOCK, "Compras 3 panes de 2 soles. ¿Cuánto pagas?"),
    # Announced, with a number in common, or only one of its own, or from what is up.
    ("es", PENCILS, "Una más, parecida: 8 cajas con 36 lápices. ¿Cuántos lápices hay?"),
    ("en", EN_PENCILS, "One more like it: 8 boxes with 36 pencils. How many pencils are there?"),
    ("es", DOZENS, "Otro problema: ahora son 8 cajas de lápices. ¿Cuántos lápices hay?"),
    ("en", EN_PENCILS, "Another one: now she has 8 boxes. How many pencils does she have?"),
    ("es", DOZENS, "Otra pregunta: si a esas cajas les pones 3 lápices más, ¿cuántos hay?"),
    ("es", DOZENS, "Otro reto: a esas cajas les pones 3 lápices y luego 5. ¿Cuántos hay?"),
    ("es", DOZENS, "Otro problema: de esas cajas se venden 9 y se rompen 5. ¿Cuántas quedan?"),
    ("en", EN_PENCILS, "Another problem: put 3 pencils in each box, then 5. How many are there?"),
    ("en", EN_PENCILS, "Another problem: from those boxes Ana sells 9 and then 5. How many now?"),
    ("es", FIELD, "En la misma figura, ahora otro: 6 de largo y 4 de ancho. ¿Cuál es su área?"),
    ("en", FIELD, "In the same figure, now another one: 6 long and 4 wide. What is its area?"),
    # Nothing is asked, or only whether to go on, how they did it, or their day.
    ("es", SOLVED, "¡Muy bien, son 18 metros!"),
    ("es", SOLVED, "¿Quieres otro problema?"),
    ("es", FIELD, "Casi: no son 12. ¿Cómo lo pensaste?"),
    ("en", SOLVED, "Great job! Shall we try another one?"),
    # A step with the amounts or the fractions of what is up, or worked out of them.
    ("es", TENTHS, "Bien, 3,8. Ahora le quitas 0,5. ¿Cuánto queda?"),
    ("es", TENTHS, "Primero los décimos: ¿cuánto es 0,5 más 0,3?"),
    ("en", written("2.5 + 1.3 = ?"), "First the tenths: what is 0.5 plus 0.3?"),
    ("es", CHANGE, "De S/ 3,40 a S/ 4,00 van 60 céntimos. ¿Cuánto falta para S/ 10,00?"),
    ("es", CHANGE, "Primero los soles: ¿cuánto es 10 menos 3?"),
    ("es", THIRDS, "Pasa 1/3 a sextos: 2/6. ¿Cuánto es 2/6 más 1/6?"),
    ("en", THIRDS, "Turn 1/3 into sixths: 2/6. What is 2/6 plus 1/6?"),
    ("es", THIRDS, "Imagina una torta en 6 tajadas y te comes 2. ¿Cuántas quedan?"),
    # Solved, and what is asked goes on from its result, checks it or is it again.
    ("es", SIX_FOURS, "24 entre 4, ¿cuánto da?"),
    ("es", SIX_FOURS, "¿Y 24 más 6?"),
    ("en", SIX_FOURS, "What is 24 divided by 4?"),
    ("en", SIX_FOURS, "And 24 plus 6?"),
    ("es", SIX_FOURS, "Compruébalo al revés: ¿cuánto es 4 por 6?"),
    ("es", SIX_FOURS, "Compruébalo con dobles: ¿cuánto es 12 más 12?"),
    ("es", SIX_FOURS, "¡Eso es! ¿Cómo lo pensaste?"),
    ("es", CHANGED, "¿Y si a S/ 6,60 le sumas S/ 3,40?"),
    # With something left to find, or a result that is not right.
    ("es", written("25 × 4", "20 × 4 = 80"), "¿Cuánto es 5 por 4?"),
    ("es", written("6 × 4 = 24", "24 + 6 = ?"), "¿Cuánto es 4 más 6?"),
    ("es", written("6 × 4 = 20"), "¿Cuánto es 6 por 2?"),
    ("es", written("¿Cuántos quedan si comes 5?", "6 × 4 = 24"), "¿Cuánto es 4 más 6?"),
    # A problem in words that tells what is solved, or starts from its result.
    ("es", SIX_FOURS, "Ana tiene 6 cajas con 4 lápices. ¿Cuántos lápices tiene?"),
    ("es", SIX_FOURS, "Imagina 6 platos con 4 galletas y te comes 5. ¿Cuántas quedan?"),
    ("es", SIX_FOURS, "Tienes 24 lápices para 3 amigos. ¿Cuántos le tocan a cada uno?"),
    ("en", SIX_FOURS, "You share 24 pencils among 3 friends. How many does each one get?"),
    # A fraction of the drawing, or the sequence drawn.
    ("es", ONE_THIRD, "¿Cuánto es 1/3 + 1/6?"),
    ("es", ONE_THIRD, "¿Y cuánto es 1/3 en sextos?"),
    ("en", ONE_THIRD, "And how much is 1/3 in sixths?"),
    ("es", ONE_THIRD, "¿Qué parte de la barra está pintada?"),
    ("es", TERMS, "La sucesión es 3, 6, 9, 12. ¿Cuál es el término 10?"),
    ("en", TERMS, "The sequence is 3, 6, 9, 12. What is the 10th term?"),
    ("es", TERMS, "Sigue: 6, 9, 12, 15. ¿Qué número viene después?"),
    ("es", PATTERN, "Escucha: 3, 7, 11, 15. ¿Qué número sigue?"),
    ("es", LINE, "Escucha: 2, 4, 6, 8. ¿Qué número sigue?"),
    # Regression: #987. A chart still talked about, one only offered, the one that has just
    # been put up, and one told with what is up.
    ("es", BY_GROUP, "¿Qué es la moda?"),
    ("en", EN_BY_GROUP, "What is the mode?"),
    ("es", BY_GROUP, "En este gráfico, ¿cuántos niños eligieron mango?"),
    ("es", BY_GROUP, "Muy bien, son 5. ¿Hacemos un gráfico nuevo?"),
    ("en", EN_BY_GROUP, "Yes, it's 5. Do you want another chart?"),
    ("es", BY_GROUP, "Si llegan 3 niñas más a mango y 2 a uva, ¿cómo cambia el gráfico?"),
    ("es", BY_GROUP, "En el gráfico nuevo, si una barra sube 3 y otra 2, ¿cuál es más alta?"),
    ("en", EN_BY_GROUP, "In this new chart each line is 2 and a bar gets to line 3. What is it?"),
    ("es", BY_GROUP, "Un gráfico nuevo: mango tiene 6 y uva 11. ¿Cuál ganó?"),
    ("en", EN_BY_GROUP, "Another chart: mango has 6 and grape 11. Which one won?"),
    ("es", TEAMS, "Compara este gráfico con otro gráfico: Rayos 19 y Brisas 13. ¿Cuál gana?"),
    ("es", FIELD, "Dentro hay otra figura de 2 por 1. ¿Cuántos cuadraditos quedan?"),
    # Another one with no problem yet, only what they want it to be.
    ("es", BY_GROUP, "Vamos con otro gráfico. ¿De qué lo quieres?"),
    ("es", BY_GROUP, "Muy bien, ganó por 6. Vamos con otro gráfico. ¿De qué lo quieres?"),
    ("es", BY_GROUP, "Vamos con otro gráfico. ¿Lo quieres de 3 barras o de 4?"),
    ("es", FIELD, "Hagamos una figura nueva. ¿La hacemos de 4 lados o de 6?"),
    ("en", EN_BY_GROUP, "Let's do another chart. What would you like it to be about?"),
    ("en", EN_BY_GROUP, "Let's do another chart. Do you want 3 bars or 4?"),
]
GOES = [
    ("es", SOLVED, NINE_BY_FOUR),
    ("es", SOLVED, SEQUENCE),
    ("es", SOLVED, EQUALITY),
    ("es", FIELD, "Muy bien, son 15. Ahora uno de 8 por 2. ¿Cuál es su área?"),
    ("es", FIELD, "Ahora otro: 6 cm de largo y 4 cm de ancho. ¿Cuál es su área?"),
    ("es", FIELD, "Vamos con otro problema: tienes 5 caramelos y te dan 9. ¿Cuántos tienes?"),
    ("es", FIELD, "¿Cuánto es 9 por 7?"),
    ("es", GRID, SHARING),
    ("es", GRID, SQUARE),
    ("es", GRID, WEIGHTS),
    ("es", PENCILS, "¡Eso es! Ahora, 5 bolsas con 7 caramelos. ¿Cuántos caramelos hay?"),
    ("es", FIELD, "Pasemos a otra cosa: ¿cuánto es 56 entre 8?"),
    ("es", PATTERN, "Muy bien, es 15. Ahora esta: 5, 10, 20. ¿Qué sigue?"),
    # Announced, and with its own numbers, though it is about the same things.
    ("es", DOZENS, "Una más, parecida: 8 cajas con 36 lápices. ¿Cuántos lápices hay?"),
    ("es", PENCILS, "¡Muy bien! Otro: 9 cajas con 25 lápices. ¿Cuántos lápices hay?"),
    ("es", PENCILS, "Vamos con otro problema: Ana compra 9 cajas con 25 lápices. ¿Cuántos son?"),
    ("en", EN_PENCILS, "One more like it: 8 boxes with 25 pencils. How many pencils are there?"),
    ("en", EN_PENCILS, "Great! Another: 9 boxes with 25 pencils. How many pencils are there?"),
    # Its numbers could be worked out of the drawing's, and are there by chance.
    ("es", EIGHTHS, "Tienes 24 canicas y regalas 9. ¿Cuántas quedan?"),
    ("en", FIELD, "Great! Now a rectangle 9 cm long and 4 cm wide. What is its area?"),
    ("en", FIELD, "You share 48 marbles among 6 friends. How many does each one get?"),
    ("en", GRID, "A square has a side of 9 cm. What is its perimeter?"),
    ("en", SOLVED, "Listen to this sequence: 3, 7, 11. What number comes next?"),
    ("en", EN_PENCILS, "Let's do another problem: 9 tables with 4 chairs each. How many chairs?"),
    # About other things, though the drawing has things of its own.
    ("es", TEAMS, "Repartes 48 canicas entre 6 amigos. ¿Cuántas le tocan a cada uno?"),
    ("es", KITES, "Ana tiene 12 figuritas y compra 5 más. ¿Cuántas tiene ahora?"),
    ("es", DOTS, "Un tren sale a las 9 y llega a las 11. ¿Cuántas horas viajó?"),
    # Regression: #958. The 3 of «S/ 3,40» was taken for the one of 1/3: an amount with
    # decimals is one number, and so is a fraction.
    ("es", THIRDS, PRICES),
    ("en", THIRDS, EN_PRICES),
    ("es", EIGHTHS, PRICES),
    ("es", TENTHS, PRICES),
    ("es", THIRDS, "Un cuaderno cuesta 3 soles con 40 céntimos y pagas con 10 soles. ¿Cuánto es?"),
    (
        "en",
        THIRDS,
        "A pen costs 3 dollars and 40 cents and you pay with 10 dollars. How much is it?",
    ),
    ("es", THIRDS, "¿Cuánto es 1/5 más 2/5?"),
    ("en", THIRDS, "What is 1/5 plus 2/5?"),
    # Regression: #958. After the praise, the problem was not seen to begin with things of
    # its own, whatever its numbers.
    ("es", THIRDS, "Muy bien, 1/2 es correcto. " + PRICES.replace("3,40", "7,40")),
    ("en", THIRDS, "Well done, 1/2 is right. " + EN_PRICES.replace("3.40", "7.40")),
    # Regression: #958. A card already solved stayed for a number in common.
    ("es", SIX_FOURS, LAST),
    ("en", SIX_FOURS, EN_LAST),
    ("es", SIX_FOURS, "¡Eso es, 24! " + LAST),
    ("es", SIX_FOURS, "¿Cuánto es 6 más 4?"),
    ("es", written("6 × 4 = 24 lápices"), LAST),
    ("es", written("6 × 4 = 24", "24 + 6 = 30"), LAST),
    ("es", written("1/3 + 1/6 = 1/2"), "¿Cuánto es 1/3 más 1/4?"),
    ("es", CHANGED, "¿Cuánto es 10 menos 4?"),
    ("es", written("¿Cuánto es 6 × 4?", "6 × 4 = 24"), LAST),
    # Announced, about the same things as the one solved.
    (
        "es",
        written("6 × 4 = 24 lápices"),
        "Otro problema: 5 cajas con 7 lápices. ¿Cuánto es 5 por 7?",
    ),
    ("es", SIX_FOURS, "Ana tiene 6 cajas con 10 lápices. ¿Cuántos lápices tiene?"),
    ("en", SIX_FOURS, "Ana has 6 boxes with 10 pencils. How many pencils does she have?"),
    # Regression: #958. A table stayed under two sequences for a number in common, or for the
    # words that any sequence has.
    ("es", TERMS, TENTH_TERM),
    ("en", TERMS, EN_TENTH_TERM),
    ("es", TERMS, "2, 5, 8, 11, ¿qué número sigue?"),
    ("es", TERMS, "Observa: 1/2, 1/4, 1/8. ¿Cuál es el siguiente término?"),
    ("es", PATTERN, "Escucha: 5, 7, 9, 11. ¿Qué número sigue?"),
    # Regression: #987. Said to be a new drawing, which was what kept the one before.
    ("es", BY_GROUP, NEW_CHART),
    ("en", EN_BY_GROUP, EN_NEW_CHART),
    ("es", BY_GROUP, "¡Claro! Otro gráfico: Rayos hizo 19 puntos y Brisas 13. ¿Por cuánto ganó?"),
    ("es", BY_GROUP, "Un gráfico de barras nuevo. Rayos, 19 puntos; Brisas, 13. ¿Quién ganó?"),
    ("es", BY_GROUP, "Mira el siguiente gráfico: Rayos, 19; Brisas, 13. ¿Por cuánto ganó Rayos?"),
    ("es", BY_GROUP, "Otra tabla: el lunes 19 panes y el martes 13. ¿Cuántos más el lunes?"),
    ("es", TEAMS, "Otro gráfico: el Equipo Sol juntó 19 latas y Luna 7. ¿Cuántas más juntó Sol?"),
    ("en", EN_BY_GROUP, "Sure! Another bar chart: Rays 19, Breeze 13. By how many did Rays win?"),
    ("en", EN_BY_GROUP, "A different graph: 30 storybooks and 14 magazines. How many more books?"),
    ("es", TERMS, "Ahora otra tabla: Rayos hizo 19 puntos y Brisas 13. ¿Por cuánto ganó Rayos?"),
    ("es", DOTS, "Ahora otro dibujo: 3 filas de 7 puntos. ¿Cuántos puntos hay?"),
    ("es", FIELD, "Vamos con una figura nueva: 9 cm de largo y 4 de ancho. ¿Cuál es su área?"),
    ("en", DOTS, "Now another drawing: 3 rows of 7 dots. How many dots are there?"),
    ("en", FIELD, "Let's try a new figure: 9 cm long and 4 cm wide. What is its area?"),
]


@pytest.mark.parametrize(
    ("language", "drawn", "said", "another"),
    [(*case, False) for case in STAYS] + [(*case, True) for case in GOES],
)
def test_only_another_exercise_takes_the_drawing_off(language, drawn, said, another):
    assert board_refresh.asks_another(drawn, said, language) is another


# Regression: #987. «Ahora un gráfico nuevo», told and never drawn, was taken for a step on the
# chart that was up: it stayed there under two teams that it does not have.
@pytest.mark.parametrize(
    ("language", "drawn", "wonders", "general", "wants", "asked"),
    [
        (
            "es",
            BY_GROUP,
            "¿Qué es la moda?",
            "La moda es lo que más se repite. ¿Qué fruta es la moda de las niñas?",
            "Otro gráfico, pregúntame por cuánto ganó uno.",
            NEW_CHART,
        ),
        (
            "en",
            EN_BY_GROUP,
            "What is the mode?",
            "The mode is what comes up the most. Which fruit is the mode for the girls?",
            "Another chart, ask me by how much one won.",
            EN_NEW_CHART,
        ),
    ],
)
async def test_a_new_chart_only_told_is_not_asked_over_the_one_before(
    language, drawn, wonders, general, wants, asked
):
    page = Page()
    tutor = await practising(page, drawn, language=language)
    # Still talked about, it stays, whatever is asked of it.
    assert await goes_on(tutor, wonders, general) == general
    assert page.up == drawn and page.cleared == 0

    assert await goes_on(tutor, wants, asked) == asked
    assert page.up is None and tutor._drawn is None and page.drawn == []


# The new chart drawn for that same reply is the one asked about, whatever is told of it.
@pytest.mark.parametrize(
    ("language", "before", "after", "wants", "asked"),
    [
        (
            "es",
            BY_GROUP,
            TEAMS,
            "Otro gráfico.",
            "Ahora otro gráfico: mira las barras de los equipos. Cada raya vale 2 y hay 7 rayas. "
            "¿Quién va ganando?",
        ),
        (
            "en",
            EN_BY_GROUP,
            TEAMS,
            "Another chart.",
            "Now another chart: look at the bars of the teams. Each line is worth 2 and there "
            "are 7 lines. Who is winning?",
        ),
    ],
)
async def test_a_new_chart_drawn_for_that_reply_stays(language, before, after, wants, asked):
    # By its words alone, it would be another one than what is up.
    assert board_refresh.asks_another(after, asked, language)
    page = Page()
    tutor = await practising(page, before, language=language)
    assert await hear(tutor, Session(), wants)
    assert (await tool(tutor, "show")(dict(after))).startswith(SHOWN)
    await step(tutor, Model(asked), conversation(("user", wants)))
    assert page.up == after and page.cleared == 0


# Regression: #987. The same once the exam is over, over a chart the tutor drew after it.
async def test_after_the_exam_a_new_chart_only_told_takes_the_one_before_off():
    page = Page()
    tutor, _, _ = reviewing(BOXES, board_exchange=page.exchange)
    page.up = BOXES.show
    tutor._showing, tutor._drawn = "exercise", dict(BOXES.show)
    await goes_on(tutor, "24", "¡Eso es! ¿Quieres practicar algo más?")

    assert await hear(tutor, Session(), "Un gráfico de dos grupos.")
    assert (await tool(tutor, "show")(dict(BY_GROUP))).startswith(SHOWN)
    reads_it = "Mira las barras. ¿Qué fruta eligieron más las niñas?"
    await step(tutor, Model(reads_it), conversation(("user", "Un gráfico de dos grupos.")))
    assert page.up == BY_GROUP

    assert await goes_on(tutor, "Uva.", "Sí, uva. ¿Por cuánto le gana a mango?")
    assert page.up == BY_GROUP
    assert await goes_on(tutor, "5. Otro gráfico.", NEW_CHART) == NEW_CHART
    assert page.up is None


@pytest.mark.parametrize("said", [said for language, _, said in STAYS if language == "es"][:8])
async def test_a_drawing_that_still_helps_stays_up(said):
    page = Page()
    drawn = next(drawn for _, drawn, line in STAYS if line == said)
    tutor = await practising(page, drawn)
    assert await goes_on(tutor, "Mmm.", said)
    assert page.up == drawn and page.cleared == 0


def test_what_was_said_over_a_drawing_is_of_it():
    asked = "¿Cuánto es 64 más 20?"
    assert board_refresh.asks_another(TIMES, asked, "es")
    assert not board_refresh.asks_another(TIMES, asked, "es", since=["Me sale 64."])
    # A number of the talk is not enough for a problem about something else.
    assert board_refresh.asks_another(FIELD, SHARING, "es", since=["Conté 6 cuadraditos."])


# A smaller example in the middle of an exercise: its own drawing is off while the other is
# asked, and it is back with the exercise.
async def test_the_drawing_of_the_exercise_open_comes_back_with_it():
    page = Page()
    tutor = await practising(page, PENCILS)
    await tool(tutor, "pose_exercise")({"expression": "47 × 36"})
    await goes_on(tutor, "No sé.", "Piensa en 3 bolsas con 4 caramelos. ¿Cuántos caramelos hay?")
    assert page.up is None
    await goes_on(tutor, "12.", "¡Eso! Vuelve a las 47 cajas con 36 lápices. ¿Qué harías?")
    assert page.up == PENCILS == tutor._drawn


async def test_the_drawing_made_for_the_question_stays():
    page = Page()
    tutor = await practising(page, FIELD)
    marbles = {"kind": "dot_array", "rows": 2, "columns": 4}
    assert await hear(tutor, Session(), "Otro.")
    assert await tool(tutor, "show")(dict(marbles)) == SHOWN
    await step(tutor, Model(SHARING), conversation(("user", "Otro.")))
    assert page.up == marbles and page.cleared == 0


async def test_what_the_screen_cannot_take_yet_goes_when_it_can(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_TRIES", 0)
    page = Page()
    tutor = await practising(page, FIELD)
    page.hidden = True
    await goes_on(tutor, "Listo.", SHARING)
    assert page.up == FIELD
    page.hidden = False
    await goes_on(tutor, "Mmm.", "¿Qué harías primero?")
    assert page.up is None


class Watched(Page):
    """A screen that also tells what the student has answered on it so far."""

    answer = None

    async def exchange(self, request):
        told = json.loads(await super().exchange(request))
        if told["applied"]:
            self.answer = None
        if told["view"] and self.answer:
            told["view"]["answer"] = {**self.answer, "revision": told["view"]["revision"]}
        return json.dumps(told)


# What the student has in front of them is not taken from them: it goes when they are back.
@pytest.mark.parametrize(
    ("reply", "then"),
    [(SHARING, None), ("Ahora dime: ¿cuánto es 48 entre 6?", written("48 ÷ 6 = ?"))],
)
async def test_nothing_moves_while_they_look_at_an_old_step(monkeypatch, reply, then):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_TRIES", 0)
    page = Page()
    tutor = await practising(page, FIELD)
    assert await hear(tutor, Session(), "Listo.")
    # They go back to it with the reply on its way, and the screen would take a drawing.
    page.reading = page.asked = True
    await step(tutor, Model(reply), conversation(("user", "Listo.")))
    assert page.up == FIELD and page.drawn == [] and page.cleared == 0
    page.reading = False
    await goes_on(tutor, "Mmm.", "¿Qué harías primero?")
    assert page.up == then


async def test_a_drawing_asked_about_again_before_it_was_gone_stays(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_TRIES", 0)
    page = Page()
    tutor = await practising(page, FIELD)
    assert await hear(tutor, Session(), "Listo.")
    page.reading = page.asked = True
    await step(tutor, Model(SHARING), conversation(("user", "Listo.")))
    await goes_on(tutor, "8.", "¡Eso! Volvamos al rectángulo de 5 por 3. ¿Cuál es su área?")
    page.reading = False
    await goes_on(tutor, "15.", "¡Muy bien!")
    assert page.up == FIELD and page.cleared == 0


@pytest.mark.parametrize("sent", [False, True])
async def test_nothing_moves_while_they_answer_on_the_board(monkeypatch, sent):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_TRIES", 0)
    page = Watched()
    tutor = await practising(page, FIELD)
    assert await tool(tutor, "show")(dict(PLACE_IT)) == SHOWN
    place = page.up
    assert await hear(tutor, Session(), "Ya casi.")
    page.answer = answer_of(PLACE_IT, page.revision, {"value": 0.25}, submitted=sent)
    await step(tutor, Model(SHARING), conversation(("user", "Ya casi.")))
    # One they have sent is no longer in their hands.
    assert page.up == (None if sent else place)
    page.answer = None
    await goes_on(tutor, "Mmm.", "¿Qué harías primero?")
    assert page.up is None


async def test_a_board_they_are_touching_is_left_until_they_stop(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 0.01)
    page = Page()
    tutor = await practising(page, FIELD)
    assert await hear(tutor, Session(), "Listo.")
    page.moves = 1
    await step(tutor, Model(SHARING), conversation(("user", "Listo.")))
    assert page.up == FIELD and page.moves == 0
    await until(lambda: page.up is None)


async def test_with_nothing_up_nothing_is_drawn():
    page = Page()
    tutor = await practising(page, FIELD)
    page.up = tutor._showing = tutor._drawn = None
    await goes_on(tutor, "Listo.", "¿Cuánto es siete por seis?")
    assert page.drawn == [] and page.cleared == 0


@pytest.mark.parametrize(
    ("language", "said", "drawn"),
    [
        ("es", NINE_BY_FOUR, rectangle(9, 4, "m")),
        (
            "es",
            "Un jardín rectangular mide 4 m de ancho y 9 m de largo. ¿Su área?",
            rectangle(9, 4, "m"),
        ),
        (
            "es",
            "Un rectángulo tiene 2,5 cm de ancho y 6 cm de alto. ¿Su área?",
            rectangle(2.5, 6, "cm"),
        ),
        ("en", "Now a rectangle 9 cm long and 4 cm wide. What is its area?", rectangle(9, 4, "cm")),
        ("en", "Now a rectangle of 8 by 2. What is its perimeter?", rectangle(8, 2)),
        # A side is what they are to find, or there is more to it than its sides.
        ("es", "Un rectángulo tiene 9 m de largo y su área es 36. ¿Cuánto mide de ancho?", None),
        ("es", "Un rectángulo de 9 por 4 y otro de 3 por 2. ¿Cuál es mayor?", None),
        # How to work it out is theirs to find.
        ("es", "Una mesa mide 8 por 2. ¿Cuál es su perímetro?", None),
        ("es", "Una mesa mide 8 por 2. ¿Cuál es su área?", None),
        ("es", SHARING, None),
    ],
)
def test_code_draws_only_what_the_question_tells(language, said, drawn):
    assert board_refresh.card(said, language) == drawn


# Regression: #952. «8 por 2» tells the sides: read as a computation, the perimeter's right
# answer was checked against 16.
@pytest.mark.parametrize(
    ("language", "said", "asked"),
    [
        ("es", "Un rectángulo mide 8 por 2. ¿Cuál es su perímetro?", None),
        ("es", "Un rectángulo de 8 por 2. ¿Cuánto mide el borde?", None),
        ("en", "A rectangle is 8 times 2. What is its perimeter?", None),
        # Nor is one side of an equality with a gap in the other.
        ("es", "¿Qué número va en 15 + ? = 20 + 4?", None),
        ("es", "¿Qué número falta: 20 + 4 = 15 + ?", None),
        ("en", "What number goes in 15 + ? = 20 + 4?", None),
        ("es", "Si 5 × 3 = 15, ¿cuánto es 15 + 2 = ?", "15 + 2"),
        ("es", "Un rectángulo mide 8 por 2. ¿Cuál es su área?", "8 × 2"),
        ("es", "Para el perímetro: ¿cuánto es 8 más 2?", "8 + 2"),
    ],
)
def test_only_the_computation_asked_is_read(language, said, asked):
    assert answers.asked_computation(said, language) == asked
