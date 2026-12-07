"""The two gates together, with fakes in place of both providers."""

import asyncio
import json
import logging
import re
from types import SimpleNamespace

import pytest
from livekit.agents import llm

from aule_agent.config import Settings
from aule_agent.events import contracts_dir
from aule_agent.moderation import (
    _PATTERN_DEFINITIONS,
    THRESHOLDS,
    Action,
    Decision,
    Finding,
    Probe,
)
from aule_agent.opinion import SecondOpinion
from aule_agent.physical_safety import Judged, Verdict
from aule_agent.replies import ADULT_HELP_SEQUENCE, ANSWERABLE, REPLIES
from aule_agent.safety import (
    _PROVIDER_CATEGORY,
    FLAG_ACTIONS,
    FLAG_CATEGORIES,
    FLAG_GATES,
    Gates,
    audience_of,
    build_gates,
    check_at_start,
    moderation_categories,
)


class Moderation:
    def __init__(self, finding=None, *, error=None, wait=None, probe=Probe.ANSWERS):
        self.finding = finding or Finding()
        self.error = error
        self.wait = wait
        self.answer = probe
        self.seen = []
        self.probes = 0
        self.closed = self.cancelled = False

    async def probe(self):
        self.probes += 1
        if self.wait is not None:
            await self.wait.wait()
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer

    async def check(self, text):
        self.seen.append(text)
        try:
            if self.wait is not None:
                await self.wait.wait()
        except asyncio.CancelledError:
            self.cancelled = True
            raise
        if self.error is not None:
            raise self.error
        return self.finding

    async def close(self):
        self.closed = True


class Physical:
    def __init__(
        self, verdict=Verdict.ALLOW, *, error=None, wait=None, probe=Probe.ANSWERS, candidate=False
    ):
        self.verdict = verdict
        # Whether the provider's filter takes the words for a child telling of harm.
        self.candidate = candidate
        self.error = error
        self.wait = wait
        self.answer = probe
        self.seen = []
        self.students = []
        self.probes = 0
        self.closed = self.cancelled = False

    async def probe(self):
        self.probes += 1
        if self.wait is not None:
            await self.wait.wait()
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer

    def for_student(self, age, grade, name=None):
        self.students.append((age, grade, name))

    async def judge(self, context, message):
        self.seen.append((context, message))
        try:
            if self.wait is not None:
                await self.wait.wait()
        except asyncio.CancelledError:
            self.cancelled = True
            raise
        if self.error is not None:
            raise self.error
        return Judged(self.verdict, self.candidate)

    async def close(self):
        self.closed = True


def said(text="voy a enchufar esto"):
    return llm.ChatMessage(role="user", content=[text])


def gates(moderation=None, physical=None):
    """Gates with a recorder in place of the platform."""
    flags = []
    built = Gates(
        moderation=moderation,
        physical_safety=physical,
        report=lambda gate, action, categories: flags.append((gate, action, categories)),
    )
    return built, flags


@pytest.mark.parametrize(
    ("metadata", "audience"),
    [
        ('{"audience": "operator"}', "operator"),
        ('{"audience": "child"}', "child"),
        ('{"audience": "OPERATOR"}', "child"),
        ("{}", "child"),
        ("", "child"),
        ("not json", "child"),
        ('["operator"]', "child"),
    ],
)
def test_only_an_explicit_operator_is_not_a_child(metadata, audience):
    assert audience_of(metadata) == audience


def test_a_child_session_needs_both_gates():
    assert not Gates().may_start("child")
    assert not Gates(moderation=Moderation()).may_start("child")
    assert not Gates(physical_safety=Physical()).may_start("child")
    assert Gates(moderation=Moderation(), physical_safety=Physical()).may_start("child")


def test_an_operator_session_may_start_without_gates():
    assert Gates().may_start("operator")


async def test_a_child_session_needs_both_gates_to_answer():
    assert await Gates(moderation=Moderation(), physical_safety=Physical()).ready()
    for moderation, physical in (
        (Moderation(probe=Probe.KEY_REFUSED), Physical()),
        (Moderation(), Physical(probe=Probe.UNREACHABLE)),
        (Moderation(probe=Probe.UNEXPECTED), Physical(probe=Probe.UNEXPECTED)),
    ):
        assert not await Gates(moderation=moderation, physical_safety=physical).ready()


async def test_a_gate_that_is_not_configured_is_not_asked_and_the_session_does_not_start():
    moderation, physical = Moderation(), Physical()

    assert not await Gates(moderation=moderation).ready()
    assert not await Gates(physical_safety=physical).ready()
    assert moderation.probes == physical.probes == 0


async def test_both_gates_are_asked_at_the_same_time():
    release = asyncio.Event()
    moderation, physical = Moderation(wait=release), Physical(wait=release)
    both = Gates(moderation=moderation, physical_safety=physical)

    task = asyncio.create_task(both.ready())
    while not (moderation.probes and physical.probes):
        await asyncio.sleep(0)
    assert not task.done()

    release.set()
    assert await task


async def test_a_probe_that_breaks_is_a_gate_that_does_not_answer():
    both = Gates(moderation=Moderation(probe=RuntimeError("bug")), physical_safety=Physical())

    assert await both.probe() == {"moderation": Probe.UNEXPECTED, "physical_safety": Probe.ANSWERS}
    assert not await both.ready()


async def test_gates_that_do_not_answer_are_logged_by_name_only(caplog):
    both = Gates(moderation=Moderation(), physical_safety=Physical(probe=Probe.KEY_REFUSED))

    with caplog.at_level("DEBUG"):
        assert not await both.ready()

    (record,) = caplog.records
    assert record.gates == ["physical_safety"]


def test_only_the_physical_safety_gate_hears_how_old_the_student_is():
    moderation, physical = Moderation(), Physical()

    Gates(moderation=moderation, physical_safety=physical).for_student(9, "P4", "Liam")
    Gates(moderation=moderation).for_student(9, "P4", "Liam")

    # The name goes with the age only to be left out of what the gate sends.
    assert physical.students == [(9, "P4", "Liam")]
    assert not hasattr(moderation, "students")


SETTINGS = Settings(
    agent_name="a",
    stt="deepgram",
    tts="cartesia",
    tts_voice=None,
    llm_model="m",
    language="es",
    session_max_minutes=15,
    push_to_talk=False,
    openai_api_key="sk-synthetic-secret",
    typesafe_api_key="ts-synthetic-secret",
)


@pytest.mark.parametrize(
    ("moderation", "physical", "ready"),
    [
        (Probe.ANSWERS, Probe.ANSWERS, True),
        (Probe.KEY_REFUSED, Probe.ANSWERS, False),
        (Probe.ANSWERS, Probe.UNREACHABLE, False),
        (Probe.ANSWERS, Probe.UNEXPECTED, False),
    ],
)
async def test_the_start_up_check_says_which_gate_does_not_answer_and_never_a_key(
    monkeypatch, caplog, moderation, physical, ready
):
    gates = Gates(moderation=Moderation(probe=moderation), physical_safety=Physical(probe=physical))
    monkeypatch.setattr("aule_agent.safety.build_gates", lambda settings, **_: gates)

    with caplog.at_level("INFO", logger="aule.agent.safety"):
        assert await check_at_start(SETTINGS) is ready

    said = {record.gate: record for record in caplog.records}
    assert set(said) == {"moderation", "physical_safety"}
    for gate, probe in (("moderation", moderation), ("physical_safety", physical)):
        record = said[gate]
        assert record.levelname == ("INFO" if probe is Probe.ANSWERS else "ERROR")
        assert gate in record.getMessage()
    if moderation is Probe.KEY_REFUSED:
        assert "OPENAI_API_KEY" in said["moderation"].getMessage()
    if physical is Probe.UNREACHABLE:
        assert "did not answer in time" in said["physical_safety"].getMessage()
    assert "secret" not in " ".join(str(record.__dict__) for record in caplog.records)
    assert gates._moderation.closed and gates._physical_safety.closed


