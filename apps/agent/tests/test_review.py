"""A session over the student's exam, followed in code (``review``): what
gives the right answer of a question, what moves the session on, and the one
line the model reads of it. Every question, answer and sentence is invented.
"""

import asyncio
from unittest.mock import AsyncMock

import pytest
from livekit.agents import ToolResult
from test_board import Screen
from test_checks import calls_in, spoken
from test_end_session import end_session
from test_tutor import (
    ALLOW,
    HAZARD,
    ScriptedChecker,
    ScriptedGates,
    Session,
    enter,
    model_reads,
    request_for_a_reply,
    tool,
)

from aule_agent.review import GREETED, OVER, Question, Review, asks_to_go_on, questions_from, says
from aule_agent.script import Reviewed
from aule_agent.tutor import STOP_ASKED, OpenExercise, Tutor


def written(*lines):
    return {"kind": "exercise", "lines": list(lines)}


BOXES = Question(
    3,
    "Hay 4 cajas con 6 lápices cada una. ¿Cuántos lápices hay?",
    "24",
    ("10", "24", "46"),
    written("Hay 4 cajas con 6 lápices cada una.", "¿Cuántos lápices hay?"),
)
CAKE = Question(
    5,
    "Una torta tiene 4 tajadas y se comen 2. ¿Qué parte se comió?",
    "2/4",
    ("2/4", "4/2"),
    written("Una torta tiene 4 tajadas y se comen 2.", "¿Qué parte se comió?"),
)
SHAPE = Question(
    9, "¿Qué figura tiene tres lados?", "El triángulo", ("El triángulo", "El cuadrado")
)
PRICE = Question(11, "¿Cuánto cuesta el cuaderno?", "S/ 12,50", ("S/ 12,50", "S/ 12,05"))
HALF = Question(12, "Which one is bigger, 1/2 or 1/3?", "1/2", ("1/2", "1/3"))
SHARED = Question(13, "Sam shares 24 stickers among 4 friends. How many does each get?", "6")

AT_HAND = (
    "The one at hand is exam question {}: what they say of another problem does not settle it, "
    "so come back to it. Once its right answer has been said, do not ask it again."
)
REACHED = (
    "They have just said the right answer of exam question {}: say it is right. Do not ask it "
    "again, in other words or written another way: give one more like it, with other numbers."
)
SAID = (
    "The right answer of exam question {} has been said: do not ask it again. Give just one more "
    "like it, and once that is solved, {}."
)
NEXT = (
    "Go to exam question {} now: {}. Ask about it, never go back to the ones before it, nor ask "
    "them which one they mean."
)


# --- what gives the right answer ---------------------------------------------------


@pytest.mark.parametrize(
    ("question", "language", "words"),
    [
        (BOXES, "es", "24"),
        (BOXES, "es", "Son veinticuatro lápices."),
        (BOXES, "es", "Seis por cuatro es veinticuatro."),
        (BOXES, "es", "Me salió 24, porque son 4 cajas de 6."),
        (BOXES, "es", "Ya te dije, 24."),
        (BOXES, "es", "24, ¿no?"),
        (BOXES, "es", "No, son 24."),
        (CAKE, "es", "Dos cuartos."),
        (CAKE, "es", "2/4 de la torta"),
        (SHAPE, "es", "Creo que el triángulo."),
        (PRICE, "es", "Doce soles con cincuenta."),
        (PRICE, "es", "12.50"),
        (HALF, "en", "I think it's one half."),
        (HALF, "en", "One half, because the pieces are bigger."),
        (SHARED, "en", "Each friend gets six."),
        (SHARED, "en", "24 shared among 4 is 6."),
    ],
)
def test_the_right_answer_is_read_in_digits_in_words_and_by_its_text(question, language, words):
    assert says(words, question, language)


