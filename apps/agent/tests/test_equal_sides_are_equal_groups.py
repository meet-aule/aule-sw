"""The perimeter of a figure whose sides are all equal is a product, as the total of equal
groups is: 18 for a regular hexagon of 3 cm. With no exercise open code said nothing of it, and
the model refused a right 18, worked out side by side, and then granted a wrong 21. Any doubt
is none: sides that may differ, the area, a side asked. Every case here is invented."""

import pytest
from test_a_wrong_sum_is_not_approved import approved, at_hand
from test_backing import Model, conversation, words
from test_checks import asked, calls_in, spoken
from test_own_arithmetic import told_in, tutor_with
from test_told_right import notes_of
from test_tutor import Session
from test_what_answers_the_exam import ITS_OWN, THE_EXAMS, asked_over_the_chart

from aule_agent import equal_groups

HEXAGON = {
    "es": "Un hexágono regular tiene lados de 3 cm. ¿Cuál es su perímetro?",
    "en": "A regular hexagon has sides of 3 cm. What is its perimeter?",
}
# Each sum goes on from what the one before came to.
SIDE_BY_SIDE = {
    "es": "3 y 3 son 6, y 6 y 3 son 9, y 9 y 3 son 12, y 12 y 3 son 15, y 15 y 3 son 18",
    "en": "3 and 3 is 6, and 6 and 3 is 9, and 9 and 3 is 12, and 12 and 3 is 15, "
    "and 15 and 3 is 18",
}
SAID = (
    "tres y tres son seis, y seis y tres son nueve, y nueve y tres son doce, y doce y tres son "
    "quince, y quince y tres son dieciocho. son dieciocho centímetros"
)
PERIMETERS = [
    ("es", HEXAGON["es"], (6, 3)),
    ("es", "Un hexágono regular tiene 6 lados de 3 cm. ¿Cuánto suman todos sus lados?", (6, 3)),
    ("es", "¿Cuál es el perímetro de un hexágono regular si cada lado mide 3 cm?", (6, 3)),
    ("es", "¿Cuál es el perímetro de un cuadrado de 5 cm de lado?", (4, 5)),
    ("es", "El lado de un cuadrado mide 7 m. ¿Cuánto mide el perímetro?", (4, 7)),
    ("es", "Un triángulo equilátero tiene lados de 4 cm. ¿Cuánto es su perímetro?", (3, 4)),
    ("es", "Un pentágono regular tiene lados de 2 cm. ¿Puedes calcular su perímetro?", (5, 2)),
    ("es", "Un octógono de lados iguales, de 2 cm cada lado. ¿Cuál es su perímetro?", (8, 2)),
    ("es", "Un octágono tiene 8 lados y cada uno mide 2 cm. ¿Cuál es su perímetro?", (8, 2)),
    ("es", "¡Muy bien! Ahora un rombo con lados de nueve metros. ¿Cuál es su perímetro?", (4, 9)),
    ("en", HEXAGON["en"], (6, 3)),
    ("en", "A regular pentagon has 4 cm sides. What's its perimeter?", (5, 4)),
    ("en", "Each side of a regular octagon is 2 cm. How long is its perimeter?", (8, 2)),
    ("en", "An equilateral triangle has 7 cm sides. What do all its sides add up to?", (3, 7)),
    ("en", "What is the perimeter of a square with sides of five inches?", (4, 5)),
]
NO_PERIMETER = [
    # Nobody says that the sides are the same, or they are not.
    ("es", "Un hexágono tiene lados de 3 cm. ¿Cuál es su perímetro?"),
    ("es", "Un triángulo tiene lados de 3 cm. ¿Cuál es su perímetro?"),
    ("es", "Un hexágono irregular tiene lados de 3 cm. ¿Cuál es su perímetro?"),
    ("es", "Un triángulo isósceles tiene dos lados iguales de 5 cm. ¿Cuál es su perímetro?"),
    ("es", "Un triángulo tiene lados de 3 cm, 4 cm y 5 cm. ¿Cuál es su perímetro?"),
    ("es", "Un rectángulo mide 5 cm de largo y 3 cm de ancho. ¿Cuál es su perímetro?"),
    ("en", "A rectangle has sides of 3 cm and 5 cm. What is its perimeter?"),
    ("en", "A hexagon has sides of 3 cm. What is its perimeter?"),
    # Another thing is asked.
    ("es", "El perímetro de un hexágono regular es 18 cm. ¿Cuánto mide cada lado?"),
    ("es", "Un hexágono regular tiene lados de 3 cm. ¿Cuántos lados tiene?"),
    ("es", "Un cuadrado tiene lados de 5 cm. ¿Cuál es su área?"),
    ("es", "Un cuadrado tiene lados de 5 cm. ¿Cuál es la mitad de su perímetro?"),
    ("es", "Un cuadrado tiene lados de 5 cm. ¿Cuál es su perímetro en milímetros?"),
    ("es", "Un cuadrado tiene lados de 5 cm. ¿Cómo calcularías su perímetro?"),
    ("en", "The perimeter of a square is 20 cm. How long is each side?"),
    ("en", "A square has 5 cm sides. What is its area?"),
    # Of more than one figure, of another number of sides, or with one that changes.
    ("es", "Juntamos 2 cuadrados de 5 cm de lado. ¿Cuál es el perímetro?"),
    ("es", "Un hexágono regular de 3 cm de lado y un cuadrado. ¿Cuál es el perímetro?"),
    ("es", "Un hexágono regular tiene 5 lados de 3 cm. ¿Cuál es su perímetro?"),
    ("es", "Un cuadrado tiene lados de 5 cm. Si quitamos un lado, ¿cuál es su perímetro?"),
    ("es", "Un cuadrado de 5 cm. ¿Cuál es su perímetro?"),
    ("es", "Un cuadrado tiene lados de 2,5 cm. ¿Cuál es su perímetro?"),
]
RIGHT = [
    ("es", f"{SIDE_BY_SIDE['es']}. son 18 cm"),
    ("es", SIDE_BY_SIDE["es"]),
    ("es", SAID),
    ("es", "3 y 3 son 6, y 3 son 9, y 3 son 12, y 3 son 15, y 3 son 18. 18 centímetros"),
    ("es", "3 más 3 son 6, más 3 son 9, más 3 son 12, más 3 son 15, más 3 son 18"),
    ("es", "3, 6, 9, 12, 15, 18"),
    ("es", "son 18"),
    ("es", "18cm"),
    ("es", "el perímetro del hexágono es 18 centímetros"),
    ("es", "los lados suman 18 cm"),
    ("en", f"{SIDE_BY_SIDE['en']}. it's 18 centimeters"),
    ("en", "the perimeter is 18 cm"),
]
WRONG = [
    ("es", "son 21", "21"),
    ("es", "21 centímetros", "21"),
    ("es", f"{SIDE_BY_SIDE['es']}, y 18 y 3 son 21. son 21 cm", "21"),
    ("es", "3 y 3 son 6, y 6 y 3 son 9, y 9 y 3 son 12, y 12 y 3 son 15. son 15 cm", "15"),
    ("es", "el perímetro mide 15 centímetros", "15"),
    ("en", "it's 21", "21"),
    ("en", "the perimeter is 21 centimeters", "21"),
]
NO_TOTAL = [
    ("es", "6 lados"),
    ("es", "son 18 lados"),
    # Of another unit, or of the area.
    ("es", "18 metros"),
    ("es", "son 18 centímetros cuadrados"),
    # Where their sums are yet, or sums that are not right.
    ("es", "3 y 3 son 6, y 6 y 3 son 9"),
    ("es", "12 y 3 son 16, y 16 y 3 son 19. son 19"),
    ("es", "no son 18"),
    ("en", "6 sides"),
]


