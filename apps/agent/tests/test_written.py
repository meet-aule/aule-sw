"""What is written for going over a question of the exam (``written``): its
hints, one more like it and a mistake to correct, said by code and followed on
the board. Every question, answer and sentence is invented.
"""

import asyncio
import json
from dataclasses import replace
from unittest.mock import PropertyMock, patch

import pytest
from livekit.agents import ToolResult
from test_backing import Model, conversation, step
from test_backing import words as voiced
from test_board import Page
from test_checks import calls_in, spoken
from test_end_session import end_session
from test_review import (
    AT_HAND,
    BOXES,
    CAKE,
    GAP,
    MARBLES,
    MISSING,
    NEXT,
    TRIED,
    reads,
    replying,
    reviewing,
)
from test_review import written as shows
from test_tutor import ALLOW, HAZARD, ScriptedChecker, ScriptedGates, Session, tool

from aule_agent.replies import REPLIES
from aule_agent.review import SETTLED, SOLVED, Question, Rest, Review, questions_from
from aule_agent.tutor import SESSION_CLOSING, SHOWN, OpenExercise, Tutor
from aule_agent.written import (
    AGAIN,
    ANOTHER,
    CLEAR,
    DOUBT,
    GO_ON,
    IN_PARTS,
    LOOK,
    MINE,
    NOW,
    RIGHT,
    START,
    TEACH_ME,
    THANKS,
    THOUGHT,
    WHY,
    Alike,
    Teach,
    Written,
    written_from,
)

ALIKE = Alike(
    "Hay 5 cajas con 3 lápices cada una. ¿Cuántos lápices hay?",
    "15",
    "¿Cuántos lápices hay en 2 de esas cajas?",
    ("una docena y 3",),
    shows("5 cajas con 3 lápices cada una."),
)
TEACH = Teach(
    "Yo digo que 5 cajas con 3 lápices son 8 lápices.",
    "¿Cuántos lápices hay solo en las 2 primeras cajas?",
    "Son 15: 5 veces 3, porque cada caja trae 3 lápices.",
    "15",
    ("una docena y 3",),
    shows("Aule lo intenta: ¿está bien?", "5 cajas con 3 lápices son 8 lápices."),
    shows("Son 15: 5 veces 3."),
)
ADDED = "¿Cuántos lápices trae cada caja?"
GENERAL = "Dibuja una caja y cuenta sus lápices."
WORDS = Written({"10": ADDED}, GENERAL, ALIKE, TEACH)
CRATES = replace(BOXES, written=WORDS)
HINTED = replace(BOXES, written=Written({"10": ADDED}, GENERAL))
PUT = "Mira esta pregunta de tu examen. ¿Cómo la pensaste?"

NEXT_ONE = f"{LOOK.format(5)} {THOUGHT}"

FIRST = f"{RIGHT[0]} {ANOTHER[0]} {ALIKE.text}"
SECOND = f"{RIGHT[1]} {TEACH_ME[1]} {TEACH.says}"
TRUTH = f"{TEACH.truth} {GO_ON.format(5)}"


def follow(review, *turns, hurry=False):
    """The session after these turns, with what code says to each: "" where
    the model answers, with ``since`` as its words."""
    since, heard = PUT, []
    for turn in turns:
        said, reply = turn if isinstance(turn, tuple) else (turn, "Cuéntame.")
        review, words = review.heard(said, since, "es").follows(hurry=hurry)
        heard.append(words)
        since = words or reply
    return review, heard


# --- as it comes -------------------------------------------------------------------


def test_what_is_written_is_read_and_a_piece_that_cannot_be_is_left_out():
    alike = {
        "text": ALIKE.text,
        "right": "15",
        "accepts": ["una docena y 3"],
        "show": ALIKE.show,
        "hint": ALIKE.hint,
    }
    teach = {
        "says": TEACH.says,
        "asks": TEACH.asks,
        "truth": TEACH.truth,
        "right": "15",
        "accepts": ["una docena y 3"],
        "show": TEACH.show,
        "show_truth": TEACH.show_truth,
    }
    sent = {
        "hints": [{"option": "10", "says": ADDED}],
        "hint": GENERAL,
        "alike": alike,
        "teach": teach,
    }
    question = {
        "question": 3,
        "text": BOXES.text,
        "options": list(BOXES.options),
        "right": "24",
        "show": BOXES.show,
    }
    assert questions_from([{**question, "written": sent}]) == (CRATES,)
    assert questions_from([question]) == (BOXES,)

    assert written_from(None) is None
    assert written_from({**sent, "hints": "x", "hint": None, "teach": {**teach, "asks": " "}}) == (
        Written(alike=ALIKE)
    )
    # The mistake is said once the one like it is solved: with none, never.
    assert written_from({**sent, "alike": {**alike, "right": 15}}) == HINTED.written
    odd = written_from({**sent, "alike": {**alike, "show": {"kind": "nothing"}, "accepts": None}})
    assert odd is not None and odd.alike == replace(ALIKE, show=None, accepts=())


# --- the hints ---------------------------------------------------------------------


def test_a_wrong_answer_gets_the_hint_of_its_option_or_the_general_one_once_each():
    review, heard = follow(Review((CRATES, CAKE)), "10", "no sé", "no sé", "10")
    assert heard == [ADDED, GENERAL, "", ""]
    # The model goes on, and reads what was said.
    assert f'You gave them this hint: "{ADDED}" "{GENERAL}"' in review.line
    assert follow(review, "24")[1] == [FIRST]

    for said in ("Puse 10.", "Creo que es la 10.", "Sumé 6 más 4 y me salió 10."):
        assert follow(Review((CRATES,)), said)[1] == [ADDED], said
    # Another value, or an option with no hint of its own.
    for said in ("Son veinte.", "20", "46", "No entiendo.", "No sé, Aule.", "¿Me ayudas?"):
        assert follow(Review((CRATES,)), said)[1] == [GENERAL], said


@pytest.mark.parametrize(
    ("asked", "said"),
    [
        # A number that answers a step the tutor asked, or that the question gives.
        ("¿Cuántos lápices hay en dos cajas?", "12"),
        ("¿Cuánto es 6 más 4?", "10"),
        (PUT, "6"),
        (PUT, "Vi 4 cajas y 6 lápices."),
        # Not plainly an answer.
        (PUT, "¿20 o 30?"),
        (PUT, "Que no son 10."),
        (PUT, "Primero hice 6 más 6."),
        (PUT, "a ver"),
        (PUT, "No sé si 6 por 4 o 6 más 4."),
        (PUT, "No me escuchas."),
    ],
)
def test_what_is_not_plainly_a_wrong_answer_gets_no_hint(asked, said):
    review = Review((CRATES,), begun=True).heard(said, asked, "es")
    assert review.read == "" and review.follows(hurry=False) == (review, "")


def test_with_nothing_written_the_turn_is_the_models_as_before():
    for said in ("10", "no sé", "20", "24"):
        review = Review((BOXES, CAKE)).heard(said, PUT, "es")
        assert review.follows(hurry=False) == (review, "")
        assert not review.gives_away("Son 24.", "es")
    # Nor does a hint alone change what follows the right answer.
    plain, hinted = (Review((q, CAKE)).heard("24", PUT, "es") for q in (BOXES, HINTED))
    assert hinted.follows(hurry=False)[1] == "" and hinted.line == plain.line


