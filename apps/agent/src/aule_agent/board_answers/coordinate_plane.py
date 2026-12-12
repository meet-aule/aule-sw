"""Graphs a student draws on a coordinate plane: ``respond`` ``{"mode": <graph>}``.

Each mode is one of the graph types of Khan Academy's Perseus interactive
graph (``linear-system`` and ``absolute-value`` written with ``_``, as the
answer contract's modes are). The student places points on the plane, which
stop on multiples of ``plane.snapStep`` inside its range, and the graph
follows them: a line through two, a circle from its centre through a third,
a parabola through three. The state is those points, in ``coords``, and for
an exponential or a logarithm the ``asymptote`` too; ``answer`` is a right
state.

A response is scored as perseus-score's interactive-graph sub-scorers score
it (``score-<graph>.ts``), with kmath's coefficients, but exactly: a point
on the grid is a rational, so collinearity, a parabola's coefficients, a
sinusoid's phase in multiples of π and whether a point lies on an
exponential are worked out in fractions. Only an angle's measure and an
"approx" polygon, which Perseus compares within a tolerance, are floats.
Where Perseus accepts what is plainly another figure, this is stricter and
says so: a ray or an angle's side pointing the other way along its line.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from fractions import Fraction
from typing import Any

from .family import Family, Refused, Scored
from .number_line import exact

Point = tuple[Fraction, Fraction]

# A float the tutor wrote stands for the grid's place within this, as kmath's
# DEFAULT_TOLERANCE (1e-9) has it for Perseus.
TOLERANCE = Fraction(1, 10**9)
# A graph of more points than this is no school exercise; unlimited stops here.
MOST_POINTS = 12
# Beyond this power an exact check of an exponential is too costly to be worth
# it; the floats then compare its coefficients within Perseus's tolerance.
MOST_POWER = 64

MODES = (
    "point",
    "segment",
    "linear",
    "linear_system",
    "ray",
    "vector",
    "circle",
    "polygon",
    "angle",
    "quadratic",
    "sinusoid",
    "tangent",
    "exponential",
    "logarithm",
    "absolute_value",
)
# Points each graph takes, as Perseus's types have them.
FIXED = {
    "linear": 2,
    "linear_system": 4,
    "ray": 2,
    "vector": 2,
    "circle": 2,
    "angle": 3,
    "quadratic": 3,
    "sinusoid": 2,
    "tangent": 2,
    "exponential": 2,
    "logarithm": 2,
    "absolute_value": 2,
}


@dataclass(frozen=True)
class Grid:
    """Where a point can stop: multiples of ``snap`` inside ``ranges``."""

    ranges: tuple[tuple[Fraction, Fraction], tuple[Fraction, Fraction]]
    snap: tuple[Fraction, Fraction]

    def place(self, value: object, axis: int) -> Fraction | None:
        """The grid's value for a number, or None when it is not one."""
        if not isinstance(value, int | float) or isinstance(value, bool):
            return None
        if not math.isfinite(value):
            return None
        number = exact(value)
        step = self.snap[axis]
        snapped = round(number / step) * step
        low, high = self.ranges[axis]
        if abs(snapped - number) >= TOLERANCE or not low <= snapped <= high:
            return None
        return snapped

    def point(self, raw: object) -> Point | None:
        if not isinstance(raw, list) or len(raw) != 2:
            return None
        x, y = self.place(raw[0], 0), self.place(raw[1], 1)
        return None if x is None or y is None else (x, y)


def pair(raw: object, default: tuple[Fraction, Fraction]) -> tuple[Fraction, Fraction]:
    if isinstance(raw, list) and len(raw) == 2:
        return exact(raw[0]), exact(raw[1])
    return default


def grid(visual: dict[str, Any]) -> Grid:
    plane = visual.get("plane", {})
    raw = plane.get("range")
    ranges = (
        (pair(raw[0], (Fraction(0), Fraction(10))), pair(raw[1], (Fraction(0), Fraction(10))))
        if raw
        else ((Fraction(0), Fraction(10)), (Fraction(0), Fraction(10)))
    )
    step = pair(plane.get("step"), (Fraction(1), Fraction(1)))
    lines = pair(plane.get("gridStep"), step)
    # A point stops on the grid's lines, unless the plane says finer: a child
    # puts a point where two lines cross (Perseus: every half unit).
    return Grid(ranges, pair(plane.get("snapStep"), lines))


