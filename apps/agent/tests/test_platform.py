import asyncio
import json

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

from aule_agent._version import __version__
from aule_agent.homework import Course, Reading
from aule_agent.platform import (
    ALONE_AFTER_SECONDS,
    FAILURES_IN_A_ROW,
    FLAG_COOLDOWN_SECONDS,
    HELD_LOG_SECONDS,
    HOMEWORK_TIMEOUT_SECONDS,
    MAX_PENDING_TURNS,
    Platform,
    PlatformSession,
    Refused,
    platform_session,
    user_agent,
)
from aule_agent.review import Question, Rest
from aule_agent.script import Line, Reply, Reviewed
from aule_agent.tutor import OpenExercise

SESSION = PlatformSession(url="http://platform", token="t")
ENV = {"AULE_PLATFORM_URL": "http://platform/"}


class Recorder:
    """Stands in for the platform: records calls and answers from a script."""

    def __init__(self, *answers):
        self.calls = []
        self.timeouts = []
        self.answers = list(answers)

    async def __call__(self, method, path, body, timeout):
        self.calls.append((method, path, body))
        self.timeouts.append(timeout)
        answer = self.answers.pop(0) if self.answers else {}
        if isinstance(answer, Exception):
            raise answer
        return answer


def test_a_job_belongs_to_a_platform_session_only_with_a_url_and_a_token():
    metadata = json.dumps({"audience": "operator", "platform_token": "abc"})

    assert platform_session(metadata, ENV) == PlatformSession(url="http://platform", token="abc")
    assert platform_session(metadata, {}) is None
    assert platform_session('{"audience": "operator"}', ENV) is None
    assert platform_session('{"platform_token": 7}', ENV) is None
    assert platform_session("not json", ENV) is None


async def test_every_call_says_which_build_of_the_agent_makes_it(monkeypatch):
    monkeypatch.setenv("AULE_COMMIT", "0123456789ab")
    heard = []

    async def answer(request):
        heard.append((request.path, request.headers.get("User-Agent")))
        return web.json_response({"instructions": "Plan"})

    app = web.Application()
    app.router.add_route("*", "/{path:.*}", answer)
    async with TestServer(app) as server:
        platform = Platform(PlatformSession(url=str(server.make_url("")).rstrip("/"), token="t"))
        assert await platform.start() == "Plan"
        await platform.end()

    named = f"aule-agent/{__version__} (+0123456)"
    assert heard == [("/v1/agent/session", named), ("/v1/agent/session/end", named)]
    assert user_agent("unknown") == f"aule-agent/{__version__} (+unknown)"


@pytest.mark.parametrize("key", ["", "ab" * 32])
async def test_a_hosted_tutor_sends_the_edges_key_and_never_shows_it(key):
    heard = []

    async def answer(request):
        heard.append(request.headers.get("X-Aule-Agent-Key"))
        return web.json_response({"instructions": "Plan"})

    app = web.Application()
    app.router.add_get("/v1/agent/session", answer)
    async with TestServer(app) as server:
        env = {"AULE_PLATFORM_URL": str(server.make_url("")), "AULE_PLATFORM_KEY": key}
        session = platform_session('{"platform_token": "t"}', env)
        assert await Platform(session).start() == "Plan"

    assert heard == [key or None]
    assert "ab" * 32 not in repr(session)


async def test_start_returns_the_instructions_or_nothing(monkeypatch):
    monkeypatch.setattr("aule_agent.platform.START_RETRY_SECONDS", 0)
    assert await Platform(SESSION, Recorder({"instructions": "Plan"})).start() == "Plan"
    assert await Platform(SESSION, Recorder({})).start() == ""
    assert await Platform(SESSION, Recorder(RuntimeError("down"))).start() == ""


async def test_start_tries_once_more_when_the_platform_is_restarting(monkeypatch):
    monkeypatch.setattr("aule_agent.platform.START_RETRY_SECONDS", 0)
    send = Recorder(RuntimeError("down"), {"instructions": "Plan"})

    assert await Platform(SESSION, send).start() == "Plan"
    assert len(send.calls) == 2


async def test_an_exercise_is_posed_and_its_answer_judged_by_the_platform():
    send = Recorder(
        {"exercise": 1, "stage": "practice", "say": "Ask it and wait."},
        {"verdict": "incorrect", "say": "Give one hint.", "reveal": None},
        {"verdict": "incorrect", "closed": True, "say": "Work it out together.", "reveal": "7/8"},
    )
    platform = Platform(SESSION, send)

    assert await platform.pose("3/4 + 1/8", "fracciones.sumar", None) == "Ask it and wait."
    assert await platform.answer("cuatro doceavos") == "Give one hint."
    assert await platform.answer("no sé") == "Work it out together. The answer is 7/8."
    assert send.calls == [
        (
            "POST",
            "/v1/agent/session/exercises",
            {"expression": "3/4 + 1/8", "skill_id": "fracciones.sumar"},
        ),
        ("POST", "/v1/agent/session/answers", {"said": "cuatro doceavos"}),
        ("POST", "/v1/agent/session/answers", {"said": "no sé"}),
    ]


async def test_an_exercise_the_platform_cannot_check_is_not_an_error():
    platform = Platform(SESSION, Recorder(RuntimeError("platform answered 400"), RuntimeError()))

    assert await platform.pose("¿cuál es mayor?", None, None) is None
    assert await platform.answer("la roja") is None


SAME = {"exercise": 7, "stage": "practice", "say": "Same exercise as before: carry on with it."}


async def test_the_exercise_open_is_the_one_the_platform_last_opened():
    send = Recorder(
        {"exercise": 7, "stage": "practice", "say": "Ask it and wait."},
        SAME,
        {"exercise": 8, "stage": "practice", "say": "Ask it and wait."},
    )
    platform = Platform(SESSION, send)
    assert platform.exercise is None

    await platform.pose(" 25 + 3 * 2 ", None, None)
    assert platform.exercise == OpenExercise(id=7, expression="25 + 3 * 2")
    # Stated again, however it is written, it is the same exercise.
    await platform.pose("25+3×2", None, None)
    assert platform.exercise == OpenExercise(id=7, expression="25 + 3 * 2")
    await platform.pose("1/2 + 1/3", None, None)
    assert platform.exercise == OpenExercise(id=8, expression="1/2 + 1/3")


@pytest.mark.parametrize(
    "answer",
    [
        {"verdict": "correct", "closed": True, "say": "Correct."},
        {"verdict": "incorrect", "closed": True, "say": "Work it out.", "reveal": "31"},
        Refused(409),
    ],
)
async def test_an_answer_that_closes_the_exercise_or_finds_none_open_leaves_none_open(answer):
    platform = Platform(SESSION, Recorder({"exercise": 7, "say": "Ask it."}, answer))
    await platform.pose("25 + 3 * 2", None, None)

    await platform.answer("31")

    assert platform.exercise is None
    assert not platform.gone


@pytest.mark.parametrize(
    "answer",
    [
        {"verdict": "incorrect", "closed": False, "say": "Give one hint."},
        {"verdict": "dont_know", "say": "Give one hint."},
        TimeoutError(),
        RuntimeError("down"),
        Refused(400),
        Refused(500),
    ],
)
async def test_an_answer_that_leaves_it_open_or_fails_keeps_the_exercise(answer):
    platform = Platform(SESSION, Recorder({"exercise": 7, "say": "Ask it."}, answer))
    await platform.pose("25 + 3 * 2", None, None)

    await platform.answer("56")

    assert platform.exercise == OpenExercise(id=7, expression="25 + 3 * 2")


