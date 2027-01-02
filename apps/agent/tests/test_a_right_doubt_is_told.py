"""A right result is told right before anything else, also when they only ask whether it is.

The tutor asked «En cada una de 4 cajas hay 7 lápices. ¿Cuántos hay?» over a question of the exam
still open, and «7, 14, 21, 28. ¿son 28 lápices?» was answered with praise of how they had counted
and the next question. Nobody told them that it is 28. Every name, number and problem here is
invented."""

from dataclasses import replace

import pytest
from test_a_right_answer_is_told_before_going_on import over_an_exam
from test_a_way_out_for_who_is_stuck import WELL_DONE
from test_review import CAKE
from test_review import written as card
from test_who_insists_is_read import goes_on
from test_written import no_wait  # noqa: F401

from aule_agent import claims, equal_groups, next_step
from aule_agent.next_step import LINES
from aule_agent.review import SOLVED, WHICH_OF_THEM, Question, Review
from aule_agent.written import Written

SHEETS = Question(
    5,
    "Hay 5 hojas con 4 dibujos en cada una. ¿Cuántos dibujos hay en total?",
    "20",
    ("9", "20", "16"),
    card("Hay 5 hojas con 4 dibujos en cada una.", "¿Cuántos dibujos hay?"),
)
HINT = "Ya no necesitas sumar los dos números: cuenta los grupos y multiplica."
HINTED = replace(SHEETS, written=Written({}, HINT))
IN_ENGLISH = Question(
    5,
    "There are 5 sheets with 4 drawings on each one. How many drawings are there in all?",
    "20",
    ("9", "20", "16"),
)
BOXES = "En cada una de 4 cajas hay 7 lápices. ¿Cuántos hay en total?"
TRAYS = "Ahora prueba una más: en cada una de 3 bandejas hay 9 galletas. ¿Cuántas hay?"
# Praise of the way, and on to something else.
BY_SEVENS = (
    "Contaste de siete en siete, así que tu conteo fue muy bien pensado. Ahora vamos a la pregunta "
    "5 de tu diagnóstico: hay 5 hojas con 4 dibujos en cada una. ¿Cuántos dibujos hay en total?"
)
BY_FOURS = (
    "Contaste de cuatro en cuatro, que es lo que pide la pregunta. Eso es muy buena estrategia. "
    f"{TRAYS}"
)


async def asked(tutor, asks):
    """After the tutor ``asks`` something of its own, over the exam."""
    assert await goes_on(tutor, "¿Podemos practicar un poco?", asks, asks) == asks
    return tutor


# Regression: #1070. A right result said as a doubt was never told right.
@pytest.mark.parametrize("reached", [False, True])
@pytest.mark.parametrize(
    "said",
    [
        "7, 14, 21, 28. son 28 lapices?",
        "7, 14, 21, 28. son 28 lapices",
        "son 28 lapices?",
        "7 y 7 y 7 y 7, 28. ¿son 28 lápices?",
    ],
)
async def test_the_practice_of_the_tutors_own_is_told_right_first(said, reached):
    tutor, marked = over_an_exam(SHEETS, CAKE, reached=reached)
    await asked(tutor, BOXES)

    assert await goes_on(tutor, said, BY_SEVENS) == f"{SOLVED['es']} {BY_SEVENS}"
    assert len(marked) == 1
    # It answers nothing of the exam.
    assert tutor._review.reached is reached or tutor._review.at == 1


@pytest.mark.parametrize(
    "said",
    [
        "4, 8, 12, 16, 20. son 20 dibujos?",
        "4, 8, 12, 16, 20. ¿son 20?",
        "4, 8, 12, 16, 20. son 20 dibujos",
        "4 y 4 y 4 y 4 y 4, 20. son 20 dibujos?",
        # The result is right, whatever they skipped on the way.
        "4, 8, 12, 15, 20. son 20 dibujos?",
        "son 20 dibujos?",
        "20",
    ],
)
async def test_the_question_of_the_exam_is_told_right_first(said):
    tutor, marked = over_an_exam(SHEETS, CAKE)

    assert await goes_on(tutor, said, BY_FOURS) == f"{SOLVED['es']} {BY_FOURS}"
    assert len(marked) == 1 and tutor._review.reached


