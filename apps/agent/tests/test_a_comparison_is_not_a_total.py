"""A question that compares two bars, or is about one of them, does not ask what
they come to: with 9 and 2, «¿por cuántas ganó?» is 7, and a student who adds
them says 11. That was told right, as a total is. All here is invented."""

import pytest
from test_a_misread_bar_is_not_granted import over
from test_a_number_after_that_bar import EXACTLY, answered
from test_a_right_sum_of_other_numbers import ONLY_THE_SUM
from test_a_total_from_monday_to_friday import OVER_AGAIN, TEAMS, is_told_right, turn_over
from test_backing import Model

from aule_agent import bars

# On Wednesday the orange bar has 9, and the blue one 2.
COMPARED = {
    "es": [
        "¿Por cuántas latas ganó el Equipo A al Equipo B el miércoles?",
        "¿Por cuánto ganó el Equipo A al Equipo B el miércoles?",
        "¿Cuánto supera el Equipo A al Equipo B el miércoles?",
        "¿Cuánto mayor es la barra naranja que la azul el miércoles?",
        "¿Cuánto le sacó el Equipo A al Equipo B el miércoles?",
        "¿Cuántas latas necesita el Equipo B para igualar al Equipo A el miércoles?",
        "¿En cuánto se diferencian el Equipo A y el Equipo B el miércoles?",
        "¿Cuánto se llevan el Equipo A y el Equipo B el miércoles?",
        # The two bars of the day, with no group named, or named before.
        "¿Por cuántas latas ganaron el miércoles?",
        "El miércoles el Equipo A juntó 9 y el Equipo B juntó 2. ¿Por cuántas ganó?",
        "El miércoles el Equipo A juntó 9 y el Equipo B juntó 2. ¿Cuánto le sacó?",
        # Of one of them, whichever it is, or of each.
        "¿Cuántas latas juntó el ganador el miércoles?",
        "¿Cuántas latas juntó el equipo que ganó el miércoles?",
        "¿Hasta qué número llegan las barras del miércoles?",
    ],
    "en": [
        "How much taller is the orange bar than the blue one on Wednesday?",
        "How much higher is the orange bar than the blue bar on Wednesday?",
        "By how many cans did Team A beat Team B on Wednesday?",
        "How many cans does Team B need to catch up with Team A on Wednesday?",
        "How much do the orange bar and the blue bar of Wednesday differ by?",
        "How many cans did the winner collect on Wednesday?",
    ],
}
LINES = [(language, line) for language in COMPARED for line in COMPARED[language]]
ADDED = {"es": "9 más 2 son 11", "en": "9 plus 2 is 11"}


@pytest.mark.parametrize(("language", "line"), LINES)
async def test_what_the_two_bars_come_to_is_not_told_right(language, line):
    said, check, times = await turn_over(TEAMS[language], language, line, "11")

    assert (said, times) == (OVER_AGAIN[language], 1) and "Right" not in check


# The sum is right, and nothing says that it answers.
@pytest.mark.parametrize(("language", "line"), LINES)
async def test_nor_is_their_sum_told_to_answer(language, line):
    _, check, _ = await turn_over(TEAMS[language], language, line, ADDED[language])

    assert "Right: 9 + 2 = 11." in check and ONLY_THE_SUM in check


# It goes on from the sum before it: Friday alone is not what is asked.
@pytest.mark.parametrize(
    ("language", "lines", "turn"),
    [
        (
            "es",
            (
                "¿Cuántas latas juntaron los dos equipos el jueves?",
                ">15",
                "Ahora junta el viernes. ¿Cuántas van?",
            ),
            "8",
        ),
        (
            "es",
            (
                "¿Cuánto suman las barras naranjas?",
                ">32",
                "Suma también las barras azules. ¿Cuánto te da?",
            ),
            "20",
        ),
        (
            "en",
            (
                "How much do the orange bars add up to?",
                ">32",
                "Now add the blue bars. How much is that?",
            ),
            "20",
        ),
    ],
)
async def test_nor_is_a_part_of_a_sum_that_goes_on(language, lines, turn):
    tutor = await over(TEAMS[language], *lines, language=language)
    model = Model(OVER_AGAIN[language], EXACTLY[language])
    said, check = await answered(tutor, model, turn)

    assert (said, len(model.asked)) == (OVER_AGAIN[language], 1) and "Right" not in check


# Named together, they are still what the question adds up.
@pytest.mark.parametrize(
    ("language", "line"),
    [
        ("es", "¿Cuántas latas juntaron el Equipo A y el Equipo B el miércoles?"),
        ("es", "¿Cuánto suman la barra naranja y la barra azul el miércoles?"),
        ("es", "¿Cuántas latas juntaron el miércoles?"),
        ("es", "¿Cuánto miden juntas las dos barras del miércoles?"),
        ("en", "How much do the orange bar and the blue bar of Wednesday add up to?"),
    ],
)
async def test_the_total_of_two_named_together_is_told_right(language, line):
    turn = {"es": "Son once en total", "en": "It's eleven in all"}[language]

    await is_told_right(TEAMS[language], language, line, turn, "9 + 2 = 11")


@pytest.mark.parametrize(("language", "line"), LINES)
def test_a_comparison_is_worth_no_total(language, line):
    sought = bars.sought([(False, line)], TEAMS[language], language)

    assert sought is None or (sought.worth != 11 and "9 + 2" not in sought.totals)
