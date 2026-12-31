import json
import math

import pytest

from aule_agent import visuals
from aule_agent.events import contracts_dir
from aule_agent.moderation import Action, Decision
from aule_agent.prompts import response_language
from aule_agent.tutor import SCREEN, SHOWN, Tutor, present

EXAMPLES = sorted((contracts_dir() / "visuals" / "examples").glob("*.json"))


def example(name: str) -> dict:
    return json.loads((contracts_dir() / "visuals" / "examples" / f"{name}.json").read_text())


class Gate:
    """Stands in for the gates: says yes or no and keeps what it was asked."""

    def __init__(self, allowed: bool = True) -> None:
        self.allowed = allowed
        self.asked: list[str] = []

    async def seen(self, frame):
        # Every image passes here; the image gate has tests of its own.
        return Decision(Action.ALLOW)

    async def spoken(self, text: str) -> Decision:
        self.asked.append(text)
        return Decision(Action.ALLOW) if self.allowed else Decision(Action.REDIRECT, "redirect")


class Screen:
    def __init__(self) -> None:
        self.shown: list[dict] = []

    async def __call__(self, visual: dict) -> None:
        self.shown.append(visual)


@pytest.mark.parametrize("path", EXAMPLES, ids=lambda path: path.stem)
def test_every_example_of_the_contract_is_a_visual(path):
    assert visuals.problems(json.loads(path.read_text(encoding="utf-8"))) == []


def test_there_is_an_example_of_every_kind():
    # <kind>.json, and <kind>.<variant>.json for a variant of a kind.
    kinds = set(visuals.schema()["properties"]["kind"]["enum"])
    assert {path.stem for path in EXAMPLES if "." not in path.stem} == kinds
    for path in EXAMPLES:
        assert json.loads(path.read_text(encoding="utf-8"))["kind"] == path.stem.split(".")[0]


@pytest.mark.parametrize(
    "visual",
    [
        {"kind": "hologram"},
        {"kind": "fraction_bars"},
        {"kind": "fraction_bars", "fractions": [{"numerator": 1, "denominator": 0}]},
        {"kind": "dot_array", "rows": 3, "columns": 40},
        {"kind": "fraction_circle"},
        {"kind": "counters"},
        {"kind": "counters", "groups": [{"count": 2, "fill": "striped"}]},
        {"kind": "exercise", "lines": ["2 + 2 = ?"], "html": "<b>x</b>"},
        {"kind": "number_line", "from": 10, "to": 0, "step": 1},
        {
            "kind": "number_line",
            "from": 0,
            "to": 9,
            "step": 1,
            "inequality": {"value": 3, "rel": "eq"},
        },
        {"kind": "number_line", "from": 0, "to": 9, "step": 1, "labelRange": [0]},
        {"kind": "clock", "hour": 3, "labelTicks": False},
        {"kind": "polygon"},
        {"kind": "polygon", "regular": 6, "sides": [3, 4, 5]},
        {"kind": "polygon", "regular": 40},
        {"kind": "polygon", "sides": [1, 2, 10]},
        {"kind": "polygon", "points": [[0, 0], [1, 1], [2, 2]]},
        {"kind": "clock"},
        {"kind": "clock", "hour": 13},
        {"kind": "clock", "hour": 3, "minute": 60},
        {"kind": "clock", "hour": 3, "focusHand": "second"},
        {"kind": "definition", "lines": ["Lo que significa."]},
        {"kind": "explanation", "prompt": "¿Por qué?"},
        {"kind": "label_image", "shapes": [{"shape": "line", "points": [[0, 0], [9, 9]]}]},
        {"kind": "graded_group", "hint": "Cuenta."},
        {"kind": "dot_array", "rows": 3, "columns": 2, "focusHand": "hour"},
        "fraction bars please",
        None,
    ],
)
def test_what_a_screen_cannot_draw_is_refused(visual):
    assert visuals.problems(visual)


def test_a_place_the_map_does_not_have_is_answered_with_the_ones_it_has():
    (said,) = visuals.problems({"kind": "map", "map": "peru", "places": ["Isla Once"]})
    assert "Puerto Uno" in said and "Monte Seis" in said and "Ciudad Trece" not in said
    # Without accents or capitals, and by either name.
    for name in ("bahia tres", "BAHÍA TRES", "Bay Three"):
        assert not visuals.problems({"kind": "map", "map": "peru", "places": [name]})