# They leave nothing: it is answered, and then another one comes.
@pytest.mark.parametrize("said", ["20, otra porfa", "son 20?, otra porfa"])
async def test_who_asks_for_another_with_it_is_told_first(said):
    tutor, marked = over_an_exam(SHEETS, CAKE)

    assert await goes_on(tutor, said, TRAYS) == f"{SOLVED['es']} {TRAYS}"
    review = tutor._review
    assert (review.at, review.reached, review.unwanted, len(marked)) == (0, True, False, 1)


@pytest.mark.parametrize("said", ["9, 18, 27. son 27 galletas?", "27"])
async def test_what_comes_next_is_asked_after_telling_it(said):
    tutor, marked = over_an_exam(SHEETS, CAKE)
    await asked(tutor, TRAYS)

    # Told to say so, it goes on with the same.
    heard = await goes_on(tutor, said, HINT, HINT)
    assert heard == f"{SOLVED['es']} {HINT} {LINES['es']['open'][0]}"
    assert len(marked) == 1 and not tutor._review.reached


# The model gives the exam's answer away, and what is written for its question is said instead.
async def test_nor_is_it_lost_when_the_hint_of_the_exam_is_said_instead():
    tutor, _ = over_an_exam(HINTED, CAKE)
    await asked(tutor, TRAYS)

    heard = await goes_on(tutor, "9, 18, 27. son 27 galletas?", "Sí, 27. Y en las 5 hojas hay 20.")
    assert heard == f"{SOLVED['es']} {HINT} {LINES['es']['open'][0]}"


async def test_who_is_told_so_already_hears_it_once():
    tutor, _ = over_an_exam(SHEETS, CAKE)
    await asked(tutor, BOXES)
    assert await goes_on(tutor, "7, 14, 21, 28. son 28 lapices?", WELL_DONE) == WELL_DONE


# --- a wrong one is not -----------------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        "7, 14, 21, 28. son 29 lapices?",
        "7, 14, 21, 29. son 29 lapices?",
        "7, 14, 21. son 21 lapices?",
        "son 11 lapices?",
        "¿son 28 o 35?",
    ],
)
async def test_a_wrong_result_of_the_practice_is_not_told_right(said):
    tutor, marked = over_an_exam(SHEETS, CAKE)
    await asked(tutor, BOXES)

    look = "¿Cómo las contaste?"
    assert await goes_on(tutor, said, look, look) == look
    assert marked == [] and not tutor._review.reached


@pytest.mark.parametrize(
    "said",
    [
        "4, 8, 12, 16. son 16 dibujos?",
        "4, 8, 12, 16, 20, 24. son 24 dibujos?",
        "4, 8, 12, 16, 20. ¿son 20 o 24?",
        "4, 8, 12, 16, 20. ¿cuánto es?",
        "4 más 5 es 20?",
    ],
)
async def test_nor_is_one_of_the_exam(said):
    tutor, marked = over_an_exam(SHEETS, CAKE)

    # Of two answers, code asks which one it is.
    look = WHICH_OF_THEM["es"] if "o 24" in said else "¿Cómo los contaste?"
    assert await goes_on(tutor, said, look, look) == look
    assert marked == [] and not tutor._review.reached


# --- what each part reads ---------------------------------------------------------------


@pytest.mark.parametrize(
    "said", ["4, 8, 12, 16, 20. is it 20?", "4, 8, 12, 16, 20. are there 20 drawings?"]
)
def test_the_count_and_its_doubt_are_read_in_english_too(said):
    assert Review((IN_ENGLISH,)).heard(said, IN_ENGLISH.text, "en").reached


