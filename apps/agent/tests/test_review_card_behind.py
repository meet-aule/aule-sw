"""A drawing the exam put up goes off the board once its step is behind and the reply
goes on to something else, whatever its numbers (``Tutor._leaves_the_exams_drawing``): a question
already solved, and what is right of the tutor's mistake. Every case is invented."""

from dataclasses import replace

import pytest
from test_board import Page, written
from test_board_in_free_practice import goes_on
from test_question_put_again import looking_back
from test_review import BOXES, MISSING, NEEDED, SHARED, reviewing
from test_tutor import tool
from test_written import ALIKE, hears, no_wait  # noqa: F401

from aule_agent import board_refresh
from aule_agent.review import Question, Review, is_lost
from aule_agent.tutor import SHOWN
from aule_agent.written import Alike, Teach, Written

MARBLES = Question(
    3,
    "Hay 14 canicas rojas y 21 azules. ¿Cuántas hay en total?",
    "35",
    show=written("Hay 14 canicas rojas y 21 azules.", "¿Cuántas hay en total?"),
)
BIGGER = Question(3, "¿Cuál es mayor, 3/4 o 4/5?", "4/5", show=written("¿3/4 o 4/5?"))
EN_MARBLES = Question(
    3,
    "There are 14 red marbles and 21 blue ones. How many are there?",
    "35",
    show=written("There are 14 red marbles and 21 blue ones.", "How many are there?"),
)
EN_BIGGER = Question(3, "Which is bigger, 3/4 or 4/5?", "4/5", show=written("3/4 or 4/5?"))
# The one still to come, which nobody has asked about yet.
TO_COME = {
    "es": MISSING,
    "en": replace(NEEDED, show=written("Rosa has 27 stickers and wants to reach 45.")),
}

# What is right of a mistake of the tutor's, as its card tells it: with no number at all,
# and with some that any other exercise may have.
WINNER = written("El ganador es el rojo.", "Es el que tiene más puntos, no cuántos puntos tiene.")
CENTS = written("Son 207 centavos: 200 de los 2 soles y 7 más.")
EN_WINNER = written("The winner is red.", "It has more points: it is not how many points it has.")
EN_CENTS = written("It is 207 cents: 200 from the 2 dollars and 7 more.")
MISTAKE = {
    "es": Teach(
        "Yo digo que el ganador es 9.",
        "¿El ganador es un equipo o un número?",
        "El ganador es el rojo: es el que tiene más puntos.",
        "el rojo",
        ("rojo",),
        written("Aule lo intenta: ¿está bien?", "El ganador es 9."),
    ),
    "en": Teach(
        "I say the winner is 9.",
        "Is the winner a team or a number?",
        "The winner is red: it is the one with more points.",
        "red",
        ("red",),
        written("Aule tries: is it right?", "The winner is 9."),
    ),
}
EN_ALIKE = Alike(
    "Ana shares 15 pencils among 3 friends. How many does each get?",
    "5",
    "",
    (),
    written("Ana shares 15 pencils among 3 friends."),
)
CORRECTS = {
    "es": (BOXES, ALIKE, ("24", "15", "No, es el rojo.")),
    "en": (SHARED, EN_ALIKE, ("Six.", "Five.", "No, it is red.")),
}
# What the student says once it is told: with it the exam is over, or stays there.
CLEAR = {"es": "Sí, clarísimo.", "en": "Yes, very clear."}
NOT_THE_NEXT = {
    "es": "No, quiero practicar otra cosa.",
    "en": "No, I want to practice something else.",
}
FRACTIONS = {"es": "Quiero practicar fracciones.", "en": "I want to practice fractions."}


