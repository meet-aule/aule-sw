"""The right answer of the exam's question, said with its reason or with a doubt, and the
tutor's yes to it. Every case is invented."""

import pytest
from test_checks import spoken
from test_review import CAKE, reviewing
from test_tutor import Session
from test_written import hears, no_wait  # noqa: F401

from aule_agent import claims
from aule_agent.review import Question, Rest, Review

MODE = Question(4, "Las edades son: 12, 14, 13, 14, 15, 14. ¿Cuál es la moda?", "14", ("12", "14"))
THREES = Question(4, "Las edades son: 3, 5, 3, 14, 3. ¿Cuál es la moda?", "3", ("3", "5", "14"))
MODE_EN = Question(4, "The ages are: 12, 14, 13, 14, 15, 14. What is the mode?", "14")
TIMES = Question(4, "Las edades son: 12, 14, 13, 14, 14. ¿Cuántas veces sale la moda?", "3")
WHICH = Question(4, "¿Qué fracción es mayor, 2/5 o 3/4?", "3/4", ("2/5", "3/4"))
MEAN = Question(4, "Ana leyó 7, 9, 8 y 12 páginas. ¿Cuántas leyó en promedio por día?", "9")
BOXES = Question(4, "Hay 4 cajas con 6 lápices cada una. ¿Cuántos lápices hay?", "24", ("10", "24"))
VOTES = Question(4, "Rojo tiene 5 votos, azul 7 y verde 2. ¿Cuál es la moda?", "azul")


def heard(said, question, language="es", since="¿Cómo la pensaste?"):
    return Review((question,)).heard(said, since, language)


# --- the mode -----------------------------------------------------------------------


# Regression: #992. A reason with no «porque» left the answer unread.
@pytest.mark.parametrize(
    ("question", "language", "said"),
    [
        (MODE, "es", "es 14, sale 3 veces"),
        (MODE, "es", "es 14, sale más veces"),
        (MODE, "es", "es 14, se repite más"),
        (MODE, "es", "14, hay 3"),
        (MODE, "es", "el 14 es el que más se repite"),
        (MODE, "es", "el que más se repite es 14"),
        (THREES, "es", "es 3, sale 3 veces"),
        (MODE_EN, "en", "it's 14, it comes up 3 times"),
        (MODE_EN, "en", "14 is the one that comes up the most"),
        (TIMES, "es", "sale 3 veces"),
    ],
)
def test_the_mode_is_read_with_how_often_it_is_there(question, language, said):
    assert heard(said, question, language).reached


@pytest.mark.parametrize(
    ("question", "said"),
    [
        # How many times is not which one.
        (THREES, "es 14, sale 3 veces"),
        (THREES, "5, hay 3"),
        (THREES, "es 14, está 3 veces"),
        (MODE, "es 12, sale 14 veces"),
        (MODE, "15 es el que más se repite"),
        (MODE, "14 no es el que más se repite"),
        (MODE, "14 es el que menos se repite"),
        (MODE, "14 y 15 son los que más se repiten"),
        (MODE, "es 14, sale 3 veces. mejor 15"),
        (MODE, "es 14, sale 3 veces, no, es 12"),
        (MODE, "es 14, sale 3 veces, pero 12 también"),
        (MODE, "es 14, pero 15 también"),
        (MODE, "es 14, pero también 15"),
        (WHICH, "3/4 es mayor, pero 2/5 también"),
        (TIMES, "es 14, se repite más"),
    ],
)
def test_how_often_or_another_beside_it_is_not_the_mode(question, said):
    assert not heard(said, question).reached


# --- a doubt of the reason, and one of the answer -------------------------------------


# Regression: #992. The doubt was of the reason, and the answer was asked for again.
@pytest.mark.parametrize(
    "said",
    [
        "mmm creo que 3/4?? porque el cuarto es más grande que el quinto... pero no sé si eso "
        "sirve ¿o no?",
        "3/4 es mayor, no sé si está bien explicado",
        "3/4 es mayor. a 3/4 le falta 1/4. no sé si se hace así",
        "3/4 es mayor, pero no entiendo lo de los pedazos",
        "creo que cada parte es más grande si la cortas en 4 porque son menos pedazos?? "
        "entonces 3/4 es mayor?",
    ],
)
def test_a_doubt_of_the_reason_leaves_the_answer(said):
    assert heard(said, WHICH).reached
    turned = said.replace("3/4", "2/5")
    assert not heard(turned, WHICH).reached


@pytest.mark.parametrize(
    "said",
    [
        "3/4, pero no sé",
        "3/4, pero no sé si es 3/4",
        "3/4 es mayor, no sé si está bien",
        "¿2/5 es más grande?? ¿o 3/4??",
        "entonces 3/4?? pero 2/5 tiene más... no sé",
    ],
)
def test_a_doubt_of_the_answer_does_not(said):
    now = heard(said, WHICH)
    assert not now.reached and now.named


