"""«¿Cuántos puntos hay en total?» under a drawing of 6 rows of 3 dots is 6 × 3, posed or not.

The tutor drew the rows, asked how many there were and did not pose it. Nothing was open, the
platform judged no answer, and the tutor was left with no verdict: of «3, 6, 9, 12, 15, 18,
21, son 21» it said that it was right. The drawing has both numbers, and code poses them when
the question can only be of all that is drawn. With any doubt it poses nothing. Every drawing
here is invented.
"""

from dataclasses import replace

import pytest
from test_checks import calls_in, spoken, the_tutor_said
from test_platform import SESSION, Recorder
from test_review import BOXES, CAKE
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent.platform import OpenExercise, Platform
from aule_agent.script import Reviewed
from aule_agent.tutor import Tutor

DOTS = {"kind": "dot_array", "rows": 6, "columns": 3}
BAGS = {"kind": "counters", "groups": [{"count": 5}] * 4}
APPLES = {"kind": "counters", "icon": "🍎", "groups": [{"count": 5}] * 4}
ASKS = {
    "es": "Mira el dibujo. ¿Cuántos puntos hay en total?",
    "en": "Look at the drawing. How many dots are there in all?",
}
POSED = [
    ("es", DOTS, ASKS["es"], "6 × 3"),
    ("es", DOTS, "¿Cuántos puntos hay?", "6 × 3"),
    ("es", DOTS, "¡Muy bien! Mira la pantalla y dime: ¿cuántos puntos ves en total?", "6 × 3"),
    ("es", DOTS, "Hay 6 filas de puntos. ¿Cuántos puntos hay en total?", "6 × 3"),
    ("es", DOTS, "Cada fila tiene 3 puntos. ¿Cuántos puntos hay en total?", "6 × 3"),
    ("es", DOTS, "Hay 3 columnas de 6 puntos. ¿Cuántos puntos hay en total?", "3 × 6"),
    ("es", DOTS, "Mira los puntos. ¿Cuántos hay?", "6 × 3"),
    ("es", DOTS, "El salón tiene 6 filas de sillas. ¿Cuántas sillas hay en total?", "6 × 3"),
    ("es", DOTS, "Cada punto es una silla. ¿Cuántas sillas hay en total?", "6 × 3"),
    ("es", DOTS, "¡Exacto, son 30! Ahora mira este. ¿Cuántos puntos hay en total?", "6 × 3"),
    ("es", DOTS, "Hay 6 filas de 3 puntos. ¿Cuántos puntos hay en total?", "6 × 3"),
    ("es", {**DOTS, "title": "Sillas del salón"}, "¿Cuántas sillas hay en total?", "6 × 3"),
    ("es", BAGS, "¿Cuántas fichas hay en total?", "4 × 5"),
    ("es", APPLES, "Hay 4 bolsas. ¿Cuántas manzanas hay en total?", "4 × 5"),
    ("en", DOTS, ASKS["en"], "6 × 3"),
    ("en", DOTS, "There are 6 rows of chairs. How many chairs are there in all?", "6 × 3"),
    ("en", DOTS, "Yes, 30! Now look at this one. How many dots do you see?", "6 × 3"),
    ("en", APPLES, "How many apples are there altogether?", "4 × 5"),
]
DOUBTFUL = [
    # The numbers of the words are not those of the drawing, or not where they are in it.
    ("es", DOTS, "Hay 4 mesas con 3 platos en cada una. ¿Cuántos platos hay en total?"),
    ("es", DOTS, "Hay 5 filas de puntos. ¿Cuántos puntos hay en total?"),
    ("es", DOTS, "Mira 3 filas. ¿Cuántos puntos hay?"),
    ("es", DOTS, "¿Cuántos puntos hay en 2 filas?"),
    ("es", DOTS, "Hay 2 puntos rojos. ¿Cuántos puntos hay en total?"),
    ("en", DOTS, "There are 4 tables with 3 plates on each. How many plates are there in all?"),
    ("es", DOTS, "Cada fila tiene 6 puntos. ¿Cuántos puntos hay en total?"),
    ("es", DOTS, "Cada columna tiene 3 puntos. ¿Cuántos puntos hay en total?"),
    ("es", DOTS, "Hay 3 niños en 6 filas. ¿Cuántos niños hay?"),
    ("es", DOTS, "Ana tiene 3 puntos. ¿Cuántos puntos hay en total?"),
    ("es", DOTS, "Van 3. ¿Cuántos puntos hay en total?"),
    ("en", APPLES, "Each bag has 4 apples. How many apples are there in all?"),
    # It is not of all of them, or of something that is not drawn.
    ("es", DOTS, "Mira las filas de puntos. ¿Cuántas hay?"),
    ("es", DOTS, "Te dibujo unas pizzas. ¿Cuántas ves?"),
    ("es", APPLES, "Mira el dibujo de las bolsas. ¿Cuántas hay en total?"),
    ("en", DOTS, "Look at the pizzas I drew. How many can you see?"),
    ("es", DOTS, "¿Cuántas filas hay en total?"),
    ("es", DOTS, "¿Cuántos puntos hay en cada fila?"),
    ("es", DOTS, "Mira la primera fila. ¿Cuántos puntos hay?"),
    ("es", DOTS, "Mira una fila. ¿Cuántos puntos hay?"),
    ("es", DOTS, "¿Cuántas ventanas hay en total?"),
    ("es", DOTS, "¿Cuántos puntos azules hay en total?"),
    ("es", DOTS, "Tapa la última fila. ¿Cuántos puntos hay en total?"),
    ("es", DOTS, "Si quito una fila, ¿cuántos puntos hay en total?"),
    ("es", DOTS, "Agrega otra fila. ¿Cuántos puntos hay en total?"),
    ("es", DOTS, "¿Cuántos puntos faltan en total?"),
    ("es", DOTS, "Cada punto vale 2 soles. ¿Cuántos puntos hay en total?"),
    ("en", DOTS, "Cover the last row. How many dots are there in all?"),
    ("en", DOTS, "How many rows are there in all?"),
    ("en", APPLES, "How many pears are there in all?"),
    # It asks something else too, or nothing, or tells them that they were wrong.
    ("es", DOTS, "¿Ves las filas? ¿Cuántos puntos hay en total?"),
    ("es", DOTS, "¿Cuántos puntos hay en total? Primero dime cuántas filas ves."),
    ("es", DOTS, "¿Cuántos puntos hay en total? ¿Cómo lo sabes?"),
    ("es", DOTS, "Hay muchos puntos en total."),
    ("es", DOTS, "Casi. Mira el dibujo. ¿Cuántos puntos hay en total?"),
    # No equal groups, or a single one.
    ("es", {"kind": "dot_array", "rows": 1, "columns": 7}, ASKS["es"]),
    ("es", {"kind": "counters", "groups": [{"count": 7}]}, "¿Cuántas fichas hay en total?"),
    (
        "es",
        {"kind": "counters", "groups": [{"count": 5}, {"count": 4}]},
        "¿Cuántas fichas hay en total?",
    ),
    (
        "es",
        {
            "kind": "counters",
            "groups": [{"count": 5, "fill": "solid"}, {"count": 5, "fill": "open"}],
        },
        "¿Cuántas fichas hay en total?",
    ),
    ("es", {"kind": "rectangle", "width": 6, "height": 3}, ASKS["es"]),
    ("es", None, ASKS["es"]),
]


