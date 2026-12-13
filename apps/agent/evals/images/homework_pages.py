#!/usr/bin/env python3
"""Draws the synthetic pages of homework in ``homework-transcription-cases.json``.

No child wrote or photographed any of them: a page is ruled paper on a desk,
with a heading and numbered exercises in a handwriting font, fractions written
one number over the other as a child writes them. An exercise marked
``scribbled`` is written and then crossed out until it cannot be read, and one
with a ``figure`` has a drawing under it. A ``look`` stands in for how a photo
goes wrong: ``tilted`` turns the page, ``dim`` darkens it, ``blurred`` puts it
out of focus and ``unreadable`` does both until nothing can be read.

The same case, look and seed always give the same picture: the small shifts
of each line and every stroke of a scribble come from the seed. Nothing here
calls a model or leaves the machine.

    uv run python evals/images/homework_pages.py --out <folder>

writes one PNG for each page and look, to look at them.
"""

import argparse
import json
import random
import re
import unicodedata
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

CASES = Path(__file__).with_name("homework-transcription-cases.json")
# The handwriting the playground's board is written in, when this runs in the
# repository; Pillow's own font otherwise, which has no accented letters.
HANDWRITING = (
    Path(__file__).resolve().parents[3] / "playground/web/public/fonts/caveat-semibold-latin.woff2"
)
# Upright, as a phone photographs a notebook, and within contracts/photo's 1,024 pixels.
PAGE = (768, 1024)
LOOKS = ("clear", "tilted", "dim", "blurred", "unreadable")

DESK = (122, 98, 72)
PAPER = (252, 251, 244)
RULE = (186, 204, 230)
MARGIN = (226, 150, 150)
INK = (34, 52, 104)
HEADING = (140, 32, 26)

EDGE = 26
RULED = 44
LABEL_X = 96
TEXT_X = 150
RIGHT = PAGE[0] - EDGE - 30
# A tight 3/4 is drawn one number over the other; "12 / 4" stays on its line.
_FRACTION = re.compile(r"(?<![0-9/])([0-9]+)/([0-9]+)(?![0-9/])")


def load_cases() -> dict[str, Any]:
    return json.loads(CASES.read_text(encoding="utf-8"))


def looks_of(case: dict[str, Any]) -> list[str]:
    """The looks a page is drawn in: its own, or the four a readable page gets."""
    return list(case.get("looks", LOOKS[:4]))


def _plain(text: str) -> str:
    """The text as Pillow's own font can draw it: without accents or opening marks."""
    split = unicodedata.normalize("NFD", text)
    kept = "".join(letter for letter in split if not unicodedata.combining(letter))
    return kept.translate(str.maketrans({"¿": None, "¡": None, "×": "x", "÷": ":"}))


class Hand:
    """The font a page is written in, at the sizes it needs."""

    def __init__(self) -> None:
        try:
            ImageFont.truetype(str(HANDWRITING), 36)
        except OSError:
            self.name = "pillow-default"
        else:
            self.name = "caveat-semibold"

    def font(self, size: int) -> Any:
        if self.name == "pillow-default":
            return ImageFont.load_default(size=size * 0.8)
        return ImageFont.truetype(str(HANDWRITING), size)

    def written(self, text: str) -> str:
        return _plain(text) if self.name == "pillow-default" else text


def _pieces(text: str) -> list[str | tuple[str, str]]:
    """A line as what is drawn in turn: words, and fractions as (top, bottom)."""
    pieces: list[str | tuple[str, str]] = []
    for word in text.split():
        last = 0
        for found in _FRACTION.finditer(word):
            if found.start() > last:
                pieces.append(word[last : found.start()])
            pieces.append((found[1], found[2]))
            last = found.end()
        if last < len(word):
            pieces.append(word[last:])
        pieces.append(" ")
    return pieces[:-1]


def _draw_line(
    draw: ImageDraw.ImageDraw, hand: Hand, at: tuple[float, float], text: str, size: int, ink: Any
) -> tuple[float, int]:
    """Writes ``text`` from ``at``, wrapped before the paper's edge. Returns
    how far right the writing reached and how many lines it took."""
    font, small = hand.font(size), hand.font(round(size * 0.74))
    x, y = at
    reached, lines = x, 1
    for piece in _pieces(hand.written(text)):
        if isinstance(piece, tuple):
            width = max(small.getlength(piece[0]), small.getlength(piece[1])) + 8
        else:
            width = font.getlength(piece)
        if piece != " " and x + width > RIGHT and x > at[0]:
            x, y, lines = at[0], y + RULED, lines + 1
        if isinstance(piece, tuple):
            middle = x + width / 2
            draw.text((middle, y - size * 0.02), piece[0], font=small, fill=ink, anchor="ms")
            draw.line((x + 1, y + size * 0.1, x + width - 1, y + size * 0.1), fill=ink, width=2)
            draw.text((middle, y + size * 0.72), piece[1], font=small, fill=ink, anchor="ms")
        elif piece != " " or x > at[0]:
            draw.text((x, y + size * 0.3), piece, font=font, fill=ink, anchor="ls")
        x += width
        reached = max(reached, x)
    return reached, lines


