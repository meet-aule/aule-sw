"""A matrix filled in box by box: ``respond`` ``{"mode": "cells"}`` on a
``matrix``, as Khan Academy's Perseus matrix widget.

The board has ``matrixBoardSize`` boxes; the student's matrix is the ones
filled from the top left, as Perseus sizes it (``getMatrixSize``), and it is
right when it has the answer's size and every box its number, which the
platform scores one by one as Perseus does (``checks``).
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from . import checks
from .family import Family, Refused, Scored

if TYPE_CHECKING:
    from ..tutor import Checker

# Rows of boxes and lines of question the board holds at a readable size.
MOST_ROWS_AND_LINES = 8
NO_PLATFORM = "nothing can check what is typed in this session; ask for the answer by voice."


def size(cells: list[list[str]]) -> tuple[int, int]:
    """Rows and columns up to the last box with something in it, at least
    one of each (Perseus ``getMatrixSize``)."""
    rows, columns = 1, 1
    for r, row in enumerate(cells):
        width = max((c + 1 for c, cell in enumerate(row) if cell.strip()), default=0)
        columns = max(columns, width)
        if width:
            rows = max(rows, r + 1)
    return rows, columns


def _problems(visual: dict[str, Any]) -> list[str]:
    rows, columns = visual["matrixBoardSize"]
    # The screen fits rows and lines of question together (visuals/inputs.ts).
    if rows + len(visual.get("lines", [])) > MOST_ROWS_AND_LINES:
        most = MOST_ROWS_AND_LINES - rows
        return [f"lines: a matrix of {rows} rows leaves room for {most} lines; say the rest."]
    answer = visual["answer"]["cells"]
    if len({len(row) for row in answer}) != 1:
        return ["answer.cells: give every row the same number of columns."]
    if len(answer) > rows or len(answer[0]) > columns:
        return [f"answer.cells: larger than the {rows} × {columns} boxes of matrixBoardSize."]
    return []


def _cells(visual: dict[str, Any], state: dict[str, Any]) -> list[list[str]]:
    cells = state.get("cells")
    rows, columns = visual["matrixBoardSize"]
    if not isinstance(cells, list) or len(cells) != rows:
        raise Refused("malformed")
    if any(not isinstance(row, list) or len(row) != columns for row in cells):
        raise Refused("malformed")
    if any(not isinstance(cell, str) for row in cells for cell in row):
        raise Refused("malformed")
    return cells


def _placed(cells: list[list[str]]) -> str:
    rows, columns = size(cells)
    written = "; ".join(
        ", ".join(cell.strip() or "_" for cell in row[:columns]) for row in cells[:rows]
    )
    return f"wrote the matrix [{written}]"


def _score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    """The shape of a response only: its verdict is the platform's (``_judge``)."""
    return Scored(None, _placed(_cells(visual, state)))


def _typed(state: dict[str, Any]) -> str:
    cells = state.get("cells")
    if not isinstance(cells, list):
        return ""
    return " ".join(
        cell for row in cells if isinstance(row, list) for cell in row if isinstance(cell, str)
    )


async def _judge(visual: dict[str, Any], state: dict[str, Any], checker: Checker | None) -> Scored:
    cells = _cells(visual, state)
    placed = _placed(cells)
    rows, columns = size(cells)
    # Perseus scores a matrix with a box left empty inside it "invalid".
    filled = [row[:columns] for row in cells[:rows]]
    if not any(cell.strip() for row in filled for cell in row) or any(
        not cell.strip() for row in filled for cell in row
    ):
        return Scored(None, placed, told="ask them to fill every box of their matrix.")
    answer = visual["answer"]["cells"]
    # Another size is wrong, with nothing to check box by box.
    if (rows, columns) != (len(answer), len(answer[0])):
        return Scored(False, placed)
    if checker is None:
        return Scored(None, placed, told=NO_PLATFORM)
    items = [
        {"said": filled[r][c], "numbers": checks.one_number(answer[r][c])}
        for r in range(rows)
        for c in range(columns)
    ]
    found = await checks.checked(checker, items)
    if found is None or not found.verdicts:
        return Scored(None, placed)
    return checks.together(found.verdicts, placed)


async def _vetted(visual: dict[str, Any], checker: Checker | None) -> list[str]:
    if checker is None:
        return [f"respond: {NO_PLATFORM}"]
    return []


CELLS = Family(problems=_problems, score=_score, typed=_typed, judge=_judge, vetted=_vetted)
