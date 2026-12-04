"""Every image a student shows goes through one gate before the model sees it."""

import pytest
from livekit import rtc

from aule_agent.moderation import Action, Finding, classify_seen
from aule_agent.safety import Gates


def frame() -> rtc.VideoFrame:
    return rtc.VideoFrame(4, 4, rtc.VideoBufferType.RGBA, bytes(4 * 4 * 4))


@pytest.mark.parametrize(
    ("finding", "action", "reply"),
    [
        (Finding(), Action.ALLOW, None),
        # Flagged: set aside without blame, never sent on.
        (Finding(categories=("sexual",)), Action.REDIRECT, "declined"),
        (Finding(categories=("violence/graphic",)), Action.REDIRECT, "declined"),
        # Harm a child may be facing gets the caring lines words get.
        (Finding(categories=("self-harm",)), Action.SUPPORT, "self_harm_support"),
        (Finding(categories=("sexual", "sexual/minors")), Action.SUPPORT, "child_support"),
        # Not checked is not safe: the photo is asked for again.
        (Finding(available=False), Action.UNAVAILABLE, "homework_unreachable"),
    ],
)
def test_an_image_is_used_only_when_the_check_finds_nothing(finding, action, reply):
    decision = classify_seen(finding)
    assert (decision.action, decision.reply) == (action, reply)


class Moderation:
    def __init__(self, finding=None, error=None):
        self.finding, self.error, self.seen = finding, error, []

    async def check_image(self, jpeg):
        self.seen.append(jpeg)
        if self.error is not None:
            raise self.error
        return self.finding


async def test_the_gate_sends_the_provider_a_jpeg_and_flags_what_it_sets_aside():
    moderation = Moderation(Finding(categories=("sexual",)))
    flags = []
    gates = Gates(moderation=moderation, report=lambda *flag: flags.append(flag))

    decision = await gates.seen(frame())

    assert not decision.allowed and decision.reply == "declined"
    assert moderation.seen[0][:2] == b"\xff\xd8", "a JPEG"
    # Sexual content in an image has a category of its own, which the team is
    # mailed of; the child still hears the line that sets it aside.
    assert flags == [("moderation_input", "redirect", ["sexual_image", "sexual"])]


async def test_only_sexual_content_in_an_image_has_the_image_category():
    flags = []
    gates = Gates(
        moderation=Moderation(Finding(categories=("violence/graphic",))),
        report=lambda *flag: flags.append(flag),
    )

    await gates.seen(frame())

    assert flags == [("moderation_input", "redirect", ["violence"])]


async def test_a_gate_that_fails_says_no():
    gates = Gates(moderation=Moderation(error=RuntimeError("down")))

    assert (await gates.seen(frame())).action == Action.UNAVAILABLE


async def test_without_moderation_an_image_passes_as_words_do():
    assert (await Gates().seen(frame())).allowed
