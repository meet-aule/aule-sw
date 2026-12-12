"""Answers on a number line, scored against Khan Academy's Perseus.

The first tests are perseus-score's own cases for ``scoreNumberLine``, ported;
the rest check the point and the inequality families, with and without the
tick controller, by hand and over seeded random lines, so a failure names its
seed and repeats exactly. Every drawing here is invented.
"""

import json
import random
from fractions import Fraction
from typing import Any

import pytest

from aule_agent import board_answers, visuals
from aule_agent.board_answers import Refused
from aule_agent.board_answers.number_line import (
    INEQUALITY,
    OPEN,
    POINT,
    RELATIONS,
    REVERSED,
    START_REL,
    TOGGLED,
    Placed,
    Rel,
    exact,
    grid,
    reachable,
    verdict,
)
from aule_agent.events import contracts_dir

F = Fraction
INEQUALITIES: tuple[Rel, ...] = ("lt", "le", "ge", "gt")


# --- Perseus's own cases (packages/perseus-score/src/widgets/number-line) ---


def perseus(placed: Placed, division_range: tuple[int, int], initial: Fraction) -> bool | None:
    # correctRel eq, correctX -1.5, range [-1.5, 1.5], isTickCtrl, not an inequality.
    start = Placed(initial, "eq", 10)
    return verdict(placed, value=F(-3, 2), rel="eq", start=start, division_range=division_range)


def test_perseus_parts_outside_the_allowed_range_are_no_answer():
    assert perseus(Placed(F(10), "eq", 10), (-1, 1), F(0)) is None


def test_perseus_the_line_as_it_started_is_no_answer():
    assert perseus(Placed(F(0), "eq", 10), (-10, 10), F(0)) is None


def test_perseus_the_right_number_is_right_and_another_is_wrong():
    assert perseus(Placed(F(-3, 2), "eq", 10), (-10, 10), F(-1)) is True
    assert perseus(Placed(F(3, 2), "eq", 10), (-10, 10), F(-1)) is False


# --- Inequalities ---


def drawing(**respond: Any) -> dict[str, Any]:
    answer = respond.pop("answer")
    return {
        "kind": "number_line",
        "from": respond.pop("start", 0),
        "to": respond.pop("end", 4),
        "step": respond.pop("step", 1),
        "respond": respond,
        "answer": answer,
    }


def test_an_inequality_is_right_only_with_its_number_its_dot_and_its_side():
    visual = drawing(mode="inequality", answer={"value": 3, "rel": "gt"})
    assert visuals.problems(visual) == []
    for rel in INEQUALITIES:
        scored = INEQUALITY.score(visual, {"value": 3, "rel": rel})
        assert scored.right is (rel == "gt"), rel
        assert scored.reported is None
    assert INEQUALITY.score(visual, {"value": 2.5, "rel": "gt"}).right is False
    assert INEQUALITY.score(visual, {"value": 3, "rel": "gt"}).placed == (
        "drew x > 3: an open dot at 3 with the arrow to the right"
    )


def test_an_untouched_inequality_is_no_answer_and_a_touched_one_is_scored():
    visual = drawing(mode="inequality", initialX=0, answer={"value": 3, "rel": "lt"})
    assert visuals.problems(visual) == []
    untouched = INEQUALITY.score(visual, {"value": 0, "rel": START_REL})
    assert untouched.right is None and untouched.placed.endswith(", where it started")
    # Only the dot, or only the side, changed is an answer, and here a wrong one.
    assert INEQUALITY.score(visual, {"value": 0, "rel": "gt"}).right is False
    assert INEQUALITY.score(visual, {"value": 0, "rel": "le"}).right is False


def test_the_two_buttons_reach_every_inequality_and_undo_themselves():
    for rel in RELATIONS:
        assert REVERSED[REVERSED[rel]] == rel and TOGGLED[TOGGLED[rel]] == rel
        assert REVERSED[TOGGLED[rel]] == TOGGLED[REVERSED[rel]]
    assert REVERSED["eq"] == TOGGLED["eq"] == "eq"
    reached = {START_REL, REVERSED[START_REL], TOGGLED[START_REL], REVERSED[TOGGLED[START_REL]]}
    assert reached == set(INEQUALITIES)
    for rel in INEQUALITIES:
        # One button opens or fills the dot and keeps the side; the other turns the side.
        assert (rel in OPEN) != (TOGGLED[rel] in OPEN)
        assert (rel in ("lt", "le")) == (TOGGLED[rel] in ("lt", "le"))
        assert (rel in OPEN) == (REVERSED[rel] in OPEN)
        assert (rel in ("lt", "le")) != (REVERSED[rel] in ("lt", "le"))


