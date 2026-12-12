"""A plot's scale, what a screen cannot draw of one, and its scoring.

The scale is held to the table the screen's tests read too
(contracts/visuals/plot-scales.json). The scoring is Khan Academy's Perseus
plotter scorer (perseus-score's ``scorePlotter`` and ``validatePlotter``),
ported, with its own test cases. Every value here is invented.
"""

import json
import random
from fractions import Fraction
from typing import Any

import pytest

from aule_agent import board_answers, plot, visuals
from aule_agent.events import contracts_dir

SCALES = json.loads((contracts_dir() / "visuals" / "plot-scales.json").read_text(encoding="utf-8"))
DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie"]


def bars(values: list[float], **fields: Any) -> dict[str, Any]:
    return {
        "kind": "plot",
        "chart": "bar",
        "categories": DAYS[: len(values)],
        "values": values,
        **fields,
    }


@pytest.mark.parametrize("case", SCALES["cases"], ids=lambda case: json.dumps(case["plot"]))
def test_the_scale_is_the_one_the_screen_draws(case: dict[str, Any]) -> None:
    visual = {"chart": "bar", "categories": ["x"] * len(case["plot"]["values"]), **case["plot"]}
    assert plot.scale(visual) == (Fraction(case["step"]), case["lines"])


def test_a_round_scale_reaches_the_top_in_ten_lines_and_counts_are_never_halved() -> None:
    rng = random.Random("round-step")
    for _ in range(5000):
        top = Fraction(rng.randint(0, 10**6), rng.choice((1, 1, 4, 100, 10**4)))
        whole = top.denominator == 1 and rng.random() < 0.5
        step = plot.round_step(top, whole)
        mantissa = step
        while mantissa >= 10:
            mantissa /= 10
        while mantissa < 1:
            mantissa *= 10
        assert mantissa in (1, 2, 5), (top, step)
        assert step * plot.ROUND_LINES >= top, (top, step)
        # The next round step down would not reach the top.
        smaller = step / Fraction(5, 2) if mantissa == 5 else step / 2
        assert step == 1 and whole or smaller * plot.ROUND_LINES < top or top == 0, (top, step)
        assert not whole or step.denominator == 1


@pytest.mark.parametrize(
    ("visual", "field"),
    [
        (bars([1, 2, 3], categories=DAYS), "values"),
        ({**bars([1, 2, 3]), "chart": "histogram"}, "values"),
        (bars([1, 2, 30], maxY=10), "values[2]"),
        (bars([1, 2, 3], scaleY=0.1), "scaleY"),
        (bars([1, 2, 3], maxY=1000, scaleY=1), "scaleY"),
        ({**bars([2, 3]), "chart": "dotplot", "scaleY": 2}, "values[1]"),
        ({**bars([2, 4]), "chart": "pic", "picture": "🍎", "scaleY": 0.25}, "scaleY"),
        ({**bars([2, 4]), "chart": "pic", "picture": "🍎", "maxY": 30}, "values[0]"),
        ({**bars([2, 4]), "chart": "pic"}, "picture"),
        ({**bars([2, 4]), "picture": "🍎"}, "chart"),
        (
            {"kind": "plot", "chart": "bar", "categories": ["a"] * 9, "values": [1] * 9},
            "categories",
        ),
        ({"kind": "bar_chart", "bars": [{"label": "a", "value": 1}], "chart": "bar"}, "kind"),
        ({**bars([1, 2]), "chart": "pie"}, "chart"),
        ({**bars([1, 2]), "xLabel": " "}, "xLabel"),
    ],
)
def test_what_a_screen_cannot_draw_is_refused_naming_the_field(
    visual: dict[str, Any], field: str
) -> None:
    found = visuals.problems(visual)
    assert found, visual
    assert field in found[0], found


def test_every_example_of_a_plot_is_one_a_screen_draws() -> None:
    examples = sorted((contracts_dir() / "visuals" / "examples").glob("plot*.json"))
    charts = set()
    for path in examples:
        visual = json.loads(path.read_text(encoding="utf-8"))
        assert visuals.problems(visual) == [], path.name
        charts.add(visual["chart"])
    assert charts == {"bar", "line", "pic", "histogram", "dotplot"}


