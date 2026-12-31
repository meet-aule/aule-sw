"""The answer of a student who reasons aloud to an exam question that asks which
is greater, or which is lesser (``greater``, ``review``). All are invented.
"""

import pytest

from aule_agent.review import Question, Review
from aule_agent.written import Written


def asks(text, right, *options):
    return Question(3, text, right, options, written=Written(hint="Dibújalos y compara."))


def read(said, question, language="es"):
    now = Review((question,)).heard(said, "¿Cómo la pensaste?", language)
    return "right" if now.reached else now.option or now.read


GREATER = asks("¿Qué fracción es mayor, 3/4 o 2/5?", "3/4", "3/4", "2/5", "son iguales")
LESSER = asks("Compara 3/4 y 2/5. ¿Cuál es menor?", "2/5", "3/4", "2/5")
WHY = "a 3/4 le falta 1/4 y a 2/5 le falta 3/5"


# Regression: #986. A long reason names both options, so none of these was read, and
# the question stayed open turn after turn.
@pytest.mark.parametrize(
    "said",
    [
        f"{WHY}. 1/4 es más chico que 3/5, a 3/4 le falta menos así que 3/4 es el mayor?",
        f"3/4 es mayor. {WHY}, 1/4 es más chico que 3/5. en cruz: 3x5=15 y 4x2=8, el 15 gana",
        f"{WHY}, entonces 3/4 es más grande",
        f"{WHY}. o sea 3/4 > 2/5",
        f"{WHY}, así que es 3/4, ¿no?",
        f"creo que la mayor es 3/4, {WHY}",
        f"sí, 3/4 es mayor a 2/5. {WHY}, no sé por qué se hace así",
        "3/4 es mayor que 1/2 y 2/5 es menor que 1/2, así que 3/4 es mayor",
        "3/4 es mayor. a 3/4 le falta 1/4, así que 1/4 es más chico",
        f"3/4 es el mayor de los dos. 2/5 no es mayor. {WHY}",
        f"pensé que 2/5 es mayor, pero {WHY} así que 3/4 es mayor",
    ],
)
def test_the_one_that_a_long_reason_says_wins_is_the_answer(said):
    assert read(said, GREATER) == "right"
    # Of the same words, with the options changed over, it is the other one.
    other = said.replace("3/4", "@").replace("2/5", "3/4").replace("@", "2/5")
    assert read(other, GREATER) == "2/5"


@pytest.mark.parametrize(
    "said",
    [
        WHY,
        "a 3/4 le falta menos",
        f"{WHY}, así que 1/4 es más chico que 3/5",
        "son 3 de 4, entonces 3/4",
        # Of two of them, or of one and then of the other.
        f"3/4 es mayor. {WHY}, así que 2/5 es mayor",
        f"2/5 es mayor. {WHY}, así que 3/4 es mayor",
        f"3/4 es mayor y 2/5 es mayor. {WHY}",
        f"3/4 es mayor que 2/5. {WHY}, por eso 2/5 es mayor que 3/4",
        f"la mayor es 3/4. {WHY}, o sea que 2/5 > 3/4",
        f"3/4 es mayor. {WHY}. ninguna es mayor",
        "3/4 es mayor que 1/2 pero 2/5 es más grande, no sé",
        # Taken back, or in doubt.
        *(
            f"3/4 es mayor. {WHY}. {after}"
            for after in (
                *("no, espera", "ah no", "mentira", "no sé", "es al revés", "me equivoqué"),
                *("¿o es 2/5?", "¿y si 2/5 es mayor?", "mejor 2/5", "ah no es 2/5"),
                *("la otra es mayor", "aunque creo que 2/5 es mayor", "quise decir 2/5"),
            )
        ),
        f"{WHY}, así que 3/4 es mayor. no, 2/5 es mayor",
        # Denied, supposed, asked about, or said by somebody else.
        f"3/4 no es mayor. {WHY}",
        f"{WHY}, así que 3/4 es menor",
        f"si 3/4 es mayor, {WHY}",
        f"¿por qué 3/4 es mayor? {WHY}",
        f"mi hermano dice: 3/4 es mayor. {WHY}",
        # Of its pieces.
        f"los pedazos de 3/4 son más grandes. {WHY}",
    ],
)
def test_no_answer_is_read_where_none_is_plain(said):
    assert read(said, GREATER) != "right"
    assert read(said.replace("3/4 es mayor", "3/4 es el mayor"), GREATER) != "right"


def test_a_doubt_at_the_end_holds_back_all_of_a_supposed_turn():
    whole = f"si divido en partes iguales, {WHY}, así que 3/4 es la mayor"
    for doubt in ("pero ya no sé", "tengo dudas", "ni idea", "no entiendo", "me equivoqué"):
        assert read(f"{whole}. {doubt}", GREATER) != "right", doubt
        assert read(f"3/4 es mayor. {WHY}. {doubt}", GREATER) != "right", doubt
    # Not to know how to say why is no doubt of the answer.
    for why in ("no sé por qué", "no sé cómo explicarlo", "no entiendo por qué"):
        assert read(f"3/4 es mayor. {WHY}. {why}", GREATER) == "right", why


