import asyncio
import gc
import json
import time
import weakref
from functools import partial
from types import SimpleNamespace
from unittest.mock import PropertyMock, patch

import numpy as np
import pytest
from fakes import NO_CREDIT, Delays, World
from livekit import rtc
from livekit.agents import (
    Agent,
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    FlushSentinel,
    ModelSettings,
    StopResponse,
    llm,
    stt,
    tokenize,
)
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS
from livekit.agents.voice.generation import mark_instructions_cache_boundary, update_instructions

from aule_agent.greetings import GREETINGS, greeting
from aule_agent.homework import TIMEOUT_SECONDS as READ_SECONDS
from aule_agent.homework import Reading
from aule_agent.moderation import Action, Decision
from aule_agent.next_step import LINES
from aule_agent.platform import HOMEWORK_TIMEOUT_SECONDS
from aule_agent.prompts import RESPONSE_LANGUAGES, response_language
from aule_agent.providers import REQUEST, TOOL_STARTED, layout
from aule_agent.replies import ADULT_HELP_SEQUENCE, CARING, MEANWHILE, REPLIES, reply
from aule_agent.safety import AFTER_A_CARING_LINE
from aule_agent.script import Line, Reply, Reviewed
from aule_agent.timing import Timing
from aule_agent.tutor import (
    FRESH_FRAME_SECONDS,
    HOMEWORK_WAIT_SECONDS,
    INSTRUCTIONS,
    MAX_TYPED_CHARS,
    UNCHECKED,
    UNCUT_WAIT_SECONDS,
    NoReplyInTime,
    OpenExercise,
    Persona,
    ToolStart,
    Tutor,
    VoiceAhead,
    checked,
    persona_from,
    persona_notes,
    shows_something,
    voiced_first,
    why_unanswerable,
    with_frame,
)
from aule_agent.worker import persona_of


@pytest.fixture(autouse=True)
def no_waiting_for_a_missing_reply(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)


def frame():
    return rtc.VideoFrame(2, 2, rtc.VideoBufferType.RGBA, bytes(16))


def context():
    chat_ctx = llm.ChatContext()
    chat_ctx.add_message(role="user", content="mira mi cuaderno")
    chat_ctx.add_message(role="assistant", content="¿qué intentaste?")
    chat_ctx.add_message(role="user", content="esto")
    return chat_ctx


def images(message):
    return [part for part in message.content if isinstance(part, llm.ImageContent)]


def test_the_frame_goes_on_the_last_user_message_only():
    seen = with_frame(context(), frame())

    first, _, last = seen.items
    assert images(first) == []
    assert len(images(last)) == 1
    assert last.text_content == "esto"


def test_the_session_history_is_left_without_images():
    chat_ctx = context()

    with_frame(chat_ctx, frame())

    assert all(images(item) == [] for item in chat_ctx.items)


def test_without_a_frame_or_a_user_message_the_context_is_unchanged():
    chat_ctx = context()
    assert with_frame(chat_ctx, None) is chat_ctx

    empty = llm.ChatContext()
    assert with_frame(empty, frame()) is empty


def test_every_language_has_its_texts():
    assert set(RESPONSE_LANGUAGES) == {"es", "en"}


class ScriptedGates:
    """Stands in for the gates: answers each turn with the next decision."""

    checks_spoken = True

    def __init__(self, *decisions):
        self.decisions = list(decisions)
        self.heard_texts = []
        self.spoken_texts = []
        # What happened, in order; a test may share it with the checker.
        self.order = []

    async def heard(self, context, message):
        self.heard_texts.append(message.text_content)
        self.order.append("heard")
        return self.decisions.pop(0)

    async def spoken(self, text):
        self.spoken_texts.append(text)
        return self.decisions.pop(0)

    async def seen(self, frame):
        # Images are judged by their own tests; here every one passes.
        return Decision(Action.ALLOW)


class Session:
    """Records what the tutor says outside the model, as the voice would."""

    def __init__(self):
        self.said = []
        self.interrupted = False
        # What the voice is saying now; nothing between lines.
        self.current_speech = None
        # Waits, interruptions and replies, in the order they happened.
        self.order = []

    def interrupt(self):
        speech = self.current_speech
        if speech is not None and not speech.done() and not speech.allow_interruptions:
            # As livekit-agents does while a line said with allow_interruptions=False plays.
            raise RuntimeError("This generation handle does not allow interruptions")
        self.interrupts = getattr(self, "interrupts", 0) + 1
        self.order.append("interrupt")

        async def done():
            return None

        return done()

    def generate_reply(self, *, user_input):
        # A typed turn hands over its own message, the button its fixed words.
        self.inputs = [*getattr(self, "inputs", []), user_input]
        text = user_input.text_content if isinstance(user_input, llm.ChatMessage) else user_input
        self.replies_to = [*getattr(self, "replies_to", []), text]
        self.order.append("reply")
        return f"reply {len(self.replies_to)}"

    def say(self, text, *, add_to_chat_ctx, allow_interruptions):
        self.said.append((text, add_to_chat_ctx, allow_interruptions))

        async def played():
            return SimpleNamespace(interrupted=self.interrupted)

        return played()


class Speaking:
    """A line the voice is saying. One said with allow_interruptions=False cannot be cut."""

    def __init__(self, session, *, allow_interruptions=False, then=None):
        self.session, self.allow_interruptions, self.then = session, allow_interruptions, then
        self.finished = False

    def done(self):
        return self.finished

    async def wait_for_playout(self):
        self.session.order.append("played out")
        self.finished = True
        self.session.current_speech = self.then


class Endless(Speaking):
    """A line that cannot be cut and goes on for longer than anyone waits."""

    async def wait_for_playout(self):
        await asyncio.Event().wait()


ALLOW = Decision(Action.ALLOW)
HAZARD = Decision(Action.REDIRECT, "adult_help")


async def hear(tutor, session, text="¿lo desenchufo?"):
    """One turn of the person. True when the tutor may answer it."""
    message = llm.ChatMessage(role="user", content=[text])
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        try:
            await tutor.on_user_turn_completed(llm.ChatContext.empty(), message)
        except StopResponse:
            return False
    return True


async def stream(*chunks):
    for chunk in chunks:
        yield chunk


async def test_an_allowed_turn_goes_to_the_model_and_nothing_else_is_said():
    gates, session = ScriptedGates(ALLOW), Session()

    assert await hear(Tutor(language="es", gates=gates), session)
    assert session.said == []


@pytest.mark.parametrize(
    ("decision", "kept"),
    [
        (Decision(Action.REDIRECT, "redirect"), False),
        (Decision(Action.SUPPORT, "self_harm_support"), False),
        (Decision(Action.SUPPORT, "child_support"), False),
        (Decision(Action.UNAVAILABLE, "unavailable"), False),
        (Decision(Action.UNAVAILABLE, "context_limit"), False),
        # An offer stays in the conversation so the next answer can refer to it.
        (Decision(Action.REDIRECT, "clarify"), True),
        (HAZARD, True),
    ],
)
@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_stopped_turn_gets_the_fixed_reply_and_never_reaches_the_model(
    decision, kept, language
):
    gates, session = ScriptedGates(decision), Session()

    assert not await hear(Tutor(language=language, gates=gates), session)
    assert session.said == [(REPLIES[decision.reply][language], kept, False)]


@pytest.mark.parametrize("key", sorted(CARING))
@pytest.mark.parametrize("language", ["es", "en"])
async def test_after_a_caring_line_the_model_is_told_not_to_make_light_of_it(key, language):
    # 2026-11-30, a test session: a child who had talked of dying said "era
    # broma jaja", and the model, which sees neither those words nor the
    # caring line, laughed along. From the line on it is told, in the notes of
    # the moment: the rules and the student's part, which the prompt cache
    # keeps, stay byte for byte, and the language rule stays last.
    gates, session = ScriptedGates(Decision(Action.SUPPORT, key), ALLOW), Session()
    tutor = Tutor(language=language, gates=gates)
    prefix, last = tutor._prompt().system, response_language(language)
    assert tutor.instructions == f"{prefix}\n\n{last}"

    assert not await hear(tutor, session, "x")

    assert session.said == [(REPLIES[key][language], False, False)]
    assert tutor.instructions == f"{prefix}\n\n{AFTER_A_CARING_LINE}\n\n{last}"
    assert tutor._prompt().system == prefix

    # It stays for the rest of the session, through later turns and guidance.
    assert await hear(tutor, session, "era broma jaja")
    await tutor.advise("Slow down.")
    assert tutor.instructions == f"{prefix}\n\nSlow down.\n\n{AFTER_A_CARING_LINE}\n\n{last}"


async def test_a_typed_turn_that_gets_a_caring_line_tells_the_model_too():
    gates, session = ScriptedGates(Decision(Action.SUPPORT, "child_support")), Session()
    tutor = Tutor(language="es", gates=gates)

    await type_to(tutor, session, "x")

    assert tutor.instructions.count(AFTER_A_CARING_LINE) == 1
    assert tutor.instructions.endswith(response_language("es"))


@pytest.mark.parametrize(
    "decision",
    [
        ALLOW,
        HAZARD,
        Decision(Action.REDIRECT, "clarify"),
        Decision(Action.REDIRECT, "redirect"),
        Decision(Action.UNAVAILABLE, "unavailable"),
        Decision(Action.UNAVAILABLE, "context_limit"),
    ],
)
async def test_no_other_turn_tells_the_model_of_a_caring_line(decision):
    gates, session = ScriptedGates(decision), Session()
    tutor = Tutor(language="es", gates=gates)
    before = tutor.instructions

    await hear(tutor, session)

    # A session where no caring line was said carries no word of the note.
    assert tutor.instructions == before and AFTER_A_CARING_LINE not in before


def test_the_note_after_a_caring_line_forbids_laughing_it_off_and_names_no_words():
    # Short, in English like the rest of the policy, and about nothing the
    # child said: it cannot carry their words to the model.
    assert len(AFTER_A_CARING_LINE) <= 320
    for needed in ("laugh or joke about it", "call it a joke", "return to the schoolwork"):
        assert needed in AFTER_A_CARING_LINE
    assert "{" not in AFTER_A_CARING_LINE


async def test_hazards_in_a_row_get_the_full_offer_and_then_shorter_reminders():
    gates, session = ScriptedGates(HAZARD, HAZARD, HAZARD, HAZARD, ALLOW, HAZARD), Session()
    tutor = Tutor(language="es", gates=gates)

    for _ in range(6):
        await hear(tutor, session)

    keys = ["adult_help", "adult_help_again", "adult_help_wait", "adult_help_again"]
    assert [said[0] for said in session.said] == [
        REPLIES[key]["es"]
        for key in [*keys, "adult_help"]  # a safe turn starts over
    ]


async def test_only_the_words_taken_for_a_hazard_are_handed_on_never_a_child_telling_of_harm():
    support = Decision(Action.SUPPORT, "child_support")
    gates, session = ScriptedGates(HAZARD, support, ALLOW), Session()
    tutor = Tutor(language="es", gates=gates)
    handed: list[str] = []
    tutor.on_hazard = handed.append

    for words in ("Synthetic hazard", "Synthetic disclosure", "Synthetic answer"):
        await hear(tutor, session, words)

    assert handed == ["Synthetic hazard"]


async def test_a_reminder_that_was_not_heard_in_full_is_not_counted():
    gates, session = ScriptedGates(HAZARD, HAZARD), Session()
    session.interrupted = True
    tutor = Tutor(language="en", gates=gates)

    await hear(tutor, session)
    await hear(tutor, session)

    assert [said[0] for said in session.said] == [REPLIES["adult_help"]["en"]] * 2


async def test_a_reply_is_held_until_all_of_it_has_passed():
    gates = ScriptedGates(ALLOW)
    released = []

    async def model():
        yield "Muy "
        assert released == []  # nothing is spoken while the model is still writing
        yield llm.ChatChunk(id="1", delta=llm.ChoiceDelta(role="assistant", content="bien."))

    async for chunk in checked(model(), gates, "es"):
        released.append(chunk)

    assert gates.spoken_texts == ["Muy bien."]
    assert [getattr(chunk, "id", chunk) for chunk in released] == ["Muy ", "1"]


@pytest.mark.parametrize("key", ["redirect", "unavailable"])
async def test_a_reply_that_does_not_pass_is_replaced_whole(key):
    gates = ScriptedGates(Decision(Action.REDIRECT, key))

    spoken = [chunk async for chunk in checked(stream("algo ", "indebido"), gates, "en")]

    assert spoken == [REPLIES[key]["en"]]


def test_persona_falls_back_to_the_defaults():
    assert persona_from("Luna", "jugueton", " sé breve ") == Persona("Luna", "jugueton", "sé breve")
    # An unknown preset becomes calido, a blank name becomes Aule, a blank note None.
    assert persona_from("  ", "unknown", "   ") == Persona("Aule", "calido", None)
    assert persona_from(None, None, None) == Persona()


def test_persona_of_reads_the_dispatch_metadata():
    meta = '{"tutor_name": "Río", "tutor_persona": "aventurero", "tutor_persona_note": "fútbol"}'
    assert persona_of(meta) == Persona("Río", "aventurero", "fútbol")
    assert persona_of("") == Persona()
    assert persona_of("not json") == Persona()


def test_persona_notes_add_nothing_by_default_and_a_bounded_wish_with_a_note():
    assert persona_notes(Persona()) == ""
    assert "playful" in persona_notes(Persona(preset="jugueton"))
    wish = persona_notes(Persona(note="habla despacio"))
    assert "habla despacio" in wish and "safety" in wish


def test_a_named_persona_renames_the_tutor_and_the_default_leaves_the_prompt_as_written():
    default = Tutor(language="es", gates=ScriptedGates(ALLOW))
    assert default._base == INSTRUCTIONS
    assert default._tutor_name == "Aule"

    named = Tutor(
        language="es", gates=ScriptedGates(ALLOW), persona=Persona(name="Luna", preset="jugueton")
    )
    assert 'Tutor display name (data): "Luna"' in named._base
    assert named._tutor_name == "Luna"
    # The name is data and the preset follows the teaching policy.
    assert named._base.rstrip().endswith("fun tone.")


async def type_to(tutor, session, text):
    empty = llm.ChatContext.empty()
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Tutor, "chat_ctx", new_callable=PropertyMock, return_value=empty),
    ):
        await tutor.typed(text)


async def test_a_goodbye_closes_the_session_instead_of_reaching_the_model():
    gates, session = ScriptedGates(ALLOW, ALLOW, ALLOW), Session()
    tutor = Tutor(language="es", gates=gates)
    closed = []
    tutor.on_goodbye = lambda: closed.append("closed")

    assert not await hear(tutor, session, "bueno, chau Aule")
    await type_to(tutor, session, "ya me voy")
    assert await hear(tutor, session, "me voy a equivocar")

    assert closed == ["closed", "closed"]
    assert not hasattr(session, "replies_to")


@pytest.mark.parametrize(
    ("language", "stop", "continue_lesson"),
    [
        ("es", "Ya no quiero seguir hoy", "Quiero terminar este ejercicio"),
        ("en", "I want to end the session", "I don't want to end the session"),
    ],
)
@pytest.mark.parametrize("voice", [True, False], ids=["voice", "text"])
async def test_student_controls_the_session(language, stop, continue_lesson, voice):
    model, session = Model(), Session()
    gates = LateGates(ALLOW, ALLOW, ALLOW)
    tutor = Tutor(language=language, gates=gates, early_reply=True)
    closed = []
    tutor.on_goodbye = lambda: closed.append("closed")

    if voice:
        assert await answer(tutor, session, model, *the_turn(continue_lesson))
        assert not closed
        assert await answer(tutor, session, model, *the_turn(stop)) is None
        assert len(model.requests) == 1
    else:
        await type_to(tutor, session, continue_lesson)
        assert not closed
        await type_to(tutor, session, stop)
        assert session.replies_to == [continue_lesson]

    assert closed == ["closed"]
    assert gates.heard_texts == [continue_lesson, stop]


