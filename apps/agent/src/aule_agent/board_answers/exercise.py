"""An exercise's options marked on the board: one (``respond``
``{"mode": "choice"}``) or all that apply (``"choices"``), as Khan Academy's
Perseus radio widget, single or with ``multipleSelect``; with its «None of
the above» (``noneOfTheAbove``, always offered last), «choose N»
(``respond.choose``, Perseus's ``countChoices`` with ``numCorrect``) and a
rationale per option (``rationales``).

Scored as Perseus's ``scoreRadio`` (perseus-score, ``radio/score-radio.ts``):
right only when exactly the right ones are marked, with no part of the credit
for some of them; nothing marked, None of the above with another, or a count
other than the one the student was told is no answer yet, which Perseus calls
"invalid". The options are the tutor's own words, which passed the gate on
what it says before they were drawn, so the model may read them back, and so
are the rationales: the model reads the one of what the student chose, and
the screen shows them all once the answer is right, as Perseus shows them
when an item is answered.
"""

from __future__ import annotations

import re
from typing import Any

from ..board_choices import offered
from .family import Family, Refused, Scored

# A label the platform reads exactly as a number (``number_line.LITERAL``).
LITERAL = re.compile(r"-?(?:\d+/\d+|\d+(?:\.\d+)?)")


def _named(visual: dict[str, Any], chosen: list[int]) -> str:
    """«B (3/4)», or «A (2/4) and C (4/8)», in the order the options are offered."""
    shown = offered(visual)
    named = [f"{'ABCD'[i]} ({shown[i]})" for i in sorted(chosen)]
    return named[0] if len(named) == 1 else ", ".join(named[:-1]) + " and " + named[-1]


def _problems(visual: dict[str, Any]) -> list[str]:
    shown = offered(visual)
    chosen = visual["answer"]["chosen"]
    if any(index >= len(shown) for index in chosen):
        return [f"answer.chosen: there are {len(shown)} options; count them from 0."]
    if visual.get("noneOfTheAbove") and len(shown) - 1 in chosen and len(chosen) > 1:
        # The student could never send it: Perseus refuses None of the above with another.
        return ["answer.chosen: None of the above cannot be right along with another option."]
    choose = visual["respond"].get("choose")
    if choose is not None and choose != len(chosen):
        return [f"respond.choose: the answer has {len(chosen)} options; say that many."]
    for index, rationale in enumerate(visual.get("rationales", [])):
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
    """Whether ``label`` is in ``text`` as a whole word or number, in any case."""
    pattern = r"(?<![\w/.,])" + re.escape(label.casefold()) + r"(?![\w/]|[.,]\d)"
    return re.search(pattern, text.casefold()) is not None


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    shown = offered(visual)
    chosen = state["chosen"]
    if any(index >= len(shown) for index in chosen):
        raise Refused("malformed")
    if not chosen:
        # The contract sends none, but nothing marked is no answer yet (Perseus's validateRadio).
        return Scored(None, "has marked nothing")
    answer = visual["answer"]["chosen"]
    choose = visual["respond"].get("choose")
    verb = "chose" if visual["respond"]["mode"] == "choice" else "marked"
    placed = f"{verb} {_named(visual, chosen)}"
    if choose is not None and len(chosen) != choose:
        return Scored(None, f"{placed}, {len(chosen)} of the {choose} to choose")
    if visual.get("noneOfTheAbove") and len(shown) - 1 in chosen and len(chosen) > 1:
        return Scored(None, f"{placed}: None of the above along with another")
    right = set(chosen) == set(answer)
    reported: dict[str, object] | None = None
    # The platform keeps only what it can work out again: a number given for a number.
    if len(chosen) == len(answer) == 1:
        expected, given = shown[answer[0]].strip(), shown[chosen[0]].strip()
        if LITERAL.fullmatch(expected) and LITERAL.fullmatch(given):
            reported = {"expression": expected, "said": given, "right": right}
    rationales = visual.get("rationales", [])
    said = [f"«{rationales[i]}»" for i in sorted(chosen) if i < len(rationales) and rationales[i]]
    if said:
        # The exercise's own words on what they chose, for the tutor to read them.
        placed += f", of which the exercise says {' '.join(said)},"
    return Scored(right, placed, reported)


def review(visual: dict[str, Any], state: dict[str, Any], scored: Scored) -> dict[str, object]:
    """What the screen shows once the answer was taken: every rationale, in the
    order the options are offered, but only once it is right, as Perseus shows
    them in review; before that they would point at the answer."""
    if scored.right is not True or not visual.get("rationales"):
        return {}
    return {"rationales": list(visual["rationales"])}


CHOICE = Family(problems=_problems, score=_score)
CHOICES = Family(problems=_problems, score=_score)