WORKED = {
    "verdict": "incorrect",
    "closed": False,
    "next": "worked_example",
    "say": "Work a similar one with other numbers, step by step. Then they retry theirs.",
}


async def test_an_answer_that_asks_for_a_worked_example_sets_the_exercise_aside_until_posed_again():
    send = Recorder({"exercise": 7, "say": "Ask it."}, WORKED, Refused(400), SAME)
    platform = Platform(SESSION, send)
    await platform.pose("25 + 3 * 2", None, None)

    assert await platform.answer("56") == WORKED["say"]
    # Still open, while the tutor works another example first.
    assert platform.exercise == OpenExercise(id=7, expression="25 + 3 * 2", aside=True)
    # A pose of something else that fails changes nothing.
    await platform.pose("¿cuál es mayor?", None, None)
    assert platform.exercise == OpenExercise(id=7, expression="25 + 3 * 2", aside=True)
    # Stated again, however it is written: the tutor is back on it.
    await platform.pose("25+3×2", None, None)
    assert platform.exercise == OpenExercise(id=7, expression="25 + 3 * 2")


@pytest.mark.parametrize(
    ("then", "after"),
    [
        # A new exercise posed: open, and the tutor on it.
        ({"exercise": 8, "say": "Ask it and wait."}, OpenExercise(id=8, expression="1/2 + 1/3")),
        # Closed by the answer after the worked example.
        ({"verdict": "incorrect", "closed": True, "say": "Work it out.", "reveal": "31"}, None),
    ],
)
async def test_an_exercise_set_aside_gives_way_to_a_new_one_or_closes(then, after):
    send = Recorder({"exercise": 7, "say": "Ask it."}, WORKED, then)
    platform = Platform(SESSION, send)
    await platform.pose("25 + 3 * 2", None, None)
    await platform.answer("56")

    if "exercise" in then:
        await platform.pose("1/2 + 1/3", None, None)
    else:
        await platform.answer("31")

    assert platform.exercise == after


@pytest.mark.parametrize("failure", [Refused(400), Refused(409), TimeoutError(), RuntimeError()])
async def test_a_pose_that_fails_keeps_the_exercise_open_before_it(failure):
    platform = Platform(SESSION, Recorder({"exercise": 7, "say": "Ask it."}, failure, {"say": "?"}))
    await platform.pose("25 + 3 * 2", None, None)

    # Not arithmetic it can check: the platform leaves the open one as it was.
    assert await platform.pose("¿cuál es mayor?", None, None) is None
    # An answer without an id says nothing about which exercise is open.
    await platform.pose("3 x 4", None, None)

    assert platform.exercise == OpenExercise(id=7, expression="25 + 3 * 2")


async def test_nothing_about_an_exercise_is_sent_once_the_platform_is_gone():
    send = Recorder({"exercise": 7, "say": "Ask it."}, Refused(410))
    platform = Platform(SESSION, send)
    await platform.pose("25 + 3 * 2", None, None)
    await platform.report_once()
    assert platform.gone

    assert await platform.pose("1/2 + 1/3", None, None) is None
    assert await platform.answer("31") is None

    assert [path for _, path, _ in send.calls] == [
        "/v1/agent/session/exercises",
        "/v1/agent/session/turns",
    ]


async def test_turns_are_numbered_and_named_for_the_platform():
    send = Recorder({"guidance": []})
    platform = Platform(SESSION, send)
    platform.heard("assistant", " ¿Cuánto es? ")
    platform.heard("user", "No sé")
    platform.heard("system", "ignored")
    platform.heard("user", "   ")

    assert await platform.report_once() is None

    assert send.calls == [
        (
            "POST",
            "/v1/agent/session/turns",
            {
                "turns": [
                    {"seq": 0, "role": "tutor", "content": "¿Cuánto es?"},
                    {"seq": 1, "role": "child", "content": "No sé"},
                ],
                "after_guidance": 0,
                "breaks_taken": 0,
            },
        )
    ]


async def test_the_newest_guidance_is_returned_and_not_asked_for_again():
    send = Recorder(
        {"guidance": [{"id": 3, "instructions": "old"}, {"id": 4, "instructions": "new"}]},
        {"guidance": []},
    )
    platform = Platform(SESSION, send)
    platform.heard("user", "a")

    assert await platform.report_once() == "new"
    platform.heard("user", "b")
    assert await platform.report_once() is None
    assert send.calls[1][2]["after_guidance"] == 4


async def test_turns_survive_a_failed_report_up_to_a_limit():
    send = Recorder(RuntimeError("down"), {"guidance": []})
    platform = Platform(SESSION, send)
    platform.heard("user", "first")

    assert await platform.report_once() is None
    platform.heard("assistant", "second")
    await platform.report_once()

    assert [turn["content"] for turn in send.calls[1][2]["turns"]] == ["first", "second"]

    for n in range(MAX_PENDING_TURNS + 10):
        platform.heard("user", str(n))
    await platform.report_once()
    batches = [body["turns"] for _, _, body in send.calls[2:]]
    assert all(len(batch) <= 20 for batch in batches)
    assert sum(len(batch) for batch in batches) == MAX_PENDING_TURNS


async def test_ending_sends_what_is_left_and_then_closes_the_session():
    send = Recorder({"guidance": []}, {})
    platform = Platform(SESSION, send)
    platform.heard("user", "bye")

    await platform.end()

    assert [call[1] for call in send.calls] == ["/v1/agent/session/turns", "/v1/agent/session/end"]


async def test_backlogged_turns_fit_the_api_limit_before_ending():
    send = Recorder()
    platform = Platform(SESSION, send)
    for n in range(45):
        platform.heard("user", str(n))

    await platform.end()

    batches = [body["turns"] for _, path, body in send.calls if path.endswith("/turns")]
    assert [len(batch) for batch in batches] == [20, 20, 5]
    assert [turn["seq"] for batch in batches for turn in batch] == list(range(45))
    assert send.calls[-1][1] == "/v1/agent/session/end"


async def test_a_failed_report_is_retried_without_waiting_for_another_turn(monkeypatch):
    monkeypatch.setattr("aule_agent.platform.REPORT_RETRY_SECONDS", 0.01, raising=False)
    delivered = asyncio.Event()
    calls = []

    async def send(method, path, body, timeout):
        calls.append(body)
        if len(calls) == 1:
            raise RuntimeError("temporary outage")
        delivered.set()
        return {}

    async def advise(_):
        pass

    platform = Platform(SESSION, send)
    platform.heard("user", "retry this turn")
    worker = asyncio.create_task(platform.run(advise))
    try:
        await asyncio.wait_for(delivered.wait(), timeout=0.5)
        assert calls[1]["turns"] == calls[0]["turns"]
    finally:
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)


class Shelf:
    """Stands in for a platform that stores turns as the real one does: a batch
    whole or not at all, and each turn once, by its number."""

    def __init__(self, *, answers=(), refuses=None):
        self.stored, self.ended_with, self.requests = {}, None, 0
        self.answers = list(answers)
        # What it does with a batch before it stores it: raises, or lets it be.
        self.refuses = refuses or (lambda turns: None)

    async def __call__(self, method, path, body, timeout):
        if path.endswith("/end"):
            self.ended_with = dict(self.stored)
            return {}
        self.requests += 1
        self.refuses(body["turns"])
        for turn in body["turns"]:
            self.stored.setdefault(turn["seq"], turn["content"])
        return self.answers.pop(0) if self.answers else {}

    async def holds(self, *turns):
        async with asyncio.timeout(1):
            while [self.stored[seq] for seq in sorted(self.stored)] != list(turns):
                await asyncio.sleep(0.005)