@pytest.mark.parametrize(
    ("language", "praise"),
    [
        ("es", "Tu conteo fue muy bien pensado."),
        ("es", "¡Muy bien pensado!"),
        ("es", "Contaste muy bien de siete en siete."),
        ("es", "Eso es muy buena estrategia."),
        ("es", "¡Excelente estrategia!"),
        ("es", "Esa es una forma genial de contar."),
        ("es", "Vas por el camino correcto."),
        ("en", "That was a great way to count."),
        ("en", "Nice strategy!"),
        ("en", "Great counting!"),
        ("en", "You have the right idea."),
    ],
)
def test_praise_of_the_way_does_not_tell_that_it_is_right(language, praise):
    assert not claims.takes(praise, "28", language)


@pytest.mark.parametrize(
    ("language", "told"),
    [
        ("es", "¡Muy bien! Buena estrategia."),
        ("es", "¡Eso es! Muy bien pensado."),
        ("es", "¡Muy bien! De siete en siete."),
        ("es", "Sí, son 28. Eso es muy buena estrategia."),
        ("es", "Esa es la respuesta correcta, y una gran idea."),
        ("en", "That's right, and a great way to count."),
        ("en", "Great job! Nice strategy."),
    ],
)
def test_beside_it_what_tells_it_still_does(language, told):
    assert claims.takes(told, "28", language)


EACH_FIRST = [
    ("es", "En cada una de 4 cajas hay 7 lápices. ¿Cuántos hay en total?"),
    ("es", "En cada una de las 4 cajas hay 7 lápices. ¿Cuántos lápices hay?"),
    ("es", "Cada una de 4 cajas tiene 7 lápices. ¿Cuántos lápices hay en total?"),
    ("es", "Hay 7 lápices en cada una de 4 cajas. ¿Cuántos hay?"),
    ("es", "Ahora prueba una más: en cada una de 4 cajas hay 7 lápices. ¿Cuántos hay?"),
    ("es", "Prueba una más: hay 4 cajas con 7 lápices en cada una. ¿Cuántos hay?"),
    ("en", "In each of 4 boxes there are 7 pencils. How many are there in all?"),
    ("en", "Each of the 4 boxes has 7 pencils. How many pencils are there?"),
    ("en", "There are 7 pencils in each of 4 boxes. How many pencils are there?"),
    ("en", "Now try one more: in each of 4 boxes there are 7 pencils. How many are there?"),
]


@pytest.mark.parametrize(("language", "story"), EACH_FIRST)
def test_a_story_that_begins_with_each_is_read(language, story):
    assert equal_groups.told_alone(story, language) == "4 × 7"


@pytest.mark.parametrize(
    "story",
    [
        "En cada una de 4 cajas hay 7 lápices. ¿Cuántas cajas hay?",
        "En cada una de 4 cajas hay 7 lápices. ¿Cuántos hay en una?",
        "En cada una de 4 cajas hay 7 lápices y una más vacía. ¿Cuántos hay?",
        "En cada una de 4 cajas hay 7 lápices. Si sacas uno, ¿cuántos quedan?",
        "En una de 4 cajas hay 7 lápices. ¿Cuántos hay?",
        "Hay 4 cajas con 7 lápices en cada una. Prueba con una más: ¿cuántos hay?",
    ],
)
def test_and_nothing_else_is(story):
    assert equal_groups.told_alone(story, "es") is None


# Of who has just solved it, how it is done asks for nothing.
@pytest.mark.parametrize(
    ("reply", "asks"),
    [
        (HINT, False),
        ("Count the groups and multiply.", False),
        ("Ahora cuenta los grupos.", True),
        ("Suma 5 y 6.", True),
        ("Cuenta los grupos. ¿Cuántos son?", True),
        ("Dibuja otra caja.", True),
    ],
)
def test_how_it_is_done_leaves_nothing_to_who_solved_it(reply, asks):
    assert next_step.leaves_something(reply, solved=True) is asks
    assert next_step.leaves_something(reply)


def test_nor_is_it_work_that_the_tutor_gives():
    assert not next_step.gives_work(HINT)
