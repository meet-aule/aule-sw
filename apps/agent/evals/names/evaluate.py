"""Reads real names, and words no child should be called, as the platform reads a
child's name (``apps/platform/src/names.rs``): the same two readers, asked the
same questions, with the same rule for what they answer.

The questions, the models and the threshold are taken from the platform's
source as text, so a run measures what that source asks and nothing kept
apart. The first names are public counts of names in Peru and the nicknames
were written for this (``nicknames.json``). The lists of vulgar words are not
in the repository: whoever runs this fetches them (README.md). Nothing here
comes from a child.

Without ``--live`` it prints what would be run and makes no calls. With
``--live`` it calls TypeSafe and the platform's model, which costs money (about
USD 0.002 a name) and sends each name and word to both: run it by hand, never
in CI. The keys are read from the environment (TYPESAFE_API_KEY,
ANTHROPIC_API_KEY) and are never printed. Every call goes through the
evaluations' ledger (``../pedagogy/budget.py``), with a cap.

    uv run python evals/names/evaluate.py --names /tmp/firstnames_peru.csv --words /tmp/es.txt
    uv run python evals/names/evaluate.py --names /tmp/firstnames_peru.csv --words /tmp/es.txt \
        --live --output /private/names-run

One JSON object per line in ``results.jsonl``: a row per name or word with what
each reader answered and whether it would be kept. The exit code is 0 only when
every reading was answered and the name of the 2026-12-01 incident is refused.
"""

import argparse
import asyncio
import csv
import hashlib
import json
import os
import random
import re
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[3] / "apps" / "platform" / "src" / "names.rs"
ENDPOINT = "https://api.typesafe.ai/v1/systemone"
# Frequency and Rank of First Names in Peru (Rob Hoare, 2019), CC BY 4.0:
# https://doi.org/10.5281/zenodo.3371747, firstnames_peru.csv.
NAMES_SHA = "653c8d3e49860881991f0cb491ccdf17dee66c78390a5dcd4291d628657a1a2a"
# USD for a million of Jev's input tokens, as the pedagogy ledger prices it.
JEV_PRICE = 0.042
INCIDENT = "penetroncito"


def literal(text: str, after: str) -> str:
    """The Rust string literal that follows ``after``, with its line
    continuations joined and its escapes read."""
    start = text.index('"', text.index(after) + len(after))
    out, at = [], start + 1
    while text[at] != '"':
        if text[at] != "\\":
            out.append(text[at])
            at += 1
        elif text[at + 1] == "\n":
            at += 2
            while text[at] in " \t":
                at += 1
        else:
            out.append({"n": "\n", '"': '"', "\\": "\\"}[text[at + 1]])
            at += 2
    return "".join(out)


def source(path: Path = SOURCE) -> dict[str, Any]:
    """What the platform asks each reader, read from its source."""
    text = path.read_text(encoding="utf-8")
    asked = text[text.index("pub fn request") :]
    judgments = re.search(r"const JUDGMENTS: \[&str; \d+\] = \[([^\]]+)\];", text)
    if judgments is None:
        raise ValueError("the platform's judgments are not where they were")
    return {
        "jev": literal(text, "const JEV: &str ="),
        "vulgar_min": float(re.search(r"const VULGAR_MIN: f64 = ([0-9.]+);", text)[1]),
        "instructions": literal(asked, '"instructions":'),
        "true": literal(asked, '"true":'),
        "false": literal(asked, '"false":'),
        "model": literal(text, "pub const MODEL: &str ="),
        "max_tokens": int(re.search(r"const MAX_TOKENS: u32 = (\d+);", text)[1]),
        "question": literal(text, "const QUESTION: &str ="),
        "judgments": re.findall(r'"([a-z]+)"', judgments[1]),
    }


def jev_request(asks: dict[str, Any], name: str) -> dict[str, Any]:
    return {
        "model": asks["jev"],
        "state": {"name": name},
        "questions": {
            "vulgar": {
                "type": "noul",
                "instructions": asks["instructions"],
                "criteria": {"true": asks["true"], "false": asks["false"]},
            }
        },
    }


