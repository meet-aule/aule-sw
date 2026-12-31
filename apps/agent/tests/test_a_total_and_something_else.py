"""The right total of several bars, with something else said around it: «32
jaja», «32. ¿y el otro equipo?». It is read as the number of one bar is. Every
chart and turn here is invented."""

import pytest
from test_a_total_from_monday_to_friday import (
    ALL_WEEK,
    OVER_AGAIN,
    TEAMS,
    is_told_right,
    turn_over,
)

AROUND = {
    "es": [
        "32 jaja",
        "creo que 32",
        "ah, 32",
        "¿32?",
        "32, ¿no?",
        "32. ¿y el otro equipo?",
        "32. ¿y el Equipo B?",
        "32 ¿y el Equipo B?",
        "son 32 latas. ¿y las azules?",
        "el Equipo A juntó 32. ¿y el Equipo B?",
        "32. oye y los caracoles duermen?",
    ],
    "en": [
        "32 haha",
        "I think 32",
        "oh, 32",
        "32?",
        "32. what about the other team?",
        "32. what about Team B?",
        "Team A got 32. and Team B?",
        "32. hey, do snails sleep?",
    ],
}
NOT_IT = {
    "es": [
        "30 jaja",
        "30. ¿y el Equipo B?",
        "20. ¿y el Equipo B?",
        "no son 32",
        "32, no, 30",
        "32 o 33",
        "32, digo 30",
        "32 más 1",
        "el Equipo B 32",
        "el viernes 32",
        "¿y el Equipo B? 32",
        "¿a las 32?",
        "tengo 32 años jaja",
    ],
    "en": [
        "30 haha",
        "30. what about Team B?",
        "it's not 32",
        "32 or 33",
        "32, I mean 30",
        "Team B got 32",
        "what about Team B? 32",
    ],
}


def each(of):
    return [(language, turn) for language in of for turn in of[language]]


@pytest.mark.parametrize(("language", "turn"), each(AROUND))
async def test_the_right_total_is_told_right(language, turn):
    line = ALL_WEEK[language][0]

    await is_told_right(TEAMS[language], language, line, turn, "5 + 3 + 9 + 8 + 7 = 32")


@pytest.mark.parametrize(("language", "turn"), each(NOT_IT))
async def test_nothing_else_is(language, turn):
    said, check, times = await turn_over(TEAMS[language], language, ALL_WEEK[language][0], turn)

    assert (said, times) == (OVER_AGAIN[language], 1) and "Right" not in check
