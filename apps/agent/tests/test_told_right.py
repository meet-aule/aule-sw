"""An answer that code found right is told right (``Tutor._says_it_is_right``,
``claims.takes``), and the sum a question asks from a bar of the chart up is
worked out in code (``Tutor._asked_of_a_bar``). Every case here is invented."""

import pytest
from test_backing import Model, words
from test_bars_after_a_story import after
from test_checks import asked, calls_in, over_the_chart, the_tutor_said
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent import claims
from aule_agent.review import SETTLED, SOLVED
from aule_agent.tutor import SAY_IT_IS_RIGHT, OpenExercise, Tutor

# --- what tells it -------------------------------------------------------------


@pytest.mark.parametrize(
    ("reply", "language"),
    [
        ("¡Eso es! Vamos con otra.", "es"),
        ("¡Exacto, seis! ¿Y el otro salón?", "es"),
        ("Ya te dije que está bien. Ahora mira la escala.", "es"),
        ("Tienes razón. ¿Cómo lo pensaste?", "es"),
        ("¡Muy bien! Todavía no terminamos: falta la escala.", "es"),
        # Said back as so.
        ("Seis libros. Ahora pensemos en la escala.", "es"),
        ("Leería seis libros, ¿y si fueran 3 más?", "es"),
        ("That's right, how did you work it out?", "en"),
        ("Six books. Now the scale.", "en"),
    ],
)
def test_a_reply_that_says_the_answer_is_right_tells_it(reply, language):
    assert claims.takes(reply, "6", language)


@pytest.mark.parametrize(
    ("reply", "language"),
    [
        ("Vamos a repasar la escala. Si cada rayita vale 2, ¿cuánto vale la cuarta?", "es"),
        ("¿Cómo lo supiste?", "es"),
        ("¿Está bien si seguimos con otra?", "es"),
        ("Listo, ahora la escala.", "es"),
        ("Si cada rayita vale 6, mira la barra.", "es"),
        ("Todavía no. Cuenta otra vez.", "es"),
        ("Casi, muy bien pensado.", "es"),
        ("Right now we go over the scale.", "en"),
        ("Look at the bar on the right.", "en"),
        ("Is that right?", "en"),
    ],
)
def test_a_reply_that_goes_on_asks_or_refuses_does_not_tell_it(reply, language):
    assert not claims.takes(reply, "6", language)


# --- the reply -----------------------------------------------------------------

EXERCISE = OpenExercise(3, "48 + 13")
GOES_ON = "Vamos a repasar la escala. ¿Cuánto vale cada rayita?"
SAYS_IT = "¡Muy bien, es correcto! Vamos a repasar la escala. ¿Cuánto vale cada rayita?"


async def after_the_question(checker, *lines):
    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 6), checker=checker)
    await the_tutor_said(tutor, *lines)
    return tutor


async def heard(tutor, model, turn):
    return words(await asked(tutor, Session(), model, turn))


def notes_of(model):
    return [SAY_IT_IS_RIGHT in request.notes for request, _ in model.asked]


@pytest.mark.parametrize("second", [SAYS_IT, "¡Eso es! ¿Seguimos?"])
async def test_a_reply_that_does_not_say_the_answer_is_right_is_asked_again_once(second):
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=EXERCISE, right=True)
    tutor = await after_the_question(checker, "¿Cuánto es 48 más 13?")
    model = Model(GOES_ON, second)

    assert await heard(tutor, model, "Sesenta y uno") == second
    assert notes_of(model) == [False, True]


@pytest.mark.parametrize(
    "reply",
    [
        "¡Exacto! ¿Seguimos con la escala?",
        "Ya te dije que está bien. ¿Seguimos con la escala?",
        "Sesenta y uno. ¿Seguimos con la escala?",
    ],
)
async def test_a_reply_that_says_it_is_said_as_written(reply):
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=EXERCISE, right=True)
    tutor = await after_the_question(checker, "¿Cuánto es 48 más 13?")
    model = Model(reply)

    assert await heard(tutor, model, "Sesenta y uno") == reply
    assert notes_of(model) == [False]


@pytest.mark.parametrize(
    ("second", "said"),
    [
        (GOES_ON, f"{SOLVED['es']} {GOES_ON}"),
        ("Todavía no. Cuenta otra vez.", SETTLED["es"]),
    ],
)
async def test_the_fixed_lines_say_it_when_the_second_reply_does_not(second, said):
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=EXERCISE, right=True)
    tutor = await after_the_question(checker, "¿Cuánto es 48 más 13?")

    assert await heard(tutor, Model(GOES_ON, second), "Sesenta y uno") == said


async def test_nothing_has_to_be_said_of_an_answer_that_code_did_not_find_right():
    for judged, right in (("Incorrect.", False), ("Noted. Say nothing of it.", True)):
        checker = ScriptedChecker(judged=judged, exercise=EXERCISE, right=right)
        # A question that finds their level: neither right nor wrong is said.
        checker.light = right
        tutor = await after_the_question(checker, "¿Cuánto es 48 más 13?")
        model = Model(GOES_ON)

        assert await heard(tutor, model, "Sesenta y uno") == GOES_ON


