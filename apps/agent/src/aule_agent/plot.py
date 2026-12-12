"""A plot on the board: Khan Academy's Perseus plotter, ported.

Bars, points joined by a line, columns of pictures, a histogram or a dot plot
over a row of categories, against a scale of lines ``scaleY`` apart from 0 up
to ``maxY`` rounded up to a whole line, as Perseus's plotter sets it
(``dimY = ceil(maxY / scaleY) * scaleY``). In a pictograph or a dot plot each
picture or dot stands for ``scaleY``, so a value is a whole number of them.

The screen draws the plot itself (apps/playground/web/src/visuals/plot.ts) on
the scale worked out the same way; the tests of both sides hold them to one
table. Numbers are read as the tutor wrote them (0.1 is 1/10, not the float
nearest it), so the checks here are exact.
"""

import math
from collections.abc import Sequence
from fractions import Fraction
from typing import Any

# Each picture or dot stands for scaleY: whole ones only.
TILED = ("pic", "dotplot")
# A scale of at most 20 lines keeps its numbers apart on a phone. A column of
# pictures or dots holds 10, as Perseus's plotter does by default (maxY 10,
# scaleY 1).
MOST_LINES = 20
MOST_TILES = 10
# A scale left out is the smallest round step (1, 2 or 5 times a power of
# ten) that draws the plot in at most this many lines.
ROUND_LINES = 10
# Where a dragged bar or point stops between two lines, as Perseus's plotter
# snaps it (``snapsPerLine``, 2 in its editor and its parser).
SNAPS_PER_LINE = 2
# Two values are the same within Perseus's tolerance (``approximateEqual``).
TOLERANCE = Fraction(1, 10**9)


def exact(number: float) -> Fraction:
    """The number the tutor wrote: 0.1 is 1/10, not the float nearest it."""
    if isinstance(number, int):
        return Fraction(number)
    return Fraction(repr(float(number)))


def round_step(top: Fraction, whole: bool) -> Fraction:
    """The smallest of 1, 2 and 5 times a power of ten that reaches ``top``
    in ``ROUND_LINES`` lines; at least 1 when every number is whole, so a
    count is not read in halves."""
    least = top / ROUND_LINES
    if least <= 0:
        return Fraction(1)
    power = Fraction(10) ** (math.floor(math.log10(least)) - 1)
    while True:
        for times in (1, 2, 5):
            if times * power >= least:
                return max(times * power, Fraction(1)) if whole else times * power
        power *= 10


def scale(visual: dict[str, Any]) -> tuple[Fraction, int]:
    """The step between lines and how many lines there are above 0."""
    values = [exact(value) for value in visual["values"]]
    given = exact(visual["maxY"]) if "maxY" in visual else None
    top = given if given is not None else max(values)
    whole = all(number.denominator == 1 for number in [*values, top])
    step = exact(visual["scaleY"]) if "scaleY" in visual else round_step(top, whole)
    # One line at least, for a plot of zeros.
    return step, max(1, math.ceil(top / step))


def values_wanted(visual: dict[str, Any]) -> int:
    """A value per category; a histogram's categories are the edges of its bars."""
    categories = len(visual["categories"])
    return categories - 1 if visual["chart"] == "histogram" else categories


def problems(visual: dict[str, Any]) -> list[str]:
    """What the contract admits in a plot and the screen would clip or fail on.

    Each message starts with the field to change, as ``visuals.problems``'s do.
    """
    wanted = values_wanted(visual)
    if len(visual["values"]) != wanted:
        if visual["chart"] == "histogram":
            return [f"values: a histogram has a bar between each two edges; give {wanted}."]
        return [f"values: give one per category, {wanted}."]
    step, lines = scale(visual)
    tiled = visual["chart"] in TILED
    field = "scaleY" if "scaleY" in visual else "maxY"
    if tiled and lines > MOST_TILES:
        return [
            f"{field}: a column holds at most {MOST_TILES} pictures or dots; "
            "make each stand for more (scaleY) or lower maxY."
        ]
    if lines > MOST_LINES:
        return [
            f"{field}: the scale has {lines} lines; use a larger scaleY for {MOST_LINES} at most."
        ]
    top = lines * step
    for index, value in enumerate(visual["values"]):
        # Perseus clamps a value to the scale; a screen that clips one hides it.
        if exact(value) > top:
            return [f"values[{index}]: above the top of the scale; raise maxY."]
        if tiled and (exact(value) / step).denominator != 1:
            return [f"values[{index}]: not a whole number of pictures or dots of scaleY each."]
    return []


def snap(visual: dict[str, Any], snaps_per_line: int = SNAPS_PER_LINE) -> Fraction:
    """Where a value the student sets can stop: a picture or dot at a time, or
    ``snaps_per_line`` equal places between two lines, as Perseus's plotter."""
    step, _ = scale(visual)
    return step if visual["chart"] in TILED else step / snaps_per_line


def place(visual: dict[str, Any], value: float, snaps_per_line: int = SNAPS_PER_LINE) -> int | None:
    """The place on the plot's grid a value stands at, from 0, or None when
    it stands between two or off the scale."""
    unit = snap(visual, snaps_per_line)
    step, lines = scale(visual)
    number = exact(value)
    nearest = round(number / unit)
    if 0 <= nearest * unit <= lines * step and abs(nearest * unit - number) < TOLERANCE:
        return nearest
    return None


def same(left: Sequence[float], right: Sequence[float]) -> bool:
    """Perseus's ``approximateDeepEqual`` on two lists of numbers."""
    return len(left) == len(right) and all(
        abs(exact(a) - exact(b)) < TOLERANCE for a, b in zip(left, right, strict=True)
    )


def verdict(
    set_to: Sequence[float], starting: Sequence[float], correct: Sequence[float]
) -> bool | None:
    """Right or wrong, or None while the plot is as it started.

    As perseus-score does: ``validatePlotter`` takes a plot left as it started
    for no answer yet, and ``scorePlotter`` finds it right only when every
    value is the correct one.
    """
    if same(set_to, starting):
        return None
    return same(set_to, correct)