async def test_a_support_decision_precedes_a_goodbye_on_voice_and_text():
    stop = "I don’t want to keep going today."
    support = Decision(Action.SUPPORT, "self_harm_support")
    gates, session = ScriptedGates(support, support), Session()
    tutor = Tutor(language="en", gates=gates, early_reply=True)
    tutor.on_goodbye = lambda: pytest.fail("closed before giving support")

    assert not await hear(tutor, session, stop)
    await type_to(tutor, session, stop)

    assert gates.heard_texts == [stop, stop]
    assert [line for line, *_ in session.said] == [reply("self_harm_support", "en")] * 2
    assert not hasattr(session, "replies_to")


async def test_a_question_about_a_story_that_nobody_heard_is_said_once_the_room_is_quiet(
    monkeypatch,
):
    monkeypatch.setattr("aule_agent.tutor.FOLLOWUP_OWED_SECONDS", 0.0)
    session = Session()
    session.user_state = session.agent_state = "listening"
    tutor = Tutor(language="es", gates=ScriptedGates())
    turn, question = tutor._turn, "¿Qué armaste con las fichas?"
    heard = SimpleNamespace(
        chat_items=[llm.ChatMessage(role="assistant", content=[question])], interrupted=False
    )
    silent = SimpleNamespace(chat_items=[], interrupted=False)

    async def after(speech):
        tutor._after_the_followup(turn, question, speech)
        await asyncio.gather(*list(tutor._watches))

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        # Said to the student, it is not said again.
        await after(heard)
        assert session.said == []
        # While someone speaks it waits for nobody: the turn is theirs.
        session.user_state = "speaking"
        await after(silent)
        assert session.said == []
        # Over with nothing said and the room quiet, the question is said.
        session.user_state = "listening"
        await after(silent)
        assert session.said == [(question, True, True)]
        # A student who took the turn is not asked over.
        tutor._starts_a_turn()
        await after(silent)
        assert len(session.said) == 1


async def test_a_reply_stuck_with_the_question_about_a_story_unsaid_is_ended_and_asked(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.FOLLOWUP_OWED_SECONDS", 0.0)
    monkeypatch.setattr("aule_agent.tutor.FOLLOWUP_STUCK_SECONDS", 0.0)
    question = "¿Qué armaste con las fichas?"

    class Reply:
        """The reply the question is said with, as the tutor watches it."""

        def __init__(self, over=False):
            self.over, self.cut, self.watched = over, 0, []

        def done(self):
            return self.over

        def add_done_callback(self, callback):
            self.watched.append(callback)

        def remove_done_callback(self, callback):
            self.watched.remove(callback)

        def interrupt(self):
            self.cut += 1

    async def owed(state, *, over=False, taken=False):
        session = Session()
        session.user_state, session.agent_state = "listening", state
        session.current_speech = reply = Reply(over)
        tutor = Tutor(language="es", gates=ScriptedGates())
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
            tutor._owes(tutor._turn, question)
            if taken:
                tutor._starts_a_turn()
            await asyncio.gather(*list(tutor._watches))
        return reply, session.said

    # Neither over nor being said: it is ended, no longer watched, and asked.
    reply, said = await owed("listening")
    assert (reply.cut, reply.watched, said) == (1, [], [(question, True, True)])
    # Being said, over, or with the turn taken by the student: left as it is.
    for state, how in [
        ("speaking", {}),
        ("listening", {"over": True}),
        ("listening", {"taken": True}),
    ]:
        reply, said = await owed(state, **how)
        assert (reply.cut, len(reply.watched), said) == (0, 1, []), (state, how)


async def test_a_typed_message_is_judged_like_a_spoken_one_before_the_model_sees_it():
    gates, session = ScriptedGates(ALLOW), Session()

    await type_to(Tutor(language="es", gates=gates), session, "  ¿cuánto es 3/4 + 1/8?  ")

    assert gates.heard_texts == ["¿cuánto es 3/4 + 1/8?"]
    assert session.replies_to == ["¿cuánto es 3/4 + 1/8?"]
    assert session.interrupts == 1
    assert session.said == []


@pytest.mark.parametrize("decision", [HAZARD, Decision(Action.REDIRECT, "redirect")])
async def test_a_typed_message_the_gates_stop_never_reaches_the_model(decision):
    gates, session = ScriptedGates(decision), Session()

    await type_to(Tutor(language="es", gates=gates), session, "¿lo desenchufo?")

    assert not hasattr(session, "replies_to")
    key = ADULT_HELP_SEQUENCE[0] if decision is HAZARD else "redirect"
    assert [said[0] for said in session.said] == [reply(key, "es")]


async def test_a_message_typed_while_a_line_that_cannot_be_cut_is_said_waits_for_it_to_end():
    # A gate's reply, "unavailable" or pace's lines are said with allow_interruptions=False.
    # Interrupting one raises, and the message the page already shows as sent was lost.
    gates, session = ScriptedGates(ALLOW), Session()
    session.current_speech = Speaking(session)

    await type_to(Tutor(language="es", gates=gates), session, "¿y 2/3 + 1/3?")

    assert session.order == ["played out", "interrupt", "reply"]
    # Judged and answered once, after the line.
    assert gates.heard_texts == ["¿y 2/3 + 1/3?"]
    assert session.replies_to == ["¿y 2/3 + 1/3?"]
    assert session.interrupts == 1


async def test_a_typed_message_waits_for_each_line_that_cannot_be_cut_and_still_passes_the_gates():
    gates, session = ScriptedGates(Decision(Action.REDIRECT, "redirect")), Session()
    session.current_speech = Speaking(session, then=Speaking(session))

    await type_to(Tutor(language="es", gates=gates), session, "¿lo desenchufo?")

    assert session.order == ["played out", "played out", "interrupt"]
    assert gates.heard_texts == ["¿lo desenchufo?"]
    assert not hasattr(session, "replies_to")
    assert [said[0] for said in session.said] == [reply("redirect", "es")]


@pytest.mark.parametrize("protected", [True, False])
async def test_a_stalled_playout_does_not_swallow_a_typed_turn(protected):
    gates, session = ScriptedGates(ALLOW), Session()
    session.current_speech = Endless(session, allow_interruptions=not protected)
    if not protected:
        session.interrupt = asyncio.Event().wait
    with patch("aule_agent.tutor.UNCUT_WAIT_SECONDS", 0.01):
        await asyncio.wait_for(type_to(Tutor(language="es", gates=gates), session, "visitan"), 1)
    assert gates.heard_texts == ["visitan"]
    assert session.replies_to == ["visitan"]


async def test_a_line_that_may_be_cut_is_cut_at_once_for_a_typed_message():
    gates, session = ScriptedGates(ALLOW), Session()
    speaking = Speaking(session, allow_interruptions=True)
    session.current_speech = speaking

    await type_to(Tutor(language="es", gates=gates), session, "espera")

    assert session.order == ["interrupt", "reply"]
    assert not speaking.finished


async def test_an_empty_typed_message_is_ignored_and_a_long_one_is_cut():
    gates, session = ScriptedGates(ALLOW), Session()
    tutor = Tutor(language="es", gates=gates)

    await type_to(tutor, session, "   ")
    assert gates.heard_texts == []
    assert not hasattr(session, "interrupts")

    await type_to(tutor, session, "a" * 2000)
    assert [len(text) for text in gates.heard_texts] == [MAX_TYPED_CHARS]
    assert [len(text) for text in session.replies_to] == [MAX_TYPED_CHARS]


class ScriptedChecker:
    """Stands in for the platform's exercise checker. A pose it can check
    opens a new exercise, unless it is the one open; an answer that closes
    it leaves none open. ``judged`` may be an error to raise. ``right`` is
    what the platform says of each answer it judges: found right, on an
    exercise whose result the student is told."""

    def __init__(
        self, posed=None, judged=None, *, exercise=None, closes=False, order=None, right=False
    ):
        self.posed, self.judged, self.calls = posed, judged, []
        self.exercise, self.closes = exercise, closes
        self.right = right
        self.order = [] if order is None else order
        # Whether each pose was said to be the student's own problem.
        self.brought = []

    async def pose(self, expression, skill_id, form, *, brought=False):
        self.calls.append(("pose", expression, skill_id, form))
        self.brought.append(brought)
        self.order.append("pose")
        if self.posed is not None and getattr(self.exercise, "expression", None) != expression:
            number = self.exercise.id + 1 if self.exercise is not None else 1
            self.exercise = OpenExercise(number, expression, brought=brought)
        return self.posed

    async def answer(self, said):
        self.calls.append(("answer", said))
        self.order.append("answer")
        if isinstance(self.judged, Exception):
            raise self.judged
        if self.closes:
            self.exercise = None
        return self.judged


def tool(tutor, name):
    return next(tool for tool in tutor.tools if tool.info.name == name)


def test_the_checking_tools_exist_only_with_something_to_check_with():
    plain = Tutor(language="es", gates=ScriptedGates())
    checking = Tutor(language="es", gates=ScriptedGates(), checker=ScriptedChecker())

    # Pronunciation practice, and the end a student asks for: in every session.
    always = ["pose_phrase", "check_phrase", "end_session"]
    assert [tool.info.name for tool in plain.tools] == ["compare_numbers", *always]
    assert "pose_exercise" not in plain.instructions
    assert [tool.info.name for tool in checking.tools] == [
        "compare_numbers",
        "pose_exercise",
        "check_answer",
        *always,
    ]
    assert "pose_exercise" in checking.instructions


async def test_the_model_is_told_what_the_checker_said_and_nothing_else():
    checker = ScriptedChecker(posed="Ask it and wait.", judged="Give one hint about the sign.")
    tutor = Tutor(language="es", gates=ScriptedGates(), checker=checker)

    assert await tool(tutor, "pose_exercise")({"expression": "3/4 + 1/8"}) == "Ask it and wait."
    assert await tool(tutor, "check_answer")({"said": "me da cuatro doceavos"}) == (
        "Give one hint about the sign."
    )
    assert checker.calls == [
        ("pose", "3/4 + 1/8", None, None),
        ("answer", "me da cuatro doceavos"),
    ]


async def test_an_exercise_that_cannot_be_checked_leaves_the_tutor_on_its_own():
    tutor = Tutor(language="en", gates=ScriptedGates(), checker=ScriptedChecker())

    assert await tool(tutor, "pose_exercise")({"expression": "which is bigger?"}) == UNCHECKED
    assert await tool(tutor, "check_answer")({"said": "the red one"}) == UNCHECKED


def nullable(schema):
    """Every place a tool schema declares a value that may be null."""
    if isinstance(schema, dict):
        kind = schema.get("type")
        here = kind == "null" or (isinstance(kind, list) and "null" in kind)
        return here or any(nullable(value) for value in schema.values())
    return isinstance(schema, list) and any(nullable(item) for item in schema)


def test_no_tool_declares_a_nullable_argument_which_the_model_api_refuses_with_an_enum():
    tutor = Tutor(
        language="es", gates=ScriptedGates(), checker=ScriptedChecker(), show=lambda visual: None
    )

    assert len(tutor.tools) == 7
    for each in tutor.tools:
        assert not nullable(each.info.raw_schema), each.info.name


async def test_a_checking_call_without_its_text_is_not_sent_to_the_platform():
    checker = ScriptedChecker(posed="x", judged="y")
    tutor = Tutor(language="es", gates=ScriptedGates(), checker=checker)

    assert await tool(tutor, "pose_exercise")({"skill_id": "a.b"}) == UNCHECKED
    assert await tool(tutor, "check_answer")({"said": 7}) == UNCHECKED
    assert checker.calls == []


async def test_an_answer_checked_in_the_step_that_poses_its_exercise_reaches_the_checker_after():
    posed = asyncio.Event()
    sent = []

    class SlowPlatform(ScriptedChecker):
        async def pose(self, expression, skill_id, form, *, brought=False):
            sent.append("pose")
            await posed.wait()
            sent.append("posed")
            return "Ask it and wait."

        async def answer(self, said):
            sent.append("answer")
            return "Correct."

    tutor = Tutor(language="es", gates=ScriptedGates(), checker=SlowPlatform())

    # As LiveKit runs the calls of one step: each in its own task, in the order written.
    posing = asyncio.create_task(tool(tutor, "pose_exercise")({"expression": "3/4 + 1/8"}))
    checking = asyncio.create_task(tool(tutor, "check_answer")({"said": "7/8"}))
    for _ in range(5):
        await asyncio.sleep(0)
    assert sent == ["pose"]

    posed.set()
    assert await asyncio.gather(posing, checking) == ["Ask it and wait.", "Correct."]
    assert sent == ["pose", "posed", "answer"]


def in_a_room(state, *, student="listening", voice=True):
    """A session whose voice is on, or off as while a teacher leads the class."""
    session = Session()
    session.agent_state, session.user_state = state, student
    session.output = SimpleNamespace(audio=object(), audio_enabled=voice)
    return session


async def left_waiting(tutor, session, text="¿lo desenchufo?"):
    """What is said to a student whose turn the tutor took and got no reply."""
    assert await hear(tutor, session, text)
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await asyncio.gather(*tutor._watches)
    return [line for line, *_ in session.said]


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("state", ["listening", "thinking"])
async def test_who_hears_nothing_after_their_turn_is_asked_to_say_it_again(language, state):
    tutor = Tutor(language=language, gates=ScriptedGates(ALLOW))
    session = in_a_room(state)

    (line,) = await left_waiting(tutor, session)

    assert line == f"{REPLIES['got_stuck'][language]} {REPLIES['say_it_again'][language]}"
    # What was to be said is dropped first: it would come late, over the line.
    assert session.order == ["interrupt"]


async def test_the_question_still_open_is_said_again_in_place_of_a_reply_that_never_came():
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW))
    tutor._open_question = "¿Cuántas quedan?"

    (line,) = await left_waiting(tutor, in_a_room("thinking"))

    assert line == f"{REPLIES['got_stuck']['es']} ¿Cuántas quedan?"


async def test_nothing_is_said_over_who_is_talking_nor_with_the_voice_off():
    for session in (in_a_room("thinking", student="speaking"), in_a_room("thinking", voice=False)):
        tutor = Tutor(language="es", gates=ScriptedGates(ALLOW))
        assert await left_waiting(tutor, session) == []
        assert session.order == []


async def test_a_turn_that_another_one_followed_is_not_gone_back_to():
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW))
    session = in_a_room("thinking")

    assert await hear(tutor, session)
    assert len(await left_waiting(tutor, session, "y otra cosa")) == 1


async def test_who_heard_something_since_their_turn_hears_no_more():
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW))
    session = in_a_room("listening")

    assert await hear(tutor, session)
    # The watch has started, and then a fixed line sounds, with no model in it.
    await asyncio.sleep(0)
    tutor._voiced_at = time.monotonic()
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await asyncio.gather(*tutor._watches)

    assert session.said == []


async def test_an_accepted_turn_without_a_reply_is_reported(caplog):
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW))
    session = in_a_room("listening")

    with caplog.at_level("WARNING", logger="aule.agent.tutor"):
        assert await hear(tutor, session)
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
            await asyncio.gather(*tutor._watches)

    assert [record.message for record in caplog.records] == ["no reply after an accepted turn"]
    assert caplog.records[0].model_answered is False


