"""A session ends when its student asks for it, and only then.

The model ends a session with ``end_session``, and code holds the call to what
the student said: words that say goodbye or ask to stop close it at once, with
the fixed farewell; after any other turn the student is asked once, with a
fixed line, and only their answer closes it. Proved on the tool alone and on
whole sessions: the real worker, session, tutor and gates, every provider
stood in for (``fakes``) and the child scripted (``latency_harness``). Every
case here is invented.
"""

import asyncio
import json
import logging
from dataclasses import dataclass
from typing import Any
from unittest.mock import PropertyMock, patch

import latency_harness as harness
import pytest
from fakes import CHILD_WORDS, Delays, Played, TurnPlan, World, words_of
from livekit.agents import ToolResult, llm
from test_tutor import (
    ALLOW,
    ScriptedEngine,
    ScriptedGates,
    Session,
    a_call,
    hear,
    scripted_turn,
    stream,
    tool,
)

from aule_agent.backing import State
from aule_agent.moderation import Action, Decision
from aule_agent.next_step import LINES
from aule_agent.prompts import response_language
from aule_agent.replies import BREAKS, MEANWHILE, REPLIES, RESTS
from aule_agent.tutor import (
    MAY_BE_LEAVING,
    NOT_ENDED,
    SESSION_CLOSING,
    SESSION_GOES_ON,
    STOP_ASKED,
    THEY_ANSWERED,
    Tutor,
    checked,
)


@pytest.fixture(autouse=True)
def no_waiting_for_a_missing_reply(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)


FAST = Delays(scale=0.05)
END = "/v1/agent/session/end"
REPLY = "Muy bien, cuéntame cómo lo pensaste."
# A turn that says they are leaving inside a longer sentence, and one that only
# says they are tired of the topic.
LEAVING = {
    "es": "Ya llegó mi papá y me tengo que ir, cierra la sesión.",
    "en": "My dad is here and I have to go, please close the session.",
}
TIRED_OF_IT = {"es": "Estoy cansada de las fracciones.", "en": "I'm tired of fractions."}


def closing_tutor(language: str, *decisions: Any) -> tuple[Tutor, list[str]]:
    """A tutor whose session can be closed, and each time it was."""
    tutor = Tutor(language=language, gates=ScriptedGates(*decisions))
    closed: list[str] = []
    tutor.on_goodbye = lambda: closed.append("closed")
    return tutor, closed


async def end_session(tutor: Tutor, session: Session) -> Any:
    """The model's call, as the tool answers it, and the line said beside it."""
    # What the turn left running, the report of a missing reply, is over first.
    await asyncio.gather(*list(tutor._watches))
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        result = await tool(tutor, "end_session")({})
        await asyncio.gather(*list(tutor._watches))
    return result


# Regression: #577, feedback from the pilot: a student asked to end the session
# in a longer sentence, was told they were understood, and the session stayed
# open until it asked whether they were still there.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_student_who_asks_to_end_in_a_longer_sentence_closes_the_session(language):
    tutor, closed = closing_tutor(language, ALLOW)
    session = Session()

    # Not a goodbye on its own: the turn goes to the model, which ends the session.
    assert await hear(tutor, session, LEAVING[language])
    result = await end_session(tutor, session)

    assert closed == ["closed"]
    # The call stays in the conversation and asks for no reply: the fixed
    # farewell, which the worker says as it closes, is all the student hears.
    assert result == ToolResult(SESSION_CLOSING, reply_required=False)
    assert session.said == []


# The earlier fault the other way round (#496): the tutor signed off by itself
# minutes into a session. A call nobody's words back ends nothing.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_student_tired_of_the_topic_is_asked_once_and_the_session_stays_open(language):
    tutor, closed = closing_tutor(language, ALLOW)
    session = Session()

    assert await hear(tutor, session, TIRED_OF_IT[language])
    result = await end_session(tutor, session)

    assert closed == []
    assert result == ToolResult(STOP_ASKED, reply_required=False)
    # Asked with a fixed line, kept in the conversation for their answer.
    assert session.said == [(REPLIES["stop_for_today"][language], True, True)]


