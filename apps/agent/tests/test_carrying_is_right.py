"""A student who carries well says a result that is not the whole sum: «7 más 8 son 5 y
llevo 1» is 15, and code told the tutor that it was wrong. The number they carry is read with
it now. When the two do not make the sum it is still told wrong. Every sum here is invented."""

import pytest
from test_a_right_sum_of_other_numbers import checked

from aule_agent import claims

SUM, SUM_IN_ENGLISH = "¿Cuánto es 27 más 18?", "What is 27 plus 18?"
FIFTEEN = claims.Fact("7 + 8", "15", True)


def facts(turn, language="es"):
    return claims.check(turn, [], [], language).facts


@pytest.mark.parametrize(
    "turn",
    [
        "7 más 8 son 5 y llevo 1",
        "7 más 8 son 5 y me llevo 1",
        "7 más 8 son 5, llevo una",
        "Siete más ocho son cinco y llevo uno",
        "7 más 8 son 5 y va 1",
        "7 más 8 son 5, y subo 1",
        "7 más 8 son 5 y llevamos 1",
        "7 más 8 son 5, pongo 5 y llevo 1",
        "7 más 8 son 5, escribo el 5 y me llevo 1",
        "7 + 8 = 5 y 1 que llevo",
        "7 más 8 son 5 y llevo una decena",
        "7 más 8 son 5 y llevo 10",
        "7 y 8 son 5 y llevo 1",
    ],
)
def test_what_they_carry_makes_the_sum(turn):
    checked = claims.check(turn, [], [], "es")

    assert checked.facts == (FIFTEEN,) and checked.right


@pytest.mark.parametrize(
    "turn",
    [
        "7 plus 8 is 5, carry the 1",
        "7 plus 8 is 5 carry the one",
        "7 plus 8 is 5 and I carry 1",
        "Seven plus eight is five, carry one",
        "7 plus 8 is 5, put down the 5 and carry the 1",
        "7 plus 8 is 5 and 1 to carry",
        "7 and 8 is 5, carry the 1",
    ],
)
def test_it_is_read_in_english(turn):
    checked = claims.check(turn, [], [], "en")

    assert checked.facts == (FIFTEEN,) and checked.right


@pytest.mark.parametrize(
    ("turn", "expression", "result", "language"),
    [
        # Céntimos, whose 1 is a sol.
        ("70 más 60 es 30 y llevo 1", "70 + 60", "130", "es"),
        ("70 más 60 es 30 y me llevo un sol", "70 + 60", "130", "es"),
        ("70 más 60 es 30 céntimos y llevo 1", "70 + 60", "130", "es"),
        ("70 plus 60 is 30 cents, carry the 1", "70 + 60", "130", "en"),
        ("80 más 25 son 5 y llevo 1", "80 + 25", "105", "es"),
        # Two carried, a zero left, three numbers.
        ("9 más 8 más 7 son 4 y llevo 2", "9 + 8 + 7", "24", "es"),
        ("6 más 4 es 0 y llevo 1", "6 + 4", "10", "es"),
    ],
)
def test_what_is_carried_may_be_more_than_ten(turn, expression, result, language):
    assert facts(turn, language) == (claims.Fact(expression, result, True),)


@pytest.mark.parametrize(
    ("turn", "expression", "said", "language"),
    [
        ("7 más 8 son 6 y llevo 1", "7 + 8", "6", "es"),
        ("7 más 8 son 5 y llevo 2", "7 + 8", "5", "es"),
        ("7 y 8 son 6 y llevo 1", "7 + 8", "6", "es"),
        ("17 más 8 son 15 y llevo 1", "17 + 8", "15", "es"),
        ("70 más 60 es 40 céntimos y llevo 1", "70 + 60", "40", "es"),
        ("7 más 8 son 5, pongo 6 y llevo 1", "7 + 8", "5", "es"),
        ("7 plus 8 is 6, carry the 1", "7 + 8", "6", "en"),
        # Nothing carried, or not a number.
        ("7 más 8 son 5", "7 + 8", "5", "es"),
        ("7 más 8 son 5 y llevo prisa", "7 + 8", "5", "es"),
        ("7 más 8 son 5 y llevo una hora en esto", "7 + 8", "5", "es"),
        ("7 más 8 son 5 y va a salir bien", "7 + 8", "5", "es"),
        ("70 más 60 es 30", "70 + 60", "30", "es"),
    ],
)
def test_one_that_does_not_make_the_sum_is_still_wrong(turn, expression, said, language):
    assert facts(turn, language) == (claims.Fact(expression, said, False),)


@pytest.mark.parametrize(
    ("turn", "language"),
    [
        ("2 menos 7 son 5 y pido 1", "es"),
        ("2 menos 7 es 5, me presto 1", "es"),
        ("2 minus 7 is 5, borrow 1", "en"),
    ],
)
def test_one_borrowed_is_not_called_wrong(turn, language):
    checked = claims.check(turn, [], [], language)

    assert not checked.facts and not checked.unsure


def test_one_borrowed_that_does_not_make_it_is_wrong():
    assert facts("2 menos 7 son 4 y pido 1") == (claims.Fact("2 − 7", "4", False),)


@pytest.mark.parametrize(
    ("line", "turn", "language"),
    [
        (SUM, "7 más 8 son 5 y llevo 1, 2 más 1 más 1 son 4, entonces 45", "es"),
        (SUM_IN_ENGLISH, "7 plus 8 is 5, carry the 1, 2 plus 1 plus 1 is 4, so 45", "en"),
    ],
)
async def test_a_sum_by_columns_is_right_all_through(line, turn, language):
    told, marks = await checked(turn, line, drawn=None, language=language)

    assert told.startswith(
        "Verified in code, exactly. Right: 7 + 8 = 15; 2 + 1 + 1 = 4; 27 + 18 = 45."
    )
    assert "Wrong" not in told and marks == 1


def test_it_is_no_mistake_at_hand_for_the_tutor():
    said = [(False, SUM), (True, "7 más 8 son 5 y llevo 1")]

    assert claims.slips(said, "es") == ()
