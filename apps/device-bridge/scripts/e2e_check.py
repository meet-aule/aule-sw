"""End-to-end check: a fake device talks to the real tutor through the bridge.

Run on the server, inside the bridge's image, with the bridge running on the
same machine (README.md, "End-to-end check"). It opens a session the way the
team's probes do (an operator session on the test child, through the
platform's API with AULE_ADMIN_TOKEN), or, with --serial and --key-file, the
way a linked device does (a signed POST /ota/session). Then, as the device:

1. connects to the bridge with the session's room token and exchanges hellos;
2. waits for the tutor's greeting (tts start, audio, tts stop);
3. holds the button, says the recorded line in real time and lets go;
4. waits for the tutor's answer and measures the time from letting go to
   its first audio;
5. leaves, and ends the session;
6. connects again with the same token, as a device does on its next press,
   and expects the bridge to refuse it with a 410: the session is over.

It prints one JSON report and exits 0 only when every step passed. It prints
no token; it prints what was heard and said only with --show-words (the test
child is synthetic, but the tutor may use its name).
"""

import argparse
import asyncio
import hashlib
import hmac
import json
import os
import sys
import time
from pathlib import Path
from typing import Any
from urllib.request import Request, urlopen

from websockets.exceptions import InvalidStatus

from aule_device_bridge.fake_device import FakeDevice, read_speech

GREETING_SECONDS = 40.0
ANSWER_SECONDS = 60.0
QUIET_SECONDS = 2.5


# What the devices' Worker adds, when the platform and the bridge ask for it:
# the same value is in the server's env file.
EDGE_SECRET = os.environ.get("AULE_DEVICE_EDGE_SECRET", "").strip() or None


def call(url: str, body: dict[str, Any], token: str | None = None) -> tuple[int, dict[str, Any]]:
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if EDGE_SECRET and "/ota/" in url:
        headers["X-Edge-Secret"] = EDGE_SECRET
    request = Request(url, data=json.dumps(body).encode(), headers=headers, method="POST")
    try:
        with urlopen(request, timeout=20) as answer:
            return answer.status, json.loads(answer.read() or b"{}")
    except Exception as error:  # noqa: BLE001 - the status is what the report needs
        status = getattr(error, "code", 0)
        return status, {}


def operator_session(platform: str) -> tuple[str, str]:
    body: dict[str, Any] = {"audience": "operator", "language": "es"}
    if os.environ.get("PLAYGROUND_CHILD_ID"):
        body["child_id"] = os.environ["PLAYGROUND_CHILD_ID"]
    status, started = call(f"{platform}/v1/sessions", body, os.environ["AULE_ADMIN_TOKEN"])
    if status != 201:
        sys.exit(f"e2e: the platform did not open an operator session ({status})")
    return started["session_id"], started["token"]


def device_session(platform: str, serial: str, key_file: Path) -> tuple[str, str]:
    key = bytes.fromhex(key_file.read_text().strip())
    timestamp = int(time.time())
    message = f"session:{serial}:{timestamp}".encode()
    signed = hmac.new(key, message, hashlib.sha256).hexdigest()
    body = {"serial_number": serial, "timestamp": timestamp, "hmac": signed}
    status, started = call(f"{platform}/ota/session", body)
    if status != 201:
        sys.exit(f"e2e: /ota/session refused the device ({status})")
    return started["session_id"], started["token"]


def end_session(platform: str, session_id: str) -> int:
    token = os.environ.get("AULE_ADMIN_TOKEN")
    if not token:
        return 0
    return call(f"{platform}/v1/sessions/{session_id}/end", {}, token)[0]


