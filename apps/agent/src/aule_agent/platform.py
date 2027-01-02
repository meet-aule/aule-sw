"""The agent's side of the platform: where the tutor gets what it should know
about the student, and where it reports what was said and what a safety gate
stopped.

Nothing here is allowed to slow the conversation down. The plan is fetched
once, before the greeting, with a short deadline. After that every call runs
in the background: a turn is reported after it happened, and guidance from the
supervisor is applied to the tutor's next turns whenever it arrives. If the
platform is unreachable the tutor keeps working without it.
"""

import asyncio
import logging
import os
import time
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

import aiohttp

from ._version import __version__
from .board_answers import checks
from .board_answers.checks import BoardCheck
from .config import build_commit, dispatched
from .homework import Course, Reading, course_from
from .interview import Stage
from .practice_help import Guidance
from .replies import reply
from .safety import FLAG_ACTIONS, FLAG_CATEGORIES, FLAG_GATES, TEAM_ONLY
from .script import Line, Reply, Reviewed, reply_from, reviewed_from
from .tutor import OpenExercise, Persona, persona_from

logger = logging.getLogger("aule.agent.platform")

START_TIMEOUT_SECONDS = 6.0
# One more try when the first call fails, which covers a platform restarting.
START_RETRY_SECONDS = 1.0
# An exercise is checked while the student waits for the tutor's reply.
CHECK_TIMEOUT_SECONDS = 1.5
# What a photo of the homework showed is told while the student waits too,
# after «Veamos.» and the read.
HOMEWORK_TIMEOUT_SECONDS = 3.0
# What the agent can do with a photo of the homework, as it tells the platform
# at the start: 1, read which level of the course it needs.
HOMEWORK_CAPABILITY = 1
REPORT_TIMEOUT_SECONDS = 10.0
REPORT_RETRY_SECONDS = 1.0
END_FLUSH_TIMEOUT_SECONDS = 5.0
# The platform accepts at most 20 turns per request.
MAX_TURNS_PER_REPORT = 20
# Turns kept while the platform is unreachable; older ones are dropped.
MAX_PENDING_TURNS = 50
# Turns that wait longer than this are tried one by one: one the platform
# cannot store does not hold the rest. This many failures in a row are the
# platform's trouble, not a turn's, and everything waits.
ALONE_AFTER_SECONDS = 10.0
FAILURES_IN_A_ROW = 3
# What the platform answers to a turn it will never take. Any other failure
# may pass, and the turn is kept.
REFUSED_FOR_GOOD = {400, 413, 422}
# A queue that does not move is said in the log, with how many turns wait.
HELD_LOG_SECONDS = 30.0
HELD_LOG_EVERY_SECONDS = 60.0
ROLES = {"user": "child", "assistant": "tutor"}
# What the platform may ask when a student is not working.
STOPS = ("warn", "end")
# The longest answer the platform reads in a first meeting: two minutes of speech.
MAX_STORY_CHARS = 2_000
# The longest name the platform accepts for a student.
MAX_NAME_CHARS = 40
# One flag per gate, action and gravest category in this time, so a topic a
# child keeps returning to does not flood the reports; the categories only the
# team is told of (safety.TEAM_ONLY) are part of the topic too.
FLAG_COOLDOWN_SECONDS = 300.0
# Each try at sending a flag; a flag that was not taken is tried again after a
# pause, as turns are, until the platform takes it or refuses it for good.
FLAG_TIMEOUT_SECONDS = 2.0
FLAG_RETRY_SECONDS = 1.0
# Flags waiting while the platform is unreachable. Past this a flag is dropped,
# unless only the team is told of it (safety.TEAM_ONLY): that one always waits.
MAX_PENDING_FLAGS = 20

# What the platform answers, on the calls that speak for the whole session,
# when the session is over for it: it has ended, or the agent's token is no
# longer good. The same statuses elsewhere say something about that one call
# (an exercise the engine owns, for one), and 404 can be an older platform.
SESSION_OVER = frozenset({401, 403, 409, 410})

Send = Callable[[str, str, dict[str, Any] | None, float], Awaitable[dict[str, Any] | None]]


class Refused(Exception):
    """The platform answered, and the answer was no."""

    def __init__(self, status: int) -> None:
        super().__init__(f"platform answered {status}")
        self.status = status


@dataclass(frozen=True)
class PlatformSession:
    url: str
    token: str
    first_session: bool = False
    # What the edge asks of a tutor that is not on the platform's machine.
    key: str = field(default="", repr=False)


def user_agent(commit: str) -> str:
    """What the agent calls itself on every request to the platform, as
    Anthropic's SDKs do: its version and the start of its commit."""
    return f"aule-agent/{__version__} (+{commit[:7]})"


