"""What every call to the tutor's model carries: its instructions and its tools.

Both are paid on every turn and both slow the first word, so they must not
grow unnoticed. The budgets sit a little above today's size: a change that
needs more raises them here, on purpose, with a reason in its pull request.
"""

import json

import pytest

from aule_agent import visuals
from aule_agent.prompts import INSTRUCTIONS, response_language
from aule_agent.tutor import Tutor

# Characters of static policy in the most complete session, the final language
# rule included: es 5,195 and en 5,186, with the analogy rule, the checking rule
# for answers checked in code, the reply-length rule (#225), the three rules of
# the 2026-11-25 test session (every exercise and example is shown, each new one
# has other numbers and a new setting, and the student explains an interest the
# tutor does not know well) and the three of a pilot session on 7 Dec 2026:
# what they are asked to look at is drawn first, an interest never replaces the
# topic's own object, and only the student or the clock ends a session. Raised
# on purpose: from 4,000 when the analogy and checking rules, approved together
# on 2026-11-25, did not fit beside the length rule; from 4,100 for the three
# rules of that test session; from 4,450 for the three of that pilot session;
# and from 4,875 for what a first session's tests showed (#577): the tutor uses
# their name and their words, starts from a request at once, answers a direct
# why before it asks, follows an interest up once and sets its examples in it,
# guesses nobody's gender, meets thanks with a warm word, and calls end_session
# when they ask to stop. All but the last replaced or extended a sentence that
# was there; 322 characters more in all, and the rule for a greeting, which no
# model writes, left.
INSTRUCTIONS_BUDGET = 5_200
# Characters of the tools' JSON: 16,923. Raised on purpose from 9,000
# (8,971 then) for offer_choices, the answers a student can tap under a
# question, whose description the owner approved; from 9,600 for the
# contracts of pose_exercise and check_answer (when to call each, what each
# argument means, what each returns), which were one line each and left
# skill_id and form undescribed; from 11,000 (10,978 then) for two
# drawings every screen can show, from Khan Academy's Perseus: the plot (its
# chart, categories, values and scale, about 1,410 characters) and the
# coordinate plane with its fixed figures (about 3,760); from 16,200 for
# end_session (350 characters, #577), how a session ends when its student asks;
# and from 16,550 for a bar chart of two series (about 420): with one bar for
# each name the tutor spoke of white and shaded bars that were not on the screen.
# What only a board draws, and every answer on it, is offered by the board's
# tool alone (below). No sentence of the prompt was added for the drawings.
TOOLS_BUDGET = 16_950
# Characters of the board's show tool, which a screen that takes the board gets
# in place of the plain one: 39,656 with every family of the Perseus program
# (number line, choices and gaps, arranging cards, plots, the coordinate plane
# and its graphs, typed answers, measuring and labelling). It is the request's
# cached prefix, so a turn pays it at the cache's price, but it still slows the
# first word: offering the families a student's stage needs is the next step.
# Raised from 39,700 for maps (kind map: its four fields and one line of help, about 950),
# and from 40,700 for the reviewed routes, told from the content (210 here, with one route);
# and from 40,950 for Peru's departments and provinces: three fields and a line of help (about 790),
# and that no other kind makes a map (about 190),
# and from 42,000 for its relief and rivers: two fields and a line of help (about 560).
BOARD_TOOL_BUDGET = 42_600
# Characters of the school's-way rule (AUL-19), 355 and its line break: every
# session carries it, with or without a screen. Counted as its own number, on
# top of the budget above, so that each says what it pays for.
SCHOOL_WAY_BUDGET = 360


class Gates:
    checks_spoken = True


class Checker: ...


async def screen(visual): ...


def complete(language):
    return Tutor(
        language=language,
        gates=Gates(),
        show=screen,
        offer=screen,
        checker=Checker(),
        breaks=True,
    )


@pytest.mark.parametrize("language", ["es", "en"])
def test_the_instructions_stay_within_their_budget(language):
    instructions = complete(language).instructions
    assert len(instructions) <= INSTRUCTIONS_BUDGET + SCHOOL_WAY_BUDGET, len(instructions)
    # Nothing half-assembled: no template braces, no empty sections.
    assert "{" not in instructions and "}" not in instructions
    assert "\n\n\n" not in instructions


