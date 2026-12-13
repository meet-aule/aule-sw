"""A photo of the homework read into a sheet the student accepts before the
tutor works on it: what a screen asks and what it is told
(``contracts/homework``).

The screen sends the photo as it sends any photo the student chose
(``photos``) and asks, over the RPC ``homework``, to have it read. The photo
passes the gate on what a student shows; a model copies it into a sheet
(``homework_sheet``); the sheet's words pass the gates on what a student says
and on what a screen shows. Only then does the screen get the sheet, as
``proposed``, on the text-stream topic ``aule.homework``, sent to the
participant that asked and to nobody else. The student accepts it, and it
joins the conversation as a turn of their own, or takes another photo, and it
is dropped. A gate that flags, fails or does not answer means no sheet, and a
photo the gate did not pass is never read.

A request carries no word of the homework. To accept is to name a reading by
its number, and the tutor works from the sheet it kept: nothing a screen
sends is shown, said or given to a model as the homework's text.

One photo is read at a time, and ``MAX_READINGS`` in a session. A sheet and
its photo are held in memory only: until the student accepts the sheet or
takes another photo, or for ``PROPOSAL_SECONDS`` when they do neither. The
sheet they accepted is kept, without its photo, for a screen that was
reloaded, until the session ends. Logs carry what was asked, outcomes, where
a photo came from and how long a reading took: never a word of the page, the
photo, or who asked.
"""

import asyncio
import json
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from functools import cache
from typing import Any, Protocol

from jsonschema import Draft202012Validator
from livekit import rtc
from referencing import Registry, Resource

from .events import contracts_dir
from .homework_sheet import Reading, Source
from .moderation import Action, Decision

logger = logging.getLogger("aule.agent.homework_states")

# The RPC a screen asks with, the room's text-stream topic it is told on, and
# the participant attribute that says the tutor reads homework.
RPC = "homework"
TOPIC = "aule.homework"
ATTRIBUTE = "aule.homework"
# The code of the RPC error that answers a payload which is no request of the
# contract: one of the caller's own, outside LiveKit's (1001 to 1999).
NOT_A_REQUEST = 400

# How many photos a session reads: each one is a paid call to the model.
MAX_READINGS = 12
# How long a sheet waits for the student to accept it or take another photo.
PROPOSAL_SECONDS = 180.0
# How long a reading may take from the answer that says it began: the reader
# has 12 s of it (``homework_sheet.TIMEOUT_SECONDS``) and the gates the rest.
# A sheet that comes later is not proposed.
READING_SECONDS = 20.0
# How long the screen that asked is given to take what it is told.
TELL_SECONDS = 5.0
# A request is a few words; anything longer is not one.
MAX_REQUEST_CHARS = 200

# Why a photo that was read gives no sheet, by what its reading found.
_NO_SHEET = {
    "unavailable": "unavailable",
    "unreadable": "unreadable",
    "no_homework": "no_homework",
}


class Desk(Protocol):
    """The tutor, as a reading needs it: its gates, the fixed lines it says
    and its conversation (``tutor.Tutor``)."""

    async def homework_sent(self, photo: rtc.VideoFrame) -> Decision: ...

    async def homework_copied(self, sheet: dict[str, Any]) -> Decision: ...

    def homework_offered(self) -> None: ...

    async def homework_accepted(
        self, sheet: dict[str, Any], photo: rtc.VideoFrame | None
    ) -> Decision: ...


class Transcriber(Protocol):
    """Copies a photo of the homework into a sheet:
    ``homework_sheet.HomeworkTranscriber``."""

    async def read(self, frame: rtc.VideoFrame, *, revision: int, source: Source) -> Reading: ...

    async def close(self) -> None: ...


# The photo of a byte stream, once, with the faces in it covered; None when
# none such arrived (``photos.Photos.take``).
Take = Callable[[str], Awaitable[rtc.VideoFrame | None]]
# Sends one state, as it travels, to one participant of the room.
Tell = Callable[[str, str], Awaitable[None]]


@cache
def _schema(name: str) -> dict[str, Any]:
    path = contracts_dir() / "homework" / f"{name}.v1.schema.json"
    return json.loads(path.read_text(encoding="utf-8"))


@cache
def _validator(name: str) -> Draft202012Validator:
    # A state refers to the sheet by its file's name.
    sheet = _schema("sheet")
    registry = Registry().with_resources([(sheet["$id"], Resource.from_contents(sheet))])
    return Draft202012Validator(_schema(name), registry=registry)


def request_from(payload: str) -> dict[str, Any] | None:
    """What a screen asks, or None when the payload is not a request of the
    contract. Never raises: the payload is whatever a browser sent."""
    if len(payload) > MAX_REQUEST_CHARS:
        return None
    try:
        request = json.loads(payload)
    except (ValueError, RecursionError):
        return None
    if not _validator("request").is_valid(request):
        return None
    # JSON Schema counts 1.0 as an integer; a reading's number is one.
    if type(request.get("revision", 0)) is not int:
        return None
    return request