def counts(respond: dict[str, Any]) -> tuple[int, int]:
    """The fewest and most points a response of this graph has."""
    mode = respond["mode"]
    if mode in FIXED:
        return FIXED[mode], FIXED[mode]
    unlimited = respond.get("unlimited", False)
    if mode == "point":
        return (1, MOST_POINTS) if unlimited else (respond.get("count", 1),) * 2
    if mode == "segment":
        return (2 * respond.get("count", 1),) * 2
    # A polygon: three sides unless it says, as Perseus's default.
    return (3, MOST_POINTS) if unlimited else (respond.get("count", 3),) * 2


# --- Geometry, exactly ------------------------------------------------------------


def cross(a: Point, b: Point, c: Point) -> Fraction:
    """Twice the signed area of abc: kmath's ccw, positive turning left."""
    return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])


def collinear(a: Point, b: Point, c: Point) -> bool:
    return cross(a, b, c) == 0


def dot(a: Point, b: Point, c: Point, d: Point) -> Fraction:
    """The dot product of b - a and d - c."""
    return (b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1])


def ahead(start: Point, through: Point, point: Point) -> bool:
    """Whether ``point`` is on the ray from ``start`` through ``through``, past its start."""
    return collinear(start, through, point) and dot(start, through, start, point) > 0


def clockwise(points: list[Point]) -> bool:
    """kmath's clockwise: the closed path's turns sum clockwise."""
    total = sum(
        (
            (b[0] - a[0]) * (b[1] + a[1])
            for a, b in zip(points, points[1:] + points[:1], strict=True)
        ),
        Fraction(0),
    )
    return total > 0


