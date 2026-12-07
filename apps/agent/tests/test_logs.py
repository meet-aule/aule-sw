import logging
from types import SimpleNamespace

import pytest
from livekit.agents.cli.log import ColoredFormatter, JsonFormatter

from aule_agent import worker
from aule_agent.logs import (
    HEARING_LOGGER,
    WithoutPersonalFields,
    keep_personal_fields_out,
    quiet_idle_hearing,
)


class Kept(logging.Handler):
    """A handler as LiveKit sets them up, writing what it formats."""

    def __init__(self, formatter: logging.Formatter) -> None:
        super().__init__()
        self.setFormatter(formatter)
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(self.format(record))


@pytest.fixture
def root():
    """The root logger's handlers as they were, filters included, after the test."""
    logger = logging.getLogger()
    handlers = list(logger.handlers)
    filters = {handler: list(handler.filters) for handler in handlers}
    yield logger
    for handler in list(logger.handlers):
        if handler not in handlers:
            logger.removeHandler(handler)
    for handler, kept in filters.items():
        handler.filters = kept


def logged(formatter: logging.Formatter, **extra: object) -> str:
    handler = Kept(formatter)
    handler.addFilter(WithoutPersonalFields())
    logger = logging.getLogger("livekit.agents.synthetic")
    logger.addHandler(handler)
    try:
        logger.warning("final transcript not received after timeout", extra=extra)
    finally:
        logger.removeHandler(handler)
    (line,) = handler.lines
    return line


@pytest.mark.parametrize(
    "formatter",
    [JsonFormatter(), ColoredFormatter("%(levelname)s %(name)s %(message)s %(extra)s")],
    ids=["production", "development"],
)
def test_livekits_formatters_write_no_field_that_carries_what_a_child_said(formatter):
    line = logged(
        formatter,
        **{
            "lk.pii.interim_transcript": "zanahoria azul",
            "lk.pii.user_input": "siete ocho",
            "lk.pii.arguments": '{"said": "nueve"}',
            "transcript_timeout": 0.8,
        },
    )

    assert "final transcript not received after timeout" in line
    assert "transcript_timeout" in line
    for words in ("zanahoria azul", "siete ocho", "nueve", "lk.pii"):
        assert words not in line


def test_only_fields_with_a_pii_part_are_dropped():
    line = logged(JsonFormatter(), **{"pii_count": 1, "lk.piiz": 2, "api": 3, "lk.pii": 4})

    assert '"pii_count": 1' in line and '"lk.piiz": 2' in line and '"api": 3' in line
    assert '"lk.pii": 4' not in line


def test_the_filter_goes_once_on_every_handler_of_the_root_logger(root):
    first, second = Kept(JsonFormatter()), Kept(JsonFormatter())
    root.addHandler(first)
    root.addHandler(second)

    keep_personal_fields_out()
    keep_personal_fields_out()

    for handler in (first, second):
        assert [type(f) for f in handler.filters].count(WithoutPersonalFields) == 1


def test_a_job_process_filters_its_records_before_they_leave_it(root, monkeypatch):
    # LiveKit's job process sends its records to the worker through a handler
    # on its root logger, added before the process is set up (prewarm).
    to_the_worker = Kept(JsonFormatter())
    root.addHandler(to_the_worker)
    monkeypatch.setattr(worker.silero.VAD, "load", lambda **options: "vad")
    proc = SimpleNamespace(userdata={})

    worker.prewarm(proc)
    logging.getLogger("livekit.agents").warning(
        "skipping reply", extra={"lk.pii.user_input": "zanahoria azul"}
    )

    assert proc.userdata["vad"] == "vad"
    assert to_the_worker.lines and "zanahoria" not in to_the_worker.lines[-1]


async def test_the_worker_process_filters_its_records_once_it_starts(root, monkeypatch):
    written = Kept(JsonFormatter())
    root.addHandler(written)

    async def check_gates() -> None:
        return None

    monkeypatch.setattr(worker, "check_gates", check_gates)

    worker.announce()
    logging.getLogger("livekit.agents").warning(
        "skipping reply", extra={"lk.pii.user_input": "zanahoria azul"}
    )

    assert "zanahoria" not in written.lines[-1]


@pytest.fixture
def hearing_log():
    """What AssemblyAI's plugin logger lets through, with the filter on it."""
    hearing = logging.getLogger(HEARING_LOGGER)
    handler = Kept(logging.Formatter("%(levelname)s %(message)s"))
    hearing.addHandler(handler)
    quiet = quiet_idle_hearing()
    yield hearing, handler, quiet
    hearing.removeHandler(handler)
    hearing.removeFilter(quiet)
    quiet._holding.clear()


def warn_idle(hearing: logging.Logger) -> None:
    # As livekit.plugins.assemblyai.stt.SpeechStream logs them, 1.9.0.
    hearing.warning("AssemblyAI no messages received for %ds session=%s", 15, "abc")
    hearing.warning("AssemblyAI no audio frames sent for %.0fs session=%s", 15.0, "abc")


# Regression: #492, between push-to-talk turns no audio goes to AssemblyAI, and its plugin
# warned every 15 s that nothing came back.
def test_the_hearings_idle_warnings_are_dropped_only_while_the_button_is_up(hearing_log):
    hearing, handler, quiet = hearing_log
    assert quiet_idle_hearing() is quiet
    assert hearing.filters.count(quiet) == 1

    warn_idle(hearing)
    hearing.warning("AssemblyAI WebSocket closed unexpectedly session=%s", "abc")
    assert handler.lines == ["WARNING AssemblyAI WebSocket closed unexpectedly session=abc"]

    # The button held: the same warning is a stall and is logged.
    handler.lines.clear()
    session = object()
    quiet.held(session, True)
    warn_idle(hearing)
    assert len(handler.lines) == 2

    # Another session letting go does not release this one's hold.
    handler.lines.clear()
    quiet.held(object(), False)
    warn_idle(hearing)
    assert len(handler.lines) == 2

    handler.lines.clear()
    quiet.held(session, False)
    warn_idle(hearing)
    assert handler.lines == []


async def test_the_talk_button_holds_and_releases_the_hearings_warnings(hearing_log):
    _, _, quiet = hearing_log
    seen = []

    class Session:
        user_state = "listening"

        def interrupt(self):
            pass

        def clear_user_turn(self):
            seen.append(("clear", bool(quiet._holding)))

        async def commit_user_turn(self, *, transcript_timeout):
            seen.append(("commit", bool(quiet._holding)))
            return "tres"

    class Room:
        def __init__(self):
            self.local_participant = self
            self.rpcs = {}

        def register_rpc_method(self, name, handler):
            self.rpcs[name] = handler

        async def set_attributes(self, attributes):
            pass

    room = Room()
    await worker.enable_push_to_talk(SimpleNamespace(room=room), Session(), None)
    await room.rpcs["start_turn"](None)
    await room.rpcs["end_turn"](None)
    # Held before the press clears the turn, which starts the hearing's new
    # stream, and let go before the commit waits for its last words.
    assert seen == [("clear", True), ("commit", False)]
    await room.rpcs["start_turn"](None)
    assert quiet._holding
    await room.rpcs["cancel_turn"](None)
    assert not quiet._holding
