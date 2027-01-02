"""A session over the student's exam is one to its end, and what they answer in it is
not always the exam's (``Tutor._is_of_the_exam``): once its questions are behind, or
between two of them, the tutor asks things of its own. Code judged none of those, and
the model did alone. Every question, chart and turn here is invented."""

from dataclasses import replace

import pytest
from test_a_right_sum_of_other_numbers import OTHERS, RIGHT_NOW
from test_a_total_from_monday_to_friday import TEAMS
from test_backing import Model, conversation, step, words
from test_board_answers import (
    LINE,
    AnswerScreen,
    answer_of,
    no_watch_for_a_missing_reply,  # noqa: F401
    press_done,
)
from test_checks import asked, calls_in, spoken
from test_end_session import end_session
from test_review import BOXES, CAKE, SHARED, replying, reviewing
from test_told_right import AND_SAYS_IT, EXERCISE, TO_A_BOOK, notes_of
from test_tutor import ScriptedChecker, Session, tool
from test_written import CRATES, no_wait  # noqa: F401

from aule_agent import claims
from aule_agent.review import SOLVED, Review
from aule_agent.tutor import SHOWN, AskAgain, OpenExercise

ALL_WEEK = {
    "es": ("¿Cuántas latas juntó el Equipo A de lunes a viernes?", "Son treinta y dos en total."),
    "en": ("How many cans did Team A collect from Monday to Friday?", "It's thirty-two in all."),
}
FOUR_MORE = {
    "es": "Si el Equipo A juntara 4 latas más el martes, ¿cuántas juntaría ese día?",
    "en": "If Team A had collected 4 more cans on Tuesday, how many would it have collected "
    "that day?",
}
TWO_DAYS = "¿Cuántas latas juntó el Equipo A el miércoles y el jueves?"
ONE_BAR = "¿Cuántas latas juntó el Equipo A el martes?"

# The questions of the exam, and what the student says before the tutor's own question.
TO_THE_END = ("24", "5 por 3, 15 lápices", "No, son 15.")
ITS_OWN = {
    "the last one answered": ((BOXES,), ("24",)),
    "all that is written gone over": ((CRATES,), (*TO_THE_END, "Sí.")),
    "one answered and another to come": ((BOXES, CAKE), ("24",)),
    "what is right of the mistake said": ((CRATES, CAKE), (*TO_THE_END, "¿Por qué?")),
}
THE_EXAMS = {
    "its question": ((BOXES,), ()),
    "its question, with words written": ((CRATES, CAKE), ()),
    "the one like it": ((CRATES, CAKE), TO_THE_END[:1]),
    "the one like the last": ((CRATES,), TO_THE_END[:1]),
    "the mistake to correct": ((CRATES, CAKE), TO_THE_END[:2]),
    "the mistake of the last": ((CRATES,), TO_THE_END[:2]),
}


# Its question still waits over the chart up, which is not of it.
OVER_ITS_OWN = ("its question", "its question, with words written")


def with_its_chart(where):
    """The same place, with the chart that is up as the drawing of the exam's questions."""
    questions, turns = where
    return tuple(replace(question, show=TEAMS["es"]) for question in questions), turns


async def asked_over_the_chart(where, line, language="es"):
    """A tutor in a session over an exam, there, that has just asked ``line`` over a
    chart, and the marks of a right answer on the screen."""
    questions, turns = where
    tutor, _, marked = reviewing(*questions, checker=ScriptedChecker(), language=language)
    for turn in turns:
        await spoken(tutor, Session(), turn)
        if tutor._turn.exam_reply:
            await replying(tutor, Model(), turn)
    tutor._showing, tutor._drawn = "bar_chart", TEAMS[language]
    before = turns[-1] if turns else "a ver"
    await tutor.update_chat_ctx(conversation(("user", before), ("assistant", line)))
    return tutor, marked


async def asked_an_exercise(where, line, exercise, **judged):
    """The same with nothing drawn and ``exercise`` open for what it asks."""
    tutor, marked = await asked_over_the_chart(where, line)
    tutor._showing = tutor._drawn = None
    tutor._checker = ScriptedChecker(exercise=exercise, **judged)
    return tutor, marked


