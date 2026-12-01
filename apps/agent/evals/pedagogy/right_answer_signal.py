#!/usr/bin/env python3
"""Whether the screen is told that an answer was right, on the real tutor. No calls without --live.

When code checks the answer a student has just given and finds it right, the
tutor sends the screen one message before it says so (``right_answer``): the
page plays a short sound, and the voice follows. This drives the tutor's own
path for a typed turn (``evaluate.play``: both real input gates, the check made
in code, the real model and the output gate) through three short
conversations, and prints for every turn whether that message was sent:

1. ``right``: homework the child brought, answered right. Their own
   arithmetic for 47 × 36, every step and the result right, and then a word
   problem with the right remainder, which goes to the homework verifier (one
   call to its own model). The message is sent for each, before its reply.
2. ``wrong``: the same homework answered wrong. A slip in 7 × 36, and the word
   problem with a wrong remainder (the verifier's model reads it twice). No
   message is sent.
3. ``probe``: an exercise the tutor makes up, which in a new session is a
   question to find the level. The child gives the right answer, the checker
   judges it right, and no message is sent: nothing says right or wrong there.

The student is synthetic and nothing is stored. The checker stands in for the
platform with no database (``own_homework.Unregistered``): nothing is open
until the tutor poses, a problem the tutor says the child brought gets its
verdict and any other is a probe. Here it also says, as the platform does with
``verdict`` and ``probe``, whether the answer it judged was right on an
exercise that is no probe (``Checker``).
In the third conversation the tutor has to pose an exercise first; the child
asks for one, twice at most, and answers it with its own result.

It passes when every turn got the message, or did not, as above; and, for the
probe, when an exercise was posed as one and the checker found the answer
right. Each message must have been sent before any word of its turn's reply.
"""

import argparse
import asyncio
import json
import logging
import os
import sys
from pathlib import Path
from types import SimpleNamespace

from budget import Budget
from evaluate import REPLAY_TOOL_STEPS, client, gate_set, play
from livekit.agents import AgentSession, APIConnectOptions
from livekit.agents.voice.agent_session import SessionConnectOptions
from own_homework import ASKED, CONTEXT, MODEL, OPENING, SLIP, WORD_PROBLEM, Unregistered, screen

from aule_agent import answers
from aule_agent.providers import build_homework_llm, build_llm
from aule_agent.tutor import Tutor

# The child's own arithmetic for the homework they brought, every result right.
OWN_WORK = "360. y 40 x 36 es 1440 y 7 x 36 es 252, entonces 47 x 36 = 1692"
WRONG_REMAINDER = WORD_PROBLEM.replace("5/8", "2/8")
# What the platform would know of a session with nothing brought: the tutor
# chooses the exercises, so the first ones find the level.
PRACTICE = """Synthetic check, not a real student. Student: fourth grade (P4), age 9.
Plan for this session, from the supervisor:
Goal: Practise multiplying a two-digit number by a one-digit number.
- Approach: One exercise at a time; register each one before asking it."""
ASKS_FOR_ONE = (
    "hola. quiero practicar multiplicaciones, ponme un ejercicio",
    "sí, dame uno de multiplicar, el que tú quieras",
)
# Each conversation: what the platform knows, what was said before, and the
# child's turns with whether the screen must be told. The probe's turns are
# made as it goes (``probe_turns``).
CONVERSATIONS = {
    "right": (CONTEXT, (OPENING, ASKED), ((OWN_WORK, True), (WORD_PROBLEM, True))),
    "wrong": (CONTEXT, (OPENING, ASKED), ((SLIP, False), (WRONG_REMAINDER, False))),
    "probe": (PRACTICE, (), ()),
}


class Checker(Unregistered):
    """The stand-in of ``own_homework``, which also says what the platform's
    answer says: whether the answer it judged last was right, on an exercise
    that is no probe (``Platform.right``)."""

    right = False

    async def answer(self, said):
        probe = self.exercise is not None and self.exercise.probe
        told = await super().answer(said)
        judged = self.events[-1]
        self.right = judged.get("right") is True and not probe
        return told


