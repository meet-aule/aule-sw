"""«32 y algo», asked for 24 + 8, is no 32, and it was told right. With its unit
or a remark the number is the answer all the same. Every turn here is invented."""

import pytest
from test_a_number_after_that_bar import EXACTLY, answered
from test_a_total_from_monday_to_friday import OVER_AGAIN
from test_backing import Model
from test_own_arithmetic import tutor_with
from test_tutor import ScriptedChecker

from aule_agent.platform import OpenExercise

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
    ],
}
STILL_IT = {
    "es": ["32", "32 y ya", "32 y listo", "32, creo que no", "creo que 32", "son 32"],
    "en": ["32", "32 and that's it", "32 and done", "I think 32", "it's 32"],
}
# With nothing open these were read too, and with an exercise open the model passes them.
WITH_MORE = {"es": ["32 latas", "32 jaja"], "en": ["32 cans", "32 haha"]}
# The platform reads these as the number they are, and says that they are wrong.
READ_WHOLE = {
    "32 y medio",
    "32,5",
    "32/2",
    "32 por ciento",
    "32 and a half",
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