@pytest.mark.parametrize(("language", "yes"), [("es", "Sí."), ("en", "Yes please.")])
async def test_their_answer_to_whether_to_stop_lets_the_model_end_the_session(language, yes):
    tutor, closed = closing_tutor(language, ALLOW, ALLOW, ALLOW)
    session = Session()
    assert await hear(tutor, session, TIRED_OF_IT[language])
    await end_session(tutor, session)
    asked = llm.ChatContext.empty()
    asked.add_message(role="user", content=TIRED_OF_IT[language])
    asked.add_message(role="assistant", content=REPLIES["stop_for_today"][language])
    await tutor.update_chat_ctx(asked)

    # The model reads their answer: a yes, and it calls end_session again.
    assert await hear(tutor, session, yes)
    assert await end_session(tutor, session) == ToolResult(SESSION_CLOSING, reply_required=False)
    assert closed == ["closed"]

    # The question backs the turn that answers it and no later one.
    asked.add_message(role="user", content=yes)
    asked.add_message(role="assistant", content=REPLY)
    await tutor.update_chat_ctx(asked)
    assert await hear(tutor, session, "Mejor sigamos.")
    assert await end_session(tutor, session) == THEY_ANSWERED
    assert closed == ["closed"]


async def asked_whether_to_stop(tutor: Tutor, session: Session, language: str) -> llm.ChatContext:
    """The conversation once the student was asked whether they want to stop."""
    assert await hear(tutor, session, TIRED_OF_IT[language])
    await end_session(tutor, session)
    asked = llm.ChatContext.empty()
    asked.add_message(role="user", content=TIRED_OF_IT[language])
    asked.add_message(role="assistant", content=REPLIES["stop_for_today"][language])
    await tutor.update_chat_ctx(asked)
    session.said.clear()
    return asked


# Regression: #910. The session closed on a «no, sigamos»: any answer to whether to
# stop backed the model's end. And once they said no they were asked again and
# again, most often in place of being told that they were right.
@pytest.mark.parametrize(
    ("language", "no", "work", "stops"),
    [
        ("es", "No, sigamos.", "5 por 4 son 20.", "Ya no quiero más."),
        ("en", "No, one more?", "5 times 4 is 20.", "I want to stop."),
    ],
)
async def test_a_no_ends_nothing_and_they_are_not_asked_again(language, no, work, stops):
    tutor, closed = closing_tutor(language, *[ALLOW] * 5)
    session = Session()
    talk = await asked_whether_to_stop(tutor, session, language)

    # The model reads that the session goes on, and answers what they said.
    assert await hear(tutor, session, no)
    assert MAY_BE_LEAVING not in tutor._prompt().text
    assert await end_session(tutor, session) == NOT_ENDED
    talk.add_message(role="user", content=no)
    talk.add_message(role="assistant", content=REPLY)
    await tutor.update_chat_ctx(talk)
    assert await hear(tutor, session, work)
    assert await end_session(tutor, session) == THEY_ANSWERED and session.said == []
    # It insists, and it is the second turn in a row: they are given a choice.
    assert await end_session(tutor, session) == ToolResult(SESSION_GOES_ON, reply_required=False)
    assert closed == [] and [line for line, *_ in session.said] == [LINES[language]["over"][0]]
    session.said.clear()

    # Their own words bring it up again: they are asked, and nothing closes.
    assert await hear(tutor, session, stops)
    assert await end_session(tutor, session) == ToolResult(STOP_ASKED, reply_required=False)
    assert closed == [] and len(session.said) == 1

    # And near the end of the time, once the model was sent back to say how it went.
    session.said.clear()
    talk.add_message(role="assistant", content=REPLIES["five_minutes_left"][language])
    await tutor.update_chat_ctx(talk)
    assert await hear(tutor, session, work)
    assert await end_session(tutor, session) == NOT_ENDED and session.said == []
    assert await end_session(tutor, session) == ToolResult(STOP_ASKED, reply_required=False)
    assert closed == [] and len(session.said) == 1


