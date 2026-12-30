"""What a screen can draw of cards to arrange: Khan Academy's Perseus sorter,
orderer, categorizer and matcher (``contracts/visuals``).

The screen never draws a card's label smaller than the board's smallest
readable size (``TYPE.min`` of the page's design system, 13 CSS pixels on a
phone): it wraps a label on two lines at most, or keeps one with a stacked
fraction on one, in a card whose width depends on the kind and on how many
cards there are. A label that would not fit is refused here, with its field,
so the model shortens it. The widths, the rule and the measure of a text (the
width of each character of the page's font, ``ADVANCES``) are the page's own,
``apps/playground/web/src/visuals/arrange.ts`` and ``design.ts``, computed in
the same order so both sides reach the same verdict; the tests compare the
tables.
"""

from __future__ import annotations

import math
import re
from typing import Any

# Each kind and the fields only it takes (visuals.BOARD_ONLY).
FIELDS = {
    "sorter": ("cards", "layout", "variant", "legend"),
    "orderer": ("cards", "layout"),
    "categorizer": ("cards", "bins", "shuffle"),
    "matcher": ("left", "right", "headings", "orderMatters"),
}
KINDS = frozenset(FIELDS)

# The page's design system (visuals/design.ts) and its measures of cards
# (visuals/arrange.ts), in drawing units.
W = 800
SIDE = 16  # SPACE.edge
GAP = 16  # SPACE.gap
SPAN = W - 2 * SIDE
SMALLEST = 33  # TYPE.min
LABEL = 33  # TYPE.label
PAD = 6
TARGET = 100
WIDEST = 240
UPRIGHT = 480
MOST = 6
MOST_UPRIGHT = 3
TRAY_PAD = 10
BIN_CARD = 112
BIN_PAD = 4
TIMELINE_LABEL = 160
TIMELINE_LABEL_ROOM = TIMELINE_LABEL - 12
# A timeline's cards meet its line this far from its ends, clear of its caps.
CAPS = 30
LINES = 2
UPRIGHT_LABEL = W - SIDE - UPRIGHT - 30 - 18 - SIDE

# The width of each character of the page's font as a share of its size
# (design.ts, ADVANCES); one not listed counts as one em.
ADVANCES: tuple[tuple[str, float], ...] = (
    (" ", 0.12), (" ", 0.13), (" '", 0.24), (".,:·;", 0.31), ("j", 0.33),
    ("ií!¡°", 0.34), ("l-", 0.35), ("t[]f", 0.38), ("/", 0.39), ("IÍ²³", 0.4),
    ("()J", 0.41), ("?¿", 0.45), ('"', 0.47), ("s", 0.49), ("r", 0.5), ("z", 0.51),
    ("–c", 0.54), ("eé", 0.55), ("$−+×÷=<>€", 0.56), ("17aá52368904", 0.57),
    ("S", 0.58), ("vg", 0.59), ("xyoóZ", 0.6), ("F", 0.61), ("L", 0.62), ("q", 0.63),
    ("kEÉbd", 0.64), ("uúüp", 0.65), ("hnñP", 0.66), ("TYC", 0.67), ("BX", 0.69),
    ("AVÁ", 0.71), ("RG", 0.73), ("DKOÓQ", 0.75), ("UÚ", 0.76), ("NÑ", 0.77),
    ("H", 0.81), ("—", 0.84), ("w", 0.87), ("…", 0.88), ("M", 0.94), ("m%", 0.97),
    ("W", 1.04),
)  # fmt: skip
_ADVANCE = {c: width for chars, width in ADVANCES for c in chars}
# A tight a/b is a stacked fraction (design.ts, runs); JavaScript's \d is ASCII only.
_FRACTION = re.compile(r"([0-9]+)/([0-9]+)")
_DIGIT = 0.78
_BAR = 0.12
_SPACE_EM = 0.3


def text_width(text: str, size: float) -> float:
    """design.ts's ``textWidth``: added up character by character, as it does."""
    ems = 0.0
    for c in text:
        ems += _ADVANCE.get(c, 1)
    return ems * size


def _digit_size(size: float) -> float:
    # Math.round, not Python's round-half-even.
    return math.floor(max(min(size, SMALLEST), size * _DIGIT) * 10 + 0.5) / 10


def _runs(raw: str) -> list[str | tuple[str, str]]:
    parts: list[str | tuple[str, str]] = []
    last = 0
    for match in _FRACTION.finditer(raw):
        if match.start() > last:
            parts.append(raw[last : match.start()])
        parts.append((match[1], match[2]))
        last = match.end()
    if last < len(raw):
        parts.append(raw[last:])
    return parts or [raw]


def math_width(raw: str, size: float) -> float:
    """design.ts's ``mathWidth``: a line with its fractions stacked."""
    total = 0.0
    for run in _runs(raw):
        if isinstance(run, str):
            spaces = (run[:1].isspace()) + (run[-1:].isspace())
            width = text_width(run.strip(), size) + spaces * _SPACE_EM * size
        else:
            small = _digit_size(size)
            width = max(text_width(run[0], small), text_width(run[1], small)) + 2 * _BAR * size
        total += width
    return total


