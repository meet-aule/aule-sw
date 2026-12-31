"""A question of the exam still to come, drawn or asked before its time: the session goes
where the tutor goes, and back with it, and the board goes along. Every case is invented."""

from dataclasses import replace

import pytest
from test_backing import Model
from test_board import Page, written
from test_checks import spoken
from test_review import (
    AT_HAND,
    BOXES,
    CAKE,
    NEXT,
    SHARED,
    reads,
    replying,
    reviewing,
)
from test_review_card_behind import EN_ALIKE, EN_MARBLES
from test_tutor import Session, tool
from test_written import ALIKE, hears, no_wait  # noqa: F401

from aule_agent.review import Question, Review
from aule_agent.tutor import SHOWN
from aule_agent.written import Written

STICKERS = replace(SHARED, show=written("Sam shares 24 stickers among 4 friends."))
# One with no drawing of its own, that the tutor has to ask with the board empty.
ANGLE = Question(
    7,
    "Observa el ángulo de 110 grados. ¿Qué tipo de ángulo es, según su abertura?",
    "Obtuso",
    ("Agudo", "Recto", "Obtuso"),
)
EN_ANGLE = Question(
    7,
    "Look at the angle that measures 110 degrees. What type of angle is it?",
    "Obtuse",
    ("Acute", "Right", "Obtuse"),
)
SIDES = Question(9, "¿Qué figura tiene 3 lados?", "El triángulo", ("El triángulo", "El cuadrado"))
ALIKES = {
    "es": (replace(BOXES, written=Written({}, "", ALIKE, None)), ANGLE, ALIKE, "24", "15"),
    "en": (replace(SHARED, written=Written({}, "", EN_ALIKE, None)), EN_ANGLE, EN_ALIKE, "6", "5"),
}


async def says(tutor, said, *replies):
    """What the tutor says to a turn of the student. It may be asked again once, as the
    question at hand is still open: the model then says the next of ``replies``."""
    await spoken(tutor, Session(), said)
    return await replying(tutor, Model(*replies), said)


async def one_more_like_it(language):
    """The one more like the first question up, with the next one still to come."""
    page, (first, after, alike, right, solves) = Page(), ALIKES[language]
    tutor, _, _ = reviewing(first, after, language=language, board_exchange=page.exchange)
    await hears(tutor, right)
    assert page.up == alike.show == tutor._drawn and tutor._review.step == "alike"
    return tutor, page, solves


SHORT = [
    ("es", "¿Qué ángulo es el de 110 grados?"),
    ("es", "Hay un ángulo de 110 grados. ¿Es agudo, recto u obtuso?"),
    ("en", "What angle is the one of 110 degrees?"),
    ("en", "There is an angle of 110 degrees. Is it acute, right or obtuse?"),
]


# The board was right already here: solved, code itself goes on to the next question.
@pytest.mark.parametrize(("language", "asked"), SHORT)
async def test_the_one_more_like_it_goes_off_once_solved(language, asked):
    tutor, page, solves = await one_more_like_it(language)

    assert await says(tutor, solves, asked) == asked
    assert tutor._review.asked.number == 7
    assert page.up is None and tutor._drawn is None


# Regression: #981. Not solved, and the next question asked in fewer words than the sheet's,
# the one more like it stayed up for four turns, with that question already answered.
@pytest.mark.parametrize("words", ["Mmm.", "Ya."])
@pytest.mark.parametrize(("language", "asked"), SHORT)
async def test_the_one_more_like_it_goes_off_for_a_question_asked_in_short(language, asked, words):
    tutor, page, _ = await one_more_like_it(language)

    assert await says(tutor, words, asked, asked) == asked
    assert tutor._review.asked.number == 7
    assert page.up is None and tutor._drawn is None

    await spoken(tutor, Session(), {"es": "Obtuso.", "en": "Obtuse."}[language])
    assert tutor._review.reached and page.up is None


@pytest.mark.parametrize(
    ("language", "asked"),
    [
        # Steps of it, one of them with a number of the question to come.
        ("es", "¿Cuántos lápices hay en 2 de esas cajas?"),
        ("es", "Imagina 110 lápices. ¿Son más o menos que los de tus cajas?"),
        ("es", "Léela otra vez con calma."),
        ("en", "How many pencils are there for 2 of those friends?"),
        ("en", "Imagine 110 pencils. Is that more or less than yours?"),
    ],
)
async def test_a_step_of_the_one_more_like_it_leaves_it_up(language, asked):
    tutor, page, _ = await one_more_like_it(language)

    assert await says(tutor, "Mmm.", asked) == asked
    assert tutor._review.step == "alike"
    assert page.up == ALIKES[language][2].show


