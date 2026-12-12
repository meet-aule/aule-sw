"""The number line's scoring rules against Khan Academy's Perseus.

The first tests are perseus-score's own cases for ``scoreNumberLine``, ported;
the rest are properties over every small line and over seeded random ones, so
a failure names its seed and repeats exactly.
"""

import itertools
import random
from fractions import Fraction

import pytest

from aule_agent.number_line_rules import (
    OPEN,
    RELATIONS,
    REVERSED,
    START_REL,
    TOGGLED,
    Line,
    Rel,
    Rubric,
    State,
    exact,
    reachable,
    said,
    same,
    score,
    told,
)

F = Fraction
INEQUALITIES = ("lt", "le", "ge", "gt")


# --- Perseus's own cases (packages/perseus-score/src/widgets/number-line) ---


def perseus(division_range: tuple[int, int], initial: Fraction) -> Rubric:
    # correctRel eq, correctX -1.5, range [-1.5, 1.5], isTickCtrl, not an inequality.
    return Rubric(F(-3, 2), "eq", State(initial, "eq", 10), division_range)


def test_divisions_outside_the_allowed_range_are_no_answer():
    assert score(perseus((-1, 1), F(0)), State(F(10), "eq", 10)) is None


def test_the_line_as_it_started_is_no_answer():
    assert score(perseus((-10, 10), F(0)), State(F(0), "eq", 10)) is None


def test_the_right_number_is_right_and_another_is_wrong():
    assert score(perseus((-10, 10), F(-1)), State(F(-3, 2), "eq", 10)) is True
    assert score(perseus((-10, 10), F(-1)), State(F(3, 2), "eq", 10)) is False


# --- Inequalities ---


def test_an_inequality_is_right_only_with_its_number_its_dot_and_its_side():
    start = State(F(0), START_REL, 4)
    rubric = Rubric(F(3), "gt", start)
    for rel in INEQUALITIES:
        assert score(rubric, State(F(3), rel, 4)) is (rel == "gt")
    assert score(rubric, State(F(2), "gt", 4)) is False


def test_an_untouched_inequality_is_no_answer_and_a_touched_one_is_scored():
    rubric = Rubric(F(3), "lt", State(F(0), START_REL, 10))
    assert score(rubric, State(F(0), "ge", 10)) is None
    # Only the dot or only the side changed is an answer, and here a wrong one.
    assert score(rubric, State(F(0), "gt", 10)) is False
    assert score(rubric, State(F(0), "le", 10)) is False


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


def test_the_right_place_is_right_whatever_divisions_reach_it():
    # Three quarters on a line from 0 to 1, stopping on ticks only.
    line = Line(F(0), F(1), 1, snap=1)
    rubric = Rubric(F(3, 4), "eq", State(F(0), "eq", 1), (1, 12))
    assert reachable(rubric, line) == [4, 8, 12]
    for divisions in (4, 8, 12):
        assert score(rubric, State(F(3, 4), "eq", divisions)) is True
    # Halves between ticks make two quarters reach it too.
    assert reachable(rubric, Line(F(0), F(1), 1, snap=2)) == [2, 4, 6, 8, 10, 12]
    assert score(rubric, State(F(3, 4), "eq", 13)) is None


def test_without_the_tick_controller_only_the_lines_own_divisions_count():
    rubric = Rubric(F(1, 3), "eq", State(F(0), "eq", 6))
    assert reachable(rubric, Line(F(0), F(1), 6, snap=1)) == [6]
    assert reachable(rubric, Line(F(0), F(1), 4, snap=2)) == []


# --- Where the point stops ---


def test_every_stop_of_every_small_line_is_found_and_nothing_between():
    for start, length, divisions, snap in itertools.product(
        (F(-2), F(0), F(1, 2)), (F(1), F(3), F(10)), range(1, 9), range(1, 5)
    ):
        line = Line(start, start + length, divisions, snap)
        assert line.value(0) == line.start and line.value(line.places - 1) == line.end
        for place in range(line.places):
            assert line.place(line.value(place)) == place
            assert line.snapped(line.value(place)) == line.value(place)
            assert line.tick(place) == (place % snap == 0)
            if place:
                between = (line.value(place - 1) + line.value(place)) / 2
                assert line.place(between) is None
                # Halfway rounds up, as JavaScript's Math.round does in Perseus.
                assert line.snapped(between) == line.value(place)


