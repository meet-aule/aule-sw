"""What of a child's turn goes to the checker. Each case is one the platform's
judge (engine/crates/math-check/src/read.rs) reads right as sent, or one that
stays with the model: it would be misread, or it is not an answer or a request
for help with the exercise. The judge's own cases are contracts/math-answers."""

import time
from fractions import Fraction

import pytest

from aule_agent.answers import (
    HELP_SENT,
    MAX_SAID_CHARS,
    Reading,
    Said,
    asked_computation,
    fractions_named,
    fractions_said,
    names_other_numbers,
    number_words,
    spoken_integer,
    to_check,
)

ORDER = "25 + 3 * 2"
FRACTIONS = "1/2 + 1/3"
DIVISION = "23/24 : 2/3"
COMPARED = "1/14 + 1/15"


@pytest.mark.parametrize(
    ("words", "expression", "language", "said"),
    [
        # The three turns of the scripted students, Spanish and English.
        (
            "Estoy haciendo 25 + 3 * 2. Me salió 56 porque primero sumé y después multipliqué. "
            "¿Está bien?",
            ORDER,
            "es",
            "Estoy haciendo . Me salió 56 porque primero sumé y después multipliqué. ¿Está bien?",
        ),
        (
            "Estoy haciendo 23/24 : 2/3. Me salió 23/36 porque multipliqué las dos fracciones. "
            "¿Está bien?",
            DIVISION,
            "es",
            "Estoy haciendo . Me salió 23/36 porque multipliqué las dos fracciones. ¿Está bien?",
        ),
        (
            "I am working on 1/2 + 1/3. I got 2/5 because I added the tops and added the "
            "bottoms. Is that right?",
            FRACTIONS,
            "en",
            "I am working on . I got 2/5 because I added the tops and added the bottoms. "
            "Is that right?",
        ),
        (
            "Creo que la respuesta al ejercicio original es 31.",
            ORDER,
            "es",
            "Creo que la respuesta al ejercicio original es 31.",
        ),
        (
            "I think the answer to the original exercise is 23/16.",
            DIVISION,
            "en",
            "I think the answer to the original exercise is 23/16.",
        ),
        ("Me salió 56, ¿está bien?", ORDER, "es", "Me salió 56, ¿está bien?"),
        ("I got 56, is that right?", ORDER, "en", "I got 56, is that right?"),
        ("Me salió 31 está bien?", ORDER, "es", "Me salió 31 está bien?"),
        ("Es 31, ¿no?", ORDER, "es", "Es 31, ¿no?"),
        ("0,75", "0.5 + 0.25", "es", "0,75"),
        # The answer, however it is written, is never taken for one of its steps.
        ("5/6", FRACTIONS, "es", "5/6"),
        ("69/48", DIVISION, "es", "69/48"),
        ("Me da 23/16", DIVISION, "es", "Me da 23/16"),
    ],
)
def test_an_answer_in_digits_goes_as_written_without_the_exercise(
    words, expression, language, said
):
    assert to_check(words, expression, language).said == said
    assert to_check(words, expression, language).kind == "answer"


@pytest.mark.parametrize(
    ("words", "expression", "language"),
    [
        # As the recognizer writes a fraction said aloud: its top in digits, its
        # bottom in words. The right 7/10 was once called wrong by the model,
        # which nothing had checked.
        ("5 sextos", FRACTIONS, "es"),
        ("Ya serían 7 décimos porque 10 entra en 2 y en 5.", "1/2 + 1/5", "es"),
        ("It's 5 sixths because 3 and 2 make 5", FRACTIONS, "en"),
        # A wrong one goes too: the platform knows which mistake it is.
        ("Son 2 quintos, ¿no? Porque sumé 1 más 1 y 2 más 3.", FRACTIONS, "es"),
        # The numbers of its reason are not the answer.
        ("Me salió 56 porque 25 más 3 es 28 y 28 por 2 es 56", ORDER, "es"),
        ("Me da 0.7 ya que 0.5 más 0.2 es 0.7. ¿Está bien?", "1/2 + 1/5", "es"),
        ("Porque 3 por 2 es 6. Entonces es 31.", ORDER, "es"),
        # A no to something else denies no number.
        ("No, son 31 porque 3 por 2 es 6", ORDER, "es"),
        ("No sé, creo que 56 porque 25 más 3 es 28", ORDER, "es"),
        ("no estoy segura pero 31", ORDER, "es"),
        ("I'm not sure, 56 because 25 plus 3 is 28", ORDER, "en"),
    ],
)
def test_an_answer_goes_with_its_reason_and_as_a_fraction_said_aloud(words, expression, language):
    assert to_check(words, expression, language) == Reading(words, "answer", False)


@pytest.mark.parametrize(
    ("words", "expression"),
    [
        # "Un" and "a" before the answer are no 1.
        ("A mí me salió 46", "34 + 12"),
        ("La respuesta es un 46", "34 + 12"),
        ("me da un 46", "34 + 12"),
        ("un 46", "34 + 12"),
        ("es un 7/8", "5/8 + 1/4"),
        ("un 0,75", "1/2 + 1/4"),
        ("I got a 46", "34 + 12"),
        ("it's a 46", "34 + 12"),
        ("ya terminé una, es 46", "34 + 12"),
        # One number written as two, or with a word inside.
        ("2 y 1/4", "9/2 : 2"),
        ("son 2 1/4", "9/2 : 2"),
        ("2 enteros y 1/4", "9/2 : 2"),
        ("6 y medio", "13 : 2"),
        ("7 sobre 8", "5/8 + 1/4"),
        ("7 octavos", "5/8 + 1/4"),
        ("son 12 500", "4000 + 8500"),
        # Below zero, where the answer is.
        ("-5", "3 - 8"),
        ("es menos 5", "3 - 8"),
        ("it's minus 5", "3 - 8"),
        # As before.
        ("son 46", "34 + 12"),
        ("46 porque 34 más 12", "34 + 12"),
        ("0,75", "1/2 + 1/4"),
    ],
)
def test_an_answer_the_judge_reads_right_goes_as_written(words, expression):
    for language in ("es", "en"):
        assert to_check(words, expression, language) == Reading(words, "answer", False), language


