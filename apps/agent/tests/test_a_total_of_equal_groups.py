"""Asked aloud how many there are in so many groups of so many, the student says a number and
not the operation: «son 25», for 4 rows of 5. With no exercise open code said nothing, and the
model alone told them that it was right. Every number and problem here is invented."""

import pytest
from test_a_step_is_not_the_answer import not_checked
from test_a_wrong_sum_is_not_approved import approved
from test_checks import calls_in, spoken
from test_own_arithmetic import told_in, tutor_with
from test_right_answer import own_work
from test_tutor import Session
from test_what_answers_the_exam import ITS_OWN, THE_EXAMS, asked_over_the_chart

ROWS = {
    "es": "Hay 4 filas con 5 sillas cada una. ¿Cuántas sillas hay en total?",
    "en": "There are 4 rows with 5 chairs each. How many chairs are there in all?",
}
RIGHT = [
    ("es", "son 20"),
    ("es", "20"),
    ("es", "veinte"),
    ("es", "hay 20 sillas en total"),
    ("es", "me salió 20"),
    ("es", "no sé, creo que 20"),
    ("es", "¿son 20?"),
    ("es", "son 20, ¿no?"),
    ("es", "5, 10, 15, 20. son 20"),
    ("es", "4, 8, 12, 16, 20. son 20"),
    ("es", "5, 10, 15, 20"),
    ("es", "10 y 10 son 20"),
    ("es", "10, 15, 20"),
    ("en", "it's 20"),
    ("en", "twenty"),
    ("en", "there are 20 in all"),
    ("en", "5, 10, 15, 20. it's 20"),
    ("en", "is it 20?"),
]
WRONG = [
    ("es", "5, 10, 15, 20, 25. son 25", "25"),
    ("es", "4, 8, 12, 16, 20, 24. son 24", "24"),
    ("es", "son 25", "25"),
    ("es", "25", "25"),
    ("es", "veinticinco", "25"),
    ("es", "25 sillas", "25"),
    ("es", "creo que son 24", "24"),
    ("es", "me salió 25", "25"),
    ("es", "son 15", "15"),
    ("es", "hay 9 en total", "9"),
    ("en", "5, 10, 15, 20, 25. it's 25", "25"),
    ("en", "it's 25", "25"),
    ("en", "25 chairs", "25"),
    ("en", "I got 24", "24"),
    ("en", "there are 15 in all", "15"),
]
# It may be where their count is, they ask whether it is, or they are not sure.
NOT_CHECKED = [
    ("es", "15", "15"),
    ("es", "12", "12"),
    ("es", "15 sillas", "15"),
    ("es", "¿son 25?", "25"),
    ("es", "no sé, 25", "25"),
    ("es", "5, 10, 15, 20, 25", "25"),
    ("en", "15", "15"),
    ("en", "is it 25?", "25"),
    ("en", "maybe 25", "25"),
]
NO_ANSWER = [
    # A step of it.
    ("es", "5, 10"),
    ("es", "5, 10, 15"),
    ("es", "llevo 15"),
    ("es", "llevo 20"),
    ("es", "voy en 15"),
    ("es", "van 15 por ahora"),
    ("es", "15 y sigo contando"),
    ("es", "2 filas son 10"),
    ("en", "15 so far"),
    ("en", "I'm up to 15"),
    # How many groups, or how many in each.
    ("es", "4 filas"),
    ("es", "son 6 filas"),
    ("es", "6 en cada una"),
    ("es", "cada fila tiene 6"),
    ("es", "4"),
    ("es", "son 5"),
    ("en", "there are 6 rows"),
    ("en", "6 in each row"),
    # Of another number of things, and what is no answer.
    ("es", "con una fila más son 25"),
    ("es", "son 25 y falta una fila"),
    ("es", "25 o 20"),
    ("es", "70 y 50 son 20"),
    ("es", "-25"),
    ("es", "la 25"),
    ("es", "de 25 en 25"),
    ("es", "25 porque el lunes es más bajo que 30"),
    ("es", "el Equipo Sol juntó 25"),
    ("es", "casi 25"),
    ("es", "25, no, espera"),
    ("es", "no son 25"),
    ("es", "tengo 25 años"),
    ("es", "sí"),
    ("en", "with one more row it's 25"),
]


async def turn_over(language, said, *lines):
    tutor = await tutor_with(*(lines or (ROWS[language],)), language=language)
    turn_ctx, _ = await spoken(tutor, Session(), said)
    return tutor, turn_ctx


@pytest.mark.parametrize(("language", "said"), RIGHT)
async def test_the_total_is_verified(language, said):
    tutor, turn_ctx = await turn_over(language, said)

    assert "Right: 4 × 5 = 20." in told_in(turn_ctx)
    assert tutor._turn.verified.right and tutor._turn.verified.direct


