"""Graphs drawn on a coordinate plane, scored as Perseus's interactive graph scores them.

The cases marked «Perseus» are the sub-scorer tests of perseus-score
(``score-<graph>.test.ts``), written again here; the rest are what exact
arithmetic adds and where this is stricter. Seeded cases repeat exactly.
"""

import json
import random

import pytest

from aule_agent import board_answers, visuals
from aule_agent.board_answers import Refused
from aule_agent.board_answers import coordinate_plane as plane
from aule_agent.events import contracts_dir

EXAMPLES = sorted((contracts_dir() / "board" / "answers").glob("coordinate_plane.*.json"))
# Fine enough for Perseus's own cases (2.05), wide enough for every one.
FINE = {"range": [[-10, 10], [-10, 10]], "snapStep": [0.05, 0.05]}


def drawn(mode, answer, plane_=None, **respond):
    answer = answer if isinstance(answer, dict) else {"coords": answer}
    return {
        "kind": "coordinate_plane",
        "plane": plane_ or FINE,
        "figures": [],
        "respond": {"mode": mode, **respond},
        "answer": answer,
    }


def verdict(visual, state):
    state = state if isinstance(state, dict) else {"coords": state}
    return board_answers.FAMILIES[("coordinate_plane", visual["respond"]["mode"])].score(
        visual, state
    )


@pytest.mark.parametrize("path", EXAMPLES, ids=lambda path: path.stem)
def test_every_example_is_drawable_and_its_first_response_right(path):
    example = json.loads(path.read_text(encoding="utf-8"))
    assert visuals.problems(example["visual"]) == []
    first, *others = example["responses"]
    assert verdict(example["visual"], first["state"]).right is True
    for response in others:
        assert verdict(example["visual"], response["state"]).right is not True


def test_every_graph_of_perseus_has_a_family_and_an_example():
    assert {path.stem.split(".")[1] for path in EXAMPLES} == set(plane.MODES)
    for mode in plane.MODES:
        assert ("coordinate_plane", mode) in board_answers.FAMILIES


