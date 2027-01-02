"""The LiveKit Agents worker: one tutor session per room it is dispatched to.

Run it with ``python -m aule_agent.worker start`` (``dev`` while developing).
The worker only joins rooms that ask for it by name (explicit dispatch).
"""

import asyncio
import contextlib
import faulthandler
import json
import logging
import os
import signal
import sys
import time
from dataclasses import replace
from typing import Any, Literal, Protocol

from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    CloseEvent,
    JobContext,
    JobProcess,
    cli,
    room_io,
)
from livekit.agents import (
    stt as speech,
)
from livekit.plugins import silero

from . import (
    board,
    board_answers,
    board_refresh,
    choices,
    faces,
    homework_states,
    mascot_voice,
    not_yet,
    notice,
    observability,
    right_answer,
    visuals,
)
from ._version import __version__
from .camera import Camera
from .config import (
    LANGUAGES,
    MAX_SESSION_MINUTES,
    VOICE_BY_CHARACTER,
    ConfigError,
    Settings,
    build_commit,
    dispatch_key,
    dispatched,
)
from .dispatch import open_dispatch
from .events import contracts_dir
from .experiments import experiment_of
from .family import checked as checked_family
from .family import family_of
from .homework import HomeworkReader
from .homework_sheet import HomeworkTranscriber
from .link import ClientLink, Link
from .logs import keep_personal_fields_out, quiet_idle_hearing
from .observability import Observability
from .pace import Pace, PrimaryPace, says_tired, session_minutes
from .photos import Photos
from .platform import HOMEWORK_CAPABILITY, Platform, platform_session
from .practice_help import PracticeHelp
from .providers import build_homework_llm, build_llm, build_stt, build_tts, session_hearing
from .reconnect import ReconnectGrace
from .replies import reply
from .safety import Audience, Gates, audience_of, build_gates, check_at_start
from .script import Reply
from .teacher import RPC as TEACHER_RPC
from .teacher import TeacherHandoff
from .timing import Timing
from .tutor import UNCUT_WAIT_SECONDS, Persona, Tutor, cut_short, persona_from
from .usage import Usage

logger = logging.getLogger("aule.agent")

# The decorator needs the name at import time; Settings validates the rest.
AGENT_NAME = os.environ.get("AULE_AGENT_NAME", "").strip() or "aule-tutor"


def session_languages(dispatch_metadata: str, settings: Settings) -> tuple[str, str]:
    """Resolve the tutor language and the speech recognizer's language."""
    metadata = dispatched(dispatch_metadata)
    language = metadata.get("language")
    if language not in LANGUAGES:
        return settings.language, settings.language
    locale = metadata.get("speech_locale")
    if settings.stt == "deepgram" and isinstance(locale, str) and locale.startswith(f"{language}-"):
        path = contracts_dir() / "speech" / "deepgram-regions.json"
        try:
            regions = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return language, language
        if isinstance(regions, dict) and locale in regions:
            return language, locale
    return language, language


def board_enabled(dispatch_metadata: str, override: bool | None) -> bool:
    if override is not None:
        return override
    return dispatched(dispatch_metadata).get("progressive_board") is True


# Where a session is operated from: a web page, or an Aule device signed in
# with its own key. The platform's route that opened the session sets it once.
Surface = Literal["web", "device"]


def session_surface(dispatch_metadata: str) -> Surface:
    """Where the session is operated from: ``device`` only when the dispatch
    says exactly that, and ``web`` otherwise. The standalone playground's room
    and a platform older than the surface send none, and both are a web page."""
    return "device" if dispatched(dispatch_metadata).get("surface") == "device" else "web"


def persona_of(dispatch_metadata: str) -> Persona:
    """The tutor's persona from the dispatch metadata. Always present (defaults
    when there is no child); the platform's GET body overrides it when set."""
    metadata = dispatched(dispatch_metadata)
    return persona_from(
        metadata.get("tutor_name"),
        metadata.get("tutor_persona"),
        metadata.get("tutor_persona_note"),
    )


async def someone_joined(ctx: JobContext) -> bool:
    """Waits for the person the session is for. False when the room closed
    before anyone came.

    The platform opens a session's room before the person joins it, so that
    what the agent is told never travels in the person's token. Nothing starts
    until they are in it: the platform is not asked to start the session and
    there is no greeting to pay for. LiveKit closes a room nobody joins.
    """
    try:
        await ctx.wait_for_participant()
    except RuntimeError:
        return False
    return True


# How long a released talk button waits for the last final transcript, when
# one may still be on its way.
COMMIT_TRANSCRIPT_TIMEOUT_SECONDS = 0.8
# A press shorter than this is a tap, which the page explains (its TAP_MS). A
# longer one was meant as a turn, and is answered though no word came of it.
TAP_SECONDS = 0.4
# How long the last AI observability events of a session wait for its close,
# which runs beside the job's other shutdown callbacks and reports the
# requests it stops.
LAST_EVENTS_SECONDS = 3.0
# How long a photo the student chose may take to finish arriving once the
# screen asks the tutor to look at it (contracts/photo).
FRESH_PHOTO_SECONDS = 2.0


class Hearing(Protocol):
    """What the tutor heard of the turn being held: the Tutor."""

    @property
    def awaiting_final(self) -> bool: ...

    def hold_started(self) -> None: ...

    def hold_ended(self, *, heard: bool) -> bool | None: ...

    def not_heard(self) -> None: ...


