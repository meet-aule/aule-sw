"""The scripts the team tries (``experiments.py``): their words, and what the
tutor leaves out of a session that runs one."""

import re

import pytest
from test_tutor import ALLOW, ScriptedGates, Session, enter, hear, model_reads, request_for_a_reply

from aule_agent import visuals
from aule_agent.experiments import EXPERIMENTS, experiment_of
from aule_agent.tutor import Tutor


@pytest.mark.parametrize("name", EXPERIMENTS)
async def test_an_experiment_opens_with_its_words_and_holds_the_model_to_its_rules(name):
    experiment = EXPERIMENTS[name]
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW, ALLOW), context="PLAN", experiment=experiment
    )
    session = Session()

    await enter(tutor, session)
    assert [said[0] for said in session.said] == [experiment.opening]
    assert await hear(tutor, session, "no, es al revés")

    told = model_reads(await request_for_a_reply(tutor, session))
    assert experiment.rules in told
    assert "PLAN" not in told
    assert "Peruvian Spanish" in told
    assert [tool.id for tool in tutor.tools] == ["end_session"]
    assert not await tutor.show_work()


@pytest.mark.parametrize("name", EXPERIMENTS)
async def test_a_wrong_sum_is_told_except_where_the_tutor_errs_on_purpose(name):
    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 4), experiment=EXPERIMENTS[name])
    session = Session()
    await enter(tutor, session)

    assert await hear(tutor, session, "7 por 4 son 28 y 3 por 2 son 7")
    told = model_reads(await request_for_a_reply(tutor, session))
    assert ("Checked in code, exactly. Wrong: 3 × 2 = 7." in told) is (name != "teach")
    # A right sum may be one step of the homework: it is not told, and no reply is replaced for it.
    assert "Right: 7" not in told and tutor._turn_answered().verified.facts == ()
    # Told for that reply alone, and nothing of it is kept.
    assert await hear(tutor, session, "ya, sigamos")
    reads = model_reads(await request_for_a_reply(tutor, session))
    assert "Checked in code" not in reads
    assert [item.type for item in tutor.chat_ctx.items if item.type != "message"] == []


@pytest.mark.parametrize("name", EXPERIMENTS)
def test_an_opening_says_it_is_an_ai_and_asks_one_thing(name):
    opening = EXPERIMENTS[name].opening
    assert "inteligencia artificial" in opening
    assert opening.endswith("?") and opening.count("?") == (2 if name == "call" else 1)
    assert not re.search(r"\d", opening)


@pytest.mark.parametrize("name", EXPERIMENTS)
def test_a_card_can_be_drawn_and_asks_for_no_tap(name):
    card = EXPERIMENTS[name].card
    assert visuals.problems(card) == []
    assert not {"options", "respond", "answer"} & set(card)


def test_every_mistake_of_the_game_comes_with_what_is_right():
    rules = EXPERIMENTS["teach"].rules
    assert rules.count("Right:") == rules.count("Check:") == 3


def test_the_family_problem_brings_every_count_worked_out():
    rules = EXPERIMENTS["family"].rules
    assert "4 guinea pigs, 16 legs; 6 hens, 12 legs; 28 in all\n" in rules
    assert "5 guinea pigs, 20 legs; 5 hens, 10 legs; 30 in all\n" in rules
    # "If all of them were hens" is a good way to begin.
    assert "\n0 guinea pigs, 0 legs; 10 hens, 20 legs; 20 in all\n" in rules
    assert "\n10 guinea pigs, 40 legs; 0 hens, 0 legs; 40 in all\n" in rules


def test_a_name_the_agent_does_not_know_opens_no_ordinary_lesson():
    assert experiment_of(None) is None
    with pytest.raises(ValueError):
        experiment_of("party")
    with pytest.raises(ValueError):
        experiment_of(["teach"])
