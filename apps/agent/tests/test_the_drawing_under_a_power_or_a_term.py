"""The two numbers of «2⁸» are of no 2 rows of 8, and the 5 and the 10 of «5, 10, 20, 40… ¿qué
número va en el lugar 9?» are of no 5 rows of 10 nor of two bars: what is up by chance goes
(``board_refresh.asks_another``, ``board.gives_way``). What draws the sequence or the power
stays, when the model writes them as an exercise too. And a part of a power is not what it comes
to. Every drawing, sequence and number here is invented."""

import pytest
from test_board import Page, written
from test_board_in_free_practice import goes_on, practising
from test_tutor import tool

from aule_agent import answers, board, board_refresh, equal_groups


def dots(rows, columns):
    return {"kind": "dot_array", "rows": rows, "columns": columns}


def bags(many, size):
    return {"kind": "counters", "groups": [{"count": size}] * many}


def chart(title, **bars):
    return {
        "kind": "bar_chart",
        "title": title,
        "bars": [{"label": label, "value": value} for label, value in bars.items()],
    }


FRUIT = chart("Frutas vendidas", Mango=10, Uva=20, Pera=5, Kiwi=40)
EN_FRUIT = chart("Fruit sold", Mango=10, Grape=20, Pear=5, Kiwi=40)
GROWS = chart("Bacterias", Lunes=2, Martes=4, Jueves=8)
TRIANGLE = {"kind": "polygon", "sides": [4, 3, 5], "labels": ["4 cm", "3 cm", "?"]}
SEQUENCE = written("5, 10, 20, 40, …")
PLACES = {
    "kind": "table",
    "headers": ["Lugar", "Número"],
    "cells": [["1", "5"], ["2", "10"], ["3", "20"], ["4", "40"], ["9", "?"]],
}
TERM = {
    "es": "5, 10, 20, 40… ¿qué número va en el lugar 9?",
    "en": "The sequence is 5, 10, 20, 40. What number goes in place 9?",
}
POWER = {"es": "¿Cuánto es 2 elevado a 8?", "en": "What is 2 to the 8th?"}


# --- through the tutor --------------------------------------------------------------------


# Regression: #1067. Each of these stayed under what was asked next.
@pytest.mark.parametrize(
    ("language", "drawn", "asks", "up"),
    [
        ("es", FRUIT, TERM["es"], None),
        ("en", EN_FRUIT, TERM["en"], None),
        ("es", dots(5, 10), "5, 10, 15. ¿Cuál es el noveno número?", None),
        ("en", dots(5, 10), "5, 10, 20, 40. What is the ninth number?", None),
        ("es", dots(2, 8), POWER["es"], written("2⁸ = ?")),
        ("en", bags(2, 8), POWER["en"], written("2⁸ = ?")),
        ("es", dots(5, 8), "¿Cuánto es 5 por 2⁸?", written("5 × 2⁸ = ?")),
        # Its own.
        ("es", SEQUENCE, TERM["es"], SEQUENCE),
        ("en", SEQUENCE, TERM["en"], SEQUENCE),
        ("es", SEQUENCE, POWER["es"], SEQUENCE),
        ("es", dots(4, 4), "¿Cuánto es 4 al cuadrado?", dots(4, 4)),
        ("en", dots(4, 4), "What is 4 squared?", dots(4, 4)),
    ],
)
async def test_what_is_up_goes_with_the_term_or_the_power_asked(language, drawn, asks, up):
    page = Page()
    tutor = await practising(page, drawn, language=language)
    await goes_on(tutor, {"es": "Listo.", "en": "Ok."}[language], asks)
    assert page.up == up and tutor._drawn == up


# Regression: #1067. The card of the sequence went as soon as the model posed its term.
@pytest.mark.parametrize(
    ("drawn", "posed", "stays"),
    [
        (SEQUENCE, "5 * 2 ** 8", True),
        (PLACES, "5 × 2^8", True),
        (written("3, 7, 11, ?"), "11 + 4", True),
        (dots(5, 8), "5 * 2 ** 8", False),
        (bags(2, 8), "2^8", False),
        (FRUIT, "5 * 2 ** 8", False),
    ],
)
async def test_so_it_does_when_the_model_poses_it(drawn, posed, stays):
    page = Page()
    tutor = await practising(page, drawn)
    await tool(tutor, "pose_exercise")({"expression": posed})
    assert page.up == (drawn if stays else None) and page.cleared == int(not stays)


# --- what each reply does to each drawing -------------------------------------------------

