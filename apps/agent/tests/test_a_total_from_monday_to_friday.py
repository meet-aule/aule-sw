"""Asked what the bars come to «de lunes a viernes», the student says the total
alone: «Son treinta y dos en total». Code knows the bars, and nobody has to send
them through a sum they had right. Every chart and turn here is invented."""

import pytest
from test_a_misread_bar_is_not_granted import over
from test_a_number_after_that_bar import EXACTLY, answered
from test_a_right_sum_of_other_numbers import BESIDE, ONLY_THE_SUM, RIGHT_NOW
from test_backing import Model

from aule_agent import bars

DAYS = {
    "es": ("Lunes", "Martes", "Miércoles", "Jueves", "Viernes"),
    "en": ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday"),
}
TITLES = {"es": "Latas juntadas", "en": "Cans collected"}
GROUPS = {"es": ["Equipo A", "Equipo B"], "en": ["Team A", "Team B"]}
# The orange bars come to 32, and the blue ones to 20.
ORANGE, BLUE = (5, 3, 9, 8, 7), (4, 6, 2, 7, 1)
TEAMS = {
    language: {
        "kind": "bar_chart",
        "title": TITLES[language],
        "series": GROUPS[language],
        "bars": [
            {"label": day, "values": list(both)}
            for day, both in zip(DAYS[language], zip(ORANGE, BLUE, strict=True), strict=True)
        ],
    }
    for language in DAYS
}
ONE_TEAM = {
    language: {
        "kind": "bar_chart",
        "title": TITLES[language],
        "bars": [
            {"label": day, "value": value}
            for day, value in zip(DAYS[language], ORANGE, strict=True)
        ],
    }
    for language in DAYS
}
# What the tutor said in place of telling them that it was right.
OVER_AGAIN = {
    "es": "Revisemos juntos. ¿Cuánto da 5 más 3?",
    "en": "Let's go over it together. What is 5 plus 3?",
}
ALL_WEEK = {
    "es": [
        "¿Cuánto suman las cinco barras naranjas juntas, de lunes a viernes?",
        "¿Cuántas latas juntó el Equipo A de lunes a viernes?",
        "¿Cuántas latas juntó el Equipo A desde el lunes hasta el viernes?",
        "De lunes a viernes, ¿cuántas latas juntó el Equipo A?",
        "Mira el Equipo A. ¿Cuántas latas juntó del lunes al viernes?",
        # All of the chart, whichever way the range is told.
        "¿Cuántas latas juntó el Equipo A entre el lunes y el viernes?",
        # With no days: a total was not told right either.
        "¿Cuánto suman las barras naranjas?",
        "¿Cuántas latas juntó el Equipo A en total?",
        "Mira el Equipo A. ¿Cuánto suman las cinco barras?",
        # What names them stands before the question, or goes on from another.
        "Suma las cinco barras naranjas. ¿Cuánto te da?",
        "Suma las 5 barras naranjas. ¿Cuánto te da?",
        "Si juntas las cinco barras naranjas, ¿cuántas latas son?",
        "El Equipo A juntó 5, 3, 9, 8 y 7. ¿Cuánto suman las cinco barras naranjas?",
        "¿Y cuántas latas juntó el Equipo A de lunes a viernes?",
    ],
    "en": [
        "How much do the five orange bars add up to, from Monday to Friday?",
        "What do the five orange bars add up to, Monday to Friday?",
        "How many cans did Team A collect from Monday to Friday?",
        "How many cans did Team A collect Monday through Friday?",
        "How many cans did Team A collect between Monday and Friday?",
        "How many cans did Team A collect in all?",
        "Add the five orange bars. How much is that?",
        "And how many cans did Team A collect from Monday to Friday?",
    ],
}
IN_ALL = {
    "es": [
        "Son treinta y dos en total",
        "32",
        "treinta y dos latas",
        "creo que son 32",
        "las naranjas suman 32",
        "son 32 latas de lunes a viernes",
    ],
    "en": [
        "It's thirty-two in all",
        "32",
        "thirty-two cans",
        "I think it's 32",
        "it's 32 cans from Monday to Friday",
    ],
}
ASKED = [(language, line) for language in ALL_WEEK for line in ALL_WEEK[language]]
SAID = [(language, turn) for language in IN_ALL for turn in IN_ALL[language]]


async def turn_over(chart, language, line, turn):
    """What is said to the student, what the model read of their number, and
    how many times it was asked. Its first reply takes them over the sum."""
    tutor = await over(chart, line, language=language)
    model = Model(OVER_AGAIN[language], EXACTLY[language])
    said, check = await answered(tutor, model, turn)
    return said, check, len(model.asked)


