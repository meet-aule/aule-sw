"""«32 y algo», asked for 24 + 8, is no 32, and it was told right. With its unit
or a remark the number is the answer all the same. Every turn here is invented."""

import pytest
from test_a_number_after_that_bar import EXACTLY, answered
from test_a_total_from_monday_to_friday import OVER_AGAIN
from test_backing import Model
from test_checks import spoken
from test_own_arithmetic import tutor_with
from test_tutor import ScriptedChecker, Session, tool

from aule_agent.answers import not_exactly, to_check
from aule_agent.platform import OpenExercise
from aule_agent.tutor import UNCHECKED

ASKED = {"es": "¿Cuánto es 24 más 8?", "en": "What is 24 plus 8?"}
# The number is another one, or none in particular.
ANOTHER = {
    "es": [
        "32 y medio",
        "32 y algo",
        "32 y pico",
        "32 y un poco",
        "32 y un poquito más",
        "32 y tantos",
        "32 con 5",
        "32 coma 5",
        "32 punto 5",
        "32,5",
        "32 mil",
        "32 y 4 más",
        "32 más 4",
        "32/2",
        "32 entre 2",
        "32 por ciento",
        "32 y un cuarto",
        "32 y sobra 1",
        "32 con resto 1",
        "32 negativo",
        "32 o 33",
        "casi 32",
        "más de 32",
        "menos de 32",
        "treinta y dos y algo",
        "treinta y dos y pico",
        "32 o así",
        # A pause changes nothing.
        "32, y algo",
        "32... y pico",
        "32, y un poquito más",
        "32, y medio",
        "32, y 4 más",
        "32, o 33",
        "32, más o menos",
    ],
    "en": [
        "32 and a half",
        "32 and a bit",
        "32 and something",
        "32 something",
        "32 or so",
        "32 point 5",
        "32 thousand",
        "32 and 4 more",
        "32 plus 4",
        "32/2",
        "32 over 2",
        "32 percent",
        "32 and a quarter",
        "32 remainder 1",
        "32 or 33",
        "almost 32",
        "more than 32",
        "less than 32",
        "32, and a bit",
        "32, and a half",
        "32, or so",
    ],
}
STILL_IT = {
    "es": [
        "32",
        "32 y ya",
        "32 y listo",
        "32, creo que no",
        "creo que 32",
        "son 32",
        "32, y ya",
        "32, creo",
        "32, ¿no?",
        "32, y ahora qué sigue",
    ],
    "en": [
        "32",
        "32 and that's it",
        "32 and done",
        "I think 32",
        "it's 32",
        "32, and that's it",
        "32, I think",
        "32, right?",
        "32, and now what",
    ],
}
# With nothing open these were read too, and with an exercise open the model passes them.
WITH_MORE = {"es": ["32 latas", "32 jaja"], "en": ["32 cans", "32 haha"]}
# The platform reads these as the number they are, which is not the answer.
READ_WHOLE = {
    "32 y medio",
    "32,5",
    "32/2",
    "32 and a half",
    "32 over 2",
}


def each(*of):
    return [(language, turn) for one in of for language in one for turn in one[language]]


async def heard(turn, language, checker=None):
    """What is said to an answer, and the number of replies the model was asked."""
    tutor = await tutor_with(ASKED[language], checker=checker, language=language)
    model = Model(OVER_AGAIN[language], EXACTLY[language])
    said, check = await answered(tutor, model, turn)
    return said, check, len(model.asked)


# With no exercise registered, code works out the question itself.
@pytest.mark.parametrize(("language", "turn"), each(ANOTHER))
async def test_another_number_is_not_told_right(language, turn):
    said, check, times = await heard(turn, language)

    assert (said, times) == (OVER_AGAIN[language], 1) and "Right" not in check


@pytest.mark.parametrize(("language", "turn"), each(STILL_IT, WITH_MORE))
async def test_the_number_with_a_remark_is(language, turn):
    said, check, times = await heard(turn, language)

    assert (said, times) == (EXACTLY[language], 2) and "Right: 24 + 8 = 32." in check


