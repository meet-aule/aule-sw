"""Values set on a plot: ``respond`` ``{"mode": "values"}``.

The student sets each category's bar, point, pictures or dots, as on Khan
Academy's Perseus plotter. A bar or a point stops at ``snapsPerLine`` equal
places between two lines of the scale (2 by default, as Perseus's editor and
parser); a column of pictures or dots grows a picture or a dot at a time.
Every value is matched to a place within Perseus's tolerance (1e-9) and
compared exactly (``plot.place``), and the plot is scored as perseus-score
scores it (``plot.verdict``): right only when every value is the answer's,
and no answer yet while it is as it started.
"""

from __future__ import annotations

from fractions import Fraction
from typing import Any

from .. import plot as plotting
from .family import Family, Refused, Scored
from .number_line import said

# Places closer than this are closer than the tolerance a value is matched with.
SMALLEST_PLACE = Fraction(1, 10**6)


def _snaps(visual: dict[str, Any]) -> int:
    return int(visual["respond"].get("snapsPerLine", plotting.SNAPS_PER_LINE))


def _problems(visual: dict[str, Any]) -> list[str]:
    answer = visual["answer"]["values"]
    wanted = plotting.values_wanted(visual)
    if len(answer) != wanted:
        return [f"answer.values: give one per category, {wanted}."]
    snaps = _snaps(visual)
    if plotting.snap(visual, snaps) < SMALLEST_PLACE:
        return ["scaleY: the places a student sets are too close; use a larger scaleY."]
    step, lines = plotting.scale(visual)
    stops = (
        "pictures and dots go one at a time"
        if visual["chart"] in plotting.TILED
        else f"bars and points stop at {snaps} places between two lines"
    )
    for index, value in enumerate(visual["values"]):
        if plotting.place(visual, value, snaps) is None:
            return [
                f"values[{index}]: the student starts there and could not set it again; "
                f"start it where {stops}, such as at 0."
            ]
    for index, value in enumerate(answer):
        if plotting.exact(value) > step * lines:
            return [f"answer.values[{index}]: above the top of the scale; raise maxY."]
        if plotting.place(visual, value, snaps) is None:
            return [
                f"answer.values[{index}]: the student cannot set it: {stops}. "
                "Change respond.snapsPerLine or scaleY."
            ]
    if plotting.same(answer, visual["values"]):
        return ["answer.values: the plot starts as the answer; start it elsewhere, such as at 0."]
    return []


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    values = state["values"]
    snaps = _snaps(visual)
    if len(values) != plotting.values_wanted(visual) or any(
        plotting.place(visual, value, snaps) is None for value in values
    ):
        raise Refused("malformed")
    right = plotting.verdict(values, visual["values"], visual["answer"]["values"])
    # The categories are the tutor's own words, which passed the gate on what it
    # says before they were drawn, so the model may read them back.
    categories = visual["categories"]
    names = (
        [f"{categories[i]} to {categories[i + 1]}" for i in range(len(values))]
        if visual["chart"] == "histogram"
        else categories
    )
    set_to = ", ".join(
        f"{name}: {said(plotting.exact(value))}" for name, value in zip(names, values, strict=True)
    )
    return Scored(right, f"set the plot to {set_to}")


VALUES = Family(problems=_problems, score=_score)
