"""The total of a day is read once the tutor has told the bars of the one before, with
the numbers they have: «El martes también suman 13 tapas, porque 8 más 5 da 13» was taken
for a story, and no total was read from there on. Every chart and turn here is invented."""

import pytest
from test_a_bar_told_whole import CAPS
from test_a_total_from_monday_to_friday import EXACTLY, OVER_AGAIN, answered, over
from test_backing import Model
from test_bars_after_a_story import after

from aule_agent import bars

CHART = {**CAPS, "en": {**CAPS["en"], "series": ["Sun Group", "Moon Group"]}}
TUESDAY = {
    "es": "¿Cuántas tapas juntaron los dos grupos en total el martes?",
    "en": "How many caps did the two groups collect in all on Tuesday?",
}
THIRTEEN = {"es": ">Trece", "en": ">Thirteen"}
WEDNESDAY = {
    "es": "¿Cuántas tapas juntaron los dos grupos en total el miércoles?",
    "en": "How many caps did the two groups collect in all on Wednesday?",
}
# Each with the numbers the bars have, one by one or added up.
TOLD = {
    "es": [
        "Martes: el Grupo Sol juntó 8 tapas y el Grupo Mar, 5.",
        "El martes el Grupo Sol juntó 8 y el Grupo Mar, 5.",
        "El martes, el Grupo Sol, 8, y el Grupo Mar, 5.",
        "¡Muy bien! El martes también suman 13 tapas, porque 8 más 5 da 13.",
        "El martes suman 13.",
        "El martes, 8 más 5 son 13 tapas.",
        "El martes: 8 + 5 = 13 tapas.",
        "El martes juntaron 8 y 5, o sea 13 en total.",
        "El martes juntaron 13 tapas, 8 más 5.",
        "¡Sí! 13 tapas en total.",
        "Sí, 13 tapas, porque 8 más 5 son 13.",
        "Correcto, juntaron 13 en total.",
        "Correcto, los dos grupos juntaron 13 tapas el martes.",
        "Entre los dos grupos juntaron 13 tapas.",
        "Los dos suman 13 el martes.",
        "El lunes suman 9 tapas, porque 6 más 3 da 9.",
        "El miércoles suman 11, igual que el jueves.",
        "¡Exacto, 13! La barra naranja llega a 8 y la azul a 5: juntas suman 13.",
    ],
    "en": [
        "Tuesday: the Sun Group collected 8 caps and the Moon Group, 5.",
        "Great! Tuesday also adds up to 13 caps, because 8 plus 5 is 13.",
        "Yes! 13 caps in all.",
        "Right, 13 caps, because 8 plus 5 is 13.",
        "That's right, 8 and 5 make 13.",
        "Together they collected 13 caps on Tuesday.",
        "On Tuesday they collected 8 and 5, so 13 in all.",
    ],
}
# A number that is not the chart's, or something added or taken away.
A_STORY = {
    "es": [
        "El martes también suman 12 tapas, porque 8 más 4 da 12.",
        "El martes también suman 13 tapas, porque 9 más 4 da 13.",
        "El martes suman 11 tapas.",
        "El martes suman 14.",
        "Martes: el Grupo Sol juntó 8 tapas y el Grupo Mar, 4.",
        "El martes, el Grupo Sol, 5, y el Grupo Mar, 8.",
        "El martes el Grupo Sol juntó 8 tapas y el Grupo Mar, 5 más.",
        "El martes juntaron 5 tapas más.",
        "El martes juntaron 13 más.",
        # As many as the Grupo Mar has on Thursday.
        "Martes: el Grupo Sol juntó 8 tapas y el Grupo Mar, 7.",
        "El martes el Grupo Sol juntó 8 tapas y el Grupo Mar, 7.",
        "El Grupo Sol juntó 8 tapas y el Grupo Mar, 7.",
        "El martes juntaron 13 menos 5.",
        "El martes suman 13 tapas, pero el Grupo Mar perdió 5.",
        "El martes suman 13 y les regalaron 5.",
        "El martes juntaron 13 y luego donaron 5.",
        "El martes el Grupo Sol le dio 5 tapas al Grupo Mar.",
        "El martes el Grupo Sol da 5 tapas al Grupo Mar.",
        "El martes botaron 13 tapas.",
        "Guardaron 8 más 5, que son 13.",
        "Sí, 13 tapas. Luego botaron 5.",
        "Ahora tienen 13 tapas el martes.",
        # As many as they have, and of something else.
        "Sí, 13 tapas, y juntaron 5.",
        "Sí, 13 tapas, y llegaron 5.",
        "Sí, 13. También juntaron 13.",
        "El martes juntaron 5 de las 13.",
    ],
    "en": [
        "Tuesday adds up to 12 caps, because 8 plus 4 is 12.",
        "Tuesday adds up to 13, and then they gave away 5.",
        "On Tuesday they added 5.",
        "On Tuesday the Sun Group collected 8 caps and the Moon Group, 5 more.",
    ],
}


