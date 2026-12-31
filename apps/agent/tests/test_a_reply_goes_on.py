"""A reply that leaves the student nothing to do is said with a line that goes on, and
whether to stop is asked only where it is in place. Every case is invented."""

import itertools

import pytest
from livekit.agents import ToolResult, llm
from test_backing import Model
from test_checks import spoken
from test_end_session import closing_tutor, end_session
from test_review import BOXES, CAKE, replying, reviewing
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session
from test_written import CRATES, hears, no_wait  # noqa: F401

from aule_agent.brief import short
from aule_agent.next_step import LINES
from aule_agent.replies import REPLIES
from aule_agent.review import SOLVED, Review
from aule_agent.tutor import (
    NOT_ENDED,
    SESSION_CLOSING,
    SESSION_GOES_ON,
    STOP_ASKED,
    TURNS_BEFORE_THE_OFFER,
    OpenExercise,
    Tutor,
)

ES, EN = LINES["es"], LINES["en"]
STOP, ANOTHER, _ = ES["over"]


def talking(language="es", **options):
    """A tutor in free talk, whose session can be closed, and what it marked right."""
    marked = []

    async def right(message):
        marked.append(message)

    gates = ScriptedGates(*[ALLOW] * 40)
    tutor = Tutor(language=language, gates=gates, right=right, **options)
    tutor.on_goodbye = lambda: None
    return tutor, marked


async def after(tutor, *lines):
    """The conversation as it stands: the tutor's lines, one after another."""
    talk = llm.ChatContext.empty()
    for line in lines:
        talk.add_message(role="assistant", content=line)
    await tutor.update_chat_ctx(talk)


# --- in free talk ---------------------------------------------------------------------


# Regression: #976. «Muy bien, 5/7.» and nothing else: «¿y ahora qué sigue?».
@pytest.mark.parametrize(
    ("language", "said", "reply", "line"),
    [
        ("es", "lo pensé con porciones", "Hiciste bien en pensarlo así.", ES["unsure"][0]),
        ("es", "¿y ahora qué sigue?", "Ya vimos las sumas.", ES["unsure"][0]),
        ("en", "I used slices", "That is a good way.", EN["unsure"][0]),
    ],
)
async def test_a_reply_that_asks_nothing_goes_on(language, said, reply, line):
    tutor, _ = talking(language)
    assert await hears(tutor, said, reply) == f"{reply} {line}"


@pytest.mark.parametrize(
    ("said", "reply"),
    [
        ("lo pensé con porciones", "Bien pensado. ¿Cuántas quedan?"),
        ("lo pensé con porciones", "Bien pensado. Prueba con 3."),
        ("espera, déjame pensar", "Claro."),
        ("gracias", "De nada."),
        ("me gusta el fútbol", "¡Qué divertido!"),
        ("mi perro se murió", "Lo siento mucho."),
        # They speak of leaving: nothing sends them back to the work.
        ("ya me cansé de sumar", "Entiendo, sumaste bastante."),
    ],
)
async def test_nothing_is_added_where_it_is_out_of_place(said, reply):
    tutor, _ = talking()
    assert await hears(tutor, said, reply) == reply


async def test_with_the_exercise_open_they_go_on_with_it():
    checker = ScriptedChecker(judged="Incorrect. Give one hint.")
    checker.exercise = OpenExercise(8, "28 ÷ 4")
    tutor, _ = talking(checker=checker)

    said = await hears(tutor, "6", "Casi, te faltó un grupo.")

    assert said == f"Casi, te faltó un grupo. {ES['open'][0]}"
    # Ours is no exercise to register.
    assert checker.exercise == OpenExercise(8, "28 ÷ 4")


async def test_after_a_line_that_is_not_of_the_work_nothing_is_added():
    tutor, _ = talking()
    await after(tutor, REPLIES["five_minutes_left"]["es"])
    assert await hears(tutor, "sumé 3 y 4", "Bien sumado.") == "Bien sumado."


async def test_the_offer_to_stop_waits_some_turns_and_no_line_is_said_twice_running():
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor, marked = talking(checker=checker)
    lines = []
    for turn in range(1, 2 * TURNS_BEFORE_THE_OFFER + 1):
        checker.exercise = OpenExercise(turn, "7 × 4")
        said = await hears(tutor, "28", SOLVED["es"])
        lines.append(said.removeprefix(SOLVED["es"]).strip())

    offered = [turn for turn, line in enumerate(lines, 1) if line == STOP]
    assert offered == [TURNS_BEFORE_THE_OFFER, 2 * TURNS_BEFORE_THE_OFFER]
    assert all(lines) and all(one != other for one, other in itertools.pairwise(lines))
    assert len(marked) == len(lines)


# --- over the exam --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("turns", "line"),
    [
        (["conté de a uno"], ES["open"][0]),
        (["24"], ES["alike"][0]),
        # The question comes in the next reply, once they agree.
        (["Otra pregunta."], ES["next"][0].format(5)),
    ],
)
async def test_over_the_exam_the_line_is_of_where_it_is(turns, line):
    tutor, _, _ = reviewing(BOXES, CAKE)
    for said in turns:
        await spoken(tutor, Session(), said)
    assert await replying(tutor, Model("Muy bien."), turns[-1]) == f"Muy bien. {line}"


