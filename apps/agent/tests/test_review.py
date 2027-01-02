"""A session over the student's exam, followed in code (``review``): what
gives the right answer of a question, what moves the session on, and the one
line the model reads of it. Every question, answer and sentence is invented.
"""

import asyncio
from dataclasses import replace
from unittest.mock import AsyncMock, patch

import pytest
from livekit.agents import Agent, ModelSettings, ToolResult, llm
from test_backing import Model, conversation, step
from test_backing import words as voiced
from test_board import Page, Screen
from test_checks import calls_in, spoken, the_tutor_said
from test_end_session import end_session
from test_tutor import (
    ALLOW,
    HAZARD,
    ScriptedChecker,
    ScriptedGates,
    Session,
    enter,
    model_reads,
    request_for_a_reply,
    tool,
)

from aule_agent import claims
from aule_agent.replies import REPLIES
from aule_agent.review import (
    GREETED,
    JUST_SOLVED,
    OVER,
    SETTLED,
    SOLVED,
    Question,
    Rest,
    Review,
    asks_for_missed,
    asks_to_go_on,
    questions_from,
    says,
)
from aule_agent.script import Reviewed
from aule_agent.tutor import NOT_ENDED, SESSION_CLOSING, SHOWN, STOP_ASKED, OpenExercise, Tutor
from aule_agent.written import AGAIN, Written


@pytest.fixture(autouse=True)
def no_waiting_for_a_missing_reply(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)


def written(*lines):
    return {"kind": "exercise", "lines": list(lines)}


BOXES = Question(
    3,
    "Hay 4 cajas con 6 lápices cada una. ¿Cuántos lápices hay?",
    "24",
    ("10", "24", "46"),
    written("Hay 4 cajas con 6 lápices cada una.", "¿Cuántos lápices hay?"),
)
CAKE = Question(
    5,
    "Una torta tiene 4 tajadas y se comen 2. ¿Qué parte se comió?",
    "2/4",
    ("2/4", "4/2"),
    written("Una torta tiene 4 tajadas y se comen 2.", "¿Qué parte se comió?"),
)
SHAPE = Question(
    9, "¿Qué figura tiene tres lados?", "El triángulo", ("El triángulo", "El cuadrado")
)
PRICE = Question(11, "¿Cuánto cuesta el cuaderno?", "S/ 12,50", ("S/ 12,50", "S/ 12,05"))
HALF = Question(12, "Which one is bigger, 1/2 or 1/3?", "1/2", ("1/2", "1/3"))
SHARED = Question(13, "Sam shares 24 stickers among 4 friends. How many does each get?", "6")
MARBLES = Question(
    14,
    "Hay n bolsas con 4 canicas y 2 sueltas. ¿Qué expresión da el total?",
    "4n + 2",
    ("n + 4", "4n + 2", "6n", "4(n + 2)"),
)
MISSING = Question(
    8,
    "Rosa tiene 27 figuritas y quiere llegar a 45. ¿Cuántas le faltan?",
    "18",
    ("18", "22", "72"),
    written("Rosa tiene 27 figuritas y quiere llegar a 45.", "¿Cuántas le faltan?"),
)
NEEDED = Question(8, "Rosa has 27 stickers and wants to reach 45. How many more?", "18")
# Long enough for a reply that puts it to be said short.
FAIR = Question(
    7,
    "En una feria escolar hay 3 mesas largas con 8 platos cada una. En cada plato ponen 2 panes. "
    "¿Cuántos panes hay en total en la feria?",
    "48",
    (),
    written("En una feria escolar hay 3 mesas largas con 8 platos."),
)
BEADS = Question(
    14,
    "A string has 5 red beads and 7 blue ones. How many beads are there?",
    "12",
    (),
    written("A string has 5 red beads and 7 blue ones."),
)
CANS = Question(15, "Hay 7 latas y traen 5 más. ¿Cuántas latas hay?", "12", ("2", "12", "13"))
RIBBON = Question(16, "Una cinta mide 7 cm y otra 5 cm. ¿Cuántos centímetros miden juntas?", "12")
# A number to find, a fraction of pieces and a name of a chart.
FACTOR = Question(17, "5 por 6 es igual a 10 por el número que falta. ¿Cuál es?", "3")
FACTOR_EN = Question(17, "5 times 6 is 10 times the missing number. What is it?", "3")
PIE = Question(18, "Un queque tiene 7 partes y se comen 3. ¿Qué fracción es?", "3/7")
PIE_EN = Question(18, "A cake has 7 parts and 3 are eaten. What fraction is that?", "3/7")
LEFT = Question(18, "Un queque tiene 7 partes y se comen 3. ¿Cuántas quedan?", "4")
COLORS = Question(
    19,
    "¿Qué color eligieron más niños?",
    "rojo",
    show={
        "kind": "bar_chart",
        "title": "Colores",
        "bars": [{"label": "rojo", "value": 8}, {"label": "azul", "value": 5}],
    },
)
# A step of the first asks for a number, as the next ones do, and may have theirs.
DOUBLES = Question(
    20,
    "Cada caja tiene el doble de canicas que la anterior: 3, 6, 12 y 24. "
    "¿Cuántas tendrá la siguiente?",
    "48",
)
GAP = Question(21, "5 × 6 = 3 × □. ¿Qué número falta?", "10", show=written("5 × 6 = 3 × □"))
GAP_EN = Question(21, "5 × 6 = 3 × □. What number is missing?", "10")
SPLIT = Question(22, "48 ÷ 6 = □. ¿Qué número falta?", "8")
SERIES = Question(23, "¿Qué número sigue? 4, 8, 12", "16")
A_STEP = "Sí, 5 más 1 es 6. Revisa: ¿qué número por 3 da 6?"
TRIED = (
    "ya te dije que 5 x 6 da 30 jaja, entonces 3 x □ tiene que dar 30. probé 3 x 9 = 27 y es "
    "poquito, 3 x 10 = 30?? 10+10+10 = 30, es el 10"
)


def votes(*bars):
    return {
        "kind": "bar_chart",
        "title": "Votos",
        "bars": [{"label": label, "value": value} for label, value in bars],
    }


MODE = Question(24, "¿Cuál es la moda?", "azul", show=votes(("rojo", 4), ("azul", 7), ("verde", 5)))
MOST = Question(25, "Which colour got the most votes?", "blue", show=votes(("red", 4), ("blue", 7)))
TWO_MORE = Question(26, "¿Qué color tuvo 2 votos más que el verde?", "azul", show=MODE.show)
IN_DOUBT = "mmm no sé bien... ¿la moda es el que tiene más? el azul tiene 7"

AT_HAND = (
    "The one at hand is exam question {}: if they speak of another problem, it does not answer "
    "this one, so come back to it in the same reply. Once they say its right answer, say so "
    "first, do not ask it again, and give one more like it before any other question."
)
REACHED = (
    "They have just said the right answer of exam question {}: say so in one short sentence and "
    "ask nothing more about it, not even why or in another form. In this same reply give one more "
    "like it, with other numbers."
)
ASIDE = (
    "What they have just said has no number of exam question {0}. Unless it is a step of it, it is "
    "of another problem and does not answer it: say so in a few words and, in this same reply, ask "
    "exam question {0} again."
)
SAID = (
    "The right answer of exam question {} has been said: ask nothing more about it. Give just one "
    "more like it, and once that is solved, say so and {}."
)
NEXT = (
    "Go to exam question {} now: {}. Ask about it, never go back to the ones before it, nor ask "
    "them which one they mean."
)
SOLVED_NEXT = JUST_SOLVED + NEXT.replace("Go to", "Then, in this same reply, go to")


# --- what gives the right answer ---------------------------------------------------


@pytest.mark.parametrize(
    ("question", "language", "words"),
    [
        (BOXES, "es", "24"),
        (BOXES, "es", "Son veinticuatro lápices."),
        (BOXES, "es", "Seis por cuatro es veinticuatro."),
        (BOXES, "es", "Me salió 24, porque son 4 cajas de 6."),
        (BOXES, "es", "Ya te dije, 24."),
        (BOXES, "es", "24, ¿no?"),
        (BOXES, "es", "No, son 24."),
        (BOXES, "es", "Yo puse 24."),
        (CAKE, "es", "Dos cuartos."),
        (CAKE, "es", "2/4 de la torta"),
        (SHAPE, "es", "Creo que el triángulo."),
        (PRICE, "es", "Doce soles con cincuenta."),
        (PRICE, "es", "12.50"),
        (HALF, "en", "I think it's one half."),
        (HALF, "en", "One half, because the pieces are bigger."),
        (SHARED, "en", "Each friend gets six."),
        # How they thought of it, and then the answer.
        (MISSING, "es", "Pienso cuánto le falta a 27 para llegar a 45, que es 18."),
        (MISSING, "es", "Pienso cuánto le falta a veintisiete para llegar a 45 que es dieciocho"),
        (MISSING, "es", "Le falta dieciocho."),
        (MISSING, "es", "Le faltan 18, porque 27 más 18 es 45."),
        (MISSING, "es", "Le faltan 18 para llegar a 45."),
        (MISSING, "es", "Ella necesita 18."),
        (NEEDED, "en", "She needs 18, because 27 plus 18 is 45."),
        (NEEDED, "en", "18 more to get to 45."),
        (NEEDED, "en", "I think how much 27 needs to get to 45, which is 18."),
        (NEEDED, "en", "I count from 27 up to 45, which is 18."),
        (SHARED, "en", "24 shared among 4 is 6."),
        # Regression: #910. Worked aloud up to the right number, it was not taken.
        (BEADS, "en", "5 plus 7, 12 beads"),
        (BEADS, "en", "Five plus seven... twelve."),
        (SHARED, "en", "24 over 4, then 6"),
        (CANS, "es", "Siete más cinco, doce."),
        (CANS, "es", "siete más cinco doce"),
        (CANS, "es", "Siete más cinco, doce lata."),
        (CANS, "es", "A ver, 7 más 3 son 10, más 2, 12 latas. 12."),
        (CANS, "es", "¿Siete más cinco? Doce."),
        (RIBBON, "es", "7 más 5, 12 cm"),
        (RIBBON, "es", "7 más 5 son 12, 12 centímetros."),
        (MISSING, "es", "27 más 10 son 37, más 8 son 45, entonces 18."),
        # What they conclude at the end, and what they say that it is not.
        (FACTOR, "es", "5 x 6 es 30 jaja. entonces 10 x 2 es 20, 10 x 3 es 30?? entonces es el 3"),
        (FACTOR, "es", "10 x 3 es 30, entonces es el 3 y no el 2 ni el 4"),
        (FACTOR, "es", "10 por 2 es 20, no llega. Sería el 3."),
        (FACTOR, "es", "10 por 3 es 30, ¿entonces es el 3?"),
        (FACTOR, "es", "Es el 3, no el 2."),
        (FACTOR_EN, "en", "10 times 3 is 30, so it is 3 and not 2 or 4"),
        # A fraction said as its pieces.
        (PIE, "es", "3 de 7?"),
        (PIE, "es", "Tres de los siete."),
        (PIE, "es", "3 de cada 7"),
        (PIE_EN, "en", "3 out of 7?"),
        # A name, and the number that says why.
        (COLORS, "es", "creo que rojo? el 8 es el más grande"),
        (COLORS, "es", "El 8 es el más alto, entonces el rojo."),
        (COLORS, "es", "Rojo, tiene 8."),
        # A question at the end that only asks whether it is right (#910).
        (CANS, "es", "7 más 5 es 12, entonces hay 12 no??"),
        # Regression: #981. It tells what it gives, with a doubt.
        (CANS, "es", "7 más 5 es 12?? jaja"),
        (BEADS, "en", "5 plus 7 is 12??"),
        (CANS, "es", "12, ¿verdad?!"),
        (CANS, "es", "Hay 12, ¿sí? jeje"),
        (CANS, "es", "12, ¿no es cierto?"),
        (COLORS, "es", "rojo no??"),
        (BEADS, "en", "5 plus 7 is 12, so there are 12, right??"),
        (BEADS, "en", "12, no??"),
        (BEADS, "en", "12, isn't it?"),
    ],
)
def test_the_right_answer_is_read_in_digits_in_words_and_by_its_text(question, language, words):
    assert says(words, question, language)


