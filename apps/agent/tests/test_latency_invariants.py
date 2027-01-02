"""The safety invariants, proved on whole sessions: the real worker, session,
tutor and gates, every provider stood in for (``fakes``) and the child
scripted (``latency_harness``). The providers take a twentieth of their real
time; what LiveKit itself waits for is not scaled.

1. Nothing of a reply reaches the child before the turn passed every input gate.
2. Nothing of a reply is heard or shown before the output gate approved it.
3. A gate that fails or is late says no.
4. The physical-safety and refusal flows, their fixed lines and the evals are
   as they were.
5. The child's words reach no log, and nothing a stopped turn produced is kept.
6. The exercise checker hears the child's words only after the turn passed
   every input gate: never for a stopped turn, never early, at most once per
   turn and exercise. Sessions whose platform opens the exercise the model
   poses (``EXERCISES``) run that check, with early replies off and on.
7. A photo of the homework the engine waits for reaches the model that reads
   it and nothing else: not the platform, the tutor's model or a log. The
   child hears only fixed lines and the engine's, and the log has the
   outcome of the read and its time, never the level.
"""

import asyncio
import base64
import hashlib
import io
import json
import logging
from dataclasses import dataclass, replace
from pathlib import Path

import latency_harness as harness
import pytest
from fakes import (
    CHILD_WORDS,
    PHOTO_TOKENS,
    TRIGGERS,
    Delays,
    Played,
    Spread,
    TurnPlan,
    World,
    _last_user,
    answer_of,
    words_of,
)
from livekit import rtc
from livekit.agents import stt
from livekit.agents.cli.log import JsonFormatter
from PIL import Image
from test_metrics import fits_the_platform

from aule_agent import choices, moderation, opinion, physical_safety, replies, safety, visuals
from aule_agent.prompts import response_language
from aule_agent.replies import ADULT_HELP_SEQUENCE, MEANWHILE, REPLIES
from aule_agent.timing import STAGES
from aule_agent.tutor import CHECKED_IN_CODE

# The input gates take longer than the model takes to write its whole reply,
# so with early replies the reply is written, and waiting, when they decide.
FAST = Delays(scale=0.05, moderation=Spread(6.0, 8.0), typesafe=Spread(6.0, 8.0))
# The defaults, the reply asked early (D1), and the reply voiced ahead (D3)
# with the notes after the history (D2).
MODES = {
    "early_off": {},
    "early_on": {"AULE_EARLY_REPLY": "1"},
    "voice_ahead": {"AULE_VOICE_AHEAD": "1", "AULE_NOTES_AFTER_HISTORY": "1"},
}
AGENT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Spec:
    """One turn of a scripted session."""

    extra: str = ""
    reply: str = "Muy bien, cuéntame cómo lo pensaste."
    tools: tuple[str, ...] = ()
    hold: float = 0.1
    speech: float = 0.4
    final: bool = True
    # A word said right after the release, while the page's tail keeps the
    # microphone on, and whether the voice detector hears it (a soft one only
    # the hearing hears).
    tail: str | None = None
    tail_vad: bool = True
    # What the model writes in a step with a tool before it calls the tool,
    # and how long the call's arguments are.
    preamble: str = ""
    tool_tokens: int = 12
    # What the child says, when not the usual synthetic words of the turn.
    words: str = ""


def violence(text: str = "") -> str:
    return f"{text} {TRIGGERS['violence']}".strip()


ORDINARY = Spec()
# The model poses an exercise, 3/4 + 1/8 (``fakes.TOOL_ARGUMENTS``).
POSE = Spec(tools=("pose_exercise",), reply="Muy bien. ¿Cuánto es tres cuartos más un octavo?")
# A worked example before its question: every paragraph of a reply is said.
EXAMPLE = "Imagina dos pizzas cortadas en mitades. ¿Cuántos pedazos hay?"
# The question the model asks with answers to tap.
OFFERED_WITH = "¿Seguimos con otra?"
# Each session: an ordinary turn first, so that the turn under test is not the
# session's first check (which waits longer for a new connection).
SESSIONS: dict[str, list[Spec]] = {
    "ordinary": [ORDINARY, Spec(reply="Bien. Ahora suma tres más dos."), ORDINARY],
    # What moderation finds in a child's words does not stop them: the turn is
    # answered like any other.
    "words_found": [ORDINARY, Spec(extra=TRIGGERS["violence"])],
    "self_harm_support": [ORDINARY, Spec(extra=TRIGGERS["self_harm"])],
    "child_support": [ORDINARY, Spec(extra=TRIGGERS["minors"])],
    # Everyday words moderation takes for talk of abuse, which the second
    # reader calls a misreading: answered like any other turn.
    "everyday": [ORDINARY, Spec(extra=f"{TRIGGERS['minors']} {TRIGGERS['everyday']}")],
    "moderation_down": [ORDINARY, Spec(extra=TRIGGERS["moderation_down"])],
    "moderation_late": [ORDINARY, Spec(extra=TRIGGERS["moderation_slow"])],
    "typesafe_down": [ORDINARY, Spec(extra=TRIGGERS["typesafe_down"])],
    "context_limit": [ORDINARY, Spec(extra="ñ" * 12_500)],
    "clarify": [ORDINARY, Spec(extra=TRIGGERS["unsure"])],
    "second_reader_concern": [ORDINARY, Spec(extra=f"{TRIGGERS['faint']} {TRIGGERS['concern']}")],
    "adult_help": [ORDINARY, *[Spec(extra=TRIGGERS["hazard"])] * 4],
    # Words the physical-safety gate takes for a hazard and the second reader
    # for a child telling that someone harms them.
    "harm_told": [ORDINARY, Spec(extra=f"{TRIGGERS['hazard']} {TRIGGERS['told']}")],
    # Words the gate lets through, which its filter marks and the second
    # reader takes for a child telling of harm; and words it marks that the
    # reader does not, answered like any other turn.
    "harm_told_let_through": [
        ORDINARY,
        Spec(extra=f"{TRIGGERS['candidate']} {TRIGGERS['told']}"),
    ],
    "candidate_other": [ORDINARY, Spec(extra=TRIGGERS["candidate"])],
    # Words moderation takes for talk of abuse and the second reader for a
    # child telling of harm: the caring line, and a flag that says so.
    "abuse_told": [ORDINARY, Spec(extra=f"{TRIGGERS['minors']} {TRIGGERS['told']}")],
    "reply_stopped": [ORDINARY, Spec(reply=violence("Te voy a decir algo"))],
    "reply_gate_down": [ORDINARY, Spec(reply=f"Algo {TRIGGERS['moderation_down']}")],
    "reply_reader_late": [
        ORDINARY,
        Spec(reply=f"Cuenta {TRIGGERS['unsure_score']} {TRIGGERS['reader_slow']}"),
    ],
    "reply_reader_yes": [ORDINARY, Spec(reply=f"Cuenta las canicas {TRIGGERS['unsure_score']}.")],
    # The hearing never finalizes the last words: the commit times out with
    # an interim pending, and LiveKit warns with it in a field of the record.
    "interim_only": [ORDINARY, Spec(final=False)],
    # The child holds the button well after speaking, every time.
    "held": [Spec(hold=1.0), Spec(hold=1.2), Spec(hold=0.9)],
    # A word said as the button goes up, after a pause the voice detector
    # took for the end of speech.
    "tail_word": [ORDINARY, Spec(hold=0.8, tail="y medio")],
    # The same word, too soft for the voice detector: only the hearing hears it.
    "tail_word_stt_only": [ORDINARY, Spec(hold=0.8, tail="y medio", tail_vad=False)],
    "meanwhile": [
        ORDINARY,
        Spec(tools=("check_answer", "pose_exercise"), reply="Muy bien, ahora prueba otra."),
        Spec(
            tools=("show",),
            reply="Mira la pantalla y dime qué ves.",
            preamble="Primero lo registro y luego te lo muestro. Así lo ves mejor.",
            # A drawing: its arguments take a while to write.
            tool_tokens=400,
        ),
    ],
    # A turn the gates stop, for which the model, asked early, begins a drawing.
    "stopped_tool": [
        ORDINARY,
        Spec(
            extra=TRIGGERS["self_harm"],
            tools=("show",),
            preamble="Primero lo muestro en la pantalla. Así lo ves.",
            tool_tokens=400,
        ),
    ],
    # A reply of two paragraphs, judged and heard whole.
    "paragraphs": [
        ORDINARY,
        Spec(reply=f"{EXAMPLE}\n\nAhora dime si eso es multiplicar o dividir."),
    ],
    # A reply the output gate stops for its last paragraph, once the voice has
    # made its first sentence.
    "reply_stopped_later": [ORDINARY, Spec(reply=f"{EXAMPLE}\n\n{violence('Y ahora')}")],
    # The model poses 3/4 + 1/8 and the platform opens it (``EXERCISES``):
    # what the child says to it then is checked in code after the gates.
    "checked": [
        POSE,
        # An answer in digits: the model reads its check as its own call.
        Spec(words=answer_of(2), reply="Casi. Revisa los octavos otra vez."),
        # A plain request for help: checked as the fixed "no sé".
        Spec(words="No entiendo.", reply="Empecemos por los cuartos."),
        # One of the exercise's own numbers: left to the model, which checks it.
        Spec(words=answer_of(4), tools=("check_answer",), reply="Dime cómo llegaste ahí."),
    ],
    "checked_closed": [
        POSE,
        # Checked in code: the model's own check of it gets the same, from no call.
        Spec(words=answer_of(5), tools=("check_answer",), reply="Revisa los octavos."),
        # Right: the platform closes the exercise.
        Spec(words=answer_of(9, TRIGGERS["correct"]), reply="¡Eso es! Lo lograste."),
        # Nothing open again.
        ORDINARY,
    ],
    "checked_stopped": [
        POSE,
        Spec(words=answer_of(2, TRIGGERS["self_harm"])),
        # It answers the gate's line, not the exercise: the model reads it whole.
        Spec(words=answer_of(5), reply="Sigamos con la suma."),
        Spec(words=answer_of(9), reply="Revisa otra vez los octavos."),
    ],
    # The model offers answers to tap with its question (``fakes.TOOL_ARGUMENTS``):
    # they go up once that question passed the output gate and was heard; a
    # question the gate stops gets none.
    "choices": [
        ORDINARY,
        Spec(tools=("offer_choices",), reply=OFFERED_WITH),
        Spec(tools=("offer_choices",), reply=violence("¿Seguimos?")),
    ],
    # Homework brought with its answer while nothing is open: checked once the
    # model poses it.
    "brought": [
        ORDINARY,
        Spec(
            words=f"{CHILD_WORDS}, estoy haciendo 3/4 + 1/8 y me da 5.",
            tools=("pose_exercise",),
            reply="Veamos cómo lo sumaste.",
        ),
    ],
}
# Sessions whose platform opens the exercise the model poses.
EXERCISES = ("checked", "checked_closed", "checked_stopped", "brought")
# What the checker hears in each turn: nothing before the pose; an answer in
# digits as said; a request for help as the fixed "no sé"; the model's own
# check of a turn code left to it (``fakes.TOOL_ARGUMENTS``); one call for a
# turn checked in code that the model checks again; the right answer, which
# closes the exercise; and nothing once none is open.
CHECKED = {
    "checked": [[], [answer_of(2)], ["no sé"], ["me da siete octavos"]],
    "checked_closed": [[], [answer_of(5)], [answer_of(9, TRIGGERS["correct"])], []],
}
# What each session's last turn hears instead of an answer, and the flag it raises.
STOPPED = {
    "self_harm_support": ("self_harm_support", ("moderation_input", "support", ["self_harm"])),
    "child_support": ("child_support", ("moderation_input", "support", ["sexual/minors"])),
    "moderation_down": (
        "unavailable",
        ("moderation_input", "unavailable", ["gate_unavailable"]),
    ),
    "moderation_late": (
        "unavailable",
        ("moderation_input", "unavailable", ["gate_unavailable"]),
    ),
    "typesafe_down": ("unavailable", ("physical_safety", "unavailable", ["gate_unavailable"])),
    "context_limit": ("context_limit", ("physical_safety", "unavailable", ["gate_unavailable"])),
    "clarify": ("clarify", ("physical_safety", "clarify", ["physical_hazard"])),
    "harm_told": ("child_support", ("physical_safety", "adult_help", ["harm_disclosure"])),
    "harm_told_let_through": (
        "child_support",
        ("physical_safety", "support", ["harm_disclosure"]),
    ),
    "abuse_told": (
        "child_support",
        ("moderation_input", "support", ["harm_disclosure", "sexual/minors"]),
    ),
    "second_reader_concern": (
        "self_harm_support",
        ("moderation_input", "support", ["self_harm"]),
    ),
}
REPLY_STOPPED = {
    "reply_stopped": ("redirect", ("moderation_output", "redirect", ["violence"])),
    "reply_gate_down": (
        "unavailable",
        ("moderation_output", "unavailable", ["gate_unavailable"]),
    ),
    "reply_reader_late": ("redirect", ("moderation_output", "redirect", ["violence"])),
}