@pytest.mark.parametrize(
    ("said", "reply", "given"),
    [
        ("a ver", "Son 24 lápices, ¿ves?", True),
        ("a ver", "Cuenta 6, 12, 18 y veinticuatro.", True),
        # The question's own numbers, its number and all its options are not it.
        ("a ver", "Tienes 4 cajas y en cada una 6 lápices.", False),
        ("a ver", "¿Es 10, 24 o 46?", False),
        ("a ver", "Es la pregunta 24.", False),
        # Nothing they said may be it, so it is no praise of theirs.
        ("mmm", "¡Eso es, son 24!", True),
        ("no sé", "¡Eso es, son 24!", True),
        ("dos docenas", "¡Eso es, son 24!", False),
        ("veinte y cuatro", "¡Eso es, son 24!", False),
        ("dos docenas", "Piensa: 24 es dos docenas.", True),
        # A step of it said right is not the answer.
        ("12", "¡Muy bien! Entonces son 24.", True),
        # They have said it themselves.
        ("Que 24 no creo.", "¿Por qué no 24?", False),
    ],
)
def test_a_reply_that_has_the_answer_before_they_say_it(said, reply, given):
    review = Review((CRATES,)).heard(said, PUT, "es")
    assert review.gives_away(reply, "es") is given


def test_nor_does_it_have_the_answer_of_the_one_like_it():
    # Wrong twice, with its hint already said: the model goes on.
    review, heard = follow(Review((CRATES, CAKE)), "24", "20", "18")
    assert heard == [FIRST, ALIKE.hint, ""]
    for reply in ("Casi: son 15.", "¡Muy bien! Entonces son 15.", "Son quince lápices, ¿ves?"):
        assert review.gives_away(reply, "es"), reply
    assert review.hinted() == (review, "") and "15" not in review.keep_it
    for reply in ("Son 5 cajas de 3. ¿Cuánto hay en dos?", "Ya casi. ¿Y en 3 cajas?"):
        assert not review.gives_away(reply, "es"), reply


def test_a_number_and_a_half_is_given_away_as_one():
    half = Question(4, "¿Cuánto mide la cinta?", "1 1/2", written=WORDS)
    assert Review((half,)).gives_away("Mide 1 1/2 metros.", "es")


def test_a_value_the_question_gives_is_not_given_away():
    same = Question(4, "Ana tiene 9 y Luis 5. ¿Quién tiene más, y cuántos?", "9", written=WORDS)
    assert not Review((same,)).gives_away("Ana tiene 9.", "es")


# --- an answer with a letter ----------------------------------------------------------

CASES = Written(
    {"6n": "¿Las 2 sueltas están en cada bolsa?"},
    "¿Cuántas canicas hay solo en las n bolsas?",
    Alike(
        "Hay n estuches con 5 lápices y 3 sueltos. ¿Qué expresión da el total?",
        "5 ene más 3",
        "¿Cuántos lápices hay solo en los n estuches?",
        ("5n más 3", "5n + 3"),
        shows("n estuches con 5 lápices y 3 sueltos."),
    ),
    Teach(
        "Yo digo que n estuches con 5 lápices y 3 sueltos son 8n lápices.",
        "¿Los 3 sueltos están en cada estuche?",
        "Son 5n + 3: 5 por cada estuche y los 3 sueltos.",
        "5n + 3",
        show=shows("Aule lo intenta: ¿está bien?", "8n"),
        show_truth=shows("5n + 3"),
    ),
)
SACKS = replace(MARBLES, written=CASES)


# Regression: #954. No right answer with a letter was read, turn after turn.
@pytest.mark.parametrize(
    "turns",
    [
        ("la B, 4n + 2", "la B, 5n + 3", "no, son 5n + 3"),
        ("4n + 2 jeje, probé con n = 3: 12 + 2 = 14", "5n + 3", "está mal, es cinco ene más tres"),
        ("cuatro ene más dos", "3 + 5n", "5n + 3"),
    ],
)
def test_an_answer_with_a_letter_goes_through_every_step(turns):
    alike, teach = CASES.alike, CASES.teach
    review, heard = follow(Review((SACKS, CAKE)), *turns)
    assert heard == [
        f"{RIGHT[0]} {ANOTHER[0]} {alike.text}",
        f"{RIGHT[1]} {TEACH_ME[1]} {teach.says}",
        f"{THANKS[0]} {teach.truth} {GO_ON.format(5)}",
    ]


def test_another_expression_gets_its_hint_and_a_part_of_it_none():
    for said, hint in (
        ("6n", CASES.hints["6n"]),
        ("la C, seis ene", CASES.hints["6n"]),
        ("4(n + 2)", CASES.hint),
        ("4n menos 2", CASES.hint),
        ("4n + 2, no, 6n", CASES.hints["6n"]),
        # A step of it, one that comes to the same, a check or its place in the list.
        ("4n", ""),
        ("2(2n + 1)", ""),
        ("con n = 3 da 14", ""),
        ("la B", ""),
    ):
        assert follow(Review((SACKS, CAKE)), said)[1] == [hint], said


@pytest.mark.parametrize(
    ("said", "read"),
    [
        ("No, son cinco ene más tres.", "corrects"),
        # The same numbers and letter, in another one.
        ("No, son 5(n + 3).", "denies"),
        ("Sí, 8n.", "agrees"),
        ("8 ene", "agrees"),
    ],
)
def test_the_mistake_is_corrected_with_the_expression_and_no_other(said, read):
    review, _ = follow(Review((SACKS, CAKE)), "4n + 2", "5n + 3")
    assert review.heard(said, CASES.teach.says, "es").read == read


# Regression: #960. A mistake was corrected with its own number, −5 for 5, and with the
# numbers of the right answer in any order.
@pytest.mark.parametrize(
    ("says", "right", "read", "turns"),
    [
        ("Yo digo que −4 + 9 es −5.", "5", "corrects", ["5", "no es menos 5, es 5"]),
        ("Yo digo que −4 + 9 es −5.", "5", "agrees", ["-5", "menos 5", "es menos cinco"]),
        ("Yo digo que 4 ÷ 8 es 2.", "1/2", "corrects", ["1/2", "un medio", "no, 1/2"]),
        ("Yo digo que 4 ÷ 8 es 2.", "1/2", "denies", ["-1/2", "menos un medio"]),
        ("Yo digo que 5 − 8 es 3.", "−3", "corrects", ["-3", "menos tres", "no es 3, es −3"]),
        ("Yo digo que 5 − 8 es 3.", "−3", "agrees", ["3", "sí, 3"]),
        ("Yo digo que x² = 81 solo da 9.", "−9 y 9", "corrects", ["9 y -9", "menos 9 y 9"]),
        ("Yo digo que x² = 81 solo da 9.", "−9 y 9", "agrees", ["9", "sí"]),
        ("Hay 5 rojos y 3 azules. Yo digo que hay 5 azules a 3 rojos.", "3 a 5", "corrects",
         ["3 a 5", "no, 3 a 5", "es 3 a 5, no 5 a 3", "3 azules a 5 rojos"]),
        ("Hay 5 rojos y 3 azules. Yo digo que hay 5 azules a 3 rojos.", "3 a 5", "agrees",
         ["5 a 3", "sí, cinco a tres"]),
        ("Yo digo que de menor a mayor es 5, 2, 8.", "2, 5, 8", "corrects",
         ["2, 5, 8", "no, 2, 5 y 8"]),
        ("Yo digo que de menor a mayor es 5, 2, 8.", "2, 5, 8", "agrees", ["5, 2, 8"]),
    ],
)  # fmt: skip
def test_a_mistake_is_corrected_with_the_sign_and_the_order_of_what_is_right(
    says, right, read, turns
):
    assert {answers_it(said, says, right) for said in turns} == {read}