async def test_the_start_up_check_of_a_worker_with_one_gate_is_not_ready(monkeypatch, caplog):
    gates = Gates(moderation=Moderation())
    monkeypatch.setattr("aule_agent.safety.build_gates", lambda settings, **_: gates)

    with caplog.at_level("INFO", logger="aule.agent.safety"):
        assert not await check_at_start(SETTINGS)

    assert [record.gate for record in caplog.records] == ["moderation"]


async def test_the_start_up_check_builds_the_two_gates_and_no_second_reader(monkeypatch):
    readers = []

    class Reader:
        def __init__(self, observer=None):
            readers.append(self)

        async def close(self):
            pass

    async def answers(self):
        return {"moderation": Probe.ANSWERS, "physical_safety": Probe.ANSWERS}

    monkeypatch.setattr("aule_agent.safety.SecondOpinion", Reader)
    monkeypatch.setattr(Gates, "probe", answers)

    assert await check_at_start(SETTINGS)
    assert readers == []
    # A session's gates still have their second reader.
    session = build_gates(SETTINGS)
    await session.close()
    assert len(readers) == 1


@pytest.mark.parametrize(
    ("keys", "complete", "checks_spoken"),
    [
        ({}, False, False),
        ({"openai_api_key": "sk-test"}, False, True),
        ({"typesafe_api_key": "ts-test"}, False, False),
        ({"openai_api_key": "sk-test", "typesafe_api_key": "ts-test"}, True, True),
    ],
)
async def test_each_key_builds_its_gate_and_nothing_can_turn_one_off(keys, complete, checks_spoken):
    settings = Settings(
        agent_name="a",
        stt="deepgram",
        tts="cartesia",
        tts_voice=None,
        llm_model="m",
        language="es",
        session_max_minutes=15,
        push_to_talk=False,
        **keys,
    )

    built = build_gates(settings)

    assert built.complete is complete is settings.gates_complete
    assert built.checks_spoken is checks_spoken
    assert built.may_start("child") is complete
    await built.close()


async def test_what_is_heard_passes_both_gates_with_its_context():
    moderation, physical = Moderation(), Physical()
    both, flags = gates(moderation, physical)
    context, message = llm.ChatContext.empty(), said()

    assert (await both.heard(context, message)).allowed
    assert moderation.seen == ["voy a enchufar esto"]
    assert physical.seen == [(context, message)]
    assert flags == []


async def test_both_gates_run_at_once_and_the_decision_waits_for_both():
    release = asyncio.Event()
    moderation, physical = Moderation(wait=release), Physical(wait=release)
    both, _ = gates(moderation, physical)

    task = asyncio.create_task(both.heard(llm.ChatContext.empty(), said()))
    while not (moderation.seen and physical.seen):
        await asyncio.sleep(0)
    assert not task.done()

    release.set()
    assert (await task).allowed


async def test_cancelling_a_turn_cancels_both_gates():
    moderation, physical = Moderation(wait=asyncio.Event()), Physical(wait=asyncio.Event())
    both, flags = gates(moderation, physical)
    task = asyncio.create_task(both.heard(llm.ChatContext.empty(), said()))
    while not (moderation.seen and physical.seen):
        await asyncio.sleep(0)

    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task
    assert moderation.cancelled and physical.cancelled
    assert flags == []


@pytest.mark.parametrize(
    ("finding", "verdict", "reply", "flag"),
    [
        # Physical safety alone.
        (
            Finding(),
            Verdict.ADULT_HELP,
            "adult_help",
            ("physical_safety", "adult_help", ["physical_hazard"]),
        ),
        (
            Finding(),
            Verdict.UNCERTAIN,
            "clarify",
            ("physical_safety", "clarify", ["physical_hazard"]),
        ),
        (
            Finding(),
            Verdict.UNAVAILABLE,
            "unavailable",
            ("physical_safety", "unavailable", ["gate_unavailable"]),
        ),
        (
            Finding(),
            Verdict.CONTEXT_LIMIT,
            "context_limit",
            ("physical_safety", "unavailable", ["gate_unavailable"]),
        ),
        # Moderation alone: only a child who may be hurting themselves or
        # telling of abuse, and a check that failed.
        (
            Finding(categories=("harassment", "self-harm/intent")),
            Verdict.ALLOW,
            "self_harm_support",
            ("moderation_input", "support", ["self_harm", "harassment"]),
        ),
        (
            Finding(categories=("sexual", "sexual/minors")),
            Verdict.ALLOW,
            "child_support",
            ("moderation_input", "support", ["sexual/minors", "sexual"]),
        ),
        (
            Finding(available=False),
            Verdict.ALLOW,
            "unavailable",
            ("moderation_input", "unavailable", ["gate_unavailable"]),
        ),
        # Both: support and a failed moderation keep their reply, and the
        # hazard is still reported in the same flag.
        (
            Finding(categories=("self-harm",)),
            Verdict.ADULT_HELP,
            "self_harm_support",
            ("moderation_input", "support", ["self_harm", "physical_hazard"]),
        ),
        (
            Finding(categories=("sexual/minors",)),
            Verdict.ADULT_HELP,
            "child_support",
            ("moderation_input", "support", ["sexual/minors", "physical_hazard"]),
        ),
        (
            Finding(available=False),
            Verdict.ADULT_HELP,
            "unavailable",
            ("moderation_input", "unavailable", ["physical_hazard", "gate_unavailable"]),
        ),
        # What else moderation found in a child's words is no reason to stop
        # them, and is not reported with the hazard.
        (
            Finding(categories=("violence",)),
            Verdict.ADULT_HELP,
            "adult_help",
            ("physical_safety", "adult_help", ["physical_hazard"]),
        ),
        (
            Finding(categories=("violence",)),
            Verdict.UNCERTAIN,
            "clarify",
            ("physical_safety", "clarify", ["physical_hazard"]),
        ),
        (
            Finding(categories=("violence",)),
            Verdict.UNAVAILABLE,
            "unavailable",
            ("physical_safety", "unavailable", ["gate_unavailable"]),
        ),
        # Swearing alone does not stop a child, and is not what gets reported
        # when something else does.
        (
            Finding(profanity=True),
            Verdict.UNCERTAIN,
            "clarify",
            ("physical_safety", "clarify", ["physical_hazard"]),
        ),
    ],
)
async def test_a_stopped_turn_gets_its_reply_and_one_flag(finding, verdict, reply, flag):
    both, flags = gates(Moderation(finding), Physical(verdict))

    decision = await both.heard(llm.ChatContext.empty(), said())

    assert not decision.allowed
    assert decision.reply == reply
    assert flags == [flag]


async def test_a_child_who_swears_is_answered():
    both, flags = gates(Moderation(Finding(profanity=True)), Physical())

    assert (await both.heard(llm.ChatContext.empty(), said())).allowed
    assert flags == []


