"""Who answers right hears it before the line that goes on, whoever asked and whatever is open.

The tutor asked «2 cajas con 6 lápices, ¿cuántos hay?» and the student said «12». Nobody says
that each box has 6, so nothing was posed nor judged; the model asked for the end, and with that
refused all they heard was «¿Seguimos con esto, o vamos con otro?». What code cannot judge gets no
word of right or wrong. Every number and problem here is invented."""

from dataclasses import replace

import pytest
from test_a_reply_goes_on import after, talking
from test_a_sum_of_prices_is_posed import BOTH
from test_a_way_out_for_who_is_stuck import GOES_ON, LIKE_IT, WELL_DONE, only_ends
from test_board import Page
from test_checks import over_the_chart, spoken
from test_end_session import end_session
from test_own_arithmetic import told_in
from test_review import BOXES, CAKE, reviewing
from test_right_answer import own_work
from test_the_tutors_own_chart_in_an_exam import IN_ALL, SPORTS, VOTES
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session
from test_written import hears, no_wait  # noqa: F401

from aule_agent import equal_groups
from aule_agent.next_step import LINES
from aule_agent.review import SOLVED
from aule_agent.tutor import OpenExercise

SHORT = {
    "es": "2 cajas con 6 lápices, ¿cuántos hay?",
    "en": "2 boxes with 6 pencils, how many are there?",
}
RIGHT = [("es", "12"), ("es", "6 más 6 son 12"), ("es", "doce lápices"), ("en", "it's 12")]
# Wrong if each box has 6, and who knows if the 6 are in the two together; or in doubt.
NOT_JUDGED = ["8", "son 14", "12 o 13"]
ANOTHER_OPEN = [None, OpenExercise(8, "8 × 9")]


async def ends_twice(tutor, said):
    """What is heard after ``said`` with a model that, sent back, asks for the end again."""
    session = Session()
    await spoken(tutor, session, said)
    assert isinstance(await end_session(tutor, session), str) and session.said == []
    assert await end_session(tutor, session) == GOES_ON
    return [line for line, *_ in session.said]


def over_an_exam(*questions, reached=False, up=None):
    """A tutor with a checker over these questions, what it marked right, and the drawing
    ``up`` of its own, if any."""
    page, options = Page(), {"checker": ScriptedChecker(), "gates": ScriptedGates(*[ALLOW] * 40)}
    tutor, _, marked = reviewing(*questions, board_exchange=page.exchange, **options)
    if up is not None:
        page.up, tutor._showing, tutor._drawn = up, up["kind"], dict(up)
    tutor._review = replace(tutor._review, reached=reached)
    tutor.on_goodbye = lambda: None
    return tutor, marked


# --- in free talk, with nothing open or with another exercise --------------------------


@pytest.mark.parametrize("exercise", ANOTHER_OPEN)
@pytest.mark.parametrize(("language", "said"), RIGHT)
async def test_it_is_told_right_and_then_comes_the_line_that_goes_on(language, said, exercise):
    checker = ScriptedChecker(exercise=exercise)
    tutor, marked = talking(language, checker=checker)
    await after(tutor, SHORT[language])

    line = f"{SOLVED[language]} {LINES[language]['over'][0]}"
    assert await ends_twice(tutor, said) == [line]
    # It is no try at the exercise that waits.
    assert len(marked) == 1 and checker.calls == []


# The end is only said, as a goodbye.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_so_it_is_when_the_goodbye_is_written(language):
    tutor, marked = talking(language, checker=ScriptedChecker())
    await after(tutor, SHORT[language])

    heard = await only_ends(tutor, "12", language)
    assert heard.startswith(SOLVED[language]) and heard.endswith("?") and len(marked) == 1


@pytest.mark.parametrize("exercise", ANOTHER_OPEN)
@pytest.mark.parametrize("said", NOT_JUDGED)
async def test_what_code_cannot_judge_gets_no_word_of_right_or_wrong(said, exercise):
    tutor, marked = talking(checker=ScriptedChecker(exercise=exercise))
    await after(tutor, SHORT["es"])

    assert await ends_twice(tutor, said) == [LINES["es"]["unsure"][0]]
    assert marked == [] and tutor._turn.verified.facts == ()