SHARE = Question(4, "Me tocan 3/8 de una torta. ¿Qué parte es?", "3/8", ("3/8", "3/16", "6/8"))
ANGLE = Question(4, "¿Qué ángulo es el de 120 grados?", "obtuso", ("agudo", "recto", "obtuso"))


# Regression: #992. What came after the «porque» was not read at all.
@pytest.mark.parametrize(
    ("question", "said", "right"),
    [
        (SHARE, "3/8, porque el 8 no cambia, digo 3/16", False),
        (SHARE, "3/8 porque el 8 no cambia, no, es 3/16", False),
        (SHARE, "3/8 porque el 8 no cambia. mejor 6/8", False),
        (SHARE, "3/16 porque el 8 cambia, digo 3/8", True),
        (ANGLE, "obtuso porque pasa de 90, digo recto", False),
        (BOXES, "24, porque es 4 por 5, digo 6", True),
        (SHARE, "3/8 porque el 8 no cambia y no es 3/16", True),
        (SHARE, "3/8 porque el 8 no cambia, digo yo", True),
        (ANGLE, "obtuso porque pasa de 90, no es recto", True),
        (MODE, "14 porque sale 2 veces, digo 3 veces", True),
    ],
)
def test_what_corrects_it_after_the_reason_is_what_they_say(question, said, right):
    assert heard(said, question).reached is right


def test_so_it_is_after_a_because():
    share = Question(4, "I get 3/8 of a pie. How much is it?", "3/8")
    assert heard("3/8 because the 8 stays the same", share, "en").reached
    assert not heard("3/8 because the 8 stays, I mean 3/16", share, "en").reached


def test_the_mean_is_their_total_shared_out():
    said, asked = "son 4 páginas?? entonces 36 entre 4... es 9??", "¿Qué haces con los 36?"
    now = heard(said, MEAN, since=asked)
    assert now.verified(claims.check(said, [], [asked], "es").facts, asked, "es").reached
    # Another sum that comes to the same.
    other = claims.check("5 más 4 es 9", [], [asked], "es").facts
    assert not heard("5 más 4 es 9", MEAN).verified(other, asked, "es").reached


# --- the tutor's yes ------------------------------------------------------------------

DOUBTED = (
    "mmm creo que el 15 es mayor? entonces 3/4 sí? no estoy seguro",
    "mmm creo que 2/5? ... ah no, 15 es más que 8 entonces 3/4? no estoy seguro",
)


def says_yes(said, reply, question, language="es"):
    """Whether the reply closes the question, as it is said and as their next turn
    finds it."""
    now = heard(said, question, language)
    assert not now.reached
    closes = now.confirmed_by(reply, language).reached
    assert now.heard("ya", reply, language).reached is closes
    return closes


# Regression: #992. The question stayed open, and its drawing up, for forty turns.
@pytest.mark.parametrize("said", DOUBTED)
@pytest.mark.parametrize(
    ("reply", "closes"),
    [
        ("Sí, Ana, 15 es mayor que 8, y por eso 3/4 es la fracción mayor.", True),
        ("Sí, Ana, 3/4 es la mayor.", True),
        ("¡Sí! 3/4 es mayor que 2/5. ¿Vamos con la siguiente?", True),
        ("¡Genial, Ana! 3/4 es la fracción mayor.", True),
        ("Sí, Ana, 2/5 es igual a 8/20, no 6/20.", False),
        ("Sí, 3/4 es igual a 15/20. ¿Y 2/5?", False),
        ("Sí, 15 es más que 8. ¿Entonces cuál es mayor?", False),
        ("Sí, ¿3/4 es la mayor?", False),
        ("Si 3/4 es la mayor, dime por qué.", False),
        ("Sí, dices que 3/4 es la mayor.", False),
        ("Sí, 3/4 no es la mayor.", False),
        ("Casi: 3/4 es la mayor.", False),
        ("Sí, 2/5 es la mayor.", False),
    ],
)
def test_the_tutors_yes_closes_what_they_said_in_doubt(said, reply, closes):
    assert says_yes(said, reply, WHICH) is closes