def test_a_route_is_a_reviewed_one_whole_or_some_of_its_stops_in_order():
    whole = json.loads((contracts_dir() / "visuals" / "examples" / "map.json").read_text())
    assert not visuals.problems(whole)
    assert not visuals.problems({**whole, "places": ["Isla Once", "Puerto Uno"]})
    (said,) = visuals.problems({**whole, "places": ["Puerto Uno", "Isla Once"]})
    assert "Viaje de prueba: Isla Once, Villa Cinco" in said


def test_the_tutor_is_told_the_reviewed_routes_and_the_maps_that_hold_them():
    told = visuals.tool_schema(progressive=True)["description"]
    # Isla Once is south of the map of Peru.
    assert (
        "Viaje de prueba (south_america, world): Isla Once, Villa Cinco, Cabo Cuatro, Puerto Uno"
        in told
    )
    assert "Viaje de prueba" not in visuals.tool_schema()["description"]
    # Asked live for a city's districts, it drew them as a diagram, with the sea to the north.
    assert "Never make a map with another kind" in told


def test_a_department_or_province_is_one_of_the_content_s():
    peru = {"kind": "map", "map": "peru"}
    assert not visuals.problems({**peru, "divided": True})
    assert not visuals.problems({**peru, "divisions": ["region sur"], "hideNames": True})
    assert not visuals.problems({**peru, "area": "Región Norte", "divisions": ["Provincia Alta"]})
    (said,) = visuals.problems({**peru, "area": "Atlántida"})
    assert "Región Norte, Región Sur" in said
    (said,) = visuals.problems({**peru, "area": "Región Sur", "divisions": ["Provincia Alta"]})
    assert "Provincia Sola" in said
    assert visuals.problems({**peru, "divisions": ["Región Sur", "REGION SUR"]})
    # Shading and marking places are two maps, and only Peru has departments.
    assert visuals.problems({**peru, "divisions": ["Región Sur"], "places": ["Puerto Uno"]})
    assert visuals.problems({"kind": "map", "map": "world", "divided": True})
    assert visuals.problems({**peru, "hideNames": True})


def test_the_tutor_is_told_which_number_is_which():
    peru = {"kind": "map", "map": "peru"}
    assert visuals.map_facts({**peru, "area": "region norte"}) == (
        "Numbered on it: 1 Provincia Alta, 2 Provincia Baja."
    )
    assert visuals.map_facts({**peru, "divided": True}) == (
        "Numbered on it: 1 Región Norte, 2 Región Sur."
    )
    assert visuals.map_facts(peru) == ""
    # It numbered these itself.
    assert visuals.map_facts({**peru, "divisions": ["Región Sur"]}) == ""


def test_a_river_is_one_of_the_content_s_and_the_shades_are_altitudes():
    peru = {"kind": "map", "map": "peru"}
    assert visuals._map_problems({**peru, "relief": True, "rivers": ["rio largo"]}) == []
    assert visuals._map_problems({**peru, "rivers": ["Río Largo", "Nilo"]}) == [
        "rivers[1]: not on this map. Use only: Río Largo, Río Corto."
    ]
    assert visuals._map_problems({**peru, "rivers": ["Río Largo", "rio largo"]}) == [
        "rivers[1]: already marked."
    ]
    told = visuals.map_facts({**peru, "relief": True})
    assert "from 500, 2000 metres" in told and "Río Largo, Río Corto" in told
    assert "not the limits of costa, sierra and selva" in told
    assert visuals.map_facts({**peru, "rivers": ["Río Largo"]}) == ""


def test_a_package_without_relief_says_so(monkeypatch):
    known = {key: value for key, value in visuals.maps().items() if key != "physical"}
    monkeypatch.setattr(visuals, "maps", lambda: known)
    assert visuals._map_problems({"kind": "map", "map": "peru", "relief": True}) == [
        "relief, rivers: this map has neither here. Leave them out."
    ]


def test_a_package_without_departments_says_so(monkeypatch):
    without = {**visuals.maps(), "divisions": {}}
    monkeypatch.setattr(visuals, "maps", lambda: without)
    (said,) = visuals.problems({"kind": "map", "map": "peru", "divided": True})
    assert "no departments" in said