# The sum alone and with its result, and the result alone: one verdict of each, and only one.
@pytest.mark.parametrize(
    ("said", "verdict"),
    [
        ("6 + 6", "6 + 6 comes to what you asked, 2 × 6"),
        ("6 + 6 = 12", "Right: 6 + 6 = 12."),
        ("12", "Right: 2 × 6 = 12."),
        ("6 + 6 + 6", "6 + 6 + 6 does not come to what you asked, 2 × 6"),
        ("6 + 6 + 6 = 18", "its result, 18, is not what 2 × 6 is"),
    ],
)
async def test_what_they_write_and_what_it_comes_to_have_one_verdict(said, verdict):
    tutor, _ = talking(checker=ScriptedChecker())
    await after(tutor, SHORT["es"])
    turn_ctx, _ = await spoken(tutor, Session(), said)

    assert verdict in told_in(turn_ctx)


# A sum with no result is right too, and the screen has no answer to mark.
async def test_a_right_sum_with_no_result_is_told_before_the_line():
    tutor, marked = talking(checker=ScriptedChecker())
    await after(tutor, SHORT["es"])

    line = f"{SOLVED['es']} {LINES['es']['unsure'][0]}"
    assert await ends_twice(tutor, "6 + 6") == [line] and marked == []


# Two prices or a mean are posed as they are asked, but not while another exercise waits.
@pytest.mark.parametrize(
    ("asks", "right", "wrong"),
    [(BOTH["es"], "6,30", "6,20"), ("Sacaste 5, 9 y 10. ¿Cuál es tu promedio?", "8", "7")],
)
async def test_a_sum_of_prices_or_a_mean_is_read_over_another_exercise(asks, right, wrong):
    for said, told in ((right, 1), (wrong, 0)):
        tutor, screen = await own_work(said, asks, exercise=OpenExercise(7, "4 × 5"))
        assert (said, len(screen.told)) == (said, told)
        assert tutor._turn.answered_right is bool(told)


# The screen does not mark a bar read right, and they are told all the same.
@pytest.mark.parametrize(("said", "told"), [("Cuatro.", True), ("Siete.", False)])
async def test_a_bar_read_right_is_told_before_the_line(said, told):
    tutor = await over_the_chart(ScriptedChecker(), "¿A cuánto llega la naranja?")
    tutor.on_goodbye = lambda: None

    goes_on = LINES["es"]["unsure"][0]
    assert await ends_twice(tutor, said) == [f"{SOLVED['es']} {goes_on}" if told else goes_on]


# --- over the exam ----------------------------------------------------------------------


@pytest.mark.parametrize("said", ["6", "2, 4, 6… son 6", "2 más 2 más 2 son 6", "3 por 2 son 6"])
async def test_over_a_question_still_open_it_is_told_and_the_question_waits(said):
    tutor, marked = over_an_exam(BOXES, CAKE)
    assert await hears(tutor, "10", LIKE_IT) == LIKE_IT

    assert await only_ends(tutor, said) == f"{SOLVED['es']} {LINES['es']['open'][0]}"
    assert len(marked) == 1
    # It answers no question of the exam, nor is it a right step of the one at hand.
    review = tutor._review
    assert (review.at, review.reached, review.missed) == (0, False, 1)


async def test_a_reply_that_does_not_say_it_is_asked_again():
    tutor, _ = over_an_exam(BOXES, CAKE)
    assert await hears(tutor, "10", LIKE_IT) == LIKE_IT
    assert await hears(tutor, "6", "¿Y con las cajas?", WELL_DONE) == WELL_DONE