CASES = [
    # point: Perseus sorts both lists, so the order does not matter.
    ("point", {"count": 2}, [[1, 2], [3, 4]], [[3, 4], [1, 2]], True),
    ("point", {"count": 2}, [[1, 2], [3, 4]], [[1, 2], [3, 5]], False),
    # segment: each segment's ends and the segments themselves in any order.
    (
        "segment",
        {"count": 2},
        [[0, 0], [1, 1], [2, 2], [3, 0]],
        [[3, 0], [2, 2], [1, 1], [0, 0]],
        True,
    ),
    ("segment", {}, [[0, 0], [1, 1]], [[0, 0], [1, 2]], False),
    # linear: both of the guess's points on the right line.
    ("linear", {}, [[0, 1], [2, 3]], [[-3, -2], [5, 6]], True),
    ("linear", {}, [[0, 1], [2, 3]], [[0, 1], [2, 4]], False),
    # linear_system: the two lines in either order.
    (
        "linear_system",
        {},
        [[0, 0], [1, 1], [0, 2], [2, 0]],
        [[3, -1], [-1, 3], [-2, -2], [4, 4]],
        True,
    ),
    (
        "linear_system",
        {},
        [[0, 0], [1, 1], [0, 2], [2, 0]],
        [[0, 0], [1, 1], [0, 2], [2, 1]],
        False,
    ),
    # ray: the same start, a point further along.
    ("ray", {}, [[1, 1], [3, 3]], [[1, 1], [5, 5]], True),
    ("ray", {}, [[1, 1], [3, 3]], [[2, 2], [5, 5]], False),
    # vector: exact by default; congruent compares ⟨dx, dy⟩ (Perseus).
    ("vector", {}, [[0, 0], [3, 4]], [[0, 0], [3, 4]], True),
    ("vector", {}, [[0, 0], [3, 4]], [[1, 1], [4, 5]], False),
    ("vector", {"match": "congruent"}, [[0, 0], [3, 4]], [[1, 1], [4, 5]], True),
    ("vector", {"match": "congruent"}, [[0, 0], [3, 4]], [[3, 4], [0, 0]], False),
    # circle: the centre, and the radius through any point of it.
    ("circle", {}, [[0, 0], [5, 0]], [[0, 0], [3, 4]], True),
    ("circle", {}, [[0, 0], [5, 0]], [[0, 0], [4, 4]], False),
    ("circle", {}, [[0, 0], [5, 0]], [[1, 0], [6, 0]], False),
    # polygon (Perseus): similar, congruent, approx, exact.
    ("polygon", {"match": "similar"}, [[0, 0], [2, 0], [0, 2]], [[0, 0], [4, 0], [0, 4]], True),
    ("polygon", {"match": "similar"}, [[0, 0], [2, 0], [0, 2]], [[0, 0], [2, 0], [0, 1]], False),
    ("polygon", {"match": "congruent"}, [[0, 0], [2, 0], [0, 2]], [[0, 0], [2, 0], [0, 2]], True),
    ("polygon", {"match": "congruent"}, [[0, 0], [2, 0], [0, 2]], [[0, 0], [4, 0], [0, 4]], False),
    (
        "polygon",
        {"match": "approx"},
        [[0, 0], [2, 0], [0, 2]],
        [[0, 0], [2.05, 0], [0, 2.05]],
        True,
    ),
    ("polygon", {"match": "approx"}, [[0, 0], [2, 0], [0, 2]], [[0, 0], [2.2, 0], [0, 2.2]], False),
    (
        "polygon",
        {"count": 4},
        [[0, 0], [1, 0], [1, 1], [0, 1]],
        [[1, 0], [0, 0], [0, 1], [1, 1]],
        True,
    ),
    (
        "polygon",
        {"count": 4},
        [[0, 0], [1, 0], [1, 1], [0, 1]],
        [[0, 0], [2, 0], [2, 2], [0, 2]],
        False,
    ),
    # polygon: a congruent copy turned, moved and mirrored, its corners from any one.
    (
        "polygon",
        {"count": 4, "match": "congruent"},
        [[0, 0], [4, 0], [4, 2], [1, 3]],
        [[2, 2], [3, 5], [5, 5], [5, 1]],
        True,
    ),
    (
        "polygon",
        {"count": 4, "match": "congruent"},
        [[0, 0], [4, 0], [4, 2], [0, 2]],
        [[0, 0], [4, 0], [3, 2], [0, 2]],
        False,
    ),
    (
        "polygon",
        {"count": 4, "match": "similar"},
        [[0, 0], [1, 0], [1, 1], [0, 1]],
        [[0, 0], [2, 0], [2, 1], [0, 1]],
        False,
    ),
    # angle (Perseus): congruent compares measures; exact the vertex and the sides.
    ("angle", {"match": "congruent"}, [[1, 0], [0, 0], [0, 1]], [[2, 0], [0, 0], [0, 2]], True),
    ("angle", {"match": "congruent"}, [[1, 0], [0, 0], [0, 1]], [[1, 0], [0, 0], [1, 1]], False),
    ("angle", {}, [[1, 0], [0, 0], [0, 1]], [[2, 0], [0, 0], [0, 2]], True),
    ("angle", {}, [[1, 0], [0, 0], [0, 1]], [[2, 0], [1, 0], [1, 2]], False),
    ("angle", {}, [[1, 0], [0, 0], [0, 1]], [[1, 0], [0, 0], [1, 2]], False),
    # angle: the same angle with its sides given the other way round.
    ("angle", {}, [[1, 0], [0, 0], [0, 1]], [[0, 3], [0, 0], [3, 0]], True),
    # quadratic: any three points of the same parabola.
    ("quadratic", {}, [[-1, -2], [0, -3], [1, -2]], [[-2, 1], [0, -3], [3, 6]], True),
    ("quadratic", {}, [[-1, -2], [0, -3], [1, -2]], [[-2, 1], [0, -3], [3, 5]], False),
    # sinusoid (Perseus): the same curve a whole period on; another amplitude is another.
    ("sinusoid", {}, [[0, 0], [1, 1]], [[4, 0], [5, 1]], True),
    ("sinusoid", {}, [[0, 0], [1, 1]], [[0, 0], [1, 2]], False),
    # sinusoid: half a period on and upside down, or drawn leftwards, is the same.
    ("sinusoid", {}, [[0, 0], [1, 1]], [[2, 0], [3, -1]], True),
    ("sinusoid", {}, [[0, 0], [1, 1]], [[0, 0], [-1, -1]], True),
    ("sinusoid", {}, [[0, 0], [1, 1]], [[1, 0], [2, 1]], False),
    # tangent: a period is four of its quarter steps.
    ("tangent", {}, [[0, 0], [1, 1]], [[4, 0], [5, 1]], True),
    ("tangent", {}, [[0, 0], [1, 1]], [[0, 0], [-1, -1]], True),
    ("tangent", {}, [[0, 0], [1, 1]], [[2, 0], [3, 1]], False),
    # absolute value: the vertex and the slope either side.
    ("absolute_value", {}, [[3, 1], [5, 3]], [[3, 1], [1, 3]], True),
    ("absolute_value", {}, [[3, 1], [5, 3]], [[3, 1], [4, 3]], False),
    ("absolute_value", {}, [[3, 1], [5, 3]], [[4, 1], [6, 3]], False),
]


