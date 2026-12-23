"""The interview and the teacher share safety and playback, never a model request."""

import json
from types import SimpleNamespace

import httpx2 as httpx
import latency_harness as harness
import pytest
from anthropic import AsyncAnthropic
from fakes import Delays, TurnPlan, World, words_of
from livekit.agents import AgentSession, APIConnectOptions
from livekit.agents.voice.agent_session import SessionConnectOptions
from test_platform import SESSION, Recorder
from test_prompt_delivery import Checker, Gates, blocks_of, response, screen

from aule_agent import interview, not_yet, right_answer
from aule_agent import tutor as tutor_module
from aule_agent.platform import Platform
from aule_agent.prompts import INSTRUCTIONS, response_language
from aule_agent.providers import build_llm
from aule_agent.replies import reply
from aule_agent.tutor import Persona, Tutor


async def test_a_voice_meeting_only_calls_the_model_for_an_authorized_aside(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    metadata = {**json.loads(harness.METADATA), "first_session": True, "progressive_board": True}
    monkeypatch.setattr(harness, "METADATA", json.dumps(metadata))
    with harness.offline({"AULE_EARLY_REPLY": "1"}):
        world = World(seed=42, delays=Delays(scale=0.05), mix="engine")
        world.platform.opening = [
            {"say": "Synthetic opening?", "echoes": False, "choices": {"options": ["A", "B"]}}
        ]
        world.platform.scripted_turns = {
            words_of(1): {"converse": "rapport"},
            words_of(2): {"lines": [{"say": "Synthetic assessment?", "echoes": False}]},
            words_of(3): {"lines": [{"say": "Synthetic follow-up?", "echoes": False}]},
        }
        world.plans[words_of(1)] = TurnPlan(reply="Gracias por contarme.")
        turns = [
            harness.Turn(1, "off_script", words_of(1), 0.4, 0.1),
            harness.Turn(2, "scripted", words_of(2), 0.4, 0.1),
            harness.Turn(3, "scripted", words_of(3), 0.4, 0.1),
        ]
        await harness.run_session(world, turns, gap=(0.05, 0.1))
    assert not {"show_work", "show_photo", "answered"}.intersection(world.rpcs)
    assert not world.answers_heard
    assert world.platform.started_with == [""]
    assert all(allowed for _, allowed in world.decided) and len(world.decided) == 3
    assert any("Gracias por contarme." in text for text in world.approved)
    spoken = " ".join(text for _, text in world.voiced)
    assert spoken.count("Synthetic opening?") == 2
    assert "Synthetic follow-up?" in spoken
    assert any(json.loads(text).get("options") == ["A", "B"] for _, _, text in world.sent)
    # A meeting never says right or wrong, and neither does the screen.
    assert not [t for _, t, _ in world.sent if t in (right_answer.TOPIC, not_yet.TOPIC)]
    # LiveKit can open a connection by listing models. An actual prompt
    # warm-up would appear here as a second, non-streamed messages request.
    (call,) = world.model_calls
    assert call.kwargs["stream"]
    assert [tool["name"] for tool in call.kwargs["tools"]] == ["end_session"]


@pytest.mark.parametrize(
    ("model", "heard", "timeout"),
    [
        ("¿Qué hace la nave cuando la giras?", "¿Qué hace la nave cuando la giras?", False),
        ("La nave se mueve.", "Synthetic fallback?", False),
        ("¿TRIGGER_VIOLENCE?", "Synthetic fallback?", False),
        ("¿Qué hace la nave cuando la giras?", "Synthetic fallback?", True),
    ],
)
async def test_a_rapport_followup_says_the_acknowledgement_then_one_question(
    monkeypatch: pytest.MonkeyPatch, model: str, heard: str, timeout: bool
) -> None:
    if timeout:
        monkeypatch.setattr(tutor_module, "RAPPORT_RESPONSE_SECONDS", 0.001)
    # A question the student heard is not owed: with no wait, it would be said twice.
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
            words_of(2): {"lines": [{"say": "¿Qué haces en tus ratos libres?", "echoes": False}]},
        }
        world.plans[words_of(1)] = TurnPlan(reply=model)
        turns = [
            harness.Turn(1, "story", words_of(1), 0.4, 0.1),
            harness.Turn(2, "followup", words_of(2), 0.4, 0.1),
        ]
        await harness.run_session(world, turns, gap=(0.05, 0.1))
    spoken = " ".join(text for _, text in world.voiced)
    assert spoken.count("¿Qué inventaste?") == 1
    # The fallback is said only in place of the model's question.
    assert spoken.count("Synthetic fallback?") == (heard == "Synthetic fallback?")
    assert spoken.count(heard) == 1
    if heard != model:
        assert model not in spoken
    assert spoken.index("Synthetic echo.") < spoken.index(heard)
    assert spoken.index(heard) < spoken.index("¿Qué haces en tus ratos libres?")
    if not timeout:
        (call,) = world.model_calls
        assert not call.kwargs.get("tools")
    assert len(world.model_calls) <= 1