def test_the_tools_stay_within_their_budget():
    tools = complete("es").tools
    size = sum(len(json.dumps(tool.info.raw_schema, ensure_ascii=False)) for tool in tools)
    assert size <= TOOLS_BUDGET, size


def test_the_board_tool_stays_within_its_budget():
    size = len(json.dumps(visuals.tool_schema(progressive=True), ensure_ascii=False))
    assert size <= BOARD_TOOL_BUDGET, size


@pytest.mark.parametrize("language", ["es", "en"])
def test_one_analogy_rule_keeps_the_exercises_operations_among_the_teaching_rules(language):
    instructions = complete(language).instructions
    teaching = instructions.index("How you teach:")
    speaking = instructions.index("How you speak:")
    rule = instructions.index(
        "- In analogies, preserve the operation, order and quantities, each number in its role"
    )
    # One rule, which every call carries: no second one on analogies elsewhere.
    assert instructions.lower().count("analog") == 1
    assert (
        teaching
        < rule
        < instructions.index("if the exercise adds, everything is put together")
        < instructions.index("nothing bought, spent, eaten or given away")
        < instructions.index("Use different numbers for worked examples.")
        < speaking
    )


@pytest.mark.parametrize("language", ["es", "en"])
def test_each_new_example_or_exercise_has_other_numbers_and_a_new_setting(language):
    instructions = complete(language).instructions
    # The test session of 2026-11-25 kept to one setting, and its exercises
    # were alike. The rule follows the analogy rule, among the teaching rules,
    # and every session carries it, with a screen or without one.
    rule = "- Give each new example or exercise different numbers and a setting not used yet."
    assert INSTRUCTIONS.count(rule) == 1 and instructions.count(rule) == 1
    assert (
        instructions.index("How you teach:")
        < instructions.index("Use different numbers for worked examples.")
        < instructions.index(rule)
        < instructions.index("How you speak:")
    )
    assert instructions.endswith(response_language(language))


@pytest.mark.parametrize("language", ["es", "en"])
def test_the_student_explains_an_interest_the_tutor_does_not_know_well(language):
    instructions = complete(language).instructions
    # In the test session of 2026-11-25 the tutor built its examples on an
    # interest the student named, without knowing it well. Since #577 it asks one
    # more question about any interest they share, and its examples are set in it.
    rule = (
        "- When they share an interest, ask one more question about it, truly curious; then "
        "set your examples in it, built on what they say, not on guesses."
    )
    assert INSTRUCTIONS.count(rule) == 1 and instructions.count(rule) == 1
    assert (
        instructions.index("How you teach:")
        < instructions.index("- Give each new example or exercise different numbers")
        < instructions.index(rule)
        < instructions.index("How you speak:")
    )
    assert instructions.endswith(response_language(language))


# Regression: #496, three rules for what a pilot session on 7 Dec 2026 showed: the
# tutor asked to look at something that was not on the board, and signed off by
# itself minutes into a long session.
@pytest.mark.parametrize("language", ["es", "en"])
def test_what_they_look_at_is_drawn_interests_stay_in_the_topic_and_the_clock_ends_it(language):
    instructions = complete(language).instructions
    for rule in (
        "Draw what you ask them to look at, with the values discussed (a clock at the time "
        "being read).",
        "An interest may name an example's objects, never replace the topic's own (a clock's "
        "hands), unless they are stuck and it keeps that picture.",
        "Never say goodbye or end the session: only the student or the clock does.",
        "Name what they mastered; sum up the work only once told time is nearly up.",
    ):
        assert instructions.count(rule) == 1, rule
    # Without a screen, nothing is drawn; the other two rules stay.
    plain = Tutor(language=language, gates=Gates()).instructions
    assert "Draw what you ask them to look at" not in plain
    assert "only the student or the clock does" in plain and "never replace the topic" in plain
    assert instructions.endswith(response_language(language))