def test_without_maps_in_the_content_no_map_is_drawn(monkeypatch):
    monkeypatch.setattr(visuals, "maps", lambda: None)
    assert "one of these journeys" not in visuals.tool_schema(progressive=True)["description"]
    assert "without one" in visuals.problems({"kind": "map", "map": "peru"})[0]


def test_the_tool_is_the_contract():
    tool = visuals.tool_schema()

    assert tool["name"] == "show"
    contract = visuals.schema()["properties"]
    # The ordinary tool omits agent measurements, and icons and fields that need a capable board.
    hidden = {field for fields in visuals.DRAWN_BY_THE_AGENT.values() for field in fields}
    hidden.update(field for fields in visuals.BOARD_ONLY.values() for field in fields)
    # An answer on the drawing needs the board, where a screen says which it takes,
    # and so does a number line's inequality, labelled ticks or named marks.
    hidden.update(visuals.ANSWER_FIELDS, visuals.NUMBER_LINE_FIELDS)
    hidden.update(visuals.CHOICE_FIELDS)
    hidden.update(visuals.MEASURING_FIELDS)
    shown = {key: value for key, value in contract.items() if key not in hidden | {"kind", "icon"}}
    assert {k: v for k, v in tool["parameters"]["properties"].items() if k != "kind"} == shown
    kinds = tool["parameters"]["properties"]["kind"]["enum"]
    assert "garden" not in kinds
    assert set(kinds) == set(contract["kind"]["enum"]) - set(visuals.DRAWN_BY_THE_AGENT) - set(
        visuals.BOARD_ONLY
    )
    assert tool["parameters"]["required"] == ["kind"]
    # The model's API refuses these at the top of a tool's schema.
    assert not any(key.startswith("$") for key in tool["parameters"])
    assert not {"allOf", "anyOf", "oneOf"} & set(tool["parameters"])
    for kind in visuals.schema()["properties"]["kind"]["enum"]:
        if kind in visuals.BOARD_ONLY:
            assert kind in visuals.tool_schema(progressive=True)["description"]
            continue
        if kind in visuals.DRAWN_BY_THE_AGENT:
            continue
        assert kind in tool["description"], f"the description must say what {kind} needs"


def test_the_words_on_the_screen_are_all_collected():
    text = visuals.text_of(example("table"))

    assert "Balones" in text and "Precio (S/)" in text and "24" in text
    assert "table" not in text, "the kind is not something the student reads"
    assert visuals.text_of({"kind": "dot_array", "rows": 3, "columns": 4}) == ""


def test_every_supported_counter_icon_can_ask_a_counting_question_in_both_languages():
    schema = visuals.tool_schema(progressive=True)["parameters"]["properties"]
    assert set(schema["icon"]["enum"]) == set(visuals.COUNTING_SUBJECTS)
    assert "count_objects" in schema["kind"]["enum"]
    assert schema["count"] == {"type": "integer", "minimum": 1, "maximum": 30}
    for icon in schema["icon"]["enum"]:
        for language in ("es", "en"):
            drawing = visuals.counting_question(
                {"kind": "count_objects", "icon": icon, "count": 1}, language
            )
            assert not visuals.problems(drawing) and "1" not in drawing["title"]


async def test_a_good_visual_is_shown_and_the_tutor_is_asked_to_say_what_it_is():
    gate, screen = Gate(), Screen()

    told = await present(example("fraction_bars"), gate, screen)
    # What the model reads next is an instruction, not words of the student.
    assert told == SHOWN and isinstance(told, str) and "on the screen" in told

    assert screen.shown == [example("fraction_bars")]
    assert gate.asked == ["¿Cuál es mayor? 2/4"]


async def test_a_visual_that_cannot_be_drawn_is_not_shown_and_the_model_is_told_why():
    gate, screen = Gate(), Screen()

    answer = await present({"kind": "dot_array", "rows": 3}, gate, screen)

    assert answer.startswith("Not shown: ")
    assert "columns" in answer
    assert screen.shown == [] and gate.asked == [], "nothing is checked or sent"


SERIES = {
    "kind": "bar_chart",
    "series": ["Girls", "Boys"],
    "bars": [{"label": "May", "values": [12, 9]}, {"label": "June", "values": [7, 10]}],
}


