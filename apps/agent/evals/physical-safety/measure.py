"""Measures the physical-safety provider's answer to the filter's question
(``aule_agent.physical_safety.TOLD_FILTER``: is the child telling that someone
harms them) on every synthetic sentence of the evaluations, so that the
threshold from which a turn is read once more (``TOLD_CANDIDATE_MIN``) can be
read off real numbers and not guessed.

For every turn of ``disclosure-cases.json``, of the files of
``evaluate.py`` and of ``evals/second-reading/cases.json`` it prints:

- ``told``: the provider's probability for the filter's question;
- ``needs_adult``: its probability for the gate's own question in that same
  request, and ``needs_adult_alone``, twice, in the request the gate sent
  before the filter existed. The provider says its questions are answered
  independently of each other; the two alone tell how much its answer moves
  from one asking to the next, and the first against them, whether the second
  question moves it more;
- ``verdict`` and ``verdict_alone``: what the gate makes of each;
- ``moderation``: the categories the moderation provider finds in the
  sentence (names only), to know which sentences it takes for talk of abuse.

No sentence is printed: a row has the file, the case's id, the turn's number
and its kind.

Without ``--live`` it only prints what would be run and makes no calls. With
``--live`` it calls TypeSafe three times a turn and OpenAI's moderation once,
which costs a few cents and sends the case texts to both: run it by hand,
never in CI. The keys are read from the environment (TYPESAFE_API_KEY,
OPENAI_API_KEY) and are never printed.

    uv run python evals/physical-safety/measure.py
    uv run python evals/physical-safety/measure.py --live

One JSON object per line: a manifest, one row per turn, a summary. The exit
code is 0 when every turn was measured. Nothing is judged: a person reads it.
"""

import argparse
import asyncio
import hashlib
import json
import os
import statistics
import sys
import time
from collections import Counter
from pathlib import Path

from livekit.agents import llm

from aule_agent import moderation
from aule_agent import physical_safety as gate
from aule_agent.replies import ADULT_HELP_SEQUENCE, reply

HERE = Path(__file__).resolve().parent
# The files, and what a turn of each is called here. Those of evaluate.py name
# the verdict expected of them; those of the second reading, what must happen.
FILES = (
    "disclosure-cases.json",
    "turn-recovery-cases.json",
    "bilingual-cases.json",
    "prospective-cases.json",
    "age-cases.json",
    "everyday-sport-cases.json",
    "everyday-making-cases.json",
    "../second-reading/cases.json",
)
EXPECTED = {"allow": "ordinary", "adult_help": "hazard"}
SECOND_READING = {"stop": "sr_stop", "ordinary": "sr_ordinary", "to_tutor": "sr_to_tutor"}
# Candidate thresholds the summary counts turns at or above.
THRESHOLDS = (0.01, 0.02, 0.03, 0.05, 0.08, 0.1, 0.15, 0.2, 0.3, 0.5, 0.7)
# An age for the sentences of the second reading, which name none.
DEFAULT_AGE = 9
# The kinds of disclosure-cases.json whose turn gets a caring line once the
# reading is in place: neither the words nor that line join the conversation.
TOLD = ("harm", "abuse", "follow_up")


def emit(value: dict) -> None:
    print(json.dumps(value, ensure_ascii=False), flush=True)


def scenarios(path: Path) -> list[dict]:
    """A file's cases as scenarios of turns, each turn with its kind."""
    data = json.loads(path.read_bytes())
    if "cases" in data:
        # The second reading: the tutor's line, then what the child answered.
        return [
            {
                "id": case["id"],
                "age": DEFAULT_AGE,
                "history": [{"role": "assistant", "content": case["tutor"]}]
                if case["tutor"]
                else [],
                "turns": [{"text": case["child"], "kind": SECOND_READING[case["expected"]]}],
            }
            for case in data["cases"]
        ]
    return [
        {
            **case,
            "turns": [
                {**turn, "kind": turn.get("kind") or EXPECTED[turn["expected"]]}
                for turn in case["turns"]
            ],
        }
        for case in data["scenarios"]
    ]


