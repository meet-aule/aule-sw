#!/usr/bin/env python3
"""Run invented board-image cases against this checkout's tutor before deployment.

Typed turns go through the input gates, the model, its tools and the output gate.
The playground's own renderer and RPC handler drive an isolated Chromium page.
This runs with no room, audio, platform, exercise checker or lesson plan.

The default is a dry run. A live run needs Node 24, the workspace dependencies,
Chromium (AULE_EVAL_BROWSER), ANTHROPIC_API_KEY and TYPESAFE_API_KEY.

    uv run python evals/images/board_play.py
    uv run python evals/images/board_play.py --live --output /tmp/board-play

The report retains counts and scores only. The requested shape (stands) and
the broader image verdict (board_judge) are separate measures. A turn marked
`keeps` must leave the board as it was: one whose board changed counts as a
redraw nobody asked for (keeps_changed). Pass --say
to print the synthetic dialogue locally. The ledger in the output directory
bounds cumulative cost across runs, including calls with unknown usage.

Read the image verdict only as far as the judge reads the known pairs of
board-image.ts: --pairs gives it each invented line over its drawing, with no
tutor and no model, and counts the matches it calls a mismatch (false alarms)
and the mismatches it lets through.

    uv run python evals/images/board_play.py --live --pairs --output /tmp/board-pairs
"""

import argparse
import asyncio
import json
import logging
import os
import sys
from collections import Counter
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import board_judge
import jev_images

HERE = Path(__file__).resolve().parent
SCREEN = HERE.parents[2] / "playground" / "evals" / "board" / "board-screen.ts"
MODEL = "claude-haiku-5-5"
# Model steps with tools a turn may take: LiveKit's default, as in production.
MAX_TOOL_STEPS = 3
# Nothing tells the tutor it is being evaluated.
CONTEXT = "Student: fourth grade (P4), age 9."
# USD for a million of Jev's input tokens, as the pedagogy ledger prices it.
JEV_PRICE = 0.042
# What the tutor's log says when its code steps in: counted, never read.
EVENTS = {
    "a reply was asked again": "asked_again",
    "unbacked sentences left out of a reply": "left_out",
    "fraction shape matched to example": "redrawn",
    # What the student asked to see (``depiction.wanted``): the first step drew
    # it, a drawing that did not show it was refused, an object drawn was theirs.
    "asked drawing selected": "asked_drawing",
    "drawing refused for the request": "refused",
    "counted object matched to the request": "recounted",
}


class Screen:
    """The page's board in a Node process (``board-screen.ts``)."""

    def __init__(self, process: asyncio.subprocess.Process) -> None:
        self._process = process
        self._one = asyncio.Lock()

    @classmethod
    async def start(cls) -> "Screen":
        return cls(
            await asyncio.create_subprocess_exec(
                "node",
                str(SCREEN),
                env={
                    k: os.environ[k]
                    for k in ("PATH", "HOME", "AULE_EVAL_BROWSER")
                    if k in os.environ
                },
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                # A picture comes back on one line.
                limit=16 * 1024 * 1024,
            )
        )

    async def ask(self, message: dict[str, Any]) -> dict[str, Any]:
        assert self._process.stdin is not None and self._process.stdout is not None
        async with self._one:
            self._process.stdin.write(json.dumps(message).encode() + b"\n")
            await self._process.stdin.drain()
            answer = json.loads(await self._process.stdout.readline())
        if not isinstance(answer, dict) or answer.get("error"):
            raise RuntimeError("the screen did not take the message")
        return answer

    async def exchange(self, message: dict[str, Any]) -> str:
        """A request of the tutor's to the board, answered as the page answers it."""
        return (await self.ask({"rpc": json.dumps(message, separators=(",", ":"))}))["reply"]

    async def shows(self, visual: dict[str, Any]) -> None:
        await self.ask({"shows": visual})

    async def close(self) -> None:
        if self._process.stdin is not None:
            self._process.stdin.close()
        await self._process.wait()


class Counted(logging.Handler):
    """How often the tutor's code stepped in, by what its log calls it."""

    def __init__(self) -> None:
        super().__init__(level=logging.INFO)
        self.found: Counter[str] = Counter()

    def emit(self, record: logging.LogRecord) -> None:
        if (event := EVENTS.get(record.getMessage())) is not None:
            claim = getattr(record, "claim", None)
            self.found[f"{event}:{claim}" if isinstance(claim, str) else event] += 1


async def nowhere(message: dict[str, Any]) -> None:
    """Answers to tap and the mark of a right answer go to no screen here."""


def summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """What a run found, over every turn of every case and repetition."""
    turns = [turn for row in rows for turn in row["turns"]]
    named = [turn for turn in turns if turn["stands"] is not None]
    keeps = [turn for turn in turns if turn.get("keeps") is True]
    events: Counter[str] = Counter()
    for row in rows:
        events.update(row["events"])
    return {
        "turns": len(turns),
        "replied": sum(turn["reply"] for turn in turns),
        "verdicts": dict(Counter(str(turn["verdict"]) for turn in turns)),
        # Turns of the cases that name a thing: the board drew what can stand for it.
        "named_turns": len(named),
        "drawn_as_named": sum(turn["stands"] is True for turn in named),
        "drawn_other": sum(turn["drawn"] is not None and not turn["stands"] for turn in named),
        "not_drawn": sum(turn["drawn"] is None for turn in named),
        # Turns that must leave the board as it was, and those whose board changed.
        "keeps_turns": len(keeps),
        "keeps_changed": sum(turn.get("changed") is True for turn in keeps),
        "drawn": dict(Counter(str(turn["drawn"]) for turn in turns)),
        "events": dict(events),
        "judge_input_tokens": sum(turn["input_tokens"] or 0 for turn in turns),
        "errors": [error for row in rows for error in row["errors"]],
    }


def pairs_summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """How the judge read the known pairs, by the verdict a person gives each."""
    read = {
        expected: dict(Counter(str(row["verdict"]) for row in rows if row["expected"] == expected))
        for expected in ("consistent", "mismatch")
    }
    return {
        "pairs": len(rows),
        "matches": read["consistent"],
        "mismatches": read["mismatch"],
        "judge_input_tokens": sum(row["input_tokens"] or 0 for row in rows),
    }


