"""«36 dividido 4 es 9» is 36 ÷ 4, as «36 dividido entre 4 es 9» is.

Children leave the «entre» out, and what they said was not read: a wrong one was not told
wrong. The platform's reader takes it already. Every number and name here is invented.
"""

import pytest
from test_checks import calls_in, spoken
from test_own_arithmetic import told_in, tutor_with
from test_tutor import ScriptedChecker, Session

from aule_agent.platform import OpenExercise

START = {"es": "Cuéntame, ¿cómo lo pensaste?", "en": "Tell me, how did you think about it?"}

SAID = [
    ("es", "36 dividido 4 es 9", "Right: 36 ÷ 4 = 9."),
    ("es", "36 dividido 4... es 9??", "Right: 36 ÷ 4 = 9."),
    ("es", "treinta y seis dividido cuatro es nueve", "Right: 36 ÷ 4 = 9."),
    ("es", "36 dividido 4 es 8", "Wrong: 36 ÷ 4 = 8."),
    ("es", "36 dividido 4 dividido 3 es 3", "Right: 36 ÷ 4 ÷ 3 = 3."),
    ("en", "36 divided 4 is 9", "Right: 36 ÷ 4 = 9."),
    ("en", "36 divided 4 is 8", "Wrong: 36 ÷ 4 = 8."),
    # With it, as before.
    ("es", "36 dividido entre 4 es 9", "Right: 36 ÷ 4 = 9."),
    ("es", "36 dividido por 4 es 8", "Wrong: 36 ÷ 4 = 8."),
    ("es", "36 entre 4 es 9", "Right: 36 ÷ 4 = 9."),
    ("en", "36 divided by 4 is 9", "Right: 36 ÷ 4 = 9."),
]
# No division of one number by the other, or none that is said so.
NOT_SAID = [
    ("es", "36 dividido en 4 grupos es 9"),
    ("es", "lo dividí 4 veces y es 9"),
    ("es", "36, lo dividí 4 veces, es 9"),
    ("es", "36 dividido 4 veces es 9"),
    ("es", "tengo 36 dividido. 4 son 9"),
    ("es", "el queso está dividido 4 partes, son 9"),
    ("en", "36 divided into 4 groups is 9"),
    ("en", "I divided 4 times and it is 9"),
    ("en", "36 divided 4 times is 9"),
]


@pytest.mark.parametrize(("language", "words", "told"), SAID)
async def test_a_division_said_with_no_by_is_verified(language, words, told):
    tutor = await tutor_with(START[language], language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert told in told_in(turn_ctx)


@pytest.mark.parametrize(("language", "words"), NOT_SAID)
async def test_what_says_no_division_is_left_as_it_was(language, words):
    tutor = await tutor_with(START[language], language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert calls_in(turn_ctx) == [] and tutor._turn.reported == ()


@pytest.mark.parametrize(
    ("language", "asks"), [("es", "¿Cuánto es 36 dividido 4?"), ("en", "What is 36 divided 4?")]
)
async def test_the_tutor_may_ask_it_so(language, asks):
    tutor = await tutor_with(asks, language=language)

    turn_ctx, _ = await spoken(tutor, Session(), "9")

    assert "Right: 36 ÷ 4 = 9." in told_in(turn_ctx)


@pytest.mark.parametrize(
    ("language", "words", "sent"),
    [
        ("es", "36 dividido 4 es 9", "9"),
        ("es", "36 dividido 4 es 8", "8"),
        ("en", "36 divided 4 is 8", "8"),
        ("es", "son 8, es 36 dividido 4, creo que son 8", "8"),
        ("es", "36 dividido entre 4 es 8", "8"),
    ],
)
async def test_with_the_exercise_open_its_result_goes_to_the_platform(language, words, sent):
    checker = ScriptedChecker(judged="What it says.", exercise=OpenExercise(7, "36 ÷ 4"))
    tutor = await tutor_with(START[language], checker=checker, language=language)

    await spoken(tutor, Session(), words)

    assert checker.calls == [("answer", sent)]


async def test_a_wrong_one_counts_as_a_try_at_a_problem_of_theirs():
    checker = ScriptedChecker(
        judged="Not yet. Give one hint.", exercise=OpenExercise(7, "36 ÷ 4", brought=True)
    )
    tutor = await tutor_with(START["es"], checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "36 dividido 4 es 8")

    assert "Wrong: 36 ÷ 4 = 8." in told_in(turn_ctx)
    assert checker.calls == [("answer", "8")] and checker.exercise is not None
