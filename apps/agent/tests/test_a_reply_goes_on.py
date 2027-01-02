"""A reply that leaves the student nothing to do is said with a line that goes on, and
whether to stop is asked only where it is in place. Every case is invented."""

import itertools

import pytest
from livekit.agents import ToolResult, llm
from test_a_bar_past_the_table import says, with_the_table
from test_a_table_over_the_chart import chart
from test_backing import Model
from test_board import Page
from test_checks import spoken
from test_end_session import closing_tutor, end_session
from test_review import BOXES, CAKE, replying, reviewing
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session
from test_written import CRATES, hears, no_wait  # noqa: F401

from aule_agent import farewell
from aule_agent.brief import short
from aule_agent.next_step import LINES
from aule_agent.replies import REPLIES
from aule_agent.review import SOLVED, Review
from aule_agent.tutor import (
    NOT_ENDED,
    SESSION_CLOSING,
    SESSION_GOES_ON,
    STOP_ASKED,
    OpenExercise,
    Tutor,
)

ES, EN = LINES["es"], LINES["en"]
ANOTHER = ES["over"][0]
# What the model wrote, turn after turn.
OFFER = {"es": "¿Seguimos con otro, o paramos aquí?", "en": "Shall we do another, or stop here?"}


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


async def test_our_lines_never_offer_to_stop_and_none_is_said_twice_running():
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor, marked = talking(checker=checker)
    lines = []
    for turn in range(1, 11):
        checker.exercise = OpenExercise(turn, "7 × 4")
        said = await hears(tutor, "28", SOLVED["es"])
        lines.append(said.removeprefix(SOLVED["es"]).strip())

    assert not any(map(farewell.offers_to_stop, lines))
    assert all(lines) and all(one != other for one, other in itertools.pairwise(lines))
    assert len(marked) == len(lines)


# --- over the exam --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("turns", "line"),
    [
        (["conté de a uno"], ES["open"][0]),
        (["24"], ES["alike"][0]),
        # The question comes in the next reply, once they agree.
        (["Ya me la preguntaste."], ES["next"][0].format(5)),
    ],
)
async def test_over_the_exam_the_line_is_of_where_it_is(turns, line):
    tutor, _, _ = reviewing(BOXES, CAKE)
    for said in turns:
        await spoken(tutor, Session(), said)
    assert await replying(tutor, Model("Muy bien."), turns[-1]) == f"Muy bien. {line}"


async def test_with_the_exam_over_they_are_asked_what_to_do_next():
    tutor, _, _ = reviewing(BOXES)
    said = "Ya me la preguntaste."
    await spoken(tutor, Session(), said)
    assert await replying(tutor, Model("Muy bien."), said) == f"Muy bien. {ANOTHER}"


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
        ("en", "28 I think", SOLVED["en"], EN["over"][0]),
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


async def insists(tutor, said):
    """What is heard after a turn that the model only answers with end_session."""
    session = Session()
    await spoken(tutor, session, said)
    assert await end_session(tutor, session) == NOT_ENDED and session.said == []
    assert await end_session(tutor, session) == ToolResult(SESSION_GOES_ON, reply_required=False)
    ((line, *_),) = session.said
    await after(tutor, line)
    return line


IF_RIGHT = {"es": "¿está bien o está mal?", "en": "is it right or wrong?"}


# Regression: #976. A right mean was followed by whether to stop, and so was «¿está bien o
# está mal?». That was read as a yes with a doubt: the second one closed the session.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_who_asks_if_it_was_right_is_told_so_each_time(language):
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    checker.exercise = OpenExercise(8, "40 ÷ 4")
    tutor, _ = talking(language, checker=checker)
    closed = []
    tutor.on_goodbye = lambda: closed.append("closed")

    lines = [await insists(tutor, said) for said in ("10", *[IF_RIGHT[language]] * 2)]

    assert all(line.startswith(SOLVED[language]) for line in lines)
    assert all(one != other for one, other in itertools.pairwise(lines)) and closed == []


