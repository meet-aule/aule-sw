"""Asked how many more one bar has than another, the student says the number
alone: «siete latas más». Code knows both bars, and nobody has to send them back
to a subtraction they had right. Every chart and turn here is invented."""

import pytest
from test_a_total_from_monday_to_friday import (
    ONE_TEAM,
    OVER_AGAIN,
    TEAMS,
    is_told_right,
    turn_over,
)

# On Wednesday the orange bar has 9, and the blue one 2.
MORE = {
    "es": [
        "¿Cuántas latas más juntó el Equipo A que el Equipo B el miércoles?",
        "¿Cuántas latas más juntó el Equipo A que el B el miércoles?",
        "El miércoles, ¿cuántas latas más juntó el Equipo A que el Equipo B?",
        "¿Cuántas más tiene la barra naranja que la azul el miércoles?",
        "¿Cuánto más alta es la barra naranja que la azul el miércoles?",
        "¿Cuál es la diferencia entre el Equipo A y el Equipo B el miércoles?",
        "¿Qué diferencia hay entre la barra naranja y la barra azul el miércoles?",
        # The day stands before the question, with its numbers or without them.
        "Mira el miércoles. ¿Cuántas latas más juntó el Equipo A que el Equipo B?",
        "El miércoles el Equipo A juntó 9 y el Equipo B juntó 2. "
        "¿Cuántas latas más juntó el Equipo A que el Equipo B?",
    ],
    "en": [
        "How many more cans did Team A collect than Team B on Wednesday?",
        "On Wednesday, how many more cans did Team A collect than Team B?",
        "How much taller is the orange bar than the blue one on Wednesday?",
        "What's the difference between Team A and Team B on Wednesday?",
        "Look at Wednesday. How many more cans did Team A collect than Team B?",
    ],
}
FEWER = {
    "es": [
        "¿Cuántas latas menos juntó el Equipo B que el Equipo A el miércoles?",
        "¿Cuántas menos tiene la barra azul que la naranja el miércoles?",
    ],
    "en": ["How many fewer cans did Team B collect than Team A on Wednesday?"],
}
SEVEN = {
    "es": [
        "siete",
        "7",
        "7 más",
        "siete latas más",
        "son 7 latas",
        "creo que 7 más",
        "7 más que el Equipo B",
        "el Equipo A juntó 7 más",
        "el Equipo A juntó 7 latas más que el Equipo B",
        "la diferencia es 7",
        "7 jaja",
        "7 más. ¿y el viernes?",
    ],
    "en": [
        "seven",
        "7 more",
        "seven more cans",
        "it's 7",
        "7 more than Team B",
        "Team A got 7 more",
        "7 more. what about Friday?",
    ],
}
SEVEN_FEWER = {
    "es": ["siete", "7 menos", "siete latas menos", "el Equipo B juntó 7 menos"],
    "en": ["seven", "7 fewer", "seven fewer cans", "Team B got 7 less"],
}


def each(of):
    return [(language, one) for language in of for one in of[language]]


@pytest.mark.parametrize(("language", "line"), each(MORE) + each(FEWER))
async def test_the_number_alone_is_told_right(language, line):
    turn = {"es": "siete", "en": "seven"}[language]

    await is_told_right(TEAMS[language], language, line, turn, "9 - 2 = 7")


@pytest.mark.parametrize(("language", "turn"), each(SEVEN))
async def test_so_it_is_however_they_say_it(language, turn):
    await is_told_right(TEAMS[language], language, MORE[language][0], turn, "9 - 2 = 7")


@pytest.mark.parametrize(("language", "turn"), each(SEVEN_FEWER))
async def test_so_are_those_that_are_fewer(language, turn):
    await is_told_right(TEAMS[language], language, FEWER[language][0], turn, "9 - 2 = 7")


