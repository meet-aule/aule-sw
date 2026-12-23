import json

import pytest

from aule_agent.config import (
    DEFAULT_SPANISH_TUTOR_VOICE,
    SPANISH_TUTOR_VOICES,
    VOICE_BY_CHARACTER,
    ConfigError,
    Settings,
    build_commit,
)
from aule_agent.events import contracts_dir

COMPLETE = {
    "LIVEKIT_URL": "ws://127.0.0.1:7880",
    "LIVEKIT_API_KEY": "key",
    "LIVEKIT_API_SECRET": "secret",
    "ANTHROPIC_API_KEY": "sk-test",
    "AULE_STT": "assemblyai",
    "ASSEMBLYAI_API_KEY": "aai",
    "AULE_TTS": "cartesia",
    "CARTESIA_API_KEY": "car",
}


def test_reads_a_complete_environment_with_defaults():
    settings = Settings.from_env(COMPLETE)

    assert settings.agent_name == "aule-tutor"
    assert (settings.stt, settings.tts) == ("assemblyai", "cartesia")
    assert settings.language == "es"
    assert settings.session_max_minutes == 15
    assert settings.break_minutes == 5
    assert settings.tts_voice is None
    assert settings.krisp is None


@pytest.mark.parametrize(
    ("worker_limit", "primary_limit", "expected"),
    [(None, None, 15), (None, 90, 90), ("", 1, 1), ("12", 90, 12), ("25", None, 25)],
)
def test_only_primary_sessions_inherit_the_platform_limit_when_the_worker_has_none(
    worker_limit, primary_limit, expected
):
    env = (
        COMPLETE if worker_limit is None else {**COMPLETE, "AULE_SESSION_MAX_MINUTES": worker_limit}
    )
    assert (
        Settings.from_env(env, primary_limit_minutes=primary_limit).session_max_minutes == expected
    )


@pytest.mark.parametrize(
    ("key", "url", "problem"),
    [
        ("short", "https://agent.example", "AULE_PLATFORM_KEY must contain 32 bytes in hex"),
        ("ab" * 32, "http://127.0.0.1:8091", "AULE_PLATFORM_KEY requires an https"),
        ("ab" * 32, "", "AULE_PLATFORM_KEY requires an https"),
    ],
)
def test_the_edges_key_goes_only_over_https(key, url, problem):
    with pytest.raises(ConfigError, match=problem):
        Settings.from_env({**COMPLETE, "AULE_PLATFORM_KEY": key, "AULE_PLATFORM_URL": url})
    Settings.from_env(
        {**COMPLETE, "AULE_PLATFORM_KEY": "ab" * 32, "AULE_PLATFORM_URL": "https://agent.example"}
    )


@pytest.mark.parametrize(
    ("value", "expected"),
    [("", None), ("0", None), ("1", "noise"), ("True", "noise"), ("voices", "voices")],
)
def test_krisp_takes_out_noise_or_the_voices_behind_too(value, expected):
    settings = Settings.from_env({**COMPLETE, "AULE_KRISP_NOISE_CANCELLATION": value})
    assert settings.krisp == expected


def test_reports_every_problem_at_once():
    with pytest.raises(ConfigError) as error:
        Settings.from_env(
            {
                "AULE_STT": "deepgram",
                "AULE_SESSION_MAX_MINUTES": "0",
                "AULE_BREAK_MINUTES": "60",
                "AULE_KRISP_NOISE_CANCELLATION": "voice",
            }
        )

    message = str(error.value)
    for expected in (
        "AULE_TTS must be one of",
        "LIVEKIT_URL is not set",
        "ANTHROPIC_API_KEY is not set",
        "DEEPGRAM_API_KEY is not set",
        "AULE_SESSION_MAX_MINUTES",
        "AULE_BREAK_MINUTES",
        "AULE_KRISP_NOISE_CANCELLATION",
    ):
        assert expected in message


def test_requires_the_key_of_the_chosen_provider_only():
    env = {**COMPLETE, "AULE_TTS": "openai"}

    with pytest.raises(ConfigError, match="^OPENAI_API_KEY is not set$"):
        Settings.from_env(env)


