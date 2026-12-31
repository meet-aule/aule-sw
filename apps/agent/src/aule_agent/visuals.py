"""What the tutor shows on the student's screen.

A visual is a small description (an exercise to read, fraction bars, a number
line...) that the screen draws itself. Nothing is generated as an image, so
showing one is immediate and costs nothing to draw. Its shape is fixed by
``contracts/visuals/visual.v1.schema.json``, which is also the schema of the
tutor's ``show`` tool: the model can only ask for what a screen can draw.
"""

import json
import math
import os
from decimal import Decimal
from fractions import Fraction
from functools import cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, ValidationError

from . import arrange, board_answers, board_choices, plane, plot
from .closing import plain
from .events import contracts_dir

# The room's text-stream topic visuals travel on.
TOPIC = "aule.visual"

DESCRIPTION = (
    "Replace the drawing on the student's screen. Use it for each new exercise or example. "
    "Never reveal the answer, even in a diagram (for 8 + 6 on a number line, mark 8 only). "
    "code needs lines of literal, indented source. For exercise, put the question in lines "
    "and single-choice answers in options for tapping. Do not repeat them in offer_choices or "
    "lines. "
    "fraction_bars and fraction_circle need fractions; number_line needs from, to and step "
    "(marks and jumps optional); dot_array needs rows and columns; for comparisons, counters "
    "needs groups (count and fill, solid or open); "
    "table needs headers and cells; bar_chart needs bars, and series to compare two groups; "
    "plot needs chart, categories and "
    "values, and pic a picture; rectangle needs width and height; "
    "polygon needs exactly one of regular (number of equal sides, side is their length), "
    "sides (triangle lengths: base, left, right) or points (corners in order). "
    "Labels may replace a length with ? or a name. clock needs hour (1–12); minute and "
    "focusHand (hour or minute) are optional. coordinate_plane needs figures ([] for an empty "
    "grid); its plane is x and y from 0 to 10 when left out."
)


@cache
def schema() -> dict[str, Any]:
    path = contracts_dir() / "visuals" / "visual.v1.schema.json"
    return json.loads(path.read_text(encoding="utf-8"))


@cache
def _validator() -> Draft202012Validator:
    return Draft202012Validator(schema())


# These drawings need a screen that acknowledges the methodVisuals capability.
METHOD_FIELDS = {
    "bar_model": ("model", "relationLabel"),
    "column_operation": ("operator", "operands", "worked"),
    "long_division": ("dividend", "divisor", "worked"),
}
METHOD_HELP = (
    " bar_model takes model (part_whole or comparison), bars and relationLabel. "
    "Only the labels are printed. column_operation takes operator and operands; "
    "long_division takes dividend and divisor. Omit worked for a new question, "
    "or count only columns the learner has already completed."
)


# Cards to arrange need a board that says it takes them: a screen draws a kind
# only once its own renderer has it (the device's firmware among them).
ARRANGE_HELP = (
    " To arrange cards with short labels: sorter needs cards, shown mixed (legend startLabel "
    "and endLabel name the order's ends); orderer needs cards to build a row from; categorizer "
    "needs cards and bins; matcher needs left and right, right mixed (headings optional)."
)
# The kinds only the board's tool offers, and their fields.
# Drawings only the progressive board's screen takes, each kind with its own
# fields: the plain tool leaves them out, as it does the method drawings. A
# ruler and a protractor go over a polygon, a clock or a label_image.
BOARD_FIELDS = {
    "definition": ("prompt",),
    "explanation": ("prompt",),
    "graded_group": ("questions", "hint"),
    "label_image": ("shapes", "markers", "choices", "hideChoices"),
    "map": (
        "map",
        "places",
        "route",
        "hideNames",
        "divided",
        "area",
        "divisions",
        "relief",
        "rivers",
    ),
}
MEASURING_FIELDS = ("ruler", "protractor")
BOARD_HELP = (
    " definition: prompt (a word) and lines (its meaning, shown when tapped); explanation: lines, "
    "shown when prompt is tapped; read them aloud when asked. graded_group: questions (text, 2–4 "
    "options), an optional hint; respond {mode: choice}, answer {picks}. label_image: shapes on a "
    "0–100 grid, numbered markers {x, y, label} named from choices; respond {mode: label}, or "
    "labels for several each, answer {labels}. A ruler {length, unit} goes on a polygon or "
    "label_image, a protractor also on a clock; on a polygon both take its units and corners."
    " map: for history and geography; name real places, their position is known. route only "
    "for a reviewed one. map peru also takes divided: true (all its departments), area (one "
    "department, to teach its provinces) and divisions (some to shade and number: a map of one "
    "theme, or with hideNames to ask which is which), or relief: true (altitudes and rivers; "
    "places can go on it) and rivers (some to number). Never make a map with another kind, such as "
    "a diagram: its positions would be invented. Say that you have no map of that, such as a "
    "city's districts, and explain in words."
)
# Markers nearer than this on the grid would cover each other's number.
MARKERS_APART = 14


