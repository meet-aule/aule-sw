"""The gaps of an exercise's statement filled on the board (``respond``
``{"mode": "blanks"}``): a drop-down's choice, as Khan Academy's Perseus
dropdown; a tile from the word bank, as its fill-in-the-blank; or a number or a
word the student writes.

Each gap scores as Perseus scores its widget (``dropdown/score-dropdown.ts``,
the blank's ``scoreBlank``): its value is the answer's or not. The exercise is
right when every gap is, as perseus-score adds the widgets' points up; a gap
still empty makes it no answer yet ("invalid"), and then which gaps are right
is not told, as Perseus keeps the others' scores back
(``combineScoreWithWidgetScores``). A tile fills as many gaps as the bank has
copies of it (Perseus's ``maxUses``). A number is read exactly, in any form
(6/8 for 3/4, 2.5 for 2,5); one that reads two ways (1.500) is asked about,
never guessed. A word is compared in any case and spacing, accents counting.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from fractions import Fraction
from typing import Any

from ..board_choices import blank_kind
from .family import Family, Refused, Scored

# What a gap may hold: a choice or a tile (16 characters) or what the student
# wrote (answer.v1, ``exercise.blanks``).
MOST = 24


def _problems(visual: dict[str, Any]) -> list[str]:
    blanks = visual["blanks"]
    filled = visual["answer"]["filled"]
    if len(filled) != len(blanks):
        return [f"answer.filled: give one answer per gap, {len(blanks)} in order."]
    bank = Counter(visual.get("tiles", []))
    needed: Counter[str] = Counter()
    for index, (blank, value) in enumerate(zip(blanks, filled, strict=True)):
        where = f"answer.filled[{index}]"
        kind = blank_kind(blank)
        if not value.strip():
            return [f"{where}: write what fills gap [[{index + 1}]]."]
        if kind == "choices" and value not in blank["choices"]:
            return [f"{where}: «{value}» is not one of the choices of gap [[{index + 1}]]."]
        if kind == "tile":
            if value not in bank:
                return [f"{where}: «{value}» is not one of the tiles."]
            needed[value] += 1
        if kind == "number":
            read = read_number(value)
            if read is None:
                return [f"{where}: write the number in digits, as 12, 3/4 or 2,5."]
            if len(read) > 1:
                return [f"{where}: «{value}» reads two ways; write it without a thousands mark."]
    for tile, count in needed.items():
        if count > bank[tile]:
            return [f"tiles: the answer uses «{tile}» {count} times; write it {count} times."]
    return []


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    blanks = visual["blanks"]
    filled: list[str] = state["filled"]
    if len(filled) != len(blanks):
        raise Refused("malformed")
    bank = Counter(visual.get("tiles", []))
    used: Counter[str] = Counter()
    for blank, value in zip(blanks, filled, strict=True):
        kind = blank_kind(blank)
        if not value.strip():
            continue
        if kind == "choices" and value not in blank["choices"]:
            raise Refused("malformed")
        if kind == "tile":
            if value not in bank:
                raise Refused("malformed")
            used[value] += 1
    if any(count > bank[tile] for tile, count in used.items()):
        raise Refused("malformed")
    empty = sum(1 for value in filled if not value.strip())
    if empty:
        return Scored(None, f"has filled {len(filled) - empty} of the {len(filled)} gaps")
    values = ", ".join(f"[[{i + 1}]] «{value.strip()}»" for i, value in enumerate(filled))
    wrong: list[int] = []
    for index, (blank, value, expected) in enumerate(
        zip(blanks, filled, visual["answer"]["filled"], strict=True)
    ):
        match = _matches(blank_kind(blank), value, expected)
        if match is None:
            return Scored(
                None,
                f"filled the gaps with {values}; «{value.strip()}» in [[{index + 1}]] "
                "is not a number in digits, or reads two ways",
            )
        if not match:
            wrong.append(index + 1)
    if not wrong:
        return Scored(True, f"filled the gaps with {values}")
    which = ", ".join(f"[[{i}]]" for i in wrong)
    return Scored(False, f"filled the gaps with {values}; {which} not right")


def _typed(state: dict[str, Any]) -> str:
    """Everything in the gaps, for the input gates before it is scored or read.
    The state does not say which gaps are written in, so the choices and tiles
    go too: they are the tutor's own words, which passed the gate on what it
    says, and a gate that stops them only leaves the answer unread."""
    return "\n".join(value for value in state["filled"] if value.strip())


def _matches(kind: str, value: str, expected: str) -> bool | None:
    """Whether a gap's value is its answer; None when it cannot be read."""
    if kind == "number":
        read, wanted = read_number(value), read_number(expected)
        if read is None or wanted is None or len(read) > 1:
            return None
        return read == wanted
    if kind == "text":
        return _plain(value) == _plain(expected)
    # A choice or a tile is the tutor's own word, compared as written.
    return value == expected


def _plain(text: str) -> str:
    """Text compared as a child writes it: any case, any spacing. Accents count,
    since spelling is often what a gap asks for."""
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


_SIGN = r"(?P<sign>[-−]?)"
_FRACTION = re.compile(rf"{_SIGN}(?P<top>[0-9]+)/(?P<bottom>[0-9]+)")
_PLAIN = re.compile(rf"{_SIGN}(?P<whole>[0-9]+)")
_ONE_MARK = re.compile(rf"{_SIGN}(?P<whole>[0-9]+)(?P<mark>[.,])(?P<part>[0-9]+)")
_GROUPED = re.compile(
    rf"{_SIGN}(?P<whole>[0-9]{{1,3}}(?:(?P<group>[ .,])[0-9]{{3}})+)"
    r"(?:(?P<mark>[.,])(?P<part>[0-9]+))?"
)


def read_number(written: str) -> frozenset[Fraction] | None:
    """The values a number written in digits can have: one, or two when a
    single mark before three digits is a decimal comma or a thousands mark
    (1.500 is 1,5 in some schools and 1500 in others). None when it is not a
    number in digits."""
    text = written.strip().replace("\u00a0", " ")
    if match := _FRACTION.fullmatch(text):
        if int(match["bottom"]) == 0:
            return None
        sign = -1 if match["sign"] else 1
        return frozenset({sign * Fraction(int(match["top"]), int(match["bottom"]))})
    if match := _PLAIN.fullmatch(text):
        return frozenset({(-1 if match["sign"] else 1) * Fraction(int(match["whole"]))})
    if match := _ONE_MARK.fullmatch(text):
        sign = -1 if match["sign"] else 1
        decimal = sign * Fraction(f"{match['whole']}.{match['part']}")
        if len(match["whole"]) <= 3 and len(match["part"]) == 3:
            return frozenset({decimal, sign * Fraction(int(match["whole"] + match["part"]))})
        return frozenset({decimal})
    if match := _GROUPED.fullmatch(text):
        # 1.000.000 or 1 000,5: groups all marked alike, a decimal mark of another kind.
        marks = set(re.findall(r"[ .,]", match["whole"]))
        if len(marks) > 1 or match["mark"] is not None and match["mark"] in marks:
            return None
        sign = -1 if match["sign"] else 1
        whole = int(re.sub(r"[ .,]", "", match["whole"]))
        part = Fraction(f"0.{match['part']}") if match["part"] else Fraction(0)
        return frozenset({sign * (whole + part)})
    return None


BLANKS = Family(problems=_problems, score=_score, typed=_typed)