@pytest.mark.parametrize(("language", "line", "product"), PERIMETERS)
def test_the_perimeter_of_equal_sides_is_a_product(language, line, product):
    assert equal_groups.asked(line, language) == product
    # Read, and not posed: the two numbers are not told.
    assert equal_groups.told_alone(line, language) is None


@pytest.mark.parametrize(("language", "line"), NO_PERIMETER)
def test_with_any_doubt_it_is_none(language, line):
    assert equal_groups.asked(line, language) is None


@pytest.mark.parametrize(("language", "turn"), RIGHT)
async def test_the_right_perimeter_is_told_right(language, turn):
    tutor = await tutor_with(HEXAGON[language], language=language)
    turn_ctx, _ = await spoken(tutor, Session(), turn)

    told = told_in(turn_ctx)
    assert "Right: 6 × 3 = 18." in told and "tell them now that it is right" in told
    assert "Wrong" not in told and "does not answer you" not in told
    assert tutor._turn.reported == ({"expression": "6 × 3", "said": "18", "right": True},)


@pytest.mark.parametrize("units", ["cm", "centímetros"])
async def test_so_it_is_with_every_sum_said_as_one(units):
    turn = f"{SIDE_BY_SIDE['es'].replace(' y 3', ' más 3')}. son 18 {units}"
    tutor = await tutor_with(HEXAGON["es"])
    turn_ctx, _ = await spoken(tutor, Session(), turn)

    assert "15 + 3 = 18" in told_in(turn_ctx) and tutor._turn.verified.direct


@pytest.mark.parametrize(("language", "turn", "said"), WRONG)
async def test_a_wrong_one_is_told_wrong(language, turn, said):
    tutor = await tutor_with(HEXAGON[language], language=language)
    turn_ctx, _ = await spoken(tutor, Session(), turn)

    assert f"Wrong: 6 × 3 = {said}." in told_in(turn_ctx)


@pytest.mark.parametrize(("language", "turn"), NO_TOTAL)
async def test_what_is_no_perimeter_is_told_nothing(language, turn):
    tutor = await tutor_with(HEXAGON[language], language=language)
    await spoken(tutor, Session(), turn)

    assert tutor._turn.verified.facts == ()


