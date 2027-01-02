"""What they write of equal groups with no result is read too. 5 added twelve times was told to
come to 3 boxes of 5, and «casi» was said of a right 14 × 2, asked to write 2 rows of 14 as a
multiplication. A sum of one of the two numbers, repeated, comes to what it comes to; a right
multiplication is right in either order. With any doubt nothing is told, and the platform is
told none of it, which is no number. Every case here is invented."""

import pytest
from test_a_wrong_sum_is_not_approved import approved, at_hand
from test_backing import Model, conversation, words
from test_checks import asked, calls_in, spoken
from test_own_arithmetic import told_in, tutor_with
from test_told_right import notes_of
from test_tutor import ScriptedChecker, Session
from test_what_answers_the_exam import THE_EXAMS, asked_over_the_chart

from aule_agent import claims, equal_groups
from aule_agent.review import SOLVED
from aule_agent.tutor import OpenExercise

BOXES = {
    "es": "3 cajas con 5 lápices, ¿cuántos hay?",
    "en": "3 boxes with 5 pencils each, how many are there?",
}
TWELVE = "+".join("5" * 12)
RIGHT_SUMS = [
    ("es", "5+5+5"),
    ("es", "3+3+3+3+3"),
    ("es", "cinco más cinco más cinco"),
    ("es", "creo que es 5 + 5 + 5"),
    ("en", "5+5+5"),
    ("en", "it's three plus three plus three plus three plus three"),
]
WRONG_SUMS = [("es", TWELVE), ("es", "5+5+5+5"), ("es", "3 más 3 más 3"), ("en", TWELVE)]
NOT_READ = [
    "4+4+4",
    "5+5+3",
    "5+5+5...",
    "5+5+5 y así",
    "5 más 5 más 5 más",
    "no es 5+5+5",
    "¿por qué 5+5+5?",
    "si fueran 5+5+5",
    "mi hermano dice 5+5+5",
    "5+5+5 o 3+3+3+3+3",
]
TO_WRITE = {
    "es": "Hay 2 filas de 14 sillas. ¿Cómo lo escribirías con una multiplicación?",
    "en": "There are 2 rows of 14 chairs. How would you write it as a multiplication?",
}
WRITTEN = [
    ("es", "14 x 2"),
    ("es", "2 x 14"),
    ("es", "catorce por dos"),
    ("es", "sería 14 × 2"),
    ("en", "14 x 2"),
    ("en", "2 times 14"),
]
ALMOST = {"es": "Casi. Mira otra vez las filas.", "en": "Almost. Look at the rows again."}
SAYS_IT = {"es": "¡Muy bien, así es! ¿Cuánto da?", "en": "Well done, that's right! What is it?"}


# --- one of the two numbers, added again and again ------------------------------


@pytest.mark.parametrize(("language", "turn"), RIGHT_SUMS)
async def test_a_sum_that_comes_to_the_total_is_told_right(language, turn):
    tutor = await tutor_with(BOXES[language], language=language)
    turn_ctx, _ = await spoken(tutor, Session(), turn)

    told = told_in(turn_ctx)
    assert "comes to what you asked, 3 × 5" in told and "do not say it" in told
    assert "15" not in told and tutor._turn.reported == ()


@pytest.mark.parametrize(("language", "turn"), WRONG_SUMS)
async def test_one_that_does_not_is_told_so(language, turn):
    tutor = await tutor_with(BOXES[language], language=language)
    turn_ctx, _ = await spoken(tutor, Session(), turn)

    told = told_in(turn_ctx)
    assert "does not come to what you asked, 3 × 5" in told and "Never say that it does" in told
    assert "15" not in told and tutor._turn.reported == ()


@pytest.mark.parametrize("turn", NOT_READ)
async def test_with_any_doubt_it_is_told_nothing(turn):
    tutor = await tutor_with(BOXES["es"])
    await spoken(tutor, Session(), turn)

    assert tutor._turn.written is None


@pytest.mark.parametrize(
    ("turn", "verdict"),
    [
        (f"{TWELVE} = 60", "its result, 60, is not what 3 × 5 is"),
        ("5+5+5 = 20", "Wrong: 5 + 5 + 5 = 20."),
        ("5+5+5+5 = 15", "Wrong: 5 + 5 + 5 + 5 = 15."),
        ("5+5+5 = 15", "Right: 5 + 5 + 5 = 15."),
    ],
)
async def test_the_result_they_give_has_to_be_that_of_the_sum(turn, verdict):
    tutor = await tutor_with(BOXES["es"])
    turn_ctx, _ = await spoken(tutor, Session(), turn)

    assert verdict in told_in(turn_ctx)
    assert tutor._turn.verified.direct is verdict.startswith("Right")


@pytest.mark.parametrize("turn", [TWELVE, f"{TWELVE} = 60"])
async def test_the_wrong_one_is_not_approved(turn):
    goes_over = "Cuenta cuántas veces sumaste el 5. ¿Cuántas cajas hay?"
    model = Model("¡Exacto! Esa suma repetida sí llega al total.", goes_over)
    tutor = await tutor_with(BOXES["es"])

    assert words(await asked(tutor, Session(), model, turn)) == goes_over
    assert "3 × 5 is not 60" in model.asked[1][0].notes


@pytest.mark.parametrize(
    ("language", "reply", "approves"),
    [
        ("es", "Esa suma repetida sí llega al total.", True),
        ("es", "Tu suma repetida está bien.", True),
        ("es", "¡Muy bien!", True),
        ("en", "That sum does get to the total.", True),
        ("en", "Your sum is right.", True),
        ("es", "Esa suma no llega al total.", False),
        ("es", "Mira si tu suma llega al total.", False),
        ("es", "¿Tu suma llega al total?", False),
        ("es", "5 + 5 + 5 llega al total.", False),
        ("en", "See whether it gets to the total.", False),
    ],
)
def test_what_tells_them_that_it_is_right(language, reply, approves):
    assert bool(approved(reply, BOXES[language], TWELVE, language=language)) is approves


