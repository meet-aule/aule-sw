"""In a session over an exam the tutor tells problems of its own too, and the note of what
code verified in them is the one of any other session: a step is told as a step. It was told
as if it answered (``Tutor._facts_told``). The exam's own question keeps its note. Every
question, price and number here is invented."""

import pytest
from test_a_step_is_not_the_answer import (
    IT_ANSWERS,
    MAY_BE_A_STEP,
    NEXT_ONE,
    ONLY_THE_SUM,
    RULER,
    RULER_IN_ENGLISH,
    SHOP,
    SHOP_IN_ENGLISH,
    SUM,
    VERIFIED,
    in_the_exam,
    not_checked,
)
from test_checks import calls_in, spoken, the_tutor_said
from test_review import reviewing
from test_tutor import ScriptedChecker, Session

from aule_agent.tutor import OpenExercise

STICKERS = "Ana tiene 8 figuritas y Beto tiene 6. ¿Cuántas figuritas tienen en total?"
WELL_DONE = {
    "es": ("15,65", "¡Muy bien, es correcto! Ahora uno parecido."),
    "en": ("15.65", "Well done, that is right! Now one like it."),
}
SESSIONS = pytest.mark.parametrize(
    "questions", [(RULER,), (RULER, NEXT_ONE)], ids=["the last one answered", "another to come"]
)


async def of_its_own(line, said, questions, language="es"):
    """What the model reads of ``said`` once the exam's first question is answered and the
    tutor tells ``line``, a problem of its own, and the marks of it on the screen."""
    answer, goes_on = WELL_DONE[language]
    return await in_the_exam(
        ("", answer), (f"{goes_on} {line}", said), questions=questions, language=language
    )


@SESSIONS
@pytest.mark.parametrize(
    ("line", "said", "note"),
    [
        (SHOP, "3 más 1 son 4", f"Right: 3 + 1 = 4. {ONLY_THE_SUM}"),
        (SHOP, "3 más 1 son 4, entonces 4,40", f"Right: 3 + 1 = 4. {ONLY_THE_SUM}{{4,40}}"),
        (SHOP, "3,80 más 1,60 es 5,40", f"Right: 3,80 + 1,60 = 5,40. {ONLY_THE_SUM}"),
        (SUM, "20 más 10 son 30", f"Right: 20 + 10 = 30. {ONLY_THE_SUM}"),
    ],
)
async def test_a_step_of_it_is_told_as_a_step(questions, line, said, note):
    told, marks = await of_its_own(line, said, questions)

    assert told == f"{VERIFIED} {note.replace('{4,40}', not_checked('4,40'))}" and marks == 0


async def test_so_it_is_in_english():
    told, marks = await of_its_own(
        SHOP_IN_ENGLISH, "3 plus 1 is 4", (RULER_IN_ENGLISH, NEXT_ONE), "en"
    )

    assert told == f"{VERIFIED} Right: 3 + 1 = 4. {ONLY_THE_SUM}" and marks == 0


@SESSIONS
async def test_its_answer_is_told_and_marked_as_one(questions):
    told, marks = await of_its_own(SUM, "27 más 18 son 45", questions)

    assert told == f"{VERIFIED} Right: 27 + 18 = 45. {IT_ANSWERS}" and marks == 1


@SESSIONS
async def test_a_sum_of_other_numbers_does_not_answer_it(questions):
    told, marks = await of_its_own(STICKERS, "8 más 9 son 17", questions)

    assert "But it does not answer you: your question is about 8 and 6, not about 9" in told
    assert marks == 0


@SESSIONS
async def test_the_exams_own_question_keeps_its_note(questions):
    told, marks = await in_the_exam(("", "12 más 3 son 15"), questions=questions)

    assert told == f"{VERIFIED} Right: 12 + 3 = 15. {IT_ANSWERS} {MAY_BE_A_STEP}" and marks == 0


async def test_the_note_is_the_same_once_their_answer_took_the_exam_on():
    # The checker finds it right, and from there the turn is of the exam's next question.
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor, _, _ = reviewing(RULER, NEXT_ONE, checker=checker)
    await spoken(tutor, Session(), WELL_DONE["es"][0])
    await the_tutor_said(tutor, f"{WELL_DONE['es'][1]} {SHOP}")
    checker.exercise = OpenExercise(8, "3.80 + 1.60", brought=True)

    turn_ctx, _ = await spoken(
        tutor, Session(), "Sumé 3,80 más 1,60 y son 5,40, ¿por qué se suman los dos?"
    )

    turn = tutor._turn
    assert checker.calls == [("answer", "5,40")]
    assert turn.review.news == "next" and tutor._is_of_the_exam(turn)
    told = calls_in(turn_ctx)[-1].output
    assert told == f"{VERIFIED} Right: 3,80 + 1,60 = 5,40. {ONLY_THE_SUM}"
    assert tutor._facts_told(turn) == told
