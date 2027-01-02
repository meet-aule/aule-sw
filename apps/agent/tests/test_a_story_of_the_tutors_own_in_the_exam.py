"""In a session over an exam the tutor also tells stories of its own, and those are posed.

A session is over an exam to its end, and nothing the tutor told in it was posed: also once
the questions were behind, when the student asks for more of the same. What answers a
question of the exam, the one more like it or the mistake to correct is the exam's, which has
its own key. Every question here is invented.
"""

from dataclasses import replace

import pytest
from test_board import Page
from test_checks import calls_in, spoken
from test_review import BOXES, CAKE, SHARED, reviewing
from test_tutor import ScriptedChecker, Session
from test_written import (  # noqa: F401
    ALIKE,
    CRATES,
    FIRST,
    SECOND,
    TEACH,
    TRUTH,
    hears,
    no_wait,
)

from aule_agent.review import SETTLED, Question
from aule_agent.written import DOUBT, MINE

STORY = {
    "es": "Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay en total?",
    "en": "There are 4 tables with 3 glasses on each one. How many glasses are there in all?",
}
ANOTHER = {
    "es": "¡Eso es! Ahora otra: h" + STORY["es"][1:],
    "en": "That's it! Now another one: t" + STORY["en"][1:],
}
TABLES = Question(
    7, "Hay 5 mesas con 2 sillas en cada una. ¿Cuántas sillas hay?", "10", ("7", "10")
)
# The questions, whether the first was answered before, the turn and the tutor's story.
ITS_OWN = [
    # Nothing of the exam is left.
    ("es", (BOXES,), True, "sí, otra", STORY["es"]),
    ("es", (BOXES,), False, "24", ANOTHER["es"]),
    ("en", (SHARED,), False, "6", ANOTHER["en"]),
    # The next question is not put yet.
    ("es", (BOXES, CAKE), False, "24", ANOTHER["es"]),
    ("es", (BOXES, CAKE), True, "4 veces 6", STORY["es"]),
]


def asked(checker, kind):
    return [said for called, said, *_ in checker.calls if called == kind]


def over(questions, language="es", *, answered=False):
    """A tutor over these questions, the first of them answered or still open."""
    checker = ScriptedChecker(posed="Ask it.", judged="What the platform says.")
    options = {"checker": checker, "language": language, "board_exchange": Page().exchange}
    tutor, _, _ = reviewing(*questions, **options)
    tutor._review = replace(tutor._review, reached=answered)
    return tutor, checker


@pytest.mark.parametrize(("language", "questions", "answered", "said", "story"), ITS_OWN)
@pytest.mark.parametrize("answer", ["12", "15"])
async def test_a_story_of_its_own_is_posed_and_its_answer_is_judged_the_first_time(
    language, questions, answered, said, story, answer
):
    tutor, checker = over(questions, language, answered=answered)
    assert await hears(tutor, said, story) == story
    assert asked(checker, "pose") == ["4 × 3"]

    turn_ctx, _ = await spoken(tutor, Session(), answer)

    assert asked(checker, "answer") == [answer]
    assert calls_in(turn_ctx)[-1].output == "What the platform says."


@pytest.mark.parametrize("questions", [(BOXES, CAKE), (BOXES,)])
@pytest.mark.parametrize("said", ["10", "no sé"])
async def test_a_story_over_a_question_still_open_is_not_posed(questions, said):
    tutor, checker = over(questions)
    await hears(tutor, said, "Veamos una más simple. " + STORY["es"])

    # Right, and told so all the same (``Tutor._right_of_its_own``).
    told = "¡Muy bien, son 12! ¿Y con las cajas?"
    assert await hears(tutor, "12", told) == told
    assert checker.calls == [] and not tutor._review.reached

    # What answers the exam still does.
    turn_ctx, _ = await spoken(tutor, Session(), "24")
    assert checker.calls == [] and tutor._review.reached
    assert calls_in(turn_ctx)[-1].output == "Right: that is the answer of the exam question."


async def test_the_one_more_like_it_is_the_exams():
    tutor, checker = over((CRATES, CAKE))
    # A story of equal groups too: 5 × 3.
    assert await hears(tutor, "24") == FIRST
    await hears(tutor, "¿cómo?", ALIKE.text)
    assert checker.calls == []

    assert await hears(tutor, "15") == SECOND
    # Nor is the mistake to correct the tutor's own, nor a story told over it.
    await hears(tutor, "a ver", STORY["es"])
    await spoken(tutor, Session(), "12")
    assert checker.calls == []


async def test_a_mistake_they_cannot_correct_is_the_exams_until_code_says_what_is_right():
    tutor, checker = over((CRATES, CAKE))
    assert await hears(tutor, "24") == FIRST
    assert await hears(tutor, "15") == SECOND
    # The mistake still waits, and the model is not asked: it can tell no story here.
    assert await hears(tutor, "no sé") == f"{DOUBT} {TEACH.asks}"
    assert await hears(tutor, "no sé") == f"{MINE} {TRUTH}"
    assert checker.calls == []

    # It was told, and nothing of that question waits: a story is the tutor's own.
    assert await hears(tutor, "no, otra de mesas", STORY["es"]) == STORY["es"]
    assert asked(checker, "pose") == ["4 × 3"]
    await spoken(tutor, Session(), "12")
    assert asked(checker, "answer") == ["12"]


@pytest.mark.parametrize("questions", [(BOXES, TABLES), (BOXES, CAKE, TABLES)])
@pytest.mark.parametrize(
    "reply",
    [
        f"¡Eso es! Ahora la pregunta 7. {TABLES.text}",
        f"¡Eso es! {TABLES.text}",
        f"¡Eso es! Ahora otra: h{TABLES.text[1:]}",
    ],
)
async def test_the_next_question_of_the_exam_is_not_the_tutors_own(questions, reply):
    tutor, checker = over(questions, answered=True)
    await hears(tutor, "a ver", reply)
    assert checker.calls == []

    await spoken(tutor, Session(), "10")
    assert checker.calls == [] and tutor._review.reached
    assert tutor._review.at == len(questions) - 1


# In the turn of the exam's right answer, with another of its questions due, a reply that
# puts that one, or asks why, is asked again once (``Review.goes_over``): one more like it
# goes first. The second time a fixed line takes its place.
NEXT_ONE = f"¡Eso es! Ahora la pregunta 7. {TABLES.text}"


async def test_the_next_question_put_with_the_right_answer_is_not_posed():
    tutor, checker = over((BOXES, TABLES))
    assert await hears(tutor, "24", NEXT_ONE, NEXT_ONE) == SETTLED["es"]
    assert tutor._review.reached and checker.calls == []


@pytest.mark.parametrize("held", [NEXT_ONE, "¡Eso es! ¿Cómo lo pensaste?"])
async def test_the_story_told_instead_of_the_next_question_is_posed(held):
    tutor, checker = over((BOXES, TABLES))
    assert await hears(tutor, "24", held, ANOTHER["es"]) == ANOTHER["es"]
    assert asked(checker, "pose") == ["4 × 3"]

    # Once it is answered the exam goes on in that same reply, and that one is not posed.
    await hears(tutor, "12", NEXT_ONE)
    assert asked(checker, "answer") == ["12"] and asked(checker, "pose") == ["4 × 3"]
    assert tutor._review.at == 1

    await spoken(tutor, Session(), "10")
    assert asked(checker, "answer") == ["12"] and tutor._review.reached
