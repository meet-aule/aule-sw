"""A yes to what the tutor has just offered gets that, and then the exam goes on where it was.

Over the exam the student asked for «filas y grupos iguales», the tutor offered an example of it,
and their yes was taken as one to the exam's next question. Only what was offered in the line just
before counts: «¿pasamos a la siguiente?» still goes there. Every question here is invented."""

import pytest
from test_a_story_of_the_tutors_own_in_the_exam import STORY, asked
from test_board import Page
from test_review import BOXES, CAKE, reviewing
from test_tutor import ScriptedChecker
from test_written import (  # noqa: F401
    CRATES,
    FIRST,
    NEXT_ONE,
    SECOND,
    TRUTH,
    follow,
    hears,
    no_wait,
)

from aule_agent.next_step import takes_the_offer
from aule_agent.review import THEY_SAID_YES, Review

ASKS = "¿Y las filas y grupos iguales?"
OFFER = "Claro. ¿Quieres que veamos un ejemplo?"
OR_NEXT = "¿Vemos un ejemplo, o pasamos a la siguiente?"
TO_THE_END = ("24", "15", "No, son 15.")


def after_the_mistake(*questions):
    """The session once what is right of the mistake was said, and its last words."""
    now, heard = follow(Review(questions), *TO_THE_END)
    assert (now.at, now.step) == (0, "truth")
    return now.heard(ASKS, heard[-1], "es")


# --- over the exam ----------------------------------------------------------------------


async def test_they_get_the_example_and_then_the_next_question():
    page, checker = Page(), ScriptedChecker(posed="Ask it.")
    options = {"checker": checker, "board_exchange": page.exchange}
    tutor, _, _ = reviewing(CRATES, CAKE, **options)
    assert await hears(tutor, "24") == FIRST
    assert await hears(tutor, "15") == SECOND
    assert (await hears(tutor, "No, son 15.")).endswith(TRUTH)
    up = list(page.drawn)

    assert await hears(tutor, ASKS, OFFER) == OFFER
    assert await hears(tutor, "Sí.", STORY["es"]) == STORY["es"]
    assert tutor._review.at == 0 and page.drawn == up and asked(checker, "pose") == ["4 × 3"]


async def test_a_yes_to_go_on_still_goes_to_the_next_question():
    page = Page()
    tutor, _, _ = reviewing(CRATES, CAKE, board_exchange=page.exchange)
    for said in TO_THE_END:
        await hears(tutor, said)
    asks = "Claro. ¿Pasamos a la siguiente?"
    assert await hears(tutor, ASKS, asks) == asks
    assert await hears(tutor, "Sí.") == NEXT_ONE
    assert page.drawn[-1] == CAKE.show


@pytest.mark.parametrize("questions", [(CRATES, CAKE), (CRATES,)])
@pytest.mark.parametrize(
    ("said", "line", "stays"),
    [
        ("Sí.", OFFER, True),
        ("sí, muéstrame", OFFER, True),
        ("un ejemplo", OR_NEXT, True),
        ("Sí.", OR_NEXT, False),
        ("la siguiente", OR_NEXT, False),
        ("Sí.", "¿Pasamos a la siguiente?", False),
        ("Sí.", "¿Quedó claro?", False),
    ],
)
def test_only_a_yes_to_the_offer_keeps_the_exam_there(questions, said, line, stays):
    now = after_the_mistake(*questions).heard(said, line, "es")
    assert (now.at, now.takes_offer) == ((0, True) if stays else (1, False))
    assert now.line.count(THEY_SAID_YES) == stays
    if stays:
        # The model gives it: code has nothing to say.
        assert now.follows(hurry=False) == (now, "")


# What the example asks waits for its answer, and then the exam goes on where it was.
@pytest.mark.parametrize("questions", [(CRATES, CAKE), (CRATES,)])
def test_after_the_example_the_exam_goes_on(questions):
    now = after_the_mistake(*questions).heard("Sí.", OFFER, "es")
    now = now.heard("12", STORY["es"], "es")
    assert (now.at, now.step, now.takes_offer) == (0, "truth", False)
    assert THEY_SAID_YES not in now.line
    assert now.heard("Sí.", "¡Eso es, son 12! ¿Seguimos con tu examen?", "es").at == 1