def test_a_right_sum_leaves_none_at_hand():
    assert at_hand(BOXES["es"], "5+5+5") == ()
    assert at_hand(BOXES["es"], TWELVE, BOXES["es"], "5+5+5") == ()


def test_a_step_with_its_result_is_no_wrong_one():
    assert at_hand(BOXES["es"], "5 más 5 son 10") == ()
    assert [slip.said for slip in at_hand(BOXES["es"], "5 más 5")] == ["10"]


# --- the multiplication that was asked ------------------------------------------


@pytest.mark.parametrize(("language", "turn"), WRITTEN)
async def test_the_multiplication_is_right_in_either_order(language, turn):
    tutor = await tutor_with(TO_WRITE[language], language=language)
    turn_ctx, _ = await spoken(tutor, Session(), turn)

    told = told_in(turn_ctx)
    assert "is a right multiplication for what you asked" in told
    assert "28" not in told and tutor._turn.reported == ()


@pytest.mark.parametrize(("language", "turn"), WRITTEN)
async def test_no_reply_says_almost_of_it(language, turn):
    tutor = await tutor_with(TO_WRITE[language], language=language)
    model = Model(ALMOST[language], SAYS_IT[language])

    assert words(await asked(tutor, Session(), model, turn)) == SAYS_IT[language]
    assert notes_of(model) == [False, True]


@pytest.mark.parametrize("reply", [ALMOST["es"], "¡Muy bien! Casi: mira otra vez las filas."])
async def test_and_said_twice_a_fixed_line_says_that_it_is_right(reply):
    tutor = await tutor_with(TO_WRITE["es"])
    said = words(await asked(tutor, Session(), Model(reply, reply), "14 x 2"))

    assert said.startswith(SOLVED["es"]) and "Casi" not in said


async def test_so_it_is_with_the_exercise_open():
    checker = ScriptedChecker(exercise=OpenExercise(1, "2 × 14"))
    tutor = await tutor_with(TO_WRITE["es"], checker=checker)
    turn_ctx, _ = await spoken(tutor, Session(), "14 x 2")

    assert "is a right multiplication" in told_in(turn_ctx)
    assert checker.calls == [] and tutor._turn.reported == ()


@pytest.mark.parametrize("turn", ["14 x 3", "7 x 4", "14 + 14", "no es 14 x 2", "14 x 2 o 14 x 3"])
async def test_any_other_is_told_nothing(turn):
    tutor = await tutor_with(TO_WRITE["es"])
    turn_ctx, _ = await spoken(tutor, Session(), turn)

    assert calls_in(turn_ctx) == [] and tutor._turn.to_tell is None


@pytest.mark.parametrize(
    ("said", "product"),
    [
        ([TO_WRITE["es"]], (2, 14)),
        (["Hay 2 filas con 14 sillas cada una. ¿Qué multiplicación es?"], (2, 14)),
        (["Mira: 14 + 14. ¿Cómo lo escribirías con una multiplicación?"], (2, 14)),
        (
            [
                "Hay 2 filas con 14 sillas cada una. ¿Cuántas sillas hay?",
                "28",
                "¡Eso es, 28! ¿Cómo lo escribirías con una multiplicación?",
            ],
            (2, 14),
        ),
        (["¿Cómo lo escribirías con una multiplicación?"], None),
        (["Hay 2 filas de 14 sillas. ¿Cómo lo escribirías con una división?"], None),
        (["Hay 2 filas de 14 sillas y 3 mesas. ¿Qué multiplicación es?"], None),
        (["Hay 2 filas de 14 sillas. Agrega una fila más. ¿Qué multiplicación es?"], None),
        (["Hay 2 filas de 14 sillas. ¿Por qué lo escribirías con una multiplicación?"], None),
    ],
)
def test_the_product_is_what_was_told_before(said, product):
    lines = [(at % 2 == 1, line) for at, line in enumerate(said)]
    found = equal_groups.to_write(lines, None, "es")

    assert (None if found is None else found[1]) == product


def test_or_what_is_drawn_when_it_is_the_same():
    alone = [(False, "¿Cómo lo escribirías con una multiplicación?")]
    found = equal_groups.to_write(alone, (2, 14), "es")

    assert found is not None and found[1] == (2, 14)
    assert equal_groups.to_write([(False, TO_WRITE["es"])], (3, 5), "es") is None


def test_with_its_result_it_is_read_as_any_other():
    asked_for = TO_WRITE["es"]

    assert claims.written("14 x 2 = 26", (2, 14), asked_for, "es", times=True) is None
    found = claims.written("14 x 2 = 28", (2, 14), asked_for, "es", times=True)
    assert found is not None and found.right


# --- whose it is to judge -------------------------------------------------------


@pytest.mark.parametrize(
    "exercise", [OpenExercise(1, "3 × 5"), OpenExercise(7, "3 × 5", probe=True)]
)
async def test_a_sum_for_the_exercise_open_is_the_platforms(exercise):
    tutor = await tutor_with(BOXES["es"], checker=ScriptedChecker(exercise=exercise))
    await spoken(tutor, Session(), "5+5+5")

    assert tutor._turn.written is None


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS.keys())
async def test_over_an_exam_its_own_questions_are_not_read_so(where):
    tutor, _ = await asked_over_the_chart(where, BOXES["es"])
    await tutor.update_chat_ctx(conversation(("user", "a ver"), ("assistant", BOXES["es"])))
    await spoken(tutor, Session(), TWELVE)

    assert tutor._turn.written is None
