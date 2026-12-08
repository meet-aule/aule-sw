"""The homework check on public problems with known results, through the
chain a session runs: what a learner says after their problem, whether the
agent hears a result in it (``homework_math.proposal``, then the platform's
reading of the words, ``Tutor._result_said``), the verifier's model working
the problem out without the result (``homework_math.solve``), the platform's
comparison (``exercise::verify_homework``) and what the tutor then says
(``Tutor._homework_feedback``).

The problems are the Spanish MGSM (CC BY 4.0, Shi et al.: README, «Spanish
MGSM answer checking»), fetched outside the repository and checked against
``mgsm.DATA_SHA``, and any file passed with ``--problems`` in the shape
``read_problems`` takes; keep that file outside the repository when its texts
may not be published. The ways of saying a result, and what is no result,
are invented here (``SAID``, ``NOT_RESULTS``).

The model works each problem out once: ``--solve`` writes its solution and
the review a rejection asks for to ``solutions.jsonl``, through the spend
ledger (``budget.py``). ``--judge`` then runs every phrasing against those
solutions with no model, so two builds compare on the same solutions; a build
whose tutor reads only ``proposal``'s phrases is judged as it runs.
``--heard`` needs neither: whether the agent hears the result at all.

From ``apps/agent``, with ``evals/pedagogy`` on ``PYTHONPATH`` and the checker
built (``aule-homework-check``)::

    python evals/pedagogy/homework_chain.py mgsm_es.tsv --checker CHECKER --heard
    python evals/pedagogy/homework_chain.py mgsm_es.tsv --output out --solve --cap 0.5
    python evals/pedagogy/homework_chain.py mgsm_es.tsv --checker CHECKER --output out --judge
"""

import argparse
import asyncio
import json
import re
import subprocess
from collections import Counter
from collections.abc import Callable
from dataclasses import asdict, dataclass
from fractions import Fraction
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

from aule_agent import homework_math
from aule_agent.tutor import Tutor

# How a learner may give a result: {p} is the problem, {n} the result, {u} what
# it counts, as the problem's question names it. A list is the learner's turns.
SAID = {
    "me sale N": ["{p} Me sale {n}."],
    "me salió N": ["{p} Me salió {n}."],
    "mi respuesta es N": ["{p} Mi respuesta es {n}."],
    "obtuve N": ["{p} Obtuve {n}."],
    "me salen N unidad": ["{p} Me salen {n} {u}."],
    "mi respuesta es N unidad": ["{p} Mi respuesta es {n} {u}."],
    "creo que es N": ["{p} Creo que es {n}."],
    "la respuesta es N": ["{p} La respuesta es {n}."],
    "es N": ["{p} Es {n}."],
    "yo puse N": ["{p} Yo puse {n}."],
    "N": ["{p} {n}."],
    "N, ¿está bien?": ["{p} {n}, ¿está bien?"],
    "(otro turno) me sale N": ["{p}", "Me sale {n}."],
    "(otro turno) me salen N unidad": ["{p}", "Me salen {n} {u}."],
    "(otro turno) creo que es N": ["{p}", "Creo que es {n}."],
    "(otro turno) N": ["{p}", "{n}."],
}
# What says no result: the verifier must tell nothing of it. {g} is a number
# the problem gives, {s} its first two numbers multiplied, a step the tutor
# asked for («¿Cuánto es {a} por {b}?»). A number the problem gives, said alone
# later, may be a wrong result as well: it is heard, and only ever confirmed.
NOT_RESULTS = {
    "edad": ["{p} Tengo 8 años."],
    "(otro turno) edad": ["{p}", "Tengo 8 años."],
    "página": ["{p} Está en la página 34."],
    "(otro turno) página": ["{p}", "Es de la página 34."],
    "pregunta": ["{p} ¿Y si fueran {g} más?"],
    "(otro turno) pregunta": ["{p}", "¿Y si fueran {g} más?"],
    "(otro turno) un dato": ["{p}", "Son {g}."],
    "(otro turno) un paso que el tutor pidió": ["{p}", "{s}"],
}
# What the tutor said between two turns of the learner: nothing it asked, or
# for the step, the computation it asked.
BETWEEN = "Muy bien, sigue."
STEP = "Vamos por partes. ¿Cuánto es {a} por {b}?"
# How the tutor's verdicts begin (``homework_math.feedback``).
RIGHT = {homework_math.feedback(True, "", "es", explains_answer=e) for e in (False, True)}
UNSURE = homework_math.feedback(None, "", "es")
WRONG = homework_math.feedback(False, "", "es").strip()
NUMBER = re.compile(r"(?<![\d.,])\d+(?![\d.,])")


