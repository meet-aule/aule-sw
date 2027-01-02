"""What is left of a reply once sentences were taken out of it stands by itself. The tutor had
offered another exercise and the student said yes; the model wanted to close, what closed was
left out, and all they heard was «dime cuál de estos temas quieres retomar», with no topic
named. Asked again once, and then the line that goes on; and a yes to another exercise gets
one. Every reply here is invented."""

import pytest
from test_a_reply_goes_on import after, talking
from test_backing import Model, conversation, step, words
from test_checks import spoken
from test_closing import Engine, Gates, script
from test_closing import Session as Voice
from test_closing import reply as voiced
from test_tutor import Session
from test_written import no_wait  # noqa: F401

from aule_agent import closing, standing
from aule_agent.next_step import LINES, asks_what_to_do, takes_another
from aule_agent.tutor import ANOTHER_ONE, SAY_IT_ANEW, SAY_IT_WHOLE, Tutor

ES, EN = LINES["es"], LINES["en"]
WHICH = {
    "es": "Dime cuál de estos temas quieres retomar.",
    "en": "Tell me which of these topics you want to go back to.",
}
CLOSES = {
    "es": "Hoy trabajaste los promedios y los gráficos. La próxima sesión seguimos.",
    "en": "Today you practiced averages and charts. Next session we go on.",
}
PRAISE = {"es": "¡Me gusta tu energía!", "en": "I like your energy!"}
EXERCISE = {
    "es": "Hay 3 cajas con 5 lápices cada una. ¿Cuántos lápices hay en total?",
    "en": "There are 3 boxes with 5 pencils each. How many pencils are there in all?",
}
YES = {"es": "dale", "en": "sure"}
# What is no yes to anything, and gives no number.
TELLS = {"es": "lo pensé con porciones", "en": "I thought of it in slices"}


async def hears(tutor, said, *replies):
    """What is heard after ``said``, and each request made for it."""
    await spoken(tutor, Session(), said)
    model = Model(*replies)
    chunks = await step(tutor, model, conversation(("user", said)))
    assert model.steps == [] and len(model.asked) == len(replies)
    return words(chunks), [request.text for request, _ in model.asked]


# --- through the tutor -----------------------------------------------------------------


# Regression: #1066.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_yes_to_another_gets_an_exercise_and_not_what_was_left(language, caplog):
    tutor, _ = talking(language)
    await after(tutor, LINES[language]["over"][0])
    caplog.set_level("INFO")

    lame = f"{CLOSES[language]} {WHICH[language]}"
    heard, asked = await hears(tutor, YES[language], lame, EXERCISE[language])

    assert heard == EXERCISE[language]
    assert ANOTHER_ONE not in asked[0] and ANOTHER_ONE in asked[1]
    assert WHICH[language] not in caplog.text and EXERCISE[language] not in caplog.text


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("praised", [False, True])
async def test_with_the_retry_spent_the_line_goes_on(language, praised):
    tutor, _ = talking(language)
    await after(tutor, LINES[language]["over"][0])

    lame = f"{CLOSES[language]} {WHICH[language]}"
    lame = f"{PRAISE[language]} {lame}" if praised else lame
    heard, _ = await hears(tutor, YES[language], lame, lame)

    line = LINES[language]["unsure"][0]
    assert heard == (f"{PRAISE[language]} {line}" if praised else line)


@pytest.mark.parametrize("language", ["es", "en"])
async def test_to_any_other_turn_it_is_asked_again_to_say_it_whole(language):
    tutor, _ = talking(language)
    await after(tutor, EXERCISE[language])

    lame = f"{CLOSES[language]} {WHICH[language]}"
    heard, asked = await hears(tutor, TELLS[language], lame, EXERCISE[language])

    assert heard == EXERCISE[language]
    assert SAY_IT_WHOLE in asked[1] and ANOTHER_ONE not in asked[1]


# Nothing was left out, and it is no exercise: asked again once, and then it is theirs to say.
@pytest.mark.parametrize(
    ("language", "asks"),
    [
        ("es", "¡Genial! ¿Qué tema quieres ver?"),
        ("es", "¡Vamos! ¿Qué quieres practicar ahora?"),
        ("en", "Great! Which topic would you like?"),
        ("en", "Let's go! What do you want to practice now?"),
    ],
)
async def test_a_yes_to_another_is_not_answered_with_what_to_work_on(language, asks):
    for second in (EXERCISE[language], asks):
        tutor, _ = talking(language)
        await after(tutor, LINES[language]["over"][0])

        heard, asked = await hears(tutor, YES[language], asks, second)

        assert heard == second and ANOTHER_ONE in asked[1]


# After a choice, or with no yes, what to work on may well be asked.
@pytest.mark.parametrize(
    ("before", "said"),
    [
        ("¿Vamos con otro tema?", "dale"),
        ("¿Vamos con otro?", "quiero ver otra cosa"),
        ("¿Cómo lo pensaste?", "con porciones"),
    ],
)
async def test_what_to_work_on_is_asked_where_it_is_in_place(before, said):
    tutor, _ = talking()
    await after(tutor, before)
    asks = "¡Vamos! ¿Qué tema quieres ver?"

    heard, _ = await hears(tutor, said, asks)

    assert heard == asks


# The same rule for what the tutor has just said (``said_again``).
TWO_TOPICS = {
    "es": "Nos faltan los promedios y los gráficos de barras.",
    "en": "We still have the averages and the bar charts.",
}