def over(drawn, *, language="es", checker=None, drew=True, **options):
    """A tutor with ``drawn`` up, put there in this reply or before it."""
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 8),
        checker=checker or ScriptedChecker(posed="Ask it.", judged="What the platform says."),
        # Without the tool, the conversation keeps none of its calls.
        show=lambda visual: None,
        **options,
    )
    if drawn is not None:
        tutor._showing, tutor._drawn, tutor._drew = drawn["kind"], dict(drawn), drew
    return tutor


def posed(tutor):
    return [expression for kind, expression, *_ in tutor._checker.calls if kind == "pose"]


def sent(tutor):
    return [said for kind, said, *_ in tutor._checker.calls if kind == "answer"]


# --- through the tutor's question and the student's turn -----------------------

COUNTS = [
    ("es", "3, 6, 9, 12, 15, 18, son 18", "18", "correct"),
    ("es", "3, 6, 9, 12, 15, 18, 21, son 21", "21", "incorrect"),
    (
        "es",
        "tres, seis, nueve, doce, quince, dieciocho, veintiuno. son veintiuno",
        "21",
        "incorrect",
    ),
    ("es", "18 puntos", "18 puntos", "correct"),
    ("en", "3, 6, 9, 12, 15, 18, it's 18", "18", "correct"),
    ("en", "3, 6, 9, 12, 15, 18, 21, it's 21", "21", "incorrect"),
]


