"""Asked what the bars of a chart come to, or how many more one has, the student gives
another number: «Son treinta». Code said nothing, and the model alone could tell them that
it was right. It is told now that the number was not checked, and never that it is wrong:
the question may have meant other bars. Every chart and turn here is invented."""

import pytest
from test_a_right_sum_of_other_numbers import RIGHT_NOW, checked, over
from test_a_step_is_not_the_answer import not_checked
from test_a_total_from_monday_to_friday import OVER_AGAIN, TEAMS, turn_over
from test_what_answers_the_exam import ITS_OWN, THE_EXAMS, asked_over_the_chart, told

# The orange bars come to 32, the blue ones to 20, and the two of Thursday to 15.
WEEK = {
    "es": "¿Cuánto suman las cinco barras naranjas, de lunes a viernes?",
    "en": "How much do the five orange bars add up to, from Monday to Friday?",
}
BOTH = {
    "es": "¿Cuántas latas juntaron en total los dos equipos el jueves?",
    "en": "How many cans did the two teams collect in all on Thursday?",
}
# On Wednesday, 9 and 2.
MORE = {
    "es": "¿Cuántas latas más juntó el Equipo A que el Equipo B el miércoles?",
    "en": "How many more cans did Team A collect than Team B on Wednesday?",
}


def note(answer):
    """All that the model reads of the turn: no fact, and nothing right or wrong."""
    return not_checked(answer).strip()


@pytest.mark.parametrize(
    ("language", "line", "turn", "answer"),
    [
        ("es", WEEK, "Son treinta en total", "30"),
        ("es", WEEK, "treinta", "30"),
        ("es", WEEK, "31", "31"),
        # Some of them, and those of the other team.
        ("es", WEEK, "25", "25"),
        ("es", WEEK, "20", "20"),
        ("en", WEEK, "It's thirty in all", "30"),
        ("en", WEEK, "31", "31"),
        ("es", BOTH, "Son treinta", "30"),
        ("es", BOTH, "30 latas", "30"),
        ("es", BOTH, "creo que son 30", "30"),
        ("es", BOTH, "los dos juntaron 30", "30"),
        ("es", BOTH, "me salió 30", "30"),
        ("es", BOTH, "sumé todo y me da treinta", "30"),
        ("es", BOTH, "la respuesta es 30", "30"),
        ("es", BOTH, "No, son 30", "30"),
        ("es", BOTH, "son 30 porque sumé todo", "30"),
        ("es", BOTH, "16,5", "16,5"),
        # They ask whether it is, which is when it would be told right.
        ("es", BOTH, "¿30?", "30"),
        ("es", BOTH, "30, ¿no?", "30"),
        ("es", BOTH, "30. ¿Está bien?", "30"),
        ("es", BOTH, "30. ¿Y el viernes?", "30"),
        ("en", BOTH, "It's thirty", "30"),
        ("en", BOTH, "30 cans", "30"),
        ("en", BOTH, "I got 30", "30"),
        ("en", BOTH, "the answer is 30", "30"),
        ("en", BOTH, "30, right?", "30"),
        ("es", MORE, "seis", "6"),
        ("es", MORE, "seis latas más", "6"),
        ("es", MORE, "ganó por 6", "6"),
        ("es", MORE, "la diferencia es 6", "6"),
        ("es", MORE, "el Equipo A juntó 6 más", "6"),
        ("en", MORE, "six more", "6"),
        ("en", MORE, "Team A got 6 more", "6"),
        # They add the two in place of comparing them.
        ("es", MORE, "11", "11"),
        ("es", MORE, "son once", "11"),
        ("es", MORE, "me salió 11", "11"),
        ("es", MORE, "entonces son 11", "11"),
        ("es", MORE, "once latas más", "11"),
        ("es", MORE, "hay 11 más", "11"),
        ("es", MORE, "la diferencia es 11", "11"),
        ("es", MORE, "11 porque sumé", "11"),
        ("en", MORE, "eleven", "11"),
        ("en", MORE, "I added them and got 11", "11"),
        ("en", MORE, "11 more", "11"),
    ],
)
async def test_another_number_is_told_as_not_checked(language, line, turn, answer):
    said, check, times = await turn_over(TEAMS[language], language, line[language], turn)

    assert check == note(answer)
    assert (said, times) == (OVER_AGAIN[language], 1)


async def test_it_marks_nothing_and_tells_the_platform_nothing():
    tutor, screen = await over(TEAMS["es"], BOTH["es"])

    assert await told(tutor, "Son treinta") == note("30")
    assert screen.told == [] and tutor._checker.calls == []
    assert tutor._turn.verified.facts == () and tutor._turn.reported == ()


async def test_so_it_is_the_second_time_and_the_right_one_is_told_right():
    before = (BOTH["es"], ">Son treinta", f"Mira otra vez las barras del jueves. {BOTH['es']}")

    assert await checked("Entonces 16", *before, drawn=TEAMS["es"]) == (note("16"), 0)

    check, marks = await checked("Son quince", *before, drawn=TEAMS["es"])
    assert "Right: 8 + 7 = 15." in check and RIGHT_NOW in check and marks == 1