@pytest.mark.parametrize("language", ["es", "en"])
async def test_so_is_what_is_left_of_what_was_just_said(language):
    lame = f"{TWO_TOPICS[language]} {WHICH[language]}"
    for second in (EXERCISE[language], lame):
        tutor, _ = talking(language)
        await after(tutor, f"{TWO_TOPICS[language]} {EXERCISE[language]}")

        heard, asked = await hears(tutor, TELLS[language], lame, second)

        assert SAY_IT_ANEW in asked[1]
        assert heard == (second if second != lame else LINES[language]["unsure"][0])


async def test_what_stands_is_said_and_asked_once():
    tutor, _ = talking()
    await after(tutor, EXERCISE["es"])
    left = "¿Cuántas porciones tomaste?"

    heard, _ = await hears(tutor, TELLS["es"], f"Hoy trabajaste las sumas y las restas. {left}")

    assert heard == left


async def test_in_a_session_the_engine_runs_its_line_takes_its_place():
    tutor = Tutor(language="es", gates=Gates(), engine=Engine())
    await script(tutor, Voice(), "Aquí hay 5 partes iguales y 3 están pintadas.")

    said = await voiced(tutor, f"{CLOSES['es']} ", WHICH["es"])

    assert said == "Aquí hay 5 partes iguales y 3 están pintadas."


# --- the rule ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("reply", "stands"),
    [
        (f"{CLOSES['es']} {WHICH['es']}", ""),
        # Nothing named the topics.
        (f"Hoy trabajaste muy bien. ¡Hasta pronto! {WHICH['es']}", ""),
        (
            "¡Muy bien, son 12! La próxima sesión vemos fracciones o ángulos. ¿Cuál prefieres?",
            "¡Muy bien, son 12!",
        ),
        ("Por hoy terminamos con las sumas. Como te decía, prueba con 3 más 4.", ""),
        (f"{CLOSES['en']} {WHICH['en']}", ""),
        (f"{CLOSES['en']} Which of these do you want to go on with?", ""),
        ("Next time we can do fractions or angles. Which one do you prefer?", ""),
        ("Great work today! As I said, try 3 plus 4.", ""),
        # Named in what is left, before or after.
        (f"¡Nos vemos! Podemos ver fracciones o ángulos. {WHICH['es']}", None),
        ("¡Nos vemos! Dime cuál de estos temas quieres ver: fracciones o ángulos.", None),
        (f"¡Buen trabajo hoy! {WHICH['es']} ¿Fracciones o ángulos?", None),
        ("Great work today! We can do fractions or angles. Which of these do you want?", None),
        # What may be on the screen, or is in the exercise.
        ("¡Buen trabajo hoy! ¿Cuál de estas fracciones es mayor?", None),
        ("¡Buen trabajo hoy! ¿Cuál de estas opciones es la correcta?", None),
        ("Ana junta 5 y Luis 8. ¡Buen trabajo hoy! ¿Cuál de ellos junta más?", None),
        ("Great work today! Which of these is greater, 1/2 or 3/4?", None),
        # It points at nothing.
        ("Hoy trabajaste las sumas y las restas. ¿Cuánto es 3 más 4?", None),
        ("Como te decía, prueba con 3 más 4. ¡Hasta pronto!", None),
    ],
)
def test_only_what_points_at_what_went_does_not_stand(reply, stands):
    left = closing.without(reply)
    assert left != reply

    assert standing.alone(reply, left) == (left if stands is None else stands)
    # With nothing left out, all of it is said.
    assert standing.alone(reply, reply) is reply


@pytest.mark.parametrize(
    ("before", "said", "takes"),
    [
        ("¿Vamos con otro?", "dale", True),
        ("¡Muy bien! Son 12. ¿Hacemos otro?", "Sí, vamos", True),
        ("¿Vamos con una parecida?", "ok", True),
        ("¿Quieres probar otro más difícil?", "sí", True),
        ("¿Vamos con otro?", "otro", True),
        ("Ready for another?", "yes", True),
        ("Shall we do one more like it?", "yes please", True),
        ("¿Vamos con otro?", "no", False),
        ("¿Vamos con otro?", "sí, de fracciones", False),
        ("¿Vamos con otro?", "otro tema", False),
        ("¿Hacemos otro, o cambiamos de tema?", "dale", False),
        ("¿Vamos con otro tema?", "dale", False),
        ("¿Quieres otra pista?", "sí", False),
        ("¿Seguimos?", "sí", False),
        ("Ahora otra: ¿cuánto es 7 por 6?", "sí", False),
        ("¿Quieres que paremos por hoy?", "sí", False),
        ("Shall we try another topic?", "yes", False),
        ("Do you want another hint?", "yes", False),
    ],
)
def test_a_yes_to_one_more_is_told_from_any_other(before, said, takes):
    assert takes_another(said, before) is takes


@pytest.mark.parametrize(
    ("reply", "asks"),
    [
        (WHICH["es"], True),
        ("¿De qué tema quieres el ejercicio?", True),
        ("¡Buenísimo! ¿Qué quieres practicar ahora?", True),
        ("¿Con qué tema seguimos?", True),
        (WHICH["en"], True),
        ("What do you want to practice now?", True),
        (EXERCISE["es"], False),
        (EXERCISE["en"], False),
        ("¿Cuál es el tema del texto?", False),
        ("What is the topic of the passage?", False),
        ("¿Qué quieres hacer primero, sumar o restar?", False),
        ("¿Lo quieres de sumas o de restas?", False),
    ],
)
def test_what_to_work_on_is_told_from_an_exercise(reply, asks):
    assert asks_what_to_do(reply) is asks
