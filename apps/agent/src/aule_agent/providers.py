"""Build the speech and language models a session uses from the settings.

Plugins are imported inside each branch so a worker only loads the providers
it is configured for. Each plugin reads its own key from the environment;
``config`` has already checked that it is there.
"""

import contextvars
import json
import logging
import os
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from livekit.agents import inference, llm, stt, tts

from . import answers
from .config import DEFAULT_SPANISH_TUTOR_VOICE, STT_KEYS, Settings, dispatched
from .events import contracts_dir

logger = logging.getLogger("aule.agent.providers")

# Replies are spoken, so a long one is a bug: keep the model from producing it.
# The whole reply is generated before any of it is spoken (the output gate
# buffers it), so the ceiling also bounds the wait to the first word. It has to
# leave room for a full two-sentence reply: a reply cut by the ceiling is spoken
# cut.
MAX_REPLY_TOKENS = 300

# Models whose thinking is on by default and counts against ``max_tokens``. With
# a ceiling this low the thinking alone can use all of it and the reply comes
# back with no text at all, so the tutor says nothing. Each is told how not to
# think before it speaks: Sonnet 5.5 refuses "disabled" and thinks only between
# tool calls, which also halves the time to the reply; Haiku 5.5 takes
# "disabled" at its default effort.
SPOKEN_THINKING = {
    "claude-sonnet-5-5": {"type": "between_tools"},
    "claude-haiku-5-5": {"type": "disabled"},
}
# Any other model keeps its own thinking and gets room for it.
MAX_TOKENS_WITH_THINKING = 1024

# Models that take a system message in the middle of the conversation
# (skill shared/prompt-caching.md; any other answers 400). On them, with
# AULE_NOTES_AFTER_HISTORY, what changes between turns can go there, after the
# cached history; otherwise it stays at the end of the system prompt.
SYSTEM_MESSAGES = ("claude-sonnet-5-5",)
EPHEMERAL = {"type": "ephemeral"}


@dataclass(frozen=True)
class Prompt:
    """What the tutor's model is told, from what changes least to what
    changes most: the rules (how to teach, the screen, the checking tools),
    the student's own part (what is known of them, the plan, the tone), and
    the notes of the moment (the supervisor's guidance, the engine's rules
    for talk, and after them the output-language rule, the last instruction
    of every request), which may change between any two turns."""

    rules: str
    student: str = ""
    notes: str = ""

    @property
    def system(self) -> str:
        """The rules and the student's part as one text: what the cache keeps."""
        student = self.student.strip()
        return f"{self.rules}\n\n{student}" if student else self.rules

    @property
    def text(self) -> str:
        """All of it as one text, in that order: the instructions as the
        tutor holds them and LiveKit hands them to the plugin."""
        notes = self.notes.strip()
        return f"{self.system}\n\n{notes}" if notes else self.system


# The prompt of the request being made. The tutor sets it before it asks the
# model; the plugin's stream task, created then, inherits it.
REQUEST: contextvars.ContextVar[Prompt | None] = contextvars.ContextVar(
    "aule_request", default=None
)
# Set while the tutor warms the prompt cache (``PromptLayout``).
WARMING: contextvars.ContextVar[bool] = contextvars.ContextVar("aule_warming", default=False)
# Told, for the request being made, as soon as the model begins a tool call,
# before it writes the call's arguments. The plugin only hands the call over
# once they are all written. Set like ``REQUEST``.
TOOL_STARTED: contextvars.ContextVar[Callable[[], None] | None] = contextvars.ContextVar(
    "aule_tool_started", default=None
)
# The tools whose call is not told so: no line is said while one works, since
# what follows it at once is a fixed line (the farewell after ``end_session``).
SILENT_TOOLS = frozenset({"end_session"})
# Told, for the request being made, when the model declines it
# (``stop_reason: "refusal"``), with the decline's category ("none" when it
# names none). The plugin drops the stop reason, so whatever text came before
# the decline would otherwise be said as a reply. Set like ``REQUEST``.
DECLINED: contextvars.ContextVar[Callable[[str], None] | None] = contextvars.ContextVar(
    "aule_declined", default=None
)


@dataclass
class Early:
    """A request made for a turn the input gates are still judging
    (AULE_EARLY_REPLY), and whether the tutor took its reply. Its tokens are
    paid either way (``usage``)."""

    used: bool = False


# Set, for a request made before the input gates let its turn through, to what
# is known of it. Set like ``REQUEST``.
EARLY: contextvars.ContextVar[Early | None] = contextvars.ContextVar("aule_early", default=None)


def _plain(block: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in block.items() if key != "cache_control"}