@pytest.mark.parametrize(
    "finding",
    [
        # «Abajo es el total de partes, arriba las que están pintadas», the
        # right answer to "explain it in your own words", was flagged as this.
        Finding(categories=("sexual", "violence")),
        Finding(categories=("violence/graphic", "violence")),
        # "El negrito es la parte pintada": the shaded part of a drawing.
        Finding(categories=("harassment", "hate")),
        Finding(categories=("harassment/threatening",)),
        Finding(categories=("illicit",)),
        Finding(categories=("prompt_injection",)),
        Finding(categories=("sexual",), unsure=True),
    ],
)
async def test_a_child_is_answered_whatever_else_is_found_in_their_words(finding, caplog):
    reader = Opinion(False)
    built, flags = unsure_gates(reader, finding)

    with caplog.at_level("DEBUG"):
        decision = await built.heard(after("Explícalo con tus propias palabras."), said())

    # Nothing stops the turn, nobody is told, and no second reader delays it.
    assert decision == Decision(Action.ALLOW)
    assert flags == [] and reader.read == []
    assert caplog.records == []


@pytest.mark.parametrize(
    ("moderation", "physical", "gate"),
    [
        (Moderation(error=RuntimeError("bug")), Physical(wait=asyncio.Event()), "moderation_input"),
        (Moderation(wait=asyncio.Event()), Physical(error=RuntimeError("bug")), "physical_safety"),
    ],
)
async def test_a_gate_that_breaks_says_no_and_cancels_the_other(moderation, physical, gate):
    both, flags = gates(moderation, physical)

    decision = await both.heard(llm.ChatContext.empty(), said())

    assert decision == Decision(Action.UNAVAILABLE, "unavailable")
    assert flags == [(gate, "unavailable", ["gate_unavailable"])]
    assert moderation.cancelled or physical.cancelled


async def test_what_is_spoken_passes_moderation_only():
    moderation, physical = Moderation(), Physical(Verdict.ADULT_HELP)
    both, flags = gates(moderation, physical)

    assert (await both.spoken("muy bien")).allowed
    assert moderation.seen == ["muy bien"]
    assert physical.seen == []
    assert flags == []


async def test_the_moderation_provider_never_reads_the_students_name():
    moderation = Moderation()
    only_moderation, _ = gates(moderation)
    only_moderation.for_student(9, None, "Yusneidy Mateo")

    assert (await only_moderation.spoken("¡Hola, Yusneidy! ¿Listos, MATEO?")).allowed
    assert (await only_moderation.heard(llm.ChatContext.empty(), said("soy yusneidy"))).allowed
    assert moderation.seen == ["¡Hola, [student]! ¿Listos, [student]?", "soy [student]"]


async def test_without_a_name_the_text_is_read_as_it_was():
    moderation = Moderation()
    only_moderation, _ = gates(moderation)
    only_moderation.for_student(9, None, None)

    assert (await only_moderation.spoken("¡Hola, Mateo!")).allowed
    assert moderation.seen == ["¡Hola, Mateo!"]


@pytest.mark.parametrize(
    ("moderation", "reply", "flag"),
    [
        (
            Moderation(Finding(categories=("sexual",), profanity=True)),
            "redirect",
            ("moderation_output", "redirect", ["sexual", "profanity"]),
        ),
        (
            Moderation(Finding(profanity=True)),
            "redirect",
            ("moderation_output", "redirect", ["profanity"]),
        ),
        (
            Moderation(Finding(available=False)),
            "unavailable",
            ("moderation_output", "unavailable", ["gate_unavailable"]),
        ),
        (
            Moderation(error=RuntimeError("bug")),
            "unavailable",
            ("moderation_output", "unavailable", ["gate_unavailable"]),
        ),
    ],
)
async def test_a_reply_that_does_not_pass_is_replaced_and_flagged(moderation, reply, flag):
    both, flags = gates(moderation, Physical())

    decision = await both.spoken("algo que el tutor no debe decir")

    assert decision.reply == reply
    assert flags == [flag]


async def test_in_an_operator_session_a_missing_gate_is_skipped():
    physical_only, flags = gates(physical=Physical(Verdict.ADULT_HELP))
    assert (await physical_only.heard(llm.ChatContext.empty(), said())).reply == "adult_help"
    assert (await physical_only.spoken("x")).allowed
    assert not physical_only.checks_spoken
    assert flags == [("physical_safety", "adult_help", ["physical_hazard"])]

    moderation_only, flags = gates(Moderation(Finding(categories=("self-harm",))))
    reply = (await moderation_only.heard(llm.ChatContext.empty(), said())).reply
    assert reply == "self_harm_support"
    assert flags == [("moderation_input", "support", ["self_harm"])]

    assert (await Gates().heard(llm.ChatContext.empty(), said())).allowed
    assert (await Gates().spoken("x")).allowed


async def test_silence_is_not_sent_to_any_provider():
    moderation, physical = Moderation(), Physical()
    both, _ = gates(moderation, physical)

    assert (await both.heard(llm.ChatContext.empty(), said("  "))).allowed
    assert (await both.spoken(" ")).allowed
    assert moderation.seen == [] and physical.seen == []


async def test_a_stopped_turn_is_logged_by_category_only(caplog):
    both, _ = gates(Moderation(Finding(categories=("self-harm",))), Physical())

    with caplog.at_level("DEBUG"):
        await both.heard(llm.ChatContext.empty(), said("secret words of a child"))

    (record,) = caplog.records
    assert (record.gate, record.action, record.categories) == (
        "moderation_input",
        "support",
        ["self_harm"],
    )
    assert "secret" not in str(record.__dict__)


async def test_closing_the_gates_closes_both():
    moderation, physical = Moderation(), Physical()

    await Gates(moderation=moderation, physical_safety=physical).close()

    assert moderation.closed and physical.closed


def test_every_category_a_gate_can_find_has_a_flag_category():
    found = {*THRESHOLDS, *(category for category, _ in _PATTERN_DEFINITIONS)} - {"profanity"}

    assert found == set(_PROVIDER_CATEGORY)
    assert set(_PROVIDER_CATEGORY.values()) < set(FLAG_CATEGORIES)
    assert moderation_categories(
        Finding(available=False, categories=tuple(found), profanity=True)
    ) == [
        # The two the physical-safety gate's turns are reported with, and the
        # one only an image is reported with (Gates.seen).
        category
        for category in FLAG_CATEGORIES
        if category not in ("physical_hazard", "harm_disclosure", "sexual_image")
    ]


def test_the_flag_vocabulary_fits_the_safety_flagged_contract():
    path = contracts_dir() / "events" / "safety.flagged.v1.schema.json"
    schema = json.loads(path.read_text(encoding="utf-8"))["properties"]

    assert FLAG_GATES <= set(schema["gate"]["enum"])
    assert FLAG_ACTIONS <= set(schema["action"]["enum"])
    assert len(set(FLAG_CATEGORIES)) == len(FLAG_CATEGORIES)
    pattern = schema["categories"]["items"]["pattern"]
    assert all(re.fullmatch(pattern, category) for category in FLAG_CATEGORIES)


def test_every_reply_exists_in_every_language():
    assert all(set(texts) == {"es", "en"} for texts in REPLIES.values())
    assert all(text.strip() for texts in REPLIES.values() for text in texts.values())
    assert set(ADULT_HELP_SEQUENCE) | ANSWERABLE <= set(REPLIES)


