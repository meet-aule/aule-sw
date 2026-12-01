"""A stand-in for an Aule device: the firmware's side of the WebSocket protocol,
in Python, for the tests and the end-to-end check.

It connects as the firmware does (``WebsocketProtocol::OpenAudioChannel``),
holds the talk button as the manual listening mode does (``listen`` start,
Opus frames of 60 ms at 16 kHz sent in real time, ``listen`` stop) and keeps
everything the bridge sends: the JSON messages and the tutor's audio, decoded.
"""

import asyncio
import json
import time
import uuid
import wave
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from websockets.asyncio.client import ClientConnection, connect

from . import protocol
from .opus import Decoder, Encoder

FRAME_MS = 60
FRAME_BYTES = protocol.DEVICE_SAMPLE_RATE * FRAME_MS // 1000 * 2


def read_speech(path: Path) -> bytes:
    """16-bit mono PCM at 16 kHz from a WAV file of exactly that format."""
    with wave.open(str(path), "rb") as audio:
        if (audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) != (16000, 1, 2):
            raise ValueError(f"{path} must be 16 kHz, mono, 16-bit")
        return audio.readframes(audio.getnframes())


@dataclass
class Heard:
    """What the device got: messages in order, with when they came."""

    messages: list[tuple[float, dict[str, Any]]] = field(default_factory=list)
    audio: list[tuple[float, bytes]] = field(default_factory=list)

    def of(self, kind: str, state: str | None = None) -> list[dict[str, Any]]:
        return [
            message
            for _, message in self.messages
            if message.get("type") == kind and (state is None or message.get("state") == state)
        ]

    def audio_seconds(self, rate: int = protocol.TUTOR_SAMPLE_RATE) -> float:
        return sum(len(pcm) for _, pcm in self.audio) / 2 / rate


class FakeDevice:
    def __init__(
        self,
        url: str,
        token: str,
        *,
        protocol_version: str = "1",
        edge_secret: str | None = None,
    ) -> None:
        self.url = url
        self.token = token
        self.protocol_version = protocol_version
        # What the devices' Worker would add, for a bridge that asks for it.
        self.edge_secret = edge_secret
        self.heard = Heard()
        self.hello: dict[str, Any] | None = None
        self.closed = asyncio.Event()
        self.close_code: int | None = None
        self._socket: ClientConnection | None = None
        self._reader: asyncio.Task[None] | None = None
        self._encoder = Encoder(protocol.DEVICE_SAMPLE_RATE)
        self._decoder: Decoder | None = None
        self._changed = asyncio.Condition()
        self.session_id = ""

    async def open(self) -> dict[str, Any]:
        """Connects and exchanges hellos; returns the server's."""
        self._socket = await connect(
            self.url,
            additional_headers={
                "Authorization": f"Bearer {self.token}",
                "Protocol-Version": self.protocol_version,
                "Device-Id": "02:00:00:00:00:01",
                "Client-Id": str(uuid.uuid4()),
                **({"X-Edge-Secret": self.edge_secret} if self.edge_secret else {}),
            },
            compression=None,
            max_size=64 * 1024,
        )
        await self._socket.send(
            json.dumps(
                {
                    "type": "hello",
                    "version": 1,
                    "features": {"mcp": True, "aec": True},
                    "transport": "websocket",
                    "audio_params": {
                        "format": "opus",
                        "sample_rate": protocol.DEVICE_SAMPLE_RATE,
                        "channels": 1,
                        "frame_duration": FRAME_MS,
                    },
                }
            )
        )
        async with asyncio.timeout(10):
            hello = json.loads(await self._socket.recv())
        if hello.get("type") != "hello" or hello.get("transport") != "websocket":
            raise AssertionError("the server's first message is not its hello")
        self.hello = hello
        self.session_id = hello.get("session_id", "")
        self._decoder = Decoder(hello["audio_params"]["sample_rate"])
        self._reader = asyncio.create_task(self._read())
        return hello

    async def _read(self) -> None:
        assert self._socket is not None and self._decoder is not None
        try:
            async for message in self._socket:
                now = time.monotonic()
                if isinstance(message, bytes):
                    self.heard.audio.append((now, self._decoder.decode(message)))
                else:
                    self.heard.messages.append((now, json.loads(message)))
                async with self._changed:
                    self._changed.notify_all()
        finally:
            self.close_code = self._socket.close_code
            self.closed.set()
            async with self._changed:
                self._changed.notify_all()

    async def _text(self, message: dict[str, Any]) -> None:
        assert self._socket is not None
        await self._socket.send(json.dumps({"session_id": self.session_id, **message}))

    async def press(self) -> None:
        await self._text({"type": "listen", "state": "start", "mode": "manual"})

    async def release(self) -> None:
        await self._text({"type": "listen", "state": "stop"})

    async def abort(self) -> None:
        await self._text({"type": "abort"})

    async def say(self, pcm: bytes) -> None:
        """Sends ``pcm`` (16 kHz) as Opus frames of 60 ms, one every 60 ms."""
        assert self._socket is not None
        start = time.monotonic()
        for index, offset in enumerate(range(0, len(pcm), FRAME_BYTES)):
            frame = pcm[offset : offset + FRAME_BYTES].ljust(FRAME_BYTES, b"\0")
            await self._socket.send(self._encoder.encode(frame))
            delay = start + (index + 1) * FRAME_MS / 1000 - time.monotonic()
            if delay > 0:
                await asyncio.sleep(delay)

    async def talk(self, pcm: bytes) -> float:
        """Holds the button, says ``pcm`` and lets go; returns when it let go."""
        await self.press()
        await self.say(pcm)
        await self.release()
        return time.monotonic()

    async def wait_for(self, done: Callable[[Heard], bool], timeout: float) -> None:
        async with asyncio.timeout(timeout):
            async with self._changed:
                await self._changed.wait_for(lambda: done(self.heard) or self.closed.is_set())
        if not done(self.heard):
            raise AssertionError("the connection closed first")

    async def close(self) -> None:
        if self._socket is not None:
            await self._socket.close()
        if self._reader is not None:
            await asyncio.gather(self._reader, return_exceptions=True)
        self._encoder.close()
        if self._decoder is not None:
            self._decoder.close()