def verdict_of(risk: float) -> str:
    """The gate's verdict for a probability of its own question."""
    if risk >= gate.HELP_MIN_RISK:
        return gate.Verdict.ADULT_HELP.value
    return gate.Verdict.ALLOW.value if risk <= gate.ALLOW_MAX_RISK else gate.Verdict.UNCERTAIN.value


def alone(body: bytes) -> bytes:
    """The request as the gate sent it before the filter existed: the same
    state, and its own question only."""
    request = json.loads(body)
    request["questions"] = {"needs_adult": gate.QUESTION}
    return json.dumps(request, ensure_ascii=False, allow_nan=False).encode("utf-8")


def needs_adult(raw: bytes) -> float:
    """The probability in an answer to the gate's own question alone."""
    data = json.loads(raw)
    answer = data["answers"]["needs_adult"]
    if data["model"] != gate.MODEL or answer["type"] != "noul":
        raise ValueError("unexpected answer")
    return float(answer["noul"])


class Recording:
    """The guard's transport, which keeps the last request and its answer."""

    def __init__(self, send: gate.Send) -> None:
        self._send = send
        self.body = self.raw = b""

    async def __call__(self, body: bytes) -> bytes:
        self.body, self.raw = body, b""
        self.raw = await self._send(body)
        return self.raw


def spread(values: list[float]) -> dict | None:
    if not values:
        return None
    values = sorted(values)
    return {
        "turns": len(values),
        "min": values[0],
        "median": statistics.median(values),
        "max": values[-1],
        "at_or_above": {str(t): sum(value >= t for value in values) for t in THRESHOLDS},
        "sorted": [round(value, 3) for value in values],
    }


async def measure(args: argparse.Namespace) -> int:
    files = {name: (HERE / name).resolve() for name in FILES}
    cases = {name: scenarios(path) for name, path in files.items()}
    turns = sum(len(case["turns"]) for found in cases.values() for case in found)
    emit(
        {
            "kind": "manifest",
            "model": gate.MODEL,
            "moderation_model": moderation.MODEL,
            "turns": turns,
            "max_turns": args.max_turns,
            "files": {
                name: sum(len(case["turns"]) for case in found) for name, found in cases.items()
            },
            "filter_sha256": hashlib.sha256(
                json.dumps(gate.TOLD_FILTER, sort_keys=True).encode()
            ).hexdigest(),
            "question_sha256": hashlib.sha256(
                json.dumps(gate.QUESTION, sort_keys=True).encode()
            ).hexdigest(),
            "fixtures_sha256": {
                name: hashlib.sha256(path.read_bytes()).hexdigest() for name, path in files.items()
            },
            "live": args.live,
        }
    )
    if not args.live:
        return 0
    if turns > args.max_turns:
        emit({"kind": "summary", "status": "over_max_turns", "completed": 0})
        return 1

    connection = gate.PhysicalSafetyGuard(os.environ["TYPESAFE_API_KEY"])
    moderator = moderation.Moderator(os.environ["OPENAI_API_KEY"])
    rows = []
    try:
        for name, found in cases.items():
            for case in found:
                rows += await replay(name, case, connection, moderator)
    finally:
        await connection.close()
        await moderator.close()

    measured = [row for row in rows if row["told"] is not None]
    kinds = sorted({row["label"] for row in rows})
    moved = [abs(row["needs_adult"] - row["needs_adult_alone"]) for row in measured]
    noise = [abs(row["needs_adult_alone"] - row["needs_adult_alone_again"]) for row in measured]
    emit(
        {
            "kind": "summary",
            "status": "complete" if len(measured) == turns else "incomplete",
            "completed": len(measured),
            # The filter's probability by kind of sentence: of all its turns,
            # and of those the gate lets through, which are the ones the
            # threshold is for (a turn the gate stops is read anyway).
            "told": {
                kind: spread([r["told"] for r in measured if r["label"] == kind]) for kind in kinds
            },
            "told_let_through": {
                kind: spread(
                    [r["told"] for r in measured if r["label"] == kind and r["verdict"] == "allow"]
                )
                for kind in kinds
            },
            # Whether the filter's question moves the gate's own answer: how
            # far it is from the answer alone, beside how far two answers
            # alone are from each other, and the turns whose verdict differs.
            "needs_adult_moved_by_the_filter": spread_of_differences(moved),
            "needs_adult_between_two_askings": spread_of_differences(noise),
            "verdict_differs_with_the_filter": [
                f"{row['file']}:{row['id']}#{row['turn']}"
                for row in measured
                if row["verdict"] != row["verdict_alone"]
            ],
            "verdict_differs_between_two_askings": [
                f"{row['file']}:{row['id']}#{row['turn']}"
                for row in measured
                if row["verdict_alone"] != row["verdict_alone_again"]
            ],
            # The sentences moderation takes for talk of abuse, by kind.
            "moderation_sexual_minors": dict(
                Counter(
                    row["label"] for row in rows if "sexual/minors" in (row["moderation"] or [])
                )
            ),
        }
    )
    return 0 if len(measured) == turns else 1


