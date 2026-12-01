#!/usr/bin/env python3
"""Grades the examples of saved sessions again with the examples judge as it
is now (``meaning``), without running the tutor again. No calls without --live.

Each saved session of the source folder is copied to the output folder with
the new verdict in place of its ``examples``, and the examples judge's calls
in its ``calls`` replaced by the new one; the first judge's verdict, the
checks and the turns stay as they were. The output folder has its own ledger,
and its verdicts count once a calibration of the judge passed there
(``calibrate.py --output`` the same folder). A session already graded there
is not graded again. Only the tutor's visible lines of synthetic sessions are
sent, as ``evaluate.py`` sends them.
"""

import argparse
import asyncio
import json
import logging
import os
import sys
from pathlib import Path

import meaning
from budget import Budget
from evaluate import examples_client
from report import results


def regraded(row, found, calls):
    """The saved session with the new verdict and the judge's new calls."""
    kept = [call for call in row.get("calls", []) if not call["label"].endswith(":examples")]
    saved = {key: value for key, value in row.items() if key not in ("expression", "answer")}
    return dict(saved, examples=found, calls=kept + calls, examples_regraded=True)


async def grade(budget, row, output):
    path = output / f"{row['id']}-{row['arm']}-{row['repetition']}.json"
    if path.exists():
        return "kept"
    calls = []
    label = f"{row['id']}:{row['arm']}:{row['repetition']}:examples"
    try:
        async with examples_client(budget, label, calls) as api:
            found = await meaning.judge(
                api, row["expression"], row["answer"], meaning.visible(row["turns"])
            )
    except Exception as error:
        found = dict(
            model=meaning.MODEL,
            status="error",
            error=type(error).__name__,
            examples=[],
            changed=None,
            unclear=0,
        )
    path.write_text(json.dumps(regraded(row, found, calls), ensure_ascii=False, indent=2) + "\n")
    return found["status"]


def selected(source, arms):
    """The saved sessions of these arms, with the exercise each was on."""
    from cases import cases, regressions

    known = {case["id"]: case for case in cases() + regressions()}
    rows = [row for row in results(source) if not arms or row["arm"] in arms]
    for row in rows:
        case = known[row["id"]]
        row["expression"], row["answer"] = case["expression"], case["answer"]
    return rows


async def main(args):
    source, output = Path(args.source), Path(args.output)
    rows = selected(source, set(args.arm))
    print(
        json.dumps(
            dict(sessions=len(rows), model=meaning.MODEL, settings=meaning.SETTINGS), indent=2
        ),
        flush=True,
    )
    if not args.live:
        return 0
    if args.credentials:
        credentials = Path(args.credentials)
        if credentials.stat().st_mode & 0o077:
            raise ValueError("credential file must be private (0600)")
        for name in ("ANTHROPIC_API_KEY", "OPENAI_API_KEY"):
            value = json.loads(credentials.read_text()).get(name)
            if value:
                os.environ[name] = value
    output.mkdir(parents=True, exist_ok=True)
    budget = Budget(output / "budget.jsonl", args.budget)
    sem = asyncio.Semaphore(args.concurrency)

    async def bounded(row):
        async with sem:
            return await grade(budget, row, output)

    try:
        statuses = await asyncio.gather(*(bounded(row) for row in rows))
    finally:
        (output / "cost.json").write_text(json.dumps(budget.summary(), indent=2) + "\n")
        budget.close()
    counts = {status: statuses.count(status) for status in set(statuses)}
    print(json.dumps(dict(statuses=counts, cost=budget.summary()), indent=2), flush=True)
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", help="folder of saved sessions")
    parser.add_argument("--output", required=True, help="a new folder, with its own ledger")
    parser.add_argument("--arm", action="append", default=[], help="only these arms")
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--credentials", help="private JSON file; never a key on the command line")
    parser.add_argument("--budget", type=float, default=5)
    parser.add_argument("--concurrency", type=int, default=4)
    logging.basicConfig(level=logging.ERROR)
    sys.exit(asyncio.run(main(parser.parse_args())))