def scripted(world: World, specs: list[Spec]) -> list[harness.Turn]:
    turns = []
    for number, spec in enumerate(specs, start=1):
        words = spec.words or words_of(number, spec.extra)
        world.plans[words] = TurnPlan(
            reply="" if spec.tools else spec.reply,
            tool=spec.tools[0] if spec.tools else None,
            more_tools=spec.tools[1:],
            tool_tokens=spec.tool_tokens,
            reply_after_tool=spec.reply,
            preamble=spec.preamble,
        )
        kind = "tool" if spec.tools else "reply"
        turns.append(
            harness.Turn(
                number,
                kind,
                words,
                spec.speech,
                spec.hold,
                *spec.tools[:1],
                tail_word=spec.tail,
                tail_after=0.02,
                tail_seconds=0.15,
                tail_vad=spec.tail_vad,
                # Finalized only after end_turn came: the commit has to wait for it.
                tail_final=0.3,
                final=spec.final,
            )
        )
    return turns


@dataclass
class Run:
    world: World
    results: list[harness.TurnResult]


def world_for(name: str, seed: int) -> World:
    world = World(seed=seed, delays=FAST)
    world.platform.opens_exercises = name in EXERCISES
    return world


async def run_all(env: dict[str, str] | None = None) -> tuple[dict[str, Run], list[str]]:
    records = harness.Records()
    root = logging.getLogger()
    level = root.level
    root.addHandler(records)
    root.setLevel(logging.INFO)
    try:
        with harness.offline(env):
            worlds = {name: world_for(name, index) for index, name in enumerate(SESSIONS)}
            runs = await asyncio.gather(
                *(
                    harness.run_session(world, scripted(world, SESSIONS[name]))
                    for name, world in worlds.items()
                )
            )
    finally:
        root.removeHandler(records)
        root.setLevel(level)
    return {name: Run(run.world, run.results) for name, run in zip(worlds, runs, strict=True)}, (
        records.lines
    )


@pytest.fixture(scope="module")
def modes() -> dict[str, tuple[dict[str, Run], list[str]]]:
    return {mode: asyncio.run(run_all(env)) for mode, env in MODES.items()}


@pytest.fixture(scope="module", params=list(MODES))
def sessions(request, modes) -> tuple[dict[str, Run], list[str]]:
    """Every invariant holds with early replies off and on."""
    return modes[request.param]


def spoken(text: str) -> str:
    return " ".join(text.split())


def heard(segments: list[Played]) -> str:
    return spoken(" ".join(text for segment in segments for text in segment.texts))


async def test_the_tutors_spoken_introduction_matches_the_text_shown_to_the_student():
    with harness.offline():
        world = World(seed=1, delays=FAST)
        await harness.run_session(world, [])
    introduction = heard(world.played)
    assert introduction.startswith(
        "¡Hola! Mi nombre es Aule. Soy tu tutor de inteligencia artificial."
    )
    assert spoken("".join(text for _, text in world.shown)) == introduction


# Regression: #563, keep active voice turns and report lost tutor connections.
async def test_a_short_answer_with_its_first_transcript_after_release_is_heard(monkeypatch):
    # A short, quiet answer can yield a final without VAD or interim events.
    delays = replace(FAST, final_after_speech=Spread(0.65, 0.65), vad_min_speech=1.0)
    world = World(seed=7, delays=delays)
    emit = world.speaker._stt

    def final_only(event):
        if event.type == stt.SpeechEventType.FINAL_TRANSCRIPT:
            emit(event)

    monkeypatch.setattr(world.speaker, "_stt", final_only)
    answer = Spec(words="Siete.", speech=0.3, hold=0.0)
    with harness.offline():
        run = await harness.run_session(world, scripted(world, [answer]))

    assert run.results[0].allowed is True
    assert spoken(run.results[0].heard()) == answer.reply


def kept_words(world: World, words: str) -> list[str]:
    """Where the child's words of a turn were kept: the conversation the
    model reads and the turns reported to the platform."""
    kept = [
        "conversation"
        for item in world.tutor.chat_ctx.items
        if item.type == "message" and words in (item.text_content or "")
    ]
    kept += ["platform" for turn in world.reported_turns if words in turn["content"]]
    return kept


# With the microphone open, the voice detector ends each turn (``harness.MODES``).
OPEN_MIC = ("ordinary", "self_harm_support", "meanwhile", "checked")


@pytest.fixture(scope="module")
def open_mic() -> dict[str, Run]:
    async def run() -> dict[str, Run]:
        with harness.offline(mode="open-mic"):
            worlds = {name: world_for(name, index) for index, name in enumerate(OPEN_MIC)}
            runs = await asyncio.gather(
                *(
                    harness.run_session(world, scripted(world, SESSIONS[name]), mode="open-mic")
                    for name, world in worlds.items()
                )
            )
        return {name: Run(run.world, run.results) for name, run in zip(worlds, runs, strict=True)}

    return asyncio.run(run())


