"""Asked for one bar, the student says its number and goes on to the next one:
«7. ¿y el miércoles?». The number answers what was asked, and the name after it
opens the next question. Every chart and turn here is invented."""

import pytest
from test_a_misread_bar_is_not_granted import WORDS, over, pages
from test_a_number_after_that_bar import EXACTLY, answered
from test_backing import Model

from aule_agent import bars

TEAMS = {
    language: {
        "kind": "bar_chart",
        "title": title,
        "series": groups,
        "bars": [
            {"label": day, "values": values}
            for day, values in zip(days, ([4, 6], [7, 9], [5, 8]), strict=True)
        ],
    }
    for language, title, groups, days in (
        ("es", "Tapas juntadas", ["Rojos", "Azules"], ("Lunes", "Martes", "Miércoles")),
        ("en", "Caps collected", ["Reds", "Blues"], ("Monday", "Tuesday", "Wednesday")),
    )
}
# The chart, what the tutor asks of the bar that has 7, the next one that the
# student asks for, which has 9, and what the tutor says to look at the first.
ASKED = {
    "days-es": (
        pages("es"),
        "¿Hasta qué número llega la barra del martes?",
        "y el miércoles",
        "Miremos juntos la barra del martes. ¿Hasta qué número llega?",
    ),
    "days-en": (
        pages("en"),
        "What number does Tuesday's bar reach?",
        "and Wednesday",
        "Let's look at Tuesday's bar together. What number does it reach?",
    ),
    "pages-es": (
        WORDS["es"],
        "¿Hasta qué número llega la barra de la página 2?",
        "y la página 3",
        "Miremos juntos la barra de la página 2. ¿Hasta qué número llega?",
    ),
    "pages-en": (
        WORDS["en"],
        "What number does the bar of page 2 reach?",
        "and page 3",
        "Let's look at the bar of page 2 together. What number does it reach?",
    ),
    "teams-es": (
        TEAMS["es"],
        "¿Cuántas tapas juntaron los rojos el martes?",
        "y los azules",
        "Miremos juntos la barra de los rojos el martes. ¿Hasta qué número llega?",
    ),
    "teams-en": (
        TEAMS["en"],
        "How many caps did the Reds collect on Tuesday?",
        "and the Blues",
        "Let's look at the bar of the Reds on Tuesday together. What number does it reach?",
    ),
}
# As it is written, and as it may be heard.
JOINED = {"es": ["{}. ¿{}?", "{}, ¿{}?", "{} {}?", "{} {}"], "en": ["{}. {}?", "{}, {}?", "{} {}"]}
AFTER_IT = [(case, joined) for case in ASKED for joined in JOINED[case[-2:]]]
IN_WORDS = {
    "es": ["ah, {}", "llega al {} jaja", "{}. oye y los caracoles duermen?"],
    "en": ["oh, {}", "it reaches {} haha", "{}. hey, do snails sleep?"],
}
WORDY = [(case, turn) for case in ASKED for turn in IN_WORDS[case[-2:]]]


async def is_told_right(case, turn, line=""):
    chart, question, _, look = ASKED[case]
    tutor = await over(chart, line or question, language=case[-2:])
    model = Model(EXACTLY[case[-2:]], look)

    said, check = await answered(tutor, model, turn)

    assert said == EXACTLY[case[-2:]] and len(model.asked) == 1
    assert "Right: " in check and "Wrong" not in check


async def is_not(case, turn, line=""):
    chart, question, _, look = ASKED[case]
    tutor = await over(chart, line or question, language=case[-2:])
    model = Model(EXACTLY[case[-2:]], look)

    said, check = await answered(tutor, model, turn)

    assert said == look and len(model.asked) == 2
    assert "they read 9, and it is " in check and "Right" not in check


# Regression: «7. ¿y el miércoles?» was read as Wednesday's 7, so who was right
# did not hear it and was sent back to a bar; and with 9, who was wrong was told
# «¡Exacto!», as the 9 is Wednesday's.
@pytest.mark.parametrize(("case", "joined"), AFTER_IT)
async def test_the_right_number_before_another_name_is_told_right(case, joined):
    await is_told_right(case, joined.format(7, ASKED[case][2]))


@pytest.mark.parametrize(("case", "joined"), AFTER_IT)
async def test_the_wrong_one_is_not_though_the_next_bar_has_it(case, joined):
    await is_not(case, joined.format(9, ASKED[case][2]))


# And with a question that names the bar, only the number alone was read.
@pytest.mark.parametrize(("case", "turn"), WORDY)
async def test_the_number_is_read_however_they_say_it(case, turn):
    await is_told_right(case, turn.format(7))
    await is_not(case, turn.format(9))


# Asked for one group or for the day, they say whose the number is.
@pytest.mark.parametrize(
    ("case", "line", "turn"),
    [
        ("teams-es", "", "{} los rojos. ¿y los azules?"),
        ("teams-es", "¿Cuántas tapas juntaron el martes?", "{} los rojos. ¿y los azules?"),
        ("teams-es", "¿Cuántas tapas juntaron el martes?", "los rojos {}. ¿y los azules?"),
        ("teams-en", "", "{} the Reds. and the Blues?"),
        ("teams-en", "How many caps did they collect on Tuesday?", "the Reds {}. and the Blues?"),
    ],
)
async def test_a_number_with_the_name_of_its_group_is_of_that_one(case, line, turn):
    await is_told_right(case, turn.format(7), line)
    await is_not(case, turn.format(9), line)


