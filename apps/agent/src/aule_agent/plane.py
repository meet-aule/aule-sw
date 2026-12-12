"""The coordinate plane: what the contract admits and a screen still cannot draw.

A ``coordinate_plane`` visual (contracts/visuals/visual.v1.schema.json) is a
grid with axes and fixed figures, as Khan Academy's Perseus interactive graph
draws them with its locked figures. The schema bounds each number; this module
checks what needs two of them at once (a range's ends, a figure inside the
range, a polygon that closes) and reads a function's equation with the same
grammar the page draws it with (apps/playground/web/src/visuals/expression.ts),
so the model is told what to fix before anything reaches a screen.
"""

import math
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

# What the screen draws when the plane leaves it out: the first quadrant, as a
# primary-school exercise has it (Perseus's default is -10 to 10).
DEFAULT_RANGE = ((0.0, 10.0), (0.0, 10.0))
DEFAULT_STEP = (1.0, 1.0)
# Past 40 ticks or grid lines on an axis, the lines on a phone are under 4 px apart.
MAX_LINES = 40
# How many places a function is sampled at to find whether any of it shows.
SAMPLES = 400

Number = int | float
Pair = tuple[float, float]


# --- The equation ---------------------------------------------------------------

FUNCTIONS: dict[str, Callable[[float], float]] = {
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "sqrt": math.sqrt,
    "abs": abs,
    "ln": math.log,
    "log": math.log10,
    "exp": math.exp,
}
CONSTANTS = {"pi": math.pi, "π": math.pi, "e": math.e}
# Longest first, so «sqrt» is not read as letters and «exp» not as «e» then «xp».
WORDS = ("sqrt", "sin", "cos", "tan", "abs", "exp", "log", "ln", "pi", "π", "e")
MAX_DEPTH = 16
MAX_NODES = 64


class EquationError(ValueError):
    """What is wrong with an equation, said so the model can fix it."""


@dataclass(frozen=True)
class Node:
    op: str
    value: float = 0.0
    name: str = ""
    left: "Node | None" = None
    right: "Node | None" = None


Token = tuple[str, Any]


def _tokens(source: str, variable: str) -> list[Token]:
    other = "y" if variable == "x" else "x"
    text = source.lower().translate(
        str.maketrans({"−": "-", "–": "-", "×": "*", "·": "*", "÷": "/"})
    )
    found: list[Token] = []
    i = 0
    while i < len(text):
        c = text[i]
        if c.isspace():
            i += 1
            continue
        number = re.match(r"\d+(\.\d+)?|\.\d+", text[i:], re.ASCII)
        if number:
            found.append(("number", float(number.group())))
            i += len(number.group())
            continue
        if c in "+-*/^()|":
            found.append(("symbol", c))
            i += 1
            continue
        letters = re.match(r"[a-zπ]+", text[i:])
        if not letters:
            raise EquationError(f'unexpected "{c}"')
        run = letters.group()
        while run:
            word = (
                variable
                if run.startswith(variable)
                else next((w for w in WORDS if run.startswith(w)), None)
            )
            if word is None:
                if run.startswith(other):
                    raise EquationError(f"uses {other}; write it in {variable}")
                raise EquationError(f'unknown name "{letters.group()}"')
            found.append(("word", word))
            run = run[len(word) :]
        i += len(letters.group())
    return found


