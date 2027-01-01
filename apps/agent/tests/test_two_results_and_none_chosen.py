"""«son 27 o 36, es 3 x 9» gives two results and chooses none: it is no answer.

The right one of the two was read as their answer: a student in doubt was told that they
were right, and a problem of theirs was closed as solved. Once they choose, what they chose
is their answer. Every number here is invented.
"""

import pytest
from test_checks import calls_in, spoken
from test_own_arithmetic import told_in, tutor_with
from test_tutor import ScriptedChecker, Session

from aule_agent.platform import OpenExercise

START = {"es": "Cuéntame, ¿cómo lo pensaste?", "en": "Tell me, how did you think about it?"}
ASKS = {"es": "¿Cuánto es 3 x 9?", "en": "What is 3 x 9?"}

NONE_CHOSEN = [
    ("es", "son 27 o 36, es 3 x 9"),
    ("es", "36 o 27, es 3 x 9"),
    ("es", "es 3 x 9, son veintisiete o treinta y seis"),
    ("es", "no sé si son 27 o 36, es 3 x 9"),
    ("es", "son 27 vasos o tal vez 36 vasos, es 3 x 9"),
    ("es", "¿27? ¿o 36? es 3 x 9"),
    ("es", "es 3 x 9, 25, 26 o 27"),
    ("es", "3 x 9 es 27 o 36"),
    ("es", "3 x 9 = 36 o 27"),
    ("en", "it's 27 or 36, it's 3 x 9"),
    ("en", "it's 3 x 9, 27 or maybe it's 36"),
    ("en", "3 x 9 is 27 or 36"),
]
CHOSEN = [
    ("es", "27 o 36, creo que 27. es 3 x 9"),
    ("es", "es 3 x 9. 36 o 27... son 27"),
    ("es", "27 o 36. 3 x 9 = 27"),
    # No two results: it says the same again, or the other number is of something else.
    ("es", "es 3 x 9, o sea 27"),
    ("es", "es 3 x 9 o 9 x 3, son 27"),
    ("es", "son 27, o 27 vasos, es 3 x 9"),
    ("es", "en 2 o 3 minutos lo hice, es 3 x 9, son 27"),
    ("en", "27 or 36, I think 27. it's 3 x 9"),
    ("en", "it's 3 x 9, 36 or rather 27"),
]


def theirs():
    return ScriptedChecker(
        judged="Correct. Say so.", exercise=OpenExercise(7, "3 × 9", brought=True), closes=True
    )


@pytest.mark.parametrize(("language", "words"), NONE_CHOSEN)
async def test_two_results_do_not_solve_a_problem_of_theirs(language, words):
    checker = theirs()
    tutor = await tutor_with(START[language], checker=checker, language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert checker.calls == [] and checker.exercise is not None
    assert "Right" not in str([getattr(item, "output", "") for item in calls_in(turn_ctx)])
    assert tutor._turn.reported == ()


@pytest.mark.parametrize("asks", [START, ASKS])
@pytest.mark.parametrize(("language", "words"), NONE_CHOSEN)
async def test_with_nothing_open_neither_is_told_right_or_wrong(language, words, asks):
    tutor = await tutor_with(asks[language], language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert calls_in(turn_ctx) == []
    assert tutor._turn.reported == ()


@pytest.mark.parametrize(
    ("language", "words"),
    [
        ("es", "3 x 9 es 27 o son 12 sumando 3 + 9"),
        ("en", "3 x 9 is 27 or it's 12 if I add 3 + 9"),
    ],
)
async def test_each_with_its_own_operation_is_verified_as_before(language, words):
    tutor = await tutor_with(START[language], language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert "3 × 9 = 27" in told_in(turn_ctx) and "3 + 9 = 12" in told_in(turn_ctx)


@pytest.mark.parametrize(("language", "words"), CHOSEN)
async def test_the_one_they_choose_solves_a_problem_of_theirs(language, words):
    checker = theirs()
    tutor = await tutor_with(START[language], checker=checker, language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    [(kind, said)] = checker.calls
    assert kind == "answer" and "27" in said and "36" not in said
    assert checker.exercise is None and "Correct. Say so." in told_in(turn_ctx)