async def fails():
    raise RuntimeError("This generation handle does not allow interruptions")


async def hangs():
    await asyncio.Event().wait()


async def waits_for_something_cancelled():
    other = asyncio.get_running_loop().create_future()
    other.cancel()
    await other


# Regression: #905, turns stored only when the session closed. What the tutor
# did with a word of the platform ran in the task that sends the turns: one that
# failed or never ended stopped the reports for the rest of the session, and
# nothing in the log said so.
@pytest.mark.parametrize("happens", [fails, hangs, waits_for_something_cancelled])
@pytest.mark.parametrize(
    ("what", "answer"),
    [
        ("guidance", {"guidance": [{"id": 1, "instructions": "Slow down."}]}),
        ("plan", {"plan": "Plan: fractions."}),
        ("stop", {"stop": "end"}),
        ("pause", {"pause": "offer"}),
        ("script", {"script": {"lines": [{"say": "Hola."}], "closed": False}}),
        ("forget", {"memory_revision": 1}),
    ],
)
async def test_turns_are_stored_whatever_the_tutor_does_with_the_platforms_word(
    what, answer, happens, caplog
):
    shelf = Shelf(answers=[answer])
    platform = Platform(SESSION, shelf)
    asked = []

    def told(name):
        async def hear(*_):
            asked.append(name)
            await happens()

        return hear

    running = asyncio.create_task(
        platform.run(
            told("guidance"),
            told("plan"),
            told("stop"),
            pause=told("pause"),
            written=told("script"),
            forget=told("forget"),
        )
    )
    said = []
    try:
        for n in range(4):
            said.append(f"words {n}")
            platform.heard("user", said[-1])
            # Each is stored as it is said, not when the session ends.
            await shelf.holds(*said)
        assert not running.done()
    finally:
        running.cancel()
        await asyncio.gather(running, return_exceptions=True)
    await platform.end()

    assert asked == [what]
    assert shelf.ended_with == dict(enumerate(said))
    taken = [r.what for r in caplog.records if r.message == "the platform's word was not taken"]
    assert taken == ([] if happens is hangs else [what])
    assert "words" not in caplog.text


async def test_guidance_that_waits_is_dropped_when_the_family_deletes_the_memory():
    shelf = Shelf(
        answers=[
            {"plan": "Old plan", "guidance": [{"id": 1, "instructions": "Old hint"}]},
            {"memory_revision": 1, "guidance": [{"id": 2, "instructions": "New hint"}]},
        ]
    )
    platform = Platform(SESSION, shelf)
    told, busy = [], asyncio.Event()

    async def plan(text):
        told.append(text)
        await busy.wait()

    async def advise(text):
        told.append(text)

    async def forget():
        told.append("forget")

    running = asyncio.create_task(platform.run(advise, plan, forget=forget))
    try:
        platform.heard("user", "one")
        await shelf.holds("one")
        platform.heard("user", "two")
        await shelf.holds("one", "two")
        busy.set()
        await asyncio.sleep(0.01)
    finally:
        running.cancel()
        await asyncio.gather(running, return_exceptions=True)

    assert told == ["Old plan", "forget", "New hint"]


async def test_an_answer_that_cannot_be_read_does_not_stop_the_reports(caplog):
    shelf = Shelf(answers=[{"guidance": ["not what it should be"]}])
    platform = Platform(SESSION, shelf)

    async def nothing(_):
        return None

    running = asyncio.create_task(platform.run(nothing))
    try:
        platform.heard("user", "one")
        await shelf.holds("one")
        platform.heard("user", "two")
        await shelf.holds("one", "two")
    finally:
        running.cancel()
        await asyncio.gather(running, return_exceptions=True)
    assert "platform answer not read" in caplog.text


# Regression: #905. A batch is stored whole or not at all, so one turn the
# platform could not store held every turn after it.
@pytest.mark.parametrize("status", [400, 413, 422, 500, 404, None])
async def test_a_turn_that_cannot_be_stored_does_not_hold_the_next_ones(
    status, monkeypatch, caplog
):
    monkeypatch.setattr("aule_agent.platform.REPORT_RETRY_SECONDS", 0.005)
    clock = [0.0]

    def refuses(turns):
        if any(turn["content"] == "asdfgh" for turn in turns):
            raise Refused(status) if status else TimeoutError()

    shelf = Shelf(refuses=refuses)
    platform = Platform(SESSION, shelf, clock=lambda: clock[0])

    async def nothing(_):
        return None

    running = asyncio.create_task(platform.run(nothing))
    try:
        for words in ("one", "asdfgh", "two", "three"):
            platform.heard("user", words)
        if status not in (400, 413, 422):
            # It may pass: the batch is tried whole for a while.
            await asyncio.sleep(0.03)
            assert shelf.stored == {}
            clock[0] += ALONE_AFTER_SECONDS
        await shelf.holds("one", "two", "three")
        platform.heard("assistant", "four")
        await shelf.holds("one", "two", "three", "four")
        waiting = [turn["content"] for turn in platform._pending]
    finally:
        running.cancel()
        await asyncio.gather(running, return_exceptions=True)

    # Each with its own number, which is the order they are read in.
    assert shelf.stored == {0: "one", 2: "two", 3: "three", 4: "four"}
    # One refused for good is dropped, and any other kept for another try.
    assert waiting == ([] if status in (400, 413, 422) else ["asdfgh"])
    assert ("turns dropped: the platform refuses them" in caplog.text) is (waiting == [])
    assert "asdfgh" not in caplog.text


@pytest.mark.parametrize("error", [Refused(400), Refused(503), TimeoutError()])
async def test_a_platform_that_takes_nothing_for_a_while_loses_no_turn(error, monkeypatch):
    monkeypatch.setattr("aule_agent.platform.ALONE_AFTER_SECONDS", 0.0)
    down = True

    def refuses(turns):
        if down:
            raise error

    shelf = Shelf(refuses=refuses)
    platform = Platform(SESSION, shelf)
    said = [f"words {n}" for n in range(30)]
    for words in said:
        platform.heard("user", words)

    await platform.report_once()
    # The batch and a few by themselves, not one request for each turn.
    assert shelf.requests == 1 + FAILURES_IN_A_ROW
    down = False
    await platform.report_once()

    assert shelf.stored == dict(enumerate(said))
    assert platform._pending == []


async def test_a_queue_that_does_not_move_is_logged_with_counts_only(caplog):
    clock = [0.0]
    platform = Platform(SESSION, Shelf(), clock=lambda: clock[0])

    # Nobody sends them here: it is said whatever the reason they wait.
    for _ in range(MAX_PENDING_TURNS + 1):
        platform.heard("user", "private words")
        clock[0] += 5

    seen = [
        (record.message, record.turns, getattr(record, "seconds", None))
        for record in caplog.records
    ]
    held = [facts for facts in seen if facts[0] == "turns waiting to be stored"]
    # After half a minute, and then once a minute.
    assert held == [
        ("turns waiting to be stored", 7 + 12 * n, HELD_LOG_SECONDS + 60 * n) for n in range(4)
    ]
    assert [facts for facts in seen if facts not in held] == [
        ("turns dropped: too many waiting", 1, None)
    ]
    assert "private words" not in caplog.text