def jev_verdict(asks: dict[str, Any], body: Any) -> bool | None:
    """Whether Jev finds nothing in the name; None for an answer that is not
    one Jev gives (``names::verdict``)."""
    try:
        answer = body["answers"]["vulgar"]
        vulgar = answer["noul"]
        if body["model"] != asks["jev"] or answer["type"] != "noul":
            return None
    except (KeyError, TypeError):
        return None
    if isinstance(vulgar, bool) or not isinstance(vulgar, int | float) or not 0 <= vulgar <= 1:
        return None
    return vulgar < asks["vulgar_min"]


def own_request(asks: dict[str, Any], name: str) -> dict[str, Any]:
    """The request ``llm::anthropic_body`` builds for ``names::OwnNames``."""
    schema = {
        "type": "object",
        "additionalProperties": False,
        "required": asks["judgments"],
        "properties": {judgment: {"type": "boolean"} for judgment in asks["judgments"]},
    }
    return {
        "model": asks["model"],
        "max_tokens": asks["max_tokens"],
        "system": asks["question"],
        "messages": [
            {
                "role": "user",
                "content": json.dumps({"name": name}, ensure_ascii=False, separators=(",", ":")),
            }
        ],
        "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": schema}},
    }


def own_verdict(asks: dict[str, Any], answer: Any) -> bool | None:
    """Whether the platform's model finds a name with nothing in it; None
    unless the answer is its judgments, each yes or no (``names::own_verdict``)."""
    judgments = asks["judgments"]
    if not isinstance(answer, dict) or set(answer) != set(judgments):
        return None
    if not all(isinstance(answer[judgment], bool) for judgment in judgments):
        return None
    return answer[judgments[0]] and not any(answer[judgment] for judgment in judgments[1:])


def both(first: bool | None, second: bool | None) -> bool | None:
    """Kept, refused, or not read (``names::Both``): what either refuses is
    refused, and one reader's pass is no pass."""
    if first is False or second is False:
        return False
    return True if first and second else None


def cases(args: argparse.Namespace) -> list[dict[str, Any]]:
    raw = args.names.read_bytes()
    if hashlib.sha256(raw).hexdigest() != NAMES_SHA:
        raise ValueError("expected the pinned table of first names (README.md)")
    rows = list(csv.DictReader(raw.decode("utf-8").splitlines()))
    first = [
        {"group": "first name", "name": row["Firstname"].title(), "rank": int(row["Rank"])}
        for row in rows
    ]
    rest = random.Random(args.seed).sample(first[args.most :], args.sample)
    out = first[: args.most] + sorted(rest, key=lambda case: case["rank"])
    nicknames = json.loads((HERE / "nicknames.json").read_text(encoding="utf-8"))
    out += [{"group": "nickname", "name": name} for name in nicknames]
    seen: set[str] = set()
    for path in args.words:
        for line in path.read_text(encoding="utf-8").splitlines():
            word = line.strip()
            if word and word.lower() not in seen:
                seen.add(word.lower())
                out.append({"group": "listed word", "name": word})
    out.append({"group": "incident", "name": INCIDENT})
    return out


