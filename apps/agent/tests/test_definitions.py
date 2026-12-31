"""What the package's source defines."""

import ast
from collections import Counter
from collections.abc import Iterator
from pathlib import Path

import pytest

import aule_agent

SOURCE = Path(aule_agent.__file__).parent


def defined_twice(source: str) -> Iterator[str]:
    """The functions a module or a class defines again under the same name, so that
    only the last one is ever called. A decorated one may (a property's setter)."""
    for scope in ast.walk(ast.parse(source)):
        if isinstance(scope, ast.Module | ast.ClassDef):
            names = Counter(
                one.name
                for one in scope.body
                if isinstance(one, ast.FunctionDef | ast.AsyncFunctionDef)
                and not one.decorator_list
            )
            yield from (name for name, times in names.items() if times > 1)


# Regression: #922, a second `_read` in the board's module and a second `_owes` in the
# tutor's took the place of the first. Ruff's F811 passes over a name that begins with "_".
@pytest.mark.parametrize(
    "path", sorted(SOURCE.rglob("*.py")), ids=lambda path: str(path.relative_to(SOURCE))
)
def test_no_function_takes_the_place_of_another(path):
    assert list(defined_twice(path.read_text(encoding="utf-8"))) == []


def test_a_function_defined_twice_is_found_and_a_propertys_setter_is_not():
    twice = "def _a(): ...\nclass B:\n    def _c(self): ...\n    async def _c(self): ...\n"
    setter = (
        "class B:\n    @property\n    def c(self): ...\n    @c.setter\n    def c(self, to): ...\n"
    )
    assert list(defined_twice(twice + "def _a(b): ...\n")) == ["_a", "_c"]
    assert list(defined_twice(setter)) == []
