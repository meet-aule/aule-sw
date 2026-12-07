"""Keeps what a child says out of the log lines LiveKit writes.

LiveKit puts the user's words in fields of its log records named
``lk.pii.*``: the interim transcript when a final one is late, the words of a
turn it skips, a tool's arguments. Its formatters write every field of a
record, so those words would reach the log. The filter takes the fields off
each record before any handler formats it.
"""

import logging


class WithoutPersonalFields(logging.Filter):
    """Drops every field of a record with ``pii`` as a part of its dotted name."""

    def filter(self, record: logging.LogRecord) -> bool:
        for name in [name for name in vars(record) if "pii" in name.split(".")]:
            delattr(record, name)
        return True


_FILTER = WithoutPersonalFields()


def keep_personal_fields_out() -> None:
    """Puts the filter on every handler of the root logger, once each.

    Called once LiveKit has set up a process's logging: in the worker process
    when it starts, and in each job process before and as a session starts.
    """
    for handler in logging.getLogger().handlers:
        if _FILTER not in handler.filters:
            handler.addFilter(_FILTER)


# AssemblyAI's plugin warns every 15 s that its connection got no messages,
# and that no audio was sent to it. With the talk button that is the hearing
# at rest: the page closes the microphone while the button is up, so no audio
# goes and nothing comes back, and the warnings filled the log between turns
# (2026-12-07). A press starts a new stream (LiveKit resets the hearing when
# the turn is cleared, livekit-agents 1.9.0), so a warning while the button is
# held counts that hold's own silence: a stall, and it stays.
HEARING_LOGGER = "livekit.plugins.assemblyai"
_IDLE_WARNINGS = ("AssemblyAI no messages received", "AssemblyAI no audio frames sent")


class QuietWhileUp(logging.Filter):
    """Drops the hearing's idle warnings while no talk button is held.

    ``held(owner, True)`` as a press starts and ``held(owner, False)`` as it
    ends; ``owner`` is the session's own, so sessions sharing a process do not
    release each other's hold. Every other record of the logger passes.
    """

    def __init__(self) -> None:
        super().__init__()
        self._holding: set[int] = set()

    def held(self, owner: object, holding: bool) -> None:
        if holding:
            self._holding.add(id(owner))
        else:
            self._holding.discard(id(owner))

    def filter(self, record: logging.LogRecord) -> bool:
        if self._holding:
            return True
        return not (isinstance(record.msg, str) and record.msg.startswith(_IDLE_WARNINGS))


QUIET_WHILE_UP = QuietWhileUp()


def quiet_idle_hearing() -> QuietWhileUp:
    """Puts ``QUIET_WHILE_UP`` on the hearing's logger, once, and returns it."""
    hearing = logging.getLogger(HEARING_LOGGER)
    if QUIET_WHILE_UP not in hearing.filters:
        hearing.addFilter(QUIET_WHILE_UP)
    return QUIET_WHILE_UP
