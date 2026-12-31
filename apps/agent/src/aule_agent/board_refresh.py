"""«Actualizar pizarra»: whether the board shows what the tutor is asking.

The page's button asks the tutor (contracts/board/refresh.v1.schema.json), and the
tutor answers in code wherever it can (``Tutor.refresh_board``): its last drawing goes
up again when the screen does not have it, a computation it asked goes up written, and
only what code cannot draw is asked of the model, once in a while. Nothing here is a
turn of the student's.

What the tutor said is compared with its last drawing by their numbers and words
(``shows``). A board that is behind and is told to be right is the very thing the
student complains of, so what code cannot tell is "unsure", for the model to look at.

Pure: no IO, and nothing here logs.
"""

import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Literal

from . import answers, asking, backing, board, visuals
from .closing import plain

# The page's call when the student taps the button (worker.py).
RPC = "board_refresh"
# How long the words of a reply being made are waited for: the page waits 6 seconds in all.
WORDS_SECONDS = 2.5
# Taps within this time of one that asked the model do not ask it again.
MODEL_EVERY_SECONDS = 12.0

State = Literal["sent", "asked", "current", "unavailable"]
Shows = Literal["yes", "no", "unsure"]

NOTE = (
    "The student tapped «Refresh board»: they may not see what you asked last. They said "
    "nothing: judge no answer. With show, put exactly what you asked last on the board and "
    "nothing new. If the board already shows it, or it needs no drawing, leave the board. "
    "Then ask that same question again in one short sentence."
)
# What the model reads when it checks or poses something in that reply.
ONLY_THE_BOARD = "The student only refreshed the board: check and pose nothing. Use show."


@dataclass
class Sent:
    """The drawing the tutor put up last, though the screen may not have
    taken it: the change as the screen gets it, the drawing with its answer if
    it has one, the turn it was for, and the revision it went up with, None
    until the screen confirms it."""

    change: dict[str, Any]
    drawn: dict[str, Any]
    turn: object
    revision: str | None = None

    @property
    def up(self) -> dict[str, Any]:
        """What the student can see of it: the drawing without its answer."""
        return self.change.get("replace") or self.drawn


def held(payload: str) -> str | None:
    """The revision of the drawing the page has, "" with none; None when the
    payload is no request of the contract."""
    try:
        raw = json.loads(payload) if len(payload) <= 256 else None
    except ValueError:
        return None
    if not isinstance(raw, dict) or not board.validator("refresh").is_valid(raw):
        return None
    return raw.get("revision")


def reply(state: State) -> str:
    return json.dumps({"board": state})


def card(said: str, language: str) -> dict[str, Any] | None:
    """The computation the tutor asked, written as an exercise. None for
    anything else: a story's computation is for the student to find."""
    asked = answers.asked_computation(said, language)
    return {"kind": "exercise", "lines": [f"{asked} = ?"]} if asked else None


def shows(
    drawn: Mapping[str, Any] | None,
    said: str,
    language: str,
    *,
    exercise: str = "",
    fresh: bool = False,
) -> Shows:
    """Whether ``drawn``, the tutor's last drawing, shows what it asked last
    in ``said``. ``exercise`` is the one open, for a question that names no
    number of its own («¿Cuánto te sale?»), and ``fresh`` that the drawing went
    up with that same reply. "yes" too when nothing is asked."""
    if _tells_of_another(drawn, said, language):
        return "no"
    computation = answers.asked_computation(said, language)
    question = computation or asking.question(said) or said
    named = _numbers(question, language)
    numbers = named or _numbers(exercise, language)
    if not numbers and not asking.asks(question):
        return "yes"
    if drawn is None:
        return "no" if numbers else "unsure"
    if fresh and computation is None:
        return "yes"
    text = visuals.text_of(dict(drawn))
    up = _numbers(f"{json.dumps(drawn)} ; {text}", language)
    if not named and len(told := _numbers(said, language)) > 1 and told <= up:
        # What leads to the question gives the drawing's own numbers.
        return "yes"
    if not numbers <= up:
        return "no" if computation or (up and numbers.isdisjoint(up)) else "unsure"
    if computation and _writes_another(drawn, computation):
        return "no"
    if numbers and (computation or not named):
        return "yes"
    # The numbers of another problem may all be in a chart: its words are not.
    words = _words(text)
    if words & _words(question) or (numbers and not words):
        return "yes"
    return "unsure"


def _tells_of_another(drawn: Mapping[str, Any] | None, said: str, language: str) -> bool:
    """Whether the tutor told of a drawing that is not the one up: a bar with
    other parts, another time on the clock, or a look at an empty board. Read as
    every reply is before it is said (``backing``)."""
    state = backing.State(
        showing=None if drawn is None else str(drawn["kind"]),
        drawn=drawn,
        screen=True,
        language=language,
        drew=True,
    )
    return any(claim.name in ("look", "drawing") for claim, _ in backing.unbacked(said, state))


def _writes_another(drawn: Mapping[str, Any], computation: str) -> bool:
    """Whether the drawing has computations written and none is the one asked,
    though they have its numbers: 7 × 6 is not 7 + 6."""
    written = [line for line in visuals.lines_of(dict(drawn)) if _OPERATION.search(line)]
    asked = answers.value(computation)
    return bool(written) and all(answers.value(line) not in (None, asked) for line in written)


# An operation as a drawing writes it. A fraction is none: "3/4".
_OPERATION = re.compile(r"\d\s*[-−+×x*·÷:]\s*\d|\d\s+/\s+\d")


def _numbers(text: str, language: str) -> frozenset[str]:
    return frozenset(re.findall(r"\d+", answers.in_digits(text, language)[0]))


# Long words any question may have, whatever it is about.
_OF_ANY_QUESTION = frozenset(
    map(
        answers.stem,
        "cuanto cuantos cuanta cuantas cual cuales como donde cuando quien porque para entre "
        "tiene tienen este esta estos estas esto cada unos unas todo todos toda todas sera seria "
        "puedes crees dime mira ahora aqui pizarra "
        "what which much many does have this that these those there where when with from they "
        "your each every would could think tell look here board".split(),
    )
)


def _words(text: str) -> frozenset[str]:
    """What a text is about: its words of four letters or more, by their stem."""
    stems = {answers.stem(word) for word in re.findall(r"[a-z]{4,}", plain(text))}
    return frozenset(stems - _OF_ANY_QUESTION)
