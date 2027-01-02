"""Every pattern of the package ends soon, whatever it is given. One that has two ways to take
the same space tries them all when it fails, and nothing else runs in the process meanwhile: a
long chain of sums stopped the tutor so (``test_a_long_chain``). Each pattern is given here
what it repeats, many times, and an end that it does not take."""

import ast
import builtins
import importlib
import inspect
import pkgutil
import random
import re
from collections.abc import Iterator
from heapq import nlargest
from math import inf
from re import _constants as sre
from re import _parser as parser
from time import perf_counter

import pytest
from test_a_long_chain import TooLong, at_most

import aule_agent
from aule_agent import claims

# A text, and one twice as long: as much as a student may type.
CHARS, TWICE = 250, 500
# What takes four times longer with the second grows with the square of the text, and eight
# times with the cube, in any machine. None may pass this.
TIMES_LONGER = 6
# In less than this nobody waits, however it grows.
MATTERS = 0.01
# What is stopped, as it may never end.
SECONDS = 0.5
# How many times each thing that a pattern repeats is made up.
TRIES = 8
MODULES = [
    module.name
    for module in pkgutil.walk_packages(aule_agent.__path__, "aule_agent.")
    if not module.name.endswith("__main__")
]
# Another pattern, compiled again.
GIVEN = {"name.pattern", "named.pattern"}


# --- the patterns of a module ------------------------------------------------------


class _Names(dict):
    """The names a pattern built in a function is made of: the module's, and a word for each
    that only the function has."""

    def __init__(self, module, language):
        super().__init__(vars(module), language=language)

    def __missing__(self, name):
        if hasattr(builtins, name):
            raise KeyError(name)
        return "cosa"


def _held(value: object, depth: int = 0) -> Iterator[re.Pattern]:
    if isinstance(value, re.Pattern):
        yield value
    elif depth < 5 and isinstance(value, (tuple, list, set, frozenset, dict)):
        for one in value.values() if isinstance(value, dict) else value:
            yield from _held(one, depth + 1)


def patterns(module) -> dict[re.Pattern, str]:
    """Those the module holds, by name, and those its functions build, by line."""
    found = {one: name for name, value in vars(module).items() for one in _held(value)}
    for node in ast.walk(ast.parse(inspect.getsource(module))):
        if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)):
            continue
        if ast.unparse(node.func.value) != "re" or node.func.attr == "escape" or not node.args:
            continue
        if ast.unparse(node.args[0]) in GIVEN:
            continue
        code = compile(ast.Expression(node.args[0]), module.__name__, "eval")
        for language in ("es", "en"):
            built = re.compile(eval(code, _Names(module, language)))
            if all(built.pattern != one.pattern for one in found):
                found[built] = f"line {node.lineno}"
    return found


# --- what each is given ------------------------------------------------------------

SOME = " a3.,?!x\nñz-:/"


def _one_of(items, rng: random.Random) -> str:
    """A character of a class: one of its own, and of many for «anything but»."""
    op, value = rng.choice(items)
    if items[0][0] is sre.NEGATE or op is sre.CATEGORY:
        it = re.compile(f"[{''.join(map(_written, items))}]")
        return rng.choice([char for char in SOME if it.match(char)] or ["¬"])
    return chr(value if op is sre.LITERAL else rng.choice(value))


def _written(item) -> str:
    op, value = item
    if op is sre.NEGATE:
        return "^"
    if op is sre.CATEGORY:
        letter = {"DIGIT": "d", "SPACE": "s", "WORD": "w"}[str(value).rsplit("_", 1)[1]]
        return "\\" + (letter.upper() if "_NOT_" in str(value) else letter)
    return "-".join(re.escape(chr(one)) for one in (value if op is sre.RANGE else (value,)))


def _sample(tree, rng: random.Random) -> str:
    """Something that ``tree`` may take, as if nothing was asked around it."""
    said = ""
    for op, value in tree:
        if op is sre.LITERAL:
            said += chr(value)
        elif op is sre.NOT_LITERAL:
            said += rng.choice([char for char in SOME if char != chr(value)])
        elif op is sre.ANY:
            said += rng.choice("a 3.")
        elif op is sre.IN:
            said += _one_of(value, rng)
        elif op is sre.BRANCH:
            said += _sample(rng.choice(value[1]), rng)
        elif op in (sre.SUBPATTERN, sre.ATOMIC_GROUP):
            said += _sample(value[3] if op is sre.SUBPATTERN else value, rng)
        elif op in REPEATS:
            least, most, each = value
            times = rng.choice([least, min(most, least + 1), min(most, least + 1)])
            said += "".join(_sample(each, rng) for _ in range(times))
    return said


