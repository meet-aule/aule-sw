"""Cards to arrange: what a screen can draw of them, and how an arrangement is scored.

The scoring is checked against every arrangement of a few cards, against the
cases of Khan Academy's Perseus's own scorer tests (perseus-score's
``score-sorter.test.ts`` and the others, rewritten here, not run), and for
what it must never do: take a card the drawing does not have, or tell the
model the answer. All cards and words are invented.
"""

from __future__ import annotations

import itertools
import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from test_tutor import ALLOW, ScriptedGates, Session, hear, tool

from aule_agent import arrange, board_answers, visuals
from aule_agent.board_answers import Refused
from aule_agent.events import contracts_dir
from aule_agent.tutor import SHOWN, Tutor

Visual = dict[str, Any]

SORTER = board_answers.FAMILIES[("sorter", "arrange")]
ORDERER = board_answers.FAMILIES[("orderer", "arrange")]
CATEGORIZER = board_answers.FAMILIES[("categorizer", "arrange")]
MATCHER = board_answers.FAMILIES[("matcher", "arrange")]
ARRANGE = {"mode": "arrange"}


def answered(visual: Visual, answer: dict[str, Any]) -> Visual:
    return {**visual, "respond": ARRANGE, "answer": answer}


# --- What a screen can draw ---------------------------------------------------


def test_the_widths_are_the_ones_the_page_draws() -> None:
    # The same table is in apps/playground/test/arrange.test.mjs, against visuals/arrange.ts.
    assert [round(arrange.row_width(n), 2) for n in range(2, 7)] == [240, 240, 180, 140.8, 114.67]
    none: dict[str, str] = {}
    both = {"startLabel": "antes", "endLabel": "después"}
    one = {"startLabel": "a"}
    assert [arrange.timeline_width(n, none) for n in range(2, 7)] == [240, 240, 240, 240, 208]
    assert [arrange.timeline_width(n, both) for n in range(2, 7)] == [240, 240, 240, 178, 139]
    assert [arrange.timeline_width(n, one) for n in range(2, 7)] == [240, 240, 240, 218, 179]
    assert round(arrange.orderer_width(None), 2) == 111.33
    assert arrange.orderer_width("vertical") == 366
    assert [arrange.bin_holds(k) for k in (2, 3)] == [6, 4]


DESIGN = (
    Path(__file__).resolve().parents[2] / "playground" / "web" / "src" / "visuals" / "design.ts"
)


def test_a_text_is_measured_with_the_pages_own_widths() -> None:
    # The page's table of character widths (design.ts, ADVANCES), read from its
    # source: a change there that is not made here fails this test.
    source = DESIGN.read_text(encoding="utf-8")
    table = source[
        source.index("const ADVANCES") : source.index("];", source.index("const ADVANCES"))
    ]
    entries = re.findall(r"""\[(["'])(.*?)\1, ([0-9.]+)\]""", table)
    page = [
        (re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), chars), float(width))
        for _, chars, width in entries
    ]
    assert page == [(chars, float(width)) for chars, width in arrange.ADVANCES]
    assert "min: Math.ceil(READABLE_PX / PHONE_SCALE)" in source
    assert math.ceil(13 / 0.396) == arrange.SMALLEST == arrange.LABEL
    assert "gap: 16" in source and "edge: 16" in source


@pytest.mark.parametrize(
    ("label", "width", "fits"),
    [
        ("12345", arrange.row_width(6), True),
        ("123456", arrange.row_width(6), False),
        ("mmmm", arrange.row_width(6), False),
        ("ab cd", arrange.row_width(6), True),
        ("3/4", 112, True),
        ("12/25 kg", 112, True),
        ("pares", 112, True),
        ("impares", 112, False),
        ("Sumo las decenas", 480, True),
        ("dos líneas de texto aquí y más todavía", 240, False),
        ("🍎🍎🍎", arrange.row_width(6), True),
        ("🍎🍎🍎🍎", arrange.row_width(6), False),
    ],
)
def test_a_label_fits_two_lines_of_its_card(label: str, width: float, fits: bool) -> None:
    assert arrange.fits(label, width) is fits


