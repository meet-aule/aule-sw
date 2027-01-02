"""An answer to what the tutor asked, in the words of any course, is not followed by whether
to stop when the model ends the session by itself. Every case is invented."""

import pytest
from livekit.agents import ToolResult
from test_a_reply_goes_on import OFFER, after, talking
from test_backing import Model
from test_checks import spoken
from test_end_session import LEAVING, closing_tutor, end_session
from test_review import BOXES, replying, reviewing
from test_tutor import ALLOW, ScriptedChecker, Session
from test_written import no_wait  # noqa: F401

from aule_agent.next_step import LINES, answer_to_another, answers_it, wants_more
from aule_agent.replies import REPLIES
from aule_agent.review import SOLVED
from aule_agent.tutor import (
    NOT_ENDED,
    SAY_IT_TO_THEM,
    SESSION_CLOSING,
    SESSION_GOES_ON,
    STOP_ASKED,
    THEY_ANSWERED,
    OpenExercise,
)

RED = "¿Cómo se dice «rojo» en inglés?"
ANSWERS = [
    # English, and Spanish as another language.
    ("es", RED, "red"),
    ("es", "¡Muy bien! Ahora lee esta oración en voz alta: «The cat is black.»", "ok"),
    ("es", "Ahora lee esta oración en voz alta: «The cat is black.»", "the cat is black"),
    ("es", "Muy bien. Ahora repite: blue.", "ok"),
    ("en", "Now read: el sol sale.", "ok"),
    ("en", "How do you say «cat» in Spanish?", "gato"),
    ("en", "Repeat after me: «perro».", "perro"),
    # Reading and writing.
    ("es", "¿Por qué se fue el zorro?", "porque tenía miedo"),
    ("es", "Escribe una oración con la palabra «sol».", "El sol sale temprano."),
    ("en", "What is the main idea of the story?", "friends help each other"),
    # Science.
    ("es", "¿La ballena es un pez?", "no"),
    ("en", "What does a plant need to grow?", "water and sunlight"),
    # And mathematics, with a number.
    ("es", "¿Cuántos lados tiene un cuadrado?", "tiene 4"),
    ("en", "How many sides does a square have?", "it has 4"),
]


# Regression: #1039. «Red» was answered with «¿Quieres que paremos por hoy?»: only an
# answer with a number, or one that code had found right, was held to be one.
@pytest.mark.parametrize(("language", "asked", "said"), ANSWERS)
async def test_they_are_told_how_it_went_and_not_asked_whether_to_stop(language, asked, said):
    tutor, closed = closing_tutor(language, ALLOW)
    session = Session()
    await after(tutor, asked)
    await spoken(tutor, session, said)

    assert await end_session(tutor, session) == THEY_ANSWERED and session.said == []
    # It insists: a line that fits any course, which does not say that it is right.
    assert await end_session(tutor, session) == ToolResult(SESSION_GOES_ON, reply_required=False)
    assert [line for line, *_ in session.said] == [LINES[language]["unsure"][0]]
    assert closed == []


# «Mejor sigamos con tu tarea. ¿En qué te ayudo?» was all that followed.
@pytest.mark.parametrize("earlier", ["", "dame otro"])
@pytest.mark.parametrize(("language", "asked", "said"), ANSWERS[1:7])
async def test_with_an_empty_reply_after_it_the_line_goes_on(language, asked, said, earlier):
    tutor, _ = talking(language)
    if earlier:
        # Asked for more, they are not to be offered to stop from then on.
        await spoken(tutor, Session(), earlier)
    await after(tutor, asked)
    await spoken(tutor, Session(), said)
    assert await end_session(tutor, Session()) == THEY_ANSWERED

    assert await replying(tutor, Model(""), said) == LINES[language]["unsure"][0]


NOTES = {
    "es": "La comprobación dice que es correcto.",
    "en": "The check says that it is right.",
}


