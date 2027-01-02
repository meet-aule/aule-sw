"""A voice that hangs leaves nobody in silence, proved on a whole session: the real
worker, session, tutor and gates, every provider stood in for (``fakes``) and the
child scripted (``latency_harness``), as in ``test_model_failures``.
"""

import asyncio

import latency_harness as harness
import pytest
from fakes import Delays, TurnPlan, World, words_of

from aule_agent import tutor
from aule_agent.replies import REPLIES

LOST = "Esta frase no suena nunca."
REPLY = "Muy bien, cuéntame cómo lo pensaste."
WAIT_SECONDS = 1.5
GOES_ON = f"{REPLIES['got_stuck']['es']} {REPLIES['say_it_again']['es']}"


@pytest.fixture(scope="module")
def results() -> list[harness.TurnResult]:
    """Two turns. The voice never gives the audio of the first reply."""

    async def hangs(sentence: str) -> None:
        if sentence.strip() == LOST:
            await asyncio.Event().wait()

    async def session() -> list[harness.TurnResult]:
        with harness.offline():
            world = World(seed=7, delays=Delays(scale=0.05))
            world.voice_trouble = hangs
            world.plans[words_of(1)] = TurnPlan(reply=LOST)
            world.plans[words_of(2)] = TurnPlan(reply=REPLY)
            turns = [harness.Turn(n, "reply", words_of(n), 0.4, 0.1) for n in (1, 2)]
            return (await harness.run_session(world, turns)).results

    saved = tutor.NO_REPLY_SECONDS
    tutor.NO_REPLY_SECONDS = WAIT_SECONDS
    try:
        return asyncio.run(session())
    finally:
        tutor.NO_REPLY_SECONDS = saved


def test_a_reply_whose_voice_hangs_is_dropped_and_they_are_asked_to_say_it_again(results):
    first, _ = results

    assert " ".join(first.heard().split()) == GOES_ON
    assert first.first_audio is not None
    assert WAIT_SECONDS <= first.first_audio < WAIT_SECONDS + 2


def test_the_class_goes_on_after_it(results):
    _, second = results

    assert " ".join(second.heard().split()) == REPLY
