"""An exercise is over once the tutor has told its result to be right and asks something else,
though the platform has it open still: what the student says then is no answer to it. A right
answer to the next question was told wrong so, twice running. And one way it was left open: the
number they take back beside their result («es 5, no 12») left the whole turn unread.
Every number, name and chart here is invented."""

from unittest.mock import AsyncMock

import pytest
from test_a_number_passed_over_in_a_count import Judge
from test_answer_to_the_exercise_asked_last import WRONG, checked
from test_backing import Model, step, words
from test_bars_after_a_story import after
from test_checks import calls_in, spoken
from test_review import BOXES
from test_right_answer import Screen
from test_tutor import ALLOW, ScriptedGates, Session, tool
from test_what_answers_the_exam import ITS_OWN, asked_an_exercise, told

from aule_agent import answers, board_refresh
from aule_agent.tutor import RIGHT_IN_THE_EXAM, UNCHECKED, OpenExercise, Tutor

MINUS = OpenExercise(7, "9 - 4")
ASKS = {
    "es": "Revisa la resta: 9 menos 4, ¿cuánto da?",
    "en": "Check the subtraction: what is 9 minus 4?",
}
# Right, in words that code does not take for an answer.
UNREAD = {
    "es": "ah ya vi, eran los 5 y no los 12 que dije",
    "en": "oh I see, it was the 5 and not the 12 I said",
}
TOLD = {"es": "¡Correcto, 5 libros más!", "en": "That's right, 5 more books!"}
NEXT = {
    ("es", "no number"): "Ahora, ¿cuántos libros leyó Ana en marzo?",
    ("es", "an ordinal"): "Ahora, ¿cuántos libros leyó el 6.º en marzo?",
    ("en", "no number"): "Now, how many books did Ana read in March?",
    ("en", "an ordinal"): "Now, how many books did the 6th grade read in March?",
}


# --- the number they take back -----------------------------------------------------


# Regression: #1054.
@pytest.mark.parametrize(
    ("language", "turn"),
    [
        ("es", "ah cierto, 9 menos 4 es 5, no 12"),
        ("es", "5, no 12"),
        ("es", "es 5, no 12"),
        ("es", "Son 5 libros, no 12 libros."),
        ("es", "cinco, no doce"),
        ("es", "es 5 y no 12"),
        ("en", "oh right, 9 minus 4 is 5, not 12"),
        ("en", "5, not 12"),
        ("en", "it's 5, not 12"),
    ],
)
def test_their_answer_is_the_number_they_keep(language, turn):
    reading = answers.to_check(turn, "9 - 4", language, ASKS[language], ASKS[language])
    assert reading.kind == "answer"
    assert "5" in reading.said and "12" not in reading.said


@pytest.mark.parametrize(
    "turn",
    [
        # «12, no, 5» is heard the same, and then the 5 is their answer.
        "es 12, no 5",
        "6, no 12",
        "5, no 12, no 13",
        "¿es 5, no 12?",
        "5, no 12 menos 4",
        "5 o 12",
    ],
)
def test_in_doubt_of_which_they_keep_the_model_judges_it(turn):
    assert answers.to_check(turn, "9 - 4", "es", ASKS["es"], ASKS["es"]).kind == "left"


# --- told right, and something else asked ------------------------------------------