async def test_cancelling_an_inflight_report_keeps_its_turn_for_shutdown():
    started = asyncio.Event()
    calls = []

    async def send(method, path, body, timeout):
        calls.append((path, body))
        if len(calls) == 1:
            started.set()
            await asyncio.Event().wait()
        return {}

    platform = Platform(SESSION, send)
    platform.heard("user", "last turn")
    reporting = asyncio.create_task(platform.report_once())
    await started.wait()
    reporting.cancel()
    await asyncio.gather(reporting, return_exceptions=True)
    await platform.end()

    assert [path for path, _ in calls] == [
        "/v1/agent/session/turns",
        "/v1/agent/session/turns",
        "/v1/agent/session/end",
    ]
    assert calls[1][1]["turns"] == calls[0][1]["turns"]


async def test_shutdown_retries_a_failed_flush_before_ending(monkeypatch):
    monkeypatch.setattr("aule_agent.platform.REPORT_RETRY_SECONDS", 0.01)
    send = Recorder(RuntimeError("temporary outage"), {}, {})
    platform = Platform(SESSION, send)
    platform.heard("user", "last turn")

    await platform.end()

    assert [call[1] for call in send.calls] == [
        "/v1/agent/session/turns",
        "/v1/agent/session/turns",
        "/v1/agent/session/end",
    ]
    assert send.calls[-1][2] == {}


async def test_shutdown_bounds_an_outage_and_reports_the_loss(monkeypatch, caplog):
    monkeypatch.setattr("aule_agent.platform.REPORT_RETRY_SECONDS", 0.01)
    monkeypatch.setattr("aule_agent.platform.END_FLUSH_TIMEOUT_SECONDS", 0.03)
    calls = []

    async def send(method, path, body, timeout):
        calls.append((path, body))
        if path.endswith("/turns"):
            raise RuntimeError("outage")
        return {}

    platform = Platform(SESSION, send)
    platform.heard("user", "private text that must not be logged")
    await asyncio.wait_for(platform.end(), timeout=0.5)

    assert calls[-1] == ("/v1/agent/session/end", {"end_reason": "error"})
    assert "session ended with unreported turns" in caplog.text
    assert "private text" not in caplog.text


FLAGS = "/v1/agent/session/flags"


async def settle(platform):
    # The one sender sends every waiting flag, also one queued while it runs.
    if platform._flag_sender is not None:
        await platform._flag_sender


async def test_a_flag_is_posted_in_the_background_with_fixed_vocabulary_only():
    release = asyncio.Event()
    calls = []

    async def send(method, path, body, timeout):
        calls.append((method, path, body))
        await release.wait()
        return {}

    platform = Platform(SESSION, send)

    platform.flag("physical_safety", "adult_help", ["physical_hazard", "violence"])  # no await

    await asyncio.sleep(0)
    assert calls == [
        (
            "POST",
            FLAGS,
            {
                "seq": 0,
                "gate": "physical_safety",
                "action": "adult_help",
                "categories": ["physical_hazard", "violence"],
            },
        )
    ]
    release.set()
    await settle(platform)


async def test_a_flag_outside_the_vocabulary_is_dropped_without_raising():
    send = Recorder()
    platform = Platform(SESSION, send)

    platform.flag("moderation_input", "redirect", ["what the child said"])
    platform.flag("moderation_input", "redirect", [])
    platform.flag("moderation_input", "scold", ["violence"])
    platform.flag("abuse_limit", "redirect", ["violence"])
    platform.flag("the microphone", "redirect", ["violence"])

    assert platform._flag_sender is None
    assert send.calls == []


async def test_one_topic_is_flagged_once_per_cooldown():
    now = [1000.0]
    send = Recorder()
    platform = Platform(SESSION, send, clock=lambda: now[0])

    def flag(gate="moderation_input", action="redirect", categories=("violence",)):
        platform.flag(gate, action, list(categories))

    flag()
    flag()
    flag(categories=("violence", "hate"))  # the same gravest category
    await settle(platform)
    assert len(send.calls) == 1

    # Another category, action or gate is another topic: a quiet flag never
    # hides a grave one.
    flag(categories=("self_harm", "violence"), action="support")
    flag(gate="moderation_output")
    flag(gate="physical_safety", action="clarify", categories=("physical_hazard",))
    flag(gate="physical_safety", action="adult_help", categories=("physical_hazard",))
    await settle(platform)
    assert len(send.calls) == 5

    now[0] += FLAG_COOLDOWN_SECONDS - 1
    flag()
    await settle(platform)
    assert len(send.calls) == 5

    now[0] += 1
    flag()
    await settle(platform)
    assert len(send.calls) == 6


async def test_a_flag_only_the_team_is_told_of_is_no_repeat_of_one_without_it():
    send = Recorder()
    platform = Platform(SESSION, send)

    platform.flag("moderation_input", "support", ["self_harm"])
    # Self-harm comes first in each, but who is told differs: none is a repeat.
    platform.flag("moderation_input", "support", ["self_harm", "sexual/minors"])
    platform.flag("moderation_input", "support", ["self_harm", "sexual_image", "sexual"])
    platform.flag("moderation_input", "support", ["self_harm", "sexual_image", "sexual"])
    await settle(platform)

    assert [call[2]["categories"] for call in send.calls] == [
        ["self_harm"],
        ["self_harm", "sexual/minors"],
        ["self_harm", "sexual_image", "sexual"],
    ]


async def test_a_child_telling_of_harm_is_flagged_apart_from_a_hazard_in_the_same_session():
    send = Recorder()
    platform = Platform(SESSION, send)

    # A hazard, then words read as a child telling that someone harms them:
    # the same gate and action, and its own category, so its own flag.
    platform.flag("physical_safety", "adult_help", ["physical_hazard"])
    platform.flag("physical_safety", "adult_help", ["harm_disclosure"])
    platform.flag("physical_safety", "adult_help", ["harm_disclosure"])
    await settle(platform)

    assert [call[2] for call in send.calls] == [
        {
            "seq": 0,
            "gate": "physical_safety",
            "action": "adult_help",
            "categories": ["physical_hazard"],
        },
        {
            "seq": 1,
            "gate": "physical_safety",
            "action": "adult_help",
            "categories": ["harm_disclosure"],
        },
    ]


async def test_a_flag_that_did_not_arrive_is_sent_again_with_its_number_until_it_does(
    monkeypatch,
):
    monkeypatch.setattr("aule_agent.platform.FLAG_RETRY_SECONDS", 0.001)
    send = Recorder(RuntimeError("down"), Refused(503), {})
    platform = Platform(SESSION, send)

    platform.flag("moderation_input", "support", ["self_harm"])
    # The same topic again is the same flag, already waiting: not a second one.
    platform.flag("moderation_input", "support", ["self_harm"])
    await settle(platform)

    # An outage and a busy platform are tried again, with the same number, which
    # the platform keeps once.
    assert [call[1] for call in send.calls] == [FLAGS, FLAGS, FLAGS]
    assert {call[2]["seq"] for call in send.calls} == {0}
    assert platform._pending_flags == []


async def test_a_flag_refused_for_good_is_not_tried_again():
    send = Recorder(Refused(400), {})
    platform = Platform(SESSION, send)

    platform.flag("moderation_input", "support", ["self_harm"])
    await settle(platform)

    assert [call[1] for call in send.calls] == [FLAGS]
    assert platform._pending_flags == []


