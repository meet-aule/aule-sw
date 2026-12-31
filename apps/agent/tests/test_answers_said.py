"""The ways a student says the right answer of an exam question, and what is
near it and is not one (``review``); and which of their answers are to the
clue they were just given. All are invented.
"""

import pytest

from aule_agent.review import Question, Review
from aule_agent.written import Written


def asks(text, right, *options, accepts=()):
    hints = Written(hint="Dibújalo y mira otra vez.")
    return Question(3, text, right, options, accepts=accepts, written=hints)


def counts(said, question, language="es"):
    return Review((question,)).heard(said, "¿Cómo la pensaste?", language).reached


GREATER = asks("¿Qué fracción es mayor, 3/5 o 4/9?", "3/5", "3/5", "4/9", "son iguales")
RED_PART = asks(
    "Una rueda tiene 5 partes iguales y 1 es roja. ¿Qué fracción es?", "1/5", "1/5", "1/4"
)
COLD = asks("Hay 15 panes para 12 niños. ¿Alcanza?", "Sí, sobran 3", "Sí, sobran 3", "No, faltan 3")


# Regression: #960. Each of these was right and did not count, turn after turn.
@pytest.mark.parametrize(
    ("question", "right", "other"),
    [
        # One that wins, in another word than the question's.
        (
            GREATER,
            ["3/5 es más grande", "3/5 gana", "3/5 es más grande que 4/9", "es mayor 3/5",
             "pensé que 4/9 era más grande, pero es 3/5"],
            ["4/9 es más grande", "3/5 es más chico", "3/5 no es más grande", "más grande",
             "4/9 es más chico que 3/5", "pensé que 3/5 era más grande, pero es 4/9"],
        ),
        (
            asks("¿Qué número es menor, 13 o 31?", "13", "13", "31"),
            ["el 13 es más chico", "13 es más pequeño", "13 es menos"],
            ["13 es más grande", "13 es más", "31 es más chico"],
        ),
        (
            asks("La papaya pesa 5/8 kg y la piña 3/8. ¿Cuál es más pesada?", "la papaya",
                 "la papaya", "la piña"),
            ["la papaya pesa más", "la papaya gana"],
            ["la papaya pesa menos", "la piña pesa más"],
        ),
        (
            asks("¿Cuál es más barato, el rojo o el azul?", "el rojo", "el rojo", "el azul"),
            ["el rojo cuesta menos", "el rojo es más barato"],
            ["el rojo es más caro", "el rojo cuesta más", "el azul es más caro"],
        ),
        # Percents, decimals and thousands.
        (
            asks("De 20 niños, 7 usan lentes. ¿Qué porcentaje es?", "35 %", "7 %", "35 %"),
            ["35 por ciento", "treinta y cinco por ciento", "35%"],
            ["7 por ciento", "más de 35 por ciento"],
        ),
        (
            asks("¿Cuánto es 40,5 + 5,1?", "45,6", "45,6", "45,06"),
            ["45 con 6", "cuarenta y cinco con seis"],
            ["45,06", "45 coma cero seis"],
        ),
        (
            asks("Pagas 12 soles y 5 céntimos. ¿Cuánto es?", "S/ 12,05", "S/ 12,05", "S/ 12,50"),
            ["12 soles y 5 céntimos", "doce soles con cinco"],
            ["12,50", "doce con cincuenta"],
        ),
        (
            asks("Reparte 9 panes entre 2. ¿Cuánto toca?", "4,5", "4,5", "5,4"),
            ["cuatro y medio", "4 y medio", "4 panes y medio", "4 1/2"],
            ["4", "4 y 5", "cinco y medio", "medio"],
        ),
        (
            asks("¿Cuánto junta?", "S/ 10 500", "S/ 10 500", "S/ 10 050"),
            ["10 mil 500", "diez mil quinientos soles"],
            ["10 mil 50", "10 mil", "500"],
        ),
        # A fraction, a ratio and how many times.
        (
            RED_PART,
            ["1 sobre 5", "una de cada 5", "una de cinco", "la quinta parte"],
            ["una de 4", "5 de 1", "más de la quinta parte", "la cuarta parte"],
        ),
        (
            asks("Hay 4 vasos de agua y 5 de jugo. ¿Cuál es la razón?", "4/5", "4/5", "5/4"),
            ["4 a 5", "cuatro a cinco", "4 es a 5"],
            ["5 a 4", "4 a 9"],
        ),
        (
            asks("El lado crece 5 veces. ¿Por cuánto se multiplica el área?", "25", "5", "25"),
            ["25 veces", "por 25"],
            ["5 veces", "por 5"],
        ),
        (
            asks("¿Cuál es el coeficiente de 14x?", "14", "7", "14", "x"),
            ["14 equis"],
            ["7 equis", "x"],
        ),
        (
            asks("Resuelve 3x = 27.", "9", "9", "24"),
            ["equis es igual a 9"],
            ["equis es igual a 24"],
        ),
        # A no of its own, a yes with an «y» and an option checked with a «¿no?».
        (
            asks("La bolsa no tiene azules. ¿Qué tan probable es sacar una azul?", "imposible",
                 "seguro", "imposible", accepts=("no se puede",)),
            ["no se puede", "es que no se puede", "no se puede sacar una azul"],
            ["se puede", "sí se puede", "no es imposible"],
        ),
        (COLD, ["sí, y sobran 3", "sí y quedan 3"], ["no, sobran 3", "sí, y faltan 3", "sí"]),
        (
            asks("¿Qué bolsa conviene?", "A", "A", "B"),
            ["la A, ¿no?", "A, ¿no?"],
            ["B, ¿no?", "a ver"],
        ),
    ],
)  # fmt: skip
def test_the_right_answer_in_other_words_counts_and_what_is_near_it_does_not(
    question, right, other
):
    for said in right:
        assert counts(said, question), said
    for said in other:
        assert not counts(said, question), said