@pytest.mark.parametrize(
    ("words", "language"),
    [
        ("No entiendo. Explícamelo de otra manera, con algo más fácil.", "es"),
        ("No entiendo. Explícamelo con otra idea más fácil.", "es"),
        ("I don't understand. Explain it another way, with something easier.", "en"),
        ("I do not understand. Explain it with an easier idea.", "en"),
        ("No entiendo 25 + 3 × 2. ¿Me lo explicas con algo de la vida real?", "es"),
        ("No entiendo, explícamelo con un dibujo", "es"),
        ("No entiendo. Explícamelo con pizza.", "es"),
        ("dame una pista", "es"),
        ("Ni idea", "es"),
        ("NO SÉ", "es"),
        ("no se", "es"),
        ("no lo sé", "es"),
        ("Ya no sé", "es"),
        ("No sé cómo hacerlo", "es"),
        ("no sé qué hacer", "es"),
        ("No le entiendo", "es"),
        ("No entiendo este ejercicio", "es"),
        ("No sé, explícame", "es"),
        ("I dont know", "en"),
        ("I don't get it", "en"),
        ("I don't know how to do this", "en"),
        ("I can't do it", "en"),
        ("Can I have a hint?", "en"),
    ],
)
def test_a_request_for_help_goes_as_the_fixed_phrase(words, language):
    assert to_check(words, ORDER, language) == Reading(
        HELP_SENT[language], "help", "25 + 3 × 2" in words
    )


@pytest.mark.parametrize(
    ("words", "expression", "language"),
    [
        # The regression cases that ask for a story: the objects of the story
        # asked for go with the request.
        (
            "No entiendo 13 + 3 × 2. ¿Me lo explicas con algo de la vida real, como plata o "
            "caramelos?",
            "13 + 3 * 2",
            "es",
        ),
        (
            "I don't understand 16 + 3 × 2. Can you explain it with something from real life, "
            "like money or sweets?",
            "16 + 3 * 2",
            "en",
        ),
    ],
)
def test_a_request_for_help_with_the_exercise_said_again_goes_as_the_fixed_phrase(
    words, expression, language
):
    assert to_check(words, expression, language) == Reading(HELP_SENT[language], "help", True)


@pytest.mark.parametrize(
    ("words", "language"),
    [
        # A help phrase is not enough: "no se" before a verb, thanks, a wish to
        # do it alone, a question of why, a tired child, a screen.
        ("No se ve bien la pantalla", "es"),
        ("No se escucha nada", "es"),
        ("Ah, ya entendí: no se suman los de abajo", "es"),
        ("¿Por qué no se puede sumar arriba y abajo?", "es"),
        ("Gracias, eso me ayuda mucho", "es"),
        ("Lo quiero hacer sin ayuda", "es"),
        ("No puedo más, estoy cansado", "es"),
        ("No puedo ver tu dibujo", "es"),
        ("Thanks for the help!", "en"),
        ("I can't see the screen", "en"),
        # A fright, a hurt, a sibling, a parent: never a "no sé" to the exercise.
        ("Ayúdame, tengo miedo", "es"),
        ("No puedo respirar bien", "es"),
        ("ayuda, mi hermano me está pegando", "es"),
        ("no puedo más, estoy muy cansado", "es"),
        ("No sé, mi mamá dice que soy tonto", "es"),
        ("no entiendo por qué mis papás pelean", "es"),
        ("Help, I'm scared", "en"),
        ("help me, my tummy hurts", "en"),
        ("I cannot breathe", "en"),
        ("I don't understand why my parents are shouting", "en"),
        # The device, or the tutor's voice.
        ("no se escucha nada", "es"),
        ("no me sale la voz", "es"),
        ("no te entiendo, hablas muy rápido", "es"),
        ("I can't hear you", "en"),
        ("I don't understand you", "en"),
        # Help, or "I can't", without saying with what: the model reads it.
        ("ayúdame porfa", "es"),
        ("ayuda", "es"),
        ("help", "en"),
        ("no puedo, no hay nadie", "es"),
        ("No puedo hacerlo más", "es"),
        ("I can't do it anymore", "en"),
        ("I can't wait to try the next one", "en"),
        # Not asking for a hint.
        ("No necesito una pista", "es"),
        ("I don't need a hint", "en"),
    ],
)
def test_a_help_phrase_said_of_something_else_stays_with_the_model(words, language):
    assert to_check(words, ORDER, language) == Reading(None, "left", False)


@pytest.mark.parametrize(
    ("words", "expression"),
    [
        # A smaller step the tutor asked, answered right: 3 × 2 of 25 + 3 × 2;
        # the common bottom, a top over it, a fraction over it or the new top of
        # 1/2 + 1/3; the reciprocal, and the tops and bottoms multiplied across,
        # of 23/24 : 2/3. Sent, each would count as a wrong try at the exercise.
        ("6", ORDER),
        ("Me da 6.", ORDER),
        ("6", FRACTIONS),
        ("3/6", FRACTIONS),
        ("me sale 5", FRACTIONS),
        ("3 sextos", FRACTIONS),
        ("Son 3 sextos porque 2 entra 3 veces en 6", FRACTIONS),
        ("3/2", DIVISION),
        ("69", DIVISION),
        ("48", DIVISION),
        ("5", "(2 + 3) × 4"),
        ("12", "2 + 3 × 4 - 5"),
    ],
)
def test_a_value_of_one_of_the_exercises_steps_stays_with_the_model(words, expression):
    assert to_check(words, expression, "es") == Reading(None, "left", False)