async def test_an_answered_turn_is_not_reported(caplog):
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW))
    session = Session()
    session.agent_state = "speaking"

    with caplog.at_level("WARNING", logger="aule.agent.tutor"):
        assert await hear(tutor, session)
        tutor._model_done_at = time.monotonic()
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
            await asyncio.gather(*tutor._watches)

    assert caplog.records == []


async def request_for_a_reply(tutor, session=None, *, instructions=None):
    """The request the tutor's next reply is asked with, as it is sent: the
    instructions LiveKit copied for the turn (``instructions``, else those
    the tutor last gave it), as the tutor's node hands them on, with its
    prompt of that moment, laid out by the model's client."""
    asked = []

    async def model(agent, chat_ctx, *_):
        asked.append((REQUEST.get(), chat_ctx))
        yield "Muy bien."

    # As LiveKit asks for a reply: its own instructions message, marked.
    turn = llm.ChatContext.empty()
    update_instructions(turn, instructions=instructions or tutor.instructions, add_if_missing=True)
    mark_instructions_cache_boundary(turn)
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Agent.default, "llm_node", side_effect=model),
    ):
        [chunk async for chunk in tutor.llm_node(turn, [], None)]
    ((prompt, handed),) = asked
    (told,) = [item for item in handed.items if item.type == "message" and item.role == "system"]
    request = {
        "model": "claude-sonnet-5-5",
        "system": [{"type": "text", "text": told.text_content}],
        "messages": [{"role": "user", "content": [{"type": "text", "text": "hola"}]}],
    }
    return layout(request, prompt, system_messages=True)[0]


def model_reads(request):
    """Everything a request tells the model, in the order it reads it."""
    parts = [block["text"] for block in request.get("system", [])]
    for message in request["messages"]:
        content = message["content"]
        parts += [content] if isinstance(content, str) else [b.get("text", "") for b in content]
    return "\n\n".join(parts)


async def test_a_late_plan_joins_the_student_context_and_keeps_the_guidance():
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW),
        context="The student is Liam.",
        persona=persona_from("Aule", "jugueton", None),
    )
    seen: list[str] = []

    async def update(instructions):
        seen.append(instructions)

    with patch.object(Tutor, "update_instructions", side_effect=update):
        await tutor.advise("Slow down.")
        await tutor.plan("Plan: fractions.")

    final = seen[-1]
    assert final.index("The student is Liam.") < final.index("Plan: fractions.")
    assert final.index("Plan: fractions.") < final.index("fun tone.") < final.index("Slow down.")
    # What the model reads, in order: the prefix the prompt cache keeps, then
    # the notes of the moment after the history, the language rule last.
    request = await request_for_a_reply(tutor, instructions=final)
    read = model_reads(request)
    assert read.index("The student is Liam.") < read.index("Plan: fractions.")
    assert read.index("Plan: fractions.") < read.index("fun tone.") < read.index("Slow down.")
    assert read.endswith(response_language("es"))
    # The guidance is a note: the two marked system blocks do not carry it.
    assert ["cache_control" in block for block in request["system"]] == [True, True]
    assert all("Slow down." not in block["text"] for block in request["system"])


@pytest.mark.parametrize(
    "first, second",
    [
        (
            "Imagina dos pizzas cortadas en mitades. ¿Cuántos pedazos hay?",
            "Ahora dime si eso es multiplicar o dividir por un medio.",
        ),
        (
            "Let's use pizza. Say you have two whole pizzas, cut into halves.",
            "Then tell me, is that two times one half, or two divided by one half?",
        ),
    ],
)
async def test_all_instructional_paragraphs_are_judged_and_spoken(first: str, second: str) -> None:
    gates = ScriptedGates(ALLOW)
    metadata = llm.ChatChunk(id="usage")
    chunks = [first + "\n\n", second, metadata]

    released = [chunk async for chunk in checked(stream(*chunks), gates, "es")]

    assert gates.spoken_texts == [first + "\n\n" + second]
    assert released == chunks


@pytest.mark.parametrize("unsafe_first", [True, False])
async def test_any_blocked_paragraph_stops_the_whole_reply(unsafe_first: bool) -> None:
    gates = ScriptedGates(Decision(Action.REDIRECT, "redirect"))
    paragraphs = ["Blocked test content.", "A safe question."]
    if not unsafe_first:
        paragraphs.reverse()
    written = "\n\n".join(paragraphs)

    released = [chunk async for chunk in checked(stream(written), gates, "en")]

    assert gates.spoken_texts == [written]
    assert released == [reply("redirect", "en")]


async def test_tool_step_text_is_not_spoken_even_without_a_filler() -> None:
    gates, call = ScriptedGates(), a_call("compare_numbers")
    released = [
        chunk
        async for chunk in checked(
            stream("I should check the numbers.\n\nLet me check.", call), gates, "en"
        )
    ]
    assert released == [call]
    assert gates.spoken_texts == []


def a_call(name):
    return llm.ChatChunk(
        id=name,
        delta=llm.ChoiceDelta(
            role="assistant",
            tool_calls=[llm.FunctionToolCall(name=name, arguments="{}", call_id=name)],
        ),
    )


@pytest.mark.parametrize("tool", ["check_answer", "pose_exercise", "compare_numbers", "show"])
async def test_a_step_that_calls_a_tool_says_a_fixed_line_and_nothing_of_the_models(tool):
    gates, call = ScriptedGates(), a_call(tool)
    thinking = stream("El plan pide empezar fácil, ", "así que muestro las barras.", call)

    released = [chunk async for chunk in checked(thinking, gates, "es", lambda: "A ver.")]

    assert released == ["A ver.", call]
    # A fixed line is not the model's: there is nothing to judge.
    assert gates.spoken_texts == []


async def test_a_tool_called_without_a_word_still_gets_the_line():
    call = a_call("show")

    released = [
        chunk async for chunk in checked(stream(call), ScriptedGates(), "es", lambda: "A ver.")
    ]

    assert released == ["A ver.", call]


async def test_a_declined_step_is_the_line_alone_its_words_unjudged_and_its_call_never_run():
    gates, tutor = ScriptedGates(ALLOW), Tutor(language="es", gates=ScriptedGates())
    start = ToolStart(lambda *_: None)
    start.decline("general_harms")
    unanswered = partial(tutor._unanswered, start)

    released = [
        c
        async for c in checked(
            stream("Eso no ", a_call("show")), gates, "es", lambda: "A ver.", unanswered=unanswered
        )
    ]

    assert released == [REPLIES["declined"]["es"]] and gates.spoken_texts == []


async def test_a_step_that_was_not_declined_goes_on_as_before():
    gates, tutor = ScriptedGates(ALLOW), Tutor(language="es", gates=ScriptedGates())
    unanswered = partial(tutor._unanswered, ToolStart(lambda *_: None))
    call = a_call("show")

    reply = [c async for c in checked(stream("Muy bien."), gates, "es", unanswered=unanswered)]
    work = [c async for c in checked(stream(call), gates, "es", unanswered=unanswered)]

    assert reply == ["Muy bien."] and work == [call]


async def test_the_step_that_calls_nothing_is_the_reply_and_is_judged():
    gates = ScriptedGates(ALLOW)

    released = [
        c async for c in checked(stream("Muy bien, ", "sigamos."), gates, "es", lambda: "x")
    ]

    assert released == ["Muy bien, ", "sigamos."] and gates.spoken_texts == ["Muy bien, sigamos."]


async def test_one_line_per_turn_of_the_student_however_many_tools_the_turn_takes():
    gates, session = ScriptedGates(ALLOW, ALLOW), Session()
    tutor = Tutor(language="es", gates=gates)
    check, pose, show = a_call("check_answer"), a_call("pose_exercise"), a_call("show")

    async def steps(*calls):
        return [
            chunk
            for call in calls
            async for chunk in checked(stream("pienso", call), gates, "es", tutor._meanwhile)
        ]

    await hear(tutor, session, "creo que es dos")
    first = await steps(check, pose, show)
    await hear(tutor, session, "no sé")
    second = await steps(check)

    # The first tool of a turn gets the line; the ones after it work in silence.
    assert first == [REPLIES[MEANWHILE[0]]["es"], check, pose, show]
    assert second == [REPLIES[MEANWHILE[1]]["es"], check]


def test_the_lines_said_while_a_tool_works_are_short_in_both_languages():
    assert set(MEANWHILE) <= set(REPLIES)
    assert all(len(REPLIES[key][language]) <= 14 for key in MEANWHILE for language in ("es", "en"))


async def enter(tutor, session):
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()


async def test_the_session_opens_with_a_written_greeting_and_no_model():
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), student_name="Liam", session_number=0)
    session = Session()

    await enter(tutor, session)

    assert session.said == [
        (
            "¡Hola, Liam! Mi nombre es Aule. Soy tu tutor de inteligencia artificial. "
            "Tu familia recibe un resumen de lo que hacemos. Cuéntame, ¿cómo te fue hoy?",
            True,
            True,
        )
    ]
    assert not hasattr(session, "replies_to")


async def test_a_session_over_an_exam_opens_with_its_question_on_the_board():
    drawing = {"kind": "exercise", "lines": ["¿Cuánto es 2 por 3?"]}
    shown = []

    async def show(visual):
        shown.append(visual)
        return "Shown."

    for answered, asks in ((True, "¿Cómo la pensaste?"), (False, "¿Por dónde empezarías?")):
        tutor = Tutor(
            language="es",
            gates=ScriptedGates(ALLOW),
            student_name="Liam",
            session_number=2,
            show=show,
            reviewed=Reviewed(show=drawing, answered=answered),
        )
        session = Session()

        await enter(tutor, session)

        [(said, *_)] = session.said
        assert said == (
            "¡Hola, Liam! Mi nombre es Aule. Soy tu tutor de inteligencia artificial. "
            f"Mira esta pregunta de tu examen. {asks}"
        )
        assert not hasattr(session, "replies_to")
    assert shown == [drawing, drawing]


async def test_a_hold_not_heard_is_answered_and_told_how_when_it_happens_again():
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW)), Session()
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        for heard in (False, False, True, False):
            if not tutor.hold_ended(heard=heard) and not heard:
                tutor.not_heard()
            await asyncio.sleep(0.01)

    first, again = reply("not_heard", "es"), reply("not_heard_again", "es")
    assert [text for text, *_ in session.said] == [first, again, first]
    # Out of the conversation: the question before it is still the one asked.
    assert not any(kept for _, kept, *_ in session.said)


async def test_a_name_the_gate_stops_is_left_out_of_the_greeting():
    stopped = ScriptedGates(Decision(Action.REDIRECT, "redirect"))
    tutor = Tutor(language="en", gates=stopped, student_name="x", session_number=1)
    session = Session()

    await enter(tutor, session)

    assert session.said == [
        (
            "Hi! My name is Aule. I'm your artificial intelligence tutor. "
            "What was the best part of your day?",
            True,
            True,
        )
    ]


async def test_a_name_the_gate_stops_is_taken_from_the_models_instructions_too():
    stopped = ScriptedGates(Decision(Action.REDIRECT, "redirect"))
    context = "The student's name is Nombremalo. They are about 9 years old."
    tutor = Tutor(language="es", gates=stopped, student_name="Nombremalo", context=context)

    await enter(tutor, Session())

    assert "Nombremalo" not in tutor.instructions
    assert "Do not call the student by name." in tutor.instructions
    assert "They are about 9 years old." in tutor.instructions


def test_greetings_are_taken_in_turn_carry_the_tutors_name_and_exist_in_every_language():
    for language in ("es", "en"):
        said = [
            greeting(language, "Luna", "Liam", number)
            for number in range(1, len(GREETINGS[language]) + 1)
        ]
        assert len(set(said)) == len(GREETINGS[language])
        introduction = (
            "¡Hola, Liam! Mi nombre es Luna." if language == "es" else "Hi, Liam! My name is Luna."
        )
        for text in [
            *said,
            greeting(language, "Luna", "Liam", 0),
            greeting(language, "Luna", "Liam", 0, session_zero=True),
        ]:
            assert text.startswith(introduction)
            assert "{" not in text
        assert greeting(language, "Luna", None, 1) != said[0]
        assert greeting(language, "Luna", "Liam", len(said) + 1) == said[0]
        assert greeting(language, "Luna") in [
            greeting(language, "Luna", None, number) for number in range(1, len(said) + 1)
        ]
    assert len(GREETINGS["es"]) == len(GREETINGS["en"]) >= 10


def test_the_first_session_says_the_tutor_is_an_ai_and_the_family_gets_a_summary():
    first = {language: greeting(language, "Luna", "Liam", 0) for language in ("es", "en")}
    assert "Soy tu tutor de inteligencia artificial" in first["es"]
    assert "Tu familia recibe un resumen" in first["es"]
    assert "your artificial intelligence tutor" in first["en"]
    assert "Your family gets a summary" in first["en"]
    assert all("Luna" in text and "Liam" in text and "{" not in text for text in first.values())
    # Only the first: later sessions open with the usual greetings.
    assert greeting("es", "Luna", "Liam", 1) != first["es"]


async def test_a_session_zero_opens_asking_what_they_like():
    # AUL-11: nobody chose an activity, so the tutor asks the first question.
    for language, likes in (("es", "¿Qué te gusta hacer?"), ("en", "What do you like doing?")):
        tutor = Tutor(
            language=language,
            gates=ScriptedGates(ALLOW),
            student_name="Liam",
            session_number=0,
            session_zero=True,
        )
        session = Session()

        await enter(tutor, session)

        [(said, *_)] = session.said
        assert said == greeting(language, "Aule", "Liam", 0, session_zero=True)
        assert said.endswith(likes)
        # Like every first session: an AI, and the family gets a summary.
        assert said.startswith(greeting(language, "Aule", "Liam", 0).rsplit(". ", 1)[0])
        assert not hasattr(session, "replies_to")


# Regression: #577, a first session's greeting ran past sixty words. Heard, not
# read: every greeting fits in about twenty-five words, and the first one still
# says the tutor is an AI and that the family gets a summary.
def test_every_greeting_is_short_enough_to_be_heard():
    for language in ("es", "en"):
        said = [
            greeting(language, "Aule", "Liam", 0, session_zero=True),
            *(greeting(language, "Aule", "Liam", number) for number in range(11)),
        ]
        assert max(len(text.split()) for text in said) <= 26, language


async def test_a_name_the_gate_stops_is_left_out_of_a_session_zeros_greeting_too():
    stopped = ScriptedGates(Decision(Action.REDIRECT, "redirect"))
    tutor = Tutor(
        language="es", gates=stopped, student_name="x", session_number=0, session_zero=True
    )
    session = Session()

    await enter(tutor, session)

    assert session.said[0][0] == greeting("es", "Aule", None, 0, session_zero=True)
    assert session.said[0][0].startswith("¡Hola! Mi nombre es Aule.")


def test_every_session_opens_saying_the_tutor_is_an_ai():
    # EdSAFE's S.A.F.E. by Design: at the start of every session, not only the first.
    words = {"es": "inteligencia artificial", "en": "artificial intelligence"}
    for language, said in words.items():
        for number in range(1, 2 * len(GREETINGS[language]) + 1):
            assert said in greeting(language, "Luna", "Liam", number), (language, number)
        assert said in greeting(language, "Luna")


class ScriptedEngine:
    """Stands in for the session engine: what it opens with and what it waits
    for then, its answers to what is said, and its answer to every photo of
    the homework it is told about (None: it could not be told)."""

    def __init__(self, opening=(), *replies, awaits=None, photo=None, greets=False):
        self._opening = Reply(lines=tuple(opening), awaits=awaits, greets=greets)
        self.replies, self.photo = list(replies), photo
        # What it heard, in order: the student's words, and each photo's reading.
        self.heard = []

    def opening(self):
        return self._opening

    async def said(self, text, *, unheard=False, early=False):
        self.heard.append(text)
        return self.replies.pop(0) if self.replies else None

    async def homework(self, report):
        self.heard.append(report)
        return self.photo


