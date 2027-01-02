"""A student who is stuck gets a way out, whoever gives the answer away or asks for an end:
the exam's question is offered to be left once they have been wrong or at a loss for some
turns, or at once when the model only asks to end the session; and outside the exam they are
given a choice, which then happens. Every question and every number is invented."""

import itertools
from dataclasses import replace

import pytest
from livekit.agents import ToolResult
from test_a_reply_goes_on import after, talking
from test_backing import Model, conversation
from test_board import Page
from test_checks import spoken
from test_depiction import choices_of
from test_end_session import LEAVING, end_session
from test_review import BOXES, CAKE, replying, reviewing
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session
from test_written import (  # noqa: F401
    CRATES,
    FIRST,
    NEXT_ONE,
    SECOND,
    TRUTH,
    hears,
    no_wait,
)

from aule_agent.farewell import speaks_of_stopping
from aule_agent.next_step import LINES, WAYS_OUT, chooses
from aule_agent.replies import REPLIES
from aule_agent.review import (
    LEFT_TOO,
    NOT_THAT_ONE,
    OFFER_AGAIN_AFTER,
    SOLVED,
    Question,
    Review,
)
from aule_agent.tutor import (
    NOT_ENDED,
    SESSION_CLOSING,
    SESSION_GOES_ON,
    STOP_ASKED,
    THEY_ANSWERED,
    OpenExercise,
)
from aule_agent.written import IN_PARTS, Written

GREATER = Question(4, "¿Qué fracción es mayor, 3/4 o 3/8?", "3/4", ("3/4", "3/8"))
HINT = "Dibuja dos tortas iguales y corta cada una."
HINTED = replace(GREATER, written=Written({}, HINT))
SAME = "3/8, porque 8 es más que 4"
# A reply that gives nothing away, and asks for no number.
TRIES = "Imagina dos tortas iguales. ¿Cuál tiene las tajadas más grandes?"
# And others: who is stuck is not told the same twice running.
OTHERS = (
    "Dibuja las dos tortas. ¿Qué tajada es más chica?",
    "Corta una más veces que la otra. ¿Dónde te toca más?",
    "Compara una tajada de cada una. ¿Son iguales?",
)
WAYS = itertools.cycle((TRIES, *OTHERS))
OFFER = "¿Dejamos esta por ahora y vamos con la pregunta 5?"
OR_ELSE = "¿Dejamos esta por ahora y vamos con otra cosa?"
OFFER_NOW = "¿Y si pasamos a la pregunta 5 y dejamos esta por ahora?"
LEAVES = "Dejemos esta por ahora."
WHAT_NOW = {"es": "¿Qué quieres practicar ahora?", "en": "What do you want to practice now?"}
GOES_ON = ToolResult(SESSION_GOES_ON, reply_required=False)
# What the model wrote each time it was sent back to the work.
GOODBYE = {
    "es": "Hoy dominaste el promedio. Las fracciones las retomamos otro día.",
    "en": "Today you mastered averages. We'll come back to fractions another day.",
}
ASKED = {"es": "¿Cuál es mayor, 3/4 o 3/8?", "en": "Which is greater, 3/4 or 3/8?"}
CHOICE = {
    "es": "¿Te lo muestro con un dibujo, o vamos con otra cosa?",
    "en": "Shall I show you with a drawing, or shall we do something else?",
}


def over(*questions):
    """A tutor over these questions of the exam, its board and what it marked right."""
    page, gates = Page(), ScriptedGates(*[ALLOW] * 400)
    tutor, _, marked = reviewing(*questions, gates=gates, board_exchange=page.exchange)
    tutor.on_goodbye = lambda: None
    return tutor, page, marked


def with_a_board(language="es", **options):
    """A tutor in free talk that can draw."""

    async def show(visual):
        pass

    return talking(language, show=show, board_exchange=Page().exchange, **options)[0]


async def only_ends(tutor, said, language="es"):
    """What is heard after ``said`` with a model that asks to end the session at every turn
    and, sent back to the work, sums the day up and puts the rest off."""
    session = Session()
    await spoken(tutor, session, said)
    if tutor._turn.exam_reply:
        # Code answers, and the model is not asked.
        return await replying(tutor, Model(), said)
    if isinstance(await end_session(tutor, session), ToolResult):
        heard = " ".join(line for line, *_ in session.said)
        await tutor.update_chat_ctx(conversation(("user", said), ("assistant", heard)))
        return heard
    return await replying(tutor, Model(*[GOODBYE[language]] * 2), said)


async def tries(tutor, said):
    """A turn that the model answers, each time in another way."""
    reply = next(WAYS)
    assert await hears(tutor, said, reply) == reply


# --- counted by what the student does --------------------------------------------------


# Regression: #1049 began only with an answer given away twice. Who said the same wrong
# answer for turns on end, to other fractions and other pizzas, was never offered to leave.
@pytest.mark.parametrize(
    "turns",
    [
        [SAME] * 7,
        [SAME, "3/8, no entiendo", "No sé.", "No entiendo nada.", SAME, "No sé.", SAME],
        ["No sé."] * 7,
    ],
)
async def test_wrong_turn_after_turn_they_hear_the_lines_in_order(turns):
    tutor, page, marked = over(HINTED, CAKE)

    assert await hears(tutor, turns[0]) == HINT
    for said in turns[1:4]:
        await tries(tutor, said)
    assert await hears(tutor, turns[4]) == IN_PARTS
    assert await hears(tutor, turns[5]) == OFFER
    assert page.drawn == [] and tutor._review.at == 0
    assert await hears(tutor, turns[6]) == f"{LEAVES} {NEXT_ONE}"
    assert page.drawn == [CAKE.show] and marked == []


async def test_a_question_with_nothing_written_has_a_way_out_too():
    tutor, page, _ = over(GREATER, CAKE)
    for _ in range(4):
        await tries(tutor, SAME)
    assert await hears(tutor, SAME) == IN_PARTS
    assert await hears(tutor, SAME) == OFFER
    assert await hears(tutor, "Sí.") == NEXT_ONE
    assert page.drawn == [CAKE.show]


