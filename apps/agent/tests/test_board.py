"""The real voice/typed turn entry points and show tool with a synthetic screen."""

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, PropertyMock, patch
from uuid import uuid4

import latency_harness as harness
import pytest
from fakes import TOOL_ARGUMENTS, Delays, TurnPlan, World, words_of
from livekit.agents import ModelSettings, llm
from test_config import COMPLETE
from test_tutor import (
    ALLOW,
    HAZARD,
    ScriptedChecker,
    ScriptedEngine,
    ScriptedGates,
    Session,
    hear,
    scripted_turn,
    tool,
    type_to,
)

from aule_agent import board, visuals, worker
from aule_agent.config import Settings
from aule_agent.events import contracts_dir
from aule_agent.prompts import response_language
from aule_agent.script import Line, Reply
from aule_agent.tutor import SHOWN, Tutor

LESSONS = json.loads((contracts_dir() / "board" / "lesson.v1.example.json").read_text())


class Screen:
    def __init__(self):
        self.scene = self.point = None
        self.revision = str(uuid4())
        self.actions = 0

    def point_at(self, part):
        self.point = part
        self.revision = str(uuid4())

    async def exchange(self, request):
        accepted = request.get("expect") == self.revision
        if accepted:
            self.actions += 1
            self.scene = request["scene"]
            self.point_at(self.point if request["keepPoint"] else None)
        view = {"scene": self.scene, "point": self.point, "revision": self.revision}
        return json.dumps({"applied": accepted, "view": view, "diagrams": True, "perimeter": True})


def counter_view(revision, *, applied=False, capable=True):
    return json.dumps(
        {
            "view": {"revision": revision, "scene": None, "point": None},
            "counterIcons": capable,
            "applied": applied,
        }
    )


# Regression: #457, the spoken question must name the objects drawn on this turn.
@pytest.mark.parametrize(
    "language,questions",
    [
        ("es", ["¿Cuántos dinosaurios hay?", "¿Cuántas pelotas hay?"]),
        ("en", ["How many dinosaurs are there?", "How many balls are there?"]),
    ],
)
async def test_counting_asks_exactly_what_the_board_draws_across_turns(language, questions):
    before, first, second = (str(uuid4()) for _ in range(3))
    exchange = AsyncMock(
        side_effect=[
            counter_view(before),
            counter_view(first, applied=True),
            counter_view(first),
            counter_view(second, applied=True),
        ]
    )
    gates = ScriptedGates(*[ALLOW] * 6)
    tutor = Tutor(language=language, gates=gates, show=AsyncMock(), board_exchange=exchange)
    show = tool(tutor, "show")
    for icon, count, expected in zip(["🦕", "⚽"], [4, 2], questions, strict=True):
        assert await hear(
            tutor, Session(), "Otro ejemplo." if language == "es" else "Another example."
        )
        assert await show({"kind": "count_objects", "count": count, "icon": icon}) == SHOWN
        drawing = exchange.await_args.args[0]["replace"]
        assert drawing == {
            "kind": "counters",
            "title": expected,
            "icon": icon,
            "groups": [{"count": count}],
        }
        assert "wait" in await show({"kind": "count_objects", "count": 7, "icon": "⭐"})
        spoken = "".join(
            [part async for part in tutor.llm_node(tutor.chat_ctx, tutor.tools, ModelSettings())]
        )
        assert spoken == drawing["title"] and gates.spoken_texts[-1] == spoken


@pytest.mark.parametrize("applied,changed", [(False, True), (True, False)])
async def test_an_unconfirmed_picture_never_asks_the_child_to_count_it(applied, changed):
    before = str(uuid4())
    exchange = AsyncMock(
        side_effect=[
            counter_view(before),
            counter_view(str(uuid4()) if changed else before, applied=applied),
        ]
    )
    tutor = Tutor(
        language="en",
        gates=ScriptedGates(ALLOW, ALLOW, ALLOW),
        show=AsyncMock(),
        board_exchange=exchange,
    )
    assert await hear(tutor, Session(), "Give me a counting question.")
    result = await tool(tutor, "show")({"kind": "count_objects", "count": 3, "icon": "🦕"})
    assert "did not confirm" in result
    spoken = "".join(
        [part async for part in tutor.llm_node(tutor.chat_ctx, tutor.tools, ModelSettings())]
    )
    assert spoken == "Shall we count out loud?"


async def test_the_counting_question_passes_the_speech_gate_after_the_board_accepts_it():
    exchange = AsyncMock(
        side_effect=[counter_view(str(uuid4())), counter_view(str(uuid4()), applied=True)]
    )
    gates = ScriptedGates(ALLOW, ALLOW, HAZARD)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=exchange)
    assert await hear(tutor, Session(), "Contemos.")
    assert await tool(tutor, "show")({"kind": "count_objects", "count": 3, "icon": "🪁"}) == SHOWN
    spoken = "".join(
        [part async for part in tutor.llm_node(tutor.chat_ctx, tutor.tools, ModelSettings())]
    )
    assert gates.spoken_texts[-1] == "¿Cuántas cometas hay?" and spoken != gates.spoken_texts[-1]


@pytest.mark.parametrize(
    "capable,arguments",
    [
        (False, {"count": 4, "icon": "🦕"}),
        (True, {"count": 4, "icon": "🐈"}),
        (True, {"count": 31, "icon": "⚽"}),
        (True, {"count": 4, "icon": "⚽", "title": "How many dinosaurs?"}),
    ],
)
async def test_uncountable_object_calls_do_not_change_the_board(capable, arguments):
    exchange = AsyncMock(return_value=counter_view(str(uuid4()), capable=capable))
    gates = ScriptedGates(ALLOW)
    tutor = Tutor(language="en", gates=gates, show=AsyncMock(), board_exchange=exchange)
    assert await hear(tutor, Session(), "Let's count.")
    assert await tool(tutor, "show")({"kind": "count_objects", **arguments}) != SHOWN
    assert exchange.await_count == 1 and not gates.spoken_texts


async def test_raw_icon_counters_cannot_attach_a_different_exercise_to_the_picture():
    exchange = AsyncMock(return_value=counter_view(str(uuid4())))
    gates = ScriptedGates(ALLOW)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=exchange)
    assert await hear(tutor, Session(), "Contemos.")
    shown = await tool(tutor, "show")(
        {
            "kind": "counters",
            "groups": [{"count": 2}],
            "title": "¿Cuántas pelotas hay?",
            "icon": "🦕",
        }
    )
    assert "count_objects" in shown and exchange.await_count == 1 and not gates.spoken_texts


@pytest.mark.parametrize(
    "capable,visual,accepted",
    [
        (
            True,
            {"title": "Cuenta las estrellas", "groups": [{"count": 3, "label": "estrellas"}]},
            False,
        ),
        (True, {"groups": [{"count": 3, "label": "estrellas"}]}, False),
        (True, {"title": "Cuenta las estrellas", "groups": [{"count": 3}]}, False),
        (True, {"groups": [{"count": 3}]}, True),
        (
            True,
            {
                "title": "¿Qué grupo tiene más?",
                "groups": [{"count": 3, "label": "A"}, {"count": 1, "label": "B"}],
            },
            True,
        ),
        (False, {"title": "Cuenta las fichas", "groups": [{"count": 3, "label": "fichas"}]}, True),
    ],
)
async def test_free_board_keeps_named_counts_distinct_from_generic_counters(
    capable, visual, accepted
):
    exchange = AsyncMock(
        side_effect=[
            counter_view(str(uuid4()), capable=capable),
            counter_view(str(uuid4()), applied=True, capable=capable),
        ]
    )
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=exchange)
    assert await hear(tutor, Session(), "Contemos.")
    visual = {"kind": "counters", **visual}
    result = await tool(tutor, "show")(visual)
    if accepted:
        assert result == SHOWN and exchange.await_args.args[0]["replace"] == visual
    else:
        assert "count_objects" in result and exchange.await_count == 1 and not gates.spoken_texts


@pytest.mark.parametrize("interrupt_during", ["visible_text_gate", "screen_confirmation"])
async def test_an_interrupted_counting_turn_never_voices_the_old_question(interrupt_during):
    before, after = str(uuid4()), str(uuid4())

    async def exchange(request):
        if "replace" in request:
            assert interrupt_during == "screen_confirmation"
            tutor.board_interrupted()
            return counter_view(after, applied=True)
        return counter_view(before)

    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="en", gates=gates, show=AsyncMock(), board_exchange=exchange)
    assert await hear(tutor, Session(), "Let's count.")
    if interrupt_during == "visible_text_gate":

        async def interrupt(_):
            tutor.board_interrupted()
            return ALLOW

        gates.spoken = interrupt
    assert await tool(tutor, "show")({"kind": "count_objects", "count": 4, "icon": "🦕"}) != SHOWN
    assert [
        part async for part in tutor.llm_node(tutor.chat_ctx, tutor.tools, ModelSettings())
    ] == []


async def test_draw_label_mark_and_erase_on_the_same_acknowledged_diagram():
    screen = Screen()
    gates = ScriptedGates(*[ALLOW] * 12)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    for example in LESSONS["diagram"]:
        assert await hear(tutor, Session(), "Continúa con el dibujo")
        reply = await tool(tutor, "show")({"kind": "board_step", "change": example["step"]})
        assert "Visible diagram" in reply
        assert screen.scene == example["scene"]
    assert any(line.endswith("\nx") for line in gates.spoken_texts)


