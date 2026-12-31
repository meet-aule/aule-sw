"""The pace of a session: its breaks, the warning before the end, the goodbye,
and closing it when the student has gone.

No model writes any of it. The lines are the reviewed ones in ``replies``, and
each is said in a quiet moment: once the tutor has finished its reply and while
the student is not talking, never over either of them.
"""

import asyncio
import itertools
import logging
import re
import time
import unicodedata
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from .config import MAX_SESSION_MINUTES, dispatched
from .replies import BREAKS, RESTS, reply

logger = logging.getLogger("aule.agent.pace")

# The end is announced this long before it. A session too short for that hears
# it later, and one shorter than the later warning hears only the goodbye.
WARNING_MINUTES = 5
SHORT_SESSION_MINUTES = 10
SHORT_WARNING_MINUTES = 2
# How long a quiet moment is waited for. After that the line is said anyway;
# the voice still puts it behind whatever is being said.
QUIET_TIMEOUT_SECONDS = 30.0
QUIET_POLL_SECONDS = 0.25
# The platform repeats its offer of a break until it hears that one was taken.
# Nothing is offered while a break is on, nor this soon after one.
BREAK_COOLDOWN_SECONDS = 300.0
# A student who says nothing for this long is asked whether they are still
# there, and the session closes if they still say nothing. Long enough for an
# exercise worked out in a notebook; silence while the tutor talks or during a
# break does not count.
PRACTICE_CHECK_IN_SECONDS = 25.0
IDLE_ASK_SECONDS = 180.0
IDLE_CLOSE_SECONDS = 60.0
IDLE_POLL_SECONDS = 5.0
# What closes a session: once it is closing, no other line of these is said.
_LAST_LINES = ("goodbye", "farewell", "idle_goodbye")

# What says the student is tired or sleepy, in their words without accents:
# "estoy cansada", "ya me cansé", "tengo sueño", "I'm so tired". A dream ("tuve
# un sueño") is not sleepiness, and boredom is not tiredness: a break that
# wakes them up suits it. One whose head hurts is not asked to jump either.
_TIRED = re.compile(
    r"\b(cans[aeio]\w*|descans\w*|agotad[oa]s?|no puedo mas|"
    r"(tengo|da|dio|de|con|que|mucho|muchisimo) sueno|(quiero|ganas de) dormir|"
    r"me (duele|esta doliendo)|dolor de|"
    r"tired|sleepy|exhausted|worn out|(want|wanna) (to )?sleep|headache|hurts)\b"
)


@dataclass(frozen=True)
class PrimaryPace:
    planned_minutes: int
    limit_minutes: int

    @classmethod
    def from_dispatch(cls, metadata: str) -> "PrimaryPace | None":
        data = dispatched(metadata)
        if data.get("audience") != "child":
            return None
        pace = data.get("primary_pace")
        if not isinstance(pace, dict):
            return None
        target, limit = pace.get("planned_minutes"), pace.get("limit_minutes")
        if (
            type(target) is int
            and type(limit) is int
            and 1 <= target <= limit <= MAX_SESSION_MINUTES
        ):
            return cls(target, limit)
        return None


def session_minutes(metadata: str, ceiling: int) -> int:
    """How long a session the platform opened may last: the limit it set for
    that session (``limit_minutes`` in the dispatch), within the agent's own
    ceiling. The platform may set a session shorter than usual, to what is left
    of a family's minutes, and a session that ran on to the ceiling would use
    minutes the family does not have. A dispatch without a whole number of
    minutes in range gets the ceiling, and a warning with no word of it."""
    limit = dispatched(metadata).get("limit_minutes")
    if type(limit) is int and 1 <= limit <= MAX_SESSION_MINUTES:
        return min(limit, ceiling)
    logger.warning(
        "the platform's session limit is not used",
        extra={"why": "missing" if limit is None else "malformed", "minutes": ceiling},
    )
    return ceiling


def requests_extension(text: str) -> bool:
    words = " ".join(re.findall(r"[^\W_]+", text.casefold()))
    return words in {
        "seguir un poco",
        "quiero seguir un poco",
        "quiero terminar este ejercicio",
        "keep going a little",
        "keep going",
        "i want to finish this exercise",
    }


def warning(max_minutes: int) -> tuple[int, str] | None:
    """How many minutes before the end the warning is said, and its line."""
    if max_minutes >= SHORT_SESSION_MINUTES:
        return WARNING_MINUTES, "five_minutes_left"
    if max_minutes > SHORT_WARNING_MINUTES:
        return SHORT_WARNING_MINUTES, "two_minutes_left"
    return None


