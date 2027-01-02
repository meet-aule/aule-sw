"""What the session engine wrote for the tutor to say.

The engine decides a session: the question to ask, the hint that is due, what
to say when an answer is right or wrong, when to stop. Its words were written
and read by people, so they are said as they are: no model writes them, no
model is asked. The model only speaks when the student leaves the script, to
ask something or to talk.
"""

from dataclasses import dataclass
from typing import Any, Literal, Protocol

from . import choices, visuals
from .homework import Reading
from .practice_help import Guidance
from .review import Question, Rest, questions_from, rest_from

# The longest line that is said. A line of the script is a sentence or two.
MAX_LINE_CHARS = 1200
# One answer can carry a worked example step by step and the next question
# after it; the cap is there for an answer gone wrong, not for a long one.
MAX_LINES = 24

# What the engine may have the tutor do: read a photo of the homework, from the
# greeting on if it will ask for one, or the homework itself, worked through with
# the student one exercise at a time.
Awaits = Literal["homework_photo", "homework"]
AWAITS: tuple[Awaits, ...] = ("homework_photo", "homework")


@dataclass(frozen=True)
class Line:
    """One thing the tutor says, and what goes on the screen with it."""

    say: str
    show: dict[str, Any] | None = None
    # The line may repeat the student's own words. Those are not the engine's,
    # so it is judged before it is said, like anything a model writes.
    echoes: bool = False
    # What the student can tap under it once it has been said (``choices``):
    # the engine's own words, as its lines are.
    choices: dict[str, Any] | None = None
    # A model may word this one instead; it is said as written when it cannot
    # (a first meeting's question about a story, ``interview.followup``).
    reword: bool = False
    # A standing notice of a first meeting (who Aule is and what is kept, what
    # the student may say at any time): said like any other, and a screen is
    # told so it can show it apart from the conversation (``notice``).
    notice: bool = False


@dataclass(frozen=True)
class Reply:
    """The engine's answer to what the student said.

    ``lines`` are said as written. With ``converse`` the model then answers the
    student within those rules. In a guided first meeting this field instead
    names the interview stage allowed to answer one aside. Without it the turn
    is over and the model is not called.
    """

    lines: tuple[Line, ...] = ()
    converse: str | None = None
    # The engine ended the session: after these lines nothing follows.
    closed: bool = False
    # What the engine takes now besides words; None for nothing in particular.
    awaits: Awaits | None = None
    # The engine's own activity is over while the room stays open: its rules
    # then ask the model for a goodbye, which is said (``closing``).
    over: bool = False
    # The engine owns hints and measurements. Older platforms leave them to it.
    board_help: Literal["off", "identify", "explain"] = "off"
    # The engine's own check found the answer right, in a stage that tells the
    # student so: the screen is told before the lines are said (``right_answer``).
    right: bool = False
    # Set only by the practice client after checking the reply revision.
    resume: bool = False
    # Nothing was taken from words said before the pending question was heard:
    # the lines only ask it again.
    again: bool = False
    guidance: Guidance | None = None
    # Set only by the practice client: these lines open a class nobody has
    # spoken in, so the tutor says hello, and that it is an AI, before them.
    greets: bool = False


class Engine(Protocol):
    """The engine, as the tutor sees it: the platform."""

    def opening(self) -> Reply: ...

    async def said(
        self, text: str, *, unheard: bool = False, early: bool = False
    ) -> Reply | None: ...

    async def homework(self, report: Reading) -> Reply | None: ...


@dataclass(frozen=True)
class Reviewed:
    """The question of the student's exam a session opens on: its drawing,
    when it has one, the words to read with it when the drawing does not have
    them, and whether the student answered it or said they did not know it.
    With it, every question the session goes over (``review``), from a platform
    that sends them, and the numbers of the ``rest`` of the sheet."""

    show: dict[str, Any] | None
    reads: str = ""
    answered: bool = True
    questions: tuple[Question, ...] = ()
    rest: Rest = Rest()


def reviewed_from(value: object) -> Reviewed | None:
    """What the platform sent of that question; None in a session that goes
    over no exam. One that cannot be drawn is still what the session is about:
    until 2026-12-30 such a session opened asking how their day went."""
    if not isinstance(value, dict):
        return None
    show, reads = value.get("show"), value.get("reads")
    drawable = isinstance(show, dict) and not visuals.problems(show)
    readable = isinstance(reads, str) and len(reads) <= MAX_LINE_CHARS
    return Reviewed(
        show=show if drawable else None,
        reads=reads.strip() if readable else "",
        answered=value.get("answered") is not False,
        questions=questions_from(value.get("questions")),
        rest=rest_from(value.get("rest")),
    )


def lines_from(value: object) -> tuple[Line, ...]:
    """The lines in something the platform sent. Anything malformed is left out:
    a broken line is never said and never stops the others."""
    if not isinstance(value, list):
        return ()
    lines = []
    for item in value[:MAX_LINES]:
        if not isinstance(item, dict):
            continue
        say = item.get("say")
        if not isinstance(say, str) or not say.strip() or len(say) > MAX_LINE_CHARS:
            continue
        show = item.get("show")
        drawable = isinstance(show, dict) and not visuals.problems(show)
        offered = item.get("choices")
        tappable = isinstance(offered, dict) and not choices.problems(offered)
        lines.append(
            Line(
                say=say.strip(),
                show=show if drawable else None,
                # Anything but a plain "no" is taken as "it may".
                echoes=item.get("echoes") is not False,
                choices=offered if tappable else None,
                reword=item.get("reword") is True,
                notice=item.get("notice") is True,
            )
        )
    return tuple(lines)


def reply_from(value: object) -> Reply | None:
    """The reply in the platform's answer, or None when it has nothing to say
    and the turn is the model's. What the engine waits for comes with what
    it says; anything but a value it is known to wait for is nothing."""
    if not isinstance(value, dict):
        return None
    lines = lines_from(value.get("lines"))
    converse = value.get("converse")
    rules = converse.strip() if isinstance(converse, str) and converse.strip() else None
    closed = value.get("closed") is True
    if not lines and rules is None and not closed:
        return None
    awaits = next((known for known in AWAITS if value.get("awaits") == known), None)
    over = value.get("over") is True
    help_mode = value.get("board_help")
    return Reply(
        lines=lines,
        converse=rules,
        closed=closed,
        awaits=awaits,
        over=over,
        board_help=help_mode if help_mode in ("identify", "explain") else "off",
        # Anything but a plain "yes" is taken as "no".
        right=value.get("right") is True,
        again=value.get("again") is True,
    )
