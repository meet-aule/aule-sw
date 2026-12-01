"""The end of a talk-button turn on LiveKit's own session, for the two kinds
of hearing: one that writes a turn's final transcript by itself (Deepgram) and
one that writes it only when the commit asks (LiveKit's ``manual_flush``:
AssemblyAI with manual turns). The session, the worker's handlers and the
tutor's ``stt_node`` are the real ones, driven by the hearing check
(``evals/hearing/check.py``); only the hearing is stood in for. No network.
"""

import asyncio
import base64
import gzip
import importlib.util
import json
import time
from collections import deque
from pathlib import Path
from types import SimpleNamespace

import pytest
from fakes import FakeVAD
from livekit.agents import AgentSession, APIConnectionError, APIConnectOptions, stt, vad
from livekit.agents.language import LanguageCode

from aule_agent import worker

SPEC = importlib.util.spec_from_file_location(
    "hearing_check", Path(__file__).resolve().parents[1] / "evals" / "hearing" / "check.py"
)
check = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(check)

# A third of a second of the button held: no sound for the first kind of
# stand-in, which does not listen, and a level one for the second.
SILENCE = bytes(check.RATE // 3 * 2)
SOUND = b"\x10\x00" * (check.RATE // 3)
BOUND_MS = worker.COMMIT_TRANSCRIPT_TIMEOUT_SECONDS * 1000


def final(text: str) -> stt.SpeechEvent:
    return stt.SpeechEvent(
        type=stt.SpeechEventType.FINAL_TRANSCRIPT,
        alternatives=[stt.SpeechData(language=LanguageCode("es"), text=text, confidence=0.7)],
    )


class Stream(stt.RecognizeStream):
    def __init__(self, hearing: "Hearing") -> None:
        # One try: a stand-in that fails is not asked again and again.
        super().__init__(stt=hearing, conn_options=APIConnectOptions(max_retry=0))
        self._hearing = hearing

    async def _run(self) -> None:
        if self._hearing.unreachable:
            raise APIConnectionError("synthetic")
        answered = False
        async for item in self._input_ch:
            flushed = isinstance(item, self._FlushSentinel)
            if self._hearing.capabilities.manual_flush:
                # Nothing before it is asked: no start of speech, no interim.
                # Then one final for each flush, empty when nothing was said.
                if flushed and (text := self._hearing.turns.popleft()) is not None:
                    await asyncio.sleep(self._hearing.answers_after)
                    self._event_ch.send_nowait(final(text))
            elif not flushed and not answered and item.data.tobytes().strip(b"\0"):
                # By itself, as soon as it hears a sound.
                answered = True
                self._event_ch.send_nowait(final(self._hearing.turns.popleft()))


class Hearing(stt.STT):
    """Writes each turn's final transcript: when flushed (``manual_flush``),
    or by itself at the turn's first sound. ``None`` is a final that never
    comes."""

    def __init__(self, turns: list[str | None], *, manual_flush: bool) -> None:
        super().__init__(
            capabilities=stt.STTCapabilities(
                streaming=True, interim_results=True, manual_flush=manual_flush
            )
        )
        self.turns = deque(turns)
        self.answers_after = 0.05
        self.unreachable = False

    async def _recognize_impl(self, buffer, **options) -> stt.SpeechEvent:
        raise NotImplementedError

    def stream(self, **options) -> Stream:
        return Stream(self)


async def session(hearing: Hearing, clips: list[tuple[str, bytes]]) -> list[dict]:
    detector = FakeVAD(SimpleNamespace(speaker=SimpleNamespace(vad_streams=[])))
    return await check.hear(hearing, detector, "es", "synthetic", clips, pause=0.0)


async def heard(hearing: Hearing, clips: list[tuple[str, bytes]]) -> list[dict]:
    return [row for row in await session(hearing, clips) if row["kind"] == "clip"]


async def test_a_short_answer_is_heard_when_its_final_comes_only_once_asked(capsys):
    # The voice detector heard no speech and the hearing said nothing while
    # the button was down: with a hearing that finalizes by itself that is a
    # turn with every word in, committed at once. Here the «Sí» is still to come.
    (row,) = await heard(Hearing(["Sí."], manual_flush=True), [("Sí.", SILENCE)])

    assert (row["heard"], row["from"], row["right"]) == ("Sí.", "final", True)
    # The commit waited for the final and no longer.
    assert 0 <= row["final_ms"] <= row["complete_ms"] < BOUND_MS / 2
    assert row["confidence"] == 0.7
    assert json.loads(capsys.readouterr().out) == row


async def test_a_tap_with_nothing_said_ends_with_the_empty_final_not_the_clock():
    (row,) = await heard(Hearing([""], manual_flush=True), [("", SILENCE)])

    assert (row["heard"], row["from"], row["final_ms"]) == ("", "nothing", None)
    assert row["complete_ms"] < BOUND_MS / 2


async def test_a_final_that_never_comes_is_waited_for_no_longer_than_the_bound():
    rows = await heard(
        Hearing([None, "Dos."], manual_flush=True), [("Dos.", SILENCE), ("Dos.", SILENCE)]
    )

    lost, next_turn = rows
    assert (lost["heard"], lost["from"]) == ("", "nothing")
    assert BOUND_MS <= lost["complete_ms"] < BOUND_MS + 400
    # The next press is a turn of its own.
    assert (next_turn["heard"], next_turn["right"]) == ("Dos.", True)


async def test_a_hearing_that_finalizes_by_itself_is_committed_at_once():
    rows = await heard(
        Hearing(["Tres cuartos.", "Doce."], manual_flush=False),
        [("Tres cuartos.", SOUND), ("Dos.", SOUND)],
    )

    assert [(row["heard"], row["from"], row["right"]) for row in rows] == [
        ("Tres cuartos.", "final", True),
        ("Doce.", "final", False),
    ]
    for row in rows:
        # The final came while the button was down: nothing was waited for.
        assert row["final_ms"] < 0 <= row["complete_ms"] < 200


async def test_with_the_microphone_open_the_voice_detector_asks_for_the_final():
    # No button: LiveKit itself flushes a ``manual_flush`` hearing when the
    # voice detector hears the end of speech, and the turn is the final's.
    world = SimpleNamespace(speaker=SimpleNamespace(vad_streams=[]))
    listener = check.Listener("es", check.Stopwatch())
    session = AgentSession(
        stt=Hearing(["Tres cuartos."], manual_flush=True),
        vad=FakeVAD(world),
        turn_handling={**worker.TURNS, "turn_detection": "vad"},
        stt_context_options=worker.HEARING_CONTEXT,
    )
    session.input.audio = check.Microphone()

    def detected(kind: vad.VADEventType, **lasted: float) -> None:
        world.speaker.vad_streams[-1].emit(
            vad.VADEvent(
                type=kind,
                samples_index=0,
                timestamp=time.time(),
                speech_duration=lasted.get("speech", 0.0),
                silence_duration=lasted.get("silence", 0.0),
            )
        )

    await session.start(listener, record=False)
    try:
        async with asyncio.timeout(5):
            while not world.speaker.vad_streams:
                await asyncio.sleep(0.01)
            detected(vad.VADEventType.START_OF_SPEECH, speech=0.12)
            await asyncio.sleep(0.3)
            assert listener.turns.empty()
            detected(vad.VADEventType.END_OF_SPEECH, speech=0.3, silence=0.55)
            assert await listener.turns.get() == "Tres cuartos."
    finally:
        await session.aclose()


async def test_a_hearing_that_cannot_be_reached_is_told_apart_from_one_that_heard_nothing():
    hearing = Hearing(["Sí."], manual_flush=True)
    hearing.unreachable = True

    row, told = await session(hearing, [("Sí.", SILENCE)])
    told |= {"stt_seconds": 0.4, "audio_reported_seconds": 0.0}

    assert (row["heard"], row["from"]) == ("", "nothing")
    # The error's type only, never what it carried.
    assert told["failures"] and set(told["failures"]) == {"APIConnectionError"}
    assert check.summary([row, told])["hearing_failures"] == len(told["failures"])


@pytest.mark.parametrize(
    ("said", "heard_as", "same"),
    [
        ("Dos.", "2", True),
        ("Dos.", "Dos. Dos.", True),
        ("Dos.", "Doce.", False),
        ("Dieciséis.", "dieciseis", True),
        ("Tres cuartos.", "3/4", True),
        ("Tres cuartos.", "tres cuartos", True),
        ("Tres cuartos.", "Tres cuatro.", False),
        ("Quince veinteavos.", "15 veinteavos", True),
        ("Un medio.", "medio", False),
        ("No sé.", "No se", True),
        ("Sí.", "", False),
    ],
)
def test_what_was_heard_is_compared_as_the_agent_reads_numbers(said, heard_as, same):
    assert (check.meaning(said, "es") == check.meaning(heard_as, "es")) is same


def clips_file(folder: Path, clips: dict[str, bytes]) -> Path:
    path = folder / "clips.json.gz"
    encoded = {key: base64.b64encode(samples).decode() for key, samples in clips.items()}
    path.write_bytes(gzip.compress(json.dumps({"clips": encoded}).encode()))
    return path


def arguments(path: Path, **given) -> SimpleNamespace:
    options = {
        "stt": "assemblyai",
        "language": "es",
        "only": [],
        "limit": None,
        "pause": 0.0,
        "at_once": 2,
        "live": False,
        "dispatch_hearing": None,
    }
    return SimpleNamespace(clips=path, **{**options, **given})


async def test_without_live_it_says_what_it_would_run_and_builds_nothing(
    tmp_path, monkeypatch, capsys
):
    def build(settings, language):
        raise AssertionError("built the hearing")

    monkeypatch.setattr(check.providers, "build_stt", build)
    path = clips_file(tmp_path, {"a|Sí.": SILENCE, "a|Dos.": SILENCE, "b|Sí.": SILENCE})

    assert await check.run(arguments(path, only=["Sí."])) == 0

    (manifest,) = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert manifest["kind"] == "manifest" and manifest["live"] is False
    assert (manifest["hearing"], manifest["clips"], manifest["voices"]) == ("assemblyai", 2, 2)
    assert (manifest["worker"], manifest["dispatch"]) == ("assemblyai", {})
    # The words AssemblyAI is told to expect, in Spanish.
    assert manifest["key_terms"] == 28


@pytest.mark.parametrize(
    ("named", "key", "hears", "key_terms"),
    [
        # A family's hearing, as the worker takes it from a dispatch.
        ("assemblyai", "synthetic", "assemblyai", 28),
        # Without that provider's key, or with a name no family can be given: the worker's own.
        ("assemblyai", None, "deepgram", 0),
        ("openai", "synthetic", "deepgram", 0),
    ],
)
async def test_a_dispatch_names_the_hearing_as_the_worker_would_take_it(
    tmp_path, monkeypatch, capsys, named, key, hears, key_terms
):
    monkeypatch.setattr(check.providers, "build_stt", lambda settings, language: 1 / 0)
    monkeypatch.delenv("ASSEMBLYAI_API_KEY", raising=False)
    monkeypatch.delenv("DEEPGRAM_API_KEY", raising=False)
    if key:
        monkeypatch.setenv("ASSEMBLYAI_API_KEY", key)
        monkeypatch.setenv("OPENAI_API_KEY", key)
    path = clips_file(tmp_path, {"a|Sí.": SILENCE})
    asked = arguments(path, stt="deepgram", dispatch_hearing=named)

    def replace(given: SimpleNamespace, **changed) -> SimpleNamespace:
        return SimpleNamespace(**{**vars(given), **changed})

    assert await check.run(asked) == 0

    (manifest,) = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert (manifest["hearing"], manifest["worker"]) == (hears, "deepgram")
    assert (manifest["dispatch"], manifest["key_terms"]) == ({"hearing": named}, key_terms)
    if hears == "deepgram":
        # Live, the key asked for is that of the provider that would hear.
        assert await check.run(replace(asked, live=True)) == 2
        assert capsys.readouterr().err.strip() == "DEEPGRAM_API_KEY is not set"


async def test_live_without_the_providers_key_calls_nothing(tmp_path, monkeypatch, capsys):
    def build(settings, language):
        raise AssertionError("built the hearing")

    monkeypatch.setattr(check.providers, "build_stt", build)
    monkeypatch.delenv("ASSEMBLYAI_API_KEY", raising=False)

    assert await check.run(arguments(clips_file(tmp_path, {"a|Sí.": SILENCE}), live=True)) == 2
    assert capsys.readouterr().err.strip() == "ASSEMBLYAI_API_KEY is not set"


async def test_a_live_run_hears_each_voice_in_a_session_of_its_own_and_sums_up(
    tmp_path, monkeypatch, capsys
):
    built = []

    def build(settings, language):
        # Each session's turns, in the file's order.
        built.append((settings.stt, language))
        return Hearing(["Sí.", "Doce."], manual_flush=True)

    from livekit.plugins import silero

    monkeypatch.setattr(check.providers, "build_stt", build)
    monkeypatch.setattr(
        silero.VAD,
        "load",
        lambda **options: FakeVAD(SimpleNamespace(speaker=SimpleNamespace(vad_streams=[]))),
    )
    monkeypatch.setenv("ASSEMBLYAI_API_KEY", "key-synthetic")
    path = clips_file(
        tmp_path, {"a|Sí.": SILENCE, "a|Dos.": SILENCE, "b|Sí.": SILENCE, "b|Dos.": SILENCE}
    )

    assert await check.run(arguments(path, live=True)) == 0

    printed = capsys.readouterr()
    # The key is the plugin's to read: it is in nothing the check prints.
    assert "key-synthetic" not in printed.out + printed.err
    manifest, *rows, summary = [json.loads(line) for line in printed.out.splitlines()]
    assert built == [("assemblyai", "es")] * 2
    told = [row for row in rows if row["kind"] == "session"]
    rows = [row for row in rows if row["kind"] == "clip"]
    # Each voice's session is counted as the worker counts AssemblyAI's: the
    # time its connection was open, whatever the plugin says it was sent.
    assert sorted(row["voice"] for row in told) == ["a", "b"]
    for row in told:
        assert row["stt_seconds"] >= 0.6 and row["audio_reported_seconds"] == 0.0
    assert summary["stt_seconds"] == round(sum(row["stt_seconds"] for row in told), 1)
    assert summary["audio_reported_seconds"] == 0.0
    assert sorted((row["voice"], row["said"], row["heard"]) for row in rows) == [
        ("a", "Dos.", "Doce."),
        ("a", "Sí.", "Sí."),
        ("b", "Dos.", "Doce."),
        ("b", "Sí.", "Sí."),
    ]
    assert (summary["clips"], summary["right"], summary["errors"]) == (4, 2, 0)
    assert (summary["from_final"], summary["from_interim"], summary["nothing"]) == (4, 0, 0)
    assert (summary["finals_after_commit"], summary["hearing_failures"]) == (0, 0)
    assert summary["complete_ms_p50"] <= summary["complete_ms_p90"] <= summary["complete_ms_max"]
    # Every final was given 0.7: under the second line and the third, not the first.
    assert summary["confidence_under"] == {
        "0.6": {"wrong": "0/2", "right": "0/2"},
        "0.8": {"wrong": "2/2", "right": "2/2"},
        "0.9": {"wrong": "2/2", "right": "2/2"},
    }
