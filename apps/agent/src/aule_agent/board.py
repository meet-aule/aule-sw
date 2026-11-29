"""One acknowledged whiteboard step per learner turn. Room memory only."""

from __future__ import annotations

import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from fractions import Fraction
from functools import cache
from typing import Any

from jsonschema import Draft202012Validator

from . import answers, asking
from .closing import plain
from .events import contracts_dir

RPC = "aule.board.v1"
Exchange = Callable[[dict[str, Any]], Awaitable[str]]
RULE = (
    "For a lesson on fraction comparisons or rectangle perimeter, illustrate its current exercise "
    "with show(kind=board_step, change=...). Start with one bar or rectangle. Ask one question "
    "and wait. Leave the drawing in place for feedback. Add a bar or mark for a new step. "
    "A confirmed tap identifies exactly what 'this' means. Name that part and explain it before "
    "asking a teaching question. Follow the exercise's hint rules. Never draw its answer."
)
TOOL_HELP = (
    ' Interactive example: {"kind":"board_step","change":{"action":"start_bars",'
    '"numerator":1,"denominator":2}} draws the first row. add_bar takes the same numbers. '
    "start_rectangle takes width and height in cm. mark takes part: top, right, bottom, left, "
    "or r2c3 for row 2 cell 3 counting from the left."
)


def requests_display(words: str) -> bool:
    text = plain(words)
    programming = re.search(
        r"\b(?:codigo|code|python|javascript|typescript|programacion|sangria|indentation)\b"
        r"|\b(?:print|console\.log)\s*\(",
        text,
    )
    for clause in re.split(r"[.!?]", text):
        if not re.search(r"\b(?:pizarra|whiteboard|board)\b", clause):
            continue
        if not programming and not re.search(
            r"\b(?:opciones|alternativas|options|choices|rectangulo|rectangle|triangulo|triangle|"
            r"ecuacion|equation|sucesion|sequence|terminos|terms|pistas|clues)\b"
            r"|\b(?:datos del problema|problem data|given values)\b",
            clause,
        ):
            continue
        if re.search(
            r"\b(?:sin|without|don't|do not|no (?:uses|muestres))\b[^,;]*"
            r"\b(?:pizarra|whiteboard|board)\b",
            clause,
        ):
            continue
        if re.search(
            r"(?:^|,)\s*¿?\s*(?:por favor[,]? |please )?(?:puedes |podrias |can you |could you )?"
            r"(?:pon(?:er)?|mostrar|muestra(?:me)?|escrib(?:e|ir)|actualiz(?:a|ar)|"
            r"dibuja(?:r)?|draw|show|put|write|update|display)\b",
            clause,
        ):
            return True
    return False


# These short questions are entirely about the tap. More specific follow-ups go
# to the model with the same confirmed selection.
REFERENCE = re.compile(
    r"(?:y )?por ?que (?:est[aeo]|es[aeo])(?: (?:parte|lado|barra|pedazo))?"
    r"(?: (?:quedo|esta|es) (?:sin pintar|sin sombrear|pintad[ao]|sombread[ao])| mide (?:eso|asi))?"
    r"|(?:and )?why (?:is )?(?:this|that)(?: (?:one|part|side|piece|cell))?"
    r"(?: (?:shaded|unshaded|unpainted|blank|not (?:shaded|painted)|that length))?"
)
# Only a question asking for the shaded share of a single whole. Counts, unshaded
# shares, comparisons and multiple rows need the surrounding conversation.
SHADED_SHARE = re.compile(
    r"(?:que fraccion(?: (?:del (?:entero|circulo)|de la (?:barra|pizza|figura)))? "
    r"(?:esta|queda) (?:sombread[ao]|pintad[ao])|"
    r"(?:what fraction|how much)(?: of (?:it|the (?:whole|bar|strip|circle|pizza|figure)))? "
    r"is shaded)"
)
SIDES_ES = {"top": "superior", "right": "derecho", "bottom": "inferior", "left": "izquierdo"}
OPPOSITE = {"left": "right", "right": "left", "top": "bottom", "bottom": "top"}


# A spoken pizza example can reach the voice without a show call. Only draw an
# explicitly stated partition, with no shaded answer or text from the conversation.
SLICE_COUNTS = {
    word: count
    for count, pair in enumerate(
        zip(
            "dos tres cuatro cinco seis siete ocho nueve diez once doce".split(),
            "two three four five six seven eight nine ten eleven twelve".split(),
            strict=True,
        ),
        start=2,
    )
    for word in pair
}
PIZZA_PARTITION = re.compile(
    r"\bpizza\s+(?:(?:(?:esta |se )?(?:cortada|dividida|partida|repartida|divide)\s+)?en"
    r"|(?:(?:(?:is|was) )?(?:cut|sliced|split|divided)\s+)?into|tiene|has|con|with)\s+"
    r"(" + "|".join(SLICE_COUNTS) + r"|1[0-2]|[2-9])\s+(?:equal\s+)?"
    r"(?:porciones|partes|pedazos|rebanadas|tajadas|slices|pieces|parts)\b"
)