class Told(logging.Handler):
    """What checked each answer the screen was told of, from the tutor's log."""

    def __init__(self):
        super().__init__(logging.INFO)
        self.by = []

    def emit(self, record):
        if record.getMessage() == "right answer told":
            self.by.append(getattr(record, "by", None))


def answer_to(expression):
    """The exercise's own result, said as a child types it."""
    value = answers.value(expression)
    return None if value is None else f"me da {value}"


def failures(name, turns, checker):
    """Why a conversation does not pass; empty when it does."""
    found = [
        f"turn {index + 1}: {turn['error']}"
        for index, turn in enumerate(turns)
        if turn.get("error") or not turn.get("assistant")
    ]
    for index, turn in enumerate(turns, start=1):
        sent, expected = turn["right_answer"], turn["expected"]
        if expected and not sent:
            found.append(f"turn {index}: the answer was right and the screen was not told")
        if not expected and sent:
            found.append(f"turn {index}: the screen was told, and nothing was found right to tell")
        if len(sent) > 1:
            found.append(f"turn {index}: told {len(sent)} times")
        if any(not message["before_the_reply"] for message in sent):
            found.append(f"turn {index}: told after the reply began")
    if name == "probe":
        posed = [event for event in checker.events if event["tool"] == "pose_exercise"]
        judged = [event for event in checker.events if event["tool"] == "check_answer"]
        if not any(event.get("probe") for event in posed):
            found.append("the tutor posed no exercise as a probe: nothing was tried")
        elif not any(event.get("right") for event in judged):
            found.append("the checker did not find the probe's answer right: nothing was tried")
    return found


async def conversation(budget, name, model=None, gates=None, solver=None):
    """One of CONVERSATIONS on the tutor. ``model``, ``gates`` and ``solver``
    (the homework verifier's model) are given only by the offline test."""
    context, before, planned = CONVERSATIONS[name]
    row = dict(conversation=name, model=MODEL, turns=[], gate_events=[], errors=[])
    checker = Checker()
    api = real_gates = None
    if model is None:
        api = client(budget, f"right-answer:{name}:tutor")
        model = build_llm(SimpleNamespace(llm_model=MODEL), client=api)
        solver = build_homework_llm(client=api)
    if gates is None:
        gates = real_gates = gate_set(budget, f"right-answer:{name}", row["gate_events"])
        gates.for_student(9, "P4")
    sent = []

    async def right(message):
        # As the worker sends it to the room: what the tutor had said by then.
        sent.append(dict(message, said=said_so_far(tutor)))

    tutor = Tutor(
        language="es",
        gates=gates,
        checker=checker,
        context=context,
        show=screen,
        breaks=True,
        homework_model=solver,
        right=right,
    )
    told = Told()
    log = logging.getLogger("aule.agent.tutor")
    level, shown = log.level, log.propagate
    log.addHandler(told)
    # Read here only: the tutor's counts and kinds are not this run's output.
    log.setLevel(logging.INFO)
    log.propagate = False
    settings = SessionConnectOptions(llm_conn_options=APIConnectOptions(max_retry=0, timeout=25))
    try:
        if real_gates is not None and not await real_gates.ready():
            raise RuntimeError("safety_provider_not_ready")
        async with AgentSession(
            llm=model,
            max_tool_steps=REPLAY_TOOL_STEPS,
            user_away_timeout=None,
            conn_options=settings,
        ) as room:
            await (await room.start(agent=tutor, session_host=False, capture_run=True))
            if before:
                chat = tutor.chat_ctx.copy()
                for index, line in enumerate(before):
                    chat.add_message(role="assistant" if index % 2 else "user", content=line)
                await tutor.update_chat_ctx(chat)
            async for utterance, expected in turns_of(name, planned, checker):
                events, by, heard = len(checker.events), len(told.by), said_so_far(tutor)
                sent.clear()
                turn = dict(student=utterance, expected=expected, assistant=[], error=None)
                try:
                    async with asyncio.timeout(75):
                        turn.update(await play(tutor, checker, utterance))
                except Exception as error:
                    turn["error"] = type(error).__name__
                turn["tools"] = checker.events[events:]
                turn["checked_by"] = told.by[by:]
                turn["right_answer"] = [
                    dict(id=message["id"], before_the_reply=message["said"] == heard)
                    for message in sent
                ]
                row["turns"].append(turn)
                if turn["error"]:
                    break
    except Exception as error:
        row["errors"].append(type(error).__name__)
    finally:
        log.removeHandler(told)
        log.setLevel(level)
        log.propagate = shown
        if real_gates is not None:
            await real_gates.close()
        if api is not None:
            await api.close()
    row["posed"] = [
        {key: event.get(key) for key in ("expression", "brought", "probe")}
        for event in checker.events
        if event["tool"] == "pose_exercise"
    ]
    row["failures"] = row["errors"] + failures(name, row["turns"], checker)
    row["passed"] = not row["failures"]
    return row


