"""How a job begins: the platform opened the room, and the tutor waits in it
for the person it was opened for."""

import asyncio
import json
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest
from livekit import rtc
from livekit.agents.job import DEFAULT_PARTICIPANT_KINDS
from livekit.agents.utils.participant import wait_for_participant

from aule_agent import worker
from aule_agent.config import Settings
from aule_agent.observability import Observability
from aule_agent.platform import Platform
from aule_agent.worker import someone_joined

PERSON = SimpleNamespace(identity="child-1", kind=rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD)


class Room:
    """Just enough of a LiveKit room for LiveKit's own wait for a participant,
    and for what the tutor sets up in it once the session starts."""

    def __init__(self) -> None:
        self.remote_participants: dict[str, object] = {}
        self.handlers: dict[str, Any] = {}
        self.local_participant = SimpleNamespace(
            register_rpc_method=lambda name, handler: None,
            set_attributes=self._nothing,
            send_text=self._nothing,
        )

    async def _nothing(self, *args: object, **options: object) -> None:
        return None

    def isconnected(self) -> bool:
        return True

    def on(self, event: str, handler: Any) -> None:
        self.handlers[event] = handler

    def register_byte_stream_handler(self, topic: str, handler: Any) -> None:
        pass

    def unregister_byte_stream_handler(self, topic: str) -> None:
        pass

    def off(self, event: str, handler: Any) -> None:
        self.handlers.pop(event, None)

    def emit(self, event: str, *args: object) -> None:
        self.handlers[event](*args)


def job(room: Room) -> SimpleNamespace:
    # As JobContext.wait_for_participant calls it.
    return SimpleNamespace(
        wait_for_participant=lambda: wait_for_participant(room, kind=DEFAULT_PARTICIPANT_KINDS)
    )


async def test_the_session_starts_once_the_person_is_in_the_room():
    room = Room()
    waiting = asyncio.create_task(someone_joined(job(room)))
    await asyncio.sleep(0)
    assert not waiting.done()

    room.emit("participant_active", PERSON)

    assert await waiting


async def test_a_room_that_closes_before_anyone_comes_starts_nothing():
    room = Room()
    waiting = asyncio.create_task(someone_joined(job(room)))
    await asyncio.sleep(0)

    room.emit("connection_state_changed", rtc.ConnectionState.CONN_DISCONNECTED)

    assert not await waiting
    assert room.handlers == {}


# --- The whole entrypoint, with LiveKit's job, the platform and the paid
# services stood in for. Each stand-in writes what happened to one list, so the
# order of things is what is checked.


class Job:
    """Just enough of LiveKit's JobContext: a child's session the platform
    dispatched the tutor to, in a room nobody has joined yet."""

    def __init__(self, happened: list[Any]) -> None:
        self.happened = happened
        self.room = Room()
        self.job = SimpleNamespace(
            room=SimpleNamespace(name="session-test"),
            metadata=json.dumps(
                {"audience": "child", "language": "es", "platform_token": "agent-token"}
            ),
        )
        self.proc = SimpleNamespace(userdata={"vad": object()})
        self.cleanups: list[Any] = []

    async def connect(self) -> None:
        self.happened.append("connected")

    def wait_for_participant(self) -> Any:
        return wait_for_participant(self.room, kind=DEFAULT_PARTICIPANT_KINDS)

    def add_shutdown_callback(self, callback: Any) -> None:
        self.cleanups.append(callback)

    def shutdown(self, reason: str = "") -> None:
        self.happened.append(f"shutdown: {reason}")


class Gates:
    """Both gates, as a child's session needs them; nothing is judged here."""

    checks_spoken = False

    def __init__(self, happened: list[Any]) -> None:
        self.happened = happened

    def may_start(self, audience: str) -> bool:
        return True

    async def ready(self) -> bool:
        # Both answer; asked while the tutor waits for the person.
        return True

    def for_student(self, *details: object) -> None:
        return None

    async def close(self) -> None:
        self.happened.append("gates closed")


