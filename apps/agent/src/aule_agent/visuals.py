"""What the tutor shows on the student's screen.

A visual is a small description (an exercise to read, fraction bars, a number
line...) that the screen draws itself. Nothing is generated as an image, so
showing one is immediate and costs nothing to draw. Its shape is fixed by
``contracts/visuals/visual.v1.schema.json``, which is also the schema of the
tutor's ``show`` tool: the model can only ask for what a screen can draw.
"""

import json
from decimal import Decimal
from functools import cache
from typing import Any

from jsonschema import Draft202012Validator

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
    "table needs headers and cells; bar_chart needs bars; rectangle needs width and height; "
    "polygon needs exactly one of regular (number of equal sides, side is their length), "
    "sides (triangle lengths: base, left, right) or points (corners in order). "
    "Labels may replace a length with ? or a name. clock needs hour (1–12); minute and "
    "focusHand (hour or minute) are optional."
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
        hidden.update(field for fields in METHOD_FIELDS.values() for field in fields)
    properties = {
        key: value for key, value in whole["properties"].items() if key not in hidden | {"icon"}
    }
    kinds = [kind for kind in whole["properties"]["kind"]["enum"] if kind not in DRAWN_BY_THE_AGENT]
    if not progressive:
        kinds = [kind for kind in kinds if kind not in METHOD_FIELDS]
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
        description += METHOD_HELP + board.TOOL_HELP
    properties["kind"] = {**whole["properties"]["kind"], "enum": kinds}
    parameters = {
        key: value
        for key, value in whole.items()
        if not key.startswith("$") and key not in ("allOf", "properties", "description", "title")
    }
    parameters["properties"] = properties
    return {"name": "show", "description": description, "parameters": parameters}


def problems(visual: object) -> list[str]:
    """Why this is not a visual a screen can draw. Empty when it is one."""
    found = [error.message for error in _validator().iter_errors(visual)]
    if not found and isinstance(visual, dict) and visual.get("kind") == "number_line":
        if not visual["to"] > visual["from"]:
            found.append("to must be greater than from")
    if not found and isinstance(visual, dict) and visual.get("kind") == "polygon":
        found += _polygon_problems(visual)
    if not found and isinstance(visual, dict):
        kind = visual.get("kind")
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
    return found


def _polygon_problems(visual: dict[str, Any]) -> list[str]:
    """What the schema cannot say about a polygon: its lengths or corners must close a shape."""
    if "sides" in visual:
        longest = max(visual["sides"])
        if longest >= sum(visual["sides"]) - longest:
            return ["those sides do not make a triangle: the longest is too long"]
    if "points" in visual:
        points = visual["points"]
        # Twice the area, by the shoelace rule: zero when the corners are in a line.
        doubled = sum(
            x1 * y2 - x2 * y1
            for (x1, y1), (x2, y2) in zip(points, points[1:] + points[:1], strict=True)
        )
        if abs(doubled) < 1e-9:
            return ["those points do not make a shape: they are in a line"]
    return []


def text_of(visual: dict[str, Any]) -> str:
    """Every word the student would read, for the gate on what the tutor says."""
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
    return " ".join(words)
