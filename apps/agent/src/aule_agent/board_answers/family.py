"""What a family of answers on the board provides (``board_answers``)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal


@dataclass(frozen=True)
class Scored:
    """What code found of a response.

    ``right`` is None when it is no answer yet, as Khan Academy's Perseus
    scores an empty or incomplete response "invalid" rather than wrong.
    ``placed`` says what the student did, in English, for the model: «placed
    the point at 3/4», never the answer. ``reported`` is the fact the platform
    keeps with the turn for the session's review (``claims.reported``: an
    expression, what they gave for it, right), or None when the platform could
    not work it out again (``apps/platform/src/exercise.rs``, ``verify_result``).
    """

    right: bool | None
    placed: str
    reported: dict[str, object] | None = None


class Refused(ValueError):
    """A response that is not taken: ``malformed`` (not the contract's, or a
    state the drawing cannot hold), ``stale`` (for another drawing or revision)
    or ``closed`` (the drawing was already answered right)."""

    def __init__(self, reason: Literal["malformed", "stale", "closed"]) -> None:
        super().__init__(reason)
        self.reason: Literal["malformed", "stale", "closed"] = reason


def _no_text(_: dict[str, Any]) -> str:
    return ""


@dataclass(frozen=True)
class Family:
    """One kind and mode of answer.

    ``problems(visual)``: why a visual that passed the contract, with its
    ``respond`` and ``answer``, cannot be answered as it says; each message
    starts with its field, as ``visuals.problems`` does.
    ``score(visual, state)``: the verdict on a state of the contract's variant,
    exactly; raises ``Refused("malformed")`` for one the drawing cannot hold.
    ``typed(state)``: any free text the student typed in it, which passes the
    input gates before it is scored; empty when the family has none.
    """

    problems: Callable[[dict[str, Any]], list[str]]
    score: Callable[[dict[str, Any], dict[str, Any]], Scored]
    typed: Callable[[dict[str, Any]], str] = _no_text
