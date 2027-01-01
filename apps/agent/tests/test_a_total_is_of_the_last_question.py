"""A total said alone answers what the tutor asked last. It was told right for being what the
product asked before it comes to: 18, for 5 rows of 3, after 2 rows of 9. The operation they
say with it is the one it is the result of. Every number and problem here is invented."""

import pytest
from test_a_wrong_sum_is_not_approved import approved
from test_backing import conversation
from test_checks import calls_in, spoken
from test_own_arithmetic import told_in, tutor_with
from test_review import BOXES, CAKE, reviewing
from test_tutor import Session

TWO_NINES = {
    "es": "Mira: hay 2 filas con 9 puntos cada una. ¿Cuántos puntos hay en total?",
    "en": "Look: there are 2 rows with 9 dots each. How many dots are there in all?",
}
THEIRS = {"es": "9 y 9, son 18. es 2 x 9", "en": "9 and 9, it's 18. it's 2 x 9"}
FIVE_THREES = {
    "es": "¡Muy bien! Ahora hay 5 filas con 3 puntos cada una. ¿Cuántos puntos hay en total?",
    "en": "Great! Now there are 5 rows with 3 dots each. How many dots are there in all?",
}
BEFORE = {language: (TWO_NINES[language], THEIRS[language]) for language in TWO_NINES}
ALONE = [
    ("es", "son 18"),
    ("es", "18"),
    ("es", "dieciocho"),
    ("es", "3, 6, 9, 12, 15, 18. son 18"),
    ("en", "18"),
    ("en", "it's 18"),
    ("en", "3, 6, 9, 12, 15, 18. it's 18"),
]
WITH_ITS_OPERATION = [
    ("es", "3, 6, 9, 12, 15, 18. son 18. es 5 x 3"),
    ("es", "son 18. es 5 x 3"),
    ("es", "son 18 puntos, es 5 x 3"),
    ("es", "creo que son 18, es 5 por 3"),
    ("es", "5 x 3, son 18"),
    ("es", "5 x 3. 18"),
    ("es", "es 5 x 3. son 18 puntos"),
    ("es", "5 x 3 son 18"),
    ("en", "3, 6, 9, 12, 15, 18. it's 18. it's 5 x 3"),
    ("en", "it's 18. it's 5 times 3"),
    ("en", "5 times 3, it's 18"),
    ("en", "it's 5 x 3. it's 18 dots"),
]


@pytest.mark.parametrize(("language", "said"), ALONE)
async def test_a_total_is_not_the_result_of_the_product_asked_before(language, said):
    tutor = await tutor_with(*BEFORE[language], FIVE_THREES[language], language=language)
    told = told_in((await spoken(tutor, Session(), said))[0])

    # It is their total of the one asked now, and wrong.
    assert "Wrong: 5 × 3 = 18." in told and "Right" not in told


@pytest.mark.parametrize(
    "lines",
    [
        # Asked as an operation, each of them, and with a number of the one before.
        ("¿Cuánto es 2 por 9?", "18", "¡Bien! ¿Y cuánto es 5 por 3?"),
        ("¿Cuánto es 3 por 6?", "18", "¡Bien! ¿Y cuánto es 5 por 3?"),
        # As many in each as before.
        (*BEFORE["es"], "Ahora hay 5 filas con 9 puntos cada una. ¿Cuántos puntos hay?"),
        # The tutor says the one before again as it asks this one.
        (TWO_NINES["es"], "18", "¡Eso es, 2 x 9! Ahora 5 filas de 3 puntos. ¿Cuántos puntos hay?"),
        # It was a sum.
        ("¿Cuánto es 9 más 9?", "18", FIVE_THREES["es"]),
        # And once they have said this one's operation.
        (*BEFORE["es"], FIVE_THREES["es"], "5 x 3", "¡Bien! ¿Y cuánto te da?"),
    ],
)
async def test_nor_however_the_two_were_asked(lines):
    tutor = await tutor_with(*lines)
    await spoken(tutor, Session(), "son 18")

    assert not any(fact.right for fact in tutor._turn.verified.facts)


@pytest.mark.parametrize(("language", "said"), WITH_ITS_OPERATION)
async def test_it_is_the_result_of_the_operation_they_say_with_it(language, said):
    tutor = await tutor_with(*BEFORE[language], FIVE_THREES[language], language=language)
    told = told_in((await spoken(tutor, Session(), said))[0])

    assert "Wrong: 5 × 3 = 18." in told and "Right" not in told


@pytest.mark.parametrize("question", ["¿Y ahora estas? ¿Cuántos puntos ves?", FIVE_THREES["es"]])
async def test_so_it_is_when_the_question_is_not_read(question):
    tutor = await tutor_with(*BEFORE["es"], question)
    told = told_in((await spoken(tutor, Session(), "son 18. es 5 x 3"))[0])

    assert "Wrong: 5 × 3 = 18." in told and "Right" not in told


@pytest.mark.parametrize(("language", "said"), WITH_ITS_OPERATION)
def test_no_reply_says_that_it_is_right(language, said):
    reply = {"es": "¡Muy bien, son 18!", "en": "Yes, it's 18!"}[language]
    lines = (*BEFORE[language], FIVE_THREES[language], said)

    assert approved(reply, *lines, language=language)


