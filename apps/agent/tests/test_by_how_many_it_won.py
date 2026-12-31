"""«¿Por cuántas latas ganó el Equipo A?» asks for the difference between two bars,
in the words the students use. Every chart and turn here is invented."""

import pytest
from test_a_total_from_monday_to_friday import (
    OVER_AGAIN,
    TEAMS,
    is_told_right,
    turn_over,
)

# On Wednesday the orange bar has 9, and the blue one 2.
WON = {
    "es": [
        "¿Por cuánto ganó el Equipo A al Equipo B el miércoles?",
        "¿Por cuántas latas ganó el Equipo A al Equipo B el miércoles?",
        "¿Por cuántas latas le ganó el Equipo A al B el miércoles?",
        "El miércoles, ¿por cuánto le ganó el Equipo A al Equipo B?",
        "¿Por cuánto le ganó al Equipo B el Equipo A el miércoles?",
        "¿Por cuántas latas superó la barra naranja a la azul el miércoles?",
        "Mira el miércoles. ¿Por cuántas latas ganó el Equipo A al Equipo B?",
        # There are two teams, so the other one needs no name.
        "¿Por cuántas latas ganó el Equipo A el miércoles?",
        "Mira el miércoles. ¿Por cuánto ganó el Equipo A?",
        "¿Por cuánto perdió el Equipo B el miércoles?",
        "¿Por cuánto perdió el Equipo B contra el Equipo A el miércoles?",
    ],
    "en": [
        "By how many cans did Team A beat Team B on Wednesday?",
        "By how much did Team A beat Team B on Wednesday?",
        "On Wednesday, by how many cans did Team A win?",
        "Look at Wednesday. By how many did Team A beat Team B?",
        "By how many cans did Team B lose on Wednesday?",
        "By how many did Team B lose to Team A on Wednesday?",
    ],
}
SEVEN = {
    "es": [
        "siete",
        "7",
        "por 7",
        "7 latas",
        "por siete latas",
        "ganó por 7",
        "7 más",
        "el Equipo A ganó por 7",
        "le ganó por 7 latas",
        "el Equipo A le ganó por 7 al Equipo B",
        "el Equipo B perdió por 7",
        "son 7",
    ],
    "en": [
        "seven",
        "7",
        "by 7",
        "7 cans",
        "by seven cans",
        "won by 7",
        "it's 7",
        "Team A won by 7",
        "Team A beat Team B by 7",
        "Team B lost by 7",
    ],
}
NOT_IT = {
    "es": [
        "11",
        "9",
        "por 6",
        "ganó por 11",
        "por 7 y medio",
        # It is the other way round, or it is denied.
        "el Equipo B ganó por 7",
        "el Equipo A perdió por 7",
        "le ganó por 7 al Equipo A",
        "el Equipo B le ganó al Equipo A por 7",
        "no ganó por 7",
    ],
    "en": [
        "11",
        "9",
        "by 6",
        "won by 11",
        "Team B won by 7",
        "Team A lost by 7",
        "Team B beat Team A by 7",
    ],
}
# What it asks, or of which bars, is not plain.
IN_DOUBT = [
    # The Team B had fewer.
    "¿Por cuánto ganó el Equipo B al Equipo A el miércoles?",
    "¿Por cuánto perdió el Equipo A el miércoles?",
    # No day, or more than one, or all of it.
    "¿Por cuántas latas ganó el Equipo A al Equipo B?",
    "¿Por cuántas latas ganó el Equipo A en total?",
    "¿Por cuánto ganó el Equipo A el lunes y el miércoles?",
    "¿Por cuánto ganó el Equipo A de lunes a miércoles?",
    # Another team than those of the chart.
    "¿Por cuánto ganó el Equipo A al Equipo C el miércoles?",
    "¿Por cuánto ganó el Equipo A a los demás el miércoles?",
    "¿Por cuánto ganó el miércoles?",
    "¿Por cuántas latas más hubiera ganado el Equipo A el miércoles?",
    "¿Por cuántas latas no ganó el Equipo B el miércoles?",
    "¿Cuántas veces ganó el Equipo A al Equipo B?",
    "¿Cuántas latas ganó el Equipo A el miércoles?",
    "¿Por cuánto dinero vendió el Equipo A el miércoles?",
]


def each(of):
    return [(language, one) for language in of for one in of[language]]


async def is_left(chart, language, line, turn):
    said, check, times = await turn_over(chart, language, line, turn)

    assert (said, times) == (OVER_AGAIN[language], 1) and "Right" not in check


@pytest.mark.parametrize(("language", "line"), each(WON))
async def test_the_difference_is_told_right(language, line):
    await is_told_right(TEAMS[language], language, line, "7", "9 − 2 = 7")


@pytest.mark.parametrize(("language", "turn"), each(SEVEN))
async def test_so_it_is_however_they_say_it(language, turn):
    await is_told_right(TEAMS[language], language, WON[language][0], turn, "9 − 2 = 7")


@pytest.mark.parametrize(("language", "turn"), each(NOT_IT))
async def test_nothing_is_told_of_any_other_turn(language, turn):
    await is_left(TEAMS[language], language, WON[language][0], turn)


@pytest.mark.parametrize("turn", ["7", "11"])
@pytest.mark.parametrize("line", IN_DOUBT)
async def test_nothing_is_told_when_it_is_in_doubt(line, turn):
    await is_left(TEAMS["es"], "es", line, turn)
