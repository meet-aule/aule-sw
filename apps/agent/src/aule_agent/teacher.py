"""Only the linked learner can let a human teacher take the tutor's place."""

import asyncio
import contextlib
import json
import time
from collections.abc import Callable
from typing import Any
from uuid import UUID

from livekit import rtc
from livekit.agents import AgentSession, llm, stt

from .platform import Platform
from .replies import reply
from .safety import Gates
from .teacher_audio import VoiceLink

ATTRIBUTE = "aule.teacher"
RPC = "teacher_handoff"


def _call(value: object) -> str | None:
    if isinstance(value, str) and len(value) == 36:
        with contextlib.suppress(ValueError):
            if str(UUID(value)) == value:
                return value
    return None


class TeacherHandoff:
    """One invitation and one linked participant, serialized with lease refreshes."""

    def __init__(
        self,
        *,
        room: rtc.Room,
        session: AgentSession,
        platform: Platform,
        gates: Gates,
        language: str,
        hearing: Callable[[], stt.STT],
        context: Callable[[], llm.ChatContext],
        present: Callable[[], None],
    ) -> None:
        self.room = room
        self.session = session
        self.platform = platform
        self.gates = gates
        self.language = language
        self.hearing = hearing
        self.context = context
        self.present = present
        self._lock = asyncio.Lock()
        self._call: str | None = None
        self._learner: rtc.RemoteParticipant | None = None
        self._link: VoiceLink | None = None
        self._previous: tuple[bool, bool, bool] | None = None
        self._until = 0.0
        self._closed = False
        self._clear_due = False

    @property
    def paused(self) -> bool:
        return self._previous is not None

    def _participant(self) -> rtc.RemoteParticipant | None:
        if self._closed or self.room.connection_state != rtc.ConnectionState.CONN_CONNECTED:
            return None
        learner = self.session.room_io.linked_participant
        if learner and self.room.remote_participants.get(learner.identity) is learner:
            return learner
        return None

    def _linked(self) -> bool:
        return self._learner is not None and self._participant() is self._learner

    def _live(self) -> bool:
        return self._linked() and time.monotonic() < self._until

    async def _announce(self, state: str) -> None:
        value = f"{state}:{self._call}" if state else ""
        async with asyncio.timeout(2):
            await self.room.local_participant.set_attributes({ATTRIBUTE: value})

    def button(self, data: rtc.RpcInvocationData, action: str) -> str | None:
        """The AI must never commit a turn meant for the teacher."""
        if not self.paused:
            # An ordinary AI turn has an empty payload. A delayed teacher turn
            # cannot accidentally start or commit a new conversation with AI.
            return "unavailable" if data.payload else None
        if (
            data.payload != self._call
            or self._link is None
            or not self._live()
            or not self._learner
            or self._learner.identity != data.caller_identity
        ):
            return "unavailable"
        self._link.button(action)
        return "ok"

    async def answer(self, data: rtc.RpcInvocationData) -> str:
        if not isinstance(data.payload, str) or len(data.payload) > 128:
            return "unavailable"
        try:
            command = json.loads(data.payload)
        except ValueError:
            return "unavailable"
        async with self._lock:
            if (
                not isinstance(command, dict)
                or set(command) != {"call", "action"}
                or not self._call
                or command["call"] != self._call
                or not self._linked()
                or not self._learner
                or self._learner.identity != data.caller_identity
            ):
                return "unavailable"
            if command["action"] == "leave":
                await self._finish()
                return "ok"
            if command["action"] != "accept" or self.paused or not self.gates.complete:
                return "unavailable"
            try:
                async with asyncio.timeout(6):
                    await self._accept(self._learner)
                return "ok"
            except (Exception, asyncio.CancelledError) as error:
                await self._finish()
                if isinstance(error, asyncio.CancelledError):
                    raise
                return "unavailable"

    async def _accept(self, learner: rtc.RemoteParticipant) -> None:
        session = self.session
        self._previous = (
            session.input.audio_enabled,
            session.output.audio_enabled,
            session.output.transcription_enabled,
        )
        # A non-interruptible safety reply wins over the invitation.
        await session.interrupt()
        session.input.set_audio_enabled(False)
        session.clear_user_turn()
        session.output.set_audio_enabled(False)
        session.output.set_transcription_enabled(False)
        self._link = VoiceLink(
            local=self.room.local_participant,
            learner=learner,
            hearing=self.hearing(),
            gates=self.gates,
            context=self.context,
            deliver=self._deliver,
            connected=self._live,
            present=self.present,
        )
        await self._link.open()
        if not self._linked():
            raise ValueError("learner left")
        answer = await self.platform.teacher({"action": "accept", "call": self._call})
        if not self._active(answer) or not self._linked():
            raise ValueError("invitation closed")
        self._until = time.monotonic() + 4
        await self._announce("active")
        self.present()
        self._link.start()

    def _active(self, answer: dict[str, Any] | None) -> bool:
        # Only a poll can carry a phrase. Other replies are acknowledgements.
        return answer == {"state": "active", "call": self._call}

    async def _deliver(self, audio: str) -> bool:
        if not self._live():
            return False
        answer = await self.platform.teacher(
            {"action": "voice", "call": self._call, "audio": audio}
        )
        return self._active(answer) and self._live()

    async def _finish(self, *, notify: bool = True) -> None:
        """Withdraw consent locally first, even on a transport or SDK failure."""
        self._until = 0.0
        link, self._link = self._link, None
        call, self._call = self._call, None
        self._learner = None
        try:
            if link:
                with contextlib.suppress(Exception):
                    await link.close()
            if call and notify:
                with contextlib.suppress(Exception):
                    await self.platform.teacher({"action": "leave", "call": call})
        finally:
            if self._previous:
                microphone, speaker, captions = self._previous
                session = self.session
                with contextlib.suppress(Exception):
                    session.clear_user_turn()
                for setter, enabled in (
                    (session.output.set_transcription_enabled, captions),
                    (session.output.set_audio_enabled, speaker),
                    (session.input.set_audio_enabled, microphone),
                ):
                    with contextlib.suppress(Exception):
                        setter(enabled)
                self._previous = None
                self.present()
            if call:
                # If signalling drops during the return, clear the stale banner
                # after reconnecting, before offering any other call.
                self._clear_due = True
                with contextlib.suppress(Exception):
                    await self._clear_notice()

    async def _clear_notice(self) -> None:
        await self._announce("")
        self._clear_due = False

    async def _poll(self) -> None:
        if self._call and (not self._linked() or (self.paused and not self._live())):
            await self._finish()
            return
        if self._link and self._link.failed:
            key = self._link.failed
            await self._finish()
            await self.session.say(
                reply(key, self.language), add_to_chat_ctx=False, allow_interruptions=False
            )
            return
        learner = self._participant()
        if learner is None:
            return
        if self._clear_due:
            await self._clear_notice()
        command = {"action": "poll"}
        if self._call:
            command["call"] = self._call
        result = await self.platform.teacher(command)
        if not isinstance(result, dict) or result.get("state") == "idle":
            if self._call:
                await self._finish(notify=not isinstance(result, dict))
            return
        call = _call(result.get("call"))
        if (
            not call
            or learner is not self._participant()
            or self._call not in (None, call)
            or set(result) - {"state", "call", "audio"}
        ):
            await self._finish()
            return
        if result.get("state") == "pending" and not self.paused and "audio" not in result:
            if not self._call:
                self._call = call
                self._learner = learner
                await self._announce("pending")
            return
        if not self._link or result.get("state") != "active" or not self._live():
            await self._finish()
            return
        self._until = time.monotonic() + 4
        if "audio" in result:
            self._link.receive(result["audio"])

    async def run(self) -> None:
        try:
            while not self._closed and not self.platform.gone:
                async with self._lock:
                    try:
                        await self._poll()
                    except Exception:
                        await self._finish()
                await asyncio.sleep(0.35 if self.paused else 0.9 if self._call else 3.0)
        finally:
            self._closed = True
            async with self._lock:
                await self._finish()
