"""A question of the student's exam that is over stays over: the model's drawing
of it is refused once a turn, unless they ask for it (``Review.put_again``)."""

from dataclasses import replace

import pytest
from test_board import Page
from test_checks import spoken
from test_review import BOXES, CAKE, HALF, SHARED, reviewing, written
from test_tutor import Session, tool

from aule_agent.review import Question, Review
from aule_agent.tutor import SHOWN

PUT_AGAIN = (
    "Not drawn: this is exam question {}, which is over. Do not ask it again: go on with what "
    "comes now, and an exercise of your own has other numbers. Only if they asked to see that "
    "one again, send it again as it is."
)
STICKERS = replace(
    SHARED, show=written("Sam shares 24 stickers among 4 friends.", "How many does each get?")
)
FIELD = Question(
    6,
    "¿Cuál es el área del rectángulo?",
    "15 cm²",
    show={"kind": "rectangle", "width": 5, "height": 3, "unit": "cm"},
)
# Each language's exam, and what the student says to go through all of it.
EXAMS = {
    "es": ((BOXES, CAKE), ("24", "La siguiente, por favor.", "dos cuartos", "Ya.")),
    "en": ((STICKERS, HALF), ("Six.", "Next question, please.", "One half.", "Okay.")),
}
ALIKE = {
    "es": written("Hay 5 cajas con 7 lápices cada una.", "¿Cuántos lápices hay?"),
    "en": written("Sam shares 35 stickers among 5 friends.", "How many does each get?"),
}


async def gone_over(language, **options):
    """A tutor that went over the exam's two questions, both solved."""
    questions, turns = EXAMS[language]
    tutor, drawn, _ = reviewing(*questions, language=language, **options)
    for said in turns:
        await spoken(tutor, Session(), said)
    assert tutor._review.done
    return tutor, drawn


# Regression: #955. With the questions of the exam over, the model put the first
# one up again, already solved, and asked it as new.
@pytest.mark.parametrize(
    ("language", "card"),
    [
        ("es", BOXES.show),
        ("es", {**BOXES.show, "title": "Pregunta 3"}),
        ("es", written("4 cajas con 6 lápices cada una.", "¿Cuántos lápices hay en total?")),
        ("en", STICKERS.show),
        ("en", written("24 stickers shared among 4 friends.", "How many does each friend get?")),
    ],
)
async def test_a_question_already_solved_is_not_put_up_again(language, card, caplog):
    tutor, drawn = await gone_over(language)
    before, number = list(drawn), EXAMS[language][0][0].number
    caplog.set_level("INFO")

    assert await tool(tutor, "show")(dict(card)) == PUT_AGAIN.format(number)
    assert drawn == before
    assert "drawing of an exam question already over refused" in caplog.text
    assert card["lines"][0] not in caplog.text

    # Once a turn: the model may know better.
    assert await tool(tutor, "show")(dict(card)) == SHOWN
    assert drawn == [*before, card]

    # The turn after has its own once.
    await spoken(tutor, Session(), {"es": "Listo.", "en": "Done."}[language])
    assert await tool(tutor, "show")(dict(card)) == PUT_AGAIN.format(number)


async def test_what_is_on_the_board_stays_when_a_solved_question_is_refused():
    page = Page()
    tutor, _ = await gone_over("es", board_exchange=page.exchange)
    assert await tool(tutor, "show")(dict(ALIKE["es"])) == SHOWN
    await spoken(tutor, Session(), "Mmm.")

    assert await tool(tutor, "show")(dict(BOXES.show)) == PUT_AGAIN.format(3)

    assert page.up == ALIKE["es"] and tutor._drawn == ALIKE["es"]


@pytest.mark.parametrize("language", ["es", "en"])
async def test_one_more_like_a_solved_question_goes_up_as_always(language):
    tutor, drawn = await gone_over(language)

    assert await tool(tutor, "show")(dict(ALIKE[language])) == SHOWN
    assert drawn[-1] == ALIKE[language]


@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "¿Me muestras otra vez la primera?"),
        ("es", "No entendí la de las cajas."),
        ("en", "Can you show me the first one again?"),
        ("en", "I don't get the one about the stickers."),
    ],
)
async def test_a_solved_question_goes_up_when_they_ask_to_see_it(language, said):
    tutor, drawn = await gone_over(language)
    await spoken(tutor, Session(), said)
    card = EXAMS[language][0][0].show

    assert await tool(tutor, "show")(dict(card)) == SHOWN
    assert drawn[-1] == card


