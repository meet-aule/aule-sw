"""A right sum is not always the answer (``claims.held``). Asked for the 9 and
the 5 of one team, "doce más cinco son diecisiete" is a true sum: the check said
so, and the model told the student that they had answered right. The check says
now what the question was about, and that the sum is of other numbers. Every
case here is invented."""

from unittest.mock import AsyncMock

import pytest
from test_backing import Model, words
from test_checks import asked, calls_in, spoken
from test_right_answer import Screen
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent import claims
from aule_agent.next_step import LINES
from aule_agent.tutor import OpenExercise, Tutor, _Owed

TEAMS = {
    "kind": "bar_chart",
    "title": "Tapas juntadas",
    "series": ["Equipo Sol", "Equipo Luna"],
    "bars": [
        {"label": "Lunes", "values": [4, 5]},
        {"label": "Martes", "values": [7, 3]},
        {"label": "Miércoles", "values": [9, 9]},
        {"label": "Jueves", "values": [12, 5]},
        {"label": "Viernes", "values": [11, 2]},
    ],
}
CAPS = {
    "kind": "bar_chart",
    "title": "Caps collected",
    "series": ["Team Sun", "Team Moon"],
    "bars": [
        {"label": "Wednesday", "values": [9, 9]},
        {"label": "Thursday", "values": [12, 5]},
    ],
}
# The tutor gave the Sol the 5 that the Luna has on Thursday.
MISREAD = (
    "Ahora una un poco más difícil: el Equipo Sol juntó 9 tapas el miércoles y 5 el jueves. "
    "¿Cuántas tapas tiene en total?"
)
BOTH_DAYS = "¿Cuántas tapas juntó el Equipo Sol entre el miércoles y el jueves?"
STICKERS = "Ana tiene 8 figuritas y Beto tiene 6. ¿Cuántas figuritas tienen en total?"
OTHERS = "Doce más cinco son diecisiete, ¿verdad?"

BESIDE = "But it does not answer you: your question is about"
RIGHT_NOW = "tell them now that it is right"
ONLY_THE_SUM = "Only the sum was checked, not whether it answers you."


async def over(drawn, *lines, language="es", exercise=None):
    """A tutor with ``drawn`` up that then said ``lines``, the student's after
    ">", and the screen it tells of a right answer."""
    screen = Screen()
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 6),
        checker=ScriptedChecker(judged="Correct.", exercise=exercise),
        show=AsyncMock(return_value=None),
        right=screen,
    )
    if drawn is not None:
        tutor._showing, tutor._drawn = "bar_chart", drawn
    context = tutor.chat_ctx.copy()
    for line in lines:
        role = "user" if line.startswith(">") else "assistant"
        context.add_message(role=role, content=[line.lstrip(">")])
    await tutor.update_chat_ctx(context)
    return tutor, screen


async def checked(turn, *lines, **more):
    """What the model reads of the student's turn, and the marks on the screen."""
    tutor, screen = await over(more.pop("drawn", TEAMS), *lines, **more)
    await spoken(tutor, Session(), turn)
    made = calls_in(tutor.chat_ctx)
    return made[-1].output if made else "", len(screen.told)


@pytest.mark.parametrize(
    ("line", "turn", "stray"),
    [
        # As the tutor asked it, and as the chart has it: neither is 17.
        (MISREAD, OTHERS, "not about 5"),
        (MISREAD, f"Nueve tapas, Aule. {OTHERS}", "not about 5"),
        # The question says no number: they are on the chart.
        (BOTH_DAYS, OTHERS, "not about 5"),
        ("¿Cuántas tapas juntó el Equipo Sol el miércoles y el jueves?", OTHERS, "not about 5"),
        ("Mira el Equipo Luna. ¿Cuántas juntó el martes y el jueves?", "7 + 12 = 19", "7 and 12"),
        ("¿Cuántas tapas juntó el Equipo Luna en total?", "4 más 5 son 9", "not about 4"),
        ("¿Cuántas juntaron los dos equipos el jueves?", "12 más 9 son 21", "not about 9"),
    ],
)
async def test_a_right_sum_of_other_bars_is_told_as_just_that(line, turn, stray):
    told, marks = await checked(turn, line)

    assert told.startswith("Verified in code, exactly. Right: ")
    assert BESIDE in told and stray in told and RIGHT_NOW not in told
    assert "never that the answer is right" in told and marks == 0


async def test_the_tutor_reads_the_bars_it_asked_about_and_not_its_own_misreading():
    told, _ = await checked(OTHERS, MISREAD)

    assert "Miércoles: Equipo Sol (orange) 9; Jueves: Equipo Sol (orange) 12" in told