async def told_what_is_right(language, card, *, over):
    """The card of what is right up, as the tutor's mistake was corrected, and what the
    student answers to it."""
    page, (question, alike, turns) = Page(), CORRECTS[language]
    teach = replace(MISTAKE[language], show_truth=card)
    first = replace(question, written=Written({}, "", alike, teach))
    after = () if over else (TO_COME[language],)
    tutor, _, _ = reviewing(first, *after, language=language, board_exchange=page.exchange)
    for said in turns:
        await hears(tutor, said)
    assert page.up == card and tutor._review.step == "truth"
    return tutor, page, (CLEAR if over else NOT_THE_NEXT)[language]


async def solved(language, question, *, over):
    """A question of the exam just answered right, with its card up."""
    page, after = Page(), () if over else (TO_COME[language],)
    tutor, _, _ = reviewing(question, *after, language=language, board_exchange=page.exchange)
    page.up = question.show
    tutor._showing, tutor._drawn = "exercise", dict(question.show)
    more = {"es": "¡Muy bien! ¿Quieres seguir?", "en": "Very good! Do you want to go on?"}
    # That goes on to nothing yet.
    assert await goes_on(tutor, question.right, more[language]) == more[language]
    assert page.up == question.show and tutor._review.reached
    return tutor, page


# Regression: #973. The card of what is right stayed for eleven turns under other
# exercises: it had no number to compare, or the exam was not over and it was its own.
@pytest.mark.parametrize("over", [True, False])
@pytest.mark.parametrize(
    ("language", "card", "said", "up"),
    [
        (
            "es",
            WINNER,
            "Vamos. Tengo 1/5 de una cinta y me dan 3/5 más. ¿Qué fracción tengo ahora?",
            None,
        ),
        (
            "es",
            WINNER,
            "Tienes 2/7 de una cinta y te dan 4/7 más. ¿Qué fracción tienes ahora?",
            None,
        ),
        ("es", CENTS, "Sigamos con las sillas: 14 filas de 11 sillas. ¿Cuántas hay?", None),
        ("es", CENTS, "Vamos a practicar: ¿cuánto es 7 × 9?", written("7 × 9 = ?")),
        (
            "en",
            EN_WINNER,
            "Let's go. I have 1/5 of a ribbon and I get 3/5 more. What fraction do I have now?",
            None,
        ),
        (
            "en",
            EN_CENTS,
            "Let's go on with the chairs: 14 rows of 11 chairs. How many are there?",
            None,
        ),
        ("en", EN_CENTS, "Let's practice: what is 7 × 9?", written("7 × 9 = ?")),
    ],
)
async def test_the_card_of_what_is_right_goes_off(language, card, said, up, over, caplog):
    tutor, page, answer = await told_what_is_right(language, card, over=over)
    caplog.set_level("INFO")

    assert await goes_on(tutor, answer, said) == said
    assert tutor._review.done is over
    assert page.up == up == tutor._drawn
    assert said not in caplog.text and card["lines"][0] not in caplog.text


# Regression: #973. The card of a question already solved stayed for the practice after it,
# and the student answered it again.
@pytest.mark.parametrize("over", [True, False])
@pytest.mark.parametrize(
    ("language", "question", "said", "up"),
    [
        ("es", MARBLES, "Vamos a practicar: ¿cuánto es 1/3 + 1/4?", written("1/3 + 1/4 = ?")),
        (
            "es",
            MARBLES,
            "Usas 1/3 de una cinta y luego 1/4. ¿Qué fracción de la cinta usaste?",
            None,
        ),
        # It names its marbles, or has one of its numbers, by chance.
        ("es", MARBLES, "Repartes 48 canicas entre 6 amigos. ¿Cuántas le tocan a cada uno?", None),
        ("es", MARBLES, "Practiquemos: ¿cuánto es 14 × 3?", written("14 × 3 = ?")),
        ("es", BIGGER, "Vamos a practicar: ¿cuánto es 1/3 + 1/4?", written("1/3 + 1/4 = ?")),
        ("es", BIGGER, "Practiquemos: ¿cuánto es 3/4 + 1/4?", written("3/4 + 1/4 = ?")),
        ("es", BIGGER, "¿Qué fracción es mayor, 1/3 o 1/4?", None),
        ("en", EN_MARBLES, "Let's practice: what is 1/3 + 1/4?", written("1/3 + 1/4 = ?")),
        (
            "en",
            EN_MARBLES,
            "You use 1/3 of a ribbon and then 1/4. What fraction of the ribbon did you use?",
            None,
        ),
        ("en", EN_MARBLES, "You share 48 marbles among 6 friends. How many does each get?", None),
        ("en", EN_BIGGER, "Let's practice: what is 3/4 + 1/4?", written("3/4 + 1/4 = ?")),
        ("en", EN_BIGGER, "Which fraction is bigger, 1/3 or 1/4?", None),
    ],
)
async def test_the_card_of_a_solved_question_goes_off(language, question, said, up, over):
    tutor, page = await solved(language, question, over=over)

    assert await goes_on(tutor, FRACTIONS[language], said) == said
    assert tutor._review.done is over
    assert page.up == up == tutor._drawn