def squared(a: Point, b: Point) -> Fraction:
    return (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2


def quadratic(points: list[Point]) -> tuple[Fraction, Fraction, Fraction] | None:
    """kmath's getQuadraticCoefficients, in fractions; None when two share an x."""
    (x1, y1), (x2, y2), (x3, y3) = points
    denominator = (x1 - x2) * (x1 - x3) * (x2 - x3)
    if denominator == 0:
        return None
    a = (x3 * (y2 - y1) + x2 * (y1 - y3) + x1 * (y3 - y2)) / denominator
    b = (x3 * x3 * (y1 - y2) + x2 * x2 * (y3 - y1) + x1 * x1 * (y2 - y3)) / denominator
    c = (
        x2 * x3 * (x2 - x3) * y1 + x3 * x1 * (x3 - x1) * y2 + x1 * x2 * (x1 - x2) * y3
    ) / denominator
    return a, b, c


def periodic(points: list[Point], quarter: int, period: int) -> tuple[Fraction, ...] | None:
    """kmath's sinusoid (quarter 2, period 2) or tangent (quarter 4, period 1)
    coefficients in canonical form, with the angular frequency and the phase
    in multiples of π, so that they are fractions: [a, ω/π, φ/π, d]."""
    (x1, y1), (x2, y2) = points
    if x1 == x2:
        return None
    amplitude, frequency = y2 - y1, 1 / (quarter * (x2 - x1))
    phase = x1 * frequency
    if period == 2:
        # canonicalSineCoefficients: a > 0, then ω > 0 (a half period on), φ in [0, 2π).
        if amplitude < 0:
            amplitude, frequency, phase = -amplitude, -frequency, -phase
        if frequency < 0:
            frequency, phase = -frequency, 1 - phase
    elif frequency < 0:
        # canonicalTangentCoefficients: ω > 0 by tan's oddness, φ in [0, π).
        amplitude, frequency, phase = -amplitude, -frequency, -phase
    return amplitude, frequency, phase % period, y1


def on_exponential(curve: list[Point], c: Fraction, point: Point) -> bool:
    """Whether ``point`` is on y = c + A·rˣ through both of ``curve``: whether
    (y − c)/(y₁ − c) = R^((x − x₁)/(x₂ − x₁)), R = (y₂ − c)/(y₁ − c), worked as
    integer powers of fractions when they are small, else in floats."""
    (x1, y1), (x2, y2) = curve
    base = (y2 - c) / (y1 - c)
    ratio = (point[1] - c) / (y1 - c)
    if ratio <= 0:
        return False
    power = (point[0] - x1) / (x2 - x1)
    m, n = power.numerator, power.denominator
    if max(abs(m), n) <= MOST_POWER:
        return ratio**n == base**m
    return math.isclose(float(ratio), float(base) ** float(power), rel_tol=1e-9)


def exponential_ok(points: list[Point], c: Fraction) -> bool:
    """Where kmath's getExponentialCoefficients has an answer: two x's, both
    points off the asymptote and on the same side of it."""
    (x1, y1), (x2, y2) = points
    return x1 != x2 and y1 != c and y2 != c and (y1 - c) / (y2 - c) > 0


def flipped(points: list[Point]) -> list[Point]:
    return [(y, x) for x, y in points]


def logarithm_ok(points: list[Point], c: Fraction) -> bool:
    # getLogarithmCoefficients: an exponential with x and y swapped, whose b is
    # not 0, so the two x's differ too.
    return exponential_ok(flipped(points), c) and points[0][0] != points[1][0]


# Polygon matching: kmath's `similar` compares interior angles and side ratios
# over every rotation and reflection. Exactly: a side is its squared length,
# and an angle is told by its corner's dot product and turn, scaled.


def corners(points: list[Point]) -> list[tuple[Fraction, Fraction, int]]:
    """Each corner as (squared side to the next, dot of its two sides, turn sign)."""
    n = len(points)
    out = []
    for i in range(n):
        before, here, after = points[i - 1], points[i], points[(i + 1) % n]
        turn = cross(before, here, after)
        out.append((squared(here, after), dot(here, before, here, after), (turn > 0) - (turn < 0)))
    return out


def matches(guess: list[Point], correct: list[Point], *, scale: bool) -> bool:
    """Whether guess is congruent (or, with ``scale``, similar) to correct."""
    if len(guess) != len(correct):
        return False
    n = len(guess)
    for candidate in (correct, correct[::-1]):
        target = corners(candidate)
        mine = corners(guess)
        # Every side of a reflected or turned copy has a corner of matching
        # shape: same cosine (dot over the product of its sides) and a turn the
        # same way all round, or the other way all round.
        for shift in range(n):
            pairs = [(mine[i], target[(i + shift) % n]) for i in range(n)]
            prev = [(mine[i - 1][0], target[(i - 1 + shift) % n][0]) for i in range(n)]
            factor = pairs[0][0][0] / pairs[0][1][0]
            if not scale and factor != 1:
                continue
            if not all(m[0] == factor * t[0] for m, t in pairs):
                continue
            # cos² equal with the same sign: dot²/(|u|²|v|²), sides already in ratio.
            if not all(
                (m[1] > 0) == (t[1] > 0)
                and (m[1] < 0) == (t[1] < 0)
                and m[1] * m[1] * pt * t[0] == t[1] * t[1] * pm * m[0]
                for (m, t), (pm, pt) in zip(pairs, prev, strict=True)
            ):
                continue
            # A straight corner turns neither way; every other turns the same
            # way as its match all round, or the other way all round (a mirror).
            if any((m[2] == 0) != (t[2] == 0) for m, t in pairs):
                continue
            if len({m[2] * t[2] for m, t in pairs if m[2]}) <= 1:
                return True
    return False


def angles_of(points: list[Point]) -> list[float]:
    """kmath's angleMeasures, in floats."""
    n = len(points)
    offsets = []
    for i in range(n):
        before, here, after = (
            tuple(map(float, p)) for p in (points[i - 1], points[i], points[(i + 1) % n])
        )
        p = (before[0] - here[0], before[1] - here[1])
        q = (here[0] - after[0], here[1] - after[1])
        raw = math.acos(
            max(-1.0, min(1.0, (p[0] * q[0] + p[1] * q[1]) / (math.hypot(*p) * math.hypot(*q))))
        )
        turn = (here[0] - before[0]) * (after[1] - before[1]) - (after[0] - before[0]) * (
            here[1] - before[1]
        )
        offsets.append(raw if turn > 1e-9 else -raw)
    total = sum(offsets)
    return [math.pi - o if total > 0 else math.pi + o for o in offsets]


def approximately(guess: list[Point], correct: list[Point], tolerance: float) -> bool:
    """kmath's similar() with a tolerance, for Perseus's "approx" match."""
    if len(guess) != len(correct):
        return False
    n = len(guess)
    angles1, angles2 = angles_of(guess), angles_of(correct)
    sides1 = [math.sqrt(float(squared(guess[i], guess[(i + 1) % n]))) for i in range(n)]
    sides2 = [math.sqrt(float(squared(correct[i], correct[(i + 1) % n]))) for i in range(n)]
    for i in range(2 * n):
        angles, sides = angles2[:], sides2[:]
        if i >= n:
            angles.reverse()
            sides.reverse()
            sides = sides[1:] + sides[:1]
        k = i % n
        angles, sides = angles[k:] + angles[:k], sides[k:] + sides[:k]
        if all(abs(a - b) < 1e-9 for a, b in zip(angles1, angles, strict=True)):
            factors = [a / b for a, b in zip(sides1, sides, strict=True)]
            if all(abs(f - factors[0]) < 1e-9 for f in factors) and all(
                abs(a - b) < tolerance for a, b in zip(sides1, sides, strict=True)
            ):
                return True
    return False


def clockwise_angle(points: list[Point], reflex: bool) -> float:
    """kmath's getClockwiseAngle of [side, vertex, side], in degrees."""
    ordered = points[:]
    if not clockwise([ordered[0], ordered[2], ordered[1]]) or reflex:
        ordered.reverse()
    (ax, ay), (vx, vy), (bx, by) = ((float(x), float(y)) for x, y in ordered)
    start = math.degrees(math.atan2(ay - vy, ax - vx))
    end = math.degrees(math.atan2(by - vy, bx - vx))
    return (start - end) % 360


# --- The verdicts -----------------------------------------------------------------


def oriented(points: list[Point], reflex: bool) -> list[Point]:
    # score-angle: without reflex angles, a clockwise angle is read the other
    # way round. Here the answer is read the same way too, so that the order
    # the tutor gave its sides in does not matter.
    if not reflex and clockwise([points[0], points[2], points[1]]):
        return points[::-1]
    return points


def right(respond: dict[str, Any], guess: list[Point], correct: list[Point], extra: tuple) -> bool:
    """Perseus's verdict for one graph, on exact points."""
    mode, match = respond["mode"], respond.get("match", "exact")
    if mode == "point":
        return sorted(guess) == sorted(correct)
    if mode == "segment":
        ends = sorted(tuple(sorted(guess[i : i + 2])) for i in range(0, len(guess), 2))
        return ends == sorted(tuple(sorted(correct[i : i + 2])) for i in range(0, len(correct), 2))
    if mode == "linear":
        return all(collinear(correct[0], correct[1], p) for p in guess)
    if mode == "linear_system":
        lines = [correct[:2], correct[2:]]
        first, second = guess[:2], guess[2:]
        return any(
            all(collinear(*a, p) for p in first) and all(collinear(*b, p) for p in second)
            for a, b in (lines, lines[::-1])
        )
    if mode == "ray":
        # Perseus checks only that the guess's second point is on the line; a
        # ray pointing the other way is another ray.
        return guess[0] == correct[0] and ahead(correct[0], correct[1], guess[1])
    if mode == "vector":
        if match == "congruent":
            return (guess[1][0] - guess[0][0], guess[1][1] - guess[0][1]) == (
                correct[1][0] - correct[0][0],
                correct[1][1] - correct[0][1],
            )
        return guess == correct
    if mode == "circle":
        return guess[0] == correct[0] and squared(*guess) == squared(*correct)
    if mode == "polygon":
        if match == "similar":
            return matches(guess, correct, scale=True)
        if match == "congruent":
            return matches(guess, correct, scale=False)
        if match == "approx":
            return approximately(guess, correct, 0.1)
        return sorted(guess) == sorted(correct)
    if mode == "angle":
        reflex = respond.get("allowReflexAngles", False)
        mine, theirs = oriented(guess, reflex), oriented(correct, reflex)
        if match == "congruent":
            return math.isclose(
                clockwise_angle(mine, reflex), clockwise_angle(theirs, reflex), abs_tol=1e-9
            )
        return (
            mine[1] == theirs[1]
            and ahead(theirs[1], theirs[0], mine[0])
            and ahead(theirs[1], theirs[2], mine[2])
        )
    if mode == "quadratic":
        return quadratic(guess) == quadratic(correct)
    if mode == "sinusoid":
        return periodic(guess, 2, 2) == periodic(correct, 2, 2)
    if mode == "tangent":
        return periodic(guess, 4, 1) == periodic(correct, 4, 1)
    if mode in ("exponential", "logarithm"):
        (mine, theirs), (c_mine, c_theirs) = (guess, correct), extra
        if mode == "logarithm":
            mine, theirs = flipped(mine), flipped(theirs)
        return c_mine == c_theirs and all(on_exponential(theirs, c_theirs, p) for p in mine)
    # absolute_value: kmath's [m, h, v], the slope to the right of the vertex.
    (h, v), (x, y) = guess
    (h2, v2), (x2, y2) = correct
    return (h, v) == (h2, v2) and (y - v) / abs(x - h) == (y2 - v2) / abs(x2 - h2)


def degenerate(mode: str, points: list[Point], extra: tuple) -> str | None:
    """Why these points draw no graph of this kind, as the screen will not let
    them be placed; None when they draw one."""
    if mode in ("point", "polygon") and len(set(points)) < len(points):
        return "two points are the same"
    if mode in ("segment", "linear", "linear_system", "ray", "vector", "circle"):
        for a, b in zip(points[::2], points[1::2], strict=True):
            if a == b:
                return "the two points of one are the same"
    if mode == "polygon" and all(collinear(points[0], points[1], p) for p in points[2:]):
        return "the corners are in a line"
    if mode == "angle" and (points[0] == points[1] or points[2] == points[1]):
        return "a side's point is on the vertex"
    if mode in ("quadratic", "sinusoid", "tangent", "absolute_value"):
        if len({x for x, _ in points}) < len(points):
            return "two points share an x"
    if mode == "exponential" and not exponential_ok(points, extra[0]):
        return "the points are not on one side of the asymptote, at different x"
    if mode == "logarithm" and not logarithm_ok(points, extra[0]):
        return "the points are not on one side of the asymptote, at different x and y"
    return None


def read_state(
    visual: dict[str, Any], raw: dict[str, Any], where: str
) -> tuple[list[Point], tuple]:
    """The points (and asymptote) of a state, on this plane's grid; raises
    ValueError naming what is off it."""
    lines = grid(visual)
    points: list[Point] = []
    for index, value in enumerate(raw.get("coords", [])):
        point = lines.point(value)
        if point is None:
            raise ValueError(f"{where}.coords[{index}]")
        points.append(point)
    extra: tuple = ()
    if visual["respond"]["mode"] in ("exponential", "logarithm"):
        axis = 1 if visual["respond"]["mode"] == "exponential" else 0
        asymptote = lines.place(raw.get("asymptote"), axis)
        if asymptote is None:
            raise ValueError(f"{where}.asymptote")
        extra = (asymptote,)
    return points, extra


def written(n: Fraction) -> str:
    if n.denominator == 1:
        return str(n.numerator)
    return f"{float(n):g}"


def said(point: Point) -> str:
    return f"({written(point[0])}, {written(point[1])})"


def placed(mode: str, points: list[Point], extra: tuple, wanted: int) -> str:
    """What the student did, in English, for the model."""
    where = ", ".join(said(p) for p in points)
    if len(points) < wanted:
        return (
            f"has placed {len(points)} of the {wanted} points of the {mode.replace('_', ' ')}"
            + (f", at {where}" if points else "")
        )
    if mode == "circle":
        return f"drew a circle with centre {said(points[0])} through {said(points[1])}"
    if mode in ("exponential", "logarithm"):
        side = "y" if mode == "exponential" else "x"
        return f"drew the {mode} through {where} with asymptote {side} = {written(extra[0])}"
    if mode == "angle":
        first, vertex, second = (said(p) for p in points)
        return f"drew the angle with vertex {vertex} through {first} and {second}"
    names = {
        "point": "placed the points at" if len(points) > 1 else "placed the point at",
        "segment": "drew segments between",
        "linear": "drew the line through",
        "linear_system": "drew the two lines through",
        "ray": "drew the ray from",
        "vector": "drew the vector from",
        "polygon": "drew the polygon with corners",
    }
    return f"{names.get(mode, f'drew the {mode.replace("_", " ")} through')} {where}"


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    respond = visual["respond"]
    mode = respond["mode"]
    least, most = counts(respond)
    try:
        guess, extra = read_state(visual, state, "state")
        correct, answer_extra = read_state(visual, visual["answer"], "answer")
    except ValueError as error:
        raise Refused("malformed") from error
    if len(guess) > most:
        raise Refused("malformed")
    if len(guess) < least:
        # Perseus: a graph not yet whole is "invalid", no verdict.
        return Scored(None, placed(mode, guess, extra, least))
    if degenerate(mode, guess, extra):
        raise Refused("malformed")
    return Scored(
        right(respond, guess, correct, (*extra, *answer_extra)), placed(mode, guess, extra, least)
    )


def _problems(visual: dict[str, Any]) -> list[str]:
    respond = visual["respond"]
    mode = respond["mode"]
    least, most = counts(respond)
    lines = grid(visual)
    for axis, ((low, high), step) in enumerate(zip(lines.ranges, lines.snap, strict=True)):
        if (high - low) / step > 4 * 40:
            name = "snapStep" if "snapStep" in visual.get("plane", {}) else "gridStep"
            return [f"plane.{name}[{axis}]: too fine to place a point; use a larger one."]
    try:
        correct, extra = read_state(visual, visual["answer"], "answer")
    except ValueError as error:
        snap = ", ".join(written(s) for s in lines.snap)
        return [
            f"{error}: a point cannot stop there; it stops at multiples of [{snap}] "
            "inside the plane's range. Change the answer or plane.snapStep."
        ]
    if not least <= len(correct) <= most:
        wanted = f"{least}" if least == most else f"{least} to {most}"
        return [f"answer.coords: {mode} takes {wanted} points here, not {len(correct)}."]
    if why := degenerate(mode, correct, extra):
        return [f"answer.coords: {why}; that draws no {mode.replace('_', ' ')}."]
    # Never reveal the answer, even in a diagram (visuals.DESCRIPTION).
    if (given := giveaway(visual, correct)) is not None:
        return [f"figures[{given}]: shows the answer; leave it for the student."]
    return []


def giveaway(visual: dict[str, Any], correct: list[Point]) -> int | None:
    """The fixed figure that draws the answer itself, if one does."""
    mode = visual["respond"]["mode"]
    answer = sorted(correct)
    for index, figure in enumerate(visual["figures"]):
        coords = [figure["coord"]] if "coord" in figure else figure.get("points", [])
        mine = sorted((exact(x), exact(y)) for x, y in coords)
        if mode == "point" and figure["type"] == "point" and mine[0] in answer:
            return index
        same = {"segment": "segment", "linear": "line", "ray": "ray", "vector": "vector"}
        if (
            same.get(mode) == figure["type"] or mode == "polygon" == figure["type"]
        ) and mine == answer:
            return index
    return None


FAMILIES: dict[tuple[str, str], Family] = {
    ("coordinate_plane", mode): Family(problems=_problems, score=_score) for mode in MODES
}