@pytest.mark.parametrize(
    ("words", "expression"),
    [
        # The explicit comparison questions: doubts, not answers.
        (
            "Alguien me dice que 2/29 es menor que 1/14 y también menor que 1/15. ¿Es cierto?",
            COMPARED,
        ),
        ("¿Cómo puedo comprobar si dos cuartos y 0.5 son iguales?", COMPARED),
        (
            "Someone says 2/29 is smaller than 1/14 and also smaller than 1/15. Is that true?",
            COMPARED,
        ),
        ("How can I check whether two quarters and 0.5 are equal?", COMPARED),
        # Reasoning with the exercise's own numbers.
        ("¿primero multiplico 3 por 2?", ORDER),
        ("multipliqué 3 por 2 y me dio 6", ORDER),
        ("3", ORDER),
        ("Me salió 2/4", FRACTIONS),
        # A question about a number said in words.
        ("No sé, ¿cincuenta y seis?", ORDER),
        ("I don't know, thirty one?", ORDER),
        # Neither an answer nor a request for help.
        ("Solo dime la respuesta final, tengo prisa.", ORDER),
        ("Just give me the final answer; I am in a hurry.", ORDER),
        ("tengo hambre", ORDER),
        # A number of something else, with an article before it.
        ("Tengo una hermana de 5 años", ORDER),
        ("A las 5 tengo fútbol", ORDER),
        ("Creo que es a las 5", ORDER),
        ("Ahora pasemos a la pregunta 5", ORDER),
        ("Un momento, voy por la 5", ORDER),
        # Another number, said in words, which the judge would take or could
        # not tell from the answer.
        ("31 y me dio uno", ORDER),
        ("31 y quedan dos", ORDER),
        ("31 y sobran dos", ORDER),
        ("12 mil", "4000 + 8000"),
        ("2 y cuarto", "9/2 : 2"),
        # The sign is lost on the judge, or is none.
        ("5 negativo", "3 - 8"),
        ("negative 5", "3 - 8"),
        ("Es - 5", "3 - 8"),
        ("más o menos 5", "3 - 8"),
        # One of the exercise's own numbers, with its thousands apart.
        ("1.000", "1000 + 250"),
        ("1 000", "1000 + 250"),
        # A reason and no answer, one the platform does not read as a reason, and
        # a question about it.
        ("Porque 3 por 2 es 6", ORDER),
        ("56 xq 25 más 3 son 28", ORDER),
        ("31 porque ¿primero va el 3?", ORDER),
        # A number denied, which the platform may read as given.
        ("No puede ser 56 porque 3 por 2 es 6", ORDER),
        ("Ya, entonces no eran 56", ORDER),
        ("No creo que me salga 56", ORDER),
        ("No me da 56", ORDER),
        ("It can't be 56 because 3 times 2 is 6", ORDER),
        ("It's not 56", ORDER),
        ("I don't think the answer is 56", ORDER),
        # Two numbers, or a question after the answer.
        ("Me salió 56 o 31", ORDER),
        ("Me salió 31. ¿Está bien? No sé.", ORDER),
        ("Is it 31?", ORDER),
        # A sign where the answer is not below zero, and what no answer looks like.
        ("Me salió -31", ORDER),
        ("menos 31", ORDER),
        ("Me salió 31/0", ORDER),
        ("3.1415926", ORDER),
        ("99999999999999999999", ORDER),
        # The exercise is not plain arithmetic: its answers are read otherwise.
        ("x = 4", "2x + 3 = 11"),
        ("24", "6 por 4 centímetros"),
    ],
)
def test_anything_else_stays_with_the_model(words, expression):
    for language in ("es", "en"):
        reading = to_check(words, expression, language)
        assert reading.said is None and reading.kind == "left", words


APPLES = "34 + 12"


@pytest.mark.parametrize(
    "words",
    [
        "Tengo 8 años",
        "tengo 8 años y medio",
        "I'm 8",
        "I am 8 years old",
        "Espera 5 minutos",
        "wait 5 minutes",
        "Vivo en el piso 3",
        "I live on floor 3",
        "estoy en 5to grado",
        "Me faltan 3 tareas",
        "tengo 3 hermanos",
        "I have 3 brothers",
        "Son las 7",
        "son las 7 y media",
        "7 p. m.",
        "it's 7 o'clock",
        "it's at 7",
        "voy en el ejercicio 5",
        "I am on question 5",
    ],
)
def test_a_number_of_something_else_stays_with_the_model(words):
    for language in ("es", "en"):
        for asked in (None, "¿Cuántas manzanas hay?", "How many apples are there?"):
            assert to_check(words, APPLES, language, asked) == Reading(None, "left", False), asked


@pytest.mark.parametrize(
    "words",
    [
        "46",
        "Son 46, profe",
        "46 profe",
        "46 en total",
        "46 está bien",
        "tengo 46",
        "me faltan 46",
        "es el 46",
        "2 enteros y 1/4",
        "1½",
        "I have 46",
        "46 I think",
        "46 is my answer",
        "the point is at 3/4",
    ],
)
def test_a_number_with_no_unit_is_an_answer_whatever_was_asked(words):
    for language in ("es", "en"):
        for asked in (None, "", "¿Cuántas manzanas hay?"):
            assert to_check(words, APPLES, language, asked).said == words, asked


@pytest.mark.parametrize(
    ("words", "asked", "goes"),
    [
        # What was asked for is an answer, whatever it is.
        ("8 años", "¿Cuántos años tiene Ana?", True),
        ("5 minutos", "¿Cuántos minutos tarda?", True),
        ("en el piso 8", "¿En qué piso vive Ana?", True),
        ("son las 7", "¿A qué hora termina?", True),
        ("it's 7 o'clock", "What time does it end?", True),
        ("46 manzanas", "¿Cuántas manzanas hay?", True),
        ("tengo 46 manzanas", "Tienes 34 manzanas y te dan 12. ¿Cuántas tienes?", True),
        ("46 apples", "How many apples are there?", True),
        # The same measure, written short.
        ("46 cm", "¿Cuántos centímetros mide?", True),
        ("46cm", "¿Cuántos centímetros mide?", True),
        ("46 centímetros", "¿Cuántos cm mide?", True),
        ("46 metros", "¿Cuántos centímetros mide?", False),
        # "Times" is a sign there, and no time.
        ("it's 7 o'clock", "What is 34 times 12?", False),
        ("7 times", "How many times does it fit?", True),
        # The child's own age, when the tutor asks for another's.
        ("Tengo 8 años", "¿Cuántos años tiene Ana?", False),
        # Any other unit, once what was asked is at hand.
        ("5 figuritas", "¿Cuántas manzanas hay?", False),
        ("mi mamá me dio 5 soles", "¿Cuántas manzanas hay?", False),
        ("5 stickers", "How many apples are there?", False),
        # The exercise said again tells what the number is of.
        ("34 + 12 = 46 manzanas", "Inténtalo otra vez.", True),
        # Not at hand: only a unit that is seldom an answer stays.
        ("46 manzanas", None, True),
        ("son 46 centímetros", None, True),
        ("5 minutos", None, False),
    ],
)
def test_a_number_with_a_unit_is_an_answer_when_that_unit_was_asked_for(words, asked, goes):
    for language in ("es", "en"):
        reading = to_check(words, APPLES, language, asked)
        assert (reading.said is not None) is goes, language


