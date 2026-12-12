"""What a screen can draw of cards to arrange: Khan Academy's Perseus sorter,
orderer, categorizer and matcher (``contracts/visuals``).

The screen never shrinks a card's label to fit (a phone shows the board 360
pixels wide, where a smaller text is not read): it wraps it on two lines at
most, at ``SMALLEST`` or larger, in a card whose width depends on the kind and
on how many cards there are. A label that would not fit is refused here, with
its field, so the model shortens it. The widths and the rule mirror
``apps/playground/web/src/visuals/arrange.ts`` (``fits``, ``rowWidth`` and the
others); this side counts every character as wide as a plain one, so a label
it takes never needs more room there, where a stacked fraction is narrower.
"""

from __future__ import annotations

import math
from typing import Any

# Each kind and the fields only it takes (visuals.BOARD_ONLY).
FIELDS = {
    "sorter": ("cards", "layout", "variant", "legend"),
    "orderer": ("cards", "layout"),
    "categorizer": ("cards", "bins", "shuffle"),
    "matcher": ("left", "right", "headings", "orderMatters"),
}
KINDS = frozenset(FIELDS)

# The page's board and card measures, in drawing units (visuals/arrange.ts).
W = 800
SIDE = 20
SPAN = W - 2 * SIDE
GAP = 10
PAD = 10
GLYPH = 0.58
SMALLEST = 30
TARGET = 100
WIDEST = 240
UPRIGHT = 480
MOST = 6
MOST_UPRIGHT = 3
TRAY_PAD = 10
BIN_CARD = 112
BIN_PAD = 4
TIMELINE_LABEL = 140
TIMELINE_LABEL_ROOM = TIMELINE_LABEL - 12
# A timeline's cards meet its line this far from its ends, clear of its caps.
CAPS = 30
LINES = 2
# A float's last digit must not let a label through here that the page would wrap once more.
SLACK = 1e-6


def units(text: str) -> int:
    """A text's length as the page counts it: in UTF-16 units, as JavaScript's ``length``."""
    return len(text.encode("utf-16-le")) // 2


def _wide(text: str) -> float:
    return units(text) * SMALLEST * GLYPH


def fits(text: str, width: float) -> bool:
    """Whether a label wraps between words into two lines at most of a card ``width`` wide."""
    room = width - 2 * PAD - SLACK
    lines, current = 0, ""
    for word in (part for part in text.split(" ") if part):
        if _wide(word) > room:
            return False
        joined = f"{current} {word}" if current else word
        if current and _wide(joined) > room:
            lines, current = lines + 1, word
        else:
            current = joined
    return lines + (1 if current else 0) <= LINES


def per_line(width: float) -> int:
    """How many plain characters a line of a card ``width`` wide holds, for the model."""
    return math.floor((width - 2 * PAD - SLACK) / (SMALLEST * GLYPH))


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
                    f"{field}[{index}]: too long for its card, which holds two lines of "
                    f"{per_line(width)} characters here; shorten it"
                    f"{' or use fewer cards' if fewer else ''}."
                ]
    for where, label, room in _single_lines(visual, width):
        if _wide(label) > room - SLACK:
            most = math.floor((room - SLACK) / (SMALLEST * GLYPH))
            return [
                f"{where}: too long for its place on the board; at most {most} characters here."
            ]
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
            room = W - SIDE - UPRIGHT - 30 - 18 - SIDE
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