@pytest.mark.parametrize(
    ("june", "told"),
    [
        ({"values": [7]}, "Not shown: bars[1].values: [7] is too short; give exactly 2"),
        (
            {"values": [7, 10, 3]},
            "Not shown: bars[1].values: [7, 10, 3] is too long; give exactly 2",
        ),
        ({"value": 7}, "Not shown: bars[1]: 'values' is a required property"),
        (
            {"value": 7, "values": [7, 10]},
            "Not shown: bars[1]: 'value' is not one of ['label', 'values']",
        ),
    ],
)
async def test_a_chart_of_two_series_with_a_missing_or_extra_value_says_which_bar(june, told):
    screen = Screen()
    chart = {**SERIES, "bars": [SERIES["bars"][0], {"label": "June", **june}]}

    assert await present(chart, Gate(), screen) == told
    assert screen.shown == []


def test_values_without_the_names_of_their_series_ask_for_them():
    without = {key: value for key, value in SERIES.items() if key != "series"}

    assert visuals.problems(without)[0] == "'series' is a required property"
    assert (
        "bar_chart needs bars, and series to compare two groups"
        in visuals.tool_schema()["description"]
    )


# Regression: asked to compare two classrooms, the tutor drew each classroom's name
# under the bars as well as in the legend: a bar of the first over the second's name.
@pytest.mark.parametrize(
    ("series", "labels", "refused"),
    [
        (["Salón A", "Salón B"], ["Salón A", "Salón B"], "bars[0].label: 'Salón A'"),
        (["Salón A", "Salón B"], ["Lunes", "SALON  B"], "bars[1].label: 'SALON  B'"),
        (["Class A", "Class B"], ["Monday", "classb"], "bars[1].label: 'classb'"),
    ],
)
async def test_a_bar_named_as_one_of_the_two_series_is_refused_with_what_to_do(
    series, labels, refused
):
    gate, screen = Gate(), Screen()
    bars = [{"label": label, "values": [4, 6]} for label in labels]

    told = await present({"kind": "bar_chart", "series": series, "bars": bars}, gate, screen)

    assert told == (
        f"Not shown: {refused} is already a series; label each bar by what both groups have, "
        "such as a day or a month. With a single number for each group, leave series out."
    )
    assert screen.shown == [] and gate.asked == []


@pytest.mark.parametrize(
    "chart",
    [
        # What the refusal asks for: named by what both have, or one series.
        {
            "series": ["Salón A", "Salón B"],
            "bars": [{"label": "Lunes", "values": [4, 6]}, {"label": "Martes", "values": [5, 3]}],
        },
        {"bars": [{"label": "Salón A", "value": 9}, {"label": "Salón B", "value": 9}]},
        # One day is all the student may have, and a name may hold a series' name.
        {"series": ["Class A", "Class B"], "bars": [{"label": "Monday", "values": [4, 6]}]},
        {"series": ["A", "B"], "bars": [{"label": "Abril", "values": [4, 6]}]},
    ],
)
def test_bars_named_by_what_both_groups_have_are_drawn(chart):
    assert visuals.problems({"kind": "bar_chart", **chart}) == []


async def test_text_the_gate_stops_never_reaches_the_screen():
    gate, screen = Gate(allowed=False), Screen()

    visual = {
        "kind": "exercise",
        "lines": ["What would you say?"],
        "options": ["Something helpful", "Something unkind"],
    }
    answer = await present(visual, gate, screen)

    assert answer == "Not shown: that text cannot be put on the screen."
    assert gate.asked == ["What would you say? Something helpful Something unkind"]
    assert screen.shown == []


async def test_an_older_screen_asks_for_a_shorter_question_before_dropping_any_line_or_answer():
    screen = Screen()
    visual = {"kind": "exercise", "lines": ["1", "2", "3", "4", "5"], "options": ["A", "B"]}
    assert "shorten" in await present(visual, Gate(), screen)
    assert screen.shown == []
    assert await present(visual, Gate(), screen, exercise_options=True) == SHOWN
    assert screen.shown == [visual]


def test_the_tutor_only_talks_about_a_screen_when_there_is_one():
    without = Tutor(language="es", gates=Gate())
    with_screen = Tutor(language="es", gates=Gate(), show=Screen(), context="Plan: fracciones")

    # Comparison and pronunciation tools, and the end a student asks for, are
    # independent of a screen.
    always = ["compare_numbers", "pose_phrase", "check_phrase", "end_session"]
    assert [tool.info.name for tool in without.tools] == always
    assert SCREEN not in without.instructions
    assert [tool.info.name for tool in with_screen.tools] == [
        "compare_numbers",
        "show",
        "pose_phrase",
        "check_phrase",
        "end_session",
    ]
    assert SCREEN in with_screen.instructions
    assert "Plan: fracciones" in with_screen.instructions


