"""A point placed on a number line (``respond`` ``{"mode": "point"}``), or an
inequality drawn on one (``{"mode": "inequality"}``): a dot, open or filled,
and a ray to one side, which ``rel`` names (``lt``, ``le``, ``ge``, ``gt``).

The point stops at the ticks and at ``snapDivisions`` equal places between two
of them, as Khan Academy's Perseus number line snaps it (``snapNumLinePosition``;
2 by default, as its editor's). The line ends at ``to`` even when that is not a
whole number of steps (the screen draws a last tick there), so ``to`` is a
place too. With the tick controller (``respond.divisionRange``) the student
also chooses how many equal parts the line is cut into, and the places are
those of the parts they chose. A number is matched to a place within Perseus's
tolerance (kmath's ``DEFAULT_TOLERANCE``, 1e-9, ``knumber.equal``): the line's
numbers come as floats, and a third of a step has no finite decimal. Two
numbers are then compared by the place they match, so the verdict is exact.

The verdict follows perseus-score's ``scoreNumberLine``, in its order: parts
outside the range are no answer; the right number with the right relation is
right, whatever the parts; the line as it started (``initialX``) is no answer;
anything else is wrong.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from fractions import Fraction
from typing import Any, Literal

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

Rel = Literal["eq", "lt", "le", "ge", "gt"]
RELATIONS: tuple[Rel, ...] = ("lt", "le", "eq", "ge", "gt")
# Perseus's two buttons on an inequality: one turns the ray to the other side,
# the other opens or fills the dot. Neither changes a plain point (eq).
REVERSED: dict[Rel, Rel] = {"eq": "eq", "lt": "gt", "le": "ge", "ge": "le", "gt": "lt"}
TOGGLED: dict[Rel, Rel] = {"eq": "eq", "lt": "le", "le": "lt", "ge": "gt", "gt": "ge"}
# The dot is open when the number itself is not in the set.
OPEN: frozenset[Rel] = frozenset({"lt", "gt"})
LEFT: frozenset[Rel] = frozenset({"lt", "le"})
# An inequality starts as a filled dot with its ray to the right, as Perseus's
# ``getStartUserInput``; the page draws it so when the student first puts it down.
START_REL: Rel = "ge"
SIGNS: dict[Rel, str] = {"eq": "=", "lt": "<", "le": "≤", "ge": "≥", "gt": ">"}


def exact(number: float) -> Fraction:
    """The number the tutor wrote: 0.1 is 1/10, not the float nearest it."""
    if isinstance(number, int):
        return Fraction(number)
    return Fraction(repr(float(number)))


def same(a: Fraction, b: Fraction) -> bool:
    """Perseus's ``knumber.equal``: the same number within its tolerance."""
    return abs(a - b) < TOLERANCE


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

    def place(self, number: float | Fraction) -> int | None:
        """The place a number stands at, or None when it is not one."""
        value = number if isinstance(number, Fraction) else exact(number)
        if abs(value - self.end) < TOLERANCE:
            return self.last + 1
        nearest = round((value - self.start) / self.unit)
        if 0 <= nearest <= self.last and abs(self.value(nearest) - value) < TOLERANCE:
            return nearest
        return None


def grid(visual: dict[str, Any], divisions: int | None = None) -> Grid:
    """The places of the line as drawn, or cut into ``divisions`` equal parts."""
    start, end = exact(visual["from"]), exact(visual["to"])
    step = (end - start) / divisions if divisions else exact(visual["step"])
    unit = step / visual["respond"].get("snapDivisions", SNAP_DIVISIONS)
    last = math.floor((end - start) / unit)
    # A place within the tolerance of the end is the end: three thirds of 1,
    # each written as a float, fall short of it by less than that.
    if start + last * unit > end - TOLERANCE:
        last -= 1
    return Grid(start, end, unit, last)


