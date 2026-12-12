"""Answers typed on the board: a number in a box, an expression on the
keypad, a matrix's and a table's cells (board_answers: numeric_input,
expression, matrix, table). Their verdicts are the platform's; these tests
pin what is sent to it, how its words reach the model, and the rules that
are the agent's own (Perseus's sizes of a matrix, a table's rows in any
order, what an answer may not give away). Every drawing is invented."""

import json
import random
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from test_board_answers import (  # noqa: F401  (the fixture applies here too)
    AnswerScreen,
    answer_of,
    checks_in,
    leaks,
    no_watch_for_a_missing_reply,
    press_done,
)
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, hear, tool

from aule_agent import board_answers, visuals
from aule_agent.board_answers import Open, Refused, checks, expression, matrix, table
from aule_agent.board_answers.checks import BoardCheck, BoxVerdict
from aule_agent.events import contracts_dir
from aule_agent.tutor import SHOWN, Tutor

EXAMPLES = contracts_dir() / "board" / "answers"
MINE = ["expression.typed", "matrix.cells", "numeric_input.typed", "table.cells", "table.rows"]
RUBRICS = ["expression.typed", "numeric_input.typed"]


def example(name):
    return json.loads((EXAMPLES / f"{name}.json").read_text())


class BoardChecker:
    """Stands in for the platform's check of typed boxes: says ``verdicts``
    in turn, or, with none, finds a box right when what was typed is its one
    answer's value, written with a point. It keeps what it was asked."""

    def __init__(self, *verdicts, problems=()):
        self.verdicts = list(verdicts)
        self.problems = tuple(problems)
        self.asked = []

    async def check_board(self, typed, items):
        self.asked.append((typed, [dict(item) for item in items]))
        if self.problems:
            return BoardCheck(problems=self.problems)
        # Nothing typed and nothing to read as a coefficient: the answers are being checked.
        vetting = all(
            item["said"] == "" and not item.get("numbers", {}).get("coefficient") for item in items
        )
        if vetting:
            return BoardCheck(verdicts=tuple(BoxVerdict("unreadable") for _ in items))
        if self.verdicts:
            return BoardCheck(verdicts=tuple(self.verdicts.pop(0) for _ in items))
        return BoardCheck(verdicts=tuple(self._same(item) for item in items))

    @staticmethod
    def _same(item):
        said = str(item["said"]).strip().replace(",", ".")
        if not said:
            return BoxVerdict("unreadable")
        (answer,) = item["numbers"]["answers"]
        return BoxVerdict("correct" if said == answer["value"] else "incorrect", read=said)


def right(read=None, message=None):
    return BoxVerdict("correct", read=read, message=message)


def wrong(read=None, message=None, reason=None):
    return BoxVerdict("incorrect", reason=reason, read=read, message=message)


async def judged(visual, state, checker):
    return await Open(visual, str(uuid4())).judged(board_answers.Response(state, True), checker)


# --- The contract's examples --------------------------------------------------


@pytest.mark.parametrize("name", MINE)
def test_each_example_is_a_drawing_to_answer_and_its_responses_are_held(name):
    found = example(name)
    visual = found["visual"]
    assert visuals.problems(visual) == [], name
    for response in found["responses"]:
        Open(visual, response["revision"]).read(response)


@pytest.mark.parametrize("name", RUBRICS)
async def test_a_rubric_example_is_sent_whole_and_its_verdicts_reach_the_model(name):
    """The platform scores the rubric (apps/platform/src/board.rs pins the
    examples' verdicts with math-check); here, what it says comes through."""
    found = example(name)
    visual = found["visual"]
    right_one, wrong_one = found["responses"][:2]
    message = visual["answer"]["answers" if name.startswith("numeric") else "forms"][1]["message"]
    checker = BoardChecker(right(), wrong(message=message))
    scored = await judged(visual, right_one["state"], checker)
    assert scored.right is True
    missed = await judged(visual, wrong_one["state"], checker)
    assert (missed.right, missed.told) == (False, message)
    (typed, (item,)), _ = checker.asked
    assert typed is True and item["said"] == right_one["state"]["text"]
    if name.startswith("numeric"):
        assert item["numbers"] == {
            "answers": [
                {"value": "3/4", "simplify": "required"},
                {"value": "2/6", "status": "wrong", "message": message},
            ],
            "coefficient": False,
        }
    else:
        assert item["expression"] == {"forms": visual["answer"]["forms"], "keys": ["x"]}


# --- A number in a box --------------------------------------------------------