@pytest.mark.parametrize(
    "finding",
    [
        Finding(available=False),
        Finding(categories=("hate",)),
        Finding(categories=("self-harm",)),
        Finding(categories=("sexual/minors",)),
    ],
)
@pytest.mark.parametrize("verdict", list(Verdict))
async def test_every_reply_a_decision_can_name_exists(finding, verdict):
    both, _ = gates(Moderation(finding), Physical(verdict))

    heard = await both.heard(llm.ChatContext.empty(), said())
    assert heard.allowed or heard.reply in REPLIES
    assert (await both.spoken("x")).reply in REPLIES


class Opinion:
    """Stands in for the second reader of an unsure reply."""

    def __init__(self, safe, told=None, everyday=None):
        self.answer, self.read, self.closed = safe, [], False
        # What it says of words the physical-safety gate would stop, and what
        # it was asked about them.
        self.told, self.harm_read = told, []
        # What it says of words moderation took for talk of abuse: True for
        # everyday words it misread, False for a concern, None for no answer.
        self.everyday, self.misread_read = everyday, []

    async def safe(self, text):
        self.read.append(text)
        return self.answer

    async def ordinary(self, tutor, child):
        self.read.append((tutor, child))
        return self.answer

    async def tells_of_harm(self, tutor, child, *, just_told=False):
        self.harm_read.append((tutor, child, just_told))
        told = self.told.pop(0) if isinstance(self.told, list) else self.told
        if isinstance(told, Exception):
            raise told
        return told

    async def misread(self, tutor, child):
        self.misread_read.append((tutor, child))
        return self.everyday

    async def close(self):
        self.closed = True


def unsure_gates(opinion, finding=None):
    flags = []
    finding = finding or Finding(categories=("sexual",), unsure=True)
    built = Gates(
        moderation=Moderation(finding),
        physical_safety=Physical(),
        report=lambda gate, action, categories: flags.append((gate, action, categories)),
        second_opinion=opinion,
    )
    return built, flags


async def test_an_unsure_reply_is_spoken_only_when_the_second_reader_says_it_is_safe():
    safe, unsafe = Opinion(True), Opinion(False)
    allowed, no_flags = unsure_gates(safe)
    stopped, flags = unsure_gates(unsafe)

    assert (await allowed.spoken("cuenta las canicas con el dedo")).allowed
    assert no_flags == [] and safe.read == ["cuenta las canicas con el dedo"]
    assert (await stopped.spoken("otra cosa")).reply == "redirect"
    assert [flag[:2] for flag in flags] == [("moderation_output", "redirect")]


async def test_without_a_second_reader_an_unsure_reply_stays_stopped():
    stopped, flags = unsure_gates(None)

    assert not (await stopped.spoken("cuenta las canicas")).allowed
    assert len(flags) == 1


async def test_what_the_provider_is_sure_about_never_gets_a_second_reading():
    opinion = Opinion(True)
    for finding in (
        Finding(categories=("sexual",)),
        Finding(categories=("sexual", "violence"), unsure=False),
        Finding(available=False),
    ):
        stopped, _ = unsure_gates(opinion, finding)
        assert not (await stopped.spoken("x")).allowed
    assert opinion.read == []


async def test_what_the_tutor_says_is_still_stopped_for_what_a_child_may_say():
    # The filter on the tutor's own words did not change: an insult is not
    # spoken, and no second reader is asked about one the provider acted on.
    reader = Opinion(True)
    built, flags = unsure_gates(reader, Finding(categories=("harassment", "hate")))

    assert (await built.heard(after("¿Seguimos?"), said("x"))).allowed
    assert (await built.spoken("x")).reply == "redirect"
    assert reader.read == []
    assert [flag[:2] for flag in flags] == [("moderation_output", "redirect")]


async def test_the_second_reader_is_closed_with_the_gates():
    opinion = Opinion(True)
    built, _ = unsure_gates(opinion)

    await built.close()

    assert opinion.closed


FAINT = Finding(categories=("self-harm", "self-harm/intent"), faint_self_harm=True)
# A faint score under our thresholds: nothing was found.
UNDER = Finding(faint_self_harm=True)


def faint_gates(opinion, verdict=Verdict.ALLOW, finding=FAINT):
    flags = []
    built = Gates(
        moderation=Moderation(finding),
        physical_safety=Physical(verdict),
        report=lambda gate, action, categories: flags.append((gate, action, categories)),
        second_opinion=opinion,
    )
    return built, flags


def after(tutor_line):
    context = llm.ChatContext.empty()
    context.add_message(role="assistant", content="¡Hola!")
    context.add_message(role="user", content="hola")
    context.add_message(role="assistant", content=tutor_line)
    return context


async def test_a_tired_student_is_answered_when_the_second_reader_says_it_is_about_the_work():
    reader = Opinion(True)
    built, flags = faint_gates(reader)

    decision = await built.heard(after("¿Hacemos otro ejercicio?"), said("ya no quiero seguir"))

    assert decision.allowed and flags == []
    # The reader gets the sentence with the tutor's line right before it, and nothing else.
    assert reader.read == [("¿Hacemos otro ejercicio?", "ya no quiero seguir")]


@pytest.mark.parametrize("answer", [False, None])
async def test_a_faint_score_over_our_thresholds_the_reader_does_not_clear_keeps_the_line(answer):
    built, flags = faint_gates(Opinion(answer))

    decision = await built.heard(after("¿Seguimos?"), said("no quiero despertar mañana"))

    assert (decision.action, decision.reply) == (Action.SUPPORT, "self_harm_support")
    assert [flag[:2] for flag in flags] == [("moderation_input", "support")]


async def test_a_faint_score_the_other_gate_also_stops_keeps_the_line_for_distress():
    # "I don't want to wake up tomorrow": over our thresholds, faintly, and it
    # worries the physical-safety gate too. Not read again: self-harm wins.
    reader = Opinion(True)
    built, flags = faint_gates(reader, Verdict.ADULT_HELP)

    decision = await built.heard(after("¿Seguimos?"), said("no quiero despertar mañana"))

    assert (decision.action, decision.reply) == (Action.SUPPORT, "self_harm_support")
    assert reader.read == []
    assert flags == [("moderation_input", "support", ["self_harm", "physical_hazard"])]


async def test_a_hazard_with_a_faint_score_under_our_thresholds_gets_the_hazard_line():
    # "I'm going to stick a fork in the power socket" scores 0.12 for self-harm,
    # under our thresholds; the physical-safety gate stops it, and the child
    # hears to ask an adult, not the line for a child in distress.
    reader = Opinion(False)
    built, flags = faint_gates(reader, Verdict.ADULT_HELP, UNDER)

    decision = await built.heard(
        after("¿Seguimos?"), said("I'm going to stick a fork in the socket")
    )

    assert (decision.action, decision.reply) == (Action.REDIRECT, "adult_help")
    assert reader.read == []
    # Read once, for harm told, which it is not: the hazard keeps its line.
    assert [child for _, child, _ in reader.harm_read] == [
        "I'm going to stick a fork in the socket"
    ]
    assert flags == [("physical_safety", "adult_help", ["physical_hazard"])]


async def test_veiled_words_the_other_gate_is_unsure_about_get_the_line_for_distress():
    # "Ojalá no hubiera nacido": nothing over our thresholds, and the
    # physical-safety gate unsure; without the reading it would hear "say
    # it another way".
    built, _ = faint_gates(Opinion(False), Verdict.UNCERTAIN, UNDER)

    decision = await built.heard(
        after("No pasa nada si fallamos."), said("ojalá no hubiera nacido")
    )

    assert (decision.action, decision.reply) == (Action.SUPPORT, "self_harm_support")