def test_so_it_is_in_english():
    which = asks("Which is greater, 3/5 or 4/9?", "3/5", "3/5", "4/9")
    for said in ("3/5 is bigger", "three fifths is larger", "3/5 is bigger than 4/9"):
        assert counts(said, which, "en"), said
    assert not counts("3/5 is smaller", which, "en")
    assert not counts("4/9 is bigger", which, "en")
    percent = asks("7 of 20 kids wear glasses. What percent is that?", "35 %", "7 %", "35 %")
    assert counts("35 percent", percent, "en") and not counts("7 percent", percent, "en")


ANGLE = asks("Dos ángulos de un triángulo miden 50 y 60. ¿Cuánto mide el otro?", "70", "70", "110")
SHADED = asks("Se pinta 1 de 3 partes de un círculo. ¿Cuántos grados son?", "120", "1/3", "120")
SIDE = asks("El lado pasa de 3 a 15. ¿Cuántas veces más grande es el área?", "25", "5", "25")
MEMBERS = asks("Un club tiene 90 socios y entran 12 cada año. ¿Cuántos tiene en 3 años?", "126")


# Regression: #960. The value that a clue asked for was read as a wrong answer to the
# question, and one to the question asked again as one to a clue.
@pytest.mark.parametrize(
    ("question", "since", "said", "wrong"),
    [
        (SHADED, "¿Qué fracción del círculo está pintada?", "1/3", False),
        (ANGLE, "¿Cuánto suman 50 y 60?", "110", False),
        (SIDE, "¿Por cuánto se multiplicó el lado?", "5 veces", False),
        (GREATER, "¿En cuántas partes se corta cada entero?", "9", False),
        (ANGLE, "Entonces, ¿cuánto mide el otro?", "110", True),
        (GREATER, "Dibuja los dos enteros y compara.", "4/9", True),
        (MEMBERS, f"¡Eso es! Ahora una parecida. {MEMBERS.text}", "102", True),
    ],
)
def test_a_value_that_answers_the_clue_is_no_wrong_answer(question, since, said, wrong):
    review = Review((question,)).heard("mmm, creo que algo", "¿Cómo la pensaste?", "es")
    assert (review.heard(said, since, "es").read == "wrong") is wrong
    # The right one counts after any clue.
    assert review.heard(question.right, since, "es").reached


# The reason after an answer has numbers of its own, and says the answer again.
@pytest.mark.parametrize(
    ("question", "right", "other"),
    [
        (
            asks("−x + 6x = □x. ¿Qué número va en el cuadro?", "5", *options),
            ["es 5", "5, porque menos x más 6x es 5x", "5 porque -x + 6x = 5x",
             "cinco, porque menos equis más seis equis es cinco equis", "5 porque 6x - x = 5x",
             "5 porque 6 menos 1 es 5", "5 porque -5x + 10x = 5x", "5, ya que 6 menos 1 es 5",
             "5 xq 6-1=5", "5, por que 6 menos 1 es 5"],
            ["7, porque 5 más 2 es 7", "7 porque 6x + x = 7x", "-5, porque x menos 6x es -5x",
             "no es 5, porque x más 6x es 7x", "¿por qué 5?", "no sé por que 5",
             "5 o 7, porque se suma"],
        )
        for options in ((), ("5", "7", "−7"), ("5", "−5", "7"), ("5x", "5", "−7"))
    ]
    + [
        (
            asks("¿A qué es igual −x + 6x?", "5", "5", "5x", "7x"),
            ["5, porque menos x más 6x es 5x"],
            ["5x, porque menos x más 6x es 5x", "5x"],
        ),
        (
            asks("2x + 1 = −9. ¿Cuánto vale x?", "−5", "5", "−5", "−4"),
            ["-5, porque 2x es -10", "menos 5, porque 2 por menos 5 es menos 10"],
            ["5, porque 2x es 10", "-4, porque 2x es -8", "-4 porque -5 más 1 es -4"],
        ),
        (
            asks("¿Qué números al cuadrado dan 81?", "9 y −9", "9", "9 y −9"),
            ["9 y -9, porque 9 por 9 es 81", "9, porque 9 por 9 es 81, y también -9"],
            ["9, porque 9 por 9 es 81"],
        ),
    ],
)  # fmt: skip
def test_the_reason_after_an_answer_is_no_other_answer(question, right, other):
    for said in right:
        assert counts(said, question), said
    for said in other:
        assert not counts(said, question), said


def test_nor_is_it_in_english():
    question = asks("What number goes with x in −x + 6x?", "5", "5", "−5", "7")
    for said in ("5, because minus x plus 6x is 5x", "5 since 6 minus 1 is 5"):
        assert counts(said, question, "en"), said
    for said in ("7, because 5 plus 2 is 7", "-5 because x - 6x = -5x"):
        assert not counts(said, question, "en"), said