async def test_flags_wait_in_one_queue_and_the_end_tries_them_for_a_bounded_time(
    monkeypatch, caplog
):
    monkeypatch.setattr("aule_agent.platform.FLAG_TIMEOUT_SECONDS", 0.01)
    monkeypatch.setattr("aule_agent.platform.FLAG_RETRY_SECONDS", 0.001)
    monkeypatch.setattr("aule_agent.platform.END_FLUSH_TIMEOUT_SECONDS", 0.05)
    calls = []

    async def send(method, path, body, timeout):
        calls.append(path)
        if path == FLAGS:
            await asyncio.Event().wait()
        return {}

    platform = Platform(SESSION, send)
    categories = ["self_harm", "sexual", "violence", "harassment", "hate", "illicit"]
    for category in categories:
        platform.flag("moderation_input", "redirect", [category])
    await asyncio.sleep(0)
    # One at a time, oldest first: the others wait their turn.
    assert calls == [FLAGS]
    assert [flag["seq"] for flag in platform._pending_flags] == [0, 1, 2, 3, 4, 5]

    await asyncio.wait_for(platform.end(), timeout=1)

    assert calls[-1] == "/v1/agent/session/end"
    assert platform._flag_sender is not None and platform._flag_sender.cancelled()
    assert "session ended with unsent flags" in caplog.text


async def test_a_flag_only_the_team_is_told_of_always_waits(monkeypatch):
    monkeypatch.setattr("aule_agent.platform.MAX_PENDING_FLAGS", 2)

    async def send(method, path, body, timeout):
        await asyncio.Event().wait()

    platform = Platform(SESSION, send)
    for category in ["violence", "hate", "harassment"]:
        platform.flag("moderation_input", "redirect", [category])
    platform.flag("moderation_input", "support", ["self_harm", "sexual/minors"])

    # Past the bound a flag is dropped, unless only the team is told of it.
    assert [flag["categories"] for flag in platform._pending_flags] == [
        ["violence"],
        ["hate"],
        ["self_harm", "sexual/minors"],
    ]
    assert platform._flag_sender is not None
    platform._flag_sender.cancel()
    await asyncio.gather(platform._flag_sender, return_exceptions=True)


async def test_a_flag_raised_as_the_sender_finishes_is_sent_without_waiting_for_the_end():
    calls = []

    async def send(method, path, body, timeout):
        calls.append(body["categories"])
        if len(calls) == 1:
            # A gate raises one just as the last waiting flag is taken, before
            # the sender's task is put away: it must not wait for the end.
            asyncio.get_running_loop().call_soon(
                platform.flag, "moderation_input", "support", ["self_harm"]
            )
        return {}

    platform = Platform(SESSION, send)
    platform.flag("physical_safety", "adult_help", ["physical_hazard"])
    await settle(platform)
    await asyncio.sleep(0)
    await settle(platform)

    assert calls == [["physical_hazard"], ["self_harm"]]
    assert platform._pending_flags == []


async def test_a_flag_raised_while_the_session_ends_is_sent_by_the_end_once_and_in_order():
    calls = []

    async def send(method, path, body, timeout):
        calls.append(body["seq"] if path == FLAGS else path)
        if path == FLAGS and body["seq"] == 0:
            # A gate still deciding as the session ends.
            platform.flag("moderation_output", "redirect", ["violence"])
            await asyncio.sleep(0)
        return {}

    platform = Platform(SESSION, send)
    platform.flag("physical_safety", "adult_help", ["harm_disclosure"])
    await platform.end()

    # One sender: each flag once, none taken off in place of another.
    assert calls == [0, 1, "/v1/agent/session/end"]
    assert platform._pending_flags == []


async def test_flags_are_sent_as_the_session_ends_even_if_the_platform_refused_it():
    send = Recorder()
    platform = Platform(SESSION, send)
    platform.gone = True

    platform.flag("physical_safety", "adult_help", ["harm_disclosure"])
    await platform.end()

    # What a gate stopped is what the team must hear of; nothing else is sent.
    assert [call[1] for call in send.calls] == [FLAGS]


async def test_a_plan_that_arrives_late_reaches_the_tutor_once_and_before_guidance():
    send = Recorder(
        {"plan": "Plan: fractions.", "guidance": [{"id": 1, "instructions": "Slow down."}]},
        {"plan": "Plan: fractions.", "guidance": []},
    )
    platform = Platform(SESSION, send)
    told: list[tuple[str, str]] = []

    async def advise(text):
        told.append(("guidance", text))

    async def plan(text):
        told.append(("plan", text))

    worker = asyncio.create_task(platform.run(advise, plan))
    platform.heard("user", "hola")
    await asyncio.sleep(0.01)
    platform.heard("user", "otra vez")
    await asyncio.sleep(0.01)
    worker.cancel()
    await asyncio.gather(worker, return_exceptions=True)

    assert told == [("plan", "Plan: fractions."), ("guidance", "Slow down.")]


async def test_a_warning_and_then_the_end_are_each_asked_of_the_tutor_once():
    send = Recorder({"stop": "warn"}, {"stop": "warn"}, {"stop": "end"}, {"stop": None}, {})
    platform = Platform(SESSION, send)
    asked: list[str] = []

    async def advise(_):
        pass

    async def stop(kind):
        asked.append(kind)
        return True

    worker = asyncio.create_task(platform.run(advise, None, stop))
    for turn in range(5):
        platform.heard("user", f"jaja {turn}")
        await asyncio.sleep(0.01)
    worker.cancel()
    await asyncio.gather(worker, return_exceptions=True)

    # The end stands even when the platform stops repeating it.
    assert asked == ["warn", "end"]


# Regression: a session closed on a student who never heard the warning. It was cut before
# its first word, and counted as said.
async def test_a_warning_that_was_not_heard_is_said_again_and_only_then_reported():
    warn = {"stop": "warn"}
    send = Recorder(warn, warn, {"stop": None}, warn, warn, warn)
    platform = Platform(SESSION, send)
    asked: list[str] = []
    heard = [False, False, True]

    async def advise(_):
        pass

    async def stop(kind):
        asked.append(kind)
        return heard.pop(0)

    worker = asyncio.create_task(platform.run(advise, None, stop))
    said = []
    for turn in range(6):
        platform.heard("user", f"jaja {turn}")
        await asyncio.sleep(0.01)
        said.append(len(asked))
    worker.cancel()
    await asyncio.gather(worker, return_exceptions=True)

    # Once for each time the platform asks, not while it does not, and no more once heard.
    assert said == [1, 2, 2, 3, 3, 3]
    # The number of the last turn when it had been heard, from then on.
    reported = [body.get("warned_after") for _, _, body in send.calls]
    assert reported == [None, None, None, None, 3, 3]


async def test_a_session_stopped_for_not_working_ends_saying_so():
    send = Recorder()
    platform = Platform(SESSION, send)
    platform.end_reason = "not_working"

    await platform.end()

    assert send.calls[-1] == ("POST", "/v1/agent/session/end", {"end_reason": "not_working"})


async def test_the_name_and_the_number_of_the_session_are_read_for_the_greeting():
    platform = Platform(SESSION, Recorder({"student_name": " Liam ", "session_number": 7}))
    odd = Platform(SESSION, Recorder({"student_name": "x" * 41, "session_number": True}))

    await platform.start()
    await odd.start()

    assert (platform.student_name, platform.session_number) == ("Liam", 7)
    assert (odd.student_name, odd.session_number) == (None, None)
    assert not platform.session_zero and not odd.session_zero