# --- The tick controller ---


def test_the_right_place_is_right_whatever_parts_reach_it():
    # Three quarters on a line from 0 to 1, which stops on ticks only.
    visual = drawing(
        mode="point", end=1, divisionRange=[1, 12], snapDivisions=1, answer={"value": 0.75}
    )
    assert visuals.problems(visual) == []
    assert reachable(visual) == [4, 8, 12]
    for parts in (4, 8, 12):
        scored = POINT.score(visual, {"value": 0.75, "divisions": parts})
        assert scored.right is True
        assert (
            scored.placed == f"cut the line into {parts} equal parts and placed the point at 0.75"
        )
    # Halves between ticks make two parts reach it too.
    assert reachable({**visual, "respond": {**visual["respond"], "snapDivisions": 2}})[:2] == [2, 4]
    assert POINT.score(visual, {"value": 0.5, "divisions": 4}).right is False
    # As Perseus: parts outside the range are no answer, wherever the point is.
    assert POINT.score(visual, {"value": 0.75, "divisions": 16}).right is None


@pytest.mark.parametrize(
    "state",
    [
        {"value": 0.75},  # the parts it was cut into are missing
        {"value": 0.7, "divisions": 4},  # not a place of four parts
        {"value": 1 / 3, "divisions": 4},
    ],
)
def test_a_state_the_line_cannot_hold_is_refused(state):
    visual = drawing(mode="point", end=1, divisionRange=[1, 12], answer={"value": 0.75})
    with pytest.raises(Refused):
        POINT.score(visual, state)


def test_parts_on_a_line_without_the_tick_controller_are_refused():
    with pytest.raises(Refused):
        POINT.score(drawing(mode="point", answer={"value": 2}), {"value": 2, "divisions": 4})


def test_thirds_are_found_within_perseus_tolerance():
    visual = drawing(
        mode="point", end=1, divisionRange=[1, 9], snapDivisions=1, answer={"value": 2 / 3}
    )
    assert reachable(visual) == [3, 6, 9]
    assert POINT.score(visual, {"value": 0.6666666667, "divisions": 3}).right is True
    assert POINT.score(visual, {"value": 2 / 3, "divisions": 6}).placed.endswith("at 2/3")


# --- What a drawing to answer on may ask ---


# From 0 to 1 in four parts, which the student may cut into 2 to 8.
BASE = {"mode": "point", "end": 1, "step": 0.25, "divisionRange": [2, 8], "answer": {"value": 0.75}}


@pytest.mark.parametrize(
    ("change", "field"),
    [
        ({"divisionRange": [8, 2]}, "respond.divisionRange"),
        ({"step": 0.3}, "step"),  # no whole number of parts
        ({"step": 0.1}, "step"),  # ten parts, outside 2 to 8
        ({"divisionRange": [2, 6], "step": 0.125}, "step"),
        # Halves and thirds, stopping on ticks only, never reach three quarters.
        ({"divisionRange": [2, 3], "step": 0.5, "snapDivisions": 1}, "answer.value"),
        ({"divisionRange": None, "step": 0.5, "snapDivisions": 1}, "answer.value"),
        ({"initialX": 0.3}, "respond.initialX"),
        ({"initialX": 0.75}, "respond.initialX"),
    ],
)
def test_a_line_that_cannot_be_answered_as_it_says_is_refused_by_its_field(change, field):
    respond = {**BASE, **change}
    if respond["divisionRange"] is None:
        del respond["divisionRange"]
    found = visuals.problems(drawing(**respond))
    assert found and found[0].startswith(field), found


def test_an_inequality_answered_on_the_line_is_not_also_drawn_on_it():
    visual = drawing(mode="inequality", answer={"value": 3, "rel": "gt"})
    found = visuals.problems({**visual, "inequality": {"value": 3, "rel": "gt"}})
    assert found and found[0].startswith("inequality")
    started = drawing(mode="inequality", initialX=3, answer={"value": 3, "rel": "ge"})
    assert visuals.problems(started)[0].startswith("respond.initialX")
    # Starting there with the other relation is a question still to answer.
    assert visuals.problems({**started, "answer": {"value": 3, "rel": "gt"}}) == []


