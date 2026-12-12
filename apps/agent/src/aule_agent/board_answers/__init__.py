"""How a student answers on the board (``contracts/board/answer.v1.schema.json``).

A visual may carry ``respond``, what the student can do on it, and ``answer``,
the right response, shaped as the ``state`` of the student's own. The answer
is the tutor's alone: ``public`` takes it off before the drawing goes to a
screen. The screen keeps what the student does, puts it in every board view
and sends it with the RPC ``board_answer`` when they tap «Listo»; ``read``
takes it only for the drawing that is up, at the revision it went up with,
and its family scores it in code, exactly. The model is told the verdict in
words, as the output of a check (``told``), and never judges it itself.

A family of answers is a module here with a ``Family`` and one line in
``FAMILIES``; in the contract, its ``respond`` in visual.v1 and its variant of
``state`` in answer.v1. The page has the same: a widget and one line
(apps/playground/web/src/widgets/index.ts).
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from functools import cache
from typing import TYPE_CHECKING, Any, Literal

from jsonschema import Draft202012Validator

from ..events import contracts_dir
from . import (
    arrange,
    blanks,
    coordinate_plane,
    exercise,
    expression,
    graded_group,
    label_image,
    matrix,
    number_line,
    numeric_input,
    plot,
    table,
)
from .family import Family, Refused, Scored

if TYPE_CHECKING:
    from ..tutor import Checker

__all__ = ["FAMILIES", "Family", "Open", "Refused", "Response", "Scored"]

# The page's call when the student taps «Listo» (worker.py).
RPC = "board_answer"
# A response is a few numbers; anything longer is no response.
MOST_CHARS = 4096

FAMILIES: dict[tuple[str, str], Family] = {
    ("categorizer", "arrange"): arrange.CATEGORIZER,
    ("matcher", "arrange"): arrange.MATCHER,
    ("orderer", "arrange"): arrange.ORDERER,
    ("sorter", "arrange"): arrange.SORTER,
    ("number_line", "point"): number_line.POINT,
    ("number_line", "inequality"): number_line.INEQUALITY,
    ("exercise", "choice"): exercise.CHOICE,
    ("exercise", "choices"): exercise.CHOICES,
    ("exercise", "blanks"): blanks.BLANKS,
    ("plot", "values"): plot.VALUES,
    **coordinate_plane.FAMILIES,
    ("expression", "typed"): expression.TYPED,
    ("matrix", "cells"): matrix.CELLS,
    ("numeric_input", "typed"): numeric_input.TYPED,
    ("table", "cells"): table.CELLS,
    ("table", "rows"): table.ROWS,
    ("graded_group", "choice"): graded_group.CHOICE,
    ("label_image", "label"): label_image.LABEL,
    ("label_image", "labels"): label_image.LABELS,
}
# What only the tutor may know of a visual: never sent to a screen. The
# rationales of an exercise's options reach the page in the RPC's reply,
# once it was answered right (``Family.review``).
PRIVATE = ("answer", "rationales")

Reason = Literal["malformed", "stale", "closed"]


@cache
def schema() -> dict[str, Any]:
    path = contracts_dir() / "board" / "answer.v1.schema.json"
    return json.loads(path.read_text(encoding="utf-8"))


@cache
def _validator() -> Draft202012Validator:
    return Draft202012Validator(schema())


def key(visual: dict[str, Any]) -> tuple[str, str] | None:
    """The family a visual's ``respond`` asks for, or None when it takes no answer."""
    respond = visual.get("respond")
    if not isinstance(respond, dict) or not isinstance(respond.get("mode"), str):
        return None
    return str(visual.get("kind")), respond["mode"]


def named(pair: tuple[str, str]) -> str:
    """How the page names a family when it says which it takes: «number_line.point»."""
    return ".".join(pair)


def problems(visual: dict[str, Any]) -> list[str]:
    """Why a visual that passed the contract cannot be answered as it says: an
    answer the student could not reach on the drawing, or one the drawing gives
    away. Empty for a visual that takes no answer. Each names its field."""
    pair = key(visual)
    if pair is None:
        return []
    family = FAMILIES.get(pair)
    if family is None:
        return [f"respond: {pair[0]} takes no {pair[1]} answer."]
    return family.problems(visual)


