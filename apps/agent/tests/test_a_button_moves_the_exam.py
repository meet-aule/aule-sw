"""A turn with no words, «Listo» on a drawing that takes an answer or the button that shows
work, is one of the session over the exam too: what code says in reply to it is kept. It was
said and forgotten, so the next turn was read as if it had not been. Every case is invented."""

from unittest.mock import PropertyMock, patch

import pytest
from test_backing import Model, conversation
from test_board import Page
from test_board_answers import (
    LINE,
    answer_of,
    no_watch_for_a_missing_reply,  # noqa: F401
    press_done,
)
from test_checks import spoken
from test_review import BOXES, CAKE, replying, reviewing
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, frame, tool
from test_who_is_stuck_moves_on import GIVES, LEAVES, OFFER
from test_written import ADDED, CRATES, GENERAL, NEXT_ONE, hears, no_wait  # noqa: F401

from aule_agent.board_answers import SENT
from aule_agent.tutor import SHOWN, SHOWN_WORK, Tutor
from aule_agent.written import IN_PARTS, SMALLER

BUTTONS = pytest.mark.parametrize("button", ["the board", "a photo"])


async def over_the_exam(*questions, said):
    """A session over these questions after what the student ``said``, each turn with what
    they hear and the model's replies, and a drawing of the tutor's that takes an answer."""
    page = Page()
    tutor, _, marked = reviewing(
        *questions,
        checker=ScriptedChecker(),
        gates=ScriptedGates(*[ALLOW] * 60),
        board_exchange=page.exchange,
    )
    for turn, heard, *replies in said:
        assert await hears(tutor, turn, *replies) == heard
    if said:
        assert await tool(tutor, "show")(dict(LINE)) == SHOWN
    return tutor, page, marked


async def presses(tutor, page, button, *replies):
    """What they hear after the button, with no more asked of the model than these."""
    if button == "the board":
        said = SENT["es"]
        sent = answer_of(LINE, page.revision, {"value": 1.25})
        assert (await press_done(tutor, Session(), sent))["accepted"]
    else:
        said = SHOWN_WORK["es"]
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
            assert await tutor.show_work(frame())
    model = Model(*replies)
    heard = await replying(tutor, model, said)
    assert model.steps == []
    return heard


HINTED = (("10", ADDED), ("10", GENERAL, GIVES[0]))


@BUTTONS
async def test_the_fixed_lines_go_on_from_one_press_to_the_next(button):
    tutor, page, marked = await over_the_exam(CRATES, CAKE, said=HINTED)

    assert await presses(tutor, page, button, *GIVES) == IN_PARTS
    assert await presses(tutor, page, button, *GIVES) == OFFER
    # Who presses goes on with it, and is asked to go by parts once more.
    assert await presses(tutor, page, button, *GIVES) == IN_PARTS
    assert await presses(tutor, page, button, *GIVES) == f"{LEAVES} {NEXT_ONE}"
    assert tutor._review.at == 1 and marked == []
    # What they answer now is the next one.
    await hears(tutor, "2/4", "¡Muy bien, 2/4! ¿Hacemos una parecida?")
    assert len(marked) == 1


@BUTTONS
async def test_a_yes_to_the_offer_said_after_a_press_puts_the_next_question(button):
    said = (*HINTED, ("10", IN_PARTS, *GIVES))
    tutor, page, _ = await over_the_exam(CRATES, CAKE, said=said)

    assert await presses(tutor, page, button, *GIVES) == OFFER

    assert await hears(tutor, "Sí.") == NEXT_ONE
    assert page.drawn[-1] == CAKE.show


@BUTTONS
async def test_a_yes_to_what_was_asked_after_a_press_is_none_to_the_offer(button):
    said = (*HINTED, ("10", IN_PARTS, *GIVES), ("10", OFFER, *GIVES))
    tutor, page, _ = await over_the_exam(CRATES, CAKE, said=said)
    fine, another = "¿Qué trae cada caja?", "¿Y cuántas cajas ves?"

    assert await presses(tutor, page, button, fine) == fine

    # They are stuck, and that same question again would take them nowhere.
    assert await hears(tutor, "Sí.", fine, another) == another
    assert tutor._review.at == 0
    # Nor is it one with a model that has nothing else to ask.
    assert await hears(tutor, "Sí.", another, another) in SMALLER
    assert tutor._review.at == 0


# The turn before, that answered the question, was taken for this one: nothing moved on.
async def test_the_one_more_like_it_solved_on_the_board_goes_on_to_the_next_question():
    tutor, page, _ = await over_the_exam(BOXES, CAKE, said=())
    await spoken(tutor, Session(), "24")
    assert tutor._review.news == "reached"
    assert await tool(tutor, "show")(dict(LINE)) == SHOWN
    line = "Mira la recta. ¿Dónde va tres cuartos?"
    await tutor.update_chat_ctx(conversation(("user", "24"), ("assistant", line)))

    sent = answer_of(LINE, page.revision, {"value": 0.75})
    assert await press_done(tutor, Session(), sent) == {"accepted": True, "open": False}

    assert tutor._review.at == 1 and tutor._drawn == CAKE.show
