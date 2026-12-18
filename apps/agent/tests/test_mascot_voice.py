"""Synthetic tones only. No microphone or speech service."""

from dataclasses import replace
from operator import length_hint
from unittest.mock import patch

import numpy as np
import pytest
from livekit import rtc

from aule_agent.config import Settings
from aule_agent.mascot_voice import CHARACTERS, for_session, spoken

SETTINGS = Settings.from_env(
    {
        "LIVEKIT_URL": "ws://localhost:7880",
        "LIVEKIT_API_KEY": "test",
        "LIVEKIT_API_SECRET": "test",
        "ANTHROPIC_API_KEY": "test",
        "AULE_STT": "assemblyai",
        "AULE_TTS": "assemblyai",
        "ASSEMBLYAI_API_KEY": "test",
    }
)


def tone(rate=24_000):
    samples = (10_000 * np.sin(2 * np.pi * 200 * np.arange(rate) / rate)).astype(np.int16)
    return [
        rtc.AudioFrame(part.tobytes(), rate, 1, len(part), userdata={"index": i})
        for i, part in enumerate(np.array_split(samples, 50))
    ]


async def stream(frames):
    for frame in frames:
        yield frame


@pytest.mark.parametrize("language", ["es", "en", "pt"])
async def test_each_mascot_has_a_stable_voice_and_distinct_pitch_at_the_same_pace(language):
    frames = tone()
    heard = {}
    voices = set()
    for mascot in CHARACTERS:
        selected, semitones = for_session(SETTINGS, language, mascot, by_character=True)
        assert for_session(SETTINGS, language, mascot, by_character=True) == (selected, semitones)
        slug = selected.assemblyai_voice_es if language == "es" else selected.tts_voice
        assert slug and slug.startswith("aai-")
        voices.add(slug)
        output = [frame async for frame in spoken(stream(frames), semitones)]
        assert len(output) == len(frames)
        for original, voiced in zip(frames, output, strict=True):
            assert voiced is not original
            assert voiced.userdata == original.userdata
            assert (voiced.sample_rate, voiced.num_channels, voiced.samples_per_channel) == (
                24_000,
                1,
                480,
            )
        samples = np.concatenate([np.frombuffer(frame.data, np.int16) for frame in output])
        heard[mascot] = np.abs(np.fft.rfft(samples)).argmax()
        assert heard[mascot] == pytest.approx(200 * 2 ** (semitones / 12), abs=1)
    assert len(voices) == 4
    assert len(set(heard.values())) == 10
    assert SETTINGS.assemblyai_voice_es is SETTINGS.tts_voice is None
    assert heard["hummingbird"] > heard["axolotl"] > 200
    assert heard["cuy"] > heard["hop"] > heard["miso"] > 200
    assert heard["platypus"] > 200 > heard["velociraptor"] > heard["bao"]
    assert heard["rex"] > 200 > heard["spinosaurus"]


@pytest.mark.parametrize("rate", [16_000, 24_000, 48_000])
async def test_streams_before_the_sentence_ends_and_keeps_the_short_last_frame(rate):
    frames = tone(rate)
    frames.append(rtc.AudioFrame(bytes(94), rate, 1, 47))
    source = iter(frames)
    voice = spoken(stream(source), 1.125)
    first = await anext(voice)
    assert length_hint(source) >= len(frames) - 6
    output = [first, *[frame async for frame in voice]]
    assert [f.samples_per_channel for f in output] == [f.samples_per_channel for f in frames]
    assert output[-1] is not frames[-1]


@pytest.mark.parametrize("choice", [None, "unknown", "aai-bruna", 12, ["cuy"]])
async def test_old_or_unknown_choices_leave_audio_untouched(choice):
    frames = tone()
    settings, pitch = for_session(SETTINGS, "es", choice, by_character=True)
    assert settings is SETTINGS
    assert [f async for f in spoken(stream(frames), pitch)] == frames


def test_shared_voices_and_other_providers_keep_the_original_pitch():
    fixed = replace(SETTINGS, assemblyai_voice_es="aai-ainhoa")
    other = replace(SETTINGS, tts="cartesia", tts_voice="synthetic")
    assert for_session(fixed, "es", "cuy", by_character=False) == (fixed, 2.25)
    assert for_session(fixed, "es", "rex", by_character=False) == (fixed, -2.25)
    assert for_session(other, "en", "cuy", by_character=True) == (other, 2.25)
    assert for_session(SETTINGS, "fr", "cuy", by_character=True) == (SETTINGS, 2.25)


async def test_stereo_or_a_rate_change_keeps_the_originals_in_order():
    stereo = rtc.AudioFrame(bytes(1920), 24_000, 2, 480)
    for frames in ([stereo] * 10, [*tone()[:2], *tone(48_000)]):
        assert [f async for f in spoken(stream(frames), 0.875)] == frames


async def test_an_unavailable_filter_preserves_the_buffered_audio_and_rest_of_the_line():
    frames = tone()
    with patch("aule_agent.mascot_voice._Pitch.push", side_effect=[None, ValueError()]):
        assert [f async for f in spoken(stream(frames), -1.125)] == frames