async def told(tutor, turn):
    """What the model reads that code found of the turn."""
    await spoken(tutor, Session(), turn)
    return " ".join(
        item.output for item in calls_in(tutor.chat_ctx) if item.type == "function_call_output"
    )


# --- what the tutor asks of its own ------------------------------------------------


# Regression: #1025. Code said nothing of them, right or wrong, for all of the session.
@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
async def test_a_total_of_the_tutors_own_is_judged(where):
    line, turn = ALL_WEEK["es"]
    tutor, marked = await asked_over_the_chart(where, line)
    before = len(marked)

    check = await told(tutor, turn)

    assert "Right: 5 + 3 + 9 + 8 + 7 = 32." in check and RIGHT_NOW in check
    assert len(marked) == before + 1


@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
async def test_so_is_a_wrong_sum_over_one_bar(where):
    tutor, marked = await asked_over_the_chart(where, FOUR_MORE["es"])
    before = len(marked)

    assert "Wrong: 3 + 4 = 9." in await told(tutor, "Serían nueve.")
    assert len(marked) == before


async def test_so_it_is_in_english():
    where = (SHARED,), ("Each friend gets six.",)
    line, turn = ALL_WEEK["en"]
    tutor, marked = await asked_over_the_chart(where, line, "en")
    assert "Right: 5 + 3 + 9 + 8 + 7 = 32." in await told(tutor, turn) and len(marked) == 2

    tutor, marked = await asked_over_the_chart(where, FOUR_MORE["en"], "en")
    assert "Wrong: 3 + 4 = 9." in await told(tutor, "Nine.") and len(marked) == 1


@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
async def test_a_right_sum_is_held_to_what_the_tutor_asked(where):
    tutor, marked = await asked_over_the_chart(where, TWO_DAYS)
    before = len(marked)
    await spoken(tutor, Session(), "9 más 7 son 16")
    assert "not about 7" in tutor._turn.verified.aside and len(marked) == before

    tutor, marked = await asked_over_the_chart(where, TWO_DAYS)
    await spoken(tutor, Session(), "9 más 8 son 17")
    assert tutor._turn.verified.direct and len(marked) == before + 1


# --- what is the exam's ------------------------------------------------------------


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS)
@pytest.mark.parametrize(
    ("line", "turn", "of_it"),
    [(*ALL_WEEK["es"], True), (FOUR_MORE["es"], "Serían nueve.", False)],
    ids=["total", "one bar"],
)
async def test_nothing_is_told_of_a_chart_while_the_exams_waits(where, line, turn, of_it):
    tutor, marked = await asked_over_the_chart(with_its_chart(where) if of_it else where, line)
    before = len(marked)

    assert await told(tutor, turn) == "" and len(marked) == before


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS)
async def test_nor_is_a_sum_held_to_the_chart(where):
    tutor, marked = await asked_over_the_chart(where, TWO_DAYS)
    before = len(marked)

    await spoken(tutor, Session(), "9 más 7 son 16")

    assert tutor._turn.verified.aside == "" and len(marked) == before


# A chart is often left up once the tutor has gone on: over one of its own only what is
# right is told, as any other may be the answer to the exam.
@pytest.mark.parametrize("where", OVER_ITS_OWN)
@pytest.mark.parametrize(
    ("line", "turn", "marks"),
    [ALL_WEEK["es"] + (1,), (TWO_DAYS, "9 más 8 son 17", 1), (ONE_BAR, "Tres.", 0)],
    ids=["a total", "a sum", "a bar"],
)
async def test_over_a_chart_of_the_tutors_own_what_is_right_is_told_once(where, line, turn, marks):
    tutor, marked = await asked_over_the_chart(THE_EXAMS[where], line)
    model = Model(TO_A_BOOK, AND_SAYS_IT)

    assert words(await asked(tutor, Session(), model, turn)) == AND_SAYS_IT
    checks = [one.output for one in calls_in(tutor.chat_ctx) if one.type == "function_call_output"]
    assert len(checks) == 1 and checks[0].count("Right: ") == 1
    assert len(marked) == marks and not tutor._review.reached


