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


def test_what_they_rule_out_is_not_the_answer_itself():
    assert heard("5/7, no 5/14").news == "reached"
    for said in ("5/7? no es 5/7", "5/7, no es 5/7"):
        assert heard(said).news != "reached", said


# --- what the model has checked ------------------------------------------------------

POINTS = Question(
    4,
    "Estos son los puntos: 12, 15, 12, 9, 12. ¿Cuál es la moda?",
    "12",
    ("9", "12", "15", "3"),
)
BOXES = Question(4, "Hay 4 cajas con 6 lápices cada una. ¿Cuántos lápices hay?", "24", ("18", "24"))
BAG = Question(4, "Un bolso de S/ 50 tiene 20% de descuento. ¿Cuánto cuesta?", "S/ 40")
BAGS = Question(
    4,
    "2 bolsas iguales y una pesa de 4 kilos equilibran 20 kilos. ¿Cuánto pesa cada bolsa?",
    "8",
    ("8", "12", "16"),
)
WHICH = Question(4, "¿Qué fracción es mayor, 2/5 o 3/4?", "3/4", ("2/5", "3/4"))
THREES = Question(4, "Estas edades hay: 3, 5, 3, 14, 3. ¿Cuál es la moda?", "3", ("3", "5", "14"))


def passed(said, question, exercise=""):
    """What the sheet says of its right answer, passed by the model after this turn;
    "read" when code had read it already."""
    now = heard(said, question, since="¿Cómo la pensaste?")
    return "read" if now.reached else now.passed(question.right, said, "es", exercise)


# Regression: #992. Their sums have numbers that the question has not, and nobody told
# them that they were right.
@pytest.mark.parametrize(
    ("question", "said"),
    [
        (
            POINTS,
            "la moda es el que más se repite, el 12 sale 3 veces y el 15 una vez, "
            "entonces la moda es 12 puntos",
        ),
        (BOXES, "6, 12, 18, 24... ¿son 24 lápices?"),
        (BOXES, "junté de 6 en 6, 12, 18, 24"),
        (BOXES, "primero puse 18 pero son 4 cajas, me salen 24 pues"),
        (BAG, "20% de 50 es 10 y 50-10 = 40 creo. marco 40"),
        (BAG, "le quito 10 a los 50 y me quedan 40 solcitos"),
        (
            BAGS,
            "pq la balanza tiene 20 de un lado y 4 kilos de un lado también. 20 - 4 = 16 y "
            "16 / 2 = 8?? creo que cada bolsa pesa 8",
        ),
        (WHICH, "2/5 tiene 5 pedazos y son chicos... ¿son 3/4?"),
    ],
)
def test_the_answer_they_end_on_is_right_whatever_they_worked_out_before(question, said):
    assert passed(said, question) in ("right", "read")


@pytest.mark.parametrize(
    ("question", "said"),
    [
        (WHICH, "creo que 2/5? ¿o 3/4? no sé"),
        (WHICH, "3/4 sería 15/20 y 2/5 sería 8/20? ¿o al revés?"),
        (WHICH, "¿2/5? ¿3/4?"),
        (POINTS, "12 o 15"),
        (POINTS, "conté y ¿15? ¿12?"),
        (POINTS, "9, 12"),
        (POINTS, "conté y no creo que sea 12"),
        (BOXES, "18, 24"),
        (BOXES, "conté 24, me equivoqué"),
        (THREES, "es 14, sale 3 veces"),
        (THREES, "entonces es 14, sale 3 veces"),
    ],
)
def test_with_another_in_play_or_denied_nobody_judges_it(question, said):
    assert passed(said, question) == "either"


def test_with_neither_the_checker_may_only_confirm_it():
    assert passed("me sale 24 y no entiendo", BOXES) == "unsure"
    assert passed("24? no sé", BOXES) == "unsure"
    # Another exercise, that may well come to the same.
    assert passed("yo conté 24 nomás", BOXES, "5 + 7") is None
    assert passed("yo conté 24 nomás", BOXES, "4 × 6") == "right"


async def has_checked(said, answer, question=PIE, *, right=False):
    """What the model reads when it has ``answer`` checked, of a turn that code leaves
    to it, with a step of the question open in the checker."""
    told = "Correct." if right else "Incorrect. Give one hint."
    checker = ScriptedChecker(judged=told, exercise=OpenExercise(4, "3/7 + 1/7"), right=right)
    checker.wrong = not right
    tutor, _, marked = reviewing(question, CAKE, checker=checker)
    await spoken(tutor, Session(), said)
    assert not tutor._review.reached
    told = await tool(tutor, "check_answer")({"said": answer})
    return told, tutor._review.reached, len(marked), len(checker.calls)


# Regression: #992. The checker compared 5/7 with the 5 of the step that was open.
async def test_the_right_answer_of_the_question_is_not_the_checkers_to_judge():
    said = "a ver, eso ya lo hice con 14 manzanas la otra vez, dibujé 5/7 nomás"
    assert await has_checked(said, "5/7") == (RIGHT_IN_THE_EXAM, True, 1, 0)


async def test_with_another_beside_it_the_checker_is_not_asked():
    for said in ("tal vez 5/7 o tal vez 5/14", "no es 5/7, no me sale"):
        assert await has_checked(said, "5/7") == (UNCHECKED, False, 0, 0), said


async def test_in_doubt_the_checker_may_call_it_right_and_not_wrong():
    said = "a ver, 5/7, así como con las manzanas de la otra vez"
    assert await has_checked(said, "5/7") == (UNCHECKED, False, 0, 1)
    told, _, marked, calls = await has_checked(said, "5/7", right=True)
    assert told.startswith("Correct.") and (marked, calls) == (1, 1)


async def test_any_other_answer_is_the_checkers():
    told, reached, marked, calls = await has_checked("a ver, 5/14, como la otra vez", "5/14")
    assert told.startswith("Incorrect.") and calls == 1
    assert not reached and marked == 0