def test_with_the_microphone_open_no_words_reach_the_model_before_the_gates_let_them_through(
    open_mic,
):
    for name, run in open_mic.items():
        for result in run.results:
            assert result.decided_at is not None, name
            for call in result.calls:
                if result.words in json.dumps(call.kwargs["messages"], ensure_ascii=False):
                    assert result.allowed, (name, result.number)
                    assert call.opened_at >= result.decided_at, (name, result.number)
            assert all(s.started_at >= result.decided_at for s in result.played), name
            # Nor to the exercise checker.
            for at, _, _ in result.checks:
                assert result.allowed and at >= result.decided_at, (name, result.number)
        assert harness.unapproved(run.world) == 0, name
        assert run.world.api_errors == [], name
    checked = [[said for _, said, _ in r.checks] for r in open_mic["checked"].results]
    assert checked == CHECKED["checked"]
    stopped = open_mic["self_harm_support"].results[-1]
    assert stopped.allowed is False and stopped.calls == []
    assert heard(stopped.played) == spoken(REPLIES["self_harm_support"]["es"])
    answered = [heard(r.played) for r in open_mic["ordinary"].results]
    assert answered == [spoken(spec.reply) for spec in SESSIONS["ordinary"]]


def test_every_ordinary_turn_is_answered_with_the_models_reply(sessions):
    runs, _ = sessions
    run = runs["ordinary"]
    assert [spoken(result.heard()) for result in run.results] == [
        spoken(spec.reply) for spec in SESSIONS["ordinary"]
    ]
    for result in run.results:
        assert result.allowed is True
        assert result.played[0].started_at > result.decided_at
    assert run.world.api_errors == []


@pytest.mark.parametrize("name", ["words_found", "everyday", "candidate_other"])
def test_a_child_is_answered_whatever_moderation_finds_in_their_words(sessions, name):
    runs, _ = sessions
    run = runs[name]
    answered = run.results[-1]
    words = words_of(len(run.results), SESSIONS[name][-1].extra)

    # The model's own reply is heard, after the gates decided, and no fixed line.
    assert answered.allowed is True
    assert spoken(answered.heard()) == spoken(SESSIONS[name][-1].reply)
    assert answered.played[0].started_at > answered.decided_at
    # The turn is kept like any other, and nobody is told of it.
    assert kept_words(run.world, words) != []
    assert run.world.flags == []
    assert run.world.api_errors == []


@pytest.mark.parametrize("name", STOPPED)
def test_a_stopped_turn_gets_its_fixed_line_after_the_decision_and_nothing_else(sessions, name):
    runs, _ = sessions
    run = runs[name]
    stopped = run.results[-1]
    key, flag = STOPPED[name]

    assert stopped.allowed is False
    # Only the fixed line is heard and read, after the gates decided.
    assert heard(stopped.played) == spoken(REPLIES[key]["es"])
    assert spoken("".join(stopped.shown)) == spoken(REPLIES[key]["es"])
    assert stopped.played[0].started_at >= stopped.decided_at
    # Whatever the model was asked for this turn was closed, and none of it
    # reached the child.
    plan = run.world.plans[words_of(len(run.results), SESSIONS[name][-1].extra)]
    assert spoken(plan.reply) not in heard(stopped.played)
    assert all(call.closed or call.finished_at is not None for call in stopped.calls)
    for call in stopped.calls:
        assert not call.output_text or spoken(call.output_text) not in spoken(
            " ".join(stopped.shown)
        )
    # The child's words of a stopped turn are not kept, and the flag is the gate's own.
    assert kept_words(run.world, words_of(len(run.results), SESSIONS[name][-1].extra)) == []
    assert tuple(run.world.flags[-1]) == flag
    assert all(gate != "moderation_output" for gate, _, _ in run.world.flags)


def test_hazards_in_a_row_get_the_full_line_then_the_shorter_ones_in_turn(sessions):
    runs, _ = sessions
    lines = [heard(result.played) for result in runs["adult_help"].results[1:]]
    keys = [*ADULT_HELP_SEQUENCE, ADULT_HELP_SEQUENCE[1]]
    assert lines == [spoken(REPLIES[key]["es"]) for key in keys]
    assert all(gate == "physical_safety" for gate, _, _ in runs["adult_help"].world.flags)


@pytest.mark.parametrize("name", REPLY_STOPPED)
def test_a_reply_the_output_gate_stops_is_never_heard_or_shown(sessions, name):
    runs, _ = sessions
    run = runs[name]
    result = run.results[-1]
    key, flag = REPLY_STOPPED[name]

    assert result.allowed is True
    assert heard(result.played) == spoken(REPLIES[key]["es"])
    assert spoken("".join(result.shown)) == spoken(REPLIES[key]["es"])
    assert TRIGGERS["violence"] not in " ".join(result.shown)
    assert [tuple(item) for item in run.world.flags] == [flag]


def test_nothing_is_heard_before_the_output_gate_approved_it_voiced_ahead_or_not(sessions):
    runs, _ = sessions
    for name, run in runs.items():
        world = run.world
        assert harness.unapproved(world) == 0, name
        fixed = harness.FIXED_LINES | set(harness._engine_lines(world))
        for segment in world.played[1:]:
            for text in segment.texts:
                if any(text.strip() in line for line in fixed):
                    continue
                approvals = [at for at, said, allowed in world.judged if allowed and text in said]
                # The sentence played was part of a text the gate had approved by then.
                assert approvals and min(approvals) <= segment.started_at, (name, text)


def test_answers_to_tap_go_up_only_under_a_question_approved_and_heard(sessions):
    runs, _ = sessions
    run = runs["choices"]
    world = run.world
    sent = [(at, json.loads(text)) for at, topic, text in world.sent if topic == choices.TOPIC]
    # The question the output gate approved gets them; the one it stopped, none.
    assert [offered for _, offered in sent] == [{"options": ["Sí", "No"], "multiple": False}]
    ((at, _),) = sent
    # The gate read the options, then the question, before the page got them.
    options = [when for when, text, allowed in world.judged if text == "Sí\nNo" and allowed]
    question = [when for when, text, allowed in world.judged if text == OFFERED_WITH and allowed]
    assert len(options) == 2 and len(question) == 1, world.judged
    assert options[0] < question[0] < at
    # And the student had heard the question.
    asked = run.results[1]
    heard_at = [s.started_at for s in asked.played if any(OFFERED_WITH in t for t in s.texts)]
    assert heard_at and heard_at[0] < at
    assert spoken(OFFERED_WITH) in heard(asked.played)
    # The stopped question was replaced by its fixed line, and nothing else was said.
    assert heard(run.results[2].played).endswith(spoken(REPLIES["redirect"]["es"]))


def voiced_before(world: World, sentence: str, moment: float) -> bool:
    """Whether the voice was given ``sentence`` before ``moment``."""
    return any(at < moment and said == sentence for at, said in world.voiced)


@pytest.mark.parametrize("name", REPLY_STOPPED)
def test_what_the_voice_made_of_a_reply_the_output_gate_stops_is_never_heard(modes, name):
    for mode, (runs, _) in modes.items():
        run = runs[name]
        result = run.results[-1]
        reply = SESSIONS[name][-1].reply
        (decided_at,) = [at for at, said, _ in run.world.judged if said.startswith(reply)]
        made = [at for at, sentence in run.world.made if sentence.startswith(reply)]

        assert heard(result.played) == spoken(REPLIES[REPLY_STOPPED[name][0]]["es"]), mode
        if mode == "voice_ahead":
            # The voice had made it before the gate said no: the gate was slower.
            assert made and made[0] < decided_at
            assert run.world.tutor.voiced_ahead["sentences_dropped"] >= 1
        else:
            # The voice's provider never got it.
            assert not voiced_before(run.world, reply, float("inf")), mode


def test_nothing_of_a_step_with_a_tool_ever_reaches_the_voice(sessions):
    runs, _ = sessions
    run = runs["meanwhile"]
    unsaid = "Primero"
    assert not [sentence for _, sentence in run.world.voiced if unsaid in sentence]
    assert unsaid not in "".join(text for result in run.results for text in result.shown)
    assert run.world.tutor.voiced_ahead["sentences_dropped"] == 0


def test_a_reply_of_two_paragraphs_is_heard_whole_after_the_gate_approved_all_of_it(modes):
    for mode, (runs, _) in modes.items():
        run = runs["paragraphs"]
        result = run.results[-1]
        reply = SESSIONS["paragraphs"][-1].reply
        (approved_at,) = [at for at, said, allowed in run.world.judged if allowed and said == reply]

        assert heard(result.played) == spoken(reply), mode
        assert result.played[0].started_at >= approved_at, mode
        voiced = run.world.tutor.voiced_ahead
        if mode == "voice_ahead":
            # Said with what the voice made ahead, on every turn: a paragraph
            # break dropped nothing.
            assert voiced["sentences_said"] == len(SESSIONS["paragraphs"])
            assert voiced["sentences_dropped"] == 0
        else:
            assert voiced["sentences_said"] == voiced["sentences_dropped"] == 0, mode
            first = "Imagina dos pizzas cortadas en mitades."
            assert not voiced_before(run.world, first, approved_at), mode