@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "son 15. es 5 x 3"),
        ("es", "3, 6, 9, 12, 15. son 15. es 5 x 3"),
        ("es", "5 x 3, son 15"),
        ("en", "it's 15. it's 5 x 3"),
    ],
)
async def test_the_right_one_is_told_right(language, said):
    tutor = await tutor_with(*BEFORE[language], FIVE_THREES[language], language=language)
    told = told_in((await spoken(tutor, Session(), said))[0])

    assert "Right: 5 × 3 = 15." in told and "Wrong" not in told
    assert tutor._turn.verified.direct


PARTS = ("¿Cuánto es 47 x 36? Empieza por 40 x 36.", "1440", "¡Bien! ¿Y cuánto es 7 x 36?")
ROWS = ("Hay 7 filas de 12 sillas. ¿Cuántas sillas hay?", "es 7 x 12")
A_PART = "Piensa en 5 filas de 12 sillas. ¿Cuántas sillas hay?"


@pytest.mark.parametrize(
    ("lines", "said", "right"),
    [
        # Their own work on this question.
        ((TWO_NINES["es"], "2 x 9", "Eso. ¿Y cuánto te da?"), "son 18", "2 × 9 = 18"),
        # Sent back to it, with its question again or in other words.
        ((TWO_NINES["es"], "2 x 9, 19", TWO_NINES["es"]), "son 18", "2 × 9 = 18"),
        (
            (
                TWO_NINES["es"],
                "2 x 9, 19",
                "Cuenta otra vez las 2 filas de 9. ¿Cuántos puntos hay?",
            ),
            "son 18",
            "2 × 9 = 18",
        ),
        # Back to the one before.
        (
            (*BEFORE["es"], FIVE_THREES["es"], "no sé", TWO_NINES["es"]),
            "son 18",
            "2 × 9 = 18",
        ),
        # Another product may be a part of theirs, which still waits for its result.
        (PARTS, "252, y en total 1692", "7 × 36 = 252; 47 × 36 = 1692"),
        ((*PARTS, "252", "Eso. ¿Y en total?"), "1692", "47 × 36 = 1692"),
        ((*ROWS, A_PART, "60", "¡Bien! ¿Y las 7 filas?"), "84", "7 × 12 = 84"),
        # And so may an operation with this one in it.
        (
            ("¡Hola!", "mi tarea es 5 x 3 + 2", "Primero, 5 filas de 3. ¿Cuántos hay?"),
            "son 17",
            "5 × 3 + 2 = 17",
        ),
        # Two are asked at once.
        (
            (*BEFORE["es"], "¿Cuánto es 7 más 5? ¿Y 5 filas de 3 puntos, cuántos puntos son?"),
            "12",
            "7 + 5 = 12",
        ),
    ],
)
async def test_what_still_waits_for_its_result_is_told_as_before(lines, said, right):
    tutor = await tutor_with(*lines)
    told = told_in((await spoken(tutor, Session(), said))[0])

    assert f"Right: {right}." in told


async def test_the_answer_of_the_exam_is_still_the_exams():
    tutor, _, _ = reviewing(BOXES, CAKE)
    await tutor.update_chat_ctx(
        conversation(
            ("user", "es 4 por 6"),
            ("assistant", "Hay 2 mesas con 5 vasos cada una. ¿Cuántos vasos hay en total?"),
        )
    )
    turn_ctx, _ = await spoken(tutor, Session(), "24")

    assert tutor._review.reached
    assert calls_in(turn_ctx)[-1].output == "Right: that is the answer of the exam question."


@pytest.mark.parametrize(
    "said",
    [
        # Asked, denied, in doubt between two, of something else, or of no operation.
        "¿son 18? es 5 x 3",
        "no son 18, es 5 x 3",
        "son 18 o 15, es 5 x 3",
        "tengo 18 años. es 5 x 3",
        "ya van 15, 18. es 5 x 3",
        # It numbers the exercise, or is a part of a longer one.
        "2) 5 x 3 =",
        "2. 5 x 3",
        "(5 x 3) / 2",
    ],
)
async def test_a_number_that_is_no_result_is_not_told_wrong(said):
    tutor = await tutor_with(*BEFORE["es"], FIVE_THREES["es"])
    await spoken(tutor, Session(), said)

    assert all(fact.right for fact in tutor._turn.verified.facts)


@pytest.mark.parametrize(
    "question",
    [
        # 18 answers what was asked, whatever operation was heard.
        "Ahora hay 3 filas con 6 puntos cada una. ¿Cuántos puntos hay en total?",
        "¿Cuánto es 9 más 9? ¿Y 5 filas de 3 puntos, cuántos puntos son?",
    ],
)
async def test_nor_is_one_that_answers_what_was_asked(question):
    tutor = await tutor_with("¡Hola!", "hola", question)
    await spoken(tutor, Session(), "son 18. es 5 x 3")

    assert all(fact.right for fact in tutor._turn.verified.facts)