@pytest.mark.parametrize(("language", "said"), [("es", "Mmm."), ("en", "What?")])
async def test_an_unclear_answer_to_whether_to_stop_closes_nothing(language, said):
    tutor, closed = closing_tutor(language, ALLOW, ALLOW)
    session = Session()
    await asked_whether_to_stop(tutor, session, language)

    assert await hear(tutor, session, said)

    assert await end_session(tutor, session) == ToolResult(STOP_ASKED, reply_required=False)
    assert closed == []


# Nor does one to the work, which is not asked about again.
@pytest.mark.parametrize(("language", "said"), [("es", "24"), ("es", "No entiendo."), ("en", "24")])
async def test_an_answer_to_the_work_after_it_goes_on(language, said):
    tutor, closed = closing_tutor(language, ALLOW, ALLOW)
    session = Session()
    await asked_whether_to_stop(tutor, session, language)

    assert await hear(tutor, session, said)

    assert await end_session(tutor, session) == NOT_ENDED and session.said == []
    assert closed == []


# Regression: #910. A yes with something beside it was asked about again without end.
@pytest.mark.parametrize(
    ("language", "first", "second"),
    [
        ("es", "Sí, me gustó lo de hoy.", "Sí, aprendí a restar."),
        ("en", "Yes, that was fun.", "Yes, I learned to subtract."),
    ],
)
async def test_the_same_question_is_never_asked_twice_running(language, first, second):
    tutor, closed = closing_tutor(language, *[ALLOW] * 5)
    session = Session()
    talk = await asked_whether_to_stop(tutor, session, language)

    async def answers(said: str) -> Any:
        assert await hear(tutor, session, said)
        ended = await end_session(tutor, session)
        talk.add_message(role="user", content=said)
        talk.add_message(role="assistant", content=REPLIES["stop_for_today"][language])
        await tutor.update_chat_ctx(talk)
        return ended

    assert await answers(first) == ToolResult(STOP_ASKED, reply_required=False)
    # An answer that is no yes at all begins again.
    assert await answers("Mmm.") == ToolResult(STOP_ASKED, reply_required=False)
    assert await answers(first) == ToolResult(STOP_ASKED, reply_required=False)
    assert closed == []

    assert await answers(second) == ToolResult(SESSION_CLOSING, reply_required=False)
    assert closed == ["closed"]


# Regression: #910. Offered to stop in the model's own words, they took it, and the
# fixed question was asked all the same.
@pytest.mark.parametrize(
    ("language", "offer", "stops", "yes"),
    [
        ("es", "¿Seguimos o paramos aquí?", "Bueno, paramos aquí, gracias.", "Sí."),
        ("en", "Shall we keep going or stop here?", "Okay, we can stop here, it was fun.", "Yes."),
    ],
)
async def test_who_takes_the_tutors_offer_to_stop_is_not_asked_again(language, offer, stops, yes):
    for said, ended in ((stops, SESSION_CLOSING), (yes, STOP_ASKED)):
        tutor, closed = closing_tutor(language, ALLOW)
        session = Session()
        talk = llm.ChatContext.empty()
        talk.add_message(role="assistant", content=offer)
        await tutor.update_chat_ctx(talk)

        assert await hear(tutor, session, said)

        assert await end_session(tutor, session) == ToolResult(ended, reply_required=False)
        assert closed == (["closed"] if said == stops else [])


@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_turn_that_may_be_leaving_tells_the_model_so_in_that_turns_notes_alone(language):
    tutor, _ = closing_tutor(language, ALLOW, ALLOW)
    session = Session()
    usual = tutor._prompt()
    assert MAY_BE_LEAVING not in usual.text

    assert await hear(tutor, session, LEAVING[language])
    told = tutor._prompt()
    # Among the notes, before the language rule, which stays the last instruction.
    assert told.notes == f"{MAY_BE_LEAVING}\n\n{response_language(language)}"
    # The rules and the student's part, which the prompt cache keeps, are untouched.
    assert (told.rules, told.student) == (usual.rules, usual.student)

    # Answered, the note is gone; and a turn that says nothing of leaving has none.
    await end_session(tutor, session)
    assert MAY_BE_LEAVING not in tutor._prompt().text
    assert await hear(tutor, session, TIRED_OF_IT[language])
    assert MAY_BE_LEAVING not in tutor._prompt().text