SIX = ["1", "2", "3", "4", "5", "6"]
TOO_WIDE = [
    ({"kind": "sorter", "cards": ["123456", *SIX[1:]]}, "cards[0]"),
    ({"kind": "sorter", "cards": ["1", "una tarjeta con muchas palabras"]}, "cards[1]"),
    ({"kind": "orderer", "cards": ["3", "multiplica"]}, "cards[1]"),
    ({"kind": "categorizer", "cards": ["14", "veintidós"], "bins": ["a", "b"]}, "cards[1]"),
    ({"kind": "matcher", "left": SIX, "right": [*SIX[:5], "uno o dos o tres"]}, "right[5]"),
    ({"kind": "matcher", "left": ["1", "2"], "right": ["1"] * 3}, "right"),
    (
        {
            "kind": "sorter",
            "variant": "timeline",
            "cards": ["a", "b"],
            "legend": {"endLabel": "más tarde"},
        },
        "legend.endLabel",
    ),
    ({"kind": "sorter", "cards": ["a", "b"], "legend": {"endLabel": "🍎" * 12}}, "legend.endLabel"),
    (
        {"kind": "categorizer", "cards": ["a", "b"], "bins": ["a", "b", "múltiplos de 10"]},
        "bins[2]",
    ),
    (
        {"kind": "matcher", "left": ["a", "b"], "right": ["c", "d"], "headings": ["🍎" * 24, "x"]},
        "headings[0]",
    ),
]


@pytest.mark.parametrize(("visual", "field"), TOO_WIDE)
def test_what_a_card_cannot_hold_is_refused_naming_the_field(visual: Visual, field: str) -> None:
    found = visuals.problems(visual)
    assert found and found[0].startswith(f"{field}: "), found


@pytest.mark.parametrize(
    "visual",
    [
        {"kind": "sorter", "cards": SIX, "legend": {"startLabel": "menor", "endLabel": "mayor"}},
        {"kind": "sorter", "cards": ["dos líneas", "de texto aquí"]},
        {"kind": "sorter", "layout": "vertical", "cards": ["Escribo en columna", "Sumo", "Llevo"]},
        {"kind": "sorter", "variant": "timeline", "cards": SIX, "legend": {"endLabel": "después"}},
        {"kind": "orderer", "cards": ["3", "×", "4", "=", "12", "+"]},
        {
            "kind": "categorizer",
            "cards": SIX,
            "bins": ["pares", "impares", "primos 2"],
            "shuffle": True,
        },
        {
            "kind": "matcher",
            "left": SIX,
            "right": SIX[::-1],
            "headings": ["A", "B"],
            "orderMatters": True,
        },
    ],
)
def test_the_edges_of_what_cards_hold_are_still_drawn(visual: Visual) -> None:
    assert visuals.problems(visual) == []


@pytest.mark.parametrize(
    ("visual", "field"),
    [
        ({"kind": "sorter", "layout": "vertical", "cards": SIX[:4]}, "cards"),
        ({"kind": "sorter", "cards": ["1"]}, "cards"),
        ({"kind": "sorter", "cards": SIX + ["7"]}, "cards"),
        ({"kind": "orderer", "cards": ["3", "3"]}, "cards"),
        ({"kind": "categorizer", "cards": ["1", "2"], "bins": ["a", "b", "c", "d"]}, "bins"),
        ({"kind": "categorizer", "cards": ["1", "2"], "bins": ["a", "a"]}, "bins"),
        (
            {"kind": "matcher", "left": ["1", "2"], "right": ["1", "2"], "headings": ["a"]},
            "headings",
        ),
    ],
)
def test_the_contract_bounds_the_cards(visual: Visual, field: str) -> None:
    found = visuals.problems(visual)
    assert found and found[0].startswith(f"{field}: "), found


@pytest.mark.parametrize(
    "visual",
    [
        {"kind": "sorter", "cards": ["1", "2"], "bins": ["a", "b"]},
        {"kind": "sorter", "variant": "timeline", "layout": "vertical", "cards": ["1", "2"]},
        {"kind": "orderer", "cards": ["1", "2"], "legend": {"startLabel": "a"}},
        {"kind": "categorizer", "cards": ["1", "2"]},
        {"kind": "matcher", "left": ["1", "2"]},
        {"kind": "table", "headers": ["a"], "cells": [["1"]], "cards": ["1", "2"]},
        {"kind": "exercise", "lines": ["x"], "orderMatters": True},
    ],
)
def test_each_field_belongs_to_its_kinds(visual: Visual) -> None:
    assert visuals.problems(visual)