# An answer on the drawing needs a screen that says which it takes (board_answers).
ANSWER_FIELDS = ("respond", "answer", "rationales")
# A number line's fraction labels, inequality, labelled ticks and named marks
# need a page as new as the board's: a screen without the board would draw the
# line without them, in decimals, while the tutor was told they were shown.
NUMBER_LINE_FIELDS = ("labelStyle", "inequality", "labelRange", "labelTicks", "names")
NUMBER_LINE_HELP = (
    " number_line may also take labelStyle (improper, mixed or non-reduced label ticks as "
    "fractions)."
)
ANSWER_HELP = (
    " To have the student answer on the screen, add respond and answer, the right response, "
    "which only you see: number_line takes respond {mode: point} (the point stops at ticks and "
    "snapDivisions places between two, 2 by default) and answer {value}, or {mode: inequality} "
    "and answer {value, rel}; an exercise with options takes {mode: choice}, or choices for "
    "all that apply (choose: how many), answer "
    "{chosen}, the option indexes from 0, and may take rationales, why each option is right or "
    "not, shown once they get it right; one with blanks takes {mode: blanks} and answer "
    "{filled}, each gap's content. sorter, orderer, categorizer and matcher take {mode: arrange} "
    "and answer as their cards: cards in order, bins as a list for each, right (and left with "
    "orderMatters) as the rows should end; a plot takes {mode: values} (bars and points stop "
    "at snapsPerLine places between two lines, 2 by default) and answer {values}. The check of "
    "what they answer comes back to you. coordinate_plane takes respond {mode: a graph: point, "
    "segment, linear, linear_system, ray, vector, circle, polygon, angle, quadratic, sinusoid, "
    "tangent, exponential, logarithm, absolute_value} and answer {coords}, its points on "
    "plane.snapStep (asymptote too for exponential and logarithm)."
)


# Gaps to fill and «None of the above» are drawn by a board that takes answers
# (board_choices); the ordinary tool leaves them out, as it does answers.
CHOICE_FIELDS = ("blanks", "noneOfTheAbove", "tiles")
CHOICE_HELP = (
    " For an exercise to fill in, write gaps [[1]], [[2]]… in lines and give each in blanks: "
    "choices, typed, or neither to take one of tiles. noneOfTheAbove adds a last option."
)

# Drawings the student types an answer into, offered with the progressive
# board, whose screen takes their answers (board_answers).
INPUT_FIELDS = {
    "expression": ("buttonSets", "extraKeys", "times"),
    "matrix": ("matrixBoardSize",),
    "numeric_input": ("coefficient", "labelText", "prefix", "size", "suffix", "textAlign"),
}
INPUT_HELP = (
    " To have them type: numeric_input (a number; answer {answers}, Perseus's list tried in "
    "order: value as 3/4, -2.5 or 1 1/2, status correct, wrong with a message, or ungraded), "
    "expression (answer {forms}: value as on a board, form to ask for that form, simplify "
    "for fully expanded; extraKeys are the keypad's letters), matrix (matrixBoardSize, answer "
    "{cells}), each with respond {mode: typed} (cells for matrix) and lines, prefix and "
    "suffix around the box; a table's ? cells with respond {mode: cells}, answer {blanks}."
)
# Kinds and fields only a board draws: the ordinary tool leaves them out.
BOARD_ONLY = {**METHOD_FIELDS, **arrange.FIELDS, **INPUT_FIELDS, **BOARD_FIELDS}


# Kinds the agent draws itself from a measurement, never the model: the tune
# of the student's voice in a pronunciation drill.
DRAWN_BY_THE_AGENT = {"contour": ("count", "segments", "expected")}