async def is_told_right(chart, language, line, turn, total):
    said, check, times = await turn_over(chart, language, line, turn)

    assert (said, times) == (EXACTLY[language], 2)
    assert f"Right: {total}." in check and RIGHT_NOW in check and ONLY_THE_SUM not in check


# --- the total ---------------------------------------------------------------------


# Regression: in a class by voice the total was right, and the student was sent
# back to add the first two bars.
@pytest.mark.parametrize(("language", "line"), ASKED)
async def test_the_total_of_the_whole_week_is_told_right(language, line):
    turn = IN_ALL[language][0]

    await is_told_right(TEAMS[language], language, line, turn, "5 + 3 + 9 + 8 + 7 = 32")


@pytest.mark.parametrize(("language", "turn"), SAID)
async def test_so_it_is_however_they_say_it(language, turn):
    line = ALL_WEEK[language][0]

    await is_told_right(TEAMS[language], language, line, turn, "5 + 3 + 9 + 8 + 7 = 32")


@pytest.mark.parametrize(
    ("language", "line", "turn", "total"),
    [
        # Both ends, and all between.
        ("es", "¿Cuántas latas juntó el Equipo A de lunes a jueves?", "25", "5 + 3 + 9 + 8 = 25"),
        ("es", "¿Cuánto suman las barras azules del martes al jueves?", "15", "6 + 2 + 7 = 15"),
        (
            "en",
            "How many cans did Team B collect from Tuesday to Thursday?",
            "15",
            "6 + 2 + 7 = 15",
        ),
        # Said with the group's name, it was told wrong: that is not all of its week.
        (
            "es",
            "¿Cuántas latas juntó el Equipo A de lunes a jueves?",
            "El Equipo A juntó 25",
            "5 + 3 + 9 + 8 = 25",
        ),
        # As many as they say: with the ends.
        (
            "es",
            "¿Cuánto suman las cuatro barras naranjas entre el lunes y el jueves?",
            "25",
            "5 + 3 + 9 + 8 = 25",
        ),
        # The two of one day.
        ("es", "¿Cuánto suman las dos barras del jueves?", "15", "8 + 7 = 15"),
        ("es", "¿Cuántas latas juntaron entre los dos equipos el jueves?", "15", "8 + 7 = 15"),
        ("en", "How much do the two bars of Thursday add up to?", "15", "8 + 7 = 15"),
    ],
)
async def test_so_is_that_of_some_of_the_days(language, line, turn, total):
    await is_told_right(TEAMS[language], language, line, turn, total)


@pytest.mark.parametrize(
    ("language", "line"),
    [
        ("es", "¿Cuántas latas se juntaron de lunes a viernes?"),
        ("es", "¿Cuánto suman las cinco barras?"),
        ("en", "How many cans were collected from Monday to Friday?"),
        ("en", "How much do the five bars add up to?"),
    ],
)
async def test_so_is_that_of_a_chart_with_one_group(language, line):
    await is_told_right(ONE_TEAM[language], language, line, "32", "5 + 3 + 9 + 8 + 7 = 32")


# --- what is not -------------------------------------------------------------------


# As with any total: it is the model that helps them find it.
@pytest.mark.parametrize(
    ("language", "turn"),
    [
        ("es", "Son treinta en total"),
        ("es", "20"),
        ("es", "no sé"),
        ("es", "¿32?"),
        ("es", "el Equipo B juntó 32"),
        ("es", "el viernes 32"),
        ("es", "tengo 32 años"),
        ("en", "It's thirty in all"),
        ("en", "Team B got 32"),
    ],
)
async def test_nothing_is_told_of_any_other_turn(language, turn):
    line = ALL_WEEK[language][0]
    said, check, times = await turn_over(TEAMS[language], language, line, turn)

    assert (said, times) == (OVER_AGAIN[language], 1) and "Right" not in check


@pytest.mark.parametrize(
    ("line", "turn"),
    [
        # Not what they come to, though they all are in it.
        ("¿Cuánto subió el Equipo A de lunes a viernes?", "32"),
        ("¿Cuántas latas juntó el Equipo A en promedio de lunes a viernes?", "32"),
        ("¿Cuántos días hay de lunes a viernes?", "32"),
        # Not all of them, or not told which.
        ("¿Cuánto suman las tres primeras barras naranjas?", "32"),
        ("De lunes a miércoles, ¿cuántas latas juntó el Equipo A?", "32"),
        ("Mira el lunes y el martes. ¿Cuántas latas juntó el Equipo A?", "32"),
        ("¿Cuántas latas juntó el Equipo A de lunes a viernes sin el jueves?", "32"),
        ("¿Cuántas latas juntó el Equipo A de lunes a miércoles y el viernes?", "32"),
        ("Suma las barras naranjas. ¿Cuánto mide la más alta?", "32"),
        # It may be of the day that was asked before.
        ("¿Y cuántas latas juntó el Equipo B?", "20"),
        # A story that changes a bar.
        ("El Equipo A regaló 2 latas. ¿Cuántas latas juntó de lunes a viernes?", "32"),
    ],
)
async def test_nor_when_the_question_may_ask_for_something_else(line, turn):
    said, check, times = await turn_over(TEAMS["es"], "es", line, turn)

    assert (said, times) == (OVER_AGAIN["es"], 1) and "Right" not in check