def parts(visual: dict[str, Any]) -> int | None:
    """How many parts a line with the tick controller starts cut into, as
    Perseus's ``numDivisions`` from its ``tickStep``; None without one, or
    when its step does not cut it into whole parts."""
    if "divisionRange" not in visual["respond"]:
        return None
    count = (exact(visual["to"]) - exact(visual["from"])) / exact(visual["step"])
    whole = round(count)
    return whole if whole >= 1 and abs(count - whole) < TOLERANCE else None


def reachable(visual: dict[str, Any]) -> list[int]:
    """The parts the student may choose, fewest first, with which the point
    can stop at the answer. Perseus only asks its authors to make sure there
    is one; here an answer with none is refused before it is shown."""
    low, high = visual["respond"]["divisionRange"]
    value = exact(visual["answer"]["value"])
    return [count for count in range(low, high + 1) if grid(visual, count).place(value) is not None]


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


@dataclass(frozen=True)
class Placed:
    """What is on the line: Perseus's user input (``numLinePosition``,
    ``rel``, ``numDivisions``); no parts without the tick controller."""

    value: Fraction
    rel: Rel
    divisions: int | None = None


def verdict(
    placed: Placed,
    *,
    value: Fraction,
    rel: Rel,
    start: Placed | None,
    division_range: tuple[int, int] | None,
) -> bool | None:
    """Right, wrong, or None when it is no answer yet, in the order of
    perseus-score's ``scoreNumberLine``. ``start`` is what the line starts
    with, or None when it starts with nothing on it."""
    if division_range is not None:
        low, high = division_range
        if placed.divisions is None or not low <= placed.divisions <= high:
            return None
    if same(placed.value, value) and placed.rel == rel:
        return True
    if start is not None and same(placed.value, start.value) and placed.rel == start.rel:
        return None
    return False


# A line labelled with fractions (labelStyle) is read back in fractions, so
# the tutor says the number as the student sees it: 3/4, not 0.75.
FRACTION_STYLES = ("improper", "mixed", "non-reduced")


def shown(value: Fraction, style: str | None) -> str:
    """A place as the line's labels write it: said() for decimal labels,
    else the place as a fraction, mixed when the labels are mixed."""
    if style not in FRACTION_STYLES or value.denominator == 1:
        return said(value)
    simple = value.limit_denominator(DENOMINATOR)
    if abs(simple - value) >= TOLERANCE:
        return said(value)
    whole, part = divmod(simple.numerator, simple.denominator)
    if style == "mixed" and whole and part:
        return f"{whole} {part}/{simple.denominator}"
    return f"{simple.numerator}/{simple.denominator}"


def told(placed: Placed, *, inequality: bool, style: str | None = None) -> str:
    """What the student did, in English, for the model, never the answer:
    «cut the line into 4 equal parts and drew x > 0.75: an open dot at 0.75
    with the arrow to the right», in the line's own notation."""
    where = shown(placed.value, style)
    if inequality:
        dot = "an open dot" if placed.rel in OPEN else "a filled dot"
        side = "left" if placed.rel in LEFT else "right"
        did = f"drew x {SIGNS[placed.rel]} {where}: {dot} at {where} with the arrow to the {side}"
    else:
        did = f"placed the point at {where}"
    if placed.divisions is not None:
        return f"cut the line into {placed.divisions} equal parts and {did}"
    return did


def _start(visual: dict[str, Any], *, inequality: bool) -> Placed | None:
    initial = visual["respond"].get("initialX")
    if initial is None:
        return None
    return Placed(exact(initial), START_REL if inequality else "eq", parts(visual))


