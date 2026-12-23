"""Asking TypeSafe's Jev about pictures, for the evaluations in this folder.

Images and the box question sit behind a header TypeSafe calls a danger zone
(docs.typesafe.ai/images, read 2026-12-07): the request's shape, the answers
and the limits may change between releases, and the provider says it is not
ready for production. In a session an image reaches TypeSafe only through the
gate on what a student shows, where a deployment turns that on
(``AULE_JEV_IMAGES``); ``physical_safety.py`` sends text only. Only synthetic
pictures are sent from here: the board the deployed tutor draws for a
synthetic student, and pages of homework drawn by ``homework-photos.ts``.

Images are billed as input tokens, and every report says how many there were.
"""

import base64
import json
import math
import struct
import uuid
from dataclasses import dataclass
from typing import Any

import aiohttp

# Box needs Jev 1.14; the answer must come from the model asked, so a run
# never mixes two models without saying so.
MODEL = "jev-1.14.0"
ENDPOINT = "https://api.us.typesafe.ai/v1/systemone"
KEY = "TYPESAFE_API_KEY"
IMAGES_HEADER = {"TypeSafe-Danger-Zone-Images": "true"}
# The provider neither resizes nor rotates: one image outside these bounds
# fails the whole request, so it is refused here first, with its size.
MIN_SIDE = 280
MAX_SIDE = 1568
MAX_IMAGE_BYTES = 16 * 1024 * 1024
MAX_BODY_BYTES = 32 * 1024 * 1024
MAX_RESPONSE_BYTES = 64_000
TIMEOUT_SECONDS = 30.0
# The skill's starting thresholds for a noul: above YES reads as yes, below NO
# as no, and the band between as a question the picture does not settle.
YES = 0.7
NO = 0.3


def png_size(data: bytes) -> tuple[int, int]:
    """Width and height of a PNG, from its header. Raises on anything else."""
    if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        raise ValueError("not a PNG")
    return struct.unpack(">II", data[16:24])


def image_asset(data: bytes) -> tuple[str, dict[str, str]]:
    """A new reference and the asset it names, for one PNG the provider takes
    as it is. The docs ask for a new reference for each image of a request."""
    width, height = png_size(data)
    if not (MIN_SIDE <= width <= MAX_SIDE and MIN_SIDE <= height <= MAX_SIDE):
        raise ValueError(f"a {width}x{height} image; each side must be {MIN_SIDE} to {MAX_SIDE}")
    if len(data) > MAX_IMAGE_BYTES:
        raise ValueError("image too large")
    reference = "img-" + uuid.uuid4().hex
    return reference, {
        "type": "image",
        "format": "png",
        "data_base64": base64.b64encode(data).decode("ascii"),
    }


def request(state: dict[str, Any], questions: dict[str, Any], assets: dict[str, Any]) -> bytes:
    """The body of one request. Every asset must be named in the state or a
    question, or the provider refuses the request."""
    body = json.dumps(
        {"model": MODEL, "state": state, "questions": questions, "assets": assets},
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")
    if len(body) > MAX_BODY_BYTES:
        raise ValueError("request too large")
    return body


async def ask(session: aiohttp.ClientSession, api_key: str, body: bytes) -> dict[str, Any]:
    """The provider's answers to one request, with its usage. Raises on any
    answer other than a 200 from MODEL with one answer for each question."""
    asked = set(json.loads(body)["questions"])
    async with session.post(
        ENDPOINT,
        data=body,
        allow_redirects=False,
        timeout=aiohttp.ClientTimeout(total=TIMEOUT_SECONDS),
        headers={
            "Authorization": "Bearer " + api_key,
            "Content-Type": "application/json",
            **IMAGES_HEADER,
        },
    ) as response:
        raw = await response.content.read(MAX_RESPONSE_BYTES + 1)
        if response.status != 200:
            raise RuntimeError(f"TypeSafe answered {response.status}")
    if len(raw) > MAX_RESPONSE_BYTES:
        raise ValueError("response too large")
    data = json.loads(raw)
    if data.get("model") != MODEL or set(data.get("answers", ())) != asked:
        raise ValueError("unexpected model or answers")
    return data


def _probability(value: object) -> float:
    if type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= 1:
        raise ValueError("invalid probability")
    return float(value)


def noul(answer: dict[str, Any]) -> float:
    """The probability a noul's statement is true."""
    if answer.get("type") != "noul":
        raise ValueError("not a noul")
    return _probability(answer.get("noul"))


def choice(answer: dict[str, Any], options: set[str]) -> dict[str, float]:
    """A choice's probability for each of its options, all of them."""
    found = answer.get("probabilities")
    if answer.get("type") != "choice" or not isinstance(found, dict) or set(found) != options:
        raise ValueError("unexpected choice")
    return {option: _probability(value) for option, value in found.items()}


@dataclass(frozen=True)
class Box:
    """Where something is in a picture, as fractions of its sides from the
    top-left corner. A box is always given, even for nothing: a noul in the
    same request says whether there is anything to find."""

    top: float
    bottom: float
    left: float
    right: float
    confidence: float | None


def box(answer: dict[str, Any]) -> Box:
    found = answer.get("box")
    if answer.get("type") != "box" or not isinstance(found, dict):
        raise ValueError("not a box")
    sides = {side: _probability(found.get(side)) for side in ("top", "bottom", "left", "right")}
    if sides["top"] > sides["bottom"] or sides["left"] > sides["right"]:
        raise ValueError("an inverted box")
    confidence = answer.get("confidence")
    return Box(**sides, confidence=None if confidence is None else _probability(confidence))


def overlap(a: Box, b: Box) -> float:
    """Intersection over union of two boxes: 1 is the same box, 0 none of it."""
    width = min(a.right, b.right) - max(a.left, b.left)
    height = min(a.bottom, b.bottom) - max(a.top, b.top)
    shared = max(width, 0) * max(height, 0)
    area = (a.right - a.left) * (a.bottom - a.top) + (b.right - b.left) * (b.bottom - b.top)
    return shared / (area - shared) if area > shared else 0.0


def reading(probability: float) -> str:
    """A noul as code reads it: yes, no, or unsettled between the two."""
    if probability >= YES:
        return "yes"
    return "no" if probability <= NO else "unsettled"