async def enable_push_to_talk(
    ctx: JobContext,
    session: AgentSession,
    timing: Timing | None = None,
    hearing: Hearing | None = None,
    gates: Gates | None = None,
    *,
    manual_flush: bool = False,
    handoff: TeacherHandoff | None = None,
) -> None:
    """Hand turn-taking to the client's talk button. The attribute tells the page
    to show the hold-to-talk control; the RPCs it sends drive each turn: start on
    press, commit on release, cancel on abandon. ``timing`` times each turn
    from the moment end_turn arrives; ``hearing`` says whether a final
    transcript may still come; ``gates`` get their connections ready while the
    child speaks. ``manual_flush`` is the speech recognition's capability of
    that name: it writes a turn's final transcript only when the commit asks
    for it (AssemblyAI with manual turns), never on its own.
    """
    await ctx.room.local_participant.set_attributes({"aule.turns": "manual"})
    warming: set[asyncio.Task[None]] = set()
    # The hearing's "no messages" warnings mean nothing while the button is
    # up, and a stall while it is held (logs.QuietWhileUp). A session that
    # ends with the button held leaves its hold: the warnings then pass.
    quiet = quiet_idle_hearing()
    held_at: float | None = None

    async def start_turn(data: rtc.RpcInvocationData) -> str:
        nonlocal held_at
        if handoff and (result := handoff.button(data, "start")) is not None:
            return result
        quiet.held(ctx, True)
        held_at = time.monotonic()
        if timing is not None:
            timing.pressed()
        if gates is not None:
            # Not waited for: the press is answered at once.
            task = asyncio.create_task(gates.warm())
            warming.add(task)
            task.add_done_callback(warming.discard)
        try:
            session.interrupt()
        except RuntimeError:
            # A line that may not be cut (a gate's reply, the line said when
            # the tutor is unavailable) is said to its end. The hold still
            # starts: the child's words are heard and answered after it, where
            # an error here made the page drop the whole turn.
            pass
        session.clear_user_turn()
        if hearing is not None:
            hearing.hold_started()
        return "ok"

    async def end_turn(data: rtc.RpcInvocationData) -> str:
        nonlocal held_at
        if handoff and (result := handoff.button(data, "end")) is not None:
            return result
        quiet.held(ctx, False)
        meant = held_at is not None and time.monotonic() - held_at >= TAP_SECONDS
        held_at = None
        if timing is not None:
            timing.released()
        # The microphone stays attached, so there is no flush to wait for. A
        # final transcript may still be on its way while the voice detector
        # hears the child speaking, before the first final words of this hold,
        # or after more speech: a short wait lets it land, and anything still
        # interim is committed as it stands. Otherwise the child stopped
        # before letting go and every word is in: LiveKit would wait the whole
        # time for a final that cannot come.
        #
        # A hearing with ``manual_flush`` is never settled. No final of this
        # turn has come: the commit's flush is what asks for it, and LiveKit
        # then waits for it only as long as it is told here. Told not to
        # wait, it commits what is interim, or nothing when a short «Sí»
        # ended before any interim, and the final that comes a moment later
        # is too late. Each flush is answered, with an empty final when
        # nothing was said, so the wait ends with the answer, not the clock.
        settled = (
            not manual_flush
            and hearing is not None
            and session.user_state != "speaking"
            and not hearing.awaiting_final
        )
        heard = ""
        said_again: bool | None = None
        try:
            heard = await session.commit_user_turn(
                transcript_timeout=0.0 if settled else COMMIT_TRANSCRIPT_TIMEOUT_SECONDS
            )
        finally:
            if hearing is not None:
                said_again = hearing.hold_ended(heard=bool(heard.strip()))
        if hearing is not None and meant and not heard.strip() and not said_again:
            hearing.not_heard()
        if timing is not None:
            # A commit with no words is no turn: nothing answers it.
            if heard.strip():
                timing.committed()
            else:
                timing.nothing_heard()
        return "ok"

    async def cancel_turn(data: rtc.RpcInvocationData) -> str:
        if handoff and (result := handoff.button(data, "cancel")) is not None:
            return result
        quiet.held(ctx, False)
        session.clear_user_turn()
        if hearing is not None:
            hearing.hold_ended(heard=False)
        return "ok"

    local = ctx.room.local_participant
    local.register_rpc_method("start_turn", start_turn)
    local.register_rpc_method("end_turn", end_turn)
    local.register_rpc_method("cancel_turn", cancel_turn)


# Homes are noisy: a door, a pan, the television, a sibling. These are the free
# measures against it; a voice that is not the student's still gets through
# (only push-to-talk stops that).
#
# Voice detection: a sound must last this long and sound this much like speech
# to count, so a bang or a clatter does not start a turn. Children speak
# softly, so the bar stays near the default.
SPEECH_MIN_SECONDS = 0.12
SPEECH_LIKELIHOOD = 0.55
TURNS: dict[str, Any] = {
    # A child pauses to think in the middle of a sentence: wait a little longer
    # before taking the turn as finished.
    "endpointing": {"min_delay": 0.7, "max_delay": 4.0},
    "interruption": {
        # Voice detection on this server; the learned detector is LiveKit Cloud's.
        "mode": "vad",
        # The tutor stops for the student, not for a noise: speech this long,
        # with at least one word the transcriber made out. A noise that does
        # stop it is undone (resume after a silence, LiveKit's default).
        "min_duration": 0.8,
        "min_words": 1,
    },
    # LiveKit's own early start: in VAD mode it runs the tutor's llm_node
    # before on_user_turn_completed, so the gates had not judged the words
    # the model got, and the output gate judged text that might never be
    # said. The tutor asks early itself where it may (AULE_EARLY_REPLY).
    "preemptive_generation": {"enabled": False},
}
# With the talk button the button ends the turn. The pause TURNS waits for, a
# child going on after thinking, cannot happen once the button is up, and
# LiveKit takes the turn's words as they are at the commit: any wait after it
# only delays the reply.
PUSH_TO_TALK_TURNS: dict[str, Any] = {
    **TURNS,
    "turn_detection": "manual",
    "endpointing": {"min_delay": 0.0, "max_delay": TURNS["endpointing"]["max_delay"]},
}