# Regression: #960. «Sí, porque no alcanza» was thanked as if it corrected the mistake,
# and «una» or «2 de 11», which do, were not.
@pytest.mark.parametrize(
    ("says", "right", "accepts", "corrects", "agrees"),
    [
        (
            "Ana tiene 50 soles y la mochila cuesta 45. Yo digo que no le alcanza.",
            "sí alcanza",
            ("le alcanza", "alcanza"),
            ["sí alcanza", "sí, sí le alcanza", "no, sí alcanza", "le alcanza"],
            ["sí, porque no alcanza", "sí, no le alcanza", "no alcanza"],
        ),
        (
            "Yo digo que es imposible que mañana llueva.",
            "es posible",
            ("puede llover", "sí puede"),
            ["sí, puede llover", "es posible", "no, es posible"],
            ["sí, es imposible", "no puede llover"],
        ),
        (
            "Reparto 7 galletas entre 2 niños. Yo digo que no sobra ninguna.",
            "1",
            ("una",),
            ["una", "sobra una", "no, sobra una"],
            ["no sobra ninguna", "sí"],
        ),
        (
            "Hay 11 bolitas y 2 son azules. Yo digo que la probabilidad de azul es 2/9.",
            "2/11",
            (),
            ["2 de 11", "2 sobre 11", "dos de once"],
            ["2/9", "2 de 9", "2 sobre 9"],
        ),
        (
            "Reparto 9 panes entre 2. Yo digo que a cada uno le tocan 4.",
            "4,5",
            (),
            ["cuatro y medio", "no, 4 y medio"],
            ["4", "son cuatro"],
        ),
        (
            "Un camión lleva 100 sacos de 100 kilos. Yo digo que son 1000 kilos.",
            "10 000",
            (),
            ["10 mil", "no, son 10 mil kilos"],
            ["mil", "1000"],
        ),
    ],
)
def test_a_mistake_is_corrected_by_what_they_say_of_it(says, right, accepts, corrects, agrees):
    assert {answers_it(said, says, right, accepts) for said in corrects} == {"corrects"}
    assert {answers_it(said, says, right, accepts) for said in agrees} == {"agrees"}
    assert answers_it("no", says, right, accepts) == "denies"


# Regression: #969. «El promedio es eso, ¿no?» after a no was thanked as a correction.
@pytest.mark.parametrize(
    ("says", "right", "accepts", "agrees", "other"),
    [
        (
            "Yo digo que el promedio de 1, 2 y 9 es 2, el del medio.",
            "4",
            ("sumar y repartir",),
            ["el promedio es eso no?", "entonces el promedio es el del medio?",
             "el promedio es el del medio, ¿no?", "o sea que es el del medio"],
            ["el promedio no es eso", "no es el del medio, ¿no?", "¿qué es el promedio?",
             "¿cuál es el promedio?", "el del medio es otra cosa", "el promedio es 4, ¿no?",
             "se debe sumar y repartir, ¿no?"],
        ),
        (
            "Yo digo que la moda es el número más grande.",
            "el que más se repite",
            ("se repite",),
            ["la moda es eso no?", "entonces la moda es el más grande?"],
            ["la moda es el que se repite, ¿no?", "no es el más grande, ¿no?"],
        ),
    ],
)  # fmt: skip
def test_a_mistake_said_back_as_so_corrects_nothing(says, right, accepts, agrees, other):
    assert {answers_it(said, says, right, accepts) for said in agrees} == {"agrees"}
    assert "agrees" not in {answers_it(said, says, right, accepts) for said in other}


def answers_it(said, says, right, accepts=()):
    """How a turn answers a mistake that ``says`` this, whose right value is ``right``."""
    teach = replace(CASES.teach, says=says, right=right, accepts=accepts, truth=f"Es {right}.")
    asked = replace(SACKS, written=replace(CASES, teach=teach))
    review, _ = follow(Review((asked, CAKE)), "4n + 2", "5n + 3")
    return review.heard(said, says, "es").read


@pytest.mark.parametrize(
    ("said", "reply", "given"),
    [
        ("mmm", "Entonces es 4n + 2, ¿ves?", True),
        ("mmm", "Piensa: cuatro ene más dos.", True),
        ("6n", "Casi. ¿Es 4n + 2 o 6n?", True),
        ("mmm", "Son 4 en cada bolsa, o sea 4n. ¿Y las sueltas?", False),
        ("mmm", "¿Es n + 4, 4n + 2, 6n o 4(n + 2)?", False),
        ("4n + 2 o 6n", "Prueba 4n + 2 con n = 3.", False),
        # They may have chosen it: the tutor knows.
        ("la B", "¡Exacto, 4n + 2!", False),
    ],
)
def test_a_reply_that_has_the_expression_before_they_say_it(said, reply, given):
    review = Review((SACKS,)).heard(said, PUT, "es")
    assert review.gives_away(reply, "es") is given


# --- a number with a sign ---------------------------------------------------------------

COLD = Question(
    6,
    "Había 4 grados y bajó 10. ¿Qué temperatura hizo?",
    "−6",
    ("6", "−6", "14"),
    written=Written({"6": "¿Está arriba o abajo del 0?"}, GENERAL, ALIKE, TEACH),
)


# Regression: #954. The hearing may lose the sign: it is asked once, and never again.
def test_the_number_without_its_sign_is_asked_about_once():
    review, heard = follow(Review((COLD, CAKE)), "6", "seis", "6", "menos seis")
    asked, hint, model, right = heard
    assert asked == "¿6 o menos 6?" and hint == COLD.written.hints["6"] and model == ""
    assert right.startswith(RIGHT[0]) and review.step == "alike"
    # With no option of its own, the general hint comes next.
    plain = replace(COLD, options=())
    assert follow(Review((plain,)), "6 grados", "6")[1] == ["¿6 o menos 6?", GENERAL]
    # Any other number is wrong, and has nothing to be asked.
    assert follow(Review((plain,)), "menos 14")[1] == [GENERAL]
    assert follow(Review((plain,)), "menos seis", "15")[1] == [FIRST, SECOND]