# The hint that the first wrong answer did not call for is said before any other line.
async def test_a_hint_they_have_not_heard_comes_first():
    own = "Con más tajadas, cada una es más chica."
    tutor, _, _ = over(replace(GREATER, written=Written({"3/8": own}, HINT)), CAKE)
    assert await hears(tutor, SAME) == own
    for _ in range(3):
        await tries(tutor, SAME)
    assert await hears(tutor, SAME) == HINT
    assert await hears(tutor, SAME) == IN_PARTS


# It answers the exam's question all the same when the tutor asked how many.
async def test_the_same_answer_to_a_step_counts():
    tutor, _, _ = over(GREATER, CAKE)
    for which in ("tres cuartos", "tres octavos", "un cuarto", "un octavo"):
        step = f"¿Qué número va abajo en {which}?"
        assert await hears(tutor, SAME, step) == step
    assert await hears(tutor, SAME) == IN_PARTS


# The tutor says that they have the step, or the check does.
@pytest.mark.parametrize(
    ("told", "checked"),
    [("¡Eso es! Son 4. ¿Y la otra?", False), ("¡Eso es, son 4! Pero falta la otra.", True)],
)
async def test_a_right_step_in_between_starts_the_count_again(told, checked):
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    gates = ScriptedGates(*[ALLOW] * 40)
    tutor, _, _ = reviewing(GREATER, CAKE, checker=checker, gates=gates)
    step = "¿En cuántas tajadas cortas la primera?"
    for said in (*OTHERS, step):
        assert await hears(tutor, SAME, said) == said
    if checked:
        checker.exercise = OpenExercise(8, "2 × 2")
    assert (await hears(tutor, "4", told)).startswith(told)
    checker.exercise = None
    for _ in range(4):
        await tries(tutor, SAME)
    assert await hears(tutor, SAME) == IN_PARTS


# Nobody is taken off a question that they are getting right step by step.
async def test_who_is_right_at_each_step_is_never_offered_to_leave():
    tutor, page, _ = over(GREATER, CAKE)
    for _ in range(4):
        assert await hears(tutor, "No sé.", "¿Cuántas tajadas ves?") == "¿Cuántas tajadas ves?"
        assert await hears(tutor, "4", "¡Eso es, 4! ¿Y ahora?") == "¡Eso es, 4! ¿Y ahora?"
        session = Session()
        await spoken(tutor, session, "No sé.")
        assert isinstance(await end_session(tutor, session), str) and session.said == []
        assert await replying(tutor, Model(TRIES), "No sé.") == TRIES
        assert await hears(tutor, "4", "¡Muy bien, 4! ¿Y ahora?") == "¡Muy bien, 4! ¿Y ahora?"
    assert page.drawn == [] and tutor._review.at == 0


# After the offer a no is taken: the model goes on for as many turns, and then they are
# offered it once more. To ask for a hint is to say that they do not know.
@pytest.mark.parametrize(
    "said",
    ["No, quiero seguir con esta.", "Quiero seguir con esta.", "No.", "No, dame una pista."],
)
async def test_who_says_no_to_the_offer_stays_and_is_offered_it_again(said):
    tutor, page, _ = over(GREATER, CAKE)
    for _ in range(4):
        await tries(tutor, SAME)
    assert [await hears(tutor, SAME) for _ in range(2)] == [IN_PARTS, OFFER]
    await tries(tutor, said)
    for _ in range(OFFER_AGAIN_AFTER):
        await tries(tutor, SAME)
    assert await hears(tutor, SAME) == OFFER_NOW
    assert page.drawn == [] and tutor._review.at == 0


# --- an end that only the model wants, over the exam ------------------------------------


# Regression: the end was refused, the reply asked again and a line added, turn after turn.
async def test_an_end_while_they_are_stuck_goes_straight_to_the_offer():
    tutor, page, _ = over(HINTED, CAKE)
    assert await hears(tutor, SAME) == HINT
    session = Session()
    await spoken(tutor, session, "No entiendo.")

    assert await end_session(tutor, session) == GOES_ON
    assert [line for line, *_ in session.said] == [OFFER]
    assert page.drawn == []
    await after(tutor, OFFER)
    assert await hears(tutor, "Sí.") == NEXT_ONE
    assert page.drawn == [CAKE.show]


# A goodbye that it only says is an end too.
async def test_a_goodbye_while_they_are_stuck_gives_way_to_the_offer():
    tutor, _, _ = over(GREATER, CAKE)
    await tries(tutor, SAME)
    assert await hears(tutor, SAME, GOODBYE["es"]) == OFFER
    assert await hears(tutor, "Sí.") == NEXT_ONE


# Regression: «¿En qué te ayudo?» took the place of a goodbye, and what answered it was
# read as no answer to the question: they were kept there, and heard it without end.
async def test_with_nothing_left_of_a_reply_the_question_goes_on():
    tutor, _, _ = over(GREATER, CAKE)
    gone = [GOODBYE["es"]] * 2
    assert await hears(tutor, SAME, *gone) == LINES["es"]["open"][0]
    assert await hears(tutor, "la torta", *gone) == LINES["es"]["open"][1]
    assert await hears(tutor, "No sé.", GOODBYE["es"]) == OFFER


async def test_with_only_the_mistake_said_what_is_right_takes_the_place_of_a_goodbye():
    tutor, page, _ = over(CRATES, CAKE)
    assert await hears(tutor, "24") == FIRST
    assert await hears(tutor, "15") == SECOND
    assert await hears(tutor, "Mmm.", *[GOODBYE["es"]] * 2) == TRUTH
    assert await hears(tutor, "Sí.") == NEXT_ONE
    assert page.drawn[-1] == CAKE.show


async def test_after_a_first_wrong_answer_the_model_goes_on_as_before():
    tutor, _, _ = over(GREATER, CAKE)
    session = Session()
    await spoken(tutor, session, SAME)
    told = await end_session(tutor, session)
    assert isinstance(told, str) and session.said == []


# --- they ask to leave the question -----------------------------------------------------