def _marked(block: dict[str, Any]) -> dict[str, Any]:
    return {**block, "cache_control": EPHEMERAL}


def layout(
    request: dict[str, Any],
    prompt: Prompt | None,
    previous: list[dict[str, Any]] | None = None,
    *,
    system_messages: bool,
    mark_newest: bool = True,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """The request as it is sent, laid out for the prompt cache, and its
    messages as the next request will find them.

    The cache is a prefix match over tools, system and messages, in that
    order (skill shared/prompt-caching.md). So the tools come first,
    unchanged and unmarked. The instructions, when they are the prompt's
    text, become two system blocks, the rules and the student's part, each
    marked: the rules are the same for every session of their kind, the
    student's part for the whole session but for a late plan. The history
    only grows: a marker on the last block of the newest message from the
    user's side writes it, and one on the message that ended the previous
    request reads it back. The notes, which end the instructions, are read
    fresh for each request and sent last, unmarked and not kept: a last
    system block, where they always were, or with ``system_messages`` a
    system message after the history, which a change of them then leaves
    cached too. Either way nothing comes after them, so the output-language
    rule that ends them stays the last instruction. Instructions that are
    not the prompt's text go as they are, marked at their end. ``tool_choice``
    is the same on every call, as a change of it would drop the cached
    history. At most four markers. Without ``mark_newest`` the newest
    message from the user's side is not marked, so nothing of it is
    written to the cache.
    """
    out = dict(request)
    messages = [
        {
            "role": message["role"],
            "content": (
                [{"type": "text", "text": content}]
                if isinstance(content := message["content"], str)
                else [_plain(block) for block in content]
            ),
        }
        for message in request.get("messages") or []
    ]
    kept = [dict(message, content=list(message["content"])) for message in messages]

    system = [_plain(block) for block in request.get("system") or []]
    notes = ""
    if prompt is not None and [block.get("text") for block in system] == [prompt.text]:
        system = [{"type": "text", "text": prompt.rules}]
        if prompt.student.strip():
            system.append({"type": "text", "text": prompt.student.strip()})
        system = [_marked(block) for block in system]
        notes = prompt.notes.strip()
    elif system:
        # Not the tutor's prompt: sent whole, its notes (if any) in it.
        system[-1] = _marked(system[-1])

    users = [index for index, message in enumerate(messages) if message["role"] == "user"]
    if users and mark_newest:
        newest = messages[users[-1]]["content"]
        # Not on a camera frame: it rides in this turn only, and the next
        # request would not find the history it is part of.
        texts = [index for index, block in enumerate(newest) if block.get("type") != "image"]
        if texts:
            newest[texts[-1]] = _marked(newest[texts[-1]])
    if previous and len(previous) <= len(kept) and kept[: len(previous)] == previous:
        end = len(previous) - 1
        if not users or end != users[-1]:
            ending = messages[end]["content"]
            ending[-1] = _marked(ending[-1])

    if notes and system_messages and messages and messages[-1]["role"] == "user":
        messages.append({"role": "system", "content": notes})
    elif notes:
        system.append({"type": "text", "text": notes})

    if system:
        out["system"] = system
    out["messages"] = messages
    if out.get("tools") and not out.get("tool_choice"):
        out["tool_choice"] = {"type": "auto"}
    return out, kept


class PromptLayout:
    """The Anthropic client the model's plugin calls, with each request laid
    out by ``layout`` just before it is sent. Everything else, the transport
    included, is the plugin's own client."""

    def __init__(self, client: Any, model: str, *, notes_after_history: bool = False) -> None:
        self._client = client
        self._system_messages = notes_after_history and model.startswith(SYSTEM_MESSAGES)
        self._previous: list[dict[str, Any]] | None = None
        self.messages = _Messages(self)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._client, name)

    async def create(self, **request: Any) -> Any:
        if WARMING.get():
            return await self._warm(request)
        # A request made before the input gates let its turn through writes
        # nothing of that turn to the cache, and is not the history the next
        # request builds on: the turn may yet be stopped.
        early = EARLY.get() is not None
        sent, kept = layout(
            request,
            REQUEST.get(),
            self._previous,
            system_messages=self._system_messages,
            mark_newest=not early,
        )
        if not early:
            self._previous = kept
        stream = await self._client.messages.create(**sent)
        tool_started, declined = TOOL_STARTED.get(), DECLINED.get()
        if tool_started is None and declined is None:
            return stream
        return _ToolStartTap(stream, tool_started, declined)

    async def _warm(self, request: dict[str, Any]) -> Any:
        """Writes the cache up to the system blocks, and nothing else: the
        request the plugin built, sent once without streaming and with
        max_tokens 0, so the model writes no word (skill
        shared/prompt-caching.md, "Pre-warming the cache"; streaming is
        refused with max_tokens 0). Tools, system, thinking and tool_choice
        are a real call's; the placeholder message is unmarked, and the
        notes follow it when they go after the history, as a reply's do."""
        sent, _ = layout(request, REQUEST.get(), system_messages=self._system_messages)
        sent["messages"] = [
            {"role": message["role"], "content": [_plain(block) for block in content]}
            if isinstance(content := message["content"], list)
            else message
            for message in sent["messages"]
        ]
        sent["stream"] = False
        sent["max_tokens"] = 0
        return _Prefilled(await self._client.messages.create(**sent))