@pytest.mark.parametrize(
    ("language", "expression", "lines"),
    [
        *(
            (language, "9 - 4", (UNREAD[language], f"{TOLD[language]} {asks}"))
            for (language, _), asks in NEXT.items()
        ),
        # Without its number, with the operation said again, and in one sentence.
        ("es", "9 - 4", ("ya, son 5 libros", "¡Eso es! Mira marzo. ¿Cuántos leyó Ana?")),
        ("es", "9 - 4", ("5", "¡Muy bien! 9 menos 4 es 5. Ahora, ¿cuántos leyó Ana?")),
        ("es", "9 - 4", ("5", "Correcto, son 5, no 12; y Ana, ¿cuántos leyó en marzo?")),
        ("en", "9 - 4", ("5", "Right, 5 more, now how many did Ana read in March?")),
        ("es", "6 - 3", ("da 3", "¡Correcto, 6 menos 3 es 3! ¿Cuántos leyó Ana?")),
        # In a later line, and a question after that one.
        ("es", "9 - 4", ("5", "¡Exacto, 5!", "ya", "¿Cuántos libros leyó Ana?")),
        ("es", "9 - 4", ("5", "¡Exacto, 5! ¿Y Ana?", "3", "Mira bien. ¿Hasta dónde llega?")),
        # Its very numbers, in another operation.
        ("es", "9 - 4", ("5", "¡Exacto, 5! Ahora, ¿cuánto es 9 más 4?")),
    ],
)
def test_it_is_over_once_its_result_is_told_and_another_thing_asked(language, expression, lines):
    said = [(at % 2 == 0, line) for at, line in enumerate(lines)]
    assert board_refresh.left_behind(expression, said, language, posed=ASKS[language])


@pytest.mark.parametrize(
    ("expression", "lines"),
    [
        # The same question again, and nothing asked.
        ("9 - 4", ("12", "Casi. ¿Cuántos libros más son?")),
        ("9 - 4", ("5", "¡Bien! Otra vez: ¿cuánto es 9 menos 4?")),
        ("9 - 4", ("5", "¡Muy bien! Si tienes 9 y quitas 4, ¿cuánto te queda?", "5", "¿Seguro?")),
        ("9 - 4", ("5", "¡Correcto, 5 libros más!")),
        ("9 - 4", ("5", "¡Exacto! ¿Y Ana?", "3", "Volvamos a la de antes. ¿Cuánto era?")),
        # The result of a step, and praise of something that is not the result.
        ("25 + 3 * 2", ("3 por 2 es 6", "¡Correcto, 6! ¿Y cuánto te da todo?")),
        ("25 + 3 * 2", ("6", "¡Muy bien! Ahora súmale lo otro. ¿Cuánto da?")),
        ("9 - 4", ("voy a restar", "¡Muy bien! ¿Cuánto te da?")),
        ("6 - 3", ("quito 3", "¡Muy bien, quitas 3! ¿Cuánto te queda?")),
        # Another number taken, and the right one doubted.
        ("9 - 4", ("12", "¡Correcto, 12! ¿Y Ana?")),
        ("9 - 4", ("5", "Muy bien pensado, pero no es 5. ¿Cuánto es?")),
        ("9 - 4", ("5", "Muy bien, pero revisa. ¿Cuánto es?")),
    ],
)
def test_it_is_open_still_while_the_tutor_is_on_it(expression, lines):
    said = [(at % 2 == 0, line) for at, line in enumerate(lines)]
    assert not board_refresh.left_behind(expression, said, "es", posed=ASKS["es"])


# Regression: #1054. The check after the gates sent it with no number in the question, and the
# model's own with an ordinal.
@pytest.mark.parametrize(("language", "asks"), NEXT, ids=" ".join)
async def test_the_next_answer_is_not_judged_against_it(language, asks):
    lines = (ASKS[language], UNREAD[language], f"{TOLD[language]} {NEXT[language, asks]}")
    answer = await checked("7", *lines, language=language, exercise=MINUS)
    assert answer == (UNCHECKED, [], [])


async def test_a_result_they_give_for_it_again_is_still_the_platforms():
    lines = (ASKS["es"], UNREAD["es"], f"{TOLD['es']} {NEXT['es', 'no number']}")
    said = "espera, 9 menos 4 es 6"
    answer, _, asked = await checked(said, *lines, exercise=MINUS, passed="6")
    assert answer == WRONG and [kind for kind, _ in asked] == ["answer"]


# --- the whole conversation --------------------------------------------------------

BOOKS = {
    "kind": "bar_chart",
    "title": "Libros leídos",
    "series": ["5.º grado", "6.º grado"],
    "bars": [
        {"label": "Enero", "values": [9, 4]},
        {"label": "Febrero", "values": [3, 8]},
        {"label": "Marzo", "values": [2, 7]},
    ],
}


