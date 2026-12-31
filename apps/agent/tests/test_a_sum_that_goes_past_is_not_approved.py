"""Each sum of the student's may be right and the last not be what was asked: 5 rows of 12 added
up with one 12 too many. The tutor does not say that it is right, nor does the screen mark it.
Every number and problem here is invented."""

import pytest
from test_a_wrong_sum_is_not_approved import approved, at_hand
from test_backing import Model, words
from test_checks import asked, spoken
from test_own_arithmetic import told_in, tutor_with
from test_right_answer import own_work
from test_tutor import Session

from aule_agent import claims, equal_groups

ROWS = {"es": "5 filas de 12, ¿cuántos hay?", "en": "5 rows of 12. How many are there?"}
PRODUCT = {"es": "¿Cuánto es 5 × 12?", "en": "What is 5 times 12?"}
ONE_TOO_MANY = {
    "es": "12+12=24, 24+12=36, 36+12=48, 48+12=60 y 60+12=72",
    "en": "12+12=24, 24+12=36, 36+12=48, 48+12=60 and 60+12=72",
}
WELL = {
    "es": "12+12=24, 24+12=36, 36+12=48 y 48+12=60",
    "en": "12+12=24, 24+12=36, 36+12=48 and 48+12=60",
}
APPROVED = {"es": "¡Correcto, 72!", "en": "Correct, 72!"}
GOES_OVER = {
    "es": "Cada suma está bien hecha. ¿Cuántas veces sumaste 12?",
    "en": "You added each step with care. How many times did you add 12?",
}
IS_NOT = "their last result, 72, is not what 5 × 12 is"


def wrong(*said, language="es"):
    """The results at hand that no reply may approve."""
    return [(slip.expression, slip.said) for slip in at_hand(*said, language=language)]


# --- through the tutor -------------------------------------------------------


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("question", [ROWS, PRODUCT])
async def test_the_tutor_does_not_approve_it(question, language):
    tutor = await tutor_with(question[language], language=language)
    model = Model(APPROVED[language], GOES_OVER[language])

    said = words(await asked(tutor, Session(), model, ONE_TOO_MANY[language]))

    assert said == GOES_OVER[language]
    note = model.asked[1][0].notes
    assert "5 × 12 is not 72" in note and "60" not in note


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("question", [ROWS, PRODUCT])
async def test_the_model_reads_that_it_does_not_answer(question, language):
    tutor = await tutor_with(question[language], language=language)
    told = told_in((await spoken(tutor, Session(), ONE_TOO_MANY[language]))[0])

    assert "60 + 12 = 72" in told and IS_NOT in told
    assert "never that the answer is right" in told
    assert tutor._turn.verified.right and not tutor._turn.verified.direct


@pytest.mark.parametrize("question", [ROWS["es"], PRODUCT["es"]])
async def test_the_screen_marks_only_the_right_one(question):
    # 60 is on the way to 72, and the turn was marked right for it.
    _, screen = await own_work(ONE_TOO_MANY["es"], question)
    assert screen.told == []
    _, screen = await own_work(WELL["es"], question)
    assert len(screen.told) == 1


@pytest.mark.parametrize("language", ["es", "en"])
async def test_the_right_one_is_approved_at_the_first_go(language):
    tutor = await tutor_with(ROWS[language], language=language)
    reply = {"es": "¡Correcto, 60!", "en": "Correct, 60!"}[language]
    model = Model(reply)

    assert words(await asked(tutor, Session(), model, WELL[language])) == reply
    assert len(model.asked) == 1


async def test_nor_is_it_approved_in_the_turn_after():
    lines = (ROWS["es"], ONE_TOO_MANY["es"], "¿Cómo lo contaste?")
    tutor = await tutor_with(*lines)
    model = Model(APPROVED["es"], GOES_OVER["es"])

    assert words(await asked(tutor, Session(), model, "de 12 en 12")) == GOES_OVER["es"]


# --- what they told ----------------------------------------------------------


@pytest.mark.parametrize(
    ("said", "result", "language"),
    [
        (ONE_TOO_MANY["es"], "72", "es"),
        (ONE_TOO_MANY["es"] + ", ¿no?", "72", "es"),
        (ONE_TOO_MANY["en"], "72", "en"),
        ("12+12+12+12+12+12 = 72", "72", "es"),
        (
            "doce más doce son veinticuatro, veinticuatro más doce son treinta y seis, treinta y "
            "seis más doce son cuarenta y ocho, cuarenta y ocho más doce son sesenta y sesenta "
            "más doce son setenta y dos",
            "72",
            "es",
        ),
        # The two numbers added.
        ("5+12=17", "17", "es"),
        # One short, and told to be all of them.
        ("12+12=24, 24+12=36, 36+12=48, en total hay 48", "48", "es"),
        ("12+12=24, 24+12=36, 36+12=48, there are 48 in all", "48", "en"),
    ],
)
def test_a_last_result_that_is_not_the_product_is_a_wrong_answer(said, result, language):
    for question in (ROWS, PRODUCT):
        assert wrong(question[language], said, language=language) == [("5 × 12", result)]


