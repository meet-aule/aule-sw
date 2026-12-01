"""What the tutor hears of short answers through the hearing it is set up with,
on the path a released talk button takes.

Each clip is one turn of a session with no room: which provider hears is
decided as the worker decides it (``providers.session_hearing``: its own
setting, or the family's hearing a dispatch names), the hearing is built by
``providers.build_stt``, LiveKit's own session reads the audio, the worker's
talk-button handlers start and end the turn (``worker.enable_push_to_talk``),
and the tutor's own ``stt_node`` tells them what it heard. The clip is played
into the microphone at the pace of speech between ``start_turn`` and
``end_turn``, as the page does: the microphone stays attached, a press makes
LiveKit open a new stream to the hearing, and the release commits the turn.
Only the hearing's provider is called: no model, no voice, no gate, no platform.

It prints, for each clip, what the turn was committed with and how long after
``end_turn`` arrived that was (``complete_ms``); when the turn's last final
transcript came, counted from the same moment (``final_ms``, below zero when
it came first); whether the words were a final's, an interim's or none; and
whether they come to what was said, numbers and fractions as the agent reads
them (``answers``), so «Dos.» and «2» are the same and «Doce» is not. For
each voice's session it prints the seconds of hearing the worker would report
for it (``stt_seconds``, as ``usage.Usage`` counts them for that provider)
next to the audio the provider's plugin said it was sent.

The clips are a JSON file, gzipped or not, as the hearing benchmark keeps
them: ``{"clips": {"<voice>|<words>": "<base64 of 16 kHz mono s16le>"}}``,
each with the silences of the talk button already in it. SYNTHETIC AUDIO
ONLY: what is heard is printed, so a recording of a person must never be
given to it.

Without ``--live`` it prints what would be run and calls nothing. With
``--live`` it sends the clips to the hearing's provider, which costs a little
(a few minutes of audio) and opens a connection per clip: run it by hand,
never in CI. The provider's key is read from the environment by its plugin
(ASSEMBLYAI_API_KEY, DEEPGRAM_API_KEY or OPENAI_API_KEY) and is never printed.

    uv run python evals/hearing/check.py clips.json.gz --stt assemblyai
    uv run python evals/hearing/check.py clips.json.gz --stt assemblyai --live
    uv run python evals/hearing/check.py clips.json.gz --stt deepgram --live --only "Sí."

A worker set to one provider and a dispatch that names another, as the
platform sends a family's hearing:

    uv run python evals/hearing/check.py clips.json.gz --live \\
        --stt deepgram --dispatch-hearing assemblyai

One JSON object per line: a manifest, one row per clip, one per voice's
session, a summary. The exit code is 0 when every clip went through to its
commit and the hearing never failed. Nothing is judged: a person reads it.
"""

import argparse
import asyncio
import base64
import gzip
import hashlib
import json
import os
import re
import statistics
import sys
import time
import unicodedata
from collections import deque
from collections.abc import AsyncIterable
from dataclasses import dataclass, replace
from importlib import metadata
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from livekit import rtc
from livekit.agents import AgentSession, ModelSettings, StopResponse, llm, stt, utils, vad
from livekit.agents.voice import io

from aule_agent import answers, providers, worker
from aule_agent.config import LANGUAGES, STT_KEYS, Settings
from aule_agent.safety import Gates
from aule_agent.timing import LOW_CONFIDENCE, Timing
from aule_agent.tutor import Tutor
from aule_agent.usage import Usage

RATE = 16_000
FRAME_SECONDS = 0.02
# How long a committed turn may take to reach the tutor after its commit.
TURN_SECONDS = 5.0
# The lines under which a final transcript's confidence is counted.
LINES = (LOW_CONFIDENCE, 0.8, 0.9)
# The article that makes a fraction of the name of its parts, for ``answers``.
ONE = {"es": "un", "en": "a"}


def emit(value: dict[str, Any]) -> None:
    print(json.dumps(value, ensure_ascii=False), flush=True)


