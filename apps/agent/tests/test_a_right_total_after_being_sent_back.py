"""Sent back to «¿cuántas filas hay y cuántas fichas en cada una?», the student counts again and
says the total: «4, 8, 12, son 12», for 3 rows of 4. It is right, and with no exercise open the
model was told nothing and said «Casi». Every number and problem here is invented."""

import pytest
from test_a_wrong_sum_is_not_approved import approved, at_hand
from test_backing import conversation
from test_checks import calls_in, spoken
from test_own_arithmetic import told_in, tutor_with
from test_tutor import ScriptedChecker, Session
from test_what_answers_the_exam import (
    ITS_OWN,
    OVER_ITS_OWN,
    THE_EXAMS,
    asked_over_the_chart,
    with_its_chart,
)

from aule_agent.tutor import OpenExercise

ROWS = {
    "es": ("Hay 3 filas con 4 fichas cada una. ¿Cuántas fichas hay en total?", "son 16"),
    "en": ("There are 3 rows with 4 counters each. How many counters are there?", "it's 16"),
}
BACK = {
    "es": "Casi. Mira otra vez: ¿cuántas filas hay y cuántas fichas en cada una?",
    "en": "Almost. Look again: how many rows are there, and how many counters in each one?",
}
RIGHT_AGAIN = {"es": "4, 8, 12, son 12", "en": "4, 8, 12, it's 12"}
RIGHT = [
    ("es", "4, 8, 12, son 12"),
    ("es", "4, 8, 12"),
    ("es", "cuatro, ocho, doce. son doce"),
    ("es", "3, 6, 9, 12, son 12"),
    ("es", "son 12"),
    ("es", "ah, son 12 fichas"),
    ("es", "3 filas y 4 fichas: 4, 8, 12, son 12"),
    ("es", "hay 3 filas y 4 fichas en cada una, son 12"),
    ("es", "son 3 filas de 4 fichas: 4, 8, 12. son 12"),
    ("es", "3 filas y 4 en cada una. 12 en total"),
    ("es", "4 fichas y 3 filas: 4, 8, 12, son 12"),
    ("en", "4, 8, 12, it's 12"),
    ("en", "it's 12"),
    ("en", "3 rows and 4 counters: 4, 8, 12, it's 12"),
    ("en", "there are 3 rows and 4 in each one, it's 12"),
]
# The two parts, which is what was asked, or a number that may be one of them.
NO_TOTAL = [
    ("es", "3 filas y 4 fichas"),
    ("es", "3 y 4"),
    ("es", "4 y 3"),
    ("es", "4"),
    ("es", "son 3"),
    ("es", "son 5"),
    ("es", "5 filas y 4 fichas"),
    ("es", "4, 8"),
    ("es", "son 16"),
    ("es", "4, 8, 12, 16, son 16"),
    ("es", "3 filas y 4 fichas, son 7"),
    ("es", "son 12 filas"),
    ("es", "no son 12"),
    ("es", "5 filas y 4 fichas: son 12"),
    # The other way round, and when it is not plain which is which.
    ("es", "4 filas y 3 fichas: 4, 8, 12, son 12"),
    ("es", "3 fichas y 4 filas, son 12"),
    ("es", "3 y 4, son 12"),
    ("en", "4 rows and 3 counters: 4, 8, 12, it's 12"),
    ("en", "3 rows and 4 counters"),
    ("en", "it's 16"),
    ("en", "12 rows"),
]


async def sent_back(language, words, *lines):
    lines = lines or (*ROWS[language], BACK[language])
    tutor = await tutor_with(*lines, language=language)
    return tutor, (await spoken(tutor, Session(), words))[0]


@pytest.mark.parametrize(("language", "words"), RIGHT)
async def test_the_right_total_is_told_right(language, words):
    tutor, turn_ctx = await sent_back(language, words)

    told = told_in(turn_ctx)
    assert "Right: 3 × 4 = 12." in told and "tell them now that it is right" in told
    assert "does not answer you" not in told and "Only the sum was checked" not in told
    assert tutor._turn.reported == ({"expression": "3 × 4", "said": "12", "right": True},)


@pytest.mark.parametrize(("language", "words"), NO_TOTAL)
async def test_what_may_answer_one_of_the_parts_is_told_nothing(language, words):
    tutor, turn_ctx = await sent_back(language, words)

    assert calls_in(turn_ctx) == [] and tutor._turn.verified.facts == ()


@pytest.mark.parametrize(
    ("language", "asks"),
    [
        ("es", "¿Cuántas filas hay y cuántas fichas tiene cada una?"),
        ("es", "No son 16. ¿Cuántas filas ves? ¿Y cuántas fichas hay en cada fila?"),
        ("es", "¿Cuántas fichas hay en cada fila y cuántas filas hay?"),
        ("es", "Hmm, te dio 16. ¿Cuántas filas son, y cuántas fichas por fila?"),
        ("en", "Not quite. How many rows are there, and how many in each row?"),
        ("en", "How many counters are in each row, and how many rows are there?"),
    ],
)
async def test_so_it_is_however_they_are_sent_back(language, asks):
    _, turn_ctx = await sent_back(language, RIGHT_AGAIN[language], *ROWS[language], asks)

    assert "Right: 3 × 4 = 12." in told_in(turn_ctx)