@pytest.mark.parametrize(
    "said",
    [
        WELL["es"],
        "12+12+12+12+12 = 60",
        # Half done.
        "12+12=24, 24+12=36, 36+12=48",
        "5×10=50, 5×2=10",
        # By another way.
        "10×5=50, 2×5=10, 50+10=60",
        # Past it on purpose, or taken back.
        WELL["es"] + ". Y si pongo una fila más, 60+12=72",
        ONE_TOO_MANY["es"] + ", pero me pasé",
        ONE_TOO_MANY["es"] + ", no, 60",
        # Of something else.
        "100-28=72",
    ],
)
def test_nothing_else_is(said):
    assert wrong(ROWS["es"], said) == []


def test_it_is_of_the_question_asked_last():
    assert wrong("6 filas de 12, ¿cuántos hay?", ONE_TOO_MANY["es"]) == []
    # A question of its own may change how many there are.
    assert wrong(ROWS["es"], "60", "¿Y si agregamos una fila más?", "60+12=72") == []
    # A hint with no question goes on with the same one.
    hint = (ROWS["es"], "no sé", "Puedes sumar 12 cinco veces.")
    assert wrong(*hint, ONE_TOO_MANY["es"]) == [("5 × 12", "72")]


def test_told_the_right_one_it_is_behind():
    said = (ROWS["es"], ONE_TOO_MANY["es"], "Cuenta los doces.", "ah, 48+12=60")
    assert wrong(*said) == []


@pytest.mark.parametrize(
    ("reply", "language"),
    [
        (APPROVED["es"], "es"),
        ("¡Exacto!", "es"),
        ("¡Muy bien, 72!", "es"),
        ("Sí, son 72.", "es"),
        ("Sí, hay 72 sillas en total.", "es"),
        ("5 por 12 es 72, muy bien.", "es"),
        ("5 filas de 12 son 72.", "es"),
        (APPROVED["en"], "en"),
        ("Yes, there are 72.", "en"),
        ("5 rows of 12 make 72.", "en"),
    ],
)
def test_what_approves_it(reply, language):
    said = (ROWS[language], ONE_TOO_MANY[language])
    assert approved(reply, *said, language=language) == [reply]


@pytest.mark.parametrize(
    "reply",
    [
        "Cada suma está bien, pero sumaste un 12 de más.",
        "Sumaste bien cada paso.",
        "60 más 12 es 72, correcto.",
        "72 no es la respuesta.",
        "5 filas de 12 no son 72.",
        "¡Correcto, 60!",
    ],
)
def test_its_sums_may_be_told_to_be_right(reply):
    assert approved(reply, ROWS["es"], ONE_TOO_MANY["es"]) == []


# --- the product asked -------------------------------------------------------


@pytest.mark.parametrize(
    ("question", "language"),
    [
        *((question[language], language) for question in (ROWS, PRODUCT) for language in question),
        ("cinco filas de doce, ¿cuántos asientos hay?", "es"),
        ("Hay 5 filas de 12 sillas en el salón. ¿Cuántas sillas hay?", "es"),
        ("Luis tiene 5 cajas con 12 lápices cada una. ¿Cuántos lápices tiene en total?", "es"),
        ("Luis tiene 5 cajas y cada una tiene 12 lápices. ¿Cuántos lápices tiene?", "es"),
        ("¡Muy bien! Ahora otra: 5 bolsas de 12 canicas. ¿Cuántas canicas son en total?", "es"),
        ("Sam has 5 boxes with 12 pencils each. How many pencils does he have?", "en"),
        ("Each bag has 12 marbles. There are 5 bags. How many marbles are there?", "en"),
    ],
)
def test_a_product_and_equal_groups_are_read(question, language):
    assert equal_groups.asked(question, language) == (5, 12)


@pytest.mark.parametrize(
    ("question", "language"),
    [
        # Not of all of them.
        ("5 filas de 12, ¿cuántas filas hay?", "es"),
        ("5 cajas con 12 lápices cada una. ¿Cuántos hay en cada una?", "es"),
        ("5 filas de 12 sillas. ¿Cuántas sillas hay en 2 filas?", "es"),
        ("5 filas de 12. ¿Cuántas sumas son?", "es"),
        ("5 rows of 12 chairs. How many are in each row?", "en"),
        # Something changes, or is not known.
        ("5 filas de 12 sillas y 3 están vacías. ¿Cuántas hay?", "es"),
        ("5 cajas de 12 lápices. ¿Cuántos faltan para 100?", "es"),
        ("5 cajas de 12 lápices y otra de 12. ¿Cuántos lápices hay?", "es"),
        ("5 filas de 12 sillas. ¿Cuántas sillas están ocupadas?", "es"),
        ("5 boxes of 12 pencils. He lost a box. How many are left?", "en"),
        # 12 may be in the 5 boxes together.
        ("5 cajas con 12 lápices. ¿Cuántos lápices hay?", "es"),
        ("5 boxes with 12 pencils. How many are there?", "en"),
        # Another operation.
        ("60 lápices en 5 cajas. ¿Cuántos hay en cada caja?", "es"),
        ("¿Cuánto es 5 × 12 + 3?", "es"),
        ("¿Cuánto es 5 + 12?", "es"),
    ],
)
def test_and_no_other_question_is(question, language):
    assert equal_groups.asked(question, language) is None


def test_the_answer_to_equal_groups_is_known_to_be_one():
    said, asked_for = WELL["es"], ROWS["es"]
    checked = claims.check(said, [], [asked_for], "es", last=asked_for)
    assert not checked.direct
    held = claims.of_a_product(checked, said, asked_for, (5, 12), "es")
    assert held.direct and held.awaited == (claims.Fact("48 + 12", "60", True),)
