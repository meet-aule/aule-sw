import contextvars
from types import SimpleNamespace

import pytest

from aule_agent.providers import EARLY, Early
from aule_agent.usage import Usage


def test_a_session_adds_up_its_model_calls():
    usage = Usage()
    usage.add(SimpleNamespace(prompt_tokens=3466, prompt_cached_tokens=3310, completion_tokens=66))
    usage.add(SimpleNamespace(prompt_tokens=3500, prompt_cached_tokens=0, completion_tokens=40))

    assert usage.summary() == {
        "llm_calls": 2,
        "input_tokens": 6966,
        "cached_input_tokens": 3310,
        "cache_write_tokens": 0,
        "output_tokens": 106,
        "stt_seconds": 0.0,
        "tts_chars": 0,
    }


def test_metrics_without_the_expected_counts_add_nothing_but_the_call():
    usage = Usage()
    usage.add(SimpleNamespace(prompt_tokens=None, completion_tokens=-1))

    assert usage.summary() == {
        "llm_calls": 1,
        "input_tokens": 0,
        "cached_input_tokens": 0,
        "cache_write_tokens": 0,
        "output_tokens": 0,
        "stt_seconds": 0.0,
        "tts_chars": 0,
    }


def test_the_audio_heard_and_the_characters_spoken_add_up():
    usage = Usage()
    usage.add(
        SimpleNamespace(
            prompt_tokens=100, prompt_cached_tokens=0, cache_creation_tokens=90, completion_tokens=5
        )
    )
    usage.heard(SimpleNamespace(audio_duration=12.34))
    usage.heard(SimpleNamespace(audio_duration=0.0))
    usage.heard(SimpleNamespace(audio_duration=None))
    usage.spoke(SimpleNamespace(characters_count=120))
    usage.spoke(SimpleNamespace(characters_count=-3))

    summary = usage.summary()
    assert (summary["cache_write_tokens"], summary["stt_seconds"], summary["tts_chars"]) == (
        90,
        12.3,
        120,
    )


def test_an_early_request_is_paid_like_any_call_and_told_apart_when_its_reply_went_unused():
    usage = Usage()
    used, dropped = Early(), Early()

    def call(early, tokens):
        context = contextvars.copy_context()
        context.run(EARLY.set, early)
        context.run(usage.add, SimpleNamespace(prompt_tokens=tokens, completion_tokens=30))

    call(None, 9000)
    call(used, 9100)
    call(dropped, 9200)
    # Whether a reply was used is known after its call was counted.
    used.used = True

    summary = usage.summary()
    assert (summary["llm_calls"], summary["input_tokens"], summary["output_tokens"]) == (
        3,
        27300,
        90,
    )
    assert (summary["early_calls_dropped"], summary["early_input_tokens_dropped"]) == (1, 9200)


def test_a_homework_photo_read_is_paid_like_a_tutor_call_and_counted_with_them():
    usage = Usage()
    usage.add(SimpleNamespace(prompt_tokens=3466, prompt_cached_tokens=3310, completion_tokens=66))
    # As the Messages API answers: the input apart from what the cache read and wrote.
    usage.looked(
        SimpleNamespace(
            input_tokens=1400,
            output_tokens=21,
            cache_read_input_tokens=None,
            cache_creation_input_tokens=None,
        )
    )
    usage.looked(
        SimpleNamespace(
            input_tokens=100,
            output_tokens=9,
            cache_read_input_tokens=50,
            cache_creation_input_tokens=7,
        )
    )
    # A call that came back with no usage is still a call.
    usage.looked(None)

    assert usage.summary() == {
        "llm_calls": 4,
        "input_tokens": 3466 + 1400 + 157,
        "cached_input_tokens": 3310 + 50,
        "cache_write_tokens": 7,
        "output_tokens": 66 + 21 + 9,
        "stt_seconds": 0.0,
        "tts_chars": 0,
    }


def test_without_early_requests_the_session_reports_what_it_always_did():
    usage = Usage()
    usage.add(SimpleNamespace(prompt_tokens=10, completion_tokens=1))

    assert not [name for name in usage.summary() if name.startswith("early")]


def test_the_provider_that_heard_the_session_goes_with_its_numbers():
    assert "stt" not in Usage().summary()
    assert Usage(stt="deepgram").summary()["stt"] == "deepgram"


def test_a_provider_billed_for_the_audio_it_is_sent_is_reported_as_its_plugin_counts_it():
    now = [100.0]
    usage = Usage(stt="deepgram", clock=lambda: now[0])
    usage.heard(SimpleNamespace(audio_duration=585.04))
    now[0] = 700.0

    assert usage.summary()["stt_seconds"] == 585.0


@pytest.mark.parametrize("provider", ["assemblyai", "openai"])
def test_assemblyai_and_openai_are_reported_for_the_time_the_session_was_open(provider):
    now = [100.0]
    usage = Usage(stt=provider, clock=lambda: now[0])
    # What its plugin tells: the audio of the streams that ended with a final.
    usage.heard(SimpleNamespace(audio_duration=41.5))
    now[0] = 1300.25

    assert usage.summary()["stt_seconds"] == 1200.2
    # The first summary ended the count: the log's line and the report to the
    # platform, made a moment apart, say the same.
    now[0] = 1305.0
    assert usage.summary()["stt_seconds"] == 1200.2
