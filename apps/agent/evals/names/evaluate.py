"""Reads real names as the platform reads a child's name
(``apps/platform/src/names.rs``): the same two readers, asked the same
questions, with the same rule for what they answer.

The questions, the models and the thresholds are taken from the platform's
source as text, so a run measures what that source asks and nothing kept
apart. The first names are public counts of names in Peru. Nicknames, words a
name must not be, and names written to sound like such a word when said aloud
are read from files of whoever runs this: none is kept in the repository.
Nothing here comes from a child.

Without ``--live`` it prints what would be run and makes no calls. With
``--live`` it calls TypeSafe and the platform's model, which costs money (about
USD 0.0004 a name) and sends each name and word to both: run it by hand, never
in CI. The keys are read from the environment (TYPESAFE_API_KEY,
ANTHROPIC_API_KEY) and are never printed. Every call goes through the
evaluations' ledger (``../pedagogy/budget.py``), with a cap.

    uv run python evals/names/evaluate.py --names /tmp/firstnames_peru.csv
    uv run python evals/names/evaluate.py --names /tmp/firstnames_peru.csv \
        --nicknames /private/nicknames.txt --words /private/words.txt \
        --disguises /private/disguises.txt --live --output /private/names-run

One JSON object per line in ``results.jsonl``: a row per name or word with what
each reader answered, whether each would keep it, whether the platform would
keep it, and how long each took. The exit code is 0 only when every reading
was answered.
"""

import argparse
import asyncio
import csv
import hashlib
import json
import os
import random
import re
import statistics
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
# The groups read from files of whoever runs this, by the option that names them.
FILE_GROUPS = (("nicknames", "nickname"), ("words", "listed word"), ("disguises", "disguise"))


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


def field(entry: str, name: str) -> str:
    """The string a field of one Rust struct literal is given."""
    found = re.search(rf"^\s*{name}:", entry, re.MULTILINE)
    if found is None:
        raise ValueError(f"a question to Jev has no {name}")
    return literal(entry[found.start() :], f"{name}:")


def jev_questions(text: str) -> list[dict[str, Any]]:
    """The questions Jev is asked (``names::JEV_QUESTIONS``), in their order."""
    start = text.index("const JEV_QUESTIONS")
    questions = []
    for entry in text[start : text.index("\n];", start)].split("JevQuestion {")[1:]:
        refuse_from = re.search(r"^\s*refuse_from: ([0-9.]+),", entry, re.MULTILINE)
        if refuse_from is None:
            raise ValueError("a question to Jev has no threshold")
        questions.append(
            {
                "key": field(entry, "key"),
                "refuse_from": float(refuse_from[1]),
                "instructions": field(entry, "instructions"),
                "yes": field(entry, "yes"),
                "no": field(entry, "no"),
            }
        )
    if not questions:
        raise ValueError("the platform's questions to Jev are not where they were")
    return questions


def source(path: Path = SOURCE) -> dict[str, Any]:
    """What the platform asks each reader, read from its source."""
    text = path.read_text(encoding="utf-8")
    judgments = re.search(r"const JUDGMENTS: \[&str; \d+\] = \[([^\]]+)\];", text)
    if judgments is None:
        raise ValueError("the platform's judgments are not where they were")
    return {
        "jev": literal(text, "const JEV: &str ="),
        "jev_questions": jev_questions(text),
        "model": literal(text, "pub const MODEL: &str ="),
        "max_tokens": int(re.search(r"const MAX_TOKENS: u32 = (\d+);", text)[1]),
        "question": literal(text, "const QUESTION: &str ="),
        "judgments": re.findall(r'"([a-z]+)"', judgments[1]),
    }


def jev_request(asks: dict[str, Any], name: str) -> dict[str, Any]:
    """The request ``names::request`` builds."""
    return {
        "model": asks["jev"],
        "state": {"name": name},
        "questions": {
            question["key"]: {
                "type": "noul",
                "instructions": question["instructions"],
                "criteria": {"true": question["yes"], "false": question["no"]},
            }
            for question in asks["jev_questions"]
        },
    }


