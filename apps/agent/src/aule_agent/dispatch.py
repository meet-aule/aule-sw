"""Open the platform's job envelope only for the room it was issued for."""

import base64
import binascii
import json
import re

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .config import ConfigError, dispatched


def open_dispatch(metadata: str, room: str, key: bytes | None) -> str:
    prefix = "aule-v1."
    if metadata.startswith(prefix):
        if key is None:
            raise ConfigError("sealed agent dispatch requires AULE_DISPATCH_KEY")
        try:
            wire = metadata.removeprefix(prefix)
            raw = base64.b64decode(wire + "=" * (-len(wire) % 4), altchars=b"-_", validate=True)
            plain = AESGCM(key).decrypt(raw[:12], raw[12:], room.encode()).decode()
            if not isinstance(json.loads(plain), dict):
                raise ValueError
        except (ValueError, InvalidTag, binascii.Error):
            raise ConfigError("agent dispatch could not be authenticated") from None
        return plain
    if key is None:
        return metadata
    # The standalone playground issues an operator-only room with no platform
    # access. It can choose a language but cannot supply tokens or a persona.
    public = dispatched(metadata)
    if (
        re.fullmatch(r"playground-[A-Za-z0-9_-]{12}", room)
        and public.get("audience") == "operator"
        and public.keys() <= {"audience", "language", "speech_locale"}
    ):
        return metadata
    raise ConfigError("this room requires a sealed agent dispatch")
