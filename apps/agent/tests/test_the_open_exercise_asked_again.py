"""«No es 32. ¿Cuánto da 3 por 8?» asks the exercise that is open, whatever else it names.

For the 32 in it, the tutor's line was taken for a question about other numbers: the «24»
that answered it was left to the model, and the student might have to say it again. When the
last question is exactly the exercise open, what they answer is its answer, right or wrong.
A question about any other computation stays with the model. Every number here is invented.
"""

from dataclasses import replace

import pytest
from test_checks import spoken, the_tutor_said
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, tool

from aule_agent.tutor import Tutor

ASKED = {"es": "¿Cuánto es 3 por 8?", "en": "What is 3 times 8?"}
AGAIN = [
    ("es", "No es 32. ¿Cuánto da 3 por 8?"),
    ("es", "No es treinta y dos. ¿Cuánto da tres por ocho?"),
    ("es", "Casi, 32 es mucho. Cuenta otra vez, ¿cuánto es 3 por 8?"),
    ("es", "4 por 8 es 32. ¿Y 3 por 8?"),
    ("es", "No es 32. ¿Cuánto es 8 por 3?"),
    ("es", "No es 32. ¿Cuánto da 3 por 8? Cuenta de 8 en 8."),
    ("en", "It's not 32. What is 3 times 8?"),
    ("en", "4 times 8 is 32. So what is 3 times 8? Take your time."),
]
# The last thing it asks is something else, or not only that.
ANOTHER = [
    ("es", "No es 32. ¿Cuánto es 4 por 8?", "32"),
    ("es", "No es 32. ¿Cuánto es 2 por 8?", "16"),
    ("es", "No es 32. ¿Cuántas filas ves?", "3"),
    ("es", "No es 32. ¿Cuánto es 3 por 8? ¿Es más que 20?", "24"),
    ("es", "No es 32. ¿Cuánto da 3 por 8 y cuánto da 4 por 8?", "24"),
    ("es", "No es 32. ¿Cuánto da 3 por 8? Primero dime cuánto es 2 por 8.", "16"),
    ("es", "No es 32. ¿Cuánto da 3 por 8? Antes dime cuántas filas ves.", "3"),
    ("es", "No es 32. ¿Cuánto da 3 por 8 menos 2?", "22"),
    ("en", "It's not 32. What is 2 times 8?", "16"),
    ("en", "It's not 32. What is 3 times 8? First tell me how many rows you see.", "3"),
]


async def corrected(language, line, **options):
    """A tutor with 3 × 8 open that heard 32 for it, and then said ``line``."""
    checker = ScriptedChecker(posed="Ask it.", judged="Not yet. Give one hint.", **options)
    tutor = Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 4), checker=checker)
    await tool(tutor, "pose_exercise")({"expression": "3 × 8"})
    await the_tutor_said(tutor, ASKED[language])
    _, message = await spoken(tutor, Session(), "32")
    assert sent(checker) == ["32"]
    ctx = tutor.chat_ctx.copy()
    ctx.insert(message)
    await tutor.update_chat_ctx(ctx)
    await the_tutor_said(tutor, line)
    checker.calls.clear()
    return tutor, checker


def sent(checker):
    return [said for kind, said, *_ in checker.calls if kind == "answer"]


@pytest.mark.parametrize("words", ["24", "25"])
@pytest.mark.parametrize(("language", "line"), AGAIN)
async def test_what_answers_it_is_a_try_right_or_wrong(language, line, words):
    tutor, checker = await corrected(language, line)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert sent(checker) == [words]
    assert turn_ctx.items[-1].output == "Not yet. Give one hint."


@pytest.mark.parametrize(("language", "line", "words"), ANOTHER)
async def test_what_answers_another_question_is_no_try(language, line, words):
    tutor, checker = await corrected(language, line)

    await spoken(tutor, Session(), words)

    assert sent(checker) == []


async def test_while_a_worked_example_comes_first_nothing_is_a_try():
    tutor, checker = await corrected("es", "No es 32. ¿Cuánto da 3 por 8?")
    checker.exercise = replace(checker.exercise, aside=True)

    await spoken(tutor, Session(), "24")

    assert sent(checker) == []


@pytest.mark.parametrize(
    ("words", "goes"), [("no sé, ¿me ayudas?", ["no sé"]), ("me gusta el fútbol", [])]
)
async def test_what_else_they_say_is_read_as_after_any_question_of_it(words, goes):
    for line in ("No es 32. ¿Cuánto da 3 por 8?", "¿Cuánto da 3 por 8?"):
        tutor, checker = await corrected("es", line)

        await spoken(tutor, Session(), words)

        assert sent(checker) == goes