async def test_a_session_that_goes_over_an_exam_opens_on_its_question():
    show = {"kind": "exercise", "lines": ["¿Cuánto es 2 por 3?"]}
    asked = {"show": show, "reads": " Mira el dibujo. ", "answered": False}
    over = Platform(SESSION, Recorder({"exam_review": asked}))
    odd = Platform(SESSION, Recorder({"exam_review": {"show": {"kind": "nothing"}}}))
    other = Platform(SESSION, Recorder({}))

    for platform in (over, odd, other):
        await platform.start()

    assert over.reviewed == Reviewed(show=show, reads="Mira el dibujo.", answered=False)
    # One that cannot be drawn still goes over the exam, and opens on it.
    assert [p.goes_over_exam for p in (over, odd, other)] == [True, True, False]
    assert odd.reviewed == Reviewed(show=None) and other.reviewed is None


async def test_the_questions_a_session_goes_over_are_read_from_a_platform_that_sends_them():
    show = {"kind": "exercise", "lines": ["¿Cuánto es 2 por 3?"]}
    question = {
        "question": 4,
        "text": "¿Cuánto es 2 por 3?",
        "options": ["5", "6"],
        "right": "6",
        "show": show,
    }
    opening = {"show": show, "reads": None, "answered": True}
    sends = Platform(SESSION, Recorder({"exam_review": {**opening, "questions": [question]}}))
    rest = {"solved": [1, 9, "2", True], "before": [], "later": [3]}
    others = Platform(SESSION, Recorder({"exam_review": {**opening, "rest": rest}}))
    before = Platform(SESSION, Recorder({"exam_review": {**opening, "rest": None}}))

    for platform in (sends, others, before):
        await platform.start()

    asked = Question(4, "¿Cuánto es 2 por 3?", "6", ("5", "6"), show)
    assert sends.reviewed == Reviewed(show=show, questions=(asked,))
    known = Rest(frozenset({1, 9}), frozenset(), frozenset({3}))
    assert others.reviewed == Reviewed(show=show, rest=known)
    assert before.reviewed == Reviewed(show=show)


async def test_a_session_zero_is_what_the_platform_says_it_is():
    zero = Platform(SESSION, Recorder({"session_number": 0, "session_zero": True}))
    odd = Platform(SESSION, Recorder({"session_number": 0, "session_zero": "yes"}))
    silent = Platform(SESSION, Recorder({}))

    for platform in (zero, odd, silent):
        await platform.start()

    assert (zero.session_zero, odd.session_zero, silent.session_zero) == (True, False, False)


async def test_how_old_the_student_is_is_read_for_the_physical_safety_gate():
    platform = Platform(SESSION, Recorder({"student_age": 9, "student_grade": "P4"}))
    odd = Platform(SESSION, Recorder({"student_age": True, "student_grade": 4}))
    unknown = Platform(SESSION, Recorder({"student_age": None, "student_grade": None}))

    for each in (platform, odd, unknown):
        await each.start()

    assert (platform.student_age, platform.student_grade) == (9, "P4")
    assert (odd.student_age, odd.student_grade) == (None, None)
    assert (unknown.student_age, unknown.student_grade) == (None, None)


async def test_a_session_run_by_the_engine_opens_with_its_lines_and_asks_it_each_turn():
    send = Recorder(
        {"instructions": "Liam.", "script": {"lines": [{"say": "¡Hola, Liam!"}]}},
        {"lines": [{"say": "¿Cuántos sextos caben en un tercio?"}]},
        RuntimeError("platform answered 409"),
    )
    platform = Platform(SESSION, send)

    await platform.start()

    assert platform.scripted and [line.say for line in platform.opening().lines] == ["¡Hola, Liam!"]
    reply = await platform.said("cinco sextos")
    assert reply is not None and reply.lines[0].say == "¿Cuántos sextos caben en un tercio?"
    assert send.calls[-1] == ("POST", "/v1/agent/session/said", {"said": "cinco sextos"})
    # No answer from the engine is not an error: the model takes the turn.
    assert await platform.said("otra cosa") is None


async def test_only_a_board_worker_requests_the_engines_board_policy():
    send = Recorder({"lines": [], "converse": "Stay with the task.", "board_help": "identify"})
    platform = Platform(SESSION, send, progressive_board=True)
    reply = await platform.said("¿Por qué esta?")
    assert reply and reply.board_help == "identify"
    assert send.calls[-1] == (
        "POST",
        "/v1/agent/session/said",
        {"said": "¿Por qué esta?", "board": True},
    )


async def test_a_session_without_an_engine_is_not_scripted(monkeypatch):
    monkeypatch.setattr("aule_agent.platform.START_RETRY_SECONDS", 0)
    platform = Platform(SESSION, Recorder({"instructions": "Liam."}))

    await platform.start()

    assert not platform.scripted and platform.opening() == Reply()


@pytest.mark.parametrize("status", [401, 403, 409, 410])
async def test_a_start_the_platform_refuses_is_not_tried_again_and_the_session_is_gone(status):
    send = Recorder(Refused(status), {"instructions": "Plan"})
    platform = Platform(SESSION, send)

    assert await platform.start() == ""

    assert platform.gone
    assert len(send.calls) == 1


@pytest.mark.parametrize("failure", [RuntimeError("down"), Refused(500), Refused(404)])
async def test_a_platform_that_cannot_be_reached_is_not_a_refusal(monkeypatch, failure):
    monkeypatch.setattr("aule_agent.platform.START_RETRY_SECONDS", 0)
    send = Recorder(failure, {"instructions": "Plan"})
    platform = Platform(SESSION, send)

    # Tried once more, and the tutor works with what came back.
    assert await platform.start() == "Plan"
    assert not platform.gone


async def test_a_refused_report_ends_the_reports_instead_of_retrying_them(monkeypatch):
    monkeypatch.setattr("aule_agent.platform.REPORT_RETRY_SECONDS", 0.01)
    send = Recorder(Refused(409))
    platform = Platform(SESSION, send)
    told = []

    async def gone():
        told.append("gone")

    async def nothing(_):
        return None

    platform.heard("user", "hola")
    await asyncio.wait_for(platform.run(nothing, gone=gone), timeout=1)
    # What is said afterwards is not kept for a platform that will not take it.
    platform.heard("user", "¿sigues ahí?")
    await platform.end()

    assert platform.gone and told == ["gone"]
    assert [path for _, path, _ in send.calls] == ["/v1/agent/session/turns"]


async def test_a_refusal_about_one_exercise_is_not_about_the_session():
    send = Recorder(Refused(409), Refused(409), Refused(409), {})
    platform = Platform(SESSION, send)

    # The engine owns the exercises of its sessions and refuses the tutor's own.
    assert await platform.pose("3/4 + 1/8", None, None) is None
    assert await platform.answer("siete octavos") is None
    assert await platform.said("siete octavos") is None

    assert not platform.gone
    platform.heard("user", "hola")
    await platform.report_once()
    assert send.calls[-1][1] == "/v1/agent/session/turns"


async def test_a_break_is_handed_over_each_time_the_platform_offers_one():
    send = Recorder({"pause": "offer"}, {"pause": "offer"}, {"pause": None})
    platform = Platform(SESSION, send)
    offers = []

    async def pause():
        offers.append(len(send.calls))
        # The tutor proposed it: the next report says so.
        platform.breaks_taken = 1

    async def nothing(_):
        return None

    running = asyncio.create_task(platform.run(nothing, pause=pause))
    for text in ("uno", "dos", "tres"):
        platform.heard("user", text)
        for _ in range(10):
            await asyncio.sleep(0)
    running.cancel()
    await asyncio.gather(running, return_exceptions=True)

    # Offered twice and withdrawn once; the count travels with every report.
    assert offers == [1, 2]
    assert [body["breaks_taken"] for _, _, body in send.calls] == [0, 1, 1]


