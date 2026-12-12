"""The markers of a picture labelled from its choices: one name for each
(``respond`` ``{"mode": "label"}``) or every name that fits (``"labels"``,
Perseus's ``multipleAnswers``), as Khan Academy's Perseus label-image widget.

Ported from perseus-score (``score-label-image.ts`` and
``validate-label-image.ts``, read, never run): a response with a marker left
unlabelled is no answer yet ("invalid"); a marker is right when its names are
exactly its answers, as many and each one of them; the picture is right only
when every marker is, with no part of the credit for some. Perseus also lets a
marker have no answer, right only when left empty, which its own validation
then never lets through; here every marker has at least one, so that case
does not arise.

The model is told which markers are right by their numbers, as Perseus shows
each marker right or not once checked, and never what a wrong one should say.
The choices are the tutor's own words, which passed the gate on what it says
before they were drawn, so the model may read them back.
"""

from __future__ import annotations

from typing import Any

from .family import Family, Refused, Scored


def marker_right(selected: list[int], answers: list[int]) -> bool:
    """Perseus's ``scoreLabelImageMarker``: as many names as answers, each an answer.

    The indexes are unique on both sides (the contract says so), so this is
    the two sets being equal.
    """
    return len(selected) == len(answers) and all(choice in answers for choice in selected)


def _problems(visual: dict[str, Any]) -> list[str]:
    labels, markers, choices = visual["answer"]["labels"], visual["markers"], visual["choices"]
    if len(labels) != len(markers):
        return [f"answer.labels: give one list for each of the {len(markers)} markers."]
    for index, names in enumerate(labels):
        if any(choice >= len(choices) for choice in names):
            return [f"answer.labels[{index}]: there are {len(choices)} choices; count them from 0."]
    return []


def _named(choices: list[str], names: list[int]) -> str:
    return " and ".join(f"«{choices[choice]}»" for choice in sorted(names))


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    labels, choices = state["labels"], visual["choices"]
    answers = visual["answer"]["labels"]
    if len(labels) != len(answers) or any(c >= len(choices) for names in labels for c in names):
        raise Refused("malformed")
    if visual["respond"]["mode"] == "label" and any(len(names) > 1 for names in labels):
        raise Refused("malformed")
    given = [f"marker {i + 1} {_named(choices, names)}" for i, names in enumerate(labels) if names]
    placed = "labelled " + (", ".join(given) if given else "no marker")
    # Perseus's validateLabelImage: every marker labelled before it is scored.
    if any(not names for names in labels):
        missing = [str(i + 1) for i, names in enumerate(labels) if not names]
        return Scored(None, f"{placed}, and not yet marker {', '.join(missing)}")
    right = [marker_right(names, answer) for names, answer in zip(labels, answers, strict=True)]
    if all(right):
        return Scored(True, placed)
    wrong = ", ".join(str(i + 1) for i, ok in enumerate(right) if not ok)
    return Scored(False, f"{placed}; marker {wrong} not right")


LABEL = Family(problems=_problems, score=_score)
LABELS = Family(problems=_problems, score=_score)
