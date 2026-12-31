"""The bars of the chart up are held to nobody's number once what is spoken of
is no longer the chart as drawn (``bars.as_drawn``): a story goes on from a bar,
or a question asks for something else. Every case here is invented."""

import pytest
from test_backing import Model, words
from test_bars import CLASSES, ROOMS
from test_checks import CHART, asked, calls_in, over_the_chart
from test_tutor import ScriptedChecker, Session

from aule_agent import bars

# The tutor's lines and, after ">", the student's, since the chart was drawn.
STORIES = [
    ("Luego el Salón A leyó 2 más. ¿Cuántos lleva?",),
    ("Si le prestan 2 libros al Salón A, ¿cuántos libros tiene el Salón A?",),
    ("Al Salón A le quitaron 1. ¿Cuántos tiene el Salón A?",),
    ("Ahora el Salón A tiene más. ¿Cuántos libros tiene el Salón A?",),
    # Whatever happened, and however it is asked.
    ("El Salón A donó 2 libros. ¿Cuántos libros tiene el Salón A?",),
    # A number that is also how many bars, or groups of them, there are.
    ("El Salón A donó 1 libro. ¿Cuántos libros tiene el Salón A?",),
    ("Vinieron 2 salones con regalos. ¿Cuántos libros tiene el Salón A?",),
    ("Se le mojaron 2 libros al Salón A. ¿Cuántos libros tiene el Salón A?",),
    ("El Salón A forró 3 libros y botó 1. ¿Cuántos libros tiene el Salón A?",),
    ("Una vecina llevó 5 libros al Salón A. ¿Cuántos libros tiene el Salón A?",),
    # Told with no number, or with one that the bar has too.
    ("El Salón A leyó el doble. ¿Cuántos leyó el Salón A?",),
    ("El Salón A compró otro libro más. ¿Cuántos tiene el Salón A?",),
    ("El Salón A juntó 4 libros de regalo. ¿Cuántos libros tiene el Salón A?",),
    # The question alone asks for something else.
    ("¿Cuántos libros guarda el Salón A en su estante?",),
    ("¿Cuántos libros conserva el Salón A?",),
    ("¿Cuántos libros tiene ahora el Salón A?",),
    ("¿Cuántos le quedan al Salón A?",),
    # With the chart named in the same breath it is still a doubt.
    ("Hoy el Salón A leyó 2 libros más. ¿Hasta dónde llega la barra naranja?",),
    # Told a turn before, or by the student.
    ("Luego el Salón A donó 2.", ">ya", "¿Cuántos libros tiene el Salón A?"),
    ("Luego el Salón A donó 2.", ">ya", "Piensa con calma. ¿Cuántos libros leyó el Salón A?"),
    ("Mira el gráfico.", ">¿y si leyera 3 más?", "¡Buena idea! ¿Cuántos tiene el Salón A?"),
]
AS_DRAWN = [
    ("¿Hasta qué número llega la barra naranja?",),
    ("Mira el gráfico. ¿Cuántos libros leyó el Salón A?",),
    ("¿Me puedes decir cuántos libros leyó el Salón A?",),
    # Numbers that change nothing: the scale, the drawing, the order of the
    # talk, another bar, a comparison and a sum worked out.
    ("Cada rayita vale 1. ¿Hasta qué número sube la barra naranja?",),
    ("Aquí hay 2 barras. ¿Cuánto mide la naranja?",),
    ("Son 2 salones. ¿Cuántos libros leyó el Salón A?",),
    ("Juntos suman 6. ¿Cuántos libros leyó el Salón A?",),
    ("Pregunta 3. ¿Cuántos libros leyó el Salón A?",),
    ("¡Muy bien! El Salón B leyó 2. ¿Y cuántos libros leyó el Salón A?",),
    ("El Salón A leyó 2 más que el B. ¿Cuántos libros leyó el Salón A?",),
    ("¡Sí! 4 más 2 son 6. ¿Cuántos libros leyó el Salón A?",),
    ("¡Muy bien! Una más. ¿Hasta dónde llega la barra naranja?",),
    # The story is over when a later question names the bar as drawn.
    ("Luego el Salón A donó 2. ¿Cuántos conserva?", ">2", "¡Eso! ¿Cuánto mide la barra naranja?"),
    (
        "Luego el Salón A donó 2. ¿Cuántos conserva?",
        ">2",
        "¡Eso! Volvamos al gráfico. ¿Cuántos libros leyó el Salón A?",
    ),
    (
        "Luego el Salón A donó 2. ¿Cuántos conserva?",
        ">2",
        "¡Eso! ¿Hasta dónde llega la barra azul?",
        ">2",
        "Bien. ¿Y la naranja?",
    ),
]