def test_a_blank_key_counts_as_missing():
    with pytest.raises(ConfigError, match="CARTESIA_API_KEY is not set"):
        Settings.from_env({**COMPLETE, "CARTESIA_API_KEY": "  "})


def test_rejects_an_unsupported_language():
    with pytest.raises(ConfigError, match="AULE_LANGUAGE"):
        Settings.from_env({**COMPLETE, "AULE_LANGUAGE": "fr"})


def test_each_gate_is_configured_by_its_key_and_no_key_is_shown():
    assert not Settings.from_env(COMPLETE).gates_complete
    assert not Settings.from_env({**COMPLETE, "OPENAI_API_KEY": "sk-secret"}).gates_complete
    assert not Settings.from_env({**COMPLETE, "TYPESAFE_API_KEY": "ts-secret"}).gates_complete

    settings = Settings.from_env(
        {**COMPLETE, "OPENAI_API_KEY": " sk-secret ", "TYPESAFE_API_KEY": "ts-secret"}
    )

    assert settings.gates_complete
    assert (settings.openai_api_key, settings.typesafe_api_key) == ("sk-secret", "ts-secret")
    assert "secret" not in repr(settings)


def test_assemblyai_speaks_with_the_key_it_also_hears_with():
    # The STT key doubles as the TTS key, so choosing assemblyai for speech
    # needs nothing beyond what hearing already required.
    settings = Settings.from_env({**COMPLETE, "AULE_TTS": "assemblyai"})

    assert settings.tts == "assemblyai"


def test_the_team_console_default_is_a_mode_and_never_a_provider_id():
    catalog = json.loads((contracts_dir() / "speech/spanish-tutor-voices.json").read_text())
    assert catalog["default"] == VOICE_BY_CHARACTER
    assert {voice["id"] for voice in catalog["voices"]} == {
        VOICE_BY_CHARACTER,
        *SPANISH_TUTOR_VOICES,
    }
    assert DEFAULT_SPANISH_TUTOR_VOICE in SPANISH_TUTOR_VOICES
    assert VOICE_BY_CHARACTER not in SPANISH_TUTOR_VOICES


def test_invalid_spanish_voice_is_reported_when_assemblyai_is_the_voice_provider():
    env = {**COMPLETE, "AULE_ASSEMBLYAI_VOICE_ES": "unknown"}
    with pytest.raises(ConfigError, match="AULE_ASSEMBLYAI_VOICE_ES"):
        Settings.from_env({**env, "AULE_TTS": "assemblyai"})
    assert Settings.from_env(env).tts == "cartesia"


def test_push_to_talk_is_off_unless_turned_on():
    assert Settings.from_env(COMPLETE).push_to_talk is False
    assert Settings.from_env({**COMPLETE, "AULE_PUSH_TO_TALK": "1"}).push_to_talk is True
    assert Settings.from_env({**COMPLETE, "AULE_PUSH_TO_TALK": "true"}).push_to_talk is True
    assert Settings.from_env({**COMPLETE, "AULE_PUSH_TO_TALK": "no"}).push_to_talk is False


async def test_jev_reads_first_only_when_turned_on_and_the_gates_get_it_then(monkeypatch):
    from aule_agent.safety import build_gates

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    keyed = {**COMPLETE, "OPENAI_API_KEY": "sk-test", "TYPESAFE_API_KEY": "ts-test"}
    assert Settings.from_env(keyed).jev_first_reading is False
    off = build_gates(Settings.from_env(keyed))
    on = build_gates(Settings.from_env({**keyed, "AULE_JEV_FIRST_READING": "on"}))
    assert off._second_opinion._jev is None
    assert on._second_opinion._jev is not None
    await off.close()
    await on.close()


def test_practice_intent_reading_uses_the_engines_switch():
    assert Settings.from_env(COMPLETE).jev_intent
    assert not Settings.from_env({**COMPLETE, "AULE_JEV_INTENT": "0"}).jev_intent
    with pytest.raises(ConfigError, match="AULE_JEV_INTENT"):
        Settings.from_env({**COMPLETE, "AULE_JEV_INTENT": "off"})


