"""A number typed in the answer box: ``respond`` ``{"mode": "typed"}`` on a
``numeric_input``, as Khan Academy's Perseus numeric input.

The answer is Perseus's list of answers, tried in order: right ones in the
forms they take, known mistakes with a message, and ones that count neither
way. Nothing here scores it: the platform does, with math-check's port of
Perseus's scoring (``checks``). What was typed is free text, so it passes the
input gates first (``typed``).
"""

from __future__ import annotations

import re
from fractions import Fraction
from typing import TYPE_CHECKING, Any

from . import checks
from .family import Family, Refused, Scored

if TYPE_CHECKING:
    from ..tutor import Checker

# The platform's names for the visual's answer, for what it says of them.
FIELDS = {"items[0].numbers.answers": "answer.answers", "items[0].numbers": "answer"}
# A number written in the statement: 3/4, 0,75, 12.
NUMBER = re.compile(r"(?<![\d/.,])-?\d+(?:[.,]\d+)?(?:/\d+)?(?![\d/])")
NO_PLATFORM = "nothing can check what is typed in this session; ask for the answer by voice."


def _right(visual: dict[str, Any]) -> list[dict[str, Any]]:
    return [a for a in visual["answer"]["answers"] if a.get("status", "correct") == "correct"]


def _value(text: str) -> Fraction | None:
    text = text.replace(",", ".")
    try:
        if " " in text:
            whole, part = text.split(" ", 1)
            sign = -1 if whole.startswith("-") else 1
            return Fraction(whole) + sign * Fraction(part)
        return Fraction(text)
    except (ValueError, ZeroDivisionError):
        return None


def _given_away(visual: dict[str, Any]) -> str | None:
    """The field that writes a right answer after an equals sign: the
    statement may hold the answer's number as one of its own (2 × 1), not as
    its result."""
    right = {_value(a["value"]) for a in _right(visual)}
    for field in ("title", "lines", "suffix"):
        texts = visual.get(field)
        for index, text in enumerate(texts if isinstance(texts, list) else [texts]):
            if not isinstance(text, str) or "=" not in text:
                continue
            after = text.rsplit("=", 1)[1]
            if any(_value(found) in right for found in NUMBER.findall(after)):
                return field if field != "lines" else f"lines[{index}]"
    return None


def _problems(visual: dict[str, Any]) -> list[str]:
    if not _right(visual):
        return ["answer.answers: none is correct; leave status out on the right one."]
    if (field := _given_away(visual)) is not None:
        return [f"{field}: shows the answer; leave the box for the student."]
    return []


def _text(state: dict[str, Any]) -> str:
    text = state.get("text")
    if not isinstance(text, str):
        raise Refused("malformed")
    return text


def _placed(text: str) -> str:
    return f"typed «{text.strip()}» in the box" if text.strip() else "left the box empty"


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    """The shape of a response only: its verdict is the platform's (``_judge``)."""
    return Scored(None, _placed(_text(state)))


async def _judge(visual: dict[str, Any], state: dict[str, Any], checker: Checker | None) -> Scored:
    text = _text(state)
    placed = _placed(text)
    coefficient = visual.get("coefficient") is True
    # Perseus scores an empty box "invalid", unless it holds a coefficient: 1.
    if not text.strip() and not coefficient:
        return Scored(None, placed, told="ask them to write their answer in the box.")
    if checker is None:
        return Scored(None, placed, told=NO_PLATFORM)
    rubric = checks.number_rubric(visual["answer"]["answers"], coefficient=coefficient)
    found = await checker.check_board(True, [{"said": text, "numbers": rubric}])
    if found is None or not found.verdicts:
        return Scored(None, placed)
    box = found.verdicts[0]
    scored = checks.scored(box, placed)
    right = _right(visual)
    expected = right[0]["value"] if len(right) == 1 and "maxError" not in right[0] else ""
    return Scored(
        scored.right, placed, checks.reported(expected, box.read, scored.right), scored.told
    )


async def _vetted(visual: dict[str, Any], checker: Checker | None) -> list[str]:
    """Answers the platform cannot score are refused before the drawing goes up."""
    if checker is None:
        return [f"respond: {NO_PLATFORM}"]
    rubric = checks.number_rubric(visual["answer"]["answers"], coefficient=False)
    found = await checker.check_board(True, [{"said": "", "numbers": rubric}])
    if found is None:
        return [f"respond: {NO_PLATFORM}"]
    return [checks.located(problem, FIELDS) for problem in found.problems]


TYPED = Family(problems=_problems, score=_score, typed=_text, judge=_judge, vetted=_vetted)
