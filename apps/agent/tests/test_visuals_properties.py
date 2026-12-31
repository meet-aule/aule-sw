"""Generated visuals against the contract, the show tool and what a screen can draw.

Every case comes from a seeded ``random.Random``, so a failure names its seed
and repeats exactly. All texts are random characters, invented here.
"""

import math
import random
import re
import string
from collections.abc import Callable
from copy import deepcopy
from decimal import Decimal
from fractions import Fraction
from functools import cache
from typing import Any

import pytest
from jsonschema import Draft202012Validator
from plane_cases import coordinate_plane

from aule_agent import arrange, visuals
from aule_agent.plot import TILED, round_step

Visual = dict[str, Any]
Point = tuple[int | float, int | float]

CONTRACT = visuals.schema()
KINDS: list[str] = CONTRACT["properties"]["kind"]["enum"]
# BMP letters a Spanish or English lesson writes, digits and math signs.
ALPHABET = string.ascii_letters + string.digits + " áéíóúñüÁÑ¿¡?+-=×÷/.,:()%"
CASES = 600


def size(rng: random.Random, low: int, high: int) -> int:
    """A count between low and high, at an end a third of the time: bounds are where bugs are."""
    return rng.choice((low, high)) if rng.random() < 0.33 else rng.randint(low, high)


def text(rng: random.Random, low: int, high: int) -> str:
    """Invented text of low to high characters, with one that is not a space when not empty."""
    chars = [rng.choice(ALPHABET) for _ in range(size(rng, low, high))]
    if chars and not "".join(chars).strip():
        chars[0] = "x"
    return "".join(chars)


def amount(rng: random.Random, low: float, high: float) -> int | float:
    """A number from low to high as a lesson writes one: whole, a half, two decimals or any."""
    style = rng.randrange(4)
    if style == 0 and math.ceil(low) <= math.floor(high):
        return rng.randint(math.ceil(low), math.floor(high))
    if style == 1 and math.ceil(low * 2) <= math.floor(high * 2):
        return rng.randint(math.ceil(low * 2), math.floor(high * 2)) / 2
    if style == 2:
        return min(max(round(rng.uniform(low, high), 2), low), high)
    return rng.uniform(low, high)


def titled(rng: random.Random, visual: Visual) -> Visual:
    if rng.random() < 0.5:
        visual["title"] = text(rng, 1, 80)
    return visual


def exercise(rng: random.Random) -> Visual:
    visual: Visual = {
        "kind": "exercise",
        "lines": [text(rng, 1, 60) for _ in range(size(rng, 1, 6))],
    }
    if rng.random() < 0.5:
        options: list[str] = []
        wanted = size(rng, 2, 4)
        while len(options) < wanted:
            if (option := text(rng, 1, 40)) not in options:
                options.append(option)
        visual["options"] = options
    return titled(rng, visual)


def code(rng: random.Random) -> Visual:
    lines = [(" " * rng.randint(0, 8) + text(rng, 1, 52))[:60] for _ in range(size(rng, 1, 6))]
    return titled(rng, {"kind": "code", "lines": lines})


def fraction(rng: random.Random) -> dict[str, Any]:
    drawn: dict[str, Any] = {"numerator": rng.randint(0, 24), "denominator": rng.randint(1, 12)}
    if rng.random() < 0.3:
        drawn["label"] = text(rng, 1, 20)
    if rng.random() < 0.3:
        drawn["labelled"] = rng.random() < 0.5
    return drawn


def fractions(kind: str) -> Callable[[random.Random], Visual]:
    def generate(rng: random.Random) -> Visual:
        return titled(
            rng, {"kind": kind, "fractions": [fraction(rng) for _ in range(size(rng, 1, 4))]}
        )

    return generate


def on_line(rng: random.Random, start: float, end: float, step: float) -> int | float:
    """A number on the line: an end, a tick or anywhere between."""
    ticks = int((end - start) / step)
    value = rng.choice((start, end, start + rng.randint(0, ticks) * step, rng.uniform(start, end)))
    return min(max(value, start), end)


def number_line(rng: random.Random) -> Visual:
    start = rng.choice((0, 0, rng.randint(-100, 100), amount(rng, -1000, 1000)))
    if rng.random() < 0.7:
        step = rng.choice((1, 1, 2, 5, 10, 100, 0.5, 0.25, 0.1, 0.01))
        end = start + size(rng, 1, visuals.MAX_STEPS) * step
    else:
        end = start + amount(rng, 0.01, 1000)
        step = (end - start) / rng.uniform(1, visuals.MAX_STEPS)
    visual: Visual = {"kind": "number_line", "from": start, "to": end, "step": step}
    if rng.random() < 0.6:
        visual["marks"] = [on_line(rng, start, end, step) for _ in range(size(rng, 0, 8))]
    if rng.random() < 0.6:
        visual["jumps"] = []
        for _ in range(size(rng, 0, 6)):
            jump: dict[str, Any] = {
                "from": on_line(rng, start, end, step),
                "to": on_line(rng, start, end, step),
            }
            if rng.random() < 0.5:
                jump["label"] = text(rng, 1, 12)
            visual["jumps"].append(jump)
    if rng.random() < 0.3:
        rel = rng.choice(("lt", "le", "ge", "gt"))
        visual["inequality"] = {"value": on_line(rng, start, end, step), "rel": rel}
    if rng.random() < 0.3:
        visual["labelTicks"] = rng.random() < 0.5
    if (ticks := whole_steps(visual)) is not None and rng.random() < 0.4:
        first, second = sorted(rng.sample(range(len(ticks)), 2))
        # At least a step apart: not the short last gap of a line that ends between steps.
        if Fraction(ticks[second]) - Fraction(ticks[first]) >= Fraction(step) * (1 - 10**-9):
            visual["labelRange"] = [ticks[first], ticks[second]]
    if visual.get("marks") and not visual.get("jumps") and rng.random() < 0.6:
        names = [rng.choice(("A", "B", "C", "", "3/4", text(rng, 1, 12))) for _ in visual["marks"]]
        visual["names"] = names[: size(rng, 1, len(names))]
    return titled(rng, visual)