@dataclass(frozen=True)
class Problem:
    id: str
    text: str
    # Results said right, and results said wrong with why they are wrong.
    right: tuple[str, ...]
    wrong: tuple[tuple[str, str], ...]
    # What the result counts, as the question names it; empty when it does not.
    unit: str = ""


def asked_unit(text: str) -> str:
    """What the problem's question counts: «¿Cuántos huevos…?» is huevos."""
    found = re.findall(r"¿[^?¿]*?\bcu[aá]nt[oa]s\s+([^\W\d_]+)", text, re.I)
    return found[-1].lower() if found else ""


def given(text: str, taken: set[int]) -> int | None:
    """A whole number the problem gives that is none of ``taken``."""
    return next((int(n) for n in NUMBER.findall(text) if int(n) not in taken), None)


def mgsm_problems(path: Path) -> list[Problem]:
    from mgsm import load_cases

    problems = []
    for row, (question, reference) in enumerate(load_cases(path), start=1):
        wrong = [("plus one", reference + 1), ("times ten", reference * 10)]
        other = given(question, {reference, reference + 1, reference * 10})
        if other is not None:
            wrong.append(("a given", other))
        problems.append(
            Problem(
                f"mgsm-es-{row:03}",
                question,
                (str(reference),),
                tuple((kind, str(number)) for kind, number in wrong),
                asked_unit(question),
            )
        )
    return problems


def read_problems(path: Path) -> list[Problem]:
    """Problems in a JSON list of ``{"id", "problem", "right": [...], "wrong":
    [...], "unit"}``: every result in ``right`` is right, in ``wrong`` wrong."""
    return [
        Problem(
            item["id"],
            item["problem"],
            tuple(item["right"]),
            tuple(("listed", number) for number in item["wrong"]),
            item.get("unit") or asked_unit(item["problem"]),
        )
        for item in json.loads(path.read_text())
    ]


def turns(template: list[str], problem: Problem, number: str = "") -> list[str] | None:
    """The learner's turns for ``template``; None when the problem has no
    unit, given or step to say."""
    numbers = [int(n) for n in NUMBER.findall(problem.text)]
    fill = {
        "p": problem.text,
        "n": number,
        "u": problem.unit,
        "g": str(given(problem.text, set()) or ""),
        "s": str(numbers[0] * numbers[1]) if len(numbers) > 1 else "",
    }
    if any(not fill[key] for key in re.findall(r"{(\w)}", " ".join(template))):
        return None
    return [turn.format(**fill) for turn in template]


def between(name: str, problem: Problem) -> str:
    """What the tutor said before the learner's last turn."""
    numbers = NUMBER.findall(problem.text)
    if name in NOT_RESULTS and "paso" in name and len(numbers) > 1:
        return STEP.format(a=numbers[0], b=numbers[1])
    return BETWEEN


class Platform:
    """The platform's homework check, from the compiled production module
    (``aule-homework-check``): what it reads in words, and its comparison."""

    exercise = None

    def __init__(self, binary: Path):
        self.binary = str(binary.resolve())
        self.answers: dict[str, Any] = {}

    def ask(self, request: dict) -> Any:
        key = json.dumps(request, sort_keys=True)
        if key not in self.answers:
            done = subprocess.run(
                [self.binary],
                input=json.dumps(request),
                text=True,
                capture_output=True,
                timeout=5,
                check=True,
            )
            self.answers[key] = json.loads(done.stdout)
        return self.answers[key]

    async def read_homework(self, said: str) -> str | None:
        read = self.ask({"said": said})
        return read if isinstance(read, str) else None

    async def verify_homework(
        self, expression: str, cross_check: str, proposed: str, rounding: str = "none"
    ) -> bool | None:
        request = {"expression": expression, "cross_check": cross_check, "proposed": proposed}
        if rounding != "none":
            request["rounding"] = rounding
        return self.ask(request)


def session(platform: Platform, said_before: str) -> SimpleNamespace:
    """What the tutor keeps for one learner and one problem, and nothing else."""
    return SimpleNamespace(
        _checker=platform,
        _language="es",
        _homework_solution=None,
        _homework_verdict=None,
        _homework_model=object(),
        session=SimpleNamespace(llm=None),
        _after_a_fixed_line=lambda: False,
        _said_since_the_student=lambda: said_before,
    )