ASKS_TO_LEAVE = [
    "¿Podemos dejar esta?",
    "Dejemos esta.",
    "No quiero esta, pasa a otra.",
    "Ya no quiero esta pregunta.",
    "Can we skip this one?",
    "No me sale, ¿me puedo saltar esta?",
    "Es 3/8, ya no quiero este ejercicio.",
    "No quiero seguir con esta pregunta.",
    "Mejor la dejamos para el final.",
    # Regression: another one was gone to without leaving this one, or nothing was read, and
    # the tutor asked it again.
    "¿Pasamos a otra?",
    "Pasemos a otra.",
    "¿Pasamos a la otra?",
    "Otra, porfa.",
    "Dame otra pregunta.",
    "Ya no quiero esa porfa, otra.",
    "Ya no quiero esa.",
    "No me gusta esta.",
    "Esta no me gusta.",
    "Mejor otra.",
    "No sé, es muy difícil. ¿Podemos hacer otra?",
    "Pasemos a la siguiente.",
    "I don't like this one.",
    "Another one, please.",
]
LEAVES_NOTHING = [
    "Otra pista.",
    "Dame otra pista, porfa.",
    "Otra vez.",
    "¿De otra forma?",
    "Otra caja.",
    "No me gusta la matemática.",
    "No me gusta esta clase.",
    "No me gusta.",
    "No quiero otra.",
    "Tengo otra pregunta.",
    "12, otra porfa.",
    "No quiero parar.",
    "No quiero esta respuesta, son 12.",
    "No quiero esta, son 12.",
    "No quiero esta clase.",
    "No quiero dejar esta.",
    "¿Podemos dejar esta barra así?",
    "Deja esta, ahora te digo.",
    "Dejemos esta, espera, ya sé.",
    "No quiero, este... nada.",
]


# Regression: it was read only once they had been offered to leave it.
@pytest.mark.parametrize("said", ASKS_TO_LEAVE)
async def test_who_asks_to_leave_the_question_leaves_it_in_that_turn(said):
    tutor, page, marked = over(GREATER, CAKE)
    assert await hears(tutor, said) == f"{LEAVES} {NEXT_ONE}"
    assert page.drawn == [CAKE.show] and marked == []
    # The tutor does not go back to it by itself.
    assert tutor._review.left.asked == GREATER and tutor._review.unwanted

    # And after the offer, which has just said the first words.
    tutor, page, _ = over(GREATER, CAKE)
    for _ in range(4):
        await tries(tutor, SAME)
    assert [await hears(tutor, SAME) for _ in range(2)] == [IN_PARTS, OFFER]
    assert await hears(tutor, said) == NEXT_ONE
    assert page.drawn == [CAKE.show]

    # And with no other left they say what they want to do.
    tutor, page, _ = over(GREATER)
    assert await hears(tutor, said) == f"{LEAVES} {WHAT_NOW['es']}"
    assert page.drawn == []


# Regression: a model that ended the session there had them asked whether to stop for today.
@pytest.mark.parametrize("said", [*ASKS_TO_LEAVE, "Ya me la preguntaste."])
async def test_who_leaves_the_last_question_is_not_offered_to_stop(said):
    tutor, _, _ = over(GREATER)
    tutor.on_goodbye = lambda: None
    await spoken(tutor, Session(), said)
    assert await end_session(tutor, Session()) == NOT_ENDED

    # Nor in the next turn, while they say what they want. Who wants to stop is heard.
    asked = ToolResult(STOP_ASKED, reply_required=False)
    for then, ended in ((BAGS, NOT_ENDED), ("Ya no quiero más.", asked)):
        tutor, _, _ = over(GREATER)
        tutor.on_goodbye = lambda: None
        await hears(tutor, said, *(["Listo."] if said.startswith("Ya me") else []))
        await spoken(tutor, Session(), then)
        assert await end_session(tutor, Session()) == ended


@pytest.mark.parametrize("said", LEAVES_NOTHING)
async def test_what_only_sounds_like_it_leaves_nothing(said):
    tutor, page, _ = over(GREATER, CAKE)
    await spoken(tutor, Session(), said)
    assert tutor._turn.exam_reply == "" and tutor._review.at == 0
    assert page.drawn == []


@pytest.mark.parametrize(
    "said", ["Ya no quiero esta pregunta, es 3/4.", "3/4. ¿Podemos dejar esta?", "3/4, otra porfa."]
)
def test_a_turn_with_the_right_answer_leaves_nothing(said):
    now = Review((GREATER, CAKE)).heard(said, GREATER.text, "es")
    assert now.at == 0 and not now.unwanted


def test_who_answers_right_and_asks_for_another_has_answered():
    now = Review((BOXES, CAKE)).heard("24, otra porfa", BOXES.text, "es")
    assert now.reached and now.news == "reached"
    # And once it is answered, the next one comes with nothing left behind.
    after = now.heard("Otra, porfa.", "¡Eso es, 24!", "es")
    assert after.at == 1 and not after.unwanted and after.left is None


# «Esa» and «otra» are then of what the tutor has just offered.
@pytest.mark.parametrize("said", ["No quiero esa.", "Otra, porfa.", "No me gusta esa."])
def test_what_they_say_of_a_hint_they_are_offered_leaves_nothing(said):
    now = Review((GREATER, CAKE)).heard("No sé.", GREATER.text, "es")
    assert now.heard(said, "¿Quieres que te dé una pista?", "es").at == 0
    now = now.heard("Mejor otra pregunta.", "¿Quieres que te dé una pista?", "es")
    assert now.at == 1 and now.unwanted


# The model said by itself that they have it, and asks whether to go on: it is not left.
def test_another_one_after_the_tutor_says_they_have_it_is_not_left_behind():
    now = Review((GREATER, CAKE)).heard("la de arriba", GREATER.text, "es")
    now = now.heard("Sí, otra pregunta.", "¡Muy bien, eso es! ¿Seguimos?", "es")
    assert now.at == 1 and not now.unwanted


def test_not_to_go_on_with_one_question_is_not_to_stop():
    assert not speaks_of_stopping("No quiero seguir con esta pregunta.")
    assert speaks_of_stopping("No quiero seguir con fracciones.")


# Asked whether to go to the next one, that one is not left behind too.
def test_who_agrees_to_go_on_by_leaving_it_goes_to_the_next_one_alone():
    now = Review((GREATER, CAKE, BOXES)).heard("No sé.", GREATER.text, "es")
    now = now.heard("Sí, dejemos esta.", "¿Vamos con la pregunta 5?", "es")
    assert now.at == 1 and now.put


