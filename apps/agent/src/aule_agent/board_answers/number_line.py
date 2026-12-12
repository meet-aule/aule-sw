"""A point placed on a number line: ``respond`` ``{"mode": "point"}``.

The point stops at the ticks and at ``snapDivisions`` equal places between two
of them, as Khan Academy's Perseus number line snaps it (``snapNumLinePosition``;
2 by default, as its editor's). The line ends at ``to`` even when that is not a
whole number of steps (the screen draws a last tick there), so ``to`` is a
place too. A number is matched to a place within Perseus's tolerance (kmath's
``DEFAULT_TOLERANCE``, 1e-9, ``knumber.equal``): the line's numbers come as
floats, and a third of a step has no finite decimal. Two numbers are then
compared by the place they match, an integer, so the verdict is exact.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from fractions import Fraction
from typing import Any

from .family import Family, Refused, Scored

SNAP_DIVISIONS = 2
TOLERANCE = Fraction(1, 10**9)
# The screen draws every tick up to 20 steps and thins them past that
# (visuals.ts). A child places the point on ticks they can see.
MOST_STEPS = 20
# A place said as a short decimal when it is one, else as a fraction up to this denominator.
DECIMALS = 4
DENOMINATOR = 1000
# A number the platform reads exactly when it works a reported fact out again.
LITERAL = re.compile(r"-?(?:\d+/\d+|\d+(?:\.\d+)?)")


def exact(number: float) -> Fraction:
    """The number the tutor wrote: 0.1 is 1/10, not the float nearest it."""
    if isinstance(number, int):
        return Fraction(number)
    return Fraction(repr(float(number)))


@dataclass(frozen=True)
class Grid:
    """Where the point can stop: ``start + k * unit`` for k in 0..``last``,
    short of the end, and then ``end``, place ``last + 1``."""

    start: Fraction
    end: Fraction
    unit: Fraction
    last: int

    @property
    def places(self) -> int:
        return self.last + 2

    def value(self, place: int) -> Fraction:
        return self.start + place * self.unit if place <= self.last else self.end

    def place(self, number: float) -> int | None:
        """The place a number stands at, or None when it is not one."""
        value = exact(number)
        if abs(value - self.end) < TOLERANCE:
            return self.last + 1
        nearest = round((value - self.start) / self.unit)
        if 0 <= nearest <= self.last and abs(self.value(nearest) - value) < TOLERANCE:
            return nearest
        return None


def grid(visual: dict[str, Any]) -> Grid:
    start, end = exact(visual["from"]), exact(visual["to"])
    unit = exact(visual["step"]) / visual["respond"].get("snapDivisions", SNAP_DIVISIONS)
    last = math.floor((end - start) / unit)
    # A place within the tolerance of the end is the end: three thirds of 1,
    # each written as a float, fall short of it by less than that.
    if start + last * unit > end - TOLERANCE:
        last -= 1
    return Grid(start, end, unit, last)


def said(value: Fraction) -> str:
    """A place as the model and the review read it: 3, 0.75, 2/3. The place's
    own value when that is short; otherwise the simplest fraction within
    the tolerance, which is what a line of thirds meant."""
    if value.denominator == 1:
        return str(value.numerator)
    if 10**DECIMALS % value.denominator == 0:
        return f"{float(value):.{DECIMALS}f}".rstrip("0")
    simple = value.limit_denominator(DENOMINATOR)
    if abs(simple - value) < TOLERANCE:
        return f"{simple.numerator}/{simple.denominator}"
    return f"{float(value):.6g}"


def _problems(visual: dict[str, Any]) -> list[str]:
    line = grid(visual)
    if (line.end - line.start) / exact(visual["step"]) > MOST_STEPS:
        return [f"step: a line to answer on shows every tick; use at most {MOST_STEPS} steps."]
    target = line.place(visual["answer"]["value"])
    if target is None:
        snap = visual["respond"].get("snapDivisions", SNAP_DIVISIONS)
        return [
            f"answer.value: the point cannot stop there; it stops on ticks and {snap} equal "
            "places between two. Change respond.snapDivisions or the step."
        ]
    # Never reveal the answer, even in a diagram (visuals.DESCRIPTION).
    for index, mark in enumerate(visual.get("marks", [])):
        if line.place(mark) == target:
            return [f"marks[{index}]: marks the answer; leave it off the line."]
    for index, jump in enumerate(visual.get("jumps", [])):
        if line.place(jump["to"]) == target:
            return [f"jumps[{index}]: ends at the answer; leave that jump for the student."]
    return []


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    line = grid(visual)
    placed = line.place(state["value"])
    if placed is None:
        raise Refused("malformed")
    target = line.place(visual["answer"]["value"])
    right = placed == target
    where = said(line.value(placed))
    expected = said(line.value(target)) if target is not None else ""
    # The answer as the expression, what they placed as what they gave for it,
    # and only when the platform reads both exactly: it works the fact out again.
    reported: dict[str, object] | None = None
    if LITERAL.fullmatch(expected) and LITERAL.fullmatch(where):
        reported = {"expression": expected, "said": where, "right": right}
    return Scored(right, f"placed the point at {where}", reported)


POINT = Family(problems=_problems, score=_score)
