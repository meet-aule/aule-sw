"""The exam's question said again by code goes with its own drawing, over any other that is up
or on its way, and nothing takes that one down in the same turn, though the question has other
numbers than it. It is said whole however many times, which no reply of the model's is. And a
power beside «¿me repites la pregunta?» is an answer. Every question here is invented."""

from dataclasses import replace

import pytest
from test_a_way_out_for_who_is_stuck import over
from test_review import BOXES, CAKE
from test_who_asks_to_hear_it_again import CHART, HINT, PETS, TELLS
from test_written import hears, no_wait  # noqa: F401

from aule_agent import board_refresh, said_again
from aule_agent.review import SOLVED, Question, Review
from aule_agent.tutor import _Owed
from aule_agent.written import AGAIN, Written

ROWS = {"kind": "dot_array", "rows": 4, "columns": 7}
# Told alone, its groups would take the chart off the board.
CHAIRS = Question(
    4,
    "En la sala hay 8 filas con 5 sillas cada una. ¿Cuántas sillas hay?",
    "40",
    show=CHART,
    written=Written({}, "Cuenta las sillas de una fila."),
)
# The first sentence, said just before, would be left out of a reply of the model's.
TWO_PARTS = replace(
    PETS,
    text="Un vecino tiene perros, gatos, loros y peces. Di cuál de estos grupos empata con otro.",
)
GIVES = {"40": ("Son 40 sillas.", "Hay 40 sillas."), PETS.right: TELLS}
# Neither an answer nor a doubt.
SAYS = "A ver."


async def at_the(question):
    """A tutor that has just put this question, after a right answer to the one before."""
    tutor, page, _ = over(BOXES, question, CAKE)
    await hears(tutor, "Son 24.", "¡Muy bien, 24! Hay 5 cajas con 7 lápices. ¿Cuántos hay?")
    await hears(tutor, "35", f"¡Muy bien, 35! Vamos con la pregunta 4. {question.text}")
    assert page.up == CHART
    return tutor, page


def has_up(tutor, page, drawn):
    page.up, tutor._showing, tutor._drawn = drawn, drawn["kind"], dict(drawn)


async def asks_for_it(tutor, question):
    return await hears(tutor, "¿Me repites la pregunta?")


async def is_told_the_answer(tutor, question):
    """A reply that gives the answer away, asked again, and then code says the question."""
    return await hears(tutor, SAYS, *GIVES[question.right])


@pytest.mark.parametrize("question", [PETS, CHAIRS], ids=["its own", "with other numbers"])
@pytest.mark.parametrize("comes", [asks_for_it, is_told_the_answer])
async def test_its_own_drawing_goes_up_with_it_and_stays(question, comes):
    tutor, page = await at_the(question)
    if comes is is_told_the_answer:
        # What is written for it comes first.
        assert await hears(tutor, SAYS, GIVES[question.right][0]) == question.written.hint
    page.drawn.clear()
    for time, drawn in enumerate((CHART, ROWS, CHART, ROWS)):
        has_up(tutor, page, drawn)
        said = AGAIN[time % 2].format(question.text)
        assert await comes(tutor, question) == said
        assert page.up == CHART and tutor._drawn == CHART and page.cleared == 0
    # And only when it was not there.
    assert page.drawn == [CHART, CHART]


def test_by_its_groups_alone_that_chart_would_go():
    assert board_refresh.asks_another(CHART, AGAIN[0].format(CHAIRS.text), "es")


async def test_nor_does_what_was_on_its_way_take_it_down():
    tutor, page = await at_the(PETS)
    tutor._owed = _Owed(tutor._turn, {"clear": True}, waits=True)
    assert await asks_for_it(tutor, PETS) == AGAIN[0].format(PETS.text)
    assert page.up == CHART and page.cleared == 0 and tutor._owed is None


@pytest.mark.parametrize("comes", [asks_for_it, is_told_the_answer])
async def test_it_is_said_whole_however_many_times(comes):
    tutor, _ = await at_the(TWO_PARTS)
    if comes is is_told_the_answer:
        assert await hears(tutor, SAYS, TELLS[0]) == HINT
    for time in range(5):
        assert await comes(tutor, TWO_PARTS) == AGAIN[time % 2].format(TWO_PARTS.text)


def test_a_reply_of_the_models_would_lose_what_it_has_just_said():
    line = AGAIN[0].format(TWO_PARTS.text)
    assert said_again.without(line, (line, ""), "es") == "Di cuál de estos grupos empata con otro."


CELLS = Question(4, "Una célula se duplica cada hora. ¿Cuántas hay a las 8 horas?", "256")
TWOS = Question(
    4, "¿Cómo se escribe 2 × 2 × 2 × 2 × 2 × 2 × 2 × 2 en una potencia?", "2^8", ("2^8", "8^2")
)


@pytest.mark.parametrize(
    ("question", "answer", "news"),
    [
        (CELLS, "Es 2 a la octava", ""),
        (CELLS, "Son 2 elevado a 8", ""),
        (CELLS, "2 a la octava es 256", "reached"),
        # «La 8» is no question here.
        (TWOS, "Es 2 a la 8", "reached"),
        (TWOS, "2 a la octava, no, 2 a la 8", "reached"),
    ],
)
@pytest.mark.parametrize(
    "form",
    [
        "{}, ¿me repites la pregunta?",
        "{}. ¿Me la repites?",
        "{} ¿me repites la pregunta?",
        "¿Me repites la pregunta? {}.",
    ],
)
def test_a_power_with_the_request_is_the_answer_it_is_alone(question, answer, news, form):
    review = Review((question, CAKE))
    alone = review.heard(f"{answer}.", question.text, "es")
    both = review.heard(form.format(answer), question.text, "es")
    assert alone.news == both.news == news and both.hears == ""
    assert both.follows(hurry=False)[1] == alone.follows(hurry=False)[1]
    assert (both.read, both.missed) == (alone.read, alone.missed)


async def test_and_the_screen_marks_it():
    tutor, _, marked = over(TWOS, CAKE)
    # One more like it comes before the next question, as after any right answer.
    says = "¡Muy bien, 2 a la 8! Y esta, ¿cómo se escribe 3 × 3 × 3 × 3 en una potencia?"
    assert await hears(tutor, "Es 2 a la 8, ¿me repites la pregunta?", says) == says
    assert len(marked) == 1


# Told once: by the line before a reply that does not say it, and never by both.
async def test_and_it_is_told_right_once():
    tutor, _, marked = over(TWOS, CAKE)
    says = "Y esta, ¿cómo se escribe 3 × 3 × 3 × 3 en una potencia?"
    heard = await hears(tutor, "Es 2 a la 8, ¿me repites la pregunta?", says)
    assert heard == f"{SOLVED['es']} {says}" and len(marked) == 1