# A reply that is all a note of its own (``unsaid``) leaves nothing either.
@pytest.mark.parametrize(("language", "asked", "said"), ANSWERS[1:7])
async def test_with_only_a_note_of_its_own_after_it_the_line_goes_on(language, asked, said):
    tutor, _ = talking(language)
    await after(tutor, asked)
    await spoken(tutor, Session(), said)
    assert await end_session(tutor, Session()) == THEY_ANSWERED
    model = Model(*[NOTES[language]] * 2)

    assert await replying(tutor, model, said) == LINES[language]["unsure"][0]
    assert [SAY_IT_TO_THEM in request.notes for request, _ in model.asked] == [False, True]


async def test_an_answer_that_code_found_right_is_told_so_once_in_that_line():
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    checker.exercise = OpenExercise(3, "48 + 13")
    tutor, _ = talking(checker=checker)
    await after(tutor, "¿Cuánto es 48 más 13?")
    await spoken(tutor, Session(), "61")
    assert await end_session(tutor, Session()) == THEY_ANSWERED

    heard = await replying(tutor, Model(*[NOTES["es"]] * 2), "61")

    assert heard == f"{SOLVED['es']} {LINES['es']['over'][0]}"


async def test_a_reply_that_only_offers_to_stop_gives_way_to_the_line():
    tutor, _ = talking()
    await spoken(tutor, Session(), "dame otro")
    await after(tutor, RED)
    await spoken(tutor, Session(), "red")

    heard = await replying(tutor, Model("¿Quieres que paremos por hoy?"), "red")

    assert heard == LINES["es"]["unsure"][0]


@pytest.mark.parametrize(
    ("language", "lines", "said", "ends"),
    [
        ("es", [RED], "estoy cansada", STOP_ASKED),
        ("es", [RED], "ya no quiero más", STOP_ASKED),
        ("es", [RED], LEAVING["es"], SESSION_CLOSING),
        ("en", ["What is «rojo» in English?"], "I'm tired", STOP_ASKED),
        ("es", [RED], "me aburro", STOP_ASKED),
        ("en", ["What is «rojo» in English?"], "I'm bored", STOP_ASKED),
        # They will not do it.
        ("es", ["Lee esta oración en voz alta."], "no quiero", STOP_ASKED),
        ("es", ["Repite: good morning."], "no quiero repetir eso", STOP_ASKED),
        ("en", ["Now read it aloud."], "I don't want to", STOP_ASKED),
        # A no to going on, and what is said to an offer to stop.
        ("es", ["¿Quieres seguir?"], "no", STOP_ASKED),
        ("es", ["¡Muy bien! ¿Quieres seguir con más ejercicios?"], "no quiero", STOP_ASKED),
        ("en", ["Do you want to keep going?"], "no thanks", STOP_ASKED),
        ("es", [LINES["es"]["over"][0]], "no", STOP_ASKED),
        ("es", ["¿Tienes alguna duda?"], "no, gracias", STOP_ASKED),
        ("en", ["Any other questions?"], "nope", STOP_ASKED),
        ("es", [OFFER["es"]], "mmm", STOP_ASKED),
        ("es", [REPLIES["stop_for_today"]["es"]], "mmm", STOP_ASKED),
        # Nothing was asked; and the end of the time is near.
        ("es", ["Muy bien."], "ok", STOP_ASKED),
        ("es", [REPLIES["five_minutes_left"]["es"], RED], "red", STOP_ASKED),
    ],
)
async def test_where_it_is_in_place_they_are_asked_as_before(language, lines, said, ends):
    tutor, _ = closing_tutor(language, ALLOW)
    session = Session()
    await after(tutor, *lines)
    await spoken(tutor, session, said)

    assert await end_session(tutor, session) == ToolResult(ends, reply_required=False)


