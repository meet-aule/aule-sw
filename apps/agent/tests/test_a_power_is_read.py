"""«5 por 2 elevado a 8», `5 * 2 ** 8` and «5 × 2⁸» are one exercise, 5 × 2^8.

A power was not read where the tutor asked it, nor written as an exercise, so «son 1280» was
never told right. It has one form, made in `powers`, for what the tutor asks, what the student
says and what the model writes. Every number here is invented.
"""

import time

import pytest
from test_checks import calls_in, spoken, the_tutor_said
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, tool

from aule_agent import answers, board_refresh, claims, powers
from aule_agent.tutor import Tutor

ASKED = {"es": "¿Cuánto es 5 por 2 elevado a 8?", "en": "What is 5 times 2 to the 8th?"}
# Each way of saying or writing a power, and the one form it is read in.
WAYS = {
    "es": [
        ("2^8", "2^8"),
        ("2 ** 8", "2^8"),
        ("2**8", "2^8"),
        ("2⁸", "2^8"),
        ("2^{8}", "2^8"),
        ("2 elevado a 8", "2^8"),
        ("2 elevado a la 8", "2^8"),
        ("2 elevado a la octava", "2^8"),
        ("2 a la octava", "2^8"),
        ("2 a la 8", "2^8"),
        ("dos a la octava", "2^8"),
        ("dos elevado a ocho", "2^8"),
        ("2 a la quinta potencia", "2^5"),
        ("2 al cuadrado", "2^2"),
        ("tres al cuadrado", "3^2"),
        ("2 al cubo", "2^3"),
        ("2¹⁰", "2^10"),
    ],
    "en": [
        ("2^8", "2^8"),
        ("2 ** 8", "2^8"),
        ("2⁸", "2^8"),
        ("2 to the power of 8", "2^8"),
        ("two to the power of eight", "2^8"),
        ("2 to the 8th", "2^8"),
        ("two to the eighth", "2^8"),
        ("2 raised to the 8th power", "2^8"),
        ("2 squared", "2^2"),
        ("two cubed", "2^3"),
    ],
}
SAID = [(language, *way) for language, ways in WAYS.items() for way in ways]


def over(language="es", **scripted):
    scripted = {"posed": "Exercise posed.", "judged": "What the platform says.", **scripted}
    checker = ScriptedChecker(**scripted)
    return Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 6), checker=checker), checker


def posed(checker):
    return [call[1] for call in checker.calls if call[0] == "pose"]


def sent(checker):
    return [call[1] for call in checker.calls if call[0] == "answer"]


def stated(words, language="es", asked=""):
    """What code finds of what the student states, with the tutor's question before it."""
    checked = claims.check(words, [], [asked] if asked else [], language, last=asked, asked=asked)
    return [(fact.expression, fact.said, fact.right) for fact in checked.facts]


# Regression: #1066. None of these was read as the operation it is.
@pytest.mark.parametrize(("language", "said", "power"), SAID)
def test_a_power_has_one_form_wherever_it_is_read(language, said, power):
    times = "por" if language == "es" else "times"
    asks = "¿Cuánto es {}?" if language == "es" else "What is {}?"
    assert answers.in_digits(said, language)[0] == power
    assert answers.asked_computation(asks.format(said), language) == power
    whole = answers.asked_computation(asks.format(f"5 {times} {said}"), language)
    assert whole == f"5 × {power}"
    assert answers.value(whole) == 5 * answers.value(power)


@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "2 a la cuarta caja"),
        ("es", "Le di 2 a la cuarta."),
        ("es", "3 a la primera y 2 a la cuarta"),
        ("es", "de la 2 a la 8"),
        ("es", "pasa 2 al cuadrado"),
        ("es", "2 al cuadrado azul"),
        ("es", "x al cuadrado"),
        ("es", "4 cm al cuadrado"),
        ("es", "5 m²"),
        ("es", "son 25 cuadrados"),
        ("es", "3/2 al cuadrado"),
        ("en", "from 2 to the 8th"),
        ("en", "2 to the 8th of May"),
        ("en", "give 2 to the third"),
        ("en", "2 to 8"),
    ],
)
def test_what_is_a_place_a_measure_or_a_doubt_is_no_power(language, said):
    assert "^" not in answers.in_digits(said, language)[0]
    assert answers.asked_computation(f"¿Cuánto es {said}?", language) is None