def platform_session(
    dispatch_metadata: str, env: Mapping[str, str] | None = None
) -> PlatformSession | None:
    """The platform session this job belongs to, if it was created by one."""
    env = os.environ if env is None else env
    url = env.get("AULE_PLATFORM_URL", "").strip().rstrip("/")
    metadata = dispatched(dispatch_metadata)
    token = metadata.get("platform_token")
    if not url or not isinstance(token, str) or not token:
        return None
    return PlatformSession(
        url=url,
        token=token,
        first_session=metadata.get("first_session") is True,
        key=env.get("AULE_PLATFORM_KEY", "").strip(),
    )


def _meeting_unavailable() -> Reply:
    # The answer might already have reached the platform. Asking again could
    # grade it against another item. Never let the model take over a test.
    return Reply(lines=(Line(say=reply("tutor_unavailable", "es")),), closed=True)


def _meeting_lines(written: Reply) -> bool:
    """Whether a first meeting's lines fit its stage: an aside has none, and a
    question about a story ends with the one line a model may word, said as
    written when it cannot (``reword``). An acknowledgement a model may word
    (``rapport_bridge``) comes before the next question. No other reply has such a line."""
    reworded = [line.reword for line in written.lines]
    if written.converse == Stage.FOLLOWUP:
        return bool(reworded) and reworded[-1] and not any(reworded[:-1])
    if written.converse == Stage.BRIDGE:
        return len(reworded) > 1 and sum(reworded) == 1 and not reworded[-1]
    if written.converse is not None:
        return not written.lines
    return not any(reworded)


def _said(answer: dict[str, Any] | None) -> str | None:
    say = (answer or {}).get("say")
    return say if isinstance(say, str) and say else None