# A sum they state is read by its own numbers: a wrong one may come to the total.
@pytest.mark.parametrize(
    ("turn", "told", "direct"),
    [
        ("5 más 3 más 9 más 8 más 7 son 32", "Right: 5 + 3 + 9 + 8 + 7 = 32.", True),
        ("El Equipo A juntó 32: 5 más 3 más 9 más 8 más 7 son 32", "Right: 5 + 3", True),
        ("17 más 15 son 32", "Right: 17 + 15 = 32.", False),
        ("5 más 3 más 9 más 8 son 32", "Wrong: 5 + 3 + 9 + 8 = 32.", False),
    ],
)
async def test_a_sum_they_state_is_still_held_to_its_numbers(turn, told, direct):
    line = "¿Cuántas latas juntó el Equipo A de lunes a viernes?"
    _, check, _ = await turn_over(TEAMS["es"], "es", line, turn)

    assert told in check and (ONLY_THE_SUM not in check and "Wrong" not in check) is direct


# --- a range with two readings -----------------------------------------------------


# With the ends, without them, or the two ends alone: the model is told which
# numbers it adds up, and it knows which it meant.
@pytest.mark.parametrize(
    ("language", "turn", "total"),
    [
        ("es", "Son veinticinco", "5 + 3 + 9 + 8 = 25"),
        ("es", "12", "3 + 9 = 12"),
        ("es", "13", "5 + 8 = 13"),
        ("en", "It's twenty-five", "5 + 3 + 9 + 8 = 25"),
        ("en", "12", "3 + 9 = 12"),
    ],
)
async def test_a_total_of_a_range_in_doubt_is_told_with_its_numbers(language, turn, total):
    line = {
        "es": "¿Cuántas latas juntó el Equipo A entre el lunes y el jueves?",
        "en": "How many cans did Team A collect between Monday and Thursday?",
    }[language]
    said, check, times = await turn_over(TEAMS[language], language, line, turn)

    # The reply is the model's: it may ask for the days it meant.
    assert (said, times) == (OVER_AGAIN[language], 1)
    assert f"Right: {total}." in check and ONLY_THE_SUM in check and BESIDE not in check


async def test_a_number_that_none_of_them_comes_to_is_left_to_the_model():
    line = "¿Cuántas latas juntó el Equipo A entre el lunes y el jueves?"
    said, check, _ = await turn_over(TEAMS["es"], "es", line, "24")

    assert said == OVER_AGAIN["es"] and "Verified" not in check


# --- what the question asks --------------------------------------------------------


@pytest.mark.parametrize(
    ("line", "worth"),
    [
        *((line, 32) for line in ALL_WEEK["es"]),
        ("¿Cuántas latas juntó el Equipo A de lunes a jueves?", 25),
        ("¿Cuántas latas juntaron los dos equipos de lunes a viernes?", 52),
        ("¿Cuánto suman las cuatro barras naranjas entre el lunes y el jueves?", 25),
        ("¿Cuánto suman las dos barras del jueves?", 15),
        ("¿Cuántas latas juntó el Equipo A entre el lunes y el jueves?", None),
        ("¿Cuántas latas juntó el Equipo A de viernes a lunes?", None),
        ("¿Cuánto suman las tres barras naranjas de lunes a viernes?", None),
        ("¿Cuánto suman las cuatro barras naranjas?", None),
        ("¿Cuánto subió el Equipo A de lunes a viernes?", None),
        ("¿Cuánto subió el Equipo A de lunes a martes?", None),
        ("Mira el lunes y el martes. ¿Cuántas latas juntó el Equipo A?", None),
    ],
)
def test_what_a_question_of_many_bars_comes_to(line, worth):
    sought = bars.sought([(False, line)], TEAMS["es"], "es")

    assert sought is not None and sought.worth == worth


@pytest.mark.parametrize(
    "line",
    [
        "¿Cuánto suman las tres primeras barras naranjas?",
        "¿Cuántas latas juntó el Equipo A desde el jueves?",
        "¿Cuántas latas juntó el Equipo A de lunes a viernes sin el jueves?",
        "¿Cuántas latas juntó el Equipo A de lunes a miércoles y el viernes?",
        "¿Cuánto suman las tres barras?",
    ],
)
def test_the_bars_of_a_question_are_all_known_or_none(line):
    assert bars.sought([(False, line)], TEAMS["es"], "es") is None