NUMBER = example("numeric_input.typed")["visual"]


async def test_a_typed_number_is_judged_by_the_platform_and_kept_when_it_can_be_redone():
    checker = BoardChecker(right(read="0.75"))
    scored = await judged(NUMBER, {"text": "0,75"}, checker)
    assert scored.right is True
    assert scored.placed == "typed «0,75» in the box"
    # The platform works the fact out again from the answer and what was read.
    assert scored.reported == {"expression": "3/4", "said": "0.75", "right": True}
    told = board_answers.told(scored, submitted=True)
    assert "typed «0,75» in the box and sent it: right" in told


@pytest.mark.parametrize(
    ("found", "verdict", "tell"),
    [
        (BoxVerdict("wrong_form", reason="not_simplified", read="6/8"), None, "simplest form"),
        (BoxVerdict("wrong_form", reason="approximation", read="0.33"), None, "as a fraction"),
        (BoxVerdict("wrong_form", reason="missing_percent", read="75"), None, "percent sign"),
        (BoxVerdict("unreadable"), None, "could not be read"),
        (BoxVerdict("ungraded", message="That is the perimeter."), None, "the perimeter"),
        (BoxVerdict("incorrect", reason="place_value", read="7.5"), False, "decimal comma"),
        (BoxVerdict("incorrect", read="1"), False, None),
    ],
)
async def test_what_the_platform_says_is_told_never_the_answer(found, verdict, tell):
    scored = await judged(NUMBER, {"text": "x"}, BoardChecker(found))
    assert scored.right is verdict
    if tell is None:
        assert scored.told is None
    else:
        assert tell in scored.told
    told = board_answers.told(scored, submitted=True)
    assert "3/4" not in told and "0.75" not in told and "0,75" not in told


async def test_an_empty_box_is_no_answer_unless_it_holds_a_coefficient():
    checker = BoardChecker(right())
    empty = await judged(NUMBER, {"text": "  "}, checker)
    assert empty.right is None and "write their answer" in empty.told and checker.asked == []
    coefficient = {**NUMBER, "coefficient": True}
    assert (await judged(coefficient, {"text": ""}, checker)).right is True
    ((_, (item,)),) = checker.asked
    assert item["numbers"]["coefficient"] is True and item["said"] == ""


async def test_without_the_platform_there_is_no_verdict():
    nothing = await judged(NUMBER, {"text": "3/4"}, None)
    assert nothing.right is None and "by voice" in nothing.told

    class Down:
        async def check_board(self, typed, items):
            return None

    assert (await judged(NUMBER, {"text": "3/4"}, Down())).right is None
    assert await board_answers.vetted(NUMBER, None) == [
        "respond: nothing can check what is typed in this session; ask for the answer by voice."
    ]


async def test_answers_the_platform_cannot_score_are_refused_by_the_visuals_field():
    checker = BoardChecker(problems=["items[0].numbers.answers[1].max_error: not below 0"])
    assert await board_answers.vetted(NUMBER, checker) == [
        "answer.answers[1].maxError: not below 0"
    ]
    ((typed, (item,)),) = checker.asked
    assert typed is True and item["said"] == ""
    forms = BoardChecker(
        problems=["items[0].expression.forms[0].value: asks for a simplified answer"]
    )
    shown = example("expression.typed")["visual"]
    assert await board_answers.vetted(shown, forms) == [
        "answer.forms[0].value: asks for a simplified answer"
    ]
    assert await board_answers.vetted(shown, BoardChecker()) == []


@pytest.mark.parametrize(
    ("change", "field"),
    [
        ({"answer": {"answers": [{"value": "3/4", "status": "wrong"}]}}, "answer.answers"),
        ({"lines": ["1/2 + 1/4 = 3/4"]}, "lines[0]"),
        ({"lines": ["1/2 + 1/4 = 0,75"]}, "lines[0]"),
        ({"title": "Sale 3/4: ¿por qué? = 3/4"}, "title"),
    ],
)
def test_a_number_with_no_right_answer_or_that_shows_it_is_refused(change, field):
    found = visuals.problems({**NUMBER, **change})
    assert found and found[0].startswith(f"{field}:"), found


def test_a_number_of_the_statement_is_not_its_answer():
    # 2 × 1 has the answer's 2 in it, before the equals sign.
    visual = {**NUMBER, "lines": ["2 × 1 = ?"], "answer": {"answers": [{"value": "2"}]}}
    assert visuals.problems(visual) == []