def test_the_contract_example_is_answered_as_it_says():
    example = json.loads(
        (contracts_dir() / "board" / "answers" / "number_line.inequality.json").read_text()
    )
    visual = example["visual"]
    assert visuals.problems(visual) == []
    first, second = (INEQUALITY.score(visual, r["state"]) for r in example["responses"])
    assert first.right is True and second.right is False
    screen = board_answers.public(visual, frozenset({"number_line.inequality"}))
    assert "answer" not in screen and screen["respond"] == visual["respond"]
    assert "respond" not in board_answers.public(visual, frozenset({"number_line.point"}))


# --- Seeded lines ---


def test_a_seeded_line_scores_as_perseus_would():
    rng = random.Random("number-line-answers")
    for case in range(1500):
        start = rng.randint(-5, 5)
        end = start + rng.randint(1, 6)
        low = rng.randint(1, 6)
        high = rng.randint(low, 20)
        first = rng.randint(low, high)
        snap = rng.randint(1, 4)
        inequality = rng.random() < 0.5
        mode = "inequality" if inequality else "point"
        # The answer is a place of some parts in the range, written as a float.
        chosen = rng.randint(low, high)
        k = rng.randint(0, chosen * snap)
        answer_value = start + F(k * (end - start), chosen * snap)
        rel: Rel = rng.choice(INEQUALITIES) if inequality else "eq"
        answer: dict[str, Any] = {"value": float(answer_value)}
        if inequality:
            answer["rel"] = rel
        respond: dict[str, Any] = {
            "mode": mode,
            "divisionRange": [low, high],
            "snapDivisions": snap,
        }
        visual = {
            "kind": "number_line",
            "from": start,
            "to": end,
            "step": (end - start) / first,
            "respond": respond,
            "answer": answer,
        }
        if exact(visual["step"]) * first != end - start:
            continue  # a step no float writes exactly, such as a seventh
        assert visuals.problems(visual) == [], (case, visual)
        family = INEQUALITY if inequality else POINT
        parts = rng.randint(1, 20)
        place = rng.randint(0, parts * snap)
        value = start + F(place * (end - start), parts * snap)
        state: dict[str, Any] = {"value": float(value), "divisions": parts}
        state_rel: Rel = rng.choice(INEQUALITIES) if inequality else "eq"
        if inequality:
            state["rel"] = state_rel
        scored = family.score(visual, state)
        if not low <= parts <= high:
            assert scored.right is None, case
        else:
            assert scored.right is (value == answer_value and state_rel == rel), (case, state)
        assert grid(visual, parts).place(value) == place


def test_the_model_is_told_what_the_student_did_and_never_the_answer():
    visual = drawing(
        mode="inequality", end=2, divisionRange=[1, 8], answer={"value": 1.5, "rel": "le"}
    )
    scored = INEQUALITY.score(visual, {"value": 0.75, "rel": "gt", "divisions": 4})
    assert scored.right is False
    assert scored.placed == (
        "cut the line into 4 equal parts and drew x > 0.75: an open dot at 0.75 "
        "with the arrow to the right"
    )
    assert "1.5" not in scored.placed
    filled = INEQUALITY.score(visual, {"value": 0.5, "rel": "le", "divisions": 8})
    assert filled.placed.endswith("drew x ≤ 0.5: a filled dot at 0.5 with the arrow to the left")


def test_a_line_labelled_in_fractions_is_read_back_in_fractions():
    # The tutor says the number as the student sees it on the line: 3/4 on a
    # line labelled in fractions, 0.75 on one labelled in decimals.
    for style, words in (("improper", "3/4"), ("non-reduced", "3/4"), ("decimal", "0.75")):
        visual = {
            **drawing(mode="point", end=1, step=0.25, answer={"value": 0.75}),
            "labelStyle": style,
        }
        assert POINT.score(visual, {"value": 0.75}).placed == f"placed the point at {words}"
    mixed = {
        **drawing(mode="point", end=2, step=0.25, answer={"value": 1.25}),
        "labelStyle": "mixed",
    }
    assert POINT.score(mixed, {"value": 1.25}).placed == "placed the point at 1 1/4"