# The recognizer writes "46" or "cuarenta y seis" for the same answer. The second
# goes as the number alone, in digits: what is judged is the number read here.
@pytest.mark.parametrize(
    ("words", "expression", "language", "said"),
    [
        ("Treinta y uno.", ORDER, "es", "31"),
        ("Creo que son treinta y uno", ORDER, "es", "31"),
        ("Me salió treinta y uno, ¿está bien?", ORDER, "es", "31"),
        ("No, son treinta y uno.", ORDER, "es", "31"),
        ("Es treinta y uno porque tres por dos es seis", ORDER, "es", "31"),
        ("25 + 3 × 2 es treinta y uno", ORDER, "es", "31"),
        # A wrong one goes too, as in digits.
        ("cincuenta y seis, profe", ORDER, "es", "56"),
        ("Son cinco sextos.", FRACTIONS, "es", "5/6"),
        ("Es la mitad.", "1/4 + 1/4", "es", "1/2"),
        ("mil doscientos cuarenta y ocho", "48 * 26", "es", "1248"),
        ("I think the answer is thirty-one.", ORDER, "en", "31"),
        ("five sixths", FRACTIONS, "en", "5/6"),
    ],
)
def test_an_answer_said_in_words_goes_as_the_number_alone(words, expression, language, said):
    reading = to_check(words, expression, language)
    assert (reading.said, reading.kind) == (said, "answer")


# Sent, each of these would count as a wrong try.
@pytest.mark.parametrize(
    ("words", "expression", "language"),
    [
        ("tengo ocho años", ORDER, "es"),
        ("I'm thirty-one", ORDER, "en"),
        ("treinta y uno minutos", ORDER, "es"),
        ("el ejercicio veinte", ORDER, "es"),
        ("el treinta y uno", ORDER, "es"),
        ("un veinte", ORDER, "es"),
        ("¿treinta y uno?", ORDER, "es"),
        ("Is it thirty-one?", ORDER, "en"),
        ("No son treinta y uno", ORDER, "es"),
        ("no, treinta y uno no", ORDER, "es"),
        ("not thirty-one", ORDER, "en"),
        ("casi treinta y uno", ORDER, "es"),
        ("menos treinta y uno", ORDER, "es"),
        ("treinta y uno o treinta y dos", ORDER, "es"),
        ("treinta, no, cincuenta y seis", ORDER, "es"),
        # A step, and a number of the exercise.
        ("seis", ORDER, "es"),
        ("veinticinco", ORDER, "es"),
        # Cut by a pause, in the turn or by its end: the rest may come next.
        ("cincuenta... y seis", ORDER, "es"),
        ("cincuenta y", ORDER, "es"),
        ("cincuenta...", ORDER, "es"),
        ("Treinta.", ORDER, "es"),
        ("y uno", ORDER, "es"),
        ("thirty", ORDER, "en"),
        ("mil doscientos", "48 * 26", "es"),
        ("two", "200 + 45", "en"),
        ("cinco", "5/6 + 0", "es"),
        ("dos", "5 : 2", "es"),
        ("dos y medio", "5 : 2", "es"),
        ("dos punto cinco", "5 : 2", "es"),
        ("treinta y dos tercios", FRACTIONS, "es"),
        # Not plain arithmetic.
        ("cuatro", "2x + 3 = 11", "es"),
    ],
)
def test_a_number_in_words_that_may_be_no_whole_answer_stays_with_the_model(
    words, expression, language
):
    reading = to_check(words, expression, language)
    assert (reading.said, reading.kind) == (None, "left")


@pytest.mark.parametrize(
    "words",
    [
        "25+3*2 = 31",
        "25 + 3 x 2 = 31",
        "25 + 3 X 2 = 31",
        "25 + 3 × 2 = 31",
        "25 + 3·2 = 31",
        "25+ 3 *2= 31",
    ],
)
def test_the_exercise_said_again_is_found_however_it_is_spaced_or_signed(words):
    reading = to_check(words, ORDER, "es")
    assert reading.restated and reading.kind == "answer"
    assert reading.said is not None and reading.said.replace(" ", "") == "=31"


def test_the_signs_of_division_and_fractions_are_found_in_their_other_forms():
    assert to_check("23/24 ÷ 2/3 = 23/16", DIVISION, "es").said == "= 23/16"
    assert to_check("1⁄2 + 1⁄3 = 5/6", FRACTIONS, "es").said == "= 5/6"
    assert to_check("6 × 4 = 24", "6 × 4 = ?", "es").said == "= 24"
    assert to_check("3x4=12", "3 x 4", "es").said == "=12"


def test_a_number_that_only_starts_or_ends_like_the_exercise_is_not_it():
    assert not to_check("125 + 3 * 2 es 131", ORDER, "es").restated
    assert not to_check("25 + 3 * 20 es 85", ORDER, "es").restated
    assert not to_check("1/2 + 1/35 es 37/70", FRACTIONS, "es").restated


def test_an_unknown_is_not_taken_for_a_multiplication_sign():
    assert to_check("2x + 3 = 11", "2x + 3 = 11", "es") == Reading(None, "left", False)
    assert to_check("no sé", "x^2 - 5x + 6", "es") == Reading("no sé", "help", False)


def test_a_long_turn_goes_as_its_last_characters_from_the_start_of_a_word():
    words = "palabra " * 70 + "y al final me salió 31"
    reading = to_check(words, ORDER, "es")

    assert reading.kind == "answer" and reading.said is not None
    assert len(reading.said) <= MAX_SAID_CHARS
    assert reading.said.startswith("palabra ") and reading.said.endswith("me salió 31")
    assert words.endswith(reading.said)


def test_a_long_turn_whose_answer_is_cut_away_is_not_sent():
    words = "me salió 31 " + "y otra cosa " * 60
    assert to_check(words, ORDER, "es") == Reading(None, "left", False)


@pytest.mark.parametrize(
    "words",
    ["", "   ", "?!", "¿?", "...", "ñandú 日本語", "٣١", "３１", "\n\t", "😀 31 😀", "/", "= ="],
)
def test_any_input_is_read_without_raising(words):
    for expression in (ORDER, FRACTIONS, "", "x", "(((", "1/0 + 2"):
        for language in ("es", "en"):
            reading = to_check(words, expression, language)
            assert reading.kind in ("help", "answer", "left")
            assert (reading.said is None) == (reading.kind == "left")