@pytest.mark.parametrize(
    "again",
    [
        "Te faltaron lados. ¿Cuál es el perímetro?",
        "No son 15. ¿Cuál es el perímetro del hexágono?",
        "¿Cuánto suman los 6 lados?",
        "Son 6 lados de 3 cm. Suma otra vez.",
    ],
)
async def test_asked_again_it_is_the_same_perimeter(again):
    for turn, verdict in (("21 centímetros", "Wrong: 6 × 3 = 21."), ("18", "Right: 6 × 3 = 18.")):
        tutor = await tutor_with(HEXAGON["es"], "son 15", again)
        turn_ctx, _ = await spoken(tutor, Session(), turn)

        assert verdict in told_in(turn_ctx)


@pytest.mark.parametrize(
    "other",
    [
        "¿Cuántos lados tiene un hexágono?",
        "Ahora agrega un lado. ¿Cuál es el perímetro?",
        "Ahora un cuadrado. ¿Cuál es su perímetro?",
        "¿Cuál es su área?",
        "Mira el rectángulo. ¿Cuál es su perímetro?",
    ],
)
async def test_another_question_is_not_of_it(other):
    tutor = await tutor_with(HEXAGON["es"], "son 15", other)
    await spoken(tutor, Session(), "son 18")

    assert tutor._turn.verified.facts == ()


async def test_the_perimeter_asked_after_some_rows_is_not_their_total():
    rows = "Hay 6 filas con 3 losetas cada una. ¿Cuántas losetas hay?"
    tutor = await tutor_with(rows, "son 18", "¡Muy bien! ¿Cuál es su perímetro?")
    turn_ctx, _ = await spoken(tutor, Session(), "son 18")

    assert calls_in(turn_ctx) == []


@pytest.mark.parametrize(
    ("turn", "verdict"),
    [
        (f"{SIDE_BY_SIDE['es']}. son 18 sillas", "Right: 6 × 3 = 18."),
        (f"{SIDE_BY_SIDE['es']}, y 18 y 3 son 21. son 21", "Wrong: 6 × 3 = 21."),
    ],
)
async def test_sums_that_go_on_are_read_for_rows_too(turn, verdict):
    tutor = await tutor_with("Hay 6 filas con 3 sillas cada una. ¿Cuántas sillas hay en total?")
    turn_ctx, _ = await spoken(tutor, Session(), turn)

    assert verdict in told_in(turn_ctx)


@pytest.mark.parametrize(
    ("language", "refusal", "instead"),
    [
        ("es", "Te faltaron lados. Cuenta otra vez.", "¡Muy bien, son 18! ¿Seguimos?"),
        ("en", "You left some sides out. Count again.", "Well done, it's 18! Shall we go on?"),
    ],
)
async def test_the_right_one_is_not_refused(language, refusal, instead):
    tutor = await tutor_with(HEXAGON[language], language=language)
    model = Model(refusal, instead)

    assert words(await asked(tutor, Session(), model, SIDE_BY_SIDE[language])) == instead
    assert notes_of(model) == [False, True]


@pytest.mark.parametrize(
    ("language", "turn", "replies"),
    [
        (
            "es",
            "son 21 cm",
            (
                "¡Muy bien, el perímetro es 21!",
                "El perímetro es 21 cm.",
                "Sí, 21 cm es el perímetro.",
                "¡Exacto! 6 lados de 3 son 21.",
            ),
        ),
        ("en", "it's 21", ("The perimeter is 21 cm.", "Yes, 21 cm is the perimeter.")),
    ],
)
def test_nor_is_the_wrong_one_granted(language, turn, replies):
    assert [slip.said for slip in at_hand(HEXAGON[language], turn, language=language)] == ["21"]
    for reply in replies:
        assert approved(reply, HEXAGON[language], turn, language=language), reply


@pytest.mark.parametrize(
    "reply",
    [
        "Casi. El perímetro no es 21.",
        "El perímetro es la suma de los lados. Cuenta otra vez.",
        "¿El perímetro es 21?",
        "El perímetro es 18, no 21.",
    ],
)
def test_a_correction_grants_nothing(reply):
    assert not approved(reply, HEXAGON["es"], "son 21")


async def over_an_exam(where):
    tutor, _ = await asked_over_the_chart(where, HEXAGON["es"])
    await tutor.update_chat_ctx(conversation(("user", "a ver"), ("assistant", HEXAGON["es"])))
    return tutor, (await spoken(tutor, Session(), "son 21"))[0]


@pytest.mark.parametrize("where", THE_EXAMS.values(), ids=THE_EXAMS.keys())
async def test_over_an_exam_its_own_questions_are_not_read_so(where):
    tutor, _ = await over_an_exam(where)

    assert tutor._turn.verified.facts == () and tutor._turn.reported == ()


@pytest.mark.parametrize("where", ITS_OWN.values(), ids=ITS_OWN.keys())
async def test_and_those_of_the_tutor_are(where):
    _, turn_ctx = await over_an_exam(where)

    assert "Wrong: 6 × 3 = 21." in told_in(turn_ctx)