def pizza_partition(text: str) -> int | None:
    counts = set()
    for clause in re.split(r"[.!?;:]", plain(text)):
        for match in PIZZA_PARTITION.finditer(clause):
            # A rejected example or a choice of partitions is not a drawing instruction.
            if re.search(
                r"\b(?:no|nunca|not|never|don't|don’t|without|sin)\b", clause[: match.start()]
            ):
                continue
            if re.match(r"\s+(?:o|or)\b", clause[match.end() :]):
                return None
            word = match[1]
            counts.add(int(word) if word.isdigit() else SLICE_COUNTS[word])
    return counts.pop() if len(counts) == 1 else None


@cache
def validator(name: str) -> Draft202012Validator:
    path = contracts_dir() / "board" / f"{name}.v1.schema.json"
    return Draft202012Validator(json.loads(path.read_text(encoding="utf-8")))


def has_part(scene: dict | None, part: str) -> bool:
    if not scene or scene["kind"] == "garden":
        return False
    if scene["kind"] == "rectangle":
        return part in ("top", "right", "bottom", "left")
    # Only IDs admitted by the schema can reach this function.
    if not part.startswith("r") or "c" not in part:
        return False
    row, cell = (int(n) for n in part[1:].split("c"))
    return row <= len(scene["rows"]) and cell <= scene["rows"][row - 1][1]