async def test_after_whether_to_stop_they_are_told_so_too():
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor, _, _ = reviewing(BOXES, checker=checker)
    closed, session = [], Session()
    tutor.on_goodbye = lambda: closed.append("closed")
    await spoken(tutor, Session(), "24")
    checker.exercise = OpenExercise(8, "5 × 7")
    await spoken(tutor, session, "35")
    # The exam ends on it: told that it is right, and then asked.
    assert await end_session(tutor, session) == ToolResult(STOP_ASKED, reply_required=False)
    asked = [line for line, *_ in session.said]
    assert asked == [SOLVED["es"], REPLIES["stop_for_today"]["es"]]
    await after(tutor, *asked)

    for _ in range(2):
        assert (await insists(tutor, IF_RIGHT["es"])).startswith(SOLVED["es"])
    assert closed == []


# The model goes on, and its reply does not say it either.
async def test_the_reply_after_a_refused_end_says_that_it_was_right():
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    checker.exercise = OpenExercise(8, "40 ÷ 4")
    tutor, _ = talking(checker=checker)
    for said in ("10", IF_RIGHT["es"]):
        session = Session()
        await spoken(tutor, session, said)
        assert await end_session(tutor, session) == NOT_ENDED
        model = Model(*["El promedio reparte todo por igual."] * 2)
        assert (await replying(tutor, model, said)).startswith(f"{SOLVED['es']} El promedio")
        assert model.steps == []


async def test_who_was_wrong_is_never_told_that_it_was_right():
    checker = ScriptedChecker(judged="Incorrect. Give one hint.")
    checker.exercise = OpenExercise(8, "40 ÷ 4")
    tutor, _ = talking(checker=checker)
    for said in ("9", IF_RIGHT["es"]):
        assert SOLVED["es"] not in await insists(tutor, said)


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
        ("es", OFFER["es"], "sí, sigamos"),
        ("en", OFFER["en"], "yes, let's keep going"),
        # Nor who says yes to one of our lines, or asks for other work.
        ("es", ANOTHER, "sí"),
        ("en", EN["over"][0], "yes"),
        ("es", "¿Cuántas quedan?", "¿podemos hacer multiplicaciones?"),
        ("en", "How many are left?", "can we do multiplication?"),
    ],
)
async def test_who_wants_to_go_on_is_not_asked_whether_to_stop(language, offer, said):
    tutor, closed = closing_tutor(language, *[ALLOW] * 3)
    session = Session()
    await after(tutor, f"Bien. {offer}")
    await spoken(tutor, session, said)

    assert await end_session(tutor, session) == NOT_ENDED
    assert closed == [] and session.said == []


# Regression: #976. «¿Quieres que paremos por hoy?» was what answered it.
@pytest.mark.parametrize("key", ["stop_for_today", "five_minutes_left"])
async def test_asking_for_other_work_is_answered_after_a_fixed_line_too(key):
    tutor, closed = closing_tutor("es", ALLOW)
    session = Session()
    await after(tutor, REPLIES[key]["es"])
    await spoken(tutor, session, "¿podemos hacer multiplicaciones?")

    assert await end_session(tutor, session) == NOT_ENDED
    assert closed == [] and session.said == []


async def test_who_takes_the_models_offer_to_stop_is_let_go():
    tutor, closed = closing_tutor("es", ALLOW)
    session = Session()
    await after(tutor, f"Bien. {OFFER['es']}")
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


# --- the model's own offers to stop ----------------------------------------------------


# Regression: #976. They kept saying no and asking for another, and each reply offered it
# again, in the words of a line of ours.
@pytest.mark.parametrize(
    ("language", "said", "praise", "goes_on"),
    [
        ("es", "no", "Me gusta cómo piensas.", "¿Seguimos con otro?"),
        ("es", "no, otro", "Me gusta cómo piensas.", "¿Seguimos con otro?"),
        ("es", "¿podemos hacer multiplicaciones?", "Buena idea.", "¿Seguimos con otro?"),
        ("en", "no, another one", "I like how you think.", "Shall we do another?"),
    ],
)
async def test_who_goes_on_is_offered_to_stop_no_more(language, said, praise, goes_on):
    tutor, _ = talking(language)
    await after(tutor, f"{praise} {OFFER[language]}")

    assert await hears(tutor, said, f"{praise} {OFFER[language]}") == f"{praise} {goes_on}"
    # Nor in the turns after it. With nothing left to do, our line follows.
    fixed, heard = (
        REPLIES["stop_for_today"][language],
        {"es": "sumé 3 y 4", "en": "I added 3 and 4"},
    )
    line = LINES[language]["unsure"]
    assert await hears(tutor, heard[language], f"{praise} {fixed}") == f"{praise} {line[0]}"
    assert await hears(tutor, heard[language], fixed) == line[1]