# Regression: #973. Over a solved question they had asked to see, with another one still
# open, an exercise of neither left the solved one there.
@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "Bien. Antes, una cuenta: ¿cuánto es 7 por 9?"),
        ("en", "Good. First, a quick one: what is 7 times 9?"),
    ],
)
async def test_the_drawing_of_the_open_question_comes_in_its_place(language, said):
    tutor, page, (_, still_open) = await looking_back(language)

    assert await goes_on(tutor, {"es": "Ah, ya.", "en": "Oh, okay."}[language], said) == said
    assert page.up == still_open.show == tutor._drawn


@pytest.mark.parametrize("over", [True, False])
@pytest.mark.parametrize(
    ("language", "card", "said"),
    [
        ("es", WINNER, "¡Muy bien! ¿Quieres seguir?"),
        ("es", WINNER, "Claro. ¿Qué te gustaría practicar?"),
        ("es", WINNER, "Piensa: el rojo hizo 9 puntos y el azul 6. ¿Quién es el ganador?"),
        ("es", CENTS, "Dos soles son 200 centavos. ¿Cuánto es 200 más 7?"),
        ("es", CENTS, "¿Y cuántos centavos hay en 3 soles?"),
        ("en", EN_WINNER, "Very good! Do you want to go on?"),
        ("en", EN_WINNER, "Think: red got 9 points and blue got 6. Who is the winner?"),
        ("en", EN_CENTS, "And how many cents are there in 3 dollars?"),
    ],
)
async def test_the_card_of_what_is_right_stays_while_they_are_on_it(language, card, said, over):
    tutor, page, answer = await told_what_is_right(language, card, over=over)

    assert await goes_on(tutor, answer, said) == said
    assert page.up == card == tutor._drawn


@pytest.mark.parametrize("over", [True, False])
@pytest.mark.parametrize(
    ("language", "question", "said"),
    [
        ("es", MARBLES, "Mira las canicas. ¿Cuántas rojas hay?"),
        ("es", MARBLES, "Fíjate: ¿cuánto es 14 más 21?"),
        ("es", MARBLES, "¿Y si te regalan 5 canicas más?"),
        ("es", BIGGER, "¿Cómo supiste cuál es mayor?"),
        ("en", EN_MARBLES, "Look at the marbles. How many red ones are there?"),
        ("en", EN_MARBLES, "Look: what is 14 plus 21?"),
        ("en", EN_BIGGER, "How did you know which one is bigger?"),
    ],
)
async def test_the_card_of_a_solved_question_stays_while_they_are_on_it(
    language, question, said, over
):
    tutor, page = await solved(language, question, over=over)

    assert await goes_on(tutor, {"es": "Mmm.", "en": "Mmm."}[language], said) == said
    assert page.up == question.show == tutor._drawn