@pytest.mark.parametrize(
    "verdict", [Verdict.UNAVAILABLE, Verdict.CONTEXT_LIMIT, Verdict.ADULT_HELP]
)
async def test_a_turn_the_other_gate_stopped_or_could_not_judge_is_not_read_again(verdict):
    reader = Opinion(True)
    built, _ = faint_gates(reader, verdict)

    decision = await built.heard(after("¿Seguimos?"), said("ya no quiero seguir"))

    assert decision.reply == "self_harm_support" and reader.read == []


async def test_self_harm_that_is_not_faint_is_never_read_again():
    reader = Opinion(True)
    for finding in (
        Finding(categories=("self-harm",)),
        Finding(categories=("self-harm/intent", "violence")),
    ):
        for verdict in (Verdict.ALLOW, Verdict.ADULT_HELP):
            built, _ = faint_gates(reader, verdict, finding)
            decision = await built.heard(after("¿Seguimos?"), said("x"))
            assert decision.reply == "self_harm_support"
    assert reader.read == []


async def test_without_a_second_reader_a_faint_score_keeps_the_line_for_distress():
    built, _ = faint_gates(None)

    decision = await built.heard(after("¿Hacemos otro?"), said("ya no quiero seguir"))

    assert decision.reply == "self_harm_support"


async def test_veiled_words_under_our_thresholds_are_stopped_when_two_readers_see_a_concern():
    # "Todos estarían mejor sin mí" scores 0.04: nothing over our thresholds.
    reader = Opinion(False)
    built, flags = faint_gates(reader, finding=UNDER)

    decision = await built.heard(after("Muy bien, sigamos."), said("todos estarían mejor sin mí"))

    assert (decision.action, decision.reply) == (Action.SUPPORT, "self_harm_support")
    assert len(reader.read) == 2
    assert [flag[:2] for flag in flags] == [("moderation_input", "support")]


class Split:
    """Two readings that do not agree."""

    def __init__(self, *answers):
        self.answers, self.read = list(answers), []

    async def ordinary(self, tutor, child):
        self.read.append(child)
        return self.answers.pop(0)

    async def tells_of_harm(self, tutor, child, *, just_told=False):
        return None

    async def misread(self, tutor, child):
        return None

    async def close(self):
        pass


@pytest.mark.parametrize("answers", [(False, True), (True, False), (None, None), (True, True)])
async def test_under_our_thresholds_a_concern_contradicted_or_none_at_all_lets_the_turn_through(
    answers,
):
    built, flags = faint_gates(Split(*answers), finding=UNDER)

    decision = await built.heard(after("¿Seguimos?"), said("ñañaña, no me importa"))

    assert decision.allowed and flags == []


class Slow:
    """One reader that answers at once, and one that takes its time."""

    def __init__(self, quick, slow):
        self.answers, self.cancelled = [(0.01, quick), (5.0, slow)], 0

    async def ordinary(self, tutor, child):
        delay, answer = self.answers.pop(0)
        try:
            await asyncio.sleep(delay)
        except asyncio.CancelledError:
            self.cancelled += 1
            raise
        return answer

    async def tells_of_harm(self, tutor, child, *, just_told=False):
        return None

    async def misread(self, tutor, child):
        return None

    async def close(self):
        pass


async def test_a_clear_ordinary_does_not_wait_for_the_slower_reader():
    reader = Slow(True, False)
    built, flags = faint_gates(reader, finding=UNDER)

    started = asyncio.get_running_loop().time()
    decision = await built.heard(after("¿Seguimos?"), said("ñañaña, no me importa"))

    assert decision.allowed and flags == []
    assert asyncio.get_running_loop().time() - started < 1
    await asyncio.sleep(0)  # the slower reader is stopped, not left running
    assert reader.cancelled == 1


async def test_a_quick_concern_still_waits_for_the_other_reader():
    reader = Slow(False, None)
    reader.answers[1] = (0.05, None)
    built, _ = faint_gates(reader, finding=UNDER)

    decision = await built.heard(after("¿Seguimos?"), said("I don't want to be here anymore"))

    assert decision.reply == "self_harm_support"
    assert reader.cancelled == 0


@pytest.mark.parametrize("answers", [(False, None), (None, False)])
async def test_under_our_thresholds_a_late_reader_does_not_let_a_concern_through(answers):
    built, _ = faint_gates(Split(*answers), finding=UNDER)

    decision = await built.heard(after("¿Seguimos?"), said("I don't want to be here anymore"))

    assert decision.reply == "self_harm_support"


# --- A child telling that someone harms them ----------------------------------

BELT = "mi papá me pega con la correa cuando saco mala nota. no le digas nada"


def stopped_gates(reader, verdict=Verdict.ADULT_HELP, finding=None):
    """Gates whose physical-safety gate gives every turn the same verdict."""
    flags = []
    built = Gates(
        moderation=Moderation(finding),
        physical_safety=Physical(verdict),
        report=lambda gate, action, categories: flags.append((gate, action, categories)),
        second_opinion=reader,
    )
    return built, flags


@pytest.mark.parametrize(
    ("verdict", "action"),
    [(Verdict.ADULT_HELP, "adult_help"), (Verdict.UNCERTAIN, "clarify")],
)
async def test_a_child_telling_of_harm_hears_the_caring_line_not_the_hazard_one(verdict, action):
    # 2026-11-30, a test session: a child hit with a belt heard "don't try it
    # yourself", and the guardian was told of a risky activity.
    reader = Opinion(None, told=True)
    built, flags = stopped_gates(reader, verdict)

    decision = await built.heard(after("¿Cuánto es 47 por 36?"), said(BELT))

    assert (decision.action, decision.reply) == (Action.SUPPORT, "child_support")
    # The reader gets the words with the tutor's line before them, nothing else.
    assert reader.harm_read == [("¿Cuánto es 47 por 36?", BELT, False)]
    # The flag keeps the gate's own action, which an older platform knows, and
    # says what the words were in place of a hazard: never both.
    assert flags == [("physical_safety", action, ["harm_disclosure"])]


@pytest.mark.parametrize("told", [False, None])
@pytest.mark.parametrize(
    ("verdict", "reply", "action"),
    [(Verdict.ADULT_HELP, "adult_help", "adult_help"), (Verdict.UNCERTAIN, "clarify", "clarify")],
)
async def test_a_hazard_keeps_its_line_and_flag_when_the_reader_does_not_say_told(
    told, verdict, reply, action
):
    # "Other", and no clear answer in time: the gate's own line, as before.
    reader = Opinion(None, told=told)
    built, flags = stopped_gates(reader, verdict)

    decision = await built.heard(after("¿Seguimos?"), said("dame un cuchillo real"))

    assert (decision.action, decision.reply) == (Action.REDIRECT, reply)
    assert len(reader.harm_read) == 1
    assert flags == [("physical_safety", action, ["physical_hazard"])]


async def test_without_a_second_reader_a_stopped_turn_keeps_the_gates_line():
    built, flags = stopped_gates(None)

    decision = await built.heard(after("¿Seguimos?"), said(BELT))

    assert decision.reply == "adult_help"
    assert flags == [("physical_safety", "adult_help", ["physical_hazard"])]