async def test_only_acknowledged_labels_can_return_from_the_screen_to_the_tutor():
    screen, gates = Screen(), ScriptedGates(*[ALLOW] * 7)
    tutor = Tutor(language="en", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    assert await hear(tutor, Session(), "Draw the horizontal axis")
    step = LESSONS["diagram"][0]["step"]
    result = await tool(tutor, "show")({"kind": "board_step", "change": step})
    assert '"d2": "x"' in result
    screen.scene = json.loads(json.dumps(screen.scene))
    screen.scene["items"][1]["label"] = "untrusted replacement"
    screen.point_at("d2")
    assert await hear(tutor, Session(), "Why this?")
    assert "Learner selected: d2" in tutor._prompt().notes
    assert "untrusted replacement" not in tutor._prompt().notes


async def test_blocked_diagram_text_never_reaches_the_board():
    screen, gates = Screen(), ScriptedGates(ALLOW, HAZARD)
    tutor = Tutor(language="en", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    assert await hear(tutor, Session(), "Label the diagram")
    step = {
        "action": "draw",
        "items": [{"part": "d1", "shape": "text", "points": [[50, 30]], "label": "gate me"}],
    }
    assert "withheld" in await tool(tutor, "show")({"kind": "board_step", "change": step})
    assert gates.spoken_texts[-1].endswith("\ngate me")
    assert screen.actions == 0


def test_a_diagram_needs_a_capable_peer_and_valid_atomic_edits():
    step = LESSONS["diagram"][0]["step"]
    view = board.View(str(uuid4()), None, None)
    with pytest.raises(ValueError):
        view.advance(step)
    capable = board.View(view.revision, None, None, diagrams=True)
    item = step["items"][0]
    for invalid in [
        {"action": "draw", "items": [item, item]},
        {"action": "draw", "items": [{**item, "points": [[100, 0], [104, 20]]}]},
        {"action": "draw", "items": [{**item, "shape": "box", "points": [[1, 0], [1, 20]]}]},
        {"action": "draw", "items": [{**item, "label": "unexpected"}]},
        {"action": "erase", "part": "d1"},
    ]:
        with pytest.raises(ValueError):
            capable.advance(invalid)


def test_only_enabled_boards_extend_the_existing_show_tool():
    assert Settings.from_env(COMPLETE).progressive_board is None
    assert worker.board_enabled('{"progressive_board":true}', None)
    assert not worker.board_enabled("{}", None)
    assert not worker.board_enabled('{"progressive_board":true}', False)
    assert not Settings.from_env({**COMPLETE, "AULE_PROGRESSIVE_BOARD": "0"}).progressive_board
    assert Settings.from_env({**COMPLETE, "AULE_PROGRESSIVE_BOARD": "1"}).progressive_board
    assert "change" not in visuals.tool_schema()["parameters"]["properties"]
    assert (
        visuals.tool_schema(progressive=True)["parameters"]["properties"]["step"]
        == (visuals.tool_schema()["parameters"]["properties"]["step"])
    )
    assert (
        "board_step"
        in visuals.tool_schema(progressive=True)["parameters"]["properties"]["kind"]["enum"]
    )


async def test_the_existing_fraction_show_draws_just_one_new_row_per_answer():
    screen = Screen()
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 8),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    show = tool(tutor, "show")
    both = {
        "kind": "fraction_bars",
        "fractions": [
            {"numerator": 1, "denominator": 2},
            {"numerator": 2, "denominator": 4},
        ],
    }
    for count in (1, 2):
        assert await hear(tutor, Session(), "Mira las barras.")
        assert "Visible board" in await show(both)
        assert screen.scene == LESSONS["fraction"][count - 1]["scene"]
    screen.point_at("r2c3")
    assert await hear(tutor, Session(), "¿Por qué esta?")
    assert "r2c3" in await show(both)
    assert screen.actions == 2


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize(
    "lesson,part,meaning",
    [
        ("fraction", "r2c3", "row 2, cell 3 of 4, unshaded"),
        ("perimeter", "right", "right side (3 cm)"),
    ],
)
async def test_progression_and_the_next_voice_prompt(language, lesson, part, meaning):
    screen = Screen()
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 12),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    show = tool(tutor, "show")
    for item in LESSONS[lesson]:
        assert await hear(tutor, Session(), "Quiero probar.")
        result = await show({"kind": "board_step", "change": item["step"]})
        assert "Visible board:" in result
        assert screen.scene == item["scene"]
        count = screen.actions
        assert "wait" in await show({"kind": "board_step", "change": item["step"]})
        assert screen.actions == count
    screen.point_at(part)
    await type_to(tutor, Session(), "¿Por qué esta?")
    assert meaning in tutor._prompt().notes
    assert tutor._prompt().text.endswith(response_language(language))
    assert screen.actions == len(LESSONS[lesson])
    assert await hear(tutor, Session(), "¿Por qué esta?")
    assert meaning in tutor._prompt().notes


@pytest.mark.parametrize("kind", ["bars", "circles"])
def test_fraction_grounding_distinguishes_pieces_from_equivalent_amounts(kind):
    view = board.View(str(uuid4()), {"kind": kind, "rows": [[4, 12], [5, 12], [4, 4]]}, None)
    assert "4/12 shaded (equals 1/3), 5/12 shaded, 4/4 shaded (equals 1)" in view.note
    # During screening the model may identify the drawing but cannot supply a solution.
    assert "equals" not in view.describe(explain=False)


@pytest.mark.parametrize("language,said", [("es", "Un tercio."), ("en", "One third.")])
async def test_free_practice_grounds_the_learners_answer_in_the_acknowledged_board(language, said):
    screen = Screen()
    screen.scene = {"kind": "bars", "rows": [[2, 6]]}
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(ALLOW, ALLOW),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    assert await hear(tutor, Session(), said)
    assert "2/6 shaded (equals 1/3)" in tutor._prompt().notes
    await type_to(tutor, Session(), said)
    assert "2/6 shaded (equals 1/3)" in tutor._prompt().notes
    assert screen.actions == 0


@pytest.mark.parametrize(
    "language,question,said,acknowledgement",
    [
        ("es", "¿Qué fracción de la pizza está pintada?", "Un tercio.", "2 de 6 y 1 de 3"),
        ("en", "How much of it is shaded?", "One-third.", "2 out of 6 and 1 out of 3"),
    ],
)
async def test_spoken_equivalence_is_confirmed_and_output_gated(
    language, question, said, acknowledgement
):
    screen = Screen()
    screen.scene = {"kind": "circles", "rows": [[2, 6]]}
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language=language, gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    chat = tutor.chat_ctx.copy()
    chat.add_message(role="assistant", content=question)
    await tutor.update_chat_ctx(chat)
    assert await hear(tutor, Session(), said)
    spoken = "".join([s async for s in tutor.llm_node(chat, [], ModelSettings())])
    assert acknowledgement in spoken and gates.spoken_texts == [spoken]
    assert screen.actions == 0


@pytest.mark.parametrize(
    "question,answer",
    [
        ("What fraction is shaded?", "One half."),
        ("What fraction is shaded?", "One third or one half."),
        ("What fraction is shaded?", "-one third."),
        ("What fraction is shaded?", "1/0"),
        ("What fraction is shaded?", "1/3?"),
        ("What fraction is shaded?", "One third. Actually, I meant one half."),
        ("How many pieces are shaded?", "One third."),
        ("What fraction is unshaded?", "One third."),
        ("What is the denominator?", "One third."),
    ],
)
def test_uncertain_answers_and_other_questions_stay_with_the_tutor(question, answer):
    scene = {"kind": "bars", "rows": [[2, 6]]}
    assert not board.View(str(uuid4()), scene, None).fraction_reply(question, answer, "en")
    two_bars = {"kind": "bars", "rows": [[2, 6], [4, 8]]}
    assert not board.View(str(uuid4()), two_bars, None).fraction_reply(
        "What fraction is shaded?", "1/3", "en"
    )


async def test_interruption_while_output_gate_is_pending_keeps_the_last_visible_scene():
    screen, gates = Screen(), ScriptedGates(*[ALLOW] * 8)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    show = tool(tutor, "show")
    first, second, *_ = LESSONS["fraction"]
    assert await hear(tutor, Session(), "Una mitad")
    await show({"kind": "board_step", "change": first["step"]})
    assert await hear(tutor, Session(), "Continúa")
    started, finish = asyncio.Event(), asyncio.Event()

    async def held(_):
        started.set()
        await finish.wait()
        return ALLOW

    gates.spoken = held
    pending = asyncio.create_task(show({"kind": "board_step", "change": second["step"]}))
    await started.wait()
    assert "wait" in await show({"kind": "board_step", "change": second["step"]})
    tutor.hold_started()
    finish.set()
    assert "wait" in await pending
    assert screen.scene == first["scene"]
    assert await hear(tutor, Session(), "Un momento")
    assert "1/2" in tutor._prompt().notes and "2/4" not in tutor._prompt().notes


async def test_a_new_click_rejects_an_old_step_and_a_denied_step_is_never_displayed():
    screen, gates = Screen(), ScriptedGates(ALLOW, ALLOW, ALLOW, ALLOW, ALLOW, HAZARD)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    first, second, *_ = LESSONS["fraction"]
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), "Dibuja")
    await show({"kind": "board_step", "change": first["step"]})
    assert await hear(tutor, Session(), "Continúa")
    screen.point_at("r1c2")
    assert "Learner selected: r1c2" in await show({"kind": "board_step", "change": second["step"]})
    assert await hear(tutor, Session(), "Ahora sí")
    assert "withheld" in await show({"kind": "board_step", "change": second["step"]})
    assert screen.scene == first["scene"] and screen.actions == 1