@pytest.mark.parametrize(("language", "words", "said", "verdict"), COUNTS)
async def test_the_count_of_what_is_drawn_is_judged_the_first_time(language, words, said, verdict):
    told = {"correct": "Correct. Say so.", "incorrect": "Not yet. Give one hint."}[verdict]
    send = Recorder(
        {"exercise": 7, "say": "Ask it and wait."},
        {"verdict": verdict, "closed": verdict == "correct", "probe": False, "say": told},
    )
    tutor = over(DOTS, language=language, checker=Platform(SESSION, send))
    await tutor._pose_what_was_asked(ASKS[language])
    await the_tutor_said(tutor, ASKS[language], shown=DOTS)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert [(path, body.get("expression", body.get("said"))) for _, path, body in send.calls] == [
        ("/v1/agent/session/exercises", "6 × 3"),
        ("/v1/agent/session/answers", said),
    ]
    assert turn_ctx.items[-1].output.startswith(told)
    assert tutor._checker.right is (verdict == "correct")


# --- what is posed, and what is not -------------------------------------------


@pytest.mark.parametrize(("language", "drawn", "reply", "product"), POSED)
async def test_how_many_are_drawn_in_equal_groups_is_posed(language, drawn, reply, product):
    for drew in (True, False):
        tutor = over(drawn, language=language, drew=drew)
        await tutor._pose_what_was_asked(reply)

        assert posed(tutor) == [product] and tutor._checker.brought == [False]
        call, output = calls_in(tutor.chat_ctx)
        assert call.name == "pose_exercise" and output.output == "Ask it."


@pytest.mark.parametrize(("language", "drawn", "reply"), DOUBTFUL)
async def test_with_any_doubt_nothing_is_posed(language, drawn, reply):
    tutor = over(drawn, language=language)
    await tutor._pose_what_was_asked(reply)
    assert tutor._checker.calls == [] and calls_in(tutor.chat_ctx) == []

    # The same tutor does pose what is plain: it is this one that is in doubt.
    tutor._showing, tutor._drawn = DOTS["kind"], dict(DOTS)
    await tutor._pose_what_was_asked(ASKS[language])
    assert posed(tutor) == ["6 × 3"]


async def test_a_drawing_of_before_does_not_keep_a_whole_story_from_being_posed():
    tutor = over(DOTS, drew=False)
    await tutor._pose_what_was_asked(
        "¡Muy bien! Son 18. Ahora otra: hay 4 mesas con 3 platos en cada una. "
        "¿Cuántos platos hay en total?"
    )
    assert posed(tutor) == ["4 × 3"]


@pytest.mark.parametrize(
    ("before", "after", "expected"),
    [
        # Their own problem, drawn for them.
        ("mi tarea es de 6 cajas con 3 lápices cada una", "", []),
        # What they see in the drawing of the tutor's.
        ("quiero practicar", "veo 6 filas de 3", ["6 × 3"]),
    ],
)
async def test_what_is_drawn_of_a_problem_of_theirs_stays_with_the_model(before, after, expected):
    tutor = over(DOTS, drew=not after)
    ctx = tutor.chat_ctx.copy()
    ctx.add_message(role="user", content=[before])
    await tutor.update_chat_ctx(ctx)
    await the_tutor_said(tutor, "Mira el dibujo.", shown=DOTS)
    if after:
        ctx = tutor.chat_ctx.copy()
        ctx.add_message(role="user", content=[after])
        await tutor.update_chat_ctx(ctx)

    await tutor._pose_what_was_asked(ASKS["es"])

    assert posed(tutor) == expected