# The offer is out before the board is read: as the last question, it hid the bar asked for.
@pytest.mark.parametrize("offer", [" ¿Quieres que paremos por hoy?", " ¿O paramos aquí?"])
async def test_without_the_offer_the_chart_goes_back_up_for_the_bar_asked(offer):
    page = Page()
    tutor = await with_the_table(page)
    asks = "¡Muy bien! ¿Cuántas tapas juntó el Grupo Sol el miércoles?"

    assert await says(tutor, "Seis, dame otra.", f"{asks}{offer}") == asks
    assert page.up == chart()


@pytest.mark.parametrize(
    ("before", "said"),
    [
        # They speak of leaving, are tired, or want no other; or the end is near.
        ("Muy bien.", "ya no quiero más"),
        ("Muy bien.", "estoy cansado"),
        (f"Muy bien. {ANOTHER}", "no"),
        (REPLIES["five_minutes_left"]["es"], "sumé 3 y 4"),
    ],
)
async def test_the_model_may_offer_it_where_it_is_in_place(before, said):
    tutor, _ = talking()
    await hears(tutor, "dame otro", "Claro. ¿Cuánto es 3 + 4?")
    await after(tutor, before)
    reply = "Te entiendo. ¿Seguimos o paramos aquí?"
    assert await hears(tutor, said, reply) == reply


# --- near the end of the time -----------------------------------------------------------


# Regression: #976. «5, 10, 15, 20, son 20» was right, and they heard only the question.
@pytest.mark.parametrize(
    ("language", "asked", "said", "right"),
    [
        ("es", "¿Cuánto es 4 × 5?", "5, 10, 15, 20, son 20", "Sí, está bien: 4 por 5 es 20."),
        ("es", "¿Cuánto es 4 × 5?", "20", SOLVED["es"]),
        ("en", "What is 4 × 5?", "5, 10, 15, 20, it's 20", "Yes, that is right: 4 times 5 is 20."),
    ],
)
async def test_near_the_end_a_right_answer_is_told_so_before_whether_to_stop(
    language, asked, said, right
):
    tutor, _ = talking(language, checker=ScriptedChecker())
    session = Session()
    await after(tutor, REPLIES["five_minutes_left"][language], asked)
    await spoken(tutor, session, said)

    assert await end_session(tutor, session) == ToolResult(STOP_ASKED, reply_required=False)
    assert [line for line, *_ in session.said] == [right, REPLIES["stop_for_today"][language]]


# Code does not know that it is right, or knows that it is not: the model is to say so.
@pytest.mark.parametrize(
    "said",
    ["5, 10, 15, 20, 25, son 25", "20 o 25", "son 3 pedazos", "¿está bien o está mal?"],
)
async def test_near_the_end_any_other_answer_goes_back_to_the_model_first(said):
    tutor, marked = talking(checker=ScriptedChecker())
    session = Session()
    await after(tutor, REPLIES["five_minutes_left"]["es"], "¿Cuánto es 4 × 5?")
    await spoken(tutor, session, said)

    assert await end_session(tutor, session) == NOT_ENDED and session.said == []
    assert await end_session(tutor, session) == ToolResult(STOP_ASKED, reply_required=False)
    # Never told right.
    assert [line for line, *_ in session.said] == [REPLIES["stop_for_today"]["es"]]
    assert marked == []


# --- a reply said short ---------------------------------------------------------------


def test_beside_a_question_of_the_engine_only_a_question_is_a_request():
    long = (
        "Los dos números de abajo son iguales en estas fracciones. Por eso se comparan los de "
        "arriba y nada más que esos. El que tiene más partes es el mayor de los dos. Prueba "
        "ahora con 4/5."
    )
    assert short(long).endswith("Prueba ahora con 4/5.")
    assert "Prueba" not in short(long, requests=False)