class Session:
    """Stands in for AgentSession: the greeting and every word come from it."""

    def __init__(self, happened: list[Any]) -> None:
        self.happened = happened
        happened.append("session made")

    def on(self, event: str, handler: Any = None) -> Any:
        return handler if handler is not None else (lambda handler: handler)

    async def start(self, **options: object) -> None:
        self.happened.append("session started")

    async def say(self, *args: object, **options: object) -> None:
        self.happened.append("said")


class Service:
    """The model, the hearing and the voice: never called here."""

    def on(self, event: str, handler: Any) -> None:
        return None

    async def aclose(self) -> None:
        pass


@pytest.fixture
def happened(monkeypatch: pytest.MonkeyPatch) -> list[Any]:
    happened: list[Any] = []

    async def platform(method: str, path: str, body: Any, timeout: float) -> dict[str, Any]:
        happened.append((method, path, body))
        return {}

    monkeypatch.setenv("AULE_PLATFORM_URL", "http://platform")
    settings = SimpleNamespace(
        language="es",
        stt="deepgram",
        push_to_talk=False,
        krisp_noise_cancellation=False,
        session_max_minutes=20,
        break_minutes=30,
        early_reply=False,
        jev_intent=True,
        typesafe_api_key=None,
        voice_ahead=False,
        progressive_board=False,
        posthog_api_key=None,
        posthog_host=None,
    )
    monkeypatch.setattr(worker, "Settings", SimpleNamespace(from_env=lambda **_: settings))
    monkeypatch.setattr(
        worker, "build_gates", lambda settings, report=None, observer=None: Gates(happened)
    )
    monkeypatch.setattr(
        worker, "Platform", lambda linked, **options: Platform(linked, send=platform, **options)
    )
    monkeypatch.setattr(worker, "AgentSession", lambda **options: Session(happened))
    for build in ("build_llm", "build_homework_llm", "build_stt", "build_tts"):
        monkeypatch.setattr(worker, build, lambda *args: Service())
    return happened


async def waiting_for_someone(ctx: Job) -> None:
    """Lets the entrypoint run until it waits for the person."""
    for _ in range(100):
        if "participant_active" in ctx.room.handlers:
            return
        await asyncio.sleep(0)
    raise AssertionError("the entrypoint never waited for the person")


async def test_nothing_is_started_or_said_before_the_person_is_in_the_room(happened):
    ctx = Job(happened)
    entrypoint = asyncio.create_task(worker.entrypoint(ctx))

    await waiting_for_someone(ctx)
    await asyncio.sleep(0.05)
    # The tutor is in the room and waits: the platform is not asked to start
    # the session, and there is no session to greet anyone with.
    assert happened == ["connected"]

    happened.append("the person joined")
    ctx.room.emit("participant_active", PERSON)
    await asyncio.wait_for(entrypoint, timeout=5)

    # Without the talk button the agent says it reads a photo of the homework.
    started = ("GET", "/v1/agent/session?homework=1", None)
    assert happened[:4] == ["connected", "the person joined", started, "session made"]
    assert "session started" in happened

    for cleanup in ctx.cleanups:
        await cleanup()
    assert happened[-1] == ("POST", "/v1/agent/session/end", happened[-1][2])
    assert happened.count(started) == 1


@pytest.mark.parametrize("enabled", [True, False])
async def test_practice_reader_follows_the_intent_switch_and_closes_with_the_job(
    happened, monkeypatch, enabled
):
    settings = worker.Settings.from_env()
    settings.jev_intent = enabled
    settings.typesafe_api_key = "synthetic"
    tutor = Mock(wraps=worker.Tutor)
    monkeypatch.setattr(worker, "Tutor", tutor)
    ctx = Job(happened)
    task = asyncio.create_task(worker.entrypoint(ctx))
    await waiting_for_someone(ctx)
    ctx.room.emit("participant_active", PERSON)
    await asyncio.wait_for(task, timeout=5)
    reader = tutor.call_args.kwargs["practice_help"]
    if enabled:
        assert isinstance(reader, worker.PracticeHelp)
        assert reader.close in ctx.cleanups
    else:
        assert reader is None
    for cleanup in ctx.cleanups:
        await cleanup()