# Regression: #910. A break was offered after the farewell. No word of the platform
# is for a student who has left: what they had deleted is still forgotten.
@pytest.mark.parametrize(
    "answer",
    [
        {"guidance": [{"id": 1, "instructions": "Slow down."}]},
        {"plan": "Plan: fractions."},
        {"stop": "warn"},
        {"stop": "end"},
        {"pause": "offer"},
        {"script": {"lines": [{"say": "Hola."}], "closed": False}},
    ],
)
async def test_nothing_is_handed_over_once_the_session_is_closing(answer):
    shelf = Shelf(answers=[answer, {**answer, "memory_revision": 1}])
    platform = Platform(SESSION, shelf)
    closing, told = [], []

    def hears(name):
        async def hear(*_):
            told.append(name)

        return hear

    running = asyncio.create_task(
        platform.run(
            hears("guidance"),
            hears("plan"),
            hears("stop"),
            pause=hears("pause"),
            written=hears("script"),
            forget=hears("forget"),
            closing=lambda: bool(closing),
        )
    )
    try:
        platform.heard("user", "one")
        await shelf.holds("one")
        await asyncio.sleep(0.01)
        # Handed over as ever while the session goes on.
        assert len(told) == 1
        told.clear()
        closing.append(True)
        platform.heard("user", "bye")
        await shelf.holds("one", "bye")
        await asyncio.sleep(0.01)
    finally:
        running.cancel()
        await asyncio.gather(running, return_exceptions=True)

    assert told == ["forget"]


async def test_the_end_carries_the_numbers_of_the_session():
    send = Recorder()
    platform = Platform(SESSION, send)
    platform.end_reason = "not_working"

    await platform.end({"minutes": 31.5, "breaks_taken": 1, "llm_calls": 40})

    assert send.calls == [
        (
            "POST",
            "/v1/agent/session/end",
            {
                "end_reason": "not_working",
                "metrics": {"minutes": 31.5, "breaks_taken": 1, "llm_calls": 40},
            },
        )
    ]


async def test_what_the_engine_wrote_for_a_typed_answer_is_handed_over_once_and_in_order():
    send = Recorder(
        {"script": {"lines": [{"say": "¡Correcto!", "echoes": False}], "closed": False}},
        {"script": None},
        {"script": {"lines": [], "closed": True}},
    )
    platform = Platform(SESSION, send)
    handed = []

    async def written(lines):
        handed.append(lines)

    async def nothing(_):
        return None

    running = asyncio.create_task(platform.run(nothing, written=written))
    for _ in range(3):
        # The page says an answer went in: the report is made with no turn to send.
        platform.wake()
        for _ in range(10):
            await asyncio.sleep(0)
    running.cancel()
    await asyncio.gather(running, return_exceptions=True)

    assert [body["turns"] for _, _, body in send.calls] == [[], [], []]
    assert [(len(reply.lines), reply.closed) for reply in handed] == [(1, False), (0, True)]


async def test_an_engine_session_with_nothing_to_open_with_is_still_the_engines():
    platform = Platform(SESSION, Recorder({"instructions": "", "script": {"lines": []}}))

    await platform.start()

    assert platform.scripted and platform.opening() == Reply()


async def test_the_start_keeps_the_course_a_homework_photo_is_read_against():
    sent = {
        "topic": "Fracciones",
        "levels": [{"level": 1, "about": "Leer fracciones"}, {"level": 2, "about": "Comparar"}],
    }
    told = Platform(SESSION, Recorder({"instructions": "Plan", "homework": sent}))
    untold = Platform(SESSION, Recorder({"instructions": "Plan"}))
    odd = Platform(SESSION, Recorder({"instructions": "Plan", "homework": {"topic": "Fracciones"}}))

    for platform in (told, untold, odd):
        assert await platform.start() == "Plan"

    assert told.homework_course == Course("Fracciones", ("Leer fracciones", "Comparar"))
    # None sent, or not exactly a course: no photo is read in the session.
    assert untold.homework_course is None and odd.homework_course is None


async def test_the_start_says_that_the_agent_reads_homework_photos_only_when_it_does():
    reads, plain = Recorder({"instructions": "Plan"}), Recorder({"instructions": "Plan"})

    assert await Platform(SESSION, reads, homework_capability=1).start() == "Plan"
    assert await Platform(SESSION, plain).start() == "Plan"

    assert reads.calls == [("GET", "/v1/agent/session?homework=1", None)]
    assert plain.calls == [("GET", "/v1/agent/session", None)]


async def test_the_homework_question_reaches_the_platform_as_a_query():
    heard = []

    async def answer(request):
        heard.append((request.path, dict(request.query)))
        return web.json_response({"instructions": "Plan"})

    app = web.Application()
    app.router.add_route("*", "/{path:.*}", answer)
    async with TestServer(app) as server:
        url = str(server.make_url("")).rstrip("/")
        platform = Platform(PlatformSession(url=url, token="t"), homework_capability=1)
        assert await platform.start() == "Plan"
        await platform.end()

    assert heard[0] == ("/v1/agent/session", {"homework": "1"})


async def test_the_engines_opening_says_what_it_waits_for():
    script = {
        "lines": [{"say": "Antes de empezar, quiero ver tu tarea.", "echoes": False}],
        "awaits": "homework_photo",
    }
    platform = Platform(SESSION, Recorder({"instructions": "", "script": script}))

    await platform.start()

    assert platform.opening() == Reply(
        lines=(Line("Antes de empezar, quiero ver tu tarea."),), awaits="homework_photo"
    )


async def test_what_a_photo_of_the_homework_showed_is_told_and_the_engines_answer_returned():
    thanks = {"lines": [{"say": "¡Gracias! Ya vi tu tarea.", "echoes": False}], "awaits": None}
    again = {"lines": [{"say": "Uy, no la pude ver bien.", "echoes": False}]}
    send = Recorder(thanks, {**again, "awaits": "homework_photo"}, {})
    platform = Platform(SESSION, send)

    assert await platform.homework(Reading("read", 3, 0.82)) == Reply(
        lines=(Line("¡Gracias! Ya vi tu tarea."),)
    )
    assert (await platform.homework(Reading("unreadable"))).awaits == "homework_photo"
    # Told, though it had nothing to say: a report the engine was not waiting for.
    assert await platform.homework(Reading("unavailable")) == Reply()

    # The level and the confidence only with a read; never anything of the photo.
    assert send.calls == [
        ("POST", "/v1/agent/session/homework", {"outcome": "read", "level": 3, "confidence": 0.82}),
        ("POST", "/v1/agent/session/homework", {"outcome": "unreadable"}),
        ("POST", "/v1/agent/session/homework", {"outcome": "unavailable"}),
    ]
    assert send.timeouts == [HOMEWORK_TIMEOUT_SECONDS] * 3 and HOMEWORK_TIMEOUT_SECONDS == 3.0


@pytest.mark.parametrize(
    "failure", [RuntimeError("down"), Refused(409), Refused(401), Refused(410), Refused(404)]
)
async def test_a_homework_report_that_is_not_taken_is_none_and_the_session_goes_on(failure):
    send = Recorder(failure, {})
    platform = Platform(SESSION, send)

    assert await platform.homework(Reading("read", 2, 0.9)) is None

    assert not platform.gone
    platform.heard("user", "hola")
    await platform.report_once()
    assert send.calls[-1][1] == "/v1/agent/session/turns"