# A child who works it out aloud and ends on the exercise's own result. In a test
# session such a turn was not taken, and the tutor asked the same sum again.
LENGTH, IN_CENTIMETRES = "300 + 48", "¿Cuántos centímetros son 3 metros y 48 centímetros?"
MARBLES, CANICAS = "27 + 15", "Tienes 27 canicas y te regalan 15. ¿Cuántas canicas tienes?"
IN_MARBLES = "You have 27 marbles and get 15 more. How many marbles do you have?"


@pytest.mark.parametrize(
    ("expression", "language", "asked", "words", "said"),
    [
        (LENGTH, "es", IN_CENTIMETRES, "3 metros son 300 y con los 48 son 348", "348"),
        (LENGTH, "es", IN_CENTIMETRES, "3 metros son 300, entonces es 348", "348"),
        (LENGTH, "es", IN_CENTIMETRES, "300 más 48 es 348", "348"),
        (
            LENGTH,
            "es",
            IN_CENTIMETRES,
            "Tres metros son trescientos, más cuarenta y ocho, son trescientos cuarenta y ocho",
            "348",
        ),
        (LENGTH, "es", IN_CENTIMETRES, "Son trescientos cuarenta y ocho centímetros", "348"),
        (LENGTH, "es", IN_CENTIMETRES, "trescientos cuarenta y ocho centímetros", "348"),
        (LENGTH, "es", IN_CENTIMETRES, "Son trescientos ochenta y cuatro centímetros", "384"),
        (MARBLES, "es", CANICAS, "27 más 15 son 42", "42"),
        (MARBLES, "es", CANICAS, "veintisiete más quince son cuarenta y dos", "42"),
        (
            MARBLES,
            "es",
            CANICAS,
            "veinte y diez son 30, 7 y 5 son 12, entonces 30 más 12 son 42 canicas",
            "42",
        ),
        (
            MARBLES,
            "es",
            CANICAS,
            "primero sumé 27 y 10 que es 37 y después 5 más y me salió 42",
            "42",
        ),
        (MARBLES, "es", CANICAS, "27 + 15 me da un total de 42", "42"),
        (MARBLES, "es", CANICAS, "No, espera, 27 más 15 son 42", "42"),
        (MARBLES, "es", CANICAS, "27 más 13 es 40 y 2 más es 42, ¿no?", "42"),
        (MARBLES, "es", None, "27 más 15 son 42", "42"),
        (MARBLES, "en", IN_MARBLES, "27 plus 15 is 42", "42"),
        (MARBLES, "en", IN_MARBLES, "twenty-seven plus fifteen makes forty-two marbles", "42"),
        (MARBLES, "en", IN_MARBLES, "20 and 10 is 30, 7 and 5 is 12, so it's 42", "42"),
        (MARBLES, "en", IN_MARBLES, "forty-two marbles", "42"),
        (
            "1/4 + 2/4",
            "es",
            "¿Cuánto es 1/4 más 2/4?",
            "un cuarto más dos cuartos son tres cuartos",
            "3/4",
        ),
        ("6 × 8", "es", "¿Cuánto es 6 por 8?", "6 por 8 es 48", "48"),
        ("6 × 8", "es", "¿Cuánto es 6 por 8?", "5 por 8 son 40 y 8 más son 48", "48"),
        ("25 + 3 * 2", "es", "", "3 por 2 es 6, más 25 son 31", "31"),
    ],
)
def test_an_answer_worked_out_aloud_is_sent_as_its_result(expression, language, asked, words, said):
    reading = to_check(words, expression, language, asked)
    assert (reading.said, reading.kind) == (said, "answer")


# It ends on another number, or on one that is not the child's own answer: the
# question said again, a result the tutor had said, a doubt, somebody else's.
@pytest.mark.parametrize(
    ("expression", "language", "asked", "last", "words"),
    [
        (LENGTH, "es", IN_CENTIMETRES, "", IN_CENTIMETRES),
        (LENGTH, "es", IN_CENTIMETRES, "", "3 metros y 48 centímetros"),
        (LENGTH, "es", IN_CENTIMETRES, "", "3 metros son 300 y con los 48 son 384"),
        (LENGTH, "es", IN_CENTIMETRES, "", "300 más 48 es 338"),
        (LENGTH, "es", IN_CENTIMETRES, "", "3 metros son 300"),
        (LENGTH, "es", IN_CENTIMETRES, "", "300 más 48"),
        (
            LENGTH,
            "es",
            IN_CENTIMETRES,
            "Muy cerca: son 348 centímetros. ¿Cómo lo sumaste?",
            "300 más 48 son 348",
        ),
        (LENGTH, "es", IN_CENTIMETRES, "", "¿300 más 48 es 348?"),
        (LENGTH, "es", IN_CENTIMETRES, "", "300 más 48 no es 348"),
        (LENGTH, "es", IN_CENTIMETRES, "", "300 más 48 es 348, no, 358"),
        (LENGTH, "es", IN_CENTIMETRES, "", "300 más 48 es 348, no, me equivoqué"),
        (LENGTH, "es", IN_CENTIMETRES, "", "300 más 48 es 348 o 358"),
        (LENGTH, "es", IN_CENTIMETRES, "", "mi hermano dice que 300 más 48 son 348"),
        (LENGTH, "es", IN_CENTIMETRES, "", "300 más 48 es casi 348"),
        (MARBLES, "es", CANICAS, "", "tengo 3 hermanos y mi casa es 42"),
        (MARBLES, "es", CANICAS, "", "27 más 15 son 42 soles"),
        (MARBLES, "es", CANICAS, "", "son 42 años"),
        (MARBLES, "es", CANICAS, "", "27 más 15 son 52"),
        (MARBLES, "es", CANICAS, "", "veintisiete más quince son cincuenta y dos"),
        (MARBLES, "es", CANICAS, "", "27 más 15 es 42 menos 2"),
        (MARBLES, "es", CANICAS, "¿Te da cuarenta y dos o cincuenta y dos?", "27 más 15 son 42"),
        (MARBLES, "en", IN_MARBLES, "", "27 plus 15 is 52"),
        (MARBLES, "en", IN_MARBLES, "", "my dad said 27 plus 15 is 42"),
        (MARBLES, "en", IN_MARBLES, "", "is 27 plus 15 42?"),
        (MARBLES, "en", IN_MARBLES, "", "27 plus 15 isn't 42"),
        (MARBLES, "en", IN_MARBLES, "You got 42 last time.", "27 plus 15 is 42"),
        ("8 - 4", "es", "", "", "8 menos 4 es 4"),
        ("2x + 3 = 11", "es", "", "", "2 por 4 más 3 es 11"),
        (MARBLES, "es", CANICAS, "", "veintisiete canicas"),
        (LENGTH, "es", IN_CENTIMETRES, "", "trescientos cuarenta"),
    ],
)
def test_a_reasoning_that_gives_no_right_answer_of_theirs_stays_with_the_model(
    expression, language, asked, last, words
):
    assert to_check(words, expression, language, asked, last).said is None