@pytest.mark.parametrize(
    ("question", "language", "words"),
    [
        (BOXES, "es", "No es 24."),
        (BOXES, "es", "24 o 46"),
        (BOXES, "es", "46"),
        (BOXES, "es", "Mi hermano tiene 24."),
        (BOXES, "es", "¿Por qué es 24?"),
        (BOXES, "es", "Hay 4 cajas con 6."),
        # The same amount in another form is for the tutor to judge.
        (CAKE, "es", "un medio"),
        (CAKE, "es", "cuatro medios"),
        (SHAPE, "es", "El cuadrado."),
        (SHAPE, "es", "El triángulo no."),
        (PRICE, "es", "Doce soles con cinco."),
        (HALF, "en", "One third."),
        (HALF, "en", "It is not one half."),
        (SHARED, "en", "I have six stickers at home."),
        (SHARED, "en", ""),
    ],
)
def test_what_is_not_plainly_the_right_answer_is_left_to_the_tutor(question, language, words):
    assert not says(words, question, language)
    # And nothing is told of it: never that it was wrong.
    now = Review((question,)).heard(words, "", language)
    assert now.line == AT_HAND.format(question.number)


# --- what moves the session on -----------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        "ya me preguntaste eso",
        "eso ya me lo preguntaste",
        "ya te dije",
        "otra vez lo mismo",
        "es la misma pregunta",
        "otra pregunta por favor",
        "quiero ver las otras que falle",
        "cuales fueron las que falle",
        "y las otras",
        "muestrame las demas preguntas",
        "pasemos a la siguiente",
        "you already asked me that",
        "i already told you",
        "next question please",
        "can we see the other ones i missed",
    ],
)
def test_asking_for_another_or_saying_it_was_asked_goes_on(said):
    assert asks_to_go_on(said)


@pytest.mark.parametrize(
    "said",
    [
        "otra vez me equivoque",
        "tengo otra pregunta",
        "no quiero otra pregunta",
        "quiero otra pista",
        "me repites la pregunta",
        "ya te dije que no se",
        "ya lo hice en el examen",
        "ya lo vimos en el cole",
        "le sume tres a la otra",
        "2 4 es lo mismo que 1 2",
        "i have another question",
        "i already told you i don t know",
        "we already did it at school",
    ],
)
def test_words_that_ask_for_no_other_question_do_not(said):
    assert not asks_to_go_on(said)


def test_a_session_goes_question_by_question_and_each_turn_reads_one_line():
    review = Review((BOXES, CAKE))
    assert review.line == AT_HAND.format(3)
    review = review.heard("Son veinticuatro.", "", "es")
    assert review.line == REACHED.format(3)
    # The next turn, whatever it says, finds it settled.
    review = review.heard("Ya.", "¿Y si hay 5 cajas con 7?", "es")
    assert review.line == SAID.format(3, "go to question 5, if you have not yet")
    review = review.solved("5 × 7", whole=True)
    assert review.line == NEXT.format(5, "put it on the board")
    review = review.heard("mmm", "¿Cómo la pensaste?", "es")
    assert review.line == AT_HAND.format(5)
    review = review.heard("dos cuartos", "", "es").heard("ya", "", "es")
    assert review.line == SAID.format(
        5, "say in one short line what they can do now and call end_session"
    )
    review = review.solved("1/4 + 2/4", whole=True)
    assert review.done and review.line == OVER


def test_a_step_solved_is_not_the_one_more_like_it():
    reached = Review((BOXES, CAKE), reached=True)
    assert reached.solved("5 + 2", whole=False) == reached
    # Nor does an exercise solved before the answer was reached settle anything,
    # but the question's own computation does.
    open_yet = Review((BOXES, CAKE))
    assert open_yet.solved("6 + 6", whole=True) == open_yet
    assert open_yet.solved("4 × 6", whole=True).line == REACHED.format(3)
    # Another problem that comes to the same number is still another problem.
    assert open_yet.solved("12 + 12", whole=False) == open_yet


