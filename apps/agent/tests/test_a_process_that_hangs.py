"""A job process that hangs writes where it was before LiveKit kills it."""

import faulthandler
import os
import signal
from types import SimpleNamespace

import pytest

from aule_agent import worker


@pytest.fixture
def handled(monkeypatch):
    """The signals a handler set before ours got, as LiveKit's own would be."""
    monkeypatch.setattr(worker.silero.VAD, "load", lambda **options: "vad")
    # Another test may have warmed a process up in this one.
    faulthandler.unregister(signal.SIGUSR1)
    got = []
    before = signal.signal(signal.SIGUSR1, lambda number, frame: got.append(number))
    yield got
    faulthandler.unregister(signal.SIGUSR1)
    signal.signal(signal.SIGUSR1, before)


def waits_for_ever(said):
    os.kill(os.getpid(), signal.SIGUSR1)
    return said


# Regression: #1033. A process hung for a minute and was killed with nothing written.
def test_it_writes_where_it_was_and_nothing_that_was_said(handled, capfd):
    worker.prewarm(SimpleNamespace(userdata={}))
    waits_for_ever("zanahoria azul")

    written = capfd.readouterr().err
    assert "most recent call first" in written and "in waits_for_ever" in written
    assert "zanahoria" not in written
    # The handler that was there still gets its signal.
    assert handled == [signal.SIGUSR1]


def test_it_goes_to_the_first_error_output_though_the_jobs_is_moved(handled, capfd):
    worker.prewarm(SimpleNamespace(userdata={}))
    first, moved = os.dup(2), os.open(os.devnull, os.O_WRONLY)
    try:
        os.dup2(moved, 2)
        waits_for_ever("")
    finally:
        os.dup2(first, 2)
        os.close(first)
        os.close(moved)

    assert "in waits_for_ever" in capfd.readouterr().err


def test_without_that_signal_the_process_warms_up_as_before(handled, monkeypatch):
    number = signal.SIGUSR1
    with monkeypatch.context() as patched:
        patched.delattr(signal, "SIGUSR1")
        proc = SimpleNamespace(userdata={})
        worker.prewarm(proc)

    assert proc.userdata["vad"] == "vad"
    assert not faulthandler.unregister(number)