def encoded(state: dict[str, Any]) -> str:
    """A state as it travels. Raises for one the contract does not take: no
    such state is ever sent."""
    if not _validator("state").is_valid(state):
        raise ValueError("not a state of the contract")
    return json.dumps(state, ensure_ascii=False, separators=(",", ":"))


def _failed(reason: str, revision: int | None = None) -> dict[str, Any]:
    state: dict[str, Any] = {"state": "failed", "reason": reason}
    if revision is not None:
        state["revision"] = revision
    return state


def _reason(decision: Decision) -> str:
    """Why a gate's decision gives no sheet, in the contract's words: it could
    not tell, which is never read as safe, or it set the photo or its words
    aside."""
    return "unavailable" if decision.action is Action.UNAVAILABLE else "declined"


@dataclass
class _Held:
    """One reading, for as long as anything of it is held."""

    revision: int
    # Who asked for it, and is told what becomes of it.
    asker: str
    source: Source
    # With the faces in it covered. Dropped with the reading, and once the
    # sheet is accepted.
    photo: rtc.VideoFrame | None
    began: float
    sheet: dict[str, Any] | None = None
    task: asyncio.Task[None] | None = None
    # While the model copies the page the reading can be stopped at once. Not
    # once its words are with the gates: a fixed line they say is said whole.
    copying: bool = False
    # Drops the sheet when the student answers nothing.
    left: asyncio.TimerHandle | None = None