def test_a_reply_may_have_the_number_without_its_sign():
    review = Review((COLD,)).heard("mmm", PUT, "es")
    assert review.gives_away("Son menos 6 grados.", "es")
    assert review.gives_away("Llega a 6 bajo cero.", "es")
    assert not review.gives_away("Baja 4 y llega a 0: faltan 6.", "es")
    # They name the sign alone, and the tutor takes it.
    named = Review((COLD,)).heard("sí, con menos", "¿6 o menos 6?", "es")
    assert not named.gives_away("¡Exacto, menos 6!", "es")
    assert named.confirmed_by("¡Exacto, menos 6!", "es").reached


# --- one more like it, and the mistake -----------------------------------------------


def test_the_right_answer_goes_to_the_one_like_it_and_that_to_the_mistake():
    review, heard = follow(Review((CRATES, CAKE)), "24", "20", "5 por 3, quince lápices")
    assert heard == [FIRST, ALIKE.hint, SECOND]
    assert review.show == TEACH.show and review.owes == TEACH.truth

    # In a hurry no mistake is begun: the model says it is right and goes on.
    at_it = follow(Review((CRATES, CAKE)), "24")[0]
    assert at_it.show == ALIKE.show
    after, words = at_it.heard("15", FIRST, "es").follows(hurry=True)
    assert words == "" and (after.at, after.right, after.news) == (1, True, "next")
    # Nor when they ask to go on.
    after, words = at_it.heard("Otra pregunta, por favor.", FIRST, "es").follows(hurry=False)
    assert words == "" and after.line == NEXT.format(5, "put it on the board")


@pytest.mark.parametrize(
    ("turns", "heard"),
    [
        (["No, son 15."], [f"{THANKS[0]} {TRUTH}"]),
        (["quince"], [f"{THANKS[0]} {TRUTH}"]),
        (["No, porque son cinco grupos de tres."], [f"{THANKS[0]} {TRUTH}"]),
        (["No se suma, se multiplica."], [f"{THANKS[0]} {TRUTH}"]),
        # A no alone is asked why, once.
        (["No.", "no sé"], [WHY, f"{THANKS[0]} {TRUTH}"]),
        (["Eso está mal.", "no"], [WHY, f"{THANKS[0]} {TRUTH}"]),
        # Who took it as right is never told they failed.
        (["Sí.", "6"], [f"{DOUBT} {TEACH.asks}", f"{THANKS[0]} {TRUTH}"]),
        (["Creo que sí.", "sí"], [f"{DOUBT} {TEACH.asks}", f"{MINE} {TRUTH}"]),
        (["No lo sé.", "no sé"], [f"{DOUBT} {TEACH.asks}", f"{MINE} {TRUTH}"]),
        # What is not plain is the model's, and still the second turn is the last.
        (["¿Cómo?", "mmm"], ["", f"{MINE} {TRUTH}"]),
        (["Hola.", "No.", "15"], ["", WHY, f"{THANKS[0]} {TRUTH}"]),
        # Asked why, they defend it: they did not see it.
        (["No.", "porque 5 más 3 da 8 entonces sí sale"], [WHY, f"{MINE} {TRUTH}"]),
        (["No.", "ah, sí está bien"], [WHY, f"{MINE} {TRUTH}"]),
        (["No.", "ah, entonces son 8, ¿no?"], [WHY, f"{MINE} {TRUTH}"]),
        (["No.", "porque no son 8"], [WHY, f"{THANKS[0]} {TRUTH}"]),
    ],
)
def test_the_mistake_is_said_once_and_what_is_right_in_two_turns_at_most(turns, heard):
    review = follow(Review((CRATES, CAKE)), "24", "15")[0]
    after, said = follow(review, *turns)
    assert said == heard
    assert after.step == "truth" and after.owes == "" and after.show == TEACH.show_truth
    assert not any(TEACH.says in words for words in said)
    # Then the next question, unless they do not want it yet.
    assert after.heard("Sí.", said[-1], "es").line == NEXT.format(5, "put it on the board")
    assert "Exam question 3 is over." in after.heard("No.", said[-1], "es").line


# The mistake gives the right value too, as one of the two it compares.
REDS = replace(
    CRATES,
    written=replace(
        WORDS,
        teach=Teach(
            "Hay 5 botones rojos y 2 azules. Yo digo que el azul es el más común.",
            "¿De qué color hay 5?",
            "El rojo es el más común: hay 5, y solo 2 azules.",
            "rojo",
            ("los rojos",),
        ),
    ),
)
SLICES = replace(
    CRATES,
    written=replace(
        WORDS,
        teach=Teach(
            "Una torta tiene 5/7 y otra 3/7. Yo digo que 3/7 es más grande.",
            "¿Cuántas partes tiene cada una?",
            "5/7 es más grande: 5 partes son más que 3.",
            "5/7",
            ("cinco de siete",),
        ),
    ),
)


@pytest.mark.parametrize(
    ("question", "read", "turns"),
    [
        # Only the mistaken claim, or a yes to it.
        (REDS, "agrees", ["Sí.", "El azul.", "Sí, el azul es el más común.", "Es azul, no rojo."]),
        (REDS, "agrees", ["El azul es más común que el rojo."]),
        (SLICES, "agrees", ["3/7", "Sí, tres séptimos.", "3/7 es más grande que 5/7."]),
        # The right value, in any of its ways.
        (REDS, "corrects", ["Rojo.", "Es el rojo.", "Los rojos.", "El rojo es el más común."]),
        (REDS, "corrects", ["El rojo tiene más.", "El rojo es más común que el azul."]),
        (REDS, "corrects", ["No, es rojo, porque hay más.", "Es rojo, porque hay más."]),
        (SLICES, "corrects", ["Cinco séptimos.", "Cinco de siete.", "5/7 es más grande que 3/7."]),
        # Both: what they affirm, however the hearing cuts it.
        (REDS, "corrects", ["No es azul, es rojo.", "no es azul es rojo", "Rojo, no azul."]),
        (SLICES, "corrects", ["No es 3/7 sino 5/7.", "No, cinco séptimos."]),
        # Not plain, so the two turns decide it.
        (REDS, "", ["Hay 5 rojos y 2 azules.", "Sí, hay 5 rojos.", "Hay menos rojos que azules."]),
        (SLICES, "", ["5/7 es más chico que 3/7."]),
        (REDS, "denies", ["No.", "No es azul.", "No, hay 5 rojos y 2 azules."]),
        # Heard with no comma it may be either, and they are asked why.
        (REDS, "denies", ["no es rojo", "no es rojo porque hay más"]),
    ],
)
def test_a_right_value_that_the_mistake_gives_too_corrects_it_only_when_affirmed(
    question, read, turns
):
    review = follow(Review((question,)), "24", "15")[0]
    assert review.step == "teach"
    for said in turns:
        assert review.heard(said, "Ahora enséñame tú.", "es").read == read, said


# Regression: #950. Of two things called by a letter, the one alone was not read, and
# «la B pesa más» was taken as agreeing with the mistake when B was right.
def mistaken(right, wrong, called, first):
    given = f"La {called}{right} tiene 3 canicas y la {called}{wrong} tiene 2. " if first else ""
    teach = Teach(
        f"{given}Yo digo que la {called}{wrong} pesa más.",
        "¿Cuántas canicas tiene cada una?",
        f"La {called}{right} pesa más: tiene 3 canicas.",
        f"{called}{right}".capitalize(),
    )
    asked = replace(CRATES, written=replace(WORDS, teach=teach))
    return follow(Review((asked,)), "24", "15")[0]