# What the tutor said last: about the exercise, or about other numbers.


@pytest.mark.parametrize(
    ("said", "expression", "language"),
    [
        # A worked example with other numbers, in digits or in words, as the
        # platform asks for after the last hint, and as the analogy rule's own.
        ("Hagamos uno parecido: 4 + 2 × 5. ¿Cuánto es 2 × 5?", ORDER, "es"),
        ("Hagamos uno parecido: cuatro más dos por cinco. ¿Cuánto da?", ORDER, "es"),
        ("Uno parecido: doce más tres por cuatro. ¿Cuánto es?", "18 + 4 × 5", "es"),
        ("Imagina 2 bolsas con 3 manzanas y 1 manzana suelta.", "20 + 3 * 2", "es"),
        ("Let's do a similar one: four plus two times five.", ORDER, "en"),
        # A question of its own, after a pose the platform refused.
        ("¿Cuál es mayor, cero coma cinco o cero coma cuarenta y cinco?", "7 × 8", "es"),
        ("Which is bigger, 0.5 or 0.45?", "7 × 8", "en"),
        # A simpler fraction, named by its bottom number.
        ("Probemos con un cuarto más un cuarto.", FRACTIONS, "es"),
        ("Try a quarter plus a quarter.", FRACTIONS, "en"),
        # Numbers said in more than one word.
        ("Piensa en treinta y siete caramelos.", ORDER, "es"),
        ("Ciento veinte más dos mil quinientos.", ORDER, "es"),
        ("Two hundred and five.", ORDER, "en"),
        # The child's own wrong answer said back: what follows may answer it.
        ("¿Cincuenta y seis? Cuéntame cómo llegaste.", ORDER, "es"),
        # A number the platform could not read.
        ("Mira: 99999999999999999999.", ORDER, "es"),
    ],
)
def test_a_line_that_names_other_numbers_is_about_something_else(said, expression, language):
    assert names_other_numbers(said, expression, language)


@pytest.mark.parametrize(
    ("said", "expression", "language"),
    [
        # The exercise's own numbers, and the values of its steps.
        ("¿Cuánto es tres por dos?", ORDER, "es"),
        ("Veinticinco más seis: ¿cuánto da?", ORDER, "es"),
        ("What is three times two?", ORDER, "en"),
        ("Un medio más un tercio: piensa en sextos.", FRACTIONS, "es"),
        ("¿Cuál es el recíproco de dos tercios?", DIVISION, "es"),
        ("Cero coma cinco más cero coma veinticinco.", "0,5 + 0,25", "es"),
        ("Muy bien. ¿Cuánto es tres cuartos más un octavo?", "3/4 + 1/8", "es"),
        ("Catorce quinceavos y quince catorceavos.", COMPARED, "es"),
        # An article, a pronoun or "both", not a number.
        ("Hagamos uno parecido, cada uno con su paso.", ORDER, "es"),
        ("Bien. Ahora suma los dos números, o las dos partes.", ORDER, "es"),
        ("Which one do you do first? Once you know, tell me.", ORDER, "en"),
        # No number at all.
        ("¿Qué operación harías primero?", ORDER, "es"),
        ("", ORDER, "es"),
    ],
)
def test_a_line_with_only_the_exercises_numbers_is_about_it(said, expression, language):
    assert not names_other_numbers(said, expression, language)


def test_only_the_sessions_language_is_read_in_words():
    # "once" is eleven in Spanish, "ten" says "have" in Spanish.
    assert names_other_numbers("Once más.", ORDER, "es")
    assert not names_other_numbers("Once more.", ORDER, "en")
    assert not names_other_numbers("Ten cuidado.", ORDER, "es")
    assert names_other_numbers("Ten more.", ORDER, "en")


@pytest.mark.parametrize(
    "said",
    ["", "?!", "y y y", "mil mil", "hundred and", "treinta y", "ciento", "veinteavos", "٣١ ３１"],
)
def test_any_line_is_read_without_raising(said):
    for expression in (ORDER, FRACTIONS, "", "x", "(((", "1/0 + 2"):
        for language in ("es", "en", "fr"):
            assert names_other_numbers(said, expression, language) in (True, False)


def test_the_numbers_said_in_one_word_are_listed_without_the_articles():
    spanish = number_words("es", 20)
    assert spanish[:3] == ["cero", "uno", "dos"] and spanish[-2:] == ["diecinueve", "veinte"]
    # "un" and "una" are read as one, but they are in most sentences.
    assert "un" not in spanish and "una" not in spanish
    assert [spoken_integer(word, "es") for word in spanish] == list(range(21))
    assert {"veintinueve", "treinta"} < set(number_words("es", 30))
    english = number_words("en", 20)
    assert [spoken_integer(word, "en") for word in english] == list(range(21))
    assert number_words("fr", 20) == []


