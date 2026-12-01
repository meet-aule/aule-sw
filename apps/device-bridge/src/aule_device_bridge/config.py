"""The bridge's settings, read from the environment in one place."""

import os
from collections.abc import Mapping
from dataclasses import dataclass


class ConfigError(Exception):
    pass


@dataclass(frozen=True)
class Settings:
    host: str
    port: int
    # LiveKit as this machine reaches it. The bridge joins each room with the
    # device's own room token, so it can do there what the device may and no more.
    livekit_url: str
    max_connections: int
    # The commit the image was built from (RELEASING.md), or "unknown".
    commit: str = "unknown"

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "Settings":
        env = os.environ if env is None else env
        problems: list[str] = []
        # The bridge never signs a token. A key in its environment is one more
        # place a leak could come from, so it does not start with one.
        for name in ("LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"):
            if env.get(name):
                problems.append(f"{name} must not be set for the device bridge")

        host, _, port = env.get("AULE_BRIDGE_ADDR", "127.0.0.1:8095").rpartition(":")
        if not host or not port.isdigit() or not 0 < int(port) < 65536:
            problems.append("AULE_BRIDGE_ADDR must be host:port")
        livekit_url = env.get("LIVEKIT_URL", "ws://127.0.0.1:7880").strip()
        if not livekit_url.startswith(("ws://", "wss://")):
            problems.append("LIVEKIT_URL must be a ws:// or wss:// URL")
        most = env.get("AULE_BRIDGE_MAX_CONNECTIONS", "20")
        if not most.isdigit() or not 1 <= int(most) <= 1000:
            problems.append("AULE_BRIDGE_MAX_CONNECTIONS must be a whole number from 1 to 1000")
        if problems:
            raise ConfigError("; ".join(problems))
        return cls(
            host=host.strip("[]"),
            port=int(port),
            livekit_url=livekit_url,
            max_connections=int(most),
            commit=_commit(env.get("AULE_COMMIT", "")),
        )


def _commit(value: str) -> str:
    value = value.strip().lower()[:12]
    return value if len(value) >= 7 and all(c in "0123456789abcdef" for c in value) else "unknown"