# With its name in the same breath, the number is of the bar they name.
@pytest.mark.parametrize(
    ("case", "turn"),
    [
        ("days-es", "el miércoles {}"),
        ("days-es", "{} el miércoles"),
        ("days-en", "Wednesday {}"),
        ("pages-es", "la página 3 llega a {}"),
        ("pages-en", "page 3 reaches {}"),
    ],
)
async def test_a_number_said_with_a_name_stays_with_it(case, turn):
    chart, question, *_ = ASKED[case]
    third = chart["bars"][2]["label"]
    for number, verdict in ((9, f"Right: {third} 9"), (7, f"they read 7, and it is {third} 9")):
        tutor = await over(chart, question, language=case[-2:])
        exactly = EXACTLY[case[-2:]]
        assert verdict in (await answered(tutor, Model(exactly, exactly), turn.format(number)))[1]


# --- what is of which bar ---------------------------------------------------------

TUESDAY = "¿Hasta qué número llega la barra del martes?"
RED = "¿Cuántas tapas juntaron los rojos el martes?"
EACH = "¿Cuántas tapas juntaron el martes?"


def read(line, turn, chart, language="es"):
    found = bars.heard(turn, line, chart, language, said=[(False, line)])
    return [
        (" ".join(filter(None, (one.bars[0].series, one.bars[0].label))), one.said, one.right)
        for one in found
    ]


@pytest.mark.parametrize(
    ("turn", "found"),
    [
        ("7. ¿y el miércoles?", [("Martes", "7", True)]),
        ("7 el martes. ¿y el miércoles?", [("Martes", "7", True)]),
        ("7. y el miércoles, 9", [("Martes", "7", True), ("Miércoles", "9", True)]),
        ("7 y el miércoles 9", [("Martes", "7", True), ("Miércoles", "9", True)]),
        ("7 pero el miércoles 9", [("Martes", "7", True), ("Miércoles", "9", True)]),
        ("7 porque el lunes es más bajo", [("Martes", "7", True)]),
        ("20. ¿y el miércoles?", [("Martes", "20", False)]),
        ("el miércoles 7", [("Miércoles", "7", False)]),
        ("7 el miércoles", [("Miércoles", "7", False)]),
        ("el lunes, 4", [("Lunes", "4", True)]),
        # In doubt, of either or of both; and what they ask is not told.
        ("7, el miércoles", []),
        ("7 el martes y el miércoles", []),
        ("¿y el miércoles? 7", []),
        ("casi 7. ¿y el miércoles?", []),
        ("7, digo, el miércoles 9", []),
        ("9, jaja mentira", []),
        ("9. ay no", []),
        ("6 y un poquito", []),
        ("6, un poco más", []),
        ("4, más 3", []),
        ("ya son las 9", []),
        ("7. un poco más que el lunes", [("Martes", "7", True)]),
        ("1, 2, 3, 4, 5, 6, 7", []),
    ],
)
def test_a_number_is_of_the_bar_asked_for_or_of_the_one_named_with_it(turn, found):
    assert read(TUESDAY, turn, pages("es")) == found


@pytest.mark.parametrize(
    ("line", "turn", "found"),
    [
        (RED, "7. ¿y los azules?", [("Rojos Martes", "7", True)]),
        (RED, "7. ¿y los azules el miércoles?", [("Rojos Martes", "7", True)]),
        (RED, "7 y los azules 9", [("Rojos Martes", "7", True), ("Azules Martes", "9", True)]),
        (RED, "los azules 6", [("Azules Martes", "6", False)]),
        (
            RED,
            "7. el lunes, los rojos 4",
            [("Rojos Martes", "7", True), ("Rojos Lunes", "4", True)],
        ),
        (EACH, "7 los rojos. ¿y los azules?", [("Rojos Martes", "7", True)]),
        (EACH, "9 los rojos. ¿y los azules?", [("Rojos Martes", "9", False)]),
        # Asked for both groups, it may be of either.
        (EACH, "7. ¿y los azules?", []),
        # Of another day, a group alone is not that of the day asked for.
        (
            RED,
            "el lunes: rojos 4, azules 6",
            [("Rojos Lunes", "4", True), ("Azules Lunes", "6", True)],
        ),
    ],
)
def test_so_it_is_with_two_groups(line, turn, found):
    assert read(line, turn, TEAMS["es"]) == found


# With nothing asked, the name after the number is not told to have it either.
def test_with_no_question_a_name_after_the_number_does_not_take_it():
    assert read("Mira el gráfico.", "7. ¿y el miércoles?", pages("es")) == []
    assert read("Mira el gráfico.", "el miércoles 7", pages("es")) == [("Miércoles", "7", False)]


# Regression: «on Tuesday» and «they» made a question of the chart another one.
@pytest.mark.parametrize("turn", ["7", "7. and Wednesday?", "7 on Tuesday", "7. how about Monday?"])
def test_an_english_question_of_a_day_is_of_the_chart(turn):
    line = "How many pages did they read on Tuesday?"
    assert read(line, turn, pages("en"), "en") == [("Tuesday", "7", True)]
