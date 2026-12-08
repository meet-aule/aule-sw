"""The tutor teaches the way the student's school does (AUL-19).

One rule of the policy, the same for every student, so it stays in the prefix
the prompt cache reads. What changes from one student to another (the method
their guardian chose, how it teaches each skill of the plan) comes from the
platform with the student's part and the plan, never in the rules.
"""

import pytest

from aule_agent.prompts import INSTRUCTIONS, response_language
from aule_agent.tutor import Tutor

RULE = (
    "- Their school's way comes first: what they told or showed of how their class does it, then "
    'the plan\'s "How their school teaches" lines. With neither, before you show how to do '
    "something, ask how their teacher does it, or to see their notebook, and follow that. Use "
    "their class's words. Never call another way better; offer one only as a check after theirs."
)
# How the platform starts the lines of a plan that say it
# (apps/platform/src/supervisor.rs, SCHOOL_LABEL and TOPIC_LABEL).
LABEL = "How their school teaches"


class Gates:
    checks_spoken = True


class Checker: ...


async def screen(visual): ...


def tutors(language):
    """The plainest session and the most complete one."""
    plain = Tutor(language=language, gates=Gates())
    complete = Tutor(
        language=language,
        gates=Gates(),
        show=screen,
        offer=screen,
        checker=Checker(),
        breaks=True,
    )
    return plain, complete


@pytest.mark.parametrize("language", ["es", "en"])
def test_the_schools_way_comes_first_in_every_session(language):
    assert INSTRUCTIONS.count(RULE) == 1
    for tutor in tutors(language):
        instructions = tutor.instructions
        # One rule, among the teaching rules, and the language rule still last.
        assert instructions.count(RULE) == 1
        assert (
            instructions.index("How you teach:")
            < instructions.index(RULE)
            < instructions.index("How you speak:")
        )
        assert instructions.endswith(response_language(language))
        # It names the plan's lines by the words the platform starts them with.
        assert instructions.count(f'"{LABEL}"') == 1


@pytest.mark.parametrize("language", ["es", "en"])
def test_the_rule_is_every_students_and_what_is_theirs_comes_after_it(language):
    method = "Their school teaches math with the method «Método de ejemplo»: «Resumen inventado.»"
    plan = (
        "Plan for this session, from the supervisor:\n- Work on fractions.add: Due. Start with: "
        f"Ask.\n  {LABEL} it, to follow in your own words (do not read it out): «Guía inventada.» "
        "On the board: «fraction_bars inventado.» Avoid: «Aviso inventado.»"
    )
    one = Tutor(language=language, gates=Gates(), context=f"{method}\n\n{plan}")
    other = Tutor(language=language, gates=Gates(), context="Another student.")
    # The same rules for both, byte for byte: the prefix every student's cache shares.
    assert one._prompt().rules == other._prompt().rules
    assert one._prompt().rules.count(RULE) == 1
    # Their method and their plan are in the student's part, after the rules.
    for theirs in (method, plan):
        assert theirs in one._prompt().student
        assert theirs not in one._prompt().rules
        assert one.instructions.index(RULE) < one.instructions.index(theirs)
    assert one.instructions.endswith(response_language(language))