def same(heard: str | None, number: str) -> bool:
    try:
        return heard is not None and Fraction(heard) == Fraction(number.replace(",", "."))
    except (ValueError, ZeroDivisionError):
        return False


async def heard(state: SimpleNamespace, said: list[str]) -> homework_math.Proposal | None:
    """The result the agent hears in the learner's last turn, as the tutor does."""
    *previous, words = said
    proposed = homework_math.proposal(words, previous, "es")
    reads = getattr(Tutor, "_result_said", None)  # A build that reads only those phrases.
    if proposed is None and reads is not None:
        proposed = await reads(state, words, previous)
    return proposed


def verdict(reply: str) -> str:
    """``accepted``, ``rejected``, ``unsure``, or ``left``: a later number that
    is not the result, about which nothing is said."""
    if not reply:
        return "left"
    if reply in RIGHT:
        return "accepted"
    if reply == UNSURE:
        return "unsure"
    return "rejected" if reply.startswith(WRONG) else "other"


def proposals(problem: Problem) -> list[tuple[str, str, str]]:
    """Each result to say, right ones first: (truth, kind, result)."""
    right = [("right", "key", number) for number in problem.right]
    return right + [("wrong", kind, number) for kind, number in problem.wrong]


async def judge(
    problem: Problem, run: int, solved: dict, platform: Platform, write: Callable[[dict], None]
) -> None:
    """Every phrasing of every result of one problem, each in a session of its own,
    against the solutions the model wrote for it."""

    async def solve(model, text, language, *, review=False):
        if text != problem.text:
            raise LookupError("a problem the model did not work out")
        found = solved["review" if review else "first"]
        return homework_math.Solution(**found) if found else None

    rows = [("(directo)", None, *p) for p in proposals(problem)]
    rows += [(name, template, *p) for name, template in SAID.items() for p in proposals(problem)]
    rows += [(name, template, "none", "no result", "") for name, template in NOT_RESULTS.items()]
    states: dict[str, SimpleNamespace] = {}
    with patch.object(homework_math, "solve", solve):
        for name, template, truth, kind, number in rows:
            state = states.setdefault(name, session(platform, between(name, problem)))
            if template is None:
                # The verifier alone, given the number as the 7 December 2026 run gave it.
                proposed = homework_math.Proposal(problem.text, number.replace(",", "."))
            else:
                said = turns(template, problem, number)
                if said is None:
                    continue
                proposed = await heard(state, said)
            outcome = "not heard"
            if proposed is not None:
                outcome = verdict(await Tutor._homework_feedback(state, proposed))
            write(
                {
                    "id": problem.id,
                    "run": run,
                    "said": name,
                    "truth": truth,
                    "kind": kind,
                    "number": number,
                    "heard": proposed and proposed.number,
                    "misheard": bool(
                        proposed and truth != "none" and not same(proposed.number, number)
                    ),
                    "outcome": outcome,
                }
            )


def summary(rows: list[dict]) -> None:
    print(f"{'said':40}{'heard':>11}{'right':>7}{'wrong':>7}{'unsure':>7}{'left':>6}  (by truth)")
    for name in dict.fromkeys(row["said"] for row in rows):
        for truth in ("right", "wrong", "none"):
            mine = Counter(r["outcome"] for r in rows if r["said"] == name and r["truth"] == truth)
            total = sum(mine.values())
            if total:
                print(
                    f"{name + ' · ' + truth:40}{total - mine['not heard']:>5}/{total:<5}"
                    f"{mine['accepted']:>7}{mine['rejected']:>7}{mine['unsure']:>7}{mine['left']:>6}"
                )
    wrong = sum(r["truth"] == "wrong" and r["outcome"] == "accepted" for r in rows)
    told = sum(r["truth"] == "none" and r["outcome"] not in ("not heard", "left") for r in rows)
    misheard = sum(r["misheard"] for r in rows)
    print(f"wrong results accepted: {wrong}; no result, yet a verdict: {told}; ", end="")
    print(f"another number heard: {misheard}")