@pytest.mark.parametrize(
    ("language", "story", "asks", "words"),
    [
        # Nothing says that each row has 3 until the tutor asks it of each.
        (
            "es",
            "Hay 5 filas con 3 sillas, ¿cuántas hay?",
            "¿Cuántas filas hay y cuántas sillas tiene cada una?",
            "5 filas y 3 sillas: 3, 6, 9, 12, 15, son 15",
        ),
        (
            "en",
            "There are 5 rows with 3 chairs. How many chairs are there?",
            "How many rows are there, and how many chairs does each one have?",
            "5 rows and 3 chairs: 3, 6, 9, 12, 15, it's 15",
        ),
    ],
)
async def test_and_when_only_the_second_question_says_of_each(language, story, asks, words):
    _, turn_ctx = await sent_back(language, words, story, "18", asks)

    assert "Right: 5 × 3 = 15." in told_in(turn_ctx)


async def test_and_when_they_are_sent_back_twice():
    lines = (*ROWS["es"], BACK["es"], "no sé", "¿Cuántas filas hay y cuántas fichas en cada una?")
    _, turn_ctx = await sent_back("es", "4, 8, 12, son 12", *lines)

    assert "Right: 3 × 4 = 12." in told_in(turn_ctx)


@pytest.mark.parametrize(
    "asks",
    [
        # One of the parts alone, where 12 may be the answer and be wrong.
        "¿Cuántas fichas hay en cada fila?",
        "¿Cuántas filas hay?",
        # The groups may be others now, or it is another question.
        "Ahora ponemos otra fila. ¿Cuántas filas hay y cuántas fichas en cada una?",
        "Mira 5 filas. ¿Cuántas filas hay y cuántas fichas en cada una?",
        "Con 20 fichas, ¿cuántas filas hay y cuántas fichas en cada una?",
        "¿Cuántas cajas hay y cuántas fichas en cada una?",
        "¿Cuántas filas hay y cuántas fichas quitamos de cada una?",
        "¿Cuántas filas hay y cuántas fichas le pones a cada una ahora?",
        "¿Cuántos años tienes y cuántos hermanos tienes?",
        "¿Cuántas filas hay y cuántas fichas en cada una? ¿Te ayudo?",
    ],
)
async def test_after_any_other_question_it_is_left_to_the_model(asks):
    _, turn_ctx = await sent_back("es", "4, 8, 12, son 12", *ROWS["es"], asks)

    assert calls_in(turn_ctx) == []


@pytest.mark.parametrize("language", ["es", "en"])
async def test_with_the_exercise_open_the_platform_judges_it(language):
    checker = ScriptedChecker(exercise=OpenExercise(1, "3 × 4"))
    lines = (*ROWS[language], BACK[language])
    tutor = await tutor_with(*lines, checker=checker, language=language)
    await spoken(tutor, Session(), RIGHT_AGAIN[language])

    assert checker.calls == [("answer", "12")]


async def over_an_exam(where):
    tutor, _ = await asked_over_the_chart(where, ROWS["es"][0])
    lines = (("assistant", ROWS["es"][0]), ("user", ROWS["es"][1]), ("assistant", BACK["es"]))
    await tutor.update_chat_ctx(conversation(*lines))
    return tutor, (await spoken(tutor, Session(), "4, 8, 12, son 12"))[0]


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS.keys())
async def test_over_an_exam_its_own_questions_are_not_read_so(where):
    tutor, _ = await over_an_exam(with_its_chart(where))

    assert tutor._turn.verified.facts == () and tutor._turn.reported == ()


@pytest.mark.parametrize("where", OVER_ITS_OWN)
async def test_but_over_a_chart_of_the_tutors_own_the_right_total_is_told(where):
    tutor, turn_ctx = await over_an_exam(THE_EXAMS[where])

    assert told_in(turn_ctx).count("Right: 3 × 4 = 12.") == 1 and not tutor._review.reached


@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN.keys())
async def test_and_those_of_the_tutor_are(where):
    _, turn_ctx = await over_an_exam(where)

    assert "Right: 3 × 4 = 12." in told_in(turn_ctx)


@pytest.mark.parametrize(
    ("language", "replies"),
    [
        ("es", ("¡Muy bien, son 12!", "¡Tu cuenta está bien!", "¡Exacto!")),
        ("en", ("Yes, it's 12!", "Your count is right!", "Exactly!")),
    ],
)
def test_the_wrong_one_is_no_longer_at_hand(language, replies):
    """Praise after the right total is of the right total."""
    lines, right = (*ROWS[language], BACK[language]), RIGHT_AGAIN[language]

    assert at_hand(*lines, language=language)
    assert at_hand(*lines, right, language=language) == ()
    for reply in replies:
        assert not approved(reply, *lines, right, language=language)


@pytest.mark.parametrize(
    ("language", "again", "reply"),
    [("es", "son 16", "¡Muy bien, son 16!"), ("en", "it's 16", "Yes, it's 16!")],
)
def test_and_said_again_it_is(language, again, reply):
    assert approved(reply, *ROWS[language], BACK[language], again, language=language)