@pytest.mark.parametrize(
    ("question", "language", "words"),
    [
        (BOXES, "es", "No es 24."),
        (BOXES, "es", "24 o 46"),
        (BOXES, "es", "46"),
        (BOXES, "es", "Mi hermano tiene 24."),
        (BOXES, "es", "¿Por qué es 24?"),
        (BOXES, "es", "Hay 4 cajas con 6."),
        # The same amount in another form is for the tutor to judge.
        (CAKE, "es", "un medio"),
        (CAKE, "es", "cuatro medios"),
        (MISSING, "es", "cuánto es 18"),
        (MISSING, "es", "Le faltan 22 para llegar a 45."),
        (MISSING, "es", "Tengo 18 para regalar."),
        (MISSING, "es", "Pienso cuánto le falta a 27 para llegar a 45, que es 22."),
        (MISSING, "es", "Pienso cuánto le falta a 27 para llegar a 45, que no es 18."),
        (NEEDED, "en", "how much is 18"),
        (SHAPE, "es", "El cuadrado."),
        (SHAPE, "es", "El triángulo no."),
        (PRICE, "es", "Doce soles con cinco."),
        (HALF, "en", "One third."),
        (HALF, "en", "It is not one half."),
        (SHARED, "en", "I have six stickers at home."),
        (SHARED, "en", ""),
        # A number more of what they work out, or of something else.
        (CANS, "es", "7 más 5, más 12"),
        (CANS, "es", "5 más 12, 17"),
        (CANS, "es", "7, 12"),
        (CANS, "es", "7 más 5, no 12"),
        (CANS, "es", "7 más 5, 12 perros"),
        (CANS, "es", "cuánto es 7 más 5, 12?"),
        (CANS, "es", "7 menos 5 es 12??"),
        (BOXES, "es", "¿4 más 6 es 24?"),
        (BOXES, "es", "12 más 12 son 24"),
        (MISSING, "es", "27 más 18 son 45"),
        (FACTOR, "es", "10 por 3 es 30, entonces no es el 3"),
        (FACTOR, "es", "10 por 3 es 30"),
        (FACTOR, "es", "Es el 3 o el 4."),
        (FACTOR, "es", "Es el 2 y no el 3."),
        (PIE, "es", "7 de 3"),
        (PIE, "es", "No es 3 de 7."),
        # Not of a fraction.
        (LEFT, "es", "4 de 7"),
        (COLORS, "es", "El rojo tiene 8."),
        (COLORS, "es", "Rojo, no, el 8 no es."),
        (COLORS, "es", "¿Rojo? El azul es el más grande."),
        # A no that is no such question.
        (CANS, "es", "12 no"),
        (CANS, "es", "no, 12"),
        (CANS, "es", "No hay 12, ¿no?"),
        (COLORS, "es", "rojo no"),
        (BEADS, "en", "12 no"),
        (BEADS, "en", "Not 12, right?"),
    ],
)
def test_what_is_not_plainly_the_right_answer_is_left_to_the_tutor(question, language, words):
    assert not says(words, question, language)
    # And nothing is told of it: never that it was wrong.
    now = Review((question,)).heard(words, "", language)
    assert now.line == AT_HAND.format(question.number)


# Regression: #954. An answer with a letter was never read: its numbers are in the
# question, and its letter was no word of it.
@pytest.mark.parametrize("options", [MARBLES.options, ()])
def test_an_answer_with_a_letter_is_read_as_an_expression(options):
    asked = replace(MARBLES, options=options)
    for said in (
        "la B, 4n + 2",
        "es 4n + 2 y ya",
        "4n + 2 jeje, probé con n = 3: 12 + 2 = 14",
        "4 ene más 2",
        "cuatro ene más dos",
        "2 + 4n",
        "4n + 2, el 6n fue error mío",
    ):
        assert says(said, asked, "es"), said
    # Signs and brackets were dropped, and these counted.
    for said in ("4n - 2", "4(n + 2)", "4n", "n + 4", "6n", "42", "4n + 2 o 6n", "la B"):
        assert not says(said, asked, "es"), said
    assert says("four n plus two", asked, "en") and says("B, 4 n plus 2", asked, "en")


@pytest.mark.parametrize("right", ["4n − 1", "4n - 1", "4n – 1"])
def test_a_sign_inside_an_expression_is_read(right):
    rule = Question(3, "¿Qué regla da el término n?", right, ("4n + 1", right, "n − 4"))
    for said in ("4n - 1", "4n−1", "cuatro ene menos uno", "es 4n menos 1"):
        assert says(said, rule, "es"), said
    for said in ("4n + 1", "4n 1", "n menos 4", "1 - 4n", "4n"):
        assert not says(said, rule, "es"), said


# Regression: #954. The other minus sign was no sign, and a plain 6 was right for −6.
@pytest.mark.parametrize("options", [("6", "−6", "14"), ()])
@pytest.mark.parametrize("right", ["-6", "−6", "–6", "−6 °C"])
def test_a_number_with_a_sign_is_read_with_it(right, options):
    cold = Question(3, "Había 4 grados y bajó 10. ¿Qué temperatura hizo?", right, options)
    for said in (
        "-6",
        "−6",
        "es - 6",
        "menos seis",
        "menos 6 grados",
        "negativo 6",
        "seis grados bajo cero",
        "4 menos 10 es menos 6",
        "son 6, digo menos 6",
        "ahh 4 menos 10, o sea menos 6 jaja",
    ):
        assert says(said, cold, "es"), said
    for said in ("6", "seis", "6 o menos 6", "no es menos 6", "-10", "4 menos 10", "menos 6 y 6"):
        assert not says(said, cold, "es"), said
    assert says("minus six", cold, "en") and says("6 below zero", cold, "en")


def test_a_number_without_a_sign_beside_one_that_has_it():
    warm = Question(3, "¿Cuál es mayor?", "6", ("6", "−6"))
    for said in ("el 6", "6 positivo", "+6", "6 porque es la distancia al cero"):
        assert says(said, warm, "es"), said
    assert not says("-6", warm, "es") and not says("menos 6", warm, "es")


# Regression: #954. "-6" counted for 6 when no option had a sign.
@pytest.mark.parametrize("options", [("6", "8", "22"), ()])
def test_a_number_below_zero_is_not_the_one_above_it(options):
    left = Question(3, "Resuelve x + 8 = 14.", "6", options)
    for said in ("6", "14-8 es 6", "14 - 8 es 6"):
        assert says(said, left, "es"), said
    for said in ("-6", "−6", "x = -6", "es -6", "menos 6"):
        assert not says(said, left, "es"), said


# The platform lets no other key with a sign through (``is_key``, in its ``written.rs``).
@pytest.mark.parametrize(
    "right",
    [
        *("-3", "−3", "− 3", "−2,5", "−1/2", "−10 000", "−3 °C", "−3 grados"),
        *("−9 y 9", "9 y −9", "-9, 9", "9 o −9", "0 y −3", "−9, −4 y 2"),
        *("x = −5", "x = −9 y x = 9", "4n − 2", "−n + 4", "2 − 3n", "3n − 1/2", "n² − 1"),
    ],
)
def test_the_keys_with_a_sign_that_the_platform_sends_are_read_with_it(right):
    asked = Question(3, "¿Cuál es?", right)

    assert says(right, asked, "es")
    assert says(right.replace("−", "menos ").replace("-", "menos "), asked, "es")
    assert not says(right.replace("−", "").replace("-", ""), asked, "es")
    assert not says(right.replace("−", "+").replace("-", "+"), asked, "es")


def test_a_fraction_and_its_sign():
    share = Question(3, "¿Cuánto es 3 ÷ (−21)?", "−1/7", ("1/7", "−1/7", "−7", "7"))
    for said in ("-1/7", "−1/7", "menos un séptimo", "menos uno sobre siete", "1/7 negativo"):
        assert says(said, share, "es"), said
    for said in ("1/7", "un séptimo", "uno sobre siete", "-7", "menos siete", "7"):
        assert not says(said, share, "es"), said


def test_two_numbers_count_only_when_both_are_said():
    options = ("12", "−12 y 12", "12 y 24", "−24 y 24")
    roots = Question(3, "¿Qué números por sí mismos dan 144?", "−12 y 12", options)
    for said in ("12 y menos 12", "menos doce y doce", "más menos 12", "±12", "+-12", "12, -12"):
        assert says(said, roots, "es"), said
    for said in ("12", "menos 12", "12 y 12", "12 y menos 10", "12 y 24", "menos 24 y 24"):
        assert not says(said, roots, "es"), said


# Whichever is the key, each of the others is itself and not it.
@pytest.mark.parametrize("right", range(4))
@pytest.mark.parametrize(
    "options",
    [
        ("−3 y 8", "3 y −8", "3 y 8", "−3 y −8"),
        ("−8, −3, 2", "2, −3, −8", "−3, −8, 2", "2, −8, −3"),
        ("n − 4", "4 − n", "−4n", "4n"),
        ("−6", "6", "−16", "16"),
    ],
)
def test_options_that_only_their_signs_or_their_order_tell_apart(options, right):
    question = Question(3, "¿Cuál es la respuesta?", options[right], options)
    for option in options:
        typed = option.replace("−", "-")
        said = typed.replace(" - ", " menos ").replace("-", "menos ")
        for words in (option, typed, said, f"es {typed}"):
            assert says(words, question, "es") == (option == options[right]), words


def test_the_numbers_of_the_question_put_in_order_are_an_answer():
    question = Question(
        3, "Ordena de menor a mayor: 2, −8, −3.", "−8, −3, 2", ("2, −3, −8", "−8, −3, 2")
    )
    assert says("menos 8, menos 3 y 2", question, "es")
    assert not says("2, -8, -3", question, "es") and not says("2, -3, -8", question, "es")


# Regression: #954. The digits of "7²" are read as a number, and its exponent, a digit
# too, raised at every turn: the model led that question, and the one before it.
def test_an_exponent_in_a_question_does_not_stop_the_reading():
    square = Question(4, "¿Cuánto es 7²?", "49", ("14", "49", "72"))
    asked = "¿Cuánto es 7²?"
    for said in ("49", "es 49", "7² es 49", "7 al cuadrado es 49"):
        assert Review((square,)).heard(said, asked, "es").reached, said
    for said in ("14", "72", "7²"):
        assert not Review((square,)).heard(said, asked, "es").reached, said

    power = Question(4, "¿Cómo se escribe 7 × 7?", "7²", ("2⁷", "7²", "7 × 2"))
    for said in ("7²", "siete al cuadrado"):
        assert Review((power, square)).heard(said, power.text, "es").reached, said
    for said in ("2⁷", "7 × 2", "72"):
        assert not Review((power, square)).heard(said, power.text, "es").reached, said

    before = Review((BOXES, square)).heard("24", BOXES.text, "es")
    assert before.reached and before.skips_ahead(f"Vamos con la pregunta 4: {asked}", "es")


# Its options have the same numbers, and only the sign tells them apart.
def test_a_sum_to_do_is_an_answer_too():
    crates = Question(
        3, "Hay 12 cajas con 5 lápices. ¿Qué operación da el total?", "12 × 5", ("12 + 5", "12 × 5")
    )
    for said in ("12 x 5", "la B, doce por cinco", "5 por 12", "12 por 5 que da 60"):
        assert says(said, crates, "es"), said
    for said in ("12 + 5", "doce más cinco", "12 entre 5", "60", "12 y 5"):
        assert not says(said, crates, "es"), said


def test_the_order_tells_two_options_apart_when_only_that_does():
    rows = Question(3, "¿Qué muestra el dibujo?", "3 × 4", ("3 × 4", "4 × 3"))
    assert says("3 por 4", rows, "es") and not says("4 por 3", rows, "es")