def test_the_notes_stay_in_the_system_prompt_unless_moved_after_the_history():
    assert Settings.from_env(COMPLETE).notes_after_history is False
    assert Settings.from_env({**COMPLETE, "AULE_NOTES_AFTER_HISTORY": "1"}).notes_after_history


def test_no_reply_is_asked_before_the_gates_decide_unless_turned_on():
    assert Settings.from_env(COMPLETE).early_reply is False
    assert Settings.from_env({**COMPLETE, "AULE_EARLY_REPLY": "1"}).early_reply is True
    assert Settings.from_env({**COMPLETE, "AULE_EARLY_REPLY": "off"}).early_reply is False


def test_no_reply_goes_to_the_voice_before_the_output_gate_passed_it_unless_turned_on():
    assert Settings.from_env(COMPLETE).voice_ahead is False
    assert Settings.from_env({**COMPLETE, "AULE_VOICE_AHEAD": "1"}).voice_ahead is True
    assert Settings.from_env({**COMPLETE, "AULE_VOICE_AHEAD": "no"}).voice_ahead is False


def test_the_moderation_key_is_also_the_speech_key_when_openai_speaks():
    settings = Settings.from_env({**COMPLETE, "AULE_TTS": "openai", "OPENAI_API_KEY": "sk"})

    assert settings.tts == "openai"
    assert settings.openai_api_key == "sk"


def test_a_blank_gate_key_means_no_gate_and_a_broken_one_is_a_problem():
    blank = Settings.from_env({**COMPLETE, "OPENAI_API_KEY": " ", "TYPESAFE_API_KEY": ""})
    assert (blank.openai_api_key, blank.typesafe_api_key) == (None, None)

    with pytest.raises(ConfigError) as error:
        Settings.from_env(
            {**COMPLETE, "OPENAI_API_KEY": "sk test", "TYPESAFE_API_KEY": "ts\x00test"}
        )
    assert "OPENAI_API_KEY must not contain" in str(error.value)
    assert "TYPESAFE_API_KEY must not contain" in str(error.value)
    assert "sk test" not in str(error.value)


def test_the_tutor_model_answers_with_text_not_only_thinking(monkeypatch):
    # On a model that thinks by default, the thinking counts against the reply
    # ceiling and can leave no text: every call must turn it off or keep it
    # between tool calls.
    from livekit.plugins import anthropic

    from aule_agent import providers

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    seen = {}
    monkeypatch.setattr(anthropic.LLM, "chat", lambda self, **kwargs: seen.update(kwargs))

    # Haiku 5.5, the default, speaks with no thinking at all.
    haiku = providers.build_llm(Settings.from_env(COMPLETE))
    haiku.chat(chat_ctx=None)
    assert seen["extra_kwargs"]["thinking"] == {"type": "disabled"}
    assert haiku._opts.max_tokens == providers.MAX_REPLY_TOKENS

    # Sonnet 5.5 thinks only between tool calls, under the same reply ceiling.
    seen.clear()
    on_sonnet = Settings.from_env({**COMPLETE, "AULE_LLM_MODEL": "claude-sonnet-5-5"})
    sonnet = providers.build_llm(on_sonnet)
    sonnet.chat(chat_ctx=None)
    assert seen["extra_kwargs"]["thinking"] == {"type": "between_tools"}
    assert sonnet._opts.max_tokens == providers.MAX_REPLY_TOKENS

    seen.clear()
    other = Settings.from_env({**COMPLETE, "AULE_LLM_MODEL": "claude-opus-5-5"})
    built = providers.build_llm(other)
    built.chat(chat_ctx=None)
    assert "extra_kwargs" not in seen
    assert built._opts.max_tokens == providers.MAX_TOKENS_WITH_THINKING


def test_the_commit_is_the_one_the_image_was_given_or_unknown():
    assert build_commit({}) == "unknown"
    assert build_commit({"AULE_COMMIT": " 0123456789ab "}) == "0123456789ab"
    assert build_commit({"AULE_COMMIT": "a" * 40}) == "a" * 40
    for odd in ("abc12", "0123456789AB", '"><script>', "0123456789ab-dirty", "a" * 41):
        assert build_commit({"AULE_COMMIT": odd}) == "unknown", odd
