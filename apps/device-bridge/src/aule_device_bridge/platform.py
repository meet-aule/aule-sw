"""What the bridge asks the platform: whether a room token's session is open.

A device keeps the token ``/ota/session`` gave it and reuses it to reconnect
for the session's whole length (aule-fw, ``Application::EnsureSignedSession``).
LiveKit makes a room for any valid token that names one, so a press after the
tutor ended the session would put the child in an empty room. The bridge asks
the platform first (``GET /ota/session/check``, which verifies the token and
reads the session), and joins only an open one.

The request goes to the platform on this machine, with the devices' Worker's
secret when the bridge has it, as the Worker's own requests do. It carries the
token in a header only, and nothing of it is logged.
"""

import asyncio
import urllib.error
import urllib.request
from enum import Enum

# The platform answers from one indexed read; a device waits ten seconds for
# the server's hello, and this comes before it.
CHECK_SECONDS = 3.0


class SessionState(Enum):
    OPEN = "open"
    # The session ended: the token will never be let in again.
    OVER = "over"
    # Not a token the platform gave, or its time is up.
    REFUSED = "refused"
    # No answer, or one the bridge does not know: it does not join.
    UNKNOWN = "unknown"


_STATES = {204: SessionState.OPEN, 410: SessionState.OVER, 401: SessionState.REFUSED}


async def session_state(platform_url: str, token: str, edge_secret: str | None) -> SessionState:
    headers = {"Authorization": f"Bearer {token}"}
    if edge_secret is not None:
        headers["X-Edge-Secret"] = edge_secret
    request = urllib.request.Request(f"{platform_url}/ota/session/check", headers=headers)

    def ask() -> int:
        try:
            with urllib.request.urlopen(request, timeout=CHECK_SECONDS) as answer:
                return answer.status
        except urllib.error.HTTPError as error:
            return error.code

    try:
        status = await asyncio.to_thread(ask)
    except (OSError, ValueError):
        return SessionState.UNKNOWN
    return _STATES.get(status, SessionState.UNKNOWN)
