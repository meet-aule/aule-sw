"""Expressions with a letter (``expressions``): which texts are one, which two
are the same, and which one a turn gives as its answer. All are invented.
"""

import pytest

from aule_agent.expressions import comes_to, forms, given, key, read

RIGHT = key("4n + 2")
N = frozenset("n")


def answer(said, language="es", *, not_theirs=()):
    """What a turn gives, as it is written in it. None when nothing is plain."""
    turn = read(said, N, language)
    one = given(turn, RIGHT, not_theirs)
    return one and turn.text[one.start : one.end]


def is_right(said, language="es"):
    one = given(read(said, N, language), RIGHT)
    return one is not None and one.form == RIGHT.form


# --- what is one ------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "4n + 2",
        "6n",
        "4(n + 2)",
        "n/2",
        "3/4 n",
        "n²",
        "x^2 + 1",
        "2ab",
        "ab + 2",
        "2πr",
        "a²",
        "b × h / 2",
        "4m + 2",
        "3 x n",
        "x > 3",
        "3x + 5 = 20",
        "4n + 2 canicas",
        "5 ene más 3",
        "cinco equis menos dos",
    ],
)
def test_a_key_with_a_letter_is_an_expression(text):
    assert key(text) is not None


@pytest.mark.parametrize(
    "text",
    [
        # Numbers, names and what a letter is worth.
        *("24", "3/4", "5 x 3 = 15", "5 x □ = 30", "n", "x = 5", "de 10-12 años"),
        *("Bolsa A", "A y B", "A: 3, B: 5", "A = 3 y B = 5", "Sección A (12)", "de 3 a 5"),
        # Measures, money, hours.
        *("5 m", "15 m²", "4 m × 3 m", "1 m 20 cm", "60 km/h", "25 °C", "3 c/u", "S/ 12,50"),
        *("3 p. m.", "2 h 15 min", "100 g", "20% de n", "P(A) = 3/4", "n.º 3"),
        # Two of them, or one that is not read whole.
        *("4n + 2 ó 6n", "3 < x < 5", "4n/0", "((((((((n", "999999999999n"),
    ],
)
def test_any_other_key_is_none(text):
    assert key(text) is None


def test_a_sum_to_do_and_a_number_with_a_sign_are_two():
    assert {key(text).kind for text in ("12 × 5", "5 x (3 + 2)", "2³")} == {"operation"}
    assert {key(text).kind for text in ("−6", "-6", "x = −5", "−2,5 °C", "−3/4")} == {"number"}
    assert {key(text).kind for text in ("−12 y 12", "x = −2, x = 3", "±12", "entre −3 y 5")} == {
        "numbers"
    }
    assert key("6") is None and key("6", signed=True).kind == "number"
    assert key("−6,0").form == key("−6").form
    assert key("−6/8").form != key("−3/4").form


@pytest.mark.parametrize(
    ("said", "worth"),
    [
        *(("menos seis", -6), ("-6", -6), ("negativo 6", -6), ("6 negativo", -6), ("- 6", -6)),
        *(("6 grados bajo cero", -6), ("menos 6 bajo cero", -6), ("menos dos coma cinco", -2.5)),
        *(("menos 2 y medio", -2.5), ("6", 6), ("la B - 6", 6)),
    ],
)
def test_a_number_and_its_sign(said, worth):
    (one,) = read(said, frozenset(), "es").found
    assert one.kind == "number" and one.worth[0] == worth


def test_the_question_tells_a_letter_from_a_unit():
    assert key("5 m", "Hay m bolsas con 5 canicas.") is not None
    assert key("5 m", "¿Cuántos m mide la cuerda?") is None


# --- which two are the same -------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        *("4n + 2", "4n+2", "4 n + 2", "4N + 2", "4n más 2", "4 ene más 2", "cuatro ene más dos"),
        *("4 por n más 2", "4 x n + 2", "n × 4 + 2", "4 veces n más 2", "(4n) + 2"),
        *("2 + 4n", "dos más cuatro ene", "T = 4n + 2", "4n + 2 = 14"),
    ],
)
def test_the_same_however_it_is_put(said):
    assert is_right(said)


def test_the_same_in_english():
    for said in ("4 n plus 2", "four n plus two", "2 plus 4 times n"):
        assert is_right(said, "en")


@pytest.mark.parametrize(
    "said",
    [
        *("4(n + 2)", "cuatro por paréntesis ene más dos", "4n", "n + 4", "6n", "4n - 2", "4 + 2n"),
        # A sign that was not heard, or words in its place.
        *("4n 2", "canicas más 4n", "4n más algo", "42n"),
        *("n = 3", "la B", "42", "4 y 2"),
    ],
)
def test_another_one_is_never_the_same(said):
    assert not is_right(said)


