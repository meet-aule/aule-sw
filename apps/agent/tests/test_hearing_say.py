"""What ``evals/hearing/say.py`` does without a voice: the files it reads, how
it frames a clip for the hearing check, and that it calls nothing unless told
to. No network.
"""

import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from livekit import rtc

HEARING = Path(__file__).resolve().parents[1] / "evals" / "hearing"
SPEC = importlib.util.spec_from_file_location("hearing_say", HEARING / "say.py")
say = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(say)


def test_a_clip_has_the_silence_of_a_talk_button_around_it() -> None:
    said = b"\x10\x00" * 160
    clip = say.with_silence(said)
    lead, tail = int(say.RATE * say.LEAD) * 2, int(say.RATE * say.TAIL) * 2
    assert clip[:lead] == bytes(lead)
    assert clip[lead : lead + len(said)] == said
    assert clip[lead + len(said) :] == bytes(tail)


def test_a_voice_at_the_rate_of_the_hearing_is_kept_as_it_is() -> None:
    samples = b"\x10\x00" * 320
    assert say.at_hearing_rate(rtc.AudioFrame(samples, say.RATE, 1, 320)) == samples


def test_a_voice_at_another_rate_is_brought_to_the_rate_of_the_hearing() -> None:
    # A tenth of a second at the 24 kHz the voice is given in.
    heard = say.at_hearing_rate(rtc.AudioFrame(bytes(2 * 2400), 24_000, 1, 2400))
    assert len(heard) % 2 == 0
    assert 1_200 <= len(heard) // 2 <= 1_700


def test_the_number_answers_kept_here_can_be_read() -> None:
    for name in ("numbers.es.json", "numbers.en.json"):
        voices, phrases = say.load(HEARING / name)
        assert voices and len(set(voices)) == len(voices)
        assert phrases and len(set(phrases)) == len(phrases)


@pytest.mark.parametrize(
    "spec",
    [
        {"voices": ["aai-constanza"], "phrases": []},
        {"voices": [], "phrases": ["dos"]},
        {"phrases": [3]},
    ],
)
def test_a_file_that_says_nothing_is_refused(tmp_path: Path, spec: dict[str, object]) -> None:
    path = tmp_path / "phrases.json"
    path.write_text(json.dumps(spec), encoding="utf-8")
    with pytest.raises(SystemExit):
        say.load(path)


async def test_without_live_it_says_what_it_would_do_and_calls_nothing(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    clips = tmp_path / "clips.json.gz"
    args = SimpleNamespace(
        phrases=HEARING / "numbers.en.json",
        clips=clips,
        tts="assemblyai",
        language="en",
        live=False,
    )
    assert await say.run(args) == 0
    manifest = json.loads(capsys.readouterr().out)
    assert manifest["live"] is False
    assert manifest["clips"] == len(manifest["voices"]) * manifest["phrases"]
    assert not clips.exists()
