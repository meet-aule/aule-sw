"""A question of the student's exam that is over stays over: the model's drawing
of it is refused once a turn, unless they ask for it (``Review.put_again``)."""

from dataclasses import replace

import pytest
from test_board import Page
from test_board_in_free_practice import goes_on
from test_board_refresh import Room, quick, tap  # noqa: F401
from test_checks import spoken
from test_review import BOXES, CAKE, HALF, SHARED, reviewing, written
from test_tutor import Session, tool
from test_written import no_wait  # noqa: F401

from aule_agent import backing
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


# Regression: #963. The student asked to see a solved question and looked at it, and the
# tutor went on: «ahora sí, la pregunta de la torta», «la pregunta 5 está en la pantalla».
# The solved one stayed up, and when they complained the model drew one with other numbers.
TANK = Question(
    14,
    "A tank holds 50 liters and 20 leak out. How many liters are left?",
    "30",
    show=written("A tank holds 50 liters and 20 leak out.", "How many liters are left?"),
)
OPEN = {
    "es": ((BOXES, CAKE), ("24", "La siguiente, por favor.", "¿Me muestras otra vez la primera?")),
    "en": (
        (STICKERS, TANK),
        ("Six.", "Next question, please.", "Can you show me the first one again?"),
    ),
}
SEEN = {"es": "Ah, ya.", "en": "Oh, okay."}
# What goes on with the open question, and what does not yet.
GOES_BACK = [
    # «La torta» is on its card: no pizza has to be drawn for it.
    ("es", "Ahora sí, la pregunta de la torta."),
    ("es", "Mira: la pregunta de la torta está en la pantalla."),
    ("es", "Aquí está la pregunta de la torta."),
    ("es", "La pregunta 5 está en la pantalla."),
    ("es", "La pregunta ya está en tu pantalla. Léela con calma."),
    ("es", "Eran 24 lápices. Ahora sí, la de la torta: ¿qué parte se comió?"),
    ("es", "Volvamos a la torta. ¿Qué parte se comió?"),
    ("es", "Una torta tiene 4 tajadas y se comen 2. ¿Qué parte se comió?"),
    ("en", "Now, the question about the tank."),
    ("en", "Question 14 is on the screen."),
    ("en", "That one was about stickers. Now let's go on with the question."),
    ("en", "Let's go back to the tank. How many liters are left?"),
]
STAYS_ON_IT = [
    ("es", "Mira las cajas. ¿Cuántas hay?"),
    ("es", "La pregunta 3 está en la pantalla."),
    ("es", "La pregunta 5 es de una torta, pero en la primera, ¿cuántas cajas hay?"),
    ("es", "Mírala con calma y luego seguimos con la pregunta 5."),
    ("es", "¿Volvemos a la pregunta 5?"),
    ("es", "Claro."),
    ("en", "How many stickers does each friend get?"),
    ("en", "Question 13 is on the screen."),
    ("en", "Look at it slowly, and then we go on with question 14."),
    ("en", "Shall we go back to question 14?"),
]


async def looking_back(language):
    """A solved question up, which they asked to see, with the one after it still open."""
    page, (questions, turns) = Page(), OPEN[language]
    tutor, _, _ = reviewing(*questions, language=language, board_exchange=page.exchange)
    for said in turns:
        await spoken(tutor, Session(), said)
    assert page.up == questions[1].show
    assert await tool(tutor, "show")(dict(questions[0].show)) == SHOWN
    assert page.up == questions[0].show and not tutor._review.reached
    return tutor, page, questions


@pytest.mark.parametrize(("language", "said"), GOES_BACK)
async def test_the_open_question_comes_back_after_a_solved_one(language, said, caplog):
    tutor, page, (solved, still_open) = await looking_back(language)
    caplog.set_level("INFO")

    assert (await goes_on(tutor, SEEN[language], said)).startswith(said)
    assert page.up == still_open.show == tutor._drawn
    assert page.drawn[-2:] == [solved.show, still_open.show]
    assert "board back on the exam question still open" in caplog.text
    assert said not in caplog.text and still_open.show["lines"][0] not in caplog.text


@pytest.mark.parametrize(("language", "said"), STAYS_ON_IT)
async def test_a_solved_one_stays_while_the_tutor_is_still_on_it(language, said):
    tutor, page, (solved, _) = await looking_back(language)

    assert (await goes_on(tutor, SEEN[language], said)).startswith(said)
    assert page.up == solved.show == tutor._drawn


