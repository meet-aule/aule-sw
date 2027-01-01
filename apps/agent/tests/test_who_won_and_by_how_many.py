"""Who the student says won, or has more, is held to the chart with the number: «no juntó
7 más» and «7 y ganó el Equipo B» were told right by their 7 alone, and «el Equipo B, por
tres», which says both, was not read. Every chart and turn here is invented."""

import pytest
from test_a_total_from_monday_to_friday import TEAMS, is_told_right
from test_by_how_many_it_won import is_left

from aule_agent import bars

# On Wednesday the Team A has 9 and the Team B 2; on Tuesday they have 3 and 6.
WON = {
    "es": "¿Por cuánto ganó el Equipo A al Equipo B el miércoles?",
    "en": "By how many cans did Team A beat Team B on Wednesday?",
}
MORE = {
    "es": "¿Cuántas latas más juntó el Equipo A que el Equipo B el miércoles?",
    "en": "How many more cans did Team A collect than Team B on Wednesday?",
}
FEWER = {"es": "¿Cuántas latas menos juntó el Equipo B que el Equipo A el miércoles?"}
APART = {"es": "¿Cuál es la diferencia entre el Equipo A y el Equipo B el miércoles?"}
# Another one won, or nobody, or it was not by that.
NOT_SO = [
    *(
        ("es", WON, turn)
        for turn in (
            "el Equipo C ganó por 7",
            "el Equipo C, por siete",
            "ganó el Equipo C por 7",
            "7, el Equipo C",
            "el otro equipo ganó por 7",
            "el Verde ganó por 7",
            "nadie ganó por 7",
            "7 y ganó el Equipo B",
            "7, ganó el Equipo B",
            "7 pero ganó el Equipo B",
            "7 y perdió el Equipo A",
            "el Equipo B, por siete",
            "por siete, el Equipo B",
            "el Equipo A no, por 7",
        )
    ),
    *(
        ("es", MORE, turn)
        for turn in (
            "no juntó 7 más",
            "ya no juntó 7 más",
            "nunca juntó 7 más",
            "no juntó 7",
            "ni 7 más",
            "el Equipo C juntó 7 más",
            "el Equipo C, 7 más",
            "7 más juntó el Equipo C",
            "Pedro juntó 7 más",
            "7 más y ganó el Equipo B",
            "7 y juntó más el Equipo B",
        )
    ),
    ("es", FEWER, "el Equipo C juntó 7 menos"),
    ("es", FEWER, "no juntó 7 menos"),
    ("es", FEWER, "7 menos y ganó el Equipo B"),
    ("es", APART, "7 y ganó el Equipo B"),
    ("es", APART, "el Equipo C, 7"),
    ("en", WON, "Team C won by 7"),
    ("en", WON, "7 and Team B won"),
    ("en", WON, "Team B, by seven"),
    ("en", MORE, "Team C got 7 more"),
    ("en", MORE, "it didn't get 7 more"),
]
SO = [
    *(
        ("es", WON, turn)
        for turn in (
            "el Equipo A, por siete",
            "el Equipo A por 7 latas",
            "el A, por 7",
            "la naranja, por siete",
            "por siete, el Equipo A",
            "7 y ganó el Equipo A",
            "7, ganó el Equipo A",
            "7 y el Equipo B perdió",
            "7 y no ganó el Equipo B",
            "no sé, 7",
            "pues creo que ganó por 7",
            "7. ¿y el otro equipo?",
        )
    ),
    *(
        ("es", MORE, turn)
        for turn in (
            "7 más y ganó el Equipo A",
            "el Equipo A, 7 más",
            "7 más, el Equipo A",
            "no, juntó 7 más",
            "me salió 7",
            "7 más. ¿Ganó el Equipo B el jueves?",
        )
    ),
    ("es", FEWER, "el Equipo B, 7 menos"),
    ("es", APART, "la diferencia entre los dos equipos es 7"),
    ("es", APART, "7 y ganó el Equipo A"),
    ("en", WON, "Team A, by seven"),
    ("en", WON, "7 and Team A won"),
]


def answered(language, line, turn):
    """What a turn says of the difference between the two bars, and the number alone."""
    of_it = bars.sought([(False, line)], TEAMS[language], language)
    return bars.comes_to(turn, line, of_it, TEAMS[language], language)


@pytest.mark.parametrize(("language", "line", "turn"), NOT_SO)
def test_the_number_is_not_told_apart_from_who_has_it(language, line, turn):
    assert answered(language, line[language], turn) == ("", "")


@pytest.mark.parametrize(("language", "line", "turn"), SO)
def test_it_is_read_with_the_one_that_has_it(language, line, turn):
    said, alone = answered(language, line[language], turn)

    assert "7" in (alone or said)


@pytest.mark.parametrize(
    ("turn", "alone"),
    [("el Salón A, 7 más", "7"), ("el Salón C, 7 más", ""), ("el Salón B, 7 más", "")],
)
def test_whatever_the_groups_are_called(turn, alone):
    rooms = {**TEAMS["es"], "series": ["Salón A", "Salón B"]}
    line = "¿Cuántas latas más juntó el Salón A que el Salón B el miércoles?"
    of_it = bars.sought([(False, line)], rooms, "es")

    assert bars.comes_to(turn, line, of_it, rooms, "es")[1] == alone


@pytest.mark.parametrize("turn", ["El Equipo B, por tres", "por tres", "3, ganó el Equipo B"])
async def test_who_won_and_by_how_many_is_told_right(turn):
    line = "¿Por cuánto ganó el Equipo B el martes?"

    await is_told_right(TEAMS["es"], "es", line, turn, "6 − 3 = 3")


@pytest.mark.parametrize(
    ("line", "turn"),
    [
        ("¿Por cuánto ganó el Equipo B el martes?", "El Equipo A, por tres"),
        ("¿Por cuánto ganó el Equipo B el martes?", "El Equipo B, por cuatro"),
        ("¿Por cuánto ganó el Equipo B el martes?", "3 y ganó el Equipo A"),
        (MORE["es"], "no juntó 7 más"),
        (MORE["es"], "el Equipo C juntó 7 más"),
        (MORE["es"], "7 y ganó el Equipo B"),
    ],
)
async def test_nothing_is_told_when_one_of_the_two_is_not_so(line, turn):
    await is_left(TEAMS["es"], "es", line, turn)