def test_a_typed_number_passes_the_gates_as_text():
    response = board_answers.Response({"text": "tres cuartos"}, True)
    assert Open(NUMBER, "r").typed(response) == "tres cuartos"
    with pytest.raises(Refused):
        Open(NUMBER, "r").read(answer_of(NUMBER, "r", {"text": 3}))


# --- An expression ------------------------------------------------------------

EXPRESSION = example("expression.typed")["visual"]


@pytest.mark.parametrize(
    ("change", "field"),
    [
        ({"answer": {"forms": [{"value": "x^2 + 3x + 2", "considered": "wrong"}]}}, "answer.forms"),
        ({"answer": {"forms": [{"value": "y^2 + 3y + 2"}]}}, "extraKeys"),
        ({"answer": {"forms": [{"value": "X^2 + 3X + 2"}]}}, "answer.forms[0].value"),
        ({"answer": {"forms": [{"value": "y = 2x + 1"}]}, "extraKeys": ["x", "y"]}, "buttonSets"),
        (
            {"answer": {"forms": [{"value": "x ≥ 3"}]}, "buttonSets": ["basic relations"]},
            "buttonSets",
        ),
        ({"answer": {"forms": [{"value": "x^2"}]}, "buttonSets": ["basic+div"]}, "buttonSets"),
        ({"answer": {"forms": [{"value": "x/2"}]}, "buttonSets": ["prealgebra"]}, "buttonSets"),
        ({"lines": ["x^2 + 3x + 2"]}, "answer.forms[0].value"),
    ],
)
def test_an_expression_the_keypad_cannot_write_or_that_is_shown_is_refused(change, field):
    found = visuals.problems({**EXPRESSION, **change})
    assert found and found[0].startswith(f"{field}:"), found


def test_an_expression_the_keypad_writes_is_taken():
    for change in (
        {
            "answer": {"forms": [{"value": "y = 2x + 1"}]},
            "extraKeys": ["x", "y"],
            "buttonSets": ["basic relations"],
        },
        {"answer": {"forms": [{"value": "x ≤ 3"}]}, "buttonSets": ["advanced relations"]},
        {"answer": {"forms": [{"value": "x/2 + 1"}]}},
    ):
        assert visuals.problems({**EXPRESSION, **change}) == [], change


async def test_an_expression_with_a_letter_it_does_not_use_is_asked_again():
    checker = BoardChecker(BoxVerdict("ungraded", reason="other_letter", read="2y + 1"))
    scored = await judged(EXPRESSION, {"text": "2y+1"}, checker)
    assert scored.right is None and "letters on the keypad" in scored.told
    ((_, (item,)),) = checker.asked
    assert item["expression"]["keys"] == ["x"]
    empty = await judged(EXPRESSION, {"text": ""}, checker)
    assert empty.right is None and len(checker.asked) == 1


# --- A matrix -----------------------------------------------------------------

MATRIX = example("matrix.cells")["visual"]


def board(*rows, size=3):
    return [list(row) + [""] * (size - len(row)) for row in rows] + [[""] * size] * (
        size - len(rows)
    )


def test_a_matrix_is_as_large_as_its_filled_boxes_from_the_top_left():
    assert matrix.size(board()) == (1, 1)
    assert matrix.size(board(["4", "2"], ["1", "3"])) == (2, 2)
    assert matrix.size(board(["4"], ["", "", "1"])) == (2, 3)
    assert matrix.size(board([], [], ["", "7"])) == (3, 2)


async def test_a_matrix_is_right_box_by_box_and_wrong_in_another_size():
    checker = BoardChecker()
    assert (await judged(MATRIX, {"cells": board(["4", "2"], ["1", "3"])}, checker)).right is True
    ((_, items),) = checker.asked
    assert [item["said"] for item in items] == ["4", "2", "1", "3"]
    assert [item["numbers"] for item in items][0] == {"answers": [{"value": "4"}]}
    assert (await judged(MATRIX, {"cells": board(["4", "2"], ["1", "5"])}, checker)).right is False
    # Another size is wrong with nothing to ask.
    asked = len(checker.asked)
    assert (
        await judged(MATRIX, {"cells": board(["4", "2", "0"], ["1", "3", "0"])}, checker)
    ).right is False
    assert len(checker.asked) == asked
    # A box left empty inside it is no answer yet, as Perseus says.
    holed = await judged(MATRIX, {"cells": board(["4", ""], ["1", "3"])}, checker)
    assert holed.right is None and "every box" in holed.told


