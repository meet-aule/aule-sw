"""The WebSocket server devices connect to.

    aule-device-bridge            # serves AULE_BRIDGE_ADDR, joins rooms at LIVEKIT_URL

``GET /healthz`` answers ``{"ok": true, "version": ...}``. ``/v1/`` takes a
device: its ``Authorization: Bearer <room token>`` (from ``/ota/session``) is
its credential, checked by LiveKit when the bridge joins the room with it.
Before the upgrade the bridge asks the platform whether the token's session is
still open (``platform.session_state``): a session that is over gets a 410 and
an unknown token a 401, before any room is joined or made. The firmware drops
a token whose channel did not open and asks ``/ota/session`` for a new one.
With ``AULE_DEVICE_EDGE_SECRET`` set, a device's socket must also come through
the devices' Worker, which adds that secret as ``X-Edge-Secret``.
Logs carry a connection id, durations, byte counts and kinds of error: never
a token, audio or words.
"""

import asyncio
import hashlib
import hmac
import json
import logging
import signal
import sys
import time
import uuid
from http import HTTPStatus

from websockets.asyncio.server import Request, Response, Server, ServerConnection, serve
from websockets.exceptions import ConnectionClosed

from . import protocol
from ._version import __version__
from .bridge import Refused, Session
from .config import ConfigError, Settings
from .platform import SessionState, session_state

logger = logging.getLogger("aule_device_bridge")

PATHS = frozenset({"/v1", "/v1/"})
# The firmware waits ten seconds for the server's hello; its own comes first.
HELLO_SECONDS = 10.0
# A frame of 60 ms is a few hundred bytes; JSON messages are small.
MOST_MESSAGE_BYTES = 16 * 1024
# Close codes: 1008 the token was not admitted, 1003 the device speaks
# something else, 1011 the bridge failed, 1000 the session's room closed.
REFUSED, UNSUPPORTED, FAILED, DONE = 1008, 1003, 1011, 1000


