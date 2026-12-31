"""A bar that the student tells by its day, its group and its number is read.

Asked «¿Qué día dices que es esa barra y cuántas tapas marca?», they said «El jueves del
Grupo Sol marca cuatro tapas», and code read nothing: the question had words that a question
of a bar's value does not. So it was with «cuatro, el jueves», said of the group that the
tutor had just named. Every name and number here is invented.
"""

from unittest.mock import AsyncMock

import pytest
from test_backing import Model
from test_bars_after_a_story import turn_of
from test_checks import the_tutor_said
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, tool

from aule_agent import bars
from aule_agent.tutor import SHOWN, Tutor

CAPS = {
    "es": {
        "kind": "bar_chart",
        "title": "Tapas juntadas",
        "series": ["Grupo Sol", "Grupo Mar"],
        "bars": [
            {"label": "Lunes", "values": [6, 3]},
            {"label": "Martes", "values": [8, 5]},
            {"label": "Miércoles", "values": [9, 2]},
            {"label": "Jueves", "values": [4, 7]},
            {"label": "Viernes", "values": [10, 1]},
        ],
    },
    "en": {
        "kind": "bar_chart",
        "title": "Caps collected",
        "series": ["Sun Group", "Sea Group"],
        "bars": [
            {"label": "Monday", "values": [6, 3]},
            {"label": "Tuesday", "values": [8, 5]},
            {"label": "Wednesday", "values": [9, 2]},
            {"label": "Thursday", "values": [4, 7]},
            {"label": "Friday", "values": [10, 1]},
        ],
    },
}
WHICH = {
    "es": "¿Qué día dices que es esa barra y cuántas tapas marca?",
    "en": "Which day do you say that bar is, and how many caps does it show?",
}
AT_THE_END = {
    "es": "Luego lee tú la barra naranja del Grupo Sol. ¿Qué número ves al final de esa barra?",
    "en": "Now read the orange bar of the Sun Group. What number do you see at the end of that "
    "bar?",
}
OF_ONE = {
    "es": "¿Cuántas tapas juntó el Grupo Sol el jueves?",
    "en": "How many caps did the Sun Group collect on Thursday?",
}
WHOLE = {
    "es": ("El jueves del Grupo Sol marca {} tapas", "El Grupo Sol juntó {} tapas el jueves, ¿no?"),
    "en": ("Thursday of the Sun Group shows {} caps", "The Sun Group collected {} on Thursday"),
}
ITS_DAY = {
    "es": ("Termina en {}, el jueves", "{}, el jueves", "El jueves marca {}"),
    "en": ("It ends at {}, on Thursday", "{}, on Thursday", "Thursday shows {}"),
}
NUMBERS = {"es": ("cuatro", "siete"), "en": ("four", "seven")}
THURSDAY = {"es": "Jueves: Grupo Sol (orange) 4", "en": "Thursday: Sun Group (orange) 4"}

TOLD = [
    (language, asked[language], said)
    for language in ("es", "en")
    for asked, ways in (
        (WHICH, WHOLE),
        (AT_THE_END, WHOLE),
        (AT_THE_END, ITS_DAY),
        (OF_ONE, ITS_DAY),
    )
    for said in ways[language]
]


async def with_the_chart(language, *lines):
    """A tutor with the chart up, that then said ``lines``."""
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 6),
        # As every session has: with none, no turn is read at all.
        checker=ScriptedChecker(judged="Correct."),
        show=AsyncMock(return_value=None),
    )
    assert (await tool(tutor, "show")(CAPS[language])).startswith(SHOWN)
    await the_tutor_said(tutor, *lines)
    return tutor


def heard(turn, *lines, language="es", drawn=None):
    """What is read of ``turn`` after the tutor's ``lines`` and, after ">", the student's."""
    said = [(line.startswith(">"), line.lstrip(">")) for line in lines]
    tutors = ["", *(line for theirs, line in said if not theirs)]
    chart = drawn or CAPS[language]
    read = bars.heard(turn, tutors[-1], chart, language, earlier=tutors[-2], said=said)
    return [(one.said, one.right, len(one.bars)) for one in read]


AGAIN = {
    "es": "Miremos otra vez esa barra, con calma. ¿Hasta dónde llega?",
    "en": "Let's look at that bar again, slowly. How far does it go?",
}


async def told_of_the_chart(language, asked, said):
    """What the model reads of the bars, checked by code, when the student answers."""
    tutor = await with_the_chart(language, asked)
    replies = [AGAIN[language]] * 4
    _, checks = await turn_of(tutor, Model(*replies), said)
    return [one for one in checks if one.startswith("Checked against the chart")]


@pytest.mark.parametrize(("language", "asked", "said"), TOLD)
async def test_the_model_reads_whether_it_is_right(language, asked, said):
    right, wrong = NUMBERS[language]
    bar = THURSDAY[language]

    checks = await told_of_the_chart(language, asked, said.format(right))
    assert len(checks) == 1 and f"Right: {bar}." in checks[0]

    checks = await told_of_the_chart(language, asked, said.format(wrong))
    assert len(checks) == 1 and f"Wrong: they read 7, and it is {bar}." in checks[0]