class _ToolStartTap:
    """The model's stream of events as the plugin reads it, telling
    ``tool_started`` as soon as a tool call begins and ``declined`` when the
    model declines the request. Every event passes through unchanged and in
    order."""

    def __init__(
        self,
        stream: Any,
        tool_started: Callable[[], None] | None,
        declined: Callable[[str], None] | None = None,
    ) -> None:
        self._stream = stream
        self._tool_started = tool_started
        self._declined = declined

    async def __aenter__(self) -> "_ToolStartTap":
        await self._stream.__aenter__()
        return self

    async def __aexit__(self, *exc: Any) -> None:
        await self._stream.__aexit__(*exc)

    def __aiter__(self) -> "_ToolStartTap":
        return self

    async def __anext__(self) -> Any:
        event = await self._stream.__anext__()
        if event.type == "content_block_start" and event.content_block.type == "tool_use":
            if self._tool_started is not None and event.content_block.name not in SILENT_TOOLS:
                self._tool_started()
        elif event.type == "message_delta" and self._declined is not None:
            delta = event.delta
            if getattr(delta, "stop_reason", None) == "refusal":
                details = getattr(delta, "stop_details", None)
                category = getattr(details, "category", None)
                self._declined(category if isinstance(category, str) and category else "none")
        return event

    async def close(self) -> None:
        await self._stream.close()


class _Prefilled:
    """The warm-up's answer as the plugin reads a stream: its usage only."""

    def __init__(self, answer: Any) -> None:
        from anthropic.types import RawMessageStartEvent

        self._events = [RawMessageStartEvent(type="message_start", message=answer)]

    async def __aenter__(self) -> "_Prefilled":
        return self

    async def __aexit__(self, *exc: object) -> None:
        return None

    def __aiter__(self) -> "_Prefilled":
        return self

    async def __anext__(self) -> Any:
        if not self._events:
            raise StopAsyncIteration
        return self._events.pop(0)


class _Messages:
    def __init__(self, client: PromptLayout) -> None:
        self.create = client.create


# The AssemblyAI model the hearing was measured with, and the only one that
# has manual turns.
ASSEMBLYAI_STT_MODEL = "assemblyai-stt-3-7-realtime-agent"
ASSEMBLYAI_TTS_MODEL = "assemblyai-tts-1-1"
# The parts of a fraction as a Spanish answer names them. With the numbers to
# twenty (``answers.number_words``) they are what AssemblyAI is told to expect
# (``key_terms``). These are the names the hearing benchmark says and no
# others: sevenths and tenths were not measured.
FRACTION_KEY_TERMS = ("medio", "tercios", "cuartos", "quintos", "sextos", "octavos", "novenos")


def key_terms(language: str) -> list[str]:
    """The words AssemblyAI is told to expect, which costs nothing more: what a
    child answers a graded step with, a bare number or a fraction.

    Measured on 2026-11-30 with the hearing benchmark (330 short answers in
    ten synthetic Spanish voices, sent as the talk button sends them, three
    runs): AssemblyAI with manual turns and these terms heard 318, 320 and 320
    right, without the terms 306, and Deepgram as built below 307, 308 and
    308. English was not measured, so it gets none.
    """
    if language != "es":
        return []
    return [*answers.number_words("es", largest=20), *FRACTION_KEY_TERMS]


def family_hearings() -> frozenset[str]:
    """The speech recognition providers Aule's team can choose for a family
    (``family_choices`` of the shared contract), of those built below. None
    when the contract cannot be read."""
    path = contracts_dir() / "speech" / "hearings.json"
    try:
        listed = json.loads(path.read_text(encoding="utf-8"))["family_choices"]
    except (OSError, ValueError, KeyError, TypeError):
        return frozenset()
    if not isinstance(listed, list):
        return frozenset()
    return frozenset(name for name in listed if isinstance(name, str) and name in STT_KEYS)


