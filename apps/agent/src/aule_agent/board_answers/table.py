"""A table filled in by the student. Its ? cells become boxes, and the
answer gives the right number for each, row by row from the top left:

- ``respond`` ``{"mode": "cells"}``: each box has its own number, among cells
  the table already shows;
- ``{"mode": "rows"}``: every cell is a box, and the rows may come in any
  order, as Khan Academy's Perseus table widget scores them: each row of the
  answer must be one the student wrote.

Each box is scored by the platform as Perseus scores a cell, a number in its
simplest form (``checks``).
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from . import checks
from .family import Family, Refused, Scored

if TYPE_CHECKING:
    from ..tutor import Checker

NO_PLATFORM = "nothing can check what is typed in this session; ask for the answer by voice."


def blanks(visual: dict[str, Any]) -> list[tuple[int, int]]:
    """Where the boxes are: each ? cell, row by row."""
    return [
        (r, c)
        for r, row in enumerate(visual["cells"])
        for c, cell in enumerate(row[: len(visual["headers"])])
        if cell.strip() == "?"
    ]


def _problems(visual: dict[str, Any]) -> list[str]:
    places = blanks(visual)
    if not places:
        return ["cells: write ? in each cell for the student to fill."]
    columns = len(visual["headers"])
    if visual["respond"]["mode"] == "rows" and (
        len(places) != sum(min(len(row), columns) for row in visual["cells"])
        or any(len(row) != columns for row in visual["cells"])
    ):
        return ["cells: with respond rows every cell is ?; use mode cells to fill only some."]
    if len(visual["answer"]["blanks"]) != len(places):
        return [f"answer.blanks: the table has {len(places)} ? cells; give one number for each."]
    return []


def _blanks(visual: dict[str, Any], state: dict[str, Any]) -> list[str]:
    given = state.get("blanks")
    if not isinstance(given, list) or len(given) != len(blanks(visual)):
        raise Refused("malformed")
    if any(not isinstance(cell, str) for cell in given):
        raise Refused("malformed")
    return given


def _rows(visual: dict[str, Any], values: list[str]) -> list[list[str]]:
    columns = len(visual["headers"])
    return [values[start : start + columns] for start in range(0, len(values), columns)]


def _placed(values: list[str]) -> str:
    return "filled the table with " + ", ".join(value.strip() or "_" for value in values)


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    """The shape of a response only: its verdict is the platform's (``_judge``)."""
    return Scored(None, _placed(_blanks(visual, state)))


def _typed(state: dict[str, Any]) -> str:
    given = state.get("blanks")
    if not isinstance(given, list):
        return ""
    return " ".join(cell for cell in given if isinstance(cell, str))


async def _in_place(
    visual: dict[str, Any], values: list[str], placed: str, checker: Checker
) -> Scored:
    answer = visual["answer"]["blanks"]
    items = [
        {"said": v, "numbers": checks.one_number(a)} for v, a in zip(values, answer, strict=True)
    ]
    found = await checks.checked(checker, items)
    if found is None or not found.verdicts:
        return Scored(None, placed)
    return checks.together(found.verdicts, placed)


async def _any_order(
    visual: dict[str, Any], values: list[str], placed: str, checker: Checker
) -> Scored:
    """Perseus's ``scoreTable``: the rows left empty are dropped, each row of
    the answer is matched to a row the student wrote, and a row is a match
    when every cell is the number of the answer's."""
    supplied = [row for row in _rows(visual, values) if any(cell.strip() for cell in row)]
    solution = _rows(visual, visual["answer"]["blanks"])
    if len(supplied) != len(solution):
        return Scored(False, placed)
    pairs = [(s, a) for s in range(len(supplied)) for a in range(len(solution))]
    items = [
        {"said": cell, "numbers": checks.one_number(right)}
        for s, a in pairs
        for cell, right in zip(supplied[s], solution[a], strict=True)
    ]
    found = await checks.checked(checker, items)
    if found is None or not found.verdicts:
        return Scored(None, placed)
    columns = len(visual["headers"])
    matches = {
        pair: all(
            box.verdict == "correct" for box in found.verdicts[k * columns : (k + 1) * columns]
        )
        for k, pair in enumerate(pairs)
    }
    unused = set(range(len(supplied)))
    for a in range(len(solution)):
        row = next((s for s in sorted(unused) if matches[(s, a)]), None)
        if row is None:
            return Scored(False, placed)
        unused.discard(row)
    return Scored(True, placed)


async def _judge(visual: dict[str, Any], state: dict[str, Any], checker: Checker | None) -> Scored:
    values = _blanks(visual, state)
    placed = _placed(values)
    in_rows = visual["respond"]["mode"] == "rows"
    rows = _rows(visual, values) if in_rows else [values]
    # Perseus scores a table with an empty cell in a row it filled "invalid".
    started = [row for row in rows if any(cell.strip() for cell in row)]
    if not started or any(not cell.strip() for row in started for cell in row):
        return Scored(None, placed, told="ask them to fill every box of the table.")
    if checker is None:
        return Scored(None, placed, told=NO_PLATFORM)
    if in_rows:
        return await _any_order(visual, values, placed, checker)
    return await _in_place(visual, values, placed, checker)


async def _vetted(visual: dict[str, Any], checker: Checker | None) -> list[str]:
    if checker is None:
        return [f"respond: {NO_PLATFORM}"]
    return []


CELLS = Family(problems=_problems, score=_score, typed=_typed, judge=_judge, vetted=_vetted)
ROWS = CELLS
