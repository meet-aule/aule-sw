"""An exercise's options marked on the board: one (``respond``
``{"mode": "choice"}``) or all that apply (``"choices"``), as Khan Academy's
Perseus radio widget, single or with ``multipleSelect``.

What was marked is right only when it is exactly the answer's set, as Perseus
scores a multiple selection: no part of the credit for some of them. The
options are the tutor's own words, which passed the gate on what it says
before they were drawn, so the model may read them back. So did the
``rationales``, why each option is or is not right: the page gets them only
once the answer is right (Perseus shows them in review), when they can no
longer give it away.
"""

from __future__ import annotations

import re
import string
from typing import Any

from .family import Family, Refused, Scored

# A label the platform reads exactly as a number (``number_line.LITERAL``).
LITERAL = re.compile(r"-?(?:\d+/\d+|\d+(?:\.\d+)?)")


def _named(options: list[str], chosen: list[int]) -> str:
    """«B (3/4)», or «A (2/4) and C (4/8)», in the order the options are offered."""
    named = [f"{string.ascii_uppercase[i]} ({options[i]})" for i in sorted(chosen)]
    return named[0] if len(named) == 1 else ", ".join(named[:-1]) + " and " + named[-1]


def _problems(visual: dict[str, Any]) -> list[str]:
    options, chosen = visual["options"], visual["answer"]["chosen"]
    if any(index >= len(options) for index in chosen):
        return [f"answer.chosen: there are {len(options)} options; count them from 0."]
    if len(visual.get("rationales", options)) != len(options):
        return ["rationales: give one for each option, in their order."]
    return []


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    options, chosen = visual["options"], state["chosen"]
    if any(index >= len(options) for index in chosen):
        raise Refused("malformed")
    answer = visual["answer"]["chosen"]
    right = set(chosen) == set(answer)
    verb = "chose" if visual["respond"]["mode"] == "choice" else "marked"
    reported: dict[str, object] | None = None
    # The platform keeps only what it can work out again: a number given for a number.
    if len(chosen) == len(answer) == 1:
        expected, given = options[answer[0]].strip(), options[chosen[0]].strip()
        if LITERAL.fullmatch(expected) and LITERAL.fullmatch(given):
            reported = {"expression": expected, "said": given, "right": right}
    return Scored(right, f"{verb} {_named(options, chosen)}", reported)


def _review(visual: dict[str, Any], _: dict[str, Any], scored: Scored) -> dict[str, object]:
    if scored.right is not True or "rationales" not in visual:
        return {}
    return {"rationales": list(visual["rationales"])}


CHOICE = Family(problems=_problems, score=_score, review=_review)
CHOICES = Family(problems=_problems, score=_score, review=_review)