def test_what_the_tutor_did_by_itself_is_taken_up():
    review = Review((BOXES, CAKE))
    # It told them they were right, in a turn that code did not read.
    told = review.heard("ya", "¡Exacto! Son 24 lápices. ¿Y con 5 cajas de 7?", "es")
    assert told.reached and told.at == 0
    # It never takes a step for the answer, nor its own correction.
    for since in ("¡Muy bien! ¿Cuánto es 24 menos 4?", "Casi. No son 24."):
        assert not review.heard("ya", since, "es").reached
    # It went on to the next one, by its number, its words or its drawing.
    for since, drawn in (
        ("Vamos a la pregunta cinco.", None),
        ("Mira: una torta tiene 4 tajadas y se comen 2. ¿Qué parte se comió?", None),
        ("Mira esta.", CAKE.show),
    ):
        assert review.heard("ya", since, "es", drawn=drawn).at == 1


def test_an_answer_to_a_fixed_line_is_no_answer_to_the_question():
    assert not Review((BOXES,)).heard("24", "", "es", to_a_line=True).reached


@pytest.mark.parametrize("language", ["es", "en"])
def test_no_line_ever_has_the_key(language):
    for question in (BOXES, CAKE, SHAPE, PRICE):
        first = Review((question, HALF))
        states = [first, first.heard("hola", "", language), Review((question,), reached=True)]
        states += [Review((HALF, question), at=0).heard("next question", "", language)]
        for review in states:
            assert question.right not in review.line


def test_questions_that_cannot_be_read_are_none_at_all():
    fine = {"question": 3, "text": "¿Cuánto es 2 por 3?", "options": [], "right": "6"}
    assert questions_from([{**fine, "show": written("2 × 3")}]) == (
        Question(3, "¿Cuánto es 2 por 3?", "6", (), written("2 × 3")),
    )
    assert questions_from([{**fine, "show": {"kind": "nothing"}}])[0].show is None
    for odd in (None, "x", [fine, "x"], [{**fine, "right": " "}], [{**fine, "question": True}]):
        assert questions_from(odd) == ()


# --- in the tutor ------------------------------------------------------------------


def reviewing(*questions, checker=None, gates=None, session=None, **options):
    """A tutor going over these questions, as a platform that sends them opens
    it, with what it drew and what it marked on the screen."""
    drawn, marked = [], []

    async def show(visual):
        drawn.append(visual)

    async def right(message):
        marked.append(message)

    first = questions[0] if questions else BOXES
    tutor = Tutor(
        language="es",
        gates=gates or ScriptedGates(*[ALLOW] * 20),
        checker=checker,
        show=show,
        right=right,
        reviewed=Reviewed(show=first.show, questions=questions),
        **options,
    )
    return tutor, drawn, marked


async def reads(tutor):
    return model_reads(await request_for_a_reply(tutor, Session()))


# Regression: #885, a. The right answer was said and the tutor asked for it
# again in other words, since only the model knew that it had been said.
async def test_a_right_answer_is_marked_and_told_and_not_asked_again():
    tutor, drawn, marked = reviewing(BOXES, CAKE)

    turn_ctx, _ = await spoken(tutor, Session(), "Son veinticuatro lápices.")

    call, output = calls_in(turn_ctx)
    assert (call.name, output.output) == (
        "check_answer",
        "Right: that is the answer of the exam question.",
    )
    assert len(marked) == 1
    assert REACHED.format(3) in await reads(tutor)
    assert drawn == []

    # Later turns read that it was said.
    await spoken(tutor, Session(), "ya")
    assert SAID.format(3, "go to question 5, if you have not yet") in await reads(tutor)


# Regression: #885, a. The sheet's own answer was asked for in its simplest form.
async def test_the_sheets_own_form_is_right_whatever_the_checker_asks_of_it():
    checker = ScriptedChecker(
        judged="Right amount. Ask them to write it as the simplest form.",
        exercise=OpenExercise(7, "1/4 + 1/4"),
    )
    tutor, _, marked = reviewing(CAKE, checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "dos cuartos")

    # The checker counts it, and the model reads what the exam says.
    assert checker.calls == [("answer", "dos cuartos")]
    assert [item.output for item in calls_in(turn_ctx)[1:]] == [
        "Right: that is the answer of the exam question."
    ]
    assert len(marked) == 1


