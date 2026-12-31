"""The bar asked for right after another one is read: once the tutor says again what the
student gave («se ve que juntó siete»), and asked with no noun, "how many did they get?".
Every chart and turn here is invented."""

import pytest
from test_a_bar_told_whole import heard, with_the_chart
from test_backing import Model
from test_bars_after_a_story import after, turn_of

SEA = {
    "es": "¿Cuántas tapas juntó el Grupo Mar el jueves?",
    "en": "How many caps did the Sea Group collect on Thursday?",
}
NEXT = {
    "es": "Ahora dime: ¿cuántas tapas juntó el Grupo Sol el jueves?",
    "en": "Now tell me: how many caps did the Sun Group collect on Thursday?",
}
SAID_AGAIN = {
    "es": [
        "¡Exacto! En el gráfico se ve que juntó siete.",
        "¡Exacto! Juntó siete.",
        "Sí, son siete tapas.",
        "¡Muy bien! Marca 7.",
    ],
    "en": [
        "Exactly! The chart shows that it collected seven.",
        "Yes, they collected 7 caps.",
        "That's right, it is seven.",
    ],
}
# The number is another one, or something happened to the bars.
A_STORY = {
    "es": [
        "¡Exacto! Luego le quitaron siete.",
        "¡Exacto! Juntó siete más.",
        "¡Exacto! También juntó siete en la tarde.",
        "¡Exacto! Se ve que juntó dos.",
        "¡Exacto! Pero ahora junta siete.",
        "¡Exacto! Regaló siete tapas.",
        "¡Exacto! Vendió siete.",
        "¡Exacto! Son siete en la caja.",
    ],
    "en": [
        "Exactly! Then they lost seven.",
        "Exactly! It collected seven more.",
        "Exactly! The chart shows that it collected two.",
    ],
}
NO_NOUN = [
    "How many did the Sun group get on Thursday?",
    "How many did the Sun Group collect on Thursday?",
    "How many does the Sun Group have on Thursday?",
]


def each(of):
    return [(language, one) for language in of for one in of[language]]


def read(language, again, turn):
    lines = (SEA[language], {"es": ">siete", "en": ">seven"}[language])
    return heard(turn, *lines, f"{again} {NEXT[language]}", language=language)


@pytest.mark.parametrize(("language", "again"), each(SAID_AGAIN))
def test_the_next_bar_is_read_after_the_one_before_is_said_again(language, again):
    four, six = {"es": ("cuatro", "seis"), "en": ("four", "six")}[language]

    assert read(language, again, four) == [("4", True, 1)]
    assert read(language, again, six) == [("6", False, 1)]


@pytest.mark.parametrize(("language", "again"), each(A_STORY))
def test_a_story_is_not_read_from_the_chart(language, again):
    for turn in ("4", "7"):
        assert read(language, again, turn) == []


@pytest.mark.parametrize("asked", NO_NOUN)
def test_a_question_with_no_noun_asks_for_the_bar(asked):
    assert heard("Four", asked, language="en") == [("4", True, 1)]
    assert heard("Six", asked, language="en") == [("6", False, 1)]


@pytest.mark.parametrize(
    "asked",
    [
        "How many did the Sun Group give away on Thursday?",
        "How many does the Sun Group need on Thursday?",
        "How many more did the Sun Group get on Thursday?",
        "How many did the Sun Group lose on Thursday?",
        "How many days did the Sun Group win?",
    ],
)
def test_nor_one_that_asks_for_another_amount(asked):
    assert heard("Four", asked, language="en") == heard("Six", asked, language="en") == []


@pytest.mark.parametrize(
    ("language", "lines", "turn"),
    [
        ("es", (SEA["es"], ">siete", f"{SAID_AGAIN['es'][0]} {NEXT['es']}"), "cuatro"),
        ("en", (NO_NOUN[0],), "Four"),
    ],
)
async def test_the_model_reads_that_it_is_right(language, lines, turn):
    tutor = await with_the_chart(language)
    await after(tutor, *lines)
    _, checks = await turn_of(tutor, Model(*["¿Seguimos?"] * 4), turn)

    assert len(checks) == 1 and "Right: " in checks[0] and "4" in checks[0]
