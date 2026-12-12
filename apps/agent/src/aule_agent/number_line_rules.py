"""How a student's answer on a number line is scored, as Khan Academy's Perseus
scores its number line (perseus-score's ``scoreNumberLine``), ported.

A student places a point, or on an inequality a point and a ray: an open or
filled dot and the side the ray goes to, as a relation to the point's number
(``lt``, ``le``, ``ge``, ``gt``; ``eq`` is a plain point). With the tick
controller they also choose how many equal divisions the line has, within the
drawing's range, and the point stops on the ticks of those divisions and on
``snap`` equal places between two of them, as Perseus's
``snapNumLinePosition`` does. The answer is right when the point is at the
right number with the right relation, whatever the divisions, as Perseus
scores it.

Exact: a number is read as the decimal it was written as (0.1 is 1/10), and
two numbers are the same within Perseus's tolerance (kmath's
``DEFAULT_TOLERANCE``, 1e-9, ``knumber.equal``), for a third that no decimal
writes. Nothing here is judged by a model.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from fractions import Fraction
from typing import Literal

Rel = Literal["eq", "lt", "le", "ge", "gt"]
RELATIONS: tuple[Rel, ...] = ("lt", "le", "eq", "ge", "gt")
# Perseus's two buttons on an inequality: one turns the ray to the other side,
# the other opens or fills the dot. Neither changes a plain point.
REVERSED: dict[Rel, Rel] = {"eq": "eq", "lt": "gt", "le": "ge", "ge": "le", "gt": "lt"}
TOGGLED: dict[Rel, Rel] = {"eq": "eq", "lt": "le", "le": "lt", "ge": "gt", "gt": "ge"}
# The dot is open when the number itself is not in the set.
OPEN: frozenset[Rel] = frozenset({"lt", "gt"})
# What an inequality starts as, before the student touches it: a filled dot
# with the ray to the right, as Perseus's ``getStartUserInput``.
START_REL: Rel = "ge"
# How many places between two ticks the point stops at when the drawing does
# not say: the ticks and the halves, Perseus's editor's default.
SNAP = 2
TOLERANCE = Fraction(1, 10**9)
SIGNS: dict[Rel, str] = {"eq": "=", "lt": "<", "le": "≤", "ge": "≥", "gt": ">"}


def exact(number: float) -> Fraction:
    """The number as it was written: 0.1 is 1/10, not the float nearest it."""
    if isinstance(number, int):
        return Fraction(number)
    return Fraction(repr(float(number)))


def same(a: Fraction, b: Fraction) -> bool:
    """Perseus's ``knumber.equal``: the same number within its tolerance."""
    return abs(a - b) < TOLERANCE


@dataclass(frozen=True)
class Line:
    """A line from ``start`` to ``end`` cut into ``divisions`` equal parts,
    whose point stops at ``snap`` equal places in each."""

    start: Fraction
    end: Fraction
    divisions: int
    snap: int = SNAP

    @property
    def unit(self) -> Fraction:
        return (self.end - self.start) / (self.divisions * self.snap)

    @property
    def places(self) -> int:
        return self.divisions * self.snap + 1

    def value(self, place: int) -> Fraction:
        return self.start + place * self.unit

    def place(self, number: Fraction) -> int | None:
        """Which stop ``number`` is, from 0 at the left, or None when the point cannot stand there."""
        nearest = round((number - self.start) / self.unit)
        if 0 <= nearest < self.places and same(self.value(nearest), number):
            return nearest
        return None

    def snapped(self, number: Fraction) -> Fraction:
        """Where the point lands when dragged or typed to ``number``: kept on
        the line, then at the nearest stop, halves rounded up, as JavaScript's
        ``Math.round`` in Perseus's ``snapNumLinePosition``."""
        kept = min(max(number, self.start), self.end)
        return self.value(math.floor((kept - self.start) / self.unit + Fraction(1, 2)))

    def tick(self, place: int) -> bool:
        return place % self.snap == 0


@dataclass(frozen=True)
class State:
    """What the student has on the line: Perseus's user input
    (``numLinePosition``, ``rel``, ``numDivisions``)."""

    value: Fraction
    rel: Rel
    divisions: int


@dataclass(frozen=True)
class Rubric:
    """What the score reads of the drawing: the right number and relation
    (Perseus's ``correctX``, ``correctRel``), the state the student starts in
    and, with the tick controller, the divisions they may choose from
    (``divisionRange``)."""

    value: Fraction
    rel: Rel
    start: State
    division_range: tuple[int, int] | None = None


def score(rubric: Rubric, state: State) -> bool | None:
    """Right, wrong, or None when it is not an answer yet, in Perseus's order:
    divisions outside the range are no answer; the right number with the right
    relation is right, even untouched; the line as it started is no answer;
    anything else is wrong."""
    if rubric.division_range is not None:
        low, high = rubric.division_range
        if not low <= state.divisions <= high:
            return None
    if same(state.value, rubric.value) and state.rel == rubric.rel:
        return True
    if same(state.value, rubric.start.value) and state.rel == rubric.start.rel:
        return None
    return False


def reachable(rubric: Rubric, line: Line) -> list[int]:
    """The divisions the student may choose, from fewest, with which the point
    can stop at the right number: those of the range, or the line's own
    without the tick controller. Perseus only asks its authors to make sure
    there is one; an answer with none is refused before it is shown."""
    low, high = rubric.division_range or (line.divisions, line.divisions)
    return [
        divisions
        for divisions in range(low, high + 1)
        if Line(line.start, line.end, divisions, line.snap).place(rubric.value) is not None
    ]


def said(value: Fraction) -> str:
    """A number as the model reads it: 3, 0.75, or 2/3 for a third's places."""
    if value.denominator == 1:
        return str(value.numerator)
    if 10**4 % value.denominator == 0:
        return f"{float(value):.4f}".rstrip("0")
    simple = value.limit_denominator(1000)
    if same(simple, value):
        return f"{simple.numerator}/{simple.denominator}"
    return f"{float(value):.6g}"


def told(state: State, *, inequality: bool, chose_divisions: bool) -> str:
    """What the student did, in English, for the model: never the answer.
    «divided the line into 4 equal parts and drew x > 3/4: an open dot at 3/4
    with the arrow to the right»."""
    where = said(state.value)
    if inequality:
        dot = "an open dot" if state.rel in OPEN else "a filled dot"
        side = "left" if state.rel in ("lt", "le") else "right"
        did = f"drew x {SIGNS[state.rel]} {where}: {dot} at {where} with the arrow to the {side}"
    else:
        did = f"placed the point at {where}"
    if chose_divisions:
        return f"divided the line into {state.divisions} equal parts and {did}"
    return did
