"""A photo the student chose arrives as its pixels; only the contract's size is taken."""

import json
from pathlib import Path

import pytest

from aule_agent.photos import MAX_SIDE, size_of

EXAMPLES = Path(__file__).resolve().parents[3] / "contracts/photo/examples"


def test_the_contracts_examples_are_read():
    for example in EXAMPLES.iterdir():
        attributes = json.loads(example.read_text())
        assert size_of(attributes) == (int(attributes["width"]), int(attributes["height"]))


@pytest.mark.parametrize(
    "attributes",
    [
        {},
        {"width": "10"},
        {"width": "0", "height": "10"},
        {"width": "10", "height": str(MAX_SIDE + 1)},
        {"width": "1e3", "height": "10"},
        {"width": " 10", "height": "10"},
        {"width": "10", "height": "10", "name": "tarea.jpg"},
    ],
)
def test_anything_else_is_no_photo(attributes):
    assert size_of(attributes) is None
