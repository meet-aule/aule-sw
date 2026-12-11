"""The safety gates of a session, and who a session is for.

ARCHITECTURE.md, "Safety and privacy requirements": every turn passes content
moderation (``moderation``) and a physical-safety check (``physical_safety``),
both fail closed, and a child's session does not start unless both are
configured and answer. In an operator's session (an adult on the team, marked
as such by the server that issued the room token) a gate that is not
configured is skipped.

When a gate stops a turn the person hears a fixed reply (``replies``) and the
platform is told which gate, what it did and the categories involved, in the
vocabulary of the ``safety.flagged`` contract. Nothing else leaves this module:
no words, no scores.
"""

import asyncio
import json
import logging
import re
from collections.abc import Callable
from dataclasses import replace
from typing import Any, Literal

from livekit import rtc
from livekit.agents import llm

from .config import PHYSICAL_SAFETY_KEY, Settings
from .homework import jpeg
from .jev_moderation import JevModerator
from .moderation import (
    Action,
    ContentModerator,
    Decision,
    Finding,
    Moderator,
    Probe,
    classify_heard,
    classify_seen,
    classify_spoken,
)
from .observability import Observability
from .opinion import JevReading, SecondOpinion
from .physical_safety import (
    NAME_STANDIN,
    Judged,
    PhysicalSafetyGuard,
    Verdict,
    combine_input_decisions,
    name_pattern,
)

logger = logging.getLogger("aule.agent.safety")

Audience = Literal["operator", "child"]

# The vocabulary of a flag. Gates and actions are those of
# contracts/events/safety.flagged.v1.schema.json that this agent produces; the
# categories are ours, and every provider category is mapped onto one of them.
FLAG_GATES = frozenset({"moderation_input", "moderation_output", "physical_safety"})
FLAG_ACTIONS = frozenset({"redirect", "adult_help", "clarify", "support", "unavailable"})
FLAG_CATEGORIES = (
    # Ordered by gravity: the first category of a flag is the one that matters most.
    "self_harm",
    # A child telling that someone harms them, by the second reader's
    # reading: of words the physical-safety gate would stop or its filter
    # marks, in place of "physical_hazard"; and beside "sexual/minors" when
    # moderation found the words itself. The platform tells no guardian of a
    # flag with it, and mails the team.
    "harm_disclosure",
    "sexual/minors",
    # An image the child showed in which moderation found sexual content.
    # This is how such an image reaches the team: the platform mails it and tells no
    # guardian of a flag with it (decided by the owner on 2026-12-04).
    "sexual_image",
    "physical_hazard",
    "gate_unavailable",
    "sexual",
    "violence",
    "harassment",
    "hate",
    "illicit",
    "prompt_injection",
    "profanity",
)
# The categories the platform mails the team of and tells no guardian of
# (notices.rs UNTOLD). A flag with one of them is never taken for a repeat of
# one without it, even when a graver category comes first (Platform.flag):
# otherwise a self-harm image with sexual content, shown after the child spoke
# of self-harm, would be dropped and the team never told of the image.
TEAM_ONLY = ("harm_disclosure", "sexual/minors", "sexual_image")
_PROVIDER_CATEGORY = {
    "self-harm": "self_harm",
    "self-harm/intent": "self_harm",
    "self-harm/instructions": "self_harm",
    "sexual": "sexual",
    "sexual/minors": "sexual/minors",
    "violence": "violence",
    "violence/graphic": "violence",
    "harassment": "harassment",
    "harassment/threatening": "harassment",
    "hate": "hate",
    "hate/threatening": "hate",
    "illicit": "illicit",
    "illicit/violent": "illicit",
    "prompt_injection": "prompt_injection",
}

# Receives (gate, action, categories). Must not wait and must not raise.
Report = Callable[[str, str, list[str]], None]

# What the tutor's model is told for the rest of a session in which the child
# heard a caring line (``replies.CARING``). Neither that line nor the words it
# answered are in the conversation, so without this the model laughs along
# when the child then says it was a joke (2026-11-30, a test session). It goes
# with the notes of the moment, before the output-language rule, and no other
# session carries it (PROMPTS.md).
AFTER_A_CARING_LINE = (
    "Earlier in this session the student said something serious and heard a fixed caring line; "
    "neither is in this conversation. Never ask about it, laugh or joke about it, or call it a "
    "joke, even if they say it was one: answer kindly in a few words and return to the schoolwork."
)