# One subject for the counter drawing and the question the student sees and hears.
# The Spanish question word agrees with the noun. The icon choices follow the contract.
COUNTING_SUBJECTS = {
    "🦕": ("Cuántos dinosaurios", "dinosaurs"),
    "⚽": ("Cuántas pelotas", "balls"),
    "✏️": ("Cuántos lápices", "pencils"),
    "⭐": ("Cuántas estrellas", "stars"),
    "🃏": ("Cuántas cartas", "cards"),
    "🍎": ("Cuántas manzanas", "apples"),
    "🍬": ("Cuántos caramelos", "candies"),
    "🎈": ("Cuántos globos", "balloons"),
    "🪙": ("Cuántas monedas", "coins"),
    "🪁": ("Cuántas cometas", "kites"),
}
COUNT_WITHOUT_SCREEN = {"es": "¿Contamos en voz alta?", "en": "Shall we count out loud?"}


def counting_question(arguments: dict[str, object], language: str) -> dict[str, Any]:
    icon = arguments.get("icon")
    if (
        set(arguments) != {"kind", "icon", "count"}
        or not isinstance(icon, str)
        or icon not in COUNTING_SUBJECTS
    ):
        raise ValueError(
            "Use just icon and count for count_objects. For an unlisted subject, "
            "write the exercise with its original subject."
        )
    spanish, english = COUNTING_SUBJECTS[icon]
    question = f"¿{spanish} hay?" if language == "es" else f"How many {english} are there?"
    return {
        "kind": "counters",
        "icon": icon,
        "groups": [{"count": arguments["count"]}],
        "title": question,
    }


def captioned_counter_group(visual: dict[str, object]) -> bool:
    groups = visual.get("groups")
    return (
        visual.get("kind") == "counters"
        and isinstance(groups, list)
        and len(groups) == 1
        and isinstance(groups[0], dict)
        and ("title" in visual or "label" in groups[0])
    )


def tool_schema(*, progressive: bool = False) -> dict[str, Any]:
    """The ``show`` tool as the model sees it.

    The model's API refuses ``allOf`` at the top of a tool's schema, so the rule
    for what each kind needs is in the description instead; ``problems`` still
    checks every call against the whole contract.
    """
    whole = schema()
    hidden = {field for fields in DRAWN_BY_THE_AGENT.values() for field in fields}
    if not progressive:
        hidden.update(field for fields in BOARD_ONLY.values() for field in fields)
        hidden.update(ANSWER_FIELDS, NUMBER_LINE_FIELDS)
        hidden.update(CHOICE_FIELDS)
        hidden.update(MEASURING_FIELDS)
    properties = {
        key: value for key, value in whole["properties"].items() if key not in hidden | {"icon"}
    }
    kinds = [kind for kind in whole["properties"]["kind"]["enum"] if kind not in DRAWN_BY_THE_AGENT]
    if not progressive:
        kinds = [kind for kind in kinds if kind not in BOARD_ONLY]
    description = DESCRIPTION
    if progressive:
        from . import board

        kinds.extend(("board_step", "count_objects"))
        properties["count"] = whole["properties"]["groups"]["items"]["properties"]["count"]
        properties["icon"] = {
            **whole["properties"]["icon"],
            "description": "The pictured object to count.",
        }
        description += (
            " To ask how many pictured objects there are, use count_objects with just icon and "
            "count. Use the exercise's exact object. If no icon matches, use a written exercise "
            "about that object."
        )
        # Keep conditional constraints in the validator. Providers accept these simple
        # object properties on the same existing show tool.
        step = board.validator("step").schema
        properties["change"] = {
            k: step[k] for k in ("type", "additionalProperties", "properties", "required")
        }
        # The provider gets an inline item schema. The local contract additionally
        # checks each shape's geometry before the board can be changed.
        item = board.schema("diagram-item")
        fields = dict(step["properties"])
        fields["items"] = {
            **fields["items"],
            "items": {
                k: item[k] for k in ("type", "additionalProperties", "properties", "required")
            },
        }
        properties["change"]["properties"] = fields
        description += (
            METHOD_HELP
            + ARRANGE_HELP
            + NUMBER_LINE_HELP
            + ANSWER_HELP
            + CHOICE_HELP
            + INPUT_HELP
            + BOARD_HELP
            + _routes_help()
            + board.TOOL_HELP
        )
    properties["kind"] = {**whole["properties"]["kind"], "enum": kinds}
    parameters = {
        key: value
        for key, value in whole.items()
        if not key.startswith("$") and key not in ("allOf", "properties", "description", "title")
    }
    parameters["properties"] = properties
    return {"name": "show", "description": description, "parameters": parameters}


