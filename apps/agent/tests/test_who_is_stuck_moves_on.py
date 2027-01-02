"""A student who insists on a wrong answer to a question of the exam, while every reply of
the model gives the right one away: the fixed line said in its place asks them to go by
parts, and said again and again it took them nowhere. Every question is invented.
"""

from dataclasses import replace

import pytest
from test_board import Page
from test_review import CAKE, reviewing
from test_written import (  # noqa: F401
    ADDED,
    ALIKE,
    CRATES,
    FIRST,
    GENERAL,
    NEXT_ONE,
    WORDS,
    after_a_line,
    hears,
    no_wait,
)

from aule_agent.written import IN_PARTS, SMALLER

GIVES = ("Son 24, ¿ves?", "Te ayudo: son 24 lápices.")
FINE = "¿Qué trae cada caja?"
ANOTHER = "¿Y cuántas cajas ves?"
OFFER = "¿Dejamos esta por ahora y vamos con la pregunta 5?"
LEAVES = "Dejemos esta por ahora."
# With none after it.
OR_ELSE = "¿Dejamos esta por ahora y vamos con otra cosa?"
WHAT_NOW = "¿Qué quieres practicar ahora?"


async def stuck(*questions):
    """A tutor that has just offered to leave the first of these questions, and its board."""
    page = Page()
    tutor, _, marked = reviewing(*questions, board_exchange=page.exchange)
    assert await hears(tutor, "10") == ADDED
    # It answers a step, and no option: the other hint takes the place of the first reply.
    assert await hears(tutor, "10", GIVES[0]) == GENERAL
    assert await hears(tutor, "10", *GIVES) == IN_PARTS
    assert await hears(tutor, "10", *GIVES) == (OFFER if len(questions) > 1 else OR_ELSE)
    assert page.drawn == [] and marked == [] and tutor._review.at == 0
    return tutor, page, marked


async def test_who_insists_hears_another_hint_an_offer_and_then_the_next_question():
    tutor, page, marked = await stuck(CRATES, CAKE)

    # The fifth turn in a row: the model is not asked.
    assert await hears(tutor, "10") == f"{LEAVES} {NEXT_ONE}"
    assert page.drawn == [CAKE.show] and marked == []
    # What they answer now is the next one.
    await hears(tutor, "2/4", "¡Muy bien, 2/4! ¿Hacemos una parecida?")
    assert len(marked) == 1


async def test_who_does_not_know_goes_on_too():
    tutor, page, _ = await stuck(CRATES, CAKE)
    assert await hears(tutor, "No sé.") == f"{LEAVES} {NEXT_ONE}"
    assert page.drawn == [CAKE.show]


@pytest.mark.parametrize(
    "said",
    [
        "Sí.",
        "Ya, vamos.",
        "Sí, la otra.",
        "La siguiente.",
        "Sí, ¿cuál es la 5?",
        "Mejor la dejamos.",
        "Sí, déjala.",
    ],
)
async def test_a_yes_to_the_offer_puts_the_next_question(said):
    tutor, page, marked = await stuck(CRATES, CAKE)
    assert await hears(tutor, said) == NEXT_ONE
    assert page.drawn == [CAKE.show] and marked == []


@pytest.mark.parametrize(
    "said",
    [
        "No.",
        "No, quiero seguir con esta.",
        # What they want in place of leaving it is no yes, as it is to «¿Vamos con otro?».
        "No, dame una pista.",
        "No, es una suma.",
        "No, la suma.",
        "No la dejemos.",
        "¿Por qué?",
        "Sí, pero son 20.",
        "Hay 4 cajas.",
    ],
)
async def test_any_other_answer_stays_on_the_question(said):
    tutor, page, _ = await stuck(CRATES, CAKE)
    assert await hears(tutor, said, FINE) == FINE
    assert page.drawn == [] and tutor._review.at == 0
    # A yes to what was asked since is none to the offer.
    assert await hears(tutor, "Sí.", ANOTHER) == ANOTHER
    assert page.drawn == [] and tutor._review.at == 0


async def test_a_yes_to_another_fixed_line_is_none_to_the_offer():
    tutor, page, _ = await stuck(CRATES, CAKE)
    await after_a_line(tutor, "clarify")
    assert await hears(tutor, "Sí.", FINE) == FINE
    assert page.drawn == [] and tutor._review.at == 0


