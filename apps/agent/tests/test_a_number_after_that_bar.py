"""The turn after a bar they misread, when the tutor asks what number «that bar»
reaches: the number they answer with is read against it, however they say it.
Every chart and turn here is invented."""

import pytest
from test_a_misread_bar_is_not_granted import (
    AT_LENGTH,
    GOES_ON,
    THEIRS,
    TOGETHER,
    TOLD,
    WORDS,
    over,
    pages,
)
from test_backing import Model, words
from test_bars_after_a_story import after
from test_checks import asked, calls_in
from test_tutor import Session

from aule_agent import bars, granted
from aule_agent.replies import REPLIES

THAT_BAR = REPLIES["look_at_that_bar"]
GAVE_IN = {"es": "¡Tienes razón! Me equivoqué.", "en": "You're right! My mistake."}
EXACTLY = {"es": "¡Exacto! ¿Seguimos?", "en": "Exactly! Shall we go on?"}
CHARTS = {
    "days-es": (pages("es"), TOLD["es"], THEIRS["es"]),
    "days-en": (pages("en"), TOLD["en"], THEIRS["en"]),
    "pages-es": (WORDS["es"], "El 9 es de la página 3.", "No, el 9 es de la página 2."),
    "pages-en": (WORDS["en"], "The 9 is page 3.", "No, the 9 is page 2."),
}
SAID = {
    "es": [
        "{}",
        "ah, {}",
        "ah {}",
        "llega al {} jaja",
        "¿{}?",
        "{}. oye y los caracoles duermen?",
        "{} oye y los caracoles duermen",
    ],
    "en": [
        "{}",
        "oh, {}",
        "oh {}",
        "it reaches {} haha",
        "{}?",
        "{}. hey, do snails sleep?",
        "{} hey do snails sleep",
    ],
}
TURNS = [(case, turn) for case in CHARTS for turn in SAID[case[-2:]]]


async def misread(case, *replies):
    """A tutor whose student has just misread the second bar, and what it said."""
    chart, told, theirs = CHARTS[case]
    tutor = await over(chart, told, language=case[-2:])
    said = words(await asked(tutor, Session(), Model(*replies), theirs))
    await after(tutor, f">{theirs}", said)
    return tutor, said


async def answered(tutor, model, turn):
    """What is said to a turn, and what the model read of it before its reply."""
    before = len(calls_in(tutor.chat_ctx))
    said = words(await asked(tutor, Session(), model, turn))
    return said, " ".join(item.output for item in calls_in(tutor.chat_ctx)[before + 1 :: 2])


# Regression: the fixed line does not name the bar, so «7» was not told to be
# right, nor was «9» again told apart from it.
@pytest.mark.parametrize(("case", "turn"), TURNS)
async def test_after_the_fixed_line_the_right_number_is_confirmed(case, turn):
    language = case[-2:]
    tutor, line = await misread(case, GAVE_IN[language], GAVE_IN[language])
    assert line == THAT_BAR[language]
    model = Model(EXACTLY[language])

    said, check = await answered(tutor, model, turn.format(7))

    second = CHARTS[case][0]["bars"][1]["label"]
    assert said == EXACTLY[language] and len(model.asked) == 1
    assert f"Right: {second} 7" in check and "Wrong" not in check


@pytest.mark.parametrize(("case", "turn"), TURNS)
async def test_after_the_fixed_line_the_same_number_is_not(case, turn):
    language = case[-2:]
    tutor, _ = await misread(case, GAVE_IN[language], GAVE_IN[language])
    model = Model(EXACTLY[language], TOGETHER[language])

    said, check = await answered(tutor, model, turn.format(9))

    second = CHARTS[case][0]["bars"][1]["label"]
    assert said == TOGETHER[language] and len(model.asked) == 2
    assert f"they read 9, and it is {second} 7" in check and "Right" not in check


# So it is when the model itself asks for that bar, by its name or not.
@pytest.mark.parametrize("turn", ["ah, {}", "llega al {} jaja", "{}. oye y los caracoles duermen?"])
@pytest.mark.parametrize(
    "line", [TOGETHER["es"], "Miremos esa barra con calma: ¿a qué número llega?"]
)
async def test_so_it_is_after_the_models_own_question(line, turn):
    tutor, said = await misread("days-es", line)
    assert said == line

    assert "Right: Martes 7" in (await answered(tutor, Model(EXACTLY["es"]), turn.format(7)))[1]

    tutor, _ = await misread("days-es", line)
    model = Model(EXACTLY["es"], TOGETHER["es"])
    said, check = await answered(tutor, model, turn.format(9))
    assert "they read 9, and it is Martes 7" in check and said == TOGETHER["es"]


@pytest.mark.parametrize("language", ["es", "en"])
async def test_granted_twice_the_line_is_said_again_and_the_next_number_is_read(language):
    case = f"days-{language}"
    tutor, _ = await misread(case, GAVE_IN[language], GAVE_IN[language])
    exactly = EXACTLY[language].partition("!")[0] + "!"

    said, _ = await answered(tutor, Model(exactly, exactly), "9")
    assert said == THAT_BAR[language]
    await after(tutor, ">9", said)

    said, check = await answered(tutor, Model(EXACTLY[language]), "7")
    assert said == EXACTLY[language] and "Right: " in check


@pytest.mark.parametrize("language", ["es", "en"])
async def test_only_their_next_turn_is_read_so(language):
    tutor, line = await misread(f"days-{language}", GAVE_IN[language], GAVE_IN[language])
    unsure = {"es": "no sé", "en": "I don't know"}[language]
    said, check = await answered(tutor, Model(line), unsure)
    assert (said, check) == (line, "")
    await after(tutor, f">{unsure}", said)

    assert (await answered(tutor, Model(GOES_ON[language]), "9"))[1] == ""