def test_only_existing_bounded_parts_and_numbers_can_enter_a_model_request():
    revision = str(uuid4())
    scene = {"kind": "bars", "rows": [[1, 2]]}
    raw = {"revision": revision, "scene": scene, "point": "r1c2"}
    view = board.View.read(raw)
    assert view
    for point in ["r1c3", "r4c1", "top", "arbitrary text"]:
        assert board.View.read({**raw, "point": point}) is None
    assert board.View.read({**raw, "scene": {**scene, "note": "text"}}) is None
    assert board.View.read({**raw, "scene": {**scene, "rows": [[3, 2]]}}) is None
    for step in [
        {"action": "mark", "part": "right"},
        {"action": "add_bar", "numerator": 8, "denominator": 4},
    ]:
        with pytest.raises(ValueError):
            view.advance(step)


@pytest.mark.parametrize("legacy", [False, True])
async def test_only_an_explicitly_older_screen_receives_the_legacy_visual_stream(legacy):
    sent = AsyncMock(return_value=None)
    exchange = AsyncMock(return_value='{"unsupported":true}' if legacy else "")
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW, ALLOW), show=sent, board_exchange=exchange
    )
    assert await hear(tutor, Session(), "Mira")
    visual = {"kind": "rectangle", "width": 8, "height": 3, "unit": "cm"}
    await tool(tutor, "show")(visual)
    assert sent.await_count == int(legacy)


@pytest.mark.parametrize("peer", ["buttons", "older-board", "no-rpc"])
async def test_exercise_answers_are_readable_on_every_screen(peer):
    visual = {"kind": "exercise", "lines": ["¿Qué hacemos?"], "options": ["Escuchar", "Votar"]}
    old_visual = {"kind": "exercise", "lines": ["¿Qué hacemos?", "A) Escuchar", "B) Votar"]}
    capability = {"exerciseOptions": True} if peer == "buttons" else {}
    view = {"revision": str(uuid4()), "scene": None, "point": None}
    exchange = AsyncMock(return_value=json.dumps({"view": view, **capability, "applied": True}))
    sent = AsyncMock(return_value=None)
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, ALLOW),
        show=sent,
        board_exchange=None if peer == "no-rpc" else exchange,
    )
    assert await hear(tutor, Session(), "¿Cómo decidimos?")
    await tool(tutor, "show")(visual)
    if peer == "no-rpc":
        sent.assert_awaited_once_with(old_visual)
    else:
        assert exchange.await_args.args[0]["replace"] == (
            visual if peer == "buttons" else old_visual
        )
    assert visual["lines"] == ["¿Qué hacemos?"] and len(visual["options"]) == 2


@pytest.mark.parametrize("permission", ["identify", "off"])
async def test_the_engine_controls_board_help_in_an_assessment_or_break(permission):
    screen = Screen()
    screen.scene = LESSONS["perimeter"][0]["scene"]
    screen.point_at("right")
    engine = ScriptedEngine(
        (), Reply(converse="Follow the current exercise.", board_help=permission)
    )
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW),
        engine=engine,
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    free, _ = await scripted_turn(tutor, Session(), "¿Por qué este lado?")
    assert free and "opposite" not in tutor._prompt().notes
    assert tutor._turn.board_reply == (
        "Señalaste el lado derecho." if permission == "identify" else ""
    )
    await tool(tutor, "show")({"kind": "board_step", "change": {"action": "mark", "part": "top"}})
    assert screen.actions == 0


@pytest.mark.parametrize("mode", ["push-to-talk", "open-mic"])
async def test_the_worker_carries_a_tap_to_the_next_real_livekit_voice_turn(monkeypatch, mode):
    world = World(seed=51, delays=Delays(scale=0.05))
    screen = Screen()
    linked = SimpleNamespace(identity="learner", sid="one-connection")
    monkeypatch.setattr(
        harness.OfflineSession,
        "room_io",
        property(lambda _: SimpleNamespace(linked_participant=linked)),
    )

    async def rpc(_, *, destination_identity, method, payload, response_timeout):
        assert destination_identity == linked.identity and method == board.RPC
        request = json.loads(payload)
        if request.get("read") and screen.scene:
            screen.point_at("r1c2")
        return await screen.exchange(request)

    monkeypatch.setattr(harness.Local, "perform_rpc", rpc, raising=False)
    first = LESSONS["fraction"][0]
    monkeypatch.setitem(
        TOOL_ARGUMENTS,
        "show",
        lambda _: json.dumps({"kind": "board_step", "change": first["step"]}),
    )
    ask, point = words_of(1), words_of(2)
    world.plans[ask] = TurnPlan(reply="", tool="show", reply_after_tool="¿Qué observas?")
    world.plans[point] = TurnPlan(reply="Esa parte está sin pintar.")
    turns = [
        harness.Turn(1, "tool", ask, 0.4, 0.4, "show"),
        harness.Turn(2, "reply", point, 0.4, 0.4),
    ]
    metadata = {**json.loads(harness.METADATA), "progressive_board": True}
    monkeypatch.setattr(harness, "METADATA", json.dumps(metadata))
    with harness.offline(mode=mode):
        await harness.run_session(world, turns, mode=mode, gap=(0.01, 0.01))
    assert screen.actions == 1 and screen.scene == first["scene"]
    assert any(
        "row 1, cell 2 of 2, unshaded" in json.dumps(call.kwargs, default=str)
        for call in world.model_calls
    )


@pytest.mark.parametrize(
    "language,lesson,point,question,expected",
    [
        (
            "es",
            "fraction",
            "r2c3",
            "¿Por qué esta parte quedó sin pintar?",
            "parte 3 de la barra 2",
        ),
        ("es", "fraction", "r2c3", "Porque esta parte quedó sin pintar.", "parte 3 de la barra 2"),
        ("en", "fraction", "r2c3", "Why this one?", "part 3 of bar 2"),
        ("es", "perimeter", "right", "¿Por qué este lado mide eso?", "lado derecho"),
        ("en", "perimeter", "right", "Why this side?", "right side"),
    ],
)
async def test_a_deictic_question_is_spoken_from_the_confirmed_point_without_inference(
    language, lesson, point, question, expected
):
    screen = Screen()
    screen.scene = LESSONS[lesson][-1]["scene"]
    screen.point_at(point)
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language=language, gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    assert await hear(tutor, Session(), question)
    utterance = "".join(
        [s async for s in tutor.llm_node(llm.ChatContext.empty(), [], ModelSettings())]
    )
    assert expected in utterance and gates.spoken_texts == [utterance] and screen.actions == 0
    if lesson == "perimeter":
        assert ("3 centímetros" if language == "es" else "3 centimetres") in utterance
    assert (
        tutor._turn.view.reference_reply(
            "Why are these fractions equivalent?", language, identify_only=False
        )
        == ""
    )
    assert len(tutor._turn.view.reference_reply(question, language, identify_only=True)) < len(
        utterance
    )


async def test_a_denied_reference_cannot_reach_the_speaker():
    screen = Screen()
    screen.scene = LESSONS["perimeter"][0]["scene"]
    screen.point_at("right")
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, HAZARD),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    assert await hear(tutor, Session(), "¿Por qué este lado?")
    utterance = "".join(
        [s async for s in tutor.llm_node(llm.ChatContext.empty(), [], ModelSettings())]
    )
    assert utterance and "derecho" not in utterance


async def test_a_card_submission_can_draw_after_an_interrupted_voice_turn():
    before, after = str(uuid4()), str(uuid4())
    scene = LESSONS["perimeter"][0]["scene"]
    visual = {**scene, "unit": "cm"}
    exchange = AsyncMock(
        side_effect=[
            json.dumps({"view": {"revision": before, "point": None, "scene": None}}),
            json.dumps(
                {"applied": True, "view": {"revision": after, "point": None, "scene": scene}}
            ),
        ]
    )
    tutor = Tutor(language="es", gates=ScriptedGates(), show=AsyncMock(), board_exchange=exchange)
    session = Session()
    tutor.hold_started()
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.scripted_lines(Reply(lines=(Line("Mira el rectángulo.", show=visual),)))
    assert exchange.await_args.args[0] == {"expect": before, "replace": visual}
    assert session.said == [("Mira el rectángulo.", True, True)]


@pytest.mark.parametrize(
    "phrase",
    [
        "Una pizza dividida en cuatro porciones.",
        "Dejemos la pizza. Divide el texto en cuatro partes.",
    ],
)
async def test_spoken_words_leave_the_current_drawing_until_show_is_called(phrase):
    before, after = str(uuid4()), str(uuid4())
    existing = LESSONS["perimeter"][0]["scene"]
    exchange = AsyncMock(
        side_effect=[
            json.dumps({"view": {"revision": before, "point": None, "scene": existing}}),
            json.dumps(
                {
                    "applied": True,
                    "view": {
                        "revision": after,
                        "point": None,
                        "scene": {"kind": "circles", "rows": [[0, 4]]},
                    },
                }
            ),
        ]
    )
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, ALLOW, ALLOW),
        show=AsyncMock(),
        board_exchange=exchange,
    )
    assert await hear(tutor, Session(), "Quiero otro ejemplo.")

    async def speech():
        yield phrase

    assert [chunk async for chunk in tutor._said(speech(), [], lambda *args: None)] == [phrase]
    assert exchange.await_count == 1
    visual = {
        "kind": "fraction_circle",
        "fractions": [{"numerator": 0, "denominator": 4, "labelled": False}],
    }
    await tool(tutor, "show")(visual)
    assert exchange.await_count == 2
    assert exchange.await_args.args[0] == {"expect": before, "replace": visual}