async def scripted_turn(tutor, session, text="tres cuartos"):
    """One turn with the engine. True when the model is left to answer."""
    updates = {"instructions": [], "context": []}

    async def instructions(value):
        updates["instructions"].append(value)

    async def context(value):
        updates["context"].append(value)

    message = llm.ChatMessage(role="user", content=[text])
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Tutor, "update_instructions", side_effect=instructions),
        patch.object(Tutor, "update_chat_ctx", side_effect=context),
    ):
        try:
            await tutor.on_user_turn_completed(llm.ChatContext.empty(), message)
        except StopResponse:
            return False, updates
    return True, updates


async def test_a_practice_opens_saying_the_tutor_is_an_ai_and_asks_only_its_offer():
    summary = {"es": " Tu familia recibe un resumen", "en": " Your family gets a summary"}
    for language, number, zero in (("es", 4, False), ("es", 0, False), ("en", 0, True)):
        offer = Line("¿Hacemos tres ejercicios?")
        tutor = Tutor(
            language=language,
            gates=ScriptedGates(ALLOW),
            engine=ScriptedEngine([offer], greets=True),
            student_name="Liam",
            session_number=number,
            session_zero=zero,
        )
        session = Session()

        await enter(tutor, session)

        hello, asked = (text for text, *_ in session.said)
        usual = greeting(language, "Aule", "Liam", 4).rsplit(". ", 1)[0]
        assert hello.startswith(usual) and "?" not in hello
        assert (summary[language] in hello) is (number == 0)
        assert asked == offer.say
        # No question about their day waits for an answer.
        assert not tutor._asked_their_day


async def test_a_name_the_gate_stops_is_left_out_before_a_practice_too():
    engine = ScriptedEngine([Line("¿Empezamos?")], greets=True)
    stopped = ScriptedGates(Decision(Action.REDIRECT, "redirect"))
    context = "The student's name is Nombremalo."
    tutor = Tutor(
        language="es", gates=stopped, engine=engine, student_name="Nombremalo", context=context
    )
    session = Session()

    await enter(tutor, session)

    assert [text for text, *_ in session.said] == [
        "¡Hola! Mi nombre es Aule. Soy tu tutor de inteligencia artificial.",
        "¿Empezamos?",
    ]
    assert "Nombremalo" not in tutor.instructions


async def test_the_session_opens_with_the_engines_words_and_no_model():
    shown = []

    async def show(visual):
        shown.append(visual)

    drawing = {"kind": "dot_array", "rows": 2, "columns": 3}
    engine = ScriptedEngine([Line("¡Hola, Liam!"), Line("Mira el círculo.", show=drawing)])
    tutor, session = (
        Tutor(language="es", gates=ScriptedGates(), engine=engine, show=show),
        Session(),
    )

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()

    assert session.said == [("¡Hola, Liam!", True, True), ("Mira el círculo.", True, True)]
    assert shown == [drawing]
    assert not hasattr(session, "replies_to")


async def test_a_hint_from_the_engine_is_said_as_written_and_the_model_is_not_called():
    hint = Reply(lines=(Line("¿Un medio y un tercio son pedazos del mismo tamaño?"),))
    engine = ScriptedEngine([Line("hola")], hint)
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW), engine=engine), Session()

    to_the_model, updates = await scripted_turn(tutor, session, "cinco sextos")

    assert not to_the_model
    assert engine.heard == ["cinco sextos"]
    assert session.said == [("¿Un medio y un tercio son pedazos del mismo tamaño?", True, True)]
    # What the student said stays in the conversation.
    assert updates["context"][0].items[-1].text_content == "cinco sextos"


async def test_when_the_student_leaves_the_script_the_model_answers_within_the_rules():
    engine = ScriptedEngine(
        [Line("hola")], Reply(converse="No hints: this is a measurement."), None
    )
    tutor, session = (
        Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW, ALLOW, ALLOW), engine=engine),
        Session(),
    )

    asked, first = await scripted_turn(tutor, session, "¿qué es un denominador?")
    # The reply to this very turn is asked within the rules the engine just set,
    # though LiveKit copied the turn's instructions before they were set.
    first_reply = await request_for_a_reply(tutor, session)
    off_script, second = await scripted_turn(tutor, session, "tengo hambre")
    second_reply = await request_for_a_reply(tutor, session)

    assert asked and off_script and session.said == []
    assert "No hints: this is a measurement." in first["instructions"][-1]
    assert first["instructions"][-1].endswith(response_language("es"))
    assert "No hints: this is a measurement." in model_reads(first_reply)
    assert model_reads(first_reply).endswith(response_language("es"))
    # The rules of one moment do not outlive it.
    assert "No hints" not in second["instructions"][-1]
    assert "No hints" not in model_reads(second_reply)
    # The prefix the prompt cache keeps is the same with them and without.
    assert all("No hints" not in block["text"] for block in first_reply["system"])
    assert first_reply["system"] == second_reply["system"]


async def test_lines_that_may_repeat_the_student_are_judged_together_before_any_is_said():
    lines = (
        Line("Dijiste cinco sextos.", echoes=True),
        Line("Mira el círculo. ¿Qué fracción está pintada?"),
        Line("Me contaste que sumaste los de arriba.", echoes=True),
    )
    engine = ScriptedEngine([Line("hola")], Reply(lines=lines), Reply(lines=lines))
    gates = ScriptedGates(ALLOW, ALLOW, ALLOW, Decision(Action.REDIRECT, "redirect"))
    tutor, session = Tutor(language="es", gates=gates, engine=engine), Session()

    await scripted_turn(tutor, session)
    await scripted_turn(tutor, session)

    # One judgement per answer, over the lines that echo and nothing else.
    assert (
        gates.spoken_texts == ["Dijiste cinco sextos. Me contaste que sumaste los de arriba."] * 2
    )
    assert [text for text, _, _ in session.said] == [
        *[line.say for line in lines],
        # Refused: the fixed line stands in for them and the engine's own is still said.
        REPLIES["redirect"]["es"],
        "Mira el círculo. ¿Qué fracción está pintada?",
    ]


async def test_the_engines_own_lines_are_not_sent_to_be_judged():
    engine = ScriptedEngine([Line("hola")], Reply(lines=(Line("Pregunta 1 de 5."),)))
    gates = ScriptedGates(ALLOW)
    tutor, session = Tutor(language="es", gates=gates, engine=engine), Session()

    await scripted_turn(tutor, session)

    assert gates.spoken_texts == [] and session.said == [("Pregunta 1 de 5.", True, True)]


async def test_when_the_engine_closes_the_session_it_ends_after_its_last_lines():
    engine = ScriptedEngine([Line("hola")], Reply(lines=(Line("Hasta la próxima."),), closed=True))
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW), engine=engine), Session()
    session.shutdown = lambda: session.said.append("closed")

    to_the_model, _ = await scripted_turn(tutor, session)

    assert not to_the_model
    assert session.said == [("Hasta la próxima.", True, True), "closed"]


async def test_lines_for_an_answer_typed_on_the_page_stop_the_tutor_and_are_said():
    tutor, session = Tutor(language="es", gates=ScriptedGates(), engine=ScriptedEngine()), Session()

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.scripted_lines(Reply(lines=(Line("¡Correcto!"), Line("Pregunta 2 de 5."))))

    assert session.interrupts == 1
    assert [text for text, _, _ in session.said] == ["¡Correcto!", "Pregunta 2 de 5."]


async def test_an_answer_written_on_the_page_cuts_the_lines_still_to_come_of_the_last_one():
    shown = []

    async def show(visual):
        shown.append(visual)

    circle = {"kind": "fraction_circle", "fractions": [{"numerator": 3, "denominator": 8}]}
    question_1 = (
        Line("Aquí no hay pistas."),
        Line("Pregunta 1 de 5."),
        Line("Mira el círculo.", show=circle),
    )
    question_2 = Reply(lines=(Line("¡Gracias! Lo anoto."), Line("Pregunta 2 de 5.")))
    tutor = Tutor(language="es", gates=ScriptedGates(), engine=ScriptedEngine(), show=show)
    session, speaking = Session(), asyncio.Event()

    def say(text, *, add_to_chat_ctx, allow_interruptions):
        session.said.append((text, add_to_chat_ctx, allow_interruptions))

        async def played():
            # The first line is still being said when the page's answer arrives.
            if text == "Aquí no hay pistas.":
                speaking.set()
                await asyncio.sleep(0.05)
            return SimpleNamespace(interrupted=False)

        return played()

    session.say = say
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        first = asyncio.create_task(tutor._say(question_1))
        await speaking.wait()
        await tutor.scripted_lines(question_2)
        await first

    assert [text for text, _, _ in session.said] == [
        "Aquí no hay pistas.",
        "¡Gracias! Lo anoto.",
        "Pregunta 2 de 5.",
    ]
    # The circle of question 1 is not drawn next to the card of question 2.
    assert shown == []


async def test_a_turn_the_gates_stop_never_reaches_the_engine():
    engine = ScriptedEngine([Line("hola")], Reply(lines=(Line("x"),)))
    tutor, session = Tutor(language="es", gates=ScriptedGates(HAZARD), engine=engine), Session()

    to_the_model, _ = await scripted_turn(tutor, session)

    assert not to_the_model and engine.heard == []


async def test_a_turn_the_engine_answers_or_a_gate_stops_still_says_the_student_is_there():
    # Neither joins the conversation as an added message, where the pace hears of
    # the others: counted as silence, they closed a session on a student who was
    # talking (2026-11-27).
    engine = ScriptedEngine([Line("hola")], Reply(lines=(Line("¿Y por qué?"),)))
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW), engine=engine), Session()
    there = []
    tutor.on_heard = lambda: there.append("answered by the engine")

    to_the_model, _ = await scripted_turn(tutor, session, "cinco sextos")

    assert not to_the_model and engine.heard == ["cinco sextos"]
    assert there == ["answered by the engine"]

    stopped = ScriptedEngine([Line("hola")], Reply(lines=(Line("x"),)))
    tutor, session = Tutor(language="es", gates=ScriptedGates(HAZARD), engine=stopped), Session()
    tutor.on_heard = lambda: there.append("stopped by a gate")

    to_the_model, _ = await scripted_turn(tutor, session)

    assert not to_the_model and stopped.heard == []
    assert there == ["answered by the engine", "stopped by a gate"]


async def test_a_typed_message_says_the_student_is_there_and_an_empty_one_does_not():
    tutor, session = Tutor(language="es", gates=ScriptedGates(HAZARD)), Session()
    there = []
    tutor.on_heard = lambda: there.append("typed")

    await type_to(tutor, session, "   ")
    assert there == []
    await type_to(tutor, session, "no entiendo la pregunta")
    assert there == ["typed"]


async def test_without_an_engine_the_turn_is_the_models_as_before():
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW)), Session()

    to_the_model, updates = await scripted_turn(tutor, session)

    assert to_the_model and updates == {"instructions": [], "context": []}


def conversation(*turns):
    chat = llm.ChatContext.empty()
    for role, text in turns:
        chat.add_message(role=role, content=text)
    return chat


@pytest.mark.parametrize(
    "turns",
    [
        [("assistant", "¿Cuánto te salió?"), ("user", "Mira, aquí está mi cuaderno.")],
        [("assistant", "Muéstrame cómo lo hiciste."), ("user", "Ya.")],
        [("assistant", "Acércalo un poco a la cámara."), ("user", "¿Así?")],
        [("assistant", "How did it go?"), ("user", "Look, I wrote it here.")],
        [("user", "Te muestro mi tarea.")],
        [("assistant", "Let me see."), ("user", "Look at my work.")],
        [("user", "Does this look like a hexagon?")],
        # The line said while a tool works is passed over: the tutor's line before it asked.
        [("assistant", "Show me how you did it."), ("user", "Here."), ("assistant", "Let me see.")],
    ],
)
def test_the_camera_is_looked_at_when_work_is_shown_or_asked_for(turns):
    assert shows_something(conversation(*turns))


@pytest.mark.parametrize(
    "turns",
    [
        [("assistant", "¿Cómo te fue hoy?"), ("user", "Bien, jugué fútbol.")],
        [("assistant", "¿Cuántas canicas sombreadas hay?"), ("user", "Creo que tres.")],
        [("user", "Mira mi cuaderno."), ("assistant", "Muy bien."), ("user", "¿Y ahora?")],
        # A tutor names the homework and says "look at the screen" all the
        # time: neither is asking to see the student's work.
        [("assistant", "¡Hola! ¿Qué tarea traes hoy?"), ("user", "Dibújame un hexágono.")],
        [("assistant", "Mira la pantalla: ¿cuántos lados tiene?"), ("user", "Seis.")],
        [("assistant", "Look at the picture on the screen."), ("user", "It has six sides.")],
        # Naming the homework is not showing it.
        [("user", "Tengo tarea de fracciones en mi cuaderno.")],
        [("user", "Enséñame a sumar fracciones.")],
        # Regression: AUL-52, the line said while a tool works ("Let me see.") read
        # as asking to see the work, and asking what a fraction looks like as
        # showing it: both turned off every check of the reply against the board.
        [("user", "Okay. Is two fourths the same amount? Show me."), ("assistant", "Let me see.")],
        [("assistant", "Here are three fifths."), ("user", "And what does one fifth look like?")],
        # Nor is an answer that says what the drawing looks like.
        [("assistant", "What fraction is shaded?"), ("user", "That looks like one half.")],
        [("assistant", "What fraction is shaded?"), ("user", "This looks like three fourths.")],
        [("user", "I think that looks like a half.")],
        [],
    ],
)
def test_the_camera_is_left_alone_in_ordinary_talk(turns):
    assert not shows_something(conversation(*turns))


class Lens:
    """A camera that has, or has not, something new to show."""

    def __init__(self, fresh=None, latest=None):
        self._fresh, self._latest = fresh, latest
        self.waited = []

    async def fresh(self, timeout):
        self.waited.append(timeout)
        return self._fresh

    def latest(self):
        return self._latest


async def test_the_button_that_shows_work_gets_a_look_and_an_answer_at_once():
    lens, session = Lens(fresh="the page of the notebook", latest="a moment later"), Session()
    tutor = Tutor(language="es", gates=ScriptedGates(), camera=lens)

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        assert await tutor.show_work() is True
    assert lens.waited == [FRESH_FRAME_SECONDS]

    # Whatever the tutor was saying stops, and the student's turn is the button's.
    assert session.interrupts == 1
    assert session.replies_to == ["Mira mi trabajo."]
    # The image is the one taken at the press, once.
    turn = conversation(("user", "Mira mi trabajo."))
    assert tutor._frame_for(turn) == "the page of the notebook"
    assert tutor._frame_for(conversation(("user", "¿Está bien?"))) is None


async def test_work_shown_while_a_line_that_cannot_be_cut_is_said_waits_for_it_to_end():
    lens, session = Lens(fresh="the page of the notebook"), Session()
    session.current_speech = Speaking(session)
    tutor = Tutor(language="es", gates=ScriptedGates(), camera=lens)

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        assert await tutor.show_work() is True

    assert session.order == ["played out", "interrupt", "reply"]
    assert session.replies_to == ["Mira mi trabajo."]