# The screen draws at most 21 ticks of a number line, every ceil(steps / 20)-th
# one (visuals.ts). Past 1000 steps each drawn tick stands for more than 50 of
# the steps asked for, so the line no longer shows its step; a step small
# enough makes the count infinite and the drawing fails.
MAX_STEPS = 1000
# Up to this many steps the screen draws every tick, so a tick named by its
# number (labelRange) is one the student sees.
DRAWN_STEPS = 20
# How near a whole number of steps a number must be to sit on a tick: the
# tolerance of Khan Academy's Perseus (kmath's DEFAULT_TOLERANCE), for a step
# such as a third that no decimal writes exactly.
TICK_TOLERANCE = Fraction(1, 10**9)


def problems(visual: object) -> list[str]:
    """Why this is not a visual a screen can draw. Empty when it is one.

    The model reads only the first, so each one names the field to change.
    """
    found = [_located(error) for error in _validator().iter_errors(visual)]
    if found or not isinstance(visual, dict):
        return found
    return _drawing_problems(visual) or board_answers.problems(visual)


def _located(error: ValidationError) -> str:
    """The contract's message after the field it is about: «hour: 13 is greater…».
    A list too short or too long is also told how many items it takes."""
    where = "".join(
        f"[{key}]" if isinstance(key, int) else f".{key}" for key in error.absolute_path
    )
    message = error.message
    if error.validator in ("minItems", "maxItems"):
        exact = error.schema.get("minItems") == error.schema.get("maxItems")
        bound = "exactly" if exact else "at least" if error.validator == "minItems" else "at most"
        message += f"; give {bound} {error.validator_value}"
    return f"{where.removeprefix('.')}: {message}" if where else message


