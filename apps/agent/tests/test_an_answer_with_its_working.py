"""«8 y 8 y 8, 24 fichas. es 3 x 8» is the answer 24, and it is not asked again.

Asked how many there are and which multiplication it is, a student tells the working, the
result and the exercise. The platform finds no answer in all of that, and they were asked to
say it again. Code sends it the one result they give, right or wrong, and the platform is
still the judge. Every number and name here is invented.
"""

import pytest
from test_checks import spoken, the_tutor_said
from test_platform import SESSION, Recorder
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, tool

from aule_agent import claims
from aule_agent.platform import OpenExercise, Platform
from aule_agent.tutor import TurnCheck, Tutor

ROWS = {
    "es": "En la pantalla hay 3 filas con 8 fichas cada una. ¿Cuántas fichas hay en total, y cuál "
    "es la multiplicación?",
    "en": "There are 3 rows with 8 counters each on the screen. How many counters are there in "
    "all, and what is the multiplication?",
}
EXERCISE = OpenExercise(7, "3 × 8")

GIVEN = [
    # The group said over, and counted up.
    ("es", "8 y 8 y 8, 24 fichas. es 3 x 8", "24"),
    ("es", "8, 16, 24. son 24 fichas. es 3 x 8", "24"),
    ("es", "8, 16, 24. es 3 x 8", "24"),
    ("es", "ocho y ocho y ocho, veinticuatro fichas. es tres por ocho", "24"),
    ("es", "8 + 8 + 8 = 24. es 3 x 8", "24"),
    ("es", "8 + 8 = 16, 16 + 8 = 24. es 3 x 8", "24"),
    ("es", "3 filas de 8, 24 fichas. es 3 x 8", "24"),
    ("es", "conté de 8 en 8: 8, 16, 24. entonces son 24. es 3 x 8, ¿está bien?", "24"),
    # Its numbers in the other order.
    ("es", "24 fichas y es 8 x 3", "24"),
    ("es", "24 fichas y la multiplicación es 8 por 3", "24"),
    ("en", "8 and 8 and 8, 24 counters. it's 3 x 8", "24"),
    ("en", "8, 16, 24. there are 24 counters. it's 3 times 8", "24"),
    ("en", "24 counters, 8 x 3, right?", "24"),
    # Wrong, it is their answer too.
    ("es", "8, 16, 24, 32. son 32, es 3 x 8", "32"),
    ("es", "8 y 8 y 8, 25 fichas. es 3 x 8", "25"),
    ("es", "8 + 8 + 8 = 25. es 3 x 8", "25"),
    ("en", "8, 16, 24, 32. there are 32. it's 3 x 8", "32"),
]
# What the tutor does as it did: no answer is sent for them.
IN_DOUBT = [
    # Two results, or a count that ends in another number than theirs.
    ("es", "son 24 o 25, es 3 x 8"),
    ("es", "24, no, 25. es 3 x 8"),
    ("es", "8 y 8 y 8, 24 fichas. es 3 x 8. ah no, 25"),
    ("es", "8 y 8 y 8, 24 fichas. es 3 x 8 = 25"),
    ("es", "8, 16, 24. son 25 fichas. es 3 x 8"),
    ("es", "8, 16, 24. son 32 fichas. es 3 x 8"),
    # A count or a sum that may be half done.
    ("es", "8, 16. es 3 x 8"),
    ("es", "8 + 8 = 16. es 3 x 8"),
    ("es", "8, 16, 24, 32. es 3 x 8"),
    # Another sum, or numbers that are no working of this one.
    ("es", "8 y 8 y 8, 24 fichas. es 4 x 6"),
    ("es", "24 fichas. es 4 x 6"),
    ("es", "24, es 3 x 9"),
    ("es", "8 y 8 y 8, 24 fichas. es 3 x 8 y 5 x 2"),
    ("es", "5 y 5, 24 fichas. es 3 x 8"),
    # Asked, denied, supposed, near it, or of something else.
    ("es", "¿son 24? 8 y 8 y 8, es 3 x 8"),
    ("es", "8 y 8 y 8, no son 24, es 3 x 8"),
    ("es", "si fueran 24 sería 8 x 3"),
    ("es", "dijiste que son 24, es 8 x 3"),
    ("es", "casi 24, es 8 x 3"),
    ("es", "24 y algo, es 8 x 3"),
    ("es", "24 y 8 más, es 8 x 3"),
    ("es", "24 y medio, es 8 x 3"),
    ("es", "mi hermano tiene 24, es 8 x 3"),
    ("es", "tengo 24 años y es 8 x 3"),
    ("en", "8 and 8 and 8, it isn't 24, it's 3 x 8"),
    ("en", "almost 24, 8 x 3"),
    ("en", "24 or 25, 8 x 3"),
    ("en", "8, 16, 24. there are 25 counters. it's 3 x 8"),
]