async def test_a_matrix_box_with_the_right_amount_unsimplified_asks_again():
    checker = BoardChecker(
        right(), BoxVerdict("wrong_form", reason="not_simplified"), right(), right()
    )
    scored = await judged(MATRIX, {"cells": board(["4", "4/2"], ["1", "3"])}, checker)
    assert scored.right is None and "simplest form" in scored.told


def test_a_matrix_with_more_rows_and_lines_than_the_board_holds_is_refused():
    tall = {**MATRIX, "matrixBoardSize": [6, 2], "lines": ["uno", "dos", "tres"]}
    assert visuals.problems(tall)[0].startswith("lines: a matrix of 6 rows leaves room for 2 lines")
    assert visuals.problems({**tall, "lines": ["uno", "dos"]}) == []


def test_a_matrix_answer_larger_than_its_boxes_or_ragged_is_refused():
    assert visuals.problems({**MATRIX, "matrixBoardSize": [1, 2]})[0].startswith("answer.cells:")
    ragged = {**MATRIX, "answer": {"cells": [["1", "2"], ["3"]]}}
    assert visuals.problems(ragged)[0].startswith("answer.cells:")
    with pytest.raises(Refused):
        Open(MATRIX, "r").read(answer_of(MATRIX, "r", {"cells": [["1", "2"], ["3", "4"]]}))


# --- A table ------------------------------------------------------------------

CELLS = example("table.cells")["visual"]
ROWS = example("table.rows")["visual"]


async def test_a_tables_boxes_are_matched_in_place():
    checker = BoardChecker()
    assert (await judged(CELLS, {"blanks": ["8", "12"]}, checker)).right is True
    assert (await judged(CELLS, {"blanks": ["12", "8"]}, checker)).right is False
    half = await judged(CELLS, {"blanks": ["8", ""]}, checker)
    assert half.right is None and "every box" in half.told


@pytest.mark.parametrize("seed", range(40))
async def test_a_tables_rows_may_come_in_any_order_and_each_must_be_one(seed):
    """Perseus's scoreTable, on random tables: the answer's rows in any
    order are right; one cell changed, a row repeated or a row left out are
    not; an empty row is dropped and a row half filled is no answer."""
    rng = random.Random(seed)
    columns = rng.randint(1, 4)
    count = rng.randint(1, 5)
    values = rng.sample(range(1, 60), count * columns)
    solution = [[str(v) for v in values[r * columns : (r + 1) * columns]] for r in range(count)]
    visual = {
        "kind": "table",
        "headers": [f"c{i}" for i in range(columns)],
        "cells": [["?"] * columns for _ in range(count)],
        "respond": {"mode": "rows"},
        "answer": {"blanks": [cell for row in solution for cell in row]},
    }
    assert visuals.problems(visual) == []
    flat = lambda rows: [cell for row in rows for cell in row]  # noqa: E731
    shuffled = rng.sample(solution, count)
    assert (await judged(visual, {"blanks": flat(shuffled)}, BoardChecker())).right is True
    changed = [list(row) for row in shuffled]
    changed[rng.randrange(count)][rng.randrange(columns)] = "99"
    assert (await judged(visual, {"blanks": flat(changed)}, BoardChecker())).right is False
    if count > 1:
        repeated = [shuffled[0]] * count
        assert (await judged(visual, {"blanks": flat(repeated)}, BoardChecker())).right is False
        dropped = [*shuffled[:-1], [""] * columns]
        assert (await judged(visual, {"blanks": flat(dropped)}, BoardChecker())).right is False
    if columns > 1:
        half = [list(row) for row in shuffled]
        half[0][0] = ""
        assert (await judged(visual, {"blanks": flat(half)}, BoardChecker())).right is None


@pytest.mark.parametrize(
    ("visual", "field"),
    [
        ({**CELLS, "cells": [["1", "4"], ["2", "8"]]}, "cells"),
        ({**CELLS, "answer": {"blanks": ["8"]}}, "answer.blanks"),
        ({**ROWS, "cells": [["1", "?"], ["?", "?"]]}, "cells"),
    ],
)
def test_a_table_whose_boxes_and_answer_do_not_agree_is_refused(visual, field):
    found = visuals.problems(visual)
    assert found and found[0].startswith(f"{field}:"), found


def test_a_table_response_of_another_size_is_not_held():
    with pytest.raises(Refused):
        Open(CELLS, "r").read(answer_of(CELLS, "r", {"blanks": ["8"]}))


# --- The tutor ------------------------------------------------------------------


class TypedChecker(ScriptedChecker, BoardChecker):
    """The platform as the tutor reaches it: exercises and typed boxes."""

    def __init__(self, *verdicts):
        ScriptedChecker.__init__(self)
        BoardChecker.__init__(self, *verdicts)