def test_the_words_on_the_cards_pass_the_gate_on_what_the_tutor_says() -> None:
    text = visuals.text_of(
        {
            "kind": "matcher",
            "left": ["uno"],
            "right": ["dos"],
            "headings": ["tres", "cuatro"],
        }
    )
    assert all(word in text for word in ("uno", "dos", "tres", "cuatro"))
    sorter = {"kind": "sorter", "cards": ["a", "b"], "legend": {"startLabel": "menor"}}
    assert "menor" in visuals.text_of(sorter)


# --- The answer a drawing carries -----------------------------------------------

LINE = {"kind": "sorter", "cards": ["3/4", "1/2", "1/4"]}
BANK = {"kind": "orderer", "cards": ["3", "×", "4", "=", "12"]}
BOXES = {"kind": "categorizer", "cards": ["14", "7", "20"], "bins": ["pares", "impares"]}
PAIRS = {"kind": "matcher", "left": ["1/2", "1/4"], "right": ["0,25", "0,5"]}


@pytest.mark.parametrize(
    ("visual", "field"),
    [
        (answered(LINE, {"cards": ["1/4", "1/2"]}), "answer.cards"),
        (answered(LINE, {"cards": ["1/4", "1/2", "1/2"]}), "answer.cards"),
        (answered(LINE, {"cards": ["3/4", "1/2", "1/4"]}), "answer.cards"),
        (answered(BANK, {"cards": ["3", "×", "5"]}), "answer.cards[2]"),
        (answered(BANK, {"cards": ["3", "×", "4"]}), "answer.cards"),
        (
            answered(
                {**BANK, "layout": "vertical", "cards": ["1", "2", "3"]},
                {"cards": ["3", "2", "1", "1"]},
            ),
            "answer",
        ),
        (answered(BOXES, {"bins": [["14", "20"]]}), "answer.bins"),
        (answered(BOXES, {"bins": [["14"], ["7"]]}), "answer.bins"),
        (answered(BOXES, {"bins": [["14", "20", "20"], ["7"]]}), "answer.bins"),
        (
            answered(
                {**BOXES, "cards": ["1", "2", "3", "4", "5"], "bins": ["a", "b", "c"]},
                {"bins": [["1", "2", "3", "4", "5"], [], []]},
            ),
            "answer.bins[0]",
        ),
        (answered(PAIRS, {"right": ["0,25", "0,5"]}), "answer.right"),
        (answered(PAIRS, {"right": ["0,5", "0,75"]}), "answer.right"),
        (answered(PAIRS, {"right": ["0,5", "0,25"], "left": ["1/2", "1/4"]}), "answer"),
        (answered({**PAIRS, "orderMatters": True}, {"right": ["0,5", "0,25"]}), "answer"),
        (
            answered(
                {**PAIRS, "orderMatters": True}, {"left": ["1/2", "1/4"], "right": ["0,25", "0,5"]}
            ),
            "answer",
        ),
        (answered(LINE, {"chosen": [0]}), "answer"),
        (
            {**LINE, "respond": {"mode": "point"}, "answer": {"cards": ["1/4", "1/2", "3/4"]}},
            "respond.mode",
        ),
    ],
)
def test_an_answer_that_is_not_the_cards_or_is_already_shown_is_refused(
    visual: Visual, field: str
) -> None:
    found = visuals.problems(visual)
    assert found and found[0].startswith(field), found


@pytest.mark.parametrize(
    "visual",
    [
        answered(LINE, {"cards": ["1/4", "1/2", "3/4"]}),
        answered(BANK, {"cards": ["3", "×", "4", "=", "12"][::-1]}),
        answered(BANK, {"cards": ["4", "×", "4", "=", "12"]}),
        answered(BOXES, {"bins": [["20", "14"], ["7"]]}),
        answered(BOXES, {"bins": [[], ["7", "14", "20"]]}),
        answered(PAIRS, {"right": ["0,5", "0,25"]}),
        answered(
            {**PAIRS, "orderMatters": True}, {"left": ["1/4", "1/2"], "right": ["0,25", "0,5"]}
        ),
    ],
)
def test_an_answer_made_of_the_cards_is_taken(visual: Visual) -> None:
    assert visuals.problems(visual) == []


