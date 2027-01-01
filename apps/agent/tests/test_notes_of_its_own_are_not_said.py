"""What the model makes of our check, or explains in the language that is not the session's,
is not said; the other language is, wherever it may be what they learn. Every case is
invented."""

import pytest
from test_backing import Model, words
from test_checks import asked, the_tutor_said
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent.replies import REPLIES
from aule_agent.review import SOLVED
from aule_agent.tutor import SAY_IT_TO_THEM, OpenExercise, Tutor
from aule_agent.unsaid import without_our_notes

ASKS = "Cuenta otra vez las filas: ¿cuántas filas de 3 hay?"
MIXED = (
    "The check mentions 2 × 9, but your answer was about 5 filas de 3. Let me look again: "
    f"5 × 3 is 15, not 18, so your count of 18 is not right for this drawing.\n\n{ASKS}"
)
ENGLISH = "Your count of 18 is not right. There are 5 rows of 3, so count them again."


async def hears(tutor, turn, *replies):
    """What the student hears, and whether each request had the note."""
    model = Model(*replies)
    heard = words(await asked(tutor, Session(), model, turn))
    assert model.steps == []
    return heard, [SAY_IT_TO_THEM in request.notes for request, _ in model.asked]


def talking():
    return Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 6))


# Regression: #1040. In a session in Spanish the tutor read its own note on our check aloud,
# in English, before the question it had for the student.
async def test_only_what_is_for_them_is_said_of_a_mixed_reply():
    assert await hears(talking(), "creo que son 18", MIXED) == (ASKS, [False])


async def test_a_reply_all_in_english_is_asked_again():
    assert await hears(talking(), "creo que son 18", ENGLISH, ASKS) == (ASKS, [False, True])


async def test_the_second_time_the_fixed_line_is_said():
    heard = await hears(talking(), "creo que son 18", ENGLISH, ENGLISH)
    assert heard == (REPLIES["declined"]["es"], [False, True])


async def test_a_right_answer_is_still_told_right():
    checker = ScriptedChecker(
        judged="Correct. Say so.", exercise=OpenExercise(3, "48 + 13"), right=True
    )
    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 6), checker=checker)
    await the_tutor_said(tutor, "¿Cuánto es 48 más 13?")
    note = "The check says that the result of the exercise is 61."

    heard, _ = await hears(tutor, "Sesenta y uno", note, note)

    assert heard == f"{SOLVED['es']} {REPLIES['declined']['es']}"


@pytest.mark.parametrize(
    ("said", "language", "left"),
    [
        ("La revisión dice 2 × 9. ¿Cuántas filas ves?", "es", "¿Cuántas filas ves?"),
        ("Según la comprobación, es otra. Cuenta las filas.", "es", "Cuenta las filas."),
        ("The check says it is 18. Count the rows again.", "en", "Count the rows again."),
        ("La comprobación dice 2 × 9. How many rows?", "en", "How many rows?"),
        ("Tu respuesta no es 18, cuenta otra vez. How many rows?", "en", "How many rows?"),
        ("Your answer is 3.5 and it is not right. Mira el dibujo.", "es", "Mira el dibujo."),
        # The praise left would take a wrong answer for right.
        ("¡Muy bien, sigue así, Ana! Your count of 18 is not right.", "es", ""),
    ],
)
def test_a_note_is_left_out(said, language, left):
    assert without_our_notes(said, language) == left


@pytest.mark.parametrize(
    ("said", "language", "before", "turn"),
    [
        # A word, a name, a quote or an example in the other language.
        ("¡Muy bien! Tu answer es correcta.", "es", "", ""),
        ("En el juego Count the Rows hay 5 filas. ¿Lo conoces?", "es", "", ""),
        ("Lee «The answer is not on the board». ¿Qué dice?", "es", "", ""),
        ("Repite conmigo: the answer is on the board.", "es", "", ""),
        ("Te doy un ejemplo. There are 5 rows of cats. ¿Qué dice?", "es", "", ""),
        ("The cat is on the table. ¿Dónde está el gato?", "es", "", ""),
        ("María de los Ángeles has 5 rows of 3 near Plaza de la Luna.", "en", "", ""),
        ("In Spanish we say: la respuesta es correcta.", "en", "", ""),
        # A lesson of it, and a student who writes in it.
        ("Your answer is right, and the question is done.", "es", "Sigamos con inglés.", ""),
        ("Your answer is 15, and it is right.", "es", "", "is it 15?"),
        # Another check: theirs, that of a division, or one that is paid.
        ("Según la comprobación que hiciste, son 17.", "es", "", ""),
        ("La comprobación dice: cociente por divisor más resto.", "es", "", ""),
        ("The check says 45 dollars. How do they split it?", "en", "", ""),
    ],
)
def test_the_other_language_and_their_own_checks_are_said(said, language, before, turn):
    assert without_our_notes(said, language, words=turn, before=before) == said