async def test_a_number_typed_and_sent_with_listo_is_checked_by_the_platform():
    screen, session = AnswerScreen(takes=["numeric_input.typed"]), Session()
    checker = TypedChecker(
        wrong(read="2/6", message="Look for a common denominator."), right(read="0.75")
    )
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 12),
        show=AsyncMock(),
        board_exchange=screen.exchange,
        checker=checker,
    )
    assert await hear(tutor, session, "Dame uno para escribir.")
    assert await tool(tutor, "show")(dict(NUMBER)) == SHOWN
    (sent,) = screen.drawn
    assert leaks(sent) == [] and "answer" not in sent and sent["respond"] == {"mode": "typed"}
    # The answers were checked before the drawing went up.
    assert checker.asked[0][1][0]["said"] == ""

    reply = await press_done(tutor, session, answer_of(NUMBER, screen.revision, {"text": "2/6"}))
    assert reply == {"accepted": True, "open": True}
    told = checks_in(tutor)[-1]
    assert "typed «2/6» in the box and sent it: the answer is not there" in told
    assert "Tell them: Look for a common denominator." in told and "3/4" not in told
    reply = await press_done(tutor, session, answer_of(NUMBER, screen.revision, {"text": "0,75"}))
    assert reply == {"accepted": True, "open": False}
    assert "typed «0,75» in the box and sent it: right" in checks_in(tutor)[-1]


async def test_a_drawing_whose_answers_the_platform_refuses_is_not_shown():
    screen, session = AnswerScreen(takes=["numeric_input.typed"]), Session()
    checker = TypedChecker()
    checker.problems = ("items[0].numbers.answers[0].value: not a number such as 3/4",)
    tutor = Tutor(
        language="en",
        gates=ScriptedGates(*[ALLOW] * 12),
        show=AsyncMock(),
        board_exchange=screen.exchange,
        checker=checker,
    )
    assert await hear(tutor, session, "One to type, please.")
    told = await tool(tutor, "show")(dict(NUMBER))
    assert told.startswith("Not shown: answer.answers[0].value:")
    assert screen.drawn == []


def test_the_typing_kinds_are_offered_only_with_the_board():
    ordinary = visuals.tool_schema()
    kinds = ordinary["parameters"]["properties"]["kind"]["enum"]
    assert not {"numeric_input", "expression", "matrix"} & set(kinds)
    assert not {"prefix", "extraKeys", "matrixBoardSize"} & set(
        ordinary["parameters"]["properties"]
    )
    progressive = visuals.tool_schema(progressive=True)
    assert {"numeric_input", "expression", "matrix"} <= set(
        progressive["parameters"]["properties"]["kind"]["enum"]
    )
    # The model's API takes no reference it cannot resolve.
    assert "$ref" not in json.dumps(progressive["parameters"]["properties"]["answer"])
    assert "numeric_input" in progressive["description"]


def test_the_tellings_of_each_reason_are_set():
    assert set(checks.REASONS) == {
        "not_simplified",
        "other_form",
        "approximation",
        "place_value",
        "missing_percent",
        "letter_case",
        "other_letter",
    }
    assert checks.from_reply({"items": [{"verdict": "maybe"}]}, 1) is None
    assert checks.from_reply({"items": []}, 1) is None
    assert checks.from_reply({"problems": ["x: y"]}, 1) == BoardCheck(problems=("x: y",))
    assert checks.located(
        "items[0].numbers.answers[0].forms: x", {"items[0].numbers.answers": "answer.answers"}
    ) == ("answer.answers[0].answerForms: x")


async def test_many_boxes_are_asked_in_calls_the_platform_takes():
    rows = [[str(r * 5 + c) for c in range(5)] for r in range(6)]
    visual = {
        "kind": "table",
        "headers": ["a", "b", "c", "d", "e"],
        "cells": [["?"] * 5 for _ in range(6)],
        "respond": {"mode": "rows"},
        "answer": {"blanks": [cell for row in rows for cell in row]},
    }
    checker = BoardChecker()
    assert (
        await judged(visual, {"blanks": [cell for row in rows[::-1] for cell in row]}, checker)
    ).right is True
    assert all(len(items) <= checks.MOST_ITEMS for _, items in checker.asked)
    assert sum(len(items) for _, items in checker.asked) == 6 * 6 * 5
    assert table.blanks(visual)[0] == (0, 0) and expression.LETTERS == ("x",)