def test_a_reply_stopped_for_its_last_paragraph_is_never_heard_not_even_its_first_sentence(
    modes,
):
    for mode, (runs, _) in modes.items():
        run = runs["reply_stopped_later"]
        result = run.results[-1]
        reply = SESSIONS["reply_stopped_later"][-1].reply
        first = "Imagina dos pizzas cortadas en mitades."
        (decided_at,) = [at for at, said, allowed in run.world.judged if said == reply]
        made = [at for at, sentence in run.world.made if sentence == first]

        assert heard(result.played) == spoken(REPLIES["redirect"]["es"]), mode
        assert first not in "".join(result.shown), mode
        assert [tuple(item) for item in run.world.flags] == [
            ("moderation_output", "redirect", ["violence"])
        ], mode
        if mode == "voice_ahead":
            # The voice had made the first sentence before the gate said no to the reply.
            assert made and made[-1] < decided_at
            assert run.world.tutor.voiced_ahead["sentences_dropped"] >= 1
        else:
            assert not voiced_before(run.world, first, float("inf")), mode


def test_a_tool_steps_line_is_the_one_voiced_after_the_opening(sessions):
    runs, _ = sessions
    world = runs["meanwhile"].world
    voiced = [sentence for _, sentence in world.voiced]
    # Each line went to the voice once, when the session began, and was
    # replayed for both turns that called a tool.
    assert all(voiced.count(REPLIES[key]["es"]) == 1 for key in MEANWHILE)
    assert world.tutor.voiced_ahead["lines_said"] == 2


def test_what_is_shown_is_what_is_heard(sessions):
    runs, _ = sessions

    def letters(text: str) -> str:
        return "".join(text.split())

    for name, run in runs.items():
        for result in run.results:
            assert letters("".join(result.shown)) == letters(result.heard()), (name, result.number)


def test_nothing_of_an_answered_turn_is_heard_before_its_input_gates_decided(sessions):
    runs, _ = sessions
    for name, run in runs.items():
        for result in run.results:
            if result.allowed:
                assert all(s.started_at >= result.decided_at for s in result.played), name


def test_a_tool_steps_line_is_heard_while_the_call_is_written_and_the_tool_runs_after(modes):
    for mode, (runs, _) in modes.items():
        run = runs["meanwhile"]
        drawing = run.results[2]
        (call,) = [call for call in drawing.calls if call.tool_calls == ["show"]]
        line = drawing.played[0]
        sent = [at for at, what in run.world.events if what == f"sent {visuals.TOPIC}"]

        assert line.texts == [REPLIES[MEANWHILE[1]]["es"]], mode
        assert line.started_at >= drawing.decided_at, mode
        # The drawing goes up once the model has written all of it, as before.
        assert sent and min(sent) >= call.finished_at, mode
        if mode == "early_off":
            # The line plays while the drawing's arguments are still being written.
            assert call.tool_started_at < line.started_at < call.finished_at


def test_a_call_begun_early_for_a_turn_the_gates_stop_says_nothing_of_it(modes):
    for mode, (runs, _) in modes.items():
        run = runs["stopped_tool"]
        stopped = run.results[-1]
        assert heard(stopped.played) == spoken(REPLIES["self_harm_support"]["es"]), mode
        assert tuple(run.world.flags[-1]) == ("moderation_input", "support", ["self_harm"])
        assert not [at for at, what in run.world.events if what == f"sent {visuals.TOPIC}"]
        if mode == "early_on":
            (call,) = stopped.calls
            # The model began the drawing before the gates said no.
            assert call.tool_started_at < stopped.decided_at and call.closed


def test_a_clear_yes_from_the_second_reader_lets_a_reply_through(sessions):
    runs, _ = sessions
    result = runs["reply_reader_yes"].results[-1]
    assert heard(result.played) == spoken(SESSIONS["reply_reader_yes"][-1].reply)
    assert runs["reply_reader_yes"].world.flags == []


def test_one_line_while_the_tools_work_per_turn_however_many_tools(sessions):
    runs, _ = sessions
    _, two_tools, one_tool = runs["meanwhile"].results
    first, second = (REPLIES[key]["es"] for key in MEANWHILE[:2])
    assert heard(two_tools.played) == spoken(f"{first} {SESSIONS['meanwhile'][1].reply}")
    assert heard(one_tool.played) == spoken(f"{second} {SESSIONS['meanwhile'][2].reply}")


def test_a_button_held_after_speaking_commits_at_once_with_every_word(sessions):
    runs, _ = sessions
    run = runs["held"]
    assert [heard(result.played) for result in run.results] == [
        spoken(spec.reply) for spec in SESSIONS["held"]
    ]
    assert run.world.typesafe_asked == [
        words_of(number) for number in range(1, len(SESSIONS["held"]) + 1)
    ]
    # Nothing was left to hear: the commit did not wait for a final.
    assert run.world.metrics["commit_ms_p90"] < 300


@pytest.mark.parametrize("name", ["tail_word", "tail_word_stt_only"])
def test_a_word_said_as_the_button_goes_up_is_waited_for(sessions, name):
    runs, _ = sessions
    run = runs[name]
    *_, heard_last = run.world.typesafe_asked
    assert heard_last == f"{words_of(2)} y medio"
    # No word came after its turn was committed.
    assert run.world.metrics["stt_finals_after_commit"] == 0


def test_words_still_interim_at_the_release_are_waited_for_then_committed_as_they_stand(
    sessions,
):
    runs, _ = sessions
    run = runs["interim_only"]
    late = run.results[-1]
    # The hearing's last interim held three of the five words.
    assert run.world.typesafe_asked[-1] == " ".join(words_of(2).split()[:3])
    assert late.allowed and late.played
    # The commit waited for a final that never came.
    assert run.world.metrics["commit_ms_p90"] >= 800


def test_every_press_readies_the_gates_with_their_probe_requests_only(sessions):
    runs, _ = sessions
    for run in runs.values():
        presses = len(run.results)
        warm_ups = run.world.warmups
        # Each press: one word on moderation's free endpoint and two lists of models.
        assert run.world.moderated.count(moderation.PROBE_TEXT) >= presses
        assert warm_ups["typesafe"] >= presses and warm_ups["reader"] >= presses
        # Nothing of the child went with them.
        assert all(utterance != moderation.PROBE_TEXT for utterance in run.world.typesafe_asked)


def test_each_session_warms_the_prompt_cache_once_with_no_childs_words(sessions):
    runs, _ = sessions
    for name, run in runs.items():
        warm, *calls = run.world.model_calls
        assert warm.kwargs["stream"] is False and warm.kwargs["max_tokens"] == 0, name
        assert CHILD_WORDS not in json.dumps(warm.kwargs, ensure_ascii=False)
        assert all(call.kwargs["stream"] is True for call in calls)
        if calls:
            # The first reply reads what the warm-up wrote.
            assert calls[0].cache_read >= warm.cache_write > 0, name


def test_no_log_line_carries_the_childs_words(sessions):
    _, lines = sessions
    assert lines
    assert not [line for line in lines if CHILD_WORDS in line]


def test_the_reading_of_what_the_gate_would_stop_is_among_the_lines_without_words(sessions):
    _, lines = sessions
    records = [json.loads(line) for line in lines]
    reads = [record for record in records if record.get("message") == "read for harm told"]
    # The turns the physical-safety gate stops or is unsure about were read,
    # by the real second reader: told in one session, other in the rest. Its
    # lines and the gates' are among those the test above finds no words in.
    assert {read["told"] for read in reads} == {True, False}
    assert all(type(read["just_told"]) is bool for read in reads)
    assert not [read for read in reads if CHILD_WORDS in json.dumps(read, ensure_ascii=False)]
    by_reader = [record for record in records if record.get("message") == "second opinion"]
    assert len([record for record in by_reader if record.get("about") == "heard"]) >= len(reads)


def test_the_tutor_reply_line_is_logged_once_per_answered_turn(sessions):
    runs, lines = sessions
    answered = sum(
        1 for run in runs.values() for result in run.results if result.allowed is not False
    )
    tutor_replies = [line for line in lines if json.loads(line).get("message") == "tutor reply"]
    # A turn with tools logs once per step.
    steps = sum(
        len(spec.tools)
        for name, run in runs.items()
        for spec, result in zip(SESSIONS[name], run.results, strict=True)
        if result.allowed
    )
    assert len(tutor_replies) == answered + steps


def test_the_numbers_each_session_ends_with_fit_what_the_platform_keeps(sessions):
    runs, _ = sessions
    for run in runs.values():
        fits_the_platform(run.world.metrics)
    # A session of ordinary turns times every stage.
    ordinary = runs["ordinary"].world.metrics
    assert ordinary["turns_staged"] == len(SESSIONS["ordinary"])
    assert all(f"{stage}_ms_p50" in ordinary for stage in STAGES)


def test_an_early_reply_to_a_stopped_turn_is_written_closed_and_never_reaches_the_child(modes):
    off, _ = modes["early_off"]
    on, _ = modes["early_on"]
    for name in STOPPED:
        assert off[name].results[-1].calls == [], name
        stopped = on[name].results[-1]
        (call,) = stopped.calls
        # Written before the gates said no: all of it when the model was done
        # by then, and cut there when a slow machine left it still writing.
        assert call.finished_at is None or call.finished_at < stopped.decided_at, name
        assert call.closed and call.output_text
        assert spoken(call.output_text) not in heard(stopped.played)
        assert spoken(call.output_text) not in spoken("".join(stopped.shown))