@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "La pregunta 5 está en la pantalla."),
        ("en", "Question 14 is on the screen."),
    ],
)
async def test_the_button_gives_the_open_question_once_the_reply_is_on_it(
    language, said, monkeypatch
):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_TRIES", 0)
    tutor, page, (solved, still_open) = await looking_back(language)
    room = Room()
    # On an earlier step of the drawing they are left alone, and may ask for it.
    page.reading = page.asked = True
    assert (await goes_on(tutor, SEEN[language], said)).startswith(said)
    assert page.up == solved.show
    page.reading = False

    assert await tap(tutor, room, page.revision) == "sent"
    assert page.up == still_open.show == tutor._drawn
    # With it up there is nothing to draw, and the model is not asked for anything.
    assert await tap(tutor, room, page.revision) == "current"
    assert page.up == still_open.show and room.asked == 0


async def test_the_button_keeps_the_solved_one_while_the_tutor_is_on_it():
    tutor, page, (solved, _) = await looking_back("es")
    room, said = Room(), "Mira las cajas. ¿Cuántas cajas hay?"
    assert await goes_on(tutor, SEEN["es"], said) == said

    assert await tap(tutor, room, page.revision) == "current"
    assert page.up == solved.show and room.asked == 0


OTHER_NUMBERS = (
    "Not drawn: exam question {} is still open, and these are not its numbers. Send it as it is "
    "in the exam. Only if this is an example of your own, send it again and say that it is one."
)
STANDS_FOR = {
    "es": written("Una torta tiene 8 tajadas y se comen 3.", "¿Qué parte se comió?"),
    "en": written("A tank holds 80 liters and 30 leak out.", "How many liters are left?"),
}


@pytest.mark.parametrize(
    ("language", "complains"),
    [
        ("es", "No veo la pregunta."),
        ("es", "Esa no es la pregunta."),
        ("en", "I can't see the question."),
        ("en", "Show me the question."),
    ],
)
async def test_a_drawing_that_stands_for_the_open_question_has_its_numbers(
    language, complains, caplog
):
    still_open, card = OPEN[language][0][1], STANDS_FOR[language]
    tutor, drawn, _ = reviewing(still_open, language=language)
    await spoken(tutor, Session(), complains)
    before = list(drawn)
    caplog.set_level("INFO")

    refused = await tool(tutor, "show")(dict(card))
    assert refused == OTHER_NUMBERS.format(still_open.number) and drawn == before
    assert "drawing with other numbers than the exam's refused" in caplog.text
    assert card["lines"][0] not in caplog.text

    # Once a turn: it may be an example.
    assert await tool(tutor, "show")(dict(card)) == SHOWN
    assert drawn == [*before, card]


@pytest.mark.parametrize(
    ("drawn", "said", "refused"),
    [
        # It calls itself the question.
        ({**STANDS_FOR["es"], "title": "Pregunta 5"}, "No sé.", True),
        ({**CAKE.show, "title": "Pregunta 5"}, "No veo la pregunta.", False),
        # An easier one, as help, or one they asked for.
        (STANDS_FOR["es"], "No sé.", False),
        (STANDS_FOR["es"], "No entiendo la pregunta.", False),
        (STANDS_FOR["es"], "Muéstrame un ejemplo parecido a la pregunta.", False),
        # A part of it, a sum and another question.
        (written("Una torta tiene 4 tajadas."), "No veo la pregunta.", False),
        (written("3 × 8 = ?"), "No veo la pregunta.", False),
        (BOXES.show, "No veo la pregunta.", False),
    ],
)
def test_only_what_stands_for_the_open_question_needs_its_numbers(drawn, said, refused):
    note = Review((BOXES, CAKE), 1).other_numbers(drawn, said, "es")
    assert note == (OTHER_NUMBERS.format(5) if refused else "")


# Regression: #963. «La torta» of the question was taken for a pizza that the screen did not
# show, and the model was told to draw one: it made up its numbers.
@pytest.mark.parametrize(
    ("drawn", "said", "asked"),
    [
        (CAKE.show, "La pregunta de la torta está en la pantalla.", False),
        (CAKE.show, "¿Qué parte de la torta se comió?", False),
        # Said to be drawn, or with another drawing up, it has to be.
        (CAKE.show, "Aquí tienes la torta. ¿Qué parte de la torta se comió?", True),
        ({"kind": "exercise", "lines": ["7 × 6 = ?"]}, "Ahora sí, la pregunta de la torta.", True),
    ],
)
def test_what_the_open_question_names_is_on_its_card(drawn, said, asked):
    question = Review((BOXES, CAKE), 1).on_its_card(said, "es", drawn)
    state = backing.State(
        showing="exercise",
        drawn=drawn,
        screen=True,
        tools=frozenset({"show"}),
        language="es",
        question=question,
    )
    told = backing.resolve(said, state, asked_again=False)
    assert isinstance(told, backing.Again) if asked else told == said