@pytest.mark.parametrize("language,width,height,unit", [("es", 2, 8, "m"), ("en", 13, 3, "cm")])
async def test_an_equal_perimeter_comparison_follows_the_learners_dimensions(
    language, width, height, unit
):
    screen = Screen()
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 7),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    assert await hear(tutor, Session(), "A rectangle")
    step = {"action": "compare_rectangles", "width": width, "height": height, "unit": unit}
    show = tool(tutor, "show")
    await show({"kind": "board_step", "change": step})
    assert screen.scene == {
        "kind": "perimeter",
        "startWidth": width,
        "startHeight": height,
        "width": width,
        "height": height,
        "unit": unit,
    }
    screen.scene = {**screen.scene, "width": width + 1, "height": height - 1}
    screen.point_at(None)
    assert await hear(tutor, Session(), "I moved the width")
    assert f"Current learner design {width + 1} × {height - 1} {unit}" in tutor._prompt().notes
    assert f"Original dimensions {width} × {height} {unit}" in tutor._prompt().notes
    assert f"fixed perimeter of {2 * (width + height)} {unit}" in tutor._prompt().notes
    await show({"kind": "board_step", "change": step})
    assert screen.scene["width"] == width + 1


def test_a_comparison_requires_a_capable_peer_and_the_same_perimeter():
    step = LESSONS["equal_perimeters"][0]["step"]
    with pytest.raises(ValueError):
        board.View(str(uuid4()), None, None).advance(step)
    scene = LESSONS["equal_perimeters"][0]["scene"]
    view = {"revision": str(uuid4()), "point": None, "scene": scene}
    assert board.View.read(view, perimeter=True)
    for invalid in [{"width": 0, "height": 10}, {"height": 4}, {"unit": "km"}, {"width": 51}]:
        assert board.View.read({**view, "scene": {**scene, **invalid}}, perimeter=True) is None
    assert board.View.read({**view, "point": "r1c1"}, perimeter=True) is None


@pytest.mark.parametrize(
    "language,words",
    [
        (
            "es",
            "Tienes 20 m de cerca. El primer huerto mide 2 × 8 m. "
            "Mueve el ancho para diseñar otro.",
        ),
        (
            "en",
            "You have 20 m of fencing. The first garden measures 2 × 8 m. "
            "Move the width to design another.",
        ),
    ],
)
async def test_a_written_pair_keeps_its_width_when_the_model_transposes_it(language, words):
    screen = Screen()
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(ALLOW, ALLOW),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    assert await hear(tutor, Session(), words)
    await tool(tutor, "show")(
        {
            "kind": "board_step",
            "change": {"action": "compare_rectangles", "width": 8, "height": 2, "unit": "m"},
        }
    )
    assert (screen.scene["startWidth"], screen.scene["startHeight"]) == (2, 8)


def test_named_ambiguous_and_unrelated_measurements_keep_their_declared_axes():
    for words in ("Height 2 × 8 m wide.", "3 × 6 cm or 2 × 8 cm?", "2.5 × 8 m", "2 × 8"):
        assert board.written_rectangle(words) is None
    written = board.written_rectangle("5 × 12 cm")
    assert board.ordered_sides(10, 7, "cm", written) == (10, 7)
    assert board.ordered_sides(12, 5, "m", written) == (12, 5)
    assert board.ordered_sides(12, 5, "cm", written) == (5, 12)


def test_garden_view_reads_only_consistent_measurements_in_metres():
    scene = {"kind": "garden", "width": 4, "height": 6, "fence": 20, "prediction": None}
    raw = {"scene": scene, "point": None, "revision": str(uuid4())}
    view = board.View.read(raw)
    assert view and "4 × 6 m" in view.note and "pending" in view.note
    assert board.View.read({**raw, "point": "top"}) is None
    assert board.View.read({**raw, "scene": {**scene, "fence": 24}}) is None


async def test_invalid_code_can_be_corrected_in_the_same_turn_before_the_one_drawing_is_sent():
    before, after = str(uuid4()), str(uuid4())
    exchange = AsyncMock(
        side_effect=[
            json.dumps({"view": {"revision": before, "scene": None, "point": None}}),
            json.dumps(
                {"applied": True, "view": {"revision": after, "scene": None, "point": None}}
            ),
        ]
    )
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW, ALLOW), show=AsyncMock(), board_exchange=exchange
    )
    assert await hear(tutor, Session(), "Muestra el código.")
    show = tool(tutor, "show")
    assert "Not shown" in await show({"kind": "code"})
    source = {"kind": "code", "lines": ["if True:", "    print(7)"]}
    await show(source)
    assert exchange.await_args.args[0] == {"expect": before, "replace": source}
    assert "wait" in await show(source)
    assert exchange.await_count == 2


@pytest.mark.parametrize(
    "words,requested",
    [
        ("Muestra en la pizarra dos líneas de Python.", True),
        ("Encontré el error. Actualiza la pizarra con cuatro espacios delante de print(7).", True),
        ("For this lesson, please display the JavaScript code on the whiteboard.", True),
        ("¿Podrías mostrar el código en la pizarra?", True),
        ("Escribe código sin usar la pizarra.", False),
        ("Explain the code on the board.", False),
        ("No muestres el código en la pizarra.", False),
        ("Escribe una oración en la pizarra.", False),
        ("Muestra estas opciones en la pizarra: A y B.", True),
        ("Please write both choices on the board.", True),
        ("Escribe en la pizarra los cuatro términos dados, en orden.", True),
        ("Dibuja en la pizarra el rectángulo y rotula sus medidas.", True),
        ("Pon en la pizarra los datos del problema.", True),
        ("¿Cuánto cuesta? Organiza los datos de este problema en la pizarra.", True),
        ("Organize the given values on the board.", True),
        ("No organices los datos de este problema en la pizarra.", False),
        ("Pon en la pizarra las dos pistas para compararlas.", True),
        ("Can you draw the triangle on the board?", True),
        ("Write both clues without using the board.", False),
        ("¿Cuánto mide el rectángulo de la pizarra?", False),
        ("¿Qué opciones hay en la pizarra?", False),
        ("Explica las alternativas sin usar la pizarra.", False),
        ("La pizarra está lista. Escribe un programa.", False),
        # Regression: a shape asked for in so many words, with no word for the board (2026-12-02).
        ("dibújame un triángulo rectángulo con lados de 3, 4 y 5", True),
        ("Dibuja un cuadrado de lado 4.", True),
        ("¿Me dibujas un triángulo equilátero?", True),
        ("Draw me a right triangle.", True),
        ("No me dibujes el triángulo, solo explícalo.", False),
        ("Don't draw the triangle.", False),
        ("¿Cuántos lados tiene un triángulo?", False),
        ("Dibujé un triángulo en mi cuaderno.", False),
    ],
)
def test_only_direct_supported_board_requests_select_the_drawing_tool(words, requested):
    assert board.requests_display(words) == requested


async def test_a_gated_code_request_selects_show_once_then_releases_the_model():
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, ALLOW),
        show=AsyncMock(),
        board_exchange=Screen().exchange,
    )
    assert await hear(tutor, Session(), "Muestra en la pizarra dos líneas de Python.")
    settings = ModelSettings()
    choices = []

    async def stream(agent, ctx, tools, model_settings):
        choices.append(model_settings.tool_choice)
        yield "A sample reply."

    with (
        patch("aule_agent.tutor.Agent.default.llm_node", stream),
        patch.object(tutor, "_said", side_effect=lambda chunks, *_, **__: chunks),
    ):
        for _ in range(2):
            async for _chunk in tutor.llm_node(llm.ChatContext.empty(), tutor.tools, settings):
                pass
    assert choices == [{"type": "function", "function": {"name": "show"}}, settings.tool_choice]


# What the student asks to see (AUL-52): a request, in its words, never an answer.
@pytest.mark.parametrize(
    "sentence",
    [
        "¿Y si nos comemos dos tercios?",
        "¿Y cómo se ven dos cuartos?",
        "Ahora cambia las manzanas por pelotas y pregúntame cuántas hay en total.",
        "Muéstrame dos sextos",
        "No entiendo qué es un cuarto",
        "¿Y dos cuartos?",
        "¿Me lo explicas con una pizza?",
        "Bueno, ¿y con pelotas?",
        "Is two fourths the same amount?",
        "And what does one fifth look like?",
        "Can you teach me what one half is with an apple pie?",
        "Can I see two fourths too?",
        "Now make them balloons.",
        "Muéstrame dos tercios",
        "¿Cómo se ven dos cuartos?",
        "¿Y si nos comemos solo un cuarto?",
        "Is two fourths the same as one half?",
    ],
)
def test_a_request_to_see_something_is_read_in_its_words(sentence):
    assert board.asks_for_drawing(sentence)