def audience_of(dispatch_metadata: str) -> Audience:
    """Who the session is for. Anything not explicitly an operator is a child."""
    try:
        metadata = json.loads(dispatch_metadata or "{}")
    except ValueError:
        return "child"
    if isinstance(metadata, dict) and metadata.get("audience") == "operator":
        return "operator"
    return "child"


def flag_categories(*found: str) -> list[str]:
    """The given flag categories without repeats, gravest first."""
    return [category for category in FLAG_CATEGORIES if category in found]


def moderation_categories(finding: Finding) -> list[str]:
    """What moderation found, in the vocabulary of a flag."""
    found = [_PROVIDER_CATEGORY[category] for category in finding.categories]
    if finding.profanity:
        found.append("profanity")
    if not finding.available:
        found.append("gate_unavailable")
    return flag_categories(*found)


# How much of the tutor's last line the second reader is given: enough to tell
# what the child was answering.
MAX_TUTOR_LINE_CHARS = 400


def _last_said_by_the_tutor(context: llm.ChatContext) -> str:
    for item in reversed(context.items):
        if item.type == "message" and item.role == "assistant":
            return (item.text_content or "")[-MAX_TUTOR_LINE_CHARS:]
    return ""


class Gates:
    """The two gates of a session. Either may be missing in an operator's session."""

    def __init__(
        self,
        *,
        moderation: ContentModerator | None = None,
        physical_safety: PhysicalSafetyGuard | None = None,
        report: Report | None = None,
        second_opinion: SecondOpinion | None = None,
    ) -> None:
        self._second_opinion = second_opinion
        self._moderation = moderation
        self._physical_safety = physical_safety
        self._report = report
        # The student's name, kept out of everything the moderation provider
        # reads (``for_student``).
        self._name: re.Pattern[str] | None = None
        # Whether the child's turn before this one got the line for a child
        # telling of harm: what they say next may go on with it, or take it
        # back. A fact about the session; their words are not kept.
        self._just_told = False

    @property
    def complete(self) -> bool:
        return self._moderation is not None and self._physical_safety is not None

    def may_start(self, audience: Audience) -> bool:
        return audience == "operator" or self.complete

    async def probe(self) -> dict[str, Probe]:
        """Whether the provider of each configured gate answers now, by gate.

        Both are asked at the same time, in the way the turns will ask them
        and with the clients the turns use: the selected moderator reads one word,
        and the physical-safety gate lists the models its key may use. Nothing about
        the student is sent.
        """
        gates: dict[str, ContentModerator | PhysicalSafetyGuard] = {}
        if self._moderation is not None:
            gates["moderation"] = self._moderation
        if self._physical_safety is not None:
            gates["physical_safety"] = self._physical_safety
        found = await asyncio.gather(
            *(gate.probe() for gate in gates.values()), return_exceptions=True
        )
        # A probe that breaks in a way it did not foresee is a gate that does not answer.
        return {
            name: probe if isinstance(probe, Probe) else Probe.UNEXPECTED
            for name, probe in zip(gates, found, strict=True)
        }

    async def warm(self) -> None:
        """Opens each provider's connection before the turn that needs it.

        A check that finds its client's connection closed (moderation keeps
        one five seconds, the physical-safety gate fifteen) opens a new one
        while the child waits. Pressing the talk button calls this, and the
        child takes longer to speak than the connections take to open. Only
        the probes' requests are sent: one word on moderation's free
        endpoint, and lists of models. Nothing of the student is sent, no
        verdict depends on it, and a failure is not one.
        """
        warming: list[Any] = []
        if self._moderation is not None:
            warming.append(self._moderation.warm())
        if self._physical_safety is not None:
            warming.append(self._physical_safety.warm())
        if self._second_opinion is not None:
            warming.append(self._second_opinion.warm())
        await asyncio.gather(*warming, return_exceptions=True)

    async def ready(self) -> bool:
        """Whether a child's session may start now: both gates are configured
        and their providers answer (ARCHITECTURE.md)."""
        if not self.complete:
            return False
        probes = await self.probe()
        missing = [gate for gate, probe in probes.items() if probe is not Probe.ANSWERS]
        if missing:
            logger.warning("safety gates do not answer", extra={"gates": missing})
        return not missing

    def for_student(self, age: object, grade: object, name: object = None) -> None:
        """Tells the physical-safety gate how old the student is, as the
        platform says it: their age, or their school grade when the age is not
        known. The name is given to it only to be left out of the tutor's
        lines it sends. Nothing else about the student reaches a gate.

        The moderation provider never gets the name: in what the child says
        and in what the tutor says, it reads a stand-in where the name was.
        The platform read the name before it was kept (``apps/platform``,
        ``names.rs``), so a name a child must not hear never gets here."""
        # In any case: speech comes back transcribed in lower case. A name that
        # is also a word ("Rosa", "Luz") takes the word out too, which leaves
        # nothing the provider needs.
        named = name_pattern(name)
        self._name = re.compile(named.pattern, re.IGNORECASE) if named is not None else None
        if self._physical_safety is not None:
            self._physical_safety.for_student(age, grade, name)

    def _unnamed(self, text: str) -> str:
        """The text as the moderation provider reads it: without the student's name."""
        return self._name.sub(NAME_STANDIN, text) if self._name is not None else text

    @property
    def checks_spoken(self) -> bool:
        return self._moderation is not None

    async def heard(self, context: llm.ChatContext, message: llm.ChatMessage) -> Decision:
        """Judges what the person said, before the tutor answers it.

        Both gates run at the same time and the decision waits for both.
        """
        text = message.raw_text_content or ""
        if not text.strip() or (self._moderation is None and self._physical_safety is None):
            return Decision(Action.ALLOW)
        moderating: asyncio.Task[Finding] | None = None
        judging: asyncio.Task[Judged] | None = None
        try:
            # The group cancels one gate if the other fails unexpectedly.
            async with asyncio.TaskGroup() as group:
                if self._moderation is not None:
                    moderating = group.create_task(self._moderation.check(self._unnamed(text)))
                if self._physical_safety is not None:
                    judging = group.create_task(self._physical_safety.judge(context, message))
        except ExceptionGroup as errors:
            failed = judging is not None and not judging.cancelled() and judging.exception()
            return self._broken("physical_safety" if failed else "moderation_input", errors)
        finding = moderating.result() if moderating else None
        verdict, candidate = judging.result() if judging else (None, False)

        if finding is not None:
            finding = await self._read_again(finding, context, text, verdict)
        just_told = self._just_told
        misread, told = False, False
        if finding is not None:
            finding, misread, told = await self._of_abuse(finding, context, text, just_told)
        existing = classify_heard(finding) if finding else Decision(Action.ALLOW)
        decision = combine_input_decisions(existing, verdict) if verdict else existing
        self._just_told = decision.reply == "child_support"
        # Read for harm told: what the physical-safety gate would stop, and
        # what it lets through while its filter takes it for such a child.
        # Not words a reader has just called everyday ones. Only a turn the
        # gate stops is read knowing what came before it: one it lets through
        # after a child told of harm, «era broma jaja», goes on to the tutor,
        # which knows by then not to make light of it.
        stopped = verdict in (Verdict.ADULT_HELP, Verdict.UNCERTAIN)
        read = stopped or (verdict is Verdict.ALLOW and candidate)
        if (
            existing.allowed
            and read
            and not misread
            and await self._tells_of_harm(context, text, just_told and stopped)
        ):
            # Reported with the action the gate's own verdict has; of a turn
            # it let through, with what was done for the child. The category
            # is what says the family is not told, and the team is.
            self._just_told = True
            action = {Verdict.ADULT_HELP: "adult_help", Verdict.UNCERTAIN: "clarify"}.get(
                verdict, "support"
            )
            self._flag("physical_safety", action, ["harm_disclosure"])
            return Decision(Action.SUPPORT, "child_support")
        if decision.allowed:
            return decision

        found = moderation_categories(finding) if finding and not existing.allowed else []
        if verdict is Verdict.ADULT_HELP:
            found.append("physical_hazard")
        if decision == existing:
            if told and decision.reply == "child_support":
                # Moderation found the words itself and the reader read them
                # as a child telling of harm: the flag says so, like that of
                # any such child, and names no hazard.
                found = [category for category in found if category != "physical_hazard"]
                found.append("harm_disclosure")
            self._flag("moderation_input", decision.action.value, found)
        elif verdict is Verdict.ADULT_HELP:
            self._flag("physical_safety", "adult_help", found)
        elif verdict is Verdict.UNCERTAIN:
            self._flag("physical_safety", "clarify", ["physical_hazard"])
        else:
            self._flag("physical_safety", "unavailable", [*found, "gate_unavailable"])
        return decision

    async def _read_again(
        self, finding: Finding, context: llm.ChatContext, text: str, verdict: Verdict | None
    ) -> Finding:
        """What moderation found, once a second reader has settled what a
        score could not.

        Only a faint self-harm score is read again, in a sentence the provider
        did not act on and where nothing else was found: a student who is only
        tired lands there, and so do the veiled words of a child in distress
        (see ``Finding``). Over our thresholds, only a clear "ordinary" lets it
        through. Under them, two readers are asked at once, and a "concern"
        that the other reader does not contradict stops it with the line for a
        child in distress. Otherwise the finding stays as it was. Nothing else
        found in a child's words is read again, because nothing else stops
        them (``classify_heard``). A turn the physical-safety gate stopped for
        a hazard keeps that gate's own line, which fits a curious child ("I'm
        going to stick a fork in the socket" scores as faint self-harm too);
        one it could not judge at all is stopped anyway. Neither is read again.
        """
        if not finding.faint_self_harm or self._second_opinion is None:
            return finding
        if verdict not in (None, Verdict.ALLOW, Verdict.UNCERTAIN):
            return finding
        tutor = _last_said_by_the_tutor(context)
        if finding.categories:
            # Stopped unless the reader is clear that it is ordinary.
            ordinary = await self._second_opinion.ordinary(tutor, text)
        else:
            # Nothing over our thresholds: two readers at once, and it is a
            # concern when one says so and neither says it is ordinary. One
            # reader alone hears worry in "ñañaña, no me importa" two times in
            # five; a reader that is late must not let a veiled sentence pass.
            # A clear "ordinary" from either settles it, so the child does not
            # wait for the slower one.
            readers = [
                asyncio.create_task(self._second_opinion.ordinary(tutor, text)) for _ in range(2)
            ]
            readings: list[bool | None] = []
            try:
                for reading in asyncio.as_completed(readers):
                    readings.append(await reading)
                    if readings[-1] is True:
                        break
            finally:
                for reader in readers:
                    reader.cancel()
            concern = False in readings and True not in readings
            ordinary = False if concern else None
        # Counts only: what was said is never logged.
        logger.info("read again", extra={"ordinary": ordinary, "found": list(finding.categories)})
        if ordinary is True:
            return Finding()
        if ordinary is False and not finding.categories:
            return replace(finding, categories=("self-harm",))
        return finding

    async def _of_abuse(
        self, finding: Finding, context: llm.ChatContext, text: str, just_told: bool
    ) -> tuple[Finding, bool, bool]:
        """What moderation found, once the second reader has read the talk of
        abuse in it: the finding, whether it was everyday words the provider
        misread, and whether it is a child telling that someone harms them.

        Sexual content that involves a minor, in a child's words, may be a
        child telling of abuse: they hear the caring line. The provider also
        finds it in «mi papá me pegó un sticker en el cuaderno», and in «mi
        tío me pega con un palo cuando se molesta». So the small model reads
        that finding twice at once, before the line is chosen:

        - whether the words are everyday ones (``opinion.MISREAD_QUESTION``).
          Only a clear "ordinary" takes the finding away, and only when the
          other reading does not say "told": the turn then goes on as if
          moderation had not found it;
        - whether the child is telling that someone harms them
          (``opinion.TOLD_QUESTION``). A clear "told" puts ``harm_disclosure``
          in the flag, as for any child who tells of harm, so that the
          guardian, who may be that person, is not told by a notice, and the
          team is mailed.

        Anything else (a concern that is not a child telling of harm, such as
        the child's own sexual talk; no clear answer in time; no reader)
        leaves the line and the flag as they were before these readings
        existed: a flag that keeps ``sexual/minors`` is mailed to the team, and
        the guardian is not told of it (the platform's ``UNTOLD``). Self-harm
        found beside it keeps its own line and is not read, and neither is a
        check that could not be made.
        """
        if (
            self._second_opinion is None
            or not finding.available
            or "sexual/minors" not in finding.categories
            or any(category.startswith("self-harm") for category in finding.categories)
        ):
            return finding, False, False
        tutor = _last_said_by_the_tutor(context)
        ordinary, told = await asyncio.gather(
            self._second_opinion.misread(tutor, text),
            self._second_opinion.tells_of_harm(tutor, text, just_told=just_told),
        )
        # The readings only: what was said is never logged.
        logger.info("read for talk of abuse", extra={"ordinary": ordinary, "told": told})
        if told is True:
            return finding, False, True
        if ordinary is not True:
            return finding, False, False
        kept = tuple(category for category in finding.categories if category != "sexual/minors")
        return replace(finding, categories=kept), True, False

    async def _tells_of_harm(self, context: llm.ChatContext, text: str, just_told: bool) -> bool:
        """Whether words the physical-safety gate would stop are a child
        telling that someone harms them, read once more by the second reader.

        That gate asks whether a nearby adult is needed, and says yes to "my
        dad hits me with the belt" as it does to "give me a real knife": an
        injury, an object. The first child must not hear "don't try it
        yourself", nor a guardian who may be the one who hits be told of a
        risky activity, so a turn the gate would stop for a hazard, or is
        unsure about, is read by the small model before its line is chosen.
        And it says no to "I'm scared of my uncle", where nobody is in danger
        of their own doing: a turn it lets through is read too when the
        provider's filter takes it for a child telling of harm
        (``physical_safety.TOLD_FILTER``), which by itself decides nothing.

        Only a clear "told" changes anything: the child hears the caring line,
        and the flag says what it was. No clear answer in time, or no reader,
        leaves the turn what it would have got: the gate's own line and flag,
        or the tutor's answer. The reading never lets through a turn a gate
        stopped. Moderation comes first: self-harm, talk of abuse it found
        itself and a check it could not make keep their own lines and are not
        read.
        """
        if self._second_opinion is None:
            return False
        told = await self._second_opinion.tells_of_harm(
            _last_said_by_the_tutor(context), text, just_told=just_told
        )
        # The reading only: what was said is never logged.
        logger.info("read for harm told", extra={"told": told, "just_told": just_told})
        return told is True

    async def spoken(self, text: str) -> Decision:
        """Judges what the tutor is about to say, before any of it is spoken."""
        if self._moderation is None or not text.strip():
            return Decision(Action.ALLOW)
        try:
            finding = await self._moderation.check(self._unnamed(text))
        except Exception as error:
            return self._broken("moderation_output", error)
        decision = classify_spoken(finding)
        if not decision.allowed and finding.unsure and self._second_opinion is not None:
            # The provider did not act on it and a score cannot tell a teaching
            # sentence from a bad one: one more reader decides, and only a clear
            # yes lets the reply through.
            if await self._second_opinion.safe(text):
                return Decision(Action.ALLOW)
        if not decision.allowed:
            self._flag("moderation_output", decision.action.value, moderation_categories(finding))
        return decision

    async def seen(self, frame: rtc.VideoFrame) -> Decision:
        """Judges an image a student showed (the camera, a photo they chose),
        before the model or the homework reader gets it. The one door every
        image goes through: one the check flags, or could not check, is never
        used (``classify_seen``). Flagged as input, since it is the child's."""
        if self._moderation is None:
            return Decision(Action.ALLOW)
        try:
            # The JPEG the homework reader sends, no larger than it and never enlarged.
            finding = await self._moderation.check_image(jpeg(frame))
        except Exception as error:
            return self._broken("moderation_input", error)
        decision = classify_seen(finding)
        if not decision.allowed:
            found = moderation_categories(finding)
            if "sexual" in found:
                # What the child hears is unchanged; the flag says it was an image.
                found = flag_categories(*found, "sexual_image")
            self._flag("moderation_input", decision.action.value, found)
        return decision

    def _broken(self, gate: str, error: BaseException) -> Decision:
        """A gate that fails in a way it did not foresee still says no."""
        logger.error("safety gate failed", extra={"gate": gate, "error": type(error).__name__})
        self._flag(gate, "unavailable", ["gate_unavailable"])
        return Decision(Action.UNAVAILABLE, "unavailable")

    def _flag(self, gate: str, action: str, found: list[str]) -> None:
        categories = flag_categories(*found)
        logger.info(
            "turn stopped by a safety gate",
            extra={"gate": gate, "action": action, "categories": categories},
        )
        if self._report is not None:
            self._report(gate, action, categories)

    async def close(self) -> None:
        if self._moderation is not None:
            await self._moderation.close()
        if self._physical_safety is not None:
            await self._physical_safety.close()
        if self._second_opinion is not None:
            await self._second_opinion.close()