async def solve_all(problems: list[Problem], args: argparse.Namespace) -> None:
    """Each problem worked out by the verifier's model, and reviewed, once per run."""
    import budget as ledger
    from anthropic import AsyncAnthropic

    from aule_agent.providers import build_homework_llm

    args.output.mkdir(parents=True, exist_ok=True)
    spend = ledger.Budget(args.output / "budget.jsonl", args.cap)
    limit = asyncio.Semaphore(args.at_once)
    path = args.output / "solutions.jsonl"
    lines = path.read_text().splitlines() if path.exists() else []
    done = {(row["id"], row["run"]) for row in map(json.loads, lines)}

    async def one(problem: Problem, run: int, report) -> None:
        async with limit:
            api = AsyncAnthropic(
                max_retries=0,
                timeout=25,
                http_client=ledger.httpx.AsyncClient(
                    transport=ledger.MeteredTransport(spend, f"{problem.id}-r{run}")
                ),
            )
            model = build_homework_llm(client=api)
            row: dict[str, Any] = {"id": problem.id, "run": run}
            try:
                for key, review in (("first", False), ("review", True)):
                    try:
                        found = await homework_math.solve(model, problem.text, "es", review=review)
                        row[key] = asdict(found) if found else None
                    except Exception as error:
                        # The tutor's verifier then tells nothing, as it would.
                        row[key], row[f"{key}_error"] = None, type(error).__name__
            finally:
                await model.aclose()
                await api.close()
            report.write(json.dumps(row, ensure_ascii=False) + "\n")

    with path.open("a", buffering=1) as report:
        try:
            await asyncio.gather(
                *(
                    one(problem, run, report)
                    for problem in problems
                    for run in range(1, args.runs + 1)
                    if (problem.id, run) not in done
                )
            )
        finally:
            (args.output / "budget-summary.json").write_text(json.dumps(spend.summary()) + "\n")
            print(json.dumps({"budget": spend.summary()}))
            spend.close()


async def judge_all(problems: list[Problem], args: argparse.Namespace) -> None:
    lines = (args.output / "solutions.jsonl").read_text().splitlines()
    by_id = {problem.id: problem for problem in problems}
    platform = Platform(args.checker)
    rows: list[dict] = []
    with (args.output / f"{args.name}.jsonl").open("w") as report:

        def write(row: dict) -> None:
            rows.append(row)
            report.write(json.dumps(row, ensure_ascii=False) + "\n")

        for solved in map(json.loads, lines):
            if solved["id"] in by_id:
                await judge(by_id[solved["id"]], solved["run"], solved, platform, write)
    summary(rows)


async def heard_all(problems: list[Problem], args: argparse.Namespace) -> None:
    """Whether the agent hears the result at all: no model, no verdict."""
    platform = Platform(args.checker)
    count: dict[str, Counter] = {}
    for problem in problems:
        cases = [(SAID, problem.right[:1]), (NOT_RESULTS, ("",))]
        for table, numbers in cases:
            for name, template in table.items():
                for number in numbers:
                    said = turns(template, problem, number)
                    if said is None:
                        continue
                    proposed = await heard(session(platform, between(name, problem)), said)
                    ok = proposed is not None and (
                        table is NOT_RESULTS or same(proposed.number, number)
                    )
                    count.setdefault(name, Counter())[ok] += 1
    for name, seen in count.items():
        print(f"{seen[True]:5}/{seen.total():<5} {name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mgsm", type=Path, help="the Spanish MGSM TSV")
    parser.add_argument("--problems", type=Path, help="more problems, in read_problems' shape")
    parser.add_argument("--checker", type=Path, help="the compiled aule-homework-check")
    parser.add_argument("--output", type=Path, default=Path("homework-chain"))
    parser.add_argument("--name", default="results", help="the judged rows' file, without .jsonl")
    parser.add_argument("--limit", type=int, help="only the first problems of each set")
    parser.add_argument("--runs", type=int, default=1, help="times the model works each one out")
    parser.add_argument("--at-once", type=int, default=4)
    parser.add_argument("--cap", type=float, default=0.5, help="USD for --solve")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--heard", action="store_true")
    mode.add_argument("--solve", action="store_true")
    mode.add_argument("--judge", action="store_true")
    args = parser.parse_args()
    problems = mgsm_problems(args.mgsm)[: args.limit]
    if args.problems:
        problems += read_problems(args.problems)[: args.limit]
    if (args.heard or args.judge) and not args.checker:
        parser.error("--heard and --judge need the compiled checker")
    if args.solve:
        asyncio.run(solve_all(problems, args))
    elif args.judge:
        asyncio.run(judge_all(problems, args))
    else:
        asyncio.run(heard_all(problems, args))