@pytest.mark.parametrize(
    "language,choice,expected,pitch",
    [
        ("es", "mascot", "aai-danisa", 1.125),
        ("es", "aai-ainhoa", "aai-ainhoa", 2.25),
        ("es", "aai-dalma", "aai-dalma", 2.25),
        ("es", None, None, 2.25),
        ("es", "aai-untrusted", None, 2.25),
        ("en", None, "aai-selena", 1.125),
    ],
)
async def test_the_room_uses_the_character_or_staff_voice(
    happened, monkeypatch, language, choice, expected, pitch
):
    for key in ("LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "ASSEMBLYAI_API_KEY", "ANTHROPIC_API_KEY"):
        monkeypatch.setenv(key, "synthetic")
    monkeypatch.setenv("LIVEKIT_URL", "ws://localhost:7880")
    monkeypatch.setenv("AULE_STT", "assemblyai")
    monkeypatch.setenv("AULE_TTS", "assemblyai")
    monkeypatch.delenv("AULE_ASSEMBLYAI_VOICE_ES", raising=False)
    monkeypatch.delenv("AULE_TTS_VOICE", raising=False)
    monkeypatch.setattr(worker, "Settings", Settings)
    build = Mock(return_value=Service())
    tutor = Mock(wraps=worker.Tutor)
    monkeypatch.setattr(worker, "build_tts", build)
    monkeypatch.setattr(worker, "Tutor", tutor)
    ctx = Job(happened)
    fields = json.loads(ctx.job.metadata)
    fields.update(language=language, tutor_mascot="cuy")
    if choice:
        fields["spanish_tutor_voice"] = choice
    ctx.job.metadata = json.dumps(fields)
    task = asyncio.create_task(worker.entrypoint(ctx))
    await waiting_for_someone(ctx)
    ctx.room.emit("participant_active", PERSON)
    await asyncio.wait_for(task, timeout=5)
    settings, spoken = build.call_args.args
    assert spoken == language
    assert (settings.assemblyai_voice_es if language == "es" else settings.tts_voice) == expected
    assert tutor.call_args.kwargs["voice_pitch"] == pitch
    for cleanup in ctx.cleanups:
        await cleanup()


@pytest.mark.parametrize("linked", [True, False], ids=["platform", "no platform"])
async def test_a_room_closed_before_anyone_came_ends_the_job_and_frees_the_family(
    happened, monkeypatch, linked
):
    if not linked:
        monkeypatch.delenv("AULE_PLATFORM_URL")
    ctx = Job(happened)
    metadata = json.loads(ctx.job.metadata)
    metadata["primary_pace"] = {"planned_minutes": 25, "limit_minutes": 42}
    metadata["spanish_tutor_voice"] = "aai-ainhoa"
    ctx.job.metadata = json.dumps(metadata)
    read_settings = Mock(wraps=worker.Settings.from_env)
    monkeypatch.setattr(worker.Settings, "from_env", read_settings)
    entrypoint = asyncio.create_task(worker.entrypoint(ctx))
    await waiting_for_someone(ctx)

    happened.append("the room closed")
    ctx.room.emit("connection_state_changed", rtc.ConnectionState.CONN_DISCONNECTED)
    await asyncio.wait_for(entrypoint, timeout=5)
    read_settings.assert_called_once_with(
        primary_limit_minutes=42 if linked else None,
        spanish_tutor_voice="aai-ainhoa" if linked else None,
    )

    # No start, no session, no greeting. The platform is only told the session
    # is over, so the family is not kept waiting for it to time out.
    ended = [("POST", "/v1/agent/session/end", {"end_reason": "device_offline"})]
    assert happened == [
        "connected",
        "the room closed",
        "gates closed",
        *(ended if linked else []),
        "shutdown: nobody joined the room",
    ]
    assert ctx.cleanups == []


class ClosingSession(Session):
    """A session whose own close, which LiveKit runs beside the job's other
    shutdown callbacks, reports a request it stopped before it says it closed."""

    def __init__(self, happened: list[Any]) -> None:
        super().__init__(happened)
        self.handlers: dict[str, list[Any]] = {}

    def on(self, event: str, handler: Any = None) -> Any:
        if handler is None:
            return lambda handler: self.on(event, handler)
        self.handlers.setdefault(event, []).append(handler)
        return handler

    async def close_reporting(self, stopped: Any) -> None:
        await asyncio.sleep(0.05)
        stopped()
        for handler in self.handlers.get("close", []):
            handler(SimpleNamespace(error=None))
        self.happened.append("session closed")


async def test_the_last_ai_observability_events_are_sent_after_the_sessions_own_close(
    happened: list[Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    class Client:
        def capture(self, event: str, **options: Any) -> None:
            happened.append("event")

        def flush(self, timeout_seconds: float) -> None:
            happened.append("flushed")

    observer = Observability(Client())
    callbacks: dict[str, Any] = {}
    model = SimpleNamespace(
        on=lambda event, callback: callbacks.setdefault(event, []).append(callback)
    )
    sessions: list[ClosingSession] = []
    monkeypatch.setattr(worker.Observability, "configured", lambda settings: observer)
    monkeypatch.setattr(worker, "build_llm", lambda settings: model)

    def made(**options: Any) -> ClosingSession:
        sessions.append(ClosingSession(happened))
        return sessions[-1]

    monkeypatch.setattr(worker, "AgentSession", made)
    ctx = Job(happened)
    entrypoint = asyncio.create_task(worker.entrypoint(ctx))
    await waiting_for_someone(ctx)
    ctx.room.emit("participant_active", PERSON)
    await entrypoint
    assert callbacks["metrics_collected"][-1] == observer.llm_metrics
    assert callbacks["error"] == [observer.llm_error]

    # As LiveKit shuts a job down: every callback at once, the session's own
    # close among them. A reply it stops is reported as it ends.
    (session,) = sessions
    stopped = SimpleNamespace(prompt_tokens=0, completion_tokens=0, cancelled=True)
    await asyncio.gather(
        *(cleanup() for cleanup in ctx.cleanups),
        session.close_reporting(lambda: observer.llm_metrics(stopped)),
    )

    # The last flush comes after the session's close and the cleanup, and
    # sends the event the close reported.
    last = len(happened) - 1 - happened[::-1].index("flushed")
    ended = next(i for i, step in enumerate(happened) if step[1:2] == ("/v1/agent/session/end",))
    assert happened.index("event") < happened.index("session closed") < last
    assert ended < last


class LeavableSession(Session):
    """A session a person can leave: what the grace does to it changes nothing here."""

    def interrupt(self) -> None:
        return None

    def clear_user_turn(self) -> None:
        return None

    def shutdown(self) -> None:
        self.happened.append("session shut down")


async def started_with_someone(happened: list[Any], monkeypatch: pytest.MonkeyPatch) -> Job:
    monkeypatch.setattr(worker, "AgentSession", lambda **options: LeavableSession(happened))
    ctx = Job(happened)
    entrypoint = asyncio.create_task(worker.entrypoint(ctx))
    await waiting_for_someone(ctx)
    ctx.room.emit("participant_active", PERSON)
    await asyncio.wait_for(entrypoint, timeout=5)
    return ctx


def room_lost(ctx: Job, reason: int) -> None:
    """The tutor's own room goes, as LiveKit says it: with why."""
    heard = ctx.room.handlers.get("disconnected")
    if heard is not None:
        heard(reason)


async def end_reported(ctx: Job, happened: list[Any]) -> str:
    for cleanup in ctx.cleanups:
        await cleanup()
    method, path, body = happened[-1]
    assert (method, path) == ("POST", "/v1/agent/session/end")
    return body["end_reason"]


async def test_ending_from_the_page_is_not_reported_as_a_lost_connection(
    happened, monkeypatch, caplog
):
    # «Terminar»: the page leaves the room, then the server deletes it.
    ctx = await started_with_someone(happened, monkeypatch)
    ctx.room.emit("participant_disconnected", PERSON)
    room_lost(ctx, rtc.DisconnectReason.ROOM_DELETED)

    with caplog.at_level("INFO", logger="aule.agent"):
        assert await end_reported(ctx, happened) == "child_ended"
    # The log says what the reason was read from, and not who was there.
    (line,) = [record for record in caplog.records if record.message == "session ended"]
    assert (line.end_reason, line.person_away, line.grace_ran_out, line.room_lost) == (
        "child_ended",
        True,
        False,
        "ROOM_DELETED",
    )
    assert PERSON.identity not in str(vars(line))


async def test_a_person_who_never_came_back_is_reported_as_a_lost_connection(happened, monkeypatch):
    ctx = await started_with_someone(happened, monkeypatch)
    left = ctx.room.handlers["participant_disconnected"]
    ctx.room.emit("participant_disconnected", PERSON)
    # The grace ran out: the tutor closes the session, and with it the room.
    left.__self__.expired()
    assert "session shut down" in happened
    room_lost(ctx, rtc.DisconnectReason.ROOM_DELETED)

    assert await end_reported(ctx, happened) == "device_offline"


async def test_a_room_livekit_closed_behind_a_person_who_left_is_a_lost_connection(
    happened, monkeypatch
):
    ctx = await started_with_someone(happened, monkeypatch)
    ctx.room.emit("participant_disconnected", PERSON)
    room_lost(ctx, rtc.DisconnectReason.ROOM_CLOSED)

    assert await end_reported(ctx, happened) == "device_offline"


async def test_a_room_deleted_with_the_person_in_it_is_reported_as_before(happened, monkeypatch):
    ctx = await started_with_someone(happened, monkeypatch)
    room_lost(ctx, rtc.DisconnectReason.ROOM_DELETED)

    assert await end_reported(ctx, happened) == "child_ended"


# Regression: #563, keep active voice turns and report lost tutor connections.
@pytest.mark.parametrize(
    ("student_left", "expected_reason"), [(False, "agent_lost"), (True, "device_offline")]
)
async def test_the_platform_receives_the_cause_of_a_tutor_connection_timeout(
    happened, monkeypatch, student_left, expected_reason
):
    ctx = await started_with_someone(happened, monkeypatch)
    if student_left:
        ctx.room.emit("participant_disconnected", PERSON)
    room_lost(ctx, rtc.DisconnectReason.CONNECTION_TIMEOUT)

    assert await end_reported(ctx, happened) == expected_reason


@pytest.mark.parametrize(
    ("dispatched", "surface"),
    [("device", "device"), ("web", "web"), (None, "web"), ("not-a-surface", "web")],
    ids=["device", "web", "none", "unknown"],
)
async def test_where_a_session_runs_is_in_its_start_line_and_every_line_it_closes_with(
    happened, monkeypatch, caplog, dispatched, surface
):
    ctx = Job(happened)
    if dispatched is not None:
        ctx.job.metadata = json.dumps({**json.loads(ctx.job.metadata), "surface": dispatched})
    # The fixture's settings, with early replies on: then every line a session
    # can close with is written.
    worker.Settings.from_env().early_reply = True
    monkeypatch.setattr(worker, "AgentSession", lambda **options: LeavableSession(happened))

    with caplog.at_level("INFO", logger="aule.agent"):
        entrypoint = asyncio.create_task(worker.entrypoint(ctx))
        await waiting_for_someone(ctx)
        ctx.room.emit("participant_active", PERSON)
        await asyncio.wait_for(entrypoint, timeout=5)
        ctx.room.emit("participant_disconnected", PERSON)
        room_lost(ctx, rtc.DisconnectReason.ROOM_DELETED)
        assert await end_reported(ctx, happened) == "child_ended"

    lines = {record.message: record for record in caplog.records if record.name == "aule.agent"}
    for message in (
        "session started",
        "session usage",
        "session timing",
        "session audio link",
        "session early replies",
        "session voice ahead",
        "session ended",
    ):
        assert lines[message].surface == surface, message
    # One of two names, counted like the audience: never what the dispatch said.
    for record in caplog.records:
        assert "not-a-surface" not in str(vars(record))