# Regression: #954. «Nunca» was taken for a no to something else.
@pytest.mark.parametrize(
    ("asked", "right", "options", "language", "said"),
    [
        *(
            ("¿Cuándo sale un 9 en un dado?", "nunca", ("siempre", "a veces", "nunca"), "es", said)
            for said in ("Nunca.", "no sale nunca", "no, nunca", "nunca sale un 9")
        ),
        *(
            ("¿Cuántos son pares?", "Ninguno", ("Uno", "Dos", "Ninguno"), "es", said)
            for said in ("ninguno", "no hay ninguno", "ninguna")
        ),
        *(("¿Cuánto queda?", "Nada", (), "es", said) for said in ("nada", "no queda nada")),
        *(
            ("When do you roll a 9?", "never", ("always", "never"), "en", said)
            for said in ("never", "I think never", "it never happens")
        ),
        *(("How many are even?", "none", (), "en", said) for said in ("none", "there are none")),
        ("¿Se puede sacar un 9?", "No es posible", ("Es posible", "No es posible"), "es",
         "no es posible"),
    ],
)  # fmt: skip
def test_an_answer_that_is_a_no_is_read(asked, right, options, language, said):
    question = Question(3, asked, right, options)
    assert says(said, question, language)
    # And as the option it is, when it is wrong.
    if options:
        other = replace(question, right=options[0])
        assert not says(said, other, language)


# Regression: #954. It was cut at its «pero», and counted for the option that it begins with.
def test_an_option_with_a_but_of_its_own_is_read_whole():
    options = ("barato", "barato pero no nuevo", "caro pero nuevo")
    whole = Question(3, "Un auto no es caro, y es usado. ¿Cómo es?", options[1], options)
    for said in (
        "barato pero no nuevo",
        "Es barato, pero no nuevo.",
        "creo que barato pero no nuevo, ¿no?",
        "barato pero no nuevo porque es usado",
    ):
        assert says(said, whole, "es"), said
        assert not says(said, replace(whole, right=options[0]), "es"), said
    for said in (
        "barato",
        "el barato",
        "caro pero nuevo",
        "no es barato pero no nuevo",
        "barato pero no nuevo o caro pero nuevo",
    ):
        assert not says(said, whole, "es"), said
    assert says("barato, pero no sé por qué", replace(whole, right=options[0]), "es")


def test_what_denies_it_or_names_two_is_no_such_answer():
    question = Question(3, "¿Cuándo sale un 9?", "nunca", ("siempre", "a veces", "nunca"))
    for said in ("no es nunca", "nunca o a veces", "no sale siempre", "a veces", "no", "no sé"):
        assert not says(said, question, "es"), said
    # The reply that takes it has the same words.
    review = Review((question,)).heard("mmm, nunca creo, o casi", "¿Cómo la pensaste?", "es")
    for reply in ("¡Exacto, nunca!", "¡Así es, no sale nunca!"):
        assert review.confirmed_by(reply, "es").reached, reply


# Regression: #954. A turn that tried one value and another was read by what it tried,
# and «pero» cut it before its answer.
ALOUD = Question(4, "5 × 6 = 10 × □", "3")
ODDS = Question(6, "Hay 4 lápices y 5 plumones. ¿Cuál es la probabilidad de sacar un lápiz?", "4/9")


@pytest.mark.parametrize(
    ("question", "said"),
    [
        (
            ALOUD,
            "ya te dije q 5 x 6 da 30 jaja 😅 entonces 10 x □ tiene q dar 30. probé 10 x 2 = 20 y "
            "eso es poquito, 10 x 3 = 30?? 10+10+10 = 30 🤔 así q será el 3??",
        ),
        (
            ODDS,
            "ahh lápices son 4 y plumones 5... osea 4 de 5?? pero hay más cosas jaja. probé con 5 "
            "pero eso es solo plumones. entonces total 4+5 = 9. así que 4 de 9?? o sea 4/9",
        ),
        (ODDS, "el total es 9 y lápices son 4 entonces sería 4 de 9?? o sea 4/9"),
        (ODDS, "4 de 5? no, 4 de 9"),
        (BOXES, "23, digo 24 jaja"),
    ],
)
def test_the_last_value_of_a_turn_worked_aloud_is_its_answer(question, said):
    assert says(said, question, "es")


@pytest.mark.parametrize(
    "said",
    ["o sea 4/9 pero creo que 4/5", "así que 4 de 5?", "4/9, digo 4/5", "entonces ¿cuánto es 4/9?"],
)
def test_nor_is_it_when_another_comes_after_or_they_ask(said):
    assert not says(said, ODDS, "es")


@pytest.mark.parametrize(
    ("reply", "closes"),
    [
        ("¡Sí, 4/9! Lo tienes bien. ¿Y si hubiera 6 lápices?", True),
        ("¡Así es, 4/9! ¿Cómo supiste que eran 9?", True),
        ("Sí, 4/9 es menor que 1. ¿Qué cuenta el 9?", False),
        ("¿4/9? Mira otra vez.", False),
    ],
)
def test_a_reply_that_says_only_the_number_as_right_closes_it(reply, closes):
    review = Review((ODDS,)).heard("creo 4 de 9 de todos los que vi", "¿Cómo la pensaste?", "es")
    assert review.confirmed_by(reply, "es").reached is closes


# «La B» may be the second one the student saw or the tutor named: only the reply that
# takes it closes the question. No turn of theirs named it in the others.
@pytest.mark.parametrize(
    ("said", "reply", "closes"),
    [
        ("la B", "¡Exacto, 4n + 2! Son 4 por cada bolsa.", True),
        ("la segunda", "¡Sí, 4n + 2!", True),
        ("4n + 2 o 6n", "¡Sí, 4n + 2! ¿Y con n = 3?", True),
        ("4n + 2 o 6n", "¡Muy bien, cuatro ene más dos!", True),
        ("la B", "¡Muy bien, la B! ¿Cómo la pensaste?", False),
        ("4n + 2 o 6n", "Prueba las dos con n = 3: 4n + 2 y 6n.", False),
        ("4n + 2 o 6n", "Casi: 4n + 2 no es.", False),
        ("4n", "¡Muy bien! Te faltan las 2 sueltas.", False),
        ("cuatro por cada una", "¡Exacto! Ahora compara 4n + 2 con 6n.", False),
    ],
)
def test_a_reply_that_takes_the_expression_closes_it(said, reply, closes):
    review = Review((MARBLES,)).heard(said, "¿Cómo la pensaste?", "es")
    assert review.confirmed_by(reply, "es").reached is closes


def test_a_sum_that_comes_to_its_number_is_no_answer_with_a_letter():
    plain = Question(3, "Hay n bolsas con 4 canicas. ¿Cuántas hay?", "4n")
    review = Review((plain,)).heard("2 más 2 son 4", "¿Cómo la pensaste?", "es")
    assert not review.verified([claims.Fact("2 + 2", "4", True)], "", "es").reached
    assert says("cuatro ene", plain, "es") and not says("4", plain, "es")


# --- what moves the session on -----------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        "ya me preguntaste eso",
        "eso ya me lo preguntaste",
        "ya te dije",
        "otra vez lo mismo",
        "es la misma pregunta",
        "otra pregunta por favor",
        "quiero ver las otras que falle",
        "cuales fueron las que falle",
        "y las otras",
        "muestrame las demas preguntas",
        "pasemos a la siguiente",
        "you already asked me that",
        "i already told you",
        "next question please",
        "can we see the other ones i missed",
    ],
)
def test_asking_for_another_or_saying_it_was_asked_goes_on(said):
    assert asks_to_go_on(said)


@pytest.mark.parametrize(
    "said",
    [
        "otra vez me equivoque",
        "tengo otra pregunta",
        "no quiero otra pregunta",
        "quiero otra pista",
        "me repites la pregunta",
        "ya te dije que no se",
        "ya lo hice en el examen",
        "ya lo vimos en el cole",
        "le sume tres a la otra",
        "2 4 es lo mismo que 1 2",
        "i have another question",
        "i already told you i don t know",
        "we already did it at school",
    ],
)
def test_words_that_ask_for_no_other_question_do_not(said):
    assert not asks_to_go_on(said)


# Regression: #961. «¿Me muestras otra vez esa pregunta?» was read as «ya me la preguntaste»,
# and the student lost the question they asked to see.
SEE_IT_AGAIN = [
    ("es", "¿Me muestras otra vez esa pregunta?"),
    ("es", "me muestras otra vez esa pregunta"),
    ("es", "¿Me muestras otra vez la misma?"),
    ("es", "¿Me la pones otra vez? La misma, por favor."),
    ("es", "Muéstrame de nuevo esa pregunta, porfa."),
    ("es", "¿Puedes ponerme otra vez esa misma?"),
    ("es", "¿Me puedes leer de nuevo esa pregunta?"),
    ("es", "Quiero ver otra vez esa pregunta."),
    ("es", "No puedo leerla. ¿Me muestras otra vez esa pregunta?"),
    ("es", "¿Me explicas de nuevo esa pregunta?"),
    ("es", "¿Me repites lo que me acabas de preguntar?"),
    ("es", "¿Me muestras la pregunta que me acabas de preguntar?"),
    ("en", "Can you show me the same question again?"),
    ("en", "Can I see the same question again, please?"),
    ("en", "Show me that same question again."),
    ("en", "I want to see the same question again."),
    ("en", "Can you repeat the question you just asked?"),
    ("en", "Could you read me what you just asked?"),
]
# Nor did it reach them: «no escuché lo que me acabas de preguntar» lost it the same way.
DID_NOT_REACH = [
    ("es", "No escuché lo que me acabas de preguntar."),
    ("es", "no escuche lo que me preguntaste antes"),
    ("es", "No te oí."),
    ("es", "No oí bien la pregunta que me acabas de preguntar."),
    ("es", "No alcancé a oír lo que me acabas de preguntar."),
    ("es", "No escuché, otra vez la misma, por favor."),
    ("es", "No entendí lo que me preguntaste."),
    ("es", "No entendí lo que me acabas de preguntar."),
    ("es", "No me acuerdo de lo que me acabas de preguntar."),
    ("es", "Perdón, ¿qué me acabas de preguntar?"),
    ("en", "I didn't hear the question."),
    ("en", "I didn't hear what you just asked."),
    ("en", "I couldn't hear what you just asked me."),
    ("en", "Sorry, I didn't catch the question you just asked."),
    ("en", "I didn't understand what you just asked."),
    ("en", "I missed what you just asked."),
]


@pytest.mark.parametrize(("language", "said"), SEE_IT_AGAIN + DID_NOT_REACH)
def test_asking_to_see_the_question_again_stays_on_it(language, said):
    review = Review((BOXES, CAKE)).heard(said, "", language)
    assert review.asked == BOXES and not review.reached
    assert review.line == AT_HAND.format(3)


@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "Esa ya me la preguntaste."),
        ("es", "¿Otra vez esa pregunta?"),
        ("es", "Otra vez la misma pregunta."),
        ("es", "Me muestras otra vez la misma."),
        ("es", "¿Por qué me muestras otra vez esa pregunta?"),
        ("es", "No quiero ver otra vez esa pregunta."),
        ("es", "No me muestres otra vez esa pregunta."),
        ("es", "Ya me la preguntaste. ¿Me muestras la que sigue?"),
        ("es", "Muéstrame otra, me acabas de preguntar lo mismo."),
        ("es", "No escuché mal: ya me la preguntaste."),
        ("es", "No entiendo por qué me preguntas otra vez lo mismo."),
        ("es", "No, me acabas de preguntar eso."),
        ("es", "Eso es lo que me acabas de preguntar."),
        ("en", "I don't get why it's the same question again."),
        ("en", "No, you just asked me that."),
        ("en", "You already asked me that."),
        ("en", "It's the same question again."),
        ("en", "You are showing me the same question again."),
        ("en", "Why do you show me the same question again?"),
        ("en", "I don't want to see the same question again."),
        ("en", "You just asked me that. Can you show me the next one?"),
    ],
)
def test_saying_the_question_was_asked_already_still_goes_on(language, said):
    assert Review((BOXES, CAKE)).heard(said, "", language).asked == CAKE