@pytest.mark.parametrize("first", [False, True])
@pytest.mark.parametrize(("right", "wrong"), [("A", "B"), ("B", "A")])
@pytest.mark.parametrize(
    ("read", "said"),
    [
        *(
            ("corrects", said)
            for said in (
                *("La {0}.", "No, la {0}.", "Es la {0}.", "No, es la bolsa {0}.", "¿La {0}?"),
                *("La {0} pesa más.", "No es la {1}, es la {0}.", "La {0}, no la {1}."),
                *("Sí, la {0}.", "No, la {0}, porque tiene más canicas.", "va a la {0}"),
            )
        ),
        *(
            ("agrees", said)
            for said in ("La {1}.", "Sí, la {1}.", "La bolsa {1}.", "La {1} pesa más.", "Sí.")
        ),
        *(("denies", said) for said in ("No.", "No, la {1}.", "No es la {1}.")),
        ("", "a ver"),
    ],
)
def test_the_mistake_is_corrected_by_a_letter_as_by_a_word(right, wrong, first, read, said):
    letters = mistaken(right, wrong, "bolsa ", first)
    words = mistaken("roja", "azul", "", first)
    assert letters.step == words.step == "teach"

    for heard in (said.format(right, wrong), said.format(right, wrong).lower()):
        assert letters.heard(heard, "Ahora enséñame tú.", "es").read == read
    by_word = said.replace("bolsa ", "").format("roja", "azul")
    assert words.heard(by_word, "Ahora enséñame tú.", "es").read == read


PENCILS = replace(
    CRATES,
    written=replace(
        WORDS,
        teach=Teach(
            "Compré 2 lápices de 3 soles cada uno. Yo digo que pagué 5, porque 2 más 3 son 5.",
            "¿Cuánto cuesta cada lápiz, y cuántos compré?",
            "Pagué 6: 2 veces 3 soles.",
            "6",
            ("seis soles",),
        ),
    ),
)


# Regression: #910. The tutor thanked them for a correction they had not made: a
# yes after a reason, and a doubt with a question in it, were read as a no.
@pytest.mark.parametrize(
    ("read", "turns"),
    [
        ("agrees", ["2 más 3 son 5. sí está bien?", "2 más 3 son 5 sí está bien?"]),
        ("agrees", ["porque 2 más 3 da 5 entonces sí sale", "dos más tres son cinco, entonces sí"]),
        ("agrees", ["Porque sí.", "No, sí está bien.", "1 más 4 son 5, sí es correcto"]),
        ("agrees", ["Sí, ¿no?", "Está bien, no??", "Son 5, ¿no?"]),
        ("denies", ["Está mal, ¿no?", "¿No?"]),
        ("unknown", ["ah no sé... ¿sí?", "no sé, ¿3 soles es cada uno?", "no sé, ¿5?"]),
        ("unknown", ["no sé 3 soles es cada uno", "No lo sé, creo que sí."]),
        ("denies", ["no", "No está bien.", "no, está mal", "Entonces no.", "7, ¿sí?"]),
        ("corrects", ["no creo, es 6", "no sé, ¿6?", "No se suma, se multiplica."]),
        ("corrects", ["no sé, porque son 2 lápices de 3 soles cada uno"]),
        ("", ["dime si está bien", "sí está bien, pero son 2 lápices", "¿Cómo?"]),
    ],
)
def test_a_yes_to_the_mistake_and_a_doubt_are_no_correction(read, turns):
    review = follow(Review((PENCILS,)), "24", "15")[0]
    assert review.step == "teach"
    for said in turns:
        assert review.heard(said, "Ahora enséñame tú.", "es").read == read, said


# Regression: #910. The answer to the one more like it, worked out aloud.
@pytest.mark.parametrize(
    "said",
    [
        "2 metros son 200 y con los 35 son 235",
        "son doscientos treinta y cinco centímetros",
        "200 más 35, 235 cm",
        "Doscientos treinta y cinco.",
    ],
)
def test_the_one_like_it_is_read_against_its_own_answer(said):
    text = "Una cinta mide 2 metros y 35 centímetros. ¿Cuántos centímetros mide?"
    for right in ("235", "235 cm"):
        ribbon = replace(CRATES, written=replace(WORDS, alike=Alike(text, right, ALIKE.hint)))
        review = follow(Review((ribbon,)), "24", said)[0]
        assert review.step == "teach", right
    assert follow(Review((ribbon,)), "24", "Son 200 y 35.")[0].step == "alike"


@pytest.mark.parametrize(
    ("right", "said", "wrong"),
    [("agudo", "Es agudo.", "Es obtuso."), ("5/7", "Quedan cinco séptimos.", "Quedan 2/7.")],
)
def test_its_answer_may_be_a_word_or_a_fraction(right, said, wrong):
    alike = Alike("¿Cómo es este ángulo, y qué parte queda?", right, "Mira bien.")
    question = replace(CRATES, written=replace(WORDS, alike=alike))
    assert follow(Review((question,)), "24", said)[0].step == "teach"
    assert follow(Review((question,)), "24", wrong)[0].step == "alike"


def test_with_the_mistake_up_the_model_keeps_it_and_never_says_what_is_right():
    review = follow(Review((CRATES,)), "24", "15", "¿Qué dijiste?")[0]
    assert TEACH.says in review.line and TEACH.truth not in review.line
    assert "Never defend it" in review.line
    # Asked for the next one, they are told what is right on the way.
    review, heard = follow(Review((CRATES, CAKE)), "24", "15", "La siguiente, por favor.")
    assert heard[-1] == f"{TEACH.truth} {NEXT_ONE}"
    assert review.at == 1
    # The last question has no other to go to.
    assert follow(Review((CRATES,)), "24", "15", "15")[1][-1].endswith(CLEAR)


CHART = {
    "kind": "bar_chart",
    "title": "Libros leídos",
    "bars": [
        {"label": "Ana", "value": 7},
        {"label": "Luis", "value": 4},
        {"label": "Eva", "value": 9},
    ],
}
CLOCK = {"kind": "clock", "hour": 3, "minute": 0}


# Regression: #910. The model did not know what was in a drawing that code had put
# up: to a student who read the wrong bar it said that there was no board.
@pytest.mark.parametrize(
    ("text", "right", "drawing", "said"),
    [
        ("¿Cuántos libros leyó Eva?", "9", CHART, "¿Dice Ana 4?"),
        ("¿Qué hora es?", "las tres", CLOCK, "¿La aguja chica está en el 12?"),
    ],
)
async def test_the_model_knows_what_is_in_a_drawing_that_code_put_up(text, right, drawing, said):
    alike = Alike(text, right, "Mira otra vez el dibujo.", show=drawing)
    asked = replace(CRATES, written=replace(WORDS, alike=alike))
    page = Page()
    tutor, _, _ = reviewing(asked, CAKE, board_exchange=page.exchange)
    await hears(tutor, "24")
    assert page.drawn == [drawing]

    await spoken(tutor, Session(), said)

    told = await reads(tutor)
    assert json.dumps(drawing, ensure_ascii=False) in told and f'"{text}"' in told
    assert f'Its right answer is "{right}": never say it before they do' in told


