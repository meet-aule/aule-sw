"""A session over the student's exam is one to its end, and what they answer in it is
not always the exam's (``Tutor._is_of_the_exam``): once its questions are behind, or
between two of them, the tutor asks things of its own. Code judged none of those, and
the model did alone. Every question, chart and turn here is invented."""

import pytest
from test_a_right_sum_of_other_numbers import RIGHT_NOW
from test_a_total_from_monday_to_friday import TEAMS
from test_backing import Model, conversation
from test_checks import calls_in, spoken
from test_review import BOXES, CAKE, SHARED, replying, reviewing
from test_tutor import ScriptedChecker, Session
from test_written import CRATES, no_wait  # noqa: F401

from aule_agent.review import Review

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
    ("line", "turn"), [ALL_WEEK["es"], (FOUR_MORE["es"], "Serían nueve.")], ids=["total", "one bar"]
)
async def test_nothing_is_told_of_a_chart_while_the_exams_waits(where, line, turn):
    tutor, marked = await asked_over_the_chart(where, line)
    before = len(marked)

    assert await told(tutor, turn) == "" and len(marked) == before


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS)
async def test_nor_is_a_sum_held_to_the_chart(where):
    tutor, marked = await asked_over_the_chart(where, TWO_DAYS)
    before = len(marked)

    await spoken(tutor, Session(), "9 más 7 son 16")

    assert tutor._turn.verified.aside == "" and len(marked) == before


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