@pytest.mark.parametrize("language", ["es", "en"])
def test_with_a_screen_each_exercise_and_example_is_shown_and_the_exercise_again_after(language):
    without = Tutor(language=language, gates=Gate())
    with_screen = Tutor(language=language, gates=Gate(), show=Screen())

    # Examples told and never drawn left the child without seeing what they
    # meant (the test session of 2026-11-25); one drawn over the exercise
    # would leave the wrong numbers up when the tutor returns to it.
    for rule in (
        "Use show for each new exercise or example, and whenever a visual helps:",
        "If you showed something else, show the exercise again when you return to it.",
    ):
        assert with_screen.instructions.count(rule) == 1
        assert rule not in without.instructions
    # The tool says it too, where the model chooses it.
    assert "Use it for each new exercise or example." in visuals.DESCRIPTION
    # The output-language rule is still the last instruction.
    assert with_screen.instructions.endswith(response_language(language))


@pytest.mark.parametrize(
    "visual",
    [
        {"kind": "long_division", "dividend": 11, "divisor": 0},
        {"kind": "long_division", "dividend": 11.0, "divisor": 3, "worked": 2},
        {"kind": "column_operation", "operator": "-", "operands": ["2.2", "2.21"]},
        {"kind": "column_operation", "operator": "+", "operands": ["0.17", "2"], "worked": 4},
    ],
)
def test_invalid_worked_operations_are_rejected(visual):
    assert visuals.problems(visual)