ASKED = [
    # A step of the rows that are drawn, and no sequence of its own.
    ("es", dots(4, 5), "Cuenta las de cada fila: 5, 10, 15. ¿Qué número sigue?", False),
    ("en", dots(4, 5), "Count by rows: 5, 10, 15. What comes next?", False),
    ("es", dots(3, 5), "5, 10, 15. ¿Qué número sigue?", True),
    ("es", dots(4, 5), "La secuencia es 5, 10, 15. ¿Qué número sigue?", True),
    ("es", dots(4, 5), "5, 10, 15. ¿Qué número va en el lugar 9?", True),
    # What has the terms in their order, the rule or the term, and what only has some.
    ("es", chart("Ventas", Lunes=5, Martes=10, Jueves=20), TERM["es"], False),
    ("es", PLACES, TERM["es"], False),
    ("es", written("3, 7, 11, ?", "7 - 3 = ?"), "3, 7, 11. ¿Qué número sigue?", False),
    ("es", written("5 + 5 = 10", "10 + 5 = ?"), "5, 10, 15. ¿Qué número sigue?", False),
    ("es", written("5 × 2⁸ = ?"), TERM["es"], False),
    ("es", written("5 × 10 = ?"), TERM["es"], True),
    ("es", written("5 × 10 = 50"), "5, 10, 15. ¿Qué número sigue?", True),
    # A square, one of a side, a product of the number alone, the same power or what grows by it.
    ("es", bags(4, 4), "¿Cuánto es 4²?", False),
    ("es", {"kind": "rectangle", "width": 4, "height": 4}, "¿Cuánto es 4²?", False),
    ("es", {"kind": "rectangle", "width": 4, "height": 2}, "¿Cuánto es 4²?", False),
    ("es", TRIANGLE, "¿Cuánto es 3² + 4²?", False),
    ("es", {"kind": "rectangle", "width": 2, "height": 8}, "¿Cuánto es 2⁸?", True),
    ("es", written("2 × 2 × 2 = ?"), "¿Cuánto es 2 al cubo?", False),
    ("es", written("5 × 5 = ?"), "¿Cuánto es 5 al cuadrado?", False),
    ("es", written("2⁸ = ?"), "¿Cuánto es 2 al cubo?", False),
    ("es", GROWS, "¿Cuánto es 2^4?", False),
    ("es", GROWS, "Ahora una potencia: ¿cuánto es 2^4?", False),
    (
        "es",
        written("Una célula se duplica cada hora.", "¿Cuántas hay a las 8 horas?"),
        "¿2⁸?",
        False,
    ),
    ("es", written("2 × 8 = ?"), "¿Cuánto es 2⁸?", True),
    ("es", written("5 × 2⁸ = 1280"), "¿Cuánto es 5 por 6?", True),
    ("es", chart("Frutas vendidas", Mango=2, Pera=8), "¿Cuánto es 2⁸?", True),
    ("es", dots(2, 8), "Ahora una potencia: ¿cuánto es 2⁸?", True),
    # The rows drawn, told again beside it.
    ("es", dots(2, 8), "¿2⁸ es lo mismo que 2 × 8?", False),
    ("en", dots(2, 8), "Is 2⁸ the same as 2 × 8?", False),
    # 8 boxes, and neither 3 nor 2.
    ("es", dots(3, 5), "Hay 2^3 cajas con 5 lápices cada una. ¿Cuántos lápices hay?", True),
    (
        "en",
        dots(3, 5),
        "There are 2^3 boxes with 5 pencils each. How many pencils are there?",
        True,
    ),
    ("es", dots(8, 5), "Hay 2^3 cajas con 5 lápices cada una. ¿Cuántos lápices hay?", False),
]


@pytest.mark.parametrize(("language", "drawn", "said", "another"), ASKED)
def test_a_number_in_common_is_there_by_chance(language, drawn, said, another):
    assert board_refresh.asks_another(drawn, said, language) is another


@pytest.mark.parametrize(
    ("drawn", "posed", "another"),
    [
        (SEQUENCE, "40 * 2", False),
        (SEQUENCE, "3 × 2^5", True),
        (written("3, 7, 11, …"), "3 + 19 * 4", False),
        (written("3, 7, 11, …"), "3 + (20 - 1) × 4", False),
        (written("3, 7, 11, …"), "6 × 8", True),
        (written("80, 40, 20, …"), "80 ÷ 2^4", False),
        (written("5 × 2⁸ = ?"), "2^8", False),
        (written("2⁸ = ?"), "2 × 8", True),
        (written("2⁸ = ?"), "8^2", True),
        (dots(4, 4), "4²", False),
    ],
)
def test_what_is_posed_is_compared_by_what_its_numbers_are(drawn, posed, another):
    assert board.gives_way(drawn, posed, "es") is another


# --- what is asked of a power -------------------------------------------------------------


# Regression: #1067. «8» is right to each of the first ones, and 2^8 was posed: it was told wrong.
@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "En 2⁸, ¿cuántas veces se multiplica el 2?"),
        ("es", "Mira 2⁸. ¿Cuántas veces multiplicas el 2?"),
        ("es", "¿Cuántos factores tiene 2⁸?"),
        ("es", "En 2⁸, ¿cuál es la base?"),
        ("es", "Hay 2^3 cajas con 5 lápices cada una. ¿Cuántos lápices hay?"),
        ("en", "How many times do you multiply 2 in 2⁸?"),
        ("en", "In 2⁸, what is the base?"),
        ("en", "What does 2⁸ mean?"),
        ("en", "There are 2^3 boxes with 5 pencils each. How many pencils are there?"),
    ],
)
def test_a_part_of_a_power_is_not_what_it_comes_to(language, said):
    assert answers.asked_computation(said, language) is None
    assert equal_groups.told_alone(said, language) is None


@pytest.mark.parametrize(
    ("language", "said", "asked"),
    [
        ("es", "Calcula 2⁸. ¿Cuánto te sale?", "2^8"),
        ("es", "Si 2^3 son 8, ¿cuánto es 2^4?", "2^4"),
        ("es", "¿Y 2 a la cuarta?", "2^4"),
        ("en", "Work out 2⁸. What do you get?", "2^8"),
    ],
)
def test_what_it_comes_to_is_still_read(language, said, asked):
    assert answers.asked_computation(said, language) == asked
