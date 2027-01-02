"""What the tutor asked last decides what an answer is for. With 58 + 27 open and «5 más 2, más
la que llevas. ¿Cuánto da?» asked, 8 is right: it was judged against the 85 of the whole exercise,
and the student heard «Casi». A step that code cannot work out is never told wrong. Every number
and line here is invented."""

import pytest
from test_answer_to_the_exercise_asked_last import WRONG, Marks
from test_checks import calls_in, spoken
from test_own_arithmetic import tutor_with
from test_tutor import Session, tool

from aule_agent.tutor import UNCHECKED, OpenExercise

SUM, LESS = OpenExercise(7, "58 + 27"), OpenExercise(7, "52 - 27")
POSED = {
    (SUM, "es"): "¿Cuánto es 58 más 27?",
    (SUM, "en"): "What is 58 plus 27?",
    (LESS, "es"): "¿Cuánto es 52 menos 27?",
    (LESS, "en"): "What is 52 minus 27?",
}
TENS = {
    "es": "5 más 2, más la que llevas. ¿Cuánto da?",
    "en": "5 plus 2, plus the one you carried. How much is it?",
}
NO_IDEA = {"es": "no sé", "en": "I don't know"}


async def checked(said, *lines, language="es", exercise=SUM, passed=None, judged=WRONG):
    """What the model reads when it checks ``said`` after these ``lines``, the tutor's last,
    what code had told it, and the answers that the platform was asked about."""
    checker = Marks(exercise, judged)
    before = (POSED[exercise, language], NO_IDEA[language])
    tutor = await tutor_with(*before, *lines, checker=checker, language=language)
    turn_ctx, _ = await spoken(tutor, Session(), said)
    in_code = [item.output for item in calls_in(turn_ctx) if item.type == "function_call_output"]
    told = await tool(tutor, "check_answer")({"said": passed or said})
    return told, in_code, [given for name, given, *_ in checker.calls if name == "answer"]


@pytest.mark.parametrize(
    ("language", "said", "passed"),
    [
        ("es", "8", None),
        ("es", "ocho", "8"),
        ("es", "me sale 8", "8"),
        ("en", "8", None),
        ("en", "It's eight", "8"),
    ],
)
async def test_what_they_carry_is_in_the_sum_asked(language, said, passed, caplog):
    caplog.set_level("INFO")
    told, in_code, asked = await checked(said, TENS[language], language=language, passed=passed)
    assert asked == [] and in_code == [told]
    assert "Right: 5 + 2 + 1 = 8." in told and "Wrong" not in told
    assert "wrong answer told" not in caplog.text


# As it was heard: with the 5 and the 2 named before, the line asked no other exercise.
@pytest.mark.parametrize(("said", "verdict"), [("8", "Right"), ("9", "Wrong")])
async def test_so_it_is_once_the_units_are_done(said, verdict):
    before = (
        "¿Cuánto es 8 más 7?",
        "15",
        "¡Muy bien! Escribes el 5. ¿Qué sumas ahora?",
        "las decenas",
    )
    told, in_code, asked = await checked(said, *before, TENS["es"])
    assert f"{verdict}: 5 + 2 + 1 = {said}." in told and in_code == [told] and asked == []


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("said", ["9", "7"])
async def test_a_wrong_one_is_told_wrong_as_that_step(language, said):
    told, in_code, asked = await checked(said, TENS[language], language=language)
    assert f"Wrong: 5 + 2 + 1 = {said}." in told and "Right" not in told
    assert asked == [] and in_code == [told]


@pytest.mark.parametrize(
    ("language", "said"),
    [("es", "85"), ("en", "85"), ("es", "58 más 27 es 85"), ("en", "58 plus 27 is 85")],
)
async def test_the_whole_exercise_said_there_is_its_answer(language, said):
    told, in_code, asked = await checked(said, TENS[language], language=language, judged="Correct.")
    assert len(asked) == 1 and told == "Correct." and in_code == ["Correct."]


async def test_a_wrong_result_they_give_for_the_whole_there_is_told_wrong():
    told, _, asked = await checked("no, 58 más 27 es 75", TENS["es"], passed="75")
    assert told == WRONG and asked == ["75"]


async def test_a_right_sum_short_of_what_they_carry_does_not_answer_it():
    told, in_code, asked = await checked("5 + 2 = 7", TENS["es"])
    assert "Right: 5 + 2 = 7. Only the sum was checked" in told and in_code == [told]
    assert asked == []