def whole_steps(visual: Visual) -> list[int | float] | None:
    """The ticks of a line the screen draws every tick of, from its start to its end."""
    start, end, step = visual["from"], visual["to"], visual["step"]
    count = (Fraction(end) - Fraction(start)) / Fraction(step)
    if count > visuals.DRAWN_STEPS:
        return None
    ticks = [start + i * step for i in range(math.floor(count) + 1)]
    # A line that ends between two steps has its end as one more tick.
    return ticks if end - ticks[-1] <= step * 1e-9 else [*ticks, end]


def dot_array(rng: random.Random) -> Visual:
    return titled(rng, {"kind": "dot_array", "rows": size(rng, 1, 12), "columns": size(rng, 1, 12)})


def counters(rng: random.Random) -> Visual:
    groups: list[dict[str, Any]] = []
    for _ in range(size(rng, 1, 6)):
        group: dict[str, Any] = {"count": size(rng, 1, 30)}
        if rng.random() < 0.5:
            group["fill"] = rng.choice(("solid", "open"))
        if rng.random() < 0.3:
            group["label"] = text(rng, 1, 20)
        groups.append(group)
    visual: Visual = {"kind": "counters", "groups": groups}
    if rng.random() < 0.4:
        visual["icon"] = rng.choice(CONTRACT["properties"]["icon"]["enum"])
    return titled(rng, visual)


def table(rng: random.Random) -> Visual:
    headers = [text(rng, 1, 24) for _ in range(size(rng, 1, 5))]
    cells = [
        [text(rng, 0, 24) for _ in range(size(rng, 1, len(headers)))]
        for _ in range(size(rng, 1, 6))
    ]
    return titled(rng, {"kind": "table", "headers": headers, "cells": cells})


def other_than(rng: random.Random, series: list[str]) -> str:
    """A bar's label that is neither series, as the agent compares them."""
    names = {visuals._as_name(name) for name in series}
    while visuals._as_name(label := text(rng, 1, 16)) in names:
        pass
    return label


def bar_chart(rng: random.Random) -> Visual:
    if rng.random() < 0.4:
        series = distinct(rng, 2, 2, 16)
        pairs = [
            {
                "label": other_than(rng, series),
                "values": [amount(rng, 0, 1_000_000) for _ in range(2)],
            }
            for _ in range(size(rng, 1, 5))
        ]
        return titled(rng, {"kind": "bar_chart", "series": series, "bars": pairs})
    bars = [
        {"label": text(rng, 1, 16), "value": amount(rng, 0, 1_000_000)}
        for _ in range(size(rng, 1, 8))
    ]
    return titled(rng, {"kind": "bar_chart", "bars": bars})


def plot(rng: random.Random) -> Visual:
    chart = rng.choice(("bar", "line", "pic", "histogram", "dotplot"))
    most = {"histogram": 9, "dotplot": 21}.get(chart, 8)
    count = size(rng, 2 if chart == "histogram" else 1, most)
    wanted = count - 1 if chart == "histogram" else count
    visual: Visual = {
        "kind": "plot",
        "chart": chart,
        "categories": [text(rng, 1, 16) for _ in range(count)],
    }
    if chart in TILED:
        # Whole pictures or dots, at most 10 to a column; a scale left out is 1 for them.
        step = rng.choice((1, 2, 5, 10, 0.5, 0.25, 1000)) if rng.random() < 0.7 else 1
        if step != 1 or rng.random() < 0.5:
            visual["scaleY"] = step
        tiles = size(rng, 1, 10)
        visual["values"] = [rng.randint(0, tiles) * step for _ in range(wanted)]
        if rng.random() < 0.5:
            visual["maxY"] = tiles * step
    else:
        visual["values"] = [amount(rng, 0, 1_000_000) for _ in range(wanted)]
        top = max(visual["values"])
        if rng.random() < 0.5:
            top = min(1_000_000, top * rng.choice((1, 1.25, 2))) or rng.randint(1, 10)
            visual["maxY"] = top
        if rng.random() < 0.5:
            # Up to twice as fine as the round scale: 20 lines at most.
            visual["scaleY"] = float(round_step(Fraction(repr(float(top))), False)) / rng.choice(
                (1, 2)
            )
    if rng.random() < 0.3:
        visual["labelInterval"] = size(rng, 1, 20)
    for field in ("xLabel", "yLabel"):
        if rng.random() < 0.5:
            visual[field] = text(rng, 1, 32)
    if chart == "pic":
        visual["picture"] = rng.choice(CONTRACT["properties"]["picture"]["enum"])
    return titled(rng, visual)


def bar_model(rng: random.Random) -> Visual:
    model = rng.choice(("part_whole", "comparison"))
    bars = [
        {"label": text(rng, 1, 16), "value": amount(rng, 0.01, 1_000_000)}
        for _ in range(2 if model == "comparison" else size(rng, 2, 4))
    ]
    visual = {"kind": "bar_model", "model": model, "bars": bars, "relationLabel": text(rng, 1, 24)}
    return titled(rng, visual)


def operand(rng: random.Random) -> str:
    whole = "0" if rng.random() < 0.15 else str(rng.randint(1, 10 ** size(rng, 1, 5) - 1))
    if rng.random() < 0.5:
        return whole
    return f"{whole}.{rng.randint(0, 10 ** (digits := size(rng, 1, 2)) - 1):0{digits}d}"


def columns_of(a: str, b: str) -> int:
    """The columns of a written sum: the longest whole part and the longest decimals."""
    whole = max(len(n.partition(".")[0]) for n in (a, b))
    return whole + max(len(n.partition(".")[2]) for n in (a, b))