async def test_the_question_they_ask_to_see_again_is_the_one_they_answer():
    tutor, _, marked = reviewing(BOXES, CAKE)
    asks = "¿Me muestras otra vez esa pregunta?"
    await spoken(tutor, Session(), asks)
    # Code says it: the model is not asked.
    assert await replying(tutor, Model(), asks) == AGAIN[0].format(BOXES.text)
    await spoken(tutor, Session(), "Son 24.")
    assert REACHED.format(3) in await reads(tutor) and len(marked) == 1


def test_a_session_goes_question_by_question_and_each_turn_reads_one_line():
    review = Review((BOXES, CAKE))
    assert review.line == AT_HAND.format(3)
    review = review.heard("Son veinticuatro.", "", "es")
    assert review.line == REACHED.format(3)
    # The next turn, whatever it says, finds it settled.
    review = review.heard("Ya.", "¿Y si hay 5 cajas con 7?", "es")
    assert review.line == SAID.format(3, "go to question 5, if you have not yet")
    review = review.solved("5 × 7", whole=True)
    assert review.line == SOLVED_NEXT.format(5, "put it on the board")
    review = review.heard("mmm", "¿Cómo la pensaste?", "es")
    assert review.line == AT_HAND.format(5)
    review = review.heard("dos cuartos", "", "es").heard("ya", "", "es")
    assert review.line == SAID.format(
        5, "say in one short line what they can do now and call end_session"
    )
    review = review.solved("1/4 + 2/4", whole=True)
    assert review.done and review.line == JUST_SOLVED + OVER
    assert review.heard("ya", "", "es").line == OVER


# Regression: #969. Asked for one they had right, the tutor made it up or asked them
# to read it.
@pytest.mark.parametrize(
    ("said", "number"),
    [
        ("me falta la 9", 9),
        ("¿y la nueve?", 9),
        ("quiero ver la pregunta 9 porfa", 9),
        ("me falta la 12", 12),
        # One of these, an answer, or no question at all.
        ("me falta la 5", 0),
        ("son 9", 0),
        ("la 9 parte", 0),
        ("no, nada", 0),
    ],
)
@pytest.mark.parametrize("at", [0, 2])
@pytest.mark.parametrize("closed", [False, True])
def test_a_question_that_is_not_here_is_told_of_in_the_turn_that_names_it(said, number, at, closed):
    review = Review((BOXES, CAKE), at, closed=closed, rest=Rest(frozenset({1, 9})))
    now = review.heard(said, "¿Seguimos?", "es")
    assert now.elsewhere == number
    assert (f"question {number}, which they had right in the exam" in now.line) is (number == 9)
    assert ("which is not one of this session's" in now.line) is (number == 12)
    then = "come back to the one at hand" if at == 0 and not closed else "offer something else"
    assert (then in now.line and "never guess what it says" in now.line) is (number > 0)
    assert "They name" not in now.heard("ya", "¿Seguimos?", "es").line


def test_what_may_answer_the_question_names_no_other():
    ages = Question(4, "¿Qué edad es mayor, 9 u 11?", "11", ("9", "11"))
    review = Review((ages,), rest=Rest(frozenset({9})))
    assert review.heard("la 9", "¿Cómo la pensaste?", "es").elsewhere == 0
    assert review.heard("la pregunta 8", "¿Cómo la pensaste?", "es").elsewhere == 8


# Regression: #969. With every question over, the ones they missed were asked for: the
# tutor said yes, put up a card of the exam with no question and worked on made-up numbers.
@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "¿y ahora vemos las otras que fallé en el examen?"),
        ("es", "¿y la otra que hice mal?"),
        ("es", "¿falta alguna del examen?"),
        ("es", "quiero ver las que me salieron mal"),
        ("es", "¿cuáles fallé?"),
        ("en", "can we see the other ones I missed?"),
        ("en", "is there any left from the exam?"),
        ("en", "show me the ones I got wrong on the test"),
    ],
)
def test_with_none_left_code_says_so_to_who_asks_for_those_they_missed(language, said):
    ends = {
        "es": "Ya vimos todas las que fallaste: la 3, la 5 y la 9. ¿Qué quieres practicar ahora?",
        "en": "We went over all you missed: 3, 5 and 9. What do you want to practice now?",
    }
    none = Rest(frozenset({1, 2}), before=frozenset({9}), later=frozenset())
    for at, reached in ((2, False), (1, True)):
        review = Review((BOXES, CAKE), at, reached=reached, rest=none)
        now = review.heard(said, "Listo.", language)
        follows, words = now.follows(hurry=False)
        assert words == ends[language] and follows.done
        assert follows.heard("ya", words, language).follows(hurry=False)[1] == ""

    # As before with some left, when the platform does not say, or with one to answer.
    for rest in (replace(none, later=frozenset({12})), Rest()):
        now = Review((BOXES, CAKE), 2, rest=rest).heard(said, "Listo.", language)
        assert now.follows(hurry=False)[1] == "" and now.line == OVER
    for at in (0, 1):
        now = Review((BOXES, CAKE), at, rest=none).heard(said, "¿Cómo la pensaste?", language)
        assert now.none_left == ""


@pytest.mark.parametrize(
    "said",
    [
        "ya entendí las que fallé",
        "no quiero ver las que fallé",
        "¿por qué fallé esa?",
        "otra vez me equivoqué",
        "la que fallé era fácil",
        "quiero otra",
        "tengo otra pregunta",
        "¿quedan 3 manzanas?",
        "why did I miss it?",
        "another one please",
    ],
)
def test_other_words_do_not_ask_for_those_they_missed(said):
    assert not asks_for_missed(said)


def test_only_one_missed_is_told_as_one():
    review = Review((BOXES,), 1, rest=Rest(later=frozenset()))
    for language, said, told in (
        ("es", "¿falta alguna?", "Ya vimos la que fallaste: la 3."),
        ("en", "did I miss any?", "We went over the one you missed: question 3."),
    ):
        assert review.heard(said, "", language).follows(hurry=False)[1].startswith(told)


# Regression: #969. The card said it was of the exam, and had no question of it.
@pytest.mark.parametrize(
    ("card", "refused"),
    [
        (written("Pregunta del examen que fallaste.", "Dime cómo lo pensarías."), True),
        ({**written("Dime cómo lo pensarías."), "title": "Pregunta 9 del examen"}, True),
        (written("Exam question", "Look at it and tell me."), True),
        # One of these, and what is no question of the exam.
        ({**BOXES.show, "title": "Pregunta del examen"}, False),
        ({**written("4 cajas, 6 lápices en cada una"), "title": "Pregunta 3 del examen"}, False),
        (written("12 + 9 = ?"), False),
        (written("Luis acertó 8 preguntas del examen.", "¿Cuántas falló de 20?"), False),
    ],
)
@pytest.mark.parametrize("at", [0, 2])
def test_no_card_says_it_is_a_question_of_the_exam_that_is_not_here(card, refused, at):
    told = Review((BOXES, CAKE), at).made_up(card, "es")
    assert bool(told) is refused
    if refused:
        assert ("Go on with exam question 3" if at == 0 else "an exercise of your own") in told


def test_a_step_solved_is_not_the_one_more_like_it():
    reached = Review((BOXES, CAKE), reached=True)
    assert reached.solved("5 + 2", whole=False) == reached
    # Nor does an exercise solved before the answer was reached settle anything,
    # but the question's own computation does.
    open_yet = Review((BOXES, CAKE))
    assert open_yet.solved("6 + 6", whole=True) == open_yet
    assert open_yet.solved("4 × 6", whole=True).line == REACHED.format(3)
    # Another problem that comes to the same number is still another problem.
    assert open_yet.solved("12 + 12", whole=False) == open_yet


def test_what_the_tutor_did_by_itself_is_taken_up():
    review = Review((BOXES, CAKE))
    # It told them they were right, in a turn that code did not read.
    told = review.heard("ya", "¡Exacto! Son 24 lápices. ¿Y con 5 cajas de 7?", "es")
    assert told.reached and told.at == 0
    # It never takes a step for the answer, nor its own correction.
    for since in ("¡Muy bien! ¿Cuánto es 24 menos 4?", "Casi. No son 24."):
        assert not review.heard("ya", since, "es").reached
    # It went on to the next one, by its number, its words or its drawing.
    for since, drawn in (
        ("Vamos a la pregunta cinco.", None),
        ("Mira: una torta tiene 4 tajadas y se comen 2. ¿Qué parte se comió?", None),
        ("Mira esta.", CAKE.show),
    ):
        assert review.heard("ya", since, "es", drawn=drawn).at == 1


# Regression: #896. Read only when the student spoke again, the question the
# tutor had gone on to by itself was asked over the drawing of the one before.
@pytest.mark.parametrize(
    ("language", "reply", "at"),
    [
        ("es", "¡Eso es! Ahora la pregunta 5. ¿Cómo la pensaste?", 1),
        ("es", "¡Eso es! Vamos con la siguiente pregunta. ¿Cómo la pensaste?", 1),
        ("es", "¿Qué hiciste en la pregunta número cinco?", 1),
        ("es", "Una torta con 4 tajadas: se comieron 2. ¿Qué parte de la torta se comió?", 1),
        ("es", "Pregunta 9: ¿qué figura tiene tres lados?", 2),
        ("en", "Yes! Now question 5. How did you work it out?", 1),
        # It says that it comes later, or asks whether to go to it.
        ("es", "Una más antes de la pregunta 5: 4 cajas con 2 lápices. ¿Cuántos hay?", 0),
        ("en", "Before we go to the next question: 4 bags with 2 pens. How many pens?", 0),
        ("es", "Una más antes de la pregunta 5: 5 cajas con 7 lápices. ¿Cuántos hay?", 0),
        ("es", "Siguiente pregunta: 8 bolsas con 3 caramelos. ¿Cuántos caramelos son?", 0),
        ("es", "5 cajas con 7 lápices. ¿Cuántos hay? Luego vamos a la pregunta 5.", 0),
        ("es", "Luego veremos la pregunta 9. Ahora, ¿cuántas cajas hay?", 0),
        ("es", "¿Pasamos a la pregunta 5?", 0),
        ("en", "Shall we go on to the next question?", 0),
    ],
)
def test_the_question_a_reply_goes_on_to_is_read_of_the_reply_itself(language, reply, at):
    assert Review((BOXES, CAKE, SHAPE), reached=True).taken_up(reply, language).at == at


# Regression: #949. A step of the question at hand asked for a number, with those of
# the next one, and the session went on to it with this one unsolved.
@pytest.mark.parametrize(
    ("question", "language", "reply", "goes"),
    [
        (GAP, "es", A_STEP, False),
        (GAP, "es", "Sí, 5 más 1 es 6. ¿Qué número le falta a 3 para llegar a 6?", False),
        (GAP_EN, "en", "Yes, 5 plus 1 is 6. Which number times 3 makes 6?", False),
        (SPLIT, "es", "De 6 en 6 llegas a 48. ¿Qué número va antes de 48?", False),
        (SERIES, "es", "De 12 a 24 hay 12. ¿Qué número le sumas a 4 para tener 8?", False),
        # It puts the next one, as it is or in its own words.
        (GAP, "es", "Cinco por seis es lo mismo que tres por algo. ¿Qué número es?", True),
        (GAP, "es", "¿Qué número por 3 da lo mismo que 5 por 6?", True),
        (GAP, "es", "5 × 6 = 3 × □", True),
        (GAP_EN, "en", "Five times six is three times what number?", True),
        (SPLIT, "es", "¿Qué número sale si divides 48 entre 6?", True),
        (SPLIT, "es", "48 dividido entre 6, ¿qué número da?", True),
        (SERIES, "es", "Mira estos: 4, 8, 12. ¿Qué número sigue?", True),
        (CANS, "es", "Te traen 5 latas y ya hay 7. ¿Cuántas latas hay?", True),
        (GAP, "es", "Vamos a la pregunta 21.", True),
    ],
)
def test_a_step_with_the_numbers_of_the_next_question_does_not_put_it(
    question, language, reply, goes
):
    review = Review((DOUBLES, question))

    assert review.skips_ahead(reply, language) is goes
    assert review.heard("a ver", reply, language).at == int(goes)


