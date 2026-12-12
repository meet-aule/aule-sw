"""The coordinate plane: the equation grammar the page shares, and what a screen cannot draw."""

import json
import math
import random

import pytest
from plane_cases import coordinate_plane

from aule_agent import plane, visuals
from aule_agent.events import contracts_dir

CASES = json.loads((contracts_dir() / "visuals" / "equation-cases.json").read_text())


@pytest.mark.parametrize("case", CASES["valid"], ids=lambda case: case["equation"])
def test_every_valid_case_is_read_to_the_values_the_page_reads(case):
    tree = plane.parse(case["equation"], case.get("axis", "x"))
    for value, expected in case["at"]:
        got = plane.evaluate(tree, value)
        if expected is None:
            assert math.isnan(got), (value, got)
        else:
            assert math.isclose(got, expected, rel_tol=1e-9, abs_tol=1e-12), (value, got)


@pytest.mark.parametrize("case", CASES["invalid"], ids=lambda case: case["equation"] or "empty")
def test_every_invalid_case_is_refused_with_its_reason(case):
    with pytest.raises(plane.EquationError) as refused:
        plane.parse(case["equation"], case.get("axis", "x"))
    assert str(refused.value)


def test_random_text_is_read_or_refused_and_never_breaks_the_parser():
    rng = random.Random("equations")
    alphabet = "0123456789.+-*/^()|xyesinpqrtcolgab πe=−×÷ "
    for _ in range(5000):
        source = "".join(rng.choice(alphabet) for _ in range(rng.randint(1, 60)))
        try:
            plane.evaluate(plane.parse(source), 1.5)
        except plane.EquationError:
            pass


def show(figures, **settings):
    visual = {"kind": "coordinate_plane", "figures": figures}
    if settings:
        visual["plane"] = settings
    return visual


@pytest.mark.parametrize(
    ("visual", "field"),
    [
        (show([], range=[[10, 0], [0, 10]]), "plane.range[0]"),
        (show([], range=[[0, 10], [5, 5]]), "plane.range[1]"),
        (show([], range=[[0, 100], [0, 10]]), "plane.step[0]"),
        (show([], step=[1, 1], gridStep=[0.1, 1]), "plane.gridStep[0]"),
        (show([{"type": "point", "coord": [11, 2]}]), "figures[0].coord"),
        (show([{"type": "label", "coord": [-1, 2], "label": "A"}]), "figures[0].coord"),
        (show([{"type": "circle", "coord": [5, 12], "radius": 1}]), "figures[0].coord"),
        (show([{"type": "segment", "points": [[1, 1], [1, 1]]}]), "figures[0].points"),
        (show([{"type": "line", "points": [[1, 1], [20, 1]]}]), "figures[0].points"),
        (show([{"type": "polygon", "points": [[0, 0], [1, 1], [2, 2]]}]), "figures[0].points"),
        (
            show([{"type": "polygon", "points": [[0, 0], [4, 4], [4, 0], [0, 4]]}]),
            "figures[0].points",
        ),
        (show([{"type": "function", "equation": "y = x = 1"}]), "figures[0].equation"),
        (show([{"type": "function", "equation": "eval(x)"}]), "figures[0].equation"),
        (show([{"type": "function", "equation": "x + 20"}]), "figures[0].equation"),
        (
            show([{"type": "function", "equation": "sqrt(x)"}], range=[[-10, -1], [-10, 10]]),
            "figures[0].equation",
        ),
        (show([{"type": "function", "equation": "x", "domain": [5, 2]}]), "figures[0].domain"),
        (show([{"type": "function", "equation": "x", "domain": [20, 30]}]), "figures[0].domain"),
    ],
)
def test_what_a_screen_cannot_draw_is_refused_naming_the_field(visual, field):
    found = visuals.problems(visual)
    assert found and found[0].startswith(field + ":"), found


@pytest.mark.parametrize(
    "visual",
    [
        # Rules the contract keeps: a figure takes only its own fields, plane and
        # figures only on a plane, and the plane needs figures.
        show([{"type": "point", "points": [[1, 1], [2, 2]]}]),
        show([{"type": "segment", "points": [[1, 1], [2, 2], [3, 3]]}]),
        show([{"type": "point", "coord": [1, 1], "style": "dashed"}]),
        show([{"type": "segment", "points": [[1, 1], [2, 2]], "style": "none"}]),
        show([{"type": "label", "coord": [1, 1]}]),
        show([{"type": "polygon", "points": [[1, 1], [2, 2]]}]),
        show([{"type": "function", "equation": "x", "fill": "solid"}]),
        show([{"type": "point", "coord": [1, 1], "label": "   "}]),
        {"kind": "coordinate_plane"},
        {"kind": "number_line", "from": 0, "to": 5, "step": 1, "figures": []},
        {"kind": "coordinate_plane", "figures": [], "marks": [1]},
    ],
)
def test_what_the_contract_does_not_admit_is_refused(visual):
    assert visuals.problems(visual)


def test_the_edges_of_the_plane_are_still_drawn():
    edge = show(
        [
            {"type": "point", "coord": [0, 0]},
            {"type": "point", "coord": [10, 10]},
            {"type": "line", "points": [[0, 10], [10, 0]]},
            {"type": "function", "equation": "1/x"},
            {"type": "circle", "coord": [10, 10], "radius": 30},
        ],
        range=[[0, 10], [0, 10]],
        step=[0.25, 0.25],
    )
    assert visuals.problems(edge) == []
    assert visuals.problems(show([])) == []


def test_generated_planes_are_drawable_with_and_without_their_options():
    for seed in range(800):
        visual = coordinate_plane(random.Random(f"plane-{seed}"))
        assert visuals.problems(visual) == [], (seed, visual)


def test_the_tool_offers_the_plane_and_says_what_it_needs():
    tool = visuals.tool_schema()
    assert "coordinate_plane" in tool["parameters"]["properties"]["kind"]["enum"]
    assert "figures" in tool["description"]
    figure = tool["parameters"]["properties"]["figures"]["items"]
    assert "allOf" not in figure, "per-figure rules stay in the contract, out of the model's schema"