class Bridge:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.active = 0

    async def check(self, connection: ServerConnection, request: Request) -> Response | None:
        """Answers anything that is not a device's well-formed upgrade for an open
        session, before it is one."""
        path = request.path.split("?", 1)[0]
        if path == "/healthz":
            body = json.dumps({"ok": True, "version": __version__, "commit": self.settings.commit})
            body += "\n"
            return connection.respond(HTTPStatus.OK, body)
        if path not in PATHS or not self.through_edge(request):
            return connection.respond(HTTPStatus.NOT_FOUND, "not found\n")
        token = protocol.bearer(request.headers.get("Authorization"))
        if token is None:
            return connection.respond(HTTPStatus.UNAUTHORIZED, "a room token is needed\n")
        if request.headers.get("Protocol-Version", protocol.FRAMING_VERSION) != (
            protocol.FRAMING_VERSION
        ):
            return connection.respond(HTTPStatus.BAD_REQUEST, "only framing version 1\n")
        if self.active >= self.settings.max_connections:
            return connection.respond(HTTPStatus.SERVICE_UNAVAILABLE, "busy\n")
        return await self.open_session(connection, token)

    async def open_session(self, connection: ServerConnection, token: str) -> Response | None:
        """None when the token's session is open; otherwise the answer that
        refuses the upgrade. A refused upgrade fails the firmware's connect at
        once, and it then asks for a new session."""
        settings = self.settings
        state = await session_state(settings.platform_url, token, settings.edge_secret)
        if state is SessionState.OPEN:
            return None
        logger.info("device refused reason=session_%s", state.value)
        if state is SessionState.OVER:
            return connection.respond(HTTPStatus.GONE, "the session is over\n")
        if state is SessionState.REFUSED:
            return connection.respond(HTTPStatus.UNAUTHORIZED, "the room token was not admitted\n")
        # The platform did not say: joining could open a room with nobody in it.
        return connection.respond(HTTPStatus.SERVICE_UNAVAILABLE, "unavailable\n")

    def through_edge(self, request: Request) -> bool:
        """Whether the devices' Worker forwarded it, when the bridge is told its
        secret. Through the tunnel a request arrives from this machine's own
        address, so the secret is what says it came from there. Compared in
        constant time, whatever the lengths."""
        expected = self.settings.edge_secret
        if expected is None:
            return True
        given = request.headers.get("X-Edge-Secret", "")
        return hmac.compare_digest(
            hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()
        )

    async def handle(self, connection: ServerConnection) -> None:
        token = protocol.bearer(connection.request.headers.get("Authorization"))
        if token is None:  # checked before the upgrade; kept for the type
            return
        connection_id = uuid.uuid4().hex[:12]
        started = time.monotonic()
        self.active += 1
        session: Session | None = None
        reason = "device_closed"

        async def send(message: str | bytes) -> None:
            try:
                await connection.send(message)
            except ConnectionClosed:
                pass

        try:
            async with asyncio.timeout(HELLO_SECONDS):
                protocol.parse_hello(await connection.recv())
            session = Session(connection_id, send)
            await session.join(self.settings.livekit_url, token)
            await connection.send(protocol.server_hello(connection_id))
            logger.info("device joined id=%s", connection_id)
            reason = await self._relay(connection, session)
        except Refused as refused:
            reason = f"refused:{refused}"
            await connection.close(REFUSED, "not admitted")
        except protocol.ProtocolError:
            reason = "protocol"
            await connection.close(UNSUPPORTED, "unsupported")
        except TimeoutError:
            reason = "no_hello"
            await connection.close(UNSUPPORTED, "no hello")
        except ConnectionClosed:
            reason = "device_closed"
        except Exception as error:  # noqa: BLE001 - one connection must not take the server down
            reason = f"error:{type(error).__name__}"
            await connection.close(FAILED, "bridge error")
        finally:
            self.active -= 1
            if session is not None:
                await session.close()
            counters = session.counters if session is not None else None
            logger.info(
                "device left id=%s seconds=%.1f reason=%s up_bytes=%d down_bytes=%d turns=%d "
                "rpc_failures=%d dropped=%d bad_frames=%d",
                connection_id,
                time.monotonic() - started,
                reason,
                counters.uplink_bytes if counters else 0,
                counters.downlink_bytes if counters else 0,
                counters.turns if counters else 0,
                counters.rpc_failures if counters else 0,
                counters.dropped_frames if counters else 0,
                counters.bad_frames if counters else 0,
            )

    async def _relay(self, connection: ServerConnection, session: Session) -> str:
        async def read() -> None:
            async for message in connection:
                if isinstance(message, bytes):
                    session.on_audio(message)
                else:
                    session.on_text(message)

        reading = asyncio.create_task(read())
        ending = asyncio.create_task(session.ended.wait())
        try:
            done, _ = await asyncio.wait({reading, ending}, return_when=asyncio.FIRST_COMPLETED)
        finally:
            reading.cancel()
            ending.cancel()
        if reading in done:
            if reading.exception() is not None:
                raise reading.exception()  # type: ignore[misc]
            return "device_closed"
        await connection.close(DONE, "session over")
        return session.end_reason


async def run(
    settings: Settings, ready: asyncio.Event | None = None, *, signals: bool = False
) -> None:
    """Serves until SIGINT or SIGTERM (with ``signals``) or until cancelled."""
    bridge = Bridge(settings)
    stop = asyncio.Event()
    if signals:
        loop = asyncio.get_running_loop()
        for name in (signal.SIGINT, signal.SIGTERM):
            loop.add_signal_handler(name, stop.set)
    server: Server
    async with serve(
        bridge.handle,
        settings.host,
        settings.port,
        process_request=bridge.check,
        max_size=MOST_MESSAGE_BYTES,
        compression=None,
        server_header=None,
    ) as server:
        logger.info(
            "aule-device-bridge %s (%s) listening on %s:%d",
            __version__,
            settings.commit,
            settings.host,
            settings.port,
        )
        if ready is not None:
            ready.set()
        await stop.wait()
        server.close()


def quiet_libraries() -> None:
    """LiveKit's and websockets' own lines are about connections, and at debug
    level they write the frames themselves: their warnings are enough."""
    for name in ("livekit", "websockets"):
        logging.getLogger(name).setLevel(logging.WARNING)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    quiet_libraries()
    try:
        settings = Settings.from_env()
    except ConfigError as error:
        sys.exit(f"aule-device-bridge: {error}")
    asyncio.run(run(settings, signals=True))


if __name__ == "__main__":
    main()