@pytest.mark.parametrize(
    ("language", "asked"),
    [
        ("es", "Si el jueves el Grupo Sol tuviera cuatro más, ¿cuántas tapas tendría?"),
        ("es", "El jueves el Grupo Sol regaló dos tapas. ¿Qué día es esa barra y cuántas ves?"),
        ("es", "¿Cuántas tapas conserva el Grupo Sol el jueves?"),
        ("en", "If the Sun Group had four more on Thursday, how many caps would it have?"),
        ("en", "How many caps does the Sun Group keep on Thursday?"),
    ],
)
async def test_a_story_that_uses_the_chart_is_not_read_from_it(language, asked):
    for said in (WHOLE[language][0], ITS_DAY[language][1]):
        for number in NUMBERS[language]:
            assert await told_of_the_chart(language, asked, said.format(number)) == []


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("asked", [WHICH, AT_THE_END])
def test_a_number_alone_is_of_no_bar(language, asked):
    for number in NUMBERS[language]:
        assert heard(number, asked[language], language=language) == []


@pytest.mark.parametrize(
    "asked",
    [
        "¿Cómo lo sabes?",
        "¿Qué te hace pensar que marca eso?",
        "¿Me puedes decir cuál miraste y cuántas tapas viste?",
        "¿Qué grupo dices y cuántas tapas viste?",
        "¿Quieres seguir?",
    ],
)
def test_whatever_was_asked_of_the_bar(asked):
    for said in (
        *WHOLE["es"],
        "{}, el jueves del Grupo Sol",
        "La naranja del jueves termina en {}",
    ):
        assert heard(said.format("cuatro"), asked) == [("4", True, 1)]
        assert heard(said.format("siete"), asked) == [("7", False, 1)]


@pytest.mark.parametrize(
    "asked",
    [
        "¿Cuántas tapas guarda el Grupo Sol en su caja?",
        "¿Cuántas le quedan al Grupo Sol el jueves?",
        "¿Cuánto es el doble de esa barra?",
        "¿Cuánto suman esa barra y la azul?",
        "¿Cuántas tapas necesita esa barra para empatar?",
        "¿Cuántas tapas crees que el Grupo Sol cambia el jueves?",
        "El Grupo Sol perdió algunas tapas. ¿Con cuántas termina el jueves?",
        "Imagina que el Grupo Sol junta el doble. ¿Qué día es esa barra y cuántas marca?",
    ],
)
def test_not_when_another_amount_was_asked(asked):
    for said in (*WHOLE["es"], "{}, el jueves"):
        for number in NUMBERS["es"]:
            assert heard(said.format(number), asked) == []


@pytest.mark.parametrize("asked", [WHICH["es"], AT_THE_END["es"]])
@pytest.mark.parametrize(
    "said",
    [
        "Si el jueves el Grupo Sol tuviera cuatro más serían ocho",
        "¿Y si el jueves el Grupo Sol marca siete?",
        "El Grupo Sol juntó siete más el jueves",
        "El jueves el Grupo Sol termina a las siete",
    ],
)
def test_nor_when_they_tell_the_story(asked, said):
    assert heard(said, asked) == []


def test_nor_after_a_story_told_before():
    whole = WHOLE["es"][0].format("cuatro")
    assert heard(whole, "El jueves el Grupo Sol donó 2.", ">ya", WHICH["es"]) == []
    assert heard(whole, WHICH["es"], ">¿y si el Grupo Sol junta 3 más?", WHICH["es"]) == []


@pytest.mark.parametrize(
    "said",
    [
        # Of two days, taken back, or a list that may go either way.
        "cuatro, el jueves y el viernes",
        "cuatro, no, siete, el jueves",
        "cuatro, el jueves siete, el viernes diez",
        # Of the other group, whose Thursday is 7.
        "El otro grupo. El jueves marca siete",
    ],
)
def test_a_doubt_is_left_to_the_tutor(said):
    assert heard(said, AT_THE_END["es"]) == []


def test_the_question_may_name_the_bar_itself():
    asked = "¿Qué número ves al final de la barra naranja del jueves?"
    for said in ITS_DAY["es"]:
        assert heard(said.format("cuatro"), asked) == [("4", True, 1)]
        assert heard(said.format("siete"), asked) == [("7", False, 1)]


def test_the_group_they_name_is_the_one_they_read():
    assert heard("El jueves del Grupo Mar marca siete", AT_THE_END["es"]) == [("7", True, 1)]
    # «Esa barra» is what ties the question to the sentence before it.
    loose = "Mira la barra naranja. ¿Qué día es la más alta?"
    assert heard("El jueves marca siete", loose) == []


def test_a_day_that_the_chart_does_not_have_is_a_doubt():
    days = [{"label": "Martes", "value": 8}, {"label": "Jueves", "value": 4}]
    one = {"kind": "bar_chart", "title": "Tapas", "bars": days}
    assert heard("cuatro, el jueves", WHICH["es"], drawn=one) == [("4", True, 1)]
    assert heard("el jueves seis y el viernes diez", "¿Quieres seguir?", drawn=one) == []