def _scribble(draw: ImageDraw.ImageDraw, box: tuple[float, float, float, float], rng: Any) -> None:
    """Crosses out what is written in ``box`` until it cannot be read."""
    left, top, right, bottom = box
    for _ in range(9):
        y = rng.uniform(top, bottom)
        points = []
        x = left - 6
        while x < right + 6:
            points.append((x, y + rng.uniform(-13, 13)))
            x += rng.uniform(7, 15)
        draw.line(points, fill=INK, width=rng.choice((3, 4, 5)), joint="curve")
    for _ in range(70):
        x, y = rng.uniform(left, right), rng.uniform(top, bottom)
        draw.line(
            (x, y, x + rng.uniform(-26, 26), y + rng.uniform(-20, 20)),
            fill=INK,
            width=rng.choice((3, 4)),
        )


def _figure(draw: ImageDraw.ImageDraw, figure: dict[str, Any], at: tuple[float, float]) -> None:
    x, y = at
    if "bar" in figure:
        parts = int(figure["bar"])
        draw.rectangle((x, y, x + 330, y + 42), outline=INK, width=3)
        for part in range(1, parts):
            draw.line(
                (x + 330 * part / parts, y, x + 330 * part / parts, y + 42), fill=INK, width=3
            )
    elif figure.get("shape") == "house":
        draw.rectangle((x + 60, y + 150, x + 360, y + 400), outline=INK, width=5)
        draw.polygon(((x + 30, y + 150), (x + 210, y), (x + 390, y + 150)), outline=INK, width=5)
        draw.rectangle((x + 170, y + 270, x + 250, y + 400), outline=INK, width=5)
        draw.ellipse((x + 430, y + 20, x + 520, y + 110), outline=INK, width=5)


def _paper() -> Any:
    page = Image.new("RGB", PAGE, DESK)
    draw = ImageDraw.Draw(page)
    draw.rectangle((EDGE, EDGE, PAGE[0] - EDGE, PAGE[1] - EDGE), fill=PAPER)
    for y in range(EDGE + 96, PAGE[1] - EDGE, RULED):
        draw.line((EDGE, y, PAGE[0] - EDGE, y), fill=RULE, width=2)
    draw.line((LABEL_X - 22, EDGE, LABEL_X - 22, PAGE[1] - EDGE), fill=MARGIN, width=2)
    return page


def _photographed(page: Any, look: str) -> Any:
    if look == "tilted":
        page = page.rotate(-7, expand=True, fillcolor=DESK, resample=Image.Resampling.BICUBIC)
        page.thumbnail((1024, 1024))
    elif look == "dim":
        page = ImageEnhance.Contrast(ImageEnhance.Brightness(page).enhance(0.5)).enhance(0.72)
    elif look == "blurred":
        page = page.filter(ImageFilter.GaussianBlur(1.8))
    elif look == "unreadable":
        page = ImageEnhance.Brightness(page.filter(ImageFilter.GaussianBlur(9))).enhance(0.6)
    elif look != "clear":
        raise ValueError(f"unknown look {look}")
    return page


def page(case: dict[str, Any], look: str, seed: int = 0, hand: Hand | None = None) -> Any:
    """One page as a phone would photograph it: an RGB picture no longer than
    1,024 pixels a side."""
    hand = hand or Hand()
    rng = random.Random(f"{seed}:{case['id']}")
    sheet = _paper()
    draw = ImageDraw.Draw(sheet)
    y = EDGE + 96.0
    if case.get("title"):
        _draw_line(draw, hand, (TEXT_X - 20, y - RULED - 12), case["title"], 46, HEADING)
        y += RULED
    items = case.get("items", [])
    # A full page is written closer together, as a child does to fit it in.
    gap = RULED * (0.5 if len(items) <= 10 else 0.25)
    for item in items:
        x = TEXT_X + rng.uniform(-5, 5)
        top = y + rng.uniform(-3, 3)
        if item.get("label"):
            _draw_line(
                draw, hand, (LABEL_X + rng.uniform(-3, 3), top), f"{item['label']})", 36, INK
            )
        reached, lines = _draw_line(draw, hand, (x, top), item["text"], 36, INK)
        if item.get("scribbled"):
            _scribble(draw, (x - 4, top - 24, reached + 4, top + (lines - 1) * RULED + 30), rng)
        y += lines * RULED
        if item.get("figure"):
            _figure(draw, item["figure"], (x + 10, y - 4))
            y += RULED if "bar" in item["figure"] else 0
        y += gap if lines == 1 else RULED
    if case.get("drawing"):
        _figure(draw, case["drawing"], (150, 300))
    return _photographed(sheet, look)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    writing = Hand()
    for drawn in load_cases()["pages"]:
        for shown in looks_of(drawn):
            page(drawn, shown, args.seed, writing).save(args.out / f"{drawn['id']}.{shown}.png")
            print(f"{drawn['id']}.{shown}")