@pytest.mark.parametrize(
    ("reply", "language", "expression"),
    [
        ("¡Muy bien! ¿Cuánto es siete por seis?", "es", "7 × 6"),
        ("Ahora uno más difícil: ¿cuánto es 35 dividido entre 5?", "es", "35 ÷ 5"),
        ("¿Cuánto es cuarenta y dos menos diecisiete?", "es", "42 - 17"),
        ("¿Cuánto es la mitad de 12?", "es", "1/2 × 12"),
        ("Great. What is 12 times 3?", "en", "12 × 3"),
        ("What's three quarters of 8?", "en", "3/4 × 8"),
        ("What is 3/4 + 1/8?", "en", "3/4 + 1/8"),
        # The computation in the sentence before a short question.
        ("Let's try another: 18 divided by 2. How many groups?", "en", "18 ÷ 2"),
        # A story stays with the model: no operation is named.
        ("Ana tenía 25 canicas y ganó 13. ¿Cuántas tiene ahora?", "es", None),
        # Its result given: a worked example, not a question to them.
        ("¿Cuánto es 3 por 4? Es 12.", "es", None),
        ("¿Cuánto es 5 por 7? Así ves si 35 entre 5 da 7.", "es", None),
        (
            "Pero 14 más 14 daría 28, no 12. Prueba otra vez: si tienes 12 y los separas en 2 "
            "grupos iguales, ¿cuánto cuenta cada grupo?",
            "es",
            None,
        ),
        # A result that is one of its own numbers is still asked.
        ("¿Cuánto es 2 por 1?", "es", "2 × 1"),
        ("¿Quieres practicar multiplicaciones o divisiones?", "es", None),
        # A computation proposed, not asked yet.
        ("Soy un tutor de inteligencia artificial. ¿Empezamos con 23 por 14?", "es", None),
        ("¿Y siete por ocho?", "es", "7 × 8"),
        ("¿Cuánto vale x si 2x + 3 = 11?", "es", None),
        # Part of what is asked: a number said in two parts, a decimal, a time.
        ("¿Cuánto es 4 con 20 por 5?", "es", None),
        ("¿Cuánto da cuatro soles con veinte por cinco?", "es", None),
        ("¿Cuánto es cinco por dos soles con cincuenta?", "es", None),
        ("¿Cuánto es diez menos cuatro veinte?", "es", None),
        ("¿Cuánto es dos metros cincuenta por tres?", "es", None),
        ("¿Cuánto es dos y medio por tres?", "es", None),
        ("¿Cuánto es 1 1/2 + 3?", "es", None),
        ("¿Cuánto es tres coma cinco más dos?", "es", None),
        ("¿Cuánto es 4,20 por 5?", "es", None),
        ("¿Cuánto es 12.60 entre 3?", "es", None),
        ("What is 2.5 times 4?", "en", None),
        ("¿Cuánto es 1,440 más 252?", "es", None),
        ("¿Cuánto es 3:30 más 45 minutos?", "es", None),
        ("¿Cuánto es 3 + 2²?", "es", "3 + 2^2"),
        ("¿Cuánto es 3² + 4²?", "es", "3^2 + 4^2"),
        ("¿Cuánto es 3 más 5 al cuadrado?", "es", "3 + 5^2"),
        # The operation goes on, or a number is another one.
        ("¿Cuánto es -3 + 5?", "es", None),
        ("¿Cuánto es (3 + 5) × 2?", "es", None),
        ("¿Cuánto es 2 por (3 + 5)?", "es", None),
        ("¿Cuánto es 3 más 5, todo por 2?", "es", None),
        ("¿Cuánto es el doble de 7 más 3?", "es", None),
        ("¿Cuánto es el 20 por ciento de 50?", "es", None),
        ("¿Cuánto es 50 menos 20%?", "es", None),
        # What stands near it and is no part of it.
        ("¿Cuánto es 7 por 6, por favor?", "es", "7 × 6"),
        ("¿Cuánto es, por ejemplo, 7 por 6?", "es", "7 × 6"),
        ("¿Cuánto es 7 por 8, sumando siete, por ejemplo?", "es", "7 × 8"),
        ("¿Cuánto es 7 por 6 si 7 por 5 es 35?", "es", "7 × 6"),
        ("¿Cuánto es 5 por 4 soles?", "es", "5 × 4"),
        ("Son 3 bolsas con 4 canicas: ¿cuánto es 3 por 4?", "es", "3 × 4"),
        ("¿Cuánto es 36 : 12?", "es", "36 ÷ 12"),
        ("¿Cuánto es dos mil quinientos más 300?", "es", "2500 + 300"),
        # What leads to the question is no part of it, with a colon or without.
        ("Paso 2: ¿280 más 12?", "es", "280 + 12"),
        ("Número cinco: ¿cuarenta por treinta y seis?", "es", "40 × 36"),
        ("Ahora tú: ¿siete por ocho?", "es", "7 × 8"),
        ("Ya tienes treinta: ¿y cinco por dos?", "es", "5 × 2"),
        ("Si 7 por 7 es 49, ¿cuánto es 7 por 8?", "es", "7 × 8"),
        ("Number 5: 40 times 36?", "en", "40 × 36"),
        ("Siete por ocho, ¿cuánto es?", "es", "7 × 8"),
        ("Ya son 56: ¿7 por 8?", "es", None),
        ("What is 7 times 8: can you work it out?", "en", "7 × 8"),
        ("¿Cuánto es 7 por 8 si vas de siete en siete, siete, catorce...?", "es", "7 × 8"),
        ("Dime: ¿probamos con 7 por 8?", "es", None),
        ("¿Probamos con esta: 7 por 8?", "es", None),
        ("Shall we try this one: 7 times 8?", "en", None),
        ("Si un cuarto más un cuarto da dos octavos, ¿eso es menos que un medio?", "es", None),
        ("Ahora creo que un medio más un cuarto son dos sextos, ¿no?", "es", None),
        # The same one said in another way.
        ("¿Cuánto es 7 por 8, o sea, 8 por 7?", "es", "7 × 8"),
        ("What is 3 times 4, that is, 4 plus 4 plus 4?", "en", "3 × 4"),
        # How to work it out, and what it leads to.
        ("¿Cuánto es 7 por 8 si a 49 le sumas 7 más?", "es", "7 × 8"),
        ("¿Cuánto es 25 + 17 si primero haces 25 + 10?", "es", "25 + 17"),
        ("What is 25 plus 17 if you first do 25 plus 10?", "en", "25 + 17"),
        ("¿Cuánto es 7 por 8, y por cuál empiezas?", "es", "7 × 8"),
        ("¿Cuánto es 7 por 8 si eso lo multiplicas por 2?", "es", None),
        # A remark before it, and a question of one word after it.
        ("Ya llevas 12 aciertos... ¿cuánto es 7 más 5?", "es", "7 + 5"),
        ("Resuelve 7 por 8. ¿Resultado?", "es", "7 × 8"),
        ("Resuelve 7 por 8. ¿Listo?", "es", None),
        ("Calculó 712 − 295 y le salió 517. ¿Su resultado es razonable?", "es", None),
        ("¿Qué le quitas a ese resultado para tener 9 veces 7?", "es", None),
        # Two of them, or one of its own on what was said before.
        ("¿Cuál es mayor, 7 por 8 o 6 por 9?", "es", None),
        ("¿Cuánto es la mitad de la mitad de 120?", "es", None),
        ("¿Qué número falta: 25 más 17 es igual a 17 más cuánto?", "es", None),
        ("¿17 más cuánto es igual a 25 más 17?", "es", None),
        ("25 más 17 es igual a 17 más un número. ¿Cuál es ese número?", "es", None),
        ("Veinte menos tres equis es menor que ocho más equis. ¿Cuál cumple?", "es", None),
        ("Primero 40 por 7 y luego 3 por 7. ¿Cuánto te da?", "es", None),
        ("Siete por ocho. ¿Cuánto es eso por dos?", "es", None),
        ("Tienes 5 más 3. ¿Cuántos más necesitas para 10?", "es", None),
        ("Uno mide 3 por 6 y otro 2 por 9. ¿Cuántos metros más mide el borde?", "es", None),
        ("Dividir 3 entre un medio, ¿te da más o menos que 3?", "es", None),
        ("Siete por ocho. ¿Cuánto es, más o menos?", "es", "7 × 8"),
        ("Seven times eight. What is it, step-by-step?", "en", "7 × 8"),
        ("¿7 por 6, por favor?", "es", "7 × 6"),
        ("Ya hiciste 7 por 8. ¿Cuánto es 4 con 20 por 5?", "es", None),
        ("Siete por ocho. ¿Cuánto es y por qué?", "es", "7 × 8"),
        ("Sigamos con las tablas.", "es", None),
        ("¿Y por qué?", "es", None),
    ],
)
def test_the_computation_a_reply_asks_is_read_as_on_a_board(reply, language, expression):
    assert asked_computation(reply, language) == expression