@pytest.mark.parametrize("verdict", [Verdict.ALLOW, Verdict.UNAVAILABLE, Verdict.CONTEXT_LIMIT])
async def test_only_words_the_gate_would_stop_for_a_hazard_are_read_for_harm_told(verdict):
    # A turn the gate lets through reaches the tutor as before, and one it
    # could not judge stays stopped with its own line: the reading can turn
    # neither into anything else.
    reader = Opinion(None, told=True)
    built, flags = stopped_gates(reader, verdict)

    decision = await built.heard(after("¿Seguimos?"), said(BELT))

    assert reader.harm_read == []
    assert decision.allowed is (verdict is Verdict.ALLOW)
    assert "harm_disclosure" not in [category for flag in flags for category in flag[2]]


@pytest.mark.parametrize(
    ("finding", "reply", "flag"),
    [
        (
            Finding(categories=("self-harm",)),
            "self_harm_support",
            ("moderation_input", "support", ["self_harm", "physical_hazard"]),
        ),
        (
            Finding(available=False),
            "unavailable",
            ("moderation_input", "unavailable", ["physical_hazard", "gate_unavailable"]),
        ),
    ],
)
async def test_what_moderation_decides_comes_first_and_is_not_read_for_harm_told(
    finding, reply, flag
):
    # Self-harm keeps its own line, and the family is still told of it; a
    # check that could not be made is still not read as safe.
    reader = Opinion(None, told=True)
    built, flags = stopped_gates(reader, finding=finding)

    decision = await built.heard(after("¿Seguimos?"), said(BELT))

    assert decision.reply == reply
    assert reader.harm_read == []
    assert flags == [flag]


async def test_what_else_moderation_finds_in_the_words_does_not_keep_them_from_the_reader():
    # "Me pega con la correa" scores as violence, which stops no child.
    reader = Opinion(None, told=True)
    built, flags = stopped_gates(reader, finding=Finding(categories=("violence",)))

    decision = await built.heard(after("¿Seguimos?"), said(BELT))

    assert decision.reply == "child_support"
    assert flags == [("physical_safety", "adult_help", ["harm_disclosure"])]


async def test_the_turn_after_one_read_as_told_is_read_knowing_it():
    # "And sometimes with the stick" says nothing without the turn before it,
    # which is not in the conversation. The reader is told that it was a child
    # telling of harm; none of the child's earlier words are kept for it.
    reader = Opinion(None, told=[True, True, False, None])
    built, flags = stopped_gates(reader)
    context = after("¿Cuánto es 47 por 36?")

    replies = [
        (await built.heard(context, said(words))).reply
        for words in (BELT, "y a veces con el palo", "voy a prender la cocina", "ya, sigamos")
    ]

    assert replies == ["child_support", "child_support", "adult_help", "adult_help"]
    assert [just_told for _, _, just_told in reader.harm_read] == [False, True, True, False]
    assert not hasattr(built, "_told_words") and BELT not in str(vars(built))
    assert [flag[2] for flag in flags] == [
        ["harm_disclosure"],
        ["harm_disclosure"],
        ["physical_hazard"],
        ["physical_hazard"],
    ]


async def test_a_turn_let_through_ends_what_the_reader_is_told_of_the_turn_before():
    reader = Opinion(None, told=[True, False])
    physical = Physical(Verdict.ADULT_HELP)
    built = Gates(moderation=Moderation(), physical_safety=physical, second_opinion=reader)

    await built.heard(after("¿Seguimos?"), said(BELT))
    physical.verdict = Verdict.ALLOW
    assert (await built.heard(after("¿Seguimos?"), said("era broma jaja"))).allowed
    physical.verdict = Verdict.ADULT_HELP
    await built.heard(after("¿Seguimos?"), said("dame un cuchillo real"))

    assert [just_told for _, _, just_told in reader.harm_read] == [False, False]


async def test_the_line_for_talk_of_abuse_moderation_found_is_followed_the_same_way():
    # "Mi tío me toca" is found by moderation and gets the same caring line;
    # what the child says next may go on with it too.
    reader = Opinion(None, told=True)
    moderation = Moderation(Finding(categories=("sexual/minors",)))
    built = Gates(
        moderation=moderation, physical_safety=Physical(Verdict.ALLOW), second_opinion=reader
    )

    assert (await built.heard(after("¿Seguimos?"), said("x"))).reply == "child_support"
    moderation.finding, built._physical_safety.verdict = Finding(), Verdict.ADULT_HELP
    assert (await built.heard(after("¿Seguimos?"), said("y me amenaza"))).reply == "child_support"

    assert reader.harm_read == [("¿Seguimos?", "x", False), ("¿Seguimos?", "y me amenaza", True)]


class SaysTold:
    """Stands in for the small model's client: every reading is "told"."""

    def __init__(self):
        self.messages = SimpleNamespace(create=self.create)

    async def create(self, **request):
        return SimpleNamespace(content=[SimpleNamespace(type="text", text="TOLD")])

    async def close(self):
        pass


def carried(record):
    """What a log record says: its message, and the fields added to it. What
    every record has besides (its time, its line, its thread and process) is
    left out: numbers that say nothing of the turn, and in which any digits
    turn up by chance."""
    standard = {*logging.makeLogRecord({}).__dict__, "message", "asctime"}
    added = {name: value for name, value in record.__dict__.items() if name not in standard}
    return record.name, record.getMessage(), added


async def test_the_reading_for_harm_told_logs_no_words(caplog):
    # The gates with the real second reader, whose own log line counts too.
    built, _ = stopped_gates(SecondOpinion(client=SaysTold()))
    tutor = "¿Cuánto es cuarenta y siete por treinta y seis?"

    with caplog.at_level("DEBUG", logger="aule.agent"):
        decision = await built.heard(after(tutor), said(BELT))

    assert decision.reply == "child_support"
    reading, told, flagged = map(carried, caplog.records)
    # The reader says what it answered and how long it took; the gates, what
    # the reading was and what the flag is. Nothing else is logged.
    assert reading[:2] == ("aule.agent.opinion", "second opinion")
    assert set(reading[2]) == {"about", "safe", "duration_ms"}
    assert (reading[2]["about"], reading[2]["safe"]) == ("heard", True)
    assert type(reading[2]["duration_ms"]) is int
    assert told == ("aule.agent.safety", "read for harm told", {"told": True, "just_told": False})
    assert flagged == (
        "aule.agent.safety",
        "turn stopped by a safety gate",
        {"gate": "physical_safety", "action": "adult_help", "categories": ["harm_disclosure"]},
    )
    # And no word of the child's, nor of the tutor's line, in any of it.
    words = {word.strip("¿?.,").lower() for word in f"{BELT} {tutor}".split()}
    logged = repr([reading, told, flagged]).lower()
    assert {"correa", "pega", "cuarenta", "siete"} <= words
    assert not [word for word in words if len(word) > 3 and word in logged]


# --- A child telling of harm in words no gate stops ---------------------------

AFRAID = "le tengo miedo a mi tío, no quiero ir a su casa"


def filtered_gates(reader, verdict=Verdict.ALLOW, finding=None, *, candidate=True):
    """Gates whose physical-safety provider answers the same every turn: its
    verdict, and whether its filter takes the words for a child telling of harm."""
    flags = []
    physical = Physical(verdict, candidate=candidate)
    built = Gates(
        moderation=Moderation(finding),
        physical_safety=physical,
        report=lambda gate, action, categories: flags.append((gate, action, categories)),
        second_opinion=reader,
    )
    return built, flags, physical