def test_a_dragged_point_lands_on_the_nearest_stop_on_the_line():
    rng = random.Random("snapped")
    for case in range(2000):
        start = F(rng.randint(-50, 50), rng.choice((1, 2, 4, 10)))
        end = start + F(rng.randint(1, 40), rng.choice((1, 2, 3)))
        line = Line(start, end, rng.randint(1, 20), rng.randint(1, 12))
        # From a tenth of the line before its start to as far again past its end.
        dragged = start + (end - start) * F(rng.randint(-100, 2000), 1000)
        landed = line.snapped(dragged)
        assert line.place(landed) is not None, (case, line, dragged)
        assert line.start <= landed <= line.end
        if line.start <= dragged <= line.end:
            assert abs(landed - dragged) <= line.unit / 2, (case, line, dragged)
        assert line.snapped(landed) == landed


def test_numbers_written_as_decimals_and_thirds_meet_their_stops():
    # 0.1 is read as one tenth, so a line in tenths has 0.3 on it exactly.
    tenths = Line(exact(0), exact(1), 10, snap=1)
    assert tenths.place(exact(0.3)) == 3 and tenths.place(exact(0.7)) == 7
    # A third has no finite decimal: the float the tutor writes is within the tolerance.
    thirds = Line(exact(0), exact(1), 3, snap=1)
    assert thirds.place(exact(1 / 3)) == 1 and thirds.place(exact(2 / 3)) == 2
    assert thirds.place(exact(0.33)) is None
    assert same(exact(2 / 3), F(2, 3)) and not same(exact(0.6667), F(2, 3))


def test_a_seeded_line_scores_as_perseus_would():
    rng = random.Random("score")
    for case in range(3000):
        low = rng.randint(1, 6)
        division_range = (low, rng.randint(low, 12)) if rng.random() < 0.7 else None
        line = Line(
            F(rng.randint(-5, 5)), F(rng.randint(6, 12)), rng.randint(1, 12), rng.randint(1, 4)
        )
        answer = line.value(rng.randrange(line.places))
        rel: Rel = rng.choice(RELATIONS)
        start = State(line.value(rng.randrange(line.places)), rng.choice(("eq", START_REL)), 2)
        rubric = Rubric(answer, rel, start, division_range)
        state = State(
            line.value(rng.randrange(line.places)), rng.choice(RELATIONS), rng.randint(1, 14)
        )
        found = score(rubric, state)
        inside = division_range is None or division_range[0] <= state.divisions <= division_range[1]
        if not inside:
            assert found is None, case
        elif state.value == answer and state.rel == rel:
            assert found is True, case
        elif state.value == start.value and state.rel == start.rel:
            assert found is None, case
        else:
            assert found is False, case


# --- What the model is told ---


@pytest.mark.parametrize(
    ("value", "words"),
    [(F(3), "3"), (F(-2), "-2"), (F(3, 4), "0.75"), (F(1, 8), "0.125"), (F(2, 3), "2/3")],
)
def test_a_number_is_said_short(value, words):
    assert said(value) == words


def test_the_model_reads_what_the_student_did_and_not_the_answer():
    state = State(F(3, 4), "gt", 4)
    assert told(state, inequality=True, chose_divisions=True) == (
        "divided the line into 4 equal parts and drew x > 0.75: an open dot at 0.75 "
        "with the arrow to the right"
    )
    assert told(State(F(2, 3), "le", 3), inequality=True, chose_divisions=False) == (
        "drew x ≤ 2/3: a filled dot at 2/3 with the arrow to the left"
    )
    assert told(State(F(1), "eq", 2), inequality=False, chose_divisions=False) == (
        "placed the point at 1"
    )
