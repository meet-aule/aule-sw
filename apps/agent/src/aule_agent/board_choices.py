"""Choices on the board: an exercise's options, and the gaps of its statement.

The options are Khan Academy's Perseus radio widget: one or all that apply,
«None of the above» (``noneOfTheAbove``), «choose N» and a rationale for each
option that only the tutor reads until the student has answered. The gaps are
Perseus's dropdown, written inside the sentence, and its fill-in-the-blank:
tiles from a word bank, and gaps the student writes a number or a word in.

Scoring is ported from perseus-score (``radio/score-radio.ts``,
``dropdown/score-dropdown.ts`` and the blank's ``score-blank``), with its rule
for what is no answer yet: Perseus calls it "invalid" and gives no credit and
no verdict, so the tutor asks the student to finish instead of saying it is
wrong. Pure: no IO, and nothing here logs.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from fractions import Fraction
from typing import Any

# A gap in a line of the statement: [[1]], [[2]]…, in order.
GAP = re.compile(r"\[\[(\d+)\]\]")
# What the student can write in a typed gap, and what the answer may say.
TYPED_MOST = 24
# How wide the screen draws a gap, in characters of the line around it
# (apps/playground/web/src/visuals/blanks.ts): a drop-down writes its choices
# between brackets; a tile gap is as wide as the widest tile, and a typed one
# as wide for every answer, so the width never tells the answer.
TYPED_WIDTH = {"number": 5, "text": 9}
LINE_MOST = 60
NONE_OF_THE_ABOVE = "none of the above"
# How a screen that writes the options as lines says it (tutor.present).
NONE_OF_THE_ABOVE_SAID = {"es": "Ninguna de las anteriores", "en": "None of the above"}


class Malformed(ValueError):
    """A response the drawing cannot hold: an option it does not have, a tile
    it has no copy of left, a gap it does not have."""


@dataclass(frozen=True)
class Verdict:
    """What code found of a response. ``right`` is None for no answer yet, as
    Perseus scores an empty or contradictory response "invalid". ``placed``
    says what the student did, in English, for the model, never the answer."""

    right: bool | None
    placed: str


def blank_kind(blank: dict[str, Any]) -> str:
    """«choices» for a drop-down, «number» or «text» for a typed gap, «tile» otherwise."""
    if "choices" in blank:
        return "choices"
    return str(blank.get("typed", "tile"))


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


def offered(visual: dict[str, Any]) -> list[str]:
    """The options as the screen offers them, «None of the above» last, as
    Perseus's radio puts it (``moveNoneOfTheAboveToEnd``)."""
    options = list(visual.get("options", []))
    return [*options, NONE_OF_THE_ABOVE] if visual.get("noneOfTheAbove") else options


def _letter(index: int) -> str:
    return "ABCD"[index]


def named(visual: dict[str, Any], chosen: list[int]) -> str:
    """«B (3/4)», or «A (2/4) and C (4/8)», in the order the options are offered."""
    shown = offered(visual)
    names = [f"{_letter(i)} ({shown[i]})" for i in sorted(chosen)]
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


# The options.


def options_problems(visual: dict[str, Any]) -> list[str]:
    """Why the hidden ``answer.chosen`` and ``respond.choose`` of an exercise
    with options cannot be answered as they say, or give the answer away."""
    shown = offered(visual)
    chosen = visual["answer"]["chosen"]
    if any(index >= len(shown) for index in chosen):
        return [f"answer.chosen: there are {len(shown)} options; count them from 0."]
    if visual.get("noneOfTheAbove") and len(shown) - 1 in chosen and len(chosen) > 1:
        # The student could never mark it: Perseus refuses None of the above with another.
        return ["answer.chosen: None of the above cannot be right along with another option."]
    choose = visual["respond"].get("choose")
    if choose is not None and choose != len(chosen):
        return [f"respond.choose: the answer has {len(chosen)} options; say that many."]
    rationales = visual.get("rationales", [])
    for index, rationale in enumerate(rationales):
        if index in chosen:
            continue
        # Read to the student who chose it, it must not name the one to choose.
        for right in chosen:
            if right < len(visual["options"]) and _names(rationale, shown[right]):
                return [
                    f"rationales[{index}]: names «{shown[right]}», which is right; "
                    "say why this option is not, without the answer."
                ]
    return []


def _names(text: str, label: str) -> bool:
    """Whether ``label`` is in ``text`` as a whole word or number."""
    pattern = r"(?<![\w/.,])" + re.escape(_plain(label)) + r"(?![\w/]|[.,]\d)"
    return re.search(pattern, _plain(text)) is not None