# Regression: #954. «¿Ya puedo irme?» went to the model, which said that the session went
# on, even after an earlier no to whether to stop.
@pytest.mark.parametrize(
    ("language", "no", "asks"),
    [
        ("es", "No, quiero practicar más.", "Ya me cansé mucho, ¿ya puedo irme?"),
        ("es", "No, sigamos.", "¿No puedo irme ya? porfa"),
        ("en", "No, one more?", "I'm tired, can I go now?"),
    ],
)
async def test_a_student_who_asks_whether_they_may_leave_is_let_go(language, no, asks):
    tutor, closed = closing_tutor(language, ALLOW, ALLOW, ALLOW)
    session = Session()
    talk = await asked_whether_to_stop(tutor, session, language)
    assert await hear(tutor, session, no)
    talk.add_message(role="assistant", content=REPLY)
    await tutor.update_chat_ctx(talk)

    # The model is not asked, and the fixed farewell is all they hear.
    assert not await hear(tutor, session, asks)
    assert closed == ["closed"] and session.said == []


@pytest.mark.parametrize(
    ("language", "asks", "again"),
    [
        ("es", "¿Podemos parar aquí? Mañana sigo con la 7.", "¿Puedo parar ya?"),
        ("en", "Can we stop here? I'll do number 7 tomorrow.", "Can I stop now?"),
    ],
)
async def test_a_student_who_asks_to_stop_is_asked_at_once_with_the_fixed_line(
    language, asks, again
):
    tutor, closed = closing_tutor(language, ALLOW, ALLOW)
    session = Session()

    assert not await hear(tutor, session, asks)

    assert session.said == [(REPLIES["stop_for_today"][language], True, True)]
    assert closed == [] and tutor.asked_to_stop
    # What they said stays in the conversation.
    kept = [item for item in tutor.chat_ctx.items if item.type == "message"]
    assert [item.text_content for item in kept] == [asks]

    # To ask for it again is to answer yes.
    asked = llm.ChatContext.empty()
    asked.add_message(role="assistant", content=REPLIES["stop_for_today"][language])
    await tutor.update_chat_ctx(asked)
    assert not await hear(tutor, session, again)
    assert closed == ["closed"] and len(session.said) == 1


async def test_a_turn_the_gates_stop_is_no_request_to_leave():
    tutor, closed = closing_tutor("es", Decision(Action.REDIRECT, "clarify"))
    session = Session()

    assert not await hear(tutor, session, "¿Ya puedo irme?")

    assert closed == [] and REPLIES["clarify"]["es"] in [line for line, *_ in session.said]
    assert REPLIES["stop_for_today"]["es"] not in [line for line, *_ in session.said]


# The model's words, or none, never send back to the work who wants to leave.
@pytest.mark.parametrize("written", ["Lo siento, la sesión sigue un momento más.", ""])
async def test_a_reply_that_keeps_them_gives_way_to_the_question(written):
    tutor, closed = closing_tutor("es", ALLOW)
    session = Session()
    assert await hear(tutor, session, LEAVING["es"])
    turn = tutor._turn

    if written:
        said = tutor._backed(turn, State(), written)
    else:
        said = tutor._unanswered(None, written, False)

    assert said == REPLIES["stop_for_today"]["es"]
    assert closed == [] and tutor.asked_to_stop


async def test_a_second_call_in_a_turn_and_a_tutor_with_no_session_to_close_end_nothing():
    tutor, closed = closing_tutor("es", ALLOW)
    session = Session()
    assert await hear(tutor, session, LEAVING["es"])

    await end_session(tutor, session)
    assert await end_session(tutor, session) == SESSION_GOES_ON
    assert closed == ["closed"]

    alone = Tutor(language="es", gates=ScriptedGates(ALLOW))
    assert await hear(alone, session, LEAVING["es"])
    assert await end_session(alone, session) == SESSION_GOES_ON
    assert session.said == []


