"""«9, 18, 27, 36. son 36, es 3 x 9» is the answer 36, and the 27 passed over is not.

A student counts aloud up to their result. When the count goes past the right one, that
number was said and is no answer: told right, a wrong answer is praised, and sent to the
platform it closes their problem as solved. The number a count ends in still is one.
Every number and name here is invented.
"""

import pytest
from test_a_step_is_not_the_answer import not_checked
from test_checks import calls_in, spoken
from test_own_arithmetic import told_in, tutor_with
from test_tutor import ScriptedChecker, Session

from aule_agent import answers
from aule_agent.platform import OpenExercise

START = {"es": "Cuéntame, ¿cómo lo pensaste?", "en": "Tell me, how did you think about it?"}

# The turn, the operation it names, and the result they give: None when it gives none
# that can be told from the count.
PASSED = [
    ("es", "9, 18, 27, 36. son 36, es 3 x 9", "3 × 9", "36"),
    ("es", "9, 18, 27, 36. es 3 x 9", "3 × 9", None),
    ("es", "9, 18, 27, 36, 45. son 45, es 3 x 9", "3 × 9", "45"),
    ("es", "18, 27, 36. son 36, es 3 x 9", "3 × 9", "36"),
    ("es", "son 36, es 3 x 9. 9, 18, 27, 36", "3 × 9", None),
    ("es", "nueve, dieciocho, veintisiete, treinta y seis. es tres por nueve", "3 × 9", None),
    ("es", "9 y 9 son 18 y 9 son 27 y 9 son 36, es 3 x 9", "3 × 9", "36"),
    # The last one is theirs only until they give another result.
    ("es", "9, 18, 27. son 36, es 3 x 9", "3 × 9", None),
    ("es", "9, 18, 27. son 25, es 3 x 9", "3 × 9", None),
    # One by one, and back.
    ("es", "26, 27, 28, 29. son 29, es 25 + 3", "25 + 3", None),
    ("es", "20, 15, 10. son 10, es 20 - 5", "20 − 5", None),
    ("en", "9, 18, 27, 36. there are 36, it's 3 x 9", "3 × 9", "36"),
    ("en", "8, 16, 24, 32. it's 3 times 8", "3 × 8", None),
]
# The count ends in it, or they come back to it.
GIVEN = [
    ("es", "9, 18, 27. es 3 x 9"),
    ("es", "9, 18, 27. son 27, es 3 x 9"),
    ("es", "9, 18, 27, y ya. es 3 x 9"),
    ("es", "9 y 9 son 18 y 9 son 27, es 3 x 9"),
    ("es", "9, 18, 27, 36, no, 27. es 3 x 9"),
    ("es", "9, 18, 27, 36. son 27, es 3 x 9"),
    ("en", "9, 18, 27, and that's it. it's 3 x 9"),
]


class Judge(ScriptedChecker):
    """A platform that closes the exercise only with its right answer."""

    async def answer(self, said):
        self.calls.append(("answer", said))
        if answers.value(said) == answers.value(self.exercise.expression):
            self.exercise = None
            return "Correct. Say so."
        return "Not yet. Give one hint."


def theirs(expression):
    return Judge(exercise=OpenExercise(7, expression, brought=True))


