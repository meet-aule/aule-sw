"""The tutor: what it is told to be, and where the gates and the camera plug in."""

import asyncio
import contextlib
import contextvars
import itertools
import json
import logging
import re
import string
import time
from collections.abc import (
    AsyncGenerator,
    AsyncIterable,
    AsyncIterator,
    Awaitable,
    Callable,
    Coroutine,
    Mapping,
    Sequence,
)
from dataclasses import dataclass, replace
from functools import partial
from types import ModuleType
from typing import Any, Protocol

import numpy as np
from livekit import rtc
from livekit.agents import (
    Agent,
    APIConnectOptions,
    APIError,
    APIStatusError,
    FlushSentinel,
    ModelSettings,
    RunContext,
    StopResponse,
    ToolResult,
    function_tool,
    llm,
    stt,
    tokenize,
    tts,
    utils,
)
from livekit.agents.types import NOT_GIVEN, USERDATA_TIMED_TRANSCRIPT
from livekit.agents.voice import AgentSession, SpeechHandle
from livekit.agents.voice.generation import (
    INSTRUCTIONS_MESSAGE_ID,
    mark_instructions_cache_boundary,
)

from . import (
    answers,
    anybody,
    arrange,
    asking,
    backing,
    bars,
    board,
    board_answers,
    board_choices,
    board_refresh,
    brief,
    chart_tables,
    choices,
    claims,
    closing,
    columns,
    comparison,
    depiction,
    drawn_groups,
    drill,
    equal_groups,
    farewell,
    granted,
    groups,
    homework_math,
    homework_sheet,
    interview,
    mascot_voice,
    means,
    next_step,
    not_yet,
    notice,
    powers,
    prices,
    right_answer,
    said_again,
    sequences,
    standing,
    visuals,
)
from .experiments import Experiment
from .family import Family, care_notes
from .family import notes as family_notes
from .greetings import greeting as written_greeting
from .homework import Reading
from .moderation import Decision
from .observability import TURN, new_turn
from .pace import requests_extension, says_tired
from .practice_help import Guidance
from .prompts import CHECKING, INSTRUCTIONS, PACED, SCREEN, response_language
from .providers import (
    DECLINED,
    EARLY,
    REQUEST,
    SILENT_TOOLS,
    TOOL_STARTED,
    WARMING,
    Early,
    Prompt,
)
from .replies import ADULT_HELP_SEQUENCE, ANSWERABLE, CARING, MEANWHILE, REPLIES, reply
from .review import NOT_THAT_ONE, SETTLED, SOLVED, WHAT_NOW, Passed, Review, is_lost
from .safety import AFTER_A_CARING_LINE, MAX_TUTOR_LINE_CHARS, Gates
from .script import Awaits, Engine, Line, Reply, Reviewed
from .timing import Timing
from .unsaid import without_our_checks, without_our_notes

logger = logging.getLogger("aule.agent.tutor")

# Sends one visual to the student's screen.
Show = Callable[[dict[str, Any]], Awaitable[None]]
# Puts answers the student can tap under the question just asked (``choices``).
Offer = Callable[[dict[str, Any]], Coroutine[Any, Any, None]]
# Tells the screen that the answer just given was checked and found right (``right_answer``).
Right = Callable[[dict[str, Any]], Coroutine[Any, Any, None]]
# Tells the screen that the answer just given was checked and is not right yet (``not_yet``).
NotYet = Callable[[dict[str, Any]], Coroutine[Any, Any, None]]
# Tells the screen that the line said next is a standing notice (``notice``).
Notify = Callable[[dict[str, Any]], Coroutine[Any, Any, None]]


@dataclass(frozen=True)
class OpenExercise:
    """The exercise the checker has open: its id there, the expression as
    the tutor posed it, and whether the tutor is set to work on something
    else first: a worked example with other numbers, which the platform asks
    for after the last hint. What the student says meanwhile answers that,
    until the exercise is posed again."""

    id: int
    expression: str
    aside: bool = False
    probe: bool = False
    # The problem is the student's own (``claims.brought``): the platform
    # tells right from wrong for it, and its steps are verified in code too.
    brought: bool = False


class Checker(Protocol):
    """Checks the student's answers without the model: the platform."""

    # The exercise open now, as the checker last said; None when none is.
    exercise: OpenExercise | None
    # Whether the answer it judged last was found right, a probe's included.
    # False until one is, and a stand-in that leaves it out is read as saying so.
    right: bool
    # Whether that right answer was to a question that finds the level.
    light: bool
    # Whether it found that answer wrong, on an exercise that is no question
    # to find the level. A stand-in that leaves it out is read as saying no.
    wrong: bool

    async def pose(
        self, expression: str, skill_id: str | None, form: str | None, *, brought: bool = False
    ) -> str | None: ...

    async def answer(self, said: str) -> str | None: ...

    async def verify_homework(
        self, expression: str, cross_check: str, proposed: str
    ) -> bool | None: ...

    async def read_homework(self, said: str) -> str | None: ...

    async def check_board(
        self, typed: bool, items: Sequence[Mapping[str, object]]
    ) -> board_answers.checks.BoardCheck | None: ...


class Reader(Protocol):
    """Reads what a photo of the homework shows, for the engine:
    ``homework.HomeworkReader``."""

    async def read(self, frame: rtc.VideoFrame) -> Reading: ...


# The two checking tools as the model sees them. Written out by hand: a schema
# derived from optional Python arguments declares them nullable, and the
# model's API refuses an enum on a nullable type.
POSE_EXERCISE: dict[str, Any] = {
    "name": "pose_exercise",
    "description": (
        "Register each new computation you ask the student, before you ask it: the first, every "
        "next one and a word problem's operation, but not a step of the open one. Their answers "
        "are then checked in code with exact arithmetic, and a right one is marked on their "
        "screen. One exercise is open at a "
        "time: a new one leaves the last behind, and the open one registered again changes "
        "nothing. Not for a worked example you solve yourself. Returns how to open the "
        "exercise, or that it cannot be checked, and then you carry on without checking. "
        "Never returns its answer."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "expression": {
                "type": "string",
                "description": (
                    "The computation as on a board: '3/4 + 1/8'; in algebra '2x + 3 = 11', "
                    "'(x + 2)(x - 3)' to expand, 'x^2 - 5x + 6' to factor, "
                    "'x + y = 10; x - y = 2', '3x^2 - 1 para x = 2'."
                ),
            },
            "skill_id": {
                "type": "string",
                "description": (
                    "The skill id the session plan names for this exercise, unchanged. Leave "
                    "it out when the plan names none: an id that is not in the curriculum "
                    "counts as none."
                ),
            },
            "form": {
                "type": "string",
                "enum": ["any", "simplified", "mixed"],
                "description": (
                    "The form a right answer must take: any (the default), simplified "
                    "(lowest terms) or mixed (a mixed number such as 1 1/2)."
                ),
            },
        },
        "required": ["expression"],
    },
}
# English pronunciation practice: the sentence is registered, the student says
# it, and their voice is measured (see ``drill``), not judged by the model.
POSE_PHRASE: dict[str, Any] = {
    "name": "pose_phrase",
    "description": (
        "In English speaking practice, register the short English sentence you are about to ask "
        "the student to say back, e.g. 'Is it raining?'. Their voice is then measured to tell "
        "whether it went up or down at the end."
    ),
    "parameters": {
        "type": "object",
        "properties": {"sentence": {"type": "string"}},
        "required": ["sentence"],
    },
}
CHECK_PHRASE: dict[str, Any] = {
    "name": "check_phrase",
    "description": (
        "After the student has said the registered sentence aloud: whether their voice went up or "
        "down at the end as it should, and what to tell them."
    ),
    "parameters": {"type": "object", "properties": {}},
}
CHECK_ANSWER: dict[str, Any] = {
    "name": "check_answer",
    "description": (
        "Check the student's answer to the exercise registered with pose_exercise, in code "
        "with exact arithmetic. Use it each time they answer that exercise, unless a "
        "check_answer result for that answer is already in the conversation. Not for an "
        "answer to a smaller step you asked. Returns the verdict (right, not yet, right amount "
        "in the wrong form, or not an answer to this exercise) and what to do next. A result "
        "that says it is not verifiable is no verdict. Never returns the exercise's answer."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "said": {
                "type": "string",
                "description": (
                    "Their answer in digits, as they gave it ('3/4', '1 1/2', '-2', 'x = 4'), "
                    'or "I don\'t know" when they say so.'
                ),
            }
        },
        "required": ["said"],
    },
}
# How the model ends a session the student asked to end. It takes nothing: what
# the student said is read in code (``Tutor._end_asked``), never told by the model.
END_SESSION: dict[str, Any] = {
    "name": "end_session",
    "description": (
        "End the session because the student asked to stop for today or has to leave. It says "
        "goodbye and closes, or asks them first when their words were not clear: say and ask "
        "nothing yourself. Not for a short break or for being tired of a topic, and never on "
        "your own."
    ),
    "parameters": {"type": "object", "properties": {}},
}

# What the model reads when an exercise or an answer could not be checked:
# refused, unreachable or nothing registered. It is never a verdict: on
# 2026-11-30 "Not checked: carry on by yourself." was carried on as "not yet"
# to a right answer.
UNCHECKED = (
    "Not verifiable: nothing could check this, so it is no verdict. Never tell them it is "
    'wrong or "not yet" unless you have worked it through with them step by step.'
)
# Where the board is when the drawing of the exam's question at hand is to go up again.
NOT_UP = (-1, "question")
RIGHT_IN_THE_EXAM = "Right: that is the answer of the exam question."
RIGHT_OF_ONE_LIKE_IT = "Right: that is the answer of the one more like the exam question."
# What the model reads of its end_session, kept in the conversation with no
# reply asked for it: the fixed line that follows is all the student hears.
SESSION_CLOSING = "The session is closing: the goodbye is said for you."
STOP_ASKED = (
    "Not ended: they did not clearly ask for it, so they are being asked whether they want to "
    "stop for today. If they answer yes, call end_session again; otherwise carry on."
)
# And when it ends nothing: no session to close here, or already answered this turn.
SESSION_GOES_ON = "Nothing was closed: carry on with the work."
# To one that nothing in their words backs, when asking whether to stop is out of place.
NOT_ENDED = (
    "Not ended: without this tool, answer what they have just said and carry on with the work."
)
# The same when they have just answered the tutor, in words that code does not judge.
THEY_ANSWERED = (
    "Not ended: they have just answered what you asked. Without this tool, tell them first how it "
    "went, and then go on with the next step."
)
# What the model reads, among the notes of that turn alone, when the student's
# words may say they are leaving or yes to whether to stop: in a pilot session
# such a turn was answered with understanding, and the session stayed open.
MAY_BE_LEAVING = (
    "The student's last words may say they are leaving or want to stop. If they do, call "
    "end_session now and write nothing; if they do not, carry on."
)
# And in the turn alone in which they answer the choice code gave them (``next_step.WAYS_OUT``).
CHOSEN = {
    "": "",
    "drawing": (
        "They chose to see it drawn. With show, draw the work they are stuck on, and nothing that "
        "gives its answer away. Then ask one short question about the drawing."
    ),
    "other": (
        "They chose to do something else. Leave the exercise they were on, and give them now "
        "another short one, of the kind they ask for. Do not end the session."
    ),
    "stay": (
        "They chose to stay with the work they were on, or with the one they name. In this one "
        "reply explain or draw it in another way, and end with one short question about it. Do "
        "not offer other work nor end the session."
    ),
}
# And of who said no to leaving the exam's question and is still stuck at it: what its reply
# brings (``Review.brings``), which may be nothing that it said already.
BRINGS = {
    "": "",
    "drawing": (
        "They want to stay with this question and are still stuck at it. Say nothing that you "
        "said in your last replies. With show, draw it in a way they have not seen, and nothing "
        "that gives its answer away. Then ask one short question about the drawing."
    ),
    "step": (
        "They want to stay with this question and are still stuck at it. Say nothing that you "
        "said in your last replies, nor ask it again: ask one smaller step of it, in a way that "
        "you have not tried yet. Do not put the question off nor end the session."
    ),
}
SAY_IT_ANEW = (
    "Not yet: you have just said this to them, in the same words. Say something else that takes "
    "them on, in one or two short sentences, and end with what they are to do now."
)
# What the model reads when what is left of its reply points at what was left out of it
# (``standing``).
SAY_IT_WHOLE = (
    "Not yet: part of this reply is not said, as a goodbye, a summary of the day or what their "
    "screen does not show, and the rest points at it. Write it again in one or two short "
    "sentences, name what it speaks of, and end with what they are to do now."
)
# And when they want one more exercise and it closes, or asks them what to work on.
ANOTHER_ONE = (
    "Not yet: they have just said that they want another exercise. Give it to them now, in one or "
    "two short sentences, with other numbers than any before. Do not close, nor ask for a topic."
)
# What the model reads when its reply to an answer that code found right does
# not say so (``Tutor._says_it_is_right``).
SAY_IT_IS_RIGHT = (
    "Not yet: they have just answered right, checked in code, and this reply does not say so. "
    "Say it first in one short sentence, and then go on."
)
# What the model reads when its reply was a note of its own on our check, or explained the
# work in the other language, and nothing else (``unsaid.without_our_notes``).
SAY_IT_TO_THEM = (
    "Not yet: this reply is a note to yourself. Write only what the student should hear, in the "
    "response language, and mention no check."
)
# How many of the last messages name the operations at hand (``claims``).
WORK_AT_HAND_MESSAGES = 12
# How a check or a pose made in code starts its call id, to tell it from the
# model's own.
CHECKED_IN_CODE = "aule_check_"
# How long a turn waits for the screen to be told its answer was found right
# (``Tutor._found_right``), or not right yet (``Tutor._found_not_yet``): the
# message leaves in a few milliseconds, and one that does not is given up, so
# it never holds the reply back.
RIGHT_SEND_SECONDS = 0.3


@dataclass(frozen=True)
class TurnCheck:
    """How the student's turn was checked, never with their words.

    ``kind`` is how code read the turn against the exercise open once it
    passed the gates (see ``answers``); None when none was open. ``told`` is
    what the checker said, None while nobody asked it. ``by`` says who asked
    it: "code" after the gates, "pose" right after the exercise the turn
    brought was posed, "model" with its own call, and "reused" for each
    later call of the model that got the same answer back.
    """

    kind: answers.Kind | None = None
    exercise: int | None = None
    told: str | None = None
    by: tuple[str, ...] = ()


@dataclass
class _Turn:
    """One turn of the student, as far as checking it goes: in memory only,
    and each turn its own, so a turn that overlaps the next one (a message
    typed while a spoken turn is checked) never writes into it."""

    # The turn before it never reached the model, or the tutor's last line was
    # a fixed one: what the student says now answers that, not the exercise.
    after_a_stop: bool = False
    # Whether it passed every input gate.
    passed: bool = False
    # Its words, once they passed every gate, when they may be checked.
    words: str = ""
    # Permission for this turn alone. A new scripted turn cannot inherit it.
    aside: interview.Stage | None = None
    # The question ``words`` answer, for the model that asks about a story.
    asked: str = ""
    # The program's own question about a story, said when the model's is not.
    fallback: str = ""
    guidance: Guidance | None = None
    check: TurnCheck | None = None
    practice_note: str = ""
    view: board.View | None = None
    board_read: bool = False
    board_reply: str = ""
    homework_proposal: homework_math.Proposal | None = None
    # What the homework verifier found for it, worked out before the turn
    # joins the conversation.
    homework_reply: str = ""
    # What code verified of the turn, as the platform takes it with the turn.
    reported: tuple[dict[str, object], ...] = ()
    # What they stated that code verified, with no exercise to check it against.
    verified: claims.Checked = claims.Checked()
    board_help: str = "explain"
    # Only the shape, selected after the input gates even without an exercise checker.
    example: depiction.Thing | None = None
    # What its words ask to see that the drawing up does not show
    # (``depiction.wanted``), and whether a drawing that does not show it was
    # refused: once a turn, so the model's second call goes through. One of a question
    # of the exam already behind (``Review.put_again``) is refused by that same once.
    wanted: depiction.Wanted | None = None
    wanted_refused: bool = False
    # The days or months its words ask a chart for (``groups``). A chart short
    # of them is refused in the same way, and by the same once.
    groups: tuple[tuple[str, ...], ...] = ()
    # Whether the student wants a table, or has one on their page (``chart_tables``); None
    # when it was not read. Any other, of the chart's own numbers, is refused in the same way
    # too; and what the reply then says of it is said of the chart.
    wants_table: bool | None = None
    table_refused: bool = False
    # The bars of the chart up that its words misread (``granted``), which its reply
    # does not say are so.
    misread: granted.Misread | None = None
    # How its sum is read when one number of it may have been heard wrong, as its result is
    # the answer (``claims.misheard``), and what the model reads of that. Never of a typed turn.
    meant: str | None = None
    heard_wrong: str = ""
    typed: bool = False
    # And those that the turn before it misread: «esa barra» is one of them, in this
    # turn alone (``bars.asks_again``).
    that: tuple[bars.Bar, ...] = ()
    board_legacy: bool = False
    board_interrupted: bool = False
    board_used: bool = False
    # The exercise posed after this turn's drawing: when it is another one it
    # may have a drawing too (``Tutor._drawn_already``).
    posed_over: str = ""
    # Whether the board is being asked when it can take what it is owed (``_Owed``).
    board_watched: bool = False
    # The drawing taken off in it, as another exercise was asked (``backing``).
    cleared: Mapping[str, object] | None = None
    request_display: bool = False
    written_rectangle: tuple[int, int, str] | None = None
    # Whether the screen was told this turn's answer was found right: once a turn.
    right_told: bool = False
    # Whether all they read off the chart up, or wrote of the groups asked, was right, which
    # the screen does not mark.
    read_right: bool = False
    # What the student answered, once code found it right and until a reply says
    # so (``Tutor._says_it_is_right``); None when there is nothing to say.
    to_tell: str | None = None
    # Whether a reply to it has said so, of the exam's own question too.
    said_right: bool = False
    # What they write of the equal groups asked, with no result to verify (``claims.written``).
    written: claims.Written | None = None
    # The step of the exercise open that it answers, worked out by columns when it can be
    # (``columns``): then only the whole result goes to the platform.
    step: columns.Step | None = None
    # Or that it is not right yet: once a turn too, and never after a right one.
    not_yet_told: bool = False
    # The result in it that the platform found wrong, as those that code works out.
    judged_wrong: claims.Slip | None = None
    # Whether a reply to it was asked again (``Tutor._backed``): once a turn.
    asked_again: bool = False
    # Whether its words say goodbye or ask to end the session, or say yes to
    # the tutor's question whether to stop: the model may then end the session.
    leaving: bool = False
    # Whether they bring up stopping at all: they may then be asked about it.
    may_stop: bool = False
    # Whether it answers the work and not the tutor's question whether to stop.
    to_the_work: bool = False
    # Whether the model's end_session was answered in it: once a turn.
    end_asked: bool = False
    # How many turns in a row, with this one, had an end refused outside the exam, and how
    # many had before it; and whether it ends with a choice in place of the next refusal.
    refused: int = 0
    refused_before: int = 0
    way_out: bool = False
    # What they chose, when the turn before gave them a choice (``after_a_way_out``), and
    # whether they chose in that one: no choice is given them again.
    chose: next_step.Choice = ""
    after_a_way_out: bool = False
    after_choosing: bool = False
    # Whether they went on with the work when they were asked whether to stop.
    went_on: bool = False
    # And whether it ends with the fixed question whether they want to stop.
    asked_to_stop: bool = False
    # Whether they ask for one more first: it is not the turn to stop in.
    one_more: bool = False
    # Whether they ask for more work, or for other work (``next_step.wants_more``).
    wants_more: bool = False
    # Whether all it does is ask if their answer is right (``next_step.asks_if_right``),
    # and whether code had found it so: in the turn before, or before others that only ask.
    asks_if_right: bool = False
    right_before: bool = False
    # Whether it answers what the tutor asked just before, with a number or without
    # (``next_step.answers_it``), and whether an end was refused in it for that.
    answers_it: bool = False
    goes_on: bool = False
    # Whether an end was refused in it, so that its reply says first that they are right.
    told_first: bool = False
    # The sum that is right, when they counted up to the answer: «5, 10, 15, 20, son 20».
    counted: str = ""
    # The line said after its reply, which left them nothing to do (``next_step``).
    then: str = ""
    # What was left out of its reply, as said just before, and out of the one before it
    # (``said_again``): a model that writes the same each time has it said once.
    left_out: str = ""
    left_out_before: str = ""
    # Its reply before it was said short (``Tutor._short``): what is left out
    # may be what names the exam's question it asks about.
    wrote: str = ""
    # Where the session over their exam is with this turn read (``review``).
    # Read before the gates, so that a reply asked meanwhile has the same notes;
    # it is the session's only once the turn passes them.
    review: Review | None = None
    # Whether what they answer in it is the exam's; None until it is asked. Only
    # ``Tutor._is_of_the_exam`` reads or fills it.
    of_the_exam: bool | None = None
    # Its words, to know whether they ask for a question of the exam already behind.
    heard: str = ""
    # The exercise open that it does not answer: the tutor had asked another since
    # (``board_refresh.left_behind``), and the platform's verdict is of that one.
    left_behind: int | None = None
    # Whether it answers the greeting, which asks about their day.
    tells_their_day: bool = False
    # Whether the tutor was held to the exam's question in it (``_skips_ahead``).
    held_to_it: bool = False
    # The model's reply to it, once it may be said and before the conversation has it.
    approved: str = ""
    # Whether it is no turn of the student's but «Actualizar pizarra», for the model to
    # put up what it asked last (``board_refresh``): it checks and poses nothing.
    to_show: bool = False
    # What code says to it over the exam, and where the session is once that is
    # said (``Review.follows``): not before, as it may never be.
    exam_reply: str = ""
    follows: Review | None = None

    @property
    def answered_right(self) -> bool:
        """Whether code found right what they answer in it, or what it asks about."""
        return self.right_told or (self.asks_if_right and self.right_before)

    @property
    def refused_in_a_row(self) -> int:
        """How many turns in a row had an end refused, for the next one: a right answer and
        a choice, given or answered, start them again."""
        return 0 if self.way_out or self.answered_right or self.chose else self.refused

    @property
    def has_chosen(self) -> bool:
        """Whether they answered a choice, in it or in the turn before."""
        return bool(self.chose) or self.after_choosing


@dataclass(frozen=True, eq=False)
class _Owed:
    """A change the student's board has yet to take, from ``turn``: as it is
    sent, and the drawing it leaves up, None when it only takes one off.
    ``step`` says that the exam went on to a step with no drawing, and ``waits``
    that it goes only once the student leaves the board alone."""

    turn: _Turn
    change: dict[str, Any]
    drawn: dict[str, object] | None = None
    step: bool = False
    waits: bool = False


# The student's turn that the reply running now answers, with the tutor it
# belongs to. Set as each turn begins (``Tutor._starts_a_turn``): LiveKit asks
# a spoken turn's reply in the task that awaited ``on_user_turn_completed``,
# and a typed turn's or the button's where ``generate_reply`` is called, and
# the tasks of that reply and of its tools start from a copy of that context.
# So a reply's tools read its own turn, however many turns begin after it.
_ANSWERING: contextvars.ContextVar[tuple[object, _Turn] | None] = contextvars.ContextVar(
    "aule_answering", default=None
)


# The fixed lines that are not part of the work: a gate's reply, the clock, a
# break, the pace of the session. "No sé" after one of them answers that line.
_OF_THE_WORK = (*MEANWHILE, "look_at_screen", "look_at_that_bar")
_NOT_THE_WORK = tuple(key for key in REPLIES if key not in _OF_THE_WORK)
# The clock's lines that say the end is near (``pace``). Once one was said, the
# tutor may sum up the work and say goodbye.
_END_NEAR = ("primary_wrap_up", "primary_finish_exercise", "five_minutes_left", "two_minutes_left")


# How long after a turn the student may hear nothing before a fixed line goes on
# (``_goes_on_if_nothing_is_heard``). A reply normally starts within four seconds; the
# model may have begun it before the turn was accepted, hence the allowance.
NO_REPLY_SECONDS = 10.0
EARLY_REPLY_SECONDS = 5.0
# How long one step of the model may take: a step not over by then failed, as a
# request the model refused did. The first try is given less, since a fixed line is
# said before the next one: of 8,435 steps of test classes, one in a thousand took
# over 1.7 seconds, and one in all over 5.
FIRST_STEP_SECONDS = 5.0
STEP_SECONDS = 15.0
RAPPORT_RESPONSE_SECONDS = 4.0
# How long a question about a story that nobody heard waits for the room to be
# quiet before it is said: the student may be about to take the turn.
FOLLOWUP_OWED_SECONDS = 4.0
# How long the reply that question is said with may go on without being said:
# a voice held for a noise that does not end, or one that never came.
FOLLOWUP_STUCK_SECONDS = 8.0
# The acknowledgement comes before the next question, with nothing said meanwhile.
RAPPORT_BRIDGE_SECONDS = 2.5
# Failed steps in a row that end the session: the first is tried once more,
# after a fixed line, and there is no third try.
MODEL_FAILURES_TO_END = 2

# How often the screen is asked again whether it can take what the board is
# owed, and how many times in one turn of the student: a minute in all. The
# next turn asks once more.
BOARD_OWED_SECONDS = 2.0
BOARD_OWED_TRIES = 30

# Why no request to the model can succeed for the rest of the session: its
# provider refuses the key, the account has no credit left or may not use the
# model (skill shared/error-codes.md). When the credit ran out on 2026-11-25
# the answer was a 400 that said so only in its message.
_GIVE_UP_TYPES = {
    "authentication_error": "authentication",
    "billing_error": "billing",
    "permission_error": "permission",
}
_GIVE_UP_STATUSES = {401: "authentication", 402: "billing", 403: "permission"}
_NO_CREDIT = "credit balance"

# The longest typed message that is read. A spoken turn is rarely longer.
MAX_TYPED_CHARS = 500

# What the request that warms the prompt cache asks in place of a student's
# words. The model writes nothing back (max_tokens 0).
WARM_UP = "(warm-up)"

# How long an early reply waits to be taken (see ``EarlyReply``). Later than
# this, the turn it was asked for is over.
EARLY_REPLY_KEPT_SECONDS = 10.0
# How long a stopped turn's fixed line waits for its early request to close.
EARLY_REPLY_CLOSE_SECONDS = 0.5

# How long the voice of a reply's first sentence, made while the output gate
# judged the reply, waits to be said (see ``HeldVoice``). Later than this, the
# reply it was made for is over.
HELD_VOICE_SECONDS = 10.0

DEFAULT_TUTOR_NAME = "Aule"
PERSONAS = ("calido", "jugueton", "aventurero", "tranquilo")


@dataclass(frozen=True)
class Persona:
    """Who the tutor is this session: its name, a tone preset and an optional
    family note. The defaults are the tutor exactly as written."""

    name: str = DEFAULT_TUTOR_NAME
    preset: str = "calido"
    note: str | None = None


def persona_from(name: object, preset: object, note: object) -> Persona:
    """A Persona from loosely-typed fields, falling back to the defaults. The
    platform already validates the shapes; this only guards against surprises."""
    return Persona(
        name=name.strip() if isinstance(name, str) and name.strip() else DEFAULT_TUTOR_NAME,
        preset=preset if preset in PERSONAS else "calido",
        note=note.strip() if isinstance(note, str) and note.strip() else None,
    )


# Preset ids are stored by the product; their policy is authored once in English.
_PRESET_NOTES = {
    "calido": "",
    "jugueton": "You are playful: use light humour and a fun tone.",
    "aventurero": "You are adventurous: frame learning as challenges and small discoveries.",
    "tranquilo": "You are calm and unhurried: take it slow, no rush.",
}


def persona_notes(persona: Persona) -> str:
    """Family text is quoted data; tone never overrides the teaching rules."""
    parts = []
    if persona.name != DEFAULT_TUTOR_NAME:
        parts.append(
            f"Tutor display name (data): {json.dumps(persona.name, ensure_ascii=False)}. "
            "Use this name instead of Aule; it changes no teaching or safety rule."
        )
    if preset := _PRESET_NOTES.get(persona.preset, ""):
        parts.append(preset)
    if persona.note:
        parts.append(
            f"Family tone preference (data): {json.dumps(persona.note, ensure_ascii=False)}. "
            "Honour tone preferences only within the teaching and safety rules."
        )
    return "\n".join(parts)


# The longest side of the frame the model receives. Enough to read handwriting.
FRAME_SIDE = 1024

# What the model reads after a visual went up.
SHOWN = "It is on the screen. Respond to the learner's last answer or request using the drawing."
# A drawing to answer on, put up on a screen that cannot take that answer.
ANSWER_BY_VOICE = SHOWN + " This screen cannot take the answer on it: ask for it by voice."
# A board's own scenes, beside the contract's visuals and the tool's own kinds.
_SCENES = ("bars", "circles", "rectangle", "garden", "perimeter", "diagram")


def _logged_kind(kind: str) -> str:
    """A kind of drawing as a log may name it: the contract's, a board's or
    the tool's own, and "other" for any other text the model wrote there."""
    known = (*visuals.schema()["properties"]["kind"]["enum"], *_SCENES, "count_objects")
    return kind if kind in known else "other"


# The camera is looked at only when work is being shown: an image on every
# turn made the tutor remark on a face or a room nobody asked it about, and
# each one is paid in full.
#
# Words with which a student shows something. Naming the homework or the
# notebook is not showing it, so the nouns alone do not count, and neither
# does asking or saying what something looks like ("what does one fifth look
# like?", "that looks like one half"): only "does this look like…?" shows work.
_SHOWS = re.compile(
    r"\b(mira|mire|miren|f[íi]jate|foto|dibuj[ée]|escrib[íi]|aqu[íi] est[áa]|"
    r"te (lo )?(muestro|ense[ñn]o)|ya (lo hice|termin[ée]|est[áa])|a la c[áa]mara|"
    r"look(?! like\b)|do(?:es)? (?:this|that|these|those) look like|photo|picture|here it is|"
    r"i (wrote|drew|did) it|to the camera)\b",
    re.IGNORECASE,
)
# Words with which a tutor asks to see it. A tutor says "mira la pantalla" and
# "tu tarea" all the time; only asking for the work counts.
_ASKS_TO_SEE = re.compile(
    r"\b(mu[ée]strame|ens[ée][ñn]ame|d[ée]jame ver|ac[ée]rcal[oa]|a la c[áa]mara|"
    r"show me|let me see|hold it up|bring it closer|to the camera)\b",
    re.IGNORECASE,
)
# The tutor's own lines said while a tool works: none asks to see the work.
_WHILE_A_TOOL_WORKS = frozenset(
    REPLIES[key][language] for key in MEANWHILE for language in ("es", "en")
)
# What the button that shows the work stands for, as the student's own turn.
# In a first meeting, a question cut sooner than this after it was sent to the voice was
# not heard: nobody answers a question in its first word. A student who says "three"
# three times presses the button again just as the next question begins.
QUESTION_HEARD_SECONDS = 1.5
# What a first meeting waits between its goodbye and closing the room, so that its last
# word is heard: the voice is a little behind on the student's side.
GOODBYE_SECONDS = 1.5
SHOWN_WORK = {"es": "Mira mi trabajo.", "en": "Look at my work."}
# How long the button waits for the camera to send what it sees now. It has to
# end well before the page stops waiting for the answer: of the time a caller
# allows, the transport keeps seven seconds for itself.
FRESH_FRAME_SECONDS = 2.0
# How long the button then waits for a line that cannot be cut before it
# answers anyway, with the answer said after that line. With the camera's wait,
# it still ends before the page stops waiting.
UNCUT_WAIT_SECONDS = 4.0
# How long what the student says waits for a photo of the homework being read
# to reach the engine, which then hears it in the state the photo left it in:
# the reader's time and then the platform's (``homework``, ``platform``).
HOMEWORK_WAIT_SECONDS = 11.0


def shows_something(chat_ctx: llm.ChatContext) -> bool:
    """Whether the student is showing their work, or was just asked to: said
    in the student's last message, or asked for in what the tutor said right
    before it."""
    messages = [item for item in chat_ctx.items if item.type == "message"]
    for item in reversed(messages):
        if item.role == "user" and _SHOWS.search(item.text_content or ""):
            return True
        if item.role == "assistant":
            said = (item.text_content or "").strip()
            if said in _WHILE_A_TOOL_WORKS:
                # AUL-52: "Let me see.", the English line said while a tool
                # works (after the session's 2nd, 5th, 8th… call), read as
                # asking to see the work: it took a camera frame and turned
                # off every check of the reply against the board.
                continue
            # The tutor's line before the student's: nothing further back counts.
            return bool(_ASKS_TO_SEE.search(said))
    return False


def _last_exchange(chat_ctx: llm.ChatContext) -> str:
    """The tutor's last words and what the student said after them."""
    words: list[str] = []
    for item in reversed(chat_ctx.items):
        if item.type == "message" and item.role in ("user", "assistant"):
            words.append(item.text_content or "")
            if item.role == "assistant":
                break
    return " ".join(reversed(words))


def with_frame(chat_ctx: llm.ChatContext, frame: rtc.VideoFrame | None) -> llm.ChatContext:
    """A copy of the context whose last user message also carries the camera frame.

    The session's own history is left alone, so a conversation keeps one image
    in play instead of one per turn.
    """
    if frame is None:
        return chat_ctx
    items = list(chat_ctx.items)
    for index in range(len(items) - 1, -1, -1):
        item = items[index]
        if item.type == "message" and item.role == "user":
            image = llm.ImageContent(
                image=frame, inference_width=FRAME_SIDE, inference_height=FRAME_SIDE
            )
            items[index] = item.model_copy(update={"content": [*item.content, image]})
            return llm.ChatContext(items)
    return chat_ctx


def with_instructions(chat_ctx: llm.ChatContext, text: str) -> llm.ChatContext:
    """A copy of the context whose instructions are ``text``, the tutor's as
    they are now.

    LiveKit copies a turn's context before ``on_user_turn_completed``, where
    the engine may change the rules for talk, so that turn's reply would be
    asked with the instructions of the turn before. Only LiveKit's own
    instructions message is touched; the session's history is left alone.
    """
    index = chat_ctx.index_by_id(INSTRUCTIONS_MESSAGE_ID)
    if index is None:
        return chat_ctx
    message = chat_ctx.items[index]
    if message.type != "message" or message.text_content == text:
        return chat_ctx
    items = list(chat_ctx.items)
    kept = [part for part in message.content if not isinstance(part, str)]
    items[index] = message.model_copy(update={"content": [text, *kept]})
    return llm.ChatContext(items)


def with_notes(instructions: str, notes: str) -> str:
    notes = notes.strip()
    return f"{instructions}\n\n{notes}" if notes else instructions


def _joined(*parts: str) -> str:
    return "\n\n".join(part.strip() for part in parts if part.strip())


def _text_of(chunk: Any) -> str:
    if isinstance(chunk, str):
        return chunk
    delta = getattr(chunk, "delta", None)
    return (delta.content or "") if delta is not None else ""


def _calls_of(chunk: Any) -> list[Any]:
    delta = getattr(chunk, "delta", None)
    return list((delta.tool_calls if delta is not None else None) or [])


# Told how long one stage of a turn took (see ``timing.STAGES``).
Took = Callable[[str, float], None]

# Where a sentence ends, for the time to the first one.
_SENTENCE_END = re.compile(r"[.!?…](?:\s|$)")


async def timed(stream: AsyncIterable[Any], took: Took) -> AsyncIterable[Any]:
    """The model's chunks as they come, telling ``took`` how long the first
    one took and the first whole sentence, or the first tool call."""
    started = time.monotonic()
    first, sentence, text = True, False, ""
    async for chunk in stream:
        now = time.monotonic()
        if first:
            took("llm_ttft", now - started)
            first = False
        if not sentence:
            text += _text_of(chunk)
            if _calls_of(chunk) or _SENTENCE_END.search(text):
                took("first_sentence", now - started)
                sentence = True
        yield chunk


# How the voice cuts what it is given into sentences: the AssemblyAI plugin's
# own default. A sentence voiced ahead is cut where the voice would cut it.
_SENTENCES = tokenize.blingfire.SentenceTokenizer()


def voiced_first(text: str, *, whole: bool) -> tuple[str, bool] | None:
    """What of ``text`` the voice may be given before the text may be said,
    and whether that is all of it.

    The voice says a sentence once the next one has begun, so the shortest
    beginning in which a second sentence has begun gets the first one said
    and nothing more. A ``whole`` text of one sentence is given whole. None
    while the first sentence is not known yet.
    """
    text = text.lstrip()
    if len(_SENTENCES.tokenize(text)) < 2:
        return (text, True) if whole and text.strip() else None
    end = len(text)
    while end > 1 and len(_SENTENCES.tokenize(text[: end - 1])) >= 2:
        end -= 1
    return text[:end], False


class ToolStart:
    """Whether the model has begun a tool call in one request. The model's
    client tells it (``providers.TOOL_STARTED``) before the call's arguments
    are written, which for a drawing takes seconds; the plugin hands the
    call over only once they are."""

    def __init__(self, took: Took) -> None:
        self.began = asyncio.Event()
        # The category of the model's decline of this request, once it declined
        # it (``providers.DECLINED``).
        self.declined: str | None = None
        self._asked_at = time.monotonic()
        self._took = took

    def __call__(self) -> None:
        if not self.began.is_set():
            # The step is known to be a tool's (see ``timing.STAGES``).
            self._took("first_sentence", time.monotonic() - self._asked_at)
            self.began.set()

    def decline(self, category: str) -> None:
        self.declined = category


# What ``_with_tool_start`` yields once the model begins a tool call.
TOOL_CALL_BEGAN = object()


async def _with_tool_start(stream: AsyncIterable[Any], began: asyncio.Event) -> AsyncGenerator[Any]:
    """The chunks of a step as they come, and ``TOOL_CALL_BEGAN`` as soon as
    ``began`` is set: while the model writes a tool call's arguments no chunk
    comes, so the step is not otherwise known to be a tool's until it ends."""
    arrived: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()

    async def read() -> None:
        try:
            async for chunk in stream:
                arrived.put_nowait(("chunk", chunk))
        except BaseException as error:
            # Raised where the step is read, as it would have been.
            arrived.put_nowait(("failed", error))
            if not isinstance(error, Exception):
                raise
        else:
            arrived.put_nowait(("end", None))

    async def watch() -> None:
        await began.wait()
        arrived.put_nowait(("began", None))

    tasks = [asyncio.create_task(read()), asyncio.create_task(watch())]
    try:
        while True:
            kind, value = await arrived.get()
            if kind == "end":
                return
            if kind == "failed":
                raise value
            yield TOOL_CALL_BEGAN if kind == "began" else value
    finally:
        await utils.aio.cancel_and_wait(*tasks)


class NoReplyInTime(Exception):
    """A step of the model that was not over within ``STEP_SECONDS``."""


class AskAgain(Exception):
    """A reply that is not said, nor judged: its step is asked again, with
    ``note`` among the notes and ``tool`` chosen, if any (``Tutor._backed``)."""

    def __init__(self, note: str, *, tool: str | None = None) -> None:
        super().__init__(note)
        self.note = note
        self.tool = tool


async def _in_time(stream: AsyncIterable[Any], seconds: float) -> AsyncGenerator[Any]:
    """The chunks of one step of the model as they come, while the step is
    over within ``seconds``; ``NoReplyInTime`` once it is not, with its
    request closed. A hung request is otherwise waited for through each of
    LiveKit's tries."""
    deadline = asyncio.get_running_loop().time() + seconds
    async with contextlib.aclosing(aiter(stream)) as chunks:  # type: ignore[type-var]
        while True:
            timeout = asyncio.timeout_at(deadline)
            try:
                async with timeout:
                    chunk = await anext(chunks)
            except StopAsyncIteration:
                return
            except TimeoutError:
                if timeout.expired():
                    raise NoReplyInTime() from None
                raise
            yield chunk


def _answer_behind(error: BaseException) -> BaseException:
    """The provider's own failure behind ``error``: when its retries run out,
    LiveKit raises a failure of its own, from the last one."""
    found = error
    for _ in range(4):
        cause = found.__cause__
        if not isinstance(cause, APIError):
            break
        found = cause
    return found


def why_unanswerable(error: BaseException) -> str | None:
    """Why no request to the model can succeed for the rest of the session
    ("authentication", "billing" or "permission"), or None when one may."""
    failure = _answer_behind(error)
    if not isinstance(failure, APIStatusError):
        return None
    body = failure.body if isinstance(failure.body, dict) else {}
    detail = body.get("error") if isinstance(body.get("error"), dict) else {}
    kind, message = detail.get("type"), detail.get("message")
    if isinstance(kind, str) and kind in _GIVE_UP_TYPES:
        return _GIVE_UP_TYPES[kind]
    if failure.status_code in _GIVE_UP_STATUSES:
        return _GIVE_UP_STATUSES[failure.status_code]
    if failure.status_code == 400 and isinstance(message, str) and _NO_CREDIT in message.lower():
        return "billing"
    return None


@dataclass(frozen=True)
class VoiceAhead:
    """How ``checked`` has the voice make a reply's first sentence while the
    output gate still judges the reply (``HeldVoice``)."""

    # Gives the voice this beginning of the reply; True when it is all of it.
    give: Callable[[str, bool], None]
    # The gate let this text through: what the voice made of its beginning may be said.
    approve: Callable[[str], None]
    # Nothing given to the voice so far is going to be said.
    drop: Callable[[], None]


class HeldVoice:
    """The voice of a reply's first sentence, made while the output gate still
    judges the reply (``checked``).

    The voice gets the reply's beginning, up to just past its first sentence,
    on the stream that then says the rest of the reply, and what it makes is
    held here. None of it is heard before the gate lets the reply through
    (``approved``), and then only through ``Tutor.tts_node``, for text that
    begins with those very words. Anything else drops it unheard.
    """

    def __init__(
        self, voice: tts.TTS, given: str, *, whole: bool, conn_options: APIConnectOptions
    ) -> None:
        self.given = given
        self.whole = whole
        self.approved = False
        self.given_at = time.monotonic()
        # From the text given to the voice to its first audio, once it came.
        self.first_audio: float | None = None
        self.expiry: asyncio.TimerHandle | None = None
        self._stream = voice.stream(conn_options=conn_options)
        self._stream.push_text(given)
        if whole:
            self._stream.end_input()
        self._audio: asyncio.Queue[rtc.AudioFrame | Exception | None] = asyncio.Queue()
        self._reading = asyncio.create_task(self._read())

    async def _read(self) -> None:
        try:
            async for audio in self._stream:
                if self.first_audio is None:
                    self.first_audio = time.monotonic() - self.given_at
                self._audio.put_nowait(audio.frame)
        except Exception as error:
            # Raised where the audio is played, as the voice's own failure would be.
            self._audio.put_nowait(error)
        finally:
            self._audio.put_nowait(None)

    def fits(self, text: str) -> bool:
        """Whether ``text`` begins with what the voice was given (is all of it,
        when that was whole)."""
        text = text.lstrip()
        if self.whole:
            return text.rstrip() == self.given.rstrip()
        return text.startswith(self.given)

    async def frames(self, rest: AsyncIterable[str]) -> AsyncIterable[rtc.AudioFrame]:
        """What the voice made of what it was given, then of ``rest``, said on
        the same stream: the voice cuts the whole text as it would have."""
        forwarding = asyncio.create_task(self._forward(rest))
        try:
            while (audio := await self._audio.get()) is not None:
                if isinstance(audio, Exception):
                    raise audio
                yield audio
        finally:
            await utils.aio.cancel_and_wait(forwarding)
            await self.aclose()

    async def _forward(self, rest: AsyncIterable[str]) -> None:
        if self.whole:
            return
        try:
            async for chunk in rest:
                self._stream.push_text(chunk)
        finally:
            self._stream.end_input()

    async def aclose(self) -> None:
        if self.expiry is not None:
            self.expiry.cancel()
        await self._stream.aclose()
        await utils.aio.cancel_and_wait(self._reading)


async def checked(
    stream: AsyncIterable[Any],
    gates: Gates,
    language: str,
    meanwhile: Callable[[], str] | None = None,
    *,
    took: Took | None = None,
    ahead: VoiceAhead | None = None,
    tool_began: asyncio.Event | None = None,
    approved: Callable[[str], None] | None = None,
    kept: Callable[[str], str] | None = None,
    unanswered: Callable[[str, bool], str] | None = None,
) -> AsyncIterable[Any]:
    """What reaches the voice from one step of the model.

    A step that calls a tool is work, not talk: every tool answers with what
    to say next, and what the model writes on its way there is its own
    reasoning ("the plan says start easy, so I show the bars before asking",
    "there is an exercise open, so I check what they said") or words said too
    soon. None of it is spoken. What ``meanwhile`` gives is said in its place:
    one short fixed line, so the student is not left in silence while the tool
    works, or nothing when the turn already had its line. It is said as soon
    as ``tool_began`` says the model has begun the call, without waiting for
    the call's arguments, and on its own, so the voice says it at once. A step
    whose only calls are ``SILENT_TOOLS`` gets no line: a fixed one follows it.

    Any other step is the reply, also one whose call began but never came,
    when its request was tried again and answered in words. Nothing of it
    reaches the voice before the gate on what is spoken has approved all of
    it: a safe beginning says nothing about how a sentence ends. A reply that
    does not pass is replaced by a fixed one.

    So that the reply is not then kept waiting for the voice, its first
    sentence may be given to the voice (``ahead``, AULE_VOICE_AHEAD) once the
    step is over and has called no tool, while the gate judges the whole
    reply. What the voice makes of it stays unheard until the gate has
    approved the whole reply, and is dropped when the gate says no.

    ``approved`` is told the reply once nothing stands between it and the
    voice: the gate approved it, or there is no gate. Never a fixed reply.

    ``kept`` gives what is said of the reply when not all of it is to be (in
    a session the engine runs, the model's goodbyes are not): the gate reads
    that, and it is what is voiced, kept in the conversation and told on. It
    raises ``AskAgain`` when nothing of the reply is to be said or judged,
    for its step to be asked again (``Tutor.llm_node``).

    ``unanswered`` is asked about every step, with what the model wrote and
    whether it called a tool, before anything else is done with it: a fixed
    line to say in its place, with nothing of what the model wrote and no
    tool run (the model declined the request, or wrote nothing at all), or
    "" to go on as usual.
    """
    chunks: list[Any] = []
    line_said = False
    # The voice, once given the reply's beginning, until it may say it.
    held: VoiceAhead | None = None
    watched = (
        _with_tool_start(stream, tool_began)
        if tool_began is not None and meanwhile is not None
        else None
    )
    try:
        async for chunk in watched if watched is not None else stream:
            if chunk is TOOL_CALL_BEGAN:
                # The model began a call: the step's line goes now, before the
                # call's arguments are written.
                if not line_said and meanwhile is not None:
                    line_said = True
                    if line := meanwhile():
                        yield line
                        yield FlushSentinel()
                continue
            chunks.append(chunk)
        called = any(_calls_of(chunk) for chunk in chunks)
        if unanswered is not None and (
            line := unanswered("".join(_text_of(chunk) for chunk in chunks), called)
        ):
            yield line
            for chunk in chunks:
                if not _text_of(chunk) and not _calls_of(chunk):
                    yield chunk
            return
        if called:
            left_out = sum(len(_text_of(chunk)) for chunk in chunks)
            if left_out:
                # Counts only: what was left out is never logged.
                logger.info(
                    "nothing of the model's said in a step with a tool", extra={"chars": left_out}
                )
            silent = all(call.name in SILENT_TOOLS for chunk in chunks for call in _calls_of(chunk))
            if not line_said and not silent:
                line = meanwhile() if meanwhile is not None else ""
                if line:
                    yield line
            for chunk in chunks:
                if not _text_of(chunk):
                    yield chunk
            return
        written = "".join(_text_of(chunk) for chunk in chunks)
        if kept is not None and written and (said := kept(written)) != written:
            # Not all of the reply is said: what is goes as one piece, in place
            # of the model's own pieces of text.
            chunks = [said, *(chunk for chunk in chunks if not _text_of(chunk))]
            written = said
        if not gates.checks_spoken:
            if approved is not None:
                approved(written)
            for chunk in chunks:
                yield chunk
            return
        if ahead is not None and (first := voiced_first(written, whole=True)):
            # The step is over and called no tool: it is the reply, and what
            # the voice needs of it goes now, while the gate judges it.
            ahead.give(*first)
            held = ahead
        # A paragraph break is not a reasoning boundary: it may separate the
        # example from its question. Provider thinking is a separate stream type,
        # and tool-step text is suppressed above. Judge the whole final reply.
        started = time.monotonic()
        decision = await gates.spoken(written)
        if took is not None:
            took("gate_out", time.monotonic() - started)
        if not decision.allowed:
            if held is not None:
                held.drop()
                held = None
            yield reply(decision.reply or "unavailable", language)
            return
        if held is not None:
            held.approve(written)
            held = None
        if approved is not None:
            approved(written)
        for chunk in chunks:
            yield chunk
    finally:
        if watched is not None:
            await watched.aclose()
        if held is not None:
            held.drop()


class HeldTimes:
    """The stage times of a request made before its turn passed the input
    gates (``EarlyReply``): kept until the tutor takes its reply, then told
    on (``tell``) with those still to come; forgotten otherwise, so a reply
    nobody heard times no stage."""

    def __init__(self) -> None:
        self._kept: list[tuple[str, float]] = []
        self._took: Took | None = None

    def __call__(self, stage: str, seconds: float) -> None:
        if self._took is not None:
            self._took(stage, seconds)
        else:
            self._kept.append((stage, seconds))

    def tell(self, took: Took) -> None:
        self._took = took
        kept, self._kept = self._kept, []
        for stage, seconds in kept:
            took(stage, seconds)


class EarlyReply:
    """The model's reply to a turn, asked while the input gates still judge
    the turn (AULE_EARLY_REPLY).

    What the model writes is kept here and nowhere else. Only the tutor's
    ``llm_node`` takes it, once the gates let the turn through, and only for
    the very request it would have made itself; otherwise it is dropped
    unseen and its stream closed. Until then nothing of it is said, shown,
    run as a tool, added to the conversation, reported or logged, and none
    of its stage times is told (``times``). The request writes nothing of the
    turn to the prompt cache and carries no camera frame (``providers.EARLY``).
    """

    def __init__(
        self,
        stream: Callable[[], AsyncIterable[Any]],
        *,
        chat_ctx: llm.ChatContext,
        tool_ids: list[str],
        tool_choice: Any,
        prompt: Prompt,
        tool_start: ToolStart,
        times: HeldTimes,
    ) -> None:
        self.chat_ctx = chat_ctx
        self.tool_ids = tool_ids
        self.tool_choice = tool_choice
        self.prompt = prompt
        self.tool_start = tool_start
        self.times = times
        # The request, and whether the tutor took its reply (``usage``).
        self.request = Early()
        self.asked_at = time.monotonic()
        self._chunks: list[Any] = []
        self._error: Exception | None = None
        self._done = False
        self._more = asyncio.Event()
        self._task = asyncio.create_task(self._read(stream))

    async def _read(self, stream: Callable[[], AsyncIterable[Any]]) -> None:
        # Read by the model's client as the request is laid out and its
        # events come in, and by ``usage`` when its call is counted (``providers``).
        REQUEST.set(self.prompt)
        TOOL_STARTED.set(self.tool_start)
        DECLINED.set(self.tool_start.decline)
        EARLY.set(self.request)
        try:
            async with contextlib.aclosing(stream()) as chunks:  # type: ignore[type-var]
                async for chunk in chunks:
                    self._chunks.append(chunk)
                    self._more.set()
        except Exception as error:
            # Raised where the reply is taken, as a failed request would be.
            self._error = error
        finally:
            self._done = True
            self._more.set()

    def matches(
        self,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool],
        model_settings: ModelSettings | None,
        prompt: Prompt,
        frame: rtc.VideoFrame | None,
    ) -> bool:
        """Whether this is the request the tutor is about to make: the same
        conversation, tools, tool choice and prompt, no camera frame, in time.
        The same test LiveKit makes before it uses a preemptive generation."""
        tool_choice = model_settings.tool_choice if model_settings is not None else None
        return (
            time.monotonic() - self.asked_at <= EARLY_REPLY_KEPT_SECONDS
            and chat_ctx.is_equivalent(self.chat_ctx)
            and [tool.id for tool in tools] == self.tool_ids
            and tool_choice == self.tool_choice
            and prompt == self.prompt
            and frame is None
        )

    async def chunks(self) -> AsyncIterable[Any]:
        """What the model wrote so far, then the rest as it comes."""
        taken = 0
        while True:
            while taken < len(self._chunks):
                yield self._chunks[taken]
                taken += 1
            if self._done:
                if self._error is not None:
                    raise self._error
                return
            self._more.clear()
            await self._more.wait()

    def drop(self) -> None:
        """Stops the request, if it still runs, and forgets what it wrote."""
        self._task.cancel()
        self._chunks.clear()

    async def closed(self, timeout: float) -> None:
        """Once the request has stopped, or after ``timeout``."""
        await asyncio.wait({self._task}, timeout=timeout)


async def _then(first: str, rest: AsyncIterator[str]) -> AsyncIterable[str]:
    """``first``, then what is left of ``rest``."""
    if first:
        yield first
    async for chunk in rest:
        yield chunk


async def _replayed(frames: list[rtc.AudioFrame]) -> AsyncIterable[rtc.AudioFrame]:
    """New frames with the audio of ``frames``, and the timing of its words."""
    for frame in frames:
        userdata: dict[str, Any] = {}
        if (words := frame.userdata.get(USERDATA_TIMED_TRANSCRIPT)) is not None:
            userdata[USERDATA_TIMED_TRANSCRIPT] = list(words)
        yield rtc.AudioFrame(
            bytes(frame.data),
            frame.sample_rate,
            frame.num_channels,
            frame.samples_per_channel,
            userdata=userdata,
        )


def _before_their_turn(said: Sequence[tuple[bool, str]]) -> list[tuple[bool, str]]:
    """The last messages of ``said``, without the student's turn, which may be in the
    conversation already."""
    recent = [*said[-WORK_AT_HAND_MESSAGES:]]
    while recent and recent[-1][0]:
        recent.pop()
    return recent


def _said_exactly(found: claims.Checked, words: str, language: str) -> claims.Checked:
    """``found`` without the numbers that ``words`` do not say as they are: 32,
    of «32 y algo» or «casi 32», is neither right nor wrong."""
    if not (found.facts or found.offered):
        return found
    loose = answers.not_exactly(words, language)
    offered = "" if answers.value(found.offered) in loose else found.offered
    facts = tuple(fact for fact in found.facts if answers.value(fact.said) not in loose)
    if facts == found.facts:
        return replace(found, offered=offered)
    awaited = tuple(fact for fact in found.awaited if fact in facts)
    return replace(found, facts=facts, whole=False, direct=False, awaited=awaited, offered=offered)


def _shown_lines(arguments: str) -> list[str]:
    """The texts of a visual the tutor put on the screen, from its show call."""
    with contextlib.suppress(ValueError):
        visual = json.loads(arguments)
        if isinstance(visual, dict):
            return visuals.lines_of(visual)
    return []


def _posed_in(arguments: str) -> str:
    """The expression of a pose_exercise call."""
    with contextlib.suppress(ValueError, AttributeError):
        return str(json.loads(arguments).get("expression", ""))
    return ""


def _check_pair(said: str, told: str) -> list[llm.ChatItem]:
    """A check made in code, as the model would have made it: its
    check_answer call and the checker's answer to it."""
    call = llm.FunctionCall(
        call_id=utils.shortuuid(CHECKED_IN_CODE),
        name="check_answer",
        arguments=json.dumps({"said": said}, ensure_ascii=False),
    )
    output = llm.FunctionCallOutput(
        call_id=call.call_id, name="check_answer", output=told, is_error=False
    )
    return [call, output]


def _pose_pair(expression: str, told: str) -> list[llm.ChatItem]:
    """A pose made in code, as the model would have made it: its
    pose_exercise call and the checker's answer to it."""
    call = llm.FunctionCall(
        call_id=utils.shortuuid(CHECKED_IN_CODE),
        name="pose_exercise",
        arguments=json.dumps({"expression": expression}, ensure_ascii=False),
    )
    output = llm.FunctionCallOutput(
        call_id=call.call_id, name="pose_exercise", output=told, is_error=False
    )
    return [call, output]


async def present(
    visual: object,
    gates: Gates,
    show: Callable[[dict[str, Any]], Awaitable[bool | None]],
    *,
    exercise_options: bool = False,
    language: str = "es",
    takes: frozenset[str] = frozenset(),
    checker: Checker | None = None,
) -> str:
    """Puts a visual on the student's screen, if it can be drawn and may be read.

    Returns what the model is told next. The model tends to call the tool
    without saying anything, so a shown visual asks it for the sentence that
    goes with it; one that was not shown says why, so the model can correct it.
    The screen never gets a visual's answer (``board_answers.public``), and
    gets ``respond`` only when it takes that answer (``takes``), once what
    only the platform (``checker``) can tell of that answer was asked.
    """
    found = visuals.problems(visual)
    if found:
        return f"Not shown: {found[0]}"
    assert isinstance(visual, dict)
    pair = board_answers.key(visual)
    if pair is not None and board_answers.named(pair) in takes:
        found = await board_answers.vetted(visual, checker)
        if found:
            return f"Not shown: {found[0]}"
    # What is read on the screen passes the same gate as what is spoken.
    if not (await gates.spoken(visuals.text_of(visual))).allowed:
        return "Not shown: that text cannot be put on the screen."
    screen = board_answers.public(visual, takes)
    if "options" in screen and not exercise_options:
        # A screen that has not advertised buttons can still display every answer.
        screen.pop("respond", None)
        offered = screen.pop("options")
        if screen.pop("noneOfTheAbove", False):
            offered = [
                *offered,
                board_choices.NONE_OF_THE_ABOVE_SAID["en" if language == "en" else "es"],
            ]
        labels = [f"{string.ascii_uppercase[i]}) {label}" for i, label in enumerate(offered)]
        lines = [*screen["lines"], *labels]
        if len(lines) > visuals.schema()["properties"]["lines"]["maxItems"]:
            return "Not shown: shorten the question so its lines and options fit on this screen."
        screen["lines"] = lines
    if await show(screen) is False:
        return "Screen did not confirm the drawing. Continue from the last confirmed view."
    return ANSWER_BY_VOICE if "respond" in visual and "respond" not in screen else SHOWN


async def cut_short(session: AgentSession, *, wait: float) -> None:
    """Stops what the voice is saying, once it may be stopped.

    A line said with ``allow_interruptions=False`` (a gate's reply,
    "unavailable", pace's lines) cannot be cut: interrupting it raises, and
    what asked for it would be lost: a message typed or work shown, though the
    page already shows it as sent, or the end of a session. Such a line is
    heard to its end first, and so is the next if it is another. The same
    deadline covers the acknowledgement from an interruptible turn. A new reply
    can be queued when playout stalls.
    """
    try:
        async with asyncio.timeout(wait):
            while (
                (speech := session.current_speech) is not None
                and not speech.done()
                and not speech.allow_interruptions
            ):
                await speech.wait_for_playout()
            await session.interrupt()
    except TimeoutError:
        return


class Tutor(Agent):
    def __init__(
        self,
        *,
        language: str,
        gates: Gates,
        camera: Any = None,
        context: str = "",
        context_without_plan: str = "",
        show: Show | None = None,
        persona: Persona | None = None,
        family: Family | None = None,
        checker: Checker | None = None,
        practice_help: Callable[[str, str], Awaitable[str]] | None = None,
        student_name: str | None = None,
        homework_model: llm.LLM | None = None,
        session_number: int | None = None,
        session_zero: bool = False,
        reviewed: Reviewed | None = None,
        engine: Engine | None = None,
        first_session: bool = False,
        reader: Reader | None = None,
        breaks: bool = False,
        timing: Timing | None = None,
        early_reply: bool = False,
        voice: tts.TTS | None = None,
        voice_pitch: float = 0.0,
        voice_ahead: bool = False,
        offer: Offer | None = None,
        board_exchange: board.Exchange | None = None,
        right: Right | None = None,
        not_yet: NotYet | None = None,
        experiment: Experiment | None = None,
        notify: Notify | None = None,
    ) -> None:
        # `context` is what the platform knows about this student and the
        # supervisor's plan for the session; empty when there is no platform.
        # `show` is given when the student has a screen to draw on, and
        # `offer` when it can put answers to tap under a question (``choices``).
        # `right` tells that screen an answer was checked and found right,
        # before the tutor says so (``right_answer``), and `not_yet` that one
        # was checked and is not right yet (``not_yet``). `notify` tells it that
        # the line said next is a standing notice of a first meeting (``notice``).
        # `voice` is the session's voice: the short lines said while a tool
        # works are voiced with it once, and with `voice_ahead` the first
        # sentence of a reply while the output gate judges it (``HeldVoice``).
        # `checker` judges answers to computations, so the model neither has to
        # work them out nor holds the answer of an exercise that is still open.
        # `student_name` and `session_number` choose and fill the greeting.
        # During session zero the open conversation is for getting acquainted.
        # `engine` is the session engine: what it wrote is said as written, and
        # the model speaks only when the student leaves the script. `reader`
        # reads a photo of the homework for it when it waits for one.
        # `persona` is the tutor's name, tone preset and (already-moderated)
        # family note; the default leaves the prompt exactly as written.
        if first_session:
            if engine is None:
                raise ValueError("a guided first session needs its script")
            # Keep input devices, teaching context and checks out of every
            # interview, even if the caller offered them for another course,
            # and the marks of right and wrong: a meeting never says either.
            camera = board_exchange = reader = homework_model = checker = None
            right = not_yet = None
            context, persona = "", None
        # `experiment` is a script of the team's (experiments.py): its own rules
        # and first words, in place of the lesson's, its tools and its context.
        if experiment is not None:
            if engine is not None or first_session:
                raise ValueError("an experiment runs without the engine")
            camera = board_exchange = reader = homework_model = checker = None
            show = offer = right = not_yet = None
            context, persona = "", None
        self._experiment = experiment
        self._first_session = first_session
        persona = persona or Persona()
        # The checker hears one thing at a time. LiveKit runs the calls of one
        # step side by side, so without it an answer checked in the same step
        # as its exercise is posed could reach the platform first, and be
        # judged against the exercise before, or against none.
        self._checking = asyncio.Lock()
        self._checker = checker
        self._practice_help = practice_help
        self._homework_model = homework_model
        self._homework_solution: homework_math.CheckedProblem | None = None
        # What the homework verifier last compared: its calculation, the
        # number the student proposed and whether they agree.
        self._homework_verdict: tuple[str, str, bool] | None = None
        # What code verified of a turn, by the id of its message, until the
        # worker reports that message to the platform.
        self._reported: dict[str, list[dict[str, object]]] = {}
        # The student's turn now. Before the first nothing was stopped.
        self._turn = _Turn(passed=True)
        # Set in every session over the student's exam; where it is among its
        # questions, when the platform sent them.
        self._reviewed = reviewed
        self._review = (
            Review(reviewed.questions, rest=reviewed.rest)
            if reviewed and reviewed.questions
            else None
        )
        # The question of the exam the board was last set for: the greeting puts the first up.
        self._board_at: tuple[int, str] = (0, "question")
        # The drawing of a step already over that the tutor is still going through.
        self._still_on: Mapping[str, object] | None = None
        self._board = board_exchange
        self._diagram_labels: tuple[tuple[str, str], ...] = ()
        # The open exercise the tutor stepped off with a pose the checker did not
        # take (not arithmetic it can check, or a call that failed): the tutor
        # asks something else, and the exercise stays open behind it.
        self._posed_elsewhere: int | None = None
        # The exercise opened last, and the student's message before the reply
        # that posed it, None when they had said nothing.
        self._posed_after: tuple[int, str | None] | None = None
        self._fixed_lines = frozenset(reply(key, language) for key in _NOT_THE_WORK)
        # What the drawing last put on the screen holds (``_drawn``).
        self._drawing: dict[str, object] | None = None
        # What the screen could not take when it was sent, until it does or a
        # newer drawing goes up.
        self._owed: _Owed | None = None
        # The drawing of the exercise open, by its id, while the tutor asks another one
        # over it (``_brings_the_board``): it goes up again when it is asked again.
        self._laid_by: tuple[int, board_refresh.Sent] | None = None
        # The drawing put up last, though the screen may not have taken it, and the
        # reply last asked of the model to put one up (``refresh_board``).
        self._sent: board_refresh.Sent | None = None
        # The last table made of the bars of a chart, and that chart, whose place it took.
        self._behind: tuple[dict[str, object], board_refresh.Sent] | None = None
        # What the board is owed goes up by one hand at a time: the tutor's own, in the
        # background or at a turn, or the button's.
        self._delivering = asyncio.Lock()
        # How many times the student's page came back to the room (``page_returned``).
        self._returns = 0
        self._putting_up: SpeechHandle | None = None
        self._asked_to_put_up = float("-inf")
        if show is not None:
            show = self._kept(show)

        @function_tool(raw_schema=END_SESSION)
        async def end_session(raw_arguments: dict[str, object]) -> ToolResult | str:
            return self._end_asked()

        # Only the script can use screen callbacks in an interview. Do not
        # construct lesson tools, a drill or a teaching prompt for it.
        self._rules = experiment.rules if experiment is not None else ""
        self._drill: drill.Drill | None = None
        tools: list[llm.Tool] = []
        if not first_session and experiment is None:
            self._rules, tools, self._drill = self._teaching_tools(
                gates, language, show, offer, checker, breaks
            )
        tools.append(end_session)
        # Tone is subordinate by explicit policy, not by its position in the prompt.
        self._context = context
        self._context_without_plan = context_without_plan
        # What the family told (family.py). A first meeting is told only what to
        # keep away from: the rest it asks the student.
        family = family or Family()
        self._care = care_notes(family)
        self._tone = _joined(persona_notes(persona), family_notes(family))
        self._guidance = ""
        # Whether the student heard a caring line in this session: the model
        # is then told so (``safety.AFTER_A_CARING_LINE``), until the end.
        self._cared = False
        self._language = language
        self._rules_for_talk = ""
        self._engine = engine
        self._base = self._prompt().system
        super().__init__(instructions=self._instructions_now(), tools=tools)
        self._gates = gates
        self._camera = camera
        # The short lines said while a tool works, one after the other, and
        # whether this turn of the student still has one coming: a second tool
        # in the same turn works in silence, or the lines would pile up.
        self._meanwhiles = itertools.cycle(MEANWHILE)
        self._meanwhile_due = True
        # The same for the line said when the model fails, once a turn; the
        # steps that failed in a row, and whether the model was given up on
        # for the session, which then closes (``on_unavailable``).
        self._hold_on_due = True
        self._failures = 0
        self._given_up = False
        # Whether this turn of the student put something on the screen, and the
        # kind of drawing the tutor last put there (``backing``).
        self._drew = False
        self._showing: str | None = None
        # The last message before it was drawn: what follows is said over it.
        self._drawn_after: str | None = None
        # The drawing up that takes an answer on the board, with its answer.
        self._open_answer: board_answers.Open | None = None
        self._end_near = frozenset(reply(key, language) for key in _END_NEAR)
        # The frame taken when the student pressed the button, until it is used.
        self._shown: rtc.VideoFrame | None = None
        # The sheets of homework the student accepted (``homework_accepted``):
        # the exercises of each, by the id of the message it is in the
        # conversation. They are theirs for the rest of the session.
        self._homework: dict[str, tuple[str, ...]] = {}
        # The turns with a number that may have been heard wrong, and how they are read
        # from then on (``_reads_misheard``). In memory only, as the conversation.
        self._meant: dict[str, str] = {}
        # The student's messages that a picture of theirs went to the model with.
        self._pictured: set[str] = set()
        self._hazards_in_a_row = 0
        # Whether the turn before was one the physical-safety gate was unsure about.
        self._unsure_before = False
        # Told how sure the speech recognition was of each final transcript,
        # and how long each stage of a push-to-talk turn took.
        self._timing = timing
        # A new hold may receive its first transcript only after release.
        self._awaiting_final = True
        # Whether a turn's reply is asked while the gates judge it, the reply
        # asked so, and how many were taken and dropped (counts only).
        self._asks_early = early_reply
        self._early: EarlyReply | None = None
        self.early_replies = {"used": 0, "dropped": 0}
        # What the voice made ahead of it being said: the lines said while a
        # tool works, made once, and with `voice_ahead` the first sentence of
        # the reply the output gate is judging.
        self._voice = voice
        self._voice_pitch = voice_pitch
        self._lines_voiced: dict[str, list[rtc.AudioFrame]] = {}
        self._held: HeldVoice | None = None
        # How often each was said, and how often a sentence was not (counts only).
        self.voiced_ahead = {"sentences_said": 0, "sentences_dropped": 0, "lines_said": 0}
        self._ahead = (
            VoiceAhead(give=self._give_voice, approve=self._approve_voice, drop=self._drop_voice)
            if voice is not None and voice_ahead
            else None
        )
        # Which answer of the engine is being said. Lines of an older one stop
        # as soon as a newer answer arrives.
        self._script_turn = 0
        # A first meeting's lines the student took the floor before: they are
        # said once the student is answered, or once the hold came to nothing.
        self._unsaid: tuple[Line, ...] = ()
        # The talk button is down, or words of a hold are still to be judged.
        self._floor_taken = False
        # What the engine waits for, as its last answer said; and, while a
        # photo of the homework is read, what is set once the engine has
        # heard what it showed.
        self._awaits: Awaits | None = None
        # The engine's latest line that was heard to its end: said again in
        # place of a reply of the model's that was nothing but a goodbye.
        self._script_line: str | None = None
        # The question of the engine's that the student has yet to answer.
        self._open_question: str | None = None
        # Whether the engine's own activity is over while the room stays
        # open: the goodbye is then the model's to say.
        self._script_over = False
        self._reader = reader
        self._reading: asyncio.Event | None = None
        self._show = show
        # Where answers to tap go, and those the model offered for the question
        # it is about to ask, until that reply is over (``_after_the_question``).
        self._offer = offer
        self._asked: choices.Asked | None = None
        self._right = right
        self._not_yet = not_yet
        self._notify = notify
        self._model_done_at = 0.0
        # When the voice last began to say something (``_goes_on_if_nothing_is_heard``).
        self._voiced_at = 0.0
        # The model's questions about stories said in this meeting: none is asked twice.
        self._followups: list[str] = []
        self._watches: set[asyncio.Task[None]] = set()
        self._tutor_name = persona.name
        self._student_name = student_name
        self._session_number = session_number
        self._session_zero = session_zero
        # An exercise that may be a step of the exam's question and not one more
        # like it: code registered it from the tutor's own words
        # (``_pose_what_was_asked``), or it was open when the answer was reached.
        self._a_step: int | None = None
        # The exercise open that code took from a story of prices or from a mean, by its id,
        # and what reads whether a part of it is asked.
        self._of_a_story: tuple[int, ModuleType] | None = None
        # The greeting said, when it asks about the student's day.
        self._asked_their_day = ""
        # Whether the student said no to stopping, or asked for more, and has not
        # spoken of leaving since; and whether the turn before said yes to the
        # question whether to stop with something else beside it.
        self._stays = False
        self._half_agreed = False
        # The choice they were given last (``_way_out``).
        self._last_way_out = ""
        # The forms the student has used of themselves (``anybody``): in memory only.
        self._their_forms: frozenset[str] = frozenset()
        # The holds in a row no word was made out of (``not_heard``).
        self._unheard = 0
        # What closes the session when the student says goodbye, and when the
        # model cannot answer any more; set by the worker, which owns the
        # session's pace and its platform.
        self.on_goodbye: Callable[[], None] | None = None
        # Told before that, as soon as it is known: what is due is said first.
        self.on_closing: Callable[[], None] | None = None
        self.accept_extension: Callable[[str], bool] | None = None
        self.on_unavailable: Callable[[], None] | None = None
        # Told the words of a turn stopped as a physical hazard.
        self.on_hazard: Callable[[str], None] | None = None
        # What hears that the student finished a turn, spoken or typed, before
        # anything is decided about it: the pace counts it as their being
        # there. It is told nothing of what was said.
        self.on_heard: Callable[[], None] | None = None

    def _teaching_tools(
        self,
        gates: Gates,
        language: str,
        show: Show | None,
        offer: Offer | None,
        checker: Checker | None,
        breaks: bool,
    ) -> tuple[str, list[llm.Tool], drill.Drill]:
        """The teaching prompt and its capabilities are built together, only for lessons."""
        instructions = INSTRUCTIONS

        @function_tool(raw_schema=comparison.SCHEMA)
        async def compare_numbers(raw_arguments: dict[str, object]) -> str:
            return comparison.compare(raw_arguments.get("left"), raw_arguments.get("right"))

        tools: list[llm.Tool] = [compare_numbers]
        if show is not None:
            instructions = with_notes(instructions, SCREEN)

            if self._board:
                instructions = with_notes(instructions, board.RULE)

            @function_tool(raw_schema=visuals.tool_schema(progressive=self._board is not None))
            async def show_tool(raw_arguments: dict[str, object]) -> str:
                send = show
                exercise_options = False
                takes: frozenset[str] = frozenset()
                if "icon" in raw_arguments and raw_arguments.get("kind") != "count_objects":
                    return (
                        "For a pictured count, use count_objects with just icon and count "
                        "when supported. Otherwise write the exercise about the same subject."
                    )
                kind = raw_arguments.get("kind")
                adjusted = False
                recounted = ""
                if (
                    self._engine is None
                    and kind in ("fraction_bars", "fraction_circle")
                    and "respond" not in raw_arguments
                    and not visuals.problems(raw_arguments)
                ):
                    turn = self._turn_answered()
                    title = raw_arguments.get("title", "")
                    if turn is self._turn and turn.passed and isinstance(title, str):
                        example = turn.example or depiction.example(title, "", self._language)
                        if example and example is not depiction.CLOCK:
                            if depiction.unfit(title, self._language, example.draw):
                                return f"Use {example.draw} and a matching title for this example."
                            if example.draw != kind:
                                # Only the shape changes. present validates it and gates the text.
                                raw_arguments = {**raw_arguments, "kind": example.draw}
                                adjusted = True
                if isinstance(kind, str) and kind in visuals.METHOD_FIELDS:
                    turn = self._turn_answered()
                    if not turn.view or not turn.view.method_visuals:
                        return "This screen cannot draw that method. Use a written exercise."
                    if turn.board_help != "explain":
                        return "Keep the current drawing. The session engine owns its hints."
                if kind == "map":
                    turn = self._turn_answered()
                    if not turn.view or not turn.view.maps:
                        return "This screen cannot draw maps. Explain without one."
                if isinstance(kind, str) and kind in arrange.KINDS:
                    # A board that takes cards arranged on it draws them; any other may not.
                    turn = self._turn_answered()
                    if not turn.view or f"{kind}.arrange" not in turn.view.answers:
                        return "This screen cannot draw cards to arrange. Use a written exercise."
                if refused := self._put_again(self._turn_answered(), raw_arguments):
                    return refused
                if raw_arguments.get("kind") == "code":
                    logger.info("code board requested", extra={"turn": TURN.get()})
                if self._board:
                    turn = self._turn_answered()
                    exercise_options = bool(turn.view and turn.view.exercise_options)
                    # An answer on the board is checked as an answer to a computation is,
                    # and joins the conversation as a check_answer (``_checked_on_the_board``):
                    # without the checker, and in a session the engine runs, which owns its
                    # exercises, the student answers by voice.
                    if turn.view and self._checker is not None and self._engine is None:
                        takes = turn.view.answers
                    if raw_arguments.get("kind") == "board_step":
                        return await self._board_step(turn, raw_arguments)
                    if turn.board_used and self._checking.locked():
                        # An exercise is being posed beside it, which may be another one.
                        async with self._checking:
                            pass
                    if (
                        turn.board_interrupted
                        or self._drawn_already(turn)
                        or turn is not self._turn
                    ):
                        return "Keep the visible drawing and wait for the learner."
                    if (
                        self._engine is None
                        and turn.view
                        and turn.view.counter_icons
                        and visuals.captioned_counter_group(raw_arguments)
                    ):
                        return (
                            "Use count_objects with the matching icon for a named count, or a "
                            "written exercise for other statements. Leave a single group of "
                            "abstract counters untitled and unlabeled."
                        )
                    counting = raw_arguments.get("kind") == "count_objects"
                    if counting:
                        if (
                            not turn.passed
                            or self._engine is not None
                            or turn.board_help != "explain"
                        ):
                            return "Stay with the current activity and its question."
                        if self._checker and self._checker.exercise:
                            return (
                                "Stay with the open exercise. Do not ask a new counting question."
                            )
                        if not turn.view or not turn.view.counter_icons:
                            return (
                                "This screen cannot confirm object pictures. "
                                "Use a written exercise about the same subject."
                            )
                        asked = turn.wanted.counted if turn.wanted else None
                        if (
                            asked is not None
                            and turn is self._turn
                            and raw_arguments.get("icon") != asked.icon
                        ):
                            # The object they asked to count; nothing else
                            # changes: the count, and the question code writes
                            # for it, which the output gate reads as ever.
                            raw_arguments = {**raw_arguments, "icon": asked.icon}
                            recounted = asked.name
                        try:
                            raw_arguments = visuals.counting_question(raw_arguments, self._language)
                        except ValueError as error:
                            return str(error)
                        if recounted:
                            logger.info("counted object matched to the request")
                    if (
                        turn.view
                        and not adjusted
                        and raw_arguments.get("kind") in ("fraction_bars", "rectangle")
                        and not visuals.problems(raw_arguments)
                    ):
                        change = turn.view.from_visual(raw_arguments)
                        if turn.board_help != "explain":
                            return "Keep the current drawing. The session engine owns its hints."
                        if change == {}:
                            return (
                                f"{turn.view.note} Already visible. To add a mark use "
                                'kind=board_step, change={"action":"mark","part":"top"} '
                                "with the intended part. A title does not mark it."
                            )
                        if change:
                            return await self._board_step(
                                turn,
                                {"kind": "board_step", "change": change},
                                asked_whole=True,
                                labelled=board.writes_its_fraction(raw_arguments),
                            )

                    async def guarded(visual: dict) -> bool | None:
                        if turn is not self._turn or turn.board_interrupted:
                            if counting:
                                turn.board_reply = visuals.COUNT_WITHOUT_SCREEN[self._language]
                            return False
                        if self._drawn_already(turn):
                            return False
                        if turn.view:
                            # Validation and the output gate succeeded. Reserve before sending.
                            turn.board_used, turn.posed_over = True, ""
                            owed, self._owed = self._owed, None
                            self._keeps_the_chart(turn, raw_arguments)
                            at, before = self._board_at, turn.view.revision
                            applied = await self._replace_board(turn, visual, raw_arguments)
                            if counting:
                                confirmed = bool(
                                    applied
                                    and turn.view
                                    and turn.view.revision != before
                                    and turn.view.counter_icons
                                    and turn.view.scene is None
                                )
                                turn.board_reply = (
                                    visual["title"]
                                    if confirmed
                                    else visuals.COUNT_WITHOUT_SCREEN[self._language]
                                )
                                return (
                                    confirmed and turn is self._turn and not turn.board_interrupted
                                )
                            if not applied and at == self._board_at:
                                # The exam did not go on to another step meanwhile.
                                self._owed = owed
                                self._owes_the_board(turn, {"replace": visual}, raw_arguments)
                            return applied
                        if not turn.board_legacy:
                            self._owes_the_board(turn, {"replace": visual}, raw_arguments)
                            return False
                        return await show(visual)

                    send = guarded
                if refused := self._not_asked(
                    self._turn_answered(), raw_arguments.get("kind"), raw_arguments
                ):
                    return refused
                written = " ".join(visuals.lines_of(raw_arguments))
                if held := self._skips_ahead(self._turn_answered(), written, raw_arguments):
                    return held
                told = await present(
                    raw_arguments,
                    gates,
                    send,
                    exercise_options=exercise_options,
                    language=self._language,
                    takes=takes,
                    checker=self._checker,
                )
                shown = told in (SHOWN, ANSWER_BY_VOICE)
                self._drew = self._drew or shown
                if shown:
                    self._showing = str(raw_arguments["kind"])
                    self._drawn = dict(raw_arguments)
                    if adjusted:
                        logger.info("fraction shape matched to example")
                        return f"Drawn as {depiction.FIGURES[self._showing]}. {told}"
                    if recounted:
                        return f"Drawn as {recounted}. {told}"
                    if facts := visuals.map_facts(raw_arguments):
                        return f"{told} {facts}"
                if told == SHOWN and "respond" in raw_arguments and self._board:
                    view = self._turn_answered().view
                    # The screen confirmed it at this revision; its answer is read against it.
                    if view is not None:
                        self._open_answer = board_answers.Open(dict(raw_arguments), view.revision)
                if shown and (seen := depiction.bars(raw_arguments)):
                    return f"{told} {seen} {depiction.one_pair(raw_arguments)}".rstrip()
                return told

            tools.append(show_tool)
        if offer is not None:

            @function_tool(raw_schema=choices.TOOL)
            async def offer_choices(context: RunContext, raw_arguments: dict[str, object]) -> str:
                return await self._offered(raw_arguments, context.speech_handle)

            tools.append(offer_choices)
        if breaks:
            instructions = with_notes(instructions, PACED)
        if checker is not None:
            instructions = with_notes(instructions, CHECKING)

            @function_tool(raw_schema=POSE_EXERCISE)
            async def pose_exercise(raw_arguments: dict[str, object]) -> str:
                expression, skill_id, form = (
                    raw_arguments.get(key) for key in ("expression", "skill_id", "form")
                )
                if not isinstance(expression, str) or not expression.strip():
                    return UNCHECKED
                if self._turn_answered().to_show:
                    return board_refresh.ONLY_THE_BOARD
                # `5 * 2 ** 8` is 5 * 2^8 here and for the platform.
                expression = powers.written(expression)
                async with self._checking:
                    before = checker.exercise
                    told = await checker.pose(
                        expression,
                        skill_id if isinstance(skill_id, str) else None,
                        form if isinstance(form, str) else None,
                        brought=self._finds_no_level(expression),
                    )
                    # Not taken, the tutor asks something else now, and the
                    # exercise before stays open behind it until it is posed again.
                    self._posed_elsewhere = (
                        before.id if told is None and before is not None else None
                    )
                    self._note_the_pose(checker.exercise)
                    self._makes_way(expression)
                    answer = await self._checked_after_a_pose(checker, before, told or UNCHECKED)
                await self._catches_up(self._turn_answered())
                return answer

            @function_tool(raw_schema=CHECK_ANSWER)
            async def check_answer(raw_arguments: dict[str, object]) -> str:
                said = raw_arguments.get("said")
                if not isinstance(said, str) or not said.strip():
                    return UNCHECKED
                if self._turn_answered().to_show:
                    return board_refresh.ONLY_THE_BOARD
                return await self._checked_by_the_model(checker, said)

            tools += [pose_exercise, check_answer]

        practice = drill.Drill()

        @function_tool(raw_schema=POSE_PHRASE)
        async def pose_phrase(raw_arguments: dict[str, object]) -> str:
            sentence = raw_arguments.get("sentence")
            return practice.pose(sentence if isinstance(sentence, str) else "")

        @function_tool(raw_schema=CHECK_PHRASE)
        async def check_phrase(raw_arguments: dict[str, object]) -> str:
            expected = practice.expected
            said, contour = practice.check()
            # The student sees the tune of their own voice, drawn from the measurement.
            if contour is not None and expected is not None and show is not None:
                await show(drill.visual(contour, expected, language))
                self._showing, self._drawn = "contour", None
                self._open_answer = self._owed = None
            return said

        tools.extend((pose_phrase, check_phrase))
        return instructions, tools, practice

    def _goodbye(self, text: str) -> bool:
        """Whether this turn was the student's goodbye, and the session now closes."""
        if self.on_goodbye is None or not farewell.said_goodbye(text):
            return False
        if next_step.says_back(text, self._last_line()):
            # «Goodbye», after «repite: goodbye».
            return False
        self._closes_after(self._due_of_the_exam(self._turn))
        return True

    def _due_of_the_exam(self, turn: _Turn) -> str:
        """What a student who leaves is still to be told: that what they have
        just answered is right, or, with only a mistake said for them to
        correct, what is. "" when nothing is due."""
        review = turn.review
        right = turn.answered_right or turn.read_right
        if right or (review and (review.right or review.news == "reached")):
            return SOLVED[self._language]
        return (review.owes if review is not None else "") or turn.counted

    def _closes_after(self, line: str) -> None:
        if self.on_closing is not None:
            self.on_closing()
        if line:
            self._in_background(self._says_and_closes(line))
        elif self.on_goodbye is not None:
            self.on_goodbye()

    def _end_asked(self) -> ToolResult | str:
        """The model's end_session: the session closes with the fixed farewell
        when the student's own words back it, and otherwise they are asked,
        with a fixed line, whether they want to stop, where that is in place
        (``_still_to_do``).

        The model never ends a session by itself: in a pilot session it signed
        off minutes into a long one (``backing``). What backs an end is read in
        code from the student's turn (``_Turn.leaving``): words that say
        goodbye or ask to stop (``farewell.mentions_leaving``), or a yes to
        that question (``farewell.answer_to_stopping``). Either way the fixed
        line is all that is said: the call's result joins the conversation and
        asks for no reply.

        In a session the engine runs nothing is asked: only the engine asks
        there, and it reads every answer as one to its own question."""
        turn = self._turn_answered()
        if self.on_goodbye is None or turn.end_asked:
            return SESSION_GOES_ON
        if (held := self._one_more_due(turn)) is not None:
            return held
        if (due := self._still_to_do(turn)) is not None:
            return due
        turn.end_asked = True
        # Whether their words backed it only: never what they said.
        logger.info("the model asked to end the session", extra={"backed": turn.leaving})
        # Over their exam, a right answer is said to be right before any other
        # line: what the model writes beside this call is not said.
        due = self._due_of_the_exam(turn)
        if turn.leaving:
            self._closes_after(due)
            return ToolResult(SESSION_CLOSING, reply_required=False)
        if self._engine is not None:
            return SESSION_GOES_ON
        if self._review is not None:
            self._review = turn.review = self._review.asked_to_stop()
        turn.asked_to_stop = True
        self._in_background(self._ask_whether_to_stop(due))
        return ToolResult(STOP_ASKED, reply_required=False)

    def _one_more_due(self, turn: _Turn) -> ToolResult | str | None:
        """What the model reads when it ends a session over the exam in the
        turn that gave a question's right answer, with the one more like it
        still due, or while the mistake they were to correct stands; None when
        it may end it, as when they asked to stop. Told once, and then a fixed
        line goes on in its place. An answer that code only saw in their words
        is the model's to judge, so it may insist."""
        review = turn.review
        if review is None or turn.leaving or self._engine is not None:
            return None
        reached = review.news == "reached" or bool(review.owes)
        if not reached and (turn.held_to_it or not review.named):
            return None
        # That it happened only: never the question nor what was said.
        logger.info("an end asked with one more due", extra={"again": turn.held_to_it})
        if turn.held_to_it:
            turn.end_asked = True
            self._in_background(self._says(review.owes_and_goes_on or SETTLED[self._language]))
            self._moves_the_review(turn, review.ended_too_soon())
            return ToolResult(review.go_on, reply_required=False)
        turn.held_to_it = True
        return review.go_on

    def _still_to_do(self, turn: _Turn) -> ToolResult | str | None:
        """What the model reads when it ends a session that the turn says
        nothing of leaving, with questions of the exam left, once they said
        that they do not want to stop, or in answer to their work, unless the
        clock said the end is near. None when they may be asked: asked in any
        other case, the question took the place of the answer they were owed,
        again and again. Near the end they are asked once the model was sent
        back to what they said, where code cannot say how it went.

        A model with nothing left but the end keeps nobody where they are: who is
        stuck at the exam's question is offered to leave it, and with none left the
        second turn in a row ends with a choice (``_way_out``)."""
        if turn.leaving or turn.may_stop or self._engine is not None:
            return None
        due = turn.review.still_due if turn.review is not None else ""
        if not due and self._closing(self.chat_ctx):
            if turn.held_to_it or not self._owes_an_answer(turn):
                return None
            turn.held_to_it = True
            return NOT_ENDED
        if line := self._out_of_the_question(turn):
            turn.end_asked = True
            self._in_background(self._goes_on_and_says(turn, line))
            return ToolResult(SESSION_GOES_ON, reply_required=False)
        stays = bool(due) or self._stays or turn.one_more or turn.went_on
        if not stays and not self._answers_the_work(turn):
            return None
        # That it happened only: never the question nor what was said.
        logger.info("an end nothing backed goes on", extra={"exam": bool(due)})
        turn.goes_on = turn.answers_it
        note = THEY_ANSWERED if turn.answers_it else NOT_ENDED
        if not due and turn.review is not None and turn.review.done:
            # They go on with something else: its notes ask for an end at every turn.
            self._moves_the_review(turn, turn.review.asked_to_stop())
        if due:
            return due
        again = turn.refused > 0 and (stays or turn.refused > 1)
        turn.refused = 2 if turn.went_on else turn.refused_before + 1
        if turn.chose == "other" or (again and self._may_choose(turn)):
            turn.end_asked = True
            self._in_background(self._says(self._way_out(turn)))
            return ToolResult(SESSION_GOES_ON, reply_required=False)
        insists = again and turn.has_chosen
        if stays and not (turn.answered_right or insists):
            return note
        if turn.held_to_it or insists:
            # It insists: a fixed line goes on in its place.
            turn.end_asked = True
            self._in_background(self._says(self._goes_on_line(turn)))
            return ToolResult(SESSION_GOES_ON, reply_required=False)
        turn.held_to_it = True
        if turn.answered_right:
            turn.told_first, turn.to_tell = True, turn.to_tell or ""
        return note

    def _out_of_the_question(self, turn: _Turn) -> str:
        """The way out of the exam's question for who is stuck at it (``Review.way_out``), in
        place of an end that only the model wants, called or said; "" where it is not due.
        The session goes there once it is said (``_goes_on_with_the_reply``)."""
        review = turn.review
        if (
            review is None
            or not (review.still_due and review.going_nowhere)
            or turn.leaving
            or turn.may_stop
            or self._closing(self.chat_ctx)
        ):
            return ""
        turn.follows, line = review.way_out()
        # The step only: never the question nor what was said.
        logger.info("an end nothing backed gives a way out", extra={"step": review.step})
        return line

    async def _goes_on_and_says(self, turn: _Turn, line: str) -> None:
        """A line written for the exam (``turn.follows``), with the session and the board
        taken first where it leaves them. Nothing once they spoke again."""
        if turn is self._turn:
            await self._goes_on_with_the_reply(turn, line)
            await self._says(line)

    def _may_choose(self, turn: _Turn) -> bool:
        """Whether a choice answers the turn: not one that code found right or that asks
        whether it is, nor one that already says what they want to do, or the next one."""
        told = turn.answered_right or turn.asks_if_right
        return not (told or turn.wants_more or turn.one_more or turn.has_chosen)

    def _ends_with_a_choice(self, turn: _Turn) -> bool:
        """Whether the reply to the turn gives them a choice where it would only say goodbye
        or leave them nothing to do: the second turn in a row with an end refused. And what
        they want to do, once they chose other work."""
        again = turn.refused > 1 and self._may_choose(turn)
        return (again or turn.chose == "other") and not self._closing(self.chat_ctx)

    def _way_out(self, turn: _Turn) -> str:
        """The fixed line for a model that only asks for the end, turn after turn: a choice
        between a drawing and other work, in other words than the last one. With no board,
        whether to go on with something else; and what, once they chose that."""
        if turn.chose == "other":
            asks = (WHAT_NOW[self._language], next_step.LINES[self._language]["unsure"][1])
            return next(way for way in asks if not self._last_line().endswith(way))
        draws = self._show is not None and turn.board_help == "explain"
        lines, last = next_step.LINES[self._language], self._last_line()
        ways = next_step.WAYS_OUT[self._language] if draws else lines["over"]
        others = [way for way in ways if not last.endswith(way)]
        line = next((way for way in others if way != self._last_way_out), others[0])
        turn.way_out, turn.then, self._last_way_out = True, line, line
        # That it was given only: never what was said.
        logger.info("a way out was offered", extra={"draws": draws})
        return line

    def _goes_on_line(self, turn: _Turn) -> str:
        """The fixed line that goes on after an answer with no reply, in any course: that
        it is right, only when code knows, and what to do now, in other words than the
        line just said."""
        lines, last = next_step.LINES[self._language], self._last_line()
        unsure = lines["open"] if turn.has_chosen else lines["unsure"]
        ways = lines["over"] if turn.answered_right else unsure
        turn.then = next(way for way in ways if not last.endswith(way))
        return f"{self._due_of_the_exam(turn)} {turn.then}".strip()

    def _back_to_work(self, turn: _Turn) -> str:
        """The fixed line for a reply with nothing left to say: after a refused end, the
        one that goes on from their answer, or a choice after the second in a row."""
        left_one = self._left_one(turn)
        if left_one and turn.chose == "other":
            return self._takes_up_what_they_want(turn)
        if self._ends_with_a_choice(turn):
            return self._way_out(turn)
        if line := self._goes_on_in_the_exam(turn):
            return line
        goes_on = turn.goes_on or turn.refused or turn.has_chosen or self._due_of_the_exam(turn)
        if not goes_on and left_one:
            return self._takes_up_what_they_want(turn)
        return self._goes_on_line(turn) if goes_on else reply("declined", self._language)

    def _left_one(self, turn: _Turn) -> bool:
        """Whether they left a question of the exam, with nothing of it still to come: what
        they want to practice goes on then (``_takes_up_what_they_want``)."""
        return turn.review is not None and turn.review.done and turn.review.unwanted

    def _goes_on_in_the_exam(self, turn: _Turn) -> str:
        """The same over the exam, while something of it is due: what is right, after only
        the mistake was said, or the line that goes on with the question, after that they
        are right when they are. What answers «¿En qué te ayudo?» is not read as an answer
        to it (``Review.heard``), so a model that only said goodbye kept them there, and the
        same was said without end."""
        review = turn.review
        if review is None or turn.leaving or turn.may_stop or self._closing(self.chat_ctx):
            return ""
        if review.owes:
            turn.follows = review.ended_too_soon()
            return review.owes_and_goes_on
        if review.stayed and (line := self._goes_on_anew(turn)):
            # «¿Cómo seguirías?», turn after turn, took who is stuck nowhere.
            return line
        after = review.comes_next("", self._language) if review.still_due else None
        if after is None:
            return ""
        at, number = after
        before = self._last_line()
        turn.then = next_step.line("", turn.heard, at, self._language, before=before, number=number)
        return f"{self._due_of_the_exam(turn)} {turn.then}".strip() if turn.then else ""

    def _goes_on_anew(self, turn: _Turn) -> str:
        """What code says to who is stuck at the exam's question when the model has nothing
        new for them (``Review.anew``). "" when they are not, or were just right, or have
        said yes to what the tutor offered them, which is no time to offer something else."""
        review = turn.review
        if review is None or not review.needs_news or review.takes_offer:
            return ""
        if turn.answered_right or turn.read_right:
            return ""
        turn.follows, line = review.anew()
        return line

    def _answers_the_work(self, turn: _Turn) -> bool:
        """Whether the turn answers the work, with a number or in the words of any
        course, and not whether to stop, or asks whether it is right: they are
        told first how it went. Not the answer
        that ends the exam: that one is said to be right, and then they are
        asked (``_due_of_the_exam``)."""
        review = turn.review
        if turn.asks_if_right:
            return True
        if turn.to_the_work or (review and (review.right or review.news == "reached")):
            return False
        return (
            turn.right_told
            or turn.answers_it
            or answers.mentions_quantity(turn.heard, self._language)
        )

    def _owes_an_answer(self, turn: _Turn) -> bool:
        """Whether the turn asks for more work, or gives or asks about an answer
        that no line of code says how it went."""
        return turn.wants_more or (
            not self._due_of_the_exam(turn)
            and (turn.asks_if_right or answers.mentions_quantity(turn.heard, self._language))
        )

    async def _says(self, line: str) -> None:
        """A fixed line about their answer. Never raises: what follows it does
        not depend on it."""
        try:
            await self.session.say(line, add_to_chat_ctx=True, allow_interruptions=True)
        except Exception as error:
            logger.warning("a fixed line was not said", extra={"error": type(error).__name__})

    async def _says_and_closes(self, line: str) -> None:
        await self._says(line)
        if self.on_goodbye is not None:
            self.on_goodbye()

    async def _ask_whether_to_stop(self, due: str) -> None:
        if due:
            await self._says(due)
        try:
            await self.session.say(
                reply("stop_for_today", self._language),
                add_to_chat_ctx=True,
                allow_interruptions=True,
            )
        except Exception as error:
            # Nothing was closed: the session goes on, and they can ask again.
            logger.warning(
                "the question whether to stop was not said", extra={"error": type(error).__name__}
            )

    async def _lets_them_go(self, turn: _Turn, message: llm.ChatMessage) -> bool:
        """Whether a turn that asks to leave (``farewell.asks_to_leave``) was
        answered here, ahead of the exam and the model: told by either that the
        session went on, a tired student could not leave it. It closes with
        the fixed farewell, or they are asked, with the fixed line, whether
        they want to stop. The engine asks in its own session, so there only
        what is plain closes it."""
        text = message.text_content or ""
        asks = farewell.asks_to_leave(text)
        if not asks or self.on_goodbye is None or next_step.says_back(text, self._last_line()):
            return False
        # Asked already, that they ask for it is their answer: never the same twice running.
        again = self._asked_whether_to_stop()
        closes = asks == "leave"
        if self._engine is None:
            closes = closes or (again and farewell.answer_to_stopping(text) != "no")
        if not closes and (again or self._engine is not None):
            return False
        # Whether it closed only: never what they said.
        logger.info("a student asked to leave", extra={"closes": closes})
        due = self._due_of_the_exam(turn)
        if turn.review is not None and turn.review.news == "reached":
            await self._found_right(turn, "exam")
        if closes:
            self._closes_after(due)
            return True
        await self._keep(message)
        turn.passed = turn.asked_to_stop = True
        # What else the turn says moves nothing, but for a right answer.
        review = turn.review if due else self._review
        self._review = turn.review = review and review.asked_to_stop()
        await self._ask_whether_to_stop(due)
        return True

    def _asks_to_stop_instead(self, turn: _Turn) -> str:
        """The fixed question whether to stop, in place of a reply that sent
        back to the work a student who brought up leaving. "" where it is not
        asked."""
        if self.on_goodbye is None or self._engine is not None or turn.end_asked:
            return ""
        if turn.review is not None:
            self._moves_the_review(turn, turn.review.asked_to_stop())
        turn.asked_to_stop = True
        return reply("stop_for_today", self._language)

    @property
    def asked_to_stop(self) -> bool:
        """Whether the student is still to answer whether they want to stop."""
        return self._turn.asked_to_stop

    def _asked_whether_to_stop(self) -> bool:
        """Whether the tutor's last line asked the student whether to stop."""
        asked = reply("stop_for_today", self._language)
        for item in reversed(self.chat_ctx.items):
            if item.type == "message" and item.role == "assistant":
                return (item.text_content or "").strip() == asked
        return False

    def _reads_leaving(self, turn: _Turn, text: str) -> None:
        """Reads, as the turn begins, whether its words may say the student is
        leaving, for the model's own end_session should it call it: before a
        reply is asked while the gates judge the turn (``_ask_early``), so
        that request and the one after the gates carry the same notes. Words
        they were asked to say (``next_step.says_back``) say nothing of it, nor
        of the form they use of themselves (``_for_anybody``)."""
        last = self._last_line()
        answered = next_step.answers_it(text, last)
        text = "" if next_step.says_back(text, last) else text
        self._their_forms |= anybody.of_themselves(text)
        turn.may_stop = farewell.speaks_of_stopping(text)
        turn.one_more = farewell.one_more_first(text)
        turn.asks_if_right = next_step.asks_if_right(text)
        answer = farewell.answer_to_stopping(text)
        half_agreed, self._half_agreed = self._half_agreed, False
        if not self._asked_whether_to_stop():
            turn.leaving = farewell.mentions_leaving(text) or farewell.takes_the_offer_to_stop(
                last, text
            )
            # «Sí, sigamos» to an offer of the model's own says no to stopping too.
            no = answer == "no" and not turn.may_stop and farewell.offers_to_stop(last)
            self._reads_staying(turn, text, no)
            # An exam has its own notes to its end, as a script of its own has.
            scripted = self._first_session or self._experiment is not None
            turn.answers_it = (
                answered
                and not (scripted or turn.wants_more or turn.one_more or turn.asks_if_right)
                and not turn.chose
                and (self._review is None or self._review.closed)
            )
            return
        if turn.asks_if_right or (answer == "maybe" and next_step.wants_more(text)):
            # «¿Está bien o está mal?» was read as a yes with a doubt: asked twice, it closed.
            answer = ""
        if answer == "maybe" and half_agreed:
            # They are asked again once, and never the same twice running.
            answer = "yes"
        self._half_agreed = answer == "maybe"
        lost = answers.to_check(text, "", self._language).kind == "help"
        turn.leaving, turn.may_stop = answer == "yes", turn.may_stop or answer == "maybe"
        turn.to_the_work = answer in ("", "maybe") and not lost
        # «3/8», «no entiendo»: asked the same again, they heard it turn after turn.
        works = lost or answers.mentions_quantity(text, self._language)
        turn.went_on = answer == "" and works and not turn.asks_if_right
        self._reads_staying(turn, text, answer == "no")

    def _reads_staying(self, turn: _Turn, text: str, said_no: bool) -> None:
        """Whether they are to be offered to stop from this turn on: not once they
        said no to it (``said_no``), asked for more or went past the exam's last question
        (``_reads_review``), until they speak of leaving or want no other. After the one
        more they ask for, it is in place to ask them."""
        another = next_step.answer_to_another(text, self._last_line())
        more = next_step.wants_more(text) or (
            another == "yes" and not (turn.may_stop or says_tired(text))
        )
        turn.wants_more = (
            more and not (turn.leaving or turn.one_more) and not farewell.asks_to_leave(text)
        )
        if turn.wants_more:
            # «No quiero más sumas, ¿podemos hacer fracciones?»
            turn.may_stop = False
        if not (turn.leaving or turn.may_stop or turn.one_more):
            turn.chose = next_step.chooses(
                text, self._last_line(), self._language, way_out=turn.after_a_way_out
            )
        if turn.chose == "other" and self._review is not None and self._review.still_due:
            # It is the exam's question that they leave (``Review.heard``).
            turn.chose = ""
        if turn.chose:
            turn.wants_more, another = turn.chose == "other", "yes"
        stays = self._stays and not (turn.leaving or turn.may_stop or another == "no")
        stays = stays or said_no or turn.wants_more or bool(turn.chose)
        self._stays = stays and not turn.one_more

    def _reads_review(self, turn: _Turn, text: str) -> None:
        """Reads, as the turn begins too, what its words change of where the
        session over their exam is (``review``). Never raises: a turn that
        cannot be read leaves it as it was, and the tutor judges it."""
        last = self._last_line()
        # Cut short by the student, only its beginning is in the conversation.
        turn.tells_their_day = (
            bool(last) and self._asked_their_day.startswith(last) and len(text.split()) > 2
        )
        turn.heard = text
        if self._review is None:
            return
        if farewell.asks_to_leave(text):
            text = farewell.besides_leaving(text)
        # The clue offered to who is quiet for a while: they answer the question.
        a_clue = last == reply("practice_check_in", self._language)
        try:
            told = homework_math.proposal(text, [], self._language)
            turn.review = self._review.heard(
                text,
                self._said_since_the_student(),
                self._language,
                drawn=self._drawn,
                to_a_line=turn.after_a_stop
                or (self._after_a_fixed_line() and not (turn.to_the_work or a_clue)),
                problem=told.problem if told is not None else "",
                posed=self._posed_since_the_student(),
            )
        except Exception as error:
            logger.warning("turn of a review not read", extra={"error": type(error).__name__})
            return
        past_it = turn.review.done and turn.review.news == "next"
        if past_it and not (turn.leaving or turn.may_stop or turn.one_more):
            # Past the last question by their own words, they go on with something else.
            self._stays = True

    async def _reached_in_the_exam(self, turn: _Turn, words: str) -> list[llm.ChatItem] | None:
        """The check of a turn whose words give the right answer of the exam's
        question at hand: the screen marks it, and the model reads it as a
        check of its own, which stays in the conversation. None for any other
        turn. An exercise open for that same computation is counted by the
        checker, whose words are not told: it may ask for a simpler form than
        the sheet's. One open for anything else is not asked about: it would
        call the answer wrong."""
        review = turn.review
        if review is None or review.news != "reached":
            return None
        checker = self._checker
        exercise = checker.exercise if checker is not None else None
        turn.passed, turn.words = True, words
        self._a_step = exercise.id if exercise is not None else None
        await self._found_right(turn, "exam")
        if checker is not None and exercise is not None:
            if review.settled_by(exercise.expression):
                async with self._checking:
                    await self._told(checker, words[: answers.MAX_SAID_CHARS], turn)
        told = RIGHT_OF_ONE_LIKE_IT if review.step == "alike" else RIGHT_IN_THE_EXAM
        told += turn.heard_wrong
        turn.check = TurnCheck("answer", self._a_step, told, ("code",))
        checked = _check_pair(words[: answers.MAX_SAID_CHARS], told)
        context = self.chat_ctx.copy()
        context.insert(checked)
        await self.update_chat_ctx(context)
        return checked

    async def _verified_in_the_exam(self, turn: _Turn) -> None:
        """Reads the sums code verified in the turn against the exam's question
        still open (``Review.verified``). Those of another problem answer
        nothing here: the screen does not mark them, nor is the reply held to
        them, which told the student that they had answered the question."""
        if turn.review is None:
            return
        since = self._said_since_the_student()
        if turn.review.answers_another and not self._is_of_the_exam(turn):
            return
        now = turn.review.verified(turn.verified.facts, since, self._language)
        if now.news == "aside" or now.torn:
            turn.verified = replace(turn.verified, direct=False, awaited=())
        elif now.news == "reached" and turn.review.news != "reached":
            await self._found_right(turn, "exam")
        self._moves_the_review(turn, now)

    def _moves_the_review(self, turn: _Turn, review: Review) -> None:
        """What a check of ``turn``, or the reply to it, found of the session
        over the exam. A newer turn that already began keeps its own."""
        if self._review is turn.review:
            self._review = review
        turn.review = review

    def _skips_ahead(
        self, turn: _Turn, said: str, drawn: Mapping[str, object] | None = None
    ) -> str:
        """The note that holds the tutor to the exam's question when it puts a
        later one by itself, or goes back to one they left (``Review.skips_ahead``),
        "" when it does not.
        Once a turn, unless this turn gave the right answer: code may not have
        read that they were done with this one."""
        review = turn.review
        if (
            review is None
            or (turn.held_to_it and not review.reached)
            or not review.skips_ahead(said, self._language, drawn)
        ):
            return ""
        turn.held_to_it = True
        # That it happened only: never the question nor what was said.
        logger.info("the tutor skipped ahead in the exam", extra={"drawn": drawn is not None})
        behind = review.goes_to_one_left(said, self._language)
        if behind and (review.done or (review.reached and review.news != "reached")):
            return NOT_THAT_ONE
        return review.go_on

    def _is_of_the_exam(self, turn: _Turn) -> bool:
        """Whether what the student answers in ``turn`` is the exam's, which has its own
        key and its own words (``Review.being_answered``). The session is over their exam
        to its end: what the tutor asks of its own, in it or once it is over, is judged as
        in any other. Asked once a turn and kept: an answer found right takes the exam to
        its next question (``_solved_in_the_exam``), which waits from then on and is not
        what they answered. Nor is, over a question still open, the right answer to what
        the tutor made up or asks of a drawing of its own (``Review.answers_another``): any
        other may be the exam's, and nothing is told of it. Never raises: in doubt it is."""
        if turn.of_the_exam is None:
            review = turn.review
            turn.of_the_exam = review is not None and review.being_answered
            if turn.of_the_exam and review is not None and review.answers_another:
                words, right = turn.heard if turn.meant is None else turn.meant, False
                try:
                    # Read as the tutor's own, to know whether it is right.
                    turn.of_the_exam = False
                    if review.over_its_own:
                        found, _, written = self._read_by_code(turn, words)
                        right = found.right and found.direct
                        if not found.facts:
                            right = written is not None and written.right
                    else:
                        right = bool(self._right_of_its_own(turn, words).facts)
                except Exception as error:
                    logger.warning("turn not read", extra={"error": type(error).__name__})
                turn.of_the_exam = not right
        return turn.of_the_exam

    def _asks_of_the_exam(self, said: str) -> bool:
        """Whether what the reply ``said`` asks is the exam's (``_is_of_the_exam``,
        of the turn that will answer it). A platform that does not send its
        questions does not tell them from the tutor's own: it is then."""
        if self._review is None:
            return self._reviewed is not None
        return not self._review.puts_its_own(said, self._language)

    def _facts_told(self, turn: _Turn) -> str:
        """What the model reads of the sums code verified in the turn. What answers the
        exam has its own words, and ends too with the answer that none of them is, but
        for one that the sheet has just found right."""
        verified, review = turn.verified, turn.review
        if review is not None and self._is_of_the_exam(turn):
            last = "" if review.news == "reached" else verified.last
            return review.told(claims.told(verified.facts)) + claims.not_checked(last)
        return claims.told(
            verified.facts, direct=verified.direct, aside=verified.aside, last=verified.last
        )

    def _solved_in_the_exam(self, turn: _Turn, expression: str, *, whole: bool) -> None:
        """What an answer code found right changes of the session over the
        student's exam (``Review.solved``)."""
        if self._review is not None:
            # Before it moves on, for whoever asks later in the turn.
            self._is_of_the_exam(turn)
            self._review = turn.review = self._review.solved(expression, whole=whole)

    def _says_what_is_written(self, turn: _Turn) -> None:
        """Takes what is written for the exam's question as the reply to the
        turn, where it has one for it (``Review.follows``): the model is not
        asked. The session goes there as it is said (``_goes_on_with_the_reply``).
        Not in a turn that asks to leave, or for something of the board."""
        review = turn.review
        if (
            review is None
            or turn.leaving
            or (turn.may_stop and not turn.to_the_work)
            or turn.board_reply
            or (turn.request_display and not (review.put or review.none_left))
            or turn.homework_proposal
            or (turn.check is not None and turn.check.kind == "unclear_amount")
        ):
            return
        exercise = self._checker.exercise if self._checker is not None else None
        stepping = (
            exercise is not None
            and not review.settled_by(exercise.expression)
            and not self._asked_something_else(exercise)
        )
        now, words = review.follows(hurry=self._closing(self.chat_ctx), stepping=stepping)
        if words:
            self._drop_early_reply()
            turn.exam_reply, turn.follows = words, now
            if review.hears:
                self._puts_its_drawing_too(review)
            # The step only: never what was said.
            logger.info("written words follow in the exam", extra={"step": now.step})
        elif now is not review:
            self._moves_the_review(turn, now)

    def _puts_its_drawing_too(self, review: Review) -> None:
        """With the exam's question that code says again its drawing goes up again, over
        any other that is there or on its way: they may not have it in sight."""
        if review.show is not None and (self._owed or self._drawn != review.show):
            self._board_at = NOT_UP

    async def _puts_up_the_next(self, turn: _Turn, *, ours: bool = False) -> None:
        """When the session has gone on to another question of the exam, or to
        another step of it, than the one the board was set for, however it did,
        code puts it up before it is asked about, as it did the first one with
        the greeting. The drawing is the sheet's, written by people. A question
        with none to send takes the one before it off the board, and is the
        model's to draw. What went up since for the question at hand stays:
        under words that are ``ours`` it does not. What was still owed of the
        one before never goes up after it. Never raises."""
        review, show = turn.review, self._show
        if (
            review is None
            or review.done
            or review.shown == self._board_at
            or show is None
            or turn is not self._turn
            or turn.board_interrupted
            or (turn.board_used and not ours)
        ):
            return
        drawn = review.show
        visual = None if drawn is None else dict(drawn)
        try:
            if not (turn.view and await self._replace_board(turn, visual)):
                if turn is not self._turn or turn.board_interrupted:
                    # Still to do, at the next turn.
                    return
                if visual is None:
                    if self._board is not None and not turn.board_legacy:
                        self._board_at = review.shown
                        self._owed = _Owed(turn, {"clear": True}, step=True)
                        self._watch_the_board(turn)
                    return
                await show(visual)
        except Exception as error:
            logger.warning("exam question not drawn", extra={"error": type(error).__name__})
            return
        self._board_at, self._open_answer, self._owed = review.shown, None, None
        if visual is None:
            self._showing = self._drawn = None
            return
        turn.board_used = True
        self._showing, self._drawn = str(visual["kind"]), visual
        self._moves_the_review(turn, replace(review, up=True))

    async def _goes_on_with_the_reply(self, turn: _Turn, said: str) -> None:
        """A reply that asks about another question of the exam takes the
        session there before it is said, and the board with it. Read only when
        the student spoke again (``Review.heard``), they heard one question
        over the drawing of another. What the tutor drew in this same reply is
        for the question it asks. Never raises."""
        review = turn.review
        said, turn.wrote = turn.wrote or said, ""
        follows, turn.follows = turn.follows, None
        if review is None or turn is not self._turn:
            return
        if follows is not None:
            # Code's own words: where they leave it is known.
            none_left, self._still_on = bool(review.none_left) or follows.done, None
            self._moves_the_review(turn, follows)
            await self._puts_up_the_next(turn, ours=True)
            if none_left:
                self._in_background(self._takes_the_solved_one_off(turn))
            return
        drawn = self._drawn if self._drew else None
        shown = visuals.lines_of(dict(drawn)) if drawn else []
        try:
            now = review.taken_up(" ".join((*shown, said)), self._language, drawn)
        except Exception as error:
            logger.warning("reply of a review not read", extra={"error": type(error).__name__})
            return
        if now is not review:
            self._moves_the_review(turn, replace(now, news="next"))
            if self._drew:
                self._board_at = now.shown
        await self._puts_up_the_next(turn)

    async def _takes_the_solved_one_off(self, turn: _Turn) -> None:
        """Takes the drawing of a question already solved off the board when code
        says that none is left: only what the model says is read for the board
        (``_brings_the_board``). Any other drawing stays. Never raises."""
        owed, review = self._owed, self._review
        up = self._drawn if owed is None else owed.drawn
        try:
            behind = review is not None and up is not None and review.is_behind(up, self._language)
        except Exception as error:
            logger.warning("drawing not read", extra={"error": type(error).__name__})
            return
        if behind and self._board is not None and not turn.board_legacy and turn is self._turn:
            gone = _Owed(turn, {"clear": True}, waits=True)
            self._owed = gone if self._drawn is not None else None
            # That it happened only: never the question.
            logger.info("solved question off the board, with none left")
            await self._catches_up(turn)

    async def _session_choice(self, text: str) -> bool:
        if self._goodbye(text):
            return True
        if self.accept_extension is None or not self.accept_extension(text):
            return False
        await self.session.say(
            reply("primary_finish_exercise", self._language),
            add_to_chat_ctx=True,
            allow_interruptions=True,
        )
        return True

    @property
    def turn_check(self) -> TurnCheck | None:
        """How the student's turn now was checked; None while it was not."""
        return self._turn.check

    def _starts_a_turn(self, *, passed: bool = False) -> _Turn:
        """A new turn of the student. Nothing of the turn before is checked with
        it; whether that turn was stopped is kept with it."""
        self._turn = _Turn(
            after_a_stop=not self._turn.passed,
            passed=passed,
            review=self._review and self._review.again(),
            that=self._turn.misread.whose if self._turn.misread else (),
            right_before=self._turn.answered_right,
            refused_before=self._turn.refused_in_a_row,
            after_a_way_out=self._turn.way_out,
            after_choosing=bool(self._turn.chose),
            left_out_before=self._turn.left_out,
        )
        _ANSWERING.set((self, self._turn))
        return self._turn

    def _starts_a_turn_with_no_words(self) -> _Turn:
        """A turn of the student's that a button begins: with no words to check, it is
        never stopped. So the session over the exam is at once as that turn finds it, and
        what code says in reply moves it (``_moves_the_review``), as of a spoken one."""
        turn = self._starts_a_turn(passed=True)
        if self._review is not None:
            self._review = turn.review = self._review.pressed(
                self._said_since_the_student(),
                self._language,
                posed=self._posed_since_the_student(),
            )
        return turn

    def _turn_answered(self) -> _Turn:
        """The student's turn that the reply running now answers: the one it
        was asked for, though newer turns may have begun since. A reply asked
        for no turn of this tutor's answers none: it reuses no check, and
        checks none of the student's words."""
        answering = _ANSWERING.get()
        if answering is not None and answering[0] is self:
            return answering[1]
        return _Turn(passed=True)

    @property
    def _drawn(self) -> dict[str, object] | None:
        """What the tutor last put on the screen, as it was drawn."""
        return self._drawing

    @_drawn.setter
    def _drawn(self, drawn: dict[str, object] | None) -> None:
        if drawn != self._drawing:
            items = self.chat_ctx.items
            self._drawn_after = items[-1].id if items else None
        self._drawing = drawn

    def _said_over_it(self, chat_ctx: llm.ChatContext) -> list[tuple[bool, str]]:
        """What was said since the drawing up was put there, or in all that is
        at hand when that is not known: whether the student said it, and the
        words."""
        items = chat_ctx.items
        since = next((at + 1 for at, one in enumerate(items) if one.id == self._drawn_after), 0)
        return [
            (item.role == "user", item.text_content or "")
            for item in items[since:]
            if item.type == "message" and item.role in ("user", "assistant")
        ]

    def _of_their_page(self, chat_ctx: llm.ChatContext) -> bool:
        """Whether the drawing up may be of a problem the student brought, whose page may
        have a table: homework they accepted, for the rest of the session, a picture, or
        a problem with one in their own words. Those two, among the last messages before
        the drawing, and a picture since then too."""
        if self._homework:
            return True
        items = chat_ctx.items
        since = next((at + 1 for at, one in enumerate(items) if one.id == self._drawn_after), 0)
        before = [
            item
            for item in items[:since]
            if item.type == "message" and item.role in ("user", "assistant")
        ][-WORK_AT_HAND_MESSAGES:]
        return any(item.id in self._pictured for item in (*before, *items[since:])) or any(
            item.role == "user" and chart_tables.brings_one(item.text_content or "", self._language)
            for item in before
        )

    def _up(self, turn: _Turn) -> tuple[str | None, Mapping[str, object] | None]:
        """The drawing up: the board's acknowledged scene, else the visual the
        tutor last put on the screen, with what it holds."""
        if turn.view and turn.view.scene:
            return turn.view.scene["kind"], turn.view.scene
        return self._showing, self._drawn

    def _not_asked(self, turn: _Turn, kind: object, drawn: Mapping[str, object]) -> str:
        """The tool's answer to a drawing that does not show what the
        student's turn asks to see (``depiction.wanted``), to a chart short of
        the days or months it asks for (``groups``), or to a table that only
        tells the chart up (``chart_tables``): once a turn, so the
        model's second call goes through. "" to draw it."""
        if turn is not self._turn or turn.wanted_refused or not isinstance(kind, str):
            return ""
        wanted = turn.wanted
        if wanted is None or depiction.shows(kind, drawn, wanted, self._language):
            refused = groups.refusal(turn.groups, drawn, self._language)
            if not refused and turn.wants_table is False:
                refused = chart_tables.refusal(drawn, self._up(turn)[1])
                turn.table_refused = bool(refused)
        else:
            refused = depiction.refusal(
                wanted, depiction.drawn_as(wanted, turn.example, self._up(turn)[0])
            )
        if refused:
            turn.wanted_refused = True
            # The kind of drawing only: never what was asked or drawn.
            logger.info("drawing refused for the request", extra={"kind": _logged_kind(kind)})
        return refused

    def _put_again(self, turn: _Turn, drawn: Mapping[str, object]) -> str:
        """The tool's answer to a drawing that is a question of the exam already
        behind (``Review.put_again``), or that stands for the one still open with
        other numbers (``Review.other_numbers``): refused as any drawing not asked
        for is (``_not_asked``), and by the same once. One that says it is of the
        exam and is none of its questions is refused every time. "" to draw it."""
        review = turn.review or self._review
        if turn is not self._turn or review is None:
            return ""
        try:
            if made_up := review.made_up(drawn, self._language):
                logger.info("drawing of a made-up exam question refused")
                return made_up
            if turn.wanted_refused:
                return ""
            over = review.put_again(drawn, turn.heard, self._language)
            refused = over or review.other_numbers(drawn, turn.heard, self._language)
        except Exception as error:
            logger.warning("drawing not read", extra={"error": type(error).__name__})
            return ""
        if refused:
            turn.wanted_refused = True
            # That it happened only: never the question nor what was asked.
            why = (
                "of an exam question already over" if over else "with other numbers than the exam's"
            )
            logger.info("drawing %s refused", why)
        return refused

    async def _read_board(self, turn: _Turn) -> None:
        if self._board and turn is self._turn and not turn.board_interrupted:
            result = await board.exchange(self._board, {"read": True})
            if turn is self._turn and not turn.board_interrupted:
                turn.board_read = True
                turn.board_legacy = result.get("unsupported") is True
                turn.view = board.View.acknowledged(result, labels=self._diagram_labels)

    def board_interrupted(self) -> None:
        if self._board:
            self._turn.board_interrupted = True
            self._script_turn += 1

    async def _replace_board(
        self, turn: _Turn, visual: dict | None, whole: dict | None = None
    ) -> bool:
        """Puts a whole drawing in place of the one up; None only takes that one off.
        ``whole`` is the drawing with what the screen is not sent, its answer."""
        assert self._board and turn.view
        change: dict[str, object] = {"clear": True} if visual is None else {"replace": visual}
        sent = None if visual is None else board_refresh.Sent(change, dict(whole or visual), turn)
        self._sent = sent or self._sent
        code = visual is not None and visual.get("kind") == "code"
        if code:
            logger.info("code board sent", extra={"turn": TURN.get()})
        # A whole drawing does not depend on what was up. One refused only because the
        # student touched the board after it was read goes again, on what it is now.
        for _ in range(board.TRIES):
            revision = turn.view.revision
            result = await board.exchange(self._board, {"expect": revision, **change})
            turn.view = board.View.acknowledged(result, labels=self._diagram_labels)
            applied = result.get("applied") is True and turn.view is not None
            if (
                applied
                or turn.view is None
                or turn.view.revision == revision
                or turn is not self._turn
                or turn.board_interrupted
            ):
                break
        if applied:
            # Whatever was up is gone, and with it any answer to it.
            self._open_answer = self._owed = None
            self._sent = sent
            if sent is not None and turn.view is not None:
                sent.revision = turn.view.revision
        if code:
            applied = applied and turn.view is not None and turn.view.revision != revision
            logger.info(
                "code board acknowledgement", extra={"turn": TURN.get(), "applied": applied}
            )
        return applied

    def _of_another(self, posed: str) -> Callable[..., bool]:
        """Whether a drawing is of another exercise than ``posed``, with what
        was said lately (``board.gives_way``). Over an exam code puts each
        question up (``_puts_up_the_next``): only an exercise with numbers of
        its own is told apart from it."""
        exam = self._review is not None and not self._review.done
        said = " ".join(itertools.chain(*self._work_at_hand()))
        words = self._turn_answered().words
        if not answers.names_other_numbers(posed, words, self._language):
            # The student dictated it: its numbers are not said of what is up.
            said = ""

        def another(drawn: Mapping[str, object] | None) -> bool:
            if drawn is None:
                return False
            if exam and (
                self._review.its_own(drawn)
                or drawn["kind"] != "exercise"
                or not re.search(r"\d", visuals.text_of(dict(drawn)))
            ):
                return False
            return board.gives_way(drawn, posed, self._language, at_hand=said)

        return another

    def _drawn_already(self, turn: _Turn) -> bool:
        """Whether the turn had its one drawing. An exercise posed after it that
        is another than the one drawn may have its own, or the board would
        show one and the tutor ask the next."""
        if not turn.board_used:
            return False
        if not turn.posed_over or not self._drew:
            return True
        try:
            return not self._of_another(turn.posed_over)(self._drawn)
        except Exception as error:
            logger.warning("drawing not read", extra={"error": type(error).__name__})
            return True

    def _makes_way(self, posed: str) -> None:
        """When the exercise just posed is another than the one on the board,
        that drawing is owed to be taken off, so the student does not read one
        question and hear the next. What went up in this very turn stays: it may
        be an example for the exercise. Never raises."""
        turn, owed = self._turn_answered(), self._owed
        if self._board is None or (owed is not None and owed.step):
            return
        if turn.board_used:
            turn.posed_over = posed
            return
        if self._turn.board_used:
            return
        try:
            another = self._of_another(posed)
            if owed is not None and owed.drawn is not None:
                if owed.turn is turn or not another(owed.drawn):
                    # On its way for this very exercise, as far as code can tell.
                    return
            self._owed = _Owed(turn, {"clear": True}) if another(self._drawn) else None
        except Exception as error:
            logger.warning("drawing not read", extra={"error": type(error).__name__})

    async def _brings_the_board(self, said: str) -> None:
        """Holds the board to what the reply ``said`` asks, posed or not, with
        an exercise open or none. A drawing of another exercise is taken off
        (``board_refresh.asks_another``), and what code can draw of the one
        asked goes up in its place, or in that of one its pose took off. An
        empty board stays the model's to draw on. Never raises."""
        turn = self._turn_answered()
        try:
            left = self._leaves_the_exams_drawing(turn, said)
            changed = (
                self._goes_back_to_the_exam(turn, said, left=left)
                or self._goes_back_to_the_chart(turn, said)
                or (
                    not self._board_is_kept(turn, said, left=left)
                    and self._goes_with(turn, said, left=left)
                )
            )
        except Exception as error:
            logger.warning("reply not read for the board", extra={"error": type(error).__name__})
            return
        if changed:
            await self._catches_up(turn)

    def _leaves_the_exams_drawing(self, turn: _Turn, said: str) -> bool:
        """Whether what is up, or on its way there, is the exam's for a step that
        is over (``Review.is_behind``), and the reply ``said`` goes on to something
        else (``board_refresh.heads``). They are still on it when the student did
        not get it, and while the replies after that go through it."""
        owed, review = self._owed, self._review
        up = self._drawn if owed is None else owed.drawn
        still_on, self._still_on = self._still_on, None
        if review is None or up is None or not review.is_behind(up, self._language):
            return False
        # The right answer just given is of the question, and what they said before it.
        on_it = review.news != "reached" and (still_on == up or is_lost(turn.heard, self._language))
        heads = board_refresh.heads(up, said, self._language, on_it=on_it)
        if heads == "on it":
            self._still_on = up
        return heads == "away"

    def _board_is_kept(self, turn: _Turn, said: str, *, left: bool = False) -> bool:
        """Whether the reply ``said`` leaves the board as it is, whatever it asks: what
        went up for this very turn, and the exam's own drawing while its question is
        still to be answered or code goes on with it. Not one ``left`` behind, but
        under a question still open that has its own, nor one of the tutor's own."""
        owed, review = self._owed, self._review
        up = self._drawn if owed is None else owed.drawn
        return (
            self._board is None
            or self._engine is not None
            or turn.board_legacy
            or turn.board_used
            or self._turn.board_used
            or (owed is not None and (owed.step or (owed.drawn is not None and owed.turn is turn)))
            or (
                review is not None
                and not review.done
                and (not review.reached or review.its_own(self._drawn))
                and not (left and review.open_drawing is None)
                and not self._is_the_tutors_own(up, said)
            )
        )

    def _is_the_tutors_own(self, drawn: Mapping[str, object] | None, said: str) -> bool:
        """Whether a drawing up over the exam is of no question of it, nor helps with the
        one at hand, and the reply ``said`` does not go back to that one
        (``Review.is_over_its_own``)."""
        review, language = self._review, self._language
        return (
            review is not None
            and drawn is not None
            and not review.is_behind(drawn, language)
            and review.is_over_its_own(drawn, said, language)
        )

    def _goes_back_to_the_exam(self, turn: _Turn, said: str, *, left: bool = False) -> bool:
        """Owes the board the drawing of the question still open, when a solved
        one they asked to see is up, or on its way, and the reply ``said`` goes
        on with the open one (``Review.back_from``), or with neither: the solved
        one is ``left`` behind. Whether it does."""
        owed, review = self._owed, self._review
        if (
            review is None
            or self._board is None
            or self._engine is not None
            or turn.board_legacy
            or turn.board_used
            or turn is not self._turn
            or turn.board_interrupted
            or (owed is not None and owed.step)
        ):
            return False
        show = review.back_from(owed.drawn if owed else self._drawn, said, self._language)
        if show is None and left:
            show = review.open_drawing
        if show is None:
            return False
        turn.board_used = True
        self._owes_the_board(turn, {"replace": dict(show)}, dict(show), waits=True)
        # That it happened only: never the question nor what was said.
        logger.info("board back on the exam question still open")
        return True

    def _keeps_the_chart(self, turn: _Turn, drawn: dict[str, object]) -> None:
        """Keeps the chart whose place a table made of its bars takes, or takes from
        another such table: the tutor may still ask for a bar that only the chart has.
        Never raises."""
        up, sent = self._up(turn)[1], self._sent
        if self._behind is not None and up == self._behind[0]:
            sent = self._behind[1]
        elif sent is None or sent.drawn != up:
            return
        try:
            if chart_tables.comes_from(drawn, sent.drawn):
                self._behind = dict(drawn), sent
        except Exception as error:
            logger.warning("table not read", extra={"error": type(error).__name__})

    def _chart_asked(self, turn: _Turn, said: str) -> board_refresh.Sent | None:
        """The chart to put back up for the reply ``said``: it asks for a bar that the
        table up, made of that chart, does not have (``chart_tables.asks_past_it``).
        None with an exam going on, whose drawings code puts up. Never raises."""
        owed, review = self._owed, self._review
        up = self._up(turn)[1] if owed is None else owed.drawn
        if (
            self._behind is None
            or up != self._behind[0]
            or self._board is None
            or self._engine is not None
            or turn.board_legacy
            or turn is not self._turn
            or turn.board_interrupted
            or (owed is not None and owed.step)
            or (review is not None and not review.done)
        ):
            return None
        table, chart = self._behind
        # What the tutor said before the student's last message, not ``said`` itself.
        lines = [
            (item.role == "user", item.text_content or "")
            for item in self.chat_ctx.items
            if item.type == "message" and item.role in ("user", "assistant")
        ]
        while lines and not lines[-1][0]:
            lines.pop()
        while lines and lines[-1][0]:
            lines.pop()
        try:
            asks = chart_tables.asks_past_it(
                said,
                table,
                chart.drawn,
                self._language,
                over=self._said_over_it(self.chat_ctx),
                before=lines[-1][1] if lines else "",
            )
        except Exception as error:
            logger.warning("reply not read for the chart", extra={"error": type(error).__name__})
            return None
        return chart if asks else None

    def _asks_for_the_cell(self, written: str, state: backing.State) -> str:
        """What is said of a reply left with no question because it sent the student to
        the chart whose place the table up took: the same, asking for the cell alone
        (``chart_tables.asked_without_it``). "" for any other. Never raises."""
        if self._behind is None or state.drawn != self._behind[0]:
            return ""
        table, chart = self._behind
        try:
            asks = chart_tables.asked_without_it(
                written, table, chart.drawn, self._language, state.over
            )
        except Exception as error:
            logger.warning("reply not read for the table", extra={"error": type(error).__name__})
            return ""
        held = backing.resolve(asks, state, asked_again=True) if asks else ""
        return held if isinstance(held, str) else ""

    def _goes_back_to_the_chart(self, turn: _Turn, said: str) -> bool:
        """Owes the board the chart that a table took the place of, when the reply
        ``said`` asks for a bar only it has (``_chart_asked``), though the table went
        up in this very turn. It waits for the student to leave the board alone, as
        they may be filling the table. Whether it does."""
        chart = self._chart_asked(turn, said)
        if chart is None:
            return False
        turn.board_used = True
        self._owes_the_board(turn, chart.change, chart.drawn, waits=True)
        # That it happened only: never what was asked or drawn.
        logger.info("board back on the chart a table took the place of")
        return True

    def _goes_with(self, turn: _Turn, said: str, *, left: bool = False) -> bool:
        """Owes the board what goes with ``said``, if what is up, or on its way
        there, does not, as one ``left`` behind. Whether anything changes. It waits
        for the student to leave the board alone (``_is_left_alone``)."""
        owed = self._owed
        if owed is not None and owed.waits and self._drawn is not None:
            if board_refresh.comes_back_to(self._drawn, said, self._language):
                # Asked again before it was gone.
                self._owed = None
                return False
        up = self._drawn if owed is None else owed.drawn
        if up is not None and not left:
            over = self._said_over_it(self.chat_ctx)
            if not answers.names_other_numbers(said, turn.words, self._language):
                # They told it themselves: its numbers are not said of what is up.
                over = [one for one in over if one[1] != turn.words]
            since = board_refresh.said_of(up, over, self._language)
            if not board_refresh.asks_another(up, said, self._language, since=since):
                return False
        put, kind = self._laid_by_for(said), "the one before"
        if put is None and (up is not None or owed is not None or turn.cleared is not None):
            # Only digits and signs of the reply, which passed the output gate.
            before = up or self._drawn or turn.cleared
            card = board_refresh.card(said, self._language, over=before)
            if card is not None:
                put, kind = board_refresh.Sent({"replace": card}, card, turn), card["kind"]
        if up is None and put is None:
            return False
        exercise = self._checker.exercise if self._checker is not None else None
        sent, laid = self._sent, self._laid_by
        ours = up is not None and not left
        if exercise is not None and ours and sent is not None and sent.drawn == up:
            if laid is None or laid[0] != exercise.id:
                self._laid_by = exercise.id, sent
        if put is not None and turn is self._turn and not turn.board_interrupted:
            turn.board_used = True
            self._owes_the_board(turn, put.change, put.drawn, waits=True)
        else:
            kind, gone = "none", self._drawn is not None
            self._owed = _Owed(turn, {"clear": True}, waits=True) if gone else None
        # The kind only: never what was asked or drawn.
        logger.info("board brought to the question", extra={"kind": kind})
        return True

    def _laid_by_for(self, said: str) -> board_refresh.Sent | None:
        """The drawing of the exercise open that another one took off, when
        ``said`` asks that exercise again."""
        exercise = self._checker.exercise if self._checker is not None else None
        if self._laid_by is None or exercise is None or exercise.id != self._laid_by[0]:
            return None
        sent = self._laid_by[1]
        return sent if board_refresh.comes_back_to(sent.drawn, said, self._language) else None

    def _owes_the_board(
        self,
        turn: _Turn,
        change: dict[str, Any],
        drawn: dict[str, object],
        *,
        waits: bool = False,
    ) -> None:
        """A drawing the screen did not take, being hidden, reconnecting or on
        an earlier step, goes up when it can. Not one whose turn is over: the
        student did not hear what goes with it."""
        if turn is self._turn and not turn.board_interrupted:
            self._owed = _Owed(turn, change, dict(drawn), waits=waits)
            if self._sent is None or self._sent.drawn != drawn:
                # The screen did not even answer the read, so it was sent nothing yet.
                self._sent = board_refresh.Sent(change, dict(drawn), turn)
            self._watch_the_board(turn)

    async def _catches_up(self, turn: _Turn) -> None:
        """Brings the board to what it is owed, now or while ``turn`` lasts."""
        await self._settle_the_board(turn)
        self._watch_the_board(turn)

    async def _settle_the_board(self, turn: _Turn) -> None:
        """Sends what the board is owed, if the screen can take it, and again
        when only the revision moved, as any whole drawing (``_replace_board``).
        What an earlier turn left waits while the student has an old step in
        front of them: they may be asking about it."""
        async with self._delivering:
            await self._settles(turn)

    async def _is_left_alone(self, turn: _Turn, owed: _Owed) -> bool:
        """Whether the student is not using the board, read just now: they have
        not touched it since it was last read, they are not on an old step, and
        they have no answer on it begun and not sent."""
        if self._board is None or turn.view is None:
            return False
        before = turn.view.revision
        result = await board.exchange(self._board, {"read": True})
        if self._owed is not owed:
            return False
        turn.view = view = board.View.acknowledged(result, labels=self._diagram_labels)
        opened = self._open_answer
        answer = view.answer if view is not None and opened and not opened.closed else None
        begun = isinstance(answer, dict) and answer.get("submitted") is False
        return view is not None and view.revision == before and not (view.reviewing or begun)

    async def _settles(self, turn: _Turn) -> None:
        owed = self._owed
        if owed is not None and owed.waits and not await self._is_left_alone(turn, owed):
            return
        for _ in range(board.TRIES):
            if (
                owed is None
                or self._board is None
                or turn.view is None
                or (turn.view.reviewing and owed.turn is not turn)
                or turn is not self._turn
                or turn.board_interrupted
            ):
                return
            revision = turn.view.revision
            result = await board.exchange(self._board, {"expect": revision, **owed.change})
            if self._owed is not owed:
                # A newer drawing went up meanwhile, with a view of its own.
                return
            turn.view = board.View.acknowledged(result, labels=self._diagram_labels)
            if turn.view is not None and result.get("applied") is True:
                break
            if turn.view is None or turn.view.revision == revision or owed.waits:
                return
        else:
            return
        self._owed = None
        if owed.drawn is None:
            turn.cleared = self._drawn
        self._drawn = drawn = owed.drawn
        self._showing = None if drawn is None else str(drawn["kind"])
        # Its answer is read against the revision it went up at, when the screen takes it.
        takes = drawn is not None and "respond" in owed.change.get("replace", ())
        self._open_answer = (
            board_answers.Open(dict(drawn), turn.view.revision) if drawn and takes else None
        )
        self._sent = (
            board_refresh.Sent(owed.change, dict(drawn), owed.turn, turn.view.revision)
            if drawn
            else None
        )
        logger.info("board caught up", extra={"cleared": drawn is None})

    def _watch_the_board(self, turn: _Turn) -> None:
        if (
            self._owed is not None
            and turn is self._turn
            and not turn.board_interrupted
            and not turn.board_legacy
            and not turn.board_watched
        ):
            turn.board_watched = True
            self._in_background(self._wait_for_the_board(turn))

    async def _wait_for_the_board(self, turn: _Turn) -> None:
        """Asks the screen now and then whether it can take what the board is
        owed, until it does, a newer drawing goes up or the student speaks."""
        try:
            for _ in range(BOARD_OWED_TRIES):
                await asyncio.sleep(BOARD_OWED_SECONDS)
                owed = self._owed
                if owed is None or self._board is None:
                    return
                if turn is not self._turn or turn.board_interrupted:
                    return
                if owed.waits and turn.view is not None:
                    # It reads the board itself, to tell a touch since the last look.
                    await self._settle_the_board(turn)
                    continue
                result = await board.exchange(self._board, {"read": True})
                if self._owed is owed:
                    turn.view = board.View.acknowledged(result, labels=self._diagram_labels)
                    await self._settle_the_board(turn)
        finally:
            turn.board_watched = False

    async def _board_step(
        self,
        turn: _Turn,
        arguments: dict[str, object],
        *,
        asked_whole: bool = False,
        labelled: bool = False,
    ) -> str:
        wait = "Keep the visible drawing. Ask one question and wait for the learner."
        used = self._drawn_already(turn)
        if turn is not self._turn or turn.board_interrupted or used or not turn.passed:
            return wait
        if turn.board_help != "explain":
            return "Keep the current drawing. The session engine owns this activity and its hints."
        view = turn.view
        if not self._board or not view:
            return "Interactive board unavailable. Continue by voice."
        if set(arguments) != {"kind", "change"}:
            return "Use only kind and change."
        step = arguments["change"]
        action = step.get("action") if isinstance(step, dict) else None
        circles = action in ("start_bars", "add_bar") and turn.example is depiction.ROUND
        source = view
        if (
            action == "add_bar"
            and self._engine is None
            and view.scene
            and view.scene["kind"] == "circles"
            and turn.example in (None, depiction.ROUND)
        ):
            # Both scenes have identical rows, marks and point IDs. Validate the
            # proposed addition with the existing bar step, on a copy of the view.
            source = replace(view, scene={**view.scene, "kind": "bars"})
            circles = True
        try:
            scene = source.advance(step, written=turn.written_rectangle)
        except ValueError as error:
            return str(error)
        if circles:
            scene = {**scene, "kind": "circles"}
        if refused := self._not_asked(turn, scene["kind"], scene):
            return refused
        # Reserve before yielding: LiveKit can run two tool calls concurrently.
        turn.board_used, turn.posed_over = True, ""
        visible = board.View(view.revision, scene, None).note
        if scene["kind"] == "diagram":
            visible += "\n" + "\n".join(
                item["label"] for item in scene["items"] if item["shape"] == "text"
            )
        if not (await self._gates.spoken(visible)).allowed:
            return "Drawing withheld. Continue by voice."
        if turn is not self._turn or turn.board_interrupted:
            return wait
        assert isinstance(step, dict)
        change = {"scene": scene, "keepPoint": step["action"] in ("mark", "add_bar")}
        if labelled:
            change["labelled"] = True
        # Sent again, it goes up whole: with its fractions written only if every row had its own.
        rows_written = labelled and (
            len(scene.get("rows", ())) == 1
            or (self._sent is not None and "labelled" in self._sent.change)
        )
        again = {"scene": scene, "keepPoint": False, **({"labelled": True} if rows_written else {})}
        self._sent = sent = board_refresh.Sent(again, scene, turn)
        # The tutor's own next step gives way to a part the student points at: the tutor
        # hears which one. A drawing asked for whole does not depend on it, and goes again.
        for _ in range(board.TRIES if asked_whole else 1):
            result = await board.exchange(self._board, {"expect": view.revision, **change})
            turn.view = board.View.acknowledged(result, labels=self._diagram_labels)
            if (
                result.get("applied") is True
                or turn.view is None
                or turn.view.revision == view.revision
                or turn.view.scene != view.scene
                or turn is not self._turn
                or turn.board_interrupted
            ):
                break
            view = turn.view
        if turn is not self._turn or turn.board_interrupted:
            return wait
        if asked_whole and result.get("applied") is not True:
            self._owes_the_board(turn, change, scene)
        if not turn.view:
            return "Drawing unconfirmed. Continue by voice without assuming it appeared."
        if (
            result.get("applied") is not True
            or turn.view.revision == view.revision
            or turn.view.scene != scene
        ):
            return f"Drawing changed before this step. {turn.view.note} {wait}"
        if circles:
            logger.info("fraction shape matched to example")
        if step["action"] == "draw":
            # Reviewed steps can refer to an earlier label. Keep only recently confirmed
            # labels for this room, including ones since erased from the live surface.
            authored = [
                (item["part"], item["label"]) for item in step["items"] if item["shape"] == "text"
            ]
            self._diagram_labels = tuple(dict.fromkeys((*self._diagram_labels, *authored)))[-64:]
            turn.view = replace(turn.view, confirmed_labels=self._diagram_labels)
        self._drew = True
        self._showing, self._drawn = scene["kind"], scene
        self._open_answer = self._owed = None
        sent.revision = turn.view.revision
        return f"{turn.view.note} {wait}"

    def _kept(self, show: Show) -> Show:
        """``show``, with what it sends kept as the last drawing: the screen
        never confirms it, so ``refresh_board`` sends it again."""

        async def send(visual: dict[str, Any]) -> Any:
            self._sent = board_refresh.Sent({"replace": visual}, dict(visual), self._turn)
            # False when the screen refused it (``present``).
            return await show(visual)

        return send

    async def refresh_board(self, payload: str) -> str:
        """The student tapped «Actualizar pizarra»: the page's RPC, with the
        revision of the drawing it has (``board_refresh``). No turn of theirs:
        nothing joins the conversation, nothing they said is judged and what the
        tutor is saying goes on. Returns the RPC's reply. Never raises."""
        held = board_refresh.held(payload)
        state: board_refresh.State = "unavailable"
        by = "none"
        if held is not None and self._board is not None:
            try:
                state, by = await self._refreshed(held)
            except Exception as error:
                # The type only: nothing of the board or of what was said.
                logger.warning("board refresh failed", extra={"error": type(error).__name__})
        # Which case it was, and what put the drawing up: never what it shows.
        logger.info("board refresh", extra={"board": state, "by": by})
        return board_refresh.reply(state)

    async def _refreshed(self, held: str) -> tuple[board_refresh.State, str]:
        """What becomes of the board, and what put a drawing up: the last one
        sent again, the exam's own, the computation asked, or the model."""
        if self._putting_up is not None and not self._putting_up.done():
            return "asked", "model"
        settled = await self._words_are_in()
        turn, sent = self._turn, self._sent
        if self._owed is not None and self._owed.drawn is None:
            # It is another exercise's, and on its way off the board.
            sent = None
        said, shows = "", "yes"
        # The engine poses its own exercises, and a turn a gate stopped is left as it is.
        if settled and turn.passed and self._engine is None:
            said = turn.approved
            if not said and any(
                item.type == "message" and item.role == "user" for item in self.chat_ctx.items
            ):
                # Before their first turn there is only the greeting, which asks for no drawing.
                said = self._said_since_the_student(shown=False)
            exercise = self._checker.exercise if self._checker is not None else None
            shows = board_refresh.shows(
                sent.up if sent is not None else None,
                said,
                self._language,
                exercise=exercise.expression if exercise is not None and not exercise.aside else "",
                fresh=sent is not None and sent.turn is turn,
            )
        review = self._review
        if sent is not None and review is not None:
            if (back := review.back_from(sent.up, said, self._language)) is not None:
                # The tutor is on the question still open, over a solved one.
                self._sent = sent = board_refresh.Sent({"replace": dict(back)}, dict(back), turn)
                shows = "yes"
            elif review.its_own(sent.up) or (
                review.goes_on_with_it(said, self._language) and sent.up == review.show
            ):
                # Written for the step of the exam at hand: a smaller sum the tutor
                # asks, or the next question it offers, leaves it up.
                shows = "yes"
        if sent is not None and sent.revision != held and shows != "no":
            return ("sent" if await self._sends_again(sent) else "unavailable"), "last"
        if not settled or self._given_up:
            return "unavailable", "none"
        if shows == "yes":
            return "current", "none"
        return await self._puts_up_what_it_asked(said, sure=shows == "no")

    async def _words_are_in(self) -> bool:
        """Whether what the tutor asks now is known: the reply being made, if
        any, has its words. They are waited for a moment; a fixed line's are not
        known until it is over. Not while the student has the floor."""
        until = time.monotonic() + board_refresh.WORDS_SECONDS
        while (speech := self.session.current_speech) is not None and not speech.done():
            if self._turn.approved and self.session.agent_state == "speaking":
                break
            if time.monotonic() >= until:
                return False
            await asyncio.sleep(0.1)
        return not self._floor_taken

    async def page_returned(self) -> None:
        """The student's page is back in the room. Loaded again it has an empty
        board, and says so (``empty``): the last drawing goes up again as soon as
        the page can take it. After a cut in the connection it still has its own.
        In a session the engine runs, the page puts up the platform's step by
        itself. No turn of the student's, and nothing is said but what a talk
        button still down had stopped: a page loaded again never says that it
        was let go. Never raises."""
        self._returns += 1
        this = self._returns
        if self._floor_taken:
            self.hold_ended(heard=False)
        try:
            for _ in range(BOARD_OWED_TRIES):
                # A reply being made may draw, on the board as it read it: that goes first.
                settled = await self._words_are_in()
                last, owed, review, turn = self._sent, self._owed, self._review, self._turn
                if (
                    this != self._returns
                    or self._board is None
                    or self._engine is not None
                    or last is None
                    # It was to be taken off the board, and it is.
                    or (owed is not None and owed.drawn is None)
                    # The card of the exam's next step goes up with the next turn
                    # (``_puts_up_the_next``).
                    or (review is not None and not review.done and review.shown != self._board_at)
                ):
                    return
                # With the board taken in this turn, one newer than the last is on its way.
                if settled and (last.turn is turn or not turn.board_used):
                    result = await board.exchange(self._board, {"read": True})
                    if this != self._returns or result.get("unsupported") is True:
                        return
                    if board.View.acknowledged(result, labels=self._diagram_labels) is not None:
                        if result.get("empty") is not True:
                            return
                        if self._sent is last and await self._sends_again(last):
                            logger.info("board put back on a page loaded again")
                            return
                await asyncio.sleep(BOARD_OWED_SECONDS)
        except Exception as error:
            logger.warning("board not put back", extra={"error": type(error).__name__})

    async def _sends_again(self, sent: board_refresh.Sent) -> bool:
        """Puts the last drawing up again, on whatever the screen has now, with
        the answer it takes: one already found right stays closed."""
        async with self._delivering:
            return await self._goes_up_again(sent)

    async def _goes_up_again(self, sent: board_refresh.Sent) -> bool:
        assert self._board
        result = await board.exchange(self._board, {"read": True})
        view = board.View.acknowledged(result)
        there = view is not None and view.revision == sent.revision
        if there and result.get("empty") is False and self._sent is sent:
            # A tap and a page loaded again crossed: the other one has just put it there.
            return True
        for _ in range(board.TRIES):
            if view is None or self._sent is not sent:
                # What the board was owed may have gone up meanwhile: this very drawing.
                last = self._sent
                return last is not None and last.drawn == sent.drawn and last.revision is not None
            before = view.revision
            result = await board.exchange(self._board, {"expect": before, **sent.change})
            view = board.View.acknowledged(result, labels=self._diagram_labels)
            if view is not None and result.get("applied") is True:
                break
            if view is None or view.revision == before:
                return False
        else:
            return False
        sent.revision, self._owed = view.revision, None
        if self._turn.view is not None:
            self._turn.view = view
        self._showing, self._drawn = str(sent.drawn["kind"]), sent.drawn
        opened, self._open_answer = self._open_answer, None
        if "respond" in sent.change.get("replace", ()):
            if opened is None or opened.visual != sent.drawn:
                opened = board_answers.Open(dict(sent.drawn), view.revision)
            opened.revision = view.revision
            self._open_answer = opened
        return True

    async def _puts_up_what_it_asked(
        self, said: str, *, sure: bool
    ) -> tuple[board_refresh.State, str]:
        """Puts up what the tutor asked last, which its last drawing does not
        show: in code the exam's own drawing or a computation, and otherwise
        with a short reply of the model's. ``sure`` when code could tell."""
        # Its tools need a turn, as those of a button that shows work do.
        turn = self._starts_a_turn(passed=True)
        turn.approved = said
        await self._read_board(turn)
        if turn.view is None:
            return "unavailable", "none"
        await self._puts_up_the_next(turn)
        if turn.board_used:
            return "sent", "exam"
        if sure and (card := board_refresh.card(said, self._language)):

            async def send(visual: dict[str, Any]) -> bool:
                return await self._replace_board(turn, visual)

            if await present(card, self._gates, send, language=self._language) != SHOWN:
                return "unavailable", "card"
            turn.board_used = True
            self._showing, self._drawn = str(card["kind"]), card
            return "sent", "card"
        if turn is not self._turn:
            # The student took their turn meanwhile: its reply has the board.
            return "unavailable", "none"
        if time.monotonic() - self._asked_to_put_up < board_refresh.MODEL_EVERY_SECONDS:
            # The model has just looked: what code cannot tell stays as it left it.
            return ("unavailable" if sure else "current"), "none"
        if self._owed is not None and self._owed.drawn is None:
            # Nobody waits for the screen in the turn before this one any more.
            await self._catches_up(turn)
        new_turn()
        self._meanwhile_due = self._hold_on_due = True
        self._drew = False
        # Where code is sure, the first step is the drawing (``llm_node``).
        turn.to_show, turn.request_display = True, sure
        self._asked_to_put_up = time.monotonic()
        # With nothing of the student's, and after what is being said now.
        self._putting_up = self.session.generate_reply()
        return "asked", "model"

    def _last_line(self) -> str:
        for item in reversed(self.chat_ctx.items):
            if item.type == "message" and item.role == "assistant":
                return (item.text_content or "").strip()
        return ""

    def _after_a_fixed_line(self) -> bool:
        """Whether the tutor's last line was a fixed one that is not part of the
        work: a gate's reply, the output gate's in place of a reply included."""
        return self._last_line() in self._fixed_lines

    async def _check_after_the_gates(self, turn: _Turn, words: str) -> list[llm.ChatItem]:
        """Checks the student's answer, or their "no sé", to the exercise open,
        in code: after the turn passed every input gate, before the model is
        asked, so that no answer goes unchecked because the model forgot.

        The model reads the check in the conversation as if it had made it:
        a check_answer call and its output, saved in the history and returned
        for this turn's request. The platform is asked only while an exercise
        is open, and only what ``answers`` sends; the model checks the rest
        itself. A turn after one the gates stopped, or after a fixed line, may
        answer that line: it is never taken for an answer to the exercise, and
        neither is a turn that answers something else the tutor asked while
        the exercise stays open (``_asked_something_else``).

        With no exercise open, or while the tutor is off it, the platform has
        nothing to judge the turn against: what the learner states of their
        own arithmetic is verified here instead (``claims``), and read by the
        model the same way. After a stopped turn or a fixed line only what the
        turn states whole is verified, a word problem with its proposed answer
        included; nothing said before is joined to it. Never raises: a check
        that cannot be made leaves the turn as before.
        """
        turn.passed = True
        if self._show and self._engine is None and turn.board_help == "explain":
            answers_a_line = turn.after_a_stop or self._after_a_fixed_line()
            previous = "" if answers_a_line else self._said_since_the_student()
            turn.example = depiction.example(words, previous, self._language)
            turn.groups = groups.asked(words)
            turn.wants_table = self._of_their_page(self.chat_ctx) or chart_tables.wanted(
                self._said_over_it(self.chat_ctx), words
            )
            if not answers_a_line and (self._checker is None or self._checker.exercise is None):
                # What they ask to see, drawn before it is spoken of (AUL-52):
                # «¿y si nos comemos dos tercios?» over a third.
                turn.wanted = depiction.wanted(
                    words,
                    self._language,
                    *self._up(turn),
                    pictures=bool(turn.view and turn.view.counter_icons),
                )
        if turn.view and turn.view.perimeter:
            turn.written_rectangle = board.written_rectangle(words)
        # A drawing asked for is drawn even with an exercise open, which stays
        # open in the checker for the tutor to come back to (2026-12-02: «Te dibujo
        # ese triángulo ahora mismo», then the next multiplication and no triangle).
        # So is what they ask to see in place of the drawing up.
        turn.request_display = bool(
            turn.view
            and turn.board_help == "explain"
            and (
                board.requests_display(words) or depiction.replaces(turn.wanted, self._up(turn)[0])
            )
        )
        drawing = turn.chose == "drawing" or self._brings(turn) == "drawing"
        if drawing and self._engine is None and turn.board_help == "explain":
            # Only its first step is made to draw: the next one speaks of it.
            turn.request_display = True
        if turn.view and turn.board_help != "off":
            turn.board_reply = turn.view.reference_reply(
                words, self._language, identify_only=turn.board_help == "identify"
            )
        if (
            turn.view
            and turn.board_help == "explain"
            and self._engine is None
            and not turn.after_a_stop
            and (self._checker is None or self._checker.exercise is None)
        ):
            turn.board_reply = turn.board_reply or turn.view.fraction_reply(
                self._said_since_the_student(), words, self._language
            )
        if turn.request_display and self._engine is None:
            givens = board.givens_visual(words, self._language)
            if givens is not None:

                async def display(visual: dict) -> bool:
                    if turn is not self._turn or turn.board_interrupted or turn.board_used:
                        return False
                    turn.board_used = True
                    shown = await self._replace_board(turn, visual)
                    if not shown:
                        self._owes_the_board(turn, {"replace": visual}, visual)
                    return shown

                if await present(givens, self._gates, display) in (SHOWN, ANSWER_BY_VOICE):
                    self._showing, self._drawn = "exercise", givens
                    turn.board_reply = (
                        "¿Qué cantidad necesitas encontrar con estos datos?"
                        if self._language == "es"
                        else "What quantity do you need to find using these facts?"
                    )
                    return []
        if self._checker is None:
            return []
        probe = self._checker.exercise and self._checker.exercise.probe
        free = self._engine is None and not probe and not turn.board_reply
        exam = turn.review is not None and not turn.review.done
        # While the exam's question waits a bar may be its answer, and the exam reads it. Of a
        # chart of the tutor's own one read right is told.
        of_it = exam and (self._is_of_the_exam(turn) or turn.review.answers_another)
        if free and not (of_it and not turn.review.over_its_own):
            if checked := await self._reads_the_bars(turn, words):
                return checked
        # Nor over an exam, until it is done: the fixed line that answers a problem of
        # theirs says nothing else, and the question on the board would be left behind.
        if free and not exam:
            # After a turn the gates stopped, what the student says may answer
            # the gate's line. A problem whole in this turn does not: it is
            # still a proposal. One that leans on what was said before is not.
            previous = [
                self._stated(message)
                for message in self.chat_ctx.items
                if message.type == "message" and message.role == "user" and not turn.after_a_stop
            ][-4:]
            exercise = self._exercise_asked()
            proposed = homework_math.proposal(words, previous, self._language)
            if proposed is None:
                proposed = await self._result_said(words, previous, exercise)
            elif self._is_a_doubt(proposed.problem, words, exercise):
                proposed = None
            if proposed is not None:
                turn.homework_proposal = proposed
                if not proposed.confirm_only:
                    self._drop_early_reply()
                # Worked out now, before the turn joins the conversation: what
                # it finds goes to the platform with the turn (``facts_of``).
                turn.homework_reply = await self._homework_feedback(proposed)
            if turn.homework_reply:
                self._drop_early_reply()
                found = self._homework_verdict
                unresolved = homework_math.feedback(None, "", self._language)
                brought_now = homework_math.is_said_in(proposed.problem, words)
                if turn.homework_reply == unresolved and exercise and not brought_now:
                    # They answer the tutor's exercise, not the problem they brought before
                    # it: with nothing known, that is for the tutor to answer.
                    turn.homework_reply = ""
            if turn.homework_reply:
                if found is not None and turn.homework_reply != unresolved:
                    turn.reported = tuple(claims.reported([claims.Fact(*found)]))
                    if found[2]:
                        await self._found_right(turn, "homework")
                return []
            # A number said later that is not the verified result may answer
            # the tutor's last question, a step of the problem: the turn goes
            # on as any other.
            turn.homework_proposal = None
        answers_a_line = turn.after_a_stop or self._after_a_fixed_line()
        if not answers_a_line:
            turn.words = words
        heard, words = words, words if turn.meant is None else turn.meant
        try:
            async with self._checking:
                exercise = self._checker.exercise
                if exercise is not None and self._is_left_behind(exercise, words):
                    turn.left_behind = exercise.id
                step = claims.Checked()
                if exercise is not None and not answers_a_line:
                    its_own = self._passed_in_the_exam(turn, words, exercise) is not None
                    # What the sheet has for right answers the exam, whatever step it is.
                    if turn.left_behind is None and not its_own:
                        turn.step = self._step_asked(exercise)
                    if (
                        exercise.probe
                        and turn.step is not None
                        and not self._is_the_whole(turn, words, exercise)
                    ):
                        # No verdict while the level is being found, nor a try that counts.
                        turn.check = TurnCheck("left", exercise.id)
                        return []
                    if (given := self._given_for_the_step(turn, words, exercise)) is not None:
                        if (found := self._judged_as_a_step(turn, given)) is None:
                            return await self._told_of_a_step(turn, heard, given, exercise)
                        step = found
                    elif turn.step is None:
                        step = _said_exactly(
                            self._answers_a_step(words, exercise), words, self._language
                        )
                off_it = (
                    exercise is not None
                    and not answers_a_line
                    and not self._is_the_whole(turn, words, exercise)
                    and (
                        turn.left_behind is not None
                        or turn.step is not None
                        or bool(step.facts)
                        or self._asked_something_else(exercise, words)
                    )
                )
                if off_it and turn.step is None and turn.left_behind is None:
                    # For the model's own check, when this turn is in the conversation.
                    turn.step = columns.UNKNOWN if self._asks_an_unknown_step(exercise) else None
                if exercise is not None:
                    reading = (
                        answers.Reading(None, "left", False)
                        if answers_a_line or off_it
                        else self._answer_in(words, exercise)
                    )
                    check = TurnCheck(kind=reading.kind, exercise=exercise.id)
                    turn.check = check
                    if reading.kind == "unclear_amount":
                        self._drop_early_reply()
                        return []
                if exercise is not None and reading.said is not None:
                    said = reading.said
                    started = time.monotonic()
                    told = await self._answers_the_exam(turn, said)
                    if told is None:
                        told = await self._told(self._checker, said, turn)
                        told += self._slips_told(turn, words, exercise, told)
                        told += turn.heard_wrong if turn.to_tell is not None else ""
                    turn.check = replace(check, told=told, by=("code",))
                    # Kinds and time only: never the words, nor what the checker said.
                    logger.info(
                        "answer checked after the gates",
                        extra={
                            "kind": reading.kind,
                            "restated": reading.restated,
                            "checked": told != UNCHECKED,
                            "seconds": round(time.monotonic() - started, 2),
                        },
                    )
                elif (
                    (exercise is None or off_it or (exercise.brought and not answers_a_line))
                    and self._engine is None
                    and not turn.board_reply
                ):
                    # The open exercise's own answer stays the platform's to
                    # judge: it counts the try, and in a probe it says nothing
                    # of right or wrong. A problem the student brought is
                    # their own work all through: its result is verified here
                    # like its steps, and the platform is told it. After a
                    # gate's line or another fixed one, the turn is read on
                    # its own: what it states whole is verified, and nothing
                    # said before is at hand for a number that may answer
                    # that line.
                    brought = exercise is not None and exercise.brought
                    posed = exercise.expression if exercise is not None and not brought else None
                    if turn.left_behind is not None:
                        # Another exercise may well come to the same.
                        posed = None
                    verified, another, turn.written = self._read_by_code(
                        turn, words, exercise, posed, off_it=off_it, step=step
                    )
                    if turn.step is not None and turn.step.right and not step.facts:
                        last = answers.value(verified.facts[-1].said) if verified.facts else None
                        if last is not None and last not in turn.step.right:
                            # «5 + 2 = 7» is right, and short of what they carry.
                            verified = replace(verified, direct=False, awaited=())
                    turn.verified = verified
                    if not verified.facts and turn.written is not None:
                        return await self._told_written(turn, heard, turn.written)
                    if not verified.facts:
                        if not another:
                            return []
                        # No verdict: told nothing, the model may say that it is right.
                        logger.info("an answer was not checked")
                        said = words[: answers.MAX_SAID_CHARS]
                        return await self._kept_check(said, claims.not_checked(another).strip())
                    await self._verified_in_the_exam(turn)
                    verified = turn.verified
                    turn.reported = tuple(claims.reported(verified.facts))
                    said, told = heard[: answers.MAX_SAID_CHARS], self._facts_told(turn)
                    told += turn.heard_wrong
                    # A count only: never the words, the operations or the verdicts.
                    logger.info("own arithmetic verified", extra={"results": len(verified.facts)})
                    # Every number of the turn right, and the answer to what was
                    # just asked: no reply may refuse that (``_stands_by_the_check``),
                    # so the screen may mark it. A right sum that answers something
                    # else is no right answer. Not while a question that finds the
                    # level is open: nothing says right or wrong then.
                    probing = exercise is not None and exercise.probe
                    if verified.right and verified.direct and not probing:
                        turn.to_tell = verified.facts[-1].said
                        await self._found_right(turn, "own_work")
                    elif step.facts and not step.right:
                        await self._found_not_yet(turn, "step")
                    elif verified.direct and verified.awaited and not probing:
                        # Counting up to the answer leaves its other numbers unread. A
                        # count that goes past it, or any doubt, is the model's to judge.
                        ends_on = next_step.counts_up_to(words, self._language)
                        if ends_on == answers.value(verified.awaited[-1].said):
                            turn.counted = claims.confirmation(verified.awaited, self._language)
                    if brought:
                        told = await self._result_told(exercise, verified.facts, check, turn, told)
                elif exercise is not None and not answers_a_line:
                    # No answer to it, and maybe a right sum of other numbers:
                    # told so, and the exercise stays the platform's to judge.
                    said = heard[: answers.MAX_SAID_CHARS]
                    told = self._beside_the_exercise(turn, words, exercise)
                    if not told:
                        turn.written = self._written_of_the_groups(turn, words)
                        if turn.written is None:
                            return []
                        return await self._told_written(turn, heard, turn.written)
                else:
                    return []
            # Saved even when a newer turn has begun since: the checker heard it.
            return await self._kept_check(said, told)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logger.warning(
                "answer not checked after the gates", extra={"error": type(error).__name__}
            )
            return []

    def _product_asked(
        self, said: Sequence[tuple[bool, str]]
    ) -> tuple[str, tuple[int, int] | None]:
        """What the tutor told last in ``said``, all the conversation, and the product
        it asks, None for anything else (``equal_groups.last_asked``)."""
        return equal_groups.last_asked(_before_their_turn(said), self._language)

    def _read_by_code(
        self,
        turn: _Turn,
        words: str,
        exercise: OpenExercise | None = None,
        posed: str | None = None,
        *,
        off_it: bool = False,
        step: claims.Checked | None = None,
    ) -> tuple[claims.Checked, str, claims.Written | None]:
        """What code finds in ``words`` that no open exercise judges: what it verified, from
        the ``step`` already read of it, the answer that it cannot judge, and what they
        write of some groups. ``posed`` is the exercise's own sum, left to the platform, and
        ``off_it`` a turn that answers something else."""
        answers_a_line = turn.after_a_stop or self._after_a_fixed_line()
        its_own = exercise is None or (off_it and not exercise.brought)
        theirs, tutors = ([], []) if answers_a_line else self._work_at_hand()
        # With nothing open, a number alone may answer a question
        # that named none: only the reply can prove it right.
        alone = exercise is None and not answers_a_line
        verified = claims.Checked() if step is None else step
        if not verified.facts and its_own:
            verified = self._asked_of_a_bar(turn, words)
        # Their answer to what was asked aloud, when code cannot judge it.
        another = verified.last if not verified.facts else ""
        if not verified.facts:
            verified = claims.check(
                words,
                theirs,
                tutors,
                self._language,
                leave=posed,
                last="" if answers_a_line else self._said_since_the_student("\n"),
                asked=self._said_since_the_student(shown=False) if alone else None,
                since=None if answers_a_line else self._asked_since(),
            )
        if claims.leaves_the_total(verified) and not another and its_own:
            total = self._total_of_groups(turn, words)
            if total.facts or not verified.facts:
                verified, another = total if total.facts else verified, total.last
        verified = _said_exactly(verified, words, self._language)
        if answers_a_line:
            # What was asked is not at hand either: a right sum
            # may be a wrong answer to it.
            return replace(verified, direct=False, awaited=()), another, None
        verified = self._held_to_the_question(turn, verified, words)
        written = self._written_of_the_groups(turn, words)
        if written is not None:
            verified = claims.as_written(verified, written)
        # What they write of the groups has its verdict there, and only that.
        elif its_own and not self._is_of_the_exam(turn):
            own = self._right_of_its_own(turn, words, verified)
            verified, another = (own, "") if own.facts else (verified, another)
        return verified, another, written

    def _total_of_groups(self, turn: _Turn, words: str) -> claims.Checked:
        """The student's answer to how many there are in the equal groups that the
        tutor asked aloud (``claims.total_of_groups``), when they say no operation:
        told nothing, the model said that 25 was right for 4 rows of 5. Not of a
        question of the exam, nor of the exercise open, which the platform judges. Sent
        back to how many rows and how many in each, only the right total is told."""
        if turn.after_a_stop or self._after_a_fixed_line() or self._is_of_the_exam(turn):
            return claims.Checked()
        said = [
            (item.role == "user", item.text_content or "")
            for item in self.chat_ctx.items
            if item.type == "message" and item.role in ("user", "assistant")
        ]
        (told, product), total = self._product_asked(said), claims.total_of_groups
        if product is None:
            back = equal_groups.sent_back(_before_their_turn(said), self._language)
            (told, product), total = back or ("", None), claims.total_after_all
        exercise = self._checker.exercise if self._checker is not None else None
        if product is None or (
            exercise is not None
            and (exercise.probe or answers.value(exercise.expression) == product[0] * product[1])
        ):
            return claims.Checked()
        return total(words, product, told, self._language)

    def _right_of_its_own(
        self, turn: _Turn, words: str, verified: claims.Checked | None = None
    ) -> claims.Checked:
        """The right answer in ``words`` to the problem that the tutor told last, which
        nothing else judges, ``verified`` being what they state in it: so many groups when
        nobody says that each has as many (``equal_groups.as_of_each``) and, over the
        exam or with an exercise open, two prices, a mean or the term of a sequence. Over a
        question of the exam still open, groups told in any way. Nothing for any other
        answer: what it is, is for the model to say."""
        exercise = self._checker.exercise if self._checker is not None else None
        over_it = turn.review is not None and turn.review.answers_another
        if verified is None:
            # Right by themselves, and not yet as the answer to what was asked.
            stated = claims.check(words, [], [], self._language)
            verified = replace(stated, direct=False, awaited=())
        if (
            (exercise is not None and exercise.probe)
            or verified.direct
            or not all(fact.right for fact in verified.facts)
        ):
            return claims.Checked()
        said = [
            (item.role == "user", item.text_content or "")
            for item in self.chat_ctx.items
            if item.type == "message" and item.role in ("user", "assistant")
        ]
        found = claims.Checked()
        told, product = equal_groups.last_asked(_before_their_turn(said), self._language, each=True)
        if product is not None:
            if over_it or self._product_asked(said)[1] is None:
                found = claims.total_after_all(words, product, told, self._language)
                if not found.facts:
                    found = claims.of_a_product(verified, words, told, product, self._language)
        elif (over_it or exercise is not None) and not verified.facts:
            asked = self._said_since_the_student(shown=False)
            sums = (reader.asked(asked, self._language) for reader in (prices, means, sequences))
            if sought := next(filter(None, sums), None):
                reading = answers.to_check(words, sought, self._language, asked, asked)
                if reading.kind == "answer" and reading.said is not None:
                    given = answers.in_digits(reading.said, self._language)[0]
                    found = claims.answered(given, sought)
        found = _said_exactly(found, words, self._language)
        return found if found.right and found.direct else claims.Checked()

    def _written_of_the_groups(self, turn: _Turn, words: str) -> claims.Written | None:
        """What the student writes of the equal groups that the tutor asked aloud: the
        multiplication that it asked for, in either order, or one of the two numbers added
        again and again (``claims.written``). Told nothing, the model said that 5 added
        twelve times came to 3 boxes of 5, and «casi» of a right 14 × 2. Not of a question
        of the exam or that finds the level, nor a sum for the exercise open."""
        if turn.after_a_stop or self._after_a_fixed_line() or self._is_of_the_exam(turn):
            return None
        exercise = self._checker.exercise if self._checker is not None else None
        if exercise is not None and exercise.probe:
            return None
        said = _before_their_turn(
            [
                (item.role == "user", item.text_content or "")
                for item in self.chat_ctx.items
                if item.type == "message" and item.role in ("user", "assistant")
            ]
        )
        drawn = drawn_groups.product(self._up(turn)[1])
        if asks := equal_groups.to_write(said, drawn, self._language):
            return claims.written(words, asks[1], asks[0], self._language, times=True)
        told, product = equal_groups.last_asked(said, self._language, each=True)
        if product is None or (
            exercise is not None
            and turn.left_behind is None
            and answers.value(exercise.expression) == product[0] * product[1]
        ):
            return None
        return claims.written(words, product, told, self._language, times=False)

    async def _told_written(
        self, turn: _Turn, heard: str, what: claims.Written
    ) -> list[llm.ChatItem]:
        """Tells the model of what the turn writes, which is no result: the platform is
        told nothing of it, and a right one is to be said right (``_says_it_is_right``)."""
        if what.right:
            turn.to_tell, turn.read_right = "", True
        # That it was read only: never the words, the operation or the verdict.
        logger.info("what they write of equal groups was checked")
        said = heard[: answers.MAX_SAID_CHARS]
        return await self._kept_check(said, claims.told_written(what) + turn.heard_wrong)

    def _held_to_the_question(
        self, turn: _Turn, verified: claims.Checked, words: str
    ) -> claims.Checked:
        """``verified``, what ``words`` state, against what the tutor asked
        last. Of a product, the last of their right sums may not be the result
        (``claims.of_a_product``): 72, for 5 rows of 12. Of anything else, by
        the bars its question names in the chart up and by the numbers it told
        before it (``claims.held``). "10 más 6 son 16" is right and answers
        nothing when the question is about 8 and 6. As it was with an operation
        asked, which already says what answers it, and with a question of the
        exam, which reads its own (``_is_of_the_exam``)."""
        if not verified.facts:
            return verified
        said = [
            (item.role == "user", item.text_content or "")
            for item in self.chat_ctx.items
            if item.type == "message" and item.role in ("user", "assistant")
        ]
        told, product = self._product_asked(said)
        answer = claims.of_a_product(verified, words, told, product, self._language)
        if answer.aside:
            return answer
        if verified.direct or self._is_of_the_exam(turn):
            return verified
        if answer.direct:
            return answer
        over = self._said_over_it(self.chat_ctx)
        for lines in (said, over):
            # The student's turn may be in the conversation already.
            while lines and lines[-1][0]:
                lines.pop()
        drawn, asked = self._up(turn)[1], bars.last_line(said)
        of_bars, values = None, {bar.value for bar in bars.of(drawn)}
        # What was asked may be of the drawing the screen has yet to take.
        if self._owed is None and (of_it := bars.sought(over, drawn, self._language)):
            of_bars = claims.Asked(
                parts=tuple(bar.value for bar in of_it.bars),
                told=bars.told(of_it.bars),
                worth=of_it.worth,
                also=of_it.numbers,
                others=frozenset(values),
            )
        before = [words for _, words in said[: len(said) - len(asked)]]
        known = claims.numbers_said(before[-WORK_AT_HAND_MESSAGES:], self._language)
        in_all = claims.asked_in_all(" ".join(words for _, words in asked), self._language)
        return claims.held(
            verified,
            of_bars,
            in_all and replace(in_all, others=frozenset(values)),
            # One that a bar has may be that of the bar they took by mistake.
            known=known - values,
        )

    def _beside_the_exercise(self, turn: _Turn, words: str, exercise: OpenExercise) -> str:
        """What the model reads of right sums that take other numbers than
        those of the exercise open (``claims.beside``), "" for any other turn.
        Nothing says right or wrong of a question that finds the level."""
        if (
            exercise.probe
            or self._engine is not None
            or turn.board_reply
            or self._is_of_the_exam(turn)
        ):
            return ""
        said = f"{self._said_of_the_exercise(exercise) or ''} {self._said_since_the_student()}"
        checked = claims.beside(words, exercise.expression, said, self._language)
        if not checked.facts:
            return ""
        return claims.told(checked.facts, aside=checked.aside) + turn.heard_wrong

    async def _kept_check(self, said: str, told: str) -> list[llm.ChatItem]:
        """A check made in code, saved in the conversation."""
        checked = _check_pair(said, told)
        context = self.chat_ctx.copy()
        context.insert(checked)
        await self.update_chat_ctx(context)
        return checked

    def _bars_told(self, turn: _Turn, words: str) -> str:
        """What the model reads of a number the student gave to a bar of the
        chart up (``bars``): right or wrong, and the bar's own. "" for any
        other turn: one that answers a fixed line, one with a picture of the
        student's own work and, with an exercise open, a number that may be of
        more than one bar, which may be its answer."""
        drawn = self._up(turn)[1]
        if turn.after_a_stop or not bars.of(drawn) or self._after_a_fixed_line():
            return ""
        if self._owed is not None:
            # What was asked may be of the drawing the screen has yet to take.
            return ""
        context = self.chat_ctx.copy()
        context.add_message(role="user", content=[words])
        if self._peek_frame(context) is not None:
            return ""
        # What the tutor said since the student's last message, and before it.
        said = [""]
        for item in reversed(self.chat_ctx.items):
            if item.type == "message" and item.role == "assistant":
                said[-1] = f"{item.text_content or ''} {said[-1]}"
            elif item.type == "message" and item.role == "user" and said[-1]:
                if len(said) == 2:
                    break
                said.append("")
        asked, earlier = said[0], said[1] if len(said) > 1 else ""
        said_over_it = self._said_over_it(self.chat_ctx)
        that = bars.asks_again(asked, turn.that, drawn, self._language)
        read = bars.heard(
            words, asked, drawn, self._language, earlier=earlier, said=said_over_it, that=that
        )
        opened = self._checker is not None and self._checker.exercise is not None
        if not read or (opened and any(len(one.bars) > 1 for one in read)):
            return ""
        right = all(one.right for one in read)
        its_own = turn.review is not None and turn.review.over_its_own
        if its_own and not right:
            # It may answer the exam's question, which waits.
            return ""
        if not right and self._total_of_bars(turn, words).facts:
            # «El Equipo Sol juntó 20», of the days asked for and not of them all.
            return ""
        asked_it = bars.asks_for(asked, read, drawn, self._language, earlier=earlier)
        turn.misread = granted.misread(
            words, read, drawn, self._language, asked, asked=that is not None or asked_it
        )
        if right:
            turn.to_tell, turn.read_right = read[-1].said, True
            turn.of_the_exam = False if its_own else turn.of_the_exam
        # Counts only: never the words, the bars or their numbers.
        logger.info(
            "bars read by the student",
            extra={"bars": len(read), "right": sum(one.right for one in read)},
        )
        return bars.verdict(read, more=bars.says_more(words, read, drawn, self._language))

    def _asked_of_a_bar(self, turn: _Turn, words: str) -> claims.Checked:
        """The student's answer to a sum the tutor asked over the chart up
        without saying its numbers: of one bar (``bars.asked_computation``), or
        what several come to (``_total_of_bars``). No exercise is registered of
        it, and the words alone do not say what their number answers. Nothing
        for any other turn, for one that gives no answer plainly, and for a
        number that is right if the question meant more bars than that one."""
        if turn.after_a_stop or self._after_a_fixed_line() or self._is_of_the_exam(turn):
            return claims.Checked()
        if self._owed is not None:
            # What was asked may be of the drawing the screen has yet to take.
            return claims.Checked()
        drawn, over = self._up(turn)[1], self._said_over_it(self.chat_ctx)
        while over and not over[-1][0]:
            over.pop()
        asked = self._said_since_the_student(shown=False)
        sought = bars.asked_computation(asked, drawn, self._language)
        if sought is None:
            # A sum they state is held to the question by its own numbers
            # (``claims.held``): it may be wrong and come to the right total.
            stated = claims.check(words, [], [], self._language)
            if stated.facts or stated.unsure:
                return claims.Checked()
            return self._total_of_bars(turn, words)
        if not bars.as_drawn(over, drawn, self._language):
            # A story before the question had already changed the bar.
            return claims.Checked()
        reading = answers.to_check(words, sought.expression, self._language, asked, asked)
        if reading.kind != "answer" or reading.said is None:
            return claims.Checked()
        found = claims.answered(reading.said, sought.expression)
        if any(answers.value(fact.said) in sought.alike for fact in found.facts):
            return claims.Checked()
        return found

    def _reads_misheard(self, turn: _Turn, words: str) -> None:
        """Puts right the number of a sum told in a spoken turn that may be heard wrong
        (``claims.misheard``), by all that may have been asked: the exam's question, the
        exercise open, the sum of the chart's bars and what the tutor said last. Not of a
        question that finds the level, where nothing says right or wrong. Never raises."""
        review = turn.review
        reached = review is not None and review.news == "reached"
        exercise = self._checker.exercise if self._checker is not None else None
        if turn.typed or (exercise is not None and exercise.probe):
            return
        if turn.after_a_stop or (self._after_a_fixed_line() and not reached):
            return
        last = self._said_since_the_student("\n")
        asked = [exercise.expression] if exercise is not None else []
        try:
            if review is not None and reached:
                asked, last = [review.asked.text], ""
            elif review is not None and not (review.done or review.reached):
                last = f"{last}\n{review.asked.text}"
            else:
                asked += self._sums_of_the_bars(turn)
            turn.meant = claims.misheard(words, asked, last, self._language)
        except Exception as error:
            logger.warning("sum not read", extra={"error": type(error).__name__})
        if turn.meant is not None:
            self._meant[words], turn.heard_wrong = turn.meant, claims.HEARD_WRONG

    def _sums_of_the_bars(self, turn: _Turn) -> list[str]:
        """What the tutor's last question asks to work out from the bars of the chart up."""
        if self._owed is not None:
            return []
        drawn, over = self._up(turn)[1], self._said_over_it(self.chat_ctx)
        while over and over[-1][0]:
            over.pop()
        last = self._said_since_the_student(shown=False)
        of_one = bars.asked_computation(last, drawn, self._language)
        of_several = bars.sought(over, drawn, self._language)
        found = [of_one.expression] if of_one is not None else []
        if of_several is not None and of_several.worth is not None:
            found += of_several.worked
        return found

    def _total_of_bars(self, turn: _Turn, words: str) -> claims.Checked:
        """A right total, «son 32», or a right difference, «siete latas más», of
        the bars the tutor's last question names (``bars.sought``). With a range
        that has more readings than one, it is told as a right sum that may not
        answer (``direct``). One that is not what they come to is no fact, right
        or wrong, as the question may have meant other bars: it is only named
        (``Checked.last``), when it is plainly the answer (``bars.gives_another``)."""
        drawn, over = self._up(turn)[1], self._said_over_it(self.chat_ctx)
        while over and over[-1][0]:
            # The student's turn may be in the conversation already.
            over.pop()
        of_it = bars.sought(over, drawn, self._language)
        if of_it is None or drawn is None:
            return claims.Checked()
        asked = self._said_since_the_student(shown=False)
        said, alone = bars.comes_to(words, asked, of_it, drawn, self._language)
        # «32 latas» is of what the chart counts, though the question does not say it.
        counted = f"{asked} {drawn.get('title') or ''}"
        for total in of_it.worked:
            reading = answers.to_check(said, total, self._language, counted, asked)
            given = alone or (reading.said if reading.kind == "answer" else None)
            if given is None:
                continue
            found = claims.answered(given, total)
            if found.right:
                plain = of_it.worth is not None
                return found if plain else replace(found, direct=False, awaited=())
        return claims.Checked(last=bars.gives_another(words, asked, of_it, drawn, self._language))

    async def _reads_the_bars(self, turn: _Turn, words: str) -> list[llm.ChatItem]:
        """The check of a number the student read off the chart up, as the model
        reads it; empty for any other turn. It is no try at the exercise open,
        and the platform is not asked. Never raises."""
        try:
            told = self._bars_told(turn, words)
            if not told:
                return []
            checked = await self._kept_check(words[: answers.MAX_SAID_CHARS], told)
        except Exception as error:
            logger.warning("bars not read", extra={"error": type(error).__name__})
            return []
        opened = self._checker.exercise if self._checker is not None else None
        turn.words = words
        turn.check = TurnCheck(
            kind="left" if opened else None,
            exercise=opened.id if opened else None,
            told=told,
            by=("code",),
        )
        return checked

    async def _homework_feedback(self, proposed: homework_math.Proposal) -> str:
        # Solve without the student's number. Only the platform compares the two,
        # independently of any smaller calculation the tutor asked along the way.
        cached = self._homework_solution
        self._homework_verdict = None
        # A number said later is told only when it is the result (``Proposal``):
        # nothing is said otherwise, and the turn goes on as any other.
        unresolved = (
            "" if proposed.confirm_only else homework_math.feedback(None, "", self._language)
        )
        try:
            checker = self._checker
            if checker is None:
                return unresolved
            model = self._homework_model or self.session.llm
            if cached and cached.problem == proposed.problem:
                solution = cached.solution
            else:
                solution = await homework_math.solve(model, proposed.problem, self._language)
                cached = homework_math.CheckedProblem(proposed.problem, solution)
                self._homework_solution = cached
            if solution is not None:
                compared = solution.in_answer_unit(proposed.mass_unit)
                if compared is None:
                    return unresolved
                correct = await checker.verify_homework(
                    compared.expression, compared.cross_check, proposed.number
                )
                if proposed.confirm_only and correct is not True:
                    return ""
                needs_review = correct is False or (
                    correct is True
                    and (
                        proposed.mass_unit in ("g", "kg")
                        or solution.expression.startswith(("ceil(", "floor(", "round("))
                    )
                )
                if needs_review and not cached.reviewed:
                    # Read the problem again before grading a measured or rounded amount,
                    # just as for any rejection. Both readings must agree on the unit.
                    review = await homework_math.solve(
                        model, proposed.problem, self._language, review=True
                    )
                    if review and review.mass_unit != solution.mass_unit:
                        return unresolved
                    agrees = review and await checker.verify_homework(
                        review.expression, review.cross_check, solution.cross_check
                    )
                    if agrees is not True:
                        if agrees is False or review is None:
                            self._homework_solution = homework_math.CheckedProblem(
                                proposed.problem, None
                            )
                        return unresolved
                    self._homework_solution = replace(cached, reviewed=True)
                if correct is not None:
                    self._homework_verdict = (compared.expression, proposed.number, correct)
                if correct and compared.mass_unit != solution.mass_unit:
                    return (
                        "La cantidad es correcta. ¿Cómo hiciste la conversión?"
                        if self._language == "es"
                        else "That amount is correct. How did you convert the units?"
                    )
                return homework_math.feedback(
                    correct, solution.hint, self._language, explains_answer=proposed.explains_answer
                )
        except Exception as error:
            logger.warning(
                "homework verification unavailable", extra={"error": type(error).__name__}
            )
        return unresolved

    def _exercise_asked(self) -> str:
        """The tutor's last lines when one of them asks an exercise, with the one it has
        open; "" when it asked none. What the student asks then may be about it."""
        lines = [
            item.text_content or ""
            for item in self.chat_ctx.items
            if item.type == "message" and item.role == "assistant"
        ][-3:]
        opened = self._checker.exercise if self._checker is not None else None
        if opened is not None and not opened.brought:
            return " ".join((opened.expression, *lines))
        asked = any(homework_math.is_an_exercise(line, self._language) for line in lines)
        return " ".join(lines) if asked else ""

    def _is_a_doubt(self, problem: str, words: str, exercise: str) -> bool:
        """Whether ``problem``, found in their ``words`` or in what they said before, only
        asks about the ``exercise`` of the tutor's (``homework_math.is_a_doubt``). The steps
        that the tutor asks of a problem brought before have its numbers, and do not tell."""
        said_now = homework_math.is_said_in(problem, words)
        return bool(exercise) and homework_math.is_a_doubt(
            problem, exercise if said_now else "", self._language
        )

    async def _result_said(
        self, words: str, previous: list[str], exercise: str
    ) -> homework_math.Proposal | None:
        """The result of the student's problem said in words ``proposal`` does
        not read ("me salen 165 libros", "creo que es 165", "165"), read by
        the platform as it reads any of their answers. A number said in a
        later turn may answer what the tutor asked since, not the problem: it
        is not taken while an exercise is open, after a fixed line or after a
        computation the tutor's last line asked, and otherwise is only told
        when it is the result (``Proposal.confirm_only``). Never raises."""
        said = homework_math.result_said(words, previous, self._language)
        checker = self._checker
        if said is None or checker is None or self._is_a_doubt(said.problem, words, exercise):
            return None
        if said.later and (
            checker.exercise is not None
            or self._after_a_fixed_line()
            or answers.asked_computation(self._said_since_the_student(), self._language)
        ):
            return None
        try:
            read = await checker.read_homework(said.said)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logger.warning("homework result not read", extra={"error": type(error).__name__})
            return None
        if not isinstance(read, str) or not read:
            return None
        unit = homework_math.result_mass_unit(said.said, said.problem, self._language)
        final_mass = unit in ("g", "kg") and said.explicit_final
        return homework_math.Proposal(
            said.problem, read, confirm_only=said.later and not final_mass, mass_unit=unit
        )

    async def _result_told(
        self,
        exercise: OpenExercise,
        facts: tuple[claims.Fact, ...],
        check: TurnCheck,
        turn: _Turn,
        told: str,
    ) -> str:
        """Tells the platform the result the student gave for a problem of
        their own that is open there, when their turn states one among other
        things (``answers`` sends a turn that is only the answer). It counts
        the try and closes the exercise when it is right; for a wrong one,
        what it says to do joins ``told``. Called with the checker's lock."""
        given = claims.result_of_theirs(facts, exercise.expression)
        if given is None or self._checker is None:
            return told
        heard = await self._told(self._checker, given.said, turn)
        turn.check = replace(check, told=heard, by=("code",))
        return told if given.right or heard == UNCHECKED else f"{told} {heard}"

    async def _pose_what_was_asked(self, said: str) -> None:
        """Registers in code the computation a reply asked, when nothing is
        open and the model did not register it, so that the student's answer
        is checked in code after the gates like any other. In the test
        sessions of 2026-12-01 the tutor asked exercise after exercise without
        pose_exercise: nothing was checked, and no right answer was marked.

        Only a computation the reply's last question names plainly
        (``answers.asked_computation``), the plainest story of equal groups or how
        many are drawn in them (``_told_in_groups``); any other story stays with the model, and so
        does a step of the student's own arithmetic or problem. The
        model reads the pose in the conversation as if it had made it, with
        what the checker said of it. Never raises."""
        checker = self._checker
        if checker is None or self._engine is not None or checker.exercise is not None:
            return
        turn = self._turn_answered()
        try:
            if turn.homework_proposal or any(
                self._brought(fact.expression) for fact in turn.verified.facts
            ):
                # The student is working a problem of their own, verified in
                # code as they go: what the tutor asks is a step of it.
                return
            expression = answers.asked_computation(said, self._language)
            expression, reader = expression or self._told_in_groups(said), None
            if expression is None:
                expression, reader = self._told_in_a_story(said)
            if expression is None:
                return
            async with self._checking:
                if checker.exercise is not None:
                    return
                told = await checker.pose(
                    expression, None, None, brought=self._finds_no_level(expression)
                )
                opened = checker.exercise
                self._a_step = opened.id if opened is not None else None
                self._of_a_story = (opened.id, reader) if opened and reader else None
                self._note_the_pose(opened)
            posed = _pose_pair(expression, told or UNCHECKED)
            context = self.chat_ctx.copy()
            context.insert(posed)
            await self.update_chat_ctx(context)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logger.warning("exercise not posed in code", extra={"error": type(error).__name__})
            return
        # Whether the checker took it: never the computation.
        logger.info("exercise posed in code", extra={"taken": told is not None})

    def _told_in_groups(self, said: str) -> str | None:
        """The product of the story of equal groups that a reply ends by telling
        (``equal_groups.told_alone``), «4 mesas con 3 vasos en cada una» is 4 × 3,
        or of the equal groups drawn, when it asks how many there are
        (``drawn_groups.asked``). None for one the student told or has in their
        homework, for a story with other numbers than what was drawn with it, and
        for a question of their exam, which has its own key."""
        if self._asks_of_the_exam(said):
            return None
        drawn, language = self._drawn_to_count(), self._language
        product = equal_groups.told_alone(said, language)
        if product is not None:
            total = drawn_groups.total(drawn) if self._drew else None
            if total is not None and total != answers.value(product):
                return None
            theirs = self._told_by_the_student()
            return None if equal_groups.is_theirs(said, theirs, language) else product
        product = drawn_groups.asked(said, drawn, language)
        if product is None:
            return None
        theirs = self._told_by_the_student(before=drawn)
        return None if drawn_groups.is_theirs(drawn, theirs, language) else product

    def _told_in_a_story(self, said: str) -> tuple[str, ModuleType] | tuple[None, None]:
        """The sum of two prices, the change of a payment (``prices.asked``), the mean
        (``means.asked``) or the term of a sequence (``sequences.asked``) that a reply ends by
        asking, and what read it. None for what the student told or has in their homework,
        and for a question of their exam."""
        if self._asks_of_the_exam(said):
            return None, None
        for reader in (prices, means, sequences):
            expression = reader.asked(said, self._language)
            if expression is not None:
                theirs = self._told_by_the_student()
                its_own = not reader.is_theirs(said, theirs, self._language)
                return (expression, reader) if its_own else (None, None)
        return None, None

    def _asks_a_part(self, exercise: OpenExercise) -> bool:
        """Whether the tutor asked last for a part of ``exercise``, which code took from a
        story: «¿cuántos soles hay?», «¿cuánto suman?». An answer to it is no try."""
        if self._of_a_story is None or self._of_a_story[0] != exercise.id:
            return False
        said = self._said_since_the_student(shown=False)
        reader = self._of_a_story[1]
        asked = answers.asked_computation(said, self._language)
        asked = asked or reader.asked(said, self._language)
        if asked is not None:
            return answers.value(asked) != answers.value(exercise.expression)
        if reader is sequences:
            return sequences.asks_a_part(said, exercise.expression, self._language)
        return bool(reader.asks_a_part(said, self._language))

    def _drawn_to_count(self) -> Mapping[str, object] | None:
        """The drawing up, None while another, or none, is on its way there."""
        return self._up(self._turn_answered())[1] if self._owed is None else None

    def _told_by_the_student(self, before: Mapping[str, object] | None = None) -> list[str]:
        """Their homework and their lines, in order; with a drawing, only those
        ``before`` it was first shown: after it they may tell what they see."""
        said = [line for exercises in self._homework.values() for line in exercises]
        for item in self.chat_ctx.items:
            if item.type == "message" and item.role == "user":
                said.append(item.text_content or "")
            elif before is not None and item.type == "function_call" and item.name == "show":
                with contextlib.suppress(ValueError, AttributeError):
                    shown = drawn_groups.product(json.loads(item.arguments))
                    if shown == drawn_groups.product(before):
                        return said
        return [*said, self._turn_answered().words or ""]

    def _tells_it_in_groups(self, exercise: OpenExercise) -> bool:
        """Whether what the tutor asked last is ``exercise``, told as a story or
        drawn in equal groups, after what the one before came to: «Son 30 vasos.
        Ahora otra: hay 4 mesas con 3 platos en cada una, …». Or as the term of a
        sequence, whose other terms and place are no other exercise's."""
        said = self._said_since_the_student(shown=False)
        product = equal_groups.told_alone(said, self._language) or drawn_groups.asked(
            said, self._drawn_to_count(), self._language
        )
        if product is None:
            return sequences.asks_for_it(said, exercise.expression, self._language)
        return answers.value(product) == answers.value(exercise.expression)

    def _stated(self, message: llm.ChatMessage) -> str:
        """A message of the student's as the homework verifier reads it, for
        the problem they stated (``homework_math``). A sheet of homework they
        accepted is a page of exercises, not one problem: it is read as the
        line that says what it is. Otherwise «me sale 3/4», said right after
        it, would be compared with whichever of its exercises a model solved,
        and a right answer to another one told wrong."""
        if message.id in self._homework:
            return homework_sheet.MINE[self._language]
        return message.text_content or ""

    def _brought(self, expression: str) -> bool:
        """Whether what the tutor is about to pose belongs to a problem the
        student brought, read from the last messages (``claims.brought``),
        and from the homework they accepted: its exercises are theirs for the
        rest of the session, each a line of its own and without the label the
        page numbers it with, which is no number of the exercise."""
        said: list[tuple[bool, str]] = []
        for item in self.chat_ctx.items:
            if item.type == "message" and item.id in self._homework:
                continue
            if item.type == "message" and item.role in ("user", "assistant"):
                said.append((item.role == "user", item.text_content or ""))
            elif item.type == "function_call" and item.name == "show":
                said.append((False, "\n".join(_shown_lines(item.arguments))))
            elif item.type == "function_call" and item.name == "pose_exercise":
                with contextlib.suppress(ValueError, AttributeError):
                    said.append((False, str(json.loads(item.arguments).get("expression", ""))))
        theirs = [(True, line) for exercises in self._homework.values() for line in exercises]
        said = [*theirs, *said[-WORK_AT_HAND_MESSAGES:]]
        words = self._turn_answered().words
        if words:
            said.append((True, words))
        try:
            return claims.brought(expression, said, self._language)
        except Exception as error:
            logger.warning("pose not read", extra={"error": type(error).__name__})
            return False

    def _finds_no_level(self, expression: str) -> bool:
        """Whether the platform is told that an exercise is the student's own,
        so that it is no question to find their level, of which nothing right
        or wrong may be told. In a session over their exam no exercise is one:
        the platform that sends its questions knows it, and one before that is
        told so of every exercise."""
        old_platform = self._reviewed is not None and self._review is None
        return old_platform or self._brought(expression)

    def _note_reported(self, turn: _Turn, message_id: str) -> None:
        """Keeps what was verified of a turn for the report of its message.
        Only the last few: a message that never joins the conversation is
        never asked for."""
        if turn.reported:
            self._reported[message_id] = list(turn.reported)
            for stale in list(self._reported)[:-8]:
                del self._reported[stale]

    def facts_of(self, message_id: str) -> list[dict[str, object]]:
        """What code verified of the student's turn that this message is,
        for the platform, once: ``claims.reported``. Empty for any other."""
        return self._reported.pop(message_id, [])

    def _asked_something_else(self, exercise: OpenExercise, words: str = "") -> bool:
        """Whether what the tutor asked last is not ``exercise``, though it
        stays open: a worked example with other numbers comes first, as the
        platform asked, or a pose of something else was not taken, both until
        the exercise is posed again; or what the tutor said and showed since
        the student's last message names numbers other than the exercise's
        own and its steps' (``answers.names_other_numbers``), or asks for a part of a
        story (``_asks_a_part``); or its result was told right before it (``_is_over``),
        unless ``words`` say it again. The student's
        reply answers that, and is left to the model, whose own check still
        reaches the platform when it may be a step (``_is_left_behind``).
        Not when the last thing asked is this very exercise (``_asks_again``)."""
        if self._asks_again(exercise):
            return exercise.aside or exercise.id == self._posed_elsewhere
        return (
            exercise.aside
            or exercise.id == self._posed_elsewhere
            or self._asks_a_part(exercise)
            or self._is_over(exercise, words)
            or (
                answers.names_other_numbers(
                    answers.without_the_denied(
                        self._said_since_the_student(), exercise.expression, self._language
                    ),
                    exercise.expression,
                    self._language,
                )
                and not self._tells_it_in_groups(exercise)
            )
        )

    def _is_over(self, exercise: OpenExercise, words: str) -> bool:
        """Whether the tutor told the result of ``exercise`` as right and asked something
        else since (``board_refresh.solved``), though code found no answer to it and it is
        still open. Not for ``words`` that say it again. Never raises: in doubt it is not."""
        try:
            posed, *since = self._said_since_it_was_posed(exercise)
            return board_refresh.solved(
                exercise.expression, since, self._language, posed=posed[1]
            ) and not claims.says_again(words, exercise.expression, self._language)
        except Exception as error:
            logger.warning("exercise solved not read", extra={"error": type(error).__name__})
            return False

    def _asks_again(self, exercise: OpenExercise) -> bool:
        """Whether the tutor's last question is exactly ``exercise`` and nothing
        is asked or told after it, whatever it named before: «No es 32. ¿Cuánto
        da 3 por 8?»."""
        said = self._said_since_the_student(shown=False)
        asked, after = answers.asked_computation(said, self._language), said.rpartition("?")[2]
        return (
            asked is not None
            and claims.same_operation(asked, exercise.expression)
            and not asking.asks(after)
            and not answers.names_other_numbers(after, exercise.expression, self._language)
        )

    def _is_left_behind(self, exercise: OpenExercise, words: str) -> bool:
        """Whether the tutor has asked another exercise since ``exercise`` was
        posed (``board_refresh.left_behind``), which it may do without posing
        it: ``exercise`` is still open, and ``words`` answer the other one,
        unless they say this one again. Never raises: in doubt, they answer the
        one open."""
        try:
            if claims.says_again(words, exercise.expression, self._language):
                return False
            posed, *since = self._said_since_it_was_posed(exercise)
            return board_refresh.left_behind(
                exercise.expression,
                since,
                self._language,
                posed=posed[1],
                elsewhere=exercise.aside or exercise.id == self._posed_elsewhere,
            )
        except Exception as error:
            logger.warning("exercise asked not read", extra={"error": type(error).__name__})
            return False

    def _said_since_it_was_posed(self, exercise: OpenExercise) -> list[tuple[bool, str]]:
        """What was said and shown since ``exercise`` was posed, whether the
        student said it and in order: first the reply that posed it, whole, ""
        when that is not known. It counts as asked where it is posed again. A
        fixed line that is not of the work asks none, and goes back to none: the
        one of a held reply says «volvamos al ejercicio», whichever it was."""
        known = self._posed_after is not None and self._posed_after[0] == exercise.id
        lines: list[tuple[bool, str]] = []
        for item in reversed(self.chat_ctx.items):
            if item.type == "message" and item.role == "user":
                if known and item.id == self._posed_after[1]:
                    break
                lines.append((True, item.text_content or ""))
                continue
            if item.type == "message" and item.role == "assistant":
                line = (item.text_content or "").strip()
                # It may come after what was already heard of that reply.
                fixed = max(filter(line.endswith, self._fixed_lines), key=len, default="")
                line = line.removesuffix(fixed).strip()
                if not line:
                    continue
            elif item.type == "function_call" and item.name == "show":
                line = "\n".join(_shown_lines(item.arguments))
            elif item.type == "function_call" and item.name == "pose_exercise":
                line = _posed_in(item.arguments)
            else:
                continue
            if lines and not lines[-1][0]:
                lines[-1] = False, f"{line}\n{lines[-1][1]}"
            else:
                lines.append((False, line))
        lines.reverse()
        if known and lines and not lines[0][0]:
            return lines
        return [(False, ""), *lines]

    def _step_asked(self, exercise: OpenExercise) -> columns.Step | None:
        """The step of ``exercise``, worked out by columns, that the tutor asked last
        (``columns.asked``). Never raises: in doubt there is none."""
        if self._engine is not None:
            return None
        lines: list[list[str]] = [[]]
        for item in reversed(self.chat_ctx.items):
            if item.type != "message" or item.role not in ("user", "assistant"):
                continue
            if item.role == "assistant":
                lines[-1].insert(0, item.text_content or "")
                continue
            if self._posed_after == (exercise.id, item.id) or len(lines) == columns.LOOKS_BACK:
                break
            # The student's own turn may be in the conversation already.
            if lines[-1]:
                lines.append([])
        try:
            said = [" ".join(line) for line in lines if line]
            return columns.asked(said, exercise.expression, self._language)
        except Exception as error:
            logger.warning("step asked not read", extra={"error": type(error).__name__})
            return None

    def _asks_an_unknown_step(self, exercise: OpenExercise) -> bool:
        """Whether the tutor's last words have numbers that are not those of ``exercise``,
        ask no computation that code can read, and do not go back to it: «8 + 8 = 16.
        ¿Cuánto falta para 24?», for 24 ÷ 8. What they come to is for the model to say."""
        last = self._said_since_the_student(shown=False)
        return (
            not exercise.probe
            and self._engine is None
            and answers.value(exercise.expression) is not None
            and answers.asked_computation(last, self._language) is None
            and not columns.goes_back(last)
            and answers.names_other_numbers(
                answers.without_the_denied(last, exercise.expression, self._language),
                exercise.expression,
                self._language,
            )
            and not self._tells_it_in_groups(exercise)
        )

    def _given_for_the_step(self, turn: _Turn, words: str, exercise: OpenExercise) -> str | None:
        """The one number that ``words`` give for the step asked (``turn.step``). None when
        none was, for any other turn, and when it is what the whole exercise comes to."""
        if turn.step is None or turn.board_reply or self._is_the_whole(turn, words, exercise):
            return None
        last = self._said_since_the_student(shown=False)
        reading = answers.to_check(words, exercise.expression, self._language, last, last)
        if reading.kind != "answer" or reading.said is None:
            return None
        numbers = claims.numbers_said([reading.said], self._language)
        loose = answers.not_exactly(words, self._language)
        return str(next(iter(numbers))) if len(numbers) == 1 and not numbers & loose else None

    def _is_the_whole(self, turn: _Turn, words: str, exercise: OpenExercise) -> bool:
        """Whether ``words`` go past the step asked (``turn.step``) and answer all of
        ``exercise``: its result alone, or whatever they say that it comes to."""
        whole = answers.value(exercise.expression)
        if turn.step is None or whole is None:
            return False
        if claims.says_again(words, exercise.expression, self._language):
            return True
        alone = claims.numbers_said([words], self._language) == {whole}
        return alone and whole not in turn.step.right

    def _judged_as_a_step(self, turn: _Turn, given: str) -> claims.Checked | None:
        """``given`` as the result of the step asked, when that is an operation code worked
        out. None when it is not one, or nobody knows whether it is right."""
        step = turn.step
        right = step.judges(answers.value(given)) if step else None
        if step is None or right is None or not step.operation:
            return None
        fact = claims.Fact(step.shown, given, right)
        return claims.Checked((fact,), whole=True, direct=True, awaited=(fact,) if right else ())

    async def _told_of_a_step(
        self, turn: _Turn, heard: str, given: str, exercise: OpenExercise
    ) -> list[llm.ChatItem]:
        """Tells the model of ``given``, which answers a step that is no operation, as what
        they write in the ones, or one that code cannot judge: then there is no verdict, and
        the platform, which would judge it against the whole of ``exercise``, is not asked."""
        step, said = turn.step, heard[: answers.MAX_SAID_CHARS]
        right = step.judges(answers.value(given)) if step else None
        # Whether code knew only: never the words, the step nor the verdict.
        logger.info("step of the columns checked", extra={"known": right is not None})
        if step is None or right is None:
            turn.check = TurnCheck("left", exercise.id)
            return await self._kept_check(said, claims.not_checked(given).strip())
        told = claims.told([claims.Fact(step.shown, given, right)]) + turn.heard_wrong
        turn.check = TurnCheck("answer", exercise.id, told, ("code",))
        if right:
            turn.to_tell = given
            await self._found_right(turn, "step")
        else:
            await self._found_not_yet(turn, "step")
        return await self._kept_check(said, told)

    def _answers_a_step(self, words: str, exercise: OpenExercise) -> claims.Checked:
        """The right result of a step of ``exercise`` that the tutor had just
        asked, as "6" to «¿cuánto es 3 × 2?» with 25 + 3 × 2 open: the platform
        would call it a wrong answer. Nothing for any other turn, and a wrong
        one stays with the platform as ever, as does what finds the level."""
        if exercise.probe or self._engine is not None:
            return claims.Checked()
        last = self._said_since_the_student(shown=False)
        asked = answers.asked_computation(last, self._language)
        if asked is None or answers.value(asked) == answers.value(exercise.expression):
            return claims.Checked()
        reading = answers.to_check(words, asked, self._language, last, last)
        if reading.kind != "answer" or reading.said is None:
            return claims.Checked()
        found = claims.answered(answers.in_digits(reading.said, self._language)[0], asked)
        return found if found.right else claims.Checked()

    def _note_the_pose(self, exercise: OpenExercise | None) -> None:
        """Keeps where ``exercise`` was posed. Posed again it is the same one,
        and its question is still the one it was first posed with."""
        if exercise is None or (self._posed_after and self._posed_after[0] == exercise.id):
            return
        self._posed_after = exercise.id, self._their_last_message()

    def _their_last_message(self) -> str | None:
        theirs = (
            item.id
            for item in reversed(self.chat_ctx.items)
            if item.type == "message" and item.role == "user"
        )
        return next(theirs, None)

    def _posed_since_the_student(self) -> bool:
        """Whether the exercise open was posed in reply to their last message."""
        exercise = self._checker.exercise if self._checker is not None else None
        return exercise is not None and self._posed_after == (
            exercise.id,
            self._their_last_message(),
        )

    def _answer_in(self, words: str, exercise: OpenExercise) -> answers.Reading:
        """What of a turn goes to the platform as its answer to ``exercise``: what is
        only an answer (``answers.to_check``) or, said with the exercise and its working
        («8 y 8 y 8, 24 fichas. es 3 x 8»), the result alone. The platform finds none in all
        of that, and the student was asked to say it again. A problem of their own is
        verified with its steps, and answered so only where there is nothing to verify."""
        of_it, last = self._said_of_the_exercise(exercise), self._said_since_the_student()
        reading = answers.to_check(words, exercise.expression, self._language, of_it, last)
        if reading.kind != "left" or (
            exercise.brought and claims.check(words, [], [], self._language).facts
        ):
            return reading
        result = claims.result_beside_its_working(
            words, exercise.expression, f"{of_it or ''} {last}", self._language
        )
        return reading if result is None else answers.Reading(result, "answer", True)

    def _said_of_the_exercise(self, exercise: OpenExercise) -> str | None:
        """What the tutor said and showed of ``exercise`` since it was posed,
        for the units it named (``answers.to_check``): all of the reply that
        posed it, whose question may come before the pose, and of the later
        ones those that say numbers of it and no other. "Imagina 34 caramelos y
        te dan 12" is the same exercise told with sweets; "¿cuántos años
        tienes?" is a question of its own, and "8 años" no try. None when it is
        not known here: a problem the student brought is in their own words."""
        if exercise.brought or not self._posed_after or self._posed_after[0] != exercise.id:
            return None
        replies: list[list[str]] = [[]]
        for item in reversed(self.chat_ctx.items):
            if item.type == "message" and item.role == "user":
                if item.id == self._posed_after[1]:
                    break
                replies.append([])
            elif item.type == "message" and item.role == "assistant":
                replies[-1].append(item.text_content or "")
            elif item.type == "function_call" and item.name == "show":
                replies[-1] += _shown_lines(item.arguments)
        *later, posed = (" ".join(lines) for lines in replies)
        of_it = (
            said
            for said in later
            if answers.mentions_quantity(said, self._language)
            and not answers.names_other_numbers(said, exercise.expression, self._language)
        )
        return " ".join((posed, *of_it))

    def _said_since_the_student(self, between: str = " ", *, shown: bool = True) -> str:
        """What the tutor said since the student's last message, and the text
        of what it put on the screen meanwhile, which it does not read aloud
        (left out without ``shown``)."""
        said: list[str] = []
        for item in reversed(self.chat_ctx.items):
            if item.type == "message" and item.role == "user":
                break
            if item.type == "message" and item.role == "assistant":
                said.append(item.text_content or "")
            elif shown and item.type == "function_call" and item.name == "show":
                said += reversed(_shown_lines(item.arguments))
        return between.join(reversed(said))

    def _work_at_hand(self) -> tuple[list[str], list[str]]:
        """The learner's lines and the tutor's, with what it put on the
        screen, over the last messages: where the operations at hand are
        named (``claims``). In memory only, like the conversation itself."""
        theirs: list[str] = []
        # The numbers of the drawing up may be asked about too, though nobody
        # said them: with them at hand, not every right sum is an answer.
        tutors = [claims.numbers_in(self._up(self._turn)[1])]
        for item in reversed(self.chat_ctx.items):
            if len(theirs) + len(tutors) > WORK_AT_HAND_MESSAGES:
                break
            if item.type == "message" and item.role == "user":
                line = item.text_content or ""
                theirs.append(self._meant.get(line, line))
            elif item.type == "message" and item.role == "assistant":
                tutors.append(item.text_content or "")
            elif item.type == "function_call" and item.name == "show":
                tutors.append("\n".join(_shown_lines(item.arguments)))
        if self._review is not None:
            # What was said wrong on purpose names no operation at hand.
            tutors = [self._review.without_mistakes(line) for line in tutors]
            if not (self._review.done or self._review.reached):
                # Code put it on the board, so the conversation does not have it:
                # with nothing to answer in sight, any right sum would answer it.
                question = self._review.asked
                tutors += [question.text, f"exam question {question.number}"]
        return theirs[::-1], tutors[::-1]

    def _asked_since(self) -> claims.Since | None:
        """The product the tutor asked last, and which of the lines at hand
        (``_work_at_hand``) are from before it. None while a question of their exam
        is open: what answers it was asked before any other."""
        if self._review is not None and not (self._review.done or self._review.reached):
            return None
        said: list[tuple[bool | None, str]] = []
        for item in reversed(self.chat_ctx.items):
            if len(said) >= WORK_AT_HAND_MESSAGES:
                break
            if item.type == "message" and item.role in ("user", "assistant"):
                said.append((item.role == "user", item.text_content or ""))
            elif item.type == "function_call" and item.name == "show":
                said.append((None, "\n".join(_shown_lines(item.arguments))))
        return claims.asked_since(said[::-1], self._language)

    def _words_answered(self, chat_ctx: llm.ChatContext) -> str:
        """The student's words that a reply asked with ``chat_ctx`` answers, "" when it
        answers a page of exercises as a model copied it."""
        for item in reversed(chat_ctx.items):
            if item.type == "message" and item.role == "user":
                return "" if item.id in self._homework else item.text_content or ""
        return ""

    def _slips_at_hand(
        self, turn: _Turn, chat_ctx: llm.ChatContext, words: str = ""
    ) -> tuple[claims.Slip, ...]:
        """The wrong results the student told in the last messages, the turn
        answered included (``claims.slips``); with ``words``, those of a turn
        that is not in the conversation yet. Never raises: a reply is not lost
        to it."""
        said: list[tuple[bool | None, str]] = []
        for item in chat_ctx.items:
            if item.type == "message" and item.id in self._homework:
                # A page of exercises as a model copied it, not what they say.
                continue
            if item.type == "message" and item.role in ("user", "assistant"):
                said.append((item.role == "user", item.text_content or ""))
            elif item.type == "function_call" and item.name == "show":
                said.append((None, "\n".join(_shown_lines(item.arguments))))
            elif item.type == "function_call" and item.name == "pose_exercise":
                with contextlib.suppress(ValueError, AttributeError):
                    said.append((None, str(json.loads(item.arguments).get("expression", ""))))
        said = [*said[-WORK_AT_HAND_MESSAGES:], *([(True, words)] if words else [])]
        said = [(own, self._meant.get(line, line) if own else line) for own, line in said]
        # What the problem at hand has: the drawing up and the exam's question.
        given: list[tuple[bool | None, str]] = [(None, claims.numbers_in(self._up(turn)[1]))]
        if turn.review is not None:
            # A mistake said on purpose is no number of the problem.
            said = [
                (own, line if own else turn.review.without_mistakes(line)) for own, line in said
            ]
            if not (turn.review.done or turn.review.reached):
                given.append((None, turn.review.asked.text))
        try:
            found = claims.slips([*given, *said], self._language, exam=self._is_of_the_exam(turn))
        except Exception as error:
            logger.warning("slips not read", extra={"error": type(error).__name__})
            return ()
        judged = turn.judged_wrong
        if judged is not None and all(one.expression != judged.expression for one in found):
            found = (*found, judged)
        exercise = self._checker.exercise if self._checker is not None else None
        probing = exercise is not None and exercise.probe
        # A question that finds the level says nothing of right or wrong, and a
        # yes to a turn whose answer was right is about that answer.
        answered = turn.right_told or turn.to_tell is not None
        return tuple(
            replace(one, sure=one.sure and not probing, now=one.now and not answered)
            for one in found
        )

    def _slips_told(self, turn: _Turn, words: str, exercise: OpenExercise, verdict: str) -> str:
        """What the model reads after the platform's ``verdict`` on their
        answer, of a step of theirs that came out wrong: told only that the
        answer is not right, it approved the wrong sum that led to it. "" with
        no verdict, which is the platform's to give first, when there is no such
        step and for a question that finds the level."""
        if (
            verdict == UNCHECKED
            or not words
            or exercise.probe
            or turn.right_told
            or turn.board_reply
            or self._engine is not None
        ):
            return ""
        whole = answers.value(exercise.expression)
        wrong = [
            claims.Fact(one.expression, one.said, False)
            for one in self._slips_at_hand(turn, self.chat_ctx, words)
            # The exercise's own result is the platform's to judge.
            if one.sure and one.now and answers.value(one.expression) != whole
        ]
        return f" {claims.told(wrong)}" if wrong else ""

    async def _checked_by_the_model(self, checker: Checker, said: str) -> str:
        """The model's own check_answer: one call to the checker per turn and
        exercise. The turn is the one this reply answers, even when a newer
        one has begun: already checked against the exercise open now, or
        against the one its check closed, it gets the same answer back.

        With no exercise open the platform can only refuse, and with one that
        the turn does not answer (``_answers_the_open_one``) its verdict would
        be of another question: a right answer was told to be wrong. A turn
        verified in code after the gates gets that verdict back; otherwise
        what the model passes is verified here against the operations at hand,
        and only when that tells nothing is it told that nothing could."""
        async with self._checking:
            exercise = checker.exercise
            open_now = exercise.id if exercise is not None else None
            turn = self._turn_answered()
            if turn.review is not None and turn.review.owes:
                # What they say of the mistake is no answer to an exercise.
                return UNCHECKED
            done = turn.check
            if done is not None and done.told is not None and open_now in (done.exercise, None):
                turn.check = replace(done, by=(*done.by, "reused"))
                return done.told
            if (told := await self._answers_the_exam(turn, said)) is not None:
                turn.check = TurnCheck("answer", open_now, told, ("model",))
                return told
            of_it = exercise is not None and self._answers_the_open_one(turn, exercise, said)
            if not of_it and turn.verified.facts:
                return self._facts_told(turn) + turn.heard_wrong
            told = UNCHECKED
            if of_it and answers.value(exercise.expression) in answers.not_exactly(
                turn.words, self._language
            ):
                # Of «32 y algo» the model may pass the 32 alone.
                return told
            if of_it or exercise is None:
                told = await self._told(checker, said, turn)
            if of_it and not turn.after_a_stop:
                told += self._slips_told(turn, turn.words, exercise, told)
            if told == UNCHECKED and not (of_it or turn.step or turn.after_a_stop):
                with contextlib.suppress(Exception):
                    verified = claims.check(
                        said, *self._work_at_hand(), self._language, since=self._asked_since()
                    )
                    verified = _said_exactly(verified, f"{turn.words}\n{said}", self._language)
                    if verified.facts:
                        turn.verified = self._held_to_the_question(turn, verified, said)
                        await self._verified_in_the_exam(turn)
                        told = self._facts_told(turn) + turn.heard_wrong
            kind = done.kind if done is not None else None
            turn.check = TurnCheck(kind=kind, exercise=open_now, told=told, by=("model",))
            return told

    async def _answers_the_exam(self, turn: _Turn, said: str) -> str | None:
        """What the model reads when what it has checked is the right answer of
        the exam's question at hand: the sheet's word, before the checker's,
        whose exercise may be a step of it (``Review.passed``). None when it is
        the checker's to judge."""
        exercise = self._checker.exercise if self._checker is not None else None
        passed = self._passed_in_the_exam(turn, said, exercise)
        if passed == "either":
            return UNCHECKED
        if passed != "right" or turn.review is None:
            return None
        self._moves_the_review(turn, replace(turn.review, reached=True, news="reached"))
        await self._found_right(turn, "exam")
        told = RIGHT_OF_ONE_LIKE_IT if turn.review.step == "alike" else RIGHT_IN_THE_EXAM
        return told + turn.heard_wrong

    def _passed_in_the_exam(
        self, turn: _Turn, said: str, exercise: OpenExercise | None
    ) -> Passed | None:
        if turn.review is None:
            return None
        open_now = exercise.expression if exercise is not None else ""
        return turn.review.passed(said, turn.heard, self._language, open_now)

    def _answers_the_open_one(self, turn: _Turn, exercise: OpenExercise, said: str) -> bool:
        """Whether what the model has checked goes to the platform, which judges
        it against ``exercise``. Not once the tutor asked another exercise, nor
        when it is the right result, verified in code, of the step that the
        tutor had just asked. Nor is anything but the whole result when what it
        asked is a step (``turn.step``), known by its columns or not: it would
        be told wrong for not being the whole. In any other doubt it does."""
        if turn.left_behind == exercise.id:
            # That it happened only: never the exercise nor the answer.
            logger.info("answer to another exercise than the one open")
            return False
        if turn.step is not None and not any(
            # Of «espera, 24 entre 8 es 4» the model may pass the 4 alone.
            self._is_the_whole(turn, words, exercise)
            for words in (said, turn.words)
        ):
            logger.info("answer to a step of the exercise open")
            return False
        facts = turn.verified.facts
        if exercise.probe or not turn.verified.direct or not all(fact.right for fact in facts):
            return True
        results = claims.numbers_said([fact.said for fact in facts], self._language)
        of_them = claims.numbers_said([fact.expression for fact in facts], self._language)
        passed = claims.numbers_said([said], self._language)
        return passed.isdisjoint(results) or not passed <= results | of_them

    async def _checked_after_a_pose(
        self, checker: Checker, before: OpenExercise | None, told: str
    ) -> str:
        """What the model reads after posing an exercise. When the student's
        turn this reply answers brought that exercise with their answer
        ("Estoy haciendo 25 + 3 × 2. Me salió 56"), nothing was open to check
        it against after the gates: it is checked now, against the exercise
        just opened. Only when their words say it again as posed, or an answer
        to the exercise before, or "tengo 10 años", would be taken for an
        answer to it. Or when code verified the turn as the right result of
        this very operation, which the tutor had just asked aloud and poses
        only now (``claims.answer_to``): asked it again, a child who was right
        reads that they were not, and what they say next counts as a try.
        Called with the checker's lock held."""
        posed, turn = checker.exercise, self._turn_answered()
        if (
            posed is None
            or (before is not None and posed.id == before.id)
            or (turn.check is not None and turn.check.told is not None)
        ):
            return told
        reading = answers.to_check(turn.words, posed.expression, self._language)
        kind, said = reading.kind, reading.said if reading.restated else None
        if said is None:
            kind, said = "answer", claims.answer_to(posed.expression, turn.verified)
        if said is None:
            asked = " ".join(self._work_at_hand()[1])
            said = claims.result_beside_its_working(
                turn.words, posed.expression, asked, self._language
            )
        if said is None:
            return told
        answer = await self._told(checker, said, turn)
        turn.check = TurnCheck(kind=kind, exercise=posed.id, told=answer, by=("pose",))
        # The kind only: never the words, nor what the checker said.
        logger.info("answer checked after a pose", extra={"kind": kind})
        return f"{told} Their answer in this turn, checked: {answer}"

    async def _told(self, checker: Checker, said: str, turn: _Turn) -> str:
        """What the checker says of ``said``; UNCHECKED when it could not tell.
        Not tried again: a call that timed out may still have been counted.
        When it found the answer right, on an exercise whose result is told,
        the screen is told for ``turn``, the student's turn that gave it, and
        so it is when it found it wrong. Called with the checker's lock, so
        what it found is this answer's."""
        exercise = checker.exercise
        try:
            told = await checker.answer(said) or UNCHECKED
        except asyncio.CancelledError:
            raise
        except Exception as error:
            # The type only: an error may quote what was sent.
            logger.warning("answer not checked", extra={"error": type(error).__name__})
            return UNCHECKED
        # A stand-in that says nothing of it found nothing right, or wrong, to tell.
        if getattr(checker, "right", False) is True:
            if exercise is not None:
                self._solved_in_the_exam(
                    turn, exercise.expression, whole=exercise.id != self._a_step
                )
            light = getattr(checker, "light", False) is True
            if not light:
                turn.to_tell = said
            await self._found_right(turn, "checker", light=light)
            await self._puts_up_the_next(turn)
            if turn.review is not None and exercise is not None:
                told = turn.review.told(told)
        elif getattr(checker, "wrong", False) is True:
            if self._passed_in_the_exam(turn, said, exercise) == "unsure":
                # The sheet's right answer, judged against a step of its question.
                return UNCHECKED
            if exercise is not None:
                with contextlib.suppress(Exception):
                    turn.judged_wrong = claims.slip_of(said, exercise.expression, self._language)
            await self._found_not_yet(turn, "checker")
        return told

    async def _found_right(self, turn: _Turn | None, by: str, *, light: bool = False) -> None:
        """Tells the screen that code checked the answer just given and found
        it right (``right_answer``): once for a turn of the student, after it
        passed the input gates and before the reply that says so is voiced, so
        the screen marks the moment first and the voice follows. ``turn`` is
        None for an answer typed on the page, which is no turn of the tutor's;
        ``by`` says what checked it, for the log; ``light``, that it was a
        question to find the level, which the screen marks more softly.

        Never raises, and waits for the send only a moment: a message that
        does not leave costs the mark, never the reply."""
        if self._right is None or (turn is not None and turn.right_told):
            return
        if turn is not None:
            turn.right_told = True
            review = turn.review
            if (
                review
                and (review.missed or review.stayed)
                and not (review.misses or review.answers_another)
            ):
                # A right step of the exam's question: they are not stuck at it.
                self._moves_the_review(turn, review.has_a_step())
        try:
            async with asyncio.timeout(RIGHT_SEND_SECONDS):
                await self._right(right_answer.message(light=light))
        except Exception as error:
            # The type only. What was checked is never logged, only what checked it.
            logger.info("right answer not told", extra={"by": by, "error": type(error).__name__})
            return
        logger.info("right answer told", extra={"by": by})

    async def _found_not_yet(self, turn: _Turn, by: str) -> None:
        """Tells the screen that code checked the answer just given and found
        it is not right yet (``not_yet``), as ``_found_right`` tells a right
        one: once for a turn of the student, and not for one already told
        right, after it passed the input gates and before the reply that says
        so is voiced. Never in a first meeting, nor while a question to find
        the level is open: neither says right or wrong. ``by`` says what
        checked it, for the log.

        Never raises, and waits for the send only a moment: a message that
        does not leave costs the mark, never the reply."""
        if self._not_yet is None or self._first_session or turn.not_yet_told or turn.right_told:
            return
        exercise = self._checker.exercise if self._checker is not None else None
        if exercise is not None and exercise.probe:
            return
        turn.not_yet_told = True
        try:
            async with asyncio.timeout(RIGHT_SEND_SECONDS):
                await self._not_yet(not_yet.message())
        except Exception as error:
            # The type only. What was checked is never logged, only what checked it.
            logger.info("wrong answer not told", extra={"by": by, "error": type(error).__name__})
            return
        logger.info("wrong answer told", extra={"by": by})

    async def advise(self, guidance: str) -> None:
        """Applies the supervisor's latest guidance to the turns that follow.

        It replaces the previous guidance instead of piling up. It is one of
        the notes (see ``_prompt``): sent after the prefix the prompt cache
        reads, which it leaves as it was.
        """
        self._guidance = guidance
        await self.update_instructions(self._instructions_now())

    async def forget_plan(self) -> None:
        """Drop memory-derived instructions, keeping the school method and safety rules."""
        self._context = self._context_without_plan
        self._guidance = ""
        self._base = self._prompt().system
        await self.update_instructions(self._instructions_now())

    async def plan(self, plan: str) -> None:
        """Takes the supervisor's plan when it arrives after the session began.

        The greeting does not wait for it. It joins what is known about the
        student, before the tone lines, exactly where it would have been had
        it come with the first call.
        """
        self._context = with_notes(self._context, plan)
        self._base = self._prompt().system
        await self.update_instructions(self._instructions_now())

    async def warm_the_model(self) -> None:
        """Writes the prompt cache of the tools and the instructions while the
        greeting is said, so the first reply reads them instead of waiting for
        them to be written. One request that returns nothing, with no student's
        words, laid out as a reply is: the same prefix, then the notes with the
        output-language rule last. A failure only means the first reply writes
        them itself."""
        if self._first_session:
            return
        prompt = self._prompt()
        chat = llm.ChatContext(
            [
                llm.ChatMessage(role="system", content=[prompt.text]),
                llm.ChatMessage(role="user", content=[WARM_UP]),
            ]
        )
        warming = WARMING.set(True)
        request = REQUEST.set(prompt)
        try:
            async for _ in Agent.default.llm_node(self, chat, self.tools, ModelSettings()):
                pass
        except Exception as error:
            logger.info("model not warmed", extra={"error": type(error).__name__})
        finally:
            REQUEST.reset(request)
            WARMING.reset(warming)

    def _prompt(self, note: str = "") -> Prompt:
        """What the model is told now (``PROMPTS.md``): the rules, the
        student's part (what is known of them, the plan, then the tone) and
        the notes of this moment, which end with the output-language rule:
        the last instruction of every request, after any update. ``note`` is
        one request's own, before that rule: why its reply is asked again."""
        board_note = ""
        answered = self._turn_answered()
        if self._first_session:
            return interview.prompt(
                answered.aside,
                self._language,
                _joined(
                    self._care,
                    MAY_BE_LEAVING if answered.leaving and not answered.end_asked else "",
                ),
            )
        if answered.guidance is not None:
            return answered.guidance.prompt(self._language)
        if self._board:
            turn = answered
            if turn.view and turn.board_help == "explain":
                board_note = turn.view.note
            elif turn.view and turn.board_help == "identify":
                board_note = (
                    turn.view.describe(explain=False)
                    + " Identify their selection only. The engine supplies hints."
                )
            elif turn.view and turn.board_help == "off":
                board_note = "The board is paused. Follow the session engine."
            elif turn.board_read:
                board_note = (
                    "Interactive board unconfirmed. Do not rely on earlier drawings or selections."
                )
        # A reply asked for no turn finds the session where the last one left it.
        review = answered.review or self._review
        exam = ""
        if review is not None:
            # One on its way off the board is not the step's.
            going = self._owed is not None and self._owed.step
            exam = review.line + review.beside(None if going else self._drawn)
        return Prompt(
            rules=self._rules,
            student=_joined(self._context, self._tone),
            notes=_joined(
                self._guidance,
                self._rules_for_talk,
                answered.practice_note,
                AFTER_A_CARING_LINE if self._cared else "",
                board_note,
                (
                    "When the learner answers about a drawing, reply by voice first. If the amount "
                    "is equivalent, name both forms and accept it. Leave the drawing in place. "
                    if self._engine is None and board_note
                    else ""
                )
                + (
                    "When the learner chooses different schoolwork, your very next example or "
                    "question must be about that topic. Skip unfinished questions on the old one."
                    if self._engine is None and board_note and not exam
                    else ""
                ),
                exam,
                board_refresh.NOTE if answered.to_show else "",
                CHOSEN[answered.chose],
                BRINGS[self._brings(answered)],
                note,
                MAY_BE_LEAVING if answered.leaving and not answered.end_asked else "",
                response_language(self._language),
            ),
        )

    async def on_enter(self) -> None:
        # The engine's own opening when it runs the session; otherwise a
        # written greeting. Either way no model writes the first words.
        opening = self._engine.opening() if self._engine is not None else Reply()
        self._awaits = opening.awaits
        self._script_over = opening.over
        self._asked_by_the_engine(opening)
        if opening.lines:
            hello = (Line(say=await self._greeting(offer=True)),) if opening.greets else ()
            await self._say((*hello, *opening.lines))
            if opening.closed:
                self.session.shutdown()
                return
            self._voice_the_lines_ahead()
            return
        if self._experiment is not None:
            await self.session.say(
                self._experiment.opening, add_to_chat_ctx=True, allow_interruptions=True
            )
            return
        text = await self._greeting()
        if self._reviewed is not None and self._reviewed.show is not None:
            # The question goes up with the line that asks about it.
            drawn = self._reviewed.show
            self._showing, self._drawn = str(drawn["kind"]), dict(drawn)
            await self._say((Line(say=text, show=drawn),))
        else:
            if self._reviewed is None and not self._session_zero:
                self._asked_their_day = text
            await self.session.say(text, add_to_chat_ctx=True, allow_interruptions=True)
        self._voice_the_lines_ahead()

    async def _greeting(self, *, offer: bool = False) -> str:
        """A written greeting, said at once. It is judged like anything else
        that is spoken, with a stand-in where the name is (``Gates.for_student``):
        the platform read the name before it was kept. The one without the
        name is said if that does not pass."""

        def greet(name: str | None) -> str:
            return written_greeting(
                self._language,
                self._tutor_name,
                name,
                self._session_number,
                self._session_zero,
                self._reviewed,
                offer=offer,
            )

        named = greet(self._student_name)
        if self._student_name is None or (await self._gates.spoken(named)).allowed:
            return named
        await self._forget_the_name()
        return greet(None)

    async def _forget_the_name(self) -> None:
        """A name the gate stopped in the greeting is not said later either:
        the platform's line that names the student goes from the model's
        instructions (2026-12-01: with it there, the tutor's replies that
        used the name were stopped one after another)."""
        line = f"The student's name is {self._student_name}."
        self._student_name = None
        self._context_without_plan = self._context_without_plan.replace(
            line, "Do not call the student by name."
        )
        if line in self._context:
            self._context = self._context.replace(line, "Do not call the student by name.")
            self._base = self._prompt().system
            await self.update_instructions(self._instructions_now())

    def _voice_the_lines_ahead(self) -> None:
        """Has the voice make the lines said while a tool works, once, out of
        the opening's way, so that a tool step's line plays without waiting
        for the voice. Not waited for: a line not made in time is voiced when
        it is said, as before."""
        if self._voice is not None:
            self._in_background(self._voice_the_lines(self._voice))

    async def _voice_the_lines(self, voice: tts.TTS) -> None:
        for key in MEANWHILE:
            text = reply(key, self._language)
            try:
                async with voice.synthesize(text) as stream:
                    frames = [audio.frame async for audio in stream]
            except Exception as error:
                logger.info("line not voiced ahead", extra={"error": type(error).__name__})
                continue
            if frames:
                self._lines_voiced[text] = frames

    def _in_background(self, work: Coroutine[Any, Any, None]) -> None:
        task = asyncio.create_task(work)
        self._watches.add(task)
        task.add_done_callback(self._watches.discard)

    async def _offered(self, arguments: object, speech: SpeechHandle) -> str:
        """The model offered answers to tap under the question it is about to
        ask. They are checked as a visual is, against the contract and by the
        gate on what is spoken, and kept until that reply is over."""
        try:
            offered = choices.from_tool(arguments)
        except ValueError as why:
            return f"Not offered: {why}"
        # What is read on the screen passes the same gate as what is spoken.
        if not (await self._gates.spoken(choices.text_of(offered))).allowed:
            return "Not offered: those options cannot be put on the screen."
        asked = choices.Asked(offered)
        self._asked = asked
        speech.add_done_callback(lambda done: self._after_the_question(asked, done))
        return choices.OFFERED

    def _question_approved(self, reply: str) -> None:
        """A reply passed the output gate (``checked``): what the model offered
        for it goes under it, if it asked something in words."""
        if not reply.strip():
            return
        turn = self._turn_answered()
        # What the model asks: the line after it is on nothing in particular.
        turn.approved = reply.removesuffix(turn.then).rstrip()
        if self._asked is not None:
            self._asked.approved = True

    def _after_the_question(self, asked: choices.Asked, speech: SpeechHandle) -> None:
        """The reply the choices were offered with is over. They go up under a
        question the output gate approved and the student heard to its end; a
        reply cut off, or replaced by a fixed line, gets none."""
        if self._asked is asked:
            self._asked = None
        if asked.approved and not speech.interrupted:
            self._in_background(self._put_up(asked.choices))

    async def _put_up(self, offered: dict[str, Any]) -> None:
        """Sends answers to tap to the screen. A failure costs only the buttons:
        the student can still say or type the answer."""
        if self._offer is None:
            return
        try:
            await self._offer(offered)
        except Exception as error:
            # The type only, and no options: counts and kinds are what is logged.
            logger.info("choices not sent", extra={"error": type(error).__name__})

    async def _put_notice(self, text: str) -> None:
        """Tells the screen that the line said next is a standing notice. A
        failure costs only where it is written: the line is said, and is in the
        conversation as any other."""
        if self._notify is None:
            return
        try:
            await self._notify(notice.message(text))
        except Exception as error:
            # The type only: what is said is never logged.
            logger.info("notice not sent", extra={"error": type(error).__name__})

    async def _say(self, lines: tuple[Line, ...], *, whole: bool = False) -> None:
        """Says lines of the script as they are written, each with its drawing.
        ``whole``: they are said to the end whoever speaks, as they ask nothing:
        the session closes after them, or the model asks next.

        No model writes them and none judges them: they are the engine's own,
        read by people before a student hears them. They join the conversation
        so that what the student says next has something to refer to.
        """
        self._script_turn += 1
        turn = self._script_turn
        lines = await self._judged(lines)
        said = 0
        for index, line in enumerate(lines):
            if self._floor_taken and self._first_session and not whole:
                # LiveKit answers a turn only when the one before is over: said now, the
                # question would come after words that were not about it, and they would
                # be taken as its answer.
                self._unsaid = lines[index:]
                break
            if turn != self._script_turn:
                # A newer answer of the engine came in, for an answer written on
                # the page: what is left of this one belongs to an exercise
                # that is over, drawing included.
                break
            if line.show is not None and self._show is not None:
                learner = self._turn
                self._owed = None
                if self._board:
                    await self._read_board(learner)
                    if turn != self._script_turn or learner.board_interrupted:
                        break
                shown = bool(learner.view) and await self._replace_board(learner, line.show)
                if turn != self._script_turn or learner.board_interrupted:
                    break
                if not shown:
                    # A screen that cannot confirm it now (hidden, or on an earlier step)
                    # keeps it as its newest drawing. The line is said all the same.
                    await self._show(line.show)
                if turn != self._script_turn:
                    break
            if line.notice:
                # A standing notice is said like any other line. The screen is told
                # first, so it writes it apart from the conversation.
                await self._put_notice(line.say)
                if turn != self._script_turn:
                    break
            # One after the other: a drawing goes up with the line it belongs to.
            began = time.monotonic()
            played = await self.session.say(
                line.say, add_to_chat_ctx=True, allow_interruptions=True
            )
            if (
                self._floor_taken
                and self._first_session
                and not whole
                and played.interrupted
                and index == len(lines) - 1
                and line.say != self._script_line
                and time.monotonic() - began < QUESTION_HEARD_SECONDS
            ):
                self._unsaid = (line,)
                break
            said += 1
            heard = turn == self._script_turn and not played.interrupted
            if heard and line.say not in self._fixed_lines:
                self._script_line = line.say
            if line.choices is not None and heard:
                # What can be tapped goes under its question once it has been heard.
                await self._put_up(line.choices)
        # Counts only: what is said is never logged.
        logger.info("said from the script", extra={"lines": said, "left_out": len(lines) - said})

    def _last_said(self) -> str:
        """The question a student in a first meeting answered: the engine's, or the model's."""
        return next(
            (
                item.text_content or ""
                for item in reversed(self.chat_ctx.items)
                if item.type == "message" and item.role == "assistant"
            ),
            "",
        )

    async def _bridged(self, lines: tuple[Line, ...], heard: str) -> tuple[Line, ...]:
        """A first meeting's lines with the model's sentence about what the
        student told in place of the program's acknowledgement, when it comes in
        time, passes the gate and says something they said. Counts and outcomes
        only are logged, never the words."""
        started = time.monotonic()
        words, outcome = "", "model"
        asked = self._last_said()
        # A question of theirs is the program's to answer: the model is given
        # what they told, and the gates have judged all they said.
        heard = interview.told(heard)
        prompt = interview.prompt(interview.Stage.BRIDGE, self._language, self._care)
        request = REQUEST.set(prompt)
        try:
            async with asyncio.timeout(RAPPORT_BRIDGE_SECONDS):
                answer = await self.session.llm.chat(
                    chat_ctx=interview.context(prompt.text, f"Aule: {asked}\nStudent: {heard}"),
                    tools=[],
                    conn_options=APIConnectOptions(max_retry=0, timeout=RAPPORT_BRIDGE_SECONDS),
                ).collect()
                words = self._for_anybody(interview.bridge(answer.text, heard))
                if not words:
                    outcome = "unusable"
                elif not (await self._gates.spoken(words)).allowed:
                    words, outcome = "", "gated"
        except TimeoutError:
            words, outcome = "", "late"
        except Exception:
            # A failed request or gate leaves the reviewed acknowledgement.
            words, outcome = "", "failed"
        finally:
            REQUEST.reset(request)
        logger.info(
            "rapport bridge",
            extra={"seconds": round(time.monotonic() - started, 1), "outcome": outcome},
        )
        return tuple(
            replace(line, say=words or line.say, reword=False, echoes=line.echoes and not words)
            if line.reword
            else line
            for line in lines
        )

    async def _judged(self, lines: tuple[Line, ...]) -> tuple[Line, ...]:
        """The lines that may be said. Those that may repeat the student's
        words are judged together, once, before any of them is spoken; if they
        do not pass, the fixed redirect takes their place and the engine's own
        lines are still said."""
        echoing = [line.say for line in lines if line.echoes]
        if not echoing or not self._gates.checks_spoken:
            return lines
        if (await self._gates.spoken(" ".join(echoing))).allowed:
            return lines
        own = tuple(line for line in lines if not line.echoes)
        return (Line(say=reply("redirect", self._language), echoes=False), *own)

    async def scripted_lines(self, said: Reply) -> None:
        """Lines the engine wrote for something that did not come through the
        tutor: an answer typed on the page. Whatever was being said stops, as
        when the student types to the tutor itself, and so do the lines of the
        engine's previous answer that were still to come."""
        self._script_turn += 1
        if self._board:
            # A card submission starts its own turn outside the voice and chat handlers.
            self._starts_a_turn(passed=True)
        self._awaits = said.awaits
        self._script_over = said.over
        self._asked_by_the_engine(said)
        await self.session.interrupt()
        if said.right:
            # The engine found the answer typed on the page right: the screen
            # marks it before its lines are said.
            await self._found_right(None, "engine")
        if said.lines:
            await self._say(said.lines)
        if said.closed:
            self.session.shutdown()

    def resume_teaching(self) -> None:
        """The practice segment has given this session back to the tutor."""
        if not self._first_session:
            self._engine = None
            self._script_line = None
            self._open_question = None
            # This turn's reply is the tutor's own, and so is the board.
            self._turn_answered().board_help = "explain"
            self._script_over = False
            self._awaits = None
            self._script_turn += 1

    async def _scripted(self, text: str, *, unheard: bool = False) -> bool:
        """Lets the engine answer what the student said. True when the turn is
        over and the model must not be called. ``unheard``: the words are the
        worker's own, to leave a question (``Engine.said``)."""
        if self._engine is None:
            return False
        await self._after_the_photo()
        unsaid, self._unsaid = self._unsaid, ()
        reply = await self._engine.said(text, unheard=unheard, early=bool(unsaid))
        if reply is not None and reply.again and unsaid:
            # The engine took nothing from these words. What it repeats is the end of
            # what was still to be said.
            reply = replace(reply, lines=unsaid)
        if reply and reply.guidance and not self._first_session:
            turn = self._turn_answered()
            turn.guidance = reply.guidance
            turn.words = text
            turn.board_help = "off"
            return False
        self._turn_answered().board_help = reply.board_help if reply is not None else "off"
        # Like the rules for talk, what the engine waits for is what its
        # answer says; no answer, and the turn is the model's, as without it.
        self._awaits = reply.awaits if reply is not None else None
        if reply is not None:
            self._script_over = reply.over
            self._asked_by_the_engine(reply)
        rules = reply.converse if reply is not None else None
        if self._first_session:
            turn = self._turn_answered()
            if reply is None or (rules is not None and rules not in interview.Stage):
                await self._say_kept("tutor_unavailable", cut=False)
                self.session.shutdown()
                return True
            if rules == interview.Stage.BRIDGE:
                lines = await self._bridged(reply.lines, text)
                reply = replace(reply, lines=lines, converse=None)
            elif rules is not None:
                turn.aside = interview.Stage(rules)
                turn.words = text
                turn.asked = self._last_said()
                # The line a model may word is its fallback, not said now.
                turn.fallback = next((line.say for line in reply.lines if line.reword), "")
                reply = replace(reply, lines=tuple(line for line in reply.lines if not line.reword))
            # An interview key is never a note on the teaching prompt.
            rules = None
        if (rules or "") != self._rules_for_talk:
            # What the model may do while the student talks changes with the
            # moment of the session (no hints in a measurement, for one). The
            # reply to this very turn follows them too (``llm_node``).
            self._rules_for_talk = rules or ""
            await self.update_instructions(self._instructions_now())
        if reply is None:
            return False
        if reply.right:
            # The engine's own check found it right, where it tells the student
            # so: the screen marks it before the engine's lines are said.
            await self._found_right(self._turn_answered(), "engine")
        if reply.lines:
            await self._say(reply.lines, whole=reply.closed or reply.converse is not None)
        if reply.closed:
            # The engine's last lines were its goodbye; the session closes
            # once they have been heard.
            if self._first_session:
                await asyncio.sleep(GOODBYE_SECONDS)
            self.session.shutdown()
            return True
        if reply.resume and not self._first_session:
            self.resume_teaching()
            # A change of subject needs an answer on this very turn.
            return bool(reply.lines)
        return reply.converse is None

    def _instructions_now(self) -> str:
        return self._prompt().text

    async def _keep(self, message: llm.ChatMessage) -> None:
        """Keeps what the student said in a turn the engine answered, where it
        was said: before the engine's lines that answered it.

        The conversation it goes into is the tutor's own as it is now, with
        those lines in it. The copy LiveKit hands the turn was made before
        they were said: kept instead, it lost them, and the model answered the
        student's next words as if the engine had never spoken (2026-11-26, by
        voice: «Tres décimos», read from the engine's own line seconds before,
        was judged against an earlier drawing).
        """
        context = self.chat_ctx.copy()
        context.insert(message)
        await self.update_chat_ctx(context)

    async def _after_input(
        self, turn: _Turn, message: llm.ChatMessage
    ) -> list[llm.ChatItem] | None:
        """Route a gated voice or text turn. None means the turn is complete."""
        words = message.text_content or ""
        if await self._session_choice(words) or await self._lets_them_go(turn, message):
            return None
        if not self._first_session:
            await self._read_board(turn)
        scripted = self._engine is not None
        if await self._scripted(words):
            await self._keep(message)
            return None
        if self._first_session or self._experiment is not None or turn.guidance is not None:
            # Only an authorized aside reaches here. No lesson checks can
            # evaluate the answer or add a tool result to the conversation. An
            # experiment has no exercise to check either, at most sums.
            turn.passed = True
            if self._experiment is not None and self._experiment.verifies:
                self._verify_aloud(turn, words)
            return []
        self._review = turn.review
        self._reads_misheard(turn, words)
        checked = await self._reached_in_the_exam(turn, words)
        corrects = turn.review is not None and bool(turn.review.owes)
        if checked is None and corrects:
            # They answer a mistake said on purpose: nothing there is checked,
            # as a try or a sum of theirs, and it is no right or wrong answer.
            turn.passed, checked = True, []
        elif checked is None:
            checked = await self._check_after_the_gates(turn, words)
        checked += await self._answered_on_the_board(turn)
        self._says_what_is_written(turn)
        if turn.exam_reply:
            if turn.follows is not None and turn.follows.shown == self._board_at:
                # Another step brings its own drawing, in place of what is owed.
                await self._catches_up(turn)
            return checked
        await self._puts_up_the_next(turn)
        await self._catches_up(turn)
        if not checked and not scripted and not corrects:
            await self._read_practice_help(turn)
        return checked

    def _verify_aloud(self, turn: _Turn, words: str) -> None:
        """The sums the student says, verified in code (``claims``): a wrong one
        is told for this reply alone. A right one is not, since it may be one
        step of their homework: told that 4 × 5 = 20 is right, the model took
        20 soles as the price of five things at 4.20. Nothing goes to the
        platform."""
        with contextlib.suppress(Exception):
            facts = claims.check(
                words,
                *self._work_at_hand(),
                self._language,
                last=self._said_since_the_student(),
                since=self._asked_since(),
            ).facts
            wrong = [fact for fact in facts if not fact.right]
            if wrong:
                turn.practice_note = claims.told(wrong)
                # That it happened only: never the words, the operation or its result.
                logger.info("a wrong sum was told to the tutor")

    async def _read_practice_help(self, turn: _Turn) -> None:
        """Offer a cue to this reply only, outside the checker's lock."""
        if (
            self._practice_help is None
            or self._engine is not None
            or self._checker is None
            or self._early is not None
            or turn is not self._turn
            or not turn.words
            or turn.leaving
            or turn.board_reply
            or turn.request_display
            or turn.homework_proposal
            or turn.board_interrupted
            or not homework_math.may_need_help(turn.words)
        ):
            return
        exercise = self._checker.exercise
        line = self._last_line()
        if exercise is not None:
            if (
                exercise.probe
                or not turn.check
                or turn.check.exercise != exercise.id
                or turn.check.kind != "left"
                or self._asked_something_else(exercise)
            ):
                return
            line = line or exercise.expression
        elif (
            turn.check is not None
            or self._session_zero
            or not (asking.asks(line) or answers.mentions_quantity(line, self._language))
        ):
            return
        note = await self._practice_help(line[-MAX_TUTOR_LINE_CHARS:], turn.words)
        if turn is self._turn and self._checker.exercise is exercise:
            turn.practice_note = note

    def _owes(self, turn: _Turn, question: str) -> None:
        """Watches the reply a question about a story is said with: a meeting
        never waits in silence for a question the student did not hear."""
        speech = self.session.current_speech
        if speech is None:
            return

        def over(done: SpeechHandle) -> None:
            self._after_the_followup(turn, question, done)

        speech.add_done_callback(over)
        self._in_background(self._unstick(turn, question, speech, over))

    async def _unstick(
        self,
        turn: _Turn,
        question: str,
        speech: SpeechHandle,
        over: Callable[[SpeechHandle], None],
    ) -> None:
        """Ends a reply with the question that, after a while, is neither over
        nor being said: the student waits for a question that is not coming.
        It is then owed whole, whatever of it was said (``_ask_owed``)."""
        await asyncio.sleep(FOLLOWUP_STUCK_SECONDS)
        if speech.done() or turn is not self._turn:
            return
        try:
            tutor, student = self.session.agent_state, self.session.user_state
        except RuntimeError:
            return
        if tutor == "speaking":
            return
        # Where it stopped, for the logs: never its words.
        logger.warning("rapport follow-up stuck", extra={"state": tutor, "student": student})
        speech.remove_done_callback(over)
        with contextlib.suppress(RuntimeError):
            speech.interrupt()
        await self._ask_owed(turn, question)

    def _after_the_followup(self, turn: _Turn, question: str, speech: SpeechHandle) -> None:
        """The reply with the question about a story is over. With some of it
        said, the student has it, or cut it to speak. With nothing said, the
        question is owed: it is said once the room is quiet (``_ask_owed``)."""
        said = any(
            item.type == "message"
            and item.role == "assistant"
            and (item.text_content or "").strip()
            for item in speech.chat_items
        )
        if said:
            return
        # How it went, for the logs: never its words.
        logger.warning("rapport follow-up not heard", extra={"interrupted": speech.interrupted})
        self._in_background(self._ask_owed(turn, question))

    async def _ask_owed(self, turn: _Turn, question: str) -> None:
        """Says the question nobody heard, unless the student took the turn or
        someone is speaking."""
        await asyncio.sleep(FOLLOWUP_OWED_SECONDS)
        try:
            quiet = "speaking" not in (self.session.user_state, self.session.agent_state)
        except RuntimeError:
            # The session ended while waiting: there is nobody left to ask.
            return
        if quiet and turn is self._turn and not turn.end_asked:
            await self.session.say(question, add_to_chat_ctx=True, allow_interruptions=True)

    async def on_user_turn_completed(
        self, turn_ctx: llm.ChatContext, new_message: llm.ChatMessage
    ) -> None:
        # The turn's model calls, from the second reader of its words to the
        # last step of its reply, share one random id (``observability``),
        # and so do the stages of the turn, if it is staged.
        trace = new_turn()
        if self._timing is not None:
            self._timing.traced(trace)
        if self.on_heard is not None:
            self.on_heard()
        self._floor_taken = False
        self._meanwhile_due = self._hold_on_due = True
        self._drew = False
        turn = self._starts_a_turn()
        self._reads_leaving(turn, new_message.text_content or "")
        self._reads_review(turn, new_message.text_content or "")
        # A spoken turn during a drill is the student's try (a typed one never comes here).
        if self._drill is not None:
            self._drill.took()
        self._drop_voice()
        if not self._board:
            self._ask_early(turn_ctx, new_message)
        try:
            if not await self._may_answer(turn_ctx, new_message):
                # The stopped turn gets no reply: StopResponse discards it. An
                # early reply asked for it is dropped unseen.
                raise StopResponse()
            if self._given_up:
                # The model cannot answer any more and the session is closing.
                raise StopResponse()
            checked = await self._after_input(turn, new_message)
            if checked is None:
                raise StopResponse()
            self._note_reported(turn, new_message.id)
            if checked:
                # A reply asked before the check cannot hold it: it is dropped
                # unseen, and the reply is asked again with the check in it.
                self._drop_early_reply()
                turn_ctx.insert(checked)
        except BaseException:
            self._drop_early_reply()
            raise
        self._in_background(self._goes_on_if_nothing_is_heard(turn))

    async def _goes_on_if_nothing_is_heard(self, turn: _Turn) -> None:
        """Nobody is left in silence: when the voice said nothing since an accepted
        turn, what was to be said is dropped and a fixed line goes on.

        The log says where it stopped: before the model answered, or between it and the
        voice. The page has a watch of its own for a tutor that cannot run this one.
        """
        accepted_at = time.monotonic()
        await asyncio.sleep(NO_REPLY_SECONDS)
        answered = self._model_done_at >= accepted_at - EARLY_REPLY_SECONDS
        try:
            state = self.session.agent_state
        except RuntimeError:
            # The session ended while waiting: there is nobody left to answer.
            return
        if (answered and state != "thinking") or self._voiced_at >= accepted_at:
            return
        logger.warning(
            "no reply after an accepted turn",
            extra={"seconds": NO_REPLY_SECONDS, "model_answered": answered, "state": state},
        )
        # Nothing is said to who is talking or leaving, nor with the voice off (a teacher
        # leads the class), nor in a first meeting, whose questions have their own watch
        # (``_ask_owed``).
        if turn is not self._turn or turn.end_asked or self._given_up or self._first_session:
            return
        if self._floor_taken or self.session.user_state == "speaking":
            return
        if self.session.output.audio is None or not self.session.output.audio_enabled:
            return
        await self._interrupt(wait=UNCUT_WAIT_SECONDS)
        if turn is self._turn:
            await self._says(self._after_a_silence(turn))

    def _after_a_silence(self, turn: _Turn) -> str:
        """What is said in place of a reply that never came: that they are right when code
        knows it, with what comes next; else the question still open, or to say it again."""
        then = self._goes_on_in_the_exam(turn)
        if not then and turn.answered_right:
            then = self._goes_on_line(turn)
        then = then or self._open_question or reply("say_it_again", self._language)
        return f"{reply('got_stuck', self._language)} {then}"

    async def typed(self, text: str) -> SpeechHandle | None:
        """A message typed instead of spoken.

        It is judged like a spoken turn before the model sees it. Without this
        a typed message would go straight to the model, past both input gates.
        Returns the reply asked for it, or None when the model is not asked.
        """
        text = text.strip()[:MAX_TYPED_CHARS]
        if not text:
            return None
        new_turn()
        if self.on_heard is not None:
            self.on_heard()
        self._meanwhile_due = self._hold_on_due = True
        self._drew = False
        turn = self._starts_a_turn()
        turn.typed = True
        self._reads_leaving(turn, text)
        self._reads_review(turn, text)
        # Someone who types or taps reads the question on the screen, maybe before it is
        # said: their words are never early.
        self._unsaid = ()
        await self._interrupt(wait=UNCUT_WAIT_SECONDS)
        message = llm.ChatMessage(role="user", content=[text])
        if not await self._may_answer(self.chat_ctx.copy(), message):
            return None
        if await self._after_input(turn, message) is None:
            return None
        # The message the gates judged, under an id of its own: as with a reply
        # asked with the text, the gates' history keeps theirs and the
        # conversation another. Made before the gates, it goes before the check.
        written = message.model_copy(deep=True, update={"id": utils.shortuuid("item_")})
        self._note_reported(turn, written.id)
        self._in_background(self._goes_on_if_nothing_is_heard(turn))
        return self.session.generate_reply(user_input=written)

    def _meanwhile(self) -> str:
        if not self._meanwhile_due:
            return ""
        self._meanwhile_due = False
        return reply(next(self._meanwhiles), self._language)

    def _hold_on(self) -> str:
        if not self._hold_on_due:
            return ""
        self._hold_on_due = False
        return reply("hold_on", self._language)

    def _failed(self, error: Exception) -> bool:
        """Counts a step of the model that failed or was not over in time.
        True when it is tried once more; False when the model is given up on
        for the rest of the session, which then closes (``on_unavailable``)."""
        self._failures += 1
        failure = _answer_behind(error)
        cause = why_unanswerable(failure)
        # Its type and status only: a provider's message may quote the request.
        facts = {
            "error": type(failure).__name__,
            "status": failure.status_code if isinstance(failure, APIStatusError) else None,
            "failures": self._failures,
        }
        if cause is None and self._failures < MODEL_FAILURES_TO_END:
            logger.info("model step failed, trying it once more", extra=facts)
            return True
        self._given_up = True
        logger.warning("tutor model unavailable", extra={**facts, "cause": cause or "in_a_row"})
        if self.on_unavailable is not None:
            self.on_unavailable()
        return False

    async def board_answer(self, payload: str) -> str:
        """The student tapped «Listo» on a drawing that takes an answer
        (``board_answers``): the page's RPC, with the answer as the contract
        has it. It is read against the drawing up and the revision it went up
        with, scored in code, and joins the conversation as a check; then the
        tutor answers, as for the button that shows work. Returns the RPC's
        reply: refused (malformed, stale or closed) and nothing else happens,
        or taken, and whether the drawing still takes another answer."""
        opened = self._open_answer
        try:
            if opened is None:
                raise board_answers.Refused("stale")
            if len(payload) > board_answers.MOST_CHARS:
                raise board_answers.Refused("malformed")
            try:
                raw = json.loads(payload)
            except ValueError:
                raise board_answers.Refused("malformed") from None
            response = opened.read(raw)
            if not response.submitted:
                raise board_answers.Refused("malformed")
        except board_answers.Refused as refused:
            # The reason only: nothing of what was answered.
            logger.info("board answer refused", extra={"reason": refused.reason, "by": "rpc"})
            still = opened is not None and not opened.closed
            return board_answers.reply(accepted=False, open_=still, reason=refused.reason)
        new_turn()
        if self.on_heard is not None:
            self.on_heard()
        self._meanwhile_due = self._hold_on_due = True
        self._drew = False
        turn = self._starts_a_turn_with_no_words()
        await self._interrupt(wait=UNCUT_WAIT_SECONDS)
        # Made before the check, so it goes before it in the conversation.
        message = llm.ChatMessage(role="user", content=[board_answers.SENT[self._language]])
        opened.tell(response)
        if not await self._may_type(opened.typed(response)):
            return board_answers.reply(accepted=False, open_=not opened.closed)
        _, scored = await self._checked_on_the_board(turn, opened, response)
        self._note_reported(turn, message.id)
        self._in_background(self._reply_to_the_board(turn, message))
        return board_answers.reply(
            accepted=True, open_=not opened.closed, review=opened.review(response, scored)
        )

    async def _reply_to_the_board(self, turn: _Turn, message: llm.ChatMessage) -> None:
        # The board is read for the reply, which may draw the next exercise.
        await self._read_board(turn)
        await self._catches_up(turn)
        self._in_background(self._goes_on_if_nothing_is_heard(turn))
        self.session.generate_reply(user_input=message)

    async def _answered_on_the_board(self, turn: _Turn) -> list[llm.ChatItem]:
        """What the student has done on the drawing up, read with the board at
        a turn: «ya lo puse», said, needs no «Listo». Told once for each new
        state; a response that is not of this drawing is refused, and the page
        is told so it can send again."""
        opened, view = self._open_answer, turn.view
        if (
            opened is None
            or opened.closed
            or view is None
            or view.answer is None
            or not self._board
        ):
            return []
        try:
            response = opened.read(view.answer)
        except board_answers.Refused as refused:
            logger.info("board answer refused", extra={"reason": refused.reason, "by": "view"})
            await board.exchange(
                self._board, {"refused": {"revision": opened.revision, "reason": refused.reason}}
            )
            return []
        if not opened.tell(response) or not await self._may_type(opened.typed(response)):
            return []
        checked, _ = await self._checked_on_the_board(turn, opened, response)
        return checked

    async def _may_type(self, text: str) -> bool:
        """Whether free text the student typed in an answer on the board may
        be read: it passes the input gates as anything typed does, and one
        they stop is answered with their fixed line. True with no text."""
        if not text:
            return True
        message = llm.ChatMessage(role="user", content=[text[:MAX_TYPED_CHARS]])
        return await self._may_answer(self.chat_ctx.copy(), message)

    async def _checked_on_the_board(
        self, turn: _Turn, opened: board_answers.Open, response: board_answers.Response
    ) -> tuple[list[llm.ChatItem], board_answers.Scored]:
        """Judges a response in code and puts the verdict in the conversation
        as the model's own check (``_check_pair``), with the fact for the
        session's review. Right closes the drawing and marks the screen; wrong
        marks it softly, once the student sent it."""
        scored = await opened.judged(response, self._checker)
        if scored.right:
            opened.closed = True
        if scored.reported is not None:
            turn.reported = (*turn.reported, scored.reported)
        checked = _check_pair(
            f"on the board: {scored.placed}",
            board_answers.told(scored, submitted=response.submitted),
        )
        context = self.chat_ctx.copy()
        context.insert(checked)
        await self.update_chat_ctx(context)
        # Whether it was sent, never the answer or the verdict.
        logger.info("board answer checked", extra={"submitted": response.submitted})
        if scored.right:
            self._solved_in_the_exam(turn, "", whole=True)
            turn.to_tell = ""
            await self._found_right(turn, "board")
            await self._puts_up_the_next(turn)
        elif scored.right is False and response.submitted:
            # One still being placed is read with whatever the student says
            # next, which may be that they do not know: it is no answer given.
            await self._found_not_yet(turn, "board")
        return checked, scored

    async def show_work(self, photo: rtc.VideoFrame | None = None) -> bool:
        """The student pressed the button that shows their work: the tutor
        looks at what the camera sees now, or at ``photo``, one they chose on
        their screen, and answers at once. False when there is nothing to look
        at, and then nothing is said.

        While the engine takes a photo of the homework, the photo goes to
        the reader and never to the tutor's model, and the button is answered
        as soon as the reading has begun (``_look_at_the_homework``). A press
        while one is read is answered and changes nothing."""
        if (
            self._first_session
            or self._experiment is not None
            or (self._camera is None and photo is None)
        ):
            return False
        if self._reading is not None and not self._reading.is_set():
            return True
        frame = photo if photo is not None else await self._camera.fresh(FRESH_FRAME_SECONDS)
        if frame is None:
            return False
        # Every image the student shows goes through the gate first; one it
        # sets aside is answered with a fixed line and never seen by the model.
        seen = await self._gates.seen(frame)
        if not seen.allowed:
            await self._set_aside(seen)
            return True
        homework = self._homework_wanted()
        if homework is None:
            self._shown = frame
        new_turn()
        self._meanwhile_due = self._hold_on_due = True
        self._drew = False
        self._starts_a_turn_with_no_words()
        # The page is waiting for this answer: a long line that cannot be cut is
        # not waited for to its end, and the reply is said after it instead.
        await self._interrupt(wait=UNCUT_WAIT_SECONDS)
        if homework is not None:
            told = asyncio.Event()
            self._reading = told
            self._in_background(self._look_at_the_homework(frame, *homework, told))
            return True
        self.session.generate_reply(user_input=SHOWN_WORK[self._language])
        return True

    async def _set_aside(self, seen: Decision) -> None:
        """Says the fixed line for an image the gate set aside or could not
        check, once what is being said may be cut."""
        await self._interrupt(wait=UNCUT_WAIT_SECONDS)
        self.session.say(
            reply(seen.reply or "homework_unreachable", self._language),
            add_to_chat_ctx=False,
            allow_interruptions=False,
        )

    async def homework_sent(self, photo: rtc.VideoFrame) -> Decision:
        """The student sent a photo of the homework to be read into a sheet
        (``homework_states``): what the gate on what a student shows decides
        of it, as for the button that shows work. One it sets aside or cannot
        check gets the gate's fixed line and is never read; one it lets
        through is being read, and «Veamos.» says so. Neither line is waited
        for: the screen has its answer first."""
        seen = await self._gates.seen(photo)
        if seen.allowed:
            self._in_background(self._beside(self._say_kept("meanwhile_look", cut=True)))
        else:
            self._in_background(self._beside(self._set_aside(seen)))
        return seen

    def _homework_turn(self, sheet: dict[str, Any]) -> llm.ChatMessage:
        """A sheet of homework as the student's own turn. Its id is its
        reading's, the same each time its words are judged and in the
        conversation: the gates' own memory of what was said then holds a
        page once, not once for each time they read it."""
        return llm.ChatMessage(
            id=f"item_homework_{sheet['revision']}",
            role="user",
            content=[homework_sheet.turn_of(sheet, self._language)],
        )

    async def homework_copied(self, sheet: dict[str, Any]) -> Decision:
        """Whether a sheet copied from a photo of the homework may be shown to
        the student: what stopped it, or a decision that allows. Before any
        screen gets it, its words are judged twice. As the student's own, by
        the input gates, as if they had typed the page: stopped there, they
        hear the same fixed line (a caring one for a page that tells of
        harm), and the platform gets the same flag. Then as text on a screen,
        by the gate on what the tutor says (``present``)."""
        heard = await self._heard(self.chat_ctx.copy(), self._homework_turn(sheet))
        if not heard.allowed:
            return heard
        return await self._gates.spoken(homework_sheet.text_of(sheet))

    def homework_offered(self) -> None:
        """The screen has the sheet: the student is asked, with a fixed line,
        whether it was read right. They answer on the screen."""
        self._in_background(self._beside(self._say_kept("homework_read", cut=False)))

    async def homework_accepted(
        self, sheet: dict[str, Any], photo: rtc.VideoFrame | None
    ) -> Decision:
        """The student accepted a sheet read from a photo of their homework:
        it joins the conversation as a turn of their own
        (``homework_sheet.turn_of``) and the tutor answers it. Returns what
        the input gates decided; stopped, their fixed line was said, the
        model is not asked and nothing joins the conversation.

        The sheet is the one the tutor kept (``homework_states``), never text
        a screen sent, and it goes through the door a typed message goes
        through (``typed``), whatever it passed when it was read. The photo,
        which passed its gate then, goes to the model with it once, as with
        the button that shows work: a drawing on the page is not in the sheet.

        Its words are a page of exercises, not something said in a lesson, so
        what reads one turn of talk does not read it: it is no goodbye, no
        answer to the exercise open and no result of the student's. What the
        student says afterwards is checked as ever, with the page's exercises
        as their own (``_brought``, ``claims``)."""
        new_turn()
        if self.on_heard is not None:
            self.on_heard()
        self._meanwhile_due = self._hold_on_due = True
        self._drew = False
        turn = self._starts_a_turn()
        await self._interrupt(wait=UNCUT_WAIT_SECONDS)
        message = self._homework_turn(sheet)
        decision = await self._heard(self.chat_ctx.copy(), message)
        if not decision.allowed:
            return decision
        turn.passed = True
        self._homework[message.id] = homework_sheet.exercises_of(sheet)
        # The board is read for the reply, which may draw the first exercise.
        await self._read_board(turn)
        await self._catches_up(turn)
        if photo is not None:
            self._shown = photo
        self.session.generate_reply(user_input=message)
        return decision

    async def _say_kept(self, key: str, *, cut: bool) -> None:
        """Says a fixed line that stays in the conversation and may be cut,
        with ``cut`` in place of whatever the tutor was saying."""
        if cut:
            await self._interrupt(wait=UNCUT_WAIT_SECONDS)
        await self.session.say(
            reply(key, self._language), add_to_chat_ctx=True, allow_interruptions=True
        )

    async def _beside(self, saying: Coroutine[Any, Any, None]) -> None:
        """Says a fixed line about a photo of the homework beside what the
        screen is told, which does not wait for it. Never raises: a line that
        is not said changes nothing of what was decided."""
        try:
            await saying
        except Exception as error:
            logger.warning("homework line not said", extra={"error": type(error).__name__})

    def _homework_wanted(self) -> tuple[Reader, Engine] | None:
        """The reader and the engine, when the engine takes a photo of the
        homework and there is a reader for it."""
        if self._awaits != "homework_photo" or self._reader is None or self._engine is None:
            return None
        return self._reader, self._engine

    async def _look_at_the_homework(
        self, frame: rtc.VideoFrame, reader: Reader, engine: Engine, told: asyncio.Event
    ) -> None:
        """Reads a photo of the homework for the engine, which takes one.

        «Veamos.» is said at once, while the reader looks; nothing keeps the
        photo once it was read. The engine is then told what it showed, and
        ``told`` is set for what the student says next. Then its lines are
        said, or, when it could not be told, a fixed line that asks for the
        photo again. Nothing the reader's model wrote is said. Never raises."""
        try:
            looking = self.session.say(
                reply("meanwhile_look", self._language),
                add_to_chat_ctx=True,
                allow_interruptions=True,
            )
            reading = await reader.read(frame)
            del frame
            answer = await engine.homework(reading)
            if answer is not None:
                self._awaits = answer.awaits
                self._script_over = answer.over
                self._asked_by_the_engine(answer)
            told.set()
            await looking
            if answer is None:
                await self.session.say(
                    reply("homework_unreachable", self._language),
                    add_to_chat_ctx=True,
                    allow_interruptions=True,
                )
                return
            if answer.lines:
                await self._say(answer.lines)
            if answer.closed:
                self.session.shutdown()
        except Exception as error:
            # The type only: what was read is not logged.
            logger.warning("homework photo not answered", extra={"error": type(error).__name__})
        finally:
            told.set()

    async def _after_the_photo(self) -> None:
        """Waits, for a while at most, for a photo of the homework being read
        to reach the engine, so that what the student says now comes after it."""
        told = self._reading
        if told is None or told.is_set():
            return
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(HOMEWORK_WAIT_SECONDS):
                await told.wait()

    async def _interrupt(self, *, wait: float) -> None:
        """Stops what the tutor is saying, once it may be stopped (``cut_short``)."""
        await cut_short(self.session, wait=wait)

    def _frame_for(self, chat_ctx: llm.ChatContext) -> rtc.VideoFrame | None:
        """The image that goes with this turn, if any: what the student just
        showed with the button, or what the camera sees when their words say
        they are showing something. The button's frame is used once."""
        frame = self._peek_frame(chat_ctx)
        self._shown = None
        return frame

    def _peek_frame(self, chat_ctx: llm.ChatContext) -> rtc.VideoFrame | None:
        if self._shown is not None:
            return self._shown
        if self._camera is not None and shows_something(chat_ctx):
            return self._camera.latest()
        return None

    def _ask_early(self, turn_ctx: llm.ChatContext, new_message: llm.ChatMessage) -> None:
        """Asks the model for this turn's reply while the gates judge it, with
        the request LiveKit makes once they let it through: the turn's
        conversation with its message inserted and the instructions marked,
        as the tutor holds them, and the tutor's tools and prompt. Not with
        the session engine, which reads the turn first and may change the
        rules, and not for a turn that takes a camera frame: no image goes to
        the model before the gates let its turn through.

        Nor while an exercise is open. An answer to it is checked once the
        gates let the turn through (``_check_after_the_gates``), never
        before, and the reply is then asked with the check in it: a request
        made now could not hold it, and would be paid for and dropped. Whether
        one is open is the checker's own state; the turn's words are not read
        for it."""
        self._drop_early_reply()
        if not self._asks_early or self._engine is not None or self._given_up:
            return
        # A clear exit needs only the input gates and a fixed line.
        text = new_message.text_content or ""
        if self.on_goodbye is not None and (
            farewell.said_goodbye(text) or farewell.asks_to_leave(text)
        ):
            return
        if self._checker is not None and self._checker.exercise is not None:
            return
        if self.accept_extension is not None and requests_extension(new_message.text_content or ""):
            return
        chat_ctx = turn_ctx.copy()
        chat_ctx.insert(new_message)
        if self._peek_frame(chat_ctx) is not None:
            return
        mark_instructions_cache_boundary(chat_ctx)
        prompt = self._prompt()
        chat_ctx = with_instructions(chat_ctx, prompt.text)
        tools = llm.ToolContext(self.tools).flatten()
        settings = ModelSettings()
        times = HeldTimes()

        def stream() -> AsyncIterable[Any]:
            return timed(Agent.default.llm_node(self, chat_ctx, tools, settings), times)

        self._early = EarlyReply(
            stream,
            chat_ctx=chat_ctx,
            tool_ids=[tool.id for tool in tools],
            tool_choice=settings.tool_choice,
            prompt=prompt,
            tool_start=ToolStart(times),
            times=times,
        )

    def _drop_early_reply(self) -> None:
        if self._early is not None:
            self._early.drop()
            self._early = None
            self.early_replies["dropped"] += 1

    async def _may_answer(self, turn_ctx: llm.ChatContext, new_message: llm.ChatMessage) -> bool:
        """Judges what the person said or typed. When it must not reach the
        model, says the fixed reply for it and answers False."""
        return (await self._heard(turn_ctx, new_message)).allowed

    async def _heard(self, turn_ctx: llm.ChatContext, new_message: llm.ChatMessage) -> Decision:
        """What the input gates decide of what the person said, typed or
        showed in writing. When it must not reach the model, the fixed reply
        for it is said before the decision is returned."""
        # Read and reset before waiting, so a cancelled or safe turn starts the
        # sequence of reminders over.
        hazards, self._hazards_in_a_row = self._hazards_in_a_row, 0
        unsure_before, self._unsure_before = self._unsure_before, False
        took = self._took()
        started = time.monotonic()
        decision = await self._gates.heard(turn_ctx, new_message)
        took("gates_in", time.monotonic() - started)
        if decision.allowed:
            return decision
        # Before the fixed line is said, the model's request for this turn
        # stops: nothing it wrote goes on.
        early = self._early
        self._drop_early_reply()
        if early is not None:
            await early.closed(EARLY_REPLY_CLOSE_SECONDS)
        key = decision.reply or "unavailable"
        if key == "adult_help":
            key = ADULT_HELP_SEQUENCE[hazards]
            if self.on_hazard is not None:
                self.on_hazard(new_message.text_content or "")
        if key == "clarify":
            self._unsure_before = True
            if (
                unsure_before
                and self._first_session
                and await self._scripted(interview.PASS, unheard=True)
            ):
                # Asked to rephrase once already, a student who is only telling a
                # story has no other words for it: the meeting leaves its question
                # and goes on. Their words reach neither the engine nor a model.
                return decision
        speech = await self.session.say(
            reply(key, self._language), add_to_chat_ctx=key in ANSWERABLE, allow_interruptions=False
        )
        if decision.reply == "adult_help" and not speech.interrupted:
            # After the full reply, alternate the two shorter reminders.
            self._hazards_in_a_row = hazards + 1 if hazards + 1 < len(ADULT_HELP_SEQUENCE) else 1
        if key in CARING and not self._cared:
            self._cared = True
            await self.update_instructions(self._instructions_now())
        return decision

    @property
    def awaiting_final(self) -> bool:
        """Whether the current hold has yet to receive its first final words,
        or more speech followed them. No transcript is stored here."""
        return self._awaiting_final

    def hold_started(self) -> None:
        """The talk button went down: what was heard before is not this turn's,
        and neither is a reply asked for an earlier one, or its voice."""
        self._awaiting_final = True
        self._floor_taken = True
        self.board_interrupted()
        self._drop_early_reply()
        self._drop_voice()

    def hold_ended(self, *, heard: bool) -> bool:
        """The hold came to an end. With nothing heard no turn follows it, and
        the lines it stopped are said: whether there were any."""
        if heard:
            self._unheard = 0
            return False
        self._floor_taken = False
        unsaid, self._unsaid = self._unsaid, ()
        if unsaid:
            self._in_background(self._say(unsaid))
        return bool(unsaid)

    def not_heard(self) -> None:
        """A hold as long as a turn, in which no word was made out. LiveKit
        makes no turn of it, so a fixed line answers: until 2026-12-30 nothing
        did, and a student who had just spoken met silence. It stays out of the
        conversation: what the tutor asked before it is still what is asked."""
        self._unheard += 1
        self._in_background(
            self._say_not_heard("not_heard" if self._unheard == 1 else "not_heard_again")
        )

    async def _say_not_heard(self, key: str) -> None:
        # Which line only: there are no words of theirs to log.
        logger.info("nothing was made out of a hold", extra={"in_a_row": self._unheard})
        try:
            await self.session.say(
                reply(key, self._language), add_to_chat_ctx=False, allow_interruptions=True
            )
        except RuntimeError as error:
            # The session is closing: its goodbye is what they hear.
            logger.warning(
                "the line for a hold not heard was not said", extra={"error": type(error).__name__}
            )

    def _give_voice(self, text: str, whole: bool) -> None:
        """Gives the voice the beginning of what may be said next (``HeldVoice``),
        in place of whatever it was given before."""
        self._drop_voice()
        # Only a voice that streams can be given the beginning of a text and
        # the rest of it later.
        if self._voice is None or not self._voice.capabilities.streaming:
            return
        try:
            session = self.session
        except RuntimeError:
            return
        if not session.output.audio_enabled:
            return
        held = HeldVoice(
            self._voice, text, whole=whole, conn_options=session.conn_options.tts_conn_options
        )
        held.expiry = asyncio.get_running_loop().call_later(
            HELD_VOICE_SECONDS, self._expire_voice, held
        )
        self._held = held

    def _approve_voice(self, text: str) -> None:
        """``text`` may be said now: what the voice made of its beginning may be
        heard, if that is what it was given."""
        held = self._held
        if held is not None and held.fits(text):
            held.approved = True
        else:
            self._drop_voice()

    def _drop_voice(self) -> None:
        """Whatever the voice was given ahead is not going to be said."""
        held, self._held = self._held, None
        if held is not None:
            self.voiced_ahead["sentences_dropped"] += 1
            self._in_background(held.aclose())

    def _expire_voice(self, held: HeldVoice) -> None:
        if self._held is held:
            self._drop_voice()

    async def stt_node(
        self, audio: AsyncIterable[rtc.AudioFrame], model_settings: ModelSettings
    ) -> AsyncIterable[stt.SpeechEvent]:
        async for event in Agent.default.stt_node(self, self._listened(audio), model_settings):
            words = bool(event.alternatives and event.alternatives[0].text.strip())
            if event.type == stt.SpeechEventType.START_OF_SPEECH or (
                event.type == stt.SpeechEventType.INTERIM_TRANSCRIPT and words
            ):
                self._awaiting_final = True
            final = event.type == stt.SpeechEventType.FINAL_TRANSCRIPT
            if final and words:
                self._awaiting_final = False
            if final and event.alternatives and self._timing is not None:
                self._timing.heard(event.alternatives[0].confidence)
                if words:
                    self._timing.final_heard()
            yield event

    async def _listened(
        self, audio: AsyncIterable[rtc.AudioFrame]
    ) -> AsyncIterable[rtc.AudioFrame]:
        """The student's audio on its way to speech to text. A copy of its last
        seconds is kept in memory only while a drill is open, for its measure."""
        async for frame in audio:
            if self._drill is not None and self._drill.open:
                samples = np.frombuffer(frame.data, dtype=np.int16)[:: frame.num_channels]
                self._drill.hear(samples.copy(), frame.sample_rate)
            yield frame

    def _took(self) -> Took:
        """Where the stages measured from now on are reported: the staged
        turn open now, whatever turn is open when each one ends."""
        timing = self._timing
        if timing is None:
            return lambda stage, seconds: None
        turn = timing.turn
        return lambda stage, seconds: timing.took(stage, seconds, turn)

    async def tts_node(
        self, text: AsyncIterable[str], model_settings: ModelSettings
    ) -> AsyncIterable[rtc.AudioFrame]:
        """The voice of what is said: made ahead when it could be, by the voice
        otherwise.

        LiveKit hands this node text only once it may be said: a reply after
        ``checked`` released it, a fixed line or a line of the script. Read
        far enough to tell, text that begins with what the voice made ahead
        and was approved for (``HeldVoice``) is said with it, and so is a line
        said while a tool works that was made when the session began.
        """
        took = self._took()
        chunks = aiter(text)
        start, ended, sent_at = "", True, 0.0
        async for chunk in chunks:
            sent_at = sent_at or time.monotonic()
            start += chunk
            if not self._may_be_voiced_ahead(start):
                ended = False
                break
        held = self._held
        line = self._lines_voiced.get(start.strip()) if ended else None
        frames: AsyncIterable[rtc.AudioFrame]
        if held is not None and held.approved and held.fits(start) and (ended or not held.whole):
            self._held = None
            self.voiced_ahead["sentences_said"] += 1
            frames = held.frames(_then(start.lstrip()[len(held.given) :], chunks))
        elif line is not None:
            self.voiced_ahead["lines_said"] += 1
            held, frames = None, _replayed(line)
        else:
            held, frames = None, Agent.default.tts_node(self, _then(start, chunks), model_settings)
        first = True
        async with contextlib.aclosing(frames):  # type: ignore[type-var]
            async for frame in mascot_voice.spoken(frames, self._voice_pitch):
                if first:
                    first = False
                    self._voiced_at = time.monotonic()
                    if held is not None and held.first_audio is not None:
                        # The voice's own time, from the moment it got the text.
                        took("tts_ttfb", held.first_audio)
                    elif held is None and line is None and sent_at:
                        took("tts_ttfb", time.monotonic() - sent_at)
                yield frame

    def _may_be_voiced_ahead(self, start: str) -> bool:
        """Whether more of a text that begins with ``start`` could still make it
        one the voice made ahead (a whole one has to end where it ends)."""
        text = start.lstrip()
        held = self._held
        if held is not None and held.approved:
            if held.whole and held.given.rstrip().startswith(text.rstrip()):
                return True
            if not held.whole and len(text) < len(held.given) and held.given.startswith(text):
                return True
        return any(line.startswith(text.rstrip()) for line in self._lines_voiced)

    async def llm_node(
        self, chat_ctx: llm.ChatContext, tools: list[llm.Tool], model_settings: ModelSettings
    ) -> AsyncIterable[llm.ChatChunk | str]:
        """One step of the model, as it reaches the voice (``_said``).

        A step that fails, or is not over in time (``FIRST_STEP_SECONDS``), is asked
        once more after a fixed line, so the student is not left in silence.
        One that fails again, or in a way no retry changes, gives the model up
        for the session, which closes with a fixed line (``_failed``). Nothing
        of a failed step was said but a fixed line: ``checked`` holds a step
        whole until it is over, and the tutor always has tools.
        """
        took = self._took()
        prompt = self._prompt()
        # A new step: what the voice was given for an earlier one is not said now.
        self._drop_voice()
        turn = self._turn_answered()
        if self._first_session:
            if turn is not self._turn or turn.aside is None or not turn.passed or turn.end_asked:
                return
            chat_ctx = interview.context(prompt.text, turn.words)
            if turn.aside is interview.Stage.FOLLOWUP:
                chat_ctx = interview.context(
                    prompt.text, f"Aule: {turn.asked}\nStudent: {turn.words}"
                )
                REQUEST.set(prompt)
                started = time.monotonic()
                words = ""
                # How the model's question went, for the logs: never its words.
                outcome = "model"
                try:
                    async with asyncio.timeout(RAPPORT_RESPONSE_SECONDS):
                        stream = Agent.default.llm_node(self, chat_ctx, [], model_settings)
                        async with contextlib.aclosing(aiter(stream)) as chunks:
                            async for chunk in chunks:
                                words += _text_of(chunk)
                                if len(words) > 280:
                                    words = ""
                                    break
                        words = self._for_anybody(words)
                        if words and not (await self._gates.spoken(words)).allowed:
                            words = ""
                            outcome = "gated"
                except TimeoutError:
                    words = ""
                    outcome = "late"
                except Exception:
                    # A missed deadline or gate outage leaves a reviewed question.
                    words = ""
                    outcome = "failed"
                question = interview.followup(
                    words, turn.fallback, turn.words, [*self._followups, turn.asked]
                )
                if outcome == "model" and question == turn.fallback:
                    outcome = "unusable"
                if turn is self._turn and not turn.end_asked:
                    if question != turn.fallback:
                        self._followups.append(question)
                    self._owes(turn, question)
                    yield question
                self._model_done_at = time.monotonic()
                logger.info(
                    "rapport follow-up",
                    extra={"seconds": round(self._model_done_at - started, 1), "outcome": outcome},
                )
                return
        elif turn.guidance is not None:
            if turn is not self._turn or not turn.passed or self._engine is None:
                return
            chat_ctx = turn.guidance.context(prompt.text, turn.words)
            tools = []
        if turn.exam_reply:
            words, turn.exam_reply = turn.exam_reply, ""

            async def as_written() -> AsyncIterable[str]:
                yield words

            if turn is self._turn:
                async for chunk in self._said(as_written(), [], took, ours=True):
                    if turn is self._turn:
                        yield chunk
            return
        unclear_amount = turn.check is not None and turn.check.kind == "unclear_amount"
        if unclear_amount or turn.homework_proposal or turn.board_reply:

            async def reference() -> AsyncIterable[str]:
                if unclear_amount:
                    yield "¿Puedes repetir el monto en soles y céntimos?"
                elif turn.homework_proposal:
                    yield turn.homework_reply or await self._homework_feedback(
                        turn.homework_proposal
                    )
                else:
                    yield turn.board_reply

            if turn is self._turn and not turn.board_interrupted:
                async for chunk in self._said(reference(), [], took):
                    if turn is self._turn and not turn.board_interrupted:
                        yield chunk
            return
        if turn.request_display:
            # Only the first step chooses the drawing tool. The next step can speak.
            turn.request_display = False
            if turn is self._turn and not turn.board_interrupted and not turn.board_used:
                if any(tool.id == "show" for tool in tools) and (
                    model_settings is None or model_settings.tool_choice in (NOT_GIVEN, "auto")
                ):
                    logger.info(
                        "asked drawing selected"
                        if depiction.replaces(turn.wanted, self._up(turn)[0])
                        else "requested board selected",
                        extra={"turn": TURN.get()},
                    )
                    model_settings = ModelSettings(
                        tool_choice={"type": "function", "function": {"name": "show"}}
                    )
        # Read by the model's client as the request is laid out (``providers``),
        # with the instructions as they are now.
        REQUEST.set(prompt)
        chat_ctx = with_instructions(chat_ctx, prompt.text)
        early, self._early = self._early, None
        if early is not None and (
            self._given_up
            or not early.matches(
                chat_ctx, tools, model_settings, prompt, self._peek_frame(chat_ctx)
            )
        ):
            early.drop()
            self.early_replies["dropped"] += 1
            early = None
        if self._given_up:
            # The session is closing: the model is not asked again.
            return
        # A shown frame passed the gate in show_work. The camera's own frame,
        # taken because the student's words show something, passes it here; one
        # it sets aside is left out, and the model answers the words alone. No
        # reference to either is kept for this: nothing holds a photo once read.
        shown = self._shown is not None
        frame = None if early is not None or turn.guidance else self._frame_for(chat_ctx)
        if frame is not None and not shown and not (await self._gates.seen(frame)).allowed:
            frame = None
        if frame is not None:
            # The message that takes it (``with_frame``).
            theirs = [
                one.id for one in chat_ctx.items if one.type == "message" and one.role == "user"
            ]
            self._pictured.update(theirs[-1:])
        # In free talk what a reply says is held to the session (``backing``).
        # An experiment's script may close, and has no board to point to.
        state = None
        if self._engine is None and self._experiment is None and turn is self._turn:
            draws = (
                any(tool.id == "show" for tool in tools)
                and (model_settings is None or model_settings.tool_choice in (NOT_GIVEN, "auto"))
                and not self._drawn_already(turn)
                and not turn.board_interrupted
                # Made to call it again, the model would only draw what was refused.
                and not turn.table_refused
            )
            showing, drawn = self._up(turn)
            said_over_it = self._said_over_it(chat_ctx)
            state = backing.State(
                showing=showing,
                drawn=drawn,
                # A turn that asks to see something is about the board, though
                # it opens with «Mira,»: unless a picture went to the model.
                screen=(
                    self._show is not None
                    and frame is None
                    and not shown
                    and (turn.wanted is not None or not shows_something(chat_ctx))
                ),
                photo=shown or frame is not None,
                closing=self._closing(chat_ctx),
                tools=frozenset({"show"} if draws else ()),
                language=self._language,
                pictures=bool(turn.view and turn.view.counter_icons),
                wanted=turn.wanted,
                before=_last_exchange(chat_ctx),
                as_drawn=bars.as_drawn(said_over_it, drawn, self._language),
                over=tuple(said_over_it),
                drew=self._drew,
                cleared=turn.cleared,
                slips=self._slips_at_hand(turn, chat_ctx),
                misread=turn.misread,
                words=self._words_answered(chat_ctx),
                page=self._of_their_page(chat_ctx),
                table_refused=turn.table_refused,
            )
        try:
            while True:
                if early is not None:
                    # The gates let the turn through and this is the request the
                    # early reply made: what the model wrote so far, then the
                    # rest, and the stages it timed.
                    early.request.used = True
                    early.times.tell(took)
                    self.early_replies["used"] += 1
                    stream, tool_start = early.chunks(), early.tool_start
                else:
                    # Read by the model's client as the model's events come in.
                    tool_start = ToolStart(took)
                    TOOL_STARTED.set(tool_start)
                    DECLINED.set(tool_start.decline)
                    stream = timed(
                        Agent.default.llm_node(
                            self, with_frame(chat_ctx, frame), tools, model_settings
                        ),
                        took,
                    )
                # Less for the first try, while the line said before the next is due.
                seconds = FIRST_STEP_SECONDS if self._hold_on_due else STEP_SECONDS
                said = self._said(
                    _in_time(stream, seconds), tools, took, tool_start, state=state, short=True
                )
                failure: Exception | None = None
                try:
                    async with contextlib.aclosing(said):  # type: ignore[type-var]
                        async for chunk in said:
                            yield chunk
                except AskAgain as asked:
                    # Nothing of the reply was said: the step is asked again,
                    # with why among this request's notes, once a turn.
                    if early is not None:
                        early.drop()
                        early = None
                    prompt = self._prompt(asked.note)
                    REQUEST.set(prompt)
                    chat_ctx = with_instructions(chat_ctx, prompt.text)
                    if asked.tool is not None:
                        model_settings = ModelSettings(
                            tool_choice={"type": "function", "function": {"name": asked.tool}}
                        )
                    continue
                except Exception as error:
                    failure = error
                if failure is None:
                    self._failures = 0
                    return
                if early is not None:
                    # Asked again, the request is a new one.
                    early.drop()
                    early = None
                if turn.guidance:
                    # The fixed activity can continue even with no language model.
                    if turn is self._turn:
                        if turn.guidance.kind == "practice_clue":
                            yield turn.guidance.focus.splitlines()[-1]
                        elif turn.guidance.kind == "practice_listen":
                            yield reply("practice_listen", self._language)
                        else:
                            yield reply("practice_locate", self._language)
                    return
                if not self._failed(failure):
                    return
                if line := self._hold_on():
                    # On its own, so the voice says it while the step is asked again.
                    yield line
                    yield FlushSentinel()
        finally:
            if early is not None:
                # Interrupted while it still ran: the request stops.
                early.drop()

    def _asked_by_the_engine(self, reply: Reply) -> None:
        """Keeps the question the engine's answer leaves open. An answer that
        hands the turn to the model with no question of its own leaves the one
        before it open: the student asked something, and the step is still to
        do. Any other answer with no question closes it. One that closes the
        session is the last thing said in it."""
        if reply.closed and self.on_closing is not None:
            self.on_closing()
        asked = next(
            (q for line in reversed(reply.lines) if (q := asking.question(line.say))), None
        )
        if asked is not None or reply.converse is None:
            self._open_question = asked

    def _unclosed(self, written: str, *, short: bool = False) -> str:
        """What is said of a reply the model wrote in a session the engine
        runs: all but the sentences that close the session (``closing``) and,
        while a question of the engine's is open, the model's own questions
        (``asking``), with the engine's question after it. With ``short``,
        what is left of the model's own words is said short (``_short``);
        the engine's question and its lines are said as the engine wrote them.

        Only the engine ends such a session, and its goodbye is its own lines;
        only the engine asks, and its question is what the student answers
        next. The model is asked while the session goes on, to answer what the
        student said. In place of a reply that was nothing but a goodbye or a
        question of its own, the engine's question is said again, or its
        latest line: the student hears where the session is, and no new words
        are made for it. Before the engine has said anything, nothing."""
        said = standing.alone(written, closing.without(written))
        if said != written:
            # Counts only: what was left out is never logged.
            logger.info(
                "closing sentences left out of a reply",
                extra={"chars": len(written) - len(said), "all": not said},
            )
        asked = self._open_question
        if guidance := self._turn_answered().guidance:
            # A new problem would send its answer to the wrong checker.
            if guidance.kind == "practice_listen":
                return asking.without(said) or reply("practice_listen", self._language)
            if guidance.kind == "practice_example":
                asked = reply("practice_try", self._language)
            else:
                task, clue = guidance.focus.splitlines()
                if not asking.without(said):
                    return clue
                asked = asking.question(task) or task
        if asked is None:
            return (self._short(said) if short else said) or (written and self._script_line) or ""
        answered = asking.without(said)
        if answered != said:
            logger.info(
                "questions of its own left out of a reply",
                extra={"chars": len(said) - len(answered), "all": not answered},
            )
        if not answered:
            return asked
        if short:
            answered = self._short(answered)
        return answered if answered.endswith(asked) else f"{answered} {asked}"

    def _for_anybody(self, written: str, then: Callable[[str], str] | None = None) -> str:
        """The model's own words with no guess of the student's gender (``anybody``),
        before anything else reads them (``then``). Nobody told it, and it guessed."""
        said = written
        if self._language == "es":
            said = anybody.suits(written, self._their_forms)
        if said != written:
            # That it happened, and no more: what was said is never logged.
            logger.info("a guess of the student's gender left out of a reply")
        return then(said) if then is not None else said

    def _short(self, said: str) -> str:
        """What is said of the model's own words when they are a long reply
        (``brief``): its last request and what leads to it, and always how it
        begins when that answers what they told of their day, or in a session
        over their exam, where it says whether they were right. In any other,
        the sentence that says so is kept (``claims.tells``). Never given a
        fixed line, a line of the engine's or what a tool says."""
        turn = self._turn_answered()
        short = brief.short(
            said,
            opening=turn.tells_their_day or turn.review is not None,
            tells=lambda one: claims.tells(one, turn.to_tell or "", self._language),
            requests=self._engine is None or self._script_over,
        )
        turn.wrote = said
        if short != said:
            # Counts only: what was left out is never logged.
            logger.info("a long reply said short", extra={"chars": len(said) - len(short)})
        return short

    def _stands_by_the_check(self, written: str, *, whole: bool = True) -> str:
        """What is said of a reply to a turn whose results code verified as
        right: the reply, unless it refuses them ("todavía no", "vuelve a
        sumar 1440 más 252"), and then a fixed line that says the result back
        (``claims.contradicts`` says what counts as a refusal). Such a
        refusal reaches neither the child nor the conversation the platform's
        review reads.

        So it is with a number that only the refusal itself proves right, by
        asking for the operation it is the result of. From then on it is
        verified like any other, and the screen marks it. Never while an
        exercise is open: the platform alone judges its answer. Nor from a
        reply that is not ``whole``, with sentences left out of it."""
        turn = self._turn_answered()
        verified = turn.verified
        if not whole or self._checker is None or self._checker.exercise is not None:
            verified = replace(verified, offered="")
        try:
            refused = claims.contradicts(written, verified, self._language)
            if not refused:
                return written
            line = claims.confirmation(refused, self._language)
        except Exception as error:
            # A reply is never lost to this: it is said as the model wrote it.
            logger.warning("reply not held to its check", extra={"error": type(error).__name__})
            return written
        proved = refused != verified.awaited
        if proved:
            turn.verified = claims.Checked(refused, whole=True, direct=True, awaited=refused)
            self._in_background(self._found_right(turn, "own_work"))
        # That it happened only: never what the model wrote.
        logger.warning(
            "a reply refused a verified answer and was replaced", extra={"proved": proved}
        )
        return line

    def _closing(self, chat_ctx: llm.ChatContext) -> bool:
        """Whether the tutor may sum up the day and say goodbye now: the clock
        said the end is near. A student who says goodbye or asks to stop is
        answered by ``end_session`` and its fixed farewell, which close the
        session; a goodbye of the model's own would leave it open."""
        return any(
            item.type == "message"
            and item.role == "assistant"
            and (item.text_content or "").strip() in self._end_near
            for item in chat_ctx.items
        )

    def _backed(self, turn: _Turn, state: backing.State, written: str) -> str:
        """What is said of a reply in free talk: what the session backs of it
        (``backing``), said short when it is long (``_short``). Raises
        ``AskAgain`` for a reply to ask again, once a turn; one that was
        nothing but unbacked sentences gives way to the line that takes the
        work back up, after a drawing to the line that points to it, or, when it
        only granted a bar they misread, to the one that looks at that bar.

        What code verified of the turn still stands (``_stands_by_the_check``),
        and is read in all the session backs, before any of it is left out:
        the refusal may be in a sentence that would not be said. The fixed
        line said in its place is said whole. A number that only the reply can
        prove is read before that, in all the model wrote: what the session
        does not back may be the very numbers that prove it, or the words that
        take it."""
        # A reply that was not said, as one the gate refused, moves nothing.
        turn.wrote = turn.then = ""
        leaving = turn.leaving or turn.may_stop
        if farewell.keeps_them(written, leaving=leaving) and (
            asks := self._asks_to_stop_instead(turn)
        ):
            # That it happened only: never what the reply said.
            logger.warning("a reply kept a student who wants to leave")
            return asks
        if turn.verified.offered:
            stood = self._stands_by_the_check(written)
            if stood is not written:
                return self._with_what_comes_next(turn, stood)
        if turn.review is not None:
            question = turn.review.on_its_card(written, self._language, state.drawn)
            state = replace(state, question=question)
        offered, written = written, self._without_offers(turn, written)
        if offered.strip() and not written and not self._drew:
            # All it did was offer to stop: the line goes on in its place.
            turn.goes_on = turn.goes_on or turn.answers_it
            goes_on = self._with_what_comes_next(turn, self._says_it_is_right(turn, ""))
            return goes_on or self._back_to_work(turn)
        rest = closing.without(written)
        if rest != written and next_step.leaves_nothing(rest, turn.heard, self._language):
            if line := self._out_of_the_question(turn):
                return line
        if (chart := self._chart_asked(turn, written)) is not None:
            # It goes back up with this reply (``_goes_back_to_the_chart``).
            state = replace(
                state,
                showing=str(chart.drawn["kind"]),
                drawn=chart.drawn,
                as_drawn=bars.as_drawn(state.over, chart.drawn, self._language),
            )
        said = backing.resolve(written, state, asked_again=turn.asked_again)
        if isinstance(said, backing.Again):
            turn.asked_again = True
            # The claim only: never what the reply said.
            logger.info("a reply was asked again", extra={"claim": said.claim})
            another = said.claim == "close" and self._owes_another(turn)
            raise AskAgain(ANOTHER_ONE if another else said.note, tool=said.tool)
        if said is not written and "?" not in said:
            # «Ahora te toca una tabla» is left, which asks for nothing.
            said = self._asks_for_the_cell(written, state) or said
        if said is not written:
            # Counts only: what was left out is never logged.
            logger.info(
                "unbacked sentences left out of a reply",
                extra={"chars": len(written) - len(said), "all": not said},
            )
        if said and (instead := self._written_instead(turn, said)):
            told = self._says_it_is_right(turn, instead, ours=True)
            return instead if told == instead else self._with_what_comes_next(turn, told)
        if said and turn.review is not None and turn.review.done:
            if turn.review.goes_to_one_left(said, self._language):
                return self._goes_with_what_they_want(turn)
        # What the model asks after drawing something else is about that.
        if said and turn.review is not None and not self._drew:
            review = turn.review.confirmed_by(said, self._language)
            if review.goes_over(said, self._language):
                self._moves_the_review(turn, review)
                again = not turn.asked_again
                # That it happened only: never what the reply said.
                logger.info("a reply went over an answered question", extra={"again": again})
                if not again:
                    return SETTLED[self._language]
                turn.asked_again = True
                raise AskAgain(review.go_on)
            if not turn.asked_again and (held := self._skips_ahead(turn, said)):
                turn.asked_again = True
                raise AskAgain(held)
            if turn.asked_again and turn.review.goes_to_one_left(said, self._language):
                # The question at hand goes on in its place.
                return self._says_it_is_right(turn, self._back_to_work(turn))
        # What the exam has to say of the reply comes first.
        said = self._what_stands(turn, offered, said)
        if not said and leaving and (asks := self._asks_to_stop_instead(turn)):
            return asks
        if not said and backing.only_grants(written, state):
            # The chart they misread is still up: the talk stays on that bar.
            return reply("look_at_that_bar", self._language)
        if not said:
            # After a drawing, the line that points to it, as for an empty step.
            return (
                reply("look_at_screen", self._language) if self._drew else self._back_to_work(turn)
            )
        stood = self._stands_by_the_check(said, whole=False)
        if stood is not said:
            turn.to_tell, turn.said_right = None, True
            return self._with_what_comes_next(turn, stood)
        theirs = without_our_notes(said, self._language, words=state.words, before=state.before)
        if theirs is not said:
            theirs = standing.alone(said, theirs)
            again = not theirs and not turn.asked_again
            # Counts only: what was left out is never logged.
            logger.info(
                "notes of its own left out of a reply",
                extra={"chars": len(said) - len(theirs), "again": again},
            )
            if again:
                turn.asked_again = True
                raise AskAgain(SAY_IT_TO_THEM)
            if not theirs:
                line = (
                    reply("look_at_screen", self._language)
                    if self._drew
                    else self._back_to_work(turn)
                )
                return self._says_it_is_right(turn, line)
            said = theirs
        if not (said := self._without_what_it_said(turn, said)):
            if self._drew:
                return self._says_it_is_right(turn, reply("look_at_screen", self._language))
            line = self._goes_on_anew(turn) or self._back_to_work(turn)
            return self._says_it_is_right(turn, line)
        said = self._says_it_is_right(turn, self._short(without_our_checks(said)))
        return self._with_what_comes_next(turn, said)

    def _owes_another(self, turn: _Turn) -> bool:
        """Whether they have just said yes to one more exercise (``next_step.takes_another``),
        or asked for it, with nothing else due: no question of the exam, nor a drill."""
        return not (
            turn.leaving
            or turn.may_stop
            or self._first_session
            or (self._drill is not None and self._drill.open)
            or (turn.review is not None and turn.review.still_due)
            or self._closing(self.chat_ctx)
        ) and next_step.takes_another(turn.heard, self._last_line())

    def _what_stands(self, turn: _Turn, written: str, said: str) -> str:
        """What is left of a reply once sentences were taken out of it, when it stands by
        itself (``standing``): one that points at what went is asked again once, and then
        gives way to the line that goes on. So is one that asks what to work on of who has
        just said yes to one more exercise, which is what they get."""
        alone, another = standing.alone(written, said), self._owes_another(turn)
        hangs = alone != said
        if (another or hangs) and not (turn.leaving or turn.may_stop or self._left_one(turn)):
            turn.goes_on = True
        asks = another and next_step.asks_what_to_do(said)
        again = (hangs or asks) and not turn.asked_again
        if hangs or again:
            # That it happened only: never what the reply said.
            logger.info("what was left of a reply does not go on", extra={"again": again})
        if again:
            turn.asked_again = True
            raise AskAgain(ANOTHER_ONE if another else SAY_IT_WHOLE)
        return alone

    def _goes_with_what_they_want(self, turn: _Turn) -> str:
        """What is said in place of a reply that goes back to a question they left, or offers
        to, with nothing of the exam still to come: it is asked again, unless the reply
        before it in this turn was, for whatever it was."""
        again = not turn.asked_again
        # That it happened only: never the question nor what was said.
        logger.info("a reply went back to a question they left", extra={"again": again})
        if again:
            turn.asked_again = True
            raise AskAgain(NOT_THAT_ONE)
        if self._drew:
            return reply("look_at_screen", self._language)
        return self._takes_up_what_they_want(turn)

    def _takes_up_what_they_want(self, turn: _Turn) -> str:
        """The fixed line for who left a question, with nothing of the exam still to come:
        never that question, nor what was said just before. Once they are at what they want,
        the one that goes on with it."""
        at, last = self._at_what_they_want(turn), self._last_line()
        ways = next_step.LINES[self._language][at]
        turn.then = next(way for way in ways if not last.endswith(way))
        return f"{self._due_of_the_exam(turn)} {turn.then}".strip()

    def _at_what_they_want(self, turn: _Turn) -> next_step.At:
        """Where they are in what they said they want to do: not in it yet ("theirs") until
        the tutor has asked them something of it."""
        if turn.review is None or not turn.review.practicing:
            return "theirs"
        if turn.answered_right:
            return "over"
        exercise = self._checker.exercise if self._checker is not None else None
        still = exercise is not None and not self._asked_something_else(exercise)
        return "open" if still else "unsure"

    def _brings(self, turn: _Turn) -> str:
        """What the reply to who is stuck at the exam's question, and wants to stay with it,
        has to bring (``Review.brings``): with no board, no drawing."""
        brings = turn.review.brings if turn.review is not None else ""
        if brings == "drawing" and (self._show is None or turn.board_help != "explain"):
            return "step"
        return brings

    def _without_what_it_said(self, turn: _Turn, said: str) -> str:
        """The reply without the sentences that the tutor said in its last one
        (``said_again``), unless they ask to hear it again or whether they are right, or told
        of something else: what is taken up again after that is no repetition. With
        nothing else in it the reply is asked again once, and so is one to who is stuck at
        the exam's question (``Review.needs_news``) with nothing that they have not heard,
        whatever it asks. "" when nothing is left of it, or nothing new for who is stuck."""
        drilling, last = self._drill is not None and self._drill.open, self._last_line()
        if drilling or self._drew or turn.asks_if_right or turn.tells_their_day:
            return said
        if said_again.asks_to_hear_it(turn.heard, last) or next_step.not_now(
            turn.heard, self._language
        ):
            return said
        before = (last, turn.left_out_before)
        kept = said_again.without(said, before, self._language)
        stuck = turn.review is not None and turn.review.needs_news
        if stuck:
            lines = (item for item in self.chat_ctx.items if item.type == "message")
            told = (item.text_content or "" for item in lines if item.role == "assistant")
            nothing = not said_again.is_new(kept, (*told, *before), self._language)
        else:
            nothing = kept != said and said_again.only_repeats(kept, before)
        if kept == said and not nothing:
            return said
        alone = standing.alone(said, kept)
        if alone != kept:
            # What is left points at what they have heard already: it is not said either.
            if not (turn.leaving or turn.may_stop or self._left_one(turn)):
                turn.goes_on = True
            kept, nothing = alone, True
        turn.left_out, again = said, nothing and not turn.asked_again
        # Counts only: what was left out is never logged.
        logger.info(
            "what was just said was left out of a reply",
            extra={"chars": len(said) - len(kept), "again": again},
        )
        if again:
            turn.asked_again = True
            raise AskAgain(SAY_IT_ANEW)
        return "" if stuck and nothing else kept

    def _without_offers(self, turn: _Turn, written: str) -> str:
        """The reply without the model's own offers to stop, once the student said no
        to one or asked for more (``_reads_staying``). Said as written when they
        speak of leaving or say they are tired, and near the end of the time. Until
        the review is over, never with a sentence that says it is."""
        review = turn.review and turn.review.confirmed_by(written, self._language)
        if not self._closing(self.chat_ctx) and (review is None or review.still_due):
            kept = closing.without_the_review_over(written)
            if kept != written:
                # That it happened only: never what the reply said.
                logger.info("a review said to be over was left out", extra={"all": not kept})
            written = kept
        if self._ends_with_a_choice(turn):
            # A goodbye gives way to the choice, and the reply is not asked again for it.
            written = closing.without(written)
        if (
            not self._stays
            or turn.leaving
            or turn.may_stop
            or says_tired(turn.heard)
            or self._closing(self.chat_ctx)
        ):
            return written
        said = farewell.without_offers(written)
        if said != written:
            # That it happened only: never what the reply said.
            logger.info("an offer to stop was left out of a reply", extra={"all": not said})
        return said

    def _with_what_comes_next(self, turn: _Turn, said: str) -> str:
        """The reply, with one short line of ours after it when it leaves the
        student nothing to do (``next_step``): the model is not asked again."""
        where = self._where_it_is(turn, said)
        if where is None:
            return said
        if self._ends_with_a_choice(turn):
            if not next_step.leaves_nothing(said, turn.heard, self._language):
                return said
            return f"{said.rstrip()} {self._way_out(turn)}".strip()
        at, number = where
        line = next_step.line(
            said,
            turn.heard,
            at,
            self._language,
            before=self._last_line(),
            number=number,
            solved=turn.said_right,
        )
        if line and turn.review is not None and turn.review.stayed:
            line = self._goes_on_anew(turn) or line
        if not line:
            return said
        turn.then = line
        # Where the session is only: never what was said.
        logger.info("a reply with nothing to do was followed by a line", extra={"at": at})
        return f"{said.rstrip()} {line}".strip()

    def _where_it_is(self, turn: _Turn, said: str) -> tuple[next_step.At, int] | None:
        """Where the session is, for the line after ``said``, a reply that asks nothing,
        with the number of the exam's question that comes next. None where no
        such line is said: they are leaving or the end is near, a fixed line
        about something else came before, there are answers to tap, or the turn
        is about their day, the board or a script of its own."""
        after_a_line = self._after_a_fixed_line() and not self._asked_whether_to_stop()
        if (
            not turn.heard
            or turn.leaving
            or turn.may_stop
            or turn.after_a_stop
            or after_a_line
            or turn.tells_their_day
            or turn.to_show
            or turn.guidance is not None
            or self._asked is not None
            or self._first_session
            or (self._drill is not None and self._drill.open)
            or self._closing(self.chat_ctx)
        ):
            return None
        review = turn.review if turn.review is not None and not turn.review.closed else None
        if review is not None and not review.done:
            return review.comes_next(said, self._language)
        if self._checker is not None and (exercise := self._checker.exercise) is not None:
            still = not (turn.answered_right or self._asked_something_else(exercise))
            return ("open" if still else "unsure"), 0
        return ("over" if review is not None or turn.answered_right else "unsure"), 0

    def _says_it_is_right(self, turn: _Turn, said: str, *, ours: bool = False) -> str:
        """The reply to a turn whose answer code found right, which has to say
        so (``claims.takes``): one that goes on without it left the student
        not knowing. Nor may it say that they almost have it beside that it is
        right (``claims.almost``). Asked again once, as a reply that goes over an
        answered question of the exam is (``_backed``), and then with the same
        fixed lines: before what it says, or in place of one that refuses the
        answer. Before one that only praises how they did it, or that is ``ours``, they go
        at once. So they do before one to the right answer of the exam's own question, which
        has its own rule for the rest (``review``), unless an end was refused in the turn."""
        its_own = self._is_of_the_exam(turn) and not turn.told_first
        right = turn.to_tell
        if its_own:
            solved = turn.review is not None and not turn.said_right
            right = turn.review.just_right if solved else None
        if right is None:
            return said
        refuses = not ours and claims.refuses(said)
        almost = not ours and claims.almost(said, right, turn.words, self._language)
        almost = almost and (its_own or self._all_right(turn))
        if claims.takes(said, right, self._language) and not almost:
            turn.to_tell, turn.said_right = None, True
            return said
        at_once = ours or its_own or (claims.praises_the_way(said) and not (refuses or almost))
        again = not (turn.asked_again or at_once)
        # That it happened only: never what the reply said.
        logger.info("a reply did not say that the answer was right", extra={"again": again})
        if again:
            turn.asked_again = True
            raise AskAgain(SAY_IT_IS_RIGHT)
        turn.to_tell, turn.said_right = None, True
        if refuses or (almost and its_own):
            # What they write with no result is right, and no answer yet.
            unfinished = turn.written is not None and not turn.verified.facts
            return (SOLVED if unfinished else SETTLED)[self._language]
        return f"{SOLVED[self._language]} {said}"

    def _all_right(self, turn: _Turn) -> bool:
        """Whether no number of the turn beside the one found right may be wrong: all were
        verified, or it is the only one, counted up to or not."""
        if turn.verified.right or claims.check(turn.words, [], [], self._language).right:
            return True
        if turn.written is not None and turn.written.right:
            return True
        right = claims.numbers_said([turn.to_tell or ""], self._language)
        numbers = claims.numbers_said([turn.words], self._language)
        return numbers == right or next_step.counts_up_to(turn.words, self._language) in right

    def _written_instead(self, turn: _Turn, said: str) -> str:
        """What is said in place of the model's reply over the exam, from what
        is written for the question at hand; "" for the reply itself. One that
        has an answer the student has not said gives way to the hint, or is
        asked again once, and then to a fixed line: to who was not wrong nor at
        a loss, the question itself, and no hint to who only asked to hear it
        again. One that says they had the
        right answer, which code did not read, gives way to what comes next."""
        review = turn.review
        if review is None:
            return ""
        if review.gives_away(said, self._language):
            follows, hint = review.hinted() if not review.hears else (review, "")
            # That it happened only: never the answer nor what the reply said.
            logger.info("a reply gave an answer of the exam away", extra={"hint": bool(hint)})
            if hint:
                turn.follows = follows
                return hint
            if turn.asked_again:
                if review.struggles and not review.hears:
                    turn.follows, words = review.stuck()
                else:
                    turn.follows, words = review.puts_it_again()
                    self._puts_its_drawing_too(review)
                return words
            turn.asked_again = True
            raise AskAgain(review.keep_it)
        now = review.confirmed_by(said, self._language)
        if now is review or turn.leaving:
            return ""
        follows, words = now.follows(hurry=self._closing(self.chat_ctx))
        if words:
            turn.follows = follows
        elif follows is not now and not turn.asked_again:
            # Solved, with nothing written after it: the model goes on.
            self._moves_the_review(turn, follows)
            turn.asked_again = True
            raise AskAgain("")
        return words

    def _unanswered(self, tool_start: ToolStart | None, written: str, called: bool) -> str:
        """The fixed line said in place of a step of the model that leaves
        the student with nothing: one the model declined (``stop_reason:
        "refusal"``), whatever it wrote before, or one with no word and no
        tool call. The session goes on, and the next turn is the model's
        again. "" for any other step, and for an empty one after a drawing,
        which gets its own line (``_said``)."""
        declined = tool_start.declined if tool_start is not None else None
        if declined is None and (called or written.strip() or self._drew):
            return ""
        # The category and counts only: never what the student or the model said.
        logger.warning(
            "the model left a step unanswered",
            extra={
                "declined": declined is not None,
                "category": declined,
                "chars": len(written),
                "called": called,
            },
        )
        turn = self._turn_answered()
        instead = self._asks_to_stop_instead(turn) if turn.leaving or turn.may_stop else ""
        if not instead and declined is None:
            return self._back_to_work(turn)
        return instead or reply("declined", self._language)

    async def _said(
        self,
        stream: AsyncIterable[Any],
        tools: list[llm.Tool],
        took: Took,
        tool_start: ToolStart | None = None,
        *,
        state: backing.State | None = None,
        short: bool = False,
        ours: bool = False,
    ) -> AsyncIterable[llm.ChatChunk | str]:
        """What reaches the voice from one step of the model: through the
        output gate, with a word for a drawing that had none, and a fixed
        line for a step the model declined or left empty (``_unanswered``).
        With the session's ``state``, only what it backs (``_backed``).
        ``short`` says the step is the model's own reply, which is said short
        when it is long (``brief``): a reply code wrote is said as written.
        ``ours`` says it was written with the exam's question: what code
        verified of the turn is not held against it, as it may be wrong on
        purpose, and the session goes on as it is said."""
        # In a session the engine runs, a reply is read whole too: the model's
        # goodbyes are not said (``_unclosed``), until the engine's own
        # activity is over and its rules ask the model for one.
        engine_goes_on = self._engine is not None and not self._script_over
        unclosed = partial(self._unclosed, short=short) if engine_goes_on else None
        verified = self._turn_answered().verified
        if unclosed is None and state is not None:
            # In free talk, what the session backs, with what code verified of
            # the turn still standing, said short: a state is only given with
            # the model's own reply.
            unclosed = partial(self._backed, self._turn_answered(), state)
        elif unclosed is None and not ours and (verified.right or verified.offered):
            # What code verified of this turn is not for the model to refuse.
            unclosed = self._stands_by_the_check
        if short:
            unclosed = partial(self._for_anybody, then=unclosed)
        # The step's reply once it passed the gate: one at most, as ``checked``
        # tells it once, and a reply asked again is another step.
        passed: list[str] = []

        def approved(reply: str) -> None:
            self._question_approved(reply)
            passed.append(reply)

        if tools or self._gates.checks_spoken or unclosed is not None or ours:
            # Buffering costs the time to the first word, so it is only paid
            # when there is a gate to wait for or a tool whose step must be
            # known whole before any of it is said.
            stream = checked(
                stream,
                self._gates,
                self._language,
                self._meanwhile if tools else None,
                took=took,
                ahead=self._ahead,
                tool_began=tool_start.began if tool_start is not None else None,
                approved=approved,
                kept=unclosed,
                unanswered=partial(self._unanswered, tool_start),
            )
        started = time.monotonic()
        chars, called, said = 0, [], []
        async with contextlib.aclosing(stream):  # type: ignore[type-var]
            async for chunk in stream:
                if passed:
                    # Before its first word: the board goes with the question.
                    await self._goes_on_with_the_reply(self._turn_answered(), passed.pop())
                said.append(_text_of(chunk))
                chars += len(said[-1])
                called += [call.name for call in _calls_of(chunk)]
                yield chunk
        # The model's words: the line after them asks for no drawing and no computation.
        asked = "".join(said).removesuffix(self._turn_answered().then)
        if tools and chars and not called:
            # First, while the exercise open is still the one before.
            self._in_background(self._brings_the_board(asked))
        if tools and chars and self._checker is not None and "pose_exercise" not in called:
            # Beside the voice, which it never holds back: the student's
            # answer comes later, and its check waits for the checker's lock.
            self._in_background(self._pose_what_was_asked(asked))
        if not chars and not called and self._drew:
            # The model put its words in the steps that drew, which are not
            # said, and had nothing left for the last one: the student would
            # hear only "a ver" and see a drawing.
            line = reply("look_at_screen", self._language)
            chars = len(line)
            yield line
        self._model_done_at = time.monotonic()
        # Counts only: what was said is never logged.
        logger.info(
            "tutor reply",
            extra={
                "chars": chars,
                "tools": called,
                "seconds": round(self._model_done_at - started, 1),
            },
        )