def _problems(visual: dict[str, Any], *, inequality: bool) -> list[str]:
    respond, answer = visual["respond"], visual["answer"]
    if "inequality" in visual:
        return ["inequality: leave it off a line the student answers on."]
    division_range = respond.get("divisionRange")
    if division_range is not None:
        low, high = division_range
        if low > high:
            return ["respond.divisionRange: write the fewer parts first."]
        first = parts(visual)
        if first is None or not low <= first <= high:
            return [
                f"step: with respond.divisionRange the line starts cut into {low} to {high} "
                "equal parts; make (to - from) / step one of them."
            ]
    # With the tick controller the parts are at most 20 by the contract.
    elif (exact(visual["to"]) - exact(visual["from"])) / exact(visual["step"]) > MOST_STEPS:
        return [f"step: a line to answer on shows every tick; use at most {MOST_STEPS} steps."]
    line = grid(visual, parts(visual))
    value = exact(answer["value"])
    snap = respond.get("snapDivisions", SNAP_DIVISIONS)
    if division_range is not None and not reachable(visual):
        return [
            f"answer.value: no number of parts from {division_range[0]} to {division_range[1]} "
            f"puts a tick or one of {snap} places between two there. Change "
            "respond.divisionRange or respond.snapDivisions."
        ]
    if division_range is None and line.place(value) is None:
        return [
            f"answer.value: the point cannot stop there; it stops on ticks and {snap} equal "
            "places between two. Change respond.snapDivisions or the step."
        ]
    if "initialX" in respond:
        start = _start(visual, inequality=inequality)
        if line.place(respond["initialX"]) is None:
            return ["respond.initialX: the point cannot stand there; start it on a tick or a stop."]
        if start is not None and same(start.value, value) and start.rel == answer.get("rel", "eq"):
            return ["respond.initialX: the line would start with the answer; start it elsewhere."]
    if inequality:
        return []
    # Never reveal the answer, even in a diagram (visuals.DESCRIPTION).
    for index, mark in enumerate(visual.get("marks", [])):
        if same(exact(mark), value):
            return [f"marks[{index}]: marks the answer; leave it off the line."]
    for index, jump in enumerate(visual.get("jumps", [])):
        if same(exact(jump["to"]), value):
            return [f"jumps[{index}]: ends at the answer; leave that jump for the student."]
    return []


def _score(visual: dict[str, Any], state: dict[str, Any], *, inequality: bool) -> Scored:
    respond, answer = visual["respond"], visual["answer"]
    division_range = respond.get("divisionRange")
    divisions = state.get("divisions")
    if (division_range is None) != (divisions is None):
        raise Refused("malformed")
    rel: Rel = state["rel"] if inequality else "eq"
    if division_range is not None and not division_range[0] <= divisions <= division_range[1]:
        # Perseus: "Number of divisions is outside the allowed range."
        return Scored(None, f"cut the line into {divisions} parts, more or fewer than it takes")
    line = grid(visual, divisions)
    place = line.place(state["value"])
    if place is None:
        raise Refused("malformed")
    placed = Placed(line.value(place), rel, divisions)
    right = verdict(
        placed,
        value=exact(answer["value"]),
        rel=answer.get("rel", "eq"),
        start=_start(visual, inequality=inequality),
        division_range=(division_range[0], division_range[1]) if division_range else None,
    )
    did = told(placed, inequality=inequality, style=visual.get("labelStyle"))
    if right is None:
        return Scored(None, f"{did}, where it started")
    # The answer as the expression, what they placed as what they gave for it,
    # and only when the platform reads both exactly: it works the fact out again.
    # An inequality is no single number, so it is not reported.
    reported: dict[str, object] | None = None
    expected, where = said(exact(answer["value"])), said(placed.value)
    if not inequality and LITERAL.fullmatch(expected) and LITERAL.fullmatch(where):
        reported = {"expression": expected, "said": where, "right": right}
    return Scored(right, did, reported)


POINT = Family(
    problems=lambda visual: _problems(visual, inequality=False),
    score=lambda visual, state: _score(visual, state, inequality=False),
)
INEQUALITY = Family(
    problems=lambda visual: _problems(visual, inequality=True),
    score=lambda visual, state: _score(visual, state, inequality=True),
)
