"""A local LiveKit server, the bridge in front of it, and tokens like the platform's.

The server is LiveKit's own binary (``livekit-server``, the version production
runs), started once for the tests on free loopback ports. Without it the tests
that need it are skipped, unless ``AULE_BRIDGE_REQUIRE_LIVEKIT=1`` (CI) makes
that a failure.
"""

import asyncio
import os
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
import uuid
from collections.abc import AsyncIterator, Iterator
from dataclasses import dataclass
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


@dataclass(frozen=True)
class Running:
    url: str
    settings: Settings


EDGE_SECRET = "ed" * 32


@pytest.fixture
async def bridge(livekit: LiveKit) -> AsyncIterator[Running]:
    async for running in serving(livekit, {}):
        yield running


@pytest.fixture
async def guarded_bridge(livekit: LiveKit) -> AsyncIterator[Running]:
    """The bridge as production runs it: told the devices' Worker's secret."""
    async for running in serving(livekit, {"AULE_DEVICE_EDGE_SECRET": EDGE_SECRET}):
        yield running


async def serving(livekit: LiveKit, more: dict[str, str]) -> AsyncIterator[Running]:
    settings = Settings.from_env(
        {"AULE_BRIDGE_ADDR": f"127.0.0.1:{free_port()}", "LIVEKIT_URL": livekit.url, **more}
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