def test_the_one_it_is_greater_than_is_not_the_answer():
    # The question does not name them: the last number of the turn counted.
    question = asks("Elige la fracción mayor.", "3/4", "3/4", "2/5")
    for why in (WHY, f"{WHY}. 5 es mayor que 4", "si divido en partes iguales, le falta 1/4"):
        assert read(f"{why}, entonces 2/5 es mayor que 3/4", question) != "right", why
        assert read(f"{why}, entonces 3/4 es mayor que 2/5", question) != "2/5", why
    assert read("3/4 es mayor que 1/2 y 2/5 es más grande", question) != "right"
    assert read("la mayor es 3/4, porque le falta 1/4. pero 2/5 es mayor", question) != "right"


def test_one_only_named_before_the_reason_is_right_but_not_called_wrong():
    assert read(f"es 3/4. {WHY}", GREATER) == "right"
    # It may answer something else that the tutor asked of it.
    assert read(f"es 2/5. {WHY}", GREATER) == ""


def test_the_lesser_one_is_the_answer_only_where_it_is_asked():
    for said in (
        f"2/5 es menor. {WHY}, así que 3/4 es mayor",
        f"{WHY} así que 2/5 es más chico que 3/4",
        "3/4 es mayor, a 2/5 le falta más así que 2/5",
    ):
        assert read(said, LESSER) == "right", said
    assert read(f"{WHY} así que 3/4 es menor", LESSER) == "3/4"
    for said in (
        f"3/4 es mayor. {WHY}",
        f"2/5 es mayor. {WHY}",
        f"{WHY} así que 1/4 es más chico",
        f"2/5 es menor. {WHY}, así que 3/4 es menor",
        # Which of the two they mean is not plain.
        f"{WHY}, así que 2/5 gana",
    ):
        assert read(said, LESSER) != "right", said


def test_it_is_of_what_the_question_asks():
    cakes = asks(
        "Ana comió 3/4 de su torta y Luis 2/5. ¿A quién le queda más?", "Luis", "Ana", "Luis"
    )
    why = "a Ana le queda 1/4 y a Luis 3/5"
    assert read(f"{why}, así que a Luis le queda más", cakes) == "right"
    assert read(f"{why}, así que a Ana le queda más", cakes) == "Ana"
    assert read(f"{why}. Luis comió más", cakes) != "right"

    boxes = asks(
        "La caja roja pesa 5/8 kg y la azul 3/8. ¿Cuál es más pesada?", "la roja", "la roja",
        "la azul",
    )  # fmt: skip
    assert read("la roja pesa más. 5/8 y 3/8, tiene más octavos", boxes) == "right"
    assert read("5/8 es más que 3/8, así que la azul es más pesada", boxes) == "la azul"
    assert read("la roja es más pesada, pero la azul es más pesada", boxes) != "right"


def test_one_that_only_beats_another_is_no_greatest_of_three():
    of_three = asks("¿Cuál es el mayor: 0,5; 0,35 o 0,405?", "0,5", "0,5", "0,35", "0,405")
    assert read("0,5 es el mayor. 0,35 tiene 3 décimos y 0,405 tiene 4", of_three) == "right"
    assert read("0,405 es mayor que 0,35. 0,35 tiene 3 décimos", of_three) == ""
    assert read("0,5 es mayor que 0,35. pero 0,405 es el mayor", of_three) != "right"


def test_a_number_that_wins_in_the_reason_is_no_wrong_answer():
    for said in ("en cruz: 3x5=15 y 4x2=8, el 15 gana", "5 es mayor que 4", "1/4 es menos que 3/5"):
        assert read(said, GREATER) == "", said
    assert read("15", GREATER) == "wrong"


# Regression: #986. Two that were wrong and counted, long or short.
def test_what_lacks_more_is_not_the_greater_one_and_a_no_may_have_lost_its_comma():
    assert read("a 3/4 le falta más", GREATER) != "right"
    assert read("a 2/5 le falta menos", LESSER) != "right"
    pencils = asks("Hay 4 cajas con 6 lápices. ¿Cuántos hay?", "24", "24", "18")
    assert read("24, ah no es 18", pencils) != "right"
    assert read("24, y no 18", pencils) == read("24, no es 18", pencils) == "right"


def test_so_it_is_in_english():
    question = asks("Which fraction is greater, 3/4 or 2/5?", "3/4", "3/4", "2/5")
    why = "3/4 needs 1/4 and 2/5 needs 3/5"
    for said in (
        f"3/4 is greater. {why}",
        f"{why}. 1/4 is smaller than 3/5, so 3/4 is the greater one?",
        f"I think 3/4 is bigger, isn't it? {why}",
        f"{why}, so it's 3/4",
    ):
        assert read(said, question, "en") == "right", said
    assert read(f"{why}, so 2/5 is bigger", question, "en") == "2/5"
    for said in (
        f"3/4 is greater. {why}, so 2/5 is bigger",
        f"3/4 is greater. {why}. no wait",
        f"3/4 is greater. {why}. or is it 2/5?",
        f"3/4 is greater. {why}. the other one is bigger",
        f"3/4 is not greater. {why}",
        f"if 3/4 is greater, {why}",
        f"{why} so 1/4 is smaller",
    ):
        assert read(said, question, "en") != "right", said