def session_hearing(
    dispatch_metadata: str, settings: Settings, env: Mapping[str, str] | None = None
) -> str:
    """The speech recognition provider this session is heard through.

    The worker's own is ``AULE_STT``. Aule's team can choose another for a
    family in its console, to compare two with the families that take part:
    the platform then puts the choice in the dispatch of that family's
    sessions, as ``hearing``. It is taken when it is one a family can be
    given and the worker has that provider's key. Anything else is heard
    through the worker's own setting, whose key was checked when the worker
    started, and the log says so, with a provider's name and never what the
    dispatch said. So a dispatch can neither fail a session nor send a
    child's voice to a provider nobody chose.
    """
    env = os.environ if env is None else env
    asked = dispatched(dispatch_metadata).get("hearing")
    if asked is None or asked == settings.stt:
        return settings.stt
    why = None
    if not isinstance(asked, str) or asked not in family_hearings():
        why = "not_a_choice"
    elif not env.get(STT_KEYS[asked], "").strip():
        why = "no_key"
    if why is not None:
        logger.warning(
            "the family's hearing is not used",
            extra={
                "why": why,
                # A name only once it is known to be a provider's.
                **({"asked": asked} if why == "no_key" else {}),
                "stt": settings.stt,
            },
        )
        return settings.stt
    logger.info("the family's hearing is used", extra={"stt": asked})
    return asked


# How long the first way to AssemblyAI may take to accept a connection before
# the other is asked. Not retried first: the child is waiting, and the adapter
# goes back to it by itself once it answers again.
SPEECH_ATTEMPT_SECONDS = 4.0


def _availability(event: Any) -> None:
    """Says in the log that a way to the speech provider stopped answering or
    answers again: its label only, never what was said."""
    source = getattr(event, "stt", None) or getattr(event, "tts", None)
    logger.log(
        logging.INFO if event.available else logging.WARNING,
        "speech provider available again" if event.available else "speech provider unavailable",
        extra={"speech_source": getattr(source, "label", "unknown")},
    )


def _stt_both_ways(
    direct: stt.STT, language: str, terms: list[str], *, livekit_first: bool
) -> stt.STT:
    """``direct`` and the same model through LiveKit Inference, set the same
    way: manual turns, the language and the key terms. One is asked first and
    the other when it does not answer."""
    livekit = inference.STT(
        model=f"assemblyai/{ASSEMBLYAI_STT_MODEL}",
        language=language,
        external_endpointing=True,
        extra_kwargs={"mode": "manual", **({"keyterms_prompt": terms} if terms else {})},
    )
    both = stt.FallbackAdapter(
        [livekit, direct] if livekit_first else [direct, livekit],
        attempt_timeout=SPEECH_ATTEMPT_SECONDS,
        max_retry_per_stt=0,
    )
    both.on("stt_availability_changed", _availability)
    return both


def _tts_both_ways(direct: tts.TTS, language: str, voice: str, *, livekit_first: bool) -> tts.TTS:
    """``direct`` and the same model and voice through LiveKit Inference, in
    the order asked for."""
    livekit = inference.TTS(
        model=f"assemblyai/{ASSEMBLYAI_TTS_MODEL}", voice=voice, language=language
    )
    both = tts.FallbackAdapter(
        [livekit, direct] if livekit_first else [direct, livekit], max_retry_per_tts=0
    )
    both.on("tts_availability_changed", _availability)
    return both


def build_stt(settings: Settings, language: str) -> stt.STT:
    """The hearing ``settings.stt`` names: the worker's own, or for one
    session the family's (``session_hearing``)."""
    if settings.stt == "assemblyai":
        from livekit.plugins import assemblyai

        # Manual turns: AssemblyAI's own turn detection is off, and LiveKit
        # ends each turn with a flush (the talk button's commit, or the voice
        # detector with the microphone open) that the turn's final transcript
        # answers at once. Left to end the turns itself it did so late, a
        # short answer's final ran into the next answer, and it heard 265 of
        # the benchmark's 330 (``key_terms``).
        terms = key_terms(language)
        direct = assemblyai.STT(
            model=ASSEMBLYAI_STT_MODEL,
            language_codes=language,
            mode="manual",
            **({"keyterms_prompt": terms} if terms else {}),
        )
        if not settings.speech_backup:
            return direct
        return _stt_both_ways(direct, language, terms, livekit_first=settings.speech_livekit_first)
    if settings.stt == "deepgram":
        from livekit.plugins import deepgram

        # Children's voices: not kept to train Deepgram's models (no change in
        # price for pay-as-you-go, per Deepgram's changelog of 2026-03-05).
        return deepgram.STT(language=language, mip_opt_out=True)
    from livekit.plugins import openai

    return openai.STT(language=language)