@pytest.mark.parametrize(("language", "said", "number"), WRONG)
async def test_another_number_given_as_the_total_is_told_wrong(language, said, number):
    _, turn_ctx = await turn_over(language, said)

    told = told_in(turn_ctx)
    assert f"Wrong: 4 × 5 = {number}." in told and "Right" not in told


@pytest.mark.parametrize(("language", "said", "number"), NOT_CHECKED)
async def test_one_that_may_not_be_their_total_is_told_as_not_checked(language, said, number):
    tutor, turn_ctx = await turn_over(language, said)

    assert told_in(turn_ctx) == not_checked(number).strip()
    assert tutor._turn.verified.facts == () and tutor._turn.reported == ()


@pytest.mark.parametrize(("language", "said"), NO_ANSWER)
async def test_what_is_no_total_is_told_nothing(language, said):
    tutor, turn_ctx = await turn_over(language, said)

    assert calls_in(turn_ctx) == [] and tutor._turn.verified.facts == ()


@pytest.mark.parametrize(
    "line",
    [
        "¿Cuánto es 4 por 5?",
        "¡Muy bien! Ahora hay 4 filas de 5 puntos. ¿Cuántos puntos son en total?",
        "Cada fila tiene 5 sillas. Hay 4 filas. ¿Cuántas sillas hay?",
    ],
)
async def test_so_it_is_however_it_was_asked(line):
    _, turn_ctx = await turn_over("es", "son 25", line)
    assert "Wrong: 4 × 5 = 25." in told_in(turn_ctx)
    _, turn_ctx = await turn_over("es", "son 20", line)
    assert "Right: 4 × 5 = 20." in told_in(turn_ctx)


async def test_and_after_a_help_that_asks_nothing_else():
    lines = (ROWS["es"], "no sé", "Puedes contar de 5 en 5.")
    _, turn_ctx = await turn_over("es", "5, 10, 15, 20, 25. son 25", *lines)
    assert "Wrong: 4 × 5 = 25." in told_in(turn_ctx)


@pytest.mark.parametrize(
    "lines",
    [
        # The groups are others since they were told.
        (ROWS["es"], "ya", "Ahora quitamos una fila. ¿Cuántas sillas quedan?"),
        (ROWS["es"], "ya", "Traen 3 sillas más."),
        ("Hay 4 filas con 5 sillas cada una y se rompen 2. ¿Cuántas sillas sirven?",),
        # Something else is asked.
        (ROWS["es"], "no sé", "¿Cuántas sillas hay en 3 filas?"),
        (ROWS["es"], "no sé", "¿Cuántas filas hay?"),
        ("Hay 4 filas con 5 sillas cada una. ¿Cómo lo sabrías?",),
        ("Hay 4 filas con 5 sillas cada una. ¿Cuántas sillas hay en cada fila?",),
    ],
)
@pytest.mark.parametrize("said", ["son 25", "15"])
async def test_nothing_is_told_when_the_total_is_not_what_is_asked(lines, said):
    tutor, turn_ctx = await turn_over("es", said, *lines)

    assert calls_in(turn_ctx) == [] and tutor._turn.verified.facts == ()


@pytest.mark.parametrize(("language", "said", "number"), WRONG)
def test_no_reply_says_that_it_is_right(language, said, number):
    reply = {"es": f"¡Muy bien, son {number}!", "en": f"Yes, it's {number}!"}[language]

    assert approved(reply, ROWS[language], said, language=language)


@pytest.mark.parametrize("said", [said for language, said in RIGHT if language == "es"])
def test_a_reply_may_say_that_the_total_is_right(said):
    assert approved("¡Muy bien, son 20!", ROWS["es"], said) == []


async def test_the_screen_marks_the_right_one():
    _, screen = await own_work("son 20", ROWS["es"])
    assert len(screen.told) == 1
    for said in ("son 25", "15"):
        _, screen = await own_work(said, ROWS["es"])
        assert screen.told == []


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS.keys())
async def test_over_an_exam_its_own_questions_are_not_read_so(where):
    tutor, _ = await asked_over_the_chart(where, ROWS["es"])
    await spoken(tutor, Session(), "son 25")

    assert tutor._turn.verified.facts == () and tutor._turn.reported == ()


@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN.keys())
async def test_and_those_of_the_tutor_are(where):
    tutor, _ = await asked_over_the_chart(where, ROWS["es"])
    turn_ctx, _ = await spoken(tutor, Session(), "son 25")

    assert "Wrong: 4 × 5 = 25." in told_in(turn_ctx)