async def test_the_right_answer_is_taken_instead_of_the_offer():
    tutor, page, marked = await stuck(CRATES, CAKE)
    assert await hears(tutor, "Ah, son 24.") == FIRST
    assert page.drawn == [ALIKE.show] and len(marked) == 1


# Who goes on with it is asked about it in other ways, and then offered to leave it again.
async def test_who_wants_to_stay_with_it_never_hears_the_same_line_again():
    tutor, page, _ = await stuck(CRATES, CAKE)
    assert await hears(tutor, "No, quiero seguir con esta.", FINE) == FINE
    heard = [await hears(tutor, "Hay 4 cajas.", *GIVES) for _ in range(4)]
    assert heard == [*SMALLER, "¿Y si pasamos a la pregunta 5 y dejamos esta por ahora?"]
    assert page.drawn == [] and tutor._review.at == 0
    assert await hears(tutor, "Sí.") == NEXT_ONE
    assert page.drawn == [CAKE.show]


# Who said neither yes nor no to it is asked to go by parts once more, and no third time.
async def test_the_line_is_said_twice_at_most_and_never_twice_running():
    tutor, page, _ = await stuck(CRATES, CAKE)
    assert await hears(tutor, "Hay 4 cajas.", *GIVES) == IN_PARTS
    assert await hears(tutor, "Hay 4 cajas.", *GIVES) == f"{LEAVES} {NEXT_ONE}"
    assert page.drawn == [CAKE.show]


@pytest.mark.parametrize(("said", "words"), [("Sí.", WHAT_NOW), ("10", f"{LEAVES} {WHAT_NOW}")])
async def test_after_the_last_question_they_choose_what_to_do(said, words):
    tutor, _, marked = await stuck(CRATES)
    assert await hears(tutor, said) == words
    assert tutor._review.done and marked == []


# Regression: the general one was never said to who insisted on an option with its own.
async def test_a_hint_they_have_not_heard_goes_before_any_other_line():
    own = "Cada caja trae varios lápices, no uno solo."
    tutor, _, _ = reviewing(replace(CRATES, written=replace(WORDS, hints={"10": own})), CAKE)
    assert await hears(tutor, "10") == own
    assert await hears(tutor, "10", *GIVES) == GENERAL
    assert await hears(tutor, "10", *GIVES) == IN_PARTS
    assert await hears(tutor, "10", *GIVES) == OFFER


async def test_one_with_no_general_hint_is_gone_over_by_parts_first():
    bare = replace(CRATES, written=replace(WORDS, hint=""))
    tutor, _, _ = reviewing(bare, CAKE)
    assert await hears(tutor, "10") == ADDED
    assert await hears(tutor, "10", *GIVES) == IN_PARTS
    assert await hears(tutor, "10", *GIVES) == OFFER


async def test_the_one_more_like_it_is_left_as_the_question_is():
    page, gives = Page(), ("Casi: son 15 lápices.", "Son 15, mira.")
    tutor, _, _ = reviewing(CRATES, CAKE, board_exchange=page.exchange)
    assert await hears(tutor, "24") == FIRST
    assert await hears(tutor, "18") == ALIKE.hint
    assert await hears(tutor, "18", *gives) == IN_PARTS
    assert await hears(tutor, "18", *gives) == OFFER
    assert await hears(tutor, "Sí.") == NEXT_ONE
    assert page.drawn == [ALIKE.show, CAKE.show]


# It was left still open: the tutor may go back to it, where it was.
async def test_the_question_they_left_may_come_back():
    tutor, _, _ = await stuck(CRATES, CAKE)
    assert await hears(tutor, "Sí.") == NEXT_ONE
    back = "Claro, volvamos a la pregunta 3. ¿Cuántas cajas hay?"
    assert await hears(tutor, "¿Podemos volver a la de las cajas?", back) == back
    assert tutor._review.at == 0
    assert await hears(tutor, "10", *GIVES) == IN_PARTS
    assert await hears(tutor, "10", *GIVES) == f"{LEAVES} {NEXT_ONE}"