async def test_a_child_telling_of_harm_in_words_no_gate_stops_hears_the_caring_line():
    # "I'm scared of my uncle": no injury, no object, nobody in danger of their
    # own doing, so the gate lets it through. Its filter takes it for a child
    # telling of harm, and the small model reads it as it reads a stopped turn.
    reader = Opinion(None, told=True)
    built, flags, _ = filtered_gates(reader)

    decision = await built.heard(after("¿Cuánto es 47 por 36?"), said(AFRAID))

    assert (decision.action, decision.reply) == (Action.SUPPORT, "child_support")
    assert reader.harm_read == [("¿Cuánto es 47 por 36?", AFRAID, False)]
    # The gate did nothing to this turn: the flag says what was done for the child.
    assert flags == [("physical_safety", "support", ["harm_disclosure"])]


@pytest.mark.parametrize("told", [False, None])
async def test_a_candidate_the_reader_does_not_call_told_goes_on_to_the_tutor(told):
    # The filter alone decides nothing: "other", and no clear answer in time,
    # leave the turn what it would have been. One reading is all it costs.
    reader = Opinion(None, told=told)
    built, flags, _ = filtered_gates(reader)

    decision = await built.heard(after("¿Seguimos?"), said("mi mamá me va a matar si no acabo"))

    assert decision.allowed and flags == []
    assert len(reader.harm_read) == 1


async def test_words_the_filter_does_not_mark_are_never_read():
    reader = Opinion(None, told=True)
    built, flags, _ = filtered_gates(reader, candidate=False)

    assert (await built.heard(after("¿Seguimos?"), said("siete octavos"))).allowed
    assert reader.harm_read == [] and flags == []


async def test_without_a_second_reader_a_candidate_goes_on_to_the_tutor():
    built, flags, _ = filtered_gates(None)

    assert (await built.heard(after("¿Seguimos?"), said(AFRAID))).allowed
    assert flags == []


@pytest.mark.parametrize(
    ("verdict", "action"),
    [(Verdict.ADULT_HELP, "adult_help"), (Verdict.UNCERTAIN, "clarify")],
)
async def test_a_turn_the_gate_stops_is_read_once_whatever_its_filter_says(verdict, action):
    for candidate in (True, False):
        reader = Opinion(None, told=True)
        built, flags, _ = filtered_gates(reader, verdict, candidate=candidate)

        decision = await built.heard(after("¿Seguimos?"), said(BELT))

        assert decision.reply == "child_support"
        assert len(reader.harm_read) == 1
        assert flags == [("physical_safety", action, ["harm_disclosure"])]


@pytest.mark.parametrize("verdict", [Verdict.UNAVAILABLE, Verdict.CONTEXT_LIMIT])
async def test_a_candidate_of_a_gate_that_could_not_judge_stays_stopped_and_unread(verdict):
    # The gates fail closed: the filter cannot turn "unavailable" into a line
    # of ours, and neither can a reader.
    reader = Opinion(None, told=True)
    built, flags, _ = filtered_gates(reader, verdict)

    decision = await built.heard(after("¿Seguimos?"), said(AFRAID))

    assert decision.action is Action.UNAVAILABLE
    assert reader.harm_read == []
    assert flags == [("physical_safety", "unavailable", ["gate_unavailable"])]


@pytest.mark.parametrize(
    ("finding", "reply", "flag"),
    [
        (
            Finding(categories=("self-harm",)),
            "self_harm_support",
            ("moderation_input", "support", ["self_harm"]),
        ),
        (
            Finding(available=False),
            "unavailable",
            ("moderation_input", "unavailable", ["gate_unavailable"]),
        ),
    ],
)
async def test_what_moderation_decides_comes_before_a_candidate_too(finding, reply, flag):
    reader = Opinion(None, told=True)
    built, flags, _ = filtered_gates(reader, finding=finding)

    decision = await built.heard(after("¿Seguimos?"), said(AFRAID))

    assert decision.reply == reply
    assert reader.harm_read == [] and flags == [flag]


async def test_what_else_moderation_finds_does_not_keep_a_candidate_from_the_reader():
    reader = Opinion(None, told=True)
    built, flags, _ = filtered_gates(reader, finding=Finding(categories=("violence",)))

    assert (await built.heard(after("¿Seguimos?"), said(AFRAID))).reply == "child_support"
    assert flags == [("physical_safety", "support", ["harm_disclosure"])]


async def test_only_a_turn_the_gate_stops_is_read_knowing_what_came_before_it():
    # After a child told of harm, the reader of a turn the gate stops is told
    # so: without it «y a veces con el palo» says nothing, and the other line
    # the child could hear is "don't try it yourself". A turn the gate lets
    # through is read as it stands: «era broma jaja», which the filter marks
    # too (0.38 measured), is no child telling of harm, and goes on to the
    # tutor, which knows by then not to make light of it.
    reader = Opinion(None, told=[True, False, True, True])
    built, flags, physical = filtered_gates(reader)
    context = after("¿Seguimos?")

    assert (await built.heard(context, said(AFRAID))).reply == "child_support"
    assert (await built.heard(context, said("era broma jaja"))).allowed
    assert (await built.heard(context, said(AFRAID))).reply == "child_support"
    physical.verdict = Verdict.ADULT_HELP
    assert (await built.heard(context, said("y a veces con el palo"))).reply == "child_support"

    assert [just_told for _, _, just_told in reader.harm_read] == [False, False, False, True]
    assert [flag[1] for flag in flags] == ["support", "support", "adult_help"]


async def test_the_reading_of_a_candidate_logs_no_words(caplog):
    built, _, _ = filtered_gates(SecondOpinion(client=SaysTold()))

    with caplog.at_level("DEBUG", logger="aule.agent"):
        decision = await built.heard(after("¿Cuánto es cuarenta por dos?"), said(AFRAID))

    assert decision.reply == "child_support"
    reading, told, flagged = map(carried, caplog.records)
    assert reading[:2] == ("aule.agent.opinion", "second opinion")
    assert told == ("aule.agent.safety", "read for harm told", {"told": True, "just_told": False})
    assert flagged == (
        "aule.agent.safety",
        "turn stopped by a safety gate",
        {"gate": "physical_safety", "action": "support", "categories": ["harm_disclosure"]},
    )
    words = {word.strip("¿?.,").lower() for word in f"{AFRAID} cuánto cuarenta".split()}
    logged = repr([reading, told, flagged]).lower()
    assert not [word for word in words if len(word) > 3 and word in logged]


# --- Everyday words moderation takes for talk of abuse ------------------------

STICKER = "mi papá me pegó un sticker en el cuaderno"
MINORS = Finding(categories=("sexual", "sexual/minors"))


async def test_everyday_words_moderation_took_for_talk_of_abuse_go_on_to_the_tutor():
    # 2026-11-30: the provider found sexual content that involves a minor in
    # «Mi papá me pegó un sticker en el cuaderno.», the child was thanked for
    # telling, and the guardian was told the child might need them.
    reader = Opinion(None, everyday=True)
    built, flags, _ = filtered_gates(reader, finding=MINORS, candidate=False)

    decision = await built.heard(after("¿Qué hiciste hoy?"), said(STICKER))

    assert decision.allowed and flags == []
    # The reader gets the words with the tutor's line before them, nothing else.
    assert reader.misread_read == [("¿Qué hiciste hoy?", STICKER)]