# Left because they asked to, or with a yes to the offer.
@pytest.mark.parametrize("asks", [True, False])
async def test_the_tutor_goes_back_to_it_only_if_they_ask(asks):
    back = f"Volvamos a la pregunta 4. {GREATER.text}"
    tutor, page, _ = over(GREATER, CAKE)
    if asks:
        assert await hears(tutor, "¿Podemos dejar esta?") == f"{LEAVES} {NEXT_ONE}"
    else:
        for _ in range(4):
            await tries(tutor, SAME)
        assert [await hears(tutor, SAME) for _ in range(2)] == [IN_PARTS, OFFER]
        assert await hears(tutor, "Sí.") == NEXT_ONE

    # The reply that goes back is asked again, and what it is told says why.
    assert await hears(tutor, "No sé.", back, TRIES) == TRIES
    assert "They left question 4: go back to it only if they ask." in tutor._prompt().text
    assert tutor._review.skips_ahead(back, "es")
    # Nor is the right answer of that one taken as what they answer now.
    assert tutor._review.heard("3/4", back, "es").at == 1

    assert await hears(tutor, "¿Podemos volver a la que dejamos?", back) == back
    assert "They left question" not in tutor._prompt().text
    now = tutor._review.heard("3/4", back, "es")
    assert (now.at, now.news) == (0, "reached")


# Those left are behind for the rest of the session, and not for one question alone.
def test_every_question_they_left_stays_behind():
    now, since = Review((BOXES, CAKE, GREATER)), BOXES.text
    for said in ("Dejemos esta.", "No quiero esta pregunta."):
        now, since = now.heard(said, since, "es").follows(hurry=False)
    assert now.at == 2 and "They left question 3 and question 5" in now.line
    for question in (BOXES, CAKE):
        assert now.skips_ahead(f"Volvamos a la pregunta {question.number}.", "es")
    # The one they ask for is the one that may come back.
    now = now.heard("¿Podemos volver a la de las cajas?", since, "es")
    assert now.left.asked == BOXES and not now.skips_ahead("Volvamos a la pregunta 3.", "es")


# Regression: two right answers later the tutor went back to it, by its story and not by its
# number, and that reply was said. Every number of it is the question's.
BACK_TO_IT = [
    "¡Muy bien! Ahora regresamos a la pregunta de las 4 cajas: ¿cómo la pensaste?",
    "¡Eso es! Regresamos a la pregunta de las cuatro cajas.",
    "Volvamos a la de las cajas. ¿Cuántos lápices hay en total?",
    "Volvamos a la pregunta 3.",
    "¿Quieres que volvamos a la de las cajas?",
    "¿Te parece si cerramos la que dejaste?",
]
NOT_TO_IT = [
    "Ahora otra: 5 cajas con 2 lápices. ¿Cuántos hay?",
    "¿Quieres que te muestre otra con dibujos?",
    "¡Muy bien! Ahora la de las 7 cajas: ¿cómo la pensaste?",
]


@pytest.mark.parametrize("turns", range(4))
def test_one_they_left_stays_behind_after_the_next_ones_are_solved(turns):
    now, _ = Review((BOXES, CAKE)).heard("Dejemos esta.", BOXES.text, "es").follows(hurry=False)
    since = NEXT_ONE
    for said in (CAKE.right, "12", "10")[:turns]:
        now = now.heard(said, since, "es")
        since = "¡Eso es! Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay en total?"

    assert [line for line in BACK_TO_IT + NOT_TO_IT if now.skips_ahead(line, "es")] == BACK_TO_IT
    # And once they ask for it, it may come back.
    now = now.heard("¿Podemos volver a la de las cajas?", since, "es")
    assert not any(now.skips_ahead(line, "es") for line in BACK_TO_IT)


async def test_a_reply_that_goes_back_to_it_later_is_asked_again():
    another = "¡Eso es! Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay en total?"
    tutor, _, _ = over(BOXES, CAKE)
    assert await hears(tutor, "Dejemos esta.") == f"{LEAVES} {NEXT_ONE}"
    assert await hears(tutor, CAKE.right, another) == another

    goes_on = "¡Muy bien, son 12! ¿Qué quieres practicar ahora?"
    assert await hears(tutor, "12", BACK_TO_IT[0], goes_on) == goes_on


# Regression: past the last question, who had left it and said what to practise was asked
# whether to see it again «para cerrarla», and what they had asked for did not come.
BAGS = "Una división de bolsas con canicas."
GIVES_IT = "¡Claro! Hay 20 canicas en 5 bolsas iguales. ¿Cuántas hay en cada una?"
GOES_ON_WELL = "¡Muy bien, son 4! ¿Hacemos otra de bolsas?"
OFFERS_IT = (
    "Claro, pero antes, ¿quieres que te muestre la pregunta 3 de nuevo para cerrarla? "
    "Sería la última del examen, y después terminamos."
)
OFFERS_IT_TOO = [
    OFFERS_IT,
    "Antes de eso, ¿terminamos la pregunta 3?",
    "Nos falta la pregunta 3 del examen. ¿Quieres verla?",
    "¿Quieres cerrar la última pregunta del examen?",
    "La última del examen quedó abierta. ¿La cerramos?",
]
# What they asked for, which may be like the one they left.
OF_BAGS = [
    GIVES_IT,
    "¡Claro, vamos con cajas! Hay 30 lápices en 5 cajas. ¿Cuántos lápices hay en cada caja?",
    "Tienes 12 lápices. Los pones en 3 cajas. ¿Cuántos lápices van en cada caja?",
    "¿Vamos con cajas y lápices?",
    # A step of it, whose numbers they have heard.
    "Repártelos de uno en uno. ¿Cuántos lápices hay en cada caja?",
    "Casi. ¿Cuántos lápices hay?",
    "Practiquemos divisiones. ¿Quieres que sea con lápices?",
]
MORE = "¡Eso es! Hay 4 mesas con 3 vasos en cada una. ¿Cuántos hay en total?"
# The questions, and what they say until nothing of the exam is left: they leave the only
# one, the last one, or one before the last, which they answer with the one more like it.
NOTHING_LEFT = [
    ((BOXES,), [("Dejemos esta.",)]),
    (
        (CAKE, BOXES),
        [
            (CAKE.right, MORE),
            ("12", f"¡Muy bien, son 12! Ahora la pregunta 3. {BOXES.text}"),
            ("Dejemos esta.",),
        ],
    ),
    (
        (BOXES, CAKE),
        [
            ("Dejemos esta.",),
            (CAKE.right, MORE),
            ("12", "¡Muy bien, son 12! ¿Qué quieres practicar ahora?"),
        ],
    ),
]