@dataclass(frozen=True)
class View:
    revision: str
    scene: dict | None
    point: str | None

    @classmethod
    def read(cls, raw: object) -> View | None:
        if not isinstance(raw, dict) or not validator("view").is_valid(raw):
            return None
        scene, point = raw["scene"], raw["point"]
        if scene:
            if scene["kind"] == "garden" and (
                2 * (scene["width"] + scene["height"]) != scene["fence"]
                or scene["width"] > scene["height"]
            ):
                return None
            if any(n > d for n, d in scene.get("rows", [])):
                return None
            if "mark" in scene and not has_part(scene, scene["mark"]):
                return None
        if point and not has_part(scene, point):
            return None
        return cls(raw["revision"], scene, point)

    @property
    def note(self) -> str:
        return self.describe(explain=True)

    def describe(self, *, explain: bool) -> str:
        if self.scene is None:
            return "Interactive board available. No progressive drawing is visible."
        scene = self.scene
        if scene["kind"] == "garden":
            first_length = scene["fence"] // 2 - 2
            description = (
                f"Visible interactive school garden. Fence {scene['fence']} m. "
                f"First design 2 × {first_length} m. Current design "
                f"{scene['width']} × {scene['height']} m. "
                f"Learner prediction: {scene['prediction'] or 'pending'}. "
            )
            if not explain:
                return description
            return description + (
                "Use these measurements. Before prediction, ask which fits more planting space "
                "without giving the areas. The learner changes the slider."
            )
        if scene["kind"] == "rectangle":
            drawing = f"rectangle {scene['width']} cm wide by {scene['height']} cm high"
        else:
            rows = []
            for n, d in scene["rows"]:
                shown = f"{n}/{d}"
                value = str(Fraction(n, d))
                equivalent = f" (equals {value})" if explain and shown != value else ""
                rows.append(f"{shown} shaded{equivalent}")
            arrangement = (
                "circles from left to right"
                if scene["kind"] == "circles"
                else "bars from top to bottom"
            )
            drawing = f"fraction {arrangement}: {', '.join(rows)}"
        selected = self.point or "none"
        grounding = ""
        if self.point and scene["kind"] == "bars":
            row, cell = (int(n) for n in self.point[1:].split("c"))
            n, d = scene["rows"][row - 1]
            selected += f" (row {row}, cell {cell} of {d}, {'shaded' if cell <= n else 'unshaded'})"
            grounding = (
                f"They already pointed. Start your explanation with cell {cell} of row {row}. "
                f"The first {n} of its {d} equal cells are shaded. Use that to explain their cell."
            )
        if self.point and scene["kind"] == "circles":
            row, cell = (int(n) for n in self.point[1:].split("c"))
            n, d = scene["rows"][row - 1]
            selected += (
                f" (circle {row}, slice {cell} of {d}, {'shaded' if cell <= n else 'unshaded'})"
            )
        if self.point and scene["kind"] == "rectangle":
            side = "width" if self.point in ("top", "bottom") else "height"
            selected += f" side ({scene[side]} cm)"
            grounding = (
                f"They already pointed. Start your explanation with the {self.point} side. "
                f"It has the same length as the opposite {OPPOSITE[self.point]} side."
            )
        return (
            f"Visible board: {drawing}. Tutor mark: {scene.get('mark', 'none')}. "
            f"Learner selected: {selected}. {grounding if explain else ''}"
        ).rstrip()

    def fraction_reply(self, last_turn: str, said: str, language: str) -> str:
        if not self.scene or len(rows := self.scene.get("rows", [])) != 1:
            return ""
        question = asking.question(last_turn) or ""
        if not SHADED_SHARE.fullmatch(plain(question).strip("¿? ")):
            return ""
        n, d = rows[0]
        value = answers.brief_fraction(said, language)
        if value is None or value != Fraction(n, d) or value.denominator == d:
            return ""
        a, b = value.numerator, value.denominator
        if language == "en":
            return f"Yes. {n} out of {d} and {a} out of {b} are the same share of the whole."
        return f"Sí. {n} de {d} y {a} de {b} representan la misma parte del entero."

    def reference_reply(self, question: str, language: str, *, identify_only: bool) -> str:
        if not self.point or not self.scene:
            return ""
        words = " ".join(re.findall(r"[a-z0-9]+", plain(question)))
        if not REFERENCE.fullmatch(words):
            return ""
        if self.scene["kind"] == "rectangle":
            other = OPPOSITE[self.point]
            length = self.scene["width" if self.point in ("top", "bottom") else "height"]
            if language == "en":
                line = f"You pointed to the {self.point} side."
                unit = "centimetre" if length == 1 else "centimetres"
                why = f"It measures {length} {unit}, the same as the opposite {other} side."
            else:
                line = f"Señalaste el lado {SIDES_ES[self.point]}."
                unit = "centímetro" if length == 1 else "centímetros"
                why = f"Mide {length} {unit}, igual que el lado opuesto, el {SIDES_ES[other]}."
        elif self.scene["kind"] == "circles":
            row, cell = (int(n) for n in self.point[1:].split("c"))
            _, d = self.scene["rows"][row - 1]
            if language == "en":
                line = f"You pointed to slice {cell} of circle {row}."
                why = f"It is one of {d} equal slices."
            else:
                line = f"Señalaste la porción {cell} del círculo {row}."
                why = f"Es una de sus {d} porciones iguales."
        else:
            row, cell = (int(n) for n in self.point[1:].split("c"))
            shaded = self.scene["rows"][row - 1][0]
            if language == "en":
                line = f"You pointed to part {cell} of bar {row}, counting from the left."
                where = "inside" if cell <= shaded else "outside"
                why = f"The shading ends at part {shaded}, so yours is {where} the shaded group."
                if not shaded:
                    why = "The entire bar is unshaded."
            else:
                line = f"Señalaste la parte {cell} de la barra {row}, contando desde la izquierda."
                where = "dentro" if cell <= shaded else "fuera"
                why = f"El sombreado llega hasta la parte {shaded} y la tuya queda {where}."
                if not shaded:
                    why = "La barra entera está sin pintar."
        return line if identify_only else f"{line} {why}"

    def advance(self, step: object) -> dict:
        if not isinstance(step, dict) or not validator("step").is_valid(step):
            raise ValueError("Use an action with its required numbers or the visible part to mark.")
        action = step["action"]
        if action == "start_rectangle":
            return {"kind": "rectangle", "width": step["width"], "height": step["height"]}
        if action == "mark":
            if not has_part(self.scene, step["part"]):
                raise ValueError("That part is not on the visible board.")
            return {**self.scene, "mark": step["part"]}
        n, d = step["numerator"], step["denominator"]
        if n > d:
            raise ValueError("A bar needs between zero and one whole shaded.")
        if action == "start_bars":
            return {"kind": "bars", "rows": [[n, d]]}
        if not self.scene or self.scene["kind"] != "bars" or len(self.scene["rows"]) >= 4:
            raise ValueError("Add a bar to a visible set with room for another row.")
        return {**self.scene, "rows": [*self.scene["rows"], [n, d]]}

    def from_visual(self, visual: dict) -> dict | None:
        """Project a familiar show call onto the next single change the learner can see."""
        if visual.get("kind") == "rectangle" and visual.get("unit") == "cm":
            dimensions = (visual["width"], visual["height"])
            if not all(isinstance(n, int) and 1 <= n <= 50 for n in dimensions):
                return None
            if (
                self.scene
                and self.scene["kind"] == "rectangle"
                and dimensions == (self.scene["width"], self.scene["height"])
            ):
                return {}
            return {
                "action": "start_rectangle",
                "width": visual["width"],
                "height": visual["height"],
            }
        if visual.get("kind") != "fraction_bars":
            return None
        rows = [[f["numerator"], f["denominator"]] for f in visual["fractions"]]
        current = self.scene["rows"] if self.scene and self.scene["kind"] == "bars" else []
        if rows == current[: len(rows)]:
            return {}
        next_index = len(current) if current and rows[: len(current)] == current else 0
        n, d = rows[next_index]
        if n > d or d > 12:
            return None
        return {"action": "add_bar" if current else "start_bars", "numerator": n, "denominator": d}


async def exchange(call: Exchange, message: dict) -> dict:
    """A missing/older screen, disconnection or lost acknowledgement leaves the voice usable."""
    try:
        raw = await call(message)
        if len(raw) <= 2048:
            response = json.loads(raw)
            if isinstance(response, dict):
                return response
    except Exception:
        # RPC errors can contain remote-provided text. Never log them or send them to the model.
        pass
    return {}