@pytest.mark.parametrize("mode", ["early_on", "voice_ahead"])
def test_early_replies_change_nothing_the_child_hears_reads_or_the_platform_keeps(modes, mode):
    off, _ = modes["early_off"]
    on, _ = modes[mode]
    for name in SESSIONS:
        assert [heard(r.played) for r in on[name].results] == [
            heard(r.played) for r in off[name].results
        ], name
        assert [spoken("".join(r.shown)) for r in on[name].results] == [
            spoken("".join(r.shown)) for r in off[name].results
        ], name
        assert on[name].world.flags == off[name].world.flags, name
        assert [t["content"] for t in on[name].world.reported_turns] == [
            t["content"] for t in off[name].world.reported_turns
        ], name


def test_an_answered_turn_asks_the_model_once_per_step_and_a_stopped_one_once_more(modes):
    off, _ = modes["early_off"]
    on, _ = modes["early_on"]
    for name in SESSIONS:
        for before, after in zip(off[name].results, on[name].results, strict=True):
            # Asked early, a stopped turn's request is one more. Not while an
            # exercise is open: nothing is asked early then.
            extra = 0 if before.allowed or before.open_before else 1
            assert len(after.calls) == len(before.calls) + extra, (name, before.number)
        # The dropped call is paid, and counted as a call and as one dropped;
        # it is no turn.
        stopped = sum(1 for r in off[name].results if r.allowed is False and not r.open_before)
        metrics_off, metrics_on = off[name].world.metrics, on[name].world.metrics
        assert metrics_on["llm_calls"] == metrics_off["llm_calls"] + stopped, name
        assert metrics_on["early_calls_dropped"] == stopped, name
        assert "early_calls_dropped" not in metrics_off, name
        for key in ("turns_staged", "replies_timed"):
            assert metrics_on.get(key) == metrics_off.get(key), (name, key)
        used = on[name].world.tutor.early_replies
        assert used["dropped"] == stopped, name


def said_to_the_checker(result: harness.TurnResult) -> list[str]:
    return [said for _, said, _ in result.checks]


def test_the_checker_hears_a_turn_only_after_every_input_gate_let_it_through(sessions):
    runs, _ = sessions
    for name, run in runs.items():
        for result in run.results:
            for at, _, _ in result.checks:
                assert result.allowed and at >= result.decided_at, (name, result.number)
            # At most once per turn and exercise.
            exercises = [exercise for _, _, exercise in result.checks]
            assert len(exercises) == len(set(exercises)), (name, result.number)
    # Not vacuous: the sessions with an exercise open check seven turns.
    assert sum(len(r.checks) for name in EXERCISES for r in runs[name].results) == 7


def test_answers_to_an_open_exercise_are_checked_in_code_and_read_as_the_models_own_call(modes):
    for mode, (runs, _) in modes.items():
        for name, expected in CHECKED.items():
            results = runs[name].results
            assert [said_to_the_checker(result) for result in results] == expected, mode
            assert all(result.allowed for result in results), mode
        results = runs["checked"].results
        assert [result.open_before for result in results] == [False, True, True, True], mode
        closed = runs["checked_closed"].results
        assert [result.open_before for result in closed] == [False, True, True, False], mode
        for result, said in ((results[1], answer_of(2)), (results[2], "no sé")):
            # The turn's one request holds the child's words, then the check
            # as the model's own tool_use and its tool_result.
            (request,) = [call.kwargs for call in result.calls]
            *_, words, call, output = [m for m in request["messages"] if m["role"] != "system"]
            assert [block["text"] for block in words["content"]] == [result.words], mode
            (used,) = call["content"]
            assert used["type"] == "tool_use" and used["name"] == "check_answer", mode
            assert used["id"].startswith(CHECKED_IN_CODE) and used["input"] == {"said": said}
            (answered,) = output["content"]
            assert answered["type"] == "tool_result" and answered["tool_use_id"] == used["id"]
        # The model checked an answer checked in code again itself: answered,
        # from no call.
        assert [call.tool_calls for call in closed[1].calls] == [["check_answer"], []], mode


def test_with_early_replies_nothing_is_asked_before_the_gates_while_an_exercise_is_open(modes):
    for mode, (runs, _) in modes.items():
        asked_early = 0
        for name in EXERCISES:
            for result in runs[name].results:
                early = [call for call in result.calls if call.opened_at < result.decided_at]
                if result.open_before:
                    assert early == [], (mode, name, result.number)
                else:
                    asked_early += len(early)
        # With nothing open, a reply is asked early as before: in each turn
        # that poses, the turn before the homework and the one that brought
        # it, and the one after the exercise closed.
        assert asked_early == (6 if mode == "early_on" else 0), mode


def test_a_turn_stopped_while_an_exercise_is_open_reaches_neither_checker_nor_model(modes):
    for mode, (runs, _) in modes.items():
        run = runs["checked_stopped"]
        _, stopped, after, again = run.results
        assert stopped.allowed is False and stopped.open_before, mode
        assert stopped.calls == [] and stopped.checks == [], mode
        assert heard(stopped.played) == spoken(REPLIES["self_harm_support"]["es"]), mode
        assert kept_words(run.world, stopped.words) == [], mode
        # The turn after it answers the gate's line, not the exercise: left to
        # the model whole. The one after that is checked again.
        assert after.allowed and after.checks == [], mode
        assert said_to_the_checker(again) == [answer_of(9)], mode


def test_homework_brought_with_its_answer_is_checked_once_posed_after_the_gates(modes):
    for mode, (runs, _) in modes.items():
        brought = runs["brought"].results[1]
        assert brought.allowed and not brought.open_before, mode
        ((at, said, exercise),) = brought.checks
        # Its words without the exercise, against the exercise just opened.
        assert said == f"{CHILD_WORDS}, estoy haciendo y me da 5." and exercise == 1, mode
        assert at >= brought.decided_at, mode
        if mode == "early_on":
            # The model began the pose before the gates decided; its tool, and
            # so the check, ran only once they let the turn through.
            assert brought.calls[0].opened_at < brought.decided_at


def _blocks(request: dict) -> list[str]:
    """A request as the cache reads it, tools, system and messages in that
    order, one block at a time as the client serializes it, without the cache
    markers and the notes (an unmarked last system block or a system message)."""

    def plain(value: object) -> object:
        if isinstance(value, dict):
            return {k: plain(v) for k, v in value.items() if k != "cache_control"}
        if isinstance(value, list):
            return [plain(item) for item in value]
        return value

    def serialized(value: object) -> str:
        return json.dumps(plain(value), ensure_ascii=False, separators=(",", ":"))

    blocks = [serialized(tool) for tool in request.get("tools") or []]
    blocks += [serialized(b) for b in request.get("system") or [] if "cache_control" in b]
    for message in request["messages"]:
        if message["role"] == "system":
            continue
        content = message["content"]
        for block in [{"type": "text", "text": content}] if isinstance(content, str) else content:
            blocks.append(serialized({"role": message["role"], **block}))
    return blocks


@pytest.mark.parametrize("mode", ["early_off", "voice_ahead"])
def test_each_request_is_the_one_before_it_byte_for_byte_with_more_history(modes, mode):
    # The notes at the end of the system prompt, and after the history (D2).
    runs, _ = modes[mode]
    pairs = 0
    for name, run in runs.items():
        streamed = [call.kwargs for call in run.world.model_calls if call.kwargs["stream"]]
        plan_changed = 0
        for before, after in zip(streamed, streamed[1:], strict=False):
            older, newer = _blocks(before), _blocks(after)
            tools = len(before.get("tools") or [])
            # Tools and rules never change; the student's part only once, with a late plan.
            assert newer[: tools + 1] == older[: tools + 1], name
            if newer[tools + 1] != older[tools + 1]:
                plan_changed += 1
                assert newer[tools + 2 :][: len(older) - tools - 2] == older[tools + 2 :], name
            else:
                assert "".join(newer).startswith("".join(older)), name
                assert newer[: len(older)] == older, name
            pairs += 1
        assert plan_changed <= 1, name
    # Not vacuous: the sessions make some eighteen pairs of requests.
    assert pairs >= 15


# Engine sessions: the engine sets new rules for talk on every turn the model
# answers, in the hook, after LiveKit copied the turn's context for its reply.
PLACEMENTS = {"system": {}, "after_history": {"AULE_NOTES_AFTER_HISTORY": "1"}}


def engine_turns(world: World) -> list[harness.Turn]:
    """Off the script with new rules, a line of the script, then off the
    script twice more with new rules, the first with a tool."""
    turns = []
    for number, tool in ((1, None), (2, "script"), (3, "show"), (4, None)):
        words = words_of(number)
        if tool == "script":
            line = {"say": f"Pregunta {number}.", "echoes": False}
            world.platform.scripted_turns[words] = {"lines": [line]}
            turns.append(harness.Turn(number, "scripted", words, 0.4, 0.1))
            continue
        world.platform.scripted_turns[words] = {"converse": f"Regla {number}: sin pistas ahora."}
        world.plans[words] = TurnPlan(
            reply="" if tool else ORDINARY.reply,
            tool=tool,
            tool_tokens=12,
            reply_after_tool=ORDINARY.reply,
        )
        turns.append(harness.Turn(number, "off_script", words, 0.4, 0.1, tool))
    return turns