async def with_nothing_left(questions, turns):
    tutor, _, _ = over(*questions)
    for said, *replies in turns:
        heard = await hears(tutor, said, *replies)
    assert heard.endswith(WHAT_NOW["es"]) and tutor._review.done
    return tutor


@pytest.mark.parametrize(("questions", "turns"), NOTHING_LEFT)
async def test_with_nothing_left_of_the_exam_what_they_ask_for_comes(questions, turns):
    tutor = await with_nothing_left(questions, turns)
    assert await hears(tutor, BAGS, OFFERS_IT, GIVES_IT) == GIVES_IT
    told = tutor._prompt().text
    assert LEFT_TOO.strip() in told and "question 3" not in told
    # Nor may it be drawn.
    assert tutor._skips_ahead(tutor._turn, BOXES.text) == NOT_THAT_ONE
    # And in every turn after it.
    assert await hears(tutor, "4", BACK_TO_IT[0], GOES_ON_WELL) == GOES_ON_WELL


@pytest.mark.parametrize(("questions", "turns"), NOTHING_LEFT)
async def test_a_model_that_insists_gives_way_to_what_they_want(questions, turns):
    tutor = await with_nothing_left(questions, turns)
    first, second = LINES["es"]["theirs"]
    assert await hears(tutor, BAGS, OFFERS_IT, BACK_TO_IT[2]) == first
    # Never the same words twice running, and a yes gets what it says.
    assert await hears(tutor, "De bolsas.", OFFERS_IT, OFFERS_IT) == second
    assert await hears(tutor, "Sí.", GIVES_IT) == GIVES_IT
    # Nor is it silence, or a goodbye.
    for gone in ("", "Terminamos por hoy. ¡Hasta luego!"):
        assert await hears(tutor, "No sé.", OFFERS_IT, gone) in LINES["es"]["unsure"]


@pytest.mark.parametrize(("questions", "turns"), NOTHING_LEFT)
async def test_with_nothing_left_it_comes_back_only_if_they_ask(questions, turns):
    tutor = await with_nothing_left(questions, turns)
    back = f"Volvamos a la pregunta 3. {BOXES.text}"
    assert await hears(tutor, "¿Podemos volver a la de las cajas?", back) == back
    assert LEFT_TOO.strip() not in tutor._prompt().text


# One retry in a turn, whatever it was for: spent on what the tutor had just said, the reply
# that goes back to the one they left is not said either.
AGAIN = "Repartir en partes iguales es dar lo mismo a cada uno."


@pytest.mark.parametrize("replies", [(AGAIN, OFFERS_IT), (OFFERS_IT, AGAIN)])
@pytest.mark.parametrize(("questions", "turns"), NOTHING_LEFT)
async def test_one_retry_is_for_a_repeated_sentence_and_for_going_back(questions, turns, replies):
    tutor = await with_nothing_left(questions, turns)
    assert (await hears(tutor, BAGS, AGAIN)).startswith(AGAIN)
    assert await hears(tutor, "De bolsas.", *replies) == LINES["es"]["theirs"][0]


# Regression: «¿Empezamos?» was said in the middle of the practice they had asked for.
@pytest.mark.parametrize(("questions", "turns"), NOTHING_LEFT)
async def test_once_they_are_practicing_it_goes_on_with_what_is_at_hand(questions, turns):
    tutor = await with_nothing_left(questions, turns)
    assert await hears(tutor, BAGS, GIVES_IT) == GIVES_IT
    first, second = LINES["es"]["unsure"]
    for said, line in (("No sé.", first), ("¿Las reparto?", second), ("a ver", first)):
        assert await hears(tutor, said, OFFERS_IT, OFFERS_IT) == line
    # Something else that they want is to be begun.
    assert await hears(tutor, "Ya.", "¡Muy bien! ¿Qué quieres practicar ahora?")
    assert await hears(tutor, "Sumas.", OFFERS_IT, OFFERS_IT) == LINES["es"]["theirs"][0]


async def test_with_an_exercise_open_it_goes_on_with_that_one():
    tutor = await with_nothing_left(*NOTHING_LEFT[0])
    assert await hears(tutor, BAGS, GIVES_IT) == GIVES_IT
    tutor._checker = ScriptedChecker(exercise=OpenExercise(4, "20 / 5"))
    assert await hears(tutor, "a ver", OFFERS_IT, OFFERS_IT) == LINES["es"]["open"][0]


async def test_nor_with_the_exam_still_going_on():
    tutor, _, _ = over(BOXES, CAKE)
    assert await hears(tutor, "Dejemos esta.") == f"{LEAVES} {NEXT_ONE}"
    assert (await hears(tutor, "la torta", AGAIN)).startswith(AGAIN)
    # The question at hand goes on.
    for first in (AGAIN, BACK_TO_IT[3]):
        heard = await hears(tutor, "una torta", first, BACK_TO_IT[3])
        assert heard in LINES["es"]["open"] and tutor._review.at == 1


# Of who left it and had solved all the others, with the session over their exam still open
# or closed (they were asked whether to stop).
@pytest.mark.parametrize("closed", [False, True])
def test_past_the_last_question_the_tutor_goes_back_to_none_they_left(closed):
    now, _ = Review((CAKE, BOXES), 1).heard("Dejemos esta.", BOXES.text, "es").follows(hurry=False)
    now = replace(now, closed=closed).heard(BAGS, WHAT_NOW["es"], "es")
    lines = [*BACK_TO_IT, *OFFERS_IT_TOO, *NOT_TO_IT, *OF_BAGS]
    assert [one for one in lines if now.goes_to_one_left(one, "es")] == BACK_TO_IT + OFFERS_IT_TOO
    assert now.goes_to_one_left("Shall we go back to question 3?", "en")
    assert now.goes_to_one_left("Do you want to finish the one you skipped?", "en")
    # The note says so without its number.
    assert now.line.endswith(LEFT_TOO) and "question 3" not in now.line

    now = now.heard("¿Podemos volver a la pregunta 3?", "¿Cuántas hay en cada una?", "es")
    assert not any(now.goes_to_one_left(one, "es") for one in lines)
    assert LEFT_TOO not in now.line
    assert closed or now.line.endswith("Only question 3 may come back.")


