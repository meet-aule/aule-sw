"""In English a question that comes after a colon is read as it is in a sentence of its
own, and as in Spanish, where its «¿» says where it begins: "Look at the table: how many
caps did the Sun Group collect on Thursday?". Every chart and turn here is invented."""

import pytest
from test_a_bar_told_whole import heard, with_the_chart
from test_backing import Model
from test_bars_after_a_story import turn_of

ASKED = {
    "es": "¿cuántas tapas juntó el Grupo Sol el jueves?",
    "en": "how many caps did the Sun Group collect on Thursday?",
}
LEADS = [
    ("Aquí está el gráfico:", "Here is the chart:"),
    ("Mira la tabla:", "Look at the table:"),
    ("Ahora dime:", "Now tell me:"),
    ("Listo, la siguiente:", "OK, next one:"),
    ("¡Muy bien! Otra:", "Great! Another one:"),
    ("Pregunta 3:", "Question 3:"),
]
# What comes before the colon changes the bars, or gives the answer.
A_STORY = [
    ("El Grupo Sol regaló 2:", "The Sun Group gave away 2:"),
    ("Imagina esto:", "Imagine this:"),
    ("Ahora tienen más:", "Now they have more:"),
    ("El Grupo Sol juntó 4:", "The Sun Group collected 4:"),
]


def each(of):
    return [(language, one) for pair in of for language, one in zip(ASKED, pair, strict=True)]


@pytest.mark.parametrize(("language", "lead"), each(LEADS))
def test_the_question_is_read_whatever_leads_to_it(language, lead):
    asked = f"{lead} {ASKED[language]}"

    assert heard("4", asked, language=language) == [("4", True, 1)]
    assert heard("6", asked, language=language) == [("6", False, 1)]


@pytest.mark.parametrize(("language", "lead"), each(A_STORY))
def test_what_comes_before_the_colon_still_counts(language, lead):
    for number in ("4", "6"):
        assert heard(number, f"{lead} {ASKED[language]}", language=language) == []


@pytest.mark.parametrize(
    "asked",
    [
        "Look at the chart: how many caps does the Sun Group need on Thursday?",
        "Look at the chart: how many caps did the Sun Group give away on Thursday?",
        "Look at the chart: how many more caps did the Sun Group collect on Thursday?",
    ],
)
def test_nor_is_another_amount_read(asked):
    for number in ("4", "6"):
        assert heard(number, asked, language="en") == []


@pytest.mark.parametrize("lead", ["Here is the chart:", "Look at the table:"])
async def test_the_model_reads_that_it_is_right(lead):
    tutor = await with_the_chart("en", f"{lead} {ASKED['en']}")
    _, checks = await turn_of(tutor, Model(*["Shall we go on?"] * 4), "Four.")

    assert len(checks) == 1 and "Right: " in checks[0] and "4" in checks[0]