# What the tutor says is not handed to the speech recognition, which is sent
# the child's audio and nothing else. LiveKit would send each reply, as text,
# to one that takes it as context for the next words (AssemblyAI's; Deepgram's
# and OpenAI's take none). The hearing was not measured that way: with a fixed
# question as context it heard no more (316 to 318 of 330 against 318 to 320,
# ``providers.key_terms``), and a real reply, which can name the child or the
# answer it waits for, was never tried.
HEARING_CONTEXT: dict[str, Any] = {"forward_chat_context": False}


def say_where_it_hangs() -> None:
    """Has a job process that hangs write where it was, every thread of it, before it is
    killed. LiveKit sends SIGUSR1 to one that answers nothing for 60 seconds, and kills it
    half a second later (livekit-agents 1.9.7). Its own handler is not set in a process
    forked on Linux, so the signal ended it with nothing written.

    It writes files, lines and the names of functions and threads, never a value: nothing a
    child said. It goes to the process's error output as it is now: LiveKit's hosting can
    move a job's to a file that it does not collect when the session is not recorded
    (``record=False``), as ours are."""
    asks = getattr(signal, "SIGUSR1", None)
    if asks is None:
        return
    # A handler that was there runs after it; with none, the process goes on.
    with contextlib.suppress(OSError):
        faulthandler.register(
            asks, file=os.dup(2), all_threads=True, chain=callable(signal.getsignal(asks))
        )


def prewarm(proc: JobProcess) -> None:
    # First, as the rest of this may hang too.
    say_where_it_hangs()
    # A job process has its logging set up by now: what a child says is kept
    # out of it from the first record on.
    keep_personal_fields_out()
    proc.userdata["vad"] = silero.VAD.load(
        min_speech_duration=SPEECH_MIN_SECONDS, activation_threshold=SPEECH_LIKELIHOOD
    )
    # The model's client takes seconds to import. Done here it is paid while
    # the process waits for a session, not while a student waits for hello.
    from livekit.plugins import anthropic  # noqa: F401

    # And the face detector, read on the first image a student shows.
    faces.prewarm()
    # So is AI observability's client, when it is on.
    with contextlib.suppress(ConfigError):
        observability.prewarm(Settings.from_env())


# Stopped (SIGTERM), the worker takes no new session and lets each one in progress
# end, for at most the longest a session runs and a margin: the wait for the student,
# a reconnection, the goodbye. Then it closes those left. Docker waits longer before it
# kills it (compose.yaml, stop_grace_period), and a deploy starts the tutor's other slot
# first, so a new session always finds a worker (infra/server/README.md).
DRAIN_SECONDS = (MAX_SESSION_MINUTES + 15) * 60

# A session takes a warm process and a new one takes seconds to start, so the
# number kept warm is how many students can join at the same moment without
# waiting. One is enough for a small server; each holds the VAD model.
# The worker's health endpoint stays on loopback unless told otherwise.
server = AgentServer(
    setup_fnc=prewarm,
    num_idle_processes=int(os.environ.get("AULE_IDLE_PROCESSES", "1")),
    drain_timeout=DRAIN_SECONDS,
    host=os.environ.get("AULE_HEALTH_HOST", "127.0.0.1"),
    port=int(os.environ.get("AULE_HEALTH_PORT", "8081")),
)


# Tasks the worker runs beside its sessions, kept until they finish.
_background: set[asyncio.Task[None]] = set()


@server.once("worker_started")
def announce() -> None:
    # Once LiveKit has set up the logs, so the line is in them like any other,
    # and so are the fields that would carry a child's words.
    keep_personal_fields_out()
    logger.info("aule-agent %s (%s)", __version__, build_commit())
    task = asyncio.create_task(check_gates())
    _background.add(task)
    task.add_done_callback(_background.discard)


async def check_gates() -> None:
    """Says in the log, once when the worker starts, whether each configured
    gate answers: a refused key or a provider out of reach shows now, not
    first when a child is waiting. Every child's session asks again."""
    try:
        settings = Settings.from_env()
    except ConfigError:
        return  # main() has said what is missing
    await check_at_start(settings)


# How long a refused session waits for its one line to be heard. The voice
# waits until the page listens; a page that never does is waited for this long.
REFUSAL_SECONDS = 20.0


async def refuse(
    ctx: JobContext, settings: Settings, language: str, platform: Platform | None
) -> None:
    """Ends a child's session that cannot have both safety gates, before the
    tutor starts.

    The child hears the fixed line for a tutor that cannot answer safely, in
    their language, and reads it in the transcript; the platform is told the
    tutor's service failed, which the page's end screen explains. Only the
    voice runs: no model, no speech recognition and no session host, and
    nothing the child says or types is read, so nothing gets around the gates.
    """
    session: AgentSession | None = None
    try:
        await ctx.connect()
        # The room opens before the person joins it: the line waits for them,
        # and a room nobody joins just ends.
        if not await someone_joined(ctx):
            return
        session = AgentSession(
            tts=build_tts(settings, language),
            vad=None,
            turn_handling={"turn_detection": "manual"},
        )
        await session.start(
            agent=Agent(instructions=""),
            room=ctx.room,
            room_options=room_io.RoomOptions(
                audio_input=False, text_input=False, video_input=False
            ),
            session_host=False,
            record=False,
        )
        async with asyncio.timeout(REFUSAL_SECONDS):
            await session.say(
                reply("unavailable", language), allow_interruptions=False, add_to_chat_ctx=False
            )
    except Exception as error:
        # Said or not, the session ends: no tutor starts without its gates.
        logger.warning("refusal not said", extra={"error": type(error).__name__})
    finally:
        try:
            # Before the room goes, so the page finds out why when it asks.
            if platform:
                platform.end_reason = "provider_error"
                await platform.end()
            if session is not None:
                await session.aclose()
        finally:
            await ctx.delete_room(ctx.job.room.name)
            ctx.shutdown(reason="the safety gates are not ready")