# Someone who did not get it is taken through it in smaller steps, with numbers that the
# card does not have: it goes once those are done.
@pytest.mark.parametrize(
    ("language", "question", "turns", "practice", "up"),
    [
        (
            "es",
            MARBLES,
            [
                ("No entiendo.", "Vamos por partes. ¿Cuánto es 10 más 20?"),
                ("Treinta.", "Muy bien. ¿Y cuánto es 4 más 1?"),
                ("Cinco.", "Eso es. ¿Quieres practicar algo más?"),
            ],
            ("Sí, por favor.", "¿Cuánto es 14 × 3?"),
            written("14 × 3 = ?"),
        ),
        # Right after a step, with numbers that may come of the card's: 7 is 21 less 14.
        (
            "es",
            MARBLES,
            [("No entiendo.", "Vamos por partes. ¿Cuánto es 10 más 20?")],
            ("Treinta.", "¡Muy bien! Hay 4 cajas con 7 lápices. ¿Cuántos lápices hay?"),
            None,
        ),
        (
            "es",
            MARBLES,
            [("No entiendo.", "Vamos por partes. ¿Cuánto es 10 más 20?")],
            ("Treinta.", "¡Muy bien! Ahora otra: ¿cuánto es 4 × 7?"),
            written("4 × 7 = ?"),
        ),
        (
            "en",
            EN_MARBLES,
            [
                ("I don't understand.", "Let's go by parts. What is 10 plus 20?"),
                ("Thirty.", "Very good. And what is 4 plus 1?"),
                ("Five.", "That's it. Do you want to practice something else?"),
            ],
            ("Yes, please.", "What is 14 × 3?"),
            written("14 × 3 = ?"),
        ),
        (
            "en",
            EN_MARBLES,
            [("I don't understand.", "Let's go by parts. What is 10 plus 20?")],
            ("Thirty.", "Very good! There are 4 boxes with 7 pencils. How many pencils are there?"),
            None,
        ),
    ],
)
async def test_smaller_steps_of_it_leave_it_up(language, question, turns, practice, up):
    tutor, page = await solved(language, question, over=True)
    for said, reply in turns:
        assert await goes_on(tutor, said, reply) == reply
        assert page.up == question.show

    assert await goes_on(tutor, *practice) == practice[1]
    assert page.up == up == tutor._drawn


# Taken off, it is still theirs to see, and it stays while they look at it.
@pytest.mark.parametrize("over", [True, False])
@pytest.mark.parametrize(
    ("language", "question", "practice", "asks", "looks"),
    [
        (
            "es",
            MARBLES,
            "Repartes 48 canicas entre 6 amigos. ¿Cuántas le tocan a cada uno?",
            "¿Me muestras otra vez la de las canicas rojas?",
            "¿Cuántas canicas rojas ves?",
        ),
        (
            "en",
            EN_MARBLES,
            "You share 48 marbles among 6 friends. How many does each get?",
            "Can you show me the one about the red marbles again?",
            "How many red marbles do you see?",
        ),
    ],
)
async def test_it_comes_back_when_they_ask_to_see_it(
    language, question, practice, asks, looks, over
):
    tutor, page = await solved(language, question, over=over)
    await goes_on(tutor, FRACTIONS[language], practice)
    assert page.up is None

    await hears(tutor, asks, looks)
    assert await tool(tutor, "show")(dict(question.show)) == SHOWN
    assert page.up == question.show
    assert await goes_on(tutor, "Mmm.", looks) == looks
    assert page.up == question.show == tutor._drawn


async def test_so_does_the_card_of_what_is_right():
    tutor, page, answer = await told_what_is_right("es", CENTS, over=False)
    await goes_on(tutor, answer, "Sigamos con las sillas: 14 filas de 11 sillas. ¿Cuántas hay?")
    assert page.up is None

    await hears(tutor, "¿Me muestras otra vez la de los centavos?", "Claro.")
    assert await tool(tutor, "show")(dict(CENTS)) == SHOWN
    assert page.up == CENTS