def test_what_only_comes_to_the_same_is_told_apart():
    for said in ("2(2n + 1)", "3n + n + 2", "4(n + 1/2)"):
        assert not is_right(said)
        assert comes_to(read(said, N, "es"), RIGHT)
    assert not comes_to(read("4(n + 2)", N, "es"), RIGHT)


def test_an_equation_and_an_inequality_have_two_sides():
    whole = key("3x + 5 = 20")
    x = frozenset("x")
    for said in ("tres equis más cinco es igual a veinte", "20 = 5 + 3x"):
        assert whole.form in forms(read(said, x, "es"))
    for said in ("3x + 5", "3x = 15", "3x + 5 = 21"):
        assert whole.form not in forms(read(said, x, "es"))
    over = key("x > 3").form
    assert over in forms(read("equis es mayor que tres", x, "es"))
    assert over in forms(read("3 < x", x, "es"))
    assert over not in forms(read("x < 3", x, "es"))


@pytest.mark.parametrize(
    ("whole", "said", "letters"),
    [
        ("4n − 1", "cuatro ene menos uno", "n"),
        ("1 + 4n", "uno más cuatro ene", "n"),
        ("n/2", "ene entre dos", "n"),
        ("2x²", "dos equis al cuadrado", "x"),
        ("3/4 n", "tres cuartos de ene", "n"),
        ("2πr", "dos por pi por r", "πr"),
        ("3a + 2b", "3a más 2b", "ab"),
        ("2y + 3", "2 y más 3", "y"),
    ],
)
def test_its_signs_and_letters_in_words(whole, said, letters):
    assert key(whole).form in forms(read(said, frozenset(letters), "es"))


# --- which one a turn gives -------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        *("la B, 4n + 2", "la B - 4n + 2", "es 4n + 2 y ya", "creo que es la de 4n + 2"),
        # With its check beside it.
        *("4n + 2 jeje, probé con n = 3: 12 + 2 = 14", "probé con n = 3 y da 14, es 4n + 2"),
        *("4n + 2 porque son 4n de las bolsas y 2 sueltas", "¿4n + 2?", "4n + 2 no?"),
        # Another one is denied, was the mistake or came before.
        *("4n + 2, el 6n fue error mío", "el 6n fue error mío es 4n + 2", "no es 6n, es 4n + 2"),
        *("no es 6n es 4n + 2", "4n + 2 y no 6n", "6n no, 4n + 2", "6n, no, 4n + 2"),
        *("antes puse 6n, ahora 4n + 2", "me equivoqué con 6n, es 4n + 2", "6n pero es 4n + 2"),
        *("primero 4n, o sea 4n + 2", "son 4n de las bolsas y 2 sueltas, 4n + 2"),
        *("no, es 4n + 2", "me equivoqué, es 4n + 2", "es más o menos 4n + 2"),
    ],
)
def test_the_one_they_mean(said):
    assert is_right(said)


def test_the_one_they_mean_in_english():
    for said in (
        "B, 4n + 2, I tried n = 3 and got 14",
        "not 6n, it's 4 n plus 2",
        "6n was my mistake, 4n + 2",
        "I first put 6n but it's 4n + 2",
    ):
        assert is_right(said, "en")
    for said in ("it isn't 4n + 2", "4n + 2 or 6n", "why 4n + 2?"):
        assert not is_right(said, "en")


@pytest.mark.parametrize(
    "said",
    [
        # Nothing tells which of two is theirs.
        *("4n + 2 o 6n", "4n + 2, 6n", "entre 4n + 2 y 6n", "4n + 2 es mejor que 6n"),
        *("no es 4n + 2", "4n + 2 no es", "4n + 2 está mal", "no creo que sea 4n + 2"),
        *("no sé si es 4n + 2", "¿qué es 4n + 2?", "¿por qué 4n + 2?", "¿cuánto es 4n + 2?"),
        *("no entiendo 4n + 2", "dime si es 4n + 2"),
    ],
)
def test_none_when_it_is_not_plain(said):
    assert answer(said) is None


def test_the_last_one_said_takes_the_place_of_the_first():
    assert answer("4n + 2, no, 6n") == "6n"
    assert answer("4n + 2 pero creo que es 6n") == "6n"


def test_one_that_the_question_gives_is_not_theirs():
    of_the_question = forms(read("Simplifica 3n + n + 2.", N, "es"))
    assert answer("3n + n + 2 es 4n + 2", not_theirs=of_the_question) == "4n + 2"
    assert answer("3n + n + 2", not_theirs=of_the_question) is None