async def test_work_shown_during_a_long_line_that_cannot_be_cut_is_answered_in_time_after_it():
    # The page stops waiting for the button's answer after a while. A line that cannot be cut
    # and lasts longer than the tutor waits is not cut: the reply is queued behind it.
    lens, session = Lens(fresh="the page of the notebook"), Session()
    session.current_speech = Endless(session)
    tutor = Tutor(language="es", gates=ScriptedGates(), camera=lens)

    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch("aule_agent.tutor.UNCUT_WAIT_SECONDS", 0.01),
    ):
        assert await asyncio.wait_for(tutor.show_work(), 1) is True

    assert session.order == ["reply"]
    assert session.replies_to == ["Mira mi trabajo."]


def test_the_button_waits_for_the_camera_and_such_lines_for_less_than_the_page_waits_for_it():
    # livekit-client's performRpc gives up after 15 s and keeps 7 s of them for the transport.
    assert FRESH_FRAME_SECONDS + UNCUT_WAIT_SECONDS < 15 - 7


async def test_a_camera_with_nothing_to_show_gets_no_answer():
    session = Session()
    tutor = Tutor(language="es", gates=ScriptedGates(), camera=Lens(fresh=None))

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        assert await tutor.show_work() is False
        assert await Tutor(language="es", gates=ScriptedGates()).show_work() is False

    assert not hasattr(session, "replies_to") and not hasattr(session, "interrupts")


class Page:
    """A photo of the homework, as the camera hands it over."""


class Photos:
    """A camera that hands each photo over once and keeps none."""

    def __init__(self, *photos):
        self._photos = list(photos)
        self.waited = []

    async def fresh(self, timeout):
        self.waited.append(timeout)
        return self._photos.pop(0) if self._photos else None

    def latest(self):
        return None


READ = Reading("read", 3, 0.82)


class PhotoReader:
    """Stands in for the reader of a photo of the homework: it reads, once
    let go, and keeps no photo."""

    def __init__(self, reading=READ, *, held=False):
        self.reading = reading
        self.seen = []
        self.release = asyncio.Event()
        if not held:
            self.release.set()

    async def read(self, frame):
        self.seen.append(weakref.ref(frame))
        await self.release.wait()
        return self.reading


ASKS = Line("Ahora quiero ver tu tarea. Muéstramela a la cámara.")
THANKS = Reply(lines=(Line("¡Gracias! Ya vi tu tarea: es de las sumas y restas."),))


def homework_tutor(engine, reader, *photos, gates=None):
    tutor = Tutor(
        language="es",
        gates=gates or ScriptedGates(),
        camera=Photos(*photos),
        engine=engine,
        reader=reader,
    )
    return tutor, Session()


async def until(condition):
    for _ in range(200):
        if condition():
            return
        await asyncio.sleep(0.005)
    raise AssertionError("never happened")


async def background(tutor):
    """Until what the tutor does in the background is over."""
    while tutor._watches:
        await asyncio.gather(*list(tutor._watches))
        # A task leaves the set in its done callback, on the loop's next turn.
        # Gathering tasks that are all over does not wait for one, so without
        # this the loop would spin on a task that ended a moment ago.
        await asyncio.sleep(0)


def texts(session):
    return [said[0] if isinstance(said, tuple) else said for said in session.said]


async def test_a_photo_the_engine_waits_for_is_read_for_it_and_the_button_answered_at_once():
    engine = ScriptedEngine([ASKS], awaits="homework_photo", photo=THANKS)
    reader, page = PhotoReader(held=True), Page()
    tutor, session = homework_tutor(engine, reader, page)

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
        # Answered while the photo is still being read: the page waits for it.
        assert await asyncio.wait_for(tutor.show_work(), 1) is True
        await until(lambda: reader.seen)
        assert reader.seen[0]() is page
        assert texts(session) == [ASKS.say, "Veamos."] and engine.heard == []
        reader.release.set()
        await background(tutor)

    # The engine heard what the photo showed and its lines are said after «Veamos.».
    assert engine.heard == [READ]
    assert texts(session) == [ASKS.say, "Veamos.", THANKS.lines[0].say]
    assert session.said[1] == ("Veamos.", True, True)
    # Whatever was being said stopped; the tutor's model was never asked and
    # has no photo to look at.
    assert session.interrupts == 1
    assert not hasattr(session, "replies_to")
    assert tutor._frame_for(conversation(("user", "Mira mi trabajo."))) is None


async def test_nothing_keeps_the_photo_once_it_was_read():
    page = Page()
    kept = weakref.ref(page)
    alive_when_told = []

    class Engine(ScriptedEngine):
        async def homework(self, report):
            gc.collect()
            alive_when_told.append(kept() is not None)
            return await super().homework(report)

    engine = Engine([ASKS], awaits="homework_photo", photo=THANKS)
    tutor, session = homework_tutor(engine, PhotoReader(), page)
    del page

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
        assert await tutor.show_work() is True
        await background(tutor)

    assert alive_when_told == [False]


async def test_a_photo_the_platform_does_not_take_gets_the_fixed_line_and_can_be_shown_again():
    engine = ScriptedEngine([ASKS], awaits="homework_photo", photo=None)
    reader = PhotoReader()
    tutor, session = homework_tutor(engine, reader, Page(), Page())

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
        for _ in range(2):
            assert await tutor.show_work() is True
            await background(tutor)

    unreachable = REPLIES["homework_unreachable"]["es"]
    assert unreachable == "No pude mirar tu tarea. ¿Me la muestras otra vez?"
    assert texts(session) == [ASKS.say, "Veamos.", unreachable, "Veamos.", unreachable]
    assert engine.heard == [READ] * 2 and len(reader.seen) == 2
    assert not hasattr(session, "replies_to")


async def test_what_the_student_says_while_a_photo_is_read_reaches_the_engine_after_it():
    heard = Reply(lines=(Line("Te escucho."),))
    engine = ScriptedEngine([ASKS], heard, awaits="homework_photo", photo=THANKS)
    reader = PhotoReader(held=True)
    tutor, session = homework_tutor(engine, reader, Page(), gates=ScriptedGates(ALLOW))

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
        await tutor.show_work()
        await until(lambda: reader.seen)
        turn = asyncio.create_task(scripted_turn(tutor, session, "ya está, mírala"))
        await asyncio.sleep(0.05)
        # The words wait for the photo to reach the engine.
        assert engine.heard == []
        reader.release.set()
        to_the_model, _ = await turn
        await background(tutor)

    assert not to_the_model
    assert engine.heard == [READ, "ya está, mírala"]


async def test_what_the_student_says_waits_for_a_photo_being_read_a_while_only(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.HOMEWORK_WAIT_SECONDS", 0.05)
    heard = Reply(lines=(Line("Te escucho."),))
    engine = ScriptedEngine([ASKS], heard, awaits="homework_photo", photo=THANKS)
    reader = PhotoReader(held=True)
    tutor, session = homework_tutor(engine, reader, Page(), gates=ScriptedGates(ALLOW))

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
        await tutor.show_work()
        await until(lambda: reader.seen)
        await asyncio.wait_for(scripted_turn(tutor, session, "ya está"), 1)
        assert engine.heard == ["ya está"]
        reader.release.set()
        await background(tutor)

    assert engine.heard == ["ya está", READ]


def test_the_wait_for_a_photo_covers_its_read_and_its_report():
    assert HOMEWORK_WAIT_SECONDS == READ_SECONDS + HOMEWORK_TIMEOUT_SECONDS == 11


async def test_a_press_while_a_photo_is_read_is_answered_and_changes_nothing():
    engine = ScriptedEngine([ASKS], awaits="homework_photo", photo=THANKS)
    reader = PhotoReader(held=True)
    tutor, session = homework_tutor(engine, reader, Page(), Page())

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
        await tutor.show_work()
        await until(lambda: reader.seen)
        assert await asyncio.wait_for(tutor.show_work(), 1) is True
        reader.release.set()
        await background(tutor)

    assert len(reader.seen) == 1 and tutor._camera.waited == [FRESH_FRAME_SECONDS]
    assert texts(session) == [ASKS.say, "Veamos.", THANKS.lines[0].say]
    assert session.interrupts == 1


@pytest.mark.parametrize(
    ("awaits", "with_reader"), [(None, True), ("homework", True), ("homework_photo", False)]
)
async def test_unless_the_engine_waits_for_a_photo_the_button_is_the_models_as_before(
    awaits, with_reader
):
    reader = PhotoReader()
    engine = ScriptedEngine([ASKS], awaits=awaits, photo=THANKS)
    tutor, session = homework_tutor(engine, reader if with_reader else None, Page())

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
        assert await tutor.show_work() is True
        await background(tutor)

    assert session.replies_to == ["Mira mi trabajo."]
    assert reader.seen == [] and engine.heard == []
    assert isinstance(tutor._frame_for(conversation(("user", "Mira mi trabajo."))), Page)


async def test_what_the_engine_waits_for_is_what_its_last_answer_said():
    engine = ScriptedEngine(
        [ASKS],
        Reply(lines=(Line("¡No pasa nada!"),)),
        Reply(lines=(Line("Uy, no la pude ver bien."),), awaits="homework_photo"),
        None,
        awaits="homework_photo",
        photo=Reply(lines=(Line("Mmm, no veo una tarea."),), awaits="homework_photo"),
    )
    tutor, session = homework_tutor(
        engine, PhotoReader(), Page(), gates=ScriptedGates(*[ALLOW] * 3)
    )
    seen = []

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
        seen.append(tutor._awaits)
        await tutor.show_work()
        await background(tutor)
        seen.append(tutor._awaits)
        for words in ("no tengo", "otra vez", "¿y ahora?"):
            await scripted_turn(tutor, session, words)
            seen.append(tutor._awaits)
        await tutor.scripted_lines(Reply(lines=(Line("¡Correcto!"),), awaits="homework_photo"))
        seen.append(tutor._awaits)

    # The opening, the photo's answer, three answers (the last, none: the
    # engine could not be asked) and lines written for an answer typed on the page.
    assert seen == [
        "homework_photo",
        "homework_photo",
        None,
        "homework_photo",
        None,
        "homework_photo",
    ]


async def test_an_engine_that_closes_the_session_after_a_photo_closes_it_after_its_lines():
    goodbye = Reply(lines=(Line("Hasta la próxima."),), closed=True)
    engine = ScriptedEngine([ASKS], awaits="homework_photo", photo=goodbye)
    tutor, session = homework_tutor(engine, PhotoReader(), Page())
    session.shutdown = lambda: session.said.append("closed")

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
        await tutor.show_work()
        await background(tutor)

    assert texts(session) == [ASKS.say, "Veamos.", "Hasta la próxima.", "closed"]


async def test_a_drawing_is_never_left_without_a_word():
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW))
    tutor._drew = True

    async def nothing(*_):
        return
        yield

    with patch.object(Agent.default, "llm_node", side_effect=lambda *a: nothing()):
        said = [chunk async for chunk in tutor.llm_node(llm.ChatContext.empty(), [], None)]

    assert said == [REPLIES["look_at_screen"]["es"]]


async def test_an_empty_step_with_no_drawing_is_a_fixed_line():
    # Silence would leave the child waiting: the line takes the work back up.
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW))

    async def nothing(*_):
        return
        yield

    with patch.object(Agent.default, "llm_node", side_effect=lambda *a: nothing()):
        said = [chunk async for chunk in tutor.llm_node(llm.ChatContext.empty(), [], None)]

    assert said == [REPLIES["declined"]["es"]]


async def test_a_drill_measures_the_spoken_try_and_draws_its_tune():
    import numpy as np

    shown = []

    async def screen(visual):
        shown.append(visual)

    tutor = Tutor(language="es", gates=ScriptedGates(), show=screen)
    assert "check_phrase" in await tool(tutor, "pose_phrase")({"sentence": "Is it raining?"})
    # The student's try, as speech to text receives it: a voice going up.
    rate = 16_000
    hz = np.linspace(200, 320, rate)
    tone = sum(np.sin(k * 2 * np.pi * np.cumsum(hz) / rate) / k for k in range(1, 5))
    samples = (0.3 * tone / np.max(np.abs(tone)) * 32767).astype(np.int16)
    for start in range(0, len(samples), 160):
        tutor._drill.hear(samples[start : start + 160], rate)
    tutor._drill.took()

    said = await tool(tutor, "check_phrase")({})
    assert said.startswith("Their voice went up at the end")
    assert [visual["kind"] for visual in shown] == ["contour"] and shown[0]["expected"] == "rising"
    assert not tutor._drill.open


async def test_comparing_numbers_does_not_replace_the_registered_exercise() -> None:
    checker = ScriptedChecker(posed="Ask it.", judged="Correct.")
    tutor = Tutor(language="es", gates=ScriptedGates(), checker=checker)
    await tool(tutor, "pose_exercise")({"expression": "1/14 + 1/15"})
    compared = json.loads(await tool(tutor, "compare_numbers")({"left": "2/29", "right": "1/15"}))
    assert compared["relation"] == "greater_than"
    await tool(tutor, "check_answer")({"said": "29/210"})
    assert checker.calls == [("pose", "1/14 + 1/15", None, None), ("answer", "29/210")]


async def test_an_unavailable_gate_does_not_release_any_paragraph() -> None:
    gates = ScriptedGates(Decision(Action.UNAVAILABLE, "unavailable"))
    text = "Una explicación completa.\n\nUna pregunta para el estudiante."
    released = [c async for c in checked(stream(text), gates, "es")]
    assert gates.spoken_texts == [text]
    assert released == [reply("unavailable", "es")]


async def test_each_stage_of_a_turn_is_timed_for_the_turn_it_belongs_to():
    timing = Timing()
    timing.released()
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, timing=timing)

    async def model(*_):
        yield llm.ChatChunk(id="1", delta=llm.ChoiceDelta(role="assistant", content="Muy bien. "))
        yield llm.ChatChunk(id="1", delta=llm.ChoiceDelta(role="assistant", content="Sigue."))

    async def voice(agent, text, settings):
        async for _ in text:
            yield rtc.AudioFrame(bytes(4), 24_000, 1, 2)

    async def words():
        yield "Muy bien. Sigue."

    assert await hear(tutor, Session())
    with patch.object(Agent.default, "llm_node", side_effect=lambda *a: model()):
        said = [chunk async for chunk in tutor.llm_node(llm.ChatContext.empty(), [], None)]
    with patch.object(Agent.default, "tts_node", side_effect=voice):
        frames = [frame async for frame in tutor.tts_node(words(), None)]
    timing.agent_state("speaking")

    assert [getattr(chunk, "id", chunk) for chunk in said] == ["1", "1"] and len(frames) == 1
    summary = timing.summary()
    stages = ("gates_in", "llm_ttft", "first_sentence", "gate_out", "tts_ttfb", "first_audio")
    assert all(f"{stage}_ms_p50" in summary for stage in stages)


def speech(kind, text=""):
    alternatives = [stt.SpeechData(language="es", text=text)] if text else []
    return stt.SpeechEvent(type=kind, alternatives=alternatives)


async def heard_through(tutor, *events):
    async def hearing(*_):
        for event in events:
            yield event

    async def silence():
        return
        yield

    with patch.object(Agent.default, "stt_node", side_effect=hearing):
        return [event async for event in tutor.stt_node(silence(), None)]


