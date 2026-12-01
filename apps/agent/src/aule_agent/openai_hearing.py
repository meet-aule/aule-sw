"""OpenAI's hearing with manual turns: its transcription model over the
realtime API, each turn ended by the talk button's release.

LiveKit's OpenAI plugin ends a realtime turn by itself, with OpenAI's voice
detector or its own, and does nothing when LiveKit flushes the stream. Here the
flush (the commit of a released talk button, or the voice detector's end of
turn with the microphone open) commits OpenAI's audio buffer, and the turn's
final transcript answers it, as AssemblyAI's manual turns do
(``providers.build_stt``). OpenAI's own detector is told to wait longer than a
turn's pause, so it ends no turn before the release.

Imported only by a worker that hears through OpenAI.
"""

import asyncio
import dataclasses
from typing import Any

from livekit import rtc
from livekit.agents import APIConnectOptions, stt
from livekit.plugins import openai
from livekit.plugins.openai import stt as plugin

# OpenAI's newest transcription model over the realtime API (2026-11-30:
# gpt-transcribe, USD 0.0045 a minute of audio). gpt-4o-mini-transcribe, the
# plugin's default, shuts down on 2027-02-26.
MODEL = "gpt-transcribe"
# OpenAI's voice detector ends a turn after this much silence: longer than any
# pause within an answer, so the release is what ends it.
DETECTOR_SILENCE_MS = 5000
# OpenAI refuses to commit less than a tenth of a second of audio, and a
# refusal ends the stream: a shorter press commits nothing and hears nothing.
LEAST_SECONDS = 0.1


class _Stream(plugin.SpeechStream):
    """The plugin's realtime stream, whose flush commits the audio sent."""

    def __init__(self, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self._uncommitted = 0.0

    @property
    def manual_flush(self) -> bool:
        return True

    def push_frame(self, frame: rtc.AudioFrame) -> None:
        super().push_frame(frame)
        self._uncommitted += frame.duration

    def flush(self) -> None:
        super().flush()
        if self._uncommitted >= LEAST_SECONDS:
            self._uncommitted = 0.0
            asyncio.get_running_loop().create_task(self._commit())

    async def _commit(self) -> None:
        # The flush queued the turn's last audio behind what came before it:
        # the commit goes once that is sent, so the turn's words are in it.
        while not self._input_ch.empty():
            await asyncio.sleep(0.005)
        await asyncio.sleep(0.01)
        ws = self._ws
        if ws is not None and not ws.closed:
            await ws.send_json({"type": "input_audio_buffer.commit"})


class Hearing(openai.STT):
    """OpenAI's realtime transcription, its turns ended by LiveKit's flush."""

    def __init__(self, *, language: str, keywords: list[str]) -> None:
        super().__init__(
            model=MODEL,
            language=language,
            use_realtime=True,
            vad=None,
            turn_detection={"type": "server_vad", "silence_duration_ms": DETECTOR_SILENCE_MS},
            **({"keywords": keywords} if keywords else {}),
        )
        self._capabilities.manual_flush = True

    def stream(
        self,
        *,
        language: Any = plugin.NOT_GIVEN,
        conn_options: APIConnectOptions = plugin.DEFAULT_API_CONNECT_OPTIONS,
    ) -> stt.SpeechStream:
        # As the plugin's own ``stream``; a session's language is the one the
        # hearing was built with.
        stream = _Stream(
            stt=self,
            pool=self._pool,
            conn_options=conn_options,
            opts=dataclasses.replace(self._opts),
            vad_instance=None,
        )
        self._streams.add(stream)
        return stream