async def test_it_is_said_once_and_not_again_in_the_next_turn():
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=EXERCISE, closes=True, right=True)
    tutor = await after_the_question(checker, "¿Cuánto es 48 más 13?")
    model = Model("¡Exacto! ¿Seguimos?", GOES_ON)

    await heard(tutor, model, "Sesenta y uno")
    assert await heard(tutor, model, "Sí, sigamos") == GOES_ON


# Regression: a long reply was said short without how it began, which was where
# it said that the answer was right.
async def test_a_long_reply_said_short_keeps_that_the_answer_is_right():
    praise = "¡Muy bien, sesenta y uno es el resultado correcto!"
    middle = " Juntaste primero las unidades y después las decenas, paso a paso."
    last = " Ahora vamos a mirar juntos otra cosa. ¿Cuánto vale cada rayita de la escala que ves?"
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=EXERCISE, right=True)
    tutor = await after_the_question(checker, "¿Cuánto es 48 más 13?")
    model = Model(praise + middle + last)

    assert await heard(tutor, model, "Sesenta y uno") == praise + last


# --- a sum asked from a bar ------------------------------------------------------

# Regression: in a test session the tutor asked what a bar would come to with
# some more, the student worked it out aloud and right, and the reply went on
# to something else. The question had one number, the other was on the board.
MORE = "Si el Salón A leyera 2 libros más, ¿cuántos leería en total?"
# Nothing in these is of the chart, which is held by other rules (``backing``).
TO_A_BOOK = "Ahora pensemos en la biblioteca. ¿Qué libro te gusta más?"
AND_SAYS_IT = f"¡Muy bien, es correcto! {TO_A_BOOK}"
FOUND_RIGHT = claims.told([claims.Fact("4 + 2", "6", True)])


@pytest.mark.parametrize(
    "turn",
    ["Seis", "Serían seis libros, porque cuatro más dos son seis", "4 + 2 = 6", "Creo que seis"],
)
async def test_the_right_answer_to_a_sum_asked_from_a_bar_is_told_right(turn):
    checker = ScriptedChecker(judged="Correct.")
    tutor = await over_the_chart(checker, MORE)
    before = len(calls_in(tutor.chat_ctx))
    model = Model(TO_A_BOOK, AND_SAYS_IT)

    assert await heard(tutor, model, turn) == AND_SAYS_IT
    assert [item.type for item in calls_in(tutor.chat_ctx)[before:]] == [
        "function_call",
        "function_call_output",
    ]
    assert calls_in(tutor.chat_ctx)[before + 1].output == FOUND_RIGHT
    assert tutor._turn.reported == ({"expression": "4 + 2", "said": "6", "right": True},)
    # No exercise is registered of it, and the platform is not asked.
    assert checker.calls == []


async def test_a_wrong_answer_to_it_is_told_wrong_and_nothing_has_to_be_said():
    tutor = await over_the_chart(ScriptedChecker(judged="Correct."), MORE)
    model = Model(TO_A_BOOK)

    await heard(tutor, model, "Siete")

    assert calls_in(tutor.chat_ctx)[-1].output == claims.told([claims.Fact("4 + 2", "7", False)])
    assert notes_of(model) == [False]


@pytest.mark.parametrize(
    ("line", "turn"),
    [
        # Right if it is taken to ask for both rooms.
        (MORE, "Ocho"),
        (MORE, "No sé"),
        (MORE, "¿Puedo ir por agua?"),
        ("Si el Salón A leyera 2 libros más, ¿cuántos habría en total?", "Seis"),
        ("Luego el Salón A leyó 2 libros más. ¿Cuántos lleva ahora?", "Seis"),
    ],
)
async def test_what_does_not_plainly_answer_it_is_left_to_the_model(line, turn):
    tutor = await over_the_chart(ScriptedChecker(judged="Correct."), line)
    before = len(calls_in(tutor.chat_ctx))
    model = Model(TO_A_BOOK)

    assert await heard(tutor, model, turn) == TO_A_BOOK
    assert calls_in(tutor.chat_ctx)[before:] == []


async def test_a_bar_read_right_is_told_right():
    tutor = await over_the_chart(ScriptedChecker(judged="Correct."), "¿A cuánto llega la naranja?")
    model = Model(TO_A_BOOK, AND_SAYS_IT)

    assert await heard(tutor, model, "Cuatro") == AND_SAYS_IT


async def test_a_sum_asked_after_a_story_does_not_start_from_the_bar():
    tutor = await over_the_chart(ScriptedChecker(judged="Correct."), "El Salón A donó 1 libro.")
    await after(tutor, ">Ya veo", MORE)
    before = len(calls_in(tutor.chat_ctx))

    await heard(tutor, Model(TO_A_BOOK), "Cinco")

    assert calls_in(tutor.chat_ctx)[before:] == []