def says_tired(text: str) -> bool:
    """Whether the student says they are tired, sleepy or in pain. Their words are read
    for this alone and kept nowhere; a wrong yes only makes the next break a
    calm one."""
    unaccented = unicodedata.normalize("NFKD", text.lower())
    plain = "".join(c for c in unaccented if not unicodedata.combining(c))
    return _TIRED.search(plain) is not None


class Pace:
    def __init__(
        self,
        session: Any,
        language: str,
        *,
        max_minutes: int,
        break_minutes: int,
        primary: PrimaryPace | None = None,
        taken: Callable[[int], None] | None = None,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._session = session
        self._language = language
        limit = min(max_minutes, primary.limit_minutes) if primary else max_minutes
        planned = min(limit, primary.planned_minutes) if primary else limit
        self._planned_seconds = planned * 60.0
        self._max_seconds = limit * 60.0
        self._extension_offered = False
        self._extended = False
        # On a very short plan, give the pupil a turn before offering extra time.
        self._warning = (
            (min(SHORT_WARNING_MINUTES, planned / 2), "primary_wrap_up")
            if planned < limit
            else warning(planned)
        )
        self._break_seconds = break_minutes * 60.0
        self._taken = taken
        self._clock = clock
        self._sleep = sleep
        self._started = clock()
        self.breaks_taken = 0
        # The activities offered in turn, and whether the student said they
        # are tired since the last break: then the next one is a calm one.
        self._breaks = itertools.cycle(BREAKS)
        self._rests = itertools.cycle(RESTS)
        self._tired = False
        self._offering = False
        self._on_break = False
        self._break_ended: float | None = None
        self._resume: asyncio.Task[None] | None = None
        self._heard_at = self._started
        self._asked_if_there = False
        self.practice_check_in: Callable[[], bool] | None = None
        # Whether they are still to answer if they want to stop.
        self.asked_to_stop: Callable[[], bool] | None = None
        self._offered_help = False
        self.closed_for_time = False
        self.closed_for_inactivity = False
        self.closed_after_goodbye = False
        # From when the session is known to close, before its last line is said.
        self.closing = False

        @session.on("user_state_changed")
        def speech_ended(event) -> None:
            # A short answer can start and end between two idle checks.
            if event.old_state == "speaking":
                self.student_is_there()

    def minutes(self) -> float:
        """How long the session has lasted."""
        return (self._clock() - self._started) / 60.0

    def accept_extension(self, text: str) -> bool:
        elapsed = self._clock() - self._started
        if not requests_extension(text):
            return False
        if self._extended:
            # A repeated message is still a time choice, never an exercise answer.
            return elapsed < self._max_seconds
        if not self._extension_offered or elapsed >= self._planned_seconds:
            return False
        self._extended = True
        return True

    async def run(self) -> None:
        """Says that the end is near, then the goodbye, and closes the session."""
        if self._warning is not None:
            before, line = self._warning
            await self._sleep(
                max(0.0, self._planned_seconds - before * 60.0 - (self._clock() - self._started))
            )
            # It joins the conversation: the tutor knows there is little time left.
            await self._warn(line)
        await self._sleep(max(0.0, self._planned_seconds - (self._clock() - self._started)))
        self._extension_offered = False
        if self._extended:
            if self._max_seconds - self._planned_seconds > 120:
                await self._sleep(
                    max(0.0, self._max_seconds - 120 - (self._clock() - self._started))
                )
                if self.closed_after_goodbye or self.closed_for_inactivity:
                    return
                await self._warn("two_minutes_left")
            await self._sleep(max(0.0, self._max_seconds - (self._clock() - self._started)))
        if self.closed_after_goodbye or self.closed_for_inactivity:
            return
        self.closing = self.closed_for_time = True
        try:
            await self._say("goodbye", remembered=False)
        finally:
            self._session.shutdown()

    async def _warn(self, line: str) -> None:
        try:
            await self._say(line, remembered=True)
        except Exception:
            self._extension_offered = False
            logger.warning("session time warning could not play")

    async def farewell(self) -> None:
        """The student said goodbye: the tutor says it back and the session closes."""
        if self.closed_after_goodbye:
            return
        self.closing = self.closed_after_goodbye = True
        logger.info("closed after a goodbye", extra={"minutes": round(self.minutes(), 1)})
        try:
            await self._say("farewell", remembered=False)
        finally:
            self._session.shutdown()

    async def take_a_break(self) -> None:
        """Proposes one short activity away from the work and lets the student go.

        A student who said they are tired is invited to rest, which they may
        turn down by carrying on; any other break wakes them up or calms them,
        in turn. The tutor says nothing more until the student talks again or
        the break is over, whichever comes first. Asked for again while a
        break is on or just after one, or once the session is closing, it does
        nothing. Nor right after the question whether they want to stop, whose
        yes would then answer the break: the platform offers it again if they
        go on.
        """
        recent = (
            self._break_ended is not None
            and self._clock() - self._break_ended < BREAK_COOLDOWN_SECONDS
        )
        if self.closing or self._offering or self._on_break or recent:
            return
        self._offering = True
        try:
            await self._quiet()
            if self.asked_to_stop is not None and self.asked_to_stop():
                return
            line = next(self._rests if self._tired else self._breaks)
            self._tired = False
            self.breaks_taken += 1
            number = self.breaks_taken
            self._on_break = True
            if self._taken is not None:
                self._taken(number)
            await self._say(line, remembered=True)
            # Counts only: what is said in a session is never logged.
            logger.info("break offered", extra={"breaks": number})
            if self._on_break:
                self._resume = asyncio.create_task(self._ask_to_go_on(number))
        finally:
            self._offering = False

    async def watch(self) -> None:
        """Asks a silent student whether they are still there, and closes the
        session with a goodbye when they do not answer."""
        while True:
            await self._sleep(IDLE_POLL_SECONDS)
            now = self._clock()
            if self._session.user_state == "speaking":
                # The reply to the idle prompt can still be awaiting transcription.
                self.student_is_there()
                continue
            # The student is not expected to talk while the tutor does, or on a break.
            tutor_busy = self._session.agent_state in ("thinking", "speaking")
            if self._on_break or self._offering or tutor_busy:
                self._heard_at = now
                continue
            silent = now - self._heard_at
            if (
                self.practice_check_in is not None
                and not self._offered_help
                and not self._asked_if_there
                and PRACTICE_CHECK_IN_SECONDS <= silent < IDLE_ASK_SECONDS
                and self._session.agent_state in ("listening", "idle")
                and self.practice_check_in()
            ):
                self._offered_help = True
                await self._say("practice_check_in", remembered=True, interruptible=True)
            elif not self._asked_if_there and silent >= IDLE_ASK_SECONDS:
                self._asked_if_there = True
                await self._say("still_there", remembered=True)
                self._heard_at = self._clock()
            elif self._asked_if_there and silent >= IDLE_CLOSE_SECONDS:
                self.closing = self.closed_for_inactivity = True
                logger.info("closed for inactivity", extra={"minutes": round(self.minutes(), 1)})
                await self._say("idle_goodbye", remembered=False)
                self._session.shutdown()
                return

    def student_is_there(self) -> None:
        """Speech in progress or a finished turn confirms the student is there.

        Not every turn joins the conversation, which is where ``student_spoke``
        is heard from: one the engine answers is kept another way, and one a
        gate stops is kept nowhere. Counted as silence, such turns closed a
        session on a student who was talking, and who had answered «¿Sigues
        ahí?» (2026-11-27: 48 things heard, 8 of them turns that counted).
        Nothing else follows from them here: a break still ends only with a
        turn the gates let through.
        """
        self._heard_at = self._clock()
        self._offered_help = False
        self._asked_if_there = False

    def student_spoke(self, *, tired: bool = False) -> None:
        """The student said or wrote something: they are there, and back from
        a break. ``tired`` when it said they are tired (``says_tired``)."""
        self.student_is_there()
        self._tired = self._tired or tired
        if not self._on_break:
            return
        self._on_break = False
        self._break_ended = self._clock()
        if self._resume is not None:
            self._resume.cancel()
            self._resume = None

    def closes(self) -> None:
        """The session is closing: only its last line is still to be said."""
        self.closing = True

    def close(self) -> None:
        if self._resume is not None:
            self._resume.cancel()

    async def _ask_to_go_on(self, number: int) -> None:
        await self._sleep(self._break_seconds)
        if not self._on_break or self.breaks_taken != number:
            return
        self._on_break = False
        self._break_ended = self._clock()
        self._resume = None
        await self._say("break_over", remembered=True, interruptible=True)

    async def _say(self, line: str, *, remembered: bool, interruptible: bool = False) -> None:
        await self._quiet()
        if self.closing and line not in _LAST_LINES:
            # The student said goodbye while it waited: a break was offered after it.
            return
        if line == "primary_wrap_up":
            if self._clock() - self._started >= self._planned_seconds:
                return
            self._extension_offered = True
        await self._session.say(
            reply(line, self._language),
            add_to_chat_ctx=remembered,
            allow_interruptions=interruptible,
        )

    async def _quiet(self) -> None:
        """Waits until the tutor owes no reply and the student is not talking."""
        waited = 0.0
        while waited < QUIET_TIMEOUT_SECONDS:
            if (
                self._session.agent_state in ("listening", "idle")
                and self._session.user_state != "speaking"
            ):
                return
            await self._sleep(QUIET_POLL_SECONDS)
            waited += QUIET_POLL_SECONDS