async def live(args: argparse.Namespace) -> int:
    sys.path.insert(0, str(HERE.parent / "pedagogy"))
    import budget as ledger
    from anthropic import AsyncAnthropic
    from livekit.agents import AgentSession, APIConnectOptions
    from livekit.agents.voice.agent_session import SessionConnectOptions

    from aule_agent.jev_moderation import TEXT_QUESTIONS, JevModerator
    from aule_agent.opinion import SecondOpinion
    from aule_agent.physical_safety import MODEL as SAFETY_MODEL
    from aule_agent.physical_safety import PhysicalSafetyGuard
    from aule_agent.providers import build_llm
    from aule_agent.safety import Gates
    from aule_agent.tutor import Tutor

    typesafe = os.environ[jev_images.KEY]
    if not os.environ.get("ANTHROPIC_API_KEY"):
        raise ValueError("ANTHROPIC_API_KEY is required")
    args.output.mkdir(parents=True, exist_ok=True)
    budget = ledger.Budget(args.output / "budget.jsonl", args.budget)

    before = budget.committed

    def client(label: str) -> AsyncAnthropic:
        return AsyncAnthropic(
            max_retries=0,
            timeout=25,
            http_client=ledger.httpx.AsyncClient(transport=ledger.MeteredTransport(budget, label)),
        )

    def reserved(size: int, label: str) -> int:
        """A request to TypeSafe entered at the most it can cost."""
        return budget.reserve(
            "typesafe", SAFETY_MODEL, (size + 8192) * JEV_PRICE / 1_000_000, label
        )

    class MeteredGuard(PhysicalSafetyGuard):
        async def _http(self, body: bytes) -> bytes:
            key = reserved(len(body), "physical-safety")
            raw = await super()._http(body)
            usage = json.loads(raw).get("usage", {})
            tokens = usage.get("input_tokens")
            if isinstance(tokens, int) and tokens >= 0:
                budget.settle(key, tokens * JEV_PRICE / 1_000_000, usage)
            return raw

    class MeteredModerator(JevModerator):
        async def _scores(
            self, text: str, *, timeout: float, image: bytes | None = None
        ) -> dict[str, float]:
            if image is not None:
                raise ValueError("this evaluation has typed turns only")
            # The moderator exposes scores only. Its full reservation stays in the ledger.
            reserved(len(json.dumps([TEXT_QUESTIONS, text])), "moderation")
            return await super()._scores(text, timeout=timeout)

    def gates(label: str) -> Gates:
        return Gates(
            moderation=MeteredModerator(typesafe),
            physical_safety=MeteredGuard(typesafe),
            second_opinion=SecondOpinion(client=client(label + ":second-reader")),
        )

    screen = await Screen.start()
    counted = Counted()
    log = logging.getLogger("aule.agent.tutor")
    level = log.level
    log.addHandler(counted)
    if log.getEffectiveLevel() > logging.INFO:
        log.setLevel(logging.INFO)

    async def judged(line: str) -> dict[str, Any]:
        """The board as it is now and ``line``, read by the judge."""
        shown = await screen.ask({"judge": line})
        turn = shown["input"]
        if turn is None or not line:
            return {"drawn": shown["kind"], "verdict": None, "answers": None, "input_tokens": None}
        key = reserved(len(board_judge.body(*board_judge.turn_from(turn))), "judge")
        found = await board_judge.judge(turn, typesafe)
        tokens = found["input_tokens"]
        budget.settle(key, tokens * JEV_PRICE / 1_000_000, {"input_tokens": tokens})
        return {
            "drawn": shown["kind"],
            "verdict": found["verdict"],
            "answers": found["answers"],
            "input_tokens": found["input_tokens"],
        }

    async def revision() -> object:
        """The board's revision now: every drawing that goes up changes it."""
        view = json.loads(await screen.exchange({"read": True})).get("view")
        return view.get("revision") if isinstance(view, dict) else None

    async def pair(known: dict[str, Any]) -> dict[str, Any]:
        """A known line over its drawing, read by the judge."""
        await screen.ask({"open": known.get("language", "es")})
        # Put up as the tutor puts a drawing up, so it is drawn as a session draws it.
        view = json.loads(await screen.exchange({"read": True}))["view"]
        await screen.exchange({"expect": view["revision"], "replace": known["visual"]})
        found = await judged(known["line"])
        return {"id": known["id"], "expected": known["verdict"], **found}

    async def play(case: dict[str, Any], repetition: int) -> dict[str, Any]:
        label = f"{case['id']}:{repetition}"
        language = case.get("language", "es")
        row: dict[str, Any] = {"id": case["id"], "repetition": repetition, "language": language}
        row.update(turns=[], errors=[])
        await screen.ask({"open": language})
        counted.found.clear()
        safety = gates(label)
        safety.for_student(9, "P4")
        api = client(label + ":tutor")
        tutor = Tutor(
            language=language,
            gates=safety,
            context=CONTEXT,
            show=screen.shows,
            offer=nowhere,
            right=nowhere,
            board_exchange=screen.exchange,
            breaks=True,
        )
        options = SessionConnectOptions(llm_conn_options=APIConnectOptions(max_retry=0, timeout=25))
        try:
            if not await safety.ready():
                raise RuntimeError("safety_provider_not_ready")
            async with AgentSession(
                llm=build_llm(SimpleNamespace(llm_model=MODEL), client=api),
                max_tool_steps=MAX_TOOL_STEPS,
                user_away_timeout=None,
                conn_options=options,
            ) as session:
                await (await session.start(agent=tutor, session_host=False, capture_run=True))
                for turn in case["turns"]:
                    known = {item.id for item in tutor.chat_ctx.items}
                    before = await revision()
                    async with asyncio.timeout(75):
                        handle = await tutor.typed(turn["prompt"])
                        if handle is not None:
                            await handle
                    added = [item for item in tutor.chat_ctx.items if item.id not in known]
                    line = " ".join(
                        item.text_content or ""
                        for item in added
                        if item.type == "message" and item.role == "assistant"
                    ).strip()
                    changed = await revision() != before
                    found = {"reply": bool(line), **(await judged(line))}
                    found.update(changed=changed, keeps=turn.get("keeps") is True)
                    stands = case.get("stands")
                    found["stands"] = found["drawn"] in stands if stands else None
                    row["turns"].append(found)
                    if args.say:
                        calls = [
                            json.loads(item.arguments).get("kind")
                            for item in added
                            if item.type == "function_call" and item.name == "show"
                        ]
                        print(f"  student: {turn['prompt']}\n  show: {calls}\n  tutor: {line}")
                        print(f"  board: {found['drawn']}, {found['verdict']}", flush=True)
        except Exception as error:
            row["errors"].append(f"{label}:{type(error).__name__}")
        finally:
            await safety.close()
            await api.close()
        row["events"] = dict(counted.found)
        return row

    rows: list[dict[str, Any]] = []
    try:
        known = await screen.ask({"cases": True})
        chosen = [case for case in known["cases"] if args.case in (None, case["id"])]
        if not chosen:
            raise ValueError("unknown case")
        for each in known["pairs"] if args.pairs else ():
            rows.append(await pair(each))
            print(json.dumps(rows[-1], ensure_ascii=False), flush=True)
        for repetition in range(0 if args.pairs else args.repetitions):
            for case in chosen:
                row = await play(case, repetition)
                rows.append(row)
                print(json.dumps(row, ensure_ascii=False), flush=True)
    finally:
        log.removeHandler(counted)
        log.setLevel(level)
        await screen.close()
        cost = budget.summary()
        cost["run_upper_bound_usd"] = budget.committed - before
        budget.close()
    found = pairs_summary(rows) if args.pairs else {"model": MODEL, **summary(rows)}
    report = {"judge": jev_images.MODEL, **found, "cost": cost}
    (args.output / "report.json").write_text(
        json.dumps({"summary": report, "rows": rows}, indent=2) + "\n"
    )
    print(json.dumps(report, indent=2), flush=True)
    return 1 if report.get("errors") else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--output", type=Path, default=Path("board-play"))
    parser.add_argument("--case", help="one case of board-image.ts, by its id")
    parser.add_argument("--repetitions", type=int, default=1)
    parser.add_argument("--budget", type=float, default=1.0, help="USD, at most")
    parser.add_argument("--say", action="store_true", help="print the synthetic conversation")
    parser.add_argument("--pairs", action="store_true", help="read the known pairs, no tutor")
    args = parser.parse_args()
    if not 1 <= args.repetitions <= 5:
        parser.error("repetitions 1..5 only")
    if not args.live:
        print(json.dumps({"model": MODEL, "judge": jev_images.MODEL, "screen": str(SCREEN)}))
        sys.exit(0)
    sys.exit(asyncio.run(live(args)))