def test_a_value_stops_on_the_grid_of_its_plot() -> None:
    line = {"chart": "line", "categories": ["a"], "values": [0], "maxY": 10, "scaleY": 2}
    assert plot.snap(line) == 1 and plot.snap(line, 4) == Fraction(1, 2)
    assert [plot.place(line, value) for value in (0, 1, 7, 10)] == [0, 1, 7, 10]
    assert plot.place(line, 0.5) is None and plot.place(line, 11) is None
    assert plot.place(line, -1) is None and plot.place(line, 7 + 1e-12) == 7
    assert plot.place(line, 2.5, 4) == 5
    # A picture or a dot at a time.
    pictures = {**line, "chart": "pic", "scaleY": 0.25, "maxY": 2}
    assert plot.snap(pictures) == Fraction(1, 4)
    assert plot.place(pictures, 0.75) == 3 and plot.place(pictures, 0.8) is None


# perseus-score's own cases: generatePlotterOptions({correct: [15, 25, 5, 10, 10],
# starting: [0, 0, 0, 0, 0]}).
CORRECT = [15, 25, 5, 10, 10]
STARTING = [0, 0, 0, 0, 0]


def test_the_plot_is_scored_as_perseus_scores_it() -> None:
    assert plot.verdict(CORRECT, STARTING, CORRECT) is True
    assert plot.verdict([8, 6, 7, 5, 3, 0, 9], STARTING, CORRECT) is False
    # validatePlotter: a plot left as it started is no answer yet.
    assert plot.verdict(STARTING, STARTING, CORRECT) is None
    assert plot.verdict([0, 1, 2, 3, 4], STARTING, CORRECT) is False
    # approximateDeepEqual: within 1e-9, and the same length.
    assert plot.verdict([15 + 1e-12, 25, 5, 10, 10], STARTING, CORRECT) is True
    assert plot.verdict([15.001, 25, 5, 10, 10], STARTING, CORRECT) is False
    assert plot.verdict([15, 25, 5, 10], STARTING, CORRECT) is False
    assert plot.verdict([0.1 + 0.2], [0], [0.3]) is True


def test_a_plot_the_contract_admits_is_drawable_when_its_values_are_on_its_scale() -> None:
    """Over random plots: problems() refuses exactly those with a value off the
    scale, a picture or dot that is not whole, or too many lines."""
    rng = random.Random("plot-problems")
    for case in range(4000):
        chart = rng.choice(("bar", "line", "pic", "histogram", "dotplot"))
        count = rng.randint(2, 8)
        values = [
            rng.choice((rng.randint(0, 12), rng.randint(0, 40) / 4))
            for _ in range(count - (chart == "histogram"))
        ]
        visual: dict[str, Any] = {
            "kind": "plot",
            "chart": chart,
            "categories": ["c"] * count,
            "values": values,
        }
        if rng.random() < 0.6:
            visual["maxY"] = rng.choice((1, 5, 10, 12, 7.5))
        if rng.random() < 0.6:
            visual["scaleY"] = rng.choice((0.25, 0.5, 1, 2, 3))
        if chart == "pic":
            visual["picture"] = "⭐"
        step, lines = plot.scale(visual)
        top = step * lines
        tiled = chart in plot.TILED
        drawable = (
            lines <= (plot.MOST_TILES if tiled else plot.MOST_LINES)
            and all(Fraction(repr(float(v))) <= top for v in values)
            and (
                not tiled or all((Fraction(repr(float(v))) / step).denominator == 1 for v in values)
            )
        )
        assert (visuals.problems(visual) == []) == drawable, (case, visual)


# --- Answered on the board: respond {"mode": "values"} ---------------------------

ASKED = json.loads(
    (contracts_dir() / "board" / "answers" / "plot.values.json").read_text(encoding="utf-8")
)["visual"]


def asked(**fields: Any) -> dict[str, Any]:
    return {**ASKED, **fields}


def test_the_example_to_answer_is_a_plot_a_screen_draws_and_the_student_can_set() -> None:
    assert visuals.problems(ASKED) == []
    assert board_answers.key(ASKED) == ("plot", "values")
    shown = board_answers.public(ASKED, frozenset({"plot.values"}))
    assert "answer" not in shown and shown["respond"] == ASKED["respond"]
    assert "respond" not in board_answers.public(ASKED, frozenset({"number_line.point"}))