async def converse(bridge: str, token: str, speech: bytes, report: dict[str, Any]) -> None:
    device = FakeDevice(bridge, token, edge_secret=EDGE_SECRET)
    try:
        hello = await device.open()
        report["hello"] = hello.get("audio_params")
        heard = device.heard
        try:
            await device.wait_for(lambda h: bool(h.of("tts", "stop")), GREETING_SECONDS)
            # The greeting may come in more than one piece: wait for a quiet moment.
            while heard.audio and time.monotonic() - heard.audio[-1][0] < QUIET_SECONDS:
                await asyncio.sleep(0.2)
            report["greeting_audio_seconds"] = round(heard.audio_seconds(), 2)
        except TimeoutError:
            report["greeting_audio_seconds"] = None
        starts = len(heard.of("tts", "start"))
        stops = len(heard.of("tts", "stop"))
        released = await device.talk(speech)
        await device.wait_for(lambda h: len(h.of("tts", "start")) > starts, ANSWER_SECONDS)
        await device.wait_for(lambda h: len(h.of("tts", "stop")) > stops, ANSWER_SECONDS)
        answer = [(at, pcm) for at, pcm in heard.audio if at >= released]
        report["reply_seconds"] = round(answer[0][0] - released, 2) if answer else None
        report["answer_audio_seconds"] = round(sum(len(pcm) for _, pcm in answer) / 2 / 24000, 2)
        report["stt_messages"] = len(heard.of("stt"))
        report["sentences"] = len(heard.of("tts", "sentence_start"))
        report["custom_topics"] = sorted(
            {topic for m in heard.of("custom") for topic in m.get("payload", {})}
        )
        if report["show_words"]:
            report["heard"] = [m["text"] for m in heard.of("stt")]
            report["said"] = [m["text"] for m in heard.of("tts", "sentence_start")]
    finally:
        await device.close()
        report["close_code"] = device.close_code


async def rejoin(bridge: str, token: str) -> int:
    """The status the bridge answers a device that comes back with this token:
    101 if it let it in."""
    device = FakeDevice(bridge, token, edge_secret=EDGE_SECRET)
    try:
        await device.open()
        return 101
    except InvalidStatus as refused:
        return refused.response.status_code
    finally:
        await device.close()


def main() -> None:
    here = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--bridge", default="ws://127.0.0.1:8095/v1/")
    parser.add_argument(
        "--platform", default=os.environ.get("AULE_PLATFORM_URL", "http://127.0.0.1:8091")
    )
    parser.add_argument("--speech", type=Path, default=here / "tests/fixtures/child-line-16k.wav")
    parser.add_argument("--serial", help="a linked test device's serial, to sign in as it")
    parser.add_argument("--key-file", type=Path, help="that device's 32-byte key, in hex")
    parser.add_argument("--show-words", action="store_true")
    args = parser.parse_args()
    platform = args.platform.rstrip("/")

    if args.serial and args.key_file:
        session_id, token = device_session(platform, args.serial, args.key_file)
        via = "device"
    else:
        session_id, token = operator_session(platform)
        via = "operator"
    report: dict[str, Any] = {"via": via, "session_id": session_id, "show_words": args.show_words}
    try:
        asyncio.run(converse(args.bridge, token, read_speech(args.speech), report))
    except Exception as error:  # noqa: BLE001 - any failure is the report's, by kind
        report["error"] = type(error).__name__
    finally:
        report["ended"] = end_session(platform, session_id)
    # The token is still in its lifetime; the session is not.
    report["rejoin_after_end"] = None
    if report["ended"] == 204:
        try:
            report["rejoin_after_end"] = asyncio.run(rejoin(args.bridge, token))
        except Exception as error:  # noqa: BLE001 - reported by kind, as above
            report["rejoin_error"] = type(error).__name__
    report["passed"] = bool(
        "error" not in report
        and report.get("hello", {}).get("sample_rate") == 24000
        and report.get("reply_seconds") is not None
        and report.get("answer_audio_seconds", 0) > 0.5
        and report["rejoin_after_end"] == 410
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    sys.exit(0 if report["passed"] else 1)


if __name__ == "__main__":
    main()