# The model words the choice itself, over a question still open.
@pytest.mark.parametrize(("said", "at"), [("Con otra.", 1), ("Otra.", 1), ("Con esta.", 0)])
def test_a_choice_in_the_models_words_leaves_the_question_too(said, at):
    now = Review((GREATER, CAKE)).heard("No sé.", GREATER.text, "es")
    now = now.heard(said, "¿Seguimos con esta, o vamos con otra?", "es")
    assert (now.at, now.put) == (at, bool(at))


# --- a problem that the tutor makes up ---------------------------------------------------

LIKE_IT = "Vamos con otra parecida: 3 cajas con 2 lápices. ¿Cuántos hay en total?"
COUNTS = "2, 4, 6… son 6"
WELL_DONE = "¡Muy bien, son 6! ¿Y ahora la de tu examen?"
NOT_YET = "Todavía no. Cuenta de 2 en 2. ¿Cuántos hay?"


# Regression: the right answer to a problem of the tutor's own counted as one more wrong
# answer to the exam's question, and «vamos por partes…» answered it.
@pytest.mark.parametrize(
    ("said", "reply"),
    [(COUNTS, WELL_DONE), ("6", WELL_DONE), ("son 5", NOT_YET), ("8", NOT_YET)],
)
async def test_what_answers_a_problem_of_the_tutors_own_is_no_miss(said, reply):
    tutor, page, marked = over(BOXES, CAKE)
    for line in (*OTHERS, LIKE_IT):
        assert await hears(tutor, "10", line) == line
    assert await hears(tutor, said, reply) == reply
    assert tutor._review.missed == 4 and page.drawn == [] and marked == []
    if reply == NOT_YET:
        # The same as before is one more.
        assert await hears(tutor, "10") == IN_PARTS


@pytest.mark.parametrize(
    ("asked", "another"),
    [
        (LIKE_IT, True),
        ("Otra: 4 cajas con 2 lápices. ¿Cuántos hay?", True),
        ("Imagina 5 bolsas. En cada una hay 3 canicas. ¿Cuántas son?", True),
        # The question told again, or with what they had answered.
        ("Hay 4 cajas y en cada una 6 lápices. ¿Cuántos hay en total?", False),
        ("No son 10: son 4 cajas con 6 lápices. ¿Cuántos hay?", False),
        ("¿Cómo la pensaste?", False),
    ],
)
def test_which_problem_is_of_the_tutors_own(asked, another):
    now = Review((BOXES, CAKE)).heard("10", BOXES.text, "es")
    now = now.heard("son 7", asked, "es")
    assert now.answers_another is another and now.misses is (not another and "lápices" in asked)


# An end that the model asks for in such a turn is no reason to offer to leave.
async def test_no_way_out_is_offered_to_who_answers_the_tutors_own():
    tutor, _, _ = over(BOXES, CAKE)
    for reply in (*OTHERS[:2], LIKE_IT):
        assert await hears(tutor, "10", reply) == reply
    session = Session()
    await spoken(tutor, session, COUNTS)
    assert isinstance(await end_session(tutor, session), str) and session.said == []


# Regression: the whole of it. They asked to leave, were not heard, answered the tutor's own
# problem right, heard «vamos por partes…», and were taken back to the question.
async def test_a_class_with_a_problem_of_the_tutors_own_goes_on_to_the_next_question():
    tutor, page, marked = over(BOXES, CAKE)
    for reply in (*OTHERS, LIKE_IT):
        assert await hears(tutor, "10", reply) == reply
    assert await hears(tutor, COUNTS, WELL_DONE) == WELL_DONE
    for _ in range(4):
        await tries(tutor, "10")

    assert await hears(tutor, "No me sale, ¿podemos dejar esta?") == f"{LEAVES} {NEXT_ONE}"
    assert page.drawn == [CAKE.show] and marked == []

    like_it = "Otra parecida: una torta de 6 tajadas y se comen 2. ¿Qué parte se comió?"
    assert await hears(tutor, "4/2", like_it) == like_it
    assert await hears(tutor, "2/6", "¡Eso es, 2/6! ¿Y ahora?") == "¡Eso es, 2/6! ¿Y ahora?"
    back = f"Volvamos a la pregunta 3. {BOXES.text}"
    assert await hears(tutor, "No sé.", back, TRIES) == TRIES
    assert "exam question 5" in tutor._prompt().text and tutor._review.at == 1
    assert page.drawn == [CAKE.show]


# Over the tutor's mistake, what is right is said first.
async def test_who_leaves_the_mistake_hears_what_is_right():
    tutor, page, _ = over(CRATES, CAKE)
    assert await hears(tutor, "24") == FIRST
    assert await hears(tutor, "15") == SECOND
    heard = await hears(tutor, "¿Podemos dejar esta?")
    assert heard.endswith(NEXT_ONE) and len(heard) > len(NEXT_ONE)
    assert page.drawn[-1] == CAKE.show


@pytest.mark.parametrize(
    ("said", "ends"),
    [("Ya no quiero más.", STOP_ASKED), (LEAVING["es"], SESSION_CLOSING)],
)
async def test_who_wants_to_stop_still_can_at_once(said, ends):
    tutor, _, _ = over(GREATER, CAKE)
    for _ in range(4):
        await tries(tutor, SAME)
    session = Session()
    await spoken(tutor, session, said)
    assert OFFER not in [line for line, *_ in session.said]
    assert await end_session(tutor, session) == ToolResult(ends, reply_required=False)
    assert OFFER not in [line for line, *_ in session.said]


