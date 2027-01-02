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
from aule_agent.next_step import LINES, chooses
from aule_agent.replies import REPLIES
from aule_agent.review import SOLVED, Question, Review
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
OFFER = "¿Dejamos esta por ahora y vamos con la pregunta 5?"
OR_ELSE = "¿Dejamos esta por ahora y vamos con otra cosa?"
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
        assert await hears(tutor, said, TRIES) == TRIES
    assert await hears(tutor, turns[4]) == IN_PARTS
    assert await hears(tutor, turns[5]) == OFFER
    assert page.drawn == [] and tutor._review.at == 0
    assert await hears(tutor, turns[6]) == f"{LEAVES} {NEXT_ONE}"
    assert page.drawn == [CAKE.show] and marked == []


async def test_a_question_with_nothing_written_has_a_way_out_too():
    tutor, page, _ = over(GREATER, CAKE)
    for _ in range(4):
        assert await hears(tutor, SAME, TRIES) == TRIES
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
        assert await hears(tutor, SAME, TRIES) == TRIES
    assert await hears(tutor, SAME) == HINT
    assert await hears(tutor, SAME) == IN_PARTS


# It answers the exam's question all the same when the tutor asked how many.
async def test_the_same_answer_to_a_step_counts():
    step = "¿Qué número va abajo en tres cuartos?"
    tutor, _, _ = over(GREATER, CAKE)
    for _ in range(4):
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
    for said in (TRIES, TRIES, TRIES, step):
        assert await hears(tutor, SAME, said) == said
    if checked:
        checker.exercise = OpenExercise(8, "2 × 2")
    assert (await hears(tutor, "4", told)).startswith(told)
    checker.exercise = None
    for _ in range(4):
        assert await hears(tutor, SAME, TRIES) == TRIES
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


# After the offer: a no is taken, and another answer of theirs is no more of the same.
# To ask for a hint is to say that they do not know.
@pytest.mark.parametrize(
    ("said", "turns"),
    [
        ("No, quiero seguir con esta.", 4),
        ("Quiero seguir con esta.", 4),
        ("No.", 4),
        ("No, dame una pista.", 3),
    ],
)
async def test_who_says_no_to_the_offer_stays_as_long_as_before(said, turns):
    tutor, page, _ = over(GREATER, CAKE)
    for _ in range(4):
        await hears(tutor, SAME, TRIES)
    assert [await hears(tutor, SAME) for _ in range(2)] == [IN_PARTS, OFFER]
    assert await hears(tutor, said, TRIES) == TRIES
    for _ in range(turns):
        assert await hears(tutor, SAME, TRIES) == TRIES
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
    assert await hears(tutor, SAME, TRIES) == TRIES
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
]
LEAVES_NOTHING = [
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
    assert await hears(tutor, said) == NEXT_ONE
    assert page.drawn == [CAKE.show] and marked == []

    # After the offer it is the same.
    tutor, page, _ = over(GREATER, CAKE)
    for _ in range(4):
        await hears(tutor, SAME, TRIES)
    assert [await hears(tutor, SAME) for _ in range(2)] == [IN_PARTS, OFFER]
    assert await hears(tutor, said) == NEXT_ONE
    assert page.drawn == [CAKE.show]

    # And with no other left they say what they want to do.
    tutor, page, _ = over(GREATER)
    assert await hears(tutor, said) == WHAT_NOW["es"]
    assert page.drawn == []


@pytest.mark.parametrize("said", LEAVES_NOTHING)
async def test_what_only_sounds_like_it_leaves_nothing(said):
    tutor, page, _ = over(GREATER, CAKE)
    await spoken(tutor, Session(), said)
    assert tutor._turn.exam_reply == "" and tutor._review.at == 0
    assert page.drawn == []


@pytest.mark.parametrize(
    "said", ["Ya no quiero esta pregunta, es 3/4.", "3/4. ¿Podemos dejar esta?"]
)
def test_a_turn_with_the_right_answer_leaves_nothing(said):
    now = Review((GREATER, CAKE)).heard(said, GREATER.text, "es")
    assert now.at == 0 and not now.unwanted


def test_not_to_go_on_with_one_question_is_not_to_stop():
    assert not speaks_of_stopping("No quiero seguir con esta pregunta.")
    assert speaks_of_stopping("No quiero seguir con fracciones.")


# Asked whether to go to the next one, that one is not left behind too.
def test_who_agrees_to_go_on_by_leaving_it_goes_to_the_next_one_alone():
    now = Review((GREATER, CAKE, BOXES)).heard("No sé.", GREATER.text, "es")
    now = now.heard("Sí, dejemos esta.", "¿Vamos con la pregunta 5?", "es")
    assert now.at == 1 and now.put


async def test_the_tutor_goes_back_to_it_only_if_they_ask():
    back = f"Volvamos a la pregunta 4. {GREATER.text}"
    tutor, page, _ = over(GREATER, CAKE)
    assert await hears(tutor, "¿Podemos dejar esta?") == NEXT_ONE

    # The reply that goes back is asked again, and what it is told says why.
    assert await hears(tutor, "No sé.", back, TRIES) == TRIES
    assert "They asked to leave question 4" in tutor._prompt().text
    assert tutor._review.skips_ahead(back, "es")
    # Nor is the right answer of that one taken as what they answer now.
    assert tutor._review.heard("3/4", back, "es").at == 1

    assert await hears(tutor, "¿Podemos volver a la que dejamos?", back) == back
    assert "They asked to leave" not in tutor._prompt().text
    now = tutor._review.heard("3/4", back, "es")
    assert (now.at, now.news) == (0, "reached")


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
        await hears(tutor, SAME, TRIES)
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
    for said in ("6", "8", "10"):
        checker.exercise = OpenExercise(8, f"{said} × 1")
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