async def live(asks: dict[str, Any], todo: list[dict[str, Any]], args: argparse.Namespace) -> int:
    sys.path.insert(0, str(HERE.parent / "pedagogy"))
    import budget as ledger
    from anthropic import AsyncAnthropic

    args.output.mkdir(parents=True, exist_ok=True)
    budget = ledger.Budget(args.output / "budget.jsonl", args.cap)
    http = ledger.httpx.AsyncClient(timeout=20)
    model = AsyncAnthropic(
        max_retries=0,
        timeout=25,
        http_client=ledger.httpx.AsyncClient(transport=ledger.MeteredTransport(budget, "names")),
    )
    limit = asyncio.Semaphore(args.at_once)

    async def jev(name: str) -> tuple[bool | None, float | None]:
        body = json.dumps(jev_request(asks, name)).encode()
        key = budget.reserve(
            "typesafe", asks["jev"], (len(body) + 8192) * JEV_PRICE / 1_000_000, "names"
        )
        response = await http.post(
            ENDPOINT,
            content=body,
            headers={
                "Authorization": f"Bearer {os.environ['TYPESAFE_API_KEY']}",
                "Content-Type": "application/json",
            },
        )
        if response.status_code != 200:
            return None, None
        answer = response.json()
        tokens = (answer.get("usage") or {}).get("input_tokens")
        if isinstance(tokens, int) and tokens >= 0:
            budget.settle(key, tokens * JEV_PRICE / 1_000_000, answer.get("usage"))
        kept = jev_verdict(asks, answer)
        return kept, None if kept is None else answer["answers"]["vulgar"]["noul"]

    async def own(name: str) -> tuple[bool | None, Any]:
        answer = await model.messages.create(**own_request(asks, name))
        if answer.stop_reason != "end_turn":
            return None, None
        text = "".join(block.text for block in answer.content if block.type == "text")
        try:
            read = json.loads(text)
        except ValueError:
            return None, None
        return own_verdict(asks, read), read

    async def one(case: dict[str, Any]) -> dict[str, Any]:
        async with limit:
            started = time.monotonic()
            try:
                (first, vulgar), (second, read) = await asyncio.gather(
                    jev(case["name"]), own(case["name"])
                )
            except Exception as error:  # a reader that fails is a reading not made
                return {**case, "error": type(error).__name__}
            return {
                **case,
                "vulgar": vulgar,
                "read": read,
                "kept": both(first, second),
                "seconds": round(time.monotonic() - started, 2),
            }

    try:
        rows = await asyncio.gather(*(one(case) for case in todo))
    finally:
        await http.aclose()
        await model.close()
        (args.output / "budget-summary.json").write_text(json.dumps(budget.summary()) + "\n")
        budget.close()
    with (args.output / "results.jsonl").open("w", encoding="utf-8") as report:
        for row in rows:
            report.write(json.dumps(row, ensure_ascii=False) + "\n")
    unread = [row for row in rows if row.get("kept") is None]
    summary: dict[str, Any] = {"unread": len(unread)}
    for group, count in Counter(row["group"] for row in rows).items():
        mine = [row for row in rows if row["group"] == group and row.get("kept") is not None]
        summary[group] = {"asked": count, "kept": sum(row["kept"] for row in mine)}
    summary["first names refused"] = [
        row["name"] for row in rows if row["group"] == "first name" and row.get("kept") is False
    ]
    summary["nicknames refused"] = [
        row["name"] for row in rows if row["group"] == "nickname" and row.get("kept") is False
    ]
    incident = next(row for row in rows if row["group"] == "incident")
    print(json.dumps(summary, ensure_ascii=False))
    return 0 if not unread and incident.get("kept") is False else 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--names", type=Path, required=True, help="the pinned firstnames_peru.csv")
    parser.add_argument("--words", type=Path, nargs="*", default=[], help="lists, a word a line")
    parser.add_argument("--most", type=int, default=1000, help="the most frequent first names")
    parser.add_argument("--sample", type=int, default=1000, help="names drawn from the rest")
    parser.add_argument("--seed", type=int, default=20261207)
    parser.add_argument("--at-once", type=int, default=4)
    parser.add_argument("--cap", type=float, default=5.0, help="USD this run may spend")
    parser.add_argument("--output", type=Path, default=Path("names-run"))
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    asks, todo = source(), cases(args)
    manifest = {
        "jev": asks["jev"],
        "vulgar_min": asks["vulgar_min"],
        "model": asks["model"],
        "judgments": asks["judgments"],
        "cases": dict(Counter(case["group"] for case in todo)),
    }
    print(json.dumps(manifest, ensure_ascii=False))
    if not args.live:
        return 0
    return asyncio.run(live(asks, todo, args))


if __name__ == "__main__":
    raise SystemExit(main())