async def test_a_question_left_behind_stays_behind_with_another_at_hand():
    tutor, drawn, _ = reviewing(BOXES, CAKE)
    # Still open, it goes up as many times as the model needs.
    await spoken(tutor, Session(), "no sé")
    assert await tool(tutor, "show")(dict(BOXES.show)) == SHOWN
    # Just answered, it is one more like it that is due.
    await spoken(tutor, Session(), "24")
    assert await tool(tutor, "show")(dict(BOXES.show)) == PUT_AGAIN.format(3)
    # They may still wonder about it.
    await spoken(tutor, Session(), "No entiendo por qué.")
    assert await tool(tutor, "show")(dict(BOXES.show)) == SHOWN

    await spoken(tutor, Session(), "La siguiente, por favor.")
    before = list(drawn)
    assert await tool(tutor, "show")(dict(BOXES.show)) == PUT_AGAIN.format(3)
    assert drawn == before
    await spoken(tutor, Session(), "no sé")
    assert await tool(tutor, "show")(dict(CAKE.show)) == SHOWN


OVER = Review((BOXES, CAKE, FIELD), 3)


@pytest.mark.parametrize(
    ("review", "drawn", "number"),
    [
        (OVER, {**FIELD.show, "title": "Mira este"}, 6),
        (OVER, {**FIELD.show, "height": 4}, None),
        # Its numbers in another order, with one more, or in another story.
        (OVER, written("Hay 6 cajas con 4 lápices cada una.", "¿Cuántos lápices hay?"), None),
        (OVER, written("Hay 4 cajas con 6 lápices cada una y se pierden 5."), None),
        (OVER, written("4 perros con 6 pulgas cada uno."), None),
        (OVER, {"kind": "dot_array", "rows": 4, "columns": 6}, None),
        # Two questions of the exam over the same drawing: one is still to come.
        (Review((FIELD, replace(FIELD, number=7, text="¿Y su perímetro?")), 1), FIELD.show, None),
        (Review((BOXES, CAKE), 0, reached=True), CAKE.show, None),
        # Drawn with words alone, only the same ones are the question's.
        (Review((replace(FIELD, show={"kind": "code", "code": "a = 1"}),), 1), BOXES.show, None),
        (
            Review((replace(FIELD, show={"kind": "code", "code": "a = 1"}),), 1),
            {"kind": "code", "code": "b = 2"},
            None,
        ),
    ],
)
def test_only_the_same_question_is_one_put_again(review, drawn, number):
    assert review.put_again(drawn, "Ya.", "es") == (PUT_AGAIN.format(number) if number else "")


@pytest.mark.parametrize(
    ("language", "words", "asked"),
    [
        ("es", "Quiero ver la primera de nuevo.", True),
        ("es", "¿Me la muestras otra vez?", True),
        ("es", "¿Podemos volver a la pregunta tres?", True),
        ("es", "¿Cómo era la primera?", True),
        ("es", "Tengo cuatro cajas con seis lápices cada una, ¿cuántos lápices hay?", True),
        ("en", "Can we go back to question one?", True),
        ("en", "Put it up again, please.", True),
        ("en", "What was the first one?", True),
        ("es", "Ya hicimos la primera.", False),
        ("es", "¿Otra vez la primera?", False),
        ("es", "¿Por qué me muestras otra vez la primera?", False),
        ("es", "No quiero ver otra vez la primera.", False),
        ("es", "Muéstrame otra.", False),
        ("es", "¿Y ahora qué hacemos?", False),
        ("en", "We already did the first one.", False),
        ("en", "Why are you showing me the first one again?", False),
        ("en", "Don't show me the first one again.", False),
        ("en", "Show me another one.", False),
    ],
)
def test_a_request_for_a_solved_question_is_told_from_a_complaint(language, words, asked):
    question = EXAMS[language][0][0]
    refused = Review((question,), 1).put_again(question.show, words, language)
    assert (refused == "") is asked


# #955 and #961 together: the open question they ask to see again is still the one at hand,
# and its drawing is not refused.
@pytest.mark.parametrize(
    ("language", "asks"),
    [
        ("es", "¿Me muestras otra vez esa pregunta?"),
        ("en", "Can you show me the same question again?"),
    ],
)
async def test_the_open_question_is_drawn_when_they_ask_to_see_it_again(language, asks):
    questions, _ = EXAMS[language]
    tutor, _, _ = reviewing(*questions, language=language)
    await spoken(tutor, Session(), asks)
    assert tutor._review.asked == questions[0] and not tutor._review.reached
    assert tutor._review.put_again(questions[0].show, asks, language) == ""
    told = await tool(tutor, "show")(dict(questions[0].show))
    assert told != PUT_AGAIN.format(questions[0].number)