def meaning(text: str, language: str) -> str:
    """What the words come to: digits for a number, n/d for a fraction and
    the bare words for the rest, without case, accents or marks. A word the
    hearing wrote twice counts once."""
    plain = "".join(
        char
        for char in unicodedata.normalize("NFD", text.lower())
        if unicodedata.category(char) != "Mn"
    )
    out: list[str] = []
    for token in re.findall(r"\d+\s*/\s*\d+|\d+|[^\W\d_]+", plain):
        if token[0].isdigit():
            out.append("".join(token.split()))
            continue
        part = answers.brief_fraction(f"{ONE[language]} {token}", language)
        number = answers.spoken_integer(token, language)
        if part is not None and out and out[-1].isdigit():
            out[-1] = f"{out[-1]}/{part.denominator}"
        elif number is not None:
            out.append(str(number))
        else:
            out.append(token)
    half = len(out) // 2
    if out and len(out) % 2 == 0 and out[:half] == out[half:]:
        out = out[:half]
    return " ".join(out)


class Microphone(io.AudioInput):
    """What the session reads from the room: the clip being said, and silence
    the rest of the time, at the pace of real time."""

    def __init__(self) -> None:
        super().__init__(label="clips")
        self._frames: deque[bytes] = deque()
        self._next = time.monotonic()
        self._said = asyncio.Event()
        self._said.set()

    def say(self, samples: bytes) -> None:
        size = int(RATE * FRAME_SECONDS) * 2
        for at in range(0, len(samples), size):
            self._frames.append(samples[at : at + size].ljust(size, b"\0"))
        if self._frames:
            self._said.clear()

    async def said(self) -> None:
        """Until the last frame of what was said has been read."""
        await self._said.wait()

    async def __anext__(self) -> rtc.AudioFrame:
        self._next += FRAME_SECONDS
        await asyncio.sleep(max(0.0, self._next - time.monotonic()))
        samples = int(RATE * FRAME_SECONDS)
        if not self._frames:
            return rtc.AudioFrame(bytes(samples * 2), RATE, 1, samples)
        frame = self._frames.popleft()
        if not self._frames:
            self._said.set()
        return rtc.AudioFrame(frame, RATE, 1, samples)


class Stopwatch(Timing):
    """The session's own timing, which also says whether the last commit took words."""

    took_words = False

    def committed(self) -> None:
        super().committed()
        self.took_words = True

    def nothing_heard(self) -> None:
        super().nothing_heard()
        self.took_words = False


@dataclass(frozen=True)
class Final:
    at: float
    text: str
    confidence: float


class Listener(Tutor):
    """The tutor as far as its hearing goes: its own ``stt_node``, with what
    that tells the talk button and the timing. It greets nobody and has no
    model: a turn's words are kept, not answered."""

    def __init__(self, language: str, timing: Timing) -> None:
        super().__init__(language=language, gates=Gates(), timing=timing)
        self.finals: list[Final] = []
        self.turns: asyncio.Queue[str] = asyncio.Queue()

    async def on_enter(self) -> None:
        return None

    async def on_user_turn_completed(
        self, turn_ctx: llm.ChatContext, new_message: llm.ChatMessage
    ) -> None:
        self.turns.put_nowait(new_message.text_content or "")
        raise StopResponse()

    async def stt_node(
        self, audio: AsyncIterable[rtc.AudioFrame], model_settings: ModelSettings
    ) -> AsyncIterable[stt.SpeechEvent]:
        async for event in super().stt_node(audio, model_settings):
            if event.type == stt.SpeechEventType.FINAL_TRANSCRIPT and event.alternatives:
                heard = event.alternatives[0]
                if heard.text.strip():
                    self.finals.append(Final(time.monotonic(), heard.text, heard.confidence))
            yield event


class Page:
    """Stands in for the room: it keeps the handlers the talk button calls."""

    def __init__(self) -> None:
        self.rpcs: dict[str, Any] = {}
        self.local_participant = self

    def register_rpc_method(self, name: str, handler: Any) -> None:
        self.rpcs[name] = handler

    async def set_attributes(self, attributes: dict[str, str]) -> None:
        return None


