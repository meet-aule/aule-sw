"""Generated boards, steps, taps and replies against the board contract and its readers.

Every case comes from a seeded ``random.Random``, so a failure names its seed
and repeats exactly. Labels and answers are random or invented here.
"""

import json
import random
import re
import string
import uuid
from fractions import Fraction
from typing import Any

import pytest

from aule_agent import board, visuals

Scene = dict[str, Any]
SIDES = ("top", "right", "bottom", "left")
# The parts grammar, top|right|bottom|left|r[1-4]c(1-12)|d[1-8], spelled out.
PARTS = [
    *SIDES,
    *(f"r{row}c{cell}" for row in range(1, 5) for cell in range(1, 13)),
    *(f"d{n}" for n in range(1, 9)),
]
ITEMS = [f"d{n}" for n in range(1, 9)]
LETTERS = string.ascii_letters + string.digits + " áéíóúñ¿?+-=×/.,()"
REVISION = str(uuid.UUID(int=7, version=4))
# The longest message either side reads: board.exchange and the screen (board-rpc.ts).
CAP = 8192
CASES = 1500


def revision(rng: random.Random) -> str:
    return str(uuid.UUID(int=rng.getrandbits(128), version=4))


def label(rng: random.Random) -> str:
    return "".join(rng.choice(LETTERS) for _ in range(rng.choice((1, 48, rng.randint(1, 48)))))


def corner(rng: random.Random) -> list[int]:
    return [rng.choice((0, 100, rng.randint(0, 100))), rng.choice((0, 100, rng.randint(0, 100)))]


def item(rng: random.Random, part: str) -> dict[str, Any]:
    shape = rng.choice(("text", "line", "arrow", "box", "ellipse", "stroke"))
    if shape == "text":
        return {"part": part, "shape": shape, "points": [corner(rng)], "label": label(rng)}
    count = rng.randint(2, 12) if shape == "stroke" else 2
    return {"part": part, "shape": shape, "points": [corner(rng) for _ in range(count)]}


def drawn(scene: Scene | None, part: str) -> bool:
    """Whether a part of the grammar is on the scene, from the contract's words alone."""
    if scene is None:
        return False
    if scene["kind"] == "rectangle":
        return part in SIDES
    if scene["kind"] == "diagram":
        return part in {item["part"] for item in scene["items"]}
    if scene["kind"] in ("bars", "circles") and (found := re.fullmatch(r"r(\d+)c(\d+)", part)):
        row, cell = int(found[1]), int(found[2])
        return row <= len(scene["rows"]) and cell <= scene["rows"][row - 1][1]
    # Nothing on a garden or an equal-perimeter comparison can be tapped.
    return False