@pytest.mark.parametrize(("mode", "respond", "answer", "guess", "right"), CASES)
def test_perseus_verdicts_exactly(mode, respond, answer, guess, right):
    assert verdict(drawn(mode, answer, **respond), guess).right is right


@pytest.mark.parametrize(
    ("mode", "answer", "guess", "right"),
    [
        # Perseus: f(x) = 2·eˣ + 3 against itself, and against another curve.
        ("exponential", ([[0, 5], [1, 11]], 3), ([[0, 5], [1, 11]], 3), True),
        ("exponential", ([[0, 5], [1, 11]], 3), ([[0, 4], [1, 1]], 0), False),
        # y = 2·2ˣ + 3 through other points of it, and with another asymptote.
        ("exponential", ([[0, 5], [1, 7]], 3), ([[2, 11], [3, 19]], 3), True),
        ("exponential", ([[0, 5], [1, 7]], 3), ([[-1, 4], [3, 19]], 3), True),
        ("exponential", ([[0, 5], [1, 7]], 3), ([[2, 11], [3, 18]], 3), False),
        ("exponential", ([[0, 5], [1, 7]], 3), ([[0, 5], [1, 7]], 2), False),
        # A halving one, its points at half steps: (1/2)^(1/2) has no fraction.
        ("exponential", ([[0, 8], [1, 4]], 0), ([[3, 1], [-1, 16]], 0), True),
        ("exponential", ([[0, 8], [2, 2]], 0), ([[1, 4], [3, 1]], 0), True),
        # A logarithm is the same with x and y swapped: y = log₂ x.
        ("logarithm", ([[1, 0], [2, 1]], 0), ([[4, 2], [8, 3]], 0), True),
        ("logarithm", ([[1, 0], [2, 1]], 0), ([[4, 2], [9, 3]], 0), False),
    ],
)
def test_exponentials_and_logarithms_are_checked_on_their_curve(mode, answer, guess, right):
    visual = drawn(
        mode, {"coords": answer[0], "asymptote": answer[1]}, {"range": [[-5, 20], [-5, 20]]}
    )
    assert verdict(visual, {"coords": guess[0], "asymptote": guess[1]}).right is right


def test_a_graph_not_finished_has_no_verdict_and_says_how_far_it_got():
    visual = drawn("polygon", [[0, 0], [4, 0], [0, 3]])
    scored = verdict(visual, [[0, 0], [4, 0]])
    assert scored.right is None
    assert scored.placed == "has placed 2 of the 3 points of the polygon, at (0, 0), (4, 0)"
    assert verdict(drawn("point", [[1, 1]], unlimited=True), [[2, 2], [3, 3]]).right is False


@pytest.mark.parametrize(
    ("mode", "state"),
    [
        ("point", {"coords": [[1, 1], [2, 2]]}),  # one point too many
        ("point", {"coords": [[1, 1.01]]}),  # not on the grid
        ("point", {"coords": [[11, 1]]}),  # off the plane
        ("linear", {"coords": [[1, 1], [1, 1]]}),  # a line through one point
        ("quadratic", {"coords": [[1, 1], [1, 2], [3, 3]]}),  # two at one x
        ("exponential", {"coords": [[1, 2], [2, 4]]}),  # no asymptote
        ("exponential", {"coords": [[1, 2], [2, -1]], "asymptote": 0}),  # either side of it
        ("angle", {"coords": [[1, 1], [1, 1], [3, 0]]}),  # a side on the vertex
    ],
)
def test_a_state_the_plane_cannot_hold_is_refused(mode, state):
    answers = {
        "point": [[1, 1]],
        "linear": [[0, 0], [1, 1]],
        "quadratic": [[0, 0], [1, 1], [2, 4]],
        "exponential": {"coords": [[0, 1], [1, 2]], "asymptote": 0},
        "angle": [[1, 0], [0, 0], [0, 1]],
    }
    visual = drawn(mode, answers[mode], {"range": [[-10, 10], [-10, 10]]})
    if mode == "point":
        visual["plane"] = {}
    with pytest.raises(Refused) as refused:
        verdict(visual, state)
    assert refused.value.reason == "malformed"