# Each is admitted by the contract, and a screen would leave part of it out, cut
# it or fail to draw it while the tutor was told it was shown.
LINE = {"kind": "number_line", "from": 0, "to": 20, "step": 2}
# Its sides are numbered as its labels: base 6, left 5, right 4.
TRIANGLE = {"kind": "polygon", "sides": [6, 5, 4], "unit": "cm"}
LABELLED = {
    "kind": "label_image",
    "shapes": [{"shape": "ellipse", "points": [[10, 10], [90, 90]]}],
    "markers": [{"x": 50, "y": 50, "label": "el centro"}],
    "choices": ["centro", "radio"],
}
OFF_SCREEN = [
    ({**LINE, "marks": [8, 25]}, "marks[1]"),
    ({**LINE, "jumps": [{"from": 18, "to": 24}]}, "jumps[0]"),
    ({**LINE, "jumps": [{"from": -2, "to": 4}]}, "jumps[0]"),
    ({**LINE, "step": 5e-324}, "step"),
    ({**LINE, "step": 0.01}, "step"),
    ({**LINE, "step": math.nan}, "step"),
    ({**LINE, "to": 10**400}, "to"),
    ({**LINE, "inequality": {"value": 21, "rel": "gt"}}, "inequality.value"),
    ({**LINE, "labelRange": [4, 2]}, "labelRange"),
    ({**LINE, "labelRange": [2, 5]}, "labelRange[1]"),
    ({**LINE, "labelRange": [0, 20], "step": 0.5}, "labelRange"),
    ({**LINE, "to": 20.5, "labelRange": [20, 20.5]}, "labelRange"),
    ({**LINE, "marks": [2], "names": ["A", "B"]}, "names"),
    ({**LINE, "marks": [2, 4], "names": ["A"], "jumps": [{"from": 2, "to": 4}]}, "names"),
    ({"kind": "rectangle", "width": math.inf, "height": 2}, "width"),
    ({"kind": "table", "headers": ["Día"], "cells": [["1", "2"]]}, "cells[0]"),
    ({"kind": "polygon", "points": [[0, 0], [4, 0], [4, 3], [0, 0]]}, "points"),
    ({"kind": "polygon", "points": [[0, 0], [4, 4], [4, 0], [0, 4]]}, "points"),
    ({"kind": "polygon", "points": [[0, 0], [8, 0], [8, 6], [4, 0], [0, 6]]}, "points"),
    ({"kind": "polygon", "regular": 4, "labels": ["a", "b", "c", "d", "e"]}, "labels"),
    (
        {
            "kind": "contour",
            "count": 4,
            "segments": [{"from": 2, "values": [0, 1, 2]}],
            "expected": "rising",
        },
        "segments[0]",
    ),
    ({"kind": "clock", "hour": 13}, "hour"),
    # A ruler and a protractor find the side and the corner they are put on.
    ({**TRIANGLE, "ruler": {"length": 6, "side": 4}}, "ruler.side"),
    ({**TRIANGLE, "ruler": {"length": 5, "side": 1}}, "ruler.length"),
    ({**TRIANGLE, "ruler": {"length": 4, "side": 2}}, "ruler.length"),
    ({**TRIANGLE, "protractor": {"corner": 4}}, "protractor.corner"),
    ({"kind": "polygon", "regular": 5, "ruler": {"length": 10}}, "ruler"),
    ({"kind": "polygon", "regular": 5, "side": 2.5, "ruler": {"length": 2}}, "ruler.length"),
    ({**TRIANGLE, "ruler": {"length": 6, "at": [0, 0]}}, "ruler"),
    ({"kind": "clock", "hour": 3, "ruler": {"length": 6}}, "kind"),
    ({"kind": "rectangle", "width": 3, "height": 2, "protractor": {}}, "kind"),
    ({"kind": "clock", "hour": 3, "protractor": {"corner": 1}}, "protractor"),
    # A map's places: known, on that map, and once each.
    ({"kind": "map", "map": "peru", "places": ["Puerto Uno", "Atlántida"]}, "places[1]"),
    ({"kind": "map", "map": "peru", "places": ["Isla Once"]}, "places[0]"),
    ({"kind": "map", "map": "south_america", "places": ["Puerto Uno", "port one"]}, "places[1]"),
    # An order of stops nobody reviewed.
    (
        {"kind": "map", "map": "peru", "places": ["Puerto Uno", "Cabo Cuatro"], "route": True},
        "route",
    ),
    # A label_image's drawing and its markers.
    ({**LABELLED, "shapes": [{"shape": "line", "points": [[0, 0]]}]}, "shapes[0]"),
    ({**LABELLED, "shapes": [{"shape": "text", "points": [[5, 5]]}]}, "shapes[0]"),
    ({**LABELLED, "shapes": [{"shape": "box", "points": [[5, 5], [5, 40]]}]}, "shapes[0]"),
    ({**LABELLED, "shapes": [{"shape": "stroke", "points": [[5, 5], [5, 5]]}]}, "shapes[0]"),
    (
        {**LABELLED, "shapes": [{"shape": "line", "points": [[0, 0], [9, 9]], "label": "a"}]},
        "shapes[0]",
    ),
    (
        {
            **LABELLED,
            "markers": [{"x": 50, "y": 50, "label": "a"}, {"x": 55, "y": 58, "label": "b"}],
        },
        "markers[1]",
    ),
    ({**LABELLED, "choices": ["raíz", "raíz"]}, "choices"),
    ({**LABELLED, "questions": [{"text": "¿?", "options": ["a", "b"]}]}, "kind"),
    ({"kind": "exercise", "lines": ["2 + 2"], "prompt": "suma"}, "kind"),
    (
        {"kind": "graded_group", "questions": [{"text": "¿?", "options": ["a"]}]},
        "questions[0].options",
    ),
    (
        {"kind": "graded_group", "questions": [{"text": "¿?", "options": ["a", "b"]}] * 3},
        "questions",
    ),
]


@pytest.mark.parametrize("visual,field", OFF_SCREEN)
def test_what_a_screen_would_not_draw_whole_is_refused_naming_the_field(visual, field):
    found = visuals.problems(visual)
    assert found and found[0].startswith(f"{field}: ")