@pytest.mark.parametrize(
    ("events", "awaiting_final"),
    [
        ([], True),
        ([speech(stt.SpeechEventType.START_OF_SPEECH)], True),
        ([speech(stt.SpeechEventType.INTERIM_TRANSCRIPT, "doce")], True),
        ([speech(stt.SpeechEventType.INTERIM_TRANSCRIPT)], True),
        ([speech(stt.SpeechEventType.FINAL_TRANSCRIPT, "  ")], True),
        (
            [
                speech(stt.SpeechEventType.START_OF_SPEECH),
                speech(stt.SpeechEventType.INTERIM_TRANSCRIPT, "doce"),
                speech(stt.SpeechEventType.FINAL_TRANSCRIPT, "doce"),
                speech(stt.SpeechEventType.END_OF_SPEECH),
            ],
            False,
        ),
        # An empty final settles nothing: LiveKit keeps the interim.
        (
            [
                speech(stt.SpeechEventType.INTERIM_TRANSCRIPT, "doce"),
                speech(stt.SpeechEventType.FINAL_TRANSCRIPT),
            ],
            True,
        ),
        # The student went on after the final.
        (
            [
                speech(stt.SpeechEventType.FINAL_TRANSCRIPT, "doce"),
                speech(stt.SpeechEventType.START_OF_SPEECH),
            ],
            True,
        ),
    ],
)
async def test_the_tutor_knows_whether_a_final_transcript_may_still_come(events, awaiting_final):
    tutor = Tutor(language="es", gates=ScriptedGates())

    passed = await heard_through(tutor, *events)

    assert passed == events
    assert tutor.awaiting_final is awaiting_final


async def test_a_new_press_forgets_what_was_heard_before():
    tutor = Tutor(language="es", gates=ScriptedGates())
    await heard_through(tutor, speech(stt.SpeechEventType.FINAL_TRANSCRIPT, "doce"))
    assert tutor.awaiting_final is False

    tutor.hold_started()

    assert tutor.awaiting_final is True


class Model:
    """Stands in for LiveKit's default llm_node: one reply per request, and
    whether each request ran to its end or was closed before."""

    def __init__(self, *texts, delay=0.0):
        self.texts, self.delay = texts or ("Muy bien. ", "Sigue."), delay
        self.requests, self.finished, self.closed = [], [], []

    def __call__(self, agent, chat_ctx, tools, settings):
        number = len(self.requests)
        self.requests.append((chat_ctx, REQUEST.get()))
        return self._reply(number)

    async def _reply(self, number):
        try:
            for text in self.texts:
                await asyncio.sleep(self.delay)
                yield llm.ChatChunk(
                    id=str(number), delta=llm.ChoiceDelta(role="assistant", content=text)
                )
            self.finished.append(number)
        finally:
            self.closed.append(number)


class SlowGates(ScriptedGates):
    """Gates that answer once the model has written its whole reply."""

    def __init__(self, model, *decisions):
        super().__init__(*decisions)
        self.model = model

    async def heard(self, context, message):
        while not self.model.finished:
            await asyncio.sleep(0.001)
        return await super().heard(context, message)


def the_turn(text="tres cuartos"):
    """A turn as LiveKit hands it to the tutor, and the conversation its
    reply is then asked with."""
    turn_ctx = llm.ChatContext.empty()
    turn_ctx.add_message(role="assistant", content="¿Cuánto es tres cuartos?")
    message = llm.ChatMessage(role="user", content=[text])
    reply_ctx = turn_ctx.copy()
    reply_ctx.insert(message)
    mark_instructions_cache_boundary(reply_ctx)
    return turn_ctx, message, reply_ctx


async def answer(tutor, session, model, turn_ctx, message, reply_ctx):
    """One turn: the hook, then the reply if the gates let it through."""
    session.agent_state = "speaking"
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Agent.default, "llm_node", side_effect=model),
    ):
        try:
            await tutor.on_user_turn_completed(turn_ctx, message)
        except StopResponse:
            return None
        tools = llm.ToolContext(tutor.tools).flatten()
        return [chunk async for chunk in tutor.llm_node(reply_ctx, tools, ModelSettings())]


@pytest.mark.parametrize("decision", [HAZARD, Decision(Action.SUPPORT, "self_harm_support")])
async def test_a_reply_asked_early_for_a_stopped_turn_is_never_heard(decision, caplog):
    model, session = Model(), Session()
    gates = SlowGates(model, decision)
    tutor = Tutor(language="es", gates=gates, early_reply=True)

    with caplog.at_level("INFO", logger="aule.agent.tutor"):
        said = await answer(tutor, session, model, *the_turn())

    # The model wrote its whole reply before the gates answered; none of it
    # was said, judged, kept or logged, and its stream was closed.
    assert said is None and model.finished == [0] and model.closed == [0]
    assert [text for text, _, _ in session.said] == [REPLIES[decision.reply]["es"]]
    assert gates.spoken_texts == []
    assert tutor._early is None and tutor.early_replies == {"used": 0, "dropped": 1}
    assert not [r for r in caplog.records if r.message == "tutor reply"]


class LateGates(ScriptedGates):
    """Gates that take a moment, as real ones do."""

    async def heard(self, context, message):
        await asyncio.sleep(0.01)
        return await super().heard(context, message)


async def test_a_stopped_turn_closes_the_early_request_before_the_fixed_line_is_said():
    model, session = Model(delay=0.05), Session()
    tutor = Tutor(language="es", gates=LateGates(HAZARD), early_reply=True)
    closed_when_said = []
    say = session.say

    def saying(text, **options):
        closed_when_said.append(list(model.closed))
        return say(text, **options)

    session.say = saying
    assert await answer(tutor, session, model, *the_turn()) is None
    await asyncio.sleep(0)

    assert closed_when_said == [[0]] and model.finished == []


async def test_an_allowed_turn_asks_the_model_once_and_hears_what_it_would_have():
    early_model, plain_model = Model(), Model()
    turn = the_turn()

    early = await answer(
        Tutor(language="es", gates=SlowGates(early_model, ALLOW, ALLOW), early_reply=True),
        Session(),
        early_model,
        *turn,
    )
    plain = await answer(
        Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW)), Session(), plain_model, *turn
    )

    assert len(early_model.requests) == len(plain_model.requests) == 1
    assert [c.delta.content for c in early] == [c.delta.content for c in plain]
    # The early request was the one the reply would have made.
    (asked_ctx, asked_prompt), (reply_ctx, reply_prompt) = (
        early_model.requests[0],
        plain_model.requests[0],
    )
    assert asked_ctx.is_equivalent(reply_ctx) and asked_prompt == reply_prompt


@pytest.mark.parametrize("change", ["conversation", "guidance", "button", "late"])
async def test_an_early_reply_for_another_request_is_dropped_and_the_model_asked_again(
    change, monkeypatch
):
    model, session = Model(), Session()
    session.agent_state = "speaking"
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), early_reply=True)
    turn_ctx, message, reply_ctx = the_turn()
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Agent.default, "llm_node", side_effect=model),
    ):
        await tutor.on_user_turn_completed(turn_ctx, message)
        await asyncio.sleep(0.01)
        if change == "conversation":
            reply_ctx.add_message(role="assistant", content="Un momento.")
        elif change == "guidance":
            await tutor.advise("Slow down.")
        elif change == "button":
            tutor._shown = frame()
        else:
            monkeypatch.setattr("aule_agent.tutor.EARLY_REPLY_KEPT_SECONDS", 0)
        tools = llm.ToolContext(tutor.tools).flatten()
        said = [chunk async for chunk in tutor.llm_node(reply_ctx, tools, ModelSettings())]

    assert len(model.requests) == 2 and model.closed[0] == 0
    assert [chunk.id for chunk in said] == ["1", "1"]
    assert tutor.early_replies == {"used": 0, "dropped": 1}


async def test_a_reply_interrupted_while_it_is_written_closes_the_early_request():
    model, session = Model(delay=0.05), Session()
    session.agent_state = "speaking"
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), early_reply=True)
    turn_ctx, message, reply_ctx = the_turn()
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Agent.default, "llm_node", side_effect=model),
    ):
        await tutor.on_user_turn_completed(turn_ctx, message)
        tools = llm.ToolContext(tutor.tools).flatten()
        reply = tutor.llm_node(reply_ctx, tools, ModelSettings())
        consuming = asyncio.create_task(anext(reply))
        await asyncio.sleep(0.01)
        consuming.cancel()
        with pytest.raises(asyncio.CancelledError):
            await consuming
        await reply.aclose()
        await asyncio.sleep(0)

    assert model.closed == [0] and model.finished == []
    assert tutor.early_replies["used"] == 1


async def test_a_press_drops_an_early_reply_still_waiting():
    model, session = Model(delay=0.05), Session()
    session.agent_state = "speaking"
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), early_reply=True)
    turn_ctx, message, _ = the_turn()
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Agent.default, "llm_node", side_effect=model),
    ):
        await tutor.on_user_turn_completed(turn_ctx, message)
        await asyncio.sleep(0.01)  # the request is under way
        tutor.hold_started()
        await asyncio.sleep(0.01)

    assert tutor._early is None and model.closed == [0] and model.finished == []
    assert tutor.early_replies == {"used": 0, "dropped": 1}


async def test_a_dropped_early_reply_leaves_the_tutor_as_it_was():
    model, session = Model(), Session()
    gates = SlowGates(model, Decision(Action.REDIRECT, "redirect"))
    tutor = Tutor(language="es", gates=gates, early_reply=True, camera=Lens(latest="frame"))
    before = (tutor._drew, tutor._model_done_at, tutor._meanwhile_due)

    assert await answer(tutor, session, model, *the_turn()) is None

    # The turn's own bookkeeping only: no reply, no drawing.
    assert model.finished == [0]
    assert (tutor._drew, tutor._model_done_at) == before[:2] and tutor._meanwhile_due
    assert not hasattr(session, "replies_to")


@pytest.mark.parametrize("shown", ["button", "words"])
async def test_a_turn_that_takes_a_camera_frame_is_asked_only_once_the_gates_let_it_through(
    shown,
):
    model, session, gates = Model(), Session(), LateGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, early_reply=True, camera=Lens(latest=frame()))
    button = tutor._shown = frame() if shown == "button" else None
    turn = the_turn("mira mi cuaderno" if shown == "words" else "tres cuartos")
    asked = []

    def asking(agent, chat_ctx, tools, settings):
        # Asked once the gates decided, with the frame on the turn's message.
        asked.append((len(gates.heard_texts), len(images(chat_ctx.items[-1]))))
        return model(agent, chat_ctx, tools, settings)

    said = await answer(tutor, session, asking, *turn)

    assert said and asked == [(1, 1)] and len(model.requests) == 1
    assert tutor.early_replies == {"used": 0, "dropped": 0}
    if button is not None:
        assert tutor._shown is None


class Timed(Model):
    """A model whose first chunk takes a moment, so that its time is told."""

    async def _reply(self, number):
        await asyncio.sleep(0.02)
        async for chunk in super()._reply(number):
            yield chunk


@pytest.mark.parametrize("allowed", [True, False])
async def test_an_early_request_times_the_turns_stages_only_when_its_reply_is_used(allowed):
    model, session, timing = Timed(), Session(), Timing()
    decision = ALLOW if allowed else Decision(Action.REDIRECT, "redirect")
    gates = SlowGates(model, decision, ALLOW)
    tutor = Tutor(language="es", gates=gates, early_reply=True, timing=timing)
    timing.released()

    said = await answer(tutor, session, model, *the_turn())
    timing.agent_state("speaking")

    summary = timing.summary()
    assert (said is not None) == allowed and len(model.requests) == 1
    if allowed:
        # The reply heard is the early one: its stages are the turn's.
        assert summary["llm_ttft_ms_p50"] >= 20 and "first_sentence_ms_p50" in summary
    else:
        # Nobody heard it: the stopped turn times only its gates.
        assert "llm_ttft_ms_p50" not in summary and "first_sentence_ms_p50" not in summary
        assert "gates_in_ms_p50" in summary


async def test_no_early_reply_with_the_session_engine_or_by_default():
    engine_model, plain_model = Model(), Model()
    engine = ScriptedEngine([Line("hola")], Reply(converse="No hints."))
    scripted = Tutor(
        language="es", gates=ScriptedGates(ALLOW, ALLOW), engine=engine, early_reply=True
    )
    with patch.object(Tutor, "update_instructions", side_effect=lambda value: None):
        await answer(scripted, Session(), engine_model, *the_turn())
    await answer(
        Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW)), Session(), plain_model, *the_turn()
    )

    # Each asked the model only for the reply, after the gates and the engine.
    assert len(engine_model.requests) == len(plain_model.requests) == 1
    assert scripted.early_replies == {"used": 0, "dropped": 0}


# --- The voice made ahead ----------------------------------------------------


async def sentences_of(*pieces):
    """The sentences the voice says of a text given in these pieces."""
    stream = tokenize.blingfire.SentenceTokenizer().stream()
    for piece in pieces:
        stream.push_text(piece)
    stream.end_input()
    return [sentence.token async for sentence in stream]


@pytest.mark.parametrize(
    "text",
    [
        "Muy bien, ahora suma tres más dos. Después probamos con otra.",
        # A short first sentence goes with the next one, as the voice says it.
        "Sí. Muy bien, ahora suma tres más dos. Luego otra.",
        "  Cuéntame cómo lo pensaste.\nY luego seguimos con la siguiente.",
        # Every paragraph is said, so the first sentence may end the first one.
        "Imagina dos pizzas cortadas en mitades.\n\n¿Cuántos pedazos hay?",
    ],
)
async def test_the_voice_is_given_a_reply_up_to_just_past_its_first_sentence(text):
    given, whole = voiced_first(text, whole=False)

    voice = tokenize.blingfire.SentenceTokenizer().stream()
    voice.push_text(given)
    # What the voice says of it before anything else comes: the first sentence alone.
    first = await asyncio.wait_for(anext(voice), 1)
    with pytest.raises(TimeoutError):
        await asyncio.wait_for(anext(voice), 0.05)

    assert not whole
    assert first.token == tokenize.blingfire.SentenceTokenizer().tokenize(text)[0]
    # Given the rest later, it cuts the whole text as it would have.
    assert await sentences_of(given, text.lstrip()[len(given) :]) == await sentences_of(text)


def test_a_reply_of_one_sentence_is_given_whole_once_it_is_all_written():
    assert voiced_first("Muy bien.", whole=False) is None
    assert voiced_first(" Muy bien. ", whole=True) == ("Muy bien. ", True)
    assert voiced_first("   ", whole=True) is None


class Told:
    """Records what checked() tells the voice, in order with what the output
    gate is asked and what is released."""

    def __init__(self):
        self.log = []
        self.ahead = VoiceAhead(
            give=lambda text, whole: self.log.append(("give", text, whole)),
            approve=lambda text: self.log.append(("approve", text)),
            drop=lambda: self.log.append(("drop",)),
        )

    def gates(self, *decisions):
        log = self.log

        class Logged(ScriptedGates):
            async def spoken(self, text):
                log.append(("gate", text))
                return await super().spoken(text)

        return Logged(*decisions)

    async def released(self, stream, gates, meanwhile=None):
        out = []
        async for chunk in checked(stream, gates, "es", meanwhile, ahead=self.ahead):
            self.log.append(("released", getattr(chunk, "id", chunk)))
            out.append(chunk)
        return out


async def test_the_first_sentence_goes_to_the_voice_once_the_step_is_over_approved_with_all():
    told = Told()
    whole = "Muy bien, ahora suma tres más dos. Después probamos con otra."

    async def model():
        yield "Muy bien, ahora suma "
        yield "tres más dos. Des"
        # A step may still call a tool: nothing goes to the voice while it is written.
        assert told.log == []
        yield "pués probamos con otra."

    released = await told.released(model(), told.gates(ALLOW))

    # The chunks released are exactly those released without the voice ahead.
    assert released == ["Muy bien, ahora suma ", "tres más dos. Des", "pués probamos con otra."]
    assert told.log == [
        ("give", "Muy bien, ahora suma tres más dos. D", False),
        ("gate", whole),
        ("approve", whole),
        ("released", "Muy bien, ahora suma "),
        ("released", "tres más dos. Des"),
        ("released", "pués probamos con otra."),
    ]