@pytest.mark.parametrize(
    ("line", "turn"),
    [
        (BOTH_DAYS, "9 más 12 son 21"),
        (BOTH_DAYS, "Veintiuno, porque doce más nueve son veintiuno"),
        ("¿Cuántas tapas más juntó el Equipo Sol que el Equipo Luna el jueves?", "12 − 5 = 7"),
        ("¿Cuántas tapas juntaron los dos equipos el jueves?", "12 más 5 son 17"),
        (
            "¿Cuántas tapas juntó el Equipo Sol entre el lunes y el martes?",
            "7 más 4 son 11",
        ),
        # The student reads the chart better than the tutor did.
        (MISREAD, "No, el jueves juntó más. 9 más 12 son 21"),
    ],
)
async def test_a_right_sum_of_the_bars_asked_about_is_still_told_and_marked(line, turn):
    told, marks = await checked(turn, line)

    assert RIGHT_NOW in told and BESIDE not in told and marks == 1


@pytest.mark.parametrize(
    ("line", "turn"),
    [
        # The numbers the tutor asked for, though the bar has another.
        (MISREAD, "9 más 5 son 14"),
        # A step, another way, the days between: code cannot tell.
        ("¿Cuántas tapas juntó el Equipo Sol del lunes al miércoles?", "16 más 4 son 20"),
        ("¿Cuántas tapas más juntó el Equipo Sol que el Equipo Luna el jueves?", "5 más 7 son 12"),
        ("¿Cuántas tapas juntó el Equipo Sol hasta el miércoles?", "4 más 7 son 11"),
        ("El jueves el Equipo Sol juntó 12. ¿Cuántas juntó en total?", "4 más 7 son 11"),
        # Its numbers, and not what it asks to do with them.
        (BOTH_DAYS, "9 por 12 son 108"),
        ("¿Cuántas le faltan al Equipo Sol el jueves para llegar a 20?", "20 menos 12 son 8"),
        # A story that changes a bar.
        ("El Equipo Sol juntó 12 el jueves y regaló 5. ¿Cuántas le quedan?", "12 menos 5 son 7"),
        ("Imagina que el Equipo Sol juntó 9 y 5 más. ¿Cuántas tiene?", "9 más 5 son 14"),
    ],
)
async def test_on_a_doubt_the_model_is_told_that_only_the_sum_was_checked(line, turn):
    told, marks = await checked(turn, line)

    assert ONLY_THE_SUM in told and RIGHT_NOW in told and BESIDE not in told and marks == 0


async def test_a_sum_that_goes_on_from_an_earlier_one_is_no_stranger():
    lines = (BOTH_DAYS, ">9 más 12 son 21", "¡Eso! Ahora junta el viernes. ¿Cuántas van?")
    told, _ = await checked("21 más 11 son 32", *lines)

    assert BESIDE not in told and RIGHT_NOW in told


@pytest.mark.parametrize(
    ("line", "turn", "beside"),
    [
        (STICKERS, "8 más 9 son 17", "8 and 6, not about 9"),
        (STICKERS, "Diez más seis son dieciséis", "8 and 6, not about 10"),
        (STICKERS.replace("Beto tiene 6", "Beto, 6"), "8 más 9 son 17", "8 and 6, not about 9"),
        # The numbers asked, whatever the way.
        (STICKERS, "8 más 6 son 14", ""),
        (STICKERS, "8 más 2 son 10 y 10 más 4 son 14", ""),
        # A number nobody said may be the right one.
        ("Ana compró 2 docenas y 6 huevos. ¿Cuántos huevos son en total?", "24 más 6 son 30", ""),
        ("Duró 2 horas y 30 minutos. ¿Cuántos minutos son en total?", "120 más 30 son 150", ""),
        ("Hay 3 cajas con 12 lápices cada una. ¿Cuántos hay en total?", "12 más 12 son 24", ""),
        ("Un rectángulo tiene lados de 8 y 6. ¿Cuánto suman todos?", "16 más 6 son 22", ""),
        # The question is of somebody else too.
        ("Beto tiene 8 y Caro 6. ¿Cuántas tienen Ana y Caro en total?", "10 más 6 son 16", ""),
    ],
)
async def test_with_no_chart_the_numbers_told_before_the_question_say_it(line, turn, beside):
    told, marks = await checked(turn, line, drawn=None)

    assert (BESIDE in told) is bool(beside) and beside in told and marks == 0
    assert (RIGHT_NOW in told) is not bool(beside)


async def test_so_it_is_in_english():
    line = "Team Sun collected 9 caps on Wednesday and 5 on Thursday. How many caps is that in all?"
    told, _ = await checked("Twelve plus five is seventeen", line, drawn=CAPS, language="en")
    assert BESIDE in told and "not about 5" in told

    line = "How many caps did Team Sun collect on Wednesday and Thursday?"
    told, marks = await checked("9 plus 12 is 21", line, drawn=CAPS, language="en")
    assert RIGHT_NOW in told and marks == 1

    line = "Ben has 8 stickers and Ana has 6. How many stickers do they have in all?"
    told, _ = await checked("9 plus 6 is 15", line, drawn=None, language="en")
    assert "8 and 6, not about 9" in told


# --- the reply ---------------------------------------------------------------------