def build_tts(settings: Settings, language: str) -> tts.TTS:
    voice = settings.tts_voice
    if settings.tts == "assemblyai":
        from livekit.plugins import assemblyai

        if language == "es":
            voice = settings.assemblyai_voice_es or voice or DEFAULT_SPANISH_TUTOR_VOICE
        direct = assemblyai.TTS(
            model=ASSEMBLYAI_TTS_MODEL, language=language, **({"voice": voice} if voice else {})
        )
        if not settings.speech_backup:
            return direct
        # The plugin's own default, so the voice stays the same through either.
        return _tts_both_ways(
            direct,
            language,
            voice or assemblyai.tts.DEFAULT_VOICE,
            livekit_first=settings.speech_livekit_first,
        )
    if settings.tts == "cartesia":
        from livekit.plugins import cartesia

        return cartesia.TTS(language=language, **({"voice": voice} if voice else {}))
    if settings.tts == "elevenlabs":
        from livekit.plugins import elevenlabs

        return elevenlabs.TTS(language=language, **({"voice_id": voice} if voice else {}))
    if settings.tts == "inworld":
        from livekit.plugins import inworld

        # Inworld wants a BCP-47 tag; the app's language is a bare code.
        bcp47 = {"es": "es-ES", "en": "en-US"}.get(language, language)
        return inworld.TTS(language=bcp47, **({"voice": voice} if voice else {}))
    from livekit.plugins import openai

    return openai.TTS(**({"voice": voice} if voice else {}))


def build_llm(settings: Settings, *, client: Any = None) -> llm.LLM:
    return _anthropic_model(
        settings.llm_model,
        client=client,
        notes_after_history=getattr(settings, "notes_after_history", False),
        max_tokens=MAX_REPLY_TOKENS
        if any(settings.llm_model.startswith(m) for m in SPOKEN_THINKING)
        else MAX_TOKENS_WITH_THINKING,
    )


# The homework verifier (homework_math.solve) thinks before it answers: a word
# problem needs a complete derivation and a separate numerical check. Haiku 5.5
# at medium effort, with room for the thinking, judged as many right and wrong
# answers to school word problems as the earlier model and never a wrong one
# right (2026-12-01); with thinking off it judged fewer.
HOMEWORK_MATH_MODEL = "claude-haiku-5-5"
HOMEWORK_MATH_THINKING = {"type": "adaptive"}
HOMEWORK_MATH_EFFORT = "medium"
HOMEWORK_MATH_MAX_TOKENS = 2048


def build_homework_llm(*, client: Any = None) -> llm.LLM:
    return _anthropic_model(
        HOMEWORK_MATH_MODEL,
        client=client,
        notes_after_history=False,
        max_tokens=HOMEWORK_MATH_MAX_TOKENS,
        thinking=HOMEWORK_MATH_THINKING,
        effort=HOMEWORK_MATH_EFFORT,
    )


def _anthropic_model(
    name: str,
    *,
    client: Any,
    notes_after_history: bool,
    max_tokens: int,
    thinking: dict[str, str] | None = None,
    effort: str | None = None,
) -> llm.LLM:
    """The model, told how to think: as given, or else as the spoken tutor is
    (``SPOKEN_THINKING``), or else its own way. An effort given joins the
    ``output_config`` of every request."""
    from livekit.plugins import anthropic

    if thinking is None:
        thinking = next(
            (way for prefix, way in SPOKEN_THINKING.items() if name.startswith(prefix)),
            None,
        )

    class TutorLLM(anthropic.LLM):
        def chat(self, **kwargs: Any) -> llm.LLMStream:
            if thinking is not None or effort is not None:
                given = kwargs.get("extra_kwargs")
                extra = dict(given) if isinstance(given, dict) else {}
                if thinking is not None:
                    extra.setdefault("thinking", dict(thinking))
                if effort is not None:
                    config = extra.get("output_config")
                    extra["output_config"] = {
                        **(config if isinstance(config, dict) else {}),
                        "effort": effort,
                    }
                kwargs["extra_kwargs"] = extra
            return super().chat(**kwargs)

    # The prompt cache's markers are placed by ``layout``, not by the plugin,
    # around the client the model is given or else the plugin's own.
    model = TutorLLM(
        model=name,
        **({"client": client} if client is not None else {}),
        max_tokens=max_tokens,
    )
    # The tutoring evaluation (evals/pedagogy) names the model and nothing else.
    model._client = PromptLayout(model._client, name, notes_after_history=notes_after_history)
    return model