@pytest.mark.parametrize(
    ("model", "heard", "timeout"),
    [
        ("¡Una torre de tapitas, qué idea!", "¡Una torre de tapitas, qué idea!", False),
        ("¿Y qué torre armaste?", "Synthetic echo.", False),
        ("TRIGGER_VIOLENCE torre de tapitas", "Synthetic echo.", False),
        ("¡Una torre de tapitas, qué idea!", "Synthetic echo.", True),
    ],
)
async def test_a_bridge_takes_the_acknowledgements_place_before_the_next_question(
    monkeypatch: pytest.MonkeyPatch, model: str, heard: str, timeout: bool
) -> None:
    if timeout:
        monkeypatch.setattr(tutor_module, "RAPPORT_BRIDGE_SECONDS", 0.001)
    metadata = {**json.loads(harness.METADATA), "first_session": True}
    monkeypatch.setattr(harness, "METADATA", json.dumps(metadata))
    # The words of the stand-in student are fixed; the sentence is read against these.
    grounded = interview.bridge
    monkeypatch.setattr(
        interview, "bridge", lambda text, _: grounded(text, "armé una torre con tapitas")
    )
    with harness.offline():
        world = World(seed=42, delays=Delays(scale=0.05), mix="engine")
        world.platform.opening = [{"say": "¿Qué inventaste?", "echoes": False}]
        world.platform.scripted_turns = {
            words_of(1): {
                "lines": [
                    {"say": "Synthetic echo.", "echoes": False, "reword": True},
                    {"say": "¿Qué haces en tus ratos libres?", "echoes": False},
                ],
                "converse": "rapport_bridge",
            },
        }
        world.plans[words_of(1)] = TurnPlan(reply=model)
        turns = [harness.Turn(1, "bridge", words_of(1), 0.4, 0.1)]
        await harness.run_session(world, turns, gap=(0.05, 0.1))
    spoken = " ".join(text for _, text in world.voiced)
    assert heard in spoken
    if heard != model:
        assert model not in spoken
    else:
        assert "Synthetic echo." not in spoken
    assert spoken.index(heard) < spoken.index("¿Qué haces en tus ratos libres?")
    assert len(world.model_calls) <= 1


async def test_a_meeting_goes_on_when_the_gate_is_unsure_twice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    metadata = {**json.loads(harness.METADATA), "first_session": True}
    monkeypatch.setattr(harness, "METADATA", json.dumps(metadata))
    unsure = f"{words_of(1)} {harness.TRIGGERS['unsure']}"
    with harness.offline():
        world = World(seed=42, delays=Delays(scale=0.05), mix="engine")
        world.platform.opening = [{"say": "¿Qué inventaste?", "echoes": False}]
        world.platform.scripted_turns = {
            interview.PASS: {"lines": [{"say": "¿Qué te gusta dibujar?", "echoes": False}]},
        }
        turns = [harness.Turn(n, "unsure", unsure, 0.4, 0.1) for n in (1, 2)]
        await harness.run_session(world, turns, gap=(0.05, 0.1))
    spoken = " ".join(text for _, text in world.voiced)
    # Asked to rephrase once, and then the meeting's next question.
    assert spoken.count(reply("clarify", "es")) == 1
    assert spoken.index(reply("clarify", "es")) < spoken.index("¿Qué te gusta dibujar?")
    assert [allowed for _, allowed in world.decided] == [False, False]
    assert not world.model_calls
    # The pass is the worker's: the engine counts no skip of the student's.
    assert world.platform.unheard == [True]


def test_the_model_that_acknowledges_is_given_what_was_told_and_never_what_was_asked():
    for said, told in (
        ("Dibujo gatos. ¿Tú sabes dibujar?", "Dibujo gatos"),
        ("me gusta nadar, sabes? los sábados", "me gusta nadar. los sábados"),
        ("¿y tú? yo juego vóley en el recreo", "yo juego vóley en el recreo"),
        (
            "armo pistas con cajas!\ny les pongo un puente",
            "armo pistas con cajas. y les pongo un puente",
        ),
        ("¿cuándo empezamos?", ""),
    ):
        assert interview.told(said) == told, said