# Regression: #949. Code left to the tutor an answer said with a doubt, did not read
# that it took it, and two turns later the same question was asked again.
@pytest.mark.parametrize(
    ("question", "language", "said", "reply"),
    [
        (MODE, "es", IN_DOUBT, "¡Exacto! Lo más votado es azul, con 7. ¿Quieres practicar otra?"),
        (MODE, "es", IN_DOUBT, "¡Exacto! La moda es el azul, con 7 votos. ¿Seguimos?"),
        (MODE, "es", IN_DOUBT, "¡Eso es! El azul tiene 7, el más alto."),
        (MODE, "es", IN_DOUBT, "¡Sí! El azul tiene más votos que los demás."),
        # One more like it asks the same, with other numbers.
        (MODE, "es", IN_DOUBT, "¡Exacto! Lo más votado es azul. Rojo 9, azul 2: ¿cuál es la moda?"),
        (MOST, "en", "not sure, is it blue? it has 7", "Exactly! The most voted is blue, with 7."),
        (BOXES, "es", "no sé, ¿multiplico? 24", "¡Exacto! Hay 24 lápices en las 4 cajas. ¿Otra?"),
        (NEEDED, "en", "not sure, maybe 18 or so", "Yes! With 18 stickers she reaches 45."),
    ],
)
def test_an_answer_said_with_a_doubt_counts_once_the_tutor_takes_it(
    question, language, said, reply
):
    review = Review((question, CAKE)).heard(said, "", language)

    assert not review.reached
    assert review.confirmed_by(reply, language).reached
    assert review.heard("ya", reply, language).reached


@pytest.mark.parametrize(
    ("question", "said", "reply"),
    [
        # A step of it, or one bar beside another.
        (MODE, IN_DOUBT, "¡Exacto! El azul tiene 7."),
        (MODE, IN_DOUBT, "¡Exacto! El azul tiene 2 más."),
        (MODE, IN_DOUBT, "¡Exacto! El azul tiene más votos que el rojo. Mira las otras."),
        (TWO_MORE, "no sé, el azul tiene más", "¡Exacto! El azul es el más alto."),
        (SHAPE, "¿el triángulo tiene 3 puntas?", "¡Exacto! El triángulo tiene tres puntas."),
        (BOXES, "no sé, ¿24 es par?", "¡Exacto! 24 es par. Ahora mira las cajas."),
        # It still asks, supposes or refuses it, or says another one with it.
        (MODE, IN_DOUBT, "¡Exacto! El azul es el más alto. ¿Y qué es la moda?"),
        (MODE, IN_DOUBT, "¡Muy bien! Mira si el azul es el más alto."),
        (MODE, IN_DOUBT, "Casi. Lo más votado es azul."),
        (MODE, "¿azul o rojo?", "¡Bien! El azul y el rojo son los más altos."),
        (BOXES, "¿es 24 o 10?", "¡Bien! Las 4 cajas tienen 24 o 10."),
        # They never said it.
        (MODE, "no sé", "¡Muy bien! Lo más votado es azul."),
    ],
)
def test_a_step_the_tutor_takes_is_not_the_answer(question, said, reply):
    review = Review((question, CAKE)).heard(said, "", "es")

    assert review.confirmed_by(reply, "es") is review
    assert not review.heard("ya", reply, "es").reached


def right(expression, said):
    return claims.Fact(expression, said, True)


# Regression: #885, d. A right sum of another problem was told as the answer.
@pytest.mark.parametrize(
    ("question", "language", "fact", "since", "news"),
    [
        (BOXES, "es", right("4 × 6", "24"), "", "reached"),
        (BOXES, "es", right("9 + 3", "12"), "", "aside"),
        (BOXES, "es", right("9 + 3", "12"), "Vamos con la pregunta 3.", "aside"),
        (SHARED, "en", right("9 + 3", "12"), "", "aside"),
        (SHARED, "en", right("24 ÷ 4", "6"), "", "reached"),
        # A step of the question's own, or one the tutor asked for.
        (BOXES, "es", right("6 + 6", "12"), "", ""),
        (BOXES, "es", right("5 + 7", "12"), "¿Cuánto es 5 más 7?", ""),
        # It comes to the answer with numbers of its own: neither is known.
        (BOXES, "es", right("12 + 12", "24"), "", ""),
    ],
)
def test_a_sum_of_another_problem_is_not_the_answer(question, language, fact, since, news):
    review = Review((question, CAKE)).verified([fact], since, language)

    assert review.news == news and review.reached is (news == "reached")


def test_what_they_worked_out_of_the_question_is_of_it_and_the_rest_is_not():
    begun = Review((BOXES, CAKE))
    # 6 and 6 are 12, and 12 and 12 are 24: their own way to the answer.
    halfway = begun.verified([right("6 + 6", "12")], "", "es").again()
    assert halfway.verified([right("12 + 12", "24")], "", "es").reached
    # The tutor said their other sum back, and it is still of another problem.
    away = begun.verified([right("9 + 3", "12")], "", "es").again()
    back = "Sí, 9 más 3 son 12."
    assert away.verified([right("12 + 5", "17")], back, "es").news == "aside"


@pytest.mark.parametrize(
    ("question", "language", "answer", "reply", "goes_over"),
    [
        (BOXES, "es", "24", "¡Eso es! ¿Y por qué no 10, que sería sumar?", True),
        (BOXES, "es", "24", "¡Eso es! ¿Y por qué no 18, que sería quitar?", True),
        (BOXES, "es", "24", "¡Eso es! ¿Cómo lo supiste?", True),
        (BOXES, "es", "24", "¡Muy bien! ¿Cuántos lápices hay en total?", True),
        (BOXES, "es", "24", "Casi, todavía no. Mira bien las cajas.", True),
        (BOXES, "es", "24", "Ahora pasemos a la pregunta 5.", True),
        (SHAPE, "es", "el triángulo", "¡Eso es! ¿Y por qué no el cuadrado?", True),
        (SHARED, "en", "six", "Yes! And why not 20, which would be taking away?", True),
        (SHARED, "en", "six", "Not quite, look again.", True),
        (BOXES, "es", "24", "¡Eso es! Ahora, 5 cajas con 7 lápices. ¿Cuántos hay?", False),
        (BOXES, "es", "24", "¡Eso es! ¿Y si fueran 5 cajas con 6 lápices?", False),
        (BOXES, "es", "24", "¡Eso es! ¿Por qué no probamos otra?", False),
        (BOXES, "es", "24", "¡Eso es! ¿Lista para una parecida?", False),
        (SHAPE, "es", "el triángulo", "¡Eso es! ¿Y qué figura tiene cuatro lados?", False),
        (SHARED, "en", "six", "Yes! Now share 35 stickers among 5 friends.", False),
        # They asked for a reason, and the reply may give it.
        (BOXES, "es", "24, ¿pero por qué?", "Porque son 4 veces 6. ¿Lo ves en las 4?", False),
        # Nothing was answered: a step of the question is what comes.
        (BOXES, "es", "no sé", "¿Cuántas cajas hay?", False),
    ],
)
def test_a_reply_that_goes_on_about_an_answered_question(
    question, language, answer, reply, goes_over
):
    review = Review((question, CAKE)).heard(answer, "", language)

    assert review.goes_over(reply, language) is goes_over


# The one more like it came to 18 too, and its praise was said with the question.
def test_praise_said_as_a_question_is_put_is_not_for_that_question():
    moved = Review((BOXES, MISSING), reached=True).solved("9 × 2", whole=True)
    since = f"¡Muy bien! Son 18. Ahora la pregunta 8. {MISSING.text}"
    by_itself = Review((BOXES, MISSING), reached=True)

    assert not moved.heard("a ver", since, "es").reached
    later = by_itself.heard("a ver", since, "es")
    assert later.at == 1 and not later.reached


def test_only_a_question_still_open_or_just_answered_holds_the_tutor():
    since = "Ahora pasemos a la pregunta 5."
    open_yet = Review((BOXES, CAKE))
    assert open_yet.skips_ahead(since, "es")
    assert open_yet.skips_ahead("", "es", CAKE.show)
    assert open_yet.heard("24", "", "es").skips_ahead(since, "es")
    # Answered before, the one more may be solved in words that code did not read.
    assert not open_yet.heard("24", "", "es").heard("eso", "", "es").skips_ahead(since, "es")
    assert not open_yet.heard("la siguiente", "", "es").skips_ahead(since, "es")
    assert not open_yet.skips_ahead("Si son 5 cajas con 7 lápices, ¿cuántos hay?", "es")


def test_an_answer_to_a_fixed_line_is_no_answer_to_the_question():
    assert not Review((BOXES,)).heard("24", "", "es", to_a_line=True).reached


# Regression: #950. Worked out aloud, it was not read after a fixed line or with marks of
# doubt, and its «ya te dije» went on to the next question.
@pytest.mark.parametrize("to_a_line", [False, True])
@pytest.mark.parametrize(
    ("question", "language", "said"),
    [
        (GAP, "es", TRIED),
        (GAP, "es", "3 x 9 = 27?? no, 3 x 10 = 30, 10"),
        (GAP, "es", "3x10 = 30?? sí, el 10"),
        (GAP, "es", "¿Es 9? No, 3 por 10 es 30, es 10."),
        (GAP_EN, "en", "I already told you 5 x 6 is 30. 3 x 9 = 27?? 3 x 10 = 30, it's 10"),
    ],
)
def test_the_last_value_they_try_and_confirm_is_the_answer(question, language, said, to_a_line):
    now = Review((question, CAKE)).heard(said, "", language, to_a_line=to_a_line)
    assert (now.at, now.news) == (0, "reached")


@pytest.mark.parametrize("to_a_line", [False, True])
@pytest.mark.parametrize(
    "said",
    [
        "3 x 10 = 30?? no, es el 9",
        "probé 3 x 10 = 30 y es mucho, es el 9",
        "es el 10?? no, 3 x 9 = 27, es el 9",
        "3 x 10 = 30??",
        "es el 10 o el 9",
        # Told again to go on with it, and not to be asked another.
        "ya te dije que 5 x 6 da 30",
        "ya te dije que con 10 sale",
    ],
)
def test_one_that_they_discard_or_only_try_is_not(said, to_a_line):
    now = Review((GAP, CAKE)).heard(said, "", "es", to_a_line=to_a_line)
    assert (now.at, now.reached) == (0, False)


@pytest.mark.parametrize("language", ["es", "en"])
def test_no_line_ever_has_the_key(language):
    for question in (BOXES, CAKE, SHAPE, PRICE):
        first = Review((question, HALF))
        states = [first, first.heard("hola", "", language), Review((question,), reached=True)]
        states += [Review((HALF, question), at=0).heard("next question", "", language)]
        states += [first.verified([right("98 + 1", "99")], "", language)]
        assert question.right not in first.go_on
        assert question.right not in states[-1].told("Right: 98 + 1 = 99.")
        for review in states:
            assert question.right not in review.line


def test_questions_that_cannot_be_read_are_none_at_all():
    fine = {"question": 3, "text": "¿Cuánto es 2 por 3?", "options": [], "right": "6"}
    assert questions_from([{**fine, "show": written("2 × 3")}]) == (
        Question(3, "¿Cuánto es 2 por 3?", "6", (), written("2 × 3")),
    )
    assert questions_from([{**fine, "show": {"kind": "nothing"}}])[0].show is None
    for odd in (None, "x", [fine, "x"], [{**fine, "right": " "}], [{**fine, "question": True}]):
        assert questions_from(odd) == ()


# --- in the tutor ------------------------------------------------------------------


def reviewing(
    *questions, checker=None, gates=None, session=None, language="es", rest=None, **options
):
    """A tutor going over these questions, as a platform that sends them opens
    it, with what it drew and what it marked on the screen."""
    drawn, marked = [], []

    async def show(visual):
        drawn.append(visual)

    async def right(message):
        marked.append(message)

    first = questions[0] if questions else BOXES
    tutor = Tutor(
        language=language,
        gates=gates or ScriptedGates(*[ALLOW] * 20),
        checker=checker,
        show=show,
        right=right,
        reviewed=Reviewed(show=first.show, questions=questions, rest=rest or Rest()),
        **options,
    )
    return tutor, drawn, marked