REPEATS = (sre.MAX_REPEAT, sre.MIN_REPEAT, sre.POSSESSIVE_REPEAT)


def _repeated(tree, rng: random.Random, before: str = "") -> Iterator[tuple[str, str]]:
    """Each thing in ``tree`` that repeats without end, and what may come before it."""
    for op, value in tree:
        inside = []
        if op is sre.BRANCH:
            inside = value[1]
        elif op is sre.SUBPATTERN:
            inside = [value[3]]
        elif op is sre.ATOMIC_GROUP:
            inside = [value]
        elif op in (sre.ASSERT, sre.ASSERT_NOT) and value[0] > 0:
            inside = [value[1]]
        elif op in REPEATS:
            inside = [value[2]]
            if value[1] > 7:
                yield before, _sample(value[2], rng)
        for part in inside:
            yield from _repeated(part, rng, before)
        before += _sample([(op, value)], rng)


def repeated(pattern: re.Pattern) -> Iterator[tuple[str, str]]:
    """Each thing that ``pattern`` repeats, made up, and what comes before it."""
    rng, given = random.Random(pattern.pattern), set()
    tree = parser.parse(pattern.pattern, pattern.flags)
    for _ in range(TRIES):
        for one in _repeated(tree, rng):
            if one[1] and one not in given:
                given.add(one)
                yield one


def _takes(pattern: re.Pattern, text: str) -> float:
    """How long ``pattern`` tries with ``text``, and no end when it is too long."""
    since = perf_counter()
    try:
        with at_most(SECONDS):
            for _ in pattern.finditer(text):
                pass
            pattern.fullmatch(text)
    except TooLong:
        return inf
    return perf_counter() - since


def too_long(pattern: re.Pattern, matters: float = MATTERS) -> str:
    """What ``pattern`` takes too long to read, "" when it is nothing: what it repeats, many
    times, and an end that it does not take. All of it once, and the slowest again."""

    def takes(made: tuple[str, str, str], chars: int, times: int = 1) -> float:
        before, each, end = made
        text = before + each * (chars // len(each)) + end
        return min(_takes(pattern, text) for _ in range(times))

    def grows(made: tuple[str, str, str]) -> bool:
        longer = takes(made, TWICE, 5)
        return longer > matters and longer > TIMES_LONGER * takes(made, CHARS, 5)

    slowest: list[tuple[float, tuple[str, str, str]]] = []
    for before, each in repeated(pattern):
        for made in ((before, each, "x"), (before, each, "¬")):
            once = takes(made, CHARS)
            if once == inf:
                return "{!r}, {!r} many times and {!r}: it does not end".format(*made)
            slowest = nlargest(3, [*slowest, (once, made)])
    for once, made in slowest:
        # Twice, as another process may take the machine meanwhile.
        if grows(made) and grows(made):
            return "{!r}, {!r} many times and {!r}: {:.4f} s, and {:.4f} s if twice as long".format(
                *made, once, takes(made, TWICE)
            )
    return ""


@pytest.mark.parametrize("name", MODULES)
def test_every_pattern_ends(name):
    module = importlib.import_module(name)
    slow = {where: too_long(pattern) for pattern, where in patterns(module).items()}

    assert {where: text for where, text in slow.items() if text} == {}


def test_none_is_left_out():
    found = patterns(claims).values()

    # One with a name, and those that a function builds as it runs.
    assert "_ITEM" in found and any(where.startswith("line") for where in found)


@pytest.mark.parametrize(
    "pattern",
    [
        # A chain, as the one of a sum was, and spaces that two or three may take.
        r"\(?\s*\d+\s*\)?(?:\s*(?:\+|más)\s*\(?\s*\d+\s*\)?)+\.",
        r"no creo que (?:\d+(?:\s*(?:\+|más)\s*)+)+\d+ sea",
        r"\s*,?\s*(?:y\s+)?me da\s+\d",
        r"they have\s+(?P<amount>[^.]+?)\s+left",
    ],
)
def test_one_that_does_not_is_found(pattern):
    # By how it grows alone: how long it takes depends on the machine.
    assert too_long(re.compile(pattern), matters=0)