async def asked_for_the_rows(language, checker):
    tutor = Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 4), checker=checker)
    await the_tutor_said(tutor, ROWS[language])
    return tutor


def sent_by(checker):
    return [said for kind, said, *_ in checker.calls if kind == "answer"]


@pytest.mark.parametrize(("language", "words", "result"), GIVEN)
async def test_the_result_alone_goes_to_the_platform(language, words, result):
    checker = ScriptedChecker(judged="What the platform says.", exercise=EXERCISE)
    tutor = await asked_for_the_rows(language, checker)

    await spoken(tutor, Session(), words)

    assert sent_by(checker) == [result]
    assert tutor.turn_check == TurnCheck("answer", 7, "What the platform says.", ("code",))
    # The model's own check gets that answer back: nothing is asked twice.
    assert await tool(tutor, "check_answer")({"said": words}) == "What the platform says."
    assert sent_by(checker) == [result]


@pytest.mark.parametrize(("language", "words"), IN_DOUBT)
async def test_in_doubt_nothing_is_sent(language, words):
    checker = ScriptedChecker(judged="What the platform says.", exercise=EXERCISE)
    tutor = await asked_for_the_rows(language, checker)

    await spoken(tutor, Session(), words)

    assert sent_by(checker) == []
    # The same tutor does send an answer: it is these words that are in doubt.
    await spoken(tutor, Session(), "24")
    assert sent_by(checker) == ["24"]


@pytest.mark.parametrize("words", ["24 fichas", "8 y 8 y 8, 24 fichas. es 3 x 8"])
async def test_said_right_with_its_working_the_exercise_is_closed_as_with_the_number_alone(words):
    send = Recorder(
        {"exercise": 7, "say": "Ask it and wait."},
        {"verdict": "correct", "closed": True, "say": "Correct."},
    )
    platform = Platform(SESSION, send)
    marks = []

    async def right(message):
        marks.append(message)

    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 4), checker=platform, right=right)
    await tool(tutor, "pose_exercise")({"expression": "3 × 8"})
    await the_tutor_said(tutor, ROWS["es"])

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert platform.exercise is None and len(marks) == 1
    assert "Correct." in turn_ctx.items[-1].output


@pytest.mark.parametrize("order", ["3 × 8", "8 × 3"])
async def test_an_exercise_posed_after_their_answer_is_judged_by_that_result(order):
    # Asked aloud, it is posed only in the reply to what they answered.
    checker = ScriptedChecker(posed="Ask it.", judged="Not yet. Give one hint.")
    tutor = await asked_for_the_rows("es", checker)
    await spoken(tutor, Session(), "8, 16, 24, 32. son 32, es 3 x 8")
    assert sent_by(checker) == []

    told = await tool(tutor, "pose_exercise")({"expression": order})

    assert told == "Ask it. Their answer in this turn, checked: Not yet. Give one hint."
    assert sent_by(checker) == ["32"]


async def test_a_problem_of_their_own_is_verified_with_its_steps_as_before():
    brought = OpenExercise(7, "3 × 8", brought=True)
    checker = ScriptedChecker(judged="Correct.", exercise=brought)
    tutor = await asked_for_the_rows("es", checker)

    turn_ctx, _ = await spoken(tutor, Session(), "8 y 8 y 8, 24 fichas. es 3 x 8")

    assert turn_ctx.items[-1].output.startswith("Verified in code, exactly.")


@pytest.mark.parametrize(
    ("words", "expression", "result"),
    [
        ("39, es 15 + 24", "24 + 15", "39"),
        ("son 17. 32 menos 15", "32 − 15", "17"),
        # 15 − 32 is another one, and parts of a sum are no count.
        ("17, es 15 - 32", "32 − 15", None),
        ("20 y 10, 30, 4 y 5, 9, 39. es 24 + 15", "24 + 15", None),
        ("24. es 2x + 3", "2x + 3 = 11", None),
        ("24.000, es 8 x 3", "3 × 8", None),
    ],
)
def test_the_exercise_may_be_another_operation(words, expression, result):
    assert claims.result_beside_its_working(words, expression, "", "es") == result