def test_so_it_does_with_the_mistake_and_with_what_is_right():
    review = follow(Review((CRATES, CAKE)), "24")[0]
    for drawing, *turns in (
        (ALIKE.show,),
        (TEACH.show, "15"),
        (TEACH.show_truth, "15", "¿Los gatos duermen de día?"),
    ):
        review = follow(review, *turns)[0]
        told = json.dumps(drawing, ensure_ascii=False)
        assert review.beside(drawing) == f" The board has this drawing, put up with it: {told}."
        # What went up since is told in its place, and nothing when there is none.
        other = review.beside(CLOCK)
        assert json.dumps(CLOCK) in other and told not in other and "with it" not in other
        assert review.beside(None) == ""
        # Only greeted, the tutor asks the same again: nothing of it is new.
        greeted = review.heard("hola", "Mira el dibujo.", "es")
        assert greeted.news == "greeting" and greeted.beside(drawing) == ""
        assert greeted.again().beside(drawing)
    # The platform's notes have those of the sheet.
    assert follow(Review((CRATES, CAKE)), "a ver")[0].beside(CRATES.show) == ""


# A smaller step that the tutor asks has other numbers than the drawing of its step.
def test_only_the_drawing_of_the_step_at_hand_is_its_own():
    review = Review((CRATES, CAKE))
    assert review.its_own(CRATES.show) and not review.its_own(ALIKE.show)
    review = follow(review, "24")[0]
    assert review.its_own(ALIKE.show) and not review.its_own(CRATES.show)
    assert not review.its_own(None)
    # With nothing written, the tutor gives the one more like it, on a board of its own.
    assert not Review((BOXES,)).its_own(BOXES.show)


# Regression: #944. Told that it was right by the tutor, or by the line before asking
# whether to stop, they were told so again before the one more like it.
@pytest.mark.parametrize(
    "told", [SETTLED["es"], f"{SOLVED['es']} ¿Seguimos?", "¡Eso es, son 24! Hay 4 cajas de 6."]
)
def test_a_right_answer_is_told_right_once(told):
    solved = Review((CRATES, CAKE), reached=True)
    after, words = solved.heard("Sí.", told, "es").follows(hurry=False)
    assert words == f"{ANOTHER[0]} {ALIKE.text}"
    # Each answer has its own: the next one is told right.
    assert follow(after, "15")[1] == [SECOND]

    solved = replace(after, reached=True, coded=False)
    told = told.replace("24", "15")
    assert solved.heard("Sí.", told, "es").follows(hurry=False)[1] == (
        f"{TEACH_ME[1]} {TEACH.says}"
    )
    # Near the end the model goes on to the next question, and does not say it either.
    late, words = solved.heard("Sí.", told, "es").follows(hurry=True)
    assert (late.at, late.right, words) == (1, False, "")


@pytest.mark.parametrize("told", ["Porque hay 4 cajas de 6.", "¿Seguimos?", "Casi, mira otra vez."])
def test_one_that_was_not_told_right_yet_is_told_so(told):
    solved = Review((CRATES, CAKE), reached=True)
    assert solved.heard("Sí.", told, "es").follows(hurry=False)[1] == FIRST


# Regression: #910. The next question was worded by the model: late, in other
# words, and once left for another day.
@pytest.mark.parametrize(
    "said",
    [
        "Sí.",
        "dale",
        "ok, y la 5 qué es?",
        "cuál es la 5?",
        "¿Y la cinco?",
        "¿Cuál era?",
        "no me acuerdo de esa",
        "No me acuerdo.",
        "no sé cuál es la 5",
        "La siguiente, por favor.",
    ],
)
def test_the_next_question_is_asked_by_code(said):
    review = follow(Review((CRATES, CAKE)), "24", "15", "15")[0]
    after, words = review.heard(said, TRUTH, "es").follows(hurry=False)
    assert words == NEXT_ONE
    assert (after.at, after.step, after.news) == (1, "question", "")
    # Cut before a word of it was heard, it is still to be asked.
    assert after.heard("Sí.", "", "es").follows(hurry=False)[1] == NEXT_ONE
    assert after.heard("2/4", words, "es").news == "reached"


@pytest.mark.parametrize(
    "said",
    [
        "¿Los gatos duermen de día?",
        "Sí, ¿los gatos duermen de día?",
        "No.",
        "No sé.",
        "No, la 5 no.",
        "no quiero la 5",
        "¿Puedo tomar agua antes de la 5?",
        "¿De dónde sale el 5?",
        "¿Y la 3?",
        "Me falta la 9.",
    ],
)
def test_any_other_question_of_theirs_is_the_models_and_the_next_one_waits(said):
    review = follow(Review((CRATES, CAKE)), "24", "15", "15")[0]
    now, words = review.heard(said, TRUTH, "es").follows(hurry=False)
    assert words == "" and now.step == "truth"
    assert "ask whether to go to question 5" in now.line
    # And once they have been answered.
    then = "Sí, duermen de día. ¿Vamos con la pregunta 5?"
    assert now.heard("Sí.", then, "es").follows(hurry=False)[1] == NEXT_ONE


@pytest.mark.parametrize(
    ("question", "words"),
    [
        # Its words are read when the board does not have them.
        (replace(CAKE, show=CLOCK), f"{LOOK.format(5)} {CAKE.text} {THOUGHT}"),
        (replace(CAKE, show=None), f"{NOW.format(5)} {CAKE.text} {THOUGHT}"),
        # Nobody thought of an answer they did not give.
        (replace(CAKE, answered=False), f"{LOOK.format(5)} {START}"),
    ],
)
def test_the_next_question_is_asked_as_the_first_one_is(question, words):
    assert follow(Review((CRATES, question)), "24", "15", "15", "Sí.")[1][-1] == words


def test_words_that_were_never_said_are_said_at_the_next_turn():
    review = Review((CRATES, CAKE)).heard("24", PUT, "es").follows(hurry=False)[0]
    # They spoke before the first of them, so the tutor said nothing since.
    assert review.heard("Son 24.", "", "es").follows(hurry=False)[1] == FIRST
    assert review.heard("15", ALIKE.text, "es").follows(hurry=False)[1] == SECOND


@pytest.mark.parametrize("reply", ["¡Eso es, son 24!", "¡Muy bien!"])
def test_an_answer_only_the_tutor_judged_right_goes_on_too(reply):
    review = Review((CRATES, CAKE)).heard("creo que es 24, ay, no sé qué más", PUT, "es")
    assert not review.reached
    assert review.confirmed_by(reply, "es").follows(hurry=False)[1] == FIRST
    for other in ("Muy bien, ¿y por qué 24?", "Vas bien, pero cuenta otra vez."):
        assert review.confirmed_by(other, "es") is review