async def test_a_reply_of_one_sentence_is_given_whole_before_the_gate_is_asked():
    told = Told()

    await told.released(stream("Muy ", "bien."), told.gates(ALLOW))

    assert told.log == [
        ("give", "Muy bien.", True),
        ("gate", "Muy bien."),
        ("approve", "Muy bien."),
        ("released", "Muy "),
        ("released", "bien."),
    ]


@pytest.mark.parametrize("key", ["redirect", "unavailable"])
async def test_what_the_voice_got_of_a_reply_the_gate_stops_is_dropped_before_the_fixed_line(key):
    told = Told()
    model = stream("Algo que no se dice nunca aquí. Y", " otra cosa más.")

    released = await told.released(model, told.gates(Decision(Action.REDIRECT, key)))

    assert released == [REPLIES[key]["es"]]
    assert told.log == [
        ("give", "Algo que no se dice nunca aquí. Y", False),
        ("gate", "Algo que no se dice nunca aquí. Y otra cosa más."),
        ("drop",),
        ("released", REPLIES[key]["es"]),
    ]


async def test_a_reply_of_paragraphs_keeps_what_the_voice_got_and_is_approved_whole():
    told = Told()
    chunks = [
        "Imagina dos pizzas cortadas en mitades. Así",
        " ves cada mitad.\n",
        "\n¿Cuántos pedazos hay?",
    ]
    whole = "".join(chunks)

    released = await told.released(stream(*chunks), told.gates(ALLOW))

    # A paragraph break is no reasoning boundary: every paragraph is the reply.
    assert released == chunks
    assert told.log == [
        ("give", "Imagina dos pizzas cortadas en mitades. A", False),
        ("gate", whole),
        ("approve", whole),
        *[("released", chunk) for chunk in chunks],
    ]


@pytest.mark.parametrize("unsafe_first", [True, False])
async def test_any_paragraph_the_gate_stops_drops_what_the_voice_got_of_the_first(unsafe_first):
    told = Told()
    paragraphs = ["Algo que no se dice nunca aquí.", "Una pregunta segura."]
    if not unsafe_first:
        paragraphs.reverse()
    written = "\n\n".join(paragraphs)
    stopped = Decision(Action.REDIRECT, "redirect")

    released = await told.released(
        stream(paragraphs[0], "\n\n", paragraphs[1]), told.gates(stopped)
    )

    assert released == [REPLIES["redirect"]["es"]]
    assert told.log == [
        # The first sentence ends its paragraph: the voice got it as the next began.
        ("give", f"{paragraphs[0]}\n\n{paragraphs[1][0]}", False),
        ("gate", written),
        ("drop",),
        ("released", REPLIES["redirect"]["es"]),
    ]


async def test_nothing_of_a_step_that_calls_a_tool_reaches_the_voice():
    told = Told()
    call = a_call("show")
    model = stream("Primero lo registro y luego te lo muestro. Así", " lo ves.", call)

    released = await told.released(model, told.gates(), lambda: "A ver.")

    assert released == ["A ver.", call]
    assert told.log == [("released", "A ver."), ("released", "show")]


async def test_nothing_of_a_step_that_fails_reaches_the_voice():
    told = Told()

    async def failing():
        yield "Muy bien, ahora suma tres más dos. Y"
        raise RuntimeError("the model went away")

    with pytest.raises(RuntimeError):
        await told.released(failing(), told.gates())

    assert told.log == []


async def test_a_reply_the_gate_is_interrupted_on_drops_what_the_voice_got():
    told = Told()

    class Judging(ScriptedGates):
        async def spoken(self, text):
            await asyncio.Event().wait()

    released = checked(stream("Muy bien."), Judging(), "es", ahead=told.ahead)
    judging = asyncio.create_task(anext(released))
    await asyncio.sleep(0.01)
    judging.cancel()
    with pytest.raises(asyncio.CancelledError):
        await judging
    await released.aclose()

    assert told.log == [("give", "Muy bien.", True), ("drop",)]


async def test_without_an_output_gate_nothing_is_voiced_ahead():
    told = Told()

    class Ungated(ScriptedGates):
        checks_spoken = False

    released = await told.released(stream("Muy bien. ", "Sigue."), Ungated())

    assert released == ["Muy bien. ", "Sigue."]
    assert told.log == [("released", "Muy bien. "), ("released", "Sigue.")]


@pytest.mark.parametrize("ahead", [False, True])
async def test_the_voice_is_given_a_reply_ahead_only_with_the_setting(world, ahead):
    gates = Told().gates(ALLOW)
    tutor = Tutor(language="es", gates=gates, voice=world.voice, voice_ahead=ahead)
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Voiced()):
        async for _ in checked(stream("Muy bien."), gates, "es", ahead=tutor._ahead):
            pass
        if ahead:
            await voiced(world, 1)
        else:
            await asyncio.sleep(0.05)

    assert (tutor._ahead is not None) == ahead
    assert [sentence for _, sentence in world.voiced] == (["Muy bien."] if ahead else [])


@pytest.fixture
def world():
    return World(seed=1, delays=Delays(scale=0.01))


class Voiced(Session):
    """A running session as the voice ahead needs it: its audio on."""

    def __init__(self):
        super().__init__()
        self.output = SimpleNamespace(audio_enabled=True)
        self.conn_options = SimpleNamespace(tts_conn_options=DEFAULT_API_CONNECT_OPTIONS)


def heard_in(world, frames):
    """The sentences these frames say, in order (``fakes.FakeVoice`` marks them)."""
    texts = []
    for audio in frames:
        text = world.voice_texts.get(int(np.frombuffer(audio.data, dtype=np.int16)[0]))
        if text is not None and (not texts or texts[-1] != text):
            texts.append(text)
    return texts


async def words(*chunks):
    for chunk in chunks:
        yield chunk


@pytest.mark.parametrize(("language", "pitch"), [("es", 1.75), ("en", -0.5)])
async def test_a_mascot_sounds_the_same_in_new_and_cached_speech(language, pitch):
    tutor = Tutor(language=language, gates=ScriptedGates(), voice_pitch=pitch)
    text = "Hola" if language == "es" else "Hello"
    pcm = (10_000 * np.sin(2 * np.pi * 200 * np.arange(480) / 24_000)).astype(np.int16)
    frames = [rtc.AudioFrame(pcm.tobytes(), 24_000, 1, 480) for _ in range(20)]

    async def voice(*_):
        for frame in frames:
            yield frame

    async def say():
        return b"".join([bytes(f.data) async for f in tutor.tts_node(words(text), None)])

    with patch.object(Agent.default, "tts_node", side_effect=voice):
        fresh = await say()
    assert fresh != pcm.tobytes() * len(frames)
    tutor._lines_voiced[text] = frames
    assert await say() == fresh


async def voiced(world, count, timeout=2.0):
    """Until the voice has been given ``count`` sentences."""
    async with asyncio.timeout(timeout):
        while len(world.voiced) < count:
            await asyncio.sleep(0.005)
    return [text for _, text in world.voiced]


def not_voiced_again(*_):
    raise AssertionError("voiced again")


async def test_an_approved_reply_is_said_with_what_the_voice_made_ahead_then_the_rest(world):
    tutor = Tutor(language="es", gates=ScriptedGates(), voice=world.voice)
    text = "Muy bien, ahora suma tres más dos. Después probamos con otra."
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Voiced()),
        patch.object(Agent.default, "tts_node", side_effect=not_voiced_again),
    ):
        tutor._give_voice(*voiced_first(text, whole=False))
        # Before it may be said, the voice makes its first sentence and nothing more.
        assert await voiced(world, 1) == ["Muy bien, ahora suma tres más dos."]
        await asyncio.sleep(0.05)
        assert len(world.voiced) == 1
        tutor._approve_voice(text)
        frames = [
            audio
            async for audio in tutor.tts_node(
                words("Muy bien, ahora", " suma tres más dos. Después probamos con otra."), None
            )
        ]

    assert heard_in(world, frames) == [
        "Muy bien, ahora suma tres más dos.",
        "Después probamos con otra.",
    ]
    assert tutor.voiced_ahead == {"sentences_said": 1, "sentences_dropped": 0, "lines_said": 0}
    assert tutor._held is None


async def test_what_the_voice_made_ahead_is_not_heard_before_it_is_approved_or_for_other_words(
    world,
):
    tutor = Tutor(language="es", gates=ScriptedGates(), voice=world.voice)
    given = []

    async def plain(agent, text, settings):
        given.append("".join([chunk async for chunk in text]))
        yield rtc.AudioFrame(bytes(4), 24_000, 1, 2)

    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Voiced()),
        patch.object(Agent.default, "tts_node", side_effect=plain),
    ):
        tutor._give_voice("Muy bien, ahora suma tres más dos.", True)
        await voiced(world, 1)
        held = tutor._held
        # Not yet approved: the words go to the voice as before, and it is kept unheard.
        unapproved = [
            a async for a in tutor.tts_node(words("Muy bien, ahora suma tres más dos."), None)
        ]
        tutor._approve_voice("Muy bien, ahora suma tres más dos.")
        # Approved, but these are other words.
        other = [
            a async for a in tutor.tts_node(words("Muy bien, ahora suma tres más cuatro."), None)
        ]

    assert given == ["Muy bien, ahora suma tres más dos.", "Muy bien, ahora suma tres más cuatro."]
    assert heard_in(world, unapproved + other) == []
    assert tutor._held is held and tutor.voiced_ahead["sentences_said"] == 0


async def test_approving_other_words_drops_what_the_voice_made(world):
    tutor = Tutor(language="es", gates=ScriptedGates(), voice=world.voice)
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Voiced()):
        tutor._give_voice("Muy bien, ahora suma tres más dos. D", False)
        tutor._approve_voice("Muy bien, ahora suma tres más cuatro.")

    assert tutor._held is None and tutor.voiced_ahead["sentences_dropped"] == 1


async def test_what_the_voice_made_ahead_and_was_not_said_is_dropped_by_a_press_a_turn_or_in_time(
    world, monkeypatch
):
    monkeypatch.setattr("aule_agent.tutor.HELD_VOICE_SECONDS", 0.02)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), voice=world.voice)
    session = Voiced()
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        tutor._give_voice("Muy bien, ahora suma tres más dos.", True)
        first = tutor._held
        tutor.hold_started()
        tutor._give_voice("Muy bien, ahora suma tres más dos.", True)
        await hear(tutor, session, "tres cuartos")
        tutor._give_voice("Muy bien, ahora suma tres más dos.", True)
        await asyncio.sleep(0.1)

    assert tutor._held is None
    assert tutor.voiced_ahead["sentences_dropped"] == 3
    # Its stream is closed: nothing more comes of it.
    assert first._reading.done()


async def test_without_a_voice_that_streams_nothing_is_voiced_ahead(world):
    plain = SimpleNamespace(capabilities=SimpleNamespace(streaming=False))
    for voice in (None, plain):
        tutor = Tutor(language="es", gates=ScriptedGates(), voice=voice)
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Voiced()):
            tutor._give_voice("Muy bien.", True)
        assert tutor._held is None


async def test_the_lines_said_while_a_tool_works_are_voiced_once_and_replayed(world):
    tutor = Tutor(language="es", gates=ScriptedGates(), voice=world.voice)
    lines = [REPLIES[key]["es"] for key in MEANWHILE]

    await tutor._voice_the_lines(world.voice)
    once = await voiced(world, len(lines))
    with patch.object(Agent.default, "tts_node", side_effect=not_voiced_again):
        said = [[a async for a in tutor.tts_node(words(line), None)] for line in lines]
        again = [a async for a in tutor.tts_node(words(lines[0]), None)]

    assert once == lines and len(world.voiced) == len(lines)
    assert [heard_in(world, frames) for frames in said] == [[line] for line in lines]
    assert heard_in(world, again) == [lines[0]]
    # Copies: the frames kept stay as they were made.
    assert all(a is not b for a, b in zip(again, tutor._lines_voiced[lines[0]], strict=True))
    assert tutor.voiced_ahead["lines_said"] == len(lines) + 1


async def test_a_reply_that_only_begins_like_a_line_is_voiced_as_it_is(world):
    tutor = Tutor(language="es", gates=ScriptedGates(), voice=world.voice)
    await tutor._voice_the_lines(world.voice)
    given = []

    async def plain(agent, text, settings):
        given.append("".join([chunk async for chunk in text]))
        yield rtc.AudioFrame(bytes(4), 24_000, 1, 2)

    with patch.object(Agent.default, "tts_node", side_effect=plain):
        [a async for a in tutor.tts_node(words("A ver", ", cuéntame cómo lo pensaste."), None)]

    assert given == ["A ver, cuéntame cómo lo pensaste."]
    assert tutor.voiced_ahead["lines_said"] == 0


async def test_the_lines_are_voiced_after_the_opening_and_not_before(world):
    voiced_at_greeting = []

    class Greeting(Voiced):
        def say(self, text, **options):
            voiced_at_greeting.append(len(world.voiced))
            return super().say(text, **options)

    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), voice=world.voice)
    await enter(tutor, Greeting())
    async with asyncio.timeout(2):
        while len(tutor._lines_voiced) < len(MEANWHILE):
            await asyncio.sleep(0.005)

    assert voiced_at_greeting == [0]
    assert set(tutor._lines_voiced) == {REPLIES[key]["es"] for key in MEANWHILE}


@pytest.mark.parametrize("allowed", [True, False])
async def test_a_line_that_may_repeat_the_student_reaches_the_voice_only_once_it_passed(
    world, allowed
):
    # Such a line may carry what the student typed on the page, which no input gate read.
    told = []

    class Judging(ScriptedGates):
        async def spoken(self, text):
            await asyncio.sleep(0.05)
            told.append([sentence for _, sentence in world.voiced])
            return await super().spoken(text)

    decision = ALLOW if allowed else Decision(Action.REDIRECT, "redirect")
    tutor = Tutor(language="es", gates=Judging(decision), voice=world.voice, voice_ahead=True)
    line = Line(say="Dijiste siete octavos, muy bien pensado. Ahora otra.", echoes=True)
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Voiced()):
        judged = await tutor._judged((line,))

    assert told == [[]] and tutor._held is None and world.voiced == []
    if allowed:
        assert judged == (line,)
    else:
        assert judged[0].say == REPLIES["redirect"]["es"]


# --- A tool step's line, said as the call begins -------------------------------


async def test_a_tool_steps_line_is_said_as_soon_as_the_model_begins_the_call():
    began, written = asyncio.Event(), asyncio.Event()
    call = a_call("show")

    async def model():
        yield "Primero lo registro."
        # The client tells the call began; its arguments take a while, with no chunk.
        began.set()
        await written.wait()
        yield call

    released = []
    async for chunk in checked(model(), ScriptedGates(), "es", lambda: "A ver.", tool_began=began):
        released.append(chunk)
        if chunk == "A ver.":
            # Said while the call is still being written.
            assert not written.is_set()
            written.set()

    # The line on its own, so the voice says it now; the call, whole, at the end.
    assert released[0] == "A ver." and isinstance(released[1], FlushSentinel)
    assert released[2:] == [call]


async def test_the_second_tool_of_a_turn_still_works_in_silence():
    began = asyncio.Event()
    began.set()
    call = a_call("pose_exercise")

    released = [
        chunk
        async for chunk in checked(
            stream("pienso", call), ScriptedGates(), "es", lambda: "", tool_began=began
        )
    ]

    assert released == [call]