# Regression: #885, a. A step was open, and the final answer was called wrong.
async def test_the_answer_is_not_judged_against_a_step_left_open():
    checker = ScriptedChecker(judged="Not right yet.", exercise=OpenExercise(7, "6 + 6"))
    tutor, _, marked = reviewing(BOXES, CAKE, checker=checker)

    await spoken(tutor, Session(), "24")

    assert checker.calls == [] and len(marked) == 1
    assert REACHED.format(3) in await reads(tutor)
    # Solved afterwards, that step is still no exercise like it.
    checker.judged, checker.closes, checker.right = "Correct. Say so.", True, True
    await spoken(tutor, Session(), "12")
    assert SAID.format(3, "go to question 5, if you have not yet") in await reads(tutor)


# Regression: #885, a. Told that it had asked that already, the tutor said it
# was sorry and asked something else it had asked.
@pytest.mark.parametrize("said", ["Ya me preguntaste eso.", "Quiero ver las otras que fallé."])
async def test_asked_for_another_the_next_question_goes_up_and_none_is_asked_about(said):
    tutor, drawn, _ = reviewing(BOXES, CAKE)

    await spoken(tutor, Session(), said)

    assert drawn == [CAKE.show]
    assert NEXT.format(5, "it is on the board") in await reads(tutor)
    # With none left it says so, and never asks which ones they were.
    await spoken(tutor, Session(), said)
    assert drawn == [CAKE.show]
    assert OVER in await reads(tutor)


async def test_a_question_without_a_drawing_is_the_models_to_put_up():
    tutor, drawn, _ = reviewing(BOXES, SHAPE)

    await spoken(tutor, Session(), "La siguiente, por favor.")

    assert drawn == []
    assert NEXT.format(9, "put it on the board") in await reads(tutor)


async def test_one_more_like_it_solved_takes_the_session_to_the_next_question():
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor, drawn, marked = reviewing(BOXES, CAKE, checker=checker)
    await spoken(tutor, Session(), "24")
    checker.exercise = OpenExercise(8, "5 × 7")

    await spoken(tutor, Session(), "35")

    assert checker.calls == [("answer", "35")]
    assert drawn == [CAKE.show] and len(marked) == 2
    assert NEXT.format(5, "it is on the board") in await reads(tutor)


# Regression: #885, b. After a stray «hola» the tutor went back to an earlier step.
@pytest.mark.parametrize("said", ["Hola.", "¡Hola, Aule!", "Aló, ¿me escuchas?"])
async def test_a_greeting_in_the_middle_asks_again_only_what_was_asked_last(said):
    tutor, drawn, _ = reviewing(BOXES, CAKE)

    await spoken(tutor, Session(), said)

    assert GREETED in await reads(tutor)
    # The question at hand is the same one after it.
    await spoken(tutor, Session(), "no sé")
    assert AT_HAND.format(3) in await reads(tutor)
    assert drawn == []


# Regression: #885, d. Right about another problem, the student was told so
# and the question on the board was dropped.
async def test_a_problem_that_is_not_the_one_on_the_board_does_not_settle_it():
    tutor, drawn, _ = reviewing(BOXES, CAKE)

    await spoken(tutor, Session(), "En el cole hicimos 9 más 3 y me salió 12.")

    assert AT_HAND.format(3) in await reads(tutor)
    assert drawn == []


# Nor is the model told, as it is with a board in any other session, to leave
# the question for whatever schoolwork they bring up.
async def test_with_a_board_a_review_does_not_skip_its_unfinished_question():
    over, _, _ = reviewing(BOXES, CAKE, board_exchange=Screen().exchange)
    other = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 9),
        show=AsyncMock(),
        board_exchange=Screen().exchange,
    )
    for tutor, skips in ((over, False), (other, True)):
        await spoken(tutor, Session(), "no sé")
        assert ("Skip unfinished questions" in await reads(tutor)) is skips


