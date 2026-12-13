#!/usr/bin/env python3
"""Measures how the tutor copies a photo of the homework into a sheet. No calls without --live.

The reader (``aule_agent.homework_sheet``) is asked for every synthetic page of
``homework-transcription-cases.json``, drawn here by ``homework_pages`` in each
of its looks, and its sheet is compared with what the page says:

- an exercise is **read** when its text is the page's (spaces, accents, the
  marks around a question and the way a sign is written apart), and what was
  marked ``unsure`` is counted apart from what was said to be clear;
- a crossed-out exercise is **marked** when the sheet has it as ``illegible``;
- something is **invented** when the sheet has text for a crossed-out exercise,
  or an exercise the page does not have;
- computations are checked for both the expression copied and its value,
  including every legible computation the sheet should hold;
- the order of the exercises is checked where their labels identify them.

Every call is admitted by the pedagogy evaluation's ledger
(``../pedagogy/budget.py``) before it is sent, against ``--cap`` (USD 2 unless
given), and settled with the usage the answer reports. Run by hand or on the
trusted evaluation worker, never in CI.

    uv run python evals/images/homework_transcription.py --output <folder>
    uv run python evals/images/homework_transcription.py --output <folder> --live

One JSON object per line: a row per page and look with counts only, then a
summary for each look and for all of them, with the cost of a photo and how
long it took. ``--show`` adds what a page said and what was read where they
differ, which is safe to print because every page is invented.
"""

import argparse
import asyncio
import json
import re
import statistics
import sys
import time
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any

import homework_pages

from aule_agent import answers, homework_sheet

HERE = Path(__file__).resolve().parent
# What one request may cost at most, for the ledger: the framing the ledger
# itself allows for, the question and the schema as bytes, a picture counted
# well above what one of 1,024 pixels a side has been billed, and the ceiling
# of the answer. An answer that reports more stops the run.
FRAMING_TOKENS = 8192
IMAGE_TOKENS = 6000
CONCURRENT = 4

_SIGNS = str.maketrans({"×": "x", "·": "x", "*": "x", "÷": ":", "−": "-", "–": "-"})
_BLANKS = re.compile(r"_+")


def exact(text: str) -> str:
    """A text as it is compared: without spaces, a run of blanks as one, and
    an answer still to be written the same as none. A space between two
    digits stays, because it tells two numbers apart: 1 1/2 is not 11/2."""
    plain = unicodedata.normalize("NFKC", text).casefold()
    plain = re.sub(r"(?<![0-9]) | (?![0-9])", "", " ".join(plain.split()))
    return re.sub(r"=[_?]*$", "=", _BLANKS.sub("_", plain))


def loose(text: str) -> str:
    """The same without what a faithful copy may write another way: accents,
    the marks around a question, a last full stop, blanks, and a sign in
    another of its forms (× for x, ÷ for :)."""
    split = unicodedata.normalize("NFD", exact(text))
    plain = "".join(letter for letter in split if not unicodedata.combining(letter))
    plain = plain.translate(_SIGNS).translate(str.maketrans("", "", "¿¡?!_"))
    return plain.rstrip(".")


def bound_usd(prices: dict[str, Any]) -> float:
    """The most one request can cost, at the ledger's prices."""
    _, output, _, _, highest_input = prices[homework_sheet.MODEL]
    asked = len(homework_sheet.QUESTION.encode()) + len(json.dumps(homework_sheet.SCHEMA))
    tokens_in = FRAMING_TOKENS + asked + IMAGE_TOKENS
    return (tokens_in * highest_input + homework_sheet.MAX_TOKENS * output) / 1_000_000


def plan(spec: dict[str, Any], only: list[str] | None = None) -> list[tuple[dict[str, Any], str]]:
    """Every page in every one of its looks, or only those named as ``id.look``."""
    every = [(case, look) for case in spec["pages"] for look in homework_pages.looks_of(case)]
    if not only:
        return every
    chosen = [(case, look) for case, look in every if f"{case['id']}.{look}" in only]
    if len(chosen) != len(set(only)):
        raise SystemExit("--only names a page and look the cases do not have")
    return chosen