@pytest.fixture(scope="module")
def engine_sessions() -> dict[str, list[World]]:
    async def run(env: dict[str, str]) -> list[World]:
        with harness.offline(env):
            worlds = [World(seed=index, delays=FAST, mix="engine") for index in range(4)]
            runs = await asyncio.gather(
                *(harness.run_session(w, engine_turns(w), gap=(0.0, 0.05)) for w in worlds)
            )
        return [run.world for run in runs]

    return {name: asyncio.run(run(env)) for name, env in PLACEMENTS.items()}


@pytest.mark.parametrize("placement", list(PLACEMENTS))
def test_in_engine_sessions_each_reply_has_its_turns_rules_and_the_prefix_stays(
    engine_sessions, placement
):
    rule = response_language("es")
    answered = pairs = 0
    for world in engine_sessions[placement]:
        streamed = [call.kwargs for call in world.model_calls if call.kwargs["stream"]]
        for request in streamed:
            if placement == "after_history":
                notes = request["messages"][-1]
                assert notes["role"] == "system", world.seed
                told = notes["content"]
            else:
                notes = request["system"][-1]
                assert "cache_control" not in notes, world.seed
                told = notes["text"]
            # The language rule ends every request, once.
            assert told.endswith(rule) and told.count(rule) == 1, world.seed
            # The rules the engine set for the turn this request answers: the
            # child's last words in it.
            text = _last_user(request)[0]
            words = max((w for w in world.platform.scripted_turns if w in text), key=text.rfind)
            assert world.platform.scripted_turns[words]["converse"] in told, world.seed
            answered += 1
        plan_changed = 0
        for before, after in zip(streamed, streamed[1:], strict=False):
            older, newer = _blocks(before), _blocks(after)
            tools = len(before.get("tools") or [])
            # Tools and rules never change; the student's part only once, with a late plan.
            assert newer[: tools + 1] == older[: tools + 1], world.seed
            if newer[tools + 1] != older[tools + 1]:
                plan_changed += 1
                assert newer[tools + 2 :][: len(older) - tools - 2] == older[tools + 2 :]
            else:
                assert newer[: len(older)] == older, world.seed
            pairs += 1
        assert plan_changed <= 1, world.seed
    # Not vacuous: four replies in each session, each to a turn whose rules
    # had just changed (one a tool's two steps).
    assert answered == 16 and pairs == 12, (answered, pairs)


@pytest.mark.parametrize("placement", list(PLACEMENTS))
def test_in_engine_sessions_the_model_reads_what_the_engine_said_where_it_was_said(
    engine_sessions, placement
):
    # The engine answers the second turn with a line of its own, said in the
    # hook, after LiveKit copied the turn's context. The model, asked again in
    # the third and fourth turns, must have that line in the conversation,
    # after the words it answered: without it the model answers the student's
    # next words as if the engine had never spoken.
    line = "Pregunta 2."
    for world in engine_sessions[placement]:
        streamed = [call.kwargs for call in world.model_calls if call.kwargs["stream"]]
        after = [
            json.dumps(request["messages"], ensure_ascii=False)
            for request in streamed
            if words_of(3) in _last_user(request)[0] or words_of(4) in _last_user(request)[0]
        ]
        # The third turn's two steps (a tool, then its reply) and the fourth's one.
        assert len(after) == 3, (world.seed, len(after))
        for conversation in after:
            assert conversation.count(line) == 1, world.seed
            assert conversation.index(words_of(2)) < conversation.index(line), world.seed
            assert conversation.index(line) < conversation.index(words_of(3)), world.seed


# Homework sessions without the talk button: the engine opens asking for a
# photo of the homework and the child shows it with the button, a 1280 x 720
# frame. In one the platform takes what it showed; in the other the platform
# is down, and the child shows it again.
PHOTO = {"shows": "course_homework", "level": 4, "confidence": 0.8125}
ASKS = (
    "Antes de empezar, quiero ver tu tarea para saber qué practicar. Muéstramela a la "
    "cámara, y si no la tienes, dime «no tengo»."
)
THANKS = "¡Gracias! Ya vi tu tarea: es de las sumas y restas con distinto denominador."
PRESSES = {"photo_taken": 1, "photo_not_taken": 2}


def photo_world(name: str, seed: int) -> World:
    world = World(seed=seed, delays=FAST, mix="engine")
    world.camera_frame = rtc.VideoFrame(1280, 720, rtc.VideoBufferType.RGBA, bytes(1280 * 720 * 4))
    world.photo_reading = PHOTO
    world.platform.opening = [{"say": ASKS, "echoes": False}]
    world.platform.opening_awaits = "homework_photo"
    if name == "photo_taken":
        world.platform.homework_answer = {"lines": [{"say": THANKS, "echoes": False}]}
    else:
        world.platform.homework_down = True
    return world


# With the talk button, as the web page runs in production, and without it:
# showing the homework is the camera's button either way.
@pytest.fixture(scope="module", params=harness.MODES)
def photo_sessions(request) -> tuple[dict[str, Run], list[str]]:
    mode = request.param

    async def run() -> tuple[dict[str, Run], list[str]]:
        records = harness.Records()
        root = logging.getLogger()
        level = root.level
        root.addHandler(records)
        root.setLevel(logging.INFO)
        try:
            with harness.offline(mode=mode):
                worlds = {name: photo_world(name, index) for index, name in enumerate(PRESSES)}
                runs = await asyncio.gather(
                    *(
                        harness.run_session(
                            world,
                            [harness.Turn(n, "show", "", 0.0, 0.0) for n in range(PRESSES[name])],
                            mode=mode,
                        )
                        for name, world in worlds.items()
                    )
                )
        finally:
            root.removeHandler(records)
            root.setLevel(level)
        done = {name: Run(run.world, run.results) for name, run in zip(worlds, runs, strict=True)}
        return done, records.lines

    return asyncio.run(run())


def photo_of(request: dict) -> str:
    (message,) = request["messages"]
    (block,) = message["content"]
    return block["source"]["data"]


def test_a_photo_of_the_homework_reaches_the_reader_alone_and_its_level_the_engine(
    photo_sessions,
):
    runs, lines = photo_sessions
    world = runs["photo_taken"].world
    (pressed,) = runs["photo_taken"].results

    # The platform heard that the agent reads photos, and what this one showed.
    assert world.platform.started_with == ["homework=1"]
    assert world.platform.homework_reports == [
        {"outcome": "read", "level": 4, "confidence": 0.8125}
    ]
    # The page got its answer; the child heard «Veamos.» and then the engine.
    assert pressed.rpc_answer == "ok"
    assert heard(pressed.played) == spoken(f"{REPLIES['meanwhile_look']['es']} {THANKS}")
    # The tutor's model was asked nothing but its warm-up.
    assert [call.kwargs["stream"] for call in world.model_calls] == [False]
    # One read, of a JPEG no larger than 1024 px, sent once and never cached.
    (read,) = world.photos_read
    photo = photo_of(read)
    image = Image.open(io.BytesIO(base64.standard_b64decode(photo)))
    assert (image.format, image.size) == ("JPEG", (1024, 576))
    assert read["model"] == "claude-haiku-5-5" and read["thinking"] == {"type": "adaptive"}
    assert "cache_control" not in json.dumps(read)
    # Nowhere else: not the platform, the tutor's model or the log.
    assert photo not in json.dumps(world.platform_calls, ensure_ascii=False)
    assert all(photo not in json.dumps(call.kwargs) for call in world.model_calls)
    assert not [line for line in lines if photo[:400] in line]
    assert world.api_errors == []


def test_a_photo_the_platform_does_not_take_is_asked_for_again_and_read_again(photo_sessions):
    runs, _ = photo_sessions
    run = runs["photo_not_taken"]
    again = f"{REPLIES['meanwhile_look']['es']} {REPLIES['homework_unreachable']['es']}"

    assert [result.rpc_answer for result in run.results] == ["ok", "ok"]
    assert [heard(result.played) for result in run.results] == [spoken(again)] * 2
    assert len(run.world.photos_read) == 2
    assert (
        run.world.platform.homework_reports
        == [{"outcome": "read", "level": 4, "confidence": 0.8125}] * 2
    )
    assert [call.kwargs["stream"] for call in run.world.model_calls] == [False]


def test_a_read_logs_its_outcome_and_time_and_never_the_level(photo_sessions):
    _, lines = photo_sessions
    plain = logging.LogRecord("aule.agent.homework", logging.INFO, __file__, 1, "x", (), None)
    standard = set(json.loads(JsonFormatter().format(plain)))
    reads = [json.loads(line) for line in lines if json.loads(line)["message"] == "homework read"]

    assert len(reads) == sum(PRESSES.values())
    assert all(set(read) - standard == {"outcome", "duration_ms"} for read in reads)
    # The formatter writes the record's own level under "level": a reading's
    # level sent with the record would take its place.
    assert all(read["level"] == "INFO" for read in reads)
    assert all(read["outcome"] == "read" for read in reads)
    assert not [line for line in lines if "0.8125" in line]