class Readings:
    """The readings of one session: one at a time, each with its number."""

    def __init__(
        self,
        *,
        take: Take,
        tutor: Desk,
        transcriber: Callable[[], Transcriber],
        tell: Tell,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._take = take
        self._tutor = tutor
        # Made at the first photo: most sessions read none.
        self._new_transcriber = transcriber
        self._transcriber: Transcriber | None = None
        self._tell = tell
        self._clock = clock
        # How many readings have begun: the number of the last one.
        self._revision = 0
        # Whether a photo is on its way to a sheet, from the request that
        # names it to the sheet or the failure.
        self._busy = False
        self._reading: _Held | None = None
        self._proposed: _Held | None = None
        # The sheet the tutor works on, for a screen that asks where things stand.
        self._approved: dict[str, Any] | None = None
        # The student accepts or retakes one thing at a time.
        self._deciding = asyncio.Lock()
        self._telling: set[asyncio.Task[None]] = set()

    async def asked(self, request: dict[str, Any], asker: str) -> str:
        """Answers one request of a screen (``request_from``) with the state
        it is told, as it travels. What takes longer than an answer may
        follows on ``TOPIC``, to ``asker`` alone."""
        action = request["action"]
        if action == "sync":
            state = self._now()
        elif action == "read":
            state = await self._read(request["stream"], request["source"], asker)
        else:
            async with self._deciding:
                if action == "approve":
                    state = await self._approve(request["revision"])
                else:
                    state = self._retake(request["revision"])
        # What was asked and what came of it: never a word of a sheet.
        logger.info(
            "homework asked",
            extra={"action": action, "state": state["state"], "reason": state.get("reason", "")},
        )
        return encoded(state)

    def _now(self) -> dict[str, Any]:
        if self._reading is not None:
            return {"state": "reading", "revision": self._reading.revision}
        if self._proposed is not None and self._proposed.sheet is not None:
            held = self._proposed
            return {"state": "proposed", "revision": held.revision, "sheet": held.sheet}
        if self._approved is not None:
            sheet = self._approved
            return {"state": "approved", "revision": sheet["revision"], "sheet": sheet}
        return {"state": "none"}

    async def _read(self, stream: str, source: Source, asker: str) -> dict[str, Any]:
        """Takes the photo a screen has just sent and begins to read it, once
        it passed the gate on what a student shows. The answer says the
        reading began, or why it did not."""
        if self._busy or self._deciding.locked():
            return _failed("busy")
        if self._revision >= MAX_READINGS:
            return _failed("limit")
        self._busy = True
        held: _Held | None = None
        try:
            # A sheet still waiting for the student gives way to the photo
            # that comes after it.
            self._drop(self._proposed)
            photo = await self._take(stream)
            if photo is None:
                return _failed("no_photo")
            seen = await self._tutor.homework_sent(photo)
            if not seen.allowed:
                # Never read: the model that copies a page gets no photo the
                # gate did not pass.
                return _failed(_reason(seen))
            self._revision += 1
            held = _Held(self._revision, asker, source, photo, self._clock())
            self._reading = held
            held.task = asyncio.create_task(self._copy(held))
            return {"state": "reading", "revision": held.revision}
        except asyncio.CancelledError:
            raise
        except Exception as error:
            # The type only: an error may quote what was sent.
            logger.warning("homework photo not taken", extra={"error": type(error).__name__})
            return _failed("unavailable")
        finally:
            if held is None:
                self._busy = False

    async def _copy(self, held: _Held) -> None:
        """Copies the photo into a sheet and puts the sheet's words through
        the gates; then the screen that asked is told: the sheet, or why
        there is none. Never raises."""
        reason: str | None = "unavailable"
        sheet: dict[str, Any] | None = None
        try:
            if self._transcriber is None:
                self._transcriber = self._new_transcriber()
            assert held.photo is not None
            held.copying = True
            read = await self._transcriber.read(
                held.photo, revision=held.revision, source=held.source
            )
            held.copying = False
            if self._reading is not held:
                # Retaken meanwhile: nothing of it is judged, shown or kept.
                return
            sheet = read.sheet
            if sheet is None:
                reason = _NO_SHEET.get(read.outcome, "unavailable")
            else:
                shown = await self._tutor.homework_copied(sheet)
                if not shown.allowed:
                    reason = _reason(shown)
                elif self._clock() - held.began > READING_SECONDS:
                    reason = "unavailable"
                else:
                    reason = None
        except asyncio.CancelledError:
            raise
        except Exception as error:
            # The type only: an error may quote the page.
            logger.warning("homework not read", extra={"error": type(error).__name__})
            reason = "unavailable"
        finally:
            held.copying = False
            self._busy = False
        # The outcome, where the photo came from and the time: nothing of the page.
        logger.info(
            "homework reading",
            extra={
                "outcome": reason or "proposed",
                "source": held.source,
                "revision": held.revision,
                "left": self._reading is not held,
                "duration_ms": round((self._clock() - held.began) * 1000),
            },
        )
        if self._reading is not held:
            return
        self._reading = None
        if reason is not None or sheet is None:
            held.photo = None
            await self._told(held.asker, _failed(reason or "unavailable", held.revision))
            return
        held.sheet = sheet
        self._proposed = held
        held.left = asyncio.get_running_loop().call_later(PROPOSAL_SECONDS, self._left, held)
        await self._told(
            held.asker, {"state": "proposed", "revision": held.revision, "sheet": sheet}
        )
        if self._proposed is held:
            self._tutor.homework_offered()

    async def _approve(self, revision: int) -> dict[str, Any]:
        """The student accepts the sheet of this reading: the tutor takes it
        into the conversation, from what it kept. Called with ``_deciding``."""
        held = self._proposed
        if held is None or held.sheet is None or held.revision != revision:
            if self._approved is not None and self._approved["revision"] == revision:
                # Said twice: it is accepted, and nothing happens again.
                return {"state": "approved", "revision": revision}
            return _failed("stale")
        if held.left is not None:
            held.left.cancel()
        try:
            taken = await self._tutor.homework_accepted(held.sheet, held.photo)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logger.warning("homework not accepted", extra={"error": type(error).__name__})
            taken = Decision(Action.UNAVAILABLE)
        finally:
            # Accepted or not, the sheet is not waiting any more and its photo goes.
            self._drop(held)
        if not taken.allowed:
            return _failed(_reason(taken), revision)
        self._approved = held.sheet
        return {"state": "approved", "revision": revision}

    def _retake(self, revision: int) -> dict[str, Any]:
        """The student wants another photo: the reading of this number and
        its photo are dropped, read already or not. Called with ``_deciding``."""
        held = self._reading
        if held is not None and held.revision == revision:
            self._reading = None
            held.photo = None
            if held.copying and held.task is not None:
                held.task.cancel()
            return {"state": "discarded", "revision": revision}
        held = self._proposed
        if held is not None and held.revision == revision:
            self._drop(held)
            return {"state": "discarded", "revision": revision}
        return _failed("stale")

    def _drop(self, held: _Held | None) -> None:
        """The sheet that was waiting is no longer held, nor its photo."""
        if held is None or self._proposed is not held:
            return
        self._proposed = None
        held.photo = None
        if held.left is not None:
            held.left.cancel()
            held.left = None

    def _left(self, held: _Held) -> None:
        """The student neither accepted the sheet nor took another photo in
        time: it is dropped, and the screen that asked is told."""
        if self._proposed is not held:
            return
        self._drop(held)
        logger.info("homework sheet left unanswered", extra={"revision": held.revision})
        task = asyncio.create_task(
            self._told(held.asker, {"state": "discarded", "revision": held.revision})
        )
        self._telling.add(task)
        task.add_done_callback(self._telling.discard)

    async def _told(self, asker: str, state: dict[str, Any]) -> None:
        """Tells the screen that asked. A state that does not arrive costs
        nothing held here: a screen can ask where things stand. Never raises."""
        try:
            async with asyncio.timeout(TELL_SECONDS):
                await self._tell(encoded(state), asker)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            # The state's name and the error's type: never the sheet.
            logger.warning(
                "homework state not sent",
                extra={"state": state["state"], "error": type(error).__name__},
            )

    async def close(self) -> None:
        """The session is over: nothing of a photo or a sheet is kept."""
        tasks = list(self._telling)
        for held in (self._reading, self._proposed):
            if held is None:
                continue
            held.photo = None
            if held.left is not None:
                held.left.cancel()
            if held.task is not None:
                tasks.append(held.task)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._reading = self._proposed = self._approved = None
        if self._transcriber is not None:
            await self._transcriber.close()
