"""The right answer of the exam's question, said beside its reason, and what the checker
says of it. Every case is invented."""

import pytest
from test_checks import spoken
from test_review import reviewing
from test_tutor import ScriptedChecker, Session, tool
from test_written import CAKE, no_wait  # noqa: F401

from aule_agent.review import Question, Review
from aule_agent.tutor import RIGHT_IN_THE_EXAM, UNCHECKED, OpenExercise

PIE = Question(
    3,
    "Tengo 3/7 de una torta y me dan 2/7 más. ¿Qué fracción tengo?",
    "5/7",
    ("5/14", "5/7", "1/7"),
)
STEP = "Si tienes 3 séptimos y te dan 2 séptimos más, ¿cuántos séptimos tienes en total?"
WHY = "los 7 no se suman entonces quedan igual"


def heard(said, question=PIE, language="es", since=STEP):
    return Review((question,)).heard(said, since, language)


# Regression: #992. The 7 of the reason was taken for one more answer.
@pytest.mark.parametrize(
    "said",
    [
        f"5/7?? {WHY}, 5 séptimos creo",
        f"5/7, {WHY}",
        f"{WHY}, 5 séptimos",
        "5/7. 5 séptimos",
        "creo que 5/7, el 7 queda igual, solo se suman los de arriba",
        "son pedazos iguales, son 5/7",
        "5/7, porque el 7 no cambia. 5/7",
    ],
)
def test_a_fraction_is_read_beside_what_they_say_of_its_pieces(said):
    assert heard(said).news == "reached"
    assert heard(said.replace("5/7", "1/7").replace("5 sépt", "1 sépt")).news != "reached"


def test_so_it_is_in_english():
    pie = Question(3, "I have 3/7 of a pie and get 2/7 more. What do I have?", "5/7")
    for said in ("5/7?? the 7s stay the same, 5/7 I think", "the bottom stays the same, so 5/7"):
        assert heard(said, pie, "en", "How many sevenths?").news == "reached", said
    assert heard("5/7, the bottom stays the same. no wait", pie, "en", "?").news != "reached"


@pytest.mark.parametrize(
    "after",
    [
        *("ah no", "no", "no creo", "no sé", "me equivoqué", "eso está mal", "mejor 5/14"),
        *("no, 5/14", "o 5/14", "¿o es 1/7?", "5/14", "da 14", "pero los 7 se suman", "no es 5/7"),
    ],
)
def test_what_is_taken_back_or_said_with_another_is_not_decided(after):
    assert heard(f"5/7?? {WHY}, {after}").news != "reached"
    assert heard(f"{WHY}. 5/7. {after}").news != "reached"


def test_nor_is_one_that_is_not_theirs_or_that_they_ask_about():
    for said in (
        "mi hermano dice 5/7, los 7 no se suman",
        "¿cómo sería 5/7? los 7 no se suman",
        "si fuera 5/7, los 7 no se suman",
        WHY,
    ):
        assert heard(said).news != "reached", said


# --- what the model has checked ------------------------------------------------------


async def has_checked(said, passed):
    """What the model reads when it has ``passed`` checked, of a turn that code leaves
    to it, with a step of the question open in the checker: it calls 5/7 wrong."""
    checker = ScriptedChecker(judged="Incorrect. Give one hint.", exercise=OpenExercise(4, "3 + 2"))
    checker.wrong = True
    tutor, _, marked = reviewing(PIE, CAKE, checker=checker)
    await spoken(tutor, Session(), said)
    assert not tutor._review.reached
    told = await tool(tutor, "check_answer")({"said": passed})
    return told, tutor._review.reached, len(marked), checker.calls


# Regression: #992. The checker compared 5/7 with the 5 of the step that was open.
async def test_the_right_answer_of_the_question_is_not_the_checkers_to_judge():
    said = "a ver, 5/7, así como con las manzanas de la otra vez"
    assert await has_checked(said, "5/7") == (RIGHT_IN_THE_EXAM, True, 1, [])


async def test_with_another_beside_it_nobody_judges_it():
    for said in ("tal vez 5/7 o tal vez 5/14", "no es 5/7, no me sale"):
        assert await has_checked(said, "5/7") == (UNCHECKED, False, 0, []), said


async def test_any_other_answer_is_the_checkers():
    told, reached, marked, calls = await has_checked("a ver, 5/14, como la otra vez", "5/14")
    assert told.startswith("Incorrect.") and calls[-1] == ("answer", "5/14")
    assert not reached and marked == 0