@pytest.mark.parametrize(
    ("language", "exercise", "asks", "said"),
    [
        ("es", SUM, "Empecemos por las unidades. ¿Cuánto es 8 más 7?", "15"),
        ("es", SUM, "Son 15. ¿Qué escribes en las unidades?", "5"),
        ("es", SUM, "8 más 7 son 15. ¿Qué número pones abajo?", "el 5"),
        ("es", SUM, "Muy bien, 15. ¿Cuánto llevas?", "1"),
        ("es", SUM, "¿Cuántas llevas a las decenas?", "llevo 1"),
        ("es", SUM, "Ahora suma las decenas. ¿Cuánto te da?", "8"),
        ("es", SUM, "¿Cuánto es 50 más 20, más la que llevas?", "80"),
        ("es", SUM, "5 más 2 son 7, y falta la que llevas. ¿Cuánto da?", "8"),
        ("en", SUM, "Start with the ones. What is 8 plus 7?", "15"),
        ("en", SUM, "That makes 15. What do you write in the ones place?", "5"),
        ("en", SUM, "Good, 15. How much do you carry?", "1"),
        ("en", SUM, "Now add the tens. How much is it?", "8"),
        ("es", LESS, "Pides una prestada. ¿Cuánto es 12 menos 7?", "5"),
        ("es", LESS, "5 menos 2, menos la que prestaste. ¿Cuánto da?", "2"),
        ("es", LESS, "Al 2 no le puedes quitar 7. ¿Cuánto pides prestado?", "1"),
        ("es", LESS, "¿Qué escribes en las decenas?", "2"),
        ("en", LESS, "5 minus 2, minus the one you borrowed. What is it?", "2"),
        ("en", LESS, "What do you write in the tens place?", "2"),
    ],
)
async def test_so_is_any_step_of_the_columns(language, exercise, asks, said):
    told, in_code, asked = await checked(said, asks, language=language, exercise=exercise)
    assert asked == [] and in_code == [told]
    assert "Right: " in told and "Wrong" not in told


@pytest.mark.parametrize(
    ("language", "exercise", "asks", "said"),
    [
        # No column of it has these, or nobody knows which one it is.
        ("es", SUM, "5 más 3, más la que llevas. ¿Cuánto da?", "9"),
        ("es", OpenExercise(7, "24 * 36"), "2 por 6, más la que llevas. ¿Cuánto da?", "14"),
        ("es", OpenExercise(7, "3.50 + 2.80"), "3 más 2, más la que llevas. ¿Cuánto da?", "6"),
        ("es", OpenExercise(7, "358 + 267"), "¿Cuánto llevas?", "2"),
        # It may be what they write, or the sum with what they carry.
        ("es", SUM, "¿Qué escribes en las unidades?", "15"),
        ("es", SUM, "¿Cuánto es 5 más 2?", "8"),
        ("es", SUM, "¿Cuántas decenas tiene el 58?", "4"),
        # Nor any other step that has numbers of its own.
        ("es", OpenExercise(7, "24 / 8"), "8 + 8 = 16. ¿Cuánto falta para 24?", "8"),
        ("en", SUM, "5 plus 3, plus the one you carried. How much is it?", "9"),
    ],
)
async def test_what_code_cannot_work_out_is_never_told_wrong(
    language, exercise, asks, said, caplog
):
    caplog.set_level("INFO")
    checker = Marks(exercise)
    tutor = await tutor_with("Mira.", "ya", asks, checker=checker, language=language)
    turn_ctx, _ = await spoken(tutor, Session(), said)
    read = [item.output for item in calls_in(turn_ctx) if item.type == "function_call_output"]
    read.append(await tool(tutor, "check_answer")({"said": said}))
    assert checker.calls == [] and not any("Wrong" in one or one == WRONG for one in read)
    assert "wrong answer told" not in caplog.text


# They insist, after a line that asks it again and names no number.
@pytest.mark.parametrize("again", ["Casi. Míralo otra vez. ¿Cuánto te da?", "¿Seguro?"])
async def test_who_insists_is_right_too(again):
    told, _, asked = await checked("8", TENS["es"], "8", again)
    assert asked == [] and "Right: 5 + 2 + 1 = 8." in told


@pytest.mark.parametrize(
    "asks",
    [
        "Casi. ¿Cuánto es 58 más 27?",
        "Ya tienes las unidades y las decenas. ¿Cuánto es en total?",
        "Vuelve a intentarlo. ¿Cuánto te da?",
    ],
)
async def test_the_exercise_asked_again_is_still_the_platforms(asks):
    told, _, asked = await checked("75", asks)
    assert told == WRONG and asked == ["75"]


async def test_a_step_gives_no_verdict_while_the_level_is_being_found():
    probe = OpenExercise(7, "58 + 27", probe=True)
    checker = Marks(probe, "Go on.")  # A miss would count against their level.
    tutor = await tutor_with(TENS["es"], checker=checker)
    turn_ctx, _ = await spoken(tutor, Session(), "8")
    assert calls_in(turn_ctx) == []
    assert await tool(tutor, "check_answer")({"said": "8"}) == UNCHECKED and checker.calls == []