def fits(text: str, width: float) -> bool:
    """Whether a label fits a card ``width`` wide at the smallest size: broken
    between words into two lines at most, or on one line when it has a fraction."""
    room = width - 2 * PAD
    if _FRACTION.search(text):
        return math_width(text, SMALLEST) <= room
    lines, current = 0, ""
    for word in (part for part in text.split(" ") if part):
        if math_width(word, SMALLEST) > room:
            return False
        joined = f"{current} {word}" if current else word
        if current and math_width(joined, SMALLEST) > room:
            lines, current = lines + 1, word
        else:
            current = joined
    return lines + (1 if current else 0) <= LINES


def row_width(count: int) -> float:
    return min(WIDEST, (SPAN - (count - 1) * GAP) / count)


def timeline_ends(legend: dict[str, Any]) -> tuple[float, float]:
    start = SIDE + (TIMELINE_LABEL if legend.get("startLabel") else 0)
    end = W - SIDE - (TIMELINE_LABEL if legend.get("endLabel") else 0)
    return start, end


def timeline_width(count: int, legend: dict[str, Any]) -> int:
    """The widest whole width at which two cards on one side of the line keep GAP apart."""
    if count < 3:
        return WIDEST
    start, end = timeline_ends(legend)
    for width in range(WIDEST, TARGET, -1):
        first = max(start + CAPS, SIDE + width / 2)
        last = min(end - CAPS, W - SIDE - width / 2)
        if 2 * (last - first) / (count - 1) >= width + GAP:
            return width
    return TARGET


def orderer_width(layout: str | None) -> float:
    if layout == "vertical":
        return (SPAN - GAP - 2 * TRAY_PAD) / 2
    return (SPAN - 2 * TRAY_PAD - (MOST - 1) * GAP) / MOST


def bin_width(bins: int) -> float:
    return (SPAN - (bins - 1) * GAP) / bins


def bin_holds(bins: int) -> int:
    """How many cards a categorizer's box holds: two rows of as many as fit across it."""
    return 2 * math.floor((bin_width(bins) - BIN_PAD) / (BIN_CARD + BIN_PAD))


def card_width(visual: dict[str, Any]) -> float:
    """How wide the screen draws each card of this visual."""
    kind = visual["kind"]
    if kind == "sorter":
        if visual.get("variant") == "timeline":
            return timeline_width(len(visual["cards"]), visual.get("legend", {}))
        if visual.get("layout") == "vertical":
            return UPRIGHT
        return row_width(len(visual["cards"]))
    if kind == "orderer":
        return orderer_width(visual.get("layout"))
    if kind == "categorizer":
        return BIN_CARD
    return row_width(min(len(visual["left"]), len(visual["right"])))


def problems(visual: dict[str, Any]) -> list[str]:
    """What the contract admits and these cards' screen would not draw whole."""
    kind = visual["kind"]
    if kind == "matcher" and len(visual["left"]) != len(visual["right"]):
        return ["right: give one card for each card of left, so every card has its partner."]
    width = card_width(visual)
    fields = ("left", "right") if kind == "matcher" else ("cards",)
    for field in fields:
        for index, label in enumerate(visual[field]):
            if not fits(label, width):
                # Only a row's and a timeline's cards widen when there are fewer.
                fewer = kind in ("sorter", "matcher") and visual.get("layout") != "vertical"
                return [
                    f"{field}[{index}]: too long for its card at the smallest size: two short "
                    f"lines, or one with a fraction; shorten it"
                    f"{' or use fewer cards' if fewer else ''}."
                ]
    for where, label, room in _single_lines(visual, width):
        if text_width(label, LABEL) > room:
            return [f"{where}: too long for its place on the board; shorten it."]
    return []


def _single_lines(visual: dict[str, Any], width: float) -> list[tuple[str, str, float]]:
    """The labels drawn on one line (a sorter's legend, a box's name, a matcher's
    headings), each with where it is and the room the screen gives it."""
    kind = visual["kind"]
    found: list[tuple[str, str, float]] = []
    if kind == "sorter":
        legend = visual.get("legend", {})
        count = len(visual["cards"])
        if visual.get("variant") == "timeline":
            room = TIMELINE_LABEL_ROOM
        elif visual.get("layout") == "vertical":
            room = UPRIGHT_LABEL
        else:
            room = (count * width + (count - 1) * GAP) / 2 - 8
        found += [
            (f"legend.{f}", legend[f], room) for f in ("startLabel", "endLabel") if f in legend
        ]
    elif kind == "categorizer":
        room = bin_width(len(visual["bins"])) - 2 * PAD
        found += [(f"bins[{i}]", name, room) for i, name in enumerate(visual["bins"])]
    elif kind == "matcher":
        count = len(visual["left"])
        room = count * width + (count - 1) * GAP
        found += [
            (f"headings[{i}]", name, room) for i, name in enumerate(visual.get("headings", []))
        ]
    return found