# --- in doubt ----------------------------------------------------------------------


def after(questions, *turns):
    """The session after these turns, each with what the tutor had said before it."""
    review = Review(questions)
    for since, said in turns:
        review = review.heard(said, since, "es")
    return review


OWN = ALL_WEEK["es"][0]


def test_in_doubt_it_is_the_exams():
    # It may have answered the last one, and goes on in the same breath.
    goes_on = after((BOXES,), (BOXES.text, "son 23, otra pregunta"))
    assert goes_on.done and goes_on.being_answered
    assert not goes_on.heard("32", OWN, "es").being_answered

    # The tutor went past one still open, and may be back on it.
    skipped = after((BOXES, CAKE), (BOXES.text, "mmm"), (f"La pregunta 5. {CAKE.text}", "2/4"))
    assert skipped.left is not None and skipped.heard("32", OWN, "es").being_answered

    # Only asked whether they are ready for what is written next.
    ready = after((CRATES, CAKE), (BOXES.text, "24, ¿por qué se multiplica?"))
    assert ready.heard("sí", "Son 4 veces 6. ¿Seguimos?", "es").being_answered


# --- an exercise open --------------------------------------------------------------

BESIDE_IT = ("¿Cuántas tapas son 9 más 5?", OpenExercise(4, "9 + 5"))


# Regression: #1029. The model told that such a sum was the answer, as code said nothing.
@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
async def test_a_right_sum_beside_the_tutors_exercise_is_told(where):
    tutor, marked = await asked_an_exercise(where, *BESIDE_IT)
    before = len(marked)

    assert "9 and 5, not about 12" in await told(tutor, OTHERS)
    assert tutor._checker.calls == [] and len(marked) == before


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS)
async def test_nothing_is_told_of_one_while_the_exams_waits(where):
    tutor, _ = await asked_an_exercise(where, *BESIDE_IT)

    assert await told(tutor, OTHERS) == "" and tutor._checker.calls == []


# --- a bar -------------------------------------------------------------------------


# Regression: #1029. Between two questions of the exam no bar was read.
@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
@pytest.mark.parametrize(
    ("turn", "check"), [("Siete.", "Wrong: they read 7"), ("Tres.", "Right: Martes: Equipo A")]
)
async def test_a_bar_the_tutor_asks_of_its_own_is_read(where, turn, check):
    tutor, _ = await asked_over_the_chart(where, ONE_BAR)

    assert check in await told(tutor, turn)


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS)
async def test_none_is_read_while_the_exams_waits(where):
    tutor, _ = await asked_over_the_chart(where, ONE_BAR)

    assert await told(tutor, "Siete.") == ""


async def test_one_is_read_once_the_exam_is_over_though_a_question_was_left_open():
    tutor, _ = await asked_over_the_chart(ITS_OWN["the last one answered"], ONE_BAR)
    tutor._review = replace(tutor._review, left=Review((BOXES, CAKE)))

    assert "Wrong: they read 7" in await told(tutor, "Siete.")


async def test_a_problem_of_theirs_still_waits_for_the_exam_to_be_over():
    brought = (
        "Mi tarea dice: Ana tiene 12 canicas y regala 5. ¿Cuántas canicas le quedan? Me salió 8."
    )
    between = ITS_OWN["one answered and another to come"]
    for where, taken in ((between, False), (ITS_OWN["the last one answered"], True)):
        tutor, _ = await asked_over_the_chart(where, ONE_BAR)
        await spoken(tutor, Session(), brought)
        assert (tutor._turn.homework_proposal is not None) is taken


# --- the reply to a right answer ---------------------------------------------------

FOUND_RIGHT = {
    "a total": ALL_WEEK["es"],
    "a bar": (ONE_BAR, "Tres."),
    "an exercise": ("¿Cuánto es 48 más 13?", "Sesenta y uno"),
}


