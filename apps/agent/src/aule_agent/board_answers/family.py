"""What a family of answers on the board provides (``board_answers``)."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal

if TYPE_CHECKING:
    from ..tutor import Checker

Visual = dict[str, Any]
State = dict[str, Any]


@dataclass(frozen=True)
class Scored:
    """What code found of a response.

    ``right`` is None when there is no verdict: it is no answer yet, as Khan
    Academy's Perseus scores an empty or incomplete response "invalid" rather
    than wrong, or nothing could check it. ``placed`` says what the student
    did, in English, for the model: «placed the point at 3/4», never the
    answer. ``told`` is what to tell the student about it, never the answer
    either: Perseus's message for the answer it matched, «write it as a
    fraction», «simplify it». ``reported`` is the fact the platform keeps with
    the turn for the session's review (``claims.reported``: an expression,
    what they gave for it, right), or None when the platform could not work it
    out again (``apps/platform/src/exercise.rs``, ``verify_result``).
    """

    right: bool | None
    placed: str
    reported: dict[str, object] | None = None
    told: str | None = None


class Refused(ValueError):
    """A response that is not taken: ``malformed`` (not the contract's, or a
    state the drawing cannot hold), ``stale`` (for another drawing or revision)
    or ``closed`` (the drawing was already answered right)."""

    def __init__(self, reason: Literal["malformed", "stale", "closed"]) -> None:
        super().__init__(reason)
        self.reason: Literal["malformed", "stale", "closed"] = reason


def _no_text(_: State) -> str:
    return ""


def _no_review(_: Visual, __: State, ___: Scored) -> dict[str, object]:
    return {}


@dataclass(frozen=True)
class Family:
    """One kind and mode of answer.

    ``problems(visual)``: why a visual that passed the contract, with its
    ``respond`` and ``answer``, cannot be answered as it says; each message
    starts with its field, as ``visuals.problems`` does.

    ``score(visual, state)``: the verdict on a state of the contract's variant,
    in code and exactly; raises ``Refused("malformed")`` for one the drawing
    cannot hold. It is synchronous, and also the shape check of every response
    read (``Open.read``).

    ``typed(state)``: any free text the student typed in it, which passes the
    input gates before it is judged; empty when the family has none.

    ``judge(visual, state, checker)``: for a family whose verdict needs the
    platform (Perseus's numeric and expression scoring lives in its Rust
    checker), awaited instead of ``score`` once the shape passed. ``checker`` is
    None in a session without the platform: there is then no verdict.

    ``vetted(visual, checker)``: awaited when the drawing is about to be shown,
    for what only the platform can tell of the answer (one that does not
    parse, or should be simplified and is not, which Perseus's own parsing
    refuses); like ``problems``, each message starts with its field.

    ``review(visual, state, scored)``: what the page may show once a response
    was taken (Perseus's review mode: the rationales of the options), merged
    into the RPC's reply. It must not give the answer away to a wrong one.
    """

    problems: Callable[[Visual], list[str]]
    score: Callable[[Visual, State], Scored]
    typed: Callable[[State], str] = _no_text
    judge: Callable[[Visual, State, Checker | None], Awaitable[Scored]] | None = None
    vetted: Callable[[Visual, Checker | None], Awaitable[list[str]]] | None = None
    review: Callable[[Visual, State, Scored], dict[str, object]] = _no_review
