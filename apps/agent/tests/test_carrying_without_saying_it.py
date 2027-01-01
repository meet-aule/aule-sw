"""A student who adds by columns may carry and not say so: in «7 más 8 son 5, 2 más 1 más 1
son 4, 45» the ten of 15 is the last 1. Code told the tutor that 7 + 8 = 5 was wrong, beside
a right total. It is read so only when the total is right and what they carry is in the sum of
the next column. Every sum and price here is invented."""

import pytest
from test_a_right_sum_of_other_numbers import checked

from aule_agent import claims

SUM, SUM_IN_ENGLISH = "¿Cuánto es 27 más 18?", "What is 27 plus 18?"
STORY = "Ana tiene 27 figuritas y Beto tiene 18. ¿Cuántas tienen en total?"
SHOP = "Un cuaderno cuesta S/ 3,80 y un lápiz, S/ 1,60. ¿Cuánto cuestan los dos?"
SHOP_IN_ENGLISH = "A notebook costs S/ 3.80 and a pencil, S/ 1.60. How much are both?"
FIFTEEN = claims.Fact("7 + 8", "15", True)
A_FIVE = claims.Fact("7 + 8", "5", False)


def read(turn, line=SUM, language="es", **more):
    return claims.check(turn, [], [line], language, last=line, **more)


def wrong(checked):
    return [fact for fact in (*checked.facts, *checked.unsure) if not fact.right]


@pytest.mark.parametrize(
    "turn",
    [
        "7 más 8 son 5, 2 más 1 más 1 son 4, 45",
        "7 más 8 son 5, 2 más 1 más 1 son 4, entonces 45",
        "7 más 8 son 5. 1 más 2 más 1 son 4. Son 45",
        "7 más 8 son 5, 2 más 1 son 3 y 1 son 4, 45",
        "7 más 8 son 5, 2 más 1 son 3, 3 más 1 son 4, 45",
        "7 más 8 son 5, 2 más 1 más 1 son 4, 27 más 18 son 45",
        "7 + 8 = 5, 2 + 1 + 1 = 4, 45",
        "Siete más ocho son cinco, dos más uno más uno son cuatro, cuarenta y cinco",
    ],
)
def test_what_they_carry_is_in_the_next_column(turn):
    checked = read(turn)

    assert checked.facts[0] == FIFTEEN and not wrong(checked)
    assert checked.facts[-1] == claims.Fact("27 + 18", "45", True)


@pytest.mark.parametrize(
    "turn",
    [
        "7 plus 8 is 5, 2 plus 1 plus 1 is 4, 45",
        "7 plus 8 is 5, 2 plus 1 plus 1 is 4, so 45",
        "7 plus 8 is 5, 2 plus 1 is 3 and 1 is 4, 45",
        "Seven plus eight is five, two plus one plus one is four, forty-five",
    ],
)
def test_it_is_read_in_english(turn):
    checked = read(turn, SUM_IN_ENGLISH, "en")

    assert checked.facts[0] == FIFTEEN and not wrong(checked)


@pytest.mark.parametrize(
    ("line", "turn", "first", "language"),
    [
        # The total of a story, which names no operation.
        (STORY, "7 más 8 son 5, 2 más 1 más 1 son 4, 45 figuritas", FIFTEEN, "es"),
        # Theirs, named in the turn.
        ("", "27 más 18: 7 más 8 son 5, 2 más 1 más 1 son 4, 45", FIFTEEN, "es"),
        # Céntimos, whose 1 is a sol, and by columns.
        (
            SHOP,
            "80 más 60 son 40, 3 más 1 más 1 son 5, 5,40",
            claims.Fact("80 + 60", "140", True),
            "es",
        ),
        (SHOP, "8 más 6 son 4, 3 más 1 más 1 son 5, 5,40", claims.Fact("8 + 6", "14", True), "es"),
        (
            SHOP_IN_ENGLISH,
            "80 plus 60 is 40, 3 plus 1 plus 1 is 5, 5.40",
            claims.Fact("80 + 60", "140", True),
            "en",
        ),
        # Two carried, a zero left, more than a digit in the next column, three columns.
        (
            "¿Cuánto es 29 más 18 más 17?",
            "9 más 8 más 7 son 4, 2 más 1 más 1 más 2 son 6, 64",
            claims.Fact("9 + 8 + 7", "24", True),
            "es",
        ),
        (
            "¿Cuánto es 36 más 24?",
            "6 más 4 es 0, 3 más 2 más 1 son 6, 60",
            claims.Fact("6 + 4", "10", True),
            "es",
        ),
        ("¿Cuánto es 97 más 48?", "7 más 8 son 5, 9 más 4 más 1 son 14, 145", FIFTEEN, "es"),
        (
            "¿Cuánto es 247 más 138?",
            "7 más 8 son 5, 4 más 3 más 1 son 8, 2 más 1 son 3, 385",
            FIFTEEN,
            "es",
        ),
    ],
)
def test_so_it_is_of_other_sums(line, turn, first, language):
    checked = read(turn, line, language)

    assert checked.facts[0] == first and not wrong(checked)