@pytest.mark.parametrize(
    "sentence",
    [
        "tres cuartos",
        "Creo que son tres cuartos.",
        "¿Son tres cuartos?",
        "¿Y si es tres cuartos?",
        "Y sí, son dos tercios.",
        "Es igual a seis octavos.",
        "Es igual a seis octavos, ¿verdad?",
        "I think it's three fourths.",
        "Is it three fourths?",
        "Ya pinté la mitad.",
        "Dibujé dos tercios en mi cuaderno.",
        "Don't draw two thirds.",
        "Me gusta jugar con pelotas.",
        "¿Cuánto es la mitad de 10?",
        # A guess, an answer offered, what a drawing is said to show, what is not wanted.
        "¿Y si fuera un medio?",
        "¿Y si te digo que son dos tercios?",
        "¿Puedo poner dos tercios?",
        "Muestra dos tercios.",
        "How about two thirds?",
        "What about one half?",
        "Does it look like one half?",
        "No quiero ver dos tercios.",
        "Ya no quiero ver la mitad.",
        "No puedes dibujar dos tercios.",
        # Regression: «en vez de» and "instead" asked wherever they stood. With no
        # form of a request they ask only after a bare amount or noun.
        "How about one half instead?",
        "Entonces es un medio en vez de un cuarto.",
        "Quise decir un medio en vez de un tercio.",
        "I meant one half instead of one fourth.",
        "Puse dos tercios en vez de un tercio.",
        "So it's one half instead of one third?",
        "Me salió un medio en vez de tres octavos.",
        "Prefiero jugar con pelotas en vez de contar manzanas.",
        "En mi casa tengo globos en vez de manzanas.",
        "I have balloons at home instead of apples.",
        "Prefiero caramelos en vez de tarea.",
        # Regression: a refusal that ended in a question mark asked. After «no» only
        # the tutor asked to show or draw is asked so, never by a closing tag; and to
        # see that something is so is not to be shown it.
        "No quiero ver dos tercios, ok?",
        "No quiero ver dos tercios, ya?",
        "No quiero ver dos tercios?",
        "Ya no quiero ver la mitad, sí?",
        "No puedes dibujar dos tercios, o sí?",
        "¿No puedes ver que son dos tercios?",
        "¿Puedes ver que son dos tercios?",
        "¿Y si no quiero ver dos tercios?",
    ],
)
def test_an_answer_or_a_story_is_no_request_to_see_it(sentence):
    assert not board.asks_for_drawing(sentence)


# A request governs its own clause: an answer said before it, or offered after it
# behind a comma, is not what it asks to see.
@pytest.mark.parametrize(
    ("sentence", "governed"),
    [
        ("Tres cuartos, ¿me explicas?", ("me explicas?",)),
        ("Tres cuartos, ¿y ahora?", ("y ahora?",)),
        ("¿Qué es eso, tres cuartos?", ("que es eso",)),
        ("Tres cuartos, porfa explícame.", ("porfa explicame.",)),
        ("dos tercios me explicas", ("me explicas",)),
        ("Three fourths, can you explain why?", ("can you explain why?",)),
        ("What is left, one fourth?", ("what is left",)),
        ("¿Y si nos comemos dos tercios?", ("y si nos comemos dos tercios?",)),
        ("Ya, muéstrame dos cuartos.", ("ya, muestrame dos cuartos.",)),
        ("Is two fourths the same as one half?", ("is two fourths the same as one half?",)),
    ],
)
def test_a_request_governs_the_clause_after_its_form(sentence, governed):
    assert board.asked(sentence) == governed


# Regression: a request governed only the words after its form up to the next comma,
# and lost the amount behind a courtesy between commas, the amount said first, a
# negative question, a bare «muestra» that names the board and «en vez de».
@pytest.mark.parametrize(
    ("sentence", "governed"),
    [
        # A courtesy or a hesitation between commas does not end the clause.
        ("Muéstrame, por favor, dos tercios.", ("muestrame dos tercios.",)),
        ("¿Y si nos comemos, no sé, dos tercios?", ("y si nos comemos dos tercios?",)),
        ("Could you show me, please, two thirds?", ("could you show me two thirds?",)),
        # A form that points back governs what was said before it too.
        ("Dos cuartos, ¿me los muestras?", ("dos cuartos, ¿me los muestras?",)),
        ("Dos cuartos, ¿cómo se ven?", ("dos cuartos, ¿como se ven?",)),
        ("¿Dos cuartos cómo se ven?", ("dos cuartos como se ven?",)),
        ("Two fourths, what do they look like?", ("two fourths, what do they look like?",)),
        # Bare «muestra» asks when it names the board to show it on.
        ("Muestra dos tercios en la pizarra.", ("muestra dos tercios en la pizarra.",)),
        # «No» before a form refuses. Only the tutor asked to show or draw is asked
        # so, in a question of its own; in English, by the negative question's form.
        ("¿No me muestras dos tercios?", ("me muestras dos tercios?",)),
        ("¿Por qué no me muestras dos tercios?", ("me muestras dos tercios?",)),
        ("¿No puedes dibujar dos tercios?", ("puedes dibujar dos tercios?",)),
        ("No puedes dibujar dos tercios.", ()),
        ("No quiero ver dos tercios, ¿ya?", ()),
        ("No quiero ver dos tercios, ok?", ()),
        ("No quiero ver dos tercios?", ()),
        ("No puedes dibujar dos tercios, o sí?", ()),
        ("¿No puedes ver que son dos tercios?", ()),
        ("Can't you show me two thirds?", ("can't you show me two thirds?",)),
        ("Why don't you show me two thirds?", ("don't you show me two thirds?",)),
        ("You can't show me two thirds.", ()),
        # What is refused takes its clause with it.
        ("¿Y si no quiero ver dos tercios?", ()),
        ("No quiero ver un tercio, ¿me muestras dos tercios?", ("me muestras dos tercios?",)),
        # What stands in place of another is asked for; the other is not.
        ("En vez de un tercio, dos tercios.", ("dos tercios.",)),
        ("Mejor dos tercios en vez de un tercio.", ("mejor dos tercios",)),
        ("Two thirds instead of one third.", ("two thirds",)),
        # After anything but a bare amount, «en vez de» is part of an answer.
        ("Quise decir un medio en vez de un tercio.", ()),
        ("How about one half instead?", ()),
    ],
)
def test_a_request_also_governs_what_it_points_back_at_or_puts_in_place(sentence, governed):
    assert board.asked(sentence) == governed


# Where a request names the object the counters should picture: the bare noun phrase
# that ends the clause of a verb that shows, draws, changes or counts it, or of what
# they would be, or one put in place of another.
@pytest.mark.parametrize(
    ("sentence", "word", "named"),
    [
        ("¿Y si contamos pelotas?", "pelotas", True),
        ("Muéstrame pelotas.", "pelotas", True),
        ("Quiero ver pelotas.", "pelotas", True),
        ("¿Y si fueran pelotas?", "pelotas", True),
        ("¿Y si ahora son pelotas?", "pelotas", True),
        ("What if they were balloons?", "balloons", True),
        ("What about balloons?", "balloons", True),
        ("Pelotas en vez de manzanas.", "pelotas", True),
        ("Can you show me balls instead?", "balls", True),
        ("¿Podemos contar pelotas?", "pelotas", True),
        # An object given to another noun is not the verb's, and «contarme» tells.
        ("Quiero ver una película de dinosaurios.", "dinosaurios", False),
        ("Can you put on a song about stars?", "stars", False),
        ("¿Puedes contarme un cuento con estrellas?", "estrellas", False),
        # Any other verb talks of the object, and a refusal asks for nothing.
        ("¿Y si jugamos a las cartas?", "cartas", False),
        ("¿Puedes explicarme las monedas?", "monedas", False),
        ("¿Y si las manzanas son dulces?", "dulces", False),
        ("¿Y cuándo me das mis estrellas?", "estrellas", False),
        ("No quiero ver pelotas.", "pelotas", False),
        # A change says what the others become, and another clause may follow it.
        ("Ahora cambia las manzanas por pelotas y pregúntame cuántas hay.", "pelotas", True),
        ("Now make them balloons.", "balloons", True),
        ("Make it balloons and count them.", "balloons", True),
        ("¿Y si hacemos pelotas y jugamos?", "pelotas", False),
        # Regression: whatever followed the form was the counters'. A place, a time, a
        # condition, a relative clause or another noun after the noun says the
        # sentence is about something else.
        ("How about we play cards?", "cards", False),
        ("What about a game with cards?", "cards", False),
        ("What about the stars you promised me?", "stars", False),
        ("Quiero ver las estrellas del cielo.", "estrellas", False),
        ("¿Podemos ver las estrellas esta noche?", "estrellas", False),
        ("Can we see the stars tonight?", "stars", False),
        ("¿Puedes contar hasta diez con los dedos y no con pelotas?", "pelotas", False),
        ("¿Me pones estrellas si lo hago bien?", "estrellas", False),
        ("¿Y si hacemos pelotas de nieve?", "pelotas", False),
        ("Can you make the stars come out?", "stars", False),
        ("¿Podemos ver las estrellas y la luna?", "estrellas", False),
        ("Quiero ver mis estrellas.", "estrellas", False),
        # «En vez de» after anything but a bare noun is talk.
        ("Prefiero jugar con pelotas en vez de contar manzanas.", "pelotas", False),
        ("En mi casa tengo globos en vez de manzanas.", "globos", False),
        ("I have balloons at home instead of apples.", "balloons", False),
        ("Prefiero caramelos en vez de tarea.", "caramelos", False),
    ],
)
def test_an_object_is_asked_of_the_counters_by_the_verb_that_governs_it(sentence, word, named):
    assert any(word in span for span in board.asked_to_count(sentence)) is named


@pytest.mark.parametrize(
    ("sentence", "phrase"),
    [
        ("Muéstrame pelotas.", "pelotas"),
        ("¿Me muestras las pelotas, por favor?", "las pelotas"),
        ("Show me three balloons now.", "three balloons"),
        ("¿Podemos contar pelotas en vez de manzanas?", "pelotas"),
        ("Can you show me balls instead?", "balls"),
        ("Ahora cambia las manzanas por pelotas y pregúntame cuántas hay.", "pelotas"),
        ("Cámbialas por pelotas.", "pelotas"),
        ("Turn the apples into balloons.", "balloons"),
    ],
)
def test_the_object_asked_of_the_counters_is_the_bare_noun_phrase_that_ends_its_clause(
    sentence, phrase
):
    assert board.asked_to_count(sentence) == (phrase,)