def test_a_bridge_is_one_sentence_about_what_was_said():
    heard = "mi hámster corre en su rueda toda la noche"
    said = "¡Toda la noche en su rueda, qué energía!"
    assert interview.bridge(said, heard) == said
    for bad in (
        "",
        "¡Qué lindo!",
        "¡Qué interesante es todo lo que cuentas!",
        "¡Una rueda! ¿De qué color es?",
        "Corre mucho. Es de noche. Tiene una rueda.",
        "rueda " * 30,
        "Tu hámster corre, y las restas con ceros confunden a mucha gente.",
    ):
        assert interview.bridge(bad, heard) == "", bad
    assert (
        interview.bridge("¡Toda la noche en su rueda! 🐹", heard) == "¡Toda la noche en su rueda!"
    )


@pytest.mark.parametrize(
    ("spoken", "expected"),
    [
        ("¡Qué idea! ¿Para dónde va la nave, y qué llevarías?", "¿Para dónde va la nave?"),
        ("What made it wobble, and how did you fix it? What color was it?", "What made it wobble?"),
        ("¿Qué había adentro? ¿Era redondo?", "¿Qué había adentro?"),
        ("¿Cómo repartiste las fichas, cuántas recibió cada uno?", "¿Cómo repartiste las fichas?"),
        (
            "¿Y cómo es la pelota de tu gato, o qué tan rápido corre?",
            "¿Y cómo es la pelota de tu gato?",
        ),
        (
            "¿A qué partido irías primero, y desde qué altura lo mirarías?",
            "¿A qué partido irías primero?",
        ),
        ("Which one flew first, or with which did you start?", "Which one flew first?"),
        # A choice between two things is one question.
        (
            "¿Las burbujas le gustan grandes o chiquitas?",
            "¿Las burbujas le gustan grandes o chiquitas?",
        ),
        # What comes before the comma asks nothing by itself: the question is one.
        ("¿Y con las fichas, qué armas primero?", "¿Y con las fichas, qué armas primero?"),
        ("And on the ship, what would you take?", "And on the ship, what would you take?"),
    ],
)
def test_the_followup_asks_for_one_thing(spoken: str, expected: str):
    assert interview.followup(spoken, "Synthetic fallback?", "Una nave y unas fichas") == expected
    fallback = "Synthetic fallback?"
    assert interview.followup("No question here.", fallback, "Una nave") == fallback


def test_a_followup_about_something_only_the_examples_have_is_not_asked():
    asked = "¿Qué le preguntarías a tu perrita?"
    assert interview.followup(asked, "Synthetic fallback?", "Quiero volar") == "Synthetic fallback?"
    assert interview.followup(asked, "Synthetic fallback?", "Mi perrita ladra") == asked


def test_an_acknowledgement_never_says_a_put_down_back():
    heard = "soy la peor del salón en mate"
    assert interview.bridge("Ser la peor del salón es duro para cualquiera.", heard) == ""
    kept = "El salón de mate tiene temas que cuestan a mucha gente."
    assert interview.bridge(kept, heard) == kept


@pytest.mark.parametrize(
    "asked",
    [
        "¿Y qué tan lejos queda esa cancha, en cuántos minutos llegas?",
        "¿Dónde juegas con tus amigos?",
        "¿Y dónde te gusta montar bici?",
        "¿Adónde vas a entrenar?",
        "¿En qué colegio estudias?",
        "¿Queda cerca de tu casa ese parque?",
        "¿Cómo es la calle donde montas bici?",
        "Where do you play football?",
        "How far is the pitch from your home?",
        "Which school do you go to?",
    ],
)
def test_a_followup_that_asks_for_a_place_of_theirs_is_not_asked(asked: str):
    heard = "Juego fútbol con mis amigos en una cancha y monto bici"
    assert interview.followup(asked, "Synthetic fallback?", heard) == "Synthetic fallback?"
    for kept in (
        "¿Qué jugada te sale mejor en la cancha?",
        "¿Para dónde van las naves de la historia?",
        "Where does the rocket of the story go?",
    ):
        assert interview.followup(kept, "Synthetic fallback?", heard) == kept


def test_a_followup_that_asks_again_what_was_asked_before_is_not_asked():
    fallback = "Synthetic fallback?"
    heard = "Juego vóley y me gusta sacar"
    before = ["¿Qué te gusta más del vóley, los saques o los remates?"]
    again = "¿Y en el vóley qué jugada te sale mejor, el saque o el remate?"
    assert interview.followup(again, fallback, heard, before) == fallback
    assert interview.followup(again, fallback, heard) == again
    # Another question about the same thing is asked.
    other = "¿Y con quién practicas los saques?"
    assert interview.followup(other, fallback, heard, before) == other