@pytest.mark.parametrize(
    ("said", "question", "language", "reply", "closes"),
    [
        ("mmm 14 creo que se repite, no sé bien", MODE, "es", "Sí, la moda es 14.", True),
        ("mmm 14 creo que se repite, no sé bien", MODE, "es", "Sí, es 14: sale 3 veces.", True),
        ("mmm 14 creo que se repite, no sé bien", MODE, "es", "Sí, el 14 sale 3 veces.", False),
        ("mmm 14 creo que se repite, no sé bien", MODE, "es", "Sí, 14 está en la lista.", False),
        ("mmm 14 creo que se repite, no sé bien", MODE, "es", "Sí, vamos bien.", False),
        ("mmm 14 I guess, not sure", MODE_EN, "en", "Yes, the mode is 14.", True),
        ("mmm 14 I guess, not sure", MODE_EN, "en", "Very good, Sara! It is 14.", True),
        ("mmm 14 I guess, not sure", MODE_EN, "en", "Good job! It's 14.", True),
        ("mmm 14 I guess, not sure", MODE_EN, "en", "You're right, it is 14.", True),
        ("mmm 14 I guess, not sure", MODE_EN, "en", "Very good question! It is 14.", False),
        ("24? no sé", BOXES, "es", "Sí, son 24 lápices.", True),
        ("24? no sé", BOXES, "es", "Sí, 24 es un número par.", False),
        ("creo que azul? no sé", VOTES, "es", "Sí, azul.", True),
        ("creo que azul? no sé", VOTES, "es", "Sí, azul tiene 7 votos.", False),
    ],
)
def test_so_does_a_yes_that_says_it_as_the_answer(said, question, language, reply, closes):
    assert says_yes(said, reply, question, language) is closes


def test_a_yes_says_nothing_of_an_answer_they_did_not_name():
    now = heard("no sé cuál es la moda", MODE)
    assert not now.confirmed_by("Sí, la moda es 14.", "es").reached


# --- two answers, and those they missed -----------------------------------------------

GEESE = Question(
    4, "Hay 14 patos y el doble de gansos. ¿Cuántos gansos hay?", "28", ("7", "16", "28")
)
WHICH_ONE = "Me diste dos respuestas. ¿Con cuál te quedas?"


# Regression: #992. The first of their two sums was right, and the question was closed.
@pytest.mark.parametrize(
    "said",
    [
        "14 por 2 es 28 creo?? o son 16 sumando 14+2",
        "son 16 sumando 14 más 2, o 28 si es 14 por 2",
        "14 + 2 = 16 o 14 x 2 = 28",
        "14 por 2 da 28 ¿o es 16?",
    ],
)
def test_of_two_sums_with_neither_chosen_code_asks_which(said):
    now = heard(said, GEESE)
    facts = claims.check(said, [], [], "es").facts
    assert now.verified(facts, "¿Cómo la pensaste?", "es") is now and not now.reached
    assert now.passed("28", said, "es") == "either"
    asked, words = now.follows(hurry=False)
    assert words == WHICH_ONE and not asked.reached
    # What they choose then is their answer.
    assert asked.heard("28", words, "es").reached
    assert not asked.heard("16", words, "es").reached


@pytest.mark.parametrize(
    "said",
    [
        "son 16, no, 28",
        "¿16 o 28? 14 por 2 es 28",
        "14 por 2 es 28 o 14 más 14 es 28",
        "14 más 14 es 28, o sea 28",
    ],
)
def test_one_that_they_settle_on_counts(said):
    now = heard(said, GEESE)
    assert now.reached and not now.torn


def test_two_that_are_both_wrong_are_the_tutors_to_answer():
    for said in ("14 + 2 es 16 o 14 + 3 es 17", "28 o 16", "no sé si 14 por 2 o 14 más 2"):
        now = heard(said, GEESE)
        assert not (now.torn or now.reached), said


# Regression: #992. «¿Quieres que paremos por hoy?» was what answered it.
@pytest.mark.parametrize(
    ("said", "language", "says_so"),
    [
        ("sí creo. y las que fallé?? no me acuerdo cuáles eran", "es", "Ya vimos la que fallaste"),
        ("sí. ¿y las otras que fallé? no sé cuáles eran", "es", "Ya vimos la que fallaste"),
        ("yes. what about the ones I missed? I don't remember", "en", "We went over the one"),
        ("ya entendí las que fallé. ¿seguimos?", "es", ""),
        ("no quiero ver las que fallé. ¿jugamos?", "es", ""),
    ],
)
def test_those_they_missed_may_be_asked_for_beside_something_else(said, language, says_so):
    seen = Review((GEESE,), 1, rest=Rest(later=frozenset()))
    _, words = seen.heard(said, "¿Quedó claro?", language).follows(hurry=False)
    assert words.startswith(says_so) if says_so else not words


async def test_in_a_session_code_asks_which_and_marks_neither():
    tutor, _, marked = reviewing(GEESE, CAKE)
    assert await hears(tutor, "14 por 2 es 28 creo?? o son 16 sumando 14+2") == WHICH_ONE
    assert marked == [] and not tutor._review.reached
    await hears(tutor, "28", "¡Eso es, son 28 gansos!")
    assert len(marked) == 1 and tutor._review.reached


async def test_in_a_session_none_left_is_said_and_not_whether_to_stop():
    tutor, _, _ = reviewing(GEESE, rest=Rest(later=frozenset()))
    await spoken(tutor, Session(), "28")
    said = "Ya vimos la que fallaste: la 4. ¿Qué quieres practicar ahora?"
    assert await hears(tutor, "sí creo. y las que fallé?? no me acuerdo cuáles eran") == said