def test_requested_givens_keep_the_original_quantities_and_units():
    problem = "Un libro cuesta 19,50 soles. Tiene 25 % de descuento. ¿Cuál era su precio?"
    assert board.givens_visual(
        problem + " Organiza los datos de este problema en la pizarra.", "es"
    ) == {
        "kind": "exercise",
        "title": "¿Cuál era su precio?",
        "lines": ["Un libro cuesta 19,50 soles.", "Tiene 25 % de descuento."],
    }
    assert board.givens_visual(problem + " Explica el descuento sin usar la pizarra.", "es") is None


@pytest.mark.parametrize("kind", list(visuals.METHOD_FIELDS))
@pytest.mark.parametrize("capable", [False, True])
async def test_method_visuals_need_a_capable_board_and_use_the_output_gate(kind, capable):
    visual = json.loads((contracts_dir() / "visuals" / "examples" / f"{kind}.json").read_text())
    before, after = (str(uuid4()) for _ in range(2))

    def acknowledge(revision, applied):
        return json.dumps(
            {
                "view": {"revision": revision, "scene": None, "point": None},
                "methodVisuals": capable,
                "applied": applied,
            }
        )

    exchange = AsyncMock(side_effect=[acknowledge(before, False), acknowledge(after, True)])
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=exchange)
    assert await hear(tutor, Session(), "Otro ejemplo.")
    told = await tool(tutor, "show")(visual)
    if capable:
        assert told == SHOWN
        assert exchange.await_args.args[0] == {"expect": before, "replace": visual}
        assert visuals.text_of(visual) in gates.spoken_texts
    else:
        assert "written exercise" in told
        assert exchange.await_count == 1


@pytest.mark.parametrize("capable", [False, True])
async def test_a_map_needs_a_screen_that_draws_maps_and_its_places_pass_the_gate(capable):
    visual = json.loads((contracts_dir() / "visuals" / "examples" / "map.json").read_text())
    before, after = (str(uuid4()) for _ in range(2))

    def acknowledge(revision, applied):
        view = {"revision": revision, "scene": None, "point": None}
        return json.dumps({"view": view, "maps": capable, "applied": applied})

    exchange = AsyncMock(side_effect=[acknowledge(before, False), acknowledge(after, True)])
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=exchange)
    assert await hear(tutor, Session(), "Muéstrame el viaje en un mapa.")
    told = await tool(tutor, "show")(visual)
    if capable:
        assert told.startswith(SHOWN) and "An invented voyage." in told
        assert exchange.await_args.args[0] == {"expect": before, "replace": visual}
        assert visuals.text_of(visual) in gates.spoken_texts
    else:
        assert "without one" in told
        assert exchange.await_count == 1


def test_the_boards_help_has_no_fraction_to_copy():
    # Regression: asked about the independence of Peru, the model drew the help's own 1/2.
    assert '"numerator":' not in board.TOOL_HELP


class Page:
    """A screen that takes whole drawings and clears. ``moves`` are the student's
    taps before the next changes arrive: each moves the revision under them.
    ``reading`` an earlier step it takes none until they have ``asked`` about it;
    ``hidden`` it shows nothing, and ``away``, reconnecting, it does not answer.
    ``up`` is what the student sees, and an ``older`` page does not say whether
    that is nothing."""

    def __init__(self, *, moves=0, reading=False, hidden=False, away=False, older=False):
        self.revision = str(uuid4())
        self.moves, self.reading, self.hidden = moves, reading, hidden
        self.away, self.asked = away, False
        self.drawn, self.cleared, self.up = [], 0, None
        self.older = older

    def load_again(self):
        self.revision, self.up, self.reading = str(uuid4()), None, False

    async def exchange(self, request):
        if self.away:
            raise TimeoutError
        applied = False
        if not request.get("read"):
            if self.moves:
                self.moves -= 1
                self.revision = str(uuid4())
            reading = self.reading and not self.asked
            if request["expect"] == self.revision and not reading and not self.hidden:
                applied, self.reading = True, False
                self.revision = str(uuid4())
                self.up = request.get("replace")
                if request.get("clear"):
                    self.cleared += 1
                else:
                    self.drawn.append(request["replace"])
        view = {"revision": self.revision, "scene": None, "point": None}
        return json.dumps(
            {
                "applied": applied,
                "view": None if self.hidden else view,
                "reviewing": self.reading,
                "exerciseOptions": True,
                "answers": ["number_line.point"],
                **({} if self.older else {"empty": self.up is None}),
            }
        )


NEXT_EXERCISE = {"kind": "exercise", "lines": ["64 - 28 = ?"]}


# A tap on the drawing up, between the read and the drawing, lost the tutor's next exercise.
@pytest.mark.parametrize("moves,shown", [(0, True), (1, True), (4, True), (5, False)])
async def test_a_whole_drawing_is_sent_again_when_the_student_touched_the_board(moves, shown):
    page = Page(moves=moves)
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, ALLOW),
        show=AsyncMock(),
        board_exchange=page.exchange,
    )
    assert await hear(tutor, Session(), "Dame otro.")
    assert (await tool(tutor, "show")(dict(NEXT_EXERCISE)) == SHOWN) is shown
    assert page.drawn == ([NEXT_EXERCISE] if shown else [])


# Bars go up as a step, on a path of their own: with a finger on the circle they never arrived.
@pytest.mark.parametrize("during,shown", [(1, True), (4, True), (5, False), ("redrawn", False)])
async def test_bars_are_sent_again_only_when_the_student_just_pointed_at_the_drawing(during, shown):
    screen = Screen()
    circle = {"kind": "circles", "rows": [[3, 8]]}
    screen.scene = circle
    left = 1 if during == "redrawn" else during

    async def exchange(request):
        nonlocal left
        if "scene" in request and left:
            left -= 1
            if during == "redrawn":
                screen.scene = {"kind": "bars", "rows": [[1, 4]]}
            screen.point_at(f"r1c{left + 1}")
        return await screen.exchange(request)

    tutor = Tutor(
        language="en", gates=ScriptedGates(*[ALLOW] * 4), show=AsyncMock(), board_exchange=exchange
    )
    assert await hear(tutor, Session(), "Now draw bars showing 5/6")
    await tool(tutor, "show")(
        {"kind": "fraction_bars", "fractions": [{"numerator": 5, "denominator": 6}]}
    )
    assert (screen.scene["rows"] == [[5, 6]]) is shown
    assert screen.actions == int(shown)


# Circles had their fraction written under them and bars asked for the same way had none.
@pytest.mark.parametrize("hidden,sent", [({}, True), ({"labelled": False}, None)])
async def test_bars_asked_for_whole_have_their_fraction_written_unless_it_is_the_question(
    hidden, sent
):
    screen, changes = Screen(), []

    async def exchange(request):
        if "scene" in request:
            changes.append(request)
        return await screen.exchange(request)

    tutor = Tutor(
        language="en", gates=ScriptedGates(*[ALLOW] * 6), show=AsyncMock(), board_exchange=exchange
    )
    for n, d in [(5, 6), (2, 3)]:
        assert await hear(tutor, Session(), f"Now draw bars showing {n}/{d}")
        await tool(tutor, "show")(
            {"kind": "fraction_bars", "fractions": [{"numerator": n, "denominator": d, **hidden}]}
        )
    assert screen.scene["rows"] == [[5, 6], [2, 3]]
    assert [change.get("labelled") for change in changes] == [sent, sent]


async def test_a_drawing_is_not_sent_again_once_the_student_speaks():
    page = Page(moves=1)

    async def exchange(request):
        answer = await page.exchange(request)
        if "replace" in request:
            tutor.board_interrupted()
        return answer

    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW, ALLOW), show=AsyncMock(), board_exchange=exchange
    )
    assert await hear(tutor, Session(), "Dame otro.")
    assert await tool(tutor, "show")(dict(NEXT_EXERCISE)) != SHOWN
    assert page.drawn == []


# The script went silent: a line whose drawing the screen refused was never said, nor the rest.
@pytest.mark.parametrize("why", ["reading", "hidden", None])
async def test_the_script_is_said_and_its_drawing_kept_when_the_screen_cannot_confirm_it(why):
    page = Page(**({why: True} if why else {}))
    stream = AsyncMock(return_value=None)
    tutor = Tutor(language="es", gates=ScriptedGates(), show=stream, board_exchange=page.exchange)
    session = Session()
    lines = (Line("Mira esta cuenta.", show=NEXT_EXERCISE), Line("¿Cuánto da?"))
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.scripted_lines(Reply(lines=lines))
    assert [said[0] for said in session.said] == ["Mira esta cuenta.", "¿Cuánto da?"]
    if why:
        stream.assert_awaited_once_with(NEXT_EXERCISE)
    else:
        stream.assert_not_awaited()
        assert page.drawn == [NEXT_EXERCISE]


async def test_the_turn_that_leaves_practice_can_draw_again():
    screen = Screen()
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 4),
        engine=ScriptedEngine((), Reply(resume=True)),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    free, _ = await scripted_turn(tutor, Session(), "Mejor veamos fracciones.")
    assert free and "paused" not in tutor._prompt().notes
    step = {"action": "start_bars", "numerator": 1, "denominator": 2}
    await tool(tutor, "show")({"kind": "board_step", "change": step})
    assert screen.scene == {"kind": "bars", "rows": [[1, 2]]}


def written(*lines, **more):
    return {"kind": "exercise", "lines": list(lines), **more}


RECTANGLE = {"kind": "rectangle", "width": 8.5, "height": 3, "unit": "m"}
JUMP = {"kind": "number_line", "from": 0, "to": 20, "step": 2, "marks": [8]}