@pytest.mark.parametrize(
    ("language", "to_come", "said", "goes"),
    [
        *(
            (language, ANGLE if language == "es" else EN_ANGLE, said, True)
            for language, said in SHORT
        ),
        ("es", ANGLE, "¡Eso es, son 24! ¿Qué ángulo es el de 110 grados?", True),
        ("es", SIDES, "¿Cuál tiene 3 lados?", True),
        # Its number by chance, in a problem of something else, or with others.
        (
            "es",
            SIDES,
            "Un club tiene 90 socios y entran 12 cada año. ¿Cuántos tiene en 3 años?",
            False,
        ),
        ("es", SIDES, "Si Ana lee 3 libros más, ¿cuántos tiene?", False),
        ("es", ANGLE, "¿Cuánto es 110 más 20?", False),
        ("es", ANGLE, "¿Y un ángulo de 40 grados?", False),
        ("es", ANGLE, "Luego veremos un ángulo de 110 grados.", False),
        ("en", EN_ANGLE, "There are 110 books. How many are there in 2 shelves?", False),
    ],
)
def test_a_question_asked_in_short_is_told_by_its_numbers_and_its_words(
    language, to_come, said, goes
):
    first = BOXES if language == "es" else SHARED
    assert (Review((first, to_come)).taken_up(said, language).at == 1) is goes


SHEET = {"es": "¿Me muestras toda mi hoja?", "en": "Can you show me my whole sheet?"}
EXAMS = {"es": (BOXES, CAKE), "en": (STICKERS, replace(EN_MARBLES, number=14))}
# With the drawing of the question still to come: it goes back in the same reply, or later.
AT_ONCE = [
    ("es", "Esa es la pregunta 5 y viene después. ¿Cuántos lápices hay en las 4 cajas?"),
    ("es", "Esa viene luego. Volvamos a la pregunta 3: ¿cuántos lápices hay?"),
    ("en", "That one comes later. How many stickers does each friend get?"),
    ("en", "That one comes later. Let's go back to question 13."),
]
LATER = [
    ("es", "Aquí tienes una.", "Volvamos a la pregunta 3: ¿cuántos lápices hay?"),
    ("es", "Aquí tienes una.", "Bien. ¿Cuántos lápices hay en las 4 cajas?"),
    ("en", "Here is one of them.", "Let's go back to question 13."),
    ("en", "Here is one of them.", "Good. How many stickers does each friend get?"),
]


async def drawn_before_its_time(language, still_open=None):
    """The drawing of the second question put up by the tutor, with the first still open."""
    page, (first, to_come) = Page(), EXAMS[language]
    first = still_open or first
    tutor, _, _ = reviewing(first, to_come, language=language, board_exchange=page.exchange)
    if first.show:
        page.up = first.show
        tutor._showing, tutor._drawn = "exercise", dict(first.show)
    await spoken(tutor, Session(), SHEET[language])
    assert "is still open" in await tool(tutor, "show")(dict(to_come.show))
    assert await tool(tutor, "show")(dict(to_come.show)) == SHOWN
    assert page.up == to_come.show
    return tutor, page, first, to_come


# Regression: #981. The drawing of a question still to come stayed for four turns under the
# one still open, which the tutor had gone back to.
@pytest.mark.parametrize(("language", "said"), AT_ONCE)
async def test_the_open_question_comes_back_at_the_next_turn(language, said):
    tutor, page, first, to_come = await drawn_before_its_time(language)

    assert await replying(tutor, Model(said), SHEET[language]) == said
    # What they asked to see stays for that turn.
    assert page.up == to_come.show

    await spoken(tutor, Session(), "Mmm.")
    assert page.up == first.show == tutor._drawn
    assert AT_HAND.format(first.number) in await reads(tutor)