@pytest.mark.parametrize(
    ("language", "turn"),
    [
        ("es", "¿y la del lunes, 9?"),
        ("es", "el lunes, 9"),
        ("en", "Monday is 9"),
    ],
)
async def test_with_the_name_of_another_bar_it_is_not_read_of_that_one(language, turn):
    tutor, _ = await misread(f"days-{language}", GAVE_IN[language], GAVE_IN[language])

    check = (await answered(tutor, Model(GOES_ON[language], GOES_ON[language]), turn))[1]

    assert pages(language)["bars"][1]["label"] not in check


@pytest.mark.parametrize("case", AT_LENGTH)
async def test_after_two_misread_bars_a_number_alone_is_of_neither(case):
    language = case[-2:]
    chart, told, theirs, *_ = AT_LENGTH[case]
    tutor = await over(chart, told, language=language)
    said = words(
        await asked(tutor, Session(), Model(GAVE_IN[language], THAT_BAR[language]), theirs)
    )
    assert said == THAT_BAR[language]
    await after(tutor, f">{theirs}", said)

    assert await answered(tutor, Model(GOES_ON[language]), "7") == (GOES_ON[language], "")


# --- how they say it --------------------------------------------------------------


def read(turn, line=THAT_BAR["es"], *, case="days-es"):
    """What is read of the turn after the tutor's ``line``, which follows the misreading
    of the second bar: the bars by name, the number and whether it is right."""
    drawn, told, theirs = CHARTS[case]
    language = case[-2:]
    said = [(False, told), (True, theirs)]
    before = granted.misread(
        theirs, bars.heard(theirs, told, drawn, language, said=said[:1]), drawn, language, told
    )
    assert before is not None
    that = bars.asks_again(line, before.whose, drawn, language)
    said.append((False, line))
    found = bars.heard(turn, line, drawn, language, earlier=told, said=said, that=that)
    return [(one.bars[0].label, one.said, one.right) for one in found]


RIGHT, WRONG = [("Martes", "7", True)], [("Martes", "9", False)]


@pytest.mark.parametrize(
    ("turn", "found"),
    [
        ("siete", RIGHT),
        ("7!!", RIGHT),
        ("mmm siete creo", RIGHT),
        ("a ver... 7", RIGHT),
        ("esa barra llega a 7", RIGHT),
        ("la del martes es 7 jaja", RIGHT),
        ("7, ¿no?", RIGHT),
        ("7 profe, ya terminé", RIGHT),
        ("7. tengo 3 gatos", RIGHT),
        ("9 no?", WRONG),
        ("no, 9", WRONG),
        ("9! 9!", WRONG),
        ("ya te dije que 9", WRONG),
        ("otra vez 9", WRONG),
        ("9 porque la barra llega hasta ahí", WRONG),
        ("20", [("Martes", "20", False)]),
        # Told in doubt, taken back, denied, or of something else.
        ("7 y 9", []),
        ("entre 7 y 8", []),
        ("7, o 8", []),
        ("casi 7", []),
        ("7 y medio", []),
        ("9, no, 7", []),
        ("9, no, espera", []),
        ("9... digo, 7", []),
        ("no llega a 9", []),
        ("si leyera 2 más, 9", []),
        ("a las 7", []),
        ("tengo 7 años", []),
        ("4+7+9", []),
        ("no sé", []),
        # Of the bar they name; and a question about another opens the next one.
        ("el lunes, 4", [("Lunes", "4", True)]),
        ("9 es del miércoles", [("Miércoles", "9", True)]),
        ("la otra 9", []),
        ("9. ¿y el miércoles?", WRONG),
    ],
)
def test_the_number_they_answer_with(turn, found):
    assert read(turn) == found


@pytest.mark.parametrize(
    ("turn", "found"),
    [
        ("ah, 9", [("Página 2", "9", False)]),
        ("la 2 llega al 7 jaja", [("Página 2", "7", True)]),
        ("la 3 es 9", [("Página 3", "9", True)]),
        # Which bar, and no number.
        ("la 2", []),
    ],
)
def test_so_it_is_with_bars_named_by_a_number(turn, found):
    assert read(turn, case="pages-es") == found


@pytest.mark.parametrize(
    ("line", "found"),
    [
        ("Miremos juntos la barra del martes. ¿Hasta qué número llega?", RIGHT),
        ("Esa barra no llega a 9. ¿Hasta qué número llega?", RIGHT),
        ("Mira la barra del martes con cuidado. ¿Hasta dónde llega?", RIGHT),
        # Another bar, another question, or bars that are not those up.
        ("¿Seguimos?", []),
        ("Miremos esa barra. ¿Cuánto suman todas?", []),
        ("Mira la barra del lunes. ¿Hasta qué número llega?", [("Lunes", "7", False)]),
        ("El 9 es del miércoles. Miremos esa barra: ¿hasta qué número llega?", []),
        ("Imagina que esa barra sube 2. ¿Hasta qué número llega?", []),
        ("Le quitaron 2. ¿Hasta qué número llega esa barra?", []),
    ],
)
def test_only_after_the_question_of_that_bar(line, found):
    assert read("ah, 7", line) == found


def test_a_chart_drawn_since_with_another_value_is_not_that_bar():
    drawn = pages("es")
    (that,) = (bar for bar in bars.of(drawn) if bar.label == "Martes")
    changed = {**drawn, "bars": [{**bar, "value": bar["value"] + 1} for bar in drawn["bars"]]}

    assert bars.asks_again(THAT_BAR["es"], (that,), drawn, "es") == that
    assert bars.asks_again(THAT_BAR["es"], (that,), changed, "es") is None