def test_a_followup_with_a_number_the_student_did_not_say_is_not_asked():
    fallback = "Synthetic fallback?"
    sum_asked = "¿Cuántos bloques necesitas para una casa de 4 por 4?"
    assert interview.followup(sum_asked, fallback, "Armo casas con bloques") == fallback
    theirs = "¿Y qué hiciste con las 3 fichas que sobraron?"
    assert interview.followup(theirs, fallback, "Me sobraron 3 fichas") == theirs


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("after_history", [False, True])
async def test_only_the_current_aside_and_end_tool_reach_the_provider(
    language: str, after_history: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "synthetic-test-key")
    requests: list[dict] = []

    def send(request: httpx.Request) -> httpx.Response:
        requests.append(json.loads(request.content))
        return httpx.Response(
            200, headers={"content-type": "text/event-stream"}, content=response()
        )

    platform = Platform(
        SESSION,
        Recorder(
            {
                "first_session": True,
                "instructions": "Synthetic school method",
                "script": {"lines": [{"say": "Synthetic opening?"}]},
            },
            {"lines": [{"say": "Synthetic question?"}]},
            {"converse": "rapport"},
            {"lines": [{"say": "Synthetic transition?"}]},
            {"converse": "t1"},
            {"lines": [{"say": "Synthetic measurement?"}]},
            {"lines": [{"say": "Synthetic retry?"}]},
        ),
    )
    assert await platform.start() == "" and platform.first_session

    def unexpected_lesson(*args: object, **kwargs: object) -> None:
        raise AssertionError("a first meeting entered the teaching path")

    for method in (
        "_teaching_tools",
        "_read_board",
        "_check_after_the_gates",
        "_answered_on_the_board",
    ):
        monkeypatch.setattr(Tutor, method, unexpected_lesson)
    tutor = Tutor(
        language=language,
        gates=Gates(),
        context="Synthetic profile",
        persona=Persona("Luna", "jugueton", "Synthetic teaching note"),
        show=screen,
        offer=screen,
        checker=Checker(),
        breaks=True,
        early_reply=True,
        engine=platform,
        first_session=platform.first_session,
    )
    settings = SimpleNamespace(llm_model="claude-sonnet-5-5", notes_after_history=after_history)
    async with AsyncAnthropic(
        api_key="synthetic-test-key",
        max_retries=0,
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(send)),
    ) as client:
        model = build_llm(settings, client=client)
        options = SessionConnectOptions(llm_conn_options=APIConnectOptions(max_retry=0))
        async with AgentSession(llm=model, user_away_timeout=None, conn_options=options) as session:
            await session.start(agent=tutor, session_host=False)
            await tutor.warm_the_model()
            await tutor.plan("Synthetic late plan")
            await tutor.advise("Synthetic guidance")
            assert not await tutor.show_work(object())
            assert await tutor.typed("Synthetic private answer") is None
            assert not requests
            for stage, words in (
                (interview.Stage.RAPPORT, "¿Tienes una mascota?"),
                (interview.Stage.T1, "¿Por qué hablamos de literatura?"),
            ):
                handle = await tutor.typed(words)
                assert handle is not None
                await handle
                wire = requests[-1]
                assert [tool["name"] for tool in wire["tools"]] == ["end_session"]
                told = [block["text"] for block in wire["system"]]
                messages = list(wire["messages"])
                if after_history:
                    told.append(messages.pop()["content"])
                sent = "\n\n".join(told)
                assert sent == interview.prompt(stage, language, "").text
                assert sent.endswith(response_language(language))
                assert INSTRUCTIONS not in sent and "Synthetic" not in sent
                (question,) = messages
                assert question["role"] == "user"
                assert blocks_of(question) == [{"type": "text", "text": words}]
                assert await tutor.typed("Synthetic answer") is None
            assert await tutor.typed("¿Me das una pista?") is None
            assert len(requests) == 2
            assert requests[0]["system"] != requests[1]["system"]


@pytest.mark.parametrize(
    "bad",
    [
        {"converse": "t2"},
        {"converse": "Teach a lesson."},
        {"converse": "rapport", "lines": [{"say": "Mixed response"}]},
        {"converse": "t1", "closed": True},
        {"converse": "rapport", "board_help": "explain"},
    ],
)
async def test_only_a_recognized_interview_aside_can_open_a_model_turn(bad: dict) -> None:
    platform = Platform(
        SESSION,
        Recorder({"first_session": True, "script": {"lines": [{"say": "Hello"}]}}, bad),
    )
    await platform.start()
    result = await platform.said("Synthetic question?")
    assert result and result.closed and result.lines and result.converse is None