@pytest.mark.parametrize(("language", "shown", "said"), LATER)
async def test_the_open_question_comes_back_when_the_tutor_goes_back_to_it(language, shown, said):
    tutor, page, first, to_come = await drawn_before_its_time(language)
    await replying(tutor, Model(shown), SHEET[language])
    assert page.up == to_come.show

    assert await says(tutor, {"es": "Ah, ya.", "en": "Oh, okay."}[language], said) == said
    assert page.up == first.show == tutor._drawn
    assert tutor._review.asked.number == first.number

    # Its answer counts for it, and the one still to come is still to come.
    await spoken(tutor, Session(), first.right)
    assert tutor._review.reached and tutor._review.at == 0


async def test_an_open_question_with_no_drawing_leaves_the_board_empty():
    tutor, page, _, _ = await drawn_before_its_time("en", still_open=SHARED)
    await replying(tutor, Model("Here is one of them."), SHEET["en"])

    said = "Let's go back. How many stickers does each friend get?"
    assert await says(tutor, "Oh, okay.", said) == said
    assert page.up is None and tutor._drawn is None


@pytest.mark.parametrize(
    ("language", "shown", "said"),
    [
        ("es", "¿Qué parte de la torta se comió?", "Mira la torta. ¿Cuántas tajadas tiene?"),
        ("es", "Aquí tienes una.", "Mira bien. ¿Qué parte se comió?"),
        ("es", "Aquí tienes una.", "Piénsalo con calma."),
        ("en", "How many marbles are there?", "Look at the red ones. How many are there?"),
        ("en", "Here is one of them.", "Take your time."),
    ],
)
async def test_it_stays_while_the_tutor_is_on_it(language, shown, said):
    tutor, page, _, to_come = await drawn_before_its_time(language)
    await replying(tutor, Model(shown), SHEET[language])

    assert await says(tutor, "Mmm.", said) == said
    assert page.up == to_come.show and tutor._review.asked.number == to_come.number

    await spoken(tutor, Session(), to_come.right)
    assert tutor._review.reached and tutor._review.at == 1


# The student left it, and not the tutor: it is not gone back to.
async def test_a_question_the_student_asked_to_leave_stays_behind():
    page = Page()
    tutor, _, _ = reviewing(BOXES, CAKE, board_exchange=page.exchange)
    await spoken(tutor, Session(), "La siguiente, por favor.")

    said = "Antes, ¿cuántos lápices hay en las 4 cajas?"
    assert await says(tutor, "Mmm.", said) == said
    assert tutor._review.at == 1


# What the tutor may draw then: the open question again, which is not over.
async def test_the_question_left_open_is_not_refused_as_over():
    tutor, page, first, _ = await drawn_before_its_time("es")
    await replying(tutor, Model("Aquí tienes una."), SHEET["es"])
    await spoken(tutor, Session(), "Mmm.")

    assert await tool(tutor, "show")(dict(first.show)) == SHOWN
    await replying(tutor, Model("Mírala con calma."), "Mmm.")
    await spoken(tutor, Session(), "24")
    assert page.up == first.show and tutor._review.reached and tutor._review.at == 0


SEES_THE_SHEET = [
    ("es", "¿Me muestras toda mi hoja para ver las que fallé?"),
    ("es", "Quiero ver mi examen con las que fallé."),
    ("es", "Muéstrame mi prueba para saber cuáles fallé."),
    ("en", "Can you show me my whole test so I can see the ones I missed?"),
    ("en", "Show me my sheet with the ones I got wrong."),
]


# Regression: #981. «Las que fallé» was read as asking for another question, whatever they
# wanted to see: the one at hand was left with no answer.
@pytest.mark.parametrize(("language", "said"), SEES_THE_SHEET)
async def test_asking_to_see_the_sheet_leaves_the_question_at_hand(language, said):
    page = Page()
    tutor, _, _ = reviewing(*EXAMS[language], language=language, board_exchange=page.exchange)

    await spoken(tutor, Session(), said)

    assert AT_HAND.format(EXAMS[language][0].number) in await reads(tutor)
    assert page.drawn == []


@pytest.mark.parametrize(
    "said",
    [
        "Quiero ver las otras que fallé en el examen.",
        "¿Cuáles fueron las que fallé en mi examen?",
        "Muéstrame mi examen y dame otra de las que fallé.",
        "Ya vi mi hoja. Pasemos a la siguiente.",
    ],
)
async def test_who_wants_another_one_still_gets_it(said):
    tutor, drawn, _ = reviewing(BOXES, CAKE)

    await spoken(tutor, Session(), said)

    assert drawn == [CAKE.show]
    assert NEXT.format(5, "it is on the board") in await reads(tutor)