def test_what_the_student_did_is_said_in_their_numbers_never_the_answers():
    visual = drawn("circle", [[0, 0], [5, 0]])
    scored = verdict(visual, [[1, 2], [4, 6]])
    assert scored.placed == "drew a circle with centre (1, 2) through (4, 6)"
    assert "(5, 0)" not in scored.placed
    assert verdict(drawn("point", [[3, 2]]), [[2.5, 1]]).placed == "placed the point at (2.5, 1)"


@pytest.mark.parametrize(
    ("change", "field"),
    [
        # The answer must be where a point can stop: the default snap is the grid's 1.
        ({"answer": {"coords": [[2.5, 3]]}}, "answer.coords[0]"),
        ({"answer": {"coords": [[12, 3]]}}, "answer.coords[0]"),
        ({"answer": {"coords": [[1, 1], [2, 2]]}}, "answer.coords"),
        ({"respond": {"mode": "linear"}, "answer": {"coords": [[1, 1], [1, 1]]}}, "answer.coords"),
        (
            {"respond": {"mode": "polygon"}, "answer": {"coords": [[1, 1], [2, 2], [3, 3]]}},
            "answer.coords",
        ),
        (
            {"respond": {"mode": "quadratic"}, "answer": {"coords": [[1, 1], [1, 2], [3, 5]]}},
            "answer.coords",
        ),
        (
            {
                "respond": {"mode": "exponential"},
                "answer": {"coords": [[1, 1], [2, 4]], "asymptote": 2},
            },
            "answer.coords",
        ),
        (
            {
                "respond": {"mode": "exponential"},
                "answer": {"coords": [[1, 3], [2, 4]], "asymptote": 2.5},
            },
            "answer.asymptote",
        ),
        # Never reveal the answer, even in a diagram.
        ({"figures": [{"type": "point", "coord": [3, 2], "label": "A"}]}, "figures[0]"),
        (
            {
                "respond": {"mode": "segment"},
                "answer": {"coords": [[1, 1], [4, 5]]},
                "figures": [{"type": "segment", "points": [[4, 5], [1, 1]]}],
            },
            "figures[0]",
        ),
        ({"plane": {"snapStep": [0.01, 1]}}, "plane.snapStep[0]"),
    ],
)
def test_an_answer_the_student_cannot_place_or_that_is_given_away_is_refused(change, field):
    visual = {
        "kind": "coordinate_plane",
        "figures": [],
        "respond": {"mode": "point"},
        "answer": {"coords": [[3, 2]]},
        **change,
    }
    found = visuals.problems(visual)
    assert found and found[0].startswith(field + ":"), found


@pytest.mark.parametrize(
    "respond",
    [
        {"mode": "linear", "count": 2},
        {"mode": "point", "count": 2, "unlimited": True},
        {"mode": "circle", "match": "congruent"},
        {"mode": "vector", "match": "similar"},
        {"mode": "segment", "count": 7},
        {"mode": "polygon", "count": 2},
        {"mode": "linear", "showSides": True},
        {"mode": "point", "allowReflexAngles": True},
        {"mode": "point", "snapDivisions": 2},
        {"mode": "choice"},
        {"mode": "linear-system"},
    ],
)
def test_options_of_another_graph_are_refused_by_the_contract(respond):
    visual = {
        "kind": "coordinate_plane",
        "figures": [],
        "respond": respond,
        "answer": {"coords": [[1, 1]]},
    }
    assert visuals.problems(visual)


@pytest.mark.parametrize(
    "visual",
    [
        {
            "kind": "coordinate_plane",
            "figures": [],
            "respond": {"mode": "linear"},
            "answer": {"coords": [[0, 0], [1, 1]], "asymptote": 0},
        },
        {
            "kind": "coordinate_plane",
            "figures": [],
            "respond": {"mode": "exponential"},
            "answer": {"coords": [[0, 1], [1, 2]]},
        },
        {
            "kind": "number_line",
            "from": 0,
            "to": 4,
            "step": 1,
            "respond": {"mode": "point", "count": 1},
            "answer": {"value": 1},
        },
        {
            "kind": "number_line",
            "from": 0,
            "to": 4,
            "step": 1,
            "respond": {"mode": "point"},
            "answer": {"coords": [[1, 1]]},
        },
        {
            "kind": "coordinate_plane",
            "figures": [],
            "respond": {"mode": "point"},
            "answer": {"value": 1},
        },
    ],
)
def test_an_answer_of_another_shape_is_refused_by_the_contract(visual):
    assert visuals.problems(visual)


# --- Seeded properties ------------------------------------------------------------