@pytest.mark.parametrize(
    ("chart", "language", "line", "turn", "told"),
    [
        (
            TEAMS["es"],
            "es",
            "¿Cuántas latas más juntó el Equipo A el miércoles que el martes?",
            "seis latas más",
            "9 - 3 = 6",
        ),
        (
            TEAMS["es"],
            "es",
            "¿Cuál es la diferencia entre el miércoles y el martes del Equipo A?",
            "seis",
            "9 - 3 = 6",
        ),
        (
            ONE_TEAM["es"],
            "es",
            "¿Cuántas latas menos se juntaron el martes que el miércoles?",
            "6 menos",
            "9 - 3 = 6",
        ),
        (
            ONE_TEAM["en"],
            "en",
            "How many more cans were collected on Wednesday than on Tuesday?",
            "six more",
            "9 - 3 = 6",
        ),
        # The blue bar is the taller one on Tuesday.
        (
            TEAMS["es"],
            "es",
            "¿Cuántas latas más juntó el Equipo B que el Equipo A el martes?",
            "tres más",
            "6 - 3 = 3",
        ),
    ],
)
async def test_so_is_that_of_two_days(chart, language, line, turn, told):
    await is_told_right(chart, language, line, turn, told)


# --- what is not -------------------------------------------------------------------


# As a wrong total: it is the model that helps them find it.
@pytest.mark.parametrize(
    ("language", "turn"),
    [
        ("es", "seis"),
        ("es", "11"),
        ("es", "6 más"),
        ("es", "seis latas más"),
        ("es", "no sé"),
        # Right for the other one, or for none of them.
        ("es", "7 menos"),
        ("es", "el Equipo B juntó 7 más"),
        ("es", "7 más que el Equipo A"),
        # No number of theirs, or one they do not settle on.
        ("es", "no son 7"),
        ("es", "7 o 8"),
        ("es", "7 más o menos"),
        ("es", "7, no, 6"),
        ("es", "7 más 2"),
        ("es", "tengo 7 años"),
        ("en", "six"),
        ("en", "11 more"),
        ("en", "7 less"),
        ("en", "Team B got 7 more"),
        ("en", "it's not 7"),
        ("en", "7 or 8"),
    ],
)
async def test_nothing_is_told_of_any_other_turn(language, turn):
    said, check, times = await turn_over(TEAMS[language], language, MORE[language][0], turn)

    assert (said, times) == (OVER_AGAIN[language], 1) and "Right" not in check


@pytest.mark.parametrize(
    ("line", "turn"),
    [
        # It is the other one that has more.
        ("¿Cuántas latas más juntó el Equipo B que el Equipo A el miércoles?", "7"),
        ("¿Cuántas latas menos juntó el Equipo A que el Equipo B el miércoles?", "7"),
        # Not told which day, or of several.
        ("¿Cuántas latas más juntó el Equipo A que el Equipo B?", "7"),
        ("Mira el martes y el miércoles. ¿Cuántas más juntó el Equipo A que el Equipo B?", "7"),
        ("¿Cuántas latas más juntó el Equipo A que el Equipo B de lunes a viernes?", "7"),
        # Not how many more.
        ("¿Cuántas veces más juntó el Equipo A que el Equipo B el miércoles?", "7"),
        ("¿Qué día juntó más latas el Equipo A que el Equipo B?", "7"),
        # A story that changes a bar.
        (
            "El Equipo A regaló 2 latas. "
            "¿Cuántas latas más juntó el Equipo A que el Equipo B el miércoles?",
            "7",
        ),
    ],
)
async def test_nor_when_the_question_may_ask_for_something_else(line, turn):
    said, check, times = await turn_over(TEAMS["es"], "es", line, turn)

    assert (said, times) == (OVER_AGAIN["es"], 1) and "Right" not in check


# A subtraction they state is read by its own numbers, as it was.
@pytest.mark.parametrize(
    ("turn", "told"),
    [
        ("9 menos 2 son 7", "Right: 9 - 2 = 7."),
        ("9 menos 2 son 6", "Wrong: 9 - 2 = 6."),
        ("8 menos 1 son 7", "Right: 8 - 1 = 7."),
    ],
)
async def test_one_they_state_is_still_held_to_its_numbers(turn, told):
    _, check, _ = await turn_over(TEAMS["es"], "es", MORE["es"][0], turn)

    assert told in check
