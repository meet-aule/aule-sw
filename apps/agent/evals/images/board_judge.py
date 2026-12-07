#!/usr/bin/env python3
"""Do the board's words, its drawing and the tutor's voice name the same things?

In a paid session on 2026-12-04 the board's text said the child was counting
dinosaurs while the drawing showed balls and the tutor talked of balls; the
child was confused (AUL-7). The browser evaluation
(``apps/playground/evals/board``, ``--board-image``) sends this a picture of
the board after the tutor's turn, the board's visible text and what the tutor
said, all from a synthetic session, and prints one JSON object:

- ``verdict``: ``consistent``, ``mismatch`` or ``unclear``, decided in code
  (``verdict``) from the answers;
- ``answers``: each question's probabilities, with the model and the input
  tokens the picture cost. Neither the picture nor any text is printed.

Without ``--live`` it prints the questions and makes no call. With ``--live``
it reads one turn on stdin and calls TypeSafe with ``TYPESAFE_API_KEY``:

    uv run python evals/images/board_judge.py
    uv run python evals/images/board_judge.py --live < turn.json
"""

import argparse
import asyncio
import base64
import binascii
import json
import os
import sys
from typing import Any

import aiohttp
import jev_images
from jev_images import noul, reading

MAX_TEXT_CHARS = 4000
MAX_LINES = 60

# One judgment each; code combines them. The first reads text only, so a
# mismatch between the board's words and the voice is found even when the
# drawing is plain marks that could stand for anything.
QUESTIONS: dict[str, dict[str, Any]] = {
    "voice_names_board_objects": {
        "type": "noul",
        "instructions": (
            "Do the things the tutor talks about in `tutor_line` have the same names as the "
            "things written in `board_text`?"
        ),
        "criteria": {
            "true": "Both name the same kind of thing, or the tutor names none of the board's.",
            "false": "The board's words name one kind of thing and the tutor another, such as "
            "apples on the board and cars in the tutor's words.",
        },
    },
    "drawing_shows_what_voice_says": {
        "type": "noul",
        "instructions": "Is what the tutor describes in `tutor_line` drawn in `board`?",
        "criteria": {
            "true": "The things, numbers or colours the tutor names can be seen in `board`.",
            "false": "The tutor names things, a number or a colour that `board` does not show.",
        },
    },
    "drawing_style": {
        "type": "choice",
        "instructions": "How are the things named in `board_text` drawn in `board`?",
        "criteria": {
            "named_things": "As pictures of those same things.",
            "plain_marks": "As dots, circles, bars or other marks that stand for anything.",
            "other_things": "As pictures of other recognisable things than the text names.",
            "no_drawing": "Nothing is drawn, only text.",
        },
    },
}
STYLES = set(QUESTIONS["drawing_style"]["criteria"])


def verdict(found: dict[str, Any]) -> str:
    """The truth table: any clear no, or a drawing of other things, is a
    mismatch; both yes, and a drawing that can stand for the words, is
    consistent; anything else is not settled by the picture."""
    voice_board = reading(found["voice_names_board_objects"])
    voice_drawing = reading(found["drawing_shows_what_voice_says"])
    style = max(found["drawing_style"], key=found["drawing_style"].__getitem__)
    if "no" in (voice_board, voice_drawing) or style == "other_things":
        return "mismatch"
    if voice_board == voice_drawing == "yes":
        return "consistent"
    return "unclear"


def turn_from(data: object) -> tuple[bytes, list[str], str]:
    """The picture, the board's lines and the tutor's words of one synthetic
    turn. Raises on anything else."""
    if not isinstance(data, dict) or set(data) != {"board", "board_text", "tutor_line"}:
        raise ValueError("unexpected turn")
    lines, line = data["board_text"], data["tutor_line"]
    if not isinstance(lines, list) or len(lines) > MAX_LINES:
        raise ValueError("unexpected board text")
    if not all(isinstance(text, str) and len(text) <= MAX_TEXT_CHARS for text in lines):
        raise ValueError("unexpected board text")
    if not isinstance(line, str) or not 0 < len(line) <= MAX_TEXT_CHARS:
        raise ValueError("unexpected tutor line")
    try:
        picture = base64.b64decode(data["board"], validate=True)
    except (TypeError, binascii.Error) as error:
        raise ValueError("unexpected picture") from error
    return picture, lines, line


def body(picture: bytes, lines: list[str], line: str) -> bytes:
    reference, asset = jev_images.image_asset(picture)
    state = {"board": reference, "board_text": "\n".join(lines), "tutor_line": line}
    return jev_images.request(state, QUESTIONS, {reference: asset})


def answers(data: dict[str, Any]) -> dict[str, Any]:
    found = data["answers"]
    return {
        "voice_names_board_objects": noul(found["voice_names_board_objects"]),
        "drawing_shows_what_voice_says": noul(found["drawing_shows_what_voice_says"]),
        "drawing_style": jev_images.choice(found["drawing_style"], STYLES),
    }


async def judge(turn: object, api_key: str) -> dict[str, Any]:
    request = body(*turn_from(turn))
    async with aiohttp.ClientSession(cookie_jar=aiohttp.DummyCookieJar()) as session:
        data = await jev_images.ask(session, api_key, request)
    found = answers(data)
    return {
        "verdict": verdict(found),
        "answers": found,
        "model": data["model"],
        "input_tokens": data["usage"]["input_tokens"],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    if not args.live:
        print(json.dumps({"model": jev_images.MODEL, "questions": QUESTIONS}, indent=2))
        sys.exit(0)
    result = asyncio.run(judge(json.load(sys.stdin), os.environ[jev_images.KEY]))
    print(json.dumps(result))