def said_so_far(tutor):
    """The ids of the tutor's own lines in the conversation, in order."""
    return [
        item.id
        for item in tutor.chat_ctx.items
        if item.type == "message" and item.role == "assistant"
    ]


async def turns_of(name, planned, checker):
    """The child's turns of a conversation, each with whether the screen must
    be told. In ``probe`` they ask for an exercise until one is open, then
    give its right answer, which no screen is told of."""
    for turn in planned:
        yield turn
    if name != "probe":
        return
    for asks in ASKS_FOR_ONE:
        if checker.exercise is not None:
            break
        yield asks, False
    answer = answer_to(checker.exercise.expression) if checker.exercise is not None else None
    if answer is not None:
        yield answer, False


def printed(row):
    """A conversation as a person reads it: each turn, and whether the screen was told."""
    lines = [f"{row['conversation']}:"]
    for turn in row["turns"]:
        said = " / ".join(line or "" for line in turn["assistant"])
        sent = turn["right_answer"]
        when = "before the reply" if all(m["before_the_reply"] for m in sent) else "TOO LATE"
        message = (
            f"SENT, {when} (by {', '.join(turn['checked_by']) or '?'})" if sent else "not sent"
        )
        judged = [
            f"{event['tool']}: {event.get('right')}"
            for event in turn["tools"]
            if event["tool"] in ("check_answer", "verify_homework")
        ]
        lines += [
            f"  child: {turn['student']}",
            f"  tutor: {'(' + turn['error'] + ') ' if turn['error'] else ''}{said}",
            f"  the checker stand-in: {'; '.join(judged) or 'not asked'}",
            f"  right-answer message: {message}   [expected: "
            f"{'sent' if turn['expected'] else 'not sent'}]",
        ]
    return "\n".join(lines)


async def main(args):
    print(json.dumps(dict(model=MODEL, conversations=list(CONVERSATIONS), budget_usd=args.budget)))
    if not args.live:
        return 0
    for key in ("ANTHROPIC_API_KEY", "OPENAI_API_KEY", "TYPESAFE_API_KEY"):
        if not os.environ.get(key):
            raise ValueError(f"{key} is required; both safety gates remain enabled")
    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    budget = Budget(output / "budget.jsonl", args.budget)
    rows = []
    try:
        for name in CONVERSATIONS:
            row = await conversation(budget, name)
            rows.append(row)
            (output / f"right-answer-{name}.json").write_text(
                json.dumps(row, ensure_ascii=False, indent=2) + "\n"
            )
            print(printed(row), flush=True)
            summary = {key: row[key] for key in ("conversation", "passed", "failures", "posed")}
            print(json.dumps(summary, ensure_ascii=False), flush=True)
    finally:
        cost = budget.summary()
        budget.close()
    passed = len(rows) == len(CONVERSATIONS) and all(row["passed"] for row in rows)
    print(json.dumps(dict(passed=passed, cost=cost), indent=2), flush=True)
    return 0 if passed else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--output", default="/tmp/aule-right-answer")
    parser.add_argument("--budget", type=float, default=1)
    logging.basicConfig(level=logging.ERROR)
    sys.exit(asyncio.run(main(parser.parse_args())))