async def admit(
    ctx: JobContext,
    settings: Settings,
    audience: Audience,
    language: str,
    platform: Platform | None,
    observer: Observability | None = None,
) -> tuple[Gates, str] | None:
    """The session's gates and what the platform says the tutor should know,
    or None when the session ends before it starts.

    A child's session needs both gates configured and answering now (see
    ``safety``); without them the child is told, and the platform too. An
    operator's runs the gates that are configured.
    """
    gates = build_gates(settings, report=platform.flag if platform else None, observer=observer)
    if not gates.may_start(audience):
        logger.warning("session refused: the safety gates are not configured")
        await gates.close()
        await refuse(ctx, settings, language, platform)
        return None

    # The gates are asked while the room is joined, the person comes in and
    # the platform is asked about the student, so the check adds nothing to
    # the wait when they answer in time.
    answering = asyncio.create_task(gates.ready()) if audience == "child" else None
    try:
        await ctx.connect()
        if not await someone_joined(ctx):
            logger.info("session not started: nobody joined the room")
            if answering is not None:
                answering.cancel()
            await gates.close()
            if platform:
                # It can never start now: a later join opens a room with no tutor.
                # Closed at once, as the platform closes a session left open, it
                # counts for nothing and the family can start another without waiting.
                platform.end_reason = "device_offline"
                await platform.end()
            ctx.shutdown(reason="nobody joined the room")
            return None
        context = await platform.start() if platform else ""
        ready = await answering if answering is not None else True
    except BaseException:
        if answering is not None:
            answering.cancel()
        await gates.close()
        raise
    if platform and platform.gone:
        # The session is over for the platform and a page came back to its
        # room. Nobody is greeted: there is no session to hold.
        logger.warning("session refused: the platform no longer serves it")
        await gates.close()
        await platform.end()
        ctx.shutdown(reason="the platform no longer serves this session")
        return None
    if not ready:
        logger.warning("session refused: a safety gate does not answer")
        await gates.close()
        await refuse(ctx, settings, language, platform)
        return None
    if platform:
        gates.for_student(platform.student_age, platform.student_grade, platform.student_name)
    return gates, context


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    # Again for a handler added since the process started.
    keep_personal_fields_out()
    try:
        key = dispatch_key(os.environ)
        metadata = open_dispatch(ctx.job.metadata, ctx.job.room.name, key)
        linked = platform_session(metadata)
        if key is not None and ctx.job.metadata.startswith("aule-v1.") and linked is None:
            raise ConfigError("an authenticated dispatch requires a platform session")
    except ConfigError:
        logger.warning("session refused: agent dispatch could not be authenticated")
        ctx.shutdown(reason="invalid agent dispatch")
        return
    primary = PrimaryPace.from_dispatch(metadata) if linked else None
    fields = dispatched(metadata)
    spanish_voice = fields.get("spanish_tutor_voice") if linked else None
    settings = Settings.from_env(
        primary_limit_minutes=primary.limit_minutes if primary else None,
        spanish_tutor_voice=spanish_voice,
    )
    # The family's hearing, when Aule's team chose one for it: for this
    # session, with all that follows from which provider hears (the language
    # it is given, how a released talk button waits for it, what its use is
    # counted as).
    stt = session_hearing(metadata, settings)
    if stt != settings.stt:
        settings = replace(settings, stt=stt)
    observer = Observability.configured(settings)
    if observer is not None:
        ctx.add_shutdown_callback(observer.close)
    audience = audience_of(metadata)
    # Only logged for now: nothing the tutor does depends on it yet.
    surface = session_surface(metadata)
    progressive_board = board_enabled(metadata, settings.progressive_board)
    language, stt_language = session_languages(metadata, settings)
    settings, voice_pitch = mascot_voice.for_session(
        settings,
        language,
        fields.get("tutor_mascot"),
        by_character=linked is not None
        and (language != "es" or spanish_voice == VOICE_BY_CHARACTER),
    )

    # With a platform, the tutor starts from what is known about the student
    # and reports the conversation; without one it is a tutor with no memory.
    # It is told that the agent reads a photo of the homework. Whether this
    # session's screen has a camera to show one with is the platform's to
    # know, not a matter of the talk button: the web page has both.
    platform = (
        Platform(
            linked,
            homework_capability=HOMEWORK_CAPABILITY,
            progressive_board=progressive_board,
        )
        if linked
        else None
    )

    admitted = await admit(ctx, settings, audience, language, platform, observer=observer)
    if admitted is None:
        return
    gates, context = admitted
    first_session = bool(platform and platform.first_session)
    experiment = experiment_of(fields.get("experiment")) if linked else None
    if first_session or experiment is not None:
        progressive_board = False
    push_to_talk = settings.push_to_talk and not (experiment and experiment.open_microphone)
    camera = Camera(ctx.room)
    photos = Photos(ctx.room)

    async def show(visual: dict[str, Any]) -> None:
        # Every Aule screen (the playground today, the device's e-ink
        # later) draws visuals that arrive on this topic.
        await ctx.room.local_participant.send_text(
            json.dumps(visual, ensure_ascii=False), topic=visuals.TOPIC
        )

    async def offer(options: dict[str, Any]) -> None:
        # A screen with a conversation puts them under the line just said.
        await ctx.room.local_participant.send_text(
            json.dumps(options, ensure_ascii=False), topic=choices.TOPIC
        )

    async def notify(message: dict[str, Any]) -> None:
        # A screen with a conversation writes a standing notice apart from it.
        await ctx.room.local_participant.send_text(
            json.dumps(message, ensure_ascii=False), topic=notice.TOPIC
        )

    async def right(message: dict[str, Any]) -> None:
        # A screen marks the moment an answer was checked and found right: the
        # playground plays a short sound before the tutor says so.
        await ctx.room.local_participant.send_text(json.dumps(message), topic=right_answer.TOPIC)

    async def not_right_yet(message: dict[str, Any]) -> None:
        # And, more softly, the moment one was checked and is not right yet.
        await ctx.room.local_participant.send_text(json.dumps(message), topic=not_yet.TOPIC)

    async def tell_of_homework(state: str, identity: str) -> None:
        # Where the reading of a photo of the homework stands, with its sheet
        # once it may be shown: for the screen that asked, and nobody else
        # in the room.
        await ctx.room.local_participant.send_text(
            state, topic=homework_states.TOPIC, destination_identities=[identity]
        )

    # The persona: the dispatch metadata is always present; the platform's GET
    # body wins when it set one (it is read from the database). The family note
    # is moderated once here and dropped if it is unsafe or the gate is down, so
    # it never reaches the model unchecked.
    own_words = first_session or experiment is not None
    persona = Persona() if own_words else persona_of(metadata)
    if not own_words and platform and platform.persona is not None:
        persona = platform.persona
    if persona.note and not (gates.checks_spoken and (await gates.spoken(persona.note)).allowed):
        persona = replace(persona, note=None)

    async def may_be_told(words: str) -> bool:
        return gates.checks_spoken and (await gates.spoken(words)).allowed

    family = await checked_family(family_of(metadata), may_be_told)

    # How long the tutor takes to answer, and how sure the hearing is.
    timing = Timing()
    if observer is not None:
        timing.on_staged = observer.turn
    usage = Usage(stt=settings.stt)
    voice = build_tts(settings, language)
    voice.on("metrics_collected", usage.spoke)
    # Only the engine asks for a photo of the homework, and it is read against
    # the course the platform sent with the start: without one, none is read.
    # What each read uses is paid like the tutor's own calls and counted with them.
    course = platform.homework_course if platform and platform.scripted else None
    reader = HomeworkReader(course, counted=usage.looked) if course is not None else None

    unsupported_screen = None

    async def board_exchange(message: dict) -> str:
        nonlocal unsupported_screen
        participant = session.room_io.linked_participant
        if participant is None:
            return ""
        if participant.sid == unsupported_screen:
            return '{"unsupported":true}'
        try:
            async with asyncio.timeout(2):
                return await ctx.room.local_participant.perform_rpc(
                    destination_identity=participant.identity,
                    method=board.RPC,
                    payload=json.dumps(message, separators=(",", ":")),
                    response_timeout=1.5,
                )
        except rtc.RpcError as error:
            if error.code == rtc.RpcError.ErrorCode.UNSUPPORTED_METHOD:
                unsupported_screen = participant.sid
                return '{"unsupported":true}'
            raise

    homework_model = None
    practice_help = None
    # A short, optional practice segment in a regular session can release
    # the room mid-turn. Keep its ordinary tools ready for that handoff.
    teaching = bool(
        platform and experiment is None and (not platform.scripted or platform.practicing)
    )
    if teaching:
        if platform and settings.jev_intent and settings.typesafe_api_key:
            practice_help = PracticeHelp(settings.typesafe_api_key, platform.student_name)
            ctx.add_shutdown_callback(practice_help.close)
        homework_model = build_homework_llm()
        homework_model.on("metrics_collected", usage.add)
        if observer is not None:
            homework_model.on("metrics_collected", observer.llm_metrics)
            homework_model.on("error", observer.llm_error)
        ctx.add_shutdown_callback(homework_model.aclose)

    tutor = Tutor(
        language=language,
        gates=gates,
        camera=camera,
        context=context,
        context_without_plan=platform.instructions_without_plan if platform else "",
        show=show,
        board_exchange=board_exchange if progressive_board else None,
        offer=offer,
        right=right,
        not_yet=not_right_yet,
        notify=notify,
        persona=persona,
        family=family,
        student_name=platform.student_name if platform else None,
        session_number=platform.session_number if platform else None,
        session_zero=bool(platform and platform.session_zero),
        reviewed=platform.reviewed if platform else None,
        first_session=first_session,
        experiment=experiment,
        # With the session engine the answers are its own to check, and the
        # model gets no tools to pose or check an exercise by itself.
        checker=platform if teaching else None,
        engine=platform if platform and platform.scripted else None,
        reader=reader,
        homework_model=homework_model,
        practice_help=practice_help,
        # The platform offers the breaks of a session, unless the engine runs
        # it and has breaks of its own.
        breaks=teaching,
        timing=timing,
        early_reply=settings.early_reply,
        voice=voice,
        voice_pitch=voice_pitch,
        voice_ahead=settings.voice_ahead,
    )
    # A photo of the homework read into a sheet the student accepts before the
    # tutor works on it (contracts/homework), in a session the tutor runs. In
    # one the engine runs, a photo is the engine's, read against its course
    # (``reader``). What each read uses is counted with the tutor's own calls.
    readings = (
        None
        if platform and not teaching
        else homework_states.Readings(
            take=lambda stream: photos.take(stream, FRESH_PHOTO_SECONDS),
            tutor=tutor,
            transcriber=lambda: HomeworkTranscriber(counted=usage.looked),
            tell=tell_of_homework,
        )
    )
    model = build_llm(settings)
    model.on("metrics_collected", usage.add)
    if observer is not None:
        model.on("metrics_collected", observer.llm_metrics)
        model.on("error", observer.llm_error)
    hearing = build_stt(settings, stt_language)
    hearing.on("metrics_collected", usage.heard)
    session = AgentSession(
        stt=hearing,
        llm=model,
        tts=voice,
        vad=ctx.proc.userdata["vad"],
        # Push-to-talk: the talk button commits each turn (see ``push_to_talk``
        # below), so the VAD must not end a turn on its own.
        turn_handling=PUSH_TO_TALK_TURNS if push_to_talk else TURNS,
        stt_context_options=HEARING_CONTEXT,
    )
    session.on(
        "user_state_changed", lambda event: timing.user_state(event.old_state, event.new_state)
    )
    session.on("agent_state_changed", lambda event: timing.agent_state(event.new_state))
    if progressive_board and not settings.push_to_talk:

        @session.on("user_state_changed")
        def interrupt_drawing(event) -> None:
            if event.new_state == "speaking":
                tutor.board_interrupted()

    def break_taken(count: int) -> None:
        if platform:
            platform.breaks_taken = count

    # The warning before the end, the goodbye, and the breaks in between. A
    # session the platform opened lasts what it set, never past the ceiling.
    pace = Pace(
        session,
        language,
        max_minutes=(
            session_minutes(metadata, settings.session_max_minutes)
            if linked
            else settings.session_max_minutes
        ),
        break_minutes=settings.break_minutes,
        taken=break_taken,
        primary=primary,
    )
    handoff: TeacherHandoff | None = None
    if (
        platform
        and platform.teacher_handoff
        and not first_session
        and audience == "child"
        and settings.push_to_talk
        and settings.gates_complete
        and gates.complete
    ):

        def voice_hearing() -> speech.STT:
            provider = build_stt(settings, stt_language)
            provider.on("metrics_collected", usage.heard)
            return provider

        handoff = TeacherHandoff(
            room=ctx.room,
            session=session,
            platform=platform,
            gates=gates,
            language=language,
            hearing=voice_hearing,
            context=lambda: tutor.chat_ctx.copy(),
            present=pace.student_is_there,
        )

    def teacher_leads() -> bool:
        return handoff is not None and handoff.paused

    if platform and (platform.practicing or platform.goes_over_exam):
        # A student left alone with a question of their exam is offered a clue
        # too: before, the first thing they heard was after three minutes.
        pace.practice_check_in = lambda: (
            (platform.practice_check_in or platform.goes_over_exam) and not teacher_leads()
        )

    async def typed(_: AgentSession, event: room_io.TextInputEvent) -> None:
        if not teacher_leads():
            await tutor.typed(event.text)

    # The agent's own hop to LiveKit's server, for the log; the family's link
    # is what the page reports (``ClientLink``), and that goes with the session.
    link = Link()
    client_link = ClientLink()

    async def link_reported(data: rtc.RpcInvocationData) -> str:
        return client_link.take(data.payload)

    ctx.room.local_participant.register_rpc_method("client_link", link_reported)
    tasks = [
        asyncio.create_task(pace.run()),
        asyncio.create_task(pace.watch()),
        asyncio.create_task(link.follow(ctx.room)),
    ]
    asides: set[asyncio.Task[None]] = set()

    def aside(saying) -> None:
        task = asyncio.create_task(saying)
        asides.add(task)
        task.add_done_callback(asides.discard)

    def goodbye() -> None:
        # In its own task: the turn that said goodbye ends at once, and the
        # tutor says it back once it is quiet.
        aside(pace.farewell())

    pace.asked_to_stop = lambda: tutor.asked_to_stop
    tutor.on_goodbye = goodbye
    tutor.on_closing = pace.closes
    tutor.accept_extension = pace.accept_extension
    # Every turn the student finishes says they are there: one the engine
    # answers or a gate stops is never added to the conversation, where
    # ``back_from_a_break`` hears of the rest.
    tutor.on_heard = pace.student_is_there

    async def close_without_a_model() -> None:
        # The tutor's model cannot answer any more: the student hears why, and
        # the platform records "provider_error", the end reason it accepts for
        # a service that failed, which the page's end screen explains.
        if platform and not platform.end_reason:
            platform.end_reason = "provider_error"
        pace.closes()
        try:
            await session.say(
                reply("tutor_unavailable", language),
                allow_interruptions=False,
                add_to_chat_ctx=False,
            )
        finally:
            session.shutdown()

    def model_unavailable() -> None:
        # In its own task, as the goodbye: the step that gave up ends at once.
        aside(close_without_a_model())

    tutor.on_unavailable = model_unavailable
    if platform and platform.first_session:
        # Words taken for a hazard reach no engine and no model. They are kept
        # as the rest, so that a family told of one by mistake can be answered.
        tutor.on_hazard = lambda words: platform.heard("user", words)

    @session.on("conversation_item_added")
    def back_from_a_break(event) -> None:
        # Only a turn the gates let through is added. Its words are read for
        # tiredness, which makes the next break a calm one, and not kept.
        if getattr(event.item, "type", None) == "message" and event.item.role == "user":
            pace.student_spoke(tired=says_tired(event.item.text_content or ""))

    if platform:

        @session.on("conversation_item_added")
        def report(event) -> None:
            if getattr(event.item, "type", None) == "message":
                if platform.first_session and event.item.role == "user":
                    return  # Reported as it goes to the engine (``Platform.said``).
                # With a student's turn goes what code verified of it.
                platform.heard(
                    event.item.role, event.item.text_content, tutor.facts_of(event.item.id)
                )

        warning_cut = False

        async def stop(kind: str) -> bool:
            # A student who keeps fooling around is warned once, kindly; if it
            # goes on, the session closes and the family is told by the platform.
            nonlocal warning_cut
            if kind == "warn":
                # What they say may cut it, and a turn also drops the lines that
                # wait behind the tutor's: then it is said again, and heard.
                line = await session.say(
                    reply("not_working_warn", language),
                    allow_interruptions=not warning_cut,
                    add_to_chat_ctx=True,
                )
                warning_cut = line.interrupted
                return not warning_cut
            platform.end_reason = "not_working"
            pace.closes()
            # The reply to the turn that ended it is not said first: the
            # session closes now, not after one more friendly sentence.
            try:
                await cut_short(session, wait=UNCUT_WAIT_SECONDS)
                await session.say(
                    reply("not_working_end", language),
                    allow_interruptions=False,
                    add_to_chat_ctx=False,
                )
            finally:
                session.shutdown()
            return True

        async def gone() -> None:
            # The platform ended the session, or stopped knowing it: the tutor
            # leaves without a word instead of talking to nobody's account.
            session.shutdown()

        # In their own tasks: the reports do not wait for the tutor to speak.
        async def pause() -> None:
            if not teacher_leads():
                aside(pace.take_a_break())

        async def written(lines: Reply) -> None:
            if not teacher_leads():
                aside(tutor.scripted_lines(lines))

        tasks.append(
            asyncio.create_task(
                platform.run(
                    tutor.advise,
                    tutor.plan,
                    stop,
                    gone=gone,
                    pause=pause,
                    written=written,
                    forget=tutor.forget_plan,
                    closing=lambda: pace.closing,
                )
            )
        )

    def page_returned() -> None:
        if not teacher_leads():
            aside(tutor.page_returned())

    reconnect = (
        ReconnectGrace(ctx.room, session, back=page_returned) if audience == "child" else None
    )
    provider_failed = False

    session_closed = asyncio.Event()

    @session.on("close")
    def closed(event: CloseEvent) -> None:
        nonlocal provider_failed
        provider_failed = event.error is not None
        session_closed.set()

    async def cleanup() -> None:
        if reconnect:
            reconnect.close()
        pace.close()
        # The last reading, while the room may still be connected.
        await link.read(ctx.room)
        for task in [*tasks, *asides]:
            task.cancel()
        await asyncio.gather(*tasks, *asides, return_exceptions=True)
        if not own_words:
            camera.stop()
            photos.stop()
        if readings is not None:
            # Before the gates close: a reading under way stops with them.
            await readings.close()
        # Every line a session closes with says where it ran, so that its
        # numbers can be counted apart by it.
        where = {"surface": surface}
        logger.info("session usage", extra={**usage.summary(), **where})
        logger.info("session timing", extra={**timing.summary(), **where})
        logger.info(
            "session audio link", extra={**link.summary(), **client_link.summary(), **where}
        )
        if settings.early_reply:
            logger.info("session early replies", extra={**tutor.early_replies, **where})
        logger.info("session voice ahead", extra={**tutor.voiced_ahead, **where})
        await gates.close()
        if reader is not None:
            await reader.close()
        if platform:
            if not platform.end_reason:
                platform.end_reason = (
                    "provider_error"
                    if provider_failed
                    else "budget_reached"
                    if pace.closed_for_time
                    else "idle"
                    if pace.closed_for_inactivity
                    else "child_ended"
                    if pace.closed_after_goodbye
                    else reconnect.end_reason
                    if reconnect
                    else "child_ended"
                )
            if reconnect:
                # What the reason was read from, for a session whose end is asked about.
                logger.info(
                    "session ended",
                    extra={"end_reason": platform.end_reason, **reconnect.seen(), **where},
                )
            measures = {
                "minutes": round(pace.minutes(), 1),
                "breaks_taken": pace.breaks_taken,
                "closed_for_inactivity": int(pace.closed_for_inactivity),
                "closed_after_goodbye": int(pace.closed_after_goodbye),
            }
            await platform.end(
                {**usage.summary(), **timing.summary(), **client_link.summary(), **measures}
            )

    async def cleanup_then_last_events() -> None:
        try:
            await cleanup()
        finally:
            if observer is not None:
                # The session's own close runs beside this one, and the
                # requests it stops (a reply, a second reading) are reported
                # as they end: the last events go once it is done, or after a
                # while.
                with contextlib.suppress(TimeoutError):
                    async with asyncio.timeout(LAST_EVENTS_SECONDS):
                        await session_closed.wait()
                await observer.close()

    ctx.add_shutdown_callback(cleanup_then_last_events)

    audio_input = room_io.AudioInputOptions()
    # Importing a plugin loads its native library into this process.
    if settings.krisp == "noise":
        from livekit.plugins import noise_cancellation

        audio_input.noise_cancellation = noise_cancellation.NC()
    elif settings.krisp == "voices":
        from livekit.plugins import krisp

        audio_input.noise_cancellation = krisp.voice_isolation()

    await session.start(
        agent=tutor,
        room=ctx.room,
        # The camera is read by ``Camera``; the session's own video input only
        # feeds realtime models. Audio is not recorded.
        room_options=room_io.RoomOptions(
            audio_input=audio_input,
            video_input=False,
            delete_room_on_close=True,
            close_on_disconnect=audience != "child",
            # A typed message is judged like a spoken one. LiveKit's own
            # handler would hand it to the model unchecked.
            text_input=room_io.TextInputOptions(text_input_cb=typed),
        ),
        # LiveKit would otherwise let anyone in the room drive the session:
        # send the model text that no gate reads, and read the tutor's
        # instructions, which hold the student's profile.
        session_host=False,
        record=False,
    )

    async def return_to_own_work() -> bool:
        if not platform or not platform.practicing:
            return True
        if not await platform.leave_practice():
            return False
        tutor.resume_teaching()
        return True

    async def show_work(_: rtc.RpcInvocationData) -> str:
        if teacher_leads():
            return "unavailable"
        # The page's button for showing work. It answers "ok" once the tutor
        # has an image to talk about and "no_frame" when the camera sent none.
        pace.student_spoke()
        return "ok" if await return_to_own_work() and await tutor.show_work() else "no_frame"

    async def show_photo(data: rtc.RpcInvocationData) -> str:
        if teacher_leads():
            return "unavailable"
        # A photo the student chose (contracts/photo): the payload is the id of
        # the byte stream it came in. "no_photo" when none such arrived.
        pace.student_spoke()
        photo = await photos.take(data.payload, FRESH_PHOTO_SECONDS)
        if photo is None:
            return "no_photo"
        return "ok" if await return_to_own_work() and await tutor.show_work(photo) else "no_photo"

    async def answered(_: rtc.RpcInvocationData) -> str:
        if teacher_leads():
            return "unavailable"
        # The page sent the engine an answer the student typed. What the engine
        # wrote back comes with the next report, so the report is made now.
        pace.student_spoke()
        if platform:
            platform.wake()
        return "ok"

    capabilities = {"aule.version": build_commit()}
    if own_words:
        # Nobody looks at a picture here: the page offers no camera and no photo.
        capabilities["aule.photos"] = "none"
    else:
        camera.start()
        photos.start()
        # Warm the teaching prompt only for sessions that can use it.
        tasks.append(asyncio.create_task(tutor.warm_the_model()))
        ctx.room.local_participant.register_rpc_method("show_work", show_work)
        ctx.room.local_participant.register_rpc_method("show_photo", show_photo)
        ctx.room.local_participant.register_rpc_method("answered", answered)
        capabilities.update({"aule.show_work": "rpc", "aule.photos": "stream"})
    if experiment is not None:
        # An attribute and not a drawing sent once: a page that reloads has it back.
        capabilities["aule.card"] = json.dumps(experiment.card, ensure_ascii=False)
    if readings is not None:

        async def homework(data: rtc.RpcInvocationData) -> str:
            if teacher_leads():
                return "unavailable"
            # What a screen asks about a photo of the homework, answered with
            # where its reading stands (contracts/homework). A payload that is
            # no request of the contract changes nothing, and nothing of it is
            # said back.
            request = homework_states.request_from(data.payload)
            if request is None:
                raise rtc.RpcError(homework_states.NOT_A_REQUEST, "not a homework request")
            if request["action"] != "sync":
                # A photo sent, accepted or taken again is the student's doing;
                # a screen that asks where things stand may only have reloaded.
                pace.student_spoke()
            if request["action"] == "read" and not await return_to_own_work():
                return homework_states.encoded({"state": "failed", "reason": "unavailable"})
            return await readings.asked(request, data.caller_identity)

        ctx.room.local_participant.register_rpc_method(homework_states.RPC, homework)
        # And that the tutor reads homework: a page offers it only then.
        capabilities[homework_states.ATTRIBUTE] = "1"
    await ctx.room.local_participant.set_attributes(capabilities)
    if progressive_board:

        async def board_answer(data: rtc.RpcInvocationData) -> str:
            if teacher_leads():
                return "unavailable"
            # «Listo» on a drawing that takes an answer (contracts/board/answer.v1):
            # the tutor reads it against the drawing up, checks it and answers.
            pace.student_spoke()
            return await tutor.board_answer(data.payload)

        async def refresh_board(data: rtc.RpcInvocationData) -> str:
            if teacher_leads():
                return board_refresh.reply("unavailable")
            # «Actualizar pizarra» (contracts/board/refresh.v1): the student is
            # there, and has said nothing.
            pace.student_is_there()
            return await tutor.refresh_board(data.payload)

        ctx.room.local_participant.register_rpc_method(board_answers.RPC, board_answer)
        ctx.room.local_participant.register_rpc_method(board_refresh.RPC, refresh_board)
        await ctx.room.local_participant.set_attributes({board.RPC: "1"})
    if push_to_talk:
        await enable_push_to_talk(
            ctx,
            session,
            timing,
            tutor,
            gates,
            manual_flush=hearing.capabilities.manual_flush,
            handoff=handoff,
        )
        if handoff:
            ctx.room.local_participant.register_rpc_method(TEACHER_RPC, handoff.answer)
            tasks.append(asyncio.create_task(handoff.run()))
    logger.info(
        "session started", extra={"audience": audience, "language": language, "surface": surface}
    )


def main() -> None:
    # Checked here too so a misconfigured worker exits with one clear message
    # instead of registering and failing on its first session.
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command in {"start", "dev", "check"}:
        try:
            settings = Settings.from_env()
        except ConfigError as error:
            sys.exit(f"aule-agent: {error}")
        if not settings.gates_complete:
            logger.warning(
                "Content moderation or physical safety is unconfigured: "
                "only operator sessions will be accepted"
            )
        if settings.posthog_problem:
            # Optional: the worker runs without it.
            logger.warning("AI observability is off: %s", settings.posthog_problem)
        if command == "check":
            # The start-up check alone, without joining LiveKit: it exits 0
            # only when a child's session could start now.
            logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
            sys.exit(0 if asyncio.run(check_at_start(settings)) else 1)
    cli.run_app(server)


if __name__ == "__main__":
    main()