# Having asked for more before, they were not asked whether to stop from then on.
@pytest.mark.parametrize(
    ("language", "line", "said", "ends"),
    [
        ("es", "¿Quieres seguir?", "no", STOP_ASKED),
        ("es", "¡Muy bien! ¿Quieres que sigamos?", "no quiero", STOP_ASKED),
        ("es", "¿Algo más?", "nada, gracias", STOP_ASKED),
        ("en", "Do you want to keep going?", "no", STOP_ASKED),
        ("en", "Well done! Shall we go on?", "I don't want to", STOP_ASKED),
        # Nor a doubt nor a break: they may well go on. And a no with what they want instead.
        ("es", "¿Tienes alguna duda?", "no", None),
        ("es", "¿Quieres hacer una pausa?", "no", None),
        ("en", "Would you like a break?", "no thanks", None),
        ("es", "¿Quieres seguir con las sumas?", "no, otro", None),
    ],
)
async def test_a_no_to_going_on_counts_over_what_they_asked_for_before(language, line, said, ends):
    tutor, _ = closing_tutor(language, *[ALLOW] * 2)
    session = Session()
    await spoken(tutor, Session(), {"es": "dame otro", "en": "another one"}[language])
    await after(tutor, line)
    await spoken(tutor, session, said)

    ended = await end_session(tutor, session)
    assert ended == (ToolResult(ends, reply_required=False) if ends else NOT_ENDED)


# A no and then what they want instead: they want to go on, with that.
INSTEAD = [
    "no, dame de cajas y bolsas",
    "No dame de cajas y bolsas",
    "no, ahora divisiones porfa",
    "no, de multiplicar",
    "no, otra cosa",
    "no, mejor fracciones",
    "no, quiero inglés",
    "mejor no, hagamos adivinanzas",
    "no, let's do animals",
    "no, give me fractions",
    "nope, something else",
    "no thanks, can we do shapes?",
    "no, now English",
]
NO_MORE = [
    "no",
    "no gracias",
    "mejor no",
    "ya no",
    "no quiero",
    "no, ya me cansé",
    "no, estoy cansado",
    "no, mañana",
    "no, otro día",
    "no, después",
    "no, dame un descanso",
    "no, quiero parar",
    "no, quiero jugar",
    "no, las sumas me aburren",
    "no thanks",
    "no, I'm tired",
    "no, tomorrow",
    "no, later",
    "no, give me a break",
    "no, I want to stop",
    "no, let's play",
]


@pytest.mark.parametrize(
    "line",
    [
        "¿Quieres seguir?",
        "¿Quieres seguir con otra?",
        "¿Vamos con otro?",
        "Do you want to keep going?",
        "Shall we do another?",
    ],
)
def test_a_no_with_what_they_want_instead_is_what_they_want(line):
    assert [said for said in INSTEAD if answer_to_another(said, line) != "yes"] == []
    assert [said for said in NO_MORE if answer_to_another(said, line) != "no"] == []
    assert [said for said in NO_MORE if wants_more(said)] == []


# Nor is it a wish for other work when it answers the work.
@pytest.mark.parametrize(
    ("line", "said"),
    [
        ("¿Aquí se suma?", "no, de restar"),
        ("¿Es un ángulo recto?", "no, ángulos agudos"),
        ("Is this an addition?", "no, multiplication"),
    ],
)
def test_the_name_of_some_work_may_be_the_answer(line, said):
    assert answers_it(said, line) and answer_to_another(said, line) == "" and not wants_more(said)


@pytest.mark.parametrize("earlier", [False, True])
@pytest.mark.parametrize(
    ("language", "line", "said"),
    [
        ("es", "¿Quieres seguir?", "no, dame de cajas y bolsas"),
        ("es", "¿Quieres seguir con otra?", "no, de multiplicar"),
        ("en", "Do you want to keep going?", "no, let's do animals"),
    ],
)
async def test_who_asks_for_something_else_goes_on(language, line, said, earlier):
    tutor, _ = closing_tutor(language, *[ALLOW] * 2)
    session = Session()
    if earlier:
        await spoken(tutor, Session(), {"es": "dame otro", "en": "another one"}[language])
    await after(tutor, line)
    await spoken(tutor, session, said)

    assert await end_session(tutor, session) == NOT_ENDED and session.said == []