def each(of):
    return [(language, one) for language in of for one in of[language]]


def sought(*lines, language="es"):
    """What the last of the tutor's ``lines`` asks for. After ">", the student's."""
    said = [(line.startswith(">"), line.lstrip(">")) for line in lines]
    of_it = bars.sought(said, CHART[language], language)
    return of_it and (of_it.worth, of_it.worked)


# Regression: in a class by voice no total was told right after the first one.
@pytest.mark.parametrize(("language", "told"), each(TOLD))
def test_the_bars_told_as_drawn_stop_nothing(language, told):
    before = TUESDAY[language], THIRTEEN[language]
    asked = WEDNESDAY[language]

    assert sought(*before, f"{told} {asked}", language=language) == (11, ("9 + 2",))
    # Nor in the questions after that one.
    later = *before, f"{told} ¿Seguimos?", ">ya", asked
    assert sought(*later, language=language) == (11, ("9 + 2",))


@pytest.mark.parametrize(("language", "told"), each(A_STORY))
def test_another_number_or_a_story_does(language, told):
    before = TUESDAY[language], THIRTEEN[language]
    asked = WEDNESDAY[language]

    assert sought(*before, told, ">ya", asked, language=language) is None


def test_a_total_said_again_is_the_one_just_asked_for():
    # 13 is of no day but Tuesday, and nobody asked for it.
    assert sought(WEDNESDAY["es"], ">11", f"¡Sí! 13 en total. {TUESDAY['es']}") is None
    assert sought(f"13 tapas en total. {TUESDAY['es']}") is None


@pytest.mark.parametrize(
    ("told", "worth"),
    [
        ("¡Sí! De lunes a viernes el Grupo Sol juntó 37 tapas.", 11),
        ("Sí: 6 más 8 son 14, 14 más 9 son 23, 23 más 4 son 27 y 27 más 10 son 37.", 11),
        ("¡Sí! De lunes a viernes el Grupo Sol juntó 36 tapas.", None),
        ("¡Sí! 37 tapas en total, y 5 más.", None),
    ],
)
def test_so_it_is_after_the_total_of_the_week(told, worth):
    asked = "¿Cuántas tapas juntó el Grupo Sol de lunes a viernes?"
    found = sought(asked, ">37", f"{told} {WEDNESDAY['es']}")

    assert (found and found[0]) == worth


@pytest.mark.parametrize(
    "asked",
    [
        "Martes: el Grupo Sol juntó 8 tapas y el Grupo Mar, 5. ¿Cuántas tapas juntaron los dos "
        "en total ese día?",
        "El martes el Grupo Sol juntó 8 y el Grupo Mar, 5. ¿Cuántas juntaron en total?",
    ],
)
def test_the_numbers_it_tells_are_theirs_to_add(asked):
    assert sought(asked) == (13, ("8 + 5",))


def test_a_number_after_a_group_and_a_comma_is_of_that_bar():
    line = "El martes el Grupo Sol juntó 8 tapas y el Grupo Mar, {}."
    # It has 7 on Thursday, and not on Tuesday.
    for number, right in (("5", True), ("4", False), ("7", False)):
        read = bars.readings(line.format(number), CHART["es"], "es")
        assert [(one.said, one.right) for one in read] == [("8", True), (number, right)]
        assert read[1].bars == (bars.Bar("Martes", "Grupo Mar", 5, "blue"),)
    for other in ("5 más", "5 veces"):
        read = bars.readings(line.format(other), CHART["es"], "es")
        assert [one.said for one in read] == ["8"]