# Regression: #1029. The reply went on to something else, and nobody told them.
@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
@pytest.mark.parametrize("found", FOUND_RIGHT)
async def test_a_right_answer_to_the_tutors_own_is_told_right(where, found):
    line, turn = FOUND_RIGHT[found]
    if found == "an exercise":
        tutor, _ = await asked_an_exercise(
            where, line, EXERCISE, judged="Correct. Say so.", right=True
        )
    else:
        tutor, _ = await asked_over_the_chart(where, line)
    model = Model(TO_A_BOOK, AND_SAYS_IT)

    assert words(await asked(tutor, Session(), model, turn)) == AND_SAYS_IT
    assert notes_of(model) == [False, True]


# So is who answers the exam's own question, and the model is asked only once.
async def test_the_exams_right_answer_is_told_before_what_the_model_says():
    exercise = OpenExercise(4, "4 * 6")
    tutor, marked = await asked_an_exercise(
        THE_EXAMS["its question"], BOXES.text, exercise, judged="Correct. Say so.", right=True
    )
    model = Model(TO_A_BOOK)

    heard = words(await asked(tutor, Session(), model, "24"))
    assert heard == f"{SOLVED['es']} {TO_A_BOOK}"
    assert notes_of(model) == [False] and len(marked) == 1


# Regression: #1029, beside #976. Who answered the tutor's own is told that it was right,
# though the model asked to end the session first, with the exam over or not.
@pytest.mark.parametrize("where", [one for one in ITS_OWN if one != "the last one answered"])
async def test_so_it_is_told_when_the_model_asked_to_end(where):
    line, turn = FOUND_RIGHT["an exercise"]
    tutor, _ = await asked_an_exercise(
        ITS_OWN[where], line, EXERCISE, judged="Correct. Say so.", right=True
    )
    tutor.on_goodbye = lambda: None
    session = Session()
    await spoken(tutor, session, turn)

    # Refused: the model reads why, and nothing is said in its place.
    assert isinstance(await end_session(tutor, session), str) and session.said == []
    model = Model(TO_A_BOOK, AND_SAYS_IT)
    assert await replying(tutor, model, turn) == AND_SAYS_IT
    assert notes_of(model) == [False, True]


async def answered_on_the_board(where):
    """The reply to a right answer given with «Listo» on a drawing of the tutor's, and
    what was asked of the model for it."""
    questions, turns = where
    screen = AnswerScreen()
    tutor, _, _ = reviewing(*questions, checker=ScriptedChecker(), board_exchange=screen.exchange)
    for turn in turns or ("a ver",):
        await spoken(tutor, Session(), turn)
        if tutor._turn.exam_reply:
            await replying(tutor, Model(), turn)
    assert await tool(tutor, "show")(dict(LINE)) == SHOWN
    line = "Mira la recta. ¿Dónde va tres cuartos?"
    await tutor.update_chat_ctx(conversation(("user", "a ver"), ("assistant", line)))
    done = await press_done(tutor, Session(), answer_of(LINE, screen.revision, {"value": 0.75}))
    assert done["accepted"] and not done["open"]
    model = Model(TO_A_BOOK, AND_SAYS_IT)
    return words(await step(tutor, model, tutor.chat_ctx.copy())), notes_of(model)


# Regression: #1029. So it was with one given on the board.
@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
async def test_so_is_one_given_on_the_board(where):
    assert await answered_on_the_board(where) == (AND_SAYS_IT, [False, True])


async def test_one_on_the_board_is_no_answer_to_the_exams():
    assert await answered_on_the_board(THE_EXAMS["its question"]) == (TO_A_BOOK, [False])


# --- asked once a turn -------------------------------------------------------------

THE_TUTORS = ("¿Cuánto es 48 más 13?", "48 + 13", "61")
OF_THE_BOXES = (BOXES.text, "4 * 6", "24")
ORDERS = pytest.mark.parametrize(
    "order", [("note", "answer"), ("answer", "note")], ids=["the note first", "the answer first"]
)