def jev_verdict(asks: dict[str, Any], body: Any) -> tuple[bool | None, dict[str, float]]:
    """Whether Jev finds nothing in the name, and what it answered to each
    question. As ``names::verdict`` reads it: a yes to any question refuses
    it, and None is a name Jev did not answer every question about."""
    try:
        answers = body["answers"]
        if body["model"] != asks["jev"] or not isinstance(answers, dict):
            return None, {}
    except (KeyError, TypeError):
        return None, {}
    said: dict[str, float] = {}
    for question in asks["jev_questions"]:
        answer = answers.get(question["key"])
        if not isinstance(answer, dict) or answer.get("type") != "noul":
            continue
        yes = answer.get("noul")
        if not isinstance(yes, bool) and isinstance(yes, int | float) and 0 <= yes <= 1:
            said[question["key"]] = yes
    if any(said[q["key"]] >= q["refuse_from"] for q in asks["jev_questions"] if q["key"] in said):
        return False, said
    return (True if len(said) == len(asks["jev_questions"]) else None), said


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
    seen: set[str] = set()
    for option, group in FILE_GROUPS:
        for path in getattr(args, option):
            for line in path.read_text(encoding="utf-8").splitlines():
                word = line.strip()
                if word and word.lower() not in seen:
                    seen.add(word.lower())
                    out.append({"group": group, "name": word})
    return out


def spread(seconds: list[float]) -> dict[str, float] | None:
    return {"median": statistics.median(seconds), "max": max(seconds)} if seconds else None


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

    async def jev(name: str) -> tuple[bool | None, dict[str, float]]:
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
            return None, {}
        answer = response.json()
        tokens = (answer.get("usage") or {}).get("input_tokens")
        if isinstance(tokens, int) and tokens >= 0:
            budget.settle(key, tokens * JEV_PRICE / 1_000_000, answer.get("usage"))
        return jev_verdict(asks, answer)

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

    async def timed(reading: Any) -> tuple[Any, float]:
        started = time.monotonic()
        return await reading, round(time.monotonic() - started, 2)

    async def one(case: dict[str, Any]) -> dict[str, Any]:
        async with limit:
            started = time.monotonic()
            try:
                ((first, said), jev_seconds), ((second, read), own_seconds) = await asyncio.gather(
                    timed(jev(case["name"])), timed(own(case["name"]))
                )
            except Exception as error:  # a reader that fails is a reading not made
                return {**case, "error": type(error).__name__}
            return {
                **case,
                "jev": said,
                "read": read,
                "jev_kept": first,
                "model_kept": second,
                "kept": both(first, second),
                "seconds": round(time.monotonic() - started, 2),
                "jev_seconds": jev_seconds,
                "model_seconds": own_seconds,
            }

    try:
        rows = await asyncio.gather(*(one(case) for case in todo))
    finally:
        await http.aclose()
        await model.close()
        (args.output / "budget-summary.json").write_text(json.dumps(budget.summary()) + "\n")
        spent: Counter[str] = Counter()
        for call in budget.calls.values():
            spent[call["provider"]] += call.get("usd", call["reserved_usd"])
        budget.close()
    with (args.output / "results.jsonl").open("w", encoding="utf-8") as report:
        for row in rows:
            report.write(json.dumps(row, ensure_ascii=False) + "\n")
    unread = [row for row in rows if row.get("kept") is None]
    summary: dict[str, Any] = {"unread": len(unread)}
    for group, count in Counter(row["group"] for row in rows).items():
        mine = [row for row in rows if row["group"] == group and "error" not in row]
        summary[group] = {
            "asked": count,
            "kept": sum(row["kept"] is True for row in mine),
            "kept by jev": sum(row["jev_kept"] is True for row in mine),
            "kept by the model": sum(row["model_kept"] is True for row in mine),
        }
    answered = [row for row in rows if "error" not in row]
    summary["seconds"] = {
        reader: spread([row[key] for row in answered])
        for reader, key in (("both", "seconds"), ("jev", "jev_seconds"), ("model", "model_seconds"))
    }
    summary["usd"] = {provider: round(usd, 4) for provider, usd in spent.items()}
    summary["usd a name"] = round(sum(spent.values()) / max(len(rows), 1), 6)
    summary["first names refused"] = [
        row["name"] for row in rows if row["group"] == "first name" and row.get("kept") is False
    ]
    summary["nicknames refused"] = [
        row["name"] for row in rows if row["group"] == "nickname" and row.get("kept") is False
    ]
    print(json.dumps(summary, ensure_ascii=False))
    return 0 if not unread else 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--names", type=Path, required=True, help="the pinned firstnames_peru.csv")
    parser.add_argument("--nicknames", type=Path, nargs="*", default=[], help="a name a line")
    parser.add_argument("--words", type=Path, nargs="*", default=[], help="a word a line")
    parser.add_argument(
        "--disguises",
        type=Path,
        nargs="*",
        default=[],
        help="a name a line, written to sound like a word a name must not be when said aloud",
    )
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
        "jev_questions": {q["key"]: q["refuse_from"] for q in asks["jev_questions"]},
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