@pytest.mark.parametrize(
    ("language", "asked"),
    [
        ("es", "Ahora el miércoles: ¿cuántas tapas juntaron en total?"),
        ("es", "Miércoles: ¿cuántas tapas juntaron en total?"),
        ("es", "Vamos con el miércoles: ¿cuántas tapas juntaron en total?"),
        ("es", "Ahora vamos con el miércoles. ¿Cuántas tapas juntaron en total?"),
        ("en", "Now Wednesday: how many caps did they collect in all?"),
        ("en", "Let's go on to Wednesday: how many caps did they collect in all?"),
        ("en", "Now let's go to Wednesday. How many caps did they collect in all?"),
    ],
)
def test_the_day_it_goes_on_to_is_the_one_asked_for(language, asked):
    assert sought(asked, language=language) == (11, ("9 + 2",))


@pytest.mark.parametrize(
    "asked",
    [
        # It may be of the whole week, of two days, or of what is left.
        "Mira el miércoles. ¿Cuántas tapas juntaron en total?",
        "Ya terminamos el miércoles. ¿Cuántas tapas juntaron en total?",
        "Muy bien el miércoles: ¿cuántas tapas juntaron en total?",
        "Ahora el miércoles y el jueves: ¿cuántas tapas juntaron en total?",
        "Ahora sin el miércoles: ¿cuántas tapas juntaron en total?",
        "Ahora hasta el miércoles: ¿cuántas tapas juntaron en total?",
    ],
)
def test_a_doubt_of_which_days_is_left(asked):
    assert sought(asked) is None


@pytest.mark.parametrize(
    ("language", "turn", "alone"),
    [
        ("es", "En total juntaron trece tapas.", "13"),
        ("es", "Juntaron trece en total.", "13"),
        ("es", "En total hay trece.", "13"),
        ("es", "Los dos juntaron trece.", "13"),
        ("es", "Entre los dos grupos juntaron doce tapas.", "12"),
        ("en", "In all they collected thirteen caps.", "13"),
        ("en", "The two groups collected thirteen.", "13"),
        ("es", "En total no juntaron trece.", ""),
        ("es", "En total les faltan trece.", ""),
        ("es", "En total juntaron trece más.", ""),
        ("es", "En total juntaron casi trece.", ""),
        ("es", "En total juntaron trece el lunes.", ""),
        ("es", "En total el Grupo Sol juntó trece.", ""),
        ("es", "Los tres juntaron trece.", ""),
        ("es", "Los dos perdieron trece.", ""),
    ],
)
def test_the_total_said_in_a_whole_sentence(language, turn, alone):
    asked = TUESDAY[language]
    of_it = bars.sought([(False, asked)], CHART[language], language)

    assert bars.comes_to(turn, asked, of_it, CHART[language], language)[1] == alone


CLASS = (
    "Empecemos con el martes: ¿cuántas tapas juntaron los dos grupos ese día en total?",
    ">Trece.",
    "Jueves: el Grupo Sol juntó 4 tapas y el Grupo Mar, 7. ¿Cuántas tapas juntaron los dos en "
    "total ese día?",
    ">Once tapas, cuatro más siete.",
    "¡Muy bien! El jueves suman 11 tapas, porque 4 más 7 da 11. Ahora el miércoles: ¿cuántas "
    "tapas juntaron en total?",
)


@pytest.mark.parametrize("lines", [CLASS[:1], CLASS[:3], CLASS])
async def test_every_total_of_the_class_is_told_right(lines):
    worth = {1: "trece", 3: "once", 5: "once"}[len(lines)]
    for turn, right in ((f"En total juntaron {worth} tapas.", True), ("Doce.", False)):
        tutor = await over(CHART["es"])
        await after(tutor, *lines)
        said, check = await answered(tutor, Model(OVER_AGAIN["es"], EXACTLY["es"]), turn)

        assert (said == EXACTLY["es"]) is right
        assert ("Right: " in check) is right