# --- Scoring, as Perseus ----------------------------------------------------------


def test_perseus_sorter_cases() -> None:
    cards = ["$0.005$ kilograms", "$15$ grams", "$55$ grams"]
    shown = {"kind": "sorter", "cards": [cards[1], cards[2], cards[0]]}
    visual = answered(shown, {"cards": cards})
    assert SORTER.score(visual, {"cards": cards}).right is True
    assert SORTER.score(visual, {"cards": [cards[1], cards[2], cards[0]]}).right is False


def test_perseus_orderer_cases() -> None:
    visual = answered(
        {"kind": "orderer", "cards": ["1", "+", "2", "3"]}, {"cards": ["1", "+", "2"]}
    )
    assert ORDERER.score(visual, {"cards": ["1", "+", "2"]}).right is True
    assert ORDERER.score(visual, {"cards": ["1", "+", "2", "3"]}).right is False
    assert ORDERER.score(visual, {"cards": ["+", "2"]}).right is False
    assert ORDERER.score(visual, {"cards": []}).right is None


def test_perseus_categorizer_cases() -> None:
    visual = answered(
        {"kind": "categorizer", "cards": ["a", "b"], "bins": ["0", "1", "2", "3"][:3]},
        {"bins": [[], ["a"], ["b"]]},
    )
    assert CATEGORIZER.score(visual, {"bins": [[], ["a"], ["b"]]}).right is True
    assert CATEGORIZER.score(visual, {"bins": [[], [], ["a", "b"]]}).right is False
    assert CATEGORIZER.score(visual, {"bins": [[], ["a"], []]}).right is None


def test_perseus_matcher_cases() -> None:
    visual = answered(
        {"kind": "matcher", "left": ["1", "0+1"], "right": ["0+2", "2"]},
        {"right": ["2", "0+2"]},
    )
    assert MATCHER.score(visual, {"right": ["2", "0+2"]}).right is True
    assert MATCHER.score(visual, {"right": ["0+2", "2"]}).right is False


@pytest.mark.parametrize("count", [2, 3, 4, 5])
def test_every_order_of_the_cards_against_every_answer(count: int) -> None:
    cards = [f"{n}/9" for n in range(1, count + 1)]
    orders = [list(order) for order in itertools.permutations(cards)]
    shown = orders[-1]
    for answer in orders:
        if answer == shown:
            continue
        visual = answered({"kind": "sorter", "cards": shown}, {"cards": answer})
        assert visuals.problems(visual) == []
        rights = [SORTER.score(visual, {"cards": order}).right for order in orders]
        assert rights == [order == answer for order in orders]


def test_two_cards_that_read_the_same_are_the_same_card() -> None:
    visual = answered(
        {"kind": "sorter", "cards": ["1/2", "1/4", "1/2"]}, {"cards": ["1/4", "1/2", "1/2"]}
    )
    rights = {
        tuple(order): SORTER.score(visual, {"cards": list(order)}).right
        for order in itertools.permutations(visual["cards"])
    }
    assert rights == {
        ("1/4", "1/2", "1/2"): True,
        ("1/2", "1/4", "1/2"): False,
        ("1/2", "1/2", "1/4"): False,
    }


@pytest.mark.parametrize("bins", [2, 3])
def test_every_way_of_sorting_the_cards_against_an_answer(bins: int) -> None:
    cards = ["2", "3", "4", "5", "6"]
    names = ["pares", "impares", "primos"][:bins]
    answer = [[c for c in cards if int(c) % 2 == 0], [c for c in cards if int(c) % 2]]
    answer += [[]] * (bins - 2)
    visual = answered({"kind": "categorizer", "cards": cards, "bins": names}, {"bins": answer})
    assert visuals.problems(visual) == []
    seen = Counter[bool | None]()
    # Each card in a box, or in none (-1).
    for where in itertools.product(range(-1, bins), repeat=len(cards)):
        state = {
            "bins": [[c for c, w in zip(cards, where, strict=True) if w == b] for b in range(bins)]
        }
        scored = CATEGORIZER.score(visual, state)
        if -1 in where:
            assert scored.right is None and "has not put" in scored.placed
        else:
            assert scored.right == all(
                Counter(state["bins"][b]) == Counter(answer[b]) for b in range(bins)
            )
        seen[scored.right] += 1
    assert seen[True] == 1
    assert seen[None] == (bins + 1) ** len(cards) - bins ** len(cards)


