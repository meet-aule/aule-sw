"""«5, 10, 20, 40… ¿qué número va en el lugar 9?» is 5 × 2^8.

«1280» is right, and nothing said so, however often it was given. Code poses the term asked for
of the plainest sequences: one list, with the same added or the same times each time, and only
one rule for it. Every sequence here is invented.
"""

import pytest
from test_checks import calls_in, spoken, the_tutor_said
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, tool

from aule_agent import answers, sequences
from aule_agent.tutor import Tutor

TERM = {
    "es": "La secuencia es 5, 10, 20, 40. ¿Qué número va en el lugar 9?",
    "en": "The sequence is 5, 10, 20, 40. What number goes in place 9?",
}
POSED = [
    ("es", TERM["es"], "5 × 2^8", 1280),
    ("es", "5, 10, 20, 40… ¿qué número va en el lugar 9?", "5 × 2^8", 1280),
    ("es", "Mira: 5, 10, 20, 40... ¿Cuál es el noveno término?", "5 × 2^8", 1280),
    ("es", "¿Qué número va en el lugar 9 de la secuencia 5, 10, 20, 40?", "5 × 2^8", 1280),
    ("es", "Si 5, 10, 20, 40 sigue igual, ¿qué número va en el lugar 9?", "5 × 2^8", 1280),
    ("es", "Cinco, diez, veinte, cuarenta. ¿Qué número va en el lugar nueve?", "5 × 2^8", 1280),
    ("es", "La secuencia 5, 10, 20, 40 sigue así. ¿Cuál es el 9.º término?", "5 × 2^8", 1280),
    ("es", f"¡Muy bien! Son 7. {TERM['es']} Tómate tu tiempo.", "5 × 2^8", 1280),
    ("es", "Cada uno es el doble: 5, 10, 20. ¿Qué número va en el lugar 9?", "5 × 2^8", 1280),
    ("es", "80, 40, 20, 10. ¿Qué número está en la posición 5?", "80 ÷ 2^4", 5),
    ("es", "3, 7, 11. ¿Qué número va en el lugar 20?", "3 + (20 - 1) × 4", 79),
    ("es", "Suma 4 cada vez: 3, 7, 11. ¿Cuál es el término 20?", "3 + (20 - 1) × 4", 79),
    ("es", "30, 27, 24. ¿Qué número va en el lugar 6?", "30 - (6 - 1) × 3", 15),
    ("es", "Escucha esta secuencia: 3, 7, 11. ¿Qué número sigue?", "11 + 4", 15),
    ("es", "5, 10, 20, 40. ¿Qué número sigue?", "40 × 2", 80),
    ("en", TERM["en"], "5 × 2^8", 1280),
    ("en", "5, 10, 20, 40... What is the 9th term?", "5 × 2^8", 1280),
    ("en", "Each number doubles: 5, 10, 20. What is the ninth number?", "5 × 2^8", 1280),
    ("en", "3, 7, 11. Which number comes next?", "11 + 4", 15),
]
# Not that, or it may not be.
LEFT = [
    # Two rules fit, or none, or too few are told.
    ("es", "5, 10, 20. ¿Qué número va en el lugar 9?"),
    ("es", "5, 10, 20, 35. ¿Qué número va en el lugar 9?"),
    ("es", "8, 12, 18. ¿Qué número sigue?"),
    ("es", "1, 4, 9, 16. ¿Qué número sigue?"),
    ("es", "5, 5, 5, 5. ¿Qué número va en el lugar 9?"),
    ("es", "5, 10. ¿Qué número va en el lugar 9?"),
    ("es", "Cada uno es el triple: 5, 10, 20, 40. ¿Qué número va en el lugar 9?"),
    # Not from the first one on, or one that is there already.
    ("es", "…, 10, 20, 40, 80. ¿Qué número va en el lugar 9?"),
    ("es", "5, 10, 20, 40. ¿Qué número va en el lugar 3?"),
    # Another question, or something else told.
    ("es", "5, 10, 20, 40. ¿Por cuánto se multiplica?"),
    ("es", "5, 10, 20, 40. ¿Cuánto suman?"),
    ("es", "5, 10, 20, 40. ¿Qué número no va?"),
    ("es", "5, 10, 20, 40. ¿En qué lugar va el 1280?"),
    ("es", "5, 10, 20, 40. ¿Qué número va en los lugares 5 y 6?"),
    ("es", "5, 10, 20, 40. ¿Cuáles son los dos números que siguen?"),
    ("es", "5, 10, 20, 40. ¿Qué número va en el lugar 9? ¿Cómo lo sabes?"),
    ("es", "5, 10, 20, 40 y luego se repite. ¿Qué número va en el lugar 9?"),
    ("es", "La primera es 5, 10, 20, 40 y la otra 3, 7, 11. ¿Qué número va en el lugar 9?"),
    ("es", "Tengo 5, 10 y 15 soles. ¿Cuánto tengo?"),
    ("es", "La tabla: 20, 30 y 40. ¿Qué número falta?"),
    # Below zero, not whole, or past all sizes.
    ("es", "9, 7, 5. ¿Qué número va en el lugar 9?"),
    ("es", "40, 20, 10. ¿Qué número va en el lugar 9?"),
    ("es", "5, 10, 20, 40. ¿Qué número va en el lugar 99?"),
    ("en", "5, 10, 20. What number goes in place 9?"),
    ("en", "5, 10, 20, 40. What do they add up to?"),
    ("en", "5, 10, 20, 40. What is the rule?"),
    ("en", "5, 10, 20, 40. Which number is missing?"),
]