async def a_right_answer(where, asks, **checker):
    """A turn that has just begun, with a right sum for what the tutor ``asks``, which the
    checker finds right too, and the facts of it."""
    line, expression, said = asks
    exercise = OpenExercise(3, expression)
    tutor, _ = await asked_an_exercise(where, line, exercise, judged="Correct.", **checker)
    turn = tutor._starts_a_turn(passed=True)
    tutor._reads_review(turn, said)
    tutor._review = turn.review
    facts = (claims.Fact(expression, said, True),)
    turn.verified = claims.Checked(facts=facts, direct=False)
    return tutor, turn, facts


async def told_twice(tutor, turn, said, order):
    """The notes of a turn whose sum is told and whose answer is judged, in this order and
    then again: the model may check in its reply what code had checked."""
    notes = []
    for what in order * 2:
        if what == "note":
            notes.append(tutor._facts_told(turn))
        else:
            await tutor._told(tutor._checker, said, turn)
    return notes


# Regression: #1029. Found right, it took the exam to its next question, and from there it
# was the exam's: its note changed, or nobody told them that it was right.
@ORDERS
@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
async def test_an_answer_to_the_tutors_own_stays_so_for_the_whole_turn(where, order):
    tutor, turn, facts = await a_right_answer(where, THE_TUTORS, right=True, closes=True)

    notes = await told_twice(tutor, turn, "61", order)

    assert notes == [claims.told(facts, direct=False)] * 2
    with pytest.raises(AskAgain):
        tutor._says_it_is_right(turn, TO_A_BOOK)


@ORDERS
@pytest.mark.parametrize("questions", [(BOXES,), (BOXES, CAKE)], ids=["the last", "one more"])
async def test_and_one_to_the_exams_stays_the_exams(questions, order):
    where = questions, ()
    tutor, turn, facts = await a_right_answer(where, OF_THE_BOXES, right=True, closes=True)

    notes = await told_twice(tutor, turn, "24", order)

    assert turn.review.news == "reached"
    assert all(note.startswith(claims.told(facts)) for note in notes)
    # Said once: the next step of the same reply goes on from there.
    assert tutor._says_it_is_right(turn, TO_A_BOOK) == f"{SOLVED['es']} {TO_A_BOOK}"
    assert tutor._says_it_is_right(turn, TO_A_BOOK) == TO_A_BOOK


# Of the exam's own the line goes at once, unless an end was refused in the turn; of the
# tutor's, the model is asked once to say so.
@pytest.mark.parametrize("refused", [False, True], ids=["no end asked", "an end refused"])
@pytest.mark.parametrize("whose", ["the exam's", "the tutor's"])
async def test_who_says_that_it_was_right(whose, refused):
    exams = whose == "the exam's"
    where = ((BOXES, CAKE), ()) if exams else ITS_OWN["one answered and another to come"]
    asks = OF_THE_BOXES if exams else THE_TUTORS
    tutor, turn, _ = await a_right_answer(where, asks, right=True, closes=True)
    await tutor._told(tutor._checker, asks[2], turn)
    turn.told_first = refused

    assert tutor._is_of_the_exam(turn) is exams
    if exams and not refused:
        assert tutor._says_it_is_right(turn, TO_A_BOOK) == f"{SOLVED['es']} {TO_A_BOOK}"
        return
    with pytest.raises(AskAgain):
        tutor._says_it_is_right(turn, TO_A_BOOK)
    # Asked once: the fixed line says it then.
    assert tutor._says_it_is_right(turn, TO_A_BOOK) == f"{SOLVED['es']} {TO_A_BOOK}"


async def test_it_is_known_though_the_exam_moved_on_with_nothing_to_tell():
    # One that finds their level: neither right nor wrong is said, and nobody had asked.
    where = ITS_OWN["one answered and another to come"]
    tutor, turn, facts = await a_right_answer(where, THE_TUTORS, right=True, closes=True)
    tutor._checker.light = True

    await tutor._told(tutor._checker, "61", turn)

    assert turn.review.news == "next" and turn.to_tell is None
    assert tutor._facts_told(turn) == claims.told(facts, direct=False)