@pytest.mark.parametrize("count", [2, 3, 4])
def test_every_bottom_row_against_every_answer(count: int) -> None:
    left = [f"{n}/{count}" for n in range(1, count + 1)]
    right = [f"{n}:{count}" for n in range(1, count + 1)]
    shown = right[::-1]
    for answer in itertools.permutations(right):
        visual = answered(
            {"kind": "matcher", "left": left, "right": shown}, {"right": list(answer)}
        )
        if visuals.problems(visual):
            assert list(answer) == shown
            continue
        for order in itertools.permutations(right):
            assert MATCHER.score(visual, {"right": list(order)}).right is (order == answer)


def test_with_order_matters_both_rows_must_be_the_answer() -> None:
    left, right = ["a", "b", "c"], ["1", "2", "3"]
    visual = answered(
        {"kind": "matcher", "left": left[::-1], "right": right[::-1], "orderMatters": True},
        {"left": left, "right": right},
    )
    assert visuals.problems(visual) == []
    found = Counter[bool | None]()
    for upper in itertools.permutations(left):
        for lower in itertools.permutations(right):
            scored = MATCHER.score(visual, {"left": list(upper), "right": list(lower)})
            found[scored.right] += 1
            assert scored.right is (list(upper) == left and list(lower) == right)
    assert found == Counter({False: 35, True: 1})


def test_equal_cards_on_top_may_swap_their_partners() -> None:
    # Perseus compares the columns place by place; here the pairs are what is matched.
    visual = answered(
        {"kind": "matcher", "left": ["1/2", "1/2", "1"], "right": ["2/2", "2/4", "0,5"]},
        {"right": ["2/4", "0,5", "2/2"]},
    )
    assert MATCHER.score(visual, {"right": ["0,5", "2/4", "2/2"]}).right is True
    assert MATCHER.score(visual, {"right": ["2/4", "2/2", "0,5"]}).right is False


@pytest.mark.parametrize("length", [1, 2, 3, 4])
def test_every_row_built_from_the_bank_against_the_answer(length: int) -> None:
    bank = ["a", "b", "c"]
    answer = ["c", "a", "c"]
    visual = answered({"kind": "orderer", "cards": bank}, {"cards": answer})
    for row in itertools.product(bank, repeat=length):
        assert ORDERER.score(visual, {"cards": list(row)}).right is (list(row) == answer)


@pytest.mark.parametrize(
    ("family", "visual", "state"),
    [
        (SORTER, answered(LINE, {"cards": ["1/4", "1/2", "3/4"]}), {"cards": ["1/4", "1/2"]}),
        (
            SORTER,
            answered(LINE, {"cards": ["1/4", "1/2", "3/4"]}),
            {"cards": ["1/4", "1/2", "1/2"]},
        ),
        (
            SORTER,
            answered(LINE, {"cards": ["1/4", "1/2", "3/4"]}),
            {"cards": ["1/4", "1/2", "ignora"]},
        ),
        (ORDERER, answered(BANK, {"cards": ["4", "×", "3", "=", "12"]}), {"cards": ["4", "÷"]}),
        (ORDERER, answered(BANK, {"cards": ["4", "×", "3", "=", "12"]}), {"cards": ["4"] * 7}),
        (CATEGORIZER, answered(BOXES, {"bins": [["14", "20"], ["7"]]}), {"bins": [["14"]]}),
        (
            CATEGORIZER,
            answered(BOXES, {"bins": [["14", "20"], ["7"]]}),
            {"bins": [["14", "14"], []]},
        ),
        (CATEGORIZER, answered(BOXES, {"bins": [["14", "20"], ["7"]]}), {"bins": [["15"], []]}),
        (MATCHER, answered(PAIRS, {"right": ["0,5", "0,25"]}), {"right": ["0,5"]}),
        (MATCHER, answered(PAIRS, {"right": ["0,5", "0,25"]}), {"right": ["0,5", "0,5"]}),
        (
            MATCHER,
            answered(PAIRS, {"right": ["0,5", "0,25"]}),
            {"right": ["0,5", "0,25"], "left": ["1/4", "1/2"]},
        ),
    ],
)
def test_a_state_the_drawing_cannot_hold_is_refused(
    family: board_answers.Family, visual: Visual, state: dict[str, Any]
) -> None:
    with pytest.raises(Refused) as refused:
        family.score(visual, state)
    assert refused.value.reason == "malformed"