def over(language):
    checker = ScriptedChecker(posed="Exercise posed.", judged="What the platform says.")
    return Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 6), checker=checker), checker


def posed(checker):
    return [call[1] for call in checker.calls if call[0] == "pose"]


def sent(checker):
    return [call[1] for call in checker.calls if call[0] == "answer"]


# Regression: #1066. Nothing was posed, and no answer to it was ever told right or wrong.
@pytest.mark.parametrize(("language", "said", "expression", "worth"), POSED)
async def test_the_term_asked_for_is_posed(language, said, expression, worth):
    tutor, checker = over(language)

    await tutor._pose_what_was_asked(said)

    assert posed(checker) == [expression]
    assert answers.value(expression) == worth


@pytest.mark.parametrize(("language", "said"), LEFT)
async def test_with_any_doubt_it_stays_with_the_model(language, said):
    tutor, checker = over(language)

    await tutor._pose_what_was_asked(said)

    assert posed(checker) == []
    # The plain one is posed by the same tutor.
    await tutor._pose_what_was_asked(TERM[language])
    assert posed(checker) == ["5 × 2^8"]


@pytest.mark.parametrize(
    ("language", "words"),
    [("es", "1280"), ("es", "Son 1280"), ("es", "1200"), ("en", "it's 1280"), ("en", "1200")],
)
async def test_right_or_wrong_it_is_judged_the_first_time(language, words):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(TERM[language])
    await the_tutor_said(tutor, TERM[language])

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert sent(checker) == [words]
    assert turn_ctx.items[-1].output == "What the platform says."


# Regression: #1066. The 9 and the 20 that it tells were taken for another exercise's.
@pytest.mark.parametrize("written", ["5 * 2 ** 8", "5 × 2⁸", "5*2^8"])
@pytest.mark.parametrize(
    "asks",
    [TERM["es"], "Casi. ¿Qué número va en el lugar 9?", "Después de 40 va 80. ¿Cuánto sale?"],
)
async def test_so_it_is_when_the_model_poses_it(written, asks):
    tutor, checker = over("es")
    await tool(tutor, "pose_exercise")({"expression": written})
    await the_tutor_said(tutor, asks)

    await spoken(tutor, Session(), "1280")

    assert sent(checker) == ["1280"]


@pytest.mark.parametrize(
    "words",
    ["40 por 2 son 80", "80 por 2 es 160", "2 por 2 por 2 son 8", "2 elevado a 8 es 256"],
)
async def test_the_terms_on_the_way_are_a_part_of_it(words):
    tutor, checker = over("es")
    await tutor._pose_what_was_asked(TERM["es"])
    await the_tutor_said(tutor, TERM["es"])

    turn_ctx, _ = await spoken(tutor, Session(), words)

    told = [item.output for item in calls_in(turn_ctx) if item.type == "function_call_output"]
    assert sent(checker) == [] and not any("does not answer you" in one for one in told)


@pytest.mark.parametrize(
    ("language", "asks", "words", "goes"),
    [
        # A part of the work is no try at the term, right or wrong.
        ("es", "¿Por cuánto se multiplica cada vez?", "2", []),
        ("es", "¿Y en el lugar 5?", "80", []),
        ("es", "¿Qué número sigue?", "80", []),
        ("en", "What number goes in place 5?", "80", []),
        # The term again is.
        ("es", "Casi. ¿Qué número va en el lugar 9?", "1280", ["1280"]),
        ("es", "Casi. ¿Cuál es el noveno término?", "1280", ["1280"]),
        ("es", "Casi. ¿Cuánto te sale ahora?", "1280", ["1280"]),
        ("en", "Almost. What number goes in place 9?", "1280", ["1280"]),
    ],
)
async def test_another_place_is_no_try_at_it(language, asks, words, goes):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(TERM[language])
    await the_tutor_said(tutor, TERM[language])
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=["a ver"])
    await tutor.update_chat_ctx(context)
    await the_tutor_said(tutor, asks)

    await spoken(tutor, Session(), words)

    assert sent(checker) == goes


@pytest.mark.parametrize(
    ("words", "expected"),
    [("mi tarea dice 5, 10, 20, 40", []), ("5, 10, 20", ["5 × 2^8"]), ("ya", ["5 × 2^8"])],
)
async def test_a_sequence_that_the_student_brought_is_not_posed(words, expected):
    tutor, checker = over("es")
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=[words])
    await tutor.update_chat_ctx(context)

    await tutor._pose_what_was_asked(TERM["es"])

    assert posed(checker) == expected


def test_what_is_said_on_the_way_has_an_end():
    assert 1280 in sequences.on_the_way("5 × 2^8") and 256 in sequences.on_the_way("5 × 2^8")
    assert 11 in sequences.on_the_way("3 + (20 - 1) × 4")
    assert len(sequences.on_the_way("3 + (999999 - 1) × 4")) < 100
    for expression in ("2^999999", "5 × 6", "x^2", ""):
        assert sequences.on_the_way(expression) == ()