async def hear(
    hearing: stt.STT,
    detector: vad.VAD | None,
    language: str,
    voice: str,
    clips: list[tuple[str, bytes]],
    *,
    pause: float,
) -> list[dict[str, Any]]:
    """One session: each clip is a turn of the talk button. A row per clip."""
    timing = Stopwatch()
    listener = Listener(language, timing)
    session = AgentSession(
        stt=hearing,
        vad=detector,
        turn_handling=worker.PUSH_TO_TALK_TURNS,
        stt_context_options=worker.HEARING_CONTEXT,
    )
    microphone = Microphone()
    session.input.audio = microphone
    page = Page()
    rows: list[dict[str, Any]] = []
    # A hearing that cannot be reached hears nothing, like one that heard
    # nothing: LiveKit's errors tell them apart. Counted, their type only.
    failures: list[str] = []
    session.on(
        "error",
        lambda event: failures.append(type(getattr(event.error, "error", event.error)).__name__),
    )
    await session.start(listener, record=False)
    try:
        await worker.enable_push_to_talk(
            SimpleNamespace(room=page),
            session,
            timing,
            listener,
            manual_flush=hearing.capabilities.manual_flush,
        )
        for said, samples in clips:
            listener.finals.clear()
            # A turn that came too late for its own row is not the next one's.
            while not listener.turns.empty():
                listener.turns.get_nowait()
            row: dict[str, Any] = {"kind": "clip", "voice": voice, "said": said}
            try:
                await page.rpcs["start_turn"](None)
                microphone.say(samples)
                await microphone.said()
                released = time.monotonic()
                await page.rpcs["end_turn"](None)
                complete = time.monotonic()
                heard = (
                    await asyncio.wait_for(listener.turns.get(), TURN_SECONDS)
                    if timing.took_words
                    else ""
                )
            except Exception as error:
                # The type only: a provider's error may carry what it was sent.
                row["error"] = type(error).__name__
                rows.append(row)
                emit(row)
                continue
            finals = [final for final in listener.finals if final.at <= complete]
            written = " ".join(word for final in finals for word in final.text.split())
            row |= {
                "heard": heard,
                "right": meaning(heard, language) == meaning(said, language),
                "complete_ms": round((complete - released) * 1000),
                "final_ms": round((finals[-1].at - released) * 1000) if finals else None,
                "from": "nothing"
                if not heard.strip()
                else "final"
                if " ".join(heard.split()) == written
                else "interim",
                "confidence": round(min(final.confidence for final in finals), 3)
                if finals
                else None,
            }
            rows.append(row)
            emit(row)
            await asyncio.sleep(pause)
    finally:
        await session.aclose()
    late = timing.summary().get("stt_finals_after_commit", 0)
    return [
        *rows,
        {"kind": "session", "voice": voice, "finals_after_commit": late, "failures": failures},
    ]


def _p90(values: list[int]) -> int:
    ordered = sorted(values)
    return ordered[max(0, int(len(ordered) * 0.9 + 0.5) - 1)]


def summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    clips = [row for row in rows if row["kind"] == "clip"]
    sessions = [row for row in rows if row["kind"] == "session"]
    counted = [row for row in sessions if "stt_seconds" in row]
    heard = [row for row in clips if "error" not in row]
    waits = [row["complete_ms"] for row in heard]
    sure = [row for row in heard if row["confidence"] is not None and row["from"] == "final"]
    out: dict[str, Any] = {
        "kind": "summary",
        "clips": len(clips),
        "errors": len(clips) - len(heard),
        "right": sum(row["right"] for row in heard),
        "from_final": sum(row["from"] == "final" for row in heard),
        "from_interim": sum(row["from"] == "interim" for row in heard),
        "nothing": sum(row["from"] == "nothing" for row in heard),
        "finals_after_commit": sum(row["finals_after_commit"] for row in sessions),
        "hearing_failures": sum(len(row["failures"]) for row in sessions),
        # What the worker would report as heard, and what the plugin said it was sent.
        "stt_seconds": round(sum(row["stt_seconds"] for row in counted), 1),
        "audio_reported_seconds": round(sum(row["audio_reported_seconds"] for row in counted), 1),
    }
    if waits:
        out |= {
            "complete_ms_p50": round(statistics.median(waits)),
            "complete_ms_p90": _p90(waits),
            "complete_ms_max": max(waits),
        }
    # Of the turns committed from a final: how many were under each line,
    # among those heard wrong and among those heard right.
    out["confidence_under"] = {
        str(line): {
            "wrong": f"{sum(not r['right'] and r['confidence'] < line for r in sure)}"
            f"/{sum(not r['right'] for r in sure)}",
            "right": f"{sum(r['right'] and r['confidence'] < line for r in sure)}"
            f"/{sum(r['right'] for r in sure)}",
        }
        for line in LINES
    }
    return out