class Platform(Judge):
    """One with nothing to say of an answer when no exercise is open."""

    async def answer(self, said):
        return None if self.exercise is None else await super().answer(said)


async def turn_of(tutor, theirs, reply, passed=None):
    """A turn of the student and the reply to it, as they join the conversation, with what
    the model read: of the turn, and of its own check when it ``passed`` an answer."""
    before = len(calls_in(tutor.chat_ctx))
    await spoken(tutor, Session(), theirs)
    await after(tutor, f">{theirs}")
    read = [
        item.output
        for item in calls_in(tutor.chat_ctx)[before:]
        if item.type == "function_call_output"
    ]
    if passed is not None:
        read.append(await tool(tutor, "check_answer")({"said": passed}))
    said = words(await step(tutor, Model(*[reply] * 2), tutor.chat_ctx.copy()))
    await after(tutor, said)
    return said, " ".join(read)


# Regression: #1054.
@pytest.mark.parametrize(
    "theirs", ["ah cierto, 9 menos 4 es 5, no 12", UNREAD["es"]], ids=["read", "not read"]
)
@pytest.mark.parametrize("asks", ["no number", "an ordinal"])
async def test_a_right_answer_after_one_already_solved_is_not_told_wrong(theirs, asks):
    checker, screen = Platform(posed="Ask it and wait."), Screen()
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 12),
        checker=checker,
        show=AsyncMock(return_value=None),
        right=screen,
    )
    tutor._showing, tutor._drawn = "bar_chart", BOOKS
    await after(tutor, "¿Cuántos libros más leyó el 5.º que el 6.º en enero?")

    said, _ = await turn_of(tutor, "creo que 12", ASKS["es"])
    assert said == ASKS["es"] and checker.exercise.expression == "9 - 4"

    goes_on = f"{TOLD['es']} {NEXT['es', asks]}"
    said, _ = await turn_of(tutor, theirs, goes_on)
    assert said == goes_on
    if theirs != UNREAD["es"]:
        # Code found it right, and the exercise is closed.
        assert checker.exercise is None and len(screen.told) == 1
    tries = [call for call in checker.calls if call[0] == "answer"]

    # Each turn is read after the gates, and checked by the model too.
    for theirs_now, reply in (("7", "Mira bien la barra. ¿Hasta dónde llega?"), ("7", "¡Sí!")):
        _, read = await turn_of(tutor, theirs_now, reply, passed="7")
        assert "Not yet" not in read and "Wrong" not in read
    assert [call for call in checker.calls if call[0] == "answer"] == tries


# --- in a session over an exam -----------------------------------------------------


# Regression: #1054.
@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
@pytest.mark.parametrize("asks", ["no number", "an ordinal"])
async def test_so_it_is_in_a_session_over_an_exam(where, asks):
    tutor, _ = await asked_an_exercise(where, ASKS["es"], MINUS, judged=WRONG)
    await after(tutor, f">{UNREAD['es']}", f"{TOLD['es']} {NEXT['es', asks]}")

    assert await told(tutor, "7") == ""
    assert await tool(tutor, "check_answer")({"said": "7"}) == UNCHECKED
    assert tutor._checker.calls == []


async def test_the_exams_own_question_has_its_rule_with_one_already_solved():
    where = ((BOXES,), ())
    tutor, marked = await asked_an_exercise(where, ASKS["es"], MINUS, judged=WRONG)
    await after(tutor, f">{UNREAD['es']}", f"{TOLD['es']} {BOXES.text}")

    assert RIGHT_IN_THE_EXAM in await told(tutor, "24")
    assert tutor._checker.calls == [] and len(marked) == 1


async def test_a_step_of_the_exams_question_is_open_still():
    where = ((BOXES,), ())
    tutor, _ = await asked_an_exercise(where, ASKS["es"], MINUS, judged=WRONG)
    await after(tutor, ">12", "Casi. ¿Cuántos son?")

    assert WRONG in await told(tutor, "6")
    assert tutor._checker.calls == [("answer", "6")]