# The offer was two lines before: nothing of it is left in the last one.
def test_an_offer_of_before_does_not_count():
    now = after_the_mistake(CRATES, CAKE).heard("no sé", OFFER, "es")
    assert now.heard("Sí.", "Tranquilo. ¿Vamos con la pregunta 5?", "es").at == 1


# They have just said the right answer, and one more like it is written to come next.
def test_after_the_right_answer_it_comes_before_the_one_more_like_it():
    now = Review((CRATES, CAKE)).heard("24, ¿y por qué se multiplica?", CRATES.text, "es")
    line = "¡Muy bien, son 24! ¿Te lo muestro con un dibujo?"
    assert now.heard("Sí.", line, "es").follows(hurry=False)[1] == ""
    assert now.heard("Sí.", "¡Muy bien, son 24! ¿Seguimos?", "es").follows(hurry=False)[1]


# Over a question still open, it is no answer to it, and no turn at a loss.
def test_over_a_question_still_open_it_waits():
    now = Review((BOXES, CAKE)).heard("10", BOXES.text, "es").heard("Sí.", OFFER, "es")
    assert (now.at, now.reached, now.missed, now.takes_offer) == (0, False, 1, True)
    assert THEY_SAID_YES in now.line


# --- what is an offer, and what takes it -------------------------------------------------

OFFERS = [
    "¿Quieres que veamos un ejemplo?",
    "¿Te gustaría ver un ejemplo de filas y grupos iguales?",
    "¿Qué te parece si vemos un ejemplo?",
    "¿Te lo explico otra vez?",
    "¿Lo vemos con un dibujo?",
    "¿Quieres verlo en una tabla?",
    "¿Te muestro cómo se cuenta?",
    "¿Hacemos uno de filas y grupos iguales?",
    "¿Practicamos filas y grupos iguales?",
    "¿Quieres que veamos un ejemplo antes de la pregunta 5?",
    "Después vamos a la pregunta 5. ¿Quieres que veamos un ejemplo?",
    "¿Quieres un ejemplo o un dibujo?",
    "¿Quieres otro ejemplo?",
    "Would you like to see an example?",
    "Shall I show you with a drawing?",
    "Do you want me to explain it again?",
]
NO_OFFERS = [
    "¿pasamos a la siguiente?",
    "¿Vamos con la pregunta 5?",
    "¿Seguimos?",
    "¿Quedó claro?",
    "¿Vamos con una parecida?",
    "¿Quieres ver la siguiente?",
    "¿Quieres practicar con otra pregunta?",
    OR_NEXT,
    "¿Quieres que veamos un ejemplo? ¿O vamos con la pregunta 5?",
    "Un ejemplo son 3 filas. ¿Vamos con la pregunta 5?",
    # It asks it of them, or about what they saw.
    "¿Puedes explicarme cómo lo pensaste?",
    "¿Cuántos ves en el dibujo?",
    "¿Te ayudó el dibujo?",
    "Veamos un ejemplo.",
    "Shall we go to the next question?",
    "Can you explain it to me?",
]
TAKES = [
    "Sí.",
    "sí, por favor",
    "ya",
    "dale",
    "obvio",
    "me gustaría",
    "a ver",
    "muéstrame",
    "sí, pero con filas",
    "un ejemplo",
    "sí, el ejemplo y luego la 5",
]
TAKES_NOT = [
    "no",
    "no, gracias",
    "no quiero un ejemplo",
    "no, la siguiente",
    "mejor la siguiente",
    "vamos con la 5",
    "otra pregunta",
    "12",
    "no sé",
    "gracias",
]


def test_what_the_tutor_offers_to_do_is_told_from_what_it_asks():
    yes = {True: "yes", False: "sí"}
    taken = [line for line in OFFERS + NO_OFFERS if takes_the_offer(yes["¿" not in line], line)]
    assert taken == OFFERS


def test_a_yes_takes_it_and_a_no_or_an_answer_does_not():
    assert [said for said in TAKES + TAKES_NOT if takes_the_offer(said, OFFER)] == TAKES