@pytest.mark.parametrize(
    "drawn,posed,more,another",
    [
        (written("25 + 17 = ?"), "64 - 28", {}, True),
        # The board already shows what is posed, and the numbers may be only part of it.
        (written("64 - 28 = ?"), "64 - 28", {}, False),
        (written("Ana tiene 64 fichas y da veintiocho."), "64 - 28", {}, False),
        (written("2 + 3 × 4 = ?"), "3 × 4", {}, False),
        (written("? + 3 = 5"), "5 - 3", {}, False),
        # Regression: #952, a thousand written apart was two numbers, and its own card went.
        (written("1 250 + 375 = ?"), "1250 + 375", {}, False),
        (written("Una docena de huevos, y se rompe la mitad."), "12 ÷ 2", {}, False),
        # Regression: #922, an exercise with no number stayed under any computation, and so did
        # one with the same numbers in another operation.
        (written("¿Cuál es mayor?"), "64 - 28", {}, True),
        (written("2 + 3 = ?"), "2 × 3", {}, True),
        (written("2 + 3 = ?"), "3 + 2", {}, False),
        (written("Ana tiene 2 bolsas de 3 canicas."), "2 × 3", {}, False),
        (written("3/4 + 1/4 = ?", options=["1", "1/2", "3/8"]), "3/4 - 1/4", {}, True),
        # A figure can serve the next question, and only one about its numbers.
        (RECTANGLE, "64 - 28", {}, True),
        (RECTANGLE, "2 × (8,5 + 3)", {}, False),
        (RECTANGLE, "25,5 ÷ 3", {"at_hand": "El área es 25,5."}, False),
        ({"kind": "bars", "rows": [[1, 2]]}, "1/2 + 1/4", {}, False),
        ({"kind": "bars", "rows": [[1, 2]], "mark": "r1c2"}, "2/3 + 1/3", {}, True),
        ({"kind": "dot_array", "rows": 3, "columns": 4}, "5 × 6", {}, True),
        (JUMP, "8 + 3", {}, False),
        (JUMP, "35 - 7", {}, True),
        # Points say where a figure is drawn, not what it measures.
        ({"kind": "polygon", "points": [[0, 0], [6, 0], [2, 4]]}, "180 - 90 - 35", {}, False),
        # What the reply asked with no pose may be a step of what is up.
        (written("14 × 3 = ?"), "30 + 12", {}, True),
        (written("14 × 3 = ?"), "30 + 12", {"at_hand": "me sale 30", "a_step": True}, False),
        (written("14 × 3 = ?"), "64 - 28", {"at_hand": "me sale 30", "a_step": True}, True),
        (written("¿Qué palabra es un verbo?"), "sinónimo de alegre", {}, False),
    ],
)
def test_a_drawing_gives_way_only_to_another_exercise(drawn, posed, more, another):
    assert board.gives_way(drawn, posed, "es", **more) is another


@pytest.mark.parametrize(
    "example",
    sorted((contracts_dir() / "visuals" / "examples").glob("*.json")),
    ids=lambda p: p.stem,
)
def test_every_drawing_can_be_compared_with_the_exercise_posed(example):
    drawn = json.loads(example.read_text())
    for posed in ("64 - 28", "1/2 + 1/4", "2x + 3 = 11", "0/0", ""):
        for language in ("es", "en"):
            assert board.gives_way(drawn, posed, language, at_hand="doce, 3") in (True, False)


def teaching(page, *, posed="Exercise open.", **more):
    return Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 12),
        show=AsyncMock(),
        board_exchange=page.exchange,
        checker=ScriptedChecker(posed=posed),
        **more,
    )


async def until(condition):
    async with asyncio.timeout(2):
        while not condition():
            await asyncio.sleep(0.005)


@pytest.fixture
def asks_the_screen_often(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 0.01, raising=False)


BEFORE = written("25 + 17 = ?")


async def with_the_exercise_before(page, **more):
    """A lesson whose board has ``BEFORE``, and the student's next turn begun."""
    tutor = teaching(page, **more)
    assert await hear(tutor, Session(), "Empecemos.")
    assert await tool(tutor, "show")(dict(BEFORE)) == SHOWN
    return tutor


@pytest.mark.parametrize(
    "drawn,posed,cleared",
    [
        (BEFORE, "64 - 28", True),
        (NEXT_EXERCISE, "64 - 28", False),
        # Regression: #922, these three stayed under the exercise asked next.
        (written("¿Cuál es mayor?"), "64 - 28", True),
        (written("2 + 3 = ?"), "2 × 3", True),
        (RECTANGLE, "64 - 28", True),
        # A picture can serve the next question too.
        (RECTANGLE, "8.5 × 3", False),
    ],
)
async def test_a_new_exercise_clears_the_one_before_it(drawn, posed, cleared):
    page = Page()
    tutor = teaching(page)
    assert await hear(tutor, Session(), "Empecemos.")
    assert await tool(tutor, "show")(dict(drawn)) == SHOWN
    assert await hear(tutor, Session(), "Ya entendí, otro.")
    await tool(tutor, "pose_exercise")({"expression": posed})
    assert page.cleared == int(cleared)
    # The board is still the tutor's to draw on in this turn.
    assert await tool(tutor, "show")(dict(NEXT_EXERCISE)) == SHOWN
    await tool(tutor, "pose_exercise")({"expression": "9 + 5"})
    assert page.cleared == int(cleared), "a drawing of this very turn stays"


# Regression: #922, a second `_read` in the board's module broke every turn said with words.
@pytest.mark.parametrize("said", ["Creo que falta sumar las decenas.", "¿Me lo explicas otra vez?"])
async def test_an_ordinary_turn_leaves_the_open_exercise_on_the_board(said):
    page = Page()
    tutor = await with_the_exercise_before(page)
    up = page.up
    assert await hear(tutor, Session(), said)
    assert (page.cleared, len(page.drawn)) == (0, 1)
    assert page.up is up is not None


# Regression: #922, a clear was sent once, and never again. A tap under it, a page that was
# hidden or reconnecting, or an earlier step in front of the student left the exercise
# before on the board while the tutor asked the next.
@pytest.mark.parametrize("then", ["same turn", "next turn"])
@pytest.mark.parametrize("why", ["hidden", "away", "reading"])
async def test_the_exercise_before_goes_when_the_screen_can_take_it(
    why, then, asks_the_screen_often, monkeypatch
):
    if then == "next turn":
        monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 60, raising=False)
    page = Page()
    tutor = await with_the_exercise_before(page)
    setattr(page, why, True)
    assert await hear(tutor, Session(), "Ya entendí, otro.")
    await tool(tutor, "pose_exercise")({"expression": "64 - 28"})
    assert page.up == BEFORE
    setattr(page, why, False)
    if then == "next turn":
        assert await hear(tutor, Session(), "¿Cuál era?")
    await until(lambda: page.up is None)
    assert page.cleared == 1


async def test_the_exercise_before_goes_though_the_student_touched_the_board():
    page = Page()
    tutor = await with_the_exercise_before(page)
    assert await hear(tutor, Session(), "Ya entendí, otro.")
    page.moves = 2
    await tool(tutor, "pose_exercise")({"expression": "64 - 28"})
    assert page.up is None


# Regression: #922, cut between the pose and the board, the exercise open was the new one and
# the board kept the one before for the rest of the exercise.
async def test_the_exercise_before_goes_at_the_next_turn_when_the_student_cut_in():
    page = Page()
    tutor = await with_the_exercise_before(page)
    assert await hear(tutor, Session(), "Ya entendí, otro.")
    pose = tutor._checker.pose

    async def cut(*args, **more):
        told = await pose(*args, **more)
        tutor.board_interrupted()
        return told

    tutor._checker.pose = cut
    await tool(tutor, "pose_exercise")({"expression": "64 - 28"})
    assert page.up == BEFORE, "not while they speak"
    assert await hear(tutor, Session(), "Espera, ¿cuál?")
    assert page.up is None


# Regression: #922, an exercise the reply asked without pose_exercise is posed in code, and
# that cleared nothing. It is written now in place of the one before.
@pytest.mark.parametrize(
    "said,left",
    [
        ("¡Muy bien! ¿Cuánto es sesenta y cuatro menos veintiocho?", NEXT_EXERCISE),
        # A step of what is on the board, which has to stay in sight.
        ("Vamos por partes. ¿Cuánto es veinte más diecisiete?", BEFORE),
    ],
)
async def test_an_exercise_only_asked_aloud_clears_the_one_before_it(said, left):
    page = Page()
    tutor = await with_the_exercise_before(page)
    assert await hear(tutor, Session(), "Ya entendí.")
    await tutor._brings_the_board(said)
    await tutor._pose_what_was_asked(said)
    assert tutor._checker.exercise is not None
    assert page.up == left


# Regression: #922, a drawing the screen could not take when it was sent was lost for good, and
# the student went on with the one before it.
@pytest.mark.parametrize("then", ["same turn", "next turn"])
@pytest.mark.parametrize("why", ["hidden", "away", "reading"])
async def test_a_drawing_the_screen_could_not_take_goes_up_when_it_can(
    why, then, asks_the_screen_often, monkeypatch
):
    if then == "next turn":
        monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 60, raising=False)
    page = Page()
    tutor = await with_the_exercise_before(page)
    setattr(page, why, True)
    assert await hear(tutor, Session(), "Dame otro.")
    assert await tool(tutor, "show")(dict(NEXT_EXERCISE)) != SHOWN
    assert page.up == BEFORE
    # Posed after it, the exercise is the one on its way: nothing else is taken off.
    await tool(tutor, "pose_exercise")({"expression": "64 - 28"})
    setattr(page, why, False)
    if then == "next turn":
        assert await hear(tutor, Session(), "Ya volví.")
    await until(lambda: page.up == NEXT_EXERCISE)
    assert (page.cleared, len(page.drawn)) == (0, 2)
    assert tutor._drawn == NEXT_EXERCISE