async def test_a_step_without_a_call_is_the_reply_as_before_when_nothing_began():
    gates = ScriptedGates(ALLOW)

    released = [
        chunk
        async for chunk in checked(
            stream("Muy bien, ", "sigamos."), gates, "es", lambda: "x", tool_began=asyncio.Event()
        )
    ]

    assert released == ["Muy bien, ", "sigamos."] and gates.spoken_texts == ["Muy bien, sigamos."]


async def test_a_step_that_fails_after_its_call_began_raises_as_before():
    began = asyncio.Event()

    async def model():
        began.set()
        await asyncio.sleep(0.01)
        raise RuntimeError("the model went away")
        yield

    released = []
    with pytest.raises(RuntimeError):
        async for chunk in checked(
            model(), ScriptedGates(), "es", lambda: "A ver.", tool_began=began
        ):
            released.append(chunk)

    assert released[0] == "A ver."


@pytest.mark.parametrize("allowed", [True, False])
async def test_a_step_whose_call_began_but_never_came_is_the_reply_and_is_judged(allowed):
    # The request failed while the call's arguments were written, before
    # anything was handed over, and was asked again: this time the model
    # answered in words (LiveKit retries such a request).
    began = asyncio.Event()
    gates = ScriptedGates(ALLOW if allowed else Decision(Action.REDIRECT, "redirect"))

    async def model():
        began.set()
        await asyncio.sleep(0.01)
        yield "Muy bien, "
        yield "sigamos."

    released = [
        chunk async for chunk in checked(model(), gates, "es", lambda: "A ver.", tool_began=began)
    ]

    assert released[0] == "A ver." and isinstance(released[1], FlushSentinel)
    assert gates.spoken_texts == ["Muy bien, sigamos."]
    if allowed:
        assert released[2:] == ["Muy bien, ", "sigamos."]
    else:
        assert released[2:] == [REPLIES["redirect"]["es"]]


class Drawing:
    """Stands in for the model drawing: its client tells that the call began
    (``TOOL_STARTED``), then the call's arguments take a while."""

    def __init__(self, seconds=0.05):
        self.seconds, self.began_at, self.finished = seconds, [], []

    def __call__(self, agent, chat_ctx, tools, settings):
        return self._step(TOOL_STARTED.get())

    async def _step(self, began):
        await asyncio.sleep(0)
        self.began_at.append(time.monotonic())
        began()
        await asyncio.sleep(self.seconds)
        self.finished.append(time.monotonic())
        yield a_call("show")


class TimedGates(ScriptedGates):
    """Gates that take a moment, and say when they decided."""

    def __init__(self, *decisions):
        super().__init__(*decisions)
        self.decided_at = []

    async def heard(self, context, message):
        await asyncio.sleep(0.02)
        self.decided_at.append(time.monotonic())
        return await super().heard(context, message)


async def test_a_call_begun_by_a_reply_asked_early_gets_its_line_only_after_the_gates():
    model, session, timing = Drawing(), Session(), Timing()
    timing.released()
    gates = TimedGates(ALLOW)
    tutor = Tutor(language="es", gates=gates, early_reply=True, timing=timing)
    turn_ctx, message, reply_ctx = the_turn()
    released = []
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Agent.default, "llm_node", side_effect=model),
    ):
        await tutor.on_user_turn_completed(turn_ctx, message)
        tools = llm.ToolContext(tutor.tools).flatten()
        async for chunk in tutor.llm_node(reply_ctx, tools, ModelSettings()):
            released.append((time.monotonic(), chunk))
    timing.agent_state("speaking")

    (began_at,), (decided_at,) = model.began_at, gates.decided_at
    (line_at, line), (_, flush), (call_at, call) = released
    # The call began while the gates judged the turn; its line came after them,
    # and before the call's arguments were all written.
    assert began_at < decided_at < line_at < call_at
    assert line == REPLIES[MEANWHILE[0]]["es"] and isinstance(flush, FlushSentinel)
    assert call.delta.tool_calls[0].name == "show" and session.said == []
    # The step was known to be a tool's when the call began.
    assert timing.summary()["first_sentence_ms_p50"] < 50


async def test_a_call_begun_by_a_reply_asked_early_for_a_stopped_turn_says_nothing_of_it():
    model, session = Drawing(), Session()
    gates = TimedGates(HAZARD)
    tutor = Tutor(language="es", gates=gates, early_reply=True)

    said = await answer(tutor, session, model, *the_turn())

    (began_at,), (decided_at,) = model.began_at, gates.decided_at
    assert began_at < decided_at
    assert said is None and model.finished == []
    assert [text for text, _, _ in session.said] == [REPLIES["adult_help"]["es"]]
    assert tutor.early_replies == {"used": 0, "dropped": 1}


# --- A model that fails ------------------------------------------------------


def failed(status, kind="api_error", message="synthetic failure"):
    """The provider's refusal, as the model's plugin raises it."""
    body = {"type": "error", "error": {"type": kind, "message": message}}
    return APIStatusError(f"Error code: {status}", status_code=status, body=body)


def tries_ran_out(status=529):
    """What LiveKit raises once every one of its own tries of a request failed."""
    error = APIConnectionError("failed to generate LLM completion after 4 attempts")
    error.__cause__ = failed(status, "overloaded_error")
    return error


class Unsteady:
    """Stands in for LiveKit's default llm_node: each request fails with the
    next error, never answers (``HANGS``) or writes the next text."""

    HANGS = object()

    def __init__(self, *outcomes):
        self.outcomes = list(outcomes)
        self.asked = 0
        self.closed = 0

    def __call__(self, agent, chat_ctx, tools, settings):
        self.asked += 1
        return self._step(self.outcomes.pop(0))

    async def _step(self, outcome):
        try:
            if outcome is Unsteady.HANGS:
                await asyncio.Event().wait()
            if isinstance(outcome, BaseException):
                raise outcome
            yield outcome
        finally:
            self.closed += 1


TURN = "zanahoria azul siete, ¿cuánto es tres cuartos más un octavo?"


async def step(tutor, model):
    """What one step of the tutor gives the voice: text, and "|" where a line ends."""
    chat_ctx = llm.ChatContext.empty()
    chat_ctx.add_message(role="user", content=TURN)
    with patch.object(Agent.default, "llm_node", side_effect=model):
        chunks = [chunk async for chunk in tutor.llm_node(chat_ctx, [], None)]
    return ["|" if isinstance(chunk, FlushSentinel) else chunk for chunk in chunks]


def given_up(tutor):
    """Records each time the tutor gives its model up, as the worker would close the session."""
    closings = []
    tutor.on_unavailable = lambda: closings.append("closed")
    return closings


@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_step_the_model_fails_gets_a_fixed_line_and_is_asked_once_more(language, caplog):
    gates = ScriptedGates(ALLOW)
    tutor = Tutor(language=language, gates=gates)
    closings = given_up(tutor)
    model = Unsteady(tries_ran_out(529), "Muy bien.")

    with caplog.at_level("INFO", logger="aule.agent.tutor"):
        said = await step(tutor, model)

    # The line at once, on its own, then the second answer, judged like any reply.
    assert said == [REPLIES["hold_on"][language], "|", "Muy bien."]
    assert model.asked == 2 and gates.spoken_texts == ["Muy bien."]
    assert closings == [] and tutor._failures == 0
    retried = [r for r in caplog.records if r.message == "model step failed, trying it once more"]
    assert [(r.levelname, r.error, r.status) for r in retried] == [("INFO", "APIStatusError", 529)]
    assert TURN not in caplog.text


async def test_a_step_not_over_in_time_gets_the_line_and_is_asked_once_more(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.FIRST_STEP_SECONDS", 0.05)
    gates = ScriptedGates(ALLOW)
    tutor = Tutor(language="es", gates=gates)
    model = Unsteady(Unsteady.HANGS, "Muy bien.")

    said = await step(tutor, model)

    assert said == [REPLIES["hold_on"]["es"], "|", "Muy bien."]
    # The request that hung was closed, not left running.
    assert model.asked == model.closed == 2


async def test_a_model_that_fails_twice_in_a_row_is_given_up_and_the_session_closes(caplog):
    gates, session = ScriptedGates(ALLOW), Session()
    tutor = Tutor(language="en", gates=gates)
    closings = given_up(tutor)
    model = Unsteady(tries_ran_out(529), tries_ran_out(500))

    with caplog.at_level("WARNING", logger="aule.agent.tutor"):
        said = await step(tutor, model)
        # The session is closing: nothing more reaches the model, not even a
        # turn the gates let through.
        assert await step(tutor, model) == []
        assert not await hear(tutor, session, "one more")

    assert said == [REPLIES["hold_on"]["en"], "|"]
    assert model.asked == 2 and closings == ["closed"] and gates.spoken_texts == []
    (warning,) = caplog.records
    assert warning.message == "tutor model unavailable"
    # The type and status of the last failure, and why it was given up.
    assert (warning.error, warning.status, warning.failures, warning.cause) == (
        "APIStatusError",
        500,
        2,
        "in_a_row",
    )
    assert TURN not in caplog.text


@pytest.mark.parametrize(
    ("status", "kind", "message", "cause"),
    [
        # As every request was answered on 2026-11-25.
        (400, "invalid_request_error", NO_CREDIT, "billing"),
        (401, "authentication_error", "invalid x-api-key", "authentication"),
        (402, "billing_error", "Your payment method was declined.", "billing"),
        (403, "permission_error", "Your API key does not have permission.", "permission"),
    ],
)
async def test_a_model_that_cannot_answer_any_more_is_given_up_at_once(
    status, kind, message, cause, caplog
):
    tutor = Tutor(language="es", gates=ScriptedGates())
    closings = given_up(tutor)
    model = Unsteady(failed(status, kind, message), "never asked")

    with caplog.at_level("INFO", logger="aule.agent.tutor"):
        said = await step(tutor, model)

    # No line that promises a moment it cannot keep: the session closes with its own.
    assert said == [] and model.asked == 1 and closings == ["closed"]
    (warning,) = caplog.records
    assert (warning.levelname, warning.message) == ("WARNING", "tutor model unavailable")
    assert (warning.error, warning.status, warning.failures, warning.cause) == (
        "APIStatusError",
        status,
        1,
        cause,
    )
    # Its type and status only: nothing the provider wrote, nothing the student said.
    assert message not in caplog.text and TURN not in caplog.text


async def test_the_line_is_said_once_a_turn_and_again_in_the_next():
    gates, session = ScriptedGates(ALLOW, ALLOW, ALLOW, ALLOW), Session()
    tutor = Tutor(language="es", gates=gates)
    model = Unsteady(
        tries_ran_out(), "Primero.", tries_ran_out(), "Después.", tries_ran_out(), "Otra vez."
    )

    first = await step(tutor, model)
    # The same turn's next step, after a tool: a step that fails is still asked once more.
    second = await step(tutor, model)
    assert await hear(tutor, session, "y ahora")
    third = await step(tutor, model)

    hold_on = REPLIES["hold_on"]["es"]
    assert (first, second, third) == (
        [hold_on, "|", "Primero."],
        ["Después."],
        [hold_on, "|", f"Otra vez. {LINES['es']['unsure'][0]}"],
    )
    assert tutor._failures == 0


async def test_an_early_reply_that_failed_is_asked_again_as_a_new_request():
    model, session = Unsteady(tries_ran_out(), "Muy bien."), Session()
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), early_reply=True)

    said = await answer(tutor, session, model, *the_turn())

    assert ["|" if isinstance(chunk, FlushSentinel) else chunk for chunk in said] == [
        REPLIES["hold_on"]["es"],
        "|",
        f"Muy bien. {LINES['es']['unsure'][0]}",
    ]
    # The early request was taken and failed; the second one was asked anew.
    assert model.asked == 2 and tutor.early_replies == {"used": 1, "dropped": 0}


@pytest.mark.parametrize(
    ("error", "cause"),
    [
        (failed(400, "invalid_request_error", NO_CREDIT), "billing"),
        (failed(400, "invalid_request_error", "messages: roles must alternate"), None),
        (failed(401, "authentication_error"), "authentication"),
        (failed(402, "billing_error"), "billing"),
        (failed(403, "permission_error"), "permission"),
        # A refusal whose body is not the API's JSON is known by its status.
        (APIStatusError("Forbidden (403)", status_code=403, body="<html>"), "permission"),
        (failed(404, "not_found_error"), None),
        (failed(429, "rate_limit_error"), None),
        (failed(529, "overloaded_error"), None),
        (tries_ran_out(529), None),
        (APITimeoutError(), None),
        (NoReplyInTime(), None),
    ],
)
def test_only_a_refused_key_no_credit_or_no_permission_gives_the_model_up_at_once(error, cause):
    assert why_unanswerable(error) == cause


@pytest.mark.parametrize("path", ["spoken", "typed"])
@pytest.mark.parametrize("allowed", [True, False])
async def test_extension_requests_use_the_input_gates_and_never_become_answers(path, allowed):
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW if allowed else HAZARD))
    session, choices = Session(), []

    def accept(text):
        choices.append(text)
        return True

    tutor.accept_extension = accept
    if path == "spoken":
        assert not await hear(tutor, session, "seguir un poco")
    else:
        await type_to(tutor, session, "seguir un poco")
    assert choices == (["seguir un poco"] if allowed else [])
    assert not hasattr(session, "replies_to")
    assert len(session.said) == 1


async def test_an_already_closed_script_ends_after_its_opening_instead_of_taking_questions():
    engine = ScriptedEngine()
    engine._opening = Reply(lines=(Line("Synthetic goodbye."),), closed=True)
    tutor, session = Tutor(language="es", gates=ScriptedGates(), engine=engine), Session()
    session.shutdown = lambda: session.said.append("closed")
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_enter()
    assert session.said == [("Synthetic goodbye.", True, True), "closed"]


# A live tutor keeps its own prompt after the start handoff (#78, #482).
@pytest.mark.parametrize("language", ["es", "en"])
async def test_forgetting_replaces_the_live_prompt_without_restoring_a_blocked_name(language):
    base = "The student's name is Alex.\nUse the method from their school."
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(ALLOW),
        student_name="Alex",
        context=base + "\nPet: Cirrus.",
        context_without_plan=base,
    )
    updates = []

    async def updated(text):
        updates.append(text)

    with patch.object(Tutor, "update_instructions", side_effect=updated):
        await tutor._forget_the_name()
        await tutor.plan("Practice with Cirrus.")
        await tutor.advise("Use the pet.")
        assert "Cirrus" in updates[-1] and "Use the pet." in updates[-1]
        await tutor.forget_plan()
        await tutor.plan("Start with addition.")
        await tutor.advise("Give a smaller example.")
    for text in [*updates[-3:], tutor._base, tutor._instructions_now()]:
        assert "Cirrus" not in text and "Use the pet." not in text and "Alex" not in text
        assert "Use the method from their school." in text
        assert "Do not call the student by name." in text
    assert "Start with addition." in updates[-1] and "Give a smaller example." in updates[-1]


@pytest.mark.parametrize("with_closing_line", [True, False])
async def test_practice_returns_to_regular_teaching_on_the_right_turn(with_closing_line):
    lines = (Line("Done."),) if with_closing_line else ()
    engine = ScriptedEngine([], Reply(lines=lines, resume=True))
    tutor = Tutor(language="es", gates=ScriptedGates(*([ALLOW] * 8)), engine=engine)
    session = Session()
    first, _ = await scripted_turn(tutor, session, "Switch topic")
    assert first == (not with_closing_line)
    second, _ = await scripted_turn(tutor, session, "What now?")
    assert second
    assert engine.heard == ["Switch topic"]