class _Parser:
    def __init__(self, tokens: list[Token], variable: str) -> None:
        self.tokens = tokens
        self.variable = variable
        self.at = 0
        self.nodes = 0
        self.bars = 0

    def peek(self) -> Token | None:
        return self.tokens[self.at] if self.at < len(self.tokens) else None

    def symbol(self, token: Token | None, symbol: str) -> bool:
        return token is not None and token == ("symbol", symbol)

    def node(self, made: Node, depth: int) -> Node:
        self.nodes += 1
        if self.nodes > MAX_NODES:
            raise EquationError("too long")
        if depth > MAX_DEPTH:
            raise EquationError("too deeply nested")
        return made

    def expression(self, depth: int) -> Node:
        left = self.term(depth)
        while (token := self.peek()) is not None and token in (("symbol", "+"), ("symbol", "-")):
            self.at += 1
            left = self.node(Node(token[1], left=left, right=self.term(depth)), depth)
        return left

    def starts_factor(self, token: Token | None) -> bool:
        # A product may leave out its sign before a name, a bracket or an opening
        # bar: 2x, 3(x + 1), 2|x|. Never before a number, so «x2» is a mistake.
        return token is not None and (
            token[0] == "word"
            or token == ("symbol", "(")
            or (token == ("symbol", "|") and not self.bars)
        )

    def term(self, depth: int) -> Node:
        left = self.factor(depth)
        while True:
            token = self.peek()
            if token in (("symbol", "*"), ("symbol", "/")):
                assert token is not None
                self.at += 1
                left = self.node(Node(token[1], left=left, right=self.factor(depth)), depth)
            elif self.starts_factor(token):
                left = self.node(Node("*", left=left, right=self.factor(depth)), depth)
            else:
                return left

    def factor(self, depth: int) -> Node:
        # A sign binds less than a power, so -x^2 is -(x^2), as in school.
        if self.symbol(self.peek(), "-"):
            self.at += 1
            return self.node(Node("negate", left=self.factor(depth + 1)), depth)
        if self.symbol(self.peek(), "+"):
            self.at += 1
            return self.factor(depth + 1)
        base = self.primary(depth)
        if not self.symbol(self.peek(), "^"):
            return base
        self.at += 1
        return self.node(Node("^", left=base, right=self.factor(depth + 1)), depth)

    def closing(self, symbol: str) -> None:
        if not self.symbol(self.peek(), symbol):
            raise EquationError(
                "a bar | is not closed" if symbol == "|" else "a bracket is not closed"
            )
        self.at += 1

    def primary(self, depth: int) -> Node:
        token = self.peek()
        if token is None:
            raise EquationError("ends too soon")
        self.at += 1
        kind, value = token
        if kind == "number":
            return self.node(Node("number", value=value), depth)
        if kind == "word":
            if value == self.variable:
                return self.node(Node("variable"), depth)
            if value in CONSTANTS:
                return self.node(Node("number", value=CONSTANTS[value]), depth)
            if not self.symbol(self.peek(), "("):
                raise EquationError(f"{value} needs brackets, such as {value}({self.variable})")
            self.at += 1
            arg = self.expression(depth + 1)
            self.closing(")")
            return self.node(Node("call", name=value, left=arg), depth)
        if value == "(":
            inner = self.expression(depth + 1)
            self.closing(")")
            return inner
        if value == "|":
            self.bars += 1
            inner = self.expression(depth + 1)
            self.bars -= 1
            self.closing("|")
            return self.node(Node("call", name="abs", left=inner), depth)
        if value == ")":
            raise EquationError("a bracket closes that was not opened")
        raise EquationError(f'"{value}" is missing a number before it')


def parse(source: str, variable: str = "x") -> Node:
    """The tree of an equation's right side. Raises EquationError saying what is wrong."""
    other = "y" if variable == "x" else "x"
    # «y = 2x + 1» is the same as «2x + 1»: the left side may name the other variable.
    side = re.sub(rf"^\s*{other}\s*=", "", source, count=1, flags=re.IGNORECASE)
    if "=" in side:
        raise EquationError(f"write only the right side, in {variable}")
    tokens = _tokens(side, variable)
    if not tokens:
        raise EquationError("empty")
    parser = _Parser(tokens, variable)
    tree = parser.expression(0)
    if parser.at < len(tokens):
        if tokens[parser.at] == ("symbol", ")"):
            raise EquationError("a bracket closes that was not opened")
        raise EquationError("two values in a row; join them with a sign")
    return tree


def _evaluate(tree: Node, value: float) -> float:
    op = tree.op
    if op == "number":
        return tree.value
    if op == "variable":
        return value
    assert tree.left is not None
    left = _evaluate(tree.left, value)
    if op == "negate":
        return -left
    if op == "call":
        return float(FUNCTIONS[tree.name](left))
    assert tree.right is not None
    right = _evaluate(tree.right, value)
    if op == "+":
        return left + right
    if op == "-":
        return left - right
    if op == "*":
        return left * right
    if op == "/":
        return left / right
    return math.pow(left, right)


