"""«¿Cuál es el promedio de 5, 9 y 10?» is (5 + 9 + 10) ÷ 3.

With nothing registered, «24 entre 2 es 12» passed as well as «24 entre 3 es 8»: both are
right divisions, and nothing said that there are three numbers. Code poses the plainest
mean, of the whole numbers told and no other, when it comes out exact.
"""

from dataclasses import replace

import pytest
from test_checks import calls_in, spoken, the_tutor_said
from test_review import BOXES, reviewing
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent.tutor import Tutor

MEAN = {"es": "¿Cuál es el promedio de 5, 9 y 10?", "en": "What is the average of 5, 9 and 10?"}
POSED = [
    ("es", MEAN["es"], "(5 + 9 + 10) ÷ 3"),
    ("es", "Sacaste 5, 9 y 10. ¿Cuál es tu promedio?", "(5 + 9 + 10) ÷ 3"),
    ("es", "¿Cuánto es el promedio de cinco, nueve y diez?", "(5 + 9 + 10) ÷ 3"),
    ("es", "¿Cuál es el promedio de 4 y 7?", "(4 + 7) ÷ 2"),
    ("es", "¿Cuál es la media aritmética de 5, 9 y 10?", "(5 + 9 + 10) ÷ 3"),
    (
        "es",
        "Ana leyó 3, 8 y 10 páginas en tres días. ¿Cuántas páginas leyó por día, en promedio?",
        "(3 + 8 + 10) ÷ 3",
    ),
    ("es", f"¡Muy bien! Son 7. {MEAN['es']}", "(5 + 9 + 10) ÷ 3"),
    ("es", f"Ahora otra. {MEAN['es']} Tómate tu tiempo.", "(5 + 9 + 10) ÷ 3"),
    ("en", MEAN["en"], "(5 + 9 + 10) ÷ 3"),
    ("en", "You got 5, 9 and 10. What is your average?", "(5 + 9 + 10) ÷ 3"),
    ("en", "What's the mean of 4, 6, 6, and 8?", "(4 + 6 + 6 + 8) ÷ 4"),
]
# Not that, or it may not be.
LEFT = [
    ("es", "Sacaste 5, 9 y 10. ¿Cuánto suman?"),
    ("es", "Sacaste 5, 9 y 10. ¿Cómo sacarías el promedio?"),
    ("es", "¿Cuál es el promedio de 5, 9 y 10, más o menos?"),
    ("es", "¿Entre cuánto divides para el promedio de 5, 9 y 10?"),
    ("es", "Sacaste 5 y 9. ¿Cuánto te falta para un promedio de 8?"),
    ("es", "El promedio de 5, 9 y otro número es 8. ¿Cuál es el número?"),
    ("es", "El promedio de 5, 9 y 10 es 8. ¿Cuál es el promedio?"),
    ("es", "Sacaste 5, 9 y 10 en 4 pruebas. ¿Cuál es tu promedio?"),
    ("es", "Sacaste 5, 9 y 10. No cuentes el 5. ¿Cuál es tu promedio?"),
    ("es", "Ana leyó 3, 8 y 10 páginas. ¿Cuántas leyó en promedio por semana?"),
    ("es", "Sacaste 12 en una prueba. Sacaste 5, 9 y 10. ¿Cuál es tu promedio?"),
    ("es", "Casi, pero no. ¿Cuál es el promedio de 5, 9 y 10?"),
    ("es", "¿Cuál es el promedio de 5, 9 y 10? ¿Qué harías primero?"),
    ("es", "¿Cuál es el promedio?"),
    ("es", "¿Cuál de estos es el promedio: 5, 9 o 10?"),
    ("es", "Sacaste 5, 9 y 10, y Ana, 4, 8 y 9. ¿Cuál es tu promedio?"),
    # It has no end: 8,33…
    ("es", "¿Cuál es el promedio de 5, 9 y 11?"),
    ("en", "You got 5, 9 and 10. How much do they add up to?"),
    ("en", "About what is the average of 5, 9 and 10?"),
    ("en", "What does the average of 5, 9 and 10 mean?"),
    ("en", "You got 5 and 9. What do you need for an average of 8?"),
]


def over(language):
    checker = ScriptedChecker(posed="Exercise posed.", judged="What the platform says.")
    return Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 6), checker=checker), checker


def posed(checker):
    return [call[1] for call in checker.calls if call[0] == "pose"]


def sent(checker):
    return [call[1] for call in checker.calls if call[0] == "answer"]


@pytest.mark.parametrize(("language", "said", "expression"), POSED)
async def test_the_mean_of_the_numbers_told_is_posed(language, said, expression):
    tutor, checker = over(language)

    await tutor._pose_what_was_asked(said)

    assert posed(checker) == [expression]