async def test_a_reply_that_sends_them_back_to_the_chart_is_said_as_written():
    # It was replaced by «Sí, está bien: 12 más 5 es 17.»: with no number said
    # before, any right sum was taken for the answer.
    tutor, screen = await over(TEAMS, BOTH_DAYS)
    back = "Todavía no. Mira otra vez el jueves del Equipo Sol."

    assert words(await asked(tutor, Session(), Model(back), OTHERS)) == back
    assert screen.told == []


@pytest.mark.parametrize(
    "turn",
    # Of other bars, and one that only the model can tell.
    [OTHERS, "9 por 12 son 108"],
)
async def test_no_reply_has_to_say_that_such_a_sum_is_the_answer(turn):
    tutor, screen = await over(TEAMS, BOTH_DAYS)
    on = "Mira otra vez el jueves del Equipo Sol."
    model = Model(on)

    assert words(await asked(tutor, Session(), model, turn)) == on
    assert len(model.asked) == 1 and tutor._turn.to_tell is None and screen.told == []


@pytest.mark.parametrize("turn", ["9 más 12 son 21", OTHERS])
async def test_a_chart_the_screen_has_yet_to_change_is_not_what_was_asked_about(turn):
    tutor, screen = await over(TEAMS, BOTH_DAYS)
    tutor._owed = _Owed(tutor._turn, {"clear": True})

    await spoken(tutor, Session(), turn)

    told = calls_in(tutor.chat_ctx)[-1].output
    assert ONLY_THE_SUM in told and BESIDE not in told
    assert tutor._turn.to_tell is None and screen.told == []


async def test_a_right_answer_cannot_be_refused():
    tutor, screen = await over(TEAMS, BOTH_DAYS)

    said = words(await asked(tutor, Session(), Model("Todavía no."), "9 más 12 son 21"))

    assert said == f"Sí, está bien: 9 más 12 es 21. {LINES['es']['over'][1]}"
    assert len(screen.told) == 1


# --- an exercise open --------------------------------------------------------------


async def test_a_right_sum_beside_the_open_exercise_is_told_and_is_no_try():
    exercise = OpenExercise(4, "9 + 5")
    tutor, screen = await over(None, "¿Cuántas tapas son 9 más 5?", exercise=exercise)

    await spoken(tutor, Session(), OTHERS)

    call, output = calls_in(tutor.chat_ctx)
    assert call.name == "check_answer" and "9 and 5, not about 12" in output.output
    # The platform judges the exercise: it was asked nothing, and still can be.
    assert tutor._checker.calls == [] and tutor._checker.exercise == exercise
    assert tutor.turn_check.told is None and screen.told == []


@pytest.mark.parametrize(
    ("line", "turn", "exercise"),
    [
        # A question that finds the level says nothing of right or wrong.
        ("¿Cuánto es 9 más 5?", OTHERS, OpenExercise(4, "9 + 5", probe=True)),
        # A step of it, with its own numbers.
        ("¿Cuánto es 25 + 3 × 2?", "3 x 2 = 6", OpenExercise(4, "25 + 3 * 2")),
    ],
)
async def test_nothing_is_told_of_a_step_nor_of_a_question_that_finds_the_level(
    line, turn, exercise
):
    assert await checked(turn, line, drawn=None, exercise=exercise) == ("", 0)


async def test_a_step_with_the_numbers_the_tutor_split_it_in_is_not_beside_it():
    line, exercise = "Parte el 47 en 40 y 7. ¿Cuánto da?", OpenExercise(4, "47 * 36")
    told, _ = await checked("40 x 36 = 1440", line, drawn=None, exercise=exercise)

    assert "Right: 40 × 36 = 1440." in told and RIGHT_NOW in told and BESIDE not in told


# --- what is read ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("asked_for", "told"),
    [
        (STICKERS, "8 and 6"),
        ("Hoy leyó 8, ayer 6 y antes 4. ¿Cuántas son en total?", "8, 6 and 4"),
        ("Va una de dos pasos: Ana tiene 8 y Beto 6. ¿Cuántas tienen en total?", "8 and 6"),
        # Not a total, not all of it, or said of what was just right.
        ("Ana tiene 8 y Beto 6. ¿Cuántas más tiene Ana?", None),
        ("¡Muy bien, 8 y 6! ¿Cuánto suman los otros dos en total?", None),
        ("Ana tiene 8. ¿Cuántas tiene en total?", None),
        ("Ana tiene 8 y Beto 6.", None),
        ("8 + 6 = 14. ¿Cuántas son en total?", None),
    ],
)
def test_the_numbers_of_a_total_are_those_told_right_before_it(asked_for, told):
    found = claims.asked_in_all(asked_for, "es")

    assert (found and found.told) == told


def test_the_numbers_of_a_drawing_are_not_its_words():
    assert claims.numbers_in(CAPS) == "9 ; 9 ; 12 ; 5"
    assert claims.numbers_in({"kind": "steps", "lines": ["7 x 36"], "open": True}) == ""
    assert claims.numbers_in(None) == ""