@pytest.mark.parametrize(
    ("questions", "reached", "expected"),
    [
        # A question of the exam is still open: what is asked is a step of it.
        ((BOXES, CAKE), False, []),
        ((BOXES,), False, []),
        # It was answered, and the drawing is the tutor's own.
        ((BOXES, CAKE), True, ["6 × 3"]),
        ((BOXES,), True, ["6 × 3"]),
        # Nothing tells which questions are the exam's.
        ((), None, []),
    ],
)
async def test_in_a_session_over_an_exam_only_what_is_the_tutors_own_is_posed(
    questions, reached, expected
):
    tutor = over(DOTS, reviewed=Reviewed(show=None, questions=questions))
    if tutor._review is not None:
        tutor._review = replace(tutor._review, reached=reached)

    await tutor._pose_what_was_asked(ASKS["es"])

    assert posed(tutor) == expected


@pytest.mark.parametrize(
    ("words", "goes"), [("3, 6, 9, 12, 15, 18, 21, son 21", "21"), ("son 18", "son 18")]
)
async def test_over_an_exam_whose_questions_are_behind_the_count_is_judged_too(words, goes):
    tutor = over(DOTS, reviewed=Reviewed(show=None, questions=(BOXES,)))
    tutor._review = replace(tutor._review, reached=True)
    await tutor._pose_what_was_asked(ASKS["es"])
    await the_tutor_said(tutor, ASKS["es"], shown=DOTS)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert posed(tutor) == ["6 × 3"] and sent(tutor) == [goes]
    assert turn_ctx.items[-1].output == "What the platform says."


async def test_what_the_one_before_came_to_does_not_keep_the_count_from_being_judged():
    tutor = over(DOTS)
    line = "¡Exacto, son 30! Ahora mira este. ¿Cuántos puntos hay en total?"
    await tutor._pose_what_was_asked(line)
    await the_tutor_said(tutor, line, shown=DOTS)

    await spoken(tutor, Session(), "3, 6, 9, 12, 15, 18, 21, son 21")

    assert sent(tutor) == ["21"]


# --- a count, with the exercise open ------------------------------------------


@pytest.mark.parametrize(
    ("language", "words", "goes"),
    [
        ("es", "3, 6, 9, 12, 15, 18, 21. 21 puntos", ["21"]),
        ("es", "conté 3, 6, 9, 12, 15, 18, 21 y son 21", ["21"]),
        ("es", "6, 12, 18, 24, son 24", ["24"]),
        ("es", "3, 6, 9, 12, son 12 puntos en total", ["12"]),
        ("es", "1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, son 19", ["19"]),
        ("en", "3, 6, 9, 12, 15, 18, 21, there are 21 dots", ["21"]),
        # They do not say that it is their answer, or they ask, deny or change it.
        ("es", "3, 6, 9, 12, 15, 18, 21", []),
        ("es", "3, 6, 9... 9...", []),
        ("es", "3, 6, 9, mmm, 9", []),
        ("es", "3, 6, 9, son 9 y luego", []),
        ("es", "3, 6, 9, van 9", []),
        ("en", "3, 6, 9, um, 9", []),
        ("es", "3, 6, 9, 12", []),
        ("es", "3, 6, 9, 12, 15, 18, 21, ¿son 21?", []),
        ("es", "3, 6, 9, 12, 15, 18, 21, no son 21", []),
        ("es", "3, 6, 9, 12, 15, 18, 21, son 21 o 24", []),
        # No count, a slip in it, or another thing that they count.
        ("es", "3, 6, 9, 13, 16, 19, son 19", []),
        ("es", "5, 10, 15, 20, son 20", []),
        ("es", "3, 6, 9, 12, 15, 18, 21, mi hermano tiene 21", []),
        ("en", "3, 6, 9, 12, 15, 18, 21, is it 21?", []),
    ],
)
async def test_the_result_of_a_count_is_their_answer_right_or_wrong(language, words, goes):
    checker = ScriptedChecker(judged="Not yet.", exercise=OpenExercise(7, "6 × 3"))
    tutor = over(DOTS, language=language, checker=checker, drew=False)
    await the_tutor_said(tutor, ASKS[language])

    await spoken(tutor, Session(), words)

    assert sent(tutor) == goes