def score_options(visual: dict[str, Any], chosen: list[int]) -> Verdict:
    """The verdict on the options marked, as Perseus's ``scoreRadio``: right
    only when exactly the right ones are marked, with no part credit; none
    marked, the wrong count where the student was told how many to choose
    (``countChoices``), or None of the above with another is no answer yet."""
    shown = offered(visual)
    if len(set(chosen)) != len(chosen) or any(not 0 <= index < len(shown) for index in chosen):
        raise Malformed("an option the drawing does not have")
    if not chosen:
        return Verdict(None, "has marked nothing")
    answer = visual["answer"]["chosen"]
    choose = visual["respond"].get("choose")
    verb = "chose" if visual["respond"]["mode"] == "choice" else "marked"
    if choose is not None and len(chosen) != choose:
        return Verdict(
            None, f"{verb} {named(visual, chosen)}, {len(chosen)} of the {choose} to choose"
        )
    if visual.get("noneOfTheAbove") and len(shown) - 1 in chosen and len(chosen) > 1:
        return Verdict(
            None, f"{verb} {named(visual, chosen)}: None of the above along with another"
        )
    return Verdict(set(chosen) == set(answer), f"{verb} {named(visual, chosen)}")


def rationale_told(visual: dict[str, Any], chosen: list[int], right: bool | None) -> str:
    """What the model may read to the student of the rationales: once they
    answered right, the screen shows them all, as Perseus does once an item is
    answered; after a wrong answer, only the one of the option they chose."""
    rationales = visual.get("rationales", [])
    said = [rationales[i] for i in sorted(chosen) if i < len(rationales) and rationales[i].strip()]
    if not said or right is None:
        return ""
    quoted = " ".join(f"«{text}»" for text in said)
    if right:
        return f" The screen now shows why each option is or is not right; theirs says {quoted}"
    return f" Why their choice is not it, in the exercise's words, for you to read them: {quoted}"


# The gaps.


def blanks_problems(visual: dict[str, Any]) -> list[str]:
    """Why the hidden ``answer.filled`` of an exercise with gaps cannot be
    reached on the drawing: a choice it does not offer, more copies of a tile
    than the bank has, a number the screen would read two ways."""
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
                return [
                    f"{where}: «{value}» reads two ways; write it without a thousands separator."
                ]
    for tile, count in needed.items():
        if count > bank[tile]:
            return [
                f"tiles: the answer uses «{tile}» {count} times; write it {count} times in tiles."
            ]
    return []


def score_blanks(visual: dict[str, Any], filled: list[str]) -> Verdict:
    """The verdict on the gaps filled. Each gap scores as Perseus scores its
    widget (a drop-down's choice, a blank's tile) and the exercise is right
    when every gap is, as perseus-score combines widgets; an empty gap makes
    it no answer yet, and then which gaps are right is not told, as Perseus
    keeps back the scores of the others (``combineScoreWithWidgetScores``)."""
    blanks = visual["blanks"]
    if len(filled) != len(blanks) or any(len(value) > TYPED_MOST for value in filled):
        raise Malformed("not one value per gap")
    bank = Counter(visual.get("tiles", []))
    used: Counter[str] = Counter()
    for blank, value in zip(blanks, filled, strict=True):
        kind = blank_kind(blank)
        if not value.strip():
            continue
        if kind == "choices" and value not in blank["choices"]:
            raise Malformed("a choice the gap does not offer")
        if kind == "tile":
            if value not in bank:
                raise Malformed("a tile the bank does not have")
            used[value] += 1
    # Perseus's ``maxUses``: a tile fills as many gaps as it has copies.
    if any(count > bank[tile] for tile, count in used.items()):
        raise Malformed("a tile placed more times than the bank has it")
    empty = sum(1 for value in filled if not value.strip())
    if empty:
        done = len(filled) - empty
        return Verdict(None, f"has filled {done} of the {len(filled)} gaps")
    values = ", ".join(f"[[{i + 1}]] «{value.strip()}»" for i, value in enumerate(filled))
    wrong: list[int] = []
    for index, (blank, value, expected) in enumerate(
        zip(blanks, filled, visual["answer"]["filled"], strict=True)
    ):
        match = _matches(blank_kind(blank), value, expected)
        if match is None:
            return Verdict(
                None,
                f"filled the gaps with {values}; «{value.strip()}» in [[{index + 1}]] "
                "is not a number in digits, or reads two ways",
            )
        if not match:
            wrong.append(index + 1)
    if not wrong:
        return Verdict(True, f"filled the gaps with {values}")
    which = ", ".join(f"[[{i}]]" for i in wrong)
    return Verdict(False, f"filled the gaps with {values}; {which} not right")


def typed_text(visual: dict[str, Any], filled: list[str]) -> str:
    """What the student wrote themselves, which passes the input gates before
    it is scored or read: the typed gaps only, since choices and tiles are the
    tutor's own words, which passed the gate on what it says."""
    return "\n".join(
        value
        for blank, value in zip(visual["blanks"], filled, strict=False)
        if "typed" in blank and value.strip()
    )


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
    single mark before three digits is a decimal comma or a thousands
    separator (1.500 is 1,5 in some schools and 1500 in others). None when it
    is not a number in digits."""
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
        group, mark = match["group"], match["mark"]
        # 1.000.000 or 1 000,5: groups all marked alike, and a decimal mark of the other kind.
        if mark is not None and mark == group or len(set(re.findall(r"[ .,]", match["whole"]))) > 1:
            return None
        sign = -1 if match["sign"] else 1
        whole = int(re.sub(r"[ .,]", "", match["whole"]))
        part = match["part"] or ""
        return frozenset({sign * (whole + (Fraction(f"0.{part}") if part else 0))})
    return None