@pytest.mark.parametrize("answer", [None, {}, {"script": {"lines": [{}]}}])
async def test_a_guided_dispatch_never_starts_an_unscripted_session(answer, monkeypatch):
    monkeypatch.setattr("aule_agent.platform.START_RETRY_SECONDS", 0)
    session = platform_session('{"platform_token":"abc","first_session":true}', ENV)
    assert session and session.first_session
    platform = Platform(session, Recorder(answer, answer))
    await platform.start()
    assert platform.scripted and platform.opening().closed and platform.opening().lines
    assert platform.opening().converse is None


async def test_a_missing_turn_during_a_measurement_cannot_invite_the_model_to_grade():
    platform = Platform(
        SESSION,
        Recorder(
            {"first_session": True, "script": {"lines": [{"say": "Synthetic prompt"}]}},
            RuntimeError("unavailable"),
            {"right": True, "lines": [{"say": "Unwanted feedback"}]},
        ),
    )
    await platform.start()
    for _ in range(2):
        answer = await platform.said("seis")
        assert answer and answer.closed and answer.lines
        assert not answer.right and answer.converse is None


async def test_the_next_guided_turn_knows_that_a_care_line_was_said_before_its_flag_arrives():
    send = Recorder(
        {"first_session": True, "script": {"lines": [{"say": "Synthetic prompt"}]}},
        {"closed": True},
    )
    platform = Platform(SESSION, send)
    await platform.start()
    platform.flag("physical_safety", "adult_help", ["physical_hazard"])
    await platform.said("ok")
    assert send.calls[1][2] == {"said": "ok", "cared": True}
    await platform.end()


async def test_the_guided_interview_reports_what_the_engine_answers_and_still_polls():
    send = Recorder(
        {"first_session": True, "script": {"lines": [{"say": "Synthetic prompt"}]}},
        {"stop": "end"},
        {"lines": [], "converse": "rapport"},
        {"lines": [{"say": "Incomplete turn"}, {}]},
    )
    platform = Platform(SESSION, send)
    await platform.start()
    await platform.report_once()
    assert send.calls[-1][2]["turns"] == []
    assert platform._stop == "end"
    aside = await platform.said("An aside?")
    assert aside and aside.converse and not aside.closed
    platform.heard("assistant", "Synthetic prompt")
    assert [(turn["role"], turn["content"]) for turn in platform._pending] == [
        ("child", "An aside?"),
        ("tutor", "Synthetic prompt"),
    ]
    broken = await platform.said("Something")
    assert broken and broken.closed and broken.converse is None


async def test_words_of_the_workers_own_are_no_turn_of_the_student():
    send = Recorder(
        {"first_session": True, "script": {"lines": [{"say": "Synthetic prompt"}]}},
        {"lines": [{"say": "Next"}]},
    )
    platform = Platform(SESSION, send)
    await platform.start()
    await platform.said("paso", unheard=True)
    assert platform._pending == []


# A deletion can fall between two reports of the same turn queue (#78, #308).
async def test_forgetting_between_batches_drops_pending_text_but_keeps_class_controls(monkeypatch):
    monkeypatch.setattr("aule_agent.platform.MAX_TURNS_PER_REPORT", 1)
    send = Recorder(
        {
            "instructions": "Today's plan",
            "instructions_without_plan": "School method.",
            "memory_revision": 2,
        },
        {
            "memory_revision": 2,
            "plan": "Discard me",
            "guidance": [{"id": 8, "instructions": "Discard this too"}],
        },
        {"memory_revision": 3, "stop": "warn", "pause": "offer"},
        {
            "memory_revision": 3,
            "plan": "Fresh plan",
            "guidance": [{"id": 9, "instructions": "New hint"}],
        },
        {"memory_revision": 2, "guidance": [{"id": 10, "instructions": "Stale"}]},
        {
            "memory_revision": 4,
            "plan": "Academic fallback",
            "guidance": [{"id": 11, "instructions": "Next hint"}],
        },
    )
    platform = Platform(SESSION, send)
    assert await platform.start() == "Today's plan"
    assert platform.instructions_without_plan == "School method."
    events = asyncio.Queue()

    async def forget():
        await events.put("forget")

    async def pause():
        await events.put("break")

    worker = asyncio.create_task(
        platform.run(events.put, events.put, events.put, pause=pause, forget=forget)
    )
    try:
        platform.heard("user", "one")
        platform.heard("assistant", "two")
        for expected in ["forget", "warn", "break"]:
            assert await asyncio.wait_for(events.get(), 1) == expected
        platform.heard("user", "three")
        for expected in ["Fresh plan", "New hint"]:
            assert await asyncio.wait_for(events.get(), 1) == expected
        platform.heard("user", "four")
        platform.heard("assistant", "five")
        for expected in ["forget", "Academic fallback", "Next hint"]:
            assert await asyncio.wait_for(events.get(), 1) == expected
        assert events.empty()
    finally:
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)


async def test_short_practice_follows_the_shown_revision_and_only_releases_explicitly():
    send = Recorder(
        {"skill_practice": True, "script": {"revision": 0, "lines": [{"say": "Alpha?"}]}},
        {"revision": 1, "lines": [{"say": "Beta?"}]},
        RuntimeError("missing reply"),
        {"revision": 2, "lines": [{"say": "Gamma?"}]},
        {"revision": 1, "lines": [], "resume": True},
        {"revision": 3, "lines": [], "resume": True},
    )
    platform = Platform(SESSION, send)
    await platform.start()
    assert platform.scripted and platform.practicing and not platform.first_session
    assert platform.opening().lines[0].say == "Alpha?"
    # Nobody has spoken: the tutor says hello first, and only then.
    assert platform.opening().greets
    second = await platform.said("start")
    assert second.lines[0].say == "Beta?" and not second.greets
    assert (await platform.said("x")).lines
    assert (await platform.said("retry")).lines[0].say == "Gamma?"
    assert not (await platform.said("old")).resume
    assert (await platform.said("other")) == Reply(resume=True)
    assert not platform.scripted and not platform.practicing
    assert [body["revision"] for _, _, body in send.calls[1:]] == [0, 1, 1, 2, 2]


async def test_short_practice_never_turns_homework_into_a_scored_answer():
    send = Recorder(
        {"skill_practice": True, "script": {"revision": 4, "lines": [{"say": "Gamma?"}]}},
        {"revision": 5, "resume": True, "lines": []},
    )
    platform = Platform(SESSION, send)
    await platform.start()
    # Joined again midway: the student has heard who the tutor is.
    assert platform.opening().lines and not platform.opening().greets
    assert await platform.leave_practice()
    assert send.calls[-1][2] == {"said": "", "revision": 4, "handoff": True}
    assert not await platform.leave_practice()
    assert len(send.calls) == 2


async def test_practice_handoff_cannot_release_a_guided_interview():
    send = Recorder(
        {
            "first_session": True,
            "skill_practice": True,
            "script": {"revision": 0, "lines": [{"say": "Alpha?"}]},
        },
        {"revision": 1, "resume": True, "lines": []},
    )
    platform = Platform(SESSION, send)
    await platform.start()
    assert not platform.practicing and not await platform.leave_practice()
    # A first meeting's own opening says what the tutor is.
    assert not platform.opening().greets
    assert (await platform.said("other")).closed
    assert platform.first_session and platform.scripted