# With one open, the platform judges what is sent to it: 32 is all it reads of
# «32 y algo», so it is not sent.
@pytest.mark.parametrize(("language", "turn"), each(ANOTHER))
async def test_another_number_is_not_sent_as_the_answer(language, turn):
    checker = ScriptedChecker(judged="Correct.", exercise=OpenExercise(7, "24 + 8"), right=True)
    await heard(turn, language, checker)

    assert [said for _, said in checker.calls] == ([turn] if turn in READ_WHOLE else [])


@pytest.mark.parametrize(("language", "turn"), each(STILL_IT))
async def test_the_number_with_a_remark_is_sent(language, turn):
    checker = ScriptedChecker(judged="Correct.", exercise=OpenExercise(7, "24 + 8"), right=True)
    said, _, _ = await heard(turn, language, checker)

    assert [name for name, _ in checker.calls] == ["answer"] and said == EXACTLY[language]


# «6 y medio» to a step of the exercise open went by its 6 alone.
@pytest.mark.parametrize("turn", ["6 y medio", "6 y algo", "casi 6"])
async def test_a_step_is_not_told_right_by_part_of_its_number(turn):
    checker = ScriptedChecker(judged="Not yet.", exercise=OpenExercise(7, "25 + 3 x 2"))
    tutor = await tutor_with("¿Cuánto es 3 por 2?", checker=checker)
    _, check = await answered(tutor, Model(OVER_AGAIN["es"], EXACTLY["es"]), turn)

    assert "Right" not in check


# The model may pass the number alone.
@pytest.mark.parametrize(
    ("turn", "exercise"),
    [
        ("32 y algo", None),
        ("32 y medio", None),
        ("casi 32", None),
        ("32 y algo", OpenExercise(7, "24 + 8")),
        ("casi 32", OpenExercise(7, "24 + 8")),
    ],
)
async def test_the_model_gets_no_verdict_of_part_of_what_they_said(turn, exercise):
    judged = "Correct." if exercise else None
    checker = ScriptedChecker(judged=judged, exercise=exercise, right=True)
    tutor = await tutor_with(ASKED["es"], checker=checker)
    await spoken(tutor, Session(), turn)

    assert await tool(tutor, "check_answer")({"said": "32"}) == UNCHECKED
    assert exercise is None or ("answer", "32") not in checker.calls


@pytest.mark.parametrize(
    ("turn", "language", "loose"),
    [
        ("24 más 8 es 32 y 4 más son 36", "es", set()),
        ("24 más 8 es 32, y 4 más son 36", "es", set()),
        ("32, y algo no entiendo", "es", set()),
        ("32, y el martes 20", "es", set()),
        ("32. ¿Y algo más?", "es", set()),
        ("casi me equivoco, 32", "es", set()),
        ("ya casi... 32", "es", set()),
        ("8 más de 24 son 32", "es", set()),
        ("40 menos 8 son 32", "es", set()),
        ("me quedan 32 y sobran 0", "es", set()),
        ("32, o sea treinta y dos", "es", set()),
        ("como 32", "es", set()),
        ("32 latas y algo", "es", {32}),
        ("casi son 32 latas", "es", {32}),
        ("1 200 y pico", "es", {1200}),
        ("almost there, 32", "en", set()),
        ("it's about 32 cans", "en", {32}),
        ("32 cans or so", "en", {32}),
    ],
)
def test_only_the_number_that_is_not_quite_said_is_left(turn, language, loose):
    assert not_exactly(turn, language) == loose


# «32 por ciento» is 32 to the judge: right only of a question about percents.
@pytest.mark.parametrize("turn", ["35%", "35 por ciento"])
def test_a_percent_answers_a_question_about_percents(turn):
    asked = "¿Qué porcentaje de los 20 es 7?"

    assert to_check(turn, "7 / 20 * 100", "es", asked).kind == "answer"
    assert to_check(turn, "30 + 5", "es", "¿Cuánto es 30 más 5?").kind == "left"