@pytest.mark.parametrize(
    ("visual", "field"),
    [
        (asked(answer={"values": [3, 6]}), "answer.values"),
        (asked(answer={"values": [3, 6, 2.5]}), "answer.values[2]"),
        (asked(answer={"values": [3, 6, 9]}), "answer.values[2]"),
        (asked(answer={"values": [0, 0, 0]}), "answer.values"),
        (asked(values=[0, 0.5, 0]), "values[1]"),
        (
            asked(respond={"mode": "values", "snapsPerLine": 3}, answer={"values": [3, 6, 2]}),
            "answer.values[0]",
        ),
        ({**asked(), "chart": "dotplot", "answer": {"values": [2, 4, 3]}}, "answer.values[2]"),
        (asked(respond={"mode": "point"}), "respond"),
        (asked(respond={"mode": "values", "snapDivisions": 2}), "respond"),
        (
            {
                "kind": "number_line",
                "from": 0,
                "to": 1,
                "step": 0.5,
                "respond": {"mode": "point", "snapsPerLine": 2},
                "answer": {"value": 0.5},
            },
            "kind",
        ),
        (asked(answer={"value": 3}), "answer"),
        ({k: v for k, v in ASKED.items() if k != "answer"}, "answer"),
    ],
)
def test_a_plot_the_student_could_not_answer_is_refused_naming_the_field(
    visual: dict[str, Any], field: str
) -> None:
    found = visuals.problems(visual)
    assert found, visual
    assert field in found[0], found


def test_the_student_can_set_every_place_and_only_those() -> None:
    family = board_answers.FAMILIES[("plot", "values")]
    for snaps in (1, 2, 4):
        visual = asked(respond={"mode": "values", "snapsPerLine": snaps})
        # The scale has a line every 2 up to 8: places 2 / snaps apart.
        places = [Fraction(2 * k, snaps) for k in range(4 * snaps + 1)]
        for value in places:
            assert family.score(visual, {"values": [float(value), 6, 0]}).right is False
        for off in (Fraction(1, 3 * snaps), Fraction(17, 2), Fraction(-1, 2)):
            with pytest.raises(board_answers.Refused):
                family.score(visual, {"values": [float(off), 6, 0]})
    with pytest.raises(board_answers.Refused):
        family.score(ASKED, {"values": [3, 6]})


def test_a_set_plot_is_scored_as_perseus_and_told_without_the_answer() -> None:
    family = board_answers.FAMILIES[("plot", "values")]
    right = family.score(ASKED, {"values": [3, 6, 2]})
    assert right.right is True and right.placed == "set the plot to Mon: 3, Tue: 6, Wed: 2"
    assert right.reported is None
    wrong = family.score(ASKED, {"values": [3, 5, 2]})
    assert wrong.right is False and wrong.placed == "set the plot to Mon: 3, Tue: 5, Wed: 2"
    # Left as it started, the plot is no answer yet (validatePlotter).
    assert family.score(ASKED, {"values": [0, 0, 0]}).right is None
    # Floats as the page sends them: 0.1 × 3 is 0.30000000000000004.
    tenths = asked(maxY=1, scaleY=0.1, answer={"values": [0.3, 0.5, 0.2]})
    assert visuals.problems(tenths) == []
    assert family.score(tenths, {"values": [0.1 * 3, 0.5, 0.2]}).right is True
    told = board_answers.told(wrong, submitted=True)
    assert "Tue: 6" not in told and "Tue: 5" in told


def test_a_histograms_bars_are_named_by_their_edges() -> None:
    family = board_answers.FAMILIES[("plot", "values")]
    visual = asked(chart="histogram", categories=["0", "10", "20", "30"])
    assert visuals.problems(visual) == []
    assert family.score(visual, {"values": [1, 0, 0]}).placed == (
        "set the plot to 0 to 10: 1, 10 to 20: 0, 20 to 30: 0"
    )


def test_a_pictograph_is_set_a_picture_at_a_time() -> None:
    family = board_answers.FAMILIES[("plot", "values")]
    visual = asked(chart="pic", picture="🍎", answer={"values": [4, 6, 2]})
    assert visuals.problems(visual) == []
    assert family.score(visual, {"values": [4, 6, 2]}).right is True
    with pytest.raises(board_answers.Refused):
        family.score(visual, {"values": [3, 6, 2]})
    assert "one at a time" in visuals.problems(asked(chart="pic", picture="🍎"))[0]
