"""The firmware's side: xiaozhi's WebSocket protocol, as the Aule firmware
speaks it (aule-fw, branch ``aule``: ``main/protocols/websocket_protocol.cc``,
``protocol.cc`` and ``docs/websocket.md``).

The device opens the socket with ``Authorization: Bearer <token>``,
``Protocol-Version``, ``Device-Id`` and ``Client-Id``, sends a ``hello`` and
waits ten seconds for the server's. After that, binary messages are Opus
frames (framing version 1: one raw frame per message) and text messages are
JSON with a ``type``. Only what the bridge acts on is parsed here; anything
else is ignored, as the firmware ignores what it does not know.
"""

import json
import re
from dataclasses import dataclass
from typing import Any, Literal

# What the device sends: Opus at 16 kHz, mono (the firmware's GetHelloMessage).
DEVICE_SAMPLE_RATE = 16_000
# What the bridge sends back: 24 kHz, the board's I2S output rate, in 60 ms frames.
TUTOR_SAMPLE_RATE = 24_000
TUTOR_FRAME_MS = 60
# The only framing the bridge speaks: raw Opus, one frame per binary message.
FRAMING_VERSION = "1"
FRAME_DURATIONS_MS = frozenset({20, 40, 60, 80, 100, 120})
# A JWT: three base64url parts. LiveKit checks the signature; the bridge cannot.
_TOKEN = re.compile(r"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$")
MAX_TOKEN_LENGTH = 4096


class ProtocolError(Exception):
    """The device sent something the protocol does not allow."""


def bearer(authorization: str | None) -> str | None:
    """The room token from an ``Authorization`` header, or None."""
    if not authorization:
        return None
    scheme, _, token = authorization.strip().partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer" or len(token) > MAX_TOKEN_LENGTH or not _TOKEN.match(token):
        return None
    return token


@dataclass(frozen=True)
class Hello:
    frame_ms: int


def parse_hello(raw: str | bytes) -> Hello:
    """The device's hello; raises ProtocolError for any other first message."""
    message = _object(raw)
    params = message.get("audio_params")
    if message.get("type") != "hello" or message.get("transport") != "websocket":
        raise ProtocolError("first message is not a websocket hello")
    if not isinstance(params, dict):
        raise ProtocolError("hello without audio_params")
    frame_ms = params.get("frame_duration", TUTOR_FRAME_MS)
    if (
        params.get("format") != "opus"
        or params.get("sample_rate") != DEVICE_SAMPLE_RATE
        or params.get("channels", 1) != 1
        or frame_ms not in FRAME_DURATIONS_MS
    ):
        raise ProtocolError("audio must be Opus, 16 kHz, mono")
    return Hello(frame_ms=frame_ms)


def server_hello(session_id: str) -> str:
    """The answer to the device's hello: the audio it will get."""
    return _dump(
        {
            "type": "hello",
            "transport": "websocket",
            "session_id": session_id,
            "audio_params": {
                "format": "opus",
                "sample_rate": TUTOR_SAMPLE_RATE,
                "channels": 1,
                "frame_duration": TUTOR_FRAME_MS,
            },
        }
    )


@dataclass(frozen=True)
class Listen:
    """The talk button: ``start`` when the child starts talking, ``stop`` when done."""

    state: Literal["start", "stop"]
    manual: bool


@dataclass(frozen=True)
class Abort:
    """Stop what is going on: the tutor's speech, or the child's turn."""


@dataclass(frozen=True)
class Ignored:
    """A message the bridge has nothing to do with (``mcp``, a wake word, …)."""

    kind: str


Control = Listen | Abort | Ignored


def parse_control(raw: str | bytes) -> Control:
    message = _object(raw)
    kind = message.get("type")
    if kind == "listen":
        state = message.get("state")
        if state in ("start", "stop"):
            return Listen(state=state, manual=message.get("mode") == "manual")
        return Ignored("listen")
    if kind == "abort":
        return Abort()
    return Ignored(kind if isinstance(kind, str) and len(kind) <= 20 else "unknown")


def tts(session_id: str, state: Literal["start", "stop"]) -> str:
    return _dump({"session_id": session_id, "type": "tts", "state": state})


def sentence(session_id: str, text: str) -> str:
    """The tutor's sentence, for the screen, as it starts to be said."""
    return _dump({"session_id": session_id, "type": "tts", "state": "sentence_start", "text": text})


def heard(session_id: str, text: str) -> str:
    """What the tutor heard the child say, for the screen."""
    return _dump({"session_id": session_id, "type": "stt", "text": text})


def custom(session_id: str, topic: str, data: Any) -> str:
    """Something the tutor sent a screen (a visual, choices to tap). The firmware
    ignores it until its screen draws them (aule-fw F5)."""
    return _dump({"session_id": session_id, "type": "custom", "payload": {topic: data}})


def keepalive(session_id: str) -> str:
    """Any text counts as traffic for the firmware, which closes a channel that
    has had none for 120 s (``Protocol::IsTimeout``); WebSocket pings do not
    count. The firmware logs this type as unknown and does nothing else."""
    return _dump({"session_id": session_id, "type": "keepalive"})


# A sentence ends at one of these, followed by a space, before the next begins.
_SENTENCE_END = re.compile(r"[.!?…][\"'»”)\]]*\s+")


def sentences(text: str) -> tuple[list[str], str]:
    """The whole sentences at the start of ``text`` and what follows them."""
    done: list[str] = []
    start = 0
    for end in _SENTENCE_END.finditer(text):
        piece = text[start : end.end()].strip()
        if piece:
            done.append(piece)
        start = end.end()
    return done, text[start:]


def _object(raw: str | bytes) -> dict[str, Any]:
    try:
        message = json.loads(raw)
    except (ValueError, UnicodeDecodeError) as error:
        raise ProtocolError("not JSON") from error
    if not isinstance(message, dict):
        raise ProtocolError("not a JSON object")
    return message


def _dump(message: dict[str, Any]) -> str:
    return json.dumps(message, ensure_ascii=False, separators=(",", ":"))