def test_each_column_that_carries_is_read():
    checked = read(
        "7 más 8 son 5, 5 más 6 más 1 son 2, 1 más 1 más 1 son 3, 325", "¿Cuánto es 157 más 168?"
    )

    assert [(fact.expression, fact.said) for fact in checked.facts] == [
        ("7 + 8", "15"),
        ("5 + 6 + 1", "12"),
        ("1 + 1 + 1", "3"),
        ("157 + 168", "325"),
    ]
    assert checked.right


def test_it_is_read_with_the_exercise_open_too():
    checked = read("7 más 8 son 5, 2 más 1 más 1 son 4, 45", leave="27 + 18")

    assert checked.facts == (FIFTEEN, claims.Fact("2 + 1 + 1", "4", True))


@pytest.mark.parametrize(
    "turn",
    [
        # The total is another, or is not there.
        "7 más 8 son 5, 2 más 1 son 3, 35",
        "7 más 8 son 5, 2 más 1 más 1 son 4, 46",
        "7 más 8 son 5, 2 más 2 más 1 son 5, 55",
        "7 más 8 son 5, 2 más 1 más 1 son 4",
        "7 más 8 son 5, 2 más 1 más 1 son 4, 45, no, 46",
        "7 más 8 son 5, 2 más 1 más 1 son 4, 1/0",
        # The total is right, and nothing shows what was carried.
        "7 más 8 son 5, 2 más 1 son 3, 45",
        "7 más 8 son 5, 45",
        "7 más 8 son 5",
        # They say that they carry another.
        "7 más 8 son 5 y llevo 2, 2 más 1 más 1 son 4, 45",
        # Before it, which is no next column.
        "2 más 1 más 1 son 4, 7 más 8 son 5, 45",
    ],
)
def test_any_other_is_told_as_it_was(turn):
    assert A_FIVE in read(turn).facts


@pytest.mark.parametrize(
    ("turn", "fact"),
    [
        ("7 más 8 son 6, 2 más 1 más 1 son 4, 45", claims.Fact("7 + 8", "6", False)),
        ("7 más 8 son 5, 2 más 1 más 1 son 5, 45", claims.Fact("2 + 1 + 1", "5", False)),
    ],
)
def test_a_sum_that_is_wrong_is_told_so_beside_a_right_total(turn, fact):
    assert fact in read(turn).facts


def test_one_without_a_question_at_hand_is_told_as_it_was():
    assert A_FIVE in read("7 más 8 son 5, 2 más 1 más 1 son 4, 45", "").facts


@pytest.mark.parametrize(
    ("line", "turn", "language"),
    [
        (SUM, "7 más 8 son 5, 2 más 1 más 1 son 4, 45", "es"),
        (SUM_IN_ENGLISH, "7 plus 8 is 5, 2 plus 1 plus 1 is 4, 45", "en"),
    ],
)
async def test_the_tutor_reads_it_right_all_through(line, turn, language):
    told, marks = await checked(turn, line, drawn=None, language=language)

    assert told.startswith(
        "Verified in code, exactly. Right: 7 + 8 = 15; 2 + 1 + 1 = 4; 27 + 18 = 45."
    )
    assert "Wrong" not in told and marks == 1


def test_it_is_no_mistake_at_hand_for_the_tutor():
    said = [(False, SUM), (True, "7 más 8 son 5, 2 más 1 más 1 son 4, 45")]

    assert claims.slips(said, "es") == ()