class Platform:
    def __init__(
        self,
        session: PlatformSession,
        send: Send | None = None,
        clock: Callable[[], float] = time.monotonic,
        *,
        homework_capability: int = 0,
        progressive_board: bool = False,
    ) -> None:
        self._session = session
        self._send = send or self._http
        # What the agent can do with the student's homework, said when the
        # session starts: 1 reads its level from a photo. The platform caps
        # it, and an engine told nothing asks for no photo.
        self._homework_capability = homework_capability
        self._progressive_board = progressive_board
        # Which build of the agent makes each call, for the platform's side of a problem.
        self._user_agent = user_agent(build_commit())
        # Filled by ``start`` from the agent-session body; the tutor's persona.
        self.persona: Persona | None = None
        # For the greeting: what to call the student and which of their
        # sessions this is; the physical-safety gate gets the name only to
        # leave it out of what it sends. Never logged, never stored by the agent.
        self.student_name: str | None = None
        self.session_number: int | None = None
        # Whether the platform says this is the student's session zero, which
        # opens with its own greeting (``greetings.SESSION_ZERO_GREETINGS``).
        self.session_zero = False
        # Whether the session goes over questions of the student's exam, and
        # the one it opens on.
        self.goes_over_exam = False
        self.reviewed: Reviewed | None = None
        # For the physical-safety gate only: the student's age, from their
        # year of birth, and their school grade. Never logged; the gate decides
        # which of them it passes on.
        self.student_age: int | None = None
        self.student_grade: str | None = None
        # What a photo of the homework is read against in this session: the
        # engine's topic and levels. None when the platform sent none, and
        # then no photo is read.
        self.homework_course: Course | None = None
        # Filled by ``start`` when the session engine runs this session: what
        # it wrote for the tutor to open with.
        self._opening = Reply()
        self._scripted = False
        self._meeting = session.first_session
        self._practice_revision: int | None = None
        self.practice_check_in = False
        self.teacher_handoff = False
        self._cared = False
        # What the engine wrote for something that reached it another way (an
        # answer typed on the page), until the tutor says it.
        self._written: list[Reply] = []
        self._clock = clock
        self._flagged_at: dict[tuple[str, str, str, tuple[str, ...]], float] = {}
        # The flags not yet taken by the platform, oldest first, each with its
        # number in the session (seq), which the platform keeps once; the one
        # task that sends them; and whether the session is ending, when
        # ``end`` sends them itself.
        self._pending_flags: list[dict[str, Any]] = []
        self._next_flag_seq = 0
        self._flag_sender: asyncio.Task[None] | None = None
        self._ending = False
        self._http_session: aiohttp.ClientSession | None = None
        self._pending: list[dict[str, Any]] = []
        self._next_seq = 0
        # When each turn was queued, by its number; and when a queue that does
        # not move was last said in the log.
        self._heard_at: list[float] = []
        self._held_logged: float | None = None
        # What waits for the tutor, which is told by a task of its own (``run``).
        self._told = asyncio.Event()
        self._advice: str | None = None
        self._after_guidance = 0
        self._memory_revision = 0
        self._forget_plan = False
        self.instructions_without_plan = ""
        self._wake = asyncio.Event()
        # The plan, when the platform sends it after the session began; and
        # whether the tutor already has it.
        self._late_plan: str | None = None
        self._plan_given = False
        # What the platform asks about a student who is not working: nothing,
        # a warning, or the end. The end stands once asked for. Each is done
        # once, and the warning only when it was heard: until then it is said
        # at each report that asks for it (``_stop_due``). The platform closes
        # no session before it knows the last turn there was by then.
        self._stop: str | None = None
        self._stop_due = False
        self._stops_done: set[str] = set()
        self._warned_after: int | None = None
        # Why the session ended, when it was not the clock or the person leaving.
        self.end_reason: str | None = None
        # The platform no longer serves this session. Nothing more is sent to
        # it, and the session has nobody to work for. An unreachable platform
        # is not this: the tutor carries on without it.
        self.gone = False
        # The platform decides when a break is due and repeats its offer until
        # it reads here that one was taken.
        self._pause = False
        self.breaks_taken = 0
        # The exercise the platform has open for the tutor, as it last said: a
        # pose opens it, and an answer that closes it, or finds none open,
        # clears it. An answer that asks for a worked example sets it aside,
        # until it is posed again. A call that failed leaves it as it was.
        self.exercise: OpenExercise | None = None
        # Whether the checker found the answer it judged last right
        # (``Checker.right``), and whether that was a question to find the
        # level, which the screen marks more softly (``Checker.light``); or
        # wrong, on an exercise that is no such question (``Checker.wrong``).
        self.right = False
        self.light = False
        self.wrong = False

    async def _http(
        self, method: str, path: str, body: dict[str, Any] | None, timeout: float
    ) -> dict[str, Any] | None:
        if self._http_session is None:
            self._http_session = aiohttp.ClientSession()
        async with self._http_session.request(
            method,
            f"{self._session.url}{path}",
            json=body,
            headers={
                "Authorization": f"Bearer {self._session.token}",
                "User-Agent": self._user_agent,
                **({"X-Aule-Agent-Key": self._session.key} if self._session.key else {}),
            },
            timeout=aiohttp.ClientTimeout(total=timeout),
            allow_redirects=False,
        ) as response:
            if response.status == 204:
                return {}
            if response.status not in (200, 201):
                # The body may repeat what was sent, so only the status is kept.
                raise Refused(response.status)
            return await response.json()

    async def _call(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None,
        timeout: float,
        *,
        for_the_session: bool = False,
        refused: Callable[[int], None] | None = None,
    ) -> dict[str, Any] | None:
        """One call. None when it failed. ``for_the_session`` marks the calls
        whose refusal means the session itself is over for the platform;
        ``refused`` is told the status of a refusal of this one call."""
        if self.gone:
            return None
        try:
            return await self._send(method, path, body, timeout)
        except asyncio.CancelledError:
            raise
        except Exception as error:  # the tutor never stops because of the platform
            status = error.status if isinstance(error, Refused) else None
            logger.warning(
                "platform call failed",
                extra={"path": path, "error": type(error).__name__, "status": status},
            )
            if for_the_session and status in SESSION_OVER:
                self.gone = True
                # Nothing kept for later: there is nobody to send it to.
                self._pending.clear()
                logger.warning("the platform no longer serves this session")
            if refused is not None and status is not None:
                refused(status)
            return None

    async def teacher(self, body: dict[str, Any]) -> dict[str, Any] | None:
        """Ephemeral handoff. Never retry a phrase or add it to session reporting."""
        if not self.teacher_handoff:
            return None
        return await self._call("POST", "/v1/agent/session/teacher", body, 3.0)

    async def start(self) -> str:
        """What the tutor should know before it says hello. Empty if unknown."""
        answer = await self._ask_to_start()
        if answer is None and not self.gone:
            await asyncio.sleep(START_RETRY_SECONDS)
            answer = await self._ask_to_start()
        answer = answer or {}
        tutor = answer.get("tutor")
        if isinstance(tutor, dict):
            self.persona = persona_from(tutor.get("name"), tutor.get("persona"), tutor.get("note"))
        name = answer.get("student_name")
        if isinstance(name, str) and 0 < len(name.strip()) <= MAX_NAME_CHARS:
            self.student_name = name.strip()
        number = answer.get("session_number")
        if type(number) is int and number >= 0:
            self.session_number = number
        self.session_zero = answer.get("session_zero") is True
        self.reviewed = reviewed_from(answer.get("exam_review"))
        self.goes_over_exam = self.reviewed is not None
        age = answer.get("student_age")
        if type(age) is int:
            self.student_age = age
        grade = answer.get("student_grade")
        if isinstance(grade, str):
            self.student_grade = grade
        script = answer.get("script")
        self._meeting |= answer.get("first_session") is True
        self.teacher_handoff = not self._meeting and answer.get("teacher_handoff") is True
        if self._meeting:
            self._scripted = True
            opening = reply_from(script)
            valid = (
                opening is not None
                and opening.lines
                and not (opening.converse or opening.right or opening.over or opening.awaits)
                and isinstance(script, dict)
                and len(opening.lines) == len(script["lines"])
            )
            self._opening = opening if opening is not None and valid else _meeting_unavailable()
            return ""
        elif answer.get("skill_practice") is True:
            self._scripted = True
            self._opening = self._practice_reply(script, opening=True)
        elif isinstance(script, dict):
            self._scripted = True
            self._opening = reply_from(script) or Reply()
        self.homework_course = course_from(answer.get("homework"))
        revision = answer.get("memory_revision")
        if type(revision) is int and revision > 0:
            self._memory_revision = revision
        profile = answer.get("instructions_without_plan")
        self.instructions_without_plan = profile if isinstance(profile, str) else ""
        instructions = answer.get("instructions")
        return instructions if isinstance(instructions, str) else ""

    def _ask_to_start(self) -> Awaitable[dict[str, Any] | None]:
        # A platform that does not know the question ignores it.
        capability = 0 if self._meeting else self._homework_capability
        path = "/v1/agent/session" + (f"?homework={capability}" if capability else "")
        return self._call("GET", path, None, START_TIMEOUT_SECONDS, for_the_session=True)

    @property
    def first_session(self) -> bool:
        """The dispatch or the platform identified a guided first meeting."""
        return self._meeting

    @property
    def scripted(self) -> bool:
        """Whether the session engine runs this session."""
        return self._scripted

    @property
    def practicing(self) -> bool:
        return self._practice_revision is not None

    def _practice_reply(self, answer: object, *, opening: bool = False) -> Reply:
        """Only a confirmed handoff can put the model back in charge.
        A missing POST response may already have advanced the server.
        Keep the revision so the next turn replays the right prompt."""
        self.practice_check_in = False
        fallback = (
            _meeting_unavailable() if opening else Reply(lines=(Line(say=reply("clarify", "es")),))
        )
        if not isinstance(answer, dict) or not isinstance(answer.get("lines"), list):
            return fallback
        revision = answer.get("revision")
        if type(revision) is not int or revision < (self._practice_revision or 0):
            return fallback
        resume = not opening and answer.get("resume") is True
        written = reply_from(answer)
        if written is None and resume and not answer["lines"]:
            written = Reply()
        if (
            written is None
            or written.awaits
            or written.over
            or written.board_help != "off"
            or (written.closed and resume)
            or len(written.lines) != len(answer["lines"])
        ):
            return fallback
        if written.converse:
            if (
                opening
                or self._practice_revision is None
                or revision != self._practice_revision + 1
                or resume
                or written.lines
                or written.closed
                or written.right
            ):
                return fallback
            if written.converse in (
                "practice_wait",
                "practice_ask",
                "practice_locate",
                "practice_choose",
            ):
                written = Reply(lines=(Line(say=reply(written.converse, "es")),))
            else:
                guidance = Guidance.read(written.converse, answer.get("practice_focus"))
                if guidance is None:
                    return fallback
                written = Reply(guidance=guidance)
        elif answer.get("check_in") is True and written.lines and not written.closed and not resume:
            self.practice_check_in = True
        if resume:
            self._scripted = False
            self._practice_revision = None
        else:
            self._practice_revision = revision
        return replace(written, resume=resume, greets=opening and revision == 0)

    async def leave_practice(self) -> bool:
        """Hand a request to work on a photo back to the ordinary tutor."""
        if not self.practicing:
            return False
        body = {"said": "", "revision": self._practice_revision, "handoff": True}
        if self._cared:
            body["cared"] = True
        answer = await self._call("POST", "/v1/agent/session/said", body, CHECK_TIMEOUT_SECONDS)
        return self._practice_reply(answer).resume

    def opening(self) -> Reply:
        return self._opening

    async def said(self, text: str, *, unheard: bool = False, early: bool = False) -> Reply | None:
        """Hands what the student said to the engine and returns what it wrote
        back. None when it has nothing to say or could not be reached: the
        model answers then, as in a session without an engine. ``unheard``
        marks words of the worker's own, said to leave a question whose
        answer could not be given: the engine counts no skip of the student's.
        ``early`` marks words said before the pending question began to be
        heard: they are no answer to it."""
        body: dict[str, Any] = {"said": text[:MAX_STORY_CHARS] if self._meeting else text}
        if self._meeting and not unheard:
            # The engine answers most of these turns, and then nothing else
            # reports them. The platform keeps them only where the family
            # keeps transcripts.
            self.heard("user", text)
        if unheard:
            body["unheard"] = True
        if early and self._meeting:
            body["early"] = True
        if self.practicing:
            body["revision"] = self._practice_revision
        if (self._meeting or self.practicing) and self._cared:
            body["cared"] = True
        elif self._meeting:
            # The engine may then answer a story with the model's question.
            body["rapport_followup"] = True
            # Or let the model word the acknowledgement of what they told.
            body["rapport_bridge"] = True
        if self._progressive_board and not self._meeting:
            body["board"] = True
        answer = await self._call("POST", "/v1/agent/session/said", body, CHECK_TIMEOUT_SECONDS)
        if "revision" in body:
            return self._practice_reply(answer)
        written = reply_from(answer)
        if self._meeting and (
            written is None
            or not isinstance(answer, dict)
            or not isinstance(answer.get("lines", []), list)
            or len(answer.get("lines", [])) != len(written.lines)
            or written.right
            or written.awaits
            or written.over
            or written.board_help != "off"
            or (written.converse is not None and (written.converse not in Stage or written.closed))
            or not _meeting_lines(written)
        ):
            return _meeting_unavailable()
        return written

    async def homework(self, report: Reading) -> Reply | None:
        """Tells the engine what a photo of the homework showed and returns
        what it wrote back, an empty reply when it had nothing to say. None
        when it could not be told: the student is asked to show it again.
        Never the photo, and the level and the confidence only for a read.
        A refusal is about this one report, never the end of the session."""
        body: dict[str, Any] = {"outcome": report.outcome}
        if report.outcome == "read":
            body["level"] = report.level
            body["confidence"] = report.confidence
        answer = await self._call(
            "POST", "/v1/agent/session/homework", body, HOMEWORK_TIMEOUT_SECONDS
        )
        if answer is None:
            return None
        return reply_from(answer) or Reply()

    async def verify_homework(
        self, expression: str, cross_check: str, proposed: str
    ) -> bool | None:
        result = await self._call(
            "POST",
            "/v1/agent/session/homework/verify",
            {"expression": expression, "cross_check": cross_check, "proposed": proposed},
            CHECK_TIMEOUT_SECONDS,
        )
        verdict = (result or {}).get("correct")
        return verdict if type(verdict) is bool else None

    async def read_homework(self, said: str) -> str | None:
        """The result the student said for a problem of their own, read from
        their words as the platform reads their answers, written as
        ``verify_homework`` takes it. None when they gave none, or when the
        platform could not be asked."""
        result = await self._call(
            "POST", "/v1/agent/session/homework/read", {"said": said}, CHECK_TIMEOUT_SECONDS
        )
        read = (result or {}).get("read")
        return read if isinstance(read, str) and read else None

    async def check_board(
        self, typed: bool, items: Sequence[Mapping[str, object]]
    ) -> BoardCheck | None:
        """Has the platform score what the student wrote on the board: each
        item is what they gave in one box and the drawing's answers for it,
        numbers or an expression (``board_answers.checks``). With nothing
        written, it checks the answers alone. ``typed`` says it was typed on
        the board, in its keypad's notation, rather than said aloud. None when
        the platform could not be asked or its answer was no verdict."""
        answer = await self._call(
            "POST",
            "/v1/agent/session/board/check",
            {"typed": typed, "items": [dict(item) for item in items]},
            CHECK_TIMEOUT_SECONDS,
        )
        return checks.from_reply(answer, len(items))

    async def pose(
        self, expression: str, skill_id: str | None, form: str | None, *, brought: bool = False
    ) -> str | None:
        """Tells the platform which exercise is being asked. Returns what the
        tutor should do, or None when the platform cannot check this one.
        ``brought`` says the problem is the student's own: the platform then
        never treats it as a question to find their level, and says whether
        an answer is right."""
        body: dict[str, Any] = {"expression": expression}
        if skill_id:
            body["skill_id"] = skill_id
        if form:
            body["form"] = form
        if brought:
            body["brought"] = True
        answer = await self._call(
            "POST", "/v1/agent/session/exercises", body, CHECK_TIMEOUT_SECONDS
        )
        posed = (answer or {}).get("exercise")
        if type(posed) is int and (self.exercise is None or self.exercise.id != posed):
            self.exercise = OpenExercise(
                id=posed,
                expression=expression.strip(),
                probe=(answer or {}).get("probe") is True,
                brought=brought,
            )
        elif type(posed) is int and self.exercise is not None:
            # The same exercise stated again keeps its id, and how it was first
            # written; the tutor is back on it.
            self.exercise = replace(self.exercise, aside=False)
        return _said(answer)

    async def answer(self, said: str) -> str | None:
        """Has the platform judge the student's answer to the open exercise.
        Returns what the tutor should do, or None when it could not be judged."""
        answer = await self._call(
            "POST",
            "/v1/agent/session/answers",
            {"said": said},
            CHECK_TIMEOUT_SECONDS,
            refused=self._none_open,
        )
        # The checker's own verdict. A question to find the level answered
        # right counts too: the student hears it was right (2026-12-01).
        judged = answer or {}
        self.right = judged.get("verdict") == "correct"
        self.light = self.right and judged.get("probe") is True
        # Wrong only as the checker's own verdict, and never for a question to
        # find the level: its result is never told. A reply that does not say
        # it was none, as from an older platform, is taken for one.
        self.wrong = judged.get("verdict") == "incorrect" and judged.get("probe") is False
        if (answer or {}).get("closed") is True:
            self.exercise = None
        elif (answer or {}).get("next") == "worked_example" and self.exercise is not None:
            # The tutor works a similar one with other numbers first: what the
            # student says meanwhile answers that one, not theirs.
            self.exercise = replace(self.exercise, aside=True)
        say = _said(answer)
        reveal = (answer or {}).get("reveal")
        if say and isinstance(reveal, str) and reveal:
            # Only sent once the exercise is closed, to work it out together.
            return f"{say} The answer is {reveal}."
        return say

    def _none_open(self, status: int) -> None:
        # 409 to an answer: nothing is open, or what is open cannot be checked.
        if status == 409:
            self.exercise = None

    def wake(self) -> None:
        """Reports now, with or without a turn to send: the platform has
        something waiting for the tutor."""
        self._wake.set()

    def heard(
        self, role: str, text: str | None, verified: list[dict[str, object]] | None = None
    ) -> None:
        """Queues one finished turn. Never waits. ``verified`` is what code
        checked of the student's turn (``claims.reported``): the review that
        writes the family's summary reads it above the tutor's words."""
        text = (text or "").strip()
        if role not in ROLES or not text or self.gone:
            return
        turn: dict[str, Any] = {"seq": self._next_seq, "role": ROLES[role], "content": text}
        if verified and ROLES[role] == "child":
            turn["verified"] = verified
        self._pending.append(turn)
        self._heard_at.append(self._clock())
        self._next_seq += 1
        if (over := len(self._pending) - MAX_PENDING_TURNS) > 0:
            del self._pending[:over]
            logger.warning("turns dropped: too many waiting", extra={"turns": over})
        self._say_if_held()
        self._wake.set()

    def _held(self) -> float:
        """How long the oldest turn not yet stored has waited."""
        return self._clock() - self._heard_at[self._pending[0]["seq"]] if self._pending else 0.0

    def _say_if_held(self) -> None:
        """Logs a queue that does not move: how many turns and for how long,
        never what was said. Read as a turn is queued and not where they are
        sent, so that it is said whatever keeps them from being sent."""
        now, held = self._clock(), self._held()
        lately = self._held_logged is not None and now - self._held_logged < HELD_LOG_EVERY_SECONDS
        if held < HELD_LOG_SECONDS or lately:
            return
        self._held_logged = now
        logger.warning(
            "turns waiting to be stored",
            extra={"turns": len(self._pending), "seconds": round(held)},
        )

    def flag(self, gate: str, action: str, categories: list[str]) -> None:
        """Queues the report of a turn a safety gate stopped. Never waits, never raises.

        Only the fixed vocabulary of ``safety`` is sent; anything else is a bug
        in the caller and is dropped rather than forwarded. A queued flag is
        sent until the platform takes it, also as the session ends.
        """
        categories = list(dict.fromkeys(categories))
        if (
            gate not in FLAG_GATES
            or action not in FLAG_ACTIONS
            or not categories
            or any(category not in FLAG_CATEGORIES for category in categories)
        ):
            logger.error("flag dropped: outside the fixed vocabulary")
            return
        # A new turn may beat the report of a care response to the platform.
        self.practice_check_in = False
        self._cared |= action in ("support", "adult_help")
        key = (gate, action, categories[0], tuple(c for c in categories if c in TEAM_ONLY))
        team = key[3] != ()
        last = self._flagged_at.get(key)
        cooling = last is not None and self._clock() - last < FLAG_COOLDOWN_SECONDS
        if cooling:
            return
        if len(self._pending_flags) >= MAX_PENDING_FLAGS and not team:
            logger.warning(
                "flag dropped: too many waiting", extra={"waiting": len(self._pending_flags)}
            )
            return
        self._flagged_at[key] = self._clock()
        self._pending_flags.append(
            {"seq": self._next_flag_seq, "gate": gate, "action": action, "categories": categories}
        )
        self._next_flag_seq += 1
        # One sender at a time, so a flag is never sent by two at once. A
        # sender that has just finished counts as gone, so this flag is not
        # left waiting for the next one. Once the session ends, ``end`` sends.
        if not self._ending and (self._flag_sender is None or self._flag_sender.done()):
            self._flag_sender = asyncio.create_task(self._send_flags())

    async def _send_flags(self) -> None:
        """Sends the waiting flags, oldest first, each until the platform takes
        it or refuses it for good. Runs while there is one, also one queued
        while it runs."""
        while self._pending_flags:
            if not await self._send_first_flag():
                await asyncio.sleep(FLAG_RETRY_SECONDS)

    async def _send_first_flag(self) -> bool:
        """One try at the oldest waiting flag: True when it is done with, taken
        by the platform or refused for good, and False when it waits for
        another try. Also for a session the platform no longer serves: what a
        gate stopped is what the team must hear of."""
        flag = self._pending_flags[0]
        try:
            async with asyncio.timeout(FLAG_TIMEOUT_SECONDS):
                await self._send("POST", "/v1/agent/session/flags", flag, FLAG_TIMEOUT_SECONDS)
        except asyncio.CancelledError:
            raise
        except Exception as error:  # the tutor never stops because of the platform
            status = error.status if isinstance(error, Refused) else None
            logger.warning(
                "flag not taken", extra={"error": type(error).__name__, "status": status}
            )
            # A refusal for good (a malformed flag, a session that is over)
            # would be refused again: it is not tried twice. A timeout, an
            # outage or the platform being busy is tried again.
            if status is None or status >= 500 or status in (408, 429):
                return False
        # This flag, by its number: never another one in its place.
        self._pending_flags = [kept for kept in self._pending_flags if kept["seq"] != flag["seq"]]
        return True

    async def report_once(self) -> str | None:
        """Sends a snapshot in bounded batches and returns the newest guidance.

        A batch the platform refuses for good, or that fails once its turns
        have waited, goes turn by turn: the one that fails stays behind and the
        rest are stored. The platform keeps each by its number, so they are
        read in order whenever they arrive, and one sent twice is kept once."""
        turns = list(self._pending)
        batches = [
            turns[start : start + MAX_TURNS_PER_REPORT]
            for start in range(0, len(turns), MAX_TURNS_PER_REPORT)
        ] or [[]]
        newest = None
        alone, failures = False, 0
        # Refused by themselves, and dropped only once another turn is taken:
        # a platform that refuses everything loses none.
        unwanted: set[int] = set()
        while batches:
            batch = batches.pop(0)
            refusals: list[int] = []
            answer = await self._call(
                "POST",
                "/v1/agent/session/turns",
                {
                    "turns": batch,
                    "after_guidance": self._after_guidance,
                    "breaks_taken": self.breaks_taken,
                    **({} if self._warned_after is None else {"warned_after": self._warned_after}),
                },
                REPORT_TIMEOUT_SECONDS,
                for_the_session=True,
                refused=refusals.append,
            )
            if self.gone:
                break
            if answer is None:
                for_good = not REFUSED_FOR_GOOD.isdisjoint(refusals)
                if len(batch) > 1 and (for_good or self._held() >= ALONE_AFTER_SECONDS):
                    alone = True
                    batches[:0] = [[turn] for turn in batch]
                    continue
                failures += 1
                if not alone or failures == FAILURES_IN_A_ROW:
                    break
                if for_good:
                    unwanted.update(turn["seq"] for turn in batch)
                continue
            failures = 0
            # Keep unacknowledged turns in the queue, including if this task is
            # cancelled during the request.
            if batch:
                if unwanted:
                    logger.warning(
                        "turns dropped: the platform refuses them", extra={"turns": len(unwanted)}
                    )
                done = unwanted | {turn["seq"] for turn in batch}
                self._pending = [turn for turn in self._pending if turn["seq"] not in done]
                unwanted = set()
            if self._stop != "end":
                # Taken back when they work again.
                stop = answer.get("stop")
                self._stop = stop if stop in STOPS else None
                self._stop_due = self._stop is not None
            if self._meeting:
                # Only the gated voice/chat route advances an interview. A
                # late teaching plan, screen submission or break cannot join it.
                continue
            self._pause = answer.get("pause") == "offer"
            written = reply_from(answer.get("script"))
            if written is not None:
                self._written.append(written)
            # A deletion can fall between two batches of a single report.
            # Stop, breaks and scripted classroom messages are independent.
            revision = answer.get("memory_revision", 0)
            if type(revision) is not int or revision < self._memory_revision:
                continue
            if revision > self._memory_revision:
                self._memory_revision = revision
                self._forget_plan = True
                self._late_plan = None
                self._plan_given = False
                self._advice = newest = None
            plan = answer.get("plan")
            if isinstance(plan, str) and plan.strip() and self._late_plan is None:
                self._late_plan = plan
            for item in answer.get("guidance") or []:
                if isinstance(item.get("id"), int) and isinstance(item.get("instructions"), str):
                    self._after_guidance = max(self._after_guidance, item["id"])
                    newest = item["instructions"]
        return newest

    async def run(
        self,
        advise: Callable[[str], Awaitable[None]],
        plan: Callable[[str], Awaitable[None]] | None = None,
        stop: Callable[[str], Awaitable[bool]] | None = None,
        gone: Callable[[], Awaitable[None]] | None = None,
        pause: Callable[[], Awaitable[None]] | None = None,
        written: Callable[[Reply], Awaitable[None]] | None = None,
        forget: Callable[[], Awaitable[None]] | None = None,
        closing: Callable[[], bool] | None = None,
    ) -> None:
        """Reports turns as they come and hands the plan, once, and guidance to
        the tutor; a warning or the end, once each, when the platform asks for
        it, where ``stop`` says whether it was heard, and a warning that was not
        is handed over again; and a break each time it offers one. Runs until
        cancelled, or until the platform refuses the session: then it says so,
        once, and stops.

        The tutor is told in a task of its own. What it does with it can last
        as long as a line it says, or fail, and the turns are stored meanwhile.

        Once the session is ``closing`` nothing is handed over but what is to
        be forgotten: a break was offered after the farewell. Neither stop is
        needed then: both are for a student who is not working, and the family
        is told of the end by the platform itself. What a gate stops for
        safety does not come through here (``flag``)."""

        async def tell() -> None:
            while True:
                await self._told.wait()
                self._told.clear()
                # One thing at a time and the most pressing first, read again
                # after each: more may have come while the tutor was at it.
                while True:
                    if self._forget_plan:
                        self._forget_plan = False
                        if forget:
                            await self._hand("forget", forget())
                    elif closing and closing():
                        break
                    elif plan and self._late_plan and not self._plan_given:
                        # Before the guidance of the same answer, which builds on it.
                        self._plan_given = True
                        await self._hand("plan", plan(self._late_plan))
                    elif self._advice:
                        guidance, self._advice = self._advice, None
                        await self._hand("guidance", advise(guidance))
                    elif stop and self._stop_due and self._stop not in self._stops_done:
                        asked, self._stop_due = self._stop, False
                        if asked == "end":
                            self._stops_done.add(asked)
                        heard = await self._hand("stop", stop(asked))
                        if heard and asked == "warn":
                            self._stops_done.add(asked)
                            self._warned_after = self._next_seq - 1
                    elif pause and self._pause:
                        self._pause = False
                        await self._hand("pause", pause())
                    elif written and self._written:
                        await self._hand("script", written(self._written.pop(0)))
                    else:
                        break

        telling = asyncio.create_task(tell())
        try:
            while True:
                await self._wake.wait()
                self._wake.clear()
                try:
                    self._advice = await self.report_once() or self._advice
                except Exception as error:  # an answer that is not what it should be
                    logger.warning(
                        "platform answer not read", extra={"error": type(error).__name__}
                    )
                if self.gone:
                    if gone:
                        await self._hand("gone", gone())
                    return
                self._told.set()
                if self._pending:
                    await asyncio.sleep(REPORT_RETRY_SECONDS)
                    self._wake.set()
        finally:
            telling.cancel()
            await asyncio.gather(telling, return_exceptions=True)

    async def _hand[T](self, what: str, done: Awaitable[T]) -> T | None:
        """Waits for what the tutor does with something the platform sent, and
        returns what it says of it. What fails there is logged, by its type,
        and ends there."""
        try:
            return await done
        except asyncio.CancelledError:
            task = asyncio.current_task()
            if task is None or task.cancelling():
                raise
            # Something it waited for was cancelled, not this.
            logger.warning("the platform's word was not taken", extra={"what": what})
        except Exception as error:
            logger.warning(
                "the platform's word was not taken",
                extra={"what": what, "error": type(error).__name__},
            )

    async def end(self, measures: Mapping[str, float | str] | None = None) -> None:
        """Reports what is left and closes the session, with the agent's own
        numbers about it (how long it lasted, what the model used) and the
        name of the provider that heard it."""
        # Flags first, also for a session the platform refused already: what a
        # gate stopped is what the team must hear of. Tried at once, not after
        # the sender's pause, and for a bounded time; one a gate raises
        # meanwhile goes too. A flag the sender was sending is sent again with
        # its number, which the platform keeps once.
        self._ending = True
        if self._flag_sender is not None:
            self._flag_sender.cancel()
            await asyncio.gather(self._flag_sender, return_exceptions=True)
        try:
            async with asyncio.timeout(END_FLUSH_TIMEOUT_SECONDS):
                await self._send_flags()
        except TimeoutError:
            logger.warning(
                "session ended with unsent flags", extra={"flags": len(self._pending_flags)}
            )
        if self.gone:
            # Refused already: no turns to flush and nobody to tell.
            await self._close()
            return
        try:
            async with asyncio.timeout(END_FLUSH_TIMEOUT_SECONDS):
                while self._pending:
                    await self.report_once()
                    if self._pending:
                        await asyncio.sleep(REPORT_RETRY_SECONDS)
        except TimeoutError:
            logger.warning(
                "session ended with unreported turns", extra={"turns": len(self._pending)}
            )
        body: dict[str, Any] = {"end_reason": "error"} if self._pending else {}
        if self.end_reason and not self._pending:
            body = {"end_reason": self.end_reason}
        if measures:
            body["metrics"] = dict(measures)
        await self._call("POST", "/v1/agent/session/end", body, REPORT_TIMEOUT_SECONDS)
        await self._close()

    async def _close(self) -> None:
        if self._http_session is not None:
            await self._http_session.close()