async def test_a_long_conversation_with_a_model_that_only_ends_goes_somewhere():
    tutor, page, marked = over(HINTED, CAKE)
    wrong = {0: (SAME, "3/8, no entiendo", "No entiendo."), 1: ("4/2", "No sé.", "4/2")}
    heard, at = [], []
    for turn in range(40):
        place = tutor._review.at
        said = wrong.get(place, wrong[0])[turn % 3]
        heard.append(await only_ends(tutor, said))
        at.append(place)

    # Neither the day summed up, nor the work put off.
    assert [line for line in heard if "dominaste" in line or "otro día" in line] == []
    assert [line for line, then in itertools.pairwise(heard) if line == then] == []
    assert OFFER in heard and f"{LEAVES} {NEXT_ONE}" in heard and page.drawn == [CAKE.show]
    assert OR_ELSE in heard and f"{LEAVES} {WHAT_NOW['es']}" in heard
    # A few turns at each question, and not all of them.
    assert at.count(0) < 6 and at.count(1) < 6 and marked == []
    # And once the exam is over, a choice again and again.
    assert len([line for line in heard if "dibujo" in line]) > 5


# --- and outside it ---------------------------------------------------------------------


@pytest.mark.parametrize("language", ["es", "en"])
async def test_the_second_end_in_a_row_gives_way_to_a_choice(language):
    tutor = with_a_board(language)
    await after(tutor, ASKED[language])
    first = await only_ends(tutor, "3/8", language)
    assert first and CHOICE[language] not in first
    assert await only_ends(tutor, "3/8", language) == CHOICE[language]

    # In other words the next time, and never the same twice running.
    heard = [CHOICE[language], *[await only_ends(tutor, "3/8", language) for _ in range(8)]]
    assert [line for line, then in itertools.pairwise(heard) if line == then] == []
    assert len({line for line in heard if "dibujo" in line or "drawing" in line}) == 2


async def test_what_else_the_reply_says_is_said_before_the_choice():
    tutor = with_a_board()
    await after(tutor, ASKED["es"])
    await only_ends(tutor, "3/8")
    session = Session()
    await spoken(tutor, session, "3/8")
    assert isinstance(await end_session(tutor, session), str)
    said = f"Los octavos siguen siendo octavos. {GOODBYE['es']}"
    heard = await replying(tutor, Model(said), "3/8")
    assert heard == f"Los octavos siguen siendo octavos. {CHOICE['es']}"


# It insists in the same turn: nothing of the model is waited for.
async def test_an_end_asked_twice_in_the_second_turn_is_answered_with_the_choice():
    tutor = with_a_board()
    await after(tutor, ASKED["es"])
    await only_ends(tutor, "3/8")
    session = Session()
    await spoken(tutor, session, "3/8")
    assert isinstance(await end_session(tutor, session), str) and session.said == []
    assert await end_session(tutor, session) == GOES_ON
    assert [line for line, *_ in session.said] == [CHOICE["es"]]


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("said", ["3/8", {"es": "no entiendo", "en": "I don't get it"}])
async def test_who_goes_on_after_being_asked_whether_to_stop_is_not_asked_it_again(language, said):
    said = said if isinstance(said, str) else said[language]
    tutor = with_a_board(language)
    await after(tutor, REPLIES["stop_for_today"][language])
    assert await only_ends(tutor, said, language) == CHOICE[language]


async def test_a_right_answer_is_told_and_no_choice_is_given():
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor = with_a_board(checker=checker)
    for said, exercise in (("28", "7 × 4"), ("10", "40 ÷ 4"), ("35", "5 × 7")):
        checker.exercise = OpenExercise(int(said), exercise)
        heard = await only_ends(tutor, said)
        assert heard.startswith(SOLVED["es"]) and "dibujo" not in heard


async def test_with_no_board_the_choice_has_no_drawing():
    tutor, _ = talking()
    await after(tutor, ASKED["es"])
    heard = [await only_ends(tutor, "3/8") for _ in range(6)]
    assert LINES["es"]["over"][0] in heard and LINES["es"]["over"][1] in heard
    assert [line for line in heard if "dibujo" in line] == []


DRAWN = {
    "es": [
        "Con un dibujo.",
        "el dibujo porfa",
        "Sí, muéstrame.",
        "Sí.",
        "lo primero",
        "no entiendo",
    ],
    "en": ["With a drawing.", "the drawing please", "Yes, show me.", "Yes.", "the first one"],
}
OTHER = {
    "es": [
        "Otra cosa.",
        "vamos con otra cosa",
        "No, otra cosa.",
        "sin dibujo, otra cosa",
        "lo otro",
    ],
    "en": ["Something else.", "let's do something else", "No, something else.", "the second one"],
}
IN_BOTH = [(language, way) for language in ("es", "en") for way in range(2)]


async def chosen(language, way, said):
    """A tutor whose student answered ``said`` to one of the two ways the choice is put."""
    tutor = with_a_board(language)
    await after(tutor, REPLIES["stop_for_today"][language])
    line = await only_ends(tutor, "3/8", language)
    if way:
        await only_ends(tutor, "3/8", language)
        line = await only_ends(tutor, "3/8", language)
    assert line.endswith("?") and (line == CHOICE[language]) is not bool(way)
    await spoken(tutor, Session(), said)
    return tutor


@pytest.mark.parametrize(("language", "way"), IN_BOTH)
async def test_the_drawing_they_choose_is_asked_of_the_model(language, way):
    for said in DRAWN[language]:
        tutor = await chosen(language, way, said)
        show = {"type": "function", "function": {"name": "show"}}
        # Only its first step is made to draw: the next one speaks.
        first, then = await choices_of(tutor)
        assert (said, first) == (said, show) and then != show


@pytest.mark.parametrize(("language", "way"), IN_BOTH)
async def test_the_other_work_they_choose_is_gone_to(language, way):
    for said in OTHER[language]:
        tutor = await chosen(language, way, said)
        assert "They chose to do something else" in tutor._prompt().text
        # A model that still wants to end: they say what they want to do.
        session = Session()
        assert await end_session(tutor, session) == GOES_ON
        assert (said, [line for line, *_ in session.said]) == (said, [WHAT_NOW[language]])


@pytest.mark.parametrize("language", ["es", "en"])
async def test_other_work_that_the_model_gives_is_said_as_it_is(language):
    gives = {
        "es": "Vamos con ángulos. ¿Cuánto mide uno recto?",
        "en": "Let's do angles. How big is a right one?",
    }
    for written in (gives[language], GOODBYE[language]):
        tutor = await chosen(language, 0, OTHER[language][0])
        heard = await replying(tutor, Model(*[written] * 2), OTHER[language][0])
        assert heard == (written if written == gives[language] else WHAT_NOW[language])
    await spoken(tutor, Session(), "3/8")
    assert "They chose" not in tutor._prompt().text


