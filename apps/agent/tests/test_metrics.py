"""What a session ends with, as the platform keeps it
(apps/platform/src/metrics.rs ``kept``): at most 40 numbers, each finite and
under a name of at most 40 characters of a-z, 0-9 and _, and one text, the
provider that heard the session, under ``stt`` and named as the shared
contract names it. Past 40 the platform drops numbers silently, in its own
order, and any other text always."""

import contextvars
import json
import math
import re
from types import SimpleNamespace

from aule_agent.config import STT_KEYS
from aule_agent.events import contracts_dir
from aule_agent.providers import EARLY, Early
from aule_agent.timing import STAGES, Timing
from aule_agent.usage import Usage

MAX_METRICS = 40
NAME = re.compile(r"[a-z0-9_]{1,40}")
PROVIDERS = json.loads((contracts_dir() / "speech" / "hearings.json").read_text())["providers"]
# The worker's own measures of a session (worker.entrypoint, cleanup).
MEASURES = {
    "minutes": 12.5,
    "breaks_taken": 1,
    "closed_for_inactivity": 0,
    "closed_after_goodbye": 0,
}


def every_stage_timed() -> dict[str, float]:
    timing = Timing()
    timing.user_state("listening", "speaking")
    timing.user_state("speaking", "listening")
    timing.heard(0.9)
    timing.pressed()
    timing.final_heard()
    timing.released()
    timing.committed()
    for stage in STAGES:
        timing.took(stage, 0.5, timing.turn)
    timing.agent_state("speaking")
    return timing.summary()


def fits_the_platform(metrics: dict[str, float | str]) -> None:
    text = {name: value for name, value in metrics.items() if isinstance(value, str)}
    assert set(text) <= {"stt"} and set(text.values()) <= set(PROVIDERS), text
    numbers = {name: value for name, value in metrics.items() if name not in text}
    assert len(numbers) <= MAX_METRICS, len(numbers)
    for name, value in numbers.items():
        assert NAME.fullmatch(name), name
        assert isinstance(value, int | float) and not isinstance(value, bool), name
        assert math.isfinite(value), name


def test_a_session_with_every_stage_timed_fits_what_the_platform_keeps():
    timing = every_stage_timed()
    assert {f"{stage}_ms_p90" for stage in STAGES} <= set(timing)

    fits_the_platform({**Usage().summary(), **timing, **MEASURES})


def test_with_early_replies_every_number_still_fits():
    usage = Usage()
    early = Early()
    context = contextvars.copy_context()
    context.run(EARLY.set, early)
    context.run(usage.add, SimpleNamespace(prompt_tokens=9000, completion_tokens=30))

    metrics = {**usage.summary(), **every_stage_timed(), **MEASURES}
    assert "early_calls_dropped" in metrics
    fits_the_platform(metrics)


def test_every_provider_the_worker_can_be_set_to_is_one_the_platform_keeps_the_name_of():
    assert sorted(PROVIDERS) == sorted(STT_KEYS)
    for provider in STT_KEYS:
        metrics = {**Usage(stt=provider).summary(), **every_stage_timed(), **MEASURES}
        assert metrics["stt"] == provider
        fits_the_platform(metrics)