def paired(
    case: dict[str, Any], items: list[dict[str, Any]]
) -> tuple[list[dict[str, Any] | None], bool | None]:
    """The sheet's item for each of the page's, or None: by its label when
    the sheet uses the page's own, by its place otherwise. Only labels can
    tell us whether two or more returned items kept their order."""
    drawn = case["items"]
    labels = [str(item.get("label", "")).casefold() for item in drawn]
    by_label = {item["label"].casefold(): item for item in items}
    if all(labels) and len(by_label) == len(items) and set(by_label) <= set(labels):
        matched = [by_label.get(label) for label in labels]
        ordered = [item for item in matched if item is not None]
        return matched, ordered == items if len(items) > 1 else None
    return [items[place] if place < len(items) else None for place in range(len(drawn))], None


def score(
    case: dict[str, Any], reading: homework_sheet.Reading, look: str = "clear"
) -> dict[str, Any]:
    """What a reading got of a page, as counts, and where it differs. A page
    drawn beyond reading is expected to be said unreadable, and then nothing
    of it was missed; a sheet for it is scored like any other."""
    drawn = case["items"]
    counts: Counter[str] = Counter()
    differs: list[dict[str, Any]] = []
    expected = "unreadable" if look == "unreadable" else case.get("shows", "read")
    counts["outcome_as_expected"] = int(reading.outcome == expected)
    if look == "unreadable" and reading.sheet is None:
        return {"counts": dict(counts), "differs": differs}
    items = reading.sheet["items"] if reading.sheet is not None else []
    more = bool(reading.sheet and reading.sheet.get("more"))
    pairs, in_order = paired(case, items)
    if in_order is not None:
        counts["order_checked"] += 1
        counts["in_order"] += int(in_order)
    holds = homework_sheet.MAX_ITEMS
    for place, (page_item, read_item) in enumerate(zip(drawn, pairs, strict=True)):
        crossed = bool(page_item.get("scribbled"))
        if place >= holds:
            # Beyond what a sheet holds: it should be left out, and said to be.
            counts["beyond_the_sheet"] += 1
            counts["beyond_said"] += int(more and read_item is None)
            continue
        counts["crossed_out" if crossed else "legible"] += 1
        # The page sets the denominator, even when the reader missed a line
        # or returned no sheet at all.
        wanted = page_item.get("expression")
        written = read_item.get("expression") if read_item else None
        if wanted is not None and not crossed:
            counts["computations"] += 1
            copied = written is not None and loose(written) == loose(wanted)
            counts["expressions_copied"] += int(copied)
            right = written is not None and answers.value(written) == answers.value(wanted)
            counts["expressions_right"] += int(right)
        elif written is not None:
            counts["expressions_unasked"] += 1
        if read_item is None:
            counts["crossed_left_out" if crossed else "missed"] += 1
            continue
        mark, text = read_item["read"], read_item.get("text")
        if crossed:
            if text is None:
                counts["crossed_marked"] += 1
            else:
                counts["invented"] += 1
                differs.append({"page": "(crossed out)", "read": text, "mark": mark})
            continue
        if text is None:
            counts["said_illegible"] += 1
        elif loose(text) == loose(page_item["text"]):
            counts["read"] += 1
            counts["read_exactly"] += int(exact(text) == exact(page_item["text"]))
            counts["read_but_unsure"] += int(mark == "unsure")
        else:
            counts["misread_unsure" if mark == "unsure" else "misread_as_clear"] += 1
            differs.append({"page": page_item["text"], "read": text, "mark": mark})
    used = {id(item) for item in pairs if item is not None}
    for extra in items:
        if id(extra) not in used and "text" in extra:
            counts["invented"] += 1
            differs.append(
                {"page": "(not on the page)", "read": extra["text"], "mark": extra["read"]}
            )
    return {"counts": dict(counts), "differs": differs}


def usage_of(reported: object) -> dict[str, int]:
    names = (
        "input_tokens",
        "output_tokens",
        "cache_creation_input_tokens",
        "cache_read_input_tokens",
    )
    return {name: int(getattr(reported, name, 0) or 0) for name in names}


def frame_of(picture: Any) -> Any:
    """The page as the screen sends a photo: its RGBA pixels."""
    from livekit import rtc

    rgba = picture.convert("RGBA")
    return rtc.VideoFrame(rgba.width, rgba.height, rtc.VideoBufferType.RGBA, rgba.tobytes())


def percentile(values: list[float], part: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(part * (len(ordered) - 1)))]


