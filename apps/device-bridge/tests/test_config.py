import pytest

from aule_device_bridge.config import ConfigError, Settings


def test_defaults_listen_on_loopback_and_join_the_local_livekit():
    settings = Settings.from_env({})
    assert (settings.host, settings.port) == ("127.0.0.1", 8095)
    assert settings.livekit_url == "ws://127.0.0.1:7880"
    assert settings.max_connections == 20
    assert settings.platform_url == "http://127.0.0.1:8091"
    assert settings.commit == "unknown"
    assert settings.edge_secret is None
    assert Settings.from_env({"AULE_COMMIT": "0123456789ABcdef"}).commit == "0123456789ab"
    assert Settings.from_env({"AULE_COMMIT": "main; rm"}).commit == "unknown"


@pytest.mark.parametrize("name", ["LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"])
def test_the_bridge_refuses_to_start_with_a_livekit_key(name):
    with pytest.raises(ConfigError, match=name):
        Settings.from_env({name: "anything"})


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("AULE_BRIDGE_ADDR", "8095"),
        ("AULE_BRIDGE_ADDR", "127.0.0.1:99999"),
        ("LIVEKIT_URL", "http://127.0.0.1:7880"),
        ("AULE_PLATFORM_URL", "127.0.0.1:8091"),
        ("AULE_BRIDGE_MAX_CONNECTIONS", "0"),
        ("AULE_BRIDGE_MAX_CONNECTIONS", "many"),
    ],
)
def test_a_bad_setting_is_named(name, value):
    with pytest.raises(ConfigError, match=name):
        Settings.from_env({name: value})


def test_the_edge_secret_is_long_and_plain():
    assert Settings.from_env({"AULE_DEVICE_EDGE_SECRET": " " + "ed" * 32}).edge_secret == "ed" * 32
    assert Settings.from_env({"AULE_DEVICE_EDGE_SECRET": ""}).edge_secret is None
    for secret in ("x" * 31, "x" * 16 + " " + "x" * 16, "x" * 32 + "\u00e9"):
        with pytest.raises(ConfigError, match="AULE_DEVICE_EDGE_SECRET"):
            Settings.from_env({"AULE_DEVICE_EDGE_SECRET": secret})
