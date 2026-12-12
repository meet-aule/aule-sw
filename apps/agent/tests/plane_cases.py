"""Invented coordinate planes the contract and a screen both take, from a seeded generator.

Ranges a school graph uses, figures on the grid and inside the range, and only
equations with some of their curve in view, so every case is one ``problems``
must accept; the tests break one rule at a time from here.
"""

import random
from typing import Any

from aule_agent import plane

Visual = dict[str, Any]
Pair = list[float]

NAMES = ["A", "B", "C", "P", "Q", "A'", "P1", "eje", "M", "3,5"]
AXIS_NAMES = ["x", "y", "t", "días", "metros", "tiempo (s)", ""]
EQUATIONS = ["x", "2x + 1", "x^2", "-x + 3", "|x - 2|", "0.5x^2 - 2", "sin(x)", "1/x", "2^x"]


def axis(rng: random.Random) -> tuple[Pair, float]:
    step = rng.choice((1, 1, 2, 5, 0.5, 10))
    n = rng.randint(2, 20) * step
    shape = rng.randrange(4)
    if shape == 0:
        return [0, n], step
    if shape == 1:
        return [-n, n], step * (2 if n / step > 10 else 1)
    if shape == 2:
        return [-rng.randint(1, 6) * step, n], step
    start = rng.randint(1, 10) * step
    return [start, start + n], step


def on(rng: random.Random, span: Pair, step: float) -> float:
    half = step / 2
    k = rng.randint(int(-(-span[0] // half)), int(span[1] // half))
    return round(k * half, 6)


def points(rng: random.Random, ranges: list[Pair], steps: list[float], count: int) -> list[Pair]:
    found: list[Pair] = []
    for _ in range(200):
        point = [on(rng, ranges[0], steps[0]), on(rng, ranges[1], steps[1])]
        if point not in found:
            found.append(point)
        if len(found) == count:
            break
    return found


def look(rng: random.Random) -> dict[str, Any]:
    found: dict[str, Any] = {}
    if rng.random() < 0.5:
        found["label"] = rng.choice(NAMES)
    if rng.random() < 0.3:
        found["color"] = rng.choice(("black", "grey"))
    return found


def figure(rng: random.Random, ranges: list[Pair], steps: list[float]) -> dict[str, Any] | None:
    kind = rng.choice(
        ("point", "segment", "line", "ray", "vector", "polygon", "circle", "ellipse", "function")
        + ("label",)
    )
    found = points(rng, ranges, steps, 2)
    if len(found) < 2:
        return None
    p, q = found
    if kind == "point":
        return {"type": kind, "coord": p, **look(rng), "filled": rng.random() < 0.8}
    if kind in ("segment", "line", "ray"):
        return {
            "type": kind,
            "points": [p, q],
            "style": rng.choice(("solid", "dashed")),
            **look(rng),
        }
    if kind == "vector":
        return {"type": kind, "points": [p, q], "weight": rng.choice(("thin", "medium", "thick"))}
    if kind == "polygon":
        if p[0] == q[0] or p[1] == q[1]:
            return None
        corners = [p, [q[0], p[1]], q, [p[0], q[1]]] if rng.random() < 0.5 else [p, [q[0], p[1]], q]
        return {
            "type": kind,
            "points": corners,
            "fill": rng.choice(("none", "translucent")),
            **look(rng),
        }
    if kind == "circle":
        return {"type": kind, "coord": p, "radius": max(steps[0], abs(q[0] - p[0])), **look(rng)}
    if kind == "ellipse":
        return {
            "type": kind,
            "coord": p,
            "radii": [steps[0] * rng.randint(1, 4), steps[1] * rng.randint(1, 3)],
            "angle": rng.choice((0, 30, 45, 90)),
        }
    if kind == "function":
        made = {"type": kind, "equation": rng.choice(EQUATIONS), **look(rng)}
        # Only a curve some of which is in view: the agent refuses the rest.
        return (
            made
            if not plane.problems({"plane": {"range": ranges, "step": steps}, "figures": [made]})
            else None
        )
    return {"type": "label", "coord": p, "label": rng.choice(NAMES)}


def coordinate_plane(rng: random.Random) -> Visual:
    if rng.random() < 0.15:
        ranges, steps, settings = [[0, 10], [0, 10]], [1.0, 1.0], {}
    else:
        (x, sx), (y, sy) = axis(rng), axis(rng)
        ranges, steps = [x, y], [sx, sy]
        settings = {"range": ranges, "step": steps}
    if rng.random() < 0.3:
        settings["markings"] = rng.choice(("graph", "grid", "axes", "none"))
    if rng.random() < 0.3:
        settings["labels"] = [rng.choice(AXIS_NAMES), rng.choice(AXIS_NAMES)]
    if rng.random() < 0.3:
        settings["labelLocation"] = rng.choice(("onAxis", "alongEdge"))
    if rng.random() < 0.2:
        settings["showAxisArrows"] = {
            k: rng.random() < 0.5 for k in ("xMin", "xMax", "yMin", "yMax")
        }
    if rng.random() < 0.2:
        settings["showAxisTicks"] = {"x": rng.random() < 0.7, "y": rng.random() < 0.7}
    figures = [made for _ in range(rng.randint(0, 6)) if (made := figure(rng, ranges, steps))]
    visual: Visual = {"kind": "coordinate_plane", "figures": figures}
    if settings:
        visual["plane"] = settings
    if rng.random() < 0.5:
        visual["title"] = rng.choice(("Plano cartesiano", "Ubica los puntos", "Simetría"))
    return visual
