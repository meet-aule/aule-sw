"""What the platform says of what a student typed on the board: a number in a
box, the cells of a matrix or a table, an expression on the keypad.

The verdict is never worked out here. The platform scores each box with
math-check, its port of Khan Academy's Perseus numeric input and expression
widget (``apps/platform/src/board.rs``), and this turns its words into a
``Scored`` for the model: what the student typed, whether it is right, and
what to tell them, never the answer. The families that type share it:
``numeric_input``, ``expression``, ``matrix`` and ``table``.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from fractions import Fraction
from typing import TYPE_CHECKING, Any, Literal, cast

from .family import Scored

if TYPE_CHECKING:
    from ..tutor import Checker

Verdict = Literal[
    "correct", "wrong_form", "incorrect", "unreadable", "dont_know", "ambiguous", "ungraded"
]
VERDICTS: frozenset[str] = frozenset(
    ("correct", "wrong_form", "incorrect", "unreadable", "dont_know", "ambiguous", "ungraded")
)
# The boxes the platform takes in one call (``MOST_ITEMS`` there): a 6 × 6 matrix.
MOST_ITEMS = 36

# What to tell the student, in English for the model, when the platform says
# why: Perseus's messages, and math-check's own. Never the answer.
REASONS: Mapping[str, str] = {
    "not_simplified": "the amount is right; write the fraction in its simplest form.",
    "other_form": "the amount is right; write it the way the question asks.",
    "approximation": "a decimal cannot show this exactly; write it as a fraction.",
    "place_value": "look again at where the decimal comma and the zeros go.",
    "missing_percent": "the number needs its percent sign.",
    "letter_case": "use the small letters on the keypad.",
    "other_letter": "that letter is not in this exercise; use the letters on the keypad.",
}
UNREADABLE = "it could not be read; ask them to finish writing it."


@dataclass(frozen=True)
class BoxVerdict:
    """The platform's verdict on one box: what it read, the verdict, why,
    and the message of the answer it matched."""

    verdict: Verdict
    reason: str | None = None
    read: str | None = None
    message: str | None = None


@dataclass(frozen=True)
class BoardCheck:
    """What the platform found: a verdict for each box, in order, or the
    problems that make the drawing's answers no rubric, the first naming its
    field as the platform sent it (``items[0].numbers.answers[1].value``)."""

    verdicts: tuple[BoxVerdict, ...] = ()
    problems: tuple[str, ...] = ()


def _text(value: object) -> str | None:
    return value if isinstance(value, str) and value else None


def from_reply(reply: object, count: int) -> BoardCheck | None:
    """The platform's answer read at the boundary, for ``count`` boxes. None
    when it is not one: a verdict this does not know, or another number of
    them, is no verdict."""
    if not isinstance(reply, dict):
        return None
    problems = reply.get("problems")
    if isinstance(problems, list) and problems and all(isinstance(p, str) for p in problems):
        return BoardCheck(problems=tuple(cast(list[str], problems)))
    items = reply.get("items")
    if not isinstance(items, list) or len(items) != count:
        return None
    verdicts: list[BoxVerdict] = []
    for item in items:
        if not isinstance(item, dict) or item.get("verdict") not in VERDICTS:
            return None
        verdicts.append(
            BoxVerdict(
                verdict=cast(Verdict, item["verdict"]),
                reason=_text(item.get("reason")),
                read=_text(item.get("read")),
                message=_text(item.get("message")),
            )
        )
    return BoardCheck(verdicts=tuple(verdicts))


async def checked(checker: Checker, items: Sequence[Mapping[str, object]]) -> BoardCheck | None:
    """Every box checked, in calls of at most ``MOST_ITEMS``. None when any
    call failed: half a table judged is no verdict."""
    chunks = [items[start : start + MOST_ITEMS] for start in range(0, len(items), MOST_ITEMS)]
    found = await asyncio.gather(*(checker.check_board(True, chunk) for chunk in chunks))
    if any(check is None for check in found):
        return None
    problems = tuple(problem for check in found if check for problem in check.problems)
    if problems:
        return BoardCheck(problems=problems)
    return BoardCheck(verdicts=tuple(v for check in found if check for v in check.verdicts))


# Perseus's names for the forms of a number, and the platform's.
NUMBER_FIELDS = {
    "value": "value",
    "status": "status",
    "message": "message",
    "simplify": "simplify",
    "strict": "strict",
    "maxError": "max_error",
    "answerForms": "forms",
}


def number_rubric(answers: Sequence[Mapping[str, Any]], *, coefficient: bool = False) -> dict:
    """A numeric input's answers (Perseus's fields, as visual.v1 has them) as
    the platform takes them."""
    return {
        "answers": [
            {NUMBER_FIELDS[key]: value for key, value in answer.items() if key in NUMBER_FIELDS}
            for answer in answers
        ],
        "coefficient": coefficient,
    }


def one_number(value: str) -> dict:
    """A cell of a matrix or a table: its number, simplified, as Perseus
    scores each with ``simplify: true``."""
    return {"answers": [{"value": value}]}


def located(problem: str, fields: Mapping[str, str]) -> str:
    """A problem the platform named by its own field, named by the visual's:
    ``items[0].numbers.answers[1].max_error`` is ``answer.answers[1].maxError``."""
    for theirs, ours in fields.items():
        if problem.startswith(theirs):
            problem = ours + problem[len(theirs) :]
            break
    for theirs, ours in NUMBER_FIELDS.items():
        problem = problem.replace(f".{ours}:", f".{theirs}:")
    return problem


def scored(found: BoxVerdict, placed: str) -> Scored:
    """One box's verdict for the model. Right and wrong are the platform's;
    the right amount in another form, a letter the exercise does not use, an
    answer that counts neither way, and what cannot be read are no verdict,
    as Perseus scores them "invalid": the student tries again."""
    why = REASONS.get(found.reason or "")
    if found.verdict == "correct":
        return Scored(True, placed, told=found.message)
    if found.verdict == "incorrect":
        return Scored(False, placed, told=found.message or why)
    if found.verdict == "unreadable":
        return Scored(None, placed, told=UNREADABLE)
    return Scored(None, placed, told=found.message or why)


def together(found: Sequence[BoxVerdict], placed: str) -> Scored:
    """Several boxes as one answer, as Perseus scores a matrix or a table:
    right when every box is, wrong when one is wrong. A box that cannot be
    read, or has the right amount in another form, leaves it no verdict, and
    says why; Perseus would mark the second wrong."""
    for box in found:
        if box.verdict not in ("correct", "incorrect"):
            told = REASONS.get(box.reason or "") or (
                UNREADABLE if box.verdict == "unreadable" else box.message
            )
            return Scored(None, placed, told=told)
    wrong = [box for box in found if box.verdict == "incorrect"]
    if wrong:
        return Scored(False, placed, told=next((box.message for box in wrong if box.message), None))
    return Scored(True, placed)


# A number as the platform works a fact out again (``verify_result``).
LITERAL = re.compile(r"-?(?:\d+/\d+|\d+(?:\.\d+)?)")


def reported(expected: str, read: str | None, right: bool | None) -> dict[str, object] | None:
    """The fact the platform keeps with the turn (``claims.reported``), only
    when it can work it out again: the right number and the one read, both
    plain, and a verdict that is the same as comparing them. The right amount
    in another form has no verdict, so it is not kept."""
    if (
        right is None
        or read is None
        or not (LITERAL.fullmatch(expected) and LITERAL.fullmatch(read))
    ):
        return None
    if (Fraction(expected) == Fraction(read)) != right:
        return None
    return {"expression": expected, "said": read, "right": right}