def _drawing_problems(visual: dict[str, Any]) -> list[str]:
    """What the contract admits and the screen would drop, clamp or fail on."""
    # The model's arguments are parsed with NaN, Infinity and 1e400 allowed; the
    # contract's bounds let NaN through, and the screen cannot parse either.
    if (where := _not_finite(visual, "")) is not None:
        return [f"{where}: write a finite number."]
    kind = visual["kind"]
    if kind == "exercise":
        return board_choices.drawing_problems(visual)
    if kind in arrange.KINDS:
        return arrange.problems(visual)
    if kind == "number_line":
        return _number_line_problems(visual)
    if kind == "table":
        columns = len(visual["headers"])
        for index, row in enumerate(visual["cells"]):
            if len(row) > columns:
                # The screen cuts a row at the last header.
                return [f"cells[{index}]: more cells than headers; give one cell per header."]
    if kind == "bar_chart" and "series" in visual:
        return _series_problems(visual)
    if kind == "plot":
        return plot.problems(visual)
    if kind == "polygon":
        return _polygon_problems(visual) or _measuring_problems(visual)
    if kind == "coordinate_plane":
        return plane.problems(visual)
    if kind == "label_image":
        return _label_image_problems(visual)
    if kind == "map":
        return _map_problems(visual)
    if kind == "contour":
        for index, segment in enumerate(visual["segments"]):
            if segment["from"] + len(segment["values"]) > visual["count"]:
                return [f"segments[{index}]: runs past count."]
    if kind == "column_operation":
        a, b = visual["operands"]
        if visual["operator"] == "-" and Decimal(a) < Decimal(b):
            return ["The first operand must be at least the second for subtraction."]
        digits = [operand.partition(".") for operand in (a, b)]
        columns = max(len(integer) for integer, _, _ in digits) + max(
            len(fraction) for _, _, fraction in digits
        )
        if visual.get("worked", 0) > columns:
            return ["worked exceeds the number of operand columns."]
    if kind == "long_division":
        columns = len(str(int(visual["dividend"]) // int(visual["divisor"])))
        if visual.get("worked", 0) > columns:
            return ["worked exceeds the number of quotient digits."]
    return []


def _series_problems(visual: dict[str, Any]) -> list[str]:
    """A bar of a chart of two series is named by what both have, never by one
    of them: a bar of the first over the name of the second tells nothing."""
    names = {_as_name(name) for name in visual["series"]}
    for index, bar in enumerate(visual["bars"]):
        if _as_name(bar["label"]) in names:
            return [
                f"bars[{index}].label: {bar['label']!r} is already a series; label each bar by "
                "what both groups have, such as a day or a month. With a single number for each "
                "group, leave series out."
            ]
    return []


def _as_name(text: str) -> str:
    """A name as it is compared: without case, accents or spaces."""
    return "".join(plain(text).split())


def _not_finite(value: object, where: str) -> str | None:
    """Where the first number a screen cannot hold is, or None."""
    if isinstance(value, dict):
        found = (_not_finite(item, f"{where}.{key}") for key, item in value.items())
    elif isinstance(value, list):
        found = (_not_finite(item, f"{where}[{index}]") for index, item in enumerate(value))
    elif isinstance(value, int | float) and not isinstance(value, bool):
        try:
            return None if math.isfinite(value) else where.removeprefix(".")
        except OverflowError:
            # An integer past the largest double, which a screen reads as Infinity.
            return where.removeprefix(".")
    else:
        return None
    return next((place for place in found if place is not None), None)


def _number_line_problems(visual: dict[str, Any]) -> list[str]:
    start, end, step = visual["from"], visual["to"], visual["step"]
    if not end > start:
        return ["to must be greater than from"]
    # Whole steps, as the screen counts them, forgiving a float's rounding (100 by
    # 0.1); in floats, so that a span past the largest double has infinitely many.
    if (float(end) - float(start)) / step + 1e-9 >= MAX_STEPS + 1:
        return [f"step: too small, the line would need over {MAX_STEPS} steps; use a larger step."]
    # The screen leaves out a mark off the line and cuts a jump at its ends.
    for index, mark in enumerate(visual.get("marks", [])):
        if not start <= mark <= end:
            return [f"marks[{index}]: off the line; mark only numbers between from and to."]
    for index, jump in enumerate(visual.get("jumps", [])):
        if not (start <= jump["from"] <= end and start <= jump["to"] <= end):
            return [f"jumps[{index}]: off the line; keep both ends between from and to."]
    if "inequality" in visual and not start <= visual["inequality"]["value"] <= end:
        return ["inequality.value: off the line; put the dot between from and to."]
    if "labelRange" in visual and (found := _label_range_problems(visual)):
        return found
    if "names" in visual:
        if len(visual["names"]) > len(visual.get("marks", [])):
            return ["names: more names than marks; give at most one per mark."]
        if visual.get("jumps"):
            # A name sits above its dot, where the arcs of jumps start and end.
            return ["names: name marks only on a line without jumps."]
    if visual.get("labelStyle", "decimal") != "decimal":
        return _fraction_ticks_problems(visual)
    return []


def _label_range_problems(visual: dict[str, Any]) -> list[str]:
    start, end, step = (_exact(visual[field]) for field in ("from", "to", "step"))
    left, right = visual["labelRange"]
    if not left < right:
        return ["labelRange: write the smaller number first."]
    # The last gap of a line that ends between steps can be too short for two labels.
    if _exact(right) - _exact(left) < step * (1 - TICK_TOLERANCE):
        return ["labelRange: choose two ticks at least a step apart."]
    if (end - start) / step > DRAWN_STEPS:
        return [f"labelRange: needs a line of at most {DRAWN_STEPS} steps; use a larger step."]
    for index, value in enumerate(visual["labelRange"]):
        steps = (_exact(value) - start) / step
        # Khan Academy's Perseus asks its authors to keep these on ticks; here
        # one off a tick is refused, so the line keeps even ticks.
        on_tick = abs(steps - round(steps)) < TICK_TOLERANCE or _exact(value) == end
        if not (start <= _exact(value) <= end and on_tick):
            return [f"labelRange[{index}]: not on a tick; use from plus whole steps, or to."]
    return []


# A fraction label needs every tick to be a fraction a child reads; the screen
# finds it as Khan Academy's Perseus does, within 2^-42 of the number sent.
FRACTION_DENOMINATOR = 100


def _as_fraction(value: float) -> Fraction | None:
    fraction = Fraction(value).limit_denominator(FRACTION_DENOMINATOR)
    return fraction if abs(float(fraction) - value) <= 2**-42 * max(1.0, abs(value)) else None


def _fraction_ticks_problems(visual: dict[str, Any]) -> list[str]:
    """Why a line's ticks cannot be labelled as fractions: from, step and to are
    fractions with a small denominator, and so then is every tick between them."""
    found = {}
    for field in ("from", "step", "to"):
        fraction = _as_fraction(visual[field])
        if fraction is None:
            return [
                f"{field}: not a fraction with a denominator up to {FRACTION_DENOMINATOR}; "
                "write it in full (a third as 0.3333333333333333) or use labelStyle decimal."
            ]
        found[field] = fraction
    common = math.lcm(*(fraction.denominator for fraction in found.values()))
    if common > FRACTION_DENOMINATOR:
        return [
            f"labelStyle: the ticks' common denominator is {common}, over "
            f"{FRACTION_DENOMINATOR}; choose from, step and to with a smaller one."
        ]
    return []


def _polygon_problems(visual: dict[str, Any]) -> list[str]:
    """What the schema cannot say about a polygon: its lengths or corners must close a shape."""
    if "sides" in visual:
        longest = max(visual["sides"])
        if longest >= sum(visual["sides"]) - longest:
            return ["those sides do not make a triangle: the longest is too long"]
    if "points" in visual:
        points = visual["points"]
        if len({tuple(point) for point in points}) < len(points):
            # Often the first corner again at the end, which draws a side of no length.
            return ["points: a corner is repeated; list each corner once, without closing."]
        exact = [(_exact(x), _exact(y)) for x, y in points]
        if all(_turn(exact[0], exact[1], corner) == 0 for corner in exact[2:]):
            return ["those points do not make a shape: they are in a line"]
        if _crosses(exact):
            return ["points: the sides cross; list the corners in order around the shape."]
        # Twice the area, by the shoelace rule: zero when the corners are in a line.
        doubled = sum(
            x1 * y2 - x2 * y1
            for (x1, y1), (x2, y2) in zip(points, points[1:] + points[:1], strict=True)
        )
        if abs(doubled) < 1e-9:
            return ["those points do not make a shape: they are in a line"]
    sides = visual.get("regular") or len(visual.get("sides") or visual["points"])
    if len(visual.get("labels", [])) > sides:
        # The screen writes one label per side and leaves the rest out.
        return [f"labels: more labels than the {sides} sides; give at most one per side."]
    return []


def _side_lengths(visual: dict[str, Any]) -> list[float] | None:
    """A polygon's sides in its own units, numbered as its labels are; None
    when it has no units: a regular one drawn without the length of its side."""
    if "sides" in visual:
        return [float(side) for side in visual["sides"]]
    if "points" in visual:
        points = visual["points"]
        return [math.dist(a, b) for a, b in zip(points, points[1:] + points[:1], strict=True)]
    return [float(visual["side"])] * visual["regular"] if "side" in visual else None


def _measuring_problems(visual: dict[str, Any]) -> list[str]:
    """A ruler or a protractor on a polygon must find the side or corner it is put on."""
    ruler, protractor = visual.get("ruler"), visual.get("protractor")
    lengths = _side_lengths(visual)
    count = visual.get("regular") or len(visual.get("sides") or visual["points"])
    if ruler is not None:
        side = ruler.get("side", 1)
        if lengths is None:
            # A regular polygon is drawn to fit the board; only its side gives it units.
            return ["ruler: give the polygon its side, so the ruler has its units."]
        if side > count:
            return [f"ruler.side: the polygon has {count} sides."]
        if ruler["length"] < lengths[side - 1] - 1e-9:
            # Too short to measure the side it lies along.
            return [
                f"ruler.length: shorter than side {side}; make it at least "
                f"{math.ceil(lengths[side - 1] - 1e-9)}."
            ]
    if protractor is not None and protractor.get("corner", 1) > count:
        return [f"protractor.corner: the polygon has {count} corners."]
    return []


def _label_image_problems(visual: dict[str, Any]) -> list[str]:
    """Shapes the screen can draw, and markers it can number apart."""
    for index, item in enumerate(visual["shapes"]):
        shape, points = item["shape"], item["points"]
        if shape == "text":
            if len(points) != 1 or "label" not in item:
                return [f"shapes[{index}]: a text takes one point and a label."]
            continue
        if "label" in item:
            return [f"shapes[{index}]: only a text takes a label; write it as a text."]
        if shape == "stroke" and len(points) < 2:
            return [f"shapes[{index}]: a stroke takes two points or more."]
        if shape != "stroke" and len(points) != 2:
            return [f"shapes[{index}]: a {shape} takes two points."]
        if shape in ("box", "ellipse") and (
            points[0][0] == points[1][0] or points[0][1] == points[1][1]
        ):
            # Opposite corners on one line draw a box or an ellipse of no size.
            return [f"shapes[{index}]: points are opposite corners; give them another x and y."]
        if len({tuple(point) for point in points}) < 2:
            return [f"shapes[{index}]: the points are all the same."]
    markers = visual["markers"]
    for index, marker in enumerate(markers):
        for other in range(index):
            near = markers[other]
            if math.dist((marker["x"], marker["y"]), (near["x"], near["y"])) < MARKERS_APART:
                return [
                    f"markers[{index}]: too near marker {other + 1}; keep markers "
                    f"{MARKERS_APART} apart."
                ]
    return []


Exact = int | Fraction


@cache
def maps() -> dict[str, Any] | None:
    """The content package's maps (contracts/content/maps.v1.schema.json), if it has any."""
    directory = os.environ.get("AULE_CONTENT_DIR")
    path = Path(directory) / "maps" / "maps.json" if directory else None
    return json.loads(path.read_text(encoding="utf-8")) if path and path.is_file() else None


def _inside(place: dict[str, Any], frame: list[float]) -> bool:
    west, south, east, north = frame
    longitude, latitude = place["at"]
    return west <= longitude <= east and south <= latitude <= north


def _routes_help() -> str:
    """The reviewed routes and the maps that hold every stop, so the tutor draws one when asked."""
    known = maps()
    if known is None or not known["routes"]:
        return ""
    at = {place["es"]: place for place in known["places"]}
    told = []
    for route in known["routes"]:
        whole = [
            name
            for name, drawn in known["maps"].items()
            if all(_inside(at[stop], drawn["frame"]) for stop in route["places"])
        ]
        told.append(f"{route['name']} ({', '.join(whole)}): {', '.join(route['places'])}")
    return (
        " Asked for one of these journeys, set route: true with its places in this order "
        f"(on a smaller map, only its stops there): {'; '.join(told)}."
    )


def _map_problems(visual: dict[str, Any]) -> list[str]:
    """A place that is not on this map, or a route nobody reviewed: told with what there is."""
    known = maps()
    if known is None or visual["map"] not in known["maps"]:
        return ["map: there is no such map here. Explain without one."]
    frame = known["maps"][visual["map"]]["frame"]
    if any(field in visual for field in ("divided", "area", "divisions")):
        listed = known.get("divisions", {}).get("departments", [])
        departments = {plain(one["es"]): one for one in listed}
        if not departments:
            return ["divided, area, divisions: this map has no departments here. Leave them out."]
        among = departments
        if "area" in visual:
            area = departments.get(plain(visual["area"]))
            if area is None:
                names = ", ".join(one["es"] for one in departments.values())
                return [f"area: not a department. Use one of: {names}."]
            frame = area["frame"]
            among = {plain(one["es"]): one for one in area["provinces"]}
        picked = [plain(name) for name in visual.get("divisions", [])]
        for index, name in enumerate(picked):
            if name not in among:
                names = ", ".join(one["es"] for one in among.values())
                return [f"divisions[{index}]: not on this map. Use only: {names}."]
            if name in picked[:index]:
                return [f"divisions[{index}]: already marked."]
    if "relief" in visual or "rivers" in visual:
        rivers = [one["es"] for one in known.get("physical", {}).get("rivers", [])]
        if not rivers:
            return ["relief, rivers: this map has neither here. Leave them out."]
        flows = [plain(name) for name in visual.get("rivers", [])]
        for index, name in enumerate(flows):
            if name not in map(plain, rivers):
                return [f"rivers[{index}]: not on this map. Use only: {', '.join(rivers)}."]
            if name in flows[:index]:
                return [f"rivers[{index}]: already marked."]
    inside: dict[str, str] = {}
    for place in known["places"]:
        if _inside(place, frame):
            inside.update({plain(place["es"]): place["es"], plain(place["en"]): place["es"]})
    chosen: list[str] = []
    for index, name in enumerate(visual.get("places", [])):
        place = inside.get(plain(name))
        if place is None:
            names = ", ".join(dict.fromkeys(inside.values()))
            return [f"places[{index}]: not on this map. Use only: {names}."]
        if place in chosen:
            return [f"places[{index}]: already marked."]
        chosen.append(place)
    if visual.get("route") and route_of(chosen) is None:
        routes = "; ".join(f"{r['name']}: {', '.join(r['places'])}" for r in known["routes"])
        return [f"route: not a reviewed route. Leave route out, or use one of these: {routes}."]
    return []


def route_of(places: list[str]) -> dict[str, Any] | None:
    """The reviewed route these places follow, all of it or some of its stops in order."""
    known = maps() or {"places": [], "routes": []}
    spanish = {plain(place["en"]): plain(place["es"]) for place in known["places"]}
    named = [spanish.get(plain(place), plain(place)) for place in places]
    for route in known["routes"]:
        stops = iter([plain(stop) for stop in route["places"]])
        if len(named) > 1 and all(place in stops for place in named):
            return route
    return None


def map_facts(visual: dict[str, Any]) -> str:
    """What the content says of what a map draws, for the tutor to teach from."""
    if visual.get("kind") != "map":
        return ""
    if visual.get("route"):
        facts = (route_of(list(visual["places"])) or {}).get("facts", "")
        return f"What was reviewed about this route: {facts}" if facts else ""
    if "divisions" not in visual and "places" not in visual:
        departments = (maps() or {}).get("divisions", {}).get("departments", [])
        shown = departments if visual.get("divided") else []
        if "area" in visual:
            shown = next(
                one["provinces"] for one in departments if plain(one["es"]) == plain(visual["area"])
            )
        # The student sees the numbers, and may answer with one.
        if shown:
            numbers = ", ".join(f"{n} {one['es']}" for n, one in enumerate(shown, 1))
            return f"Numbered on it: {numbers}."
    if visual.get("relief") or "rivers" in visual:
        physical = (maps() or {})["physical"]
        said = []
        if visual.get("relief"):
            steps = ", ".join(str(one["from"]) for one in physical["relief"])
            said.append(
                f"The shades are altitudes, darker the higher, from {steps} metres. They are not "
                "the limits of costa, sierra and selva: do not say so."
            )
        if "rivers" not in visual:
            names = ", ".join(one["es"] for one in physical["rivers"])
            said.append(f"Its rivers have no names on it: {names}. To name some, use rivers.")
        return " ".join(said)
    return ""


def _exact(coordinate: float) -> Exact:
    # A float is a binary fraction, so this is its exact value: a corner that
    # lies on another side is found however the coordinates are written.
    if isinstance(coordinate, int) or coordinate.is_integer():
        return int(coordinate)
    return Fraction(coordinate)


def _turn(a: tuple[Exact, Exact], b: tuple[Exact, Exact], c: tuple[Exact, Exact]) -> int:
    """Which way a → b → c turns: 1 left, -1 right, 0 straight on or back."""
    cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    return (cross > 0) - (cross < 0)


def _crosses(corners: list[tuple[Exact, Exact]]) -> bool:
    """Whether the outline touches itself anywhere but where one side meets the next."""
    n = len(corners)
    sides = [(corners[i], corners[(i + 1) % n]) for i in range(n)]
    for i, (a, b) in enumerate(sides):
        c = sides[(i + 1) % n][1]
        # The next side goes straight back along this one.
        back = (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0
        if back and _turn(a, b, c) == 0:
            return True
        for j in range(i + 2, n - (i == 0)):
            if _meet(a, b, *sides[j]):
                return True
    return False


def _meet(
    p: tuple[Exact, Exact], q: tuple[Exact, Exact], r: tuple[Exact, Exact], s: tuple[Exact, Exact]
) -> bool:
    """Whether the segments pq and rs share a point, their ends included."""
    d1, d2, d3, d4 = _turn(r, s, p), _turn(r, s, q), _turn(p, q, r), _turn(p, q, s)
    if d1 * d2 < 0 and d3 * d4 < 0:
        return True
    return any(
        turn == 0 and _between(start, end, point)
        for turn, start, end, point in ((d1, r, s, p), (d2, r, s, q), (d3, p, q, r), (d4, p, q, s))
    )


def _between(a: tuple[Exact, Exact], b: tuple[Exact, Exact], c: tuple[Exact, Exact]) -> bool:
    """Whether c, in line with a and b, lies on the segment between them."""
    return min(a[0], b[0]) <= c[0] <= max(a[0], b[0]) and min(a[1], b[1]) <= c[1] <= max(a[1], b[1])


def lines_of(visual: dict[str, Any]) -> list[str]:
    """Every text the student would read, each as it stands on the screen."""
    words: list[str] = []

    def collect(value: object) -> None:
        if isinstance(value, str):
            words.append(value)
        elif isinstance(value, list):
            for item in value:
                collect(item)
        elif isinstance(value, dict):
            for key, item in value.items():
                if key != "kind":
                    collect(item)

    collect(visual)
    return words


def text_of(visual: dict[str, Any]) -> str:
    """Every word the student would read, for the gate on what the tutor says."""
    return " ".join(lines_of(visual))