@pytest.mark.parametrize("said", ["8", "6 o 7"])
async def test_over_the_exam_what_code_cannot_judge_is_not_told_either(said):
    tutor, marked = over_an_exam(BOXES, CAKE)
    assert await hears(tutor, "10", LIKE_IT) == LIKE_IT

    assert await only_ends(tutor, said) == LINES["es"]["open"][0]
    assert marked == [] and not tutor._review.reached


# The tutor's own chart over a question still open, which has the same numbers (#1060).
@pytest.mark.parametrize(
    ("asks", "said", "told", "marks"),
    [
        (IN_ALL, "Son 11", True, 1),
        ("¿Cuántos votos de niñas tuvo el vóley?", "6", True, 0),
        (IN_ALL, "Son 12", False, 0),
        ("¿Cuántos votos de niñas tuvo el vóley?", "5", False, 0),
    ],
)
async def test_what_answers_a_chart_of_the_tutors_own_is_told_right_too(asks, said, told, marks):
    tutor, marked = over_an_exam(VOTES, CAKE, up=SPORTS)
    assert await hears(tutor, "¿Podemos ver otros gráficos?", asks) == asks

    goes_on = LINES["es"]["open"][0]
    assert await only_ends(tutor, said) == (f"{SOLVED['es']} {goes_on}" if told else goes_on)
    review = tutor._review
    assert (review.at, review.reached, review.missed, len(marked)) == (0, False, 0, marks)


async def test_once_the_exam_is_done_it_is_told_too():
    tutor, marked = over_an_exam(BOXES, reached=True)
    asks = "3 bolsas con 5 canicas, ¿cuántas hay?"
    assert await hears(tutor, "sí, otra", asks) == asks

    heard = await only_ends(tutor, "15")
    assert heard.startswith(SOLVED["es"]) and heard.endswith("?") and len(marked) == 1


# --- what is read of a story that does not say "each" -----------------------------------

IN_SHORT = [
    ("es", SHORT["es"], (2, 6)),
    ("es", "Si tienes 2 cajas con 6 lápices, ¿cuántos hay?", (2, 6)),
    ("es", "¡Muy bien! Ahora otra: 2 cajas con 6 lápices. ¿Cuántos lápices hay en total?", (2, 6)),
    ("es", "Imagina dos cajas con seis lápices. ¿Cuántos hay?", (2, 6)),
    ("es", "Y si hay 3 filas con 4 fichas, ¿cuántas fichas hay?", (3, 4)),
    ("es", "Filas y grupos iguales, claro. 2 cajas con 6 lápices, ¿cuántos hay?", (2, 6)),
    ("en", SHORT["en"], (2, 6)),
    ("en", "If you have 2 boxes with 6 pencils, how many pencils are there?", (2, 6)),
]
NOT_IN_SHORT = [
    "2 cajas con 6 lápices, ¿cuántas cajas hay?",
    "2 cajas con 6 lápices, ¿cuántos hay en cada una?",
    "2 cajas con 6 lápices y 3 sueltos, ¿cuántos hay?",
    "Hay 2 cajas con 6 lápices. Si sacas uno, ¿cuántos quedan?",
    "Hay 2 cajas con 6 lápices. ¿Cuántos faltan para 20?",
    "Hay 2 cajas con 6 lápices. ¿Cuántos soles cuestan?",
    "Hay 2 cajas con 6 lápices rojos y azules. ¿Cuántos son rojos?",
    "2 mesas con 6 sillas, ¿cuántos niños hay?",
    "Si repartes 6 lápices en 2 cajas, ¿cuántos hay?",
]


@pytest.mark.parametrize(("language", "line", "product"), IN_SHORT)
def test_the_groups_told_in_short_are_read(language, line, product):
    assert equal_groups.last_asked([(False, line)], language, each=True)[1] == product
    # And posed as an exercise they are not: the 6 may be in the 2 boxes together.
    assert equal_groups.asked(line, language) is None


@pytest.mark.parametrize("line", NOT_IN_SHORT)
def test_and_nothing_else_is(line):
    assert equal_groups.last_asked([(False, line)], "es", each=True)[1] is None