def load(path: Path, only: list[str], limit: int | None) -> dict[str, list[tuple[str, bytes]]]:
    """The clips by voice, in the file's order."""
    raw = path.read_bytes()
    data = json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
    by_voice: dict[str, list[tuple[str, bytes]]] = {}
    taken = 0
    for key, samples in data["clips"].items():
        voice, _, said = key.partition("|")
        if only and not any(word in key for word in only):
            continue
        if limit is not None and taken >= limit:
            break
        by_voice.setdefault(voice, []).append((said, base64.b64decode(samples)))
        taken += 1
    return by_voice


async def run(args: argparse.Namespace) -> int:
    clips = load(args.clips, args.only, args.limit)
    count = sum(len(turns) for turns in clips.values())
    settings = Settings(
        agent_name="hearing-check",
        stt=args.stt,
        tts="openai",
        tts_voice=None,
        llm_model="none",
        language=args.language,
        session_max_minutes=15,
        push_to_talk=True,
    )
    # As the worker does with a session's dispatch (``worker.entrypoint``).
    dispatch = {} if args.dispatch_hearing is None else {"hearing": args.dispatch_hearing}
    heard_by = providers.session_hearing(json.dumps(dispatch), settings)
    if heard_by != settings.stt:
        settings = replace(settings, stt=heard_by)
    emit(
        {
            "kind": "manifest",
            "hearing": settings.stt,
            "worker": args.stt,
            "dispatch": dispatch,
            "language": args.language,
            "key_terms": len(providers.key_terms(args.language))
            if settings.stt in ("assemblyai", "openai")
            else 0,
            "clips": count,
            "voices": len(clips),
            "seconds_of_audio": round(
                sum(len(samples) for turns in clips.values() for _, samples in turns) / 2 / RATE
            ),
            "clips_sha256": hashlib.sha256(args.clips.read_bytes()).hexdigest(),
            "livekit_agents": metadata.version("livekit-agents"),
            "live": args.live,
        }
    )
    if not args.live:
        return 0
    if not os.environ.get(STT_KEYS[settings.stt]):
        print(f"{STT_KEYS[settings.stt]} is not set", file=sys.stderr)
        return 2
    # The voice detector the worker loads, with the worker's settings.
    from livekit.plugins import silero

    detector = silero.VAD.load(
        min_speech_duration=worker.SPEECH_MIN_SECONDS,
        activation_threshold=worker.SPEECH_LIKELIHOOD,
    )
    gate = asyncio.Semaphore(args.at_once)

    async def one(voice: str, turns: list[tuple[str, bytes]]) -> list[dict[str, Any]]:
        async with gate:
            # Counted as the worker counts a session's hearing.
            usage = Usage(stt=settings.stt)
            hearing = providers.build_stt(settings, args.language)
            hearing.on("metrics_collected", usage.heard)
            rows = await hear(hearing, detector, args.language, voice, turns, pause=args.pause)
            rows[-1] |= {
                "stt_seconds": usage.summary()["stt_seconds"],
                "audio_reported_seconds": round(usage.stt_seconds, 1),
            }
            emit(rows[-1])
            return rows

    # Outside a worker the plugins have no HTTP session of their own.
    async with utils.http_context.open():
        sessions = await asyncio.gather(*(one(voice, turns) for voice, turns in clips.items()))
    result = summary([row for rows in sessions for row in rows])
    emit(result)
    return 0 if result["errors"] == 0 and result["hearing_failures"] == 0 else 1


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n\n")[0])
    parser.add_argument("clips", type=Path, help="the clips, a JSON file, gzipped or not")
    parser.add_argument(
        "--stt",
        choices=sorted(STT_KEYS),
        default=os.environ.get("AULE_STT", "").strip().lower() or None,
        help="the worker's own hearing; AULE_STT when not given",
    )
    parser.add_argument(
        "--dispatch-hearing",
        metavar="NAME",
        help="what the session's dispatch names as the family's hearing; none when not given",
    )
    parser.add_argument("--language", choices=LANGUAGES, default="es")
    parser.add_argument("--only", action="append", default=[], help="clips whose key has this text")
    parser.add_argument("--limit", type=int, help="at most this many clips")
    parser.add_argument("--pause", type=float, default=0.4, help="seconds between two turns")
    parser.add_argument("--at-once", type=int, default=2, help="voices heard at the same time")
    parser.add_argument("--live", action="store_true", help="call the hearing's provider")
    args = parser.parse_args()
    if args.stt not in STT_KEYS:
        parser.error("--stt or AULE_STT must name the hearing")
    sys.exit(asyncio.run(run(args)))


if __name__ == "__main__":
    main()