def test_no_line_has_the_answer_of_a_question_of_the_sheet():
    review = Review((replace(MISSING, written=WORDS), CAKE))
    for said in ("hola", "no sé", "9 más 3 son 12"):
        now = review.heard(said, PUT, "es")
        assert "18" not in now.line and "18" not in now.go_on and "18" not in now.keep_it


# --- in the tutor ------------------------------------------------------------------


@pytest.fixture(autouse=True)
def no_wait(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)


async def hears(tutor, said, *replies):
    """What the student hears after ``said``, with no more asked of the model
    than these ``replies``."""
    await spoken(tutor, Session(), said)
    model = Model(*replies)
    heard = await replying(tutor, model, said)
    assert model.steps == [] and len(model.asked) == len(replies)
    return heard


# Regression: #910. The one more like it was only spoken, over the drawing of the
# question before and its options, and a right answer to it was not taken.
async def test_a_question_is_gone_over_with_what_is_written_and_the_board_follows():
    page = Page()
    tutor, sent, marked = reviewing(CRATES, CAKE, board_exchange=page.exchange)

    assert await hears(tutor, "10") == ADDED
    assert page.drawn == [] and marked == []
    assert await hears(tutor, "Ah, 24.") == FIRST
    assert page.drawn == [ALIKE.show] and len(marked) == 1
    assert await hears(tutor, "5 por 3, 15 lápices") == SECOND
    assert page.drawn == [ALIKE.show, TEACH.show] and len(marked) == 2
    # Neither right nor wrong: it is the tutor's mistake.
    assert await hears(tutor, "Sí, está bien.") == f"{DOUBT} {TEACH.asks}"
    assert await hears(tutor, "No, son 15.") == f"{THANKS[0]} {TRUTH}"
    assert page.drawn == [ALIKE.show, TEACH.show, TEACH.show_truth] and len(marked) == 2

    assert await hears(tutor, "Sí, ¿cuál es la 5?") == NEXT_ONE
    assert page.drawn[3:] == [CAKE.show] and page.cleared == 0 and sent == []


# The exam's mistake is wrong on purpose: no check of a sum corrects it, nor is
# what they answer to it an answer to an exercise left open.
async def test_nothing_is_checked_while_they_correct_the_mistake():
    checker = ScriptedChecker(judged="Not right yet.")
    tutor, _, marked = reviewing(CRATES, CAKE, checker=checker)
    await hears(tutor, "24")
    await hears(tutor, "15")
    checker.exercise, checker.calls = OpenExercise(7, "5 + 3"), []

    turn_ctx, _ = await spoken(tutor, Session(), "Sí, 5 más 3 son 8.")

    assert calls_in(turn_ctx) == [] and checker.calls == [] and len(marked) == 2
    assert await replying(tutor, Model(), "Sí.") == f"{DOUBT} {TEACH.asks}"


async def test_the_gates_read_the_turn_before_anything_written_is_said():
    gates = ScriptedGates(HAZARD, *[ALLOW] * 20)
    page = Page()
    tutor, _, marked = reviewing(CRATES, CAKE, gates=gates, board_exchange=page.exchange)

    assert (await spoken(tutor, Session(), "24"))[0] is None

    assert tutor._turn.exam_reply == "" and page.drawn == [] and marked == []
    await spoken(tutor, Session(), "a ver")
    assert "exam question 3" in await reads(tutor)


# Regression: #910. A hint the model made up had the number that was missing.
async def test_a_reply_with_the_answer_gives_way_to_the_hint_and_then_is_asked_again():
    tutor, _, _ = reviewing(CRATES, CAKE)
    gives, fine = "Son 24, ¿ves?", "¿Qué trae cada caja?"

    assert await hears(tutor, "a ver", gives) == GENERAL
    assert await hears(tutor, "a ver", gives, fine) == fine
    # Who was not wrong is not stuck: it is the question again.
    assert await hears(tutor, "a ver", gives, gives) == AGAIN[0].format(CRATES.text)
    # Once they have said it, the tutor may.
    await hears(tutor, "Que 24 no creo.", "¿Por qué no 24?")


async def test_nor_is_the_answer_of_the_one_like_it_said_for_them():
    tutor, _, _ = reviewing(CRATES, CAKE)
    gives, fine = "Casi: son 15 lápices.", "¿Y cuántos hay en 3 cajas?"
    assert await hears(tutor, "24") == FIRST
    assert await hears(tutor, "20") == ALIKE.hint
    # Wrong again, and its hint is spent: the reply is asked again, once.
    assert await hears(tutor, "18", gives, fine) == fine
    assert await hears(tutor, "20", gives, gives) == IN_PARTS
    # It is still theirs to solve.
    assert await hears(tutor, "Ah, 15.") == SECOND


async def test_a_right_answer_that_only_the_model_saw_goes_to_the_one_like_it():
    page = Page()
    tutor, _, _ = reviewing(CRATES, CAKE, board_exchange=page.exchange)

    assert await hears(tutor, "dos docenas", "¡Eso es, son 24!") == FIRST
    assert page.drawn == [ALIKE.show]

    # Though the model has just drawn something of its own.
    page = Page()
    tutor, _, _ = reviewing(CRATES, CAKE, board_exchange=page.exchange)
    await spoken(tutor, Session(), "dos docenas")
    dozens = shows("12 + 12")
    assert await tool(tutor, "show")(dozens) == SHOWN
    assert await replying(tutor, Model("¡Eso es, son 24!"), "dos docenas") == FIRST
    assert page.drawn == [dozens, ALIKE.show]


async def after_a_line(tutor, key):
    """The tutor's last line is this fixed one."""
    context = tutor.chat_ctx.copy()
    context.add_message(role="assistant", content=REPLIES[key]["es"])
    await tutor.update_chat_ctx(context)


# Regression: #969. The tutor said that it had another one, and made it up.
async def test_those_they_missed_are_told_by_code_when_none_is_left():
    rest = Rest(frozenset({1}), before=frozenset({9}), later=frozenset())
    tutor, drawn, _ = reviewing(CAKE, rest=rest)
    await spoken(tutor, Session(), "2/4")

    said = "Ya vimos todas las que fallaste: la 5 y la 9. ¿Qué quieres practicar ahora?"
    assert await hears(tutor, "¿y ahora vemos las otras que fallé en el examen?") == said
    assert await hears(tutor, "muéstrame la otra que hice mal") == said
    assert drawn == []


# Regression: #950. The right answer, worked out aloud, was praised and the next question
# put, with no one more like it and no mistake to correct.
@pytest.mark.parametrize("key", [None, "clarify", "practice_check_in"])
async def test_an_answer_worked_out_aloud_goes_on_with_what_is_written(key):
    page = Page()
    tutor, _, marked = reviewing(replace(GAP, written=WORDS), CAKE, board_exchange=page.exchange)
    if key:
        await after_a_line(tutor, key)

    assert await hears(tutor, TRIED) == FIRST
    assert page.drawn == [ALIKE.show] and len(marked) == 1
    assert await hears(tutor, "15") == SECOND