async def test_with_the_exam_over_they_are_asked_what_to_do_next():
    tutor, _, _ = reviewing(BOXES)
    await spoken(tutor, Session(), "Otra pregunta.")
    assert await replying(tutor, Model("Muy bien."), "Otra pregunta.") == f"Muy bien. {ANOTHER}"


def test_what_the_tutor_said_wrong_on_purpose_is_still_theirs_to_answer():
    review, _ = Review((CRATES, CAKE), reached=True, step="alike").follows(hurry=False)
    assert review.step == "teach" and review.comes_next("Muy bien.", "es") is None
    assert review.owes_and_goes_on == f"{review.owes} {ES['next'][0].format(5)}"
    assert review.ended_too_soon().comes_next("Muy bien.", "es") == ("next", 5)


# «La pregunta 5 está en la pantalla. ¿Vamos con la pregunta 5?»
def test_a_question_that_the_reply_already_puts_is_not_offered_again():
    review = Review((BOXES, CAKE)).heard("Otra pregunta.", "", "es")
    assert review.comes_next("Muy bien.", "es") == ("next", 5)
    assert review.comes_next("La pregunta 5 está en la pantalla.", "es") == ("open", 0)


# --- whether to stop ------------------------------------------------------------------


# Regression: #976. «7 por 4 es 28» was right, and all they heard was whether they
# wanted to stop.
@pytest.mark.parametrize(
    ("language", "said", "solved", "goes_on"),
    [
        ("es", "28 creo", SOLVED["es"], ANOTHER),
        ("en", "28 I think", SOLVED["en"], EN["over"][1]),
    ],
)
async def test_a_right_answer_is_told_so_and_not_asked_whether_to_stop(
    language, said, solved, goes_on
):
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    checker.exercise = OpenExercise(8, "7 × 4")
    tutor, marked = talking(language, checker=checker)
    session = Session()
    await spoken(tutor, session, said)
    assert len(marked) == 1

    assert await end_session(tutor, session) == NOT_ENDED
    assert session.said == []
    # The model insists: a fixed line goes on in its place.
    assert await end_session(tutor, session) == ToolResult(SESSION_GOES_ON, reply_required=False)
    assert [line for line, *_ in session.said] == [f"{solved} {goes_on}"]


# Code did not read it as right: the model is to say how it went.
async def test_an_answer_that_code_did_not_check_is_not_asked_whether_to_stop():
    tutor, _ = talking()
    session = Session()
    await spoken(tutor, session, "3 lados de 5: 5, 10, 15. son 15 cm")

    assert await end_session(tutor, session) == NOT_ENDED
    assert await end_session(tutor, session) == ToolResult(SESSION_GOES_ON, reply_required=False)
    assert [line for line, *_ in session.said] == [ES["unsure"][0]]


@pytest.mark.parametrize(
    ("language", "offer", "said"),
    [
        ("es", STOP, "sí, sigamos"),
        ("en", EN["over"][0], "yes, let's keep going"),
    ],
)
async def test_who_goes_on_after_our_offer_is_not_asked_whether_to_stop(language, offer, said):
    tutor, closed = closing_tutor(language, *[ALLOW] * 3)
    session = Session()
    await after(tutor, f"Bien. {offer}")
    await spoken(tutor, session, said)

    assert await end_session(tutor, session) == NOT_ENDED
    assert closed == [] and session.said == []


async def test_who_takes_our_offer_to_stop_is_let_go():
    tutor, closed = closing_tutor("es", ALLOW)
    session = Session()
    await after(tutor, f"Bien. {STOP}")
    await spoken(tutor, session, "mejor paramos aquí")

    assert await end_session(tutor, session) == ToolResult(SESSION_CLOSING, reply_required=False)
    assert closed == ["closed"]


# One more first, and then they may be asked.
@pytest.mark.parametrize("asked", [False, True])
async def test_one_more_and_then_stop_goes_on_in_that_turn_alone(asked):
    tutor, closed = closing_tutor("es", *[ALLOW] * 3)
    session = Session()
    if asked:
        await after(tutor, REPLIES["stop_for_today"]["es"])
    await spoken(tutor, session, "otro y paramos")
    assert await end_session(tutor, session) == NOT_ENDED

    await after(tutor, "Muy bien.")
    await spoken(tutor, session, "listo")
    assert await end_session(tutor, session) == ToolResult(STOP_ASKED, reply_required=False)
    assert closed == []


# --- a reply said short ---------------------------------------------------------------


def test_beside_a_question_of_the_engine_only_a_question_is_a_request():
    long = (
        "Los dos números de abajo son iguales en estas fracciones. Por eso se comparan los de "
        "arriba y nada más que esos. El que tiene más partes es el mayor de los dos. Prueba "
        "ahora con 4/5."
    )
    assert short(long).endswith("Prueba ahora con 4/5.")
    assert "Prueba" not in short(long, requests=False)
