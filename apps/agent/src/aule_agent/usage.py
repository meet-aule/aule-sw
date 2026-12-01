"""What a session used of each paid service: model tokens, seconds of
hearing, characters spoken. One line in the log when it ends, and the
platform's cost estimate is made from it.

Only counts are kept, and the name of the provider that heard the session,
never text of the session's. ``cached`` is the part of the input that was
read from the prompt cache, which is billed at a fraction of the rest;
``cache_write`` is what was written to it, billed a little above the rest.
"""

import logging
import time
from collections.abc import Callable
from dataclasses import dataclass, field

from .providers import EARLY, Early

logger = logging.getLogger("aule.agent.usage")

# The speech recognition providers that bill the time a session's connection
# to them is open, whatever audio it carries; the others bill the audio they
# are sent, which their plugins report. AssemblyAI's streaming recognition is
# priced by the hour of open session (USD 0.45, read 2026-11-30). What its
# plugin reports is neither that nor the audio sent: it tells the audio of a
# stream only when a final transcript comes, and the talk button replaces the
# stream at each press. OpenAI bills the audio it is sent (USD 0.0045 a minute
# for gpt-transcribe, read 2026-11-30), and it is sent the microphone for as
# long as the session is open, so the two come to the same; its plugin reports
# no audio for a turn the release commits (measured: none in 660 turns).
BILLED_WHILE_OPEN = frozenset({"assemblyai", "openai"})


@dataclass
class Usage:
    calls: int = 0
    input_tokens: int = 0
    cached_tokens: int = 0
    output_tokens: int = 0
    cache_write_tokens: int = 0
    # The audio the speech-to-text plugin says it was sent; text to speech
    # bills the characters.
    stt_seconds: float = 0.0
    tts_chars: int = 0
    # The requests made before the input gates let their turn through
    # (AULE_EARLY_REPLY), with the input each one read. Whether the tutor used
    # a reply is known only after its call is counted.
    early: list[tuple[Early, int]] = field(default_factory=list, repr=False)
    # The provider that hears the session: the worker's setting, or the
    # family's hearing (``providers.session_hearing``). It goes with the
    # numbers, so that two sessions are compared knowing which heard each.
    stt: str = ""
    clock: Callable[[], float] = field(default=time.monotonic, repr=False)
    # For a provider billed while open: the connection opens with the session,
    # a moment after its counters are made, and closes with it.
    _opened_at: float = field(init=False, repr=False)
    _closed_at: float | None = field(default=None, init=False, repr=False)

    def __post_init__(self) -> None:
        self._opened_at = self.clock()

    def add(self, metrics: object) -> None:
        """Counts one model call from the metrics the model plugin emits."""
        self.calls += 1
        call = {
            "input_tokens": _count(metrics, "prompt_tokens"),
            "cached_tokens": _count(metrics, "prompt_cached_tokens"),
            "cache_write_tokens": _count(metrics, "cache_creation_tokens"),
            "output_tokens": _count(metrics, "completion_tokens"),
        }
        self.input_tokens += call["input_tokens"]
        self.cached_tokens += call["cached_tokens"]
        self.cache_write_tokens += call["cache_write_tokens"]
        self.output_tokens += call["output_tokens"]
        ttft = getattr(metrics, "ttft", None)
        if isinstance(ttft, float) and ttft >= 0:
            call["ttft_ms"] = round(ttft * 1000)
        if (early := EARLY.get()) is not None:
            # Paid like any other call, so its tokens are in the totals the
            # platform's cost estimate reads, and told apart, as its reply may
            # be dropped unseen.
            self.early.append((early, call["input_tokens"]))
            call["early"] = 1
        # Counts only, one line per call: whether the prompt cache is read, as
        # the cache's usage fields are the only proof of it.
        logger.info("model call", extra=call)

    def looked(self, usage: object) -> None:
        """Counts one call that read a photo of the homework (``homework``),
        from the usage the Messages API returned. It is billed as the tutor's
        own calls are, so it goes in the same totals, the input with what
        the cache read and wrote, as LiveKit counts it; the platform keeps
        no more numbers than it does now."""
        cached = _count(usage, "cache_read_input_tokens")
        written = _count(usage, "cache_creation_input_tokens")
        call = {
            "input_tokens": _count(usage, "input_tokens") + cached + written,
            "cached_tokens": cached,
            "cache_write_tokens": written,
            "output_tokens": _count(usage, "output_tokens"),
        }
        self.calls += 1
        self.input_tokens += call["input_tokens"]
        self.cached_tokens += call["cached_tokens"]
        self.cache_write_tokens += call["cache_write_tokens"]
        self.output_tokens += call["output_tokens"]
        logger.info("model call", extra={**call, "photo": 1})

    def heard(self, metrics: object) -> None:
        """Counts the audio the speech-to-text plugin says it was sent."""
        seconds = getattr(metrics, "audio_duration", 0.0)
        if isinstance(seconds, (int, float)) and not isinstance(seconds, bool) and seconds > 0:
            self.stt_seconds += float(seconds)

    def spoke(self, metrics: object) -> None:
        """Counts the characters the text-to-speech plugin was given."""
        self.tts_chars += _count(metrics, "characters_count")

    def _billed_seconds(self) -> float:
        """The seconds of hearing the session is billed for."""
        if self.stt not in BILLED_WHILE_OPEN:
            return self.stt_seconds
        # The first summary is made when the session is over: it ends the count.
        if self._closed_at is None:
            self._closed_at = self.clock()
        return self._closed_at - self._opened_at

    def summary(self) -> dict[str, int | float | str]:
        out: dict[str, int | float | str] = {
            "llm_calls": self.calls,
            "input_tokens": self.input_tokens,
            "cached_input_tokens": self.cached_tokens,
            "cache_write_tokens": self.cache_write_tokens,
            "output_tokens": self.output_tokens,
            "stt_seconds": round(self._billed_seconds(), 1),
            "tts_chars": self.tts_chars,
        }
        if self.stt:
            out["stt"] = self.stt
        if self.early:
            # Of the calls above, the early requests whose reply nobody heard.
            dropped = [tokens for early, tokens in self.early if not early.used]
            out["early_calls_dropped"] = len(dropped)
            out["early_input_tokens_dropped"] = sum(dropped)
        return out


def _count(metrics: object, name: str) -> int:
    value = getattr(metrics, name, 0)
    return value if isinstance(value, int) and value > 0 else 0