def column_operation(rng: random.Random) -> Visual:
    operator = rng.choice("+-")
    a, b = operand(rng), operand(rng)
    if operator == "-" and Decimal(a) < Decimal(b):
        a, b = b, a
    visual: Visual = {"kind": "column_operation", "operator": operator, "operands": [a, b]}
    if rng.random() < 0.6:
        visual["worked"] = rng.randint(0, min(7, columns_of(a, b)))
    return titled(rng, visual)


def long_division(rng: random.Random) -> Visual:
    dividend, divisor = rng.randint(0, 9999), rng.randint(1, rng.choice((9, 99, 999)))
    visual: Visual = {"kind": "long_division", "dividend": dividend, "divisor": divisor}
    if rng.random() < 0.6:
        visual["worked"] = rng.randint(0, min(4, len(str(dividend // divisor))))
    return titled(rng, visual)


def rectangle(rng: random.Random) -> Visual:
    visual = {
        "kind": "rectangle",
        "width": amount(rng, 0.01, 1000),
        "height": amount(rng, 0.01, 1000),
    }
    if rng.random() < 0.5:
        visual["unit"] = text(rng, 1, 8)
    return titled(rng, visual)


def star_corners(rng: random.Random, n: int) -> list[Point]:
    """n corners in order around an inside point, no turn as wide as a half circle.

    Each side then stays inside its own angle seen from that point, so no two
    sides meet but neighbours at their corner: a simple polygon by construction.
    """
    while True:
        vectors = {
            (round(r * math.cos(a)), round(r * math.sin(a)))
            for a, r in ((rng.uniform(0, math.tau), rng.uniform(5, 50)) for _ in range(n))
        }
        around = sorted(vectors, key=lambda v: math.atan2(v[1], v[0]))
        angles = [math.atan2(y, x) for x, y in around]
        gaps = [b - a for a, b in zip(angles, angles[1:] + [angles[0] + math.tau], strict=True)]
        if len(around) == n and all(0 < gap < math.pi - 0.05 for gap in gaps):
            break
    dx, dy = rng.randint(-50, 50), rng.randint(-50, 50)
    scale = rng.choice((1, 1, 0.5, 0.25))
    return [((x + dx) * scale, (y + dy) * scale) for x, y in around]


def polygon(rng: random.Random) -> Visual:
    way = rng.choice(("regular", "sides", "points"))
    visual: Visual = {"kind": "polygon"}
    if way == "regular":
        visual["regular"] = sides = size(rng, 3, 12)
        if rng.random() < 0.6:
            visual["side"] = amount(rng, 0.01, 100)
    elif way == "sides":
        sides = 3
        a, b = rng.randint(1, 50), rng.randint(1, 50)
        third = rng.randint(abs(a - b) + 1, a + b - 1)
        visual["sides"] = rng.sample([a, b, third], 3)
        if rng.random() < 0.3:
            visual["sides"] = [n * 0.5 for n in visual["sides"]]
    else:
        sides = size(rng, 3, 12)
        visual["points"] = [list(corner) for corner in star_corners(rng, sides)]
    if rng.random() < 0.5:
        visual["labels"] = [
            rng.choice(("?", "", text(rng, 1, 12))) for _ in range(size(rng, 1, sides))
        ]
    if rng.random() < 0.4:
        visual["unit"] = text(rng, 1, 8)
    measured(rng, visual, sides)
    return titled(rng, visual)


def side_lengths(visual: Visual) -> list[float] | None:
    """A polygon's sides in its own units, numbered as its labels are."""
    if "sides" in visual:
        return [float(side) for side in visual["sides"]]
    if "points" in visual:
        points = visual["points"]
        return [math.dist(a, b) for a, b in zip(points, points[1:] + points[:1], strict=True)]
    return [float(visual["side"])] * visual["regular"] if "side" in visual else None


def measured(rng: random.Random, visual: Visual, corners: int) -> None:
    """A ruler along a side short enough for it, and a protractor on a corner, sometimes."""
    lengths = side_lengths(visual)
    if lengths and rng.random() < 0.3:
        side = rng.randint(1, corners)
        if lengths[side - 1] <= 30:
            shortest = max(1, math.ceil(lengths[side - 1] - 1e-9))
            ruler: dict[str, Any] = {"length": rng.randint(shortest, 30)}
            if side != 1 or rng.random() < 0.5:
                ruler["side"] = side
            ruler |= rulings(rng)
            visual["ruler"] = ruler
    if rng.random() < 0.3:
        visual["protractor"] = {"corner": rng.randint(1, corners)} if rng.random() < 0.7 else {}
        if rng.random() < 0.5:
            visual["protractor"]["arm"] = size(rng, 0, 180)


def rulings(rng: random.Random) -> dict[str, Any]:
    """A ruler's unit and its marks in a unit, sometimes."""
    found: dict[str, Any] = {}
    if rng.random() < 0.6:
        found["unit"] = rng.choice(CONTRACT["properties"]["ruler"]["properties"]["unit"]["enum"])
    if rng.random() < 0.6:
        found["ticks"] = rng.choice(CONTRACT["properties"]["ruler"]["properties"]["ticks"]["enum"])
    return found


def clock(rng: random.Random) -> Visual:
    visual: Visual = {"kind": "clock", "hour": size(rng, 1, 12)}
    if rng.random() < 0.6:
        visual["minute"] = size(rng, 0, 59)
    if rng.random() < 0.4:
        visual["focusHand"] = rng.choice(("hour", "minute"))
    if rng.random() < 0.3:
        visual["protractor"] = {}
        for field, high in (("angle", 359), ("arm", 180)):
            if rng.random() < 0.5:
                visual["protractor"][field] = size(rng, 0, high)
    return titled(rng, visual)


def contour(rng: random.Random) -> Visual:
    count = size(rng, 2, 64)
    segments = []
    for _ in range(size(rng, 1, 16)):
        start = rng.randint(0, count - 1)
        values = [round(rng.uniform(-12, 12), 1) for _ in range(size(rng, 1, count - start))]
        segments.append({"from": start, "values": values})
    expected = rng.choice(("rising", "falling"))
    return titled(
        rng, {"kind": "contour", "count": count, "segments": segments, "expected": expected}
    )


def labels(rng: random.Random, count: int, width: float, most: int = 24) -> list[str]:
    """Invented card labels, each cut until it fits its card."""
    found = []
    for _ in range(count):
        label = text(rng, 1, most)
        while not arrange.fits(label, width):
            label = label[:-1].strip() or "x"
        found.append(label)
    return found


def short(rng: random.Random, room: float, most: int) -> str:
    """An invented one-line label no wider than room at the size labels are drawn."""
    label = text(rng, 1, most).strip() or "x"
    while arrange.text_width(label, arrange.LABEL) > room:
        label = label[:-1].strip() or "x"
    return label


def sorter(rng: random.Random) -> Visual:
    count = size(rng, 2, 6)
    visual: Visual = {"kind": "sorter", "cards": []}
    shape = rng.choice(("row", "row", "vertical", "timeline"))
    if shape == "vertical":
        count = min(count, 3)
        visual["layout"] = "vertical"
    elif shape == "timeline":
        visual["variant"] = "timeline"
    elif rng.random() < 0.3:
        visual["layout"] = "horizontal"
    if rng.random() < 0.6:
        room = arrange.TIMELINE_LABEL_ROOM if shape == "timeline" else arrange.UPRIGHT_LABEL
        legend: dict[str, Any] = {}
        for end in ("startLabel", "endLabel"):
            if rng.random() < 0.8:
                legend[end] = short(rng, room, 12)
        for cap in ("startCap", "endCap"):
            if rng.random() < 0.3:
                legend[cap] = rng.choice(("arrow", "bar", "none"))
        if rng.random() < 0.3:
            legend["position"] = rng.choice(("above", "below"))
        visual["legend"] = legend or {"endCap": "arrow"}
    visual["cards"] = labels(rng, count, arrange.card_width({**visual, "cards": [""] * count}))
    return titled(rng, visual)


def orderer(rng: random.Random) -> Visual:
    visual: Visual = {"kind": "orderer"}
    count = size(rng, 2, 6)
    if rng.random() < 0.3:
        visual["layout"] = "vertical"
        count = min(count, 3)
    width = arrange.orderer_width(visual.get("layout"))
    cards: list[str] = []
    while len(cards) < count:
        (card,) = labels(rng, 1, width)
        if card not in cards:
            cards.append(card)
    visual["cards"] = cards
    return titled(rng, visual)


def categorizer(rng: random.Random) -> Visual:
    bins: list[str] = []
    wanted = size(rng, 2, 3)
    while len(bins) < wanted:
        if (name := short(rng, arrange.bin_width(wanted) - 2 * arrange.PAD, 20)) not in bins:
            bins.append(name)
    visual: Visual = {
        "kind": "categorizer",
        "cards": labels(rng, size(rng, 2, 6), arrange.BIN_CARD),
        "bins": bins,
    }
    if rng.random() < 0.4:
        visual["shuffle"] = rng.random() < 0.5
    return titled(rng, visual)


def matcher(rng: random.Random) -> Visual:
    count = size(rng, 2, 6)
    width = arrange.row_width(count)
    visual: Visual = {
        "kind": "matcher",
        "left": labels(rng, count, width),
        "right": labels(rng, count, width),
    }
    if rng.random() < 0.6:
        room = count * width + (count - 1) * arrange.GAP
        visual["headings"] = [short(rng, room, 24) for _ in range(2)]
    if rng.random() < 0.4:
        visual["orderMatters"] = rng.random() < 0.5
    return titled(rng, visual)


def typed(rng: random.Random, visual: Visual, *, question: bool) -> Visual:
    """A drawing to write the answer in: its question, and text before and after the box."""
    if question or rng.random() < 0.5:
        visual["lines"] = [text(rng, 1, 60) for _ in range(size(rng, 1, 6))]
    for field in ("prefix", "suffix"):
        if rng.random() < 0.5:
            visual[field] = text(rng, 1, 24)
    return titled(rng, visual)


def numeric_input(rng: random.Random) -> Visual:
    visual: Visual = {"kind": "numeric_input"}
    if rng.random() < 0.5:
        visual["labelText"] = text(rng, 1, 60)
    if rng.random() < 0.5:
        visual["size"] = rng.choice(("normal", "small"))
    if rng.random() < 0.5:
        visual["coefficient"] = rng.random() < 0.5
    if rng.random() < 0.5:
        visual["textAlign"] = rng.choice(("left", "right", "center"))
    return typed(rng, visual, question=True)


def expression(rng: random.Random) -> Visual:
    visual: Visual = {"kind": "expression"}
    if rng.random() < 0.5:
        visual["labelText"] = text(rng, 1, 60)
    if rng.random() < 0.5:
        sets = ["basic", "basic+div", "prealgebra", "basic relations", "advanced relations"]
        visual["buttonSets"] = rng.sample(sets, size(rng, 1, 5))
    if rng.random() < 0.5:
        visual["extraKeys"] = rng.sample("abcmnpqtxyz", size(rng, 1, 4))
    if rng.random() < 0.5:
        visual["times"] = rng.random() < 0.5
    return typed(rng, visual, question=True)


def matrix(rng: random.Random) -> Visual:
    visual: Visual = {"kind": "matrix", "matrixBoardSize": [size(rng, 1, 6), size(rng, 1, 6)]}
    return typed(rng, visual, question=False)


def lines(rng: random.Random) -> list[str]:
    return [text(rng, 1, 60) for _ in range(size(rng, 1, 6))]


def definition(rng: random.Random) -> Visual:
    return titled(rng, {"kind": "definition", "prompt": text(rng, 1, 40), "lines": lines(rng)})


def explanation(rng: random.Random) -> Visual:
    visual: Visual = {"kind": "explanation", "lines": lines(rng)}
    if rng.random() < 0.5:
        visual["prompt"] = text(rng, 1, 40)
    return titled(rng, visual)


def distinct(rng: random.Random, low: int, high: int, longest: int) -> list[str]:
    found: list[str] = []
    wanted = size(rng, low, high)
    while len(found) < wanted:
        if (option := text(rng, 1, longest)) not in found:
            found.append(option)
    return found


def graded_group(rng: random.Random) -> Visual:
    questions = [
        {"text": text(rng, 1, 50), "options": distinct(rng, 2, 4, 12)}
        for _ in range(size(rng, 1, 2))
    ]
    visual: Visual = {"kind": "graded_group", "questions": questions}
    if rng.random() < 0.5:
        visual["hint"] = text(rng, 1, 120)
    return titled(rng, visual)


def grid_point(rng: random.Random) -> list[int]:
    return [size(rng, 0, 100), size(rng, 0, 100)]


def shape(rng: random.Random) -> dict[str, Any]:
    kind = rng.choice(("text", "line", "arrow", "box", "ellipse", "stroke"))
    if kind == "text":
        return {"shape": kind, "points": [grid_point(rng)], "label": text(rng, 1, 24)}
    while True:
        points = [grid_point(rng) for _ in range(size(rng, 2, 12) if kind == "stroke" else 2)]
        (x1, y1), (x2, y2) = points[0], points[1]
        if kind in ("box", "ellipse") and (x1 == x2 or y1 == y2):
            continue
        if len({tuple(point) for point in points}) > 1:
            return {"shape": kind, "points": points}


def map_with_places(rng: random.Random) -> Visual:
    known = visuals.maps()
    assert known
    name = rng.choice(sorted(known["maps"]))
    west, south, east, north = known["maps"][name]["frame"]
    inside = [
        place[rng.choice(("es", "en"))]
        for place in known["places"]
        if west <= place["at"][0] <= east and south <= place["at"][1] <= north
    ]
    visual: Visual = {"kind": "map", "map": name}
    if rng.random() < 0.8:
        visual["places"] = rng.sample(inside, size(rng, 1, 8))
        if rng.random() < 0.4:
            visual["hideNames"] = True
    return visual


def label_image(rng: random.Random) -> Visual:
    markers: list[dict[str, Any]] = []
    for _ in range(size(rng, 1, 8)):
        x, y = grid_point(rng)
        if all(math.dist((x, y), (m["x"], m["y"])) >= visuals.MARKERS_APART for m in markers):
            markers.append({"x": x, "y": y, "label": text(rng, 1, 40)})
    if not markers:
        markers.append({"x": 50, "y": 50, "label": text(rng, 1, 40)})
    visual: Visual = {
        "kind": "label_image",
        "shapes": [shape(rng) for _ in range(size(rng, 1, 12))],
        "markers": markers,
        "choices": distinct(rng, 2, 8, 20),
    }
    if rng.random() < 0.3:
        visual["hideChoices"] = rng.random() < 0.5
    if rng.random() < 0.3:
        visual["ruler"] = {"length": size(rng, 1, 30)} | rulings(rng)
        if rng.random() < 0.5:
            visual["ruler"]["at"] = grid_point(rng)
        if rng.random() < 0.5:
            visual["ruler"]["angle"] = size(rng, 0, 359)
        if rng.random() < 0.5:
            visual["ruler"]["scale"] = amount(rng, 1, 100)
    if rng.random() < 0.3:
        visual["protractor"] = {}
        for field, make in (
            ("at", lambda: grid_point(rng)),
            ("angle", lambda: size(rng, 0, 359)),
            ("arm", lambda: size(rng, 0, 180)),
        ):
            if rng.random() < 0.5:
                visual["protractor"][field] = make()
    return titled(rng, visual)


GENERATORS: dict[str, Callable[[random.Random], Visual]] = {
    "exercise": exercise,
    "code": code,
    "fraction_bars": fractions("fraction_bars"),
    "fraction_circle": fractions("fraction_circle"),
    "number_line": number_line,
    "dot_array": dot_array,
    "counters": counters,
    "sorter": sorter,
    "table": table,
    "bar_chart": bar_chart,
    "plot": plot,
    "bar_model": bar_model,
    "column_operation": column_operation,
    "long_division": long_division,
    "matcher": matcher,
    "orderer": orderer,
    "rectangle": rectangle,
    "polygon": polygon,
    "categorizer": categorizer,
    "clock": clock,
    "contour": contour,
    "coordinate_plane": coordinate_plane,
    "expression": expression,
    "matrix": matrix,
    "numeric_input": numeric_input,
    "definition": definition,
    "explanation": explanation,
    "graded_group": graded_group,
    "label_image": label_image,
    "map": map_with_places,
}


def generated(kind: str, seed: int) -> Visual:
    return GENERATORS[kind](random.Random(f"{kind}-{seed}"))


def test_there_is_a_generator_for_every_kind_of_the_contract() -> None:
    assert set(GENERATORS) == set(KINDS)


@pytest.mark.parametrize("kind", KINDS)
def test_every_generated_visual_is_one_a_screen_can_draw(kind: str) -> None:
    for seed in range(CASES):
        visual = generated(kind, seed)
        assert visuals.problems(visual) == [], (seed, visual)


@cache
def tools() -> tuple[tuple[dict[str, Any], Draft202012Validator], ...]:
    found = []
    for progressive in (False, True):
        tool = visuals.tool_schema(progressive=progressive)
        found.append((tool, Draft202012Validator(tool["parameters"])))
    return tuple(found)


@pytest.mark.parametrize("kind", KINDS)
def test_the_tool_admits_every_drawable_visual_of_a_kind_it_offers_and_nothing_hidden(
    kind: str,
) -> None:
    # The model's tool has no allOf, so it admits more than the contract; it must
    # never refuse what the contract and the screen accept, unless it hides that
    # kind or field from this model on purpose.
    for seed in range(CASES):
        visual = generated(kind, seed)
        for tool, validator in tools():
            offered = kind in tool["parameters"]["properties"]["kind"]["enum"]
            hidden = set(visual) - set(tool["parameters"]["properties"])
            assert validator.is_valid(visual) == (offered and not hidden), (seed, visual, hidden)


def required_by_kind() -> dict[str, set[str]]:
    """Each kind's required fields, read from the contract's own rules."""
    found: dict[str, set[str]] = {}
    for rule in CONTRACT["allOf"]:
        named = rule["if"].get("properties", {}).get("kind", {})
        then = rule["then"]
        fields = set(then.get("required", []))
        fields.update(field for choice in then.get("oneOf", []) for field in choice["required"])
        for kind in named.get("enum", [named.get("const")]):
            if kind and fields:
                found.setdefault(kind, set()).update(fields)
    return found


def test_the_tool_tells_the_model_what_each_kind_it_offers_needs() -> None:
    required = required_by_kind()
    assert set(required) == set(KINDS), "the contract names what every kind needs"
    plain, progressive = (tool for tool, _ in tools())
    for kind, fields in required.items():
        tool = next(
            (
                t
                for t in (plain, progressive)
                if kind in t["parameters"]["properties"]["kind"]["enum"]
            ),
            None,
        )
        if tool is None:
            assert kind in visuals.DRAWN_BY_THE_AGENT
            continue
        for field in fields:
            assert re.search(rf"\b{field}\b", tool["description"]), (kind, field)


def nullable(node: object) -> bool:
    if isinstance(node, list):
        return any(nullable(item) for item in node)
    if not isinstance(node, dict):
        return False
    types = node.get("type")
    if types == "null" or (isinstance(types, list) and "null" in types) or node.get("nullable"):
        return True
    if None in node.get("enum", []):
        return True
    return any(nullable(value) for value in node.values())


def test_no_argument_of_either_show_tool_is_nullable() -> None:
    # The model's API rejects an enum on a nullable type, and only a real call shows it.
    for tool, _ in tools():
        assert not nullable(tool["parameters"])
        assert not {"allOf", "anyOf", "oneOf", "if"} & set(tool["parameters"])


def wrong_type(rng: random.Random, node: dict[str, Any], value: object) -> object:
    kind = node.get("type")
    if kind == "integer":
        return rng.choice(("7", 1.5, True))
    if kind == "number":
        return rng.choice(("7", None, [1]))
    if kind == "string":
        return rng.choice((7, ["x"], None))
    if kind == "boolean":
        return rng.choice(("yes", 1))
    if kind == "array":
        return rng.choice(({"x": 1}, "x"))
    if kind == "object":
        return rng.choice(("x", [value]))
    return {"not": "this"}


def broken(rng: random.Random, node: dict[str, Any], value: object) -> object:
    """A value that breaks one of the node's own rules, at its boundary when it has one."""
    integer = node.get("type") == "integer"
    ways: list[Callable[[], object]] = [lambda: wrong_type(rng, node, value)]
    if "maximum" in node:
        ways.append(lambda: node["maximum"] + (1 if integer else rng.choice((1e-6, 0.5, 1))))
    if "minimum" in node:
        ways.append(lambda: node["minimum"] - (1 if integer else rng.choice((1e-6, 0.5, 1))))
    if "exclusiveMinimum" in node:
        ways.append(lambda: node["exclusiveMinimum"] - rng.choice((0, 1e-6, 1)))
    if "maxLength" in node:
        ways.append(lambda: "x" * (node["maxLength"] + rng.randint(1, 3)))
    if node.get("minLength", 0) > 0:
        ways.append(lambda: "")
    if "pattern" in node:
        ways.append(
            lambda: next(
                candidate
                for candidate in ("   ", "01", "1.234", "-1", "1,5", "")
                if not re.search(node["pattern"], candidate)
            )
        )
    if "enum" in node:
        ways.append(lambda: "nowhere")
    if isinstance(value, list) and value and "maxItems" in node:
        ways.append(lambda: [*value, *[deepcopy(value[-1])] * (node["maxItems"] + 1 - len(value))])
    if isinstance(value, list) and node.get("minItems", 0) > 0:
        ways.append(lambda: value[: node["minItems"] - 1])
    return rng.choice(ways)()


def places(value: object, node: dict[str, Any], path: tuple[str | int, ...]) -> list[Any]:
    """Every value in a visual with the contract's rule for it, kind left out."""
    found: list[Any] = [(path, node)] if path else []
    if isinstance(value, dict):
        for key, item in value.items():
            if key != "kind":
                found += places(item, node["properties"][key], (*path, key))
    elif isinstance(value, list) and isinstance(node.get("items"), dict):
        for index, item in enumerate(value):
            found += places(item, node["items"], (*path, index))
    return found


def value_at(visual: Visual, path: tuple[str | int, ...]) -> object:
    value: Any = visual
    for key in path:
        value = value[key]
    return value


def replaced(visual: Visual, path: tuple[str | int, ...], value: object) -> Visual:
    changed = deepcopy(visual)
    holder: Any = changed
    for key in path[:-1]:
        holder = holder[key]
    holder[path[-1]] = value
    return changed


@pytest.mark.parametrize("kind", KINDS)
def test_one_value_past_its_bound_is_refused_with_a_message_that_names_it(kind: str) -> None:
    for seed in range(CASES):
        rng = random.Random(f"broken-{kind}-{seed}")
        visual = generated(kind, seed)
        path, node = rng.choice(places(visual, CONTRACT, ()))
        mutated = replaced(visual, path, broken(rng, node, value_at(visual, path)))
        found = visuals.problems(mutated)
        field = next(key for key in reversed(path) if isinstance(key, str))
        assert found and field in found[0], (seed, path, mutated, found[:1])


# What the contract admits and a screen drops, clamps or fails on: one rule
# broken in a drawable visual, and the field the refusal must name.
def off_the_line(rng: random.Random) -> tuple[Visual, str]:
    visual = generated("number_line", rng.randrange(10**6))
    start, end, span = visual["from"], visual["to"], visual["to"] - visual["from"]
    outside = rng.choice(
        (end + span * rng.choice((1e-9, 0.5, 2)), start - rng.choice((0.001, 1, span)))
    )
    if outside in (start, end) or start <= outside <= end:
        outside = end + 1
    if rng.random() < 0.5:
        marks = visual.get("marks", [])
        visual["marks"] = [*marks[:7], outside]
        rng.shuffle(visual["marks"])
        return visual, "marks"
    jumps = visual.get("jumps", [])[:5]
    jump = {"from": rng.choice((start, outside)), "to": outside}
    if rng.random() < 0.5:
        jump = {"from": jump["to"], "to": jump["from"]}
    visual["jumps"] = [*jumps, jump]
    return visual, "jumps"


def too_many_steps(rng: random.Random) -> tuple[Visual, str]:
    visual = generated("number_line", rng.randrange(10**6))
    span = visual["to"] - visual["from"]
    visual["step"] = rng.choice(
        (5e-324, span / (visuals.MAX_STEPS + rng.randint(1, 10**6)), span / (visuals.MAX_STEPS + 2))
    )
    return visual, "step"


def backwards(rng: random.Random) -> tuple[Visual, str]:
    visual = generated("number_line", rng.randrange(10**6))
    visual["from"], visual["to"] = visual["to"], rng.choice((visual["to"], visual["from"]))
    visual.pop("marks", None)
    visual.pop("jumps", None)
    return visual, "to"


def unbounded_number(rng: random.Random) -> tuple[Visual, str]:
    numbers: list[tuple[Visual, tuple[str | int, ...]]] = []
    while not numbers:
        visual = generated(rng.choice(KINDS), rng.randrange(10**6))
        numbers = [
            (visual, path)
            for path, node in places(visual, CONTRACT, ())
            if node.get("type") in ("number", "integer")
        ]
    visual, path = rng.choice(numbers)
    value = rng.choice((math.nan, math.inf, -math.inf, 10**400, -(10**400)))
    field = next(key for key in reversed(path) if isinstance(key, str))
    return replaced(visual, path, value), field


def long_row(rng: random.Random) -> tuple[Visual, str]:
    while len((visual := generated("table", rng.randrange(10**6)))["headers"]) == 5:
        pass
    row = rng.randrange(len(visual["cells"]))
    visual["cells"][row] = [
        text(rng, 0, 24) for _ in range(rng.randint(len(visual["headers"]) + 1, 5))
    ]
    return visual, "cells"


def corners_of(rng: random.Random, low: int, high: int) -> Visual:
    while True:
        visual = generated("polygon", rng.randrange(10**6))
        if "points" in visual and low <= len(visual["points"]) <= high:
            return visual


def repeated_corner(rng: random.Random) -> tuple[Visual, str]:
    visual = corners_of(rng, 3, 11)
    points = visual["points"]
    again = points[0] if rng.random() < 0.5 else rng.choice(points)
    points.insert(
        len(points) if again is points[0] else rng.randrange(len(points) + 1), list(again)
    )
    visual.pop("labels", None)
    return visual, "points"


def convex_corners(rng: random.Random, n: int) -> list[Point]:
    """n corners of a convex polygon, every turn the same way, checked exactly."""
    while True:
        weights = [rng.random() + 0.01 for _ in range(n)]
        gaps = [0.3 + w / sum(weights) * (math.tau - 0.3 * n) for w in weights]
        if max(gaps) >= math.pi:
            continue
        angles = [sum(gaps[:i]) for i in range(n)]
        corners = [(round(200 * math.cos(a)), round(200 * math.sin(a))) for a in angles]
        turns = {
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0
            for a, b, c in zip(
                corners, corners[1:] + corners[:1], corners[2:] + corners[:2], strict=True
            )
        }
        if turns == {True}:
            return corners


def crossing_sides(rng: random.Random) -> tuple[Visual, str]:
    # Reversing the corners between two sides of a convex polygon that do not
    # meet makes them the two diagonals of a convex four-sided piece: they cross.
    n = rng.randint(4, 12)
    corners = convex_corners(rng, n)
    i = rng.randrange(n - 2)
    j = rng.randint(i + 2, n - 1 if i else n - 2)
    corners[i + 1 : j + 1] = corners[i + 1 : j + 1][::-1]
    return {"kind": "polygon", "points": [list(c) for c in corners]}, "points"


# Outlines that touch themselves exactly: a corner on another side, two sides
# crossing, a side going back along the one before. Drawn moved, turned and scaled.
TOUCHING = [
    [(0, 0), (8, 0), (8, 6), (4, 0), (0, 6)],
    [(0, 0), (4, 4), (4, 0), (0, 4)],
    [(0, 0), (6, 0), (3, 0), (3, 3)],
    [(0, 0), (4, 0), (4, 4), (0, 4), (2, 0)],
    [(0, 0), (6, 0), (6, 6), (3, 6), (3, -2), (0, 6)],
]


def touching_outline(rng: random.Random) -> tuple[Visual, str]:
    turns = rng.randrange(4)
    flip, scale = rng.choice((1, -1)), rng.choice((1, 2, 3, 0.5))
    dx, dy = rng.randint(-20, 20), rng.randint(-20, 20)
    corners = []
    for x, y in rng.choice(TOUCHING):
        for _ in range(turns):
            x, y = -y, x
        corners.append([(flip * x) * scale + dx, y * scale + dy])
    return {"kind": "polygon", "points": corners}, "points"


def too_many_labels(rng: random.Random) -> tuple[Visual, str]:
    while True:
        visual = generated("polygon", rng.randrange(10**6))
        sides = visual.get("regular") or len(visual.get("sides") or visual["points"])
        if sides < 12:
            visual["labels"] = ["?"] * rng.randint(sides + 1, 12)
            return visual, "labels"


def no_triangle(rng: random.Random) -> tuple[Visual, str]:
    # Quarters add up exactly in binary, so the equal case is equal on both sides.
    a, b = (rng.randint(1, 200) / rng.choice((1, 2, 4)) for _ in range(2))
    longest = a + b + rng.choice((0, 0, 0.25, rng.randint(1, 50)))
    return {"kind": "polygon", "sides": rng.sample([a, b, longest], 3)}, "sides"


def taking_more(rng: random.Random) -> tuple[Visual, str]:
    while True:
        a, b = operand(rng), operand(rng)
        if Decimal(a) != Decimal(b):
            small, large = sorted((a, b), key=Decimal)
            return {
                "kind": "column_operation",
                "operator": "-",
                "operands": [small, large],
            }, "operand"


def worked_too_far(rng: random.Random) -> tuple[Visual, str]:
    if rng.random() < 0.5:
        while columns_of(*(operands := [operand(rng), operand(rng)])) >= 7:
            pass
        operands.sort(key=Decimal, reverse=True)
        worked = rng.randint(columns_of(*operands) + 1, 7)
        visual = {"kind": "column_operation", "operator": rng.choice("+-"), "operands": operands}
        return {**visual, "worked": worked}, "worked"
    while len(str((dividend := rng.randint(0, 9999)) // (divisor := rng.randint(1, 999)))) >= 4:
        pass
    worked = rng.randint(len(str(dividend // divisor)) + 1, 4)
    return {
        "kind": "long_division",
        "dividend": dividend,
        "divisor": divisor,
        "worked": worked,
    }, "worked"


def tune_past_its_end(rng: random.Random) -> tuple[Visual, str]:
    visual = generated("contour", rng.randrange(10**6))
    count = visual["count"]
    start = rng.randint(max(0, count - 63), min(count, 63))
    values = [0.0] * rng.randint(count - start + 1, 64)
    visual["segments"] = [*visual["segments"][:15], {"from": start, "values": values}]
    rng.shuffle(visual["segments"])
    return visual, "segments"


def line_with(rng: random.Random, test: Callable[[Visual], bool]) -> Visual:
    while not test(visual := generated("number_line", rng.randrange(10**6))):
        pass
    return visual


def inequality_off_the_line(rng: random.Random) -> tuple[Visual, str]:
    visual = generated("number_line", rng.randrange(10**6))
    start, end, span = visual["from"], visual["to"], visual["to"] - visual["from"]
    value = rng.choice((end + span * rng.choice((1e-9, 0.5)), start - rng.choice((0.001, 1, span))))
    if start <= value <= end:
        value = end + 1
    visual["inequality"] = {"value": value, "rel": rng.choice(("lt", "le", "ge", "gt"))}
    return visual, "inequality"


def label_range_astray(rng: random.Random) -> tuple[Visual, str]:
    """Two labelled ticks the screen cannot keep: reversed, off a tick, off the
    line, or on a line too long to draw every tick of."""
    visual = line_with(
        rng, lambda line: whole_steps(line) is not None and len(whole_steps(line) or []) > 2
    )
    ticks = whole_steps(visual) or []
    first, second = sorted(rng.sample(range(len(ticks)), 2))
    pair = [ticks[first], ticks[second]]
    way = rng.randrange(4)
    if way == 0:
        pair.reverse()
    elif way == 1:
        # Past a tick by part of a step: on no tick, or at the end and so not before it.
        pair[0] += visual["step"] * rng.choice((0.5, 0.25, 1e-3))
    elif way == 2:
        pair[1] = visual["to"] + visual["step"]
    else:
        visual["step"] = (visual["to"] - visual["from"]) / rng.randint(
            visuals.DRAWN_STEPS + 1, 1000
        )
        pair = [visual["from"], visual["to"]]
    visual["labelRange"] = pair
    for field in ("marks", "jumps", "inequality", "names"):
        visual.pop(field, None)
    return visual, "labelRange"


def names_astray(rng: random.Random) -> tuple[Visual, str]:
    """More names than marks, or names on a line with jumps."""
    visual = line_with(rng, lambda line: len(line.get("marks", [])) < 8)
    visual.pop("labelRange", None)
    marks = visual.get("marks", [])
    if marks and rng.random() < 0.5:
        visual["jumps"] = [{"from": marks[0], "to": marks[-1]}]
        visual["names"] = ["A"] * rng.randint(1, len(marks))
    else:
        visual.pop("jumps", None)
        visual["names"] = ["A"] * rng.randint(len(marks) + 1, 8)
    return visual, "names"


SCREEN_LIMITS: list[Callable[[random.Random], tuple[Visual, str]]] = [
    off_the_line,
    inequality_off_the_line,
    label_range_astray,
    names_astray,
    too_many_steps,
    backwards,
    unbounded_number,
    long_row,
    repeated_corner,
    crossing_sides,
    touching_outline,
    too_many_labels,
    no_triangle,
    taking_more,
    worked_too_far,
    tune_past_its_end,
]


@pytest.mark.parametrize("limit", SCREEN_LIMITS, ids=lambda limit: limit.__name__)
def test_a_visual_past_a_screen_limit_is_refused_with_a_message_that_names_the_field(
    limit: Callable[[random.Random], tuple[Visual, str]],
) -> None:
    for seed in range(CASES):
        visual, field = limit(random.Random(f"{limit.__name__}-{seed}"))
        found = visuals.problems(visual)
        assert found and field in found[0], (seed, visual, found[:1])