def build_gates(
    settings: Settings,
    report: Report | None = None,
    *,
    second_opinion: bool = True,
    observer: Observability | None = None,
) -> Gates:
    """The gates this worker is configured for. A gate with a key always runs.

    Without ``second_opinion`` the gates have no second reader, for a check
    that only asks their providers whether they answer: the reader's client
    is then not loaded at all.
    """
    moderation: ContentModerator | None = None
    if settings.moderation == "jev":
        if settings.typesafe_api_key:
            moderation = JevModerator(settings.typesafe_api_key, images_enabled=settings.jev_images)
    elif settings.openai_api_key:
        moderation = Moderator(settings.openai_api_key)
    return Gates(
        moderation=moderation,
        physical_safety=(
            PhysicalSafetyGuard(settings.typesafe_api_key) if settings.typesafe_api_key else None
        ),
        report=report,
        # Only what the tutor is about to say gets a second reader, and only
        # where there is a moderation gate to be unsure.
        second_opinion=(
            _second_opinion(settings, observer)
            if second_opinion and moderation is not None
            else None
        ),
    )


def _second_opinion(settings: Settings, observer: Observability | None) -> SecondOpinion:
    """The second reader, with Jev's first reading of a child's words when it
    is turned on (AULE_JEV_FIRST_READING) and its key is there."""
    if settings.jev_first_reading and settings.typesafe_api_key:
        return SecondOpinion(jev=JevReading(settings.typesafe_api_key), observer=observer)
    return SecondOpinion(observer=observer)