def on_grid(rng, low=-8, high=8):
    return [rng.randint(low, high), rng.randint(low, high)]


def test_any_three_points_of_a_parabola_draw_it_and_a_point_off_it_does_not():
    rng = random.Random("parabola")
    for _ in range(300):
        a, b, c = rng.choice([-1, 1, 2, -2]), rng.randint(-2, 2), rng.randint(-3, 3)
        xs = rng.sample(range(-3, 4), 6)
        points = [[x, a * x * x + b * x + c] for x in xs]
        visual = drawn("quadratic", points[:3], {"range": [[-5, 5], [-100, 100]]})
        assert verdict(visual, points[3:]).right is True, points
        off = [p[:] for p in points[3:]]
        off[rng.randrange(3)][1] += rng.choice([-1, 1])
        assert verdict(visual, off).right is False, off


def test_a_sinusoid_or_tangent_moved_by_whole_periods_is_the_same_curve():
    rng = random.Random("periodic")
    for _ in range(300):
        mode, period = rng.choice([("sinusoid", 4), ("tangent", 4)])
        x, y = rng.randint(-4, 4), rng.randint(-3, 3)
        dx, dy = rng.choice([1, 2, -1, -2]), rng.choice([1, 2, -1, -3])
        answer = [[x, y], [x + dx, y + dy]]
        shift = period * abs(dx) * rng.randint(-2, 2)
        guess = [[x + shift, y], [x + shift + dx, y + dy]]
        visual = drawn(mode, answer, {"range": [[-50, 50], [-10, 10]]})
        assert verdict(visual, guess).right is True, (mode, answer, guess)
        # A quarter step more is another curve.
        moved = [[x + shift + abs(dx), y], [x + shift + abs(dx) + dx, y + dy]]
        assert verdict(visual, moved).right is False, (mode, answer, moved)


def turned(points, quarter, mirror, dx, dy):
    out = []
    for x, y in points:
        for _ in range(quarter):
            x, y = -y, x
        out.append([(-x if mirror else x) + dx, y + dy])
    return out


def hull(points):
    """The corners of the convex hull, anticlockwise, with no three in a line."""
    points = sorted(set(map(tuple, points)))

    def half(ordered):
        out = []
        for p in ordered:
            while len(out) >= 2 and plane.cross(out[-2], out[-1], p) <= 0:
                out.pop()
            out.append(p)
        return out[:-1]

    return [list(p) for p in half(points) + half(points[::-1])]


def test_a_polygon_turned_moved_or_mirrored_is_congruent_and_scaled_similar():
    rng = random.Random("polygons")
    for _ in range(300):
        while len(corners := hull([on_grid(rng, -4, 4) for _ in range(8)])) < 3:
            pass
        n = len(corners)
        copy = turned(
            corners, rng.randrange(4), rng.random() < 0.5, rng.randint(-2, 2), rng.randint(-2, 2)
        )
        start = rng.randrange(n)
        copy = copy[start:] + copy[:start]
        if rng.random() < 0.5:
            copy.reverse()
        wide = {"range": [[-40, 40], [-40, 40]]}
        congruent = drawn("polygon", corners, wide, count=n, match="congruent")
        assert verdict(congruent, copy).right is True, (corners, copy)
        bigger = [[2 * x, 2 * y] for x, y in copy]
        assert verdict(congruent, bigger).right is False, (corners, bigger)
        similar = drawn("polygon", corners, wide, count=n, match="similar")
        assert verdict(similar, bigger).right is True, (corners, bigger)
        # Perseus's own float matching agrees with the exact one here.
        approx = drawn("polygon", corners, wide, count=n, match="approx")
        assert verdict(approx, copy).right is True, (corners, copy)


def test_every_generated_state_is_read_or_refused_never_raises_otherwise():
    rng = random.Random("states")
    for _ in range(2000):
        mode = rng.choice(plane.MODES)
        least, _ = plane.counts({"mode": mode})
        answer = {"coords": [on_grid(rng) for _ in range(least)]}
        if mode in ("exponential", "logarithm"):
            answer["asymptote"] = rng.randint(-8, 8)
        visual = drawn(mode, answer, {"range": [[-10, 10], [-10, 10]]})
        state = {"coords": [on_grid(rng) for _ in range(rng.randint(1, least + 1))]}
        if rng.random() < 0.8 and mode in ("exponential", "logarithm"):
            state["asymptote"] = rng.randint(-8, 8)
        try:
            scored = verdict(visual, state)
        except Refused as refused:
            assert refused.reason == "malformed"
        else:
            assert scored.right in (True, False, None) and scored.placed