async def reads(tutor):
    return model_reads(await request_for_a_reply(tutor, Session()))


# Regression: #885, a. The right answer was said and the tutor asked for it
# again in other words, since only the model knew that it had been said.
async def test_a_right_answer_is_marked_and_told_and_not_asked_again():
    tutor, drawn, marked = reviewing(BOXES, CAKE)

    turn_ctx, _ = await spoken(tutor, Session(), "Son veinticuatro lápices.")

    call, output = calls_in(turn_ctx)
    assert (call.name, output.output) == (
        "check_answer",
        "Right: that is the answer of the exam question.",
    )
    assert len(marked) == 1
    assert REACHED.format(3) in await reads(tutor)
    assert drawn == []

    # Later turns read that it was said.
    await spoken(tutor, Session(), "ya")
    assert SAID.format(3, "go to question 5, if you have not yet") in await reads(tutor)


# Regression: #885, a. The sheet's own answer was asked for in its simplest form.
async def test_the_sheets_own_form_is_right_whatever_the_checker_asks_of_it():
    checker = ScriptedChecker(
        judged="Right amount. Ask them to write it as the simplest form.",
        exercise=OpenExercise(7, "1/4 + 1/4"),
    )
    tutor, _, marked = reviewing(CAKE, checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "dos cuartos")

    # The checker counts it, and the model reads what the exam says.
    assert checker.calls == [("answer", "dos cuartos")]
    assert [item.output for item in calls_in(turn_ctx)[1:]] == [
        "Right: that is the answer of the exam question."
    ]
    assert len(marked) == 1


# Regression: #885, a. A step was open, and the final answer was called wrong.
async def test_the_answer_is_not_judged_against_a_step_left_open():
    checker = ScriptedChecker(judged="Not right yet.", exercise=OpenExercise(7, "6 + 6"))
    tutor, _, marked = reviewing(BOXES, CAKE, checker=checker)

    await spoken(tutor, Session(), "24")

    assert checker.calls == [] and len(marked) == 1
    assert REACHED.format(3) in await reads(tutor)
    # Solved afterwards, that step is still no exercise like it.
    checker.judged, checker.closes, checker.right = "Correct. Say so.", True, True
    await spoken(tutor, Session(), "12")
    assert SAID.format(3, "go to question 5, if you have not yet") in await reads(tutor)


# Regression: #885, a. Told that it had asked that already, the tutor said it
# was sorry and asked something else it had asked.
@pytest.mark.parametrize("said", ["Ya me preguntaste eso.", "Quiero ver las otras que fallé."])
async def test_asked_for_another_the_next_question_goes_up_and_none_is_asked_about(said):
    tutor, drawn, _ = reviewing(BOXES, CAKE)

    await spoken(tutor, Session(), said)

    assert drawn == [CAKE.show]
    assert NEXT.format(5, "it is on the board") in await reads(tutor)
    # With none left it says so, and never asks which ones they were.
    await spoken(tutor, Session(), said)
    assert drawn == [CAKE.show]
    assert OVER in await reads(tutor)


async def test_a_question_without_a_drawing_is_the_models_to_put_up():
    tutor, drawn, _ = reviewing(BOXES, SHAPE)

    await spoken(tutor, Session(), "Ya me la preguntaste.")

    assert drawn == []
    assert NEXT.format(9, "put it on the board") in await reads(tutor)


async def replying(tutor, model, said):
    """The tutor's reply to a turn of the student, joined to the conversation."""
    chunks = await step(tutor, model, conversation(("user", said)))
    heard = voiced(chunks)
    await tutor.update_chat_ctx(conversation(("user", said), ("assistant", heard)))
    return heard


# Regression: #896. The tutor asked about the second question and the third
# with the first one's drawing still on the board.
@pytest.mark.parametrize(
    ("language", "first", "answers", "second", "reply"),
    [
        ("es", BOXES, ("24", "35"), CAKE, "¡Eso es! Ahora la pregunta 5. ¿Cómo la pensaste?"),
        ("es", BOXES, ("24", "35"), CAKE, f"¡Eso es! {CAKE.text}"),
        (
            "es",
            BOXES,
            ("24", "35"),
            FAIR,
            f"¡Muy bien, es correcto! Ahora la pregunta 7. {FAIR.text}",
        ),
        ("en", SHARED, ("6", "7"), BEADS, f"Yes! The next question. {BEADS.text}"),
    ],
)
async def test_the_board_goes_with_the_question_the_tutor_goes_on_to_by_itself(
    monkeypatch, language, first, answers, second, reply
):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    page = Page()
    tutor, sent, _ = reviewing(
        first, second, SHAPE, language=language, board_exchange=page.exchange
    )
    for said in answers:
        await spoken(tutor, Session(), said)
    assert page.drawn == []

    chunks = []
    with patch.object(Agent.default, "llm_node", side_effect=Model(reply)):
        asked = conversation(("user", answers[-1]))
        async for chunk in tutor.llm_node(asked, tutor.tools, ModelSettings()):
            # Up before the first word of it is said.
            assert page.drawn == [second.show]
            chunks.append(chunk)
    await asyncio.gather(*list(tutor._watches))
    # The long one is said short, without the words that name the question.
    assert ("pregunta 7" in voiced(chunks)) is False
    assert (voiced(chunks) == reply) is (second is not FAIR)

    # Its answer is read at the next turn, and nothing goes up again.
    await spoken(tutor, Session(), "no sé")
    assert AT_HAND.format(second.number) in await reads(tutor)
    assert page.drawn == [second.show] and page.cleared == 0 and sent == []


# Regression: #949. «a» is an article in English, so «Bolsa A» was read as «bolsa»: any
# bag was that option, right when it was the key, and neither «la A» nor «la B» was one.
BAGS = Question(
    27,
    "¿Qué bolsa tiene más probabilidad de dar una canica roja?",
    "Bolsa A",
    ("Bolsa A", "Bolsa B", "Las dos igual"),
    written=Written({"Bolsa A": "Cuenta la A.", "Bolsa B": "Cuenta la B."}, "Cuenta las rojas."),
)
BAGS_EN = Question(27, "Which bag has more red ones?", "Bag A", ("Bag A", "Bag B"))
LETTERS = Question(28, "¿Cuál es la figura más grande?", "A", ("A", "B", "C"))
JOINED = Question(29, "¿Cuáles tienen canicas?", "Bolsa A", ("Bolsa A", "Bolsa B", "Bolsas A y B"))
BAGS_AND_BOXES = Question(30, "¿Cuál pesa más?", "Bolsa A", ("Bolsa A", "Caja A", "Caja B"))


@pytest.mark.parametrize(
    ("question", "language", "said", "option"),
    [
        *(
            (BAGS, "es", said, "Bolsa A")
            for said in (
                *("la A", "la bolsa a", "es la A", "A", "Creo que la a.", "la opción A", "¿la A?"),
                *("la A, ¿no?", "es A", "la bolsa A, porque hay más rojas"),
            )
        ),
        *(
            (BAGS, "es", said, "Bolsa B")
            for said in ("la B", "la bolsa b", "es la B", "va a la B", "voy a la bolsa B")
        ),
        (BAGS, "es", "las dos igual", "Las dos igual"),
        # Any other «a» is the word, and a bag is not one of them.
        *(
            (BAGS, "es", said, "")
            for said in (
                *("la bolsa", "¿qué bolsa?", "una bolsa", "a ver", "a...", "va a la bolsa"),
                *("la bolsa a la derecha", "la A o la B", "a o b", "no es la A"),
                "la bolsa B le gana a la A",
            )
        ),
        (BAGS_EN, "en", "It's A", "Bag A"),
        (BAGS_EN, "en", "bag a", "Bag A"),
        (BAGS_EN, "en", "I pick bag B", "Bag B"),
        (BAGS_EN, "en", "a bag", ""),
        (LETTERS, "es", "la a", "A"),
        (LETTERS, "es", "VOY A LA B", "B"),
        # A letter that two of them have is not enough to tell which.
        (JOINED, "es", "las bolsas A y B", "Bolsas A y B"),
        (JOINED, "es", "la bolsa A", "Bolsa A"),
        (BAGS_AND_BOXES, "es", "la A", ""),
        (BAGS_AND_BOXES, "es", "la caja a", "Caja A"),
        (BAGS_AND_BOXES, "es", "la B", "Caja B"),
    ],
)
def test_an_option_that_is_a_letter_is_read_by_it(question, language, said, option):
    for key in question.options:
        asked = replace(question, right=key, written=BAGS.written)
        now = Review((asked, CAKE)).heard(said, "", language)

        assert now.reached is (option == key)
        assert now.option == ("" if option == key else option)


def test_the_letter_of_an_option_is_neither_said_for_another_nor_given_away():
    review = Review((BAGS, CAKE))
    praise = "¡Muy bien!"
    # Told that they do well, the other bag was taken for the right one.
    other = review.heard("mmm no sé, la bolsa b tiene más", "", "es")
    assert not other.named and other.confirmed_by(praise, "es") is other
    assert review.heard("mmm no sé, la A tiene más", "", "es").named

    assert review.gives_away("Es la bolsa A.", "es") and review.gives_away("Es la A.", "es")
    for reply in ("¿Y en la bolsa B?", "Vamos a la bolsa.", "¿La A, la B o las dos igual?"):
        assert not review.gives_away(reply, "es")
    hint = review.heard("la B", "", "es").follows(hurry=False)[1]
    assert hint == "Cuenta la B."


# Regression: #949, with what the tutor says and the student's next turn.
async def test_a_step_of_the_question_at_hand_leaves_it_there_with_its_board():
    page = Page()
    tutor, sent, _ = reviewing(DOUBLES, GAP, board_exchange=page.exchange)
    await spoken(tutor, Session(), "no sé")
    await the_tutor_said(tutor, A_STEP)

    await spoken(tutor, Session(), "¿cómo?")

    assert AT_HAND.format(20) in await reads(tutor)
    assert page.drawn == [] and sent == []


async def test_a_doubtful_answer_the_tutor_took_is_not_asked_for_again():
    tutor, _, _ = reviewing(MODE, CAKE)
    await spoken(tutor, Session(), IN_DOUBT)
    await the_tutor_said(tutor, "¡Exacto! Lo más votado es azul, con 7. ¿Quieres practicar otra?")

    await spoken(tutor, Session(), "sí")

    assert "The right answer of exam question 24 has been said" in await reads(tutor)


# Regression: #896. Nothing took the drawing of the question before off.
@pytest.mark.parametrize("by_itself", [True, False])
async def test_a_question_that_cannot_be_shown_takes_the_one_before_off_the_board(
    monkeypatch, by_itself
):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    # The student touches the board meanwhile, and it goes all the same.
    page = Page(moves=1)
    tutor, sent, _ = reviewing(BOXES, SHAPE, board_exchange=page.exchange)
    if by_itself:
        await spoken(tutor, Session(), "24")
        await spoken(tutor, Session(), "35")
        assert page.cleared == 0
        await replying(tutor, Model(f"¡Eso es! Pregunta 9: {SHAPE.text}"), "35")
    else:
        await spoken(tutor, Session(), "Ya me la preguntaste.")
        assert NEXT.format(9, "put it on the board") in await reads(tutor)
    assert page.cleared == 1 and page.drawn == [] and sent == []

    # What the tutor then draws for it stays.
    await spoken(tutor, Session(), "no sé")
    sides = written("Cuenta los lados de cada figura.")
    assert await tool(tutor, "show")(sides) == SHOWN
    await spoken(tutor, Session(), "a ver")
    assert page.cleared == 1 and page.drawn == [sides]