def evaluate(tree: Node, value: float) -> float:
    """The function's value at ``value``; NaN where it has none, as on the page."""
    try:
        result = _evaluate(tree, value)
    except (ValueError, ZeroDivisionError, OverflowError):
        # Python raises where JavaScript gives NaN or ±Infinity; the page draws
        # neither, so they are the same here.
        return math.nan
    return result if math.isfinite(result) else math.nan


# --- The plane ------------------------------------------------------------------


def _pair(value: object, default: Pair) -> Pair:
    if isinstance(value, list) and len(value) == 2:
        return float(value[0]), float(value[1])
    return default


def settings(visual: dict[str, Any]) -> tuple[tuple[Pair, Pair], Pair, Pair]:
    """The plane's range, tick step and grid step, with the screen's defaults."""
    plane = visual.get("plane", {})
    raw = plane.get("range")
    ranges = (
        (_pair(raw[0], DEFAULT_RANGE[0]), _pair(raw[1], DEFAULT_RANGE[1])) if raw else DEFAULT_RANGE
    )
    step = _pair(plane.get("step"), DEFAULT_STEP)
    return ranges, step, _pair(plane.get("gridStep"), step)


def _inside(point: list[Number], ranges: tuple[Pair, Pair]) -> bool:
    (x0, x1), (y0, y1) = ranges
    return x0 <= point[0] <= x1 and y0 <= point[1] <= y1


def problems(visual: dict[str, Any]) -> list[str]:
    """What a screen could not draw of a plane the contract admits; empty when it can."""
    ranges, step, grid = settings(visual)
    for axis, ((start, end), tick, line) in enumerate(zip(ranges, step, grid, strict=True)):
        if not end > start:
            return [f"plane.range[{axis}]: the end must be greater than the start."]
        for name, every in (("step", tick), ("gridStep", line)):
            if (end - start) / every > MAX_LINES + 1e-9:
                return [
                    f"plane.{name}[{axis}]: too small, over {MAX_LINES} lines on that axis; "
                    "use a larger one."
                ]
    (x0, x1), (y0, y1) = ranges
    bounds = f"x from {x0:g} to {x1:g} and y from {y0:g} to {y1:g}"
    for index, figure in enumerate(visual["figures"]):
        where = f"figures[{index}]"
        if "coord" in figure and not _inside(figure["coord"], ranges):
            return [f"{where}.coord: outside the plane; keep {bounds}, or widen plane.range."]
        if "points" in figure:
            if found := _points_problems(figure, where, ranges, bounds):
                return [found]
        if figure["type"] == "function":
            if found := _function_problem(figure, where, ranges):
                return [found]
    return []


def _points_problems(
    figure: dict[str, Any], where: str, ranges: tuple[Pair, Pair], bounds: str
) -> str | None:
    from . import visuals

    points = figure["points"]
    if not all(_inside(point, ranges) for point in points):
        return f"{where}.points: a point is outside the plane; keep {bounds}, or widen plane.range."
    if len({tuple(point) for point in points}) < len(points):
        return f"{where}.points: a point is repeated; give different points."
    if figure["type"] != "polygon":
        return None
    exact = [(visuals._exact(x), visuals._exact(y)) for x, y in points]
    if all(visuals._turn(exact[0], exact[1], corner) == 0 for corner in exact[2:]):
        return f"{where}.points: the corners are in a line; they make no shape."
    if visuals._crosses(exact):
        return f"{where}.points: the sides cross; list the corners in order around the shape."
    return None


def _function_problem(figure: dict[str, Any], where: str, ranges: tuple[Pair, Pair]) -> str | None:
    axis = figure.get("axis", "x")
    try:
        tree = parse(figure["equation"], axis)
    except EquationError as error:
        return f"{where}.equation: {error}."
    along, across = ranges if axis == "x" else ranges[::-1]
    start, end = _pair(figure.get("domain"), along)
    if not end > start:
        return f"{where}.domain: the end must be greater than the start."
    start, end = max(start, along[0]), min(end, along[1])
    if not end > start:
        return f"{where}.domain: outside the plane; keep it within plane.range."
    # Some of the curve must show: a value inside the plane somewhere it is drawn.
    for i in range(SAMPLES + 1):
        value = evaluate(tree, start + (end - start) * i / SAMPLES)
        if across[0] <= value <= across[1]:
            return None
    return f"{where}.equation: none of the curve is inside the plane; change plane.range."