async def vetted(visual: dict[str, Any], checker: Checker | None) -> list[str]:
    """What only the platform can tell of the answer of a visual that passed
    ``problems``, asked when it is about to be shown; empty when its family
    asks nothing."""
    pair = key(visual)
    family = FAMILIES.get(pair) if pair is not None else None
    if family is None or family.vetted is None:
        return []
    return await family.vetted(visual, checker)


def public(visual: dict[str, Any], takes: frozenset[str]) -> dict[str, Any]:
    """The visual as a screen may get it: without what only the tutor knows,
    and without ``respond`` when that screen cannot take that answer (``takes``,
    the families it said it takes), so it is drawn to be answered by voice."""
    shown = {name: value for name, value in visual.items() if name not in PRIVATE}
    pair = key(visual)
    if pair is not None and named(pair) not in takes:
        del shown["respond"]
    return shown


@dataclass(frozen=True)
class Response:
    """A response the screen sent, read against the drawing that is up."""

    state: dict[str, Any]
    submitted: bool


@dataclass
class Open:
    """The drawing up that takes an answer, with its answer, from the moment
    the screen confirmed it at ``revision`` until another drawing replaces it.
    ``told`` is the last response the model was told of, so a turn read by
    voice tells only what changed; ``closed``, that it was answered right."""

    visual: dict[str, Any]
    revision: str
    told: tuple[str, bool] | None = None
    closed: bool = False
    family: Family = field(init=False)

    def __post_init__(self) -> None:
        pair = key(self.visual)
        if pair is None or pair not in FAMILIES:
            raise ValueError("this visual takes no answer")
        self.family = FAMILIES[pair]

    def read(self, raw: object) -> Response:
        """The response in ``raw`` for this drawing. Fails closed: anything
        that is not one of the contract's, or not of this drawing, at its
        revision, or a state this drawing cannot hold, raises ``Refused``."""
        if not isinstance(raw, dict) or not _validator().is_valid(raw):
            raise Refused("malformed")
        if raw["revision"] != self.revision or (raw["kind"], raw["mode"]) != key(self.visual):
            raise Refused("stale")
        if self.closed:
            raise Refused("closed")
        # Raises Refused("malformed") for a state that is not on this drawing.
        self.family.score(self.visual, raw["state"])
        return Response(raw["state"], raw["submitted"])

    async def judged(self, response: Response, checker: Checker | None) -> Scored:
        """The verdict on a response ``read`` took: the family's judge when it
        needs the platform, else its own score."""
        if self.family.judge is not None:
            return await self.family.judge(self.visual, response.state, checker)
        return self.family.score(self.visual, response.state)

    def review(self, response: Response, scored: Scored) -> dict[str, object]:
        """What the page may show now that the response was taken."""
        return self.family.review(self.visual, response.state, scored)

    def typed(self, response: Response) -> str:
        """Free text the student typed in it, which must pass the input gates
        before it is scored. None of today's families has any."""
        return self.family.typed(response.state)

    def tell(self, response: Response) -> bool:
        """Whether the model has yet to hear of this response; marks it heard."""
        heard = (json.dumps(response.state, sort_keys=True), response.submitted)
        if heard == self.told:
            return False
        self.told = heard
        return True


def told(scored: Scored, *, submitted: bool) -> str:
    """What the model reads of a response, as the output of a check: what the
    student did and whether it is right, never the answer when it is not."""
    sent = "and sent it" if submitted else "and has not sent it yet"
    if scored.right is None:
        verdict = "no verdict, it is not an answer that can be judged yet"
    elif scored.right:
        verdict = "right; tell them now that it is right"
    else:
        verdict = "the answer is not there; do not say where it is, help them look again"
    words = f"Checked in code, exactly. On the board the student {scored.placed} {sent}: {verdict}."
    return f"{words} Tell them: {scored.told}" if scored.told else words


def reply(
    *,
    accepted: bool,
    open_: bool,
    reason: Reason | None = None,
    review: Mapping[str, object] | None = None,
) -> str:
    """The RPC's answer to the page: whether the response was taken, and
    whether the drawing still takes another (not once it was answered right),
    with what the family lets the page show of a taken one (``review``)."""
    message: dict[str, object] = {**(review or {}), "accepted": accepted, "open": open_}
    if reason is not None:
        message["reason"] = reason
    return json.dumps(message)


# The page's words for the turn «Listo» makes, as «Mira mi trabajo.» for the
# button that shows work: the student said nothing, and the turn needs words.
SENT = {
    "es": "Listo, ya puse mi respuesta en la pizarra.",
    "en": "Done, my answer is on the board.",
}
