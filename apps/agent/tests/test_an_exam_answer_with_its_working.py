"""The right answer of the exam's question, said first and then how they came to it, with no
«porque»: it was left to the tutor, who asked about one of the bars. Every question, number
and sentence is invented."""

from dataclasses import replace

import pytest
from test_checks import calls_in, spoken
from test_review import CAKE, reviewing
from test_tutor import Session

from aule_agent.review import Question, Review
from aule_agent.tutor import RIGHT_IN_THE_EXAM
from aule_agent.written import Written

SHELVES = Question(
    6,
    "El gráfico muestra los libros de cada estante. ¿Cuántos libros hay en total?",
    "16",
    ("2", "9", "16", "63"),
    {
        "kind": "bar_chart",
        "title": "Libros de cada estante",
        "bars": [{"label": "A", "value": 9}, {"label": "B", "value": 7}],
    },
)
PRICES = Question(
    8,
    "Un cuaderno cuesta S/ 9 y un lápiz cuesta S/ 7. ¿Cuánto cuestan los dos juntos?",
    "S/ 16",
    ("S/ 2", "S/ 16", "S/ 63"),
)
CHANGE = Question(
    9,
    "Ana paga un lápiz de S/ 4 con un billete de S/ 20. ¿Cuánto le dan de vuelto?",
    "S/ 16",
    ("S/ 24", "S/ 16", "S/ 14"),
)
TRAYS = Question(
    10, "Hay 8 bandejas con 2 panes cada una. ¿Cuántos panes hay?", "16", ("10", "16", "82")
)
SHELVES_EN = Question(
    6, "There are 9 books on shelf A and 7 on shelf B. How many books are there?", "16"
)
PUT = "Mira esta pregunta de tu examen. ¿Cómo la pensaste?"


def heard(said, question, language="es"):
    return Review((question,)).heard(said, PUT, language)


@pytest.mark.parametrize(
    ("question", "said"),
    [
        (SHELVES, "16, sumé el 9 de la A con el 7 de la B"),
        (SHELVES, "16 sumé el 9 de la A con el 7 de la B"),
        (SHELVES, "Son dieciséis. Sumé nueve y siete."),
        (SHELVES, "creo que 16, junté las dos barras"),
        (SHELVES, "16 libros, sumé todo"),
        (SHELVES, "16, es que sumé 9 con 7"),
        (SHELVES, "16, sumando el 9 y el 7"),
        (SHELVES, "16, 9 + 7"),
        (SHELVES, "16, sumé la A y la B nomás"),
        (SHELVES, "16, la A tiene 9 y la B tiene 7"),
        (SHELVES, "16, sumé el 9 con el 7 y me dio 16"),
        (SHELVES, "16, sumé el 9 con el 7. ¿Vamos con otra?"),
        (PRICES, "16 soles, sumé 9 del cuaderno con 7 del lápiz"),
        (PRICES, "S/ 16, 9 del cuaderno más 7 del lápiz"),
        (PRICES, "16 soles, el cuaderno cuesta 9 y el lápiz 7"),
        (PRICES, "16, sumé los dos precios"),
        (CHANGE, "16 soles, le quité 4 a 20"),
        (CHANGE, "16, a 20 le resté los 4 del lápiz"),
        (TRAYS, "16, multipliqué 8 por 2"),
        (TRAYS, "16, 8 bandejas x 2 panes"),
    ],
)
def test_the_answer_is_taken_with_how_they_came_to_it(question, said):
    assert heard(said, question).news == "reached"


@pytest.mark.parametrize("said", ["16, I added the 9 and the 7", "16, 9 on shelf A plus 7 on B"])
def test_so_it_is_in_english(said):
    assert heard(said, SHELVES_EN, "en").news == "reached"


@pytest.mark.parametrize(
    ("question", "said"),
    [
        (SHELVES, "16 no, sumé mal"),
        (SHELVES, "16, sumé mal"),
        (SHELVES, "16, creo que sumé mal"),
        (SHELVES, "16, no sé, sumé 9 y 7"),
        (SHELVES, "16, no sumé 9 y 7"),
        (SHELVES, "casi 16, sumé 9 y 7"),
        (SHELVES, "16 o 63, sumé 9 y 7"),
        (SHELVES, "16, ¿sumé 9 y 7?"),
        # What they did comes to something else, or is not of the question.
        (SHELVES, "16, sumé el 9 dos veces"),
        (SHELVES, "16, sumé 9 y 9"),
        (SHELVES, "16, sumé 10 y 6"),
        (SHELVES, "16, sumé 9 y 7 y 5"),
        (SHELVES, "16, sumé 9 y 7, son 17"),
        (SHELVES, "16, sumé 9 y 7, no, 15"),
        (SHELVES, "16, resté 9 y 7"),
        (SHELVES, "16, multipliqué 9 por 7"),
        (CHANGE, "16 soles, le sumé 4 a 20"),
        # Three numbers, and nothing that tells the answer from the others.
        (SHELVES, "16, 9 y 7"),
        # Only one of the bars.
        (SHELVES, "16, sumé la A"),
        (SHELVES, "16, solo conté los libros de la A"),
        # Another answer, with the same working.
        (SHELVES, "63, sumé 9 y 7"),
    ],
)
def test_in_any_doubt_it_is_left_to_the_tutor(question, said):
    assert heard(said, question).news != "reached"


@pytest.mark.parametrize(
    "said",
    [
        "creo que 16 pero sumé el 9 dos veces",
        "creo que 16, pero conté la A dos veces",
        "16, pero sumé mal",
        "16, pero creo que hice mal la suma",
        "16, pero me olvidé de la B",
        "16, pero me faltó la B",
        "16, pero me equivoqué",
    ],
)
def test_who_says_that_their_own_working_went_wrong_has_not_given_it(said):
    now = heard(said, SHELVES)
    assert now.news != "reached"
    # Nor is the checker asked when the model passes it on.
    assert now.passed("16", said, "es") == "either"


@pytest.mark.parametrize(
    "said",
    [
        "16, pero conté dos veces para estar seguro",
        "16, pero en el examen me equivoqué",
        "16, pero me olvidé de poner libros",
        "me equivoqué, pero es 16",
    ],
)
def test_what_was_wrong_before_takes_nothing_back(said):
    assert heard(said, SHELVES).news == "reached"


# A wrong option is read with its working too, and has its own hint.
def test_a_wrong_option_is_read_beside_how_they_came_to_it():
    own = "¿La pregunta pide cuántos más, o cuántos en total?"
    question = replace(SHELVES, written=Written({"2": own}, "Mira las dos barras."))
    for said in ("2", "2, resté el 7 de la B al 9 de la A"):
        now = heard(said, question)
        assert (now.news, now.read, now.option) == ("", "wrong", "2"), said
        assert now.follows(hurry=False)[1] == own


async def test_the_turn_is_marked_and_told_right():
    tutor, _, marked = reviewing(SHELVES, CAKE)

    turn_ctx, _ = await spoken(tutor, Session(), "16, sumé el 9 de la A con el 7 de la B")

    assert [item.output for item in calls_in(turn_ctx)[1:]] == [RIGHT_IN_THE_EXAM]
    assert len(marked) == 1 and tutor._review.reached


async def test_one_taken_back_is_not():
    tutor, _, marked = reviewing(SHELVES, CAKE)

    await spoken(tutor, Session(), "creo que 16 pero sumé el 9 dos veces")

    assert marked == [] and not tutor._review.reached