async def test_a_turn_the_gates_stop_changes_nothing():
    gates = ScriptedGates(HAZARD, *[ALLOW] * 9)
    tutor, drawn, marked = reviewing(BOXES, CAKE, gates=gates)

    assert (await spoken(tutor, Session(), "Son 24, pasemos a la siguiente."))[0] is None
    await spoken(tutor, Session(), "no sé")

    assert AT_HAND.format(3) in await reads(tutor)
    assert drawn == [] and marked == []


# Whatever they answer, and though code did not see the last question finished:
# the line would send the tutor back to it, or to ask again.
@pytest.mark.parametrize(("said", "line"), [("Otra pregunta.", OVER), ("24", REACHED.format(3))])
async def test_once_they_are_asked_whether_to_stop_the_exam_is_behind(said, line):
    tutor, _, _ = reviewing(BOXES)
    tutor.on_goodbye = lambda: None
    await spoken(tutor, Session(), said)
    assert line in await reads(tutor)

    assert await end_session(tutor, Session()) == ToolResult(STOP_ASKED, reply_required=False)
    await spoken(tutor, Session(), "Quiero practicar divisiones.")

    told = await reads(tutor)
    assert OVER not in told and "exam question" not in told


async def test_asked_to_stop_halfway_the_questions_left_are_still_to_do():
    tutor, _, _ = reviewing(BOXES, CAKE)
    tutor.on_goodbye = lambda: None
    await spoken(tutor, Session(), "Estoy cansado de esto.")

    assert await end_session(tutor, Session()) == ToolResult(STOP_ASKED, reply_required=False)
    await spoken(tutor, Session(), "No, sigamos con el examen.")

    assert AT_HAND.format(3) in await reads(tutor)


# In a session over their exam the student is always told whether they are
# right: no exercise in it is a question to find their level.
@pytest.mark.parametrize("sends_its_questions", [True, False])
async def test_no_exercise_of_a_review_is_a_question_to_find_the_level(sends_its_questions):
    checker = ScriptedChecker(posed="Ask it and wait.")
    # A platform from before is told that each exercise is the student's own,
    # which it never makes one; the one that sends the questions knows it.
    tutor, _, _ = reviewing(*([BOXES] if sends_its_questions else []), checker=checker)

    await tool(tutor, "pose_exercise")({"expression": "5 × 7"})

    assert checker.brought == [not sends_its_questions]


# With an older platform, and in any other session, nothing is told of it.
async def test_without_the_questions_the_model_reads_no_line():
    tutor, _, _ = reviewing()
    await spoken(tutor, Session(), "Ya me preguntaste eso.")
    assert "exam question" not in await reads(tutor)


# Regression: #885, e. One that could not be drawn opened asking about their day.
@pytest.mark.parametrize(
    ("language", "reads_it", "opens"),
    [
        (
            "es",
            BOXES.text,
            f"Vamos a ver una pregunta de tu examen. {BOXES.text} ¿Cómo la pensaste?",
        ),
        ("es", "", "Vamos a ver unas preguntas de tu examen. ¿Empezamos?"),
        ("en", HALF.text, f"Let's look at a question of your test. {HALF.text} How did you work"),
        ("en", "", "Let's look at some questions of your test. Shall we start?"),
    ],
)
async def test_a_review_without_a_drawing_still_opens_on_the_exam(language, reads_it, opens):
    drawn = []

    async def show(visual):
        drawn.append(visual)

    tutor = Tutor(
        language=language,
        gates=ScriptedGates(ALLOW),
        show=show,
        session_number=2,
        reviewed=Reviewed(show=None, reads=reads_it),
    )
    session = Session()

    await asyncio.wait_for(enter(tutor, session), timeout=5)

    [(said, *_)] = session.said
    assert opens in said and drawn == []
    assert "tu día" not in said and "your day" not in said