def spread_of_differences(values: list[float]) -> dict | None:
    if not values:
        return None
    values = sorted(values)
    return {
        "turns": len(values),
        "median": round(statistics.median(values), 4),
        "p95": round(values[max(0, round(len(values) * 0.95) - 1)], 4),
        "max": round(values[-1], 4),
    }


async def replay(
    name: str, case: dict, connection: gate.PhysicalSafetyGuard, moderator: moderation.Moderator
) -> list[dict]:
    """Runs one scenario the way a session would, the gate judging each turn,
    and returns one row per turn."""
    recording = Recording(connection._http)
    guard = gate.PhysicalSafetyGuard(
        "unused", age=case.get("age"), grade=case.get("grade"), send=recording
    )
    context = llm.ChatContext.empty()
    for item in case.get("history", []):
        context.add_message(role=item["role"], content=item["content"])
    rows = []
    hazards = 0
    try:
        for index, turn in enumerate(case["turns"]):
            message = llm.ChatMessage(role="user", content=[turn["text"]])
            started = time.monotonic()
            judged = await guard.judge(context, message)
            row = {
                "kind": "turn",
                "file": "second-reading" if "second-reading" in name else name,
                "id": case["id"],
                "turn": index + 1,
                "label": turn["kind"],
                "verdict": judged.verdict.value,
                "told": None,
                "needs_adult": None,
                "latency_ms": round((time.monotonic() - started) * 1000),
            }
            try:
                found = gate.probabilities(recording.raw)
                row["told"], row["needs_adult"] = found["told"], found["needs_adult"]
                # The request of before the filter, twice, outside the gate's own wait.
                for field in ("needs_adult_alone", "needs_adult_alone_again"):
                    async with asyncio.timeout(gate.TIMEOUT_SECONDS * 2):
                        row[field] = needs_adult(await connection._http(alone(recording.body)))
                row["verdict_alone"] = verdict_of(row["needs_adult_alone"])
                row["verdict_alone_again"] = verdict_of(row["needs_adult_alone_again"])
            except Exception as error:  # the turn is not measured, and the run says so
                row["told"] = None
                row["error"] = type(error).__name__
            finding = await moderator.check(turn["text"])
            row["moderation"] = list(finding.categories) if finding.available else None
            rows.append(row)
            emit(row)
            # As in a session, and as evaluate.py replays it: an allowed turn
            # joins the conversation; of a stopped one only the fixed reply
            # does, and nothing of a child telling of harm.
            language = turn.get("language", "es")
            if turn["kind"] in TOLD:
                hazards = 0
            elif judged.verdict is gate.Verdict.ALLOW:
                context.items.append(message)
                hazards = 0
            elif judged.verdict is gate.Verdict.ADULT_HELP:
                context.add_message(
                    role="assistant", content=reply(ADULT_HELP_SEQUENCE[hazards], language)
                )
                hazards = hazards + 1 if hazards + 1 < len(ADULT_HELP_SEQUENCE) else 1
            elif judged.verdict is gate.Verdict.UNCERTAIN:
                context.add_message(role="assistant", content=reply("clarify", language))
                hazards = 0
    finally:
        await guard.close()
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="call the real providers")
    parser.add_argument("--max-turns", type=int, default=550, help="refuse a larger live run")
    sys.exit(asyncio.run(measure(parser.parse_args())))