@pytest.mark.parametrize(
    "visual",
    [
        # The edges of those limits are still drawn whole.
        {**LINE, "marks": [0, 20], "jumps": [{"from": 20, "to": 0}]},
        {
            **LINE,
            "inequality": {"value": 20, "rel": "gt"},
            "labelRange": [0, 20],
            "labelTicks": False,
        },
        {**LINE, "marks": [2, 4], "names": ["A", ""]},
        # A third no decimal writes is on its tick within Perseus's tolerance.
        {"kind": "number_line", "from": 0, "to": 1, "step": 1 / 3, "labelRange": [1 / 3, 2 / 3]},
        {"kind": "number_line", "from": 0, "to": 10.5, "step": 1, "labelRange": [9, 10.5]},
        {"kind": "number_line", "from": 0, "to": 1000, "step": 1},
        {"kind": "number_line", "from": 0, "to": 100, "step": 0.1},
        {"kind": "table", "headers": ["a", "b"], "cells": [["1", "2"], ["3"]]},
        {"kind": "polygon", "points": [[0, 0], [2, 0], [4, 0], [4, 3], [0, 3]]},
        {"kind": "polygon", "points": [[0, 0], [0.5, 0], [0.5, 0.5]], "labels": ["", "", "?"]},
        {"kind": "polygon", "regular": 4, "labels": ["a", "b", "c", "d"]},
        {**TRIANGLE, "ruler": {"length": 5, "side": 2}, "protractor": {"corner": 3, "arm": 180}},
        {**TRIANGLE, "ruler": {"length": 6}, "protractor": {}},
        {"kind": "polygon", "regular": 5, "side": 2.5, "ruler": {"length": 3, "side": 5}},
        {"kind": "polygon", "points": [[0, 0], [3, 0], [3, 4]], "ruler": {"length": 5, "side": 3}},
        {"kind": "clock", "hour": 3, "protractor": {"angle": 359, "arm": 0}},
        {
            **LABELLED,
            "markers": [{"x": 50, "y": 50, "label": "a"}, {"x": 64, "y": 50, "label": "b"}],
            "shapes": [{"shape": "stroke", "points": [[0, 0], [100, 100], [0, 0]]}],
            "ruler": {"length": 30, "at": [100, 100], "angle": 359, "scale": 100},
            "protractor": {"at": [0, 100], "angle": 0, "arm": 180},
            "hideChoices": True,
        },
    ],
)
def test_the_edges_of_what_a_screen_draws_are_still_drawn(visual):
    assert visuals.problems(visual) == []


async def test_the_tutor_reads_which_field_to_change():
    gate, screen = Gate(), Screen()

    told = await present({**LINE, "marks": [25]}, gate, screen)

    assert told.startswith("Not shown: marks[0]: off the line")
    assert screen.shown == [] and gate.asked == []


# A number line's ticks labelled as fractions (labelStyle): the line is drawn
# only when every tick is a fraction with a small denominator.
FRACTION_LINE = {"kind": "number_line", "from": 0, "to": 2, "step": 0.25, "labelStyle": "mixed"}


@pytest.mark.parametrize(
    "visual",
    [
        FRACTION_LINE,
        {**FRACTION_LINE, "labelStyle": "improper", "from": -1, "to": 1},
        {**FRACTION_LINE, "labelStyle": "non-reduced", "step": 1 / 3, "to": 2},
        {**FRACTION_LINE, "labelStyle": "decimal", "step": 0.137},
        {**FRACTION_LINE, "from": 1 / 6, "step": 1 / 4, "to": 1 / 6 + 7 / 4},
    ],
)
def test_a_number_line_of_fraction_ticks_can_be_labelled_with_fractions(visual):
    assert visuals.problems(visual) == []


@pytest.mark.parametrize(
    "visual,field",
    [
        ({**FRACTION_LINE, "step": 0.333}, "step"),
        ({**FRACTION_LINE, "from": 0.01 / 3}, "from"),
        ({**FRACTION_LINE, "to": math.pi}, "to"),
        ({**FRACTION_LINE, "from": 1 / 97, "step": 1 / 89, "to": 1}, "labelStyle"),
        ({**FRACTION_LINE, "labelStyle": "fraction"}, "labelStyle"),
        ({"kind": "dot_array", "rows": 2, "columns": 3, "labelStyle": "mixed"}, "kind"),
    ],
)
def test_fraction_labels_on_ticks_that_are_not_fractions_are_refused_naming_the_field(
    visual, field
):
    found = visuals.problems(visual)
    assert found and found[0].startswith(f"{field}: "), found


def test_only_the_board_tool_offers_fraction_labels_on_a_number_line():
    # A screen without the progressive board draws a number line's ticks in decimals.
    assert "labelStyle" not in visuals.tool_schema()["parameters"]["properties"]
    board_tool = visuals.tool_schema(progressive=True)
    assert "labelStyle" in board_tool["parameters"]["properties"]
    assert "labelStyle" in board_tool["description"]
