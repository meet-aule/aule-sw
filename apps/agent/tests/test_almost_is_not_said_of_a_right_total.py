"""«Casi» is not said of a right total when nothing else in the turn is wrong. Alone, such a
reply was asked again already; beside praise it was said: «¡Muy bien contado! Casi: cuenta otra
vez.». It may be so when more of the problem is left, when the number is of something else
than they say, or when another number of theirs is wrong. Every case here is invented."""

from types import SimpleNamespace

import pytest
from test_a_right_total_after_being_sent_back import BACK, RIGHT_AGAIN, ROWS
from test_a_wrong_sum_is_not_approved import approved
from test_backing import Model, words
from test_checks import asked
from test_own_arithmetic import tutor_with
from test_told_right import notes_of
from test_tutor import ScriptedChecker, Session

from aule_agent import claims
from aule_agent.review import SETTLED
from aule_agent.tutor import OpenExercise

SAYS_IT = {"es": "¡Muy bien, son 12! ¿Seguimos?", "en": "Well done, it's 12! Shall we go on?"}
ALMOST = [
    ("es", "¡Muy bien contado! Casi: cuenta otra vez."),
    ("es", "¡Muy bien! Casi. Cuenta otra vez, con calma."),
    ("es", "¡Muy bien! Pero casi: son 12."),
    ("es", "Casi. ¡Muy bien contado! Cuenta otra vez."),
    ("es", "¡Sí, son 12! Casi lo tienes. ¿Cómo contaste?"),
    ("es", "¡Muy bien! Casi: ahora cuenta otra vez."),
    ("es", "¡Casi perfecto! ¡Bravo!"),
    ("en", "Great counting! Almost: count again."),
    ("en", "Good job! So close! Count them again."),
    ("en", "Yes, 12! You counted well. Almost right. How did you count?"),
]
# Alone, with the right result in it or not.
ALONE = [
    ("es", "Casi: 3 filas de 4 son 12, pero cuenta otra vez."),
    ("es", "Casi. Cuenta otra vez."),
    ("en", "Almost: 3 rows of 4 make 12, but count again."),
]
# More of the problem is left, or it is said of something else than their answer.
NOT_OF_IT = [
    ("es", "¡Sí, son 12! Casi lo tienes: falta un paso. ¿Cuál es?"),
    ("es", "¡Muy bien, son 12! Casi: ahora quita 5. ¿Cuánto queda?"),
    ("es", "¡Muy bien, son 12! Ya casi terminamos. ¿Seguimos?"),
    ("es", "¡Sí, son 12! Casi todos cuentan así. ¿Seguimos?"),
    ("en", "Yes, it's 12! Almost there: one step is left. Which one?"),
    ("en", "Yes, it's 12! We're almost done. Shall we go on?"),
]


async def sent_back(language, model, turn=None, **checks):
    """What is said after they answered the two parts with the total, and the tutor."""
    lines = (*ROWS[language], BACK[language])
    tutor = await tutor_with(*lines, language=language, **checks)
    return words(await asked(tutor, Session(), model, turn or RIGHT_AGAIN[language]))


@pytest.mark.parametrize(("language", "reply"), [*ALMOST, *ALONE])
async def test_the_model_writes_it_again(language, reply):
    model = Model(reply, SAYS_IT[language])

    assert await sent_back(language, model) == SAYS_IT[language]
    assert notes_of(model) == [False, True]


@pytest.mark.parametrize(("language", "reply"), [ALMOST[0], ALMOST[7]])
async def test_and_said_twice_a_fixed_line_says_that_it_is_right(language, reply):
    assert await sent_back(language, Model(reply, reply)) == SETTLED[language]


@pytest.mark.parametrize(("language", "reply"), [ALMOST[0], ALMOST[7]])
async def test_so_it_is_when_the_platform_found_it_right(language, reply):
    checker = ScriptedChecker(
        judged="Correct. Say so.", exercise=OpenExercise(1, "3 × 4"), right=True
    )
    model = Model(reply, SAYS_IT[language])

    assert await sent_back(language, model, checker=checker) == SAYS_IT[language]


@pytest.mark.parametrize(("language", "reply"), NOT_OF_IT)
async def test_what_may_be_so_is_said_as_written(language, reply):
    model = Model(reply)

    assert (await sent_back(language, model)).startswith(reply)
    assert len(model.asked) == 1


@pytest.mark.parametrize(
    ("turn", "reply"),
    [
        # The right number, of something else.
        ("son 12 filas", "Casi: son 12 fichas, no filas. ¿Cómo contaste?"),
        # The two parts the other way round.
        ("4 filas y 3 fichas: 4, 8, 12, son 12", "Casi: son 3 filas de 4. ¿Las ves?"),
    ],
)
async def test_nor_is_it_asked_again_when_something_else_is_wrong(turn, reply):
    model = Model(reply)

    assert (await sent_back("es", model, turn)).startswith(reply)
    assert len(model.asked) == 1


@pytest.mark.parametrize(
    ("language", "turn", "reply", "told"),
    [
        ("es", "son 12 filas", "¡Muy bien contado! Casi: son 12 fichas.", False),
        ("es", "son 12 filas", "¡Muy bien! Casi: revisa la unidad.", False),
        ("es", "son 12", "¡Muy bien! Casi. ¿12 qué?", False),
        ("en", "12 rows", "Well done! Almost: it's 12 counters.", False),
        ("es", "son 12 fichas", "¡Muy bien! Casi: son 12 fichas.", True),
        ("es", "doce fichas", "¡Muy bien! Casi. Cuenta otra vez.", True),
    ],
)
def test_the_unit_may_be_what_is_wrong(language, turn, reply, told):
    assert claims.almost(reply, "12", turn, language) is told


@pytest.mark.parametrize(
    ("turn", "right"),
    [
        ("son 12", True),
        ("doce", True),
        ("4, 8, 12, son 12", True),
        ("3 por 4 son 12", True),
        ("5 filas de 4, son 12", False),
        ("son 12 y sobran 5", False),
    ],
)
async def test_another_number_of_the_turn_may_be_wrong(turn, right):
    tutor = await tutor_with()
    given = SimpleNamespace(words=turn, to_tell="son 12", verified=claims.Checked())

    assert tutor._all_right(given) is right


# --- a wrong sum said to be right before the right result ------------------------------

WRONG = {
    "es": ("Suma 4,25 y 2,60. ¿Cuánto da?", "4,25 más 2,60 da 6,75"),
    "en": ("Add 4.25 and 2.60. What is it?", "4.25 plus 2.60 is 6.75"),
}


@pytest.mark.parametrize(
    ("language", "reply"),
    [
        ("es", "Tu suma es correcta: 4,25 más 2,60 da 6,85, no 6,75."),
        ("es", "Tu suma está bien: 6,85."),
        ("en", "Your sum is right: 4.25 plus 2.60 is 6.85, not 6.75."),
    ],
)
def test_their_wrong_sum_is_not_right_for_the_result_told_after_it(language, reply):
    assert approved(reply, *WRONG[language], language=language)


@pytest.mark.parametrize(
    "reply",
    [
        # Of another sum, and the correction alone.
        "Tu suma es correcta: 4 más 2 son 6.",
        "Casi: 4,25 más 2,60 da 6,85, no 6,75.",
        "Revisa tu suma: 4,25 más 2,60 da 6,85.",
    ],
)
def test_praise_of_another_sum_and_a_correction_are_not_of_it(reply):
    assert not approved(reply, *WRONG["es"])