def heard(turn, lines, drawn=ROOMS, language="es"):
    said = [(line.startswith(">"), line.lstrip(">")) for line in lines]
    tutors = ["", *(line for theirs, line in said if not theirs)]
    read = bars.heard(turn, tutors[-1], drawn, language, earlier=tutors[-2], said=said)
    return [(one.said, one.right) for one in read]


@pytest.mark.parametrize("lines", STORIES)
@pytest.mark.parametrize("turn", ["Seis", "Tiene 3", "El Salón A tiene 6", "cero"])
def test_after_a_story_no_number_of_the_student_is_held_to_the_bars(lines, turn):
    assert heard(turn, lines) == []


@pytest.mark.parametrize("lines", AS_DRAWN)
def test_a_question_for_the_bar_as_drawn_is_judged_as_before(lines):
    assert heard("Siete", lines) == [("7", False)]
    assert heard("Cuatro", lines) == [("4", True)]


@pytest.mark.parametrize(
    ("lines", "read"),
    [
        (("Then Class A borrowed 2 books. How many books does Class A have in April?",), []),
        (("How many books does Class A keep in April?",), []),
        (("How many books does Class A have now in April?",), []),
        (("Let's read the chart. How many books did Class A read in April?",), [("7", False)]),
        (("Each line is 1 book. How high is the orange bar in April?",), [("7", False)]),
    ],
)
def test_so_it_is_in_english(lines, read):
    assert heard("Seven", lines, CLASSES, "en") == read


@pytest.mark.parametrize(
    ("told", "on"),
    [
        ("Le regalan 2 más, así que ahora el Salón A tiene 6.", True),
        ("El Salón A donó 1, y el Salón A tiene 3.", True),
        ("¡Sí, siete! La barra naranja llega a 7.", False),
        ("¡Eso, 7! La naranja llega a 7 y la azul a 2.", False),
    ],
)
def test_the_story_may_be_told_in_the_reply_itself(told, on):
    assert bars.goes_on(told, ROOMS, "es") is on


# --- through the tutor -----------------------------------------------------------

GAVE = "Luego el Salón A donó 1 libro. ¿Cuántos conserva?"
RIGHT = "¡Exacto! El Salón A tiene 3 libros. ¿Seguimos?"
AGAIN = "Miremos otra vez la barra naranja, con calma. ¿Hasta dónde llega?"


async def after(tutor, *lines):
    context = tutor.chat_ctx.copy()
    for line in lines:
        role = "user" if line.startswith(">") else "assistant"
        context.add_message(role=role, content=[line.lstrip(">")])
    await tutor.update_chat_ctx(context)


async def turn_of(tutor, model, words_said):
    """What is said to a turn of the student, and the checks it left."""
    before = len(calls_in(tutor.chat_ctx))
    said = words(await asked(tutor, Session(), model, words_said))
    return said, [item.output for item in calls_in(tutor.chat_ctx)[before + 1 :: 2]]


async def test_a_right_answer_to_the_story_is_not_marked_wrong_nor_its_praise_left_out():
    tutor = await over_the_chart(ScriptedChecker(judged="Correct."), GAVE)
    model = Model(RIGHT)

    assert await turn_of(tutor, model, "Tres") == (RIGHT, [])
    assert len(model.asked) == 1


async def test_the_next_question_of_the_bar_as_drawn_is_judged_again_on_both_sides():
    tutor = await over_the_chart(ScriptedChecker(judged="Correct."), GAVE)
    await after(tutor, ">Tres", "¡Eso! ¿Cuánto mide la barra naranja?")
    model = Model("Sí, la barra naranja llega a 7. ¿Seguimos?", AGAIN)

    said, checks = await turn_of(tutor, model, "Siete")

    assert said == AGAIN and len(model.asked) == 2
    assert len(checks) == 1 and checks[0].startswith("Checked against the chart")
    assert "Wrong: they read 7" in checks[0]


async def test_a_new_drawing_leaves_the_story_behind():
    tutor = await over_the_chart(ScriptedChecker(judged="Correct."), GAVE)
    await after(tutor, ">Tres")
    row = {"label": "Libros", "values": [3, 2]}
    tutor._showing, tutor._drawn = "bar_chart", {**CHART, "bars": [row]}
    await after(tutor, "¿Cuántos libros tiene el Salón A?")

    _, checks = await turn_of(tutor, Model("¡Exacto! ¿Seguimos?"), "Tres")

    assert len(checks) == 1 and "Right: Libros: Salón A (orange) 3" in checks[0]