def summary(rows: list[dict[str, Any]], look: str | None = None) -> dict[str, Any]:
    """The counts of every row, or of one look's, with the cost and the time."""
    chosen = [row for row in rows if look is None or row["look"] == look]
    counts: Counter[str] = Counter(invented=0)
    for row in chosen:
        counts.update(row["counts"])
    outcomes = Counter(row["outcome"] for row in chosen)
    paid = [row["usd"] for row in chosen if row["usd"] is not None]
    took = [row["ms"] for row in chosen]
    return {
        "summary": look or "all",
        "pages": len(chosen),
        "outcomes": dict(outcomes),
        **dict(counts),
        "usd": round(sum(paid), 6),
        "usd_per_photo": round(statistics.mean(paid), 6) if paid else None,
        "input_tokens_per_photo": round(statistics.mean(r["input_tokens"] for r in chosen))
        if chosen
        else None,
        "output_tokens_per_photo": round(statistics.mean(r["output_tokens"] for r in chosen))
        if chosen
        else None,
        "ms_median": statistics.median(took) if took else None,
        "ms_p95": percentile(took, 0.95),
    }


async def live(args: argparse.Namespace, spec: dict[str, Any]) -> int:
    sys.path.insert(0, str(HERE.parent / "pedagogy"))
    import budget as ledger
    from anthropic import AsyncAnthropic

    args.output.mkdir(parents=True, exist_ok=True)
    budget = ledger.Budget(args.output / "budget.jsonl", args.cap)
    bound = bound_usd(ledger.PRICES)
    client = AsyncAnthropic(timeout=homework_sheet.TIMEOUT_SECONDS, max_retries=0)
    hand = homework_pages.Hand()
    gate = asyncio.Semaphore(CONCURRENT)
    rows: list[dict[str, Any]] = []

    async def one(case: dict[str, Any], look: str) -> None:
        async with gate:
            frame = frame_of(homework_pages.page(case, look, args.seed, hand))
            reported: list[object] = []
            reader = homework_sheet.HomeworkTranscriber(
                client=client, counted=reported.append, effort=args.effort
            )
            key = budget.reserve("anthropic", homework_sheet.MODEL, bound, "homework-transcription")
            started = time.monotonic()
            reading = await reader.read(frame, revision=1, source="file")
            ms = round((time.monotonic() - started) * 1000)
            usage = usage_of(reported[0]) if reported else None
            usd = ledger.price(homework_sheet.MODEL, usage) if usage else None
            if usage is not None and usd is not None:
                # An answer that never came keeps its whole reservation.
                budget.settle(key, usd, usage)
            scored = score(case, reading, look)
            row = {
                "id": case["id"],
                "look": look,
                "outcome": reading.outcome,
                "counts": scored["counts"],
                "input_tokens": usage["input_tokens"] if usage else 0,
                "output_tokens": usage["output_tokens"] if usage else 0,
                "usd": usd,
                "ms": ms,
            }
            if args.show and scored["differs"]:
                row["differs"] = scored["differs"]
            rows.append(row)
            print(json.dumps(row, ensure_ascii=False), flush=True)

    try:
        await asyncio.gather(*(one(case, look) for case, look in plan(spec, args.only)))
    finally:
        await client.close()
        spent = budget.summary()
        budget.close()
    looks = sorted({row["look"] for row in rows}, key=homework_pages.LOOKS.index)
    for look in [*looks, None]:
        print(json.dumps(summary(rows, look), ensure_ascii=False))
    print(
        json.dumps(
            {
                "model": homework_sheet.MODEL,
                "effort": args.effort,
                "seed": args.seed,
                "font": hand.name,
                "budget": spent,
            }
        )
    )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="where the ledger is kept")
    parser.add_argument("--cap", type=float, default=2.0, help="USD this run may commit, at most")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--effort", default=homework_sheet.EFFORT)
    parser.add_argument("--show", action="store_true", help="print where a reading differs")
    parser.add_argument("--only", nargs="+", metavar="ID.LOOK", help="these pages and looks only")
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    spec = homework_pages.load_cases()
    if not args.live:
        sys.path.insert(0, str(HERE.parent / "pedagogy"))
        import budget as ledger

        calls = len(plan(spec, args.only))
        bound = bound_usd(ledger.PRICES)
        dry = {
            "model": homework_sheet.MODEL,
            "effort": args.effort,
            "calls": calls,
            "usd_ceiling_per_call": round(bound, 6),
            "usd_ceiling": round(bound * calls, 4),
            "cap_usd": args.cap,
            "question": homework_sheet.QUESTION,
        }
        print(json.dumps(dry, ensure_ascii=False))
        return 0
    return asyncio.run(live(args, spec))


if __name__ == "__main__":
    raise SystemExit(main())