@pytest.mark.parametrize(
    ("expression", "worth"),
    [
        ("5 * 2 ** 8", 1280),
        ("5 × 2^8", 1280),
        ("5 × 2⁸", 1280),
        ("3² + 4²", 25),
        ("(2 + 3)^2", 25),
        ("2^62", 2**62),
        ("5^0", 1),
        # Past what is worked out, or said in more than one way.
        ("2^63", None),
        ("9^999999", None),
        ("9^999999999999999999999999", None),
        ("3^40", None),
        ("2^3^2", None),
        ("3/2^2", None),
        ("2^-1", None),
        ("0^0", None),
    ],
)
def test_it_is_worked_out_and_nothing_takes_long(expression, worth):
    started = time.perf_counter()
    assert answers.value(expression) == worth
    assert time.perf_counter() - started < 0.1


@pytest.mark.parametrize("said", ["9 elevado a 999999", "9 ** 9999999999999", "9^999^999"])
def test_nobody_poses_nor_judges_a_power_past_all_sizes(said):
    started = time.perf_counter()
    assert answers.asked_computation(f"¿Cuánto es {said}?", "es") is None
    assert stated(f"{said} es 5") == []
    assert time.perf_counter() - started < 0.1


# Regression: #1066. «1280» is right, and had no verdict.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_power_that_the_tutor_asks_for_is_posed_and_its_answer_judged(language):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(ASKED[language])
    await the_tutor_said(tutor, ASKED[language])
    assert posed(checker) == ["5 × 2^8"]

    words = "Son 1280." if language == "es" else "It's 1280."
    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert sent(checker) == [words]
    assert turn_ctx.items[-1].output == "What the platform says."


@pytest.mark.parametrize("written", ["5 * 2 ** 8", "5 × 2⁸", "5 × 2^8", "5 × 2 elevado a 8"])
async def test_however_the_model_writes_it_the_platform_reads_it(written):
    tutor, checker = over()

    await tool(tutor, "pose_exercise")({"expression": written})

    (expression,) = posed(checker)
    assert "2^8" in expression and answers.value(expression) == 1280
    await the_tutor_said(tutor, "¿Cuánto te sale?")
    await spoken(tutor, Session(), "Son 1280")
    assert sent(checker) == ["Son 1280"]


@pytest.mark.parametrize(
    "step", ["256", "2 a la 7", "2 a la 8 es 256", "2 a la octava son 256", "2, 4, 8, 16"]
)
async def test_a_step_of_it_is_no_try_nor_something_else(step):
    tutor, checker = over()
    await tutor._pose_what_was_asked(ASKED["es"])
    await the_tutor_said(tutor, ASKED["es"])

    turn_ctx, _ = await spoken(tutor, Session(), step)

    told = [item.output for item in calls_in(turn_ctx) if item.type == "function_call_output"]
    assert sent(checker) == [] and not any("does not answer you" in one for one in told)


@pytest.mark.parametrize(
    ("words", "facts"),
    [
        ("1280", [("5 × 2^8", "1280", True)]),
        ("5 por 2 a la 8 son 1280", [("5 × 2^8", "1280", True)]),
        ("dos a la octava son 16", [("2^8", "16", False)]),
        ("2 al cubo = 6", [("2^3", "6", False)]),
        ("3 por 4 al cuadrado son 48", [("3 × 4^2", "48", True)]),
        # All of it squared is right too, as they may mean it.
        ("3 por 4 al cuadrado son 144", []),
        ("2 más 3 al cuadrado son 25", []),
        ("5 m^2 son 25", []),
    ],
)
def test_what_they_state_of_a_power_is_judged(words, facts):
    assert stated(words, asked=ASKED["es"]) == facts


def test_it_is_said_aloud_and_drawn_as_a_child_reads_it():
    right = [claims.Fact("5 × 2^8", "1280", True)]
    assert "5 por 2 elevado a 8 es 1280" in claims.confirmation(right, "es")
    assert "^" not in claims.confirmation(right, "en")
    assert powers.aloud("3^2 + 2^3", "es") == "3 al cuadrado + 2 al cubo"
    card = board_refresh.card(ASKED["es"], "es")
    assert card == {"kind": "exercise", "lines": ["5 × 2⁸ = ?"]}