async def test_only_the_newest_drawing_is_sent_again(asks_the_screen_often):
    page = Page()
    tutor = await with_the_exercise_before(page)
    page.away = True
    assert await hear(tutor, Session(), "Dame otro.")
    for lines in (["9 + 5 = ?"], NEXT_EXERCISE["lines"]):
        assert await tool(tutor, "show")(written(*lines)) != SHOWN
    page.away = False
    await until(lambda: page.up == NEXT_EXERCISE)
    await asyncio.sleep(0.05)
    assert page.drawn == [BEFORE, NEXT_EXERCISE], "once, and nothing after it"


async def test_a_drawing_whose_turn_was_cut_is_never_sent_again(asks_the_screen_often):
    page = Page()
    tutor = await with_the_exercise_before(page)
    page.hidden = True
    assert await hear(tutor, Session(), "Dame otro.")
    tutor.board_interrupted()
    assert await tool(tutor, "show")(dict(NEXT_EXERCISE)) != SHOWN
    page.hidden = False
    assert await hear(tutor, Session(), "Espera.")
    await asyncio.sleep(0.05)
    assert page.up == BEFORE


async def test_what_the_board_is_owed_waits_while_they_ask_about_an_earlier_step(
    asks_the_screen_often,
):
    page = Page()
    tutor = await with_the_exercise_before(page)
    page.reading = True
    assert await hear(tutor, Session(), "Dame otro.")
    assert await tool(tutor, "show")(dict(NEXT_EXERCISE)) != SHOWN
    # Their turn is about the step they are reading: a change would take it from them.
    page.asked = True
    assert await hear(tutor, Session(), "¿Por qué aquí se suma?")
    await asyncio.sleep(0.05)
    assert page.reading and page.up == BEFORE
    page.reading = False
    await until(lambda: page.up == NEXT_EXERCISE)


async def test_a_drawing_sent_again_takes_its_answer_on_the_board(asks_the_screen_often):
    line = {
        **{"kind": "number_line", "from": 0, "to": 2, "step": 0.5},
        **{"respond": {"mode": "point", "snapDivisions": 2}, "answer": {"value": 0.75}},
    }
    page = Page()
    tutor = await with_the_exercise_before(page)
    page.reading = True
    assert await hear(tutor, Session(), "Dame uno para la pizarra.")
    assert await tool(tutor, "show")(dict(line)) != SHOWN
    page.reading = False
    await until(lambda: len(page.drawn) == 2 and tutor._open_answer is not None)
    assert "answer" not in page.up and page.up["respond"] == line["respond"]
    assert tutor._open_answer.revision == page.revision


# Regression: #922, bars asked for whole go up as a step, and were lost in the same way.
async def test_bars_the_screen_could_not_take_go_up_when_it_can(asks_the_screen_often):
    screen, busy = Screen(), True

    async def exchange(request):
        if busy and "scene" in request:
            return await screen.exchange({**request, "expect": None})
        return await screen.exchange(request)

    tutor = Tutor(
        language="en", gates=ScriptedGates(*[ALLOW] * 4), show=AsyncMock(), board_exchange=exchange
    )
    assert await hear(tutor, Session(), "Now draw bars showing 5/6")
    await tool(tutor, "show")(
        {"kind": "fraction_bars", "fractions": [{"numerator": 5, "denominator": 6}]}
    )
    assert screen.scene is None
    busy = False
    await until(lambda: screen.scene is not None)
    assert screen.scene["rows"] == [[5, 6]]
    # A step the tutor wrote on what was up is not: it gives way to what they did meanwhile.
    busy = True
    assert await hear(tutor, Session(), "Mark the first one")
    mark = {"kind": "board_step", "change": {"action": "mark", "part": "r1c1"}}
    await tool(tutor, "show")(mark)
    busy = False
    await asyncio.sleep(0.05)
    assert "mark" not in screen.scene


# Regression: #922, with the board used in a turn for the exercise before, the drawing of the
# one posed next was refused, and the board stayed behind.
@pytest.mark.parametrize("beside", [False, True])
async def test_an_exercise_posed_after_the_drawing_of_a_turn_may_have_its_own(beside):
    page = Page()
    tutor = teaching(page)
    assert await hear(tutor, Session(), "Me sale 42.")
    solved = written("25 + 17 = 42")
    assert await tool(tutor, "show")(dict(solved)) == SHOWN
    other = written("9 + 5 = ?")
    assert await tool(tutor, "show")(dict(other)) != SHOWN, "one drawing a turn"
    posed = tutor._checker.pose

    async def slowly(*args, **more):
        await asyncio.sleep(0.01)
        return await posed(*args, **more)

    tutor._checker.pose = slowly
    pose = tool(tutor, "pose_exercise")({"expression": "64 - 28"})
    if beside:
        _, told = await asyncio.gather(pose, tool(tutor, "show")(dict(NEXT_EXERCISE)))
    else:
        await pose
        told = await tool(tutor, "show")(dict(NEXT_EXERCISE))
    assert told == SHOWN
    assert page.up == NEXT_EXERCISE
    # It has its drawing now, and posing it again gives no other.
    await tool(tutor, "pose_exercise")({"expression": "64 - 28"})
    assert await tool(tutor, "show")(dict(other)) != SHOWN


@pytest.mark.parametrize("first", ["pose_exercise", "show"])
async def test_the_drawing_of_an_exercise_and_the_clear_before_it_never_cross(first):
    page = Page()

    async def slowly(request):
        await asyncio.sleep(0)
        answer = await page.exchange(request)
        await asyncio.sleep(0)
        return answer

    tutor = await with_the_exercise_before(page)
    tutor._board = slowly
    assert await hear(tutor, Session(), "Ya entendí, otro.")
    calls = {
        "pose_exercise": lambda: tool(tutor, "pose_exercise")({"expression": "64 - 28"}),
        "show": lambda: tool(tutor, "show")(dict(NEXT_EXERCISE)),
    }
    await asyncio.gather(*(calls[name]() for name in sorted(calls, key=lambda name: name != first)))
    assert page.up == NEXT_EXERCISE == tutor._drawn


async def test_a_screen_with_no_board_of_steps_is_left_alone(asks_the_screen_often):
    asked = []

    async def older(request):
        asked.append(request)
        return '{"unsupported":true}'

    show = AsyncMock()
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 6),
        show=show,
        board_exchange=older,
        checker=ScriptedChecker(posed="Exercise open."),
    )
    assert await hear(tutor, Session(), "Empecemos.")
    assert await tool(tutor, "show")(dict(BEFORE)) == SHOWN
    assert await hear(tutor, Session(), "Otro.")
    await tool(tutor, "pose_exercise")({"expression": "64 - 28"})
    await asyncio.sleep(0.05)
    assert asked == [{"read": True}] * 2
    show.assert_awaited_once_with(BEFORE)


async def returned(tutor, session=None):
    """The student's page is back in the room, as the worker tells the tutor."""
    with patch.object(Tutor, "session", PropertyMock(return_value=session or Session())):
        await asyncio.wait_for(tutor.page_returned(), 2)


# Regression: #936, the board lives in the page: loaded again it was empty, and the tutor
# went on asking about its drawing.
@pytest.mark.parametrize("hidden", [False, True])
async def test_a_page_loaded_again_gets_the_last_drawing_back(asks_the_screen_often, hidden):
    page = Page()
    tutor = await with_the_exercise_before(page)
    page.load_again()
    page.hidden = hidden
    turn, session = tutor._turn, Session()
    back = asyncio.create_task(returned(tutor, session))
    await asyncio.sleep(0.03)
    page.hidden = False
    await back
    assert page.up == BEFORE and page.drawn == [BEFORE, BEFORE]
    # Nothing is said, and it is no turn of theirs.
    assert tutor._turn is turn and (session.said, session.order) == ([], [])


async def test_a_page_loaded_again_twice_gets_it_once(asks_the_screen_often):
    page = Page()
    tutor = await with_the_exercise_before(page)
    answer = page.exchange

    async def slowly(request):
        await asyncio.sleep(0)
        return await answer(request)

    tutor._board = slowly
    page.load_again()
    with patch.object(Tutor, "session", PropertyMock(return_value=Session())):
        await asyncio.gather(tutor.page_returned(), tutor.page_returned())
    assert page.up == BEFORE and page.drawn == [BEFORE, BEFORE]


@pytest.mark.parametrize("why", ["still up", "older page", "cleared", "to be cleared", "engine"])
async def test_a_page_that_returns_is_sent_nothing_it_does_not_lack(asks_the_screen_often, why):
    page = Page(older=why == "older page")
    tutor = await with_the_exercise_before(page)
    if why in ("cleared", "to be cleared"):
        page.away = why == "to be cleared"
        assert await hear(tutor, Session(), "Ya entendí, otro.")
        await tool(tutor, "pose_exercise")({"expression": "64 - 28"})
        assert page.cleared == int(why == "cleared")
    if why == "engine":
        # The page asks the platform for its step, and draws it itself.
        tutor._engine = object()
    if why == "still up":
        # Only the connection was lost.
        page.revision = str(uuid4())
    else:
        page.load_again()
    page.away = False
    await returned(tutor)
    assert page.drawn == [BEFORE]


async def test_a_page_that_returns_before_any_drawing_is_left_alone(asks_the_screen_often):
    page = Page()
    tutor = teaching(page)
    assert await hear(tutor, Session(), "Empecemos.")
    await returned(tutor)
    assert (page.drawn, page.cleared) == ([], 0)