def scene_of(rng: random.Random) -> Scene | None:
    """A scene a capable screen can report, consistent as View.read requires."""
    kind = rng.choice((None, "bars", "circles", "rectangle", "garden", "perimeter", "diagram"))
    scene: Scene | None
    if kind in ("bars", "circles"):
        rows = []
        for _ in range(rng.randint(1, 4)):
            d = rng.randint(1, 12)
            rows.append([rng.choice((0, d, rng.randint(0, d))), d])
        scene = {"kind": kind, "rows": rows}
    elif kind == "rectangle":
        scene = {"kind": kind, "width": rng.randint(1, 50), "height": rng.randint(1, 50)}
    elif kind == "garden":
        fence = rng.choice((20, 24))
        width = rng.randint(1, fence // 4)
        prediction = rng.choice((None, "first", "current", "equal"))
        height = fence // 2 - width
        scene = {"kind": kind, "width": width, "height": height, "fence": fence}
        scene["prediction"] = prediction
    elif kind == "perimeter":
        start = (rng.randint(1, 50), rng.randint(1, 50))
        width = rng.randint(max(1, sum(start) - 50), min(50, sum(start) - 1))
        scene = {"kind": kind, "startWidth": start[0], "startHeight": start[1]}
        scene |= {"width": width, "height": sum(start) - width, "unit": rng.choice(("cm", "m"))}
    elif kind == "diagram":
        parts = rng.sample(ITEMS, rng.randint(0, 8))
        scene = {"kind": kind, "items": [item(rng, part) for part in parts]}
    else:
        scene = None
    markable = [part for part in PARTS if drawn(scene, part)]
    if scene and markable and rng.random() < 0.4:
        scene["mark"] = rng.choice(markable)
    return scene


def view_of(rng: random.Random) -> tuple[board.View, dict[str, bool]]:
    scene = scene_of(rng)
    kind = scene and scene["kind"]
    flags = {
        "diagrams": kind == "diagram" or rng.random() < 0.5,
        "perimeter": kind == "perimeter" or rng.random() < 0.5,
    }
    point = rng.choice([None, *(part for part in PARTS if drawn(scene, part))])
    view = board.View.read({"revision": revision(rng), "scene": scene, "point": point}, **flags)
    assert view is not None, (scene, point, flags)
    return view, flags


def step_of(rng: random.Random) -> object:
    """A step the contract admits, or now and then one it does not."""
    if rng.random() < 0.08:
        return rng.choice(
            (
                None,
                "draw",
                [],
                {"action": "fly"},
                {"action": "mark"},
                {"action": "mark", "part": "r9c9"},
                {"action": "start_bars", "numerator": 1, "denominator": 2, "extra": 1},
                {"action": "start_bars", "numerator": -1, "denominator": 0},
                {"action": "start_bars", "numerator": 1.0, "denominator": 2},
                {"action": "draw", "items": []},
                {"action": "erase", "part": "top"},
            )
        )
    action = rng.choice(
        ("start_bars", "add_bar", "start_rectangle", "compare_rectangles", "mark", "draw", "erase")
    )
    if action in ("start_bars", "add_bar"):
        return {
            "action": action,
            "numerator": rng.randint(0, 12),
            "denominator": rng.randint(1, 12),
        }
    if action in ("start_rectangle", "compare_rectangles"):
        step = {"action": action, "width": rng.randint(1, 50), "height": rng.randint(1, 50)}
        return step | ({"unit": rng.choice(("cm", "m"))} if action == "compare_rectangles" else {})
    if action == "mark":
        return {"action": action, "part": rng.choice(PARTS)}
    if action == "erase":
        return {"action": action, "part": rng.choice(ITEMS)}
    parts = [rng.choice(ITEMS) for _ in range(rng.randint(1, 8))]
    items = [item(rng, part) for part in parts]
    for drawing in items:
        # Now and then a shape with nothing to see, which advance must refuse.
        if rng.random() < 0.05:
            if drawing["shape"] == "text":
                drawing["label"] = " "
            else:
                drawing["points"] = [drawing["points"][0]] * len(drawing["points"])
    return {"action": "draw", "items": items}


def test_the_parts_spelled_out_are_exactly_the_ones_the_contract_names() -> None:
    near = ["", " top", "top ", "Top", "TOP", "rc", "r1c", "c1", "r1c1c1", "d", "d1 ", "r١c1"]
    near += [f"r{row}c{cell}" for row in range(10) for cell in range(20)]
    near += [f"r0{row}c{cell}" for row in range(5) for cell in range(13)]
    near += [f"r{row}c0{cell}" for row in range(5) for cell in range(13)]
    near += [f"d{n}" for n in range(13)] + [f"d0{n}" for n in range(9)]
    candidates = set(near) | set(PARTS)
    view, step = board.validator("view"), board.validator("step")
    taps = {
        c for c in candidates if view.is_valid({"revision": REVISION, "scene": None, "point": c})
    }
    marks = {c for c in candidates if step.is_valid({"action": "mark", "part": c})}
    erased = {c for c in candidates if step.is_valid({"action": "erase", "part": c})}
    # has_part reads its part by splitting at "c": only these ever reach it.
    assert taps == marks == set(PARTS)
    assert erased == set(ITEMS)


def test_has_part_agrees_with_the_grammar_and_the_board_reads_exactly_those_taps() -> None:
    for seed in range(CASES):
        rng = random.Random(f"parts-{seed}")
        scene = scene_of(rng)
        for part in PARTS:
            assert board.has_part(scene, part) == drawn(scene, part), (seed, scene, part)
        for part in rng.sample(PARTS, 6):
            raw = {"revision": revision(rng), "scene": scene, "point": part}
            read = board.View.read(raw, diagrams=True, perimeter=True)
            assert (read is not None) == drawn(scene, part), (seed, scene, part)


@pytest.mark.parametrize("block", range(4))
def test_a_step_is_refused_or_gives_a_scene_the_board_reads_back_whole(block: int) -> None:
    for seed in range(block * CASES // 2, (block + 1) * CASES // 2):
        rng = random.Random(f"steps-{seed}")
        view, flags = view_of(rng)
        for _ in range(8):
            step = step_of(rng)
            written = rng.choice((None, (rng.randint(1, 50), rng.randint(1, 50), "cm")))
            try:
                scene = view.advance(step, written=written)
            except ValueError:
                continue
            assert board.validator("step").is_valid(step), (seed, step)
            # What the agent sends is what a screen that applies it reports back.
            raw = json.loads(json.dumps({"revision": revision(rng), "scene": scene, "point": None}))
            read = board.View.read(raw, **flags)
            assert read is not None and read.scene == scene, (seed, view.scene, step, scene)
            assert read.describe(explain=True) and read.describe(explain=False)
            tap = rng.choice([None, *(part for part in PARTS if drawn(scene, part))])
            tapped = board.View.read({**raw, "point": tap}, **flags)
            assert tapped is not None, (seed, scene, tap)
            view = tapped


def test_integral_floats_are_refused_at_the_boundary_instead_of_breaking_the_description() -> None:
    # A float where the contract says integer reached Fraction(n, d) and raised.
    for seed in range(CASES):
        rng = random.Random(f"floats-{seed}")
        view, flags = view_of(rng)
        n, d = rng.randint(0, 12), rng.randint(1, 12)
        step = {"action": rng.choice(("start_bars", "add_bar")), "numerator": n, "denominator": d}
        step[rng.choice(("numerator", "denominator"))] *= 1.0
        with pytest.raises(ValueError):
            view.advance(step)
        rows = [[rng.randint(0, d), d] for _ in range(rng.randint(1, 4))]
        rows[rng.randrange(len(rows))][rng.randrange(2)] *= 1.0
        raw = {"revision": revision(rng), "scene": {"kind": "bars", "rows": rows}, "point": None}
        assert board.View.read(raw, **flags) is None, (seed, rows)
        fractions = [{"numerator": float(n), "denominator": d}]
        assert view.from_visual({"kind": "fraction_bars", "fractions": fractions}) in (None, {})


def fraction_rows(rng: random.Random) -> list[list[int]]:
    rows = []
    for _ in range(rng.randint(1, 4)):
        d = rng.randint(1, 12)
        rows.append([rng.choice((0, d, rng.randint(0, d))), d])
    return rows


def test_screening_never_gives_the_simplified_fraction_and_explaining_always_does() -> None:
    for seed in range(CASES * 2):
        rng = random.Random(f"describe-{seed}")
        scene: Scene = {"kind": rng.choice(("bars", "circles")), "rows": fraction_rows(rng)}
        point = rng.choice([None, *(part for part in PARTS if drawn(scene, part))])
        view = board.View.read({"revision": revision(rng), "scene": scene, "point": point})
        assert view is not None
        screening, explaining = view.describe(explain=False), view.describe(explain=True)
        written = {f"{n}/{d}" for n, d in scene["rows"]}
        assert "equals" not in screening, (seed, screening)
        for n, d in scene["rows"]:
            shown, value = f"{n}/{d}", str(Fraction(n, d))
            assert f"{shown} shaded" in screening and f"{shown} shaded" in explaining
            if value != shown:
                assert f"{shown} shaded (equals {value})" in explaining, (seed, explaining)
            if "/" in value and value not in written:
                assert not re.search(rf"(?<![\d/]){value}(?![\d/])", screening), (seed, screening)


def test_a_garden_is_described_in_both_modes_and_only_explaining_coaches() -> None:
    for seed in range(200):
        rng = random.Random(f"garden-{seed}")
        while (scene := scene_of(rng)) is None or scene["kind"] != "garden":
            pass
        view = board.View.read({"revision": revision(rng), "scene": scene, "point": None})
        assert view is not None
        screening, explaining = view.describe(explain=False), view.describe(explain=True)
        assert explaining.startswith(screening) and "Use these measurements" not in screening


QUESTIONS = {"es": "¿Qué fracción está sombreada?", "en": "What fraction is shaded?"}
# Fractions as a child says them, with the value each names: in digits, then
# in words, singular and plural, as answers.py reads them.
NUMBERS = {
    "es": {"un": 1, "una": 1, "cero": 0, "uno": 1, "dos": 2, "tres": 3, "cuatro": 4},
    "en": {"a": 1, "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4},
}
NUMBERS["es"] |= {"cinco": 5, "seis": 6, "siete": 7, "ocho": 8, "nueve": 9}
NUMBERS["en"] |= {"five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9}
PIECES = {
    "es": {"medio": 2, "tercio": 3, "cuarto": 4, "quinto": 5, "sexto": 6, "séptimo": 7},
    "en": {"half": 2, "third": 3, "quarter": 4, "fourth": 4, "fifth": 5, "sixth": 6},
}
PIECES["es"] |= {"octavo": 8, "noveno": 9, "décimo": 10, "onceavo": 11, "doceavo": 12}
PIECES["en"] |= {"seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10}


def said_fractions(language: str) -> list[tuple[str, Fraction]]:
    said = [(f"{a}/{b}", Fraction(a, b)) for a in range(25) for b in range(1, 25)]
    said += [(f"{a} / {b}.", Fraction(a, b)) for a in range(13) for b in range(1, 13)]
    for word, top in NUMBERS[language].items():
        for piece, bottom in PIECES[language].items():
            plural = "halves" if piece == "half" else f"{piece}s"
            said += [
                (f"{word} {piece}", Fraction(top, bottom)),
                (f"{word} {plural}", Fraction(top, bottom)),
            ]
    return said


@pytest.mark.parametrize("language", ["es", "en"])
def test_the_equivalence_reply_comes_exactly_for_an_equivalent_simpler_fraction(
    language: str,
) -> None:
    said = said_fractions(language)
    for d in range(1, 13):
        for n in range(d + 1):
            view = board.View(REVISION, {"kind": "bars", "rows": [[n, d]]}, None)
            simplest = Fraction(n, d)
            for words, value in said:
                reply = view.fraction_reply(QUESTIONS[language], words, language)
                # Only an answer that names the same share in other numbers is
                # confirmed; the shown n/d already in lowest terms is left to the tutor.
                expected = value == simplest and simplest.denominator != d
                assert bool(reply) == expected, (n, d, words, reply)
                if reply:
                    a, b = simplest.numerator, simplest.denominator
                    pair = (
                        f"{n} out of {d} and {a} out of {b}"
                        if language == "en"
                        else f"{n} de {d} y {a} de {b}"
                    )
                    assert pair in reply, (n, d, words, reply)


def test_no_equivalence_reply_without_one_shaded_whole_and_its_question() -> None:
    for seed in range(CASES):
        rng = random.Random(f"no-reply-{seed}")
        language = rng.choice(("es", "en"))
        rows = fraction_rows(rng)
        question = QUESTIONS[language]
        if len(rows) == 1:
            question = rng.choice(
                (
                    "¿Cuántas partes hay?",
                    "What fraction is unshaded?",
                    "How many pieces are shaded?",
                )
            )
        view = board.View(revision(rng), {"kind": "bars", "rows": rows}, None)
        n, d = rows[0]
        words = f"{n * 2}/{d * 2}"
        assert view.fraction_reply(question, words, language) == "", (seed, rows, question)


def reply_of(size: int, filler: str) -> str:
    """A screen's acknowledgement of exactly size characters."""
    head, tail = '{"applied":false,"pad":"', '"}'
    return head + filler * (size - len(head) - len(tail)) + tail


async def test_replies_near_the_rpc_cap_are_read_or_dropped_and_never_raise() -> None:
    for filler in ("x", "ñ", "😀"):
        for size in range(CAP - 40, CAP + 40):
            raw = reply_of(size, filler)

            async def answer(_: dict[str, Any], raw: str = raw) -> str:
                return raw

            result = await board.exchange(answer, {"read": True})
            # The cap counts characters, not bytes: an emoji is one.
            assert result == (json.loads(raw) if len(raw) <= CAP else {}), (filler, size)


def garbled(rng: random.Random) -> str:
    """A reply a broken or hostile screen might send, at or near the cap."""
    view, _ = view_of(rng)
    seen = {"revision": view.revision, "scene": view.scene, "point": view.point}
    good = json.dumps({"applied": True, "view": seen, "diagrams": True, "perimeter": True})
    pad = rng.choice(("x", "ñ", "\\u0000", "[", "{", "1e400", "NaN", "😀"))
    way = rng.randrange(6)
    if way == 0:
        return good[: rng.randrange(len(good) + 1)]
    if way == 1:
        return "[" * rng.randint(1000, 4096) + "]" * rng.randint(0, 4096)
    if way == 2:
        return '{"view":' * rng.randint(500, 1000) + "null" + "}" * rng.randint(500, 1000)
    if way == 3:
        return good[:-1] + ',"pad":"' + pad * rng.randint(0, 8192 // len(pad)) + '"}'
    if way == 4:
        chars = [rng.choice(good) for _ in range(rng.randint(0, 9000))]
        return "".join(chars)
    return json.dumps(
        rng.choice(([], "view", 1, None, True, {"view": [1, 2]}, {"view": "x" * 8000}))
    )


async def test_any_reply_near_the_cap_leaves_a_view_or_nothing_and_never_raises() -> None:
    for seed in range(CASES):
        rng = random.Random(f"garbled-{seed}")
        raw = garbled(rng)

        async def answer(_: dict[str, Any], raw: str = raw) -> str:
            return raw

        result = await board.exchange(answer, {"read": True})
        assert isinstance(result, dict)
        view = board.View.acknowledged(result)
        if view is not None:
            assert view.describe(explain=True) and view.describe(explain=False)


async def test_a_failing_or_silent_screen_leaves_the_voice_usable() -> None:
    async def fails(_: dict[str, Any]) -> str:
        raise ConnectionError("screen gone")

    async def silent(_: dict[str, Any]) -> Any:
        return None

    assert await board.exchange(fails, {"read": True}) == {}
    assert await board.exchange(silent, {"read": True}) == {}


def utf16_length(text: str) -> int:
    """A string's length as the screen's JavaScript counts it."""
    return len(text.encode("utf-16-le")) // 2


def test_every_scene_step_the_agent_sends_fits_the_screens_cap() -> None:
    # The screen answers "{}" to a request longer than its cap, and the agent
    # then takes the step as unconfirmed; a scene must never be that long.
    longest = 0
    # Every scene here is already the longest a diagram can be, so fewer cases do.
    for seed in range(CASES // 5):
        rng = random.Random(f"request-{seed}")
        view, _ = view_of(rng)
        items = [item(rng, part) for part in ITEMS]
        for drawing in items:
            if drawing["shape"] == "text":
                drawing["label"] = rng.choice(("ñ", "😀", "x")) * 48
            else:
                drawing["shape"], drawing["points"] = "stroke", [[100, 100], [0, 0]] * 6
        scene = board.View(view.revision, None, None, diagrams=True).advance(
            {"action": "draw", "items": items}
        )
        message = {"expect": view.revision, "scene": scene, "keepPoint": False}
        longest = max(longest, utf16_length(json.dumps(message, separators=(",", ":"))))
    assert longest <= CAP, longest


def test_the_longest_visual_in_ordinary_letters_fits_the_screens_cap() -> None:
    # As the worker sends it, escaped, a letter past ASCII takes six characters.
    # An emoji takes twelve, and a table full of them would not fit (not refused yet).
    letter = "ñ"
    table = {
        "kind": "table",
        "title": letter * 80,
        "headers": [letter * 24] * 5,
        "cells": [[letter * 24] * 5] * 6,
    }
    exercise = {
        "kind": "exercise",
        "title": letter * 80,
        "lines": [letter * 60] * 6,
        "options": [letter * 39 + str(n) for n in range(4)],
    }
    for visual in (table, exercise):
        assert visuals.problems(visual) == []
        message = json.dumps({"expect": REVISION, "replace": visual}, separators=(",", ":"))
        assert utf16_length(message) <= CAP, (visual["kind"], utf16_length(message))