STAYS = {
    "es": ["Quiero seguir con esto.", "sigamos con las fracciones", "con esto", "No, con esto."],
    "en": ["I want to keep going with this.", "let's stay with fractions", "this one"],
}
# The model's own way to put it, and that of a tutor with no board.
OWN_CHOICE = {
    "es": "¿Seguimos con esto, o vamos con otro?",
    "en": "Shall we go on with this, or try another?",
}
STAY = "They chose to stay with the work they were on"
OTHER_WORK = "They chose to do something else"


@pytest.mark.parametrize(("language", "way"), IN_BOTH)
async def test_who_stays_with_the_same_work_is_told_more_of_it(language, way):
    for said in STAYS[language]:
        tutor = await chosen(language, way, said)
        assert (said, STAY in tutor._prompt().text) == (said, True)
        assert await replying(tutor, Model(ASKED[language]), said) == ASKED[language]
        # The model still wants to end in the next one: no choice is given again.
        heard = await only_ends(tutor, "3/8", language)
        assert (said, heard) == (said, LINES[language]["open"][0])
        assert STAY not in tutor._prompt().text


@pytest.mark.parametrize("language", ["es", "en"])
async def test_who_stays_is_asked_to_go_on_when_the_model_only_ends(language):
    said = STAYS[language][0]
    tutor = await chosen(language, 0, said)
    assert await replying(tutor, Model(*[GOODBYE[language]] * 2), said) in LINES[language]["open"]

    tutor, session = await chosen(language, 0, said), Session()
    assert isinstance(await end_session(tutor, session), str) and session.said == []
    assert await end_session(tutor, session) == GOES_ON
    assert [line for line, *_ in session.said] == [LINES[language]["open"][0]]


@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_choice_in_the_models_words_is_answered_too(language):
    for said in STAYS[language]:
        tutor = with_a_board(language)
        await after(tutor, OWN_CHOICE[language])
        await spoken(tutor, Session(), said)
        assert (said, STAY in tutor._prompt().text) == (said, True)


# «Con otro» is an answer too, and so is either of them to «¿qué quieres hacer ahora?».
@pytest.mark.parametrize(
    ("language", "line", "said", "note"),
    [
        ("es", OWN_CHOICE["es"], "con otro", OTHER_WORK),
        ("es", OWN_CHOICE["es"], "sigamos con esto, no entiendo", STAY),
        ("es", OWN_CHOICE["es"], "con las fracciones, jaja", STAY),
        ("es", OWN_CHOICE["es"], "Sí.", STAY),
        ("es", "¿Quieres seguir con las sumas, o prefieres otra cosa?", "otra cosa", OTHER_WORK),
        ("es", LINES["es"]["unsure"][1], "sigamos con esto, no entiendo", STAY),
        ("es", LINES["es"]["unsure"][1], "otra cosa", OTHER_WORK),
        ("en", OWN_CHOICE["en"], "another one", OTHER_WORK),
        ("en", LINES["en"]["unsure"][1], "no, let's keep going with this", STAY),
    ],
)
async def test_an_answer_to_any_choice_is_done(language, line, said, note):
    tutor = with_a_board(language)
    await after(tutor, line)
    await spoken(tutor, Session(), said)
    assert note in tutor._prompt().text


# Regression: «¿seguimos con esto, o vamos con otro?» and «¿qué quieres hacer ahora?» by
# turns, for some twenty turns, to who answered each time that they wanted to go on.
@pytest.mark.parametrize("said", ["sigamos con esto, no entiendo", "con otro"])
async def test_a_choice_already_answered_is_not_given_again_in_the_next_turn(said):
    tutor = with_a_board()
    await after(tutor, OWN_CHOICE["es"])
    choices = (*WAYS_OUT["es"], OWN_CHOICE["es"])
    heard = [OWN_CHOICE["es"], *[await only_ends(tutor, said) for _ in range(15)]]
    given = [line.endswith(choices) for line in heard]
    answered = [at for at, one in enumerate(given[:-2]) if one]
    assert [at for at in answered if given[at + 1] or given[at + 2]] == []
    assert [line for line, then in itertools.pairwise(heard) if line == then] == []


async def test_with_no_board_they_stay_with_it_too():
    tutor, _ = talking()
    await after(tutor, ASKED["es"])
    await only_ends(tutor, "3/8")
    assert await only_ends(tutor, "3/8") == LINES["es"]["over"][0]
    await spoken(tutor, Session(), "con esto")
    assert STAY in tutor._prompt().text


@pytest.mark.parametrize(
    ("said", "before"),
    [
        ("No quiero seguir con esto.", CHOICE["es"]),
        ("Quiero seguir con esto, son 12.", CHOICE["es"]),
        ("Sigamos con otra cosa.", CHOICE["es"]),
        ("Sigamos con las fracciones.", "¿Hacemos otro, o cambiamos de tema?"),
    ],
)
def test_what_does_not_stay_with_it(said, before):
    assert chooses(said, before, "es") != "stay"


@pytest.mark.parametrize(
    ("language", "said", "ends"),
    [
        ("es", "Ya no quiero más.", STOP_ASKED),
        ("es", LEAVING["es"], SESSION_CLOSING),
        ("en", "I want to stop.", STOP_ASKED),
    ],
)
async def test_who_wants_neither_and_asks_to_stop_still_can(language, said, ends):
    tutor = with_a_board(language)
    await after(tutor, REPLIES["stop_for_today"][language])
    await only_ends(tutor, "3/8", language)
    session = Session()
    await spoken(tutor, session, said)
    assert await end_session(tutor, session) == ToolResult(ends, reply_required=False)


# An answer to the work is none to the choice.
async def test_an_answer_after_the_choice_is_judged_as_any_other():
    tutor, session = await chosen("es", 0, "4/8"), Session()
    assert "They chose" not in tutor._prompt().text
    assert await end_session(tutor, session) in (NOT_ENDED, THEY_ANSWERED)
    assert session.said == []