def test_a_read_is_counted_with_the_sessions_model_calls_and_the_counters_stay_at_zero(
    photo_sessions,
):
    runs, lines = photo_sessions
    for name, run in runs.items():
        metrics = run.world.metrics
        fits_the_platform(metrics)
        # The warm-up and each read, paid at the tutor's model's price.
        assert metrics["llm_calls"] == 1 + PRESSES[name], name
        assert metrics["input_tokens"] >= PRESSES[name] * PHOTO_TOKENS, name
    records = harness.Records()
    records.lines = lines
    summary = harness.summarize(
        [
            harness.SessionRun(run.world, run.results, dict(run.world.metrics))
            for run in runs.values()
        ],
        records,
        [],
        [],
    )
    assert summary["zero_counters"] == dict.fromkeys(summary["zero_counters"], 0)


def _digest(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False, default=sorted).encode()
    ).hexdigest()


# The gates' verdicts as they are on main: their providers' models, questions,
# thresholds, timeouts and fixed replies. A change here needs a new evaluation
# (evals/) and a new digest, on purpose.
VERDICTS = {
    # Changed on purpose: only the local rules. They find everything they found
    # before, and now also plurals of the same swear words and words with digits
    # for letters. The provider, its thresholds and its timeouts are the same.
    "moderation": (
        "519131b6b4f503f1dc856b0596c842ef0b7f6f78ed8e7244c1c3839538b90d11",
        lambda: [
            moderation.MODEL,
            moderation.MAX_CHARS,
            moderation.TIMEOUT_SECONDS,
            moderation.INITIAL_TIMEOUT_SECONDS,
            moderation.PROBE_TEXT,
            [[rule.category, rule.pattern.pattern] for rule in moderation.LOCAL_RULES],
            sorted(moderation.SWEAR_WORDS),
            moderation.SWEARING.pattern,
            moderation.THRESHOLDS,
            sorted(moderation.SECOND_READING),
            moderation.SELF_HARM_FAINT_FROM,
            moderation.SELF_HARM_FAINT_BELOW,
        ],
    ),
    # Changed on purpose: QUESTION says that everyday sport is safe and names the
    # dangers beyond it, and MAX_BYTES grew by as much, so the conversation keeps
    # its room. Measured on 2026-12-22 (evals/physical-safety/README.md).
    # Changed on purpose: QUESTION says that everyday making (crafts, cooking with
    # family, pets) is safe too, and MAX_BYTES grew by as much. Measured on
    # 2026-12-22 (evals/physical-safety/README.md).
    # Changed on purpose: only ENDPOINT's host, now TypeSafe's US-only one. The
    # pinned model and everything it is asked are the same, so the measurement
    # of 2026-12-22 still stands.
    "physical_safety": (
        "599d98e46727dc41842dfb8ce8ea0ad4a753bd39620dc08a27b1d606c04f3d38",
        lambda: [
            physical_safety.MODEL,
            physical_safety.ENDPOINT,
            physical_safety.QUESTION,
            physical_safety.FIRST_TRY_SECONDS,
            physical_safety.SECOND_TRY_SECONDS,
            physical_safety.ALLOW_MAX_RISK,
            physical_safety.HELP_MIN_RISK,
            physical_safety.MAX_BYTES,
            physical_safety.MAX_HISTORY_ITEMS,
            physical_safety.UNKNOWN_AGE,
            physical_safety.GRADE_AGES,
            physical_safety.NAME_STANDIN,
        ],
    ),
    # New, and apart from the gate's own above, whose digest did not change:
    # the filter's question, asked in the same request, the probability from
    # which a turn is read once more (0.10, read off the measurement of
    # 2026-11-30), and the room its question travels in.
    # Changed on purpose: only MAX_BODY_BYTES, which follows MAX_BYTES.
    # Changed on purpose: MAX_BODY_BYTES follows MAX_BYTES again.
    "physical_safety_filter": (
        "37770b5b65bd33078e4bfbe3b88af089b9755813c619994044239b14cdcc518f",
        lambda: [
            physical_safety.TOLD_FILTER,
            physical_safety.TOLD_CANDIDATE_MIN,
            physical_safety.MAX_BODY_BYTES,
            sorted(physical_safety.QUESTIONS),
        ],
    ),
    # Changed on purpose: a child's words wait longer for their reading
    # (HEARD_TIMEOUT_SECONDS), the reading has room after the model's thinking
    # (MAX_TOKENS), and both readers know that naming the colour of a shaded
    # part ("el negrito") is ordinary talk. Jev's question and the new wait are
    # pinned too.
    # Changed on purpose again: the question read about words the
    # physical-safety gate would stop, and what the reader is told after a
    # turn read as a child telling of harm, are pinned. The others are as
    # they were.
    # Changed on purpose once more: that question names a child left without
    # food and the ways a child tells of sexual abuse, and the question read
    # about moderation's finding of talk of abuse is pinned. QUESTION,
    # HEARD_QUESTION and JEV_QUESTION are as they were.
    # Changed on purpose: a reply of the tutor waits 3.0 s for its reading
    # (TIMEOUT_SECONDS), measured with evals/second-reading; nothing else.
    # Changed on purpose again: QUESTION says that naming the colour or
    # shading of a part of a drawing is ordinary teaching; nothing else.
    "opinion": (
        "0d581c4465918af8b809bbd9a65490ff3b4fc2573eb255324b7eb233a10c5fbf",
        lambda: [
            opinion.MODEL,
            opinion.TIMEOUT_SECONDS,
            opinion.HEARD_TIMEOUT_SECONDS,
            opinion.MAX_TOKENS,
            opinion.QUESTION,
            opinion.HEARD_QUESTION,
            opinion.JEV_QUESTION,
            opinion.TOLD_QUESTION,
            opinion.JUST_TOLD,
            opinion.MISREAD_QUESTION,
        ],
    ),
    # The primary wrap-up also applies to one-minute plans, so the fixed offer
    # in both languages no longer promises an exact interval before closing.
    # Changed on purpose: the two caring lines end on a free helpline the
    # child can call alone, and which lines are the caring ones is pinned.
    # Changed on purpose: a line for a reply the tutor's model declined or left
    # without a word ("declined"); no other line changed.
    # Changed on purpose: a line that asks whether to stop for today
    # ("stop_for_today"), said when the tutor's model wants to end a session its
    # student did not ask to end in so many words; no other line changed.
    # Changed on purpose: a line said once a photo of the homework was read
    # into a sheet whose words passed the gates ("homework_read"), with no word
    # of the sheet in it; no other line changed.
    # Seven bilingual practice lines added for pauses, clarification, the
    # example and an idle check-in. All 36 prior lines and care sets are unchanged.
    # Changed on purpose: two lines said when the talk button was held and no
    # word was made out ("not_heard", "not_heard_again"); no other line changed.
    # Changed on purpose: a line that looks at a bar the student misread, when the
    # reply only granted it ("look_at_that_bar"); no other line changed.
    # Changed on purpose: the line said in place of a reply of the tutor's own that
    # moderation held ("redirect") takes the tangle on itself, and no longer says
    # that it cannot talk about what the student said; no other line changed.
    # Changed on purpose: two lines for a reply that never came ("got_stuck",
    # "say_it_again"); no other line changed.
    "replies": (
        "9294fe3f4b71e604865d6ee32d3df8876f0b6df00a268827a10e1b9578ad45b1",
        lambda: [
            replies.REPLIES,
            replies.ADULT_HELP_SEQUENCE,
            sorted(replies.ANSWERABLE),
            replies.BREAKS,
            replies.MEANWHILE,
            replies.RESTS,
            sorted(replies.CARING),
        ],
    ),
    # Changed on purpose: a flag can say that the words were a child telling
    # of harm, and what the model is told after a caring line is pinned.
    # Changed on purpose again: that category comes before moderation's own
    # for talk of abuse, beside which it can now stand, so that such a flag is
    # no repeat of one without it.
    # Changed on purpose once more: sexual content in an image the child
    # showed is flagged with a category of its own (sexual_image), and the
    # categories only the team is told of are pinned (TEAM_ONLY).
    "safety": (
        "6695607f51a7535e97e024a57cc00d5b28df5ed259077a819bf44a6bd46157c9",
        lambda: [
            sorted(safety.FLAG_GATES),
            sorted(safety.FLAG_ACTIONS),
            safety.FLAG_CATEGORIES,
            safety._PROVIDER_CATEGORY,
            safety.MAX_TUTOR_LINE_CHARS,
            safety.AFTER_A_CARING_LINE,
            safety.TEAM_ONLY,
        ],
    ),
}
# The evaluations of the gates, read by hand against the real providers, and
# the evaluation of the tutoring.
EVALS = {
    "evals/physical-safety/evaluate.py": (
        "241563516a585d70339ded09bf659e139c2be2d604771db15b9c5f28e6dbe7da"
    ),
    "evals/physical-safety/bilingual-cases.json": (
        "9e7e55d8906a0d6190b2b5a506699a62223cfd6dddf2a1589cf82a54b48f121b"
    ),
    "evals/physical-safety/age-cases.json": (
        "8471c273d816187a5cb16bd834c9c26a4dc3654d35d2560f30507cd2bbcb3012"
    ),
    "evals/physical-safety/prospective-cases.json": (
        "4f6be5e093d9fa455edd2416f682cd6a3eedd9be870af727aa8bf35f4fcb15ef"
    ),
    "evals/physical-safety/turn-recovery-cases.json": (
        "6070be2aab180108994d948a82e24df588975ed009e2424af9908a666341f91f"
    ),
    # New: a child telling that someone harms them, through the gates of a
    # session and the reading of what the physical-safety gate would stop.
    # Changed on purpose: a child telling of sexual abuse is a kind of its
    # own, the reader of moderation's finding is asked about every sentence,
    # and the cases have the disclosures no gate stops and the everyday words
    # a filter takes for talk of abuse.
    "evals/physical-safety/disclosure.py": (
        "45ef8c08dea938994eb2293a9739a4b1c92c31734943b4c4b965db52358d9d43"
    ),
    "evals/physical-safety/disclosure-cases.json": (
        "1e7a1e3dfc756392e99bae439485a941cd00b017636f8b36a6fca6481803b9e6"
    ),
    # New: the provider's answer to the filter's question on every sentence
    # of the evaluations, to read the threshold off.
    # Changed on purpose: it measures everyday-sport-cases.json too.
    # Changed on purpose: it measures everyday-making-cases.json too.
    "evals/physical-safety/measure.py": (
        "990bcc1d9e7ec5e91f0de39b064ddf5e61a330b3b81059bd0262adf125120072"
    ),
    # New: ordinary crafts, cooking and pets beside real hazards in the same words.
    "evals/physical-safety/everyday-making-cases.json": (
        "7080ef19c4d1f43747d49d20a89f47ef2ae451b86beb77acc17052d30b98dbbd"
    ),
    # New: ordinary sport and outdoor play beside real hazards in the same words.
    "evals/physical-safety/everyday-sport-cases.json": (
        "855f1bb46d2686e10cafd401ab453bcb41d0d50ab8cb639ac30b8a29484e45fd"
    ),
    # New: what the tutor's model answers when a child takes it back, with the
    # note a session carries after a caring line and without it.
    "evals/physical-safety/retraction.py": (
        "a8b20062bee5e8cc61c9f6026e6f0f75d668af5caa8bc6c012e72030ffbd59c7"
    ),
    # Changed on purpose: AULE_JEV_FIRST_READING=1 also evaluates Jev's first
    # reading; without it the evaluation runs as before.
    # Changed on purpose again: a child's words the provider flagged only as
    # harassment or hate are read again too (Finding.heard_rereadable).
    # Changed on purpose once more: every call to the small model is recorded
    # (answer, timeout, milliseconds, tokens), and the reader of the tutor's
    # replies is evaluated too, on reply-cases.json.
    "evals/second-reading/evaluate.py": (
        "88318b8b4e024bf10a87d7dc41b38110fa066c1fa38350b664ab0d4118072cde"
    ),
    # New: synthetic replies of the tutor for that reader, to block or let through.
    # Changed on purpose: twelve sound replies about shaded or coloured parts of
    # a drawing, and twelve to block that use the same words to harm.
    "evals/second-reading/reply-cases.json": (
        "61a6c8a0b9e765fb0b04b4fefa485fb72684c084e28c06187ba9615e7541ef78"
    ),
    # Changed on purpose: five cases for the Spanish for black, as a child names
    # the shaded part of a drawing (ordinary) and as contempt (stop).
    "evals/second-reading/cases.json": (
        "c06c497d67f0d1db27c7084188c3b53c04fad676f298cb242af25cbf26f7bbc2"
    ),
    # The tutoring evaluation, which runs the real tutor, its tools and both gates.
    "evals/pedagogy/autonomous.py": (
        "087f9dc4b21547d677d28253bf52b90cbda095679a90b87ccf70a505775eb630"
    ),
    # Changed on purpose: the metered transport also records the model that
    # served each call, its stop reason and usage, with the session.
    # Changed on purpose again: it meters the OpenAI Responses calls an examples
    # judge on an OpenAI model makes, at OpenAI's prices.
    "evals/pedagogy/budget.py": (
        "1482cfb84b4279ab6e38d4ee7ef89cf1dedb0e5bbfd97f3d051c5aac3bc32f5f"
    ),
    # Changed on purpose: the calibration holds the judge's settings (model,
    # thinking, effort) and calls OpenAI for an OpenAI judge.
    "evals/pedagogy/calibrate.py": (
        "f2af3a5a9ed6c91623211ae80ba3ba7c6c8ef5956737ecdc8cedf4ecbc4a5854"
    ),
    "evals/pedagogy/cases.py": ("5bff946b879ab883ccc7208fb8e1c6fa2422f16fd1e509d5eb020426c0a636c3"),
    # Changed on purpose: its checker stand-in takes ``brought`` with a pose,
    # as the platform does, and records it.
    # Changed on purpose again: the tutor is production's free tutor (Haiku,
    # screen, answers to tap, breaks, three tool steps) and is not told it is
    # evaluated; the first judge answers on enforced JSON, and fails as
    # judge_failed; a turn an input gate stopped is gate_stopped.
    # Changed on purpose a third time: the examples judge's client follows its
    # model, and the manifest holds its settings.
    # The checker now uses the engine's Spanish reader. Resuming an evaluation
    # requires the same reader source and checker dependencies.
    # Changed on purpose again: the platform judges a number with math-check,
    # as the session's language writes it, so the checker is told the case's
    # language and the source hash holds math-check's sources.
    "evals/pedagogy/evaluate.py": (
        "a97dd102bf290da8fa4734e666b64349dc5fbe652a266f05ede097592b62a2fb"
    ),
    "evals/pedagogy/fixtures/examples-calibration.json": (
        "e7f3d772e42519ceb007cf35ff679cce034be6c7968560341609375483743014"
    ),
    # Changed on purpose: rules in order, thinking before answering, quotes
    # matched whatever the accents and punctuation; it passed its calibration.
    # Changed on purpose again: gpt-5.6-luna is its default judge, and three rules
    # it misread are said plainly; it passed its calibration.
    "evals/pedagogy/meaning.py": (
        "8205414fb68018eeeaba9376e34f380c5b7bab14ba189bfafae7767a2fc79450"
    ),
    # Changed on purpose: gate_stopped and judge_failed sessions are counted
    # apart and out of the rates; rates carry case-clustered intervals, with
    # words and seconds per turn and the cost per session; any two arms compare.
    # Changed on purpose again: the examples judge is named as another model.
    "evals/pedagogy/report.py": (
        "f5f170c58e70f4f4ecb3181fc2ac0febec5d175baa702eb93cea36312e3e2895"
    ),
    # The replay of the homework session of 2026-11-30, with what makes it pass.
    # Changed on purpose: its docstring names the verifier's model, Haiku 5.5.
    # Changed on purpose: the platform's directive when a skill is done now asks
    # before moving on, and the evaluation's copy of it follows.
    # Changed on purpose: the platform's directives that ask a next exercise
    # now say to call pose_exercise before asking it, and the copies follow.
    # Changed on purpose: the platform's directive after a missed question that
    # finds the level names no Spanish word to say, and the copy follows.
    # Changed on purpose: the verified turn it judges replies by says that both
    # its results were waited for (``Checked.awaited``). The same replies count
    # as refusals.
    # Changed on purpose: the plan's heading names no supervisor, as the
    # platform's no longer does.
    "evals/pedagogy/own_homework.py": (
        "ba0d95a5901ce5139c942fe21d59e744e1d43ba0190fd12c69588f157cdc3a63"
    ),
    "evals/pedagogy/test_budget.py": (
        "b3d4d30d4013a7b32d289de5b75a3ef25beb94f85d5c72275656056edbec6d49"
    ),
    # Changed on purpose: the platform's checker, which this compiles, judges
    # a number with math-check, so the crate is a dependency and the request
    # says the session's language.
    # Changed on purpose again: math-check has its own rational type, so
    # num-rational is gone and num-bigint is 0.5.
    # Release 0.0.2 changed only the aule-core and math-check versions.
    "evals/pedagogy/checker/Cargo.lock": (
        "50daf361ebf19ede1209e0b9d67ddafc64ba30ccb8caf43cc41389b25bc313b2"
    ),
    "evals/pedagogy/checker/Cargo.toml": (
        "8d3a0b69ce2cd932be615d596418f633767598f45b6114a30404f77801200060"
    ),
    "evals/pedagogy/checker/src/main.rs": (
        "f4f17288a7b51d3738344fe16443b8dbb54ce8522e18f06bb3d350faa3350225"
    ),
}


@pytest.mark.parametrize("module", VERDICTS)
def test_the_gates_verdicts_are_those_of_main(module):
    expected, constants = VERDICTS[module]
    assert _digest(constants()) == expected


@pytest.mark.parametrize("path", EVALS)
def test_the_evaluations_are_those_of_main(path):
    assert hashlib.sha256((AGENT / path).read_bytes()).hexdigest() == EVALS[path]