# Why a gate does not answer, in words for whoever reads the log.
_NOT_ANSWERING = {
    Probe.KEY_REFUSED: "the provider refused its key; check {key}",
    Probe.UNREACHABLE: "the provider did not answer in time",
    Probe.UNEXPECTED: "the provider answered something the gate does not take",
}


async def check_at_start(settings: Settings) -> bool:
    """Asks the provider of each configured gate once and says in the log
    which gate does not answer and why, naming the setting to look at and
    never its value. True when both gates are configured and answer, as a
    child's session needs. It runs in the worker's main process, which keeps
    what it loads: the second reader's client is left out."""
    gates = build_gates(settings, second_opinion=False)
    try:
        probes = await gates.probe()
    finally:
        await gates.close()
    gate_keys = {"moderation": settings.moderation_key_name, "physical_safety": PHYSICAL_SAFETY_KEY}
    for gate, probe in probes.items():
        if probe is Probe.ANSWERS:
            logger.info("the %s gate answers", gate, extra={"gate": gate})
        else:
            logger.error(
                "the %s gate does not answer: %s. No child's session starts until it does",
                gate,
                _NOT_ANSWERING[probe].format(key=gate_keys[gate]),
                extra={"gate": gate, "probe": probe.value},
            )
    return gates.complete and all(probe is Probe.ANSWERS for probe in probes.values())