@pytest.mark.parametrize(("language", "said"), LEFT)
async def test_any_other_question_of_a_mean_stays_with_the_model(language, said):
    tutor, checker = over(language)

    await tutor._pose_what_was_asked(said)

    assert posed(checker) == []
    # The plain one is posed by the same tutor.
    await tutor._pose_what_was_asked(MEAN[language])
    assert len(posed(checker)) == 1


@pytest.mark.parametrize(
    ("language", "words", "goes"),
    [
        ("es", "8", "8"),
        ("es", "12", "12"),
        ("es", "24 entre 3 es 8", "8"),
        ("es", "5 más 9 más 10 son 24, entre 3 es 8", "8"),
        ("en", "it's 8", "it's 8"),
        ("en", "24 divided by 3 is 8", "8"),
    ],
)
async def test_the_answer_is_judged_the_first_time(language, words, goes):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(MEAN[language])
    await the_tutor_said(tutor, MEAN[language])

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert sent(checker) == [goes]
    assert turn_ctx.items[-1].output == "What the platform says."


@pytest.mark.parametrize(
    ("language", "words", "stray"),
    [
        ("es", "24 entre 2 es 12", "2"),
        ("es", "24 entre 4 es 6", "4"),
        ("en", "24 divided by 2 is 12", "2"),
    ],
)
async def test_a_right_division_by_another_number_is_not_the_mean(language, words, stray):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(MEAN[language])
    await the_tutor_said(tutor, MEAN[language])

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert sent(checker) == []
    told = turn_ctx.items[-1].output
    assert "it does not answer you" in told and f"not about {stray}." in told


@pytest.mark.parametrize("words", ["5 más 9 son 14", "14 más 10 son 24", "15 más 9 son 24"])
async def test_the_numbers_added_in_any_way_are_a_part_of_the_mean(words):
    tutor, checker = over("es")
    await tutor._pose_what_was_asked(MEAN["es"])
    await the_tutor_said(tutor, MEAN["es"])

    turn_ctx, _ = await spoken(tutor, Session(), words)

    told = [item.output for item in calls_in(turn_ctx) if item.type == "function_call_output"]
    assert sent(checker) == [] and not any("does not answer you" in one for one in told)


@pytest.mark.parametrize(
    ("language", "asks", "words", "goes"),
    [
        # A part of the work is no try at the mean, right or wrong.
        ("es", "¿Cuánto suman?", "24", []),
        ("es", "¿Cuánto suman?", "23", []),
        ("es", "¿Entre cuántos divides?", "2", []),
        ("es", "¿Cuánto suman en total?", "23", []),
        ("es", "Casi. Suma los números.", "23", []),
        ("es", "¿Cuántos números son?", "4", []),
        ("en", "How much do they add up to?", "23", []),
        ("en", "How many numbers are there?", "4", []),
        # The mean again is.
        ("es", "Casi. ¿Cuál es el promedio?", "8", ["8"]),
        ("es", "Ya sumaste. ¿Cuánto es 24 entre 3?", "8", ["8"]),
        ("es", "Casi. ¿Cuánto te sale ahora?", "8", ["8"]),
        ("en", "Almost. What is the average?", "8", ["8"]),
    ],
)
async def test_a_part_of_the_mean_is_no_try_at_it(language, asks, words, goes):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(MEAN[language])
    await the_tutor_said(tutor, MEAN[language])
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=["a ver"])
    await tutor.update_chat_ctx(context)
    await the_tutor_said(tutor, asks)

    await spoken(tutor, Session(), words)

    assert sent(checker) == goes


@pytest.mark.parametrize(
    ("words", "expected"),
    [
        ("saqué 5, 9 y 10 y quiero mi promedio", []),
        # They added what the tutor had told: the mean that comes next is the tutor's.
        ("5 más 9 más 10 son 24", ["(5 + 9 + 10) ÷ 3"]),
    ],
)
async def test_a_mean_that_the_student_brought_is_not_posed(words, expected):
    tutor, checker = over("es")
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=[words])
    await tutor.update_chat_ctx(context)

    await tutor._pose_what_was_asked("Sacaste 5, 9 y 10. ¿Cuál es tu promedio?")

    assert posed(checker) == expected


@pytest.mark.parametrize(("answered", "expected"), [(False, []), (True, ["(5 + 9 + 10) ÷ 3"])])
async def test_over_an_exam_only_what_is_the_tutors_own_is_posed(answered, expected):
    checker = ScriptedChecker(posed="Exercise posed.", judged=None)
    tutor, _, _ = reviewing(BOXES, checker=checker)
    tutor._review = replace(tutor._review, reached=answered)

    await tutor._pose_what_was_asked(MEAN["es"])

    assert posed(checker) == expected
