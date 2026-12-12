"""What a screen draws of an exercise's choices and gaps.

The options are Khan Academy's Perseus radio widget, with its «None of the
above» (``noneOfTheAbove``) and a rationale per option that only the tutor
reads until the student has answered (``rationales``). The gaps are Perseus's
dropdown, written inside the sentence, and its fill-in-the-blank: tiles from
a word bank, and gaps the student writes a number or a word in. How they are
answered and scored is in ``board_answers`` (``exercise`` and ``blanks``).
Pure: no IO, and nothing here logs.
"""

from __future__ import annotations

import re
from typing import Any

# A gap in a line of the statement: [[1]], [[2]]…, in order.
GAP = re.compile(r"\[\[(\d+)\]\]")
# How wide the screen draws a gap, in characters of the line around it
# (apps/playground/web/src/visuals/blanks.ts, gapChars): a drop-down writes its
# choices between brackets; a tile gap is as wide as the widest tile, and a
# typed one as wide for every answer, so the width never tells the answer.
TYPED_WIDTH = {"number": 5, "text": 9}
LINE_MOST = 60
NONE_OF_THE_ABOVE = "none of the above"
# How a screen that writes the options as lines says it (tutor.present).
NONE_OF_THE_ABOVE_SAID = {"es": "Ninguna de las anteriores", "en": "None of the above"}


def blank_kind(blank: dict[str, Any]) -> str:
    """«choices» for a drop-down, «number» or «text» for a typed gap, «tile» otherwise."""
    if "choices" in blank:
        return "choices"
    return str(blank.get("typed", "tile"))


def offered(visual: dict[str, Any]) -> list[str]:
    """The options as the screen offers them, «None of the above» last, as
    Perseus's radio puts it (``moveNoneOfTheAboveToEnd``)."""
    options = list(visual.get("options", []))
    return [*options, NONE_OF_THE_ABOVE] if visual.get("noneOfTheAbove") else options


def drawn_length(line: str, visual: dict[str, Any]) -> int:
    """How many characters wide the screen draws a line, its gaps as drawn."""
    blanks = visual.get("blanks", [])
    tiles = visual.get("tiles", [])

    def gap(match: re.Match[str]) -> str:
        index = int(match.group(1)) - 1
        if not 0 <= index < len(blanks):
            return match.group(0)
        blank = blanks[index]
        kind = blank_kind(blank)
        if kind == "choices":
            # «( < / > / = )»
            width = sum(len(choice) for choice in blank["choices"]) + 3 * len(blank["choices"]) + 1
        elif kind == "tile":
            width = max((len(tile) for tile in tiles), default=1) + 2
        else:
            width = TYPED_WIDTH[kind]
        return "x" * width

    return len(GAP.sub(gap, line))


def drawing_problems(visual: dict[str, Any]) -> list[str]:
    """What the contract admits in an exercise and the screen could not draw as
    meant: gaps the lines and ``blanks`` disagree on, a word bank no gap
    takes, a rationale for no option. Each message starts with its field."""
    blanks = visual.get("blanks", [])
    lines = visual["lines"]
    written = [int(number) for line in lines for number in GAP.findall(line)]
    if written != list(range(1, len(blanks) + 1)):
        if not blanks:
            return [
                "lines: [[1]] marks a gap; describe it in blanks, or write the line without it."
            ]
        return [
            f"lines: write the {len(blanks)} gaps as [[1]] to [[{len(blanks)}]], "
            "each once and in that order."
        ]
    for index, blank in enumerate(blanks):
        if "choices" in blank and "typed" in blank:
            return [f"blanks[{index}]: give choices or typed, not both."]
    for index, line in enumerate(lines):
        if blanks and drawn_length(line, visual) > LINE_MOST:
            return [
                f"lines[{index}]: too long with its gaps drawn; shorten it or its choices, "
                "or put a gap on a line of its own."
            ]
    takes_tiles = [i for i, blank in enumerate(blanks) if blank_kind(blank) == "tile"]
    if takes_tiles and "tiles" not in visual:
        return [f"tiles: gap [[{takes_tiles[0] + 1}]] takes a tile; give the word bank."]
    if not takes_tiles and "tiles" in visual:
        return [
            "tiles: no gap takes a tile; leave tiles out, or give a gap neither choices nor typed."
        ]
    if "rationales" in visual:
        wanted = len(offered(visual))
        if len(visual["rationales"]) != wanted:
            last = ", the last for None of the above" if visual.get("noneOfTheAbove") else ""
            return [
                f"rationales: give {wanted}, one per option in order{last}; "
                '"" for one with nothing to say.'
            ]
    return []
