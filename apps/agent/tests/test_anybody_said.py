"""The model's own words leave the tutor with no guess of the student's gender
(``Tutor._for_anybody``): the gate, the voice and the conversation get the same ones, in
every kind of session. Every sentence is invented."""

import json
from types import SimpleNamespace
from unittest.mock import PropertyMock, patch

import latency_harness as harness
import pytest
from fakes import Delays, TurnPlan, World, words_of
from livekit.agents import AgentSession
from test_asking import Engine, Gates, lines
from test_asking import reply as voiced
from test_backing import Model, words
from test_checks import ScriptedModel, asked, said, shown, the_tutor_said
from test_tutor import ALLOW, ScriptedGates, Session

from aule_agent import farewell, interview
from aule_agent import tutor as tutor_module
from aule_agent.anybody import suits
from aule_agent.experiments import EXPERIMENTS
from aule_agent.script import Line, Reply
from aule_agent.tutor import _ANSWERING, Tutor

GUESSED = "¡Muy bien, campeona! Lo pensaste tú sola. ¿Estás lista para otra?"
SUITS = "¡Muy bien! Lo pensaste por tu cuenta. ¿Vamos con otra?"


def a_tutor(**given):
    return Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 8), **given)


# Regression: #1046.
async def test_a_guess_is_not_judged_said_nor_kept(caplog):
    caplog.set_level("INFO", logger="aule.agent.tutor")
    tutor = a_tutor()

    async with AgentSession(llm=ScriptedModel(said(GUESSED)), user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        await (await tutor.typed("Conté de dos en dos"))

    assert tutor._gates.spoken_texts[-1] == SUITS
    assert shown(tutor.chat_ctx)[-1] == ("assistant", SUITS)
    # That it happened, and never what was said.
    assert "a guess of the student's gender left out of a reply" in caplog.text
    assert "campeona" not in caplog.text and "por tu cuenta" not in caplog.text


async def test_the_form_they_used_of_themselves_is_said_for_the_rest_of_the_session():
    tutor, session = a_tutor(), Session()
    model = Model(
        "Vienen las sumas. ¿Estás lista?",
        "Vienen las sumas. ¿Estás lista?",
        "Vienen las sumas. ¿Estás listo?",
    )

    assert words(await asked(tutor, session, model, "hola")) == "Vienen las sumas. ¿Empezamos?"
    first = await asked(tutor, session, model, "sí, ya estoy lista")
    assert words(first) == "Vienen las sumas. ¿Estás lista?"
    # The other form is still a guess.
    assert words(await asked(tutor, session, model, "dale")) == "Vienen las sumas. ¿Empezamos?"


async def test_words_they_were_asked_to_repeat_are_not_of_themselves():
    tutor, session = a_tutor(), Session()
    model = Model("Repite: estoy cansada.", "Vienen las sumas. ¿Estás lista?")

    await asked(tutor, session, model, "hola")
    await the_tutor_said(tutor, "Repite: estoy cansada.")
    heard = await asked(tutor, session, model, "estoy cansada")

    assert words(heard) == "Vienen las sumas. ¿Empezamos?"


@pytest.mark.parametrize("name", EXPERIMENTS)
async def test_an_experiment_guesses_nothing_either(name):
    tutor = a_tutor(experiment=EXPERIMENTS[name])

    heard = await asked(tutor, Session(), Model("Lo pensaste tú solo."), "Así lo veo yo")

    assert words(heard) == "Lo pensaste por tu cuenta."


async def test_in_a_session_the_engine_runs_its_own_lines_stay_as_written():
    tutor = Tutor(language="es", gates=Gates(), engine=Engine())
    tutor._asked_by_the_engine(Reply(lines=lines("Los pedazos se juntan.", "¿Estás lista?")))

    heard = await voiced(tutor, "Te diste cuenta sola. Siguen siendo quintos.")

    assert heard == "Te diste cuenta sin ayuda. Siguen siendo quintos. ¿Estás lista?"


async def test_what_code_wrote_is_said_as_written():
    tutor = Tutor(language="es", gates=Gates())
    tutor._turn.board_reply = GUESSED
    answering = _ANSWERING.set((tutor, tutor._turn))
    try:
        assert await voiced(tutor, "never asked") == GUESSED
    finally:
        _ANSWERING.reset(answering)


async def test_the_question_of_a_first_meeting_guesses_nothing(monkeypatch):
    monkeypatch.setattr(tutor_module, "FOLLOWUP_OWED_SECONDS", 0.0)
    metadata = {**json.loads(harness.METADATA), "first_session": True}
    monkeypatch.setattr(harness, "METADATA", json.dumps(metadata))
    with harness.offline():
        world = World(seed=42, delays=Delays(scale=0.05), mix="engine")
        world.platform.opening = [{"say": "¿Qué inventaste?", "echoes": False}]
        world.platform.scripted_turns = {
            words_of(1): {
                "lines": [
                    {"say": "Synthetic echo.", "echoes": False},
                    {"say": "Synthetic fallback?", "echoes": False, "reword": True},
                ],
                "converse": "rapport_followup",
            },
        }
        world.plans[words_of(1)] = TurnPlan(reply="¿La nave la armaste tú sola?")
        turns = [harness.Turn(1, "story", words_of(1), 0.4, 0.1)]
        await harness.run_session(world, turns, gap=(0.05, 0.1))

    spoken = " ".join(text for _, text in world.voiced)
    assert spoken.count("¿La nave la armaste por tu cuenta?") == 1
    assert "tú sola" not in spoken


async def test_the_sentence_about_what_they_told_guesses_nothing():
    told = "armé una torre con tapitas"
    written = "¡Qué idea, armaste tú sola una torre de tapitas!"
    assert interview.bridge(written, told) == written
    tutor = a_tutor(first_session=True, engine=Engine())

    async def collect():
        return SimpleNamespace(text=written)

    model = SimpleNamespace(chat=lambda **_: SimpleNamespace(collect=collect))
    session = SimpleNamespace(llm=model)
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        bridged = await tutor._bridged((Line("¡Qué bien!", reword=True),), told)

    said_first = bridged[0].say
    assert said_first == "¡Qué idea, armaste por tu cuenta una torre de tapitas!"
    assert tutor._gates.spoken_texts == [said_first]


@pytest.mark.parametrize(
    "written",
    ["Si estás cansada, paramos aquí.", "Cuando estés cansado, lo dejamos por hoy."],
)
def test_an_offer_to_stop_is_still_read_as_one(written):
    assert farewell.offers_to_stop(suits(written))
    assert farewell.without_offers(suits(written)) == ""
