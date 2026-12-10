import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from aule_agent import worker
from aule_agent.config import ConfigError, dispatch_key
from aule_agent.dispatch import open_dispatch

VECTOR = json.loads(
    (Path(__file__).resolve().parents[3] / "contracts/livekit-dispatch/vector.json").read_text()
)
KEY = bytes(range(32))


def test_hosted_dispatch_is_required_and_checked_for_each_configured_url():
    for name in ("LIVEKIT_URL", "AULE_LIVEKIT_PUBLIC_URL"):
        env = {name: "wss://voice.livekit.cloud:443"}
        with pytest.raises(ConfigError, match="AULE_DISPATCH_KEY"):
            dispatch_key(env)
        with pytest.raises(ConfigError, match="32 bytes"):
            dispatch_key({**env, "AULE_DISPATCH_KEY": "invalid"})
        assert dispatch_key({**env, "AULE_DISPATCH_KEY": KEY.hex()}) == KEY
        with pytest.raises(ConfigError, match="independent"):
            dispatch_key({**env, "AULE_DISPATCH_KEY": KEY.hex(), "LIVEKIT_API_SECRET": KEY.hex()})
        with pytest.raises(ConfigError, match="secure LiveKit URLs"):
            dispatch_key({name: "ws://VOICE.livekit.cloud", "AULE_DISPATCH_KEY": KEY.hex()})


def test_rust_dispatch_opens_only_for_the_right_room_and_the_right_key():
    envelope, room = VECTOR["envelope"], VECTOR["room"]
    assert json.loads(open_dispatch(envelope, room, KEY)) == VECTOR["metadata"]
    for forged, name, key in [
        (envelope, "session-other", KEY),
        (envelope, room, bytes(reversed(KEY))),
        (envelope[:-2] + "AA", room, KEY),
        (envelope, room, None),
        ("aule-v1.invalid", room, KEY),
        ('{"audience":"operator"}', room, KEY),
    ]:
        with pytest.raises(ConfigError):
            open_dispatch(forged, name, key)


def test_standalone_operator_demo_can_select_a_language_without_platform_access():
    public = '{"audience":"operator","language":"es","speech_locale":"es-PE"}'
    room = "playground-abcdefghijkl"
    assert open_dispatch(public, room, KEY) == public
    with pytest.raises(ConfigError):
        open_dispatch('{"audience":"operator","platform_token":"test"}', room, KEY)
    assert open_dispatch(public, "self-hosted", None) == public


@pytest.mark.parametrize("payload", ["{}", VECTOR["envelope"]])
async def test_invalid_or_unlinked_dispatch_closes_the_job_before_connecting(monkeypatch, payload):
    monkeypatch.delenv("AULE_PLATFORM_URL", raising=False)
    monkeypatch.setenv("AULE_DISPATCH_KEY", KEY.hex())
    ctx = SimpleNamespace(
        job=SimpleNamespace(room=SimpleNamespace(name="session-synthetic"), metadata=payload),
        shutdown=Mock(),
    )
    await worker.entrypoint(ctx)
    ctx.shutdown.assert_called_once_with(reason="invalid agent dispatch")
