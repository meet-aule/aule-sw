"""What a session ends with, as the platform keeps it
(apps/platform/src/metrics.rs ``kept``): at most 64 numbers, each finite and
under a name of at most 40 characters of a-z, 0-9 and _, and two texts: the
provider that heard the session, under ``stt`` and named as the shared
contract names it, and the family of the browser it ran in, under
``client_browser`` (``link.CLIENT_BROWSERS``). Past 64 the platform drops
numbers silently, in its own order, and any other text always."""

import contextvars
import json
import math
import re
from types import SimpleNamespace

from aule_agent.config import STT_KEYS
from aule_agent.events import contracts_dir
from aule_agent.link import CLIENT_BROWSERS, ClientLink
from aule_agent.providers import EARLY, Early
from aule_agent.timing import STAGES, Timing
from aule_agent.usage import Usage

MAX_METRICS = 64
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
    assert set(text) <= {"stt", "client_browser"}, text
    assert text.get("stt") in (None, *PROVIDERS), text
    assert text.get("client_browser") in (None, *CLIENT_BROWSERS), text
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


# What the page reports of the family's audio link (apps/playground/public/link-stats.js).
FAMILYS_LINK = {
    "client_mic_loss_share": 0.031,
    "client_mic_jitter_ms_max": 48,
    "client_rtt_ms_max": 420,
    "client_voice_loss_share": 0.0712,
    "client_voice_concealed_share": 0.09,
    "client_voice_jitter_ms_max": 85,
    "client_voice_buffer_ms": 120,
    "client_browser": "safari",
}


# Regression: #492, with an audio link's numbers a session has more than the 40 the platform
# kept, and it dropped the last names in its own order without a word.
def test_with_the_familys_link_every_number_still_fits():
    usage = Usage()
    context = contextvars.copy_context()
    context.run(EARLY.set, Early())
    context.run(usage.add, SimpleNamespace(prompt_tokens=9000, completion_tokens=30))
    link = ClientLink()
    assert link.take(json.dumps(FAMILYS_LINK)) == "ok"

    # As the worker puts a session's measures together (worker.entrypoint, cleanup).
    metrics = {**usage.summary(), **every_stage_timed(), **link.summary(), **MEASURES}
    assert set(FAMILYS_LINK) <= set(metrics) and "early_calls_dropped" in metrics
    assert len(metrics) > 40
    fits_the_platform(metrics)


def test_every_provider_the_worker_can_be_set_to_is_one_the_platform_keeps_the_name_of():
    assert sorted(PROVIDERS) == sorted(STT_KEYS)
    for provider in STT_KEYS:
        metrics = {**Usage(stt=provider).summary(), **every_stage_timed(), **MEASURES}
        assert metrics["stt"] == provider
        fits_the_platform(metrics)