PRICES = written("Un lápiz cuesta S/ 1,50 y un borrador S/ 0,80.", "¿Cuánto pagas por los dos?")
FIELD = {"kind": "rectangle", "width": 5, "height": 3, "unit": "cm"}


@pytest.mark.parametrize(
    ("language", "drawn", "said", "goes"),
    [
        # An example of its own numbers, and one that shares some by chance.
        ("es", PRICES, "Un cuaderno cuesta S/ 4,20 y pagas con S/ 10. ¿Cuánto te dan?", "away"),
        ("es", PRICES, "¿Cuánto es 1,50 + 2,25?", "away"),
        ("es", PRICES, "¿Cuál es el doble de 35?", "away"),
        ("es", PRICES, "¿Y si compras 2 lápices?", "on it"),
        ("es", PRICES, "¿Cuánto es S/ 1,50 más S/ 0,80?", "on it"),
        ("es", FIELD, "¿Cuánto es 5 por 3?", "on it"),
        ("es", FIELD, "Hay 6 filas de 7 sillas. ¿Cuántas sillas hay?", "away"),
        # Told to look at another drawing, with nothing asked.
        ("es", CENTS, "Mira el dibujo de 10 filas de 11.", "away"),
        ("es", CENTS, "Mira la pizarra con calma.", ""),
        # The number of a question, or of how many, is no exercise.
        ("es", WINNER, "¿Vamos con la 5?", ""),
        ("es", WINNER, "¿Hacemos 3 más?", ""),
        ("es", WINNER, "¿Por qué pusiste 9?", ""),
        ("en", EN_WINNER, "Shall we do 3 more?", ""),
        ("en", EN_CENTS, "Look at the drawing of 10 rows of 11.", "away"),
    ],
)
def test_where_a_reply_goes_from_a_step_that_is_over(language, drawn, said, goes):
    assert board_refresh.heads(drawn, said, language) == goes


WORDED = replace(BOXES, written=Written({}, "", ALIKE, replace(MISTAKE["es"], show_truth=WINNER)))
ONE = (WORDED,)
TWO = (WORDED, MISSING)


@pytest.mark.parametrize(
    ("review", "drawn", "behind"),
    [
        (Review(TWO), BOXES.show, False),
        (Review(TWO, step="alike"), BOXES.show, True),
        (Review(TWO, step="alike"), ALIKE.show, False),
        (Review(TWO, reached=True, step="teach"), ALIKE.show, True),
        (Review(TWO, reached=True, step="teach"), MISTAKE["es"].show, False),
        (Review(TWO, reached=True, step="truth"), MISTAKE["es"].show, True),
        (Review(TWO, reached=True, step="truth"), WINNER, True),
        # Still to come, or over with the exam, and one that is not the exam's.
        (Review(TWO, reached=True, step="truth"), MISSING.show, False),
        (Review(TWO, 1), MISSING.show, False),
        (Review(TWO, 2), MISSING.show, True),
        (Review(ONE, 1), WINNER, True),
        (Review(ONE, 1), written("7 × 9 = ?"), False),
        # Without anything written, it is over as soon as it is answered.
        (Review((BOXES,)), BOXES.show, False),
        (Review((BOXES,), reached=True), BOXES.show, True),
    ],
)
def test_which_drawings_of_the_exam_are_behind(review, drawn, behind):
    assert review.is_behind(drawn, "es") is behind


@pytest.mark.parametrize(
    ("language", "words", "lost"),
    [
        ("es", "No.", True),
        ("es", "Más o menos.", True),
        ("es", "No entiendo por qué.", True),
        ("en", "Not really.", True),
        ("en", "I don't get it.", True),
        ("es", "Sí, clarísimo.", False),
        ("es", "No, quiero practicar otra cosa.", False),
        ("en", "No, thanks.", False),
    ],
)
def test_who_did_not_get_it_is_told_from_who_wants_something_else(language, words, lost):
    assert is_lost(words, language) is lost
