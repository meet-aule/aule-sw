"""A deploy ends no session: stopped, the worker drains for longer than any session
runs, and Docker waits for that before it kills either of the tutor's slots."""

import re
from pathlib import Path

from aule_agent import worker
from aule_agent.config import MAX_SESSION_MINUTES

COMPOSE = Path(__file__).resolve().parents[3] / "compose.yaml"


def seconds(duration: str) -> int:
    """A Compose duration such as 2h16m, in seconds."""
    parts = re.fullmatch(r"(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?", duration)
    assert parts and duration, duration
    hours, minutes, secs = (int(part or 0) for part in parts.groups())
    return hours * 3600 + minutes * 60 + secs


# Regression: #630, Docker killed the tutor 10 s after a deploy stopped it, ending every
# session in progress; LiveKit's own drain stopped at an hour, short of the longest.
def test_the_worker_drains_for_longer_than_any_session_runs() -> None:
    assert worker.DRAIN_SECONDS > MAX_SESSION_MINUTES * 60
    assert worker.server._drain_timeout == worker.DRAIN_SECONDS


def test_docker_waits_for_the_drain_before_it_kills_the_tutor() -> None:
    text = COMPOSE.read_text()
    # One definition for both slots, and none of their own.
    tutor = text[text.index("\nx-agent: &agent\n") : text.index("\nservices:\n")]
    graces = re.findall(r"\n  stop_grace_period: (\S+)\n", tutor)
    assert len(graces) == 1
    assert text.count("stop_grace_period:") == 1
    assert "\n  agent:\n    <<: *agent\n" in text
    assert "\n  agent-b:\n    <<: *agent\n" in text
    # The worker then closes its processes and its connection: a minute for that.
    assert seconds(graces[0]) >= worker.DRAIN_SECONDS + 60
