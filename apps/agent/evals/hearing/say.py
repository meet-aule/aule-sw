"""Says short answers with the tutor's voice and keeps them as clips for
``check.py``, to see what the hearing writes for what a student may say.

What to say is a JSON file: ``{"voices": ["aai-constanza", ...], "phrases":
["mil doscientos cincuenta", ...]}``. Each phrase is said by each voice, as the
worker builds the tutor's voice (``providers.build_tts``). Write a phrase in
words, the way it should be said: the voice reads digits its own way.
``numbers.es.json`` and ``numbers.en.json`` are the number answers behind the
cases of ``contracts/math-answers`` whose id starts with ``hearing-``.

The clips are written as ``check.py`` reads them: ``{"clips": {"<voice>|<words>":
"<base64 of 16 kHz mono s16le>"}}``, gzipped, each with a little silence around
it, as a talk button pressed before speaking and released after. SYNTHETIC
AUDIO ONLY: a provider's library voices, never a recording of a person.

Without ``--live`` it prints what would be said and calls nothing. With
``--live`` it calls the voice's provider once per clip, which costs a little:
run it by hand, never in CI. The provider's key is read from the environment
by its plugin (ASSEMBLYAI_API_KEY for the default) and is never printed.

    uv run python evals/hearing/say.py evals/hearing/numbers.es.json clips.json.gz
    uv run python evals/hearing/say.py evals/hearing/numbers.es.json clips.json.gz --live
    uv run python evals/hearing/check.py clips.json.gz --stt assemblyai --live

One JSON object is printed at the end: how many clips, and their seconds.
"""

import argparse
import asyncio
import base64
import gzip
import json
import os
import sys
from pathlib import Path
from typing import Any

from livekit import rtc
from livekit.agents import tts, utils

from aule_agent import providers
from aule_agent.config import LANGUAGES, TTS_KEYS, Settings

RATE = 16_000
# Silence before and after what is said, in seconds.
LEAD, TAIL = 0.25, 0.40
TRIES = 3


def emit(value: dict[str, Any]) -> None:
    print(json.dumps(value, ensure_ascii=False), flush=True)


def load(path: Path) -> tuple[list[str], list[str]]:
    """The voices and the phrases of a file. Exits when it holds neither."""
    spec = json.loads(path.read_text(encoding="utf-8"))
    voices, phrases = spec.get("voices"), spec.get("phrases")
    for name, listed in (("voices", voices), ("phrases", phrases)):
        if not isinstance(listed, list) or not listed:
            sys.exit(f"{path}: {name} must be a list with something in it")
        if not all(isinstance(item, str) and item.strip() for item in listed):
            sys.exit(f"{path}: every one of {name} must be text")
    return voices, phrases


def with_silence(samples: bytes) -> bytes:
    """What was said between the press and the release of a talk button."""
    return bytes(int(RATE * LEAD) * 2) + samples + bytes(int(RATE * TAIL) * 2)


def at_hearing_rate(frame: rtc.AudioFrame) -> bytes:
    """One channel of 16 kHz s16le, which is what the hearing is sent."""
    if frame.num_channels != 1:
        sys.exit("the voice must have one channel")
    if frame.sample_rate == RATE:
        return frame.data.tobytes()
    resampler = rtc.AudioResampler(frame.sample_rate, RATE, num_channels=1)
    pieces = [*resampler.push(frame), *resampler.flush()]
    return b"".join(piece.data.tobytes() for piece in pieces)


async def say(voice: tts.TTS, phrase: str) -> bytes | None:
    """The phrase in the voice, or None when the provider would not say it."""
    for _ in range(TRIES):
        try:
            frame = await voice.synthesize(phrase).collect()
        except Exception as error:
            # The type only: a provider's error may carry what it was sent.
            print("retry", type(error).__name__, file=sys.stderr, flush=True)
            await asyncio.sleep(2)
            continue
        return with_silence(at_hearing_rate(frame))
    return None


async def run(args: argparse.Namespace) -> int:
    voices, phrases = load(args.phrases)
    emit(
        {
            "kind": "manifest",
            "voice_provider": args.tts,
            "language": args.language,
            "voices": voices,
            "phrases": len(phrases),
            "clips": len(voices) * len(phrases),
            "live": args.live,
        }
    )
    if not args.live:
        return 0
    if not os.environ.get(TTS_KEYS[args.tts]):
        print(f"{TTS_KEYS[args.tts]} is not set", file=sys.stderr)
        return 2
    clips: dict[str, str] = {}
    unsaid = 0
    # Outside a worker the plugins have no HTTP session of their own.
    async with utils.http_context.open():
        for name in voices:
            settings = Settings(
                agent_name="hearing-say",
                stt="assemblyai",
                tts=args.tts,
                tts_voice=name,
                llm_model="none",
                language=args.language,
                session_max_minutes=15,
                push_to_talk=True,
            )
            voice = providers.build_tts(settings, args.language)
            for phrase in phrases:
                samples = await say(voice, phrase)
                if samples is None:
                    unsaid += 1
                    continue
                clips[f"{name}|{phrase}"] = base64.b64encode(samples).decode()
            await voice.aclose()
    with gzip.open(args.clips, "wt", encoding="utf-8") as file:
        json.dump({"clips": clips}, file, ensure_ascii=False)
    seconds = sum(len(base64.b64decode(clip)) for clip in clips.values()) / 2 / RATE
    emit({"kind": "summary", "clips": len(clips), "unsaid": unsaid, "seconds": round(seconds)})
    return 0 if unsaid == 0 else 1


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n\n")[0])
    parser.add_argument("phrases", type=Path, help="what to say and in which voices, a JSON file")
    parser.add_argument("clips", type=Path, help="where to write the clips, gzipped JSON")
    parser.add_argument(
        "--tts",
        choices=sorted(TTS_KEYS),
        default=os.environ.get("AULE_TTS", "").strip().lower() or "assemblyai",
        help="the voice's provider; AULE_TTS when not given, or assemblyai",
    )
    parser.add_argument("--language", choices=LANGUAGES, default="es")
    parser.add_argument("--live", action="store_true", help="call the voice's provider")
    args = parser.parse_args()
    if args.tts not in TTS_KEYS:
        parser.error("--tts or AULE_TTS must name a voice provider")
    sys.exit(asyncio.run(run(args)))


if __name__ == "__main__":
    main()
