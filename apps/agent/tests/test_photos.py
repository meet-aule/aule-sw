"""A photo the student chose arrives as its pixels; only the contract's size is taken."""

import json
import threading
from pathlib import Path

import pytest

from aule_agent.photos import MAX_SIDE, Photos, size_of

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


# Regression: #492, a photo is up to 1024 pixels a side, and was read for faces on the event loop.
async def test_a_chosen_photo_is_covered_off_the_event_loop():
    covered_in = []

    def cover(frame):
        covered_in.append(threading.get_ident())
        return frame

    photos = Photos(room=None, cover=cover)
    photos._latest = ("stream-1", "the page")

    assert await photos.take("stream-1", 0.5) == "the page"
    assert covered_in and covered_in != [threading.get_ident()]
    # Handed out once.
    assert await photos.take("stream-1", 0.05) is None