async def test_what_was_drawn_for_the_question_at_hand_is_left_on_the_board(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    page = Page()
    tutor, sent, _ = reviewing(BOXES, CAKE, board_exchange=page.exchange)
    await spoken(tutor, Session(), "24")
    await spoken(tutor, Session(), "35")
    slices = written("La torta: 4 tajadas iguales.")

    # The tutor draws the question it goes on to, in its own way, and asks about it.
    assert await tool(tutor, "show")(slices) == SHOWN
    await replying(tutor, Model("Ahora la pregunta 5. ¿Cómo la pensaste?"), "35")
    await spoken(tutor, Session(), "no sé")
    assert AT_HAND.format(5) in await reads(tutor)
    assert page.drawn == [slices]

    # And later, a step of it.
    eaten = written("Se comen 2 de las 4 tajadas.")
    assert await tool(tutor, "show")(eaten) == SHOWN
    await replying(tutor, Model("¿Cuántas tajadas se comen?"), "no sé")
    await spoken(tutor, Session(), "dos")
    assert page.drawn == [slices, eaten] and page.cleared == 0 and sent == []


# Regression: #901. One more like the question answered, said to come before the
# next one and with only numbers of it, took the board to that next one.
@pytest.mark.parametrize("second", [CAKE, SHAPE])
async def test_the_board_stays_while_one_more_like_the_question_is_due(monkeypatch, second):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    page = Page()
    tutor, sent, _ = reviewing(BOXES, second, board_exchange=page.exchange)
    tutor.on_goodbye = lambda: None
    await spoken(tutor, Session(), "24")

    # Neither the end nor the next question is taken before it.
    assert "give one more like it" in await end_session(tutor, Session())
    goes_on = f"¡Eso es! Ahora la pregunta {second.number}. ¿Cómo la pensaste?"
    one_more = (
        f"¡Eso es! Una más antes de la pregunta {second.number}: 4 cajas con 2 lápices. "
        "¿Cuántos hay?"
    )
    assert await replying(tutor, Model(goes_on, one_more), "24") == one_more
    assert page.drawn == [] and page.cleared == 0

    # Nor in the turns after, until it is solved.
    await spoken(tutor, Session(), "a ver")
    assert SAID.format(3, f"go to question {second.number}, if you have not yet") in await reads(
        tutor
    )
    assert await replying(tutor, Model(one_more), "a ver") == one_more
    await spoken(tutor, Session(), "no sé")
    assert page.drawn == [] and page.cleared == 0 and sent == []


# Asked only whether to go on, the student still has the question before in sight.
@pytest.mark.parametrize(
    ("said", "line", "drawn"),
    [
        ("Sí.", AT_HAND.format(5), [CAKE.show]),
        # The one they were asked about, and not the one after it.
        ("La siguiente, por favor.", NEXT.format(5, "it is on the board"), [CAKE.show]),
        ("No.", SAID.format(3, "go to question 5, if you have not yet"), []),
    ],
)
async def test_a_question_only_proposed_goes_up_once_they_agree(monkeypatch, said, line, drawn):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    page = Page()
    tutor, _, _ = reviewing(BOXES, CAKE, SHAPE, board_exchange=page.exchange)
    await spoken(tutor, Session(), "24")
    await spoken(tutor, Session(), "35")
    await replying(tutor, Model("¡Eso es! ¿Pasamos a la pregunta 5?"), "35")
    assert page.drawn == []

    await spoken(tutor, Session(), said)

    assert line in await reads(tutor)
    assert page.drawn == drawn and page.cleared == 0


async def test_one_more_like_it_solved_takes_the_session_to_the_next_question(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor, drawn, marked = reviewing(BOXES, CAKE, checker=checker)
    await spoken(tutor, Session(), "24")
    checker.exercise = OpenExercise(8, "5 × 7")

    turn_ctx, _ = await spoken(tutor, Session(), "35")

    assert checker.calls == [("answer", "35")]
    assert drawn == [CAKE.show] and len(marked) == 2
    # Regression: #893, going on, the tutor never said that it was right: neither
    # the line nor the check may leave that out, or speak of the next question.
    assert calls_in(turn_ctx)[-1].output == "Correct. Say so."
    assert SOLVED_NEXT.format(5, "it is on the board") in await reads(tutor)
    praise = "Muy bien, siete por cinco son treinta y cinco y lo hiciste sin ayuda."
    goes_on = f"{praise} Vamos a la pregunta 5. {CAKE.text}"
    chunks = await step(tutor, Model(goes_on), conversation(("user", "35")))
    assert voiced(chunks).startswith(praise) and voiced(chunks).endswith("¿Qué parte se comió?")


# Regression: #893. What the model writes beside end_session is never said.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_the_last_one_solved_is_said_to_be_right_before_asking_whether_to_stop(language):
    checker = ScriptedChecker(judged="Correct. Say so.", closes=True, right=True)
    tutor, _, _ = reviewing(BOXES, checker=checker, language=language)
    tutor.on_goodbye = lambda: None
    await spoken(tutor, Session(), "24")
    checker.exercise = OpenExercise(8, "5 × 7")
    await spoken(tutor, Session(), "35")
    assert JUST_SOLVED + OVER in await reads(tutor)
    session = Session()

    assert await end_session(tutor, session) == ToolResult(STOP_ASKED, reply_required=False)

    assert [said for said, *_ in session.said] == [
        SOLVED[language],
        REPLIES["stop_for_today"][language],
    ]


# Regression: #895. The last question was answered right, and all they heard was
# whether they wanted to stop.
@pytest.mark.parametrize(
    ("language", "question", "said"),
    [
        ("es", MISSING, "Le faltan 18, porque 27 más 18 es 45."),
        ("en", NEEDED, "She needs 18, because 27 plus 18 is 45."),
    ],
)
async def test_the_answer_to_the_last_question_does_not_end_the_session(language, question, said):
    tutor, _, _ = reviewing(question, language=language)
    closed = []
    tutor.on_goodbye = lambda: closed.append("closed")
    await spoken(tutor, Session(), said)
    session = Session()

    # The model is told what is due, and says it.
    told = await end_session(tutor, session)
    assert "Say so in one short sentence and give one more like it" in told
    assert session.said == []
    # It insists: a fixed line says that it was right, and goes on.
    again = await end_session(tutor, session)
    assert isinstance(again, ToolResult) and not again.reply_required
    assert [line for line, *_ in session.said] == [SETTLED[language]] and closed == []

    # In a later turn it is taken as ever.
    await spoken(tutor, Session(), "ya")
    assert await end_session(tutor, session) == ToolResult(STOP_ASKED, reply_required=False)


async def test_a_student_who_answers_right_and_asks_to_stop_hears_both():
    tutor, _, _ = reviewing(BOXES, checker=ScriptedChecker())
    session = Session()
    tutor.on_goodbye = lambda: session.said.append(("the farewell",))
    # From before what is due, so that nothing else is said between the two.
    tutor.on_closing = lambda: session.said.append(("closing",))
    await spoken(tutor, Session(), "4 por 6 son 24. Ya quiero terminar la clase.")
    assert REACHED.format(3) in await reads(tutor)

    assert await end_session(tutor, session) == ToolResult(SESSION_CLOSING, reply_required=False)

    assert [line for line, *_ in session.said] == ["closing", SOLVED["es"], "the farewell"]


# Regression: #954. Asked whether they could stop there, the exam went on to the
# question they had left for the next day.
async def test_a_student_who_asks_to_stop_is_asked_and_the_exam_moves_nowhere():
    tutor, _, marked = reviewing(BOXES, CAKE)
    closed = []
    tutor.on_goodbye = lambda: closed.append("closed")
    session = Session()

    heard, _ = await spoken(tutor, session, "¿Podemos parar aquí? Mañana sigo con la 5.")
    assert heard is None
    assert [line for line, *_ in session.said] == [REPLIES["stop_for_today"]["es"]]
    assert tutor._review.asked == BOXES

    # With the answer in it, they are told first that it is right.
    session = Session()
    heard, _ = await spoken(tutor, session, "Son 24, ¿ya puedo irme?")
    assert heard is None
    assert [line for line, *_ in session.said] == [SOLVED["es"], REPLIES["stop_for_today"]["es"]]
    assert len(marked) == 1 and closed == []

    await spoken(tutor, Session(), "¿No puedo irme ya? porfa")
    assert closed == ["closed"]


# Code did not read it as the answer, though it has it: the model judges it.
async def test_an_end_with_the_answer_in_their_words_goes_on_with_the_question():
    tutor, _, _ = reviewing(MISSING)
    tutor.on_goodbye = lambda: None
    await spoken(tutor, Session(), "27 más 18 es 45")
    session = Session()

    for _ in range(2):
        assert "exam question 8 is still open" in await end_session(tutor, session)
    assert session.said == []


# Regression: #910. While they answered, they were asked whether they wanted to stop
# in place of being told that they were right.
@pytest.mark.parametrize(
    ("turns", "due"),
    [
        (["Estoy cansado de esto."], "exam question 3 is still open"),
        (["dos docenas"], "exam question 3 is still open"),
        (["24", "35"], "once that is solved, say so and go to question 5"),
        (["Ya me la preguntaste."], "Go to exam question 5 now"),
        (["Ya me la preguntaste.", "un medio"], "exam question 5 is still open"),
    ],
)
async def test_with_questions_left_an_end_nothing_backs_goes_on_with_the_one_due(turns, due):
    tutor, _, _ = reviewing(BOXES, CAKE)
    closed = []
    tutor.on_goodbye = lambda: closed.append("closed")
    for said in turns:
        await spoken(tutor, Session(), said)
    session = Session()

    told = [await end_session(tutor, session) for _ in range(2)]

    # A note, which asks for a reply: they hear one to what they said.
    assert all(isinstance(note, str) and due in note for note in told)
    assert closed == [] and session.said == []


# A yes with something else beside it closes nothing, and they are asked again.
async def test_a_yes_that_is_not_plain_is_asked_about_again_with_questions_left():
    tutor, _, _ = reviewing(BOXES, CAKE)
    closed = []
    tutor.on_goodbye = lambda: closed.append("closed")
    context = llm.ChatContext.empty()
    context.add_message(role="assistant", content=REPLIES["stop_for_today"]["es"])
    await tutor.update_chat_ctx(context)
    await spoken(tutor, Session(), "Sí, pero primero dime una cosa.")

    assert await end_session(tutor, Session()) == ToolResult(STOP_ASKED, reply_required=False)
    assert closed == []


# Regression: #910. After a fixed line no answer is read, and this one is no answer to it.
@pytest.mark.parametrize(("said", "reached"), [("Son 24.", True), ("Mmm.", False), ("No.", False)])
async def test_an_answer_after_whether_to_stop_is_one_to_the_question(said, reached):
    tutor, _, marked = reviewing(BOXES, CAKE)
    context = llm.ChatContext.empty()
    context.add_message(role="assistant", content=REPLIES["stop_for_today"]["es"])
    await tutor.update_chat_ctx(context)

    await spoken(tutor, Session(), said)

    assert (len(marked) == 1) is reached
    assert (REACHED.format(3) in await reads(tutor)) is reached


# Regression: #893. The right answer came inside how they thought of it: code did
# not read it, and the tutor went to the next question with no word of it.
async def test_an_answer_inside_a_sentence_is_one_answer_and_the_next_question_waits(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    said = "Pienso cuánto le falta a 27 para llegar a 45, que es 18."
    checker = ScriptedChecker(
        judged="Correct. Say so.", closes=True, right=True, exercise=OpenExercise(7, "45 - 27")
    )
    tutor, drawn, marked = reviewing(MISSING, CAKE, checker=checker)

    await spoken(tutor, Session(), said)

    # Its own exercise, closed with it, is not the one more like it.
    assert len(marked) == 1 and drawn == []
    assert REACHED.format(8) in await reads(tutor)
    # The tutor cannot put the next one yet, drawn or said.
    for _ in range(2):
        assert "before anything else" in await tool(tutor, "show")(CAKE.show)
    assert drawn == []
    one_more = "¡Eso es! Si tiene 16 y quiere llegar a 40, ¿cuántas le faltan?"
    model = Model("Ahora pasemos a la pregunta 5.", one_more)
    assert voiced(await step(tutor, model, conversation(("user", said)))) == one_more


# With nothing read in their words, the tutor is told once and then may go on:
# they may have asked to leave it, or be done with it.
async def test_a_question_still_open_holds_the_tutor_once_a_turn():
    tutor, drawn, _ = reviewing(BOXES, CAKE)
    await spoken(tutor, Session(), "qué aburrido")

    assert "exam question 3 is still open" in await tool(tutor, "show")(CAKE.show)
    assert drawn == []
    assert await tool(tutor, "show")(CAKE.show) == SHOWN
    assert drawn == [CAKE.show]


# Regression: #885, b. After a stray «hola» the tutor went back to an earlier step.
@pytest.mark.parametrize("said", ["Hola.", "¡Hola, Aule!", "Aló, ¿me escuchas?"])
async def test_a_greeting_in_the_middle_asks_again_only_what_was_asked_last(said):
    tutor, drawn, _ = reviewing(BOXES, CAKE)

    await spoken(tutor, Session(), said)

    assert GREETED in await reads(tutor)
    # The question at hand is the same one after it.
    await spoken(tutor, Session(), "no sé")
    assert AT_HAND.format(3) in await reads(tutor)
    assert drawn == []


# Regression: #885, d. Right about another problem, the student was told so
# and the question on the board was dropped.
async def test_a_problem_that_is_not_the_one_on_the_board_does_not_settle_it():
    tutor, drawn, _ = reviewing(BOXES, CAKE)

    await spoken(tutor, Session(), "En el cole hicimos 9 más 3 y me salió 12.")

    assert AT_HAND.format(3) in await reads(tutor)
    assert drawn == []


# Regression: #885, d. The sum was right, so the screen marked it and the model
# read that it answered what was asked: the tutor came back six turns later.
@pytest.mark.parametrize(
    ("language", "question", "said"),
    [
        ("es", BOXES, "En el cole hicimos 9 más 3 y me salió 12."),
        ("en", SHARED, "At school I did 9 plus 3 and it is 12."),
    ],
)
async def test_a_right_sum_of_another_problem_is_told_as_that_and_not_marked(
    language, question, said
):
    tutor, drawn, marked = reviewing(question, CAKE, checker=ScriptedChecker(), language=language)

    turn_ctx, _ = await spoken(tutor, Session(), said)

    [output] = calls_in(turn_ctx)[1:]
    assert output.output.startswith("Verified in code, exactly. Right: 9 + 3 = 12.")
    assert output.output.endswith(
        f"It has no number of exam question {question.number}: it is of another problem, not its "
        "answer."
    )
    assert ASIDE.format(question.number) in await reads(tutor)
    assert marked == [] and drawn == []
    # The question on the board is still the one at hand.
    await spoken(tutor, Session(), "ok")
    assert AT_HAND.format(question.number) in await reads(tutor)


# Regression: #885, d. A problem of theirs told whole got a fixed line that only
# says whether it is right, and the question on the board was left behind.
@pytest.mark.parametrize(
    ("language", "question", "said"),
    [
        ("es", BOXES, "Un tren tenía 15 vagones y perdió 7. ¿Cuántos le quedan? Me salió 8."),
        ("en", SHARED, "A bus has 15 people and 7 get off. How many are left? I got 8."),
    ],
)
async def test_a_whole_problem_of_theirs_comes_back_to_the_question(language, question, said):
    tutor, _, marked = reviewing(question, CAKE, checker=ScriptedChecker(), language=language)

    turn_ctx, _ = await spoken(tutor, Session(), said)

    assert turn_ctx is not None and marked == []
    assert ASIDE.format(question.number) in await reads(tutor)


# A step of the question is right, and it is never called another problem.
async def test_a_step_of_the_question_is_told_as_a_step():
    step_only = "Say that it answers exam question 3 only if it does: it may be just a step."
    checker = ScriptedChecker()
    tutor, _, marked = reviewing(BOXES, CAKE, checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "6 más 6 son 12")

    assert calls_in(turn_ctx)[1].output.endswith(step_only) and marked == []
    assert AT_HAND.format(3) in await reads(tutor)
    # So it is with a step the tutor posed, which the checker found right.
    checker.exercise = OpenExercise(7, "10 + 2")
    checker.judged, checker.closes, checker.right = "Correct. Say so.", True, True
    turn_ctx, _ = await spoken(tutor, Session(), "12")
    assert calls_in(turn_ctx)[-1].output == f"Correct. Say so. {step_only}"
    assert len(marked) == 1


# Regression: #885, a. After the right answer the tutor went on with "and why
# not 10, which would be adding?".
@pytest.mark.parametrize(
    ("language", "question", "said", "goes_on", "one_more"),
    [
        (
            "es",
            BOXES,
            "Son veinticuatro.",
            "¡Eso es! ¿Y por qué no 10, que sería sumar?",
            "¡Eso es! Ahora, 5 cajas con 7 lápices. ¿Cuántos hay?",
        ),
        (
            "en",
            SHARED,
            "Six.",
            "Yes! And why not 20, which would be taking away?",
            "Yes! Now share 35 stickers among 5 friends. How many each?",
        ),
    ],
)
async def test_a_reply_that_goes_on_about_the_answer_is_asked_again(
    monkeypatch, language, question, said, goes_on, one_more
):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    for replies, heard in (
        ((one_more,), one_more),
        ((goes_on, one_more), one_more),
        # Asked again only once: then a fixed line goes on.
        ((goes_on, goes_on), SETTLED[language]),
    ):
        tutor, _, _ = reviewing(question, CAKE, language=language)
        await spoken(tutor, Session(), said)
        model = Model(*replies)

        chunks = await step(tutor, model, conversation(("user", said)))

        assert voiced(chunks) == heard and model.steps == []
        for asked, (prompt, _) in enumerate(model.asked):
            assert ("Not yet: they have just answered" in prompt.notes) is (asked > 0)


# Regression: #885, a. A right answer that code did not read is known by what
# the tutor says of it, in that same reply.
async def test_an_answer_only_the_tutor_judged_right_is_settled_too(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    tutor, _, _ = reviewing(BOXES, CAKE)
    said, one_more = "dos docenas", "¡Eso es! Ahora, 5 cajas con 7 lápices. ¿Cuántos hay?"
    await spoken(tutor, Session(), said)
    assert AT_HAND.format(3) in await reads(tutor)
    model = Model("¡Exacto! Son 24. ¿Y por qué no 10?", one_more)

    chunks = await step(tutor, model, conversation(("user", said)))

    assert voiced(chunks) == one_more
    assert REACHED.format(3) in model.asked[1][0].notes
    await spoken(tutor, Session(), "a ver")
    assert SAID.format(3, "go to question 5, if you have not yet") in await reads(tutor)


# Regression: #969. Refused every time: a second try drew it.
async def test_a_card_of_a_made_up_exam_question_is_never_drawn():
    tutor, drawn, _ = reviewing(BOXES)
    await spoken(tutor, Session(), "24")
    await spoken(tutor, Session(), "sí, muéstramela")

    card = written("Pregunta del examen que fallaste.", "Mira la pantalla y dime.")
    for _ in range(3):
        assert "none that you have" in await tool(tutor, "show")(card)
    assert drawn == []
    assert await tool(tutor, "show")(written("12 + 9 = ?")) == SHOWN


# What is asked after a drawing is about the drawing, in the same words or not. They hear
# first that they were right, which the model said nowhere.
async def test_after_drawing_one_more_like_it_its_question_is_said(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    tutor, _, _ = reviewing(BOXES, CAKE)
    await spoken(tutor, Session(), "24")
    assert await tool(tutor, "show")(written("Hay 5 cajas con 7 lápices cada una.")) == SHOWN
    model = Model("¿Cuántos lápices hay?")

    chunks = await step(tutor, model, conversation(("user", "24")))

    assert voiced(chunks) == f"{SOLVED['es']} ¿Cuántos lápices hay?"


# Nor is the model told, as it is with a board in any other session, to leave
# the question for whatever schoolwork they bring up.
async def test_with_a_board_a_review_does_not_skip_its_unfinished_question():
    over, _, _ = reviewing(BOXES, CAKE, board_exchange=Screen().exchange)
    other = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 9),
        show=AsyncMock(),
        board_exchange=Screen().exchange,
    )
    for tutor, skips in ((over, False), (other, True)):
        await spoken(tutor, Session(), "no sé")
        assert ("Skip unfinished questions" in await reads(tutor)) is skips


async def test_a_turn_the_gates_stop_changes_nothing():
    gates = ScriptedGates(HAZARD, *[ALLOW] * 9)
    tutor, drawn, marked = reviewing(BOXES, CAKE, gates=gates)

    assert (await spoken(tutor, Session(), "Son 24, pasemos a la siguiente."))[0] is None
    await spoken(tutor, Session(), "no sé")

    assert AT_HAND.format(3) in await reads(tutor)
    assert drawn == [] and marked == []


# Whatever they answer, and though code did not see the last question finished:
# the line would send the tutor back to it, or to ask again.
@pytest.mark.parametrize(
    ("turns", "line", "ended"),
    [
        # They are past it: they are not asked, and the exam is behind all the same.
        (["Ya me la preguntaste."], OVER, NOT_ENDED),
        (
            ["24", "ya"],
            "The right answer of exam question 3 has been said",
            ToolResult(STOP_ASKED, reply_required=False),
        ),
    ],
)
async def test_once_they_are_asked_whether_to_stop_the_exam_is_behind(turns, line, ended):
    tutor, _, _ = reviewing(BOXES)
    tutor.on_goodbye = lambda: None
    for said in turns:
        await spoken(tutor, Session(), said)
    assert line in await reads(tutor)

    assert await end_session(tutor, Session()) == ended
    await spoken(tutor, Session(), "Quiero practicar divisiones.")

    told = await reads(tutor)
    assert OVER not in told and "exam question" not in told


@pytest.mark.parametrize("questions", [(BOXES, CAKE), (BOXES,)])
async def test_asked_to_stop_halfway_the_questions_left_are_still_to_do(questions):
    tutor, _, _ = reviewing(*questions)
    tutor.on_goodbye = lambda: None
    await spoken(tutor, Session(), "Ya no quiero más.")

    assert await end_session(tutor, Session()) == ToolResult(STOP_ASKED, reply_required=False)
    await spoken(tutor, Session(), "No, sigamos con el examen.")

    assert AT_HAND.format(3) in await reads(tutor)


# In a session over their exam the student is always told whether they are
# right: no exercise in it is a question to find their level.
@pytest.mark.parametrize("sends_its_questions", [True, False])
async def test_no_exercise_of_a_review_is_a_question_to_find_the_level(sends_its_questions):
    checker = ScriptedChecker(posed="Ask it and wait.")
    # A platform from before is told that each exercise is the student's own,
    # which it never makes one; the one that sends the questions knows it.
    tutor, _, _ = reviewing(*([BOXES] if sends_its_questions else []), checker=checker)

    await tool(tutor, "pose_exercise")({"expression": "5 × 7"})

    assert checker.brought == [not sends_its_questions]


# With an older platform, and in any other session, nothing is told of it.
async def test_without_the_questions_the_model_reads_no_line():
    tutor, _, _ = reviewing()
    await spoken(tutor, Session(), "Ya me preguntaste eso.")
    assert "exam question" not in await reads(tutor)


# Regression: #885, e. One that could not be drawn opened asking about their day.
@pytest.mark.parametrize(
    ("language", "reads_it", "opens"),
    [
        (
            "es",
            BOXES.text,
            f"Vamos a ver una pregunta de tu examen. {BOXES.text} ¿Cómo la pensaste?",
        ),
        ("es", "", "Vamos a ver unas preguntas de tu examen. ¿Empezamos?"),
        ("en", HALF.text, f"Let's look at a question of your test. {HALF.text} How did you work"),
        ("en", "", "Let's look at some questions of your test. Shall we start?"),
    ],
)
async def test_a_review_without_a_drawing_still_opens_on_the_exam(language, reads_it, opens):
    drawn = []

    async def show(visual):
        drawn.append(visual)

    tutor = Tutor(
        language=language,
        gates=ScriptedGates(ALLOW),
        show=show,
        session_number=2,
        reviewed=Reviewed(show=None, reads=reads_it),
    )
    session = Session()

    await asyncio.wait_for(enter(tutor, session), timeout=5)

    [(said, *_)] = session.said
    assert opens in said and drawn == []
    assert "tu día" not in said and "your day" not in said