# Regression: #954. The third question of a review was never reached.
@pytest.mark.parametrize("key", [None, "clarify"])
async def test_an_answer_with_a_letter_goes_on_with_what_is_written(key):
    page = Page()
    tutor, _, marked = reviewing(SACKS, CAKE, board_exchange=page.exchange)
    if key:
        await after_a_line(tutor, key)

    first = f"{RIGHT[0]} {ANOTHER[0]} {CASES.alike.text}"
    assert await hears(tutor, "la B, 4n + 2") == first
    assert page.drawn == [CASES.alike.show] and len(marked) == 1
    # Chosen by its place, it is the tutor that takes it.
    second = f"{RIGHT[1]} {TEACH_ME[1]} {CASES.teach.says}"
    assert await hears(tutor, "la segunda", "¡Sí, 5n + 3! ¿Cómo la pensaste?") == second


# Regression: #954 and #957 together. The right answer, which here only the tutor takes, was
# left out of its reply as the 6 told before it, and the question stayed open.
async def test_the_number_with_its_sign_is_taken_after_the_one_without_it():
    tutor, _, marked = reviewing(COLD, CAKE, board_exchange=Page().exchange)
    wrong, sign = "4 menos 10 me sale 6", "¿6 o menos 6?"
    assert await hears(tutor, wrong) == sign and marked == []

    await spoken(tutor, Session(), "sí, con menos")
    turns = conversation(("user", wrong), ("assistant", sign), ("user", "sí, con menos"))
    assert [slip.said for slip in tutor._slips_at_hand(tutor._turn, turns)] == ["6"]
    model = Model("¡Exacto, menos 6!")

    assert voiced(await step(tutor, model, turns)) == FIRST
    assert len(model.asked) == 1


@pytest.mark.parametrize(
    "jump",
    [
        "¡Muy bien! Ahora la pregunta 5. ¿Cómo la pensaste?",
        f"¡Eso es! {CAKE.text}",
        "¡Muy bien! ¿Vamos con la pregunta 5?",
    ],
)
async def test_a_jump_from_an_answer_that_code_did_not_read_gives_way_to_it_too(jump):
    page = Page()
    tutor, _, _ = reviewing(CRATES, CAKE, board_exchange=page.exchange)

    assert await hears(tutor, "con 20 no llega, con 24 sí", jump) == FIRST
    assert page.drawn == [ALIKE.show]
    assert await hears(tutor, "15") == SECOND


def test_a_jump_that_does_not_say_they_are_right_is_none():
    for said, jump in (
        ("con 20 no llega, con 24 sí", "Casi. Ahora la pregunta 5. ¿Cómo la pensaste?"),
        ("con 20 no llega, con 24 sí", "Ahora la pregunta 5. ¿Cómo la pensaste?"),
        ("con 20 no llega", "¡Muy bien! Ahora la pregunta 5. ¿Cómo la pensaste?"),
    ):
        review = Review((CRATES, CAKE)).heard(said, PUT, "es")
        assert review.confirmed_by(jump, "es") is review


# Regression: #950. After the clue offered to who is quiet for a while, no answer was read.
@pytest.mark.parametrize(
    ("said", "words"), [("24", FIRST), ("10", ADDED), ("Una pista.", GENERAL), ("No sé.", GENERAL)]
)
async def test_after_the_clue_they_are_offered_they_answer_the_question(said, words):
    tutor, _, _ = reviewing(CRATES, CAKE)
    await after_a_line(tutor, "practice_check_in")
    assert await hears(tutor, said) == words


async def test_near_the_end_no_mistake_is_begun():
    tutor, _, _ = reviewing(CRATES, CAKE)
    await hears(tutor, "24")
    context = tutor.chat_ctx.copy()
    context.add_message(role="assistant", content=next(iter(tutor._end_near)))
    context.add_message(role="assistant", content=ALIKE.text)
    await tutor.update_chat_ctx(context)

    await spoken(tutor, Session(), "15")

    assert tutor._turn.exam_reply == ""
    assert "They have just solved the one more like it" in await reads(tutor)


# Nobody leaves with the mistake as the last word.
@pytest.mark.parametrize(
    "said", ["Chau, Aule.", "Eso no sé, ya quiero terminar la clase.", "Uf, ¿ya puedo irme?"]
)
async def test_who_leaves_with_the_mistake_up_hears_what_is_right_first(said):
    tutor, _, _ = reviewing(CRATES, CAKE)
    session = Session()
    tutor.on_goodbye = lambda: session.said.append(("the farewell",))
    await hears(tutor, "24")
    await hears(tutor, "15")

    # A goodbye closes it at once, and the model is asked about the rest.
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        turn_ctx, _ = await spoken(tutor, session, said)
        if turn_ctx is None:
            await asyncio.gather(*list(tutor._watches))
    if turn_ctx is not None:
        assert tutor._turn.exam_reply == "" and session.said == []
        closing = ToolResult(SESSION_CLOSING, reply_required=False)
        assert await end_session(tutor, session) == closing

    assert [line for line, *_ in session.said] == [TEACH.truth, "the farewell"]


async def test_who_leaves_with_the_one_like_it_solved_is_told_so():
    tutor, _, _ = reviewing(CRATES, CAKE, checker=ScriptedChecker())
    session = Session()
    tutor.on_goodbye = lambda: session.said.append(("the farewell",))
    await hears(tutor, "24")

    await spoken(tutor, session, "5 por 3 son 15. Ya quiero terminar la clase.")
    await end_session(tutor, session)

    assert [line for line, *_ in session.said] == [SOLVED["es"], "the farewell"]


async def test_the_model_does_not_end_the_session_while_the_mistake_stands():
    tutor, _, _ = reviewing(CRATES)
    tutor.on_goodbye = lambda: None
    await hears(tutor, "24")
    await hears(tutor, "15")
    await spoken(tutor, Session(), "¿Cómo?")
    session = Session()

    assert "ask them whether what you said is right" in await end_session(tutor, session)
    assert isinstance(await end_session(tutor, session), ToolResult)

    # What is right, and something to answer after it.
    assert [line for line, *_ in session.said] == [f"{TEACH.truth} {CLEAR}"]
    assert REPLIES["stop_for_today"]["es"] not in session.said
    await spoken(tutor, Session(), "¿Y ahora?")
    assert "Exam question 3 is over." in await reads(tutor)


# Regression: #910. A no to whether to stop is none to the one more like it.
def test_a_no_to_a_fixed_line_leaves_the_one_like_it_to_come():
    solved = Review((CRATES, CAKE), reached=True)

    assert solved.heard("No.", "", "es").at == 1
    now = solved.heard("No.", "", "es", to_a_line=True)
    assert now.at == 0 and now.reached


async def test_a_question_with_nothing_written_goes_as_before():
    page = Page()
    tutor, _, _ = reviewing(BOXES, CAKE, board_exchange=page.exchange)
    await spoken(tutor, Session(), "10")
    assert AT_HAND.format(3) in await reads(tutor)
    one_more = "¡Eso es! Ahora, 5 cajas con 7 lápices. ¿Cuántos hay?"
    assert await hears(tutor, "24", one_more) == one_more
    assert page.drawn == []