async def test_in_a_session_the_engine_runs_words_that_say_goodbye_close_it_and_nothing_is_asked():
    # The engine leaves both turns to the model (it answers neither).
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), engine=ScriptedEngine())
    closed: list[str] = []
    tutor.on_goodbye = lambda: closed.append("closed")
    session = Session()

    # Only the engine asks in its session, and it would read the answer as one
    # to its own question: a call nobody's words back is told the session goes on.
    assert (await scripted_turn(tutor, session, TIRED_OF_IT["es"]))[0]
    assert await end_session(tutor, session) == SESSION_GOES_ON
    assert closed == [] and session.said == []

    assert (await scripted_turn(tutor, session, LEAVING["es"]))[0]
    assert await end_session(tutor, session) == ToolResult(SESSION_CLOSING, reply_required=False)
    assert closed == ["closed"] and session.said == []


async def test_the_step_that_ends_the_session_says_no_line_and_nothing_of_the_models():
    gates, call = ScriptedGates(), a_call("end_session")
    written = stream("¡Chau! Que descanses.", call)

    released = [chunk async for chunk in checked(written, gates, "es", lambda: "A ver.")]

    # No "a ver" before a farewell, and the model's own goodbye is not said.
    assert released == [call] and gates.spoken_texts == []
    # Beside another tool the line is said as for any step that works.
    both = stream(a_call("show"), call)
    assert [c async for c in checked(both, gates, "es", lambda: "A ver.")][0] == "A ver."


def test_the_tool_takes_no_argument_and_the_question_exists_in_both_languages():
    schema = tool(Tutor(language="es", gates=ScriptedGates()), "end_session").info.raw_schema
    assert schema["parameters"] == {"type": "object", "properties": {}}
    # What backs an end is read from the student's turn, never told by the model.
    assert "never on your own" in schema["description"]
    for language in ("es", "en"):
        assert REPLIES["stop_for_today"][language].endswith("?")


# --- whole sessions -----------------------------------------------------------


@dataclass
class Run:
    world: World
    results: list[harness.TurnResult]
    lines: list[str]

    def logged(self, message: str) -> list[dict[str, Any]]:
        return [record for line in self.lines if (record := json.loads(line))["message"] == message]

    def end_reason(self) -> str | None:
        (body,) = [body for _, path, body in self.world.platform_calls if path == END]
        return body.get("end_reason")


def run(*turns: tuple[str, TurnPlan], alone: bool = False, break_after: str | None = None) -> Run:
    """One session in which the child says each of ``turns`` and the model
    answers it as planned. ``alone``: and says no synthetic words with it.
    ``break_after``: the words after which the platform offers a break."""

    async def session() -> Run:
        records = harness.Records()
        root = logging.getLogger()
        level = root.level
        root.addHandler(records)
        root.setLevel(logging.INFO)
        try:
            with harness.offline():
                world = World(seed=13, delays=FAST)
                world.platform.break_after = break_after
                planned = []
                for number, (extra, plan) in enumerate(turns, start=1):
                    words = extra if alone else words_of(number, extra)
                    world.plans[words] = plan
                    planned.append(harness.Turn(number, "reply", words, 0.4, 0.1))
                done = await harness.run_session(world, planned)
        finally:
            root.removeHandler(records)
            root.setLevel(level)
        return Run(done.world, done.results, records.lines)

    return asyncio.run(session())


def heard(segments: list[Played]) -> str:
    return " ".join(" ".join(text for segment in segments for text in segment.texts).split())


def spoken(key: str) -> str:
    return " ".join(REPLIES[key]["es"].split())


ENDS = TurnPlan(reply="", tool="end_session", preamble="¡Chau! Que descanses.")


@pytest.fixture(scope="module")
def left() -> Run:
    """A student who says they have to go, in a longer sentence."""
    return run(("ya llegó mi papá y me tengo que ir, cierra la sesión", ENDS))


@pytest.fixture(scope="module")
def asked_first() -> Run:
    """A student tired of the topic: asked whether to stop, they say no, the
    work goes on, and a later yes to the same question ends the session."""
    return run(
        ("estoy cansada de las fracciones", ENDS),
        ("no, mejor sigamos", TurnPlan(reply=REPLY)),
        ("ya no quiero más", ENDS),
        ("sí", ENDS),
        alone=True,
    )


