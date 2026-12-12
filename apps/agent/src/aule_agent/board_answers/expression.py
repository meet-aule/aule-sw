"""An expression or an equation typed on the board's keypad: ``respond``
``{"mode": "typed"}`` on an ``expression``, as Khan Academy's Perseus
expression widget.

The answer is Perseus's answer forms, tried in order, each perhaps asking for
the same form (a product in any order) or a simplified one. The platform
judges it, with math-check's port of Perseus's KAS comparison (``checks``).
The keypad offers only the keys the drawing names, so an answer the student
could not type on it is refused before it goes up, as Perseus derives its
keypad's extra keys from the answer.
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from . import checks
from .family import Family, Refused, Scored

if TYPE_CHECKING:
    from ..tutor import Checker

FIELDS = {
    "items[0].expression.forms": "answer.forms",
    "items[0].expression.keys": "extraKeys",
    "items[0].expression": "answer",
}
NO_PLATFORM = "nothing can check what is typed in this session; ask for the answer by voice."
# The keypad's letters, and its sets, when the drawing names none (visual.v1).
LETTERS = ("x",)
SETS = ("basic+div", "prealgebra")
# The key set a sign of the answer needs on the keypad.
NEEDS = (
    (re.compile(r"<=|>=|!=|[≤≥≠]"), "advanced relations"),
    (re.compile(r"(?<![<>!])=|<(?!=)|>(?!=)"), "basic relations"),
    (re.compile(r"[\^²³]"), "prealgebra"),
    (re.compile(r"[/÷:]"), "basic+div"),
)


def _right(visual: dict[str, Any]) -> list[tuple[int, dict[str, Any]]]:
    forms = visual["answer"]["forms"]
    return [(i, f) for i, f in enumerate(forms) if f.get("considered", "correct") == "correct"]


def _plain(text: str) -> str:
    return re.sub(r"\s+", "", text)


def _problems(visual: dict[str, Any]) -> list[str]:
    right = _right(visual)
    if not right:
        return ["answer.forms: none is correct; leave considered out on the right one."]
    letters = set(visual.get("extraKeys", LETTERS))
    sets = set(visual.get("buttonSets", SETS))
    shown = [visual.get(field) for field in ("title", "prefix", "suffix")]
    shown += visual.get("lines", [])
    for index, form in right:
        value = form["value"]
        if any(c.isupper() for c in value):
            return [f"answer.forms[{index}].value: the keypad has small letters only."]
        if missing := sorted(set(re.findall(r"[a-z]", value)) - letters):
            return [f"extraKeys: add {', '.join(missing)}, the letters of the answer."]
        for sign, needed in NEEDS:
            if sign.search(value) and needed not in sets:
                return [f"buttonSets: add {needed}, which the answer needs."]
        if any(isinstance(text, str) and _plain(value) in _plain(text) for text in shown):
            return [
                f"answer.forms[{index}].value: is shown on the drawing; leave it for the student."
            ]
    return []


def _text(state: dict[str, Any]) -> str:
    text = state.get("text")
    if not isinstance(text, str):
        raise Refused("malformed")
    return text


def _placed(text: str) -> str:
    return f"typed «{text.strip()}» on the keypad" if text.strip() else "typed nothing yet"


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    """The shape of a response only: its verdict is the platform's (``_judge``)."""
    return Scored(None, _placed(_text(state)))


def _rubric(visual: dict[str, Any]) -> dict[str, Any]:
    return {"forms": visual["answer"]["forms"], "keys": list(visual.get("extraKeys", LETTERS))}


async def _judge(visual: dict[str, Any], state: dict[str, Any], checker: Checker | None) -> Scored:
    text = _text(state)
    placed = _placed(text)
    if not text.strip():
        return Scored(None, placed, told="ask them to write their answer with the keypad.")
    if checker is None:
        return Scored(None, placed, told=NO_PLATFORM)
    found = await checker.check_board(True, [{"said": text, "expression": _rubric(visual)}])
    if found is None or not found.verdicts:
        return Scored(None, placed)
    return checks.scored(found.verdicts[0], placed)


async def _vetted(visual: dict[str, Any], checker: Checker | None) -> list[str]:
    """Forms the platform cannot read, or that ask to be simplified and are
    not, are refused before the drawing goes up, as Perseus refuses them."""
    if checker is None:
        return [f"respond: {NO_PLATFORM}"]
    found = await checker.check_board(True, [{"said": "", "expression": _rubric(visual)}])
    if found is None:
        return [f"respond: {NO_PLATFORM}"]
    return [checks.located(problem, FIELDS) for problem in found.problems]


TYPED = Family(problems=_problems, score=_score, typed=_text, judge=_judge, vetted=_vetted)