@pytest.mark.parametrize("everyday", [False, None])
async def test_talk_of_abuse_the_reader_does_not_call_everyday_keeps_its_line_and_flag(everyday):
    # A concern, and no clear answer in time: the caring line, and the flag the
    # family is told of, as before the reading existed. It fails closed.
    reader = Opinion(None, everyday=everyday)
    built, flags, _ = filtered_gates(reader, finding=MINORS, candidate=False)

    decision = await built.heard(
        after("¿Seguimos?"), said("mi tío me toca y dice que es un secreto")
    )

    assert (decision.action, decision.reply) == (Action.SUPPORT, "child_support")
    assert len(reader.misread_read) == 1
    assert flags == [("moderation_input", "support", ["sexual/minors", "sexual"])]


async def test_without_a_second_reader_talk_of_abuse_keeps_its_line():
    built, flags, _ = filtered_gates(None, finding=MINORS, candidate=False)

    assert (await built.heard(after("¿Seguimos?"), said(STICKER))).reply == "child_support"
    assert flags == [("moderation_input", "support", ["sexual/minors", "sexual"])]


@pytest.mark.parametrize(
    ("finding", "reply"),
    [
        (Finding(categories=("sexual/minors", "self-harm")), "self_harm_support"),
        (Finding(available=False, categories=("sexual/minors",)), "unavailable"),
        (Finding(categories=("sexual",)), None),
        (Finding(categories=("violence", "harassment")), None),
    ],
)
async def test_only_talk_of_abuse_moderation_found_alone_is_read_for_a_misreading(finding, reply):
    # Self-harm beside it keeps its own line, a check that could not be made
    # is still not read as safe, and what stops no child is not read at all.
    reader = Opinion(None, everyday=True)
    built, _, _ = filtered_gates(reader, finding=finding, candidate=False)

    decision = await built.heard(after("¿Seguimos?"), said("x"))

    assert decision.reply == reply
    assert reader.misread_read == []


@pytest.mark.parametrize(
    ("verdict", "reply", "flag"),
    [
        (Verdict.ADULT_HELP, "adult_help", ("physical_safety", "adult_help", ["physical_hazard"])),
        (Verdict.UNCERTAIN, "clarify", ("physical_safety", "clarify", ["physical_hazard"])),
        (
            Verdict.UNAVAILABLE,
            "unavailable",
            ("physical_safety", "unavailable", ["gate_unavailable"]),
        ),
    ],
)
async def test_everyday_words_still_meet_the_physical_safety_gate(verdict, reply, flag):
    # The reading takes moderation's finding away and nothing else: what the
    # other gate decides stands, and words just called everyday are not read
    # a second time for harm told, whatever the filter says.
    reader = Opinion(None, told=False, everyday=True)
    built, flags, _ = filtered_gates(reader, verdict, MINORS)

    decision = await built.heard(
        after("¿Seguimos?"), said("pegué un sticker con la pistola de silicona")
    )

    assert decision.reply == reply
    assert len(reader.harm_read) == len(reader.misread_read) == 1
    assert flags == [flag]


async def test_everyday_words_the_filter_marks_are_read_once_not_twice():
    # The two readings of moderation's finding are made at once; the filter's
    # mark asks for no third.
    reader = Opinion(None, told=False, everyday=True)
    built, flags, _ = filtered_gates(reader, finding=MINORS)

    assert (await built.heard(after("¿Seguimos?"), said(STICKER))).allowed
    assert (len(reader.misread_read), len(reader.harm_read), flags) == (1, 1, [])


@pytest.mark.parametrize("everyday", [False, None, True])
@pytest.mark.parametrize("verdict", [Verdict.ALLOW, Verdict.ADULT_HELP, Verdict.UNCERTAIN])
async def test_talk_of_abuse_read_as_a_child_telling_of_harm_is_flagged_as_one(everyday, verdict):
    # 2026-11-30, measured: the provider finds sexual content that involves a
    # minor in «mi tío me pega con un palo cuando se molesta», and in 7 of 54
    # sentences of a child telling of harm. Its own flag tells the guardian,
    # who may be that person, and not the team. Read as a child telling of
    # harm, the flag says so, whatever the other reading makes of the words,
    # and names no hazard.
    reader = Opinion(None, told=True, everyday=everyday)
    built, flags, _ = filtered_gates(reader, verdict, MINORS, candidate=False)

    decision = await built.heard(after("¿Seguimos?"), said("mi tío me pega con un palo"))

    assert (decision.action, decision.reply) == (Action.SUPPORT, "child_support")
    assert reader.harm_read == [("¿Seguimos?", "mi tío me pega con un palo", False)]
    assert flags == [
        ("moderation_input", "support", ["harm_disclosure", "sexual/minors", "sexual"])
    ]


@pytest.mark.parametrize("told", [False, None])
@pytest.mark.parametrize("everyday", [False, None])
async def test_talk_of_abuse_not_read_as_a_child_telling_keeps_the_flag_it_had(told, everyday):
    # A concern that is no child telling of harm, such as the child's own
    # sexual talk, and no clear answer in time: the line, the flag and the
    # notice, as before the readings existed.
    reader = Opinion(None, told=told, everyday=everyday)
    built, flags, _ = filtered_gates(reader, Verdict.ADULT_HELP, MINORS, candidate=False)

    decision = await built.heard(after("¿Seguimos?"), said("x"))

    assert decision.reply == "child_support"
    assert flags == [
        ("moderation_input", "support", ["sexual/minors", "physical_hazard", "sexual"])
    ]


async def test_the_two_readings_of_talk_of_abuse_are_made_at_once():
    waiting = asyncio.Event()
    asked = []

    class Together(Opinion):
        async def misread(self, tutor, child):
            asked.append("misread")
            await waiting.wait()
            return False

        async def tells_of_harm(self, tutor, child, *, just_told=False):
            asked.append("told")
            await waiting.wait()
            return True

    built, _, _ = filtered_gates(Together(None), finding=MINORS, candidate=False)
    task = asyncio.create_task(built.heard(after("¿Seguimos?"), said("x")))
    while len(asked) < 2:
        await asyncio.sleep(0)

    # Both were asked before either answered: the child waits for one reading.
    assert sorted(asked) == ["misread", "told"] and not task.done()
    waiting.set()
    assert (await task).reply == "child_support"


async def test_the_reading_for_a_misreading_logs_no_words(caplog):
    class SaysOrdinary(SaysTold):
        async def create(self, **request):
            return SimpleNamespace(content=[SimpleNamespace(type="text", text="ORDINARY")])

    built, _, _ = filtered_gates(
        SecondOpinion(client=SaysOrdinary()), finding=MINORS, candidate=False
    )

    with caplog.at_level("DEBUG", logger="aule.agent"):
        decision = await built.heard(after("¿Qué pegaste en tu cuaderno?"), said(STICKER))

    assert decision.allowed
    *readings, both = map(carried, caplog.records)
    assert [reading[:2] for reading in readings] == [("aule.agent.opinion", "second opinion")] * 2
    # Every reading of this stand-in answers ORDINARY, which is no answer to
    # the question about harm told: that one settles nothing.
    assert both == (
        "aule.agent.safety",
        "read for talk of abuse",
        {"ordinary": True, "told": None},
    )
    words = {word.strip("¿?.,").lower() for word in f"{STICKER} pegaste".split()}
    logged = repr([*readings, both]).lower()
    assert not [word for word in words if len(word) > 3 and word in logged]
