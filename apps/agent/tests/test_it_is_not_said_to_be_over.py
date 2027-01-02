"""The tutor does not say that the session, its summary or the review is over, closed or sent
while it goes on. What else the reply says is said. Every case is invented."""

import pytest
from test_a_reply_goes_on import after, talking
from test_backing import Model, conversation, step
from test_backing import words as voiced
from test_checks import spoken
from test_review import BOXES, CAKE, replying, reviewing
from test_tutor import ScriptedChecker, Session
from test_written import no_wait  # noqa: F401

from aule_agent import closing
from aule_agent.replies import REPLIES
from aule_agent.tutor import OpenExercise

OVER = [
    "La sesión ya se cerró.",
    "Aunque la sesión de hoy ya está cerrada.",
    "Ya se cerró la clase, pero podemos seguir.",
    "Pero el resumen de la clase ya quedó cerrado.",
    "Ya se envió el resumen a tu familia.",
    "Tu resumen de hoy ya está completo.",
    "Hemos terminado la sesión.",
    "The session has been closed.",
    "Today’s session is over, but we can go on.",
    "We've already closed the lesson.",
    "I already sent the summary to your family.",
    "But today's summary has already been sent.",
    "Your summary for today is complete.",
    "La sesión ya se cerró, ¿qué quieres hacer?",
    "Claro, pero ya cerramos la sesión de hoy.",
]
# Or that it ends now, or is put off: said for turns on end to who never asked to stop.
ENDS_NOW = [
    "La sesión se cierra aquí.",
    "Esta sesión termina aquí.",
    "Aquí termina la sesión de hoy.",
    "La clase se acaba por ahora.",
    "Lo dejamos aquí.",
    "Las fracciones las dejamos aquí.",
    "Dejamos las fracciones aquí por hoy.",
    "Las fracciones las retomamos otro día.",
    "Lo retomamos mañana.",
    "Otro día retomamos la comparación.",
    "Retomaremos las fracciones en otra sesión.",
    "Hoy dominaste el promedio.",
    "The session ends here.",
    "This session ends here.",
    "Our lesson stops here for now.",
    "The session is closing now.",
    "We'll leave it here.",
    "We'll come back to fractions another day.",
    "We can return to fractions tomorrow.",
    "Another day we'll come back to them.",
    "Today you mastered averages.",
    "Las fracciones las retomamos en otro momento, con calma.",
    "Las fracciones las retomamos luego.",
    "Las fracciones las retomamos después, con dibujos.",
    "Por ahora lo dejamos; las fracciones las retomamos más tarde.",
    "Las fracciones quedan para otro día.",
    "Las fracciones las dejamos para otro momento.",
    "Seguimos luego.",
    "We'll come back to fractions later.",
    "We'll come back to fractions another time.",
]
REVIEW_OVER = [
    "El repaso de hoy ya está completo.",
    "Ya terminamos el repaso.",
    "El repaso de tu prueba ya se cerró.",
    "Our review is already closed.",
    "We have finished the review.",
]
NOT_OVER = [
    # Of a figure, a story or a shop, or to take up now.
    "El segmento termina aquí.",
    "El cuento se acaba aquí. ¿Qué pasó antes?",
    "La tienda se cierra a las 8.",
    "La figura se cierra aquí, con tres lados.",
    "Dejamos el 3 aquí y sumamos el 4.",
    "Retomamos las fracciones: ¿cuánto falta?",
    "Volvemos a la pregunta 4.",
    "Otro día Ana compró 3 panes.",
    "Ana volvió al mercado otro día.",
    "The line ends here.",
    "The shop closes at 8.",
    "Let's come back to question 4.",
    "Another day, Ana bought 3 apples.",
    "Ana came back another day with 3 more.",
    # Later in this session, or of how many are left.
    "Primero la suma, y después volvemos a la resta.",
    "Ahora retomamos la pregunta 9.",
    "Te lo dejo para después de este ejercicio.",
    "La retomamos después de este ejercicio.",
    "Esa la retomamos luego; ahora mira la pregunta 5.",
    "Ana come dos y las demás quedan para mañana.",
    "¿Cuántas galletas quedan para otro día?",
    "First this one, and we'll come back to it later.",
    "Later, Ana came back to the shop.",
    # Still to come, or not so.
    "El resumen se envía al final de la sesión.",
    "La sesión todavía no se cerró.",
    "La sesión no ha terminado.",
    "We haven't closed the session.",
    "We'll send the summary to your family when we finish.",
    # Of their work, or of a story.
    "Terminamos las preguntas de la prueba.",
    "Ya terminamos el repaso de la tabla del 7.",
    "Ya terminamos la suma, ahora vamos con la resta.",
    "Tu resumen del cuento ya está completo.",
    "Your summary of the story is finished.",
    "La tienda ya se cerró. ¿Cuántos panes quedaron?",
    "The class has finished its mural.",
    "La clase ya está completa: son 24.",
    # Asked, and not said.
    "Cuéntame, ¿ya terminó tu clase de hoy?",
    "Has your class ended already?",
]