# The model that ends a session whatever it is told, and then answers.
INSISTS = TurnPlan(reply=REPLY, tool="end_session", preamble="¡Chau! Que descanses.")


@pytest.fixture(scope="module")
def stayed() -> Run:
    """A student who says no to whether to stop, with a model that ends the
    session in that turn and in the next."""
    return run(
        ("estoy cansada de las fracciones", ENDS),
        ("no, sigamos", INSISTS),
        ("cinco por cuatro son veinte", INSISTS),
        alone=True,
    )


def test_in_a_session_a_student_who_has_to_go_hears_the_farewell_and_it_closes(left):
    (turn,) = left.results

    # The farewell alone: no line while a tool works, nothing the model wrote.
    assert heard(turn.played) == spoken("farewell")
    assert len(turn.calls) == 1 and turn.calls[0].tool_calls == ["end_session"]
    assert left.world.session.shutdown_asked
    assert left.end_reason() == "child_ended"
    assert left.world.metrics["closed_after_goodbye"] == 1
    (told,) = left.logged("the model asked to end the session")
    assert told["backed"] is True
    # Counts and identifiers only: nothing of what the child said is logged.
    assert not [line for line in left.lines if CHILD_WORDS in line or "papá" in line]


def test_in_a_session_only_the_students_yes_ends_it_when_they_did_not_ask(asked_first):
    tired, no, again, yes = asked_first.results

    # Asked with the fixed line, and the session goes on with their no.
    assert heard(tired.played) == spoken("stop_for_today")
    assert heard(no.played) == " ".join(REPLY.split())
    # A later call their words do not back asks again: the earlier question
    # backs only the turn that answered it.
    assert heard(again.played) == spoken("stop_for_today")
    assert heard(yes.played) == spoken("farewell")
    assert asked_first.world.session.shutdown_asked and asked_first.end_reason() == "child_ended"
    backed = [told["backed"] for told in asked_first.logged("the model asked to end the session")]
    assert backed == [False, False, True]
    said = heard([segment for turn in asked_first.results for segment in turn.played])
    assert not [key for key in MEANWHILE if spoken(key) in said]


# Regression: #910. The break that the platform offers for the turn in which they
# leave was said after the farewell.
def test_in_a_session_no_break_is_offered_to_a_student_who_has_said_goodbye():
    said = "ya llegó mi papá y me tengo que ir, cierra la sesión"
    left = run((said, ENDS), alone=True, break_after=said)

    # Offered, and not said.
    assert left.world.platform._break_due
    everything = heard(left.world.played)
    assert everything.endswith(spoken("farewell"))
    assert not [key for key in (*BREAKS, *RESTS) if spoken(key) in everything]
    assert left.world.session.shutdown_asked and left.end_reason() == "child_ended"


# Regression: #950. A yes with its reason was asked about again, and a break offered
# right after the question.
def test_in_a_session_a_yes_with_its_reason_ends_it_and_no_break_is_offered():
    tired = "estoy cansada de las fracciones"
    ended = run(
        (tired, ENDS), ("ya porfa, estoy cansada jaja", ENDS), alone=True, break_after=tired
    )

    asked, yes = ended.results
    assert ended.world.platform._break_due
    assert heard(asked.played) == spoken("stop_for_today")
    assert heard(yes.played) == spoken("farewell")
    everything = heard(ended.world.played)
    assert not [key for key in (*BREAKS, *RESTS) if spoken(key) in everything]
    assert ended.world.session.shutdown_asked and ended.end_reason() == "child_ended"


# Regression: #910.
def test_in_a_session_a_no_keeps_it_open_and_they_hear_a_reply(stayed):
    asked, no, work = stayed.results

    assert heard(asked.played) == spoken("stop_for_today")
    assert heard(no.played) == heard(work.played) == " ".join(REPLY.split())
    assert stayed.world.metrics["closed_after_goodbye"] == 0
    assert len(stayed.logged("an end nothing backed goes on")) == 2