@pytest.mark.parametrize(
    ("language", "line", "turn"),
    [
        # In doubt.
        ("es", BOTH, "30 o 32"),
        ("es", BOTH, "no sé, 30"),
        ("es", BOTH, "casi 30"),
        ("es", BOTH, "30 y algo"),
        ("es", BOTH, "no sé"),
        ("en", BOTH, "30 or 32"),
        ("en", BOTH, "maybe 30"),
        ("en", BOTH, "about 30"),
        # Denied, or taken back.
        ("es", BOTH, "no son 30"),
        ("es", BOTH, "no me da 30"),
        ("es", BOTH, "30, no, 32"),
        ("es", BOTH, "30, creo que no"),
        ("es", BOTH, "30, me equivoqué"),
        ("en", BOTH, "not 30"),
        # A count under way.
        ("es", WEEK, "llevo 17"),
        ("es", WEEK, "voy por 17"),
        ("es", WEEK, "hasta ahora 17"),
        ("es", WEEK, "17 y sigo contando"),
        ("es", WEEK, "17 y falta el viernes"),
        ("es", BOTH, "10, 20, 30"),
        ("en", WEEK, "I have 17 so far"),
        # Of a bar, or of one that adds up to it.
        ("es", BOTH, "8"),
        ("es", BOTH, "son 7"),
        ("es", WEEK, "nueve"),
        ("es", MORE, "9"),
        ("en", BOTH, "8"),
        # What the two come to, said for what it is or on the way to how many more.
        ("es", MORE, "entre los dos son 11"),
        ("es", MORE, "son 11 en total"),
        ("es", MORE, "el total es 11"),
        ("es", MORE, "el miércoles hay 11"),
        ("es", MORE, "el miércoles juntaron 11"),
        ("es", MORE, "primero 11"),
        ("es", MORE, "once y ahora resto"),
        ("es", MORE, "son 11 y luego le quito"),
        ("en", MORE, "together they have 11"),
        ("en", MORE, "the total is 11"),
        ("en", MORE, "there are 11 cans"),
        ("en", MORE, "11 and now I subtract"),
        ("es", MORE, "6 menos"),
        # Of something else.
        ("es", BOTH, "tengo 30 años"),
        ("es", BOTH, "dame 30 segundos"),
        ("es", BOTH, "dijiste 30"),
        ("en", BOTH, "30 minutes"),
    ],
)
async def test_nothing_is_told_of_one_that_is_not_plainly_their_answer(language, line, turn):
    check, marks = await checked(turn, line[language], drawn=TEAMS[language], language=language)

    assert check == "" and marks == 0


@pytest.mark.parametrize(
    "line",
    [
        # Three ways to read it.
        "¿Cuántas latas juntó el Equipo A entre el lunes y el jueves?",
        # Not plain which bars, or what of them.
        "¿Cuánto suman las tres primeras barras naranjas?",
        "¿Cuántas latas juntó el Equipo A de lunes a viernes sin el jueves?",
        "¿Cuántas latas juntó el Equipo A en promedio de lunes a viernes?",
        "El Equipo A regaló 2 latas. ¿Cuántas latas juntó de lunes a viernes?",
        "¿Por cuánto ganó el Equipo A de lunes a miércoles?",
    ],
)
async def test_nor_when_the_question_may_ask_for_something_else(line):
    assert await checked("Son veinticuatro", line, drawn=TEAMS["es"]) == ("", 0)


@pytest.mark.parametrize(
    ("turn", "fact"),
    [
        ("8 más 7 son 30", "Wrong: 8 + 7 = 30."),
        ("20 más 10 son 30", "Right: 20 + 10 = 30."),
    ],
)
async def test_a_sum_they_state_is_told_as_it_was(turn, fact):
    check, _ = await checked(turn, BOTH["es"], drawn=TEAMS["es"])

    assert check.startswith(f"Verified in code, exactly. {fact}") and note("30") not in check


# --- in a session over their exam --------------------------------------------------


@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN)
@pytest.mark.parametrize(("line", "turn", "answer"), [(BOTH, "30", "30"), (MORE, "6 más", "6")])
async def test_so_it_is_of_what_the_tutor_asks_of_its_own(where, line, turn, answer):
    tutor, marked = await asked_over_the_chart(where, line["es"])
    before = len(marked)

    assert await told(tutor, turn) == note(answer) and len(marked) == before


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS)
@pytest.mark.parametrize(("line", "turn"), [(BOTH, "30"), (MORE, "6 más")])
async def test_nothing_is_told_while_the_exams_question_waits(where, line, turn):
    tutor, marked = await asked_over_the_chart(where, line["es"])
    before = len(marked)

    assert await told(tutor, turn) == "" and len(marked) == before
