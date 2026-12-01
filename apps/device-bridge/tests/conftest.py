"""A local LiveKit server, the bridge in front of it, tokens like the platform's,
and a stand-in for the platform's answer to whether a token's session is open.

The server is LiveKit's own binary (``livekit-server``, the version production
runs), started once for the tests on free loopback ports. Without it the tests
that need it are skipped, unless ``AULE_BRIDGE_REQUIRE_LIVEKIT=1`` (CI) makes
that a failure.
"""

import asyncio
import base64
import json
import os
import secrets
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import uuid
from collections.abc import AsyncIterator, Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from livekit import api

from aule_device_bridge.config import Settings
from aule_device_bridge.server import run

FIXTURES = Path(__file__).parent / "fixtures"
KEY = "aule-test"


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


@dataclass(frozen=True)
class LiveKit:
    url: str
    http_url: str
    secret: str

    def token(self, room: str, identity: str, *, agent: bool = False) -> str:
        """A room token with the grants the platform gives a device's session
        (apps/platform/src/livekit.rs, ``room_token``), or the agent's kind."""
        grants = api.VideoGrants(
            room_join=True,
            room=room,
            can_publish=True,
            can_subscribe=True,
            can_publish_data=True,
            can_publish_sources=None if agent else ["microphone", "camera"],
            # An agent sets its own attributes (its state, how it takes turns).
            can_update_own_metadata=agent,
        )
        token = api.AccessToken(KEY, self.secret).with_identity(identity).with_grants(grants)
        if agent:
            token = token.with_kind("agent")
        return token.to_jwt()

    async def delete_room(self, room: str) -> None:
        async with api.LiveKitAPI(self.http_url, KEY, self.secret) as client:
            await client.room.delete_room(api.DeleteRoomRequest(room=room))

    async def rooms(self) -> set[str]:
        async with api.LiveKitAPI(self.http_url, KEY, self.secret) as client:
            listed = await client.room.list_rooms(api.ListRoomsRequest())
        return {room.name for room in listed.rooms}


@pytest.fixture(scope="session")
def livekit() -> Iterator[LiveKit]:
    binary = os.environ.get("LIVEKIT_SERVER") or shutil.which("livekit-server")
    if binary is None:
        if os.environ.get("AULE_BRIDGE_REQUIRE_LIVEKIT") == "1":
            pytest.fail("livekit-server is required here and was not found")
        pytest.skip("livekit-server is not installed")
    port, tcp_port, udp_port = free_port(), free_port(), free_port()
    secret = secrets.token_hex(24)
    config = f"""
port: {port}
bind_addresses: ["127.0.0.1"]
rtc:
  tcp_port: {tcp_port}
  udp_port: {udp_port}
  use_external_ip: false
  enable_loopback_candidate: true
keys:
  {KEY}: {secret}
logging:
  level: warn
"""
    with tempfile.NamedTemporaryFile("w", suffix=".yaml", delete=False) as file:
        file.write(config)
    process = subprocess.Popen(
        [binary, "--config", file.name], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE
    )
    try:
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError(f"livekit-server exited: {process.stderr.read()!r}")
            with socket.socket() as probe:
                if probe.connect_ex(("127.0.0.1", port)) == 0:
                    break
            time.sleep(0.1)
        else:
            raise RuntimeError("livekit-server did not start")
        yield LiveKit(f"ws://127.0.0.1:{port}", f"http://127.0.0.1:{port}", secret)
    finally:
        process.terminate()
        process.wait(timeout=10)
        os.unlink(file.name)


@dataclass
class Platform:
    """The platform's ``GET /ota/session/check`` as the bridge sees it: 204 for
    an open session, 410 for one that ended (a room in ``ended``), 401 for a
    token it did not give, and 500 while ``down``. The real one verifies the
    token's signature (apps/platform: ``livekit::room_of``); this one reads the
    room from it unverified, so a forged token reaches LiveKit, which refuses it."""

    url: str = ""
    ended: set[str] = field(default_factory=set)
    down: bool = False
    # The X-Edge-Secret of each request, in order.
    secrets: list[str | None] = field(default_factory=list)

    def answer(self, path: str, authorization: str | None, secret: str | None) -> int:
        self.secrets.append(secret)
        if self.down:
            return 500
        if path != "/ota/session/check" or not authorization:
            return 404
        try:
            claims = authorization.removeprefix("Bearer ").split(".")[1]
            room = json.loads(base64.urlsafe_b64decode(claims + "=" * (-len(claims) % 4)))["video"][
                "room"
            ]
        except (IndexError, KeyError, TypeError, ValueError):
            return 401
        return 410 if room in self.ended else 204


@pytest.fixture(scope="session")
def platform() -> Iterator[Platform]:
    stand_in = Platform()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 - the name http.server calls
            status = stand_in.answer(
                self.path, self.headers.get("Authorization"), self.headers.get("X-Edge-Secret")
            )
            self.send_response(status)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, format: str, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    stand_in.url = f"http://127.0.0.1:{server.server_address[1]}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield stand_in
    finally:
        server.shutdown()
        server.server_close()


@dataclass(frozen=True)
class Running:
    url: str
    settings: Settings


EDGE_SECRET = "ed" * 32


@pytest.fixture
async def bridge(livekit: LiveKit, platform: Platform) -> AsyncIterator[Running]:
    platform.down = False
    async for running in serving(livekit, platform, {}):
        yield running


@pytest.fixture
async def guarded_bridge(livekit: LiveKit, platform: Platform) -> AsyncIterator[Running]:
    """The bridge as production runs it: told the devices' Worker's secret."""
    platform.down = False
    async for running in serving(livekit, platform, {"AULE_DEVICE_EDGE_SECRET": EDGE_SECRET}):
        yield running


async def serving(
    livekit: LiveKit, platform: Platform, more: dict[str, str]
) -> AsyncIterator[Running]:
    settings = Settings.from_env(
        {
            "AULE_BRIDGE_ADDR": f"127.0.0.1:{free_port()}",
            "LIVEKIT_URL": livekit.url,
            "AULE_PLATFORM_URL": platform.url,
            **more,
        }
    )
    ready = asyncio.Event()
    task = asyncio.create_task(run(settings, ready))
    await asyncio.wait_for(ready.wait(), 5)
    yield Running(f"ws://127.0.0.1:{settings.port}/v1/", settings)
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)


@pytest.fixture
def room() -> str:
    return f"test-{uuid.uuid4()}"


@pytest.fixture(scope="session")
def speech() -> bytes:
    """A synthetic child saying «Hola Aule, la respuesta es tres cuartos» (2.6 s):
    Piper's open es_MX voice, raised to a child's pitch, at 16 kHz."""
    from aule_device_bridge.fake_device import read_speech

    return read_speech(FIXTURES / "child-line-16k.wav")