def test_what_the_model_is_told_is_what_the_student_did_never_the_answer() -> None:
    visual = answered(LINE, {"cards": ["1/4", "1/2", "3/4"]})
    wrong = SORTER.score(visual, {"cards": ["1/2", "1/4", "3/4"]})
    assert wrong.right is False
    assert wrong.placed == "put the cards in this order: 1/2, 1/4, 3/4"
    assert "1/4, 1/2, 3/4" not in board_answers.told(wrong, submitted=True)
    boxes = CATEGORIZER.score(
        answered(BOXES, {"bins": [["14", "20"], ["7"]]}), {"bins": [["14", "7"], []]}
    )
    assert boxes.placed == "sorted pares: 14, 7; impares: nothing, and has not put 20 in a box"
    pairs = MATCHER.score(answered(PAIRS, {"right": ["0,5", "0,25"]}), {"right": ["0,25", "0,5"]})
    assert pairs.placed == "matched 1/2 with 0,25; 1/4 with 0,5"
    assert (
        ORDERER.score(answered(BANK, {"cards": ["4", "×", "3"]}), {"cards": ["3"]}).placed
        == "built the row 3"
    )


@pytest.mark.parametrize(
    "visual",
    [
        answered(LINE, {"cards": ["1/4", "1/2", "3/4"]}),
        answered(BANK, {"cards": ["4", "×", "3", "=", "12"]}),
        answered(BOXES, {"bins": [["14", "20"], ["7"]]}),
        answered(PAIRS, {"right": ["0,5", "0,25"]}),
    ],
)
def test_the_answer_never_reaches_the_screen(visual: Visual) -> None:
    name = board_answers.named((visual["kind"], "arrange"))
    shown = board_answers.public(visual, frozenset({name}))
    assert "answer" not in shown and shown["respond"] == ARRANGE
    # A screen that cannot take the answer draws the cards to answer by voice.
    assert "respond" not in board_answers.public(visual, frozenset())


# --- Which screens get them ------------------------------------------------------


def test_only_the_boards_tool_offers_cards_to_arrange() -> None:
    plain, progressive = visuals.tool_schema(), visuals.tool_schema(progressive=True)
    for kind, fields in arrange.FIELDS.items():
        assert kind not in plain["parameters"]["properties"]["kind"]["enum"]
        assert not set(fields) & set(plain["parameters"]["properties"])
        assert kind in progressive["parameters"]["properties"]["kind"]["enum"]
        assert set(fields) <= set(progressive["parameters"]["properties"])


@pytest.mark.parametrize("kind", sorted(arrange.KINDS))
@pytest.mark.parametrize("takes", [False, True])
async def test_cards_go_only_to_a_board_that_takes_them_and_pass_the_output_gate(
    kind: str, takes: bool
) -> None:
    visual = json.loads((contracts_dir() / "visuals" / "examples" / f"{kind}.json").read_text())
    before, after = (str(uuid4()) for _ in range(2))

    def acknowledge(revision: str, applied: bool) -> str:
        view = {"revision": revision, "scene": None, "point": None}
        named = [f"{kind}.arrange"] if takes else ["number_line.point"]
        return json.dumps({"view": view, "answers": named, "applied": applied})

    exchange = AsyncMock(side_effect=[acknowledge(before, False), acknowledge(after, True)])
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=exchange)
    assert await hear(tutor, Session(), "Otro ejemplo.")
    told = await tool(tutor, "show")(visual)
    if takes:
        assert told == SHOWN
        assert exchange.await_args.args[0] == {"expect": before, "replace": visual}
        assert visuals.text_of(visual) in gates.spoken_texts
    else:
        assert "written exercise" in told
        assert exchange.await_count == 1