@pytest.mark.parametrize(("language", "words", "expression", "result"), PASSED)
async def test_with_nothing_open_a_number_passed_over_is_not_told_right(
    language, words, expression, result
):
    tutor = await tutor_with(START[language], language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    if result is None:
        assert calls_in(turn_ctx) == [] and tutor._turn.reported == ()
        return
    # The result they give beside its operation is judged by it, and is wrong.
    assert f"Wrong: {expression} = {result}." in told_in(turn_ctx)
    assert "Right" not in told_in(turn_ctx)
    assert tutor._turn.reported == ({"expression": expression, "said": result, "right": False},)


@pytest.mark.parametrize(("language", "words", "expression", "result"), PASSED)
async def test_a_number_passed_over_does_not_solve_a_problem_of_theirs(
    language, words, expression, result
):
    checker = theirs(expression)
    tutor = await tutor_with(START[language], checker=checker, language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    # Open still, and the wrong result, when there is one, is the try that counts.
    assert checker.exercise is not None
    assert checker.calls == ([] if result is None else [("answer", result)])
    told = [item.output for item in calls_in(turn_ctx) if item.type == "function_call_output"]
    if result is None:
        assert told == []
        return
    assert len(told) == 1 and told[0].endswith("Not yet. Give one hint.")
    assert f"Wrong: {expression} = {result}." in told[0] and "Right" not in told[0]


@pytest.mark.parametrize(("language", "words"), GIVEN)
async def test_the_number_a_count_ends_in_is_their_result(language, words):
    tutor = await tutor_with(START[language], language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert "Right: 3 × 9 = 27" in told_in(turn_ctx)
    assert tutor._turn.reported == ({"expression": "3 × 9", "said": "27", "right": True},)


@pytest.mark.parametrize(("language", "words"), GIVEN)
async def test_the_number_a_count_ends_in_solves_a_problem_of_theirs(language, words):
    checker = theirs("3 × 9")
    tutor = await tutor_with(START[language], checker=checker, language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert checker.calls == [("answer", "27")] and checker.exercise is None
    assert "Right: 3 × 9 = 27" in told_in(turn_ctx)


@pytest.mark.parametrize(
    ("language", "asks", "words"),
    [
        ("es", "¿Cuánto es 3 x 9?", "9, 18, 27, y ya"),
        ("en", "What is 3 x 9?", "9, 18, 27, and that's it"),
    ],
)
async def test_a_count_that_stops_at_what_was_asked_is_right(language, asks, words):
    tutor = await tutor_with(asks, language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert "Right: 3 × 9 = 27" in told_in(turn_ctx)


@pytest.mark.parametrize(
    ("language", "asks", "words"),
    [
        ("es", "¿Cuánto es 3 x 9?", "9, 18, 27, 36"),
        ("en", "What is 3 x 9?", "9, 18, 27, 36"),
    ],
)
async def test_a_count_that_goes_past_what_was_asked_is_not(language, asks, words):
    tutor = await tutor_with(asks, language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert told_in(turn_ctx) == not_checked("36").strip() and tutor._turn.reported == ()


@pytest.mark.parametrize(
    ("language", "asks", "words", "right"),
    [
        # An answer each, with every operation known or not.
        (
            "es",
            "Dime cuánto es 3 x 8, 3 x 9 y 3 x 10.",
            "24, 27, 30",
            "3 × 8 = 24; 3 × 9 = 27; 3 × 10 = 30",
        ),
        ("es", "¿Cuánto es 3 x 8?", "la primera 24, la segunda 27 y la tercera 30", "3 × 8 = 24"),
        ("en", "What is 3 x 8?", "the first is 24, the second 27, the third 30", "3 × 8 = 24"),
        ("es", "¿Cuánto es 3 x 9?", "9, 18, 27. es 3 x 9 y 4 x 9 es 36", "3 × 9 = 27; 4 × 9 = 36"),
        # What they say after it is of something else.
        ("es", "¿Cuánto es 10 + 5?", "10 y 5, son 15, y para 20 me faltan 5", "10 + 5 = 15"),
        ("es", "¿Cuánto es 3 x 5?", "5, 10, 15. son 3 filas de 5", "3 × 5 = 15"),
    ],
)
async def test_numbers_that_go_up_in_steps_may_be_no_count(language, asks, words, right):
    tutor = await tutor_with(asks, language=language)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert f"Right: {right}." in told_in(turn_ctx)


@pytest.mark.parametrize(
    ("words", "sent"),
    [
        ("8 + 8 = 16, 16 + 8 = 24, 24 + 8 = 32. es 3 x 8", []),
        ("8 + 8 = 16, 16 + 8 = 24. es 3 x 8", ["24"]),
        ("3 x 8 = 24, 24 + 8 = 32", ["24"]),
    ],
)
async def test_a_sum_they_go_on_from_is_a_step_and_not_their_result(words, sent):
    checker = theirs("3 × 8")
    tutor = await tutor_with(START["es"], checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert [said for _, said in checker.calls] == sent
    assert (checker.exercise is None) == bool(sent)
    # Each sum is true, and told so as before.
    assert "24" in told_in(turn_ctx)
