"""A few questions answered together, one option each: ``respond``
``{"mode": "choice"}`` on a graded_group, as Khan Academy's Perseus
graded-group widget checks the widgets inside it as one.

Ported from perseus-score (``scoreQuestion`` and ``flattenScores``, read,
never run): each question scores a point when its option is the right one (a
single choice, as Perseus's radio scores one); the group is the sum of them,
and it is right only when it earned every point. A question not answered yet
is "invalid", and an invalid part makes the whole group invalid: no answer
yet, as Perseus's ``combineScores`` lets invalid win.

The model hears which questions are right by their numbers, which Perseus
keeps to itself (it shows only the group's verdict); a tutor who knows that
question 2 is the one to look at again helps better, and is never told what
its right option is.
"""

from __future__ import annotations

import string
from typing import Any

from .family import Family, Refused, Scored


def _problems(visual: dict[str, Any]) -> list[str]:
    picks, questions = visual["answer"]["picks"], visual["questions"]
    if len(picks) != len(questions):
        return [f"answer.picks: give one option for each of the {len(questions)} questions."]
    for index, (pick, question) in enumerate(zip(picks, questions, strict=True)):
        if pick >= len(question["options"]):
            count = len(question["options"])
            return [
                f"answer.picks[{index}]: question {index + 1} has {count} options; count from 0."
            ]
    return []


def scores(picks: list[int | None], answers: list[int]) -> tuple[int, int] | None:
    """Points earned and points there are, as ``flattenScores`` adds them up;
    None while a question is not answered, since one invalid score makes the
    sum invalid."""
    if any(pick is None for pick in picks):
        return None
    return sum(pick == answer for pick, answer in zip(picks, answers, strict=True)), len(answers)


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    picks, questions = state["picks"], visual["questions"]
    if len(picks) != len(questions) or any(
        pick is not None and pick >= len(question["options"])
        for pick, question in zip(picks, questions, strict=True)
    ):
        raise Refused("malformed")
    chosen = [
        f"{i + 1} {string.ascii_uppercase[pick]} ({questions[i]['options'][pick]})"
        for i, pick in enumerate(picks)
        if pick is not None
    ]
    placed = "answered " + (", ".join(chosen) if chosen else "no question")
    found = scores(picks, visual["answer"]["picks"])
    if found is None:
        missing = ", ".join(str(i + 1) for i, pick in enumerate(picks) if pick is None)
        return Scored(None, f"{placed}, and not yet question {missing}")
    earned, total = found
    if earned == total:
        return Scored(True, placed)
    wrong = [
        str(i + 1)
        for i, (pick, answer) in enumerate(zip(picks, visual["answer"]["picks"], strict=True))
        if pick != answer
    ]
    return Scored(False, f"{placed}: {earned} of {total} right, question {', '.join(wrong)} not")


CHOICE = Family(problems=_problems, score=_score)