async def test_the_end_of_the_exam_is_asked_about_as_before():
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor, _, _ = reviewing(BOXES, checker=checker)
    tutor.on_goodbye = lambda: None
    await spoken(tutor, Session(), "24")
    checker.exercise = OpenExercise(8, "5 × 7")
    await spoken(tutor, Session(), "35")
    await after(tutor, "¿Qué fue lo más difícil?")
    await spoken(tutor, Session(), "la torta")

    assert await end_session(tutor, Session()) == ToolResult(STOP_ASKED, reply_required=False)


@pytest.mark.parametrize(
    ("line", "said", "answers"),
    [
        ("¿Cómo se dice «thank you» en español?", "gracias", True),
        ("¿Cuál es la idea principal?", "no sé", True),
        ("¿Quieres una pista?", "no", True),
        ("Do you want another example?", "no", True),
        ("¿Hay otra palabra que rime con «gato»?", "no", True),
        ("¿Cómo se sentía el zorro?", "aburrido", True),
        ("¿Quieres seguir?", "sí", True),
        ("Traduce «blue».", "azul", True),
        ("Spell «house» for me.", "h o u s e", True),
        ("¿Tienes alguna otra duda?", "gracias, sí", True),
        ("¿Tienes alguna otra duda?", "gracias, no", False),
        ("¿Algo más?", "nada", False),
        ("Nos vemos mañana, ¿ok?", "ok", False),
        (RED, "...", False),
        ("", "red", False),
    ],
)
def test_what_answers_the_tutor(line, said, answers):
    assert answers_it(said, line) is answers


@pytest.mark.parametrize(
    "line",
    [
        "¿Quieres seguir?",
        "¿Quieres seguir con más ejercicios?",
        "¿Quieres otra?",
        "¿Quieres que sigamos?",
        "¿Seguimos?",
        "¿Vamos con otra?",
        "¿Hacemos otra?",
        "Do you want to keep going?",
        "Do you want another one?",
        "Want to try one more?",
        "Shall we do another?",
        "Ready for the next one?",
    ],
)
def test_a_no_to_going_on_is_no_answer_to_the_work(line):
    for no in ("no", "nop", "ya no", "no quiero", "mejor no", "no thanks", "I don't want to"):
        assert not answers_it(no, line), no
        assert answer_to_another(no, line) == "no", no


@pytest.mark.parametrize(
    "line",
    [
        "Lee esta oración.",
        "¿Puedes leer esta oración?",
        "Escribe una oración con la palabra «sol».",
        "¿Cuántos lados tiene un cuadrado?",
        "Repeat after me: «perro».",
        "Can you read it aloud?",
    ],
)
def test_who_will_not_do_it_has_not_answered(line):
    for no in (
        "no quiero",
        "No, no quiero.",
        "ay, no quiero leer",
        "no quiero leer esa oración tan larga",
        "no lo quiero hacer",
        "no tengo ganas",
        "I don't want to",
        "I don’t want to read it",
        "I don't feel like it",
    ):
        assert not answers_it(no, line), no
    for lost in ("no sé", "no entiendo", "no quiero porque no entiendo", "I don't know"):
        assert answers_it(lost, line), lost


@pytest.mark.parametrize(
    ("line", "said"),
    [
        ("¿Quieres una pista?", "no quiero"),
        ("Do you want another hint?", "I don't want it"),
        ("¿Qué dijo el oso?", "no quiero ir a dormir"),
        ("What did the bear say?", "I don't want to go to bed"),
        ("¿Por qué lloraba?", "no quería leer"),
    ],
)
def test_nor_is_every_no_a_refusal(line, said):
    assert answers_it(said, line)


@pytest.mark.parametrize(
    "line",
    [
        "Repite: good morning.",
        "Lee: the sun is hot.",
        "Ahora repite: blue.",
        "Escribe: I am ten years old.",
        "Repeat: the sky is blue.",
        "Now say: perro.",
    ],
)
def test_what_follows_a_colon_is_asked_of_them(line):
    assert answers_it("ok", line)
    # Not when the tutor only tells them so.
    assert not answers_it("ok", "Mira: 5 por 3 son 15.")