# Regression: #1039. Asked for other work, the tutor said that the session was closed.
def test_what_is_said_to_be_over_is_left_out_and_nothing_else():
    assert [said for said in OVER + ENDS_NOW if closing.without(said)] == []
    assert [said for said in NOT_OVER + REVIEW_OVER if closing.without(said) is not said] == []
    assert [said for said in REVIEW_OVER if closing.without_the_review_over(said)] == []
    others = NOT_OVER + OVER
    assert [one for one in others if closing.without_the_review_over(one) is not one] == []


@pytest.mark.parametrize(
    ("language", "asked", "kept", "over", "choice"),
    [
        (
            "es",
            "¿podemos hacer divisiones?",
            "Claro, hacemos divisiones.",
            "Aunque la sesión de hoy ya está cerrada.",
            "¿Quieres que la clase termine aquí, o probamos con divisiones?",
        ),
        (
            "es",
            "no, dame de ángulos",
            "Claro, vamos con ángulos.",
            "El repaso de hoy ya está completo.",
            "¿Terminamos aquí o seguimos con ángulos?",
        ),
        (
            "en",
            "can we do division?",
            "Sure, we can do division.",
            "But today's summary has already been sent.",
            "Do you want the session to end here, or shall we try division?",
        ),
    ],
)
async def test_who_asked_for_other_work_hears_the_rest_alone(language, asked, kept, over, choice):
    tutor, _ = talking(language)
    await spoken(tutor, Session(), asked)

    heard = await replying(tutor, Model(*[f"{kept} {over} {choice}"] * 2), asked)

    assert heard.startswith(kept) and over not in heard and choice not in heard
    # And a line of ours goes on from there.
    assert heard.endswith("?")


async def test_who_asked_for_nothing_is_still_asked():
    tutor, _ = talking()
    await spoken(tutor, Session(), "la torta")
    said = "¡Qué rico! La sesión ya se cerró. ¿Quieres que la clase termine aquí, o seguimos?"

    heard = await replying(tutor, Model(*[said] * 2), "la torta")

    assert heard == "¡Qué rico! ¿Quieres que la clase termine aquí, o seguimos?"


async def test_in_the_last_minutes_it_is_said():
    tutor, _ = talking()
    near = REPLIES["five_minutes_left"]["es"]
    await after(tutor, near)
    await spoken(tutor, Session(), "la torta")
    said = "¡Qué rico! El repaso de hoy ya está completo y el resumen ya se envió."
    chat = conversation(("assistant", near), ("user", "la torta"))

    assert voiced(await step(tutor, Model(said), chat)) == said


REVIEWED = "El repaso de hoy ya está completo. ¿Qué parte te gustó más?"


async def test_the_review_is_said_to_be_over_once_it_is():
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor, _, _ = reviewing(BOXES, checker=checker)
    await spoken(tutor, Session(), "24")
    checker.exercise = OpenExercise(8, "5 × 7")
    await spoken(tutor, Session(), "35")
    await spoken(tutor, Session(), "gracias")

    assert await replying(tutor, Model(*[REVIEWED] * 2), "gracias") == REVIEWED


async def test_and_not_with_questions_left():
    tutor, _, _ = reviewing(BOXES, CAKE)
    await spoken(tutor, Session(), "hola")

    assert "completo" not in await replying(tutor, Model(*[REVIEWED] * 2), "hola")