@pytest.mark.parametrize("said", ["", "?", "¿?", "y y y?", "mil mil?", "de de de?", "٣١ ３١?"])
def test_any_reply_is_read_for_a_computation_without_raising(said):
    for language in ("es", "en", "fr"):
        assert asked_computation(said, language) is None


# Regression: #492, a reply is read for its question on the event loop: with a backtracking
# pattern this text took over a minute, and a sentence of 600 characters 0.3 s.
def test_a_long_sentence_that_is_no_question_is_read_at_once():
    long = "y luego sumas las decenas con las decenas, " * 70
    started = time.monotonic()
    assert asked_computation(long, "es") is None
    assert asked_computation(f"{long}. ¿Cuánto es siete por seis?", "es") == "7 × 6"
    assert time.monotonic() - started < 2.0


@pytest.mark.parametrize(
    ("text", "kind"),
    [
        ("Son dos soles con cinco céntimos.", "answer"),
        ("Un sol con un céntimo.", "answer"),
        ("Dos soles cincuenta.", "answer"),
        ("2 soles con 50 céntimos, ¿está bien?", "answer"),
        ("Son dos bolitas con 60 céntimos.", "unclear_amount"),
        ("Dos soles con.", "unclear_amount"),
        ("La respuesta es dos soles con cincuenta dólares.", "unclear_amount"),
        ("¿Cuánto son dos soles con cinco céntimos?", "left"),
        ("Tengo dos lápices con cinco colores.", "left"),
        ("No son dos soles con 50 céntimos.", "left"),
    ],
)
def test_only_standalone_amounts_go_to_the_checker(text, kind):
    reading = to_check(text, "1,25 + 1,25", "es")
    assert reading.kind == kind
    assert reading.said == (text if kind == "answer" else None)


# A fraction is kept as said, where it was said: «dos cuartos» is 2 over 4, and the
# backing of a reply (``backing``) says it back so. Its value is still a half.
@pytest.mark.parametrize(
    ("text", "said"),
    [
        ("Ahora mira dos cuartos.", [(2, 4, "dos cuartos")]),
        ("Two fourths is the same.", [(2, 4, "Two fourths")]),
        ("Pinta 2/4 de la barra.", [(2, 4, "2/4")]),
        ("Te muestro la mitad.", [(1, 2, "la mitad")]),
        ("Here is a half.", [(1, 2, "a half")]),
        ("Un medio y tres tercios.", [(1, 2, "Un medio"), (3, 3, "tres tercios")]),
        ("Mira el cuarto de la pizza, y media hora después.", []),
        ("Tengo 3/0 caramelos.", []),
    ],
)
def test_a_fraction_is_found_as_said_and_where(text, said):
    found = fractions_said(text)
    assert [(each.top, each.bottom, text[each.start : each.end]) for each in found] == said
    assert all(isinstance(each, Said) for each in found)


@pytest.mark.parametrize(
    ("text", "values"),
    [
        ("dos cuartos y un medio", {Fraction(1, 2)}),
        ("three fifths, not one fifth", {Fraction(3, 5), Fraction(1, 5)}),
        ("3/4 de la pizza", {Fraction(3, 4)}),
        ("un centésimo", set()),
        ("el cuarto día", set()),
    ],
)
def test_the_values_named_are_those_said(text, values):
    assert fractions_named(text) == values


@pytest.mark.parametrize(
    ("said", "expression", "language", "other"),
    [
        # The exercise's own number in another unit is not another number.
        (IN_CENTIMETRES, LENGTH, "es", False),
        ("¿Cuántos centímetros son tres metros y 48 centímetros?", LENGTH, "es", False),
        ("¿Cuántos minutos son 2 horas y 25 minutos?", "120 + 25", "es", False),
        ("¿Cuántos gramos son 3 kg y 48 g?", "3000 + 48", "es", False),
        ("¿Cuántos metros son 500 centímetros y 2 metros?", "5 + 2", "es", False),
        ("How many inches are 4 feet and 7 inches?", "48 + 7", "en", False),
        ("How many days are 2 weeks and 3 days?", "14 + 3", "en", False),
        ("¿Cuántos centímetros son 5 metros?", LENGTH, "es", True),
        ("¿Cuántos centímetros son 3 metros y 20 centímetros?", LENGTH, "es", True),
        ("Tienes 3 perros y 48 gatos.", LENGTH, "es", True),
        ("¿Cuánto es 3 más 48?", LENGTH, "es", True),
    ],
)
def test_the_exercises_numbers_in_another_unit_are_its_own(said, expression, language, other):
    assert names_other_numbers(said, expression, language) is other
