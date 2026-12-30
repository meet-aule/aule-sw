"""A learner's own arithmetic with its numbers said in words, and sums the
tutor asks with no sign. Every line here is invented.

The recognizer writes "46" or "cuarenta y seis" for the same answer. Read in
digits only, the second was verified by nobody, and the model alone told
children to add again what they had right.
"""

import pytest
from livekit.agents import AgentSession
from test_checks import ScriptedModel, calls_in, said, shown, spoken
from test_own_arithmetic import facts, tutor_with
from test_tutor import ScriptedChecker, Session, tool

from aule_agent import answers, claims

SUM = "¿Cuánto es 26 más 20?"
AGAIN = "Revisemos eso con calma. ¿Cuánto es 26 más 20?"
BARS = "Una barra mide 9 y la otra 11. ¿Cuánto suman?"


@pytest.mark.parametrize(
    ("words", "language", "written"),
    [
        ("Cuarenta y seis.", "es", "46."),
        ("dos mil quinientos", "es", "2500"),
        ("siete octavos y 3 cuartos", "es", "7/8 y 3/4"),
        ("uno más dos", "es", "1 más 2"),
        ("Es uno.", "es", "Es 1."),
        ("La mitad.", "es", "1/2."),
        ("forty-six", "en", "46"),
        ("a hundred and five", "en", "105"),
        ("seven eighths or a half", "en", "7/8 or 1/2"),
    ],
)
def test_numbers_said_in_words_are_written_in_digits(words, language, written):
    assert answers.in_digits(words, language)[0] == written


@pytest.mark.parametrize(
    ("words", "language"),
    [
        # Articles, pronouns, both, an hour, a mark at school, an ordinal.
        ("una barra y un lápiz, cada uno", "es"),
        ("los dos a las tres", "es"),
        ("me puse un veinte", "es"),
        ("this one is the twenty-fifth", "en"),
        # A number that may go on, and one that may be two.
        ("cuarenta... y seis", "es"),
        ("veinte y cinco", "es"),
        ("cuarenta y, este, seis", "es"),
        ("siete... octavos", "es"),
        ("cuatro veinte", "es"),
        ("treinta y dos tercios", "es"),
        ("forty... six", "en"),
        # Beside digits.
        ("2 mil", "es"),
        ("son 40 y seis", "es"),
    ],
)
def test_a_word_that_may_be_another_number_or_none_stays_as_it_is(words, language):
    assert answers.in_digits(words, language) == (words, frozenset())


@pytest.mark.parametrize(
    ("asked", "words", "language", "fact", "refusal"),
    [
        (SUM, "46.", "es", ("26 + 20", "46"), AGAIN),
        (SUM, "Cuarenta y seis.", "es", ("26 + 20", "46"), AGAIN),
        (SUM, "ahora diría que cuarenta y seis", "es", ("26 + 20", "46"), AGAIN),
        (SUM, "cuarenta, no, cuarenta y seis", "es", ("26 + 20", "46"), AGAIN),
        ("¿Cuánto es 9 más 11?", "Pero por eso, veinte", "es", ("9 + 11", "20"), "Aún no."),
        ("¿Cuánto es nueve más once?", "Veinte.", "es", ("9 + 11", "20"), "Aún no."),
        ("¿Cuánto es 5/8 más 2/8?", "Siete octavos.", "es", ("5/8 + 2/8", "7/8"), "Aún no."),
        ("¿Cuánto es 5/8 más 2/8?", "7 octavos", "es", ("5/8 + 2/8", "7/8"), "Aún no."),
        (BARS, "Veinte.", "es", ("9 + 11", "20"), f"Otra vez. {BARS}"),
        ("How much is 26 plus 20?", "It's forty-six", "en", ("26 + 20", "46"), "Not yet."),
    ],
)
def test_a_right_answer_in_words_is_verified_and_cannot_be_refused(
    asked, words, language, fact, refusal
):
    checked = claims.check(words, [], [asked], language, last=asked)

    assert [(one.expression, one.said) for one in checked.facts] == [fact]
    assert checked.right and checked.direct
    assert claims.contradicts(refusal, checked, language)
    # The platform takes digits, a number alone.
    assert claims.reported(checked.facts) == [
        {"expression": fact[0], "said": fact[1], "right": True}
    ]


@pytest.mark.parametrize(
    "words",
    [
        "tengo veinte años",
        "dame veinte minutos",
        "veinte más",
        "hice el ejercicio veinte",
        "no son veinte",
        "casi veinte",
        "me puse un veinte",
    ],
)
def test_a_number_in_words_about_something_else_answers_nothing(words):
    asked = "¿Cuánto es 9 más 11?"
    assert facts(words, tutors=[asked], last=asked) == []


def test_a_number_in_words_may_name_what_the_question_counts():
    asked = "Tienes 9 canicas más 11 canicas."
    assert facts("veinte canicas", tutors=["9 más 11 canicas", asked]) == [("9 + 11", "20", True)]


@pytest.mark.parametrize(
    ("words", "language", "expected"),
    [
        ("ocho por siete son cincuenta y seis", "es", ("8 × 7", "56", True)),
        ("ocho por siete son cincuenta y cuatro", "es", ("8 × 7", "54", False)),
        ("un medio más un cuarto son dos sextos", "es", ("1/2 + 1/4", "2/6", False)),
        ("cinco menos cuatro es uno", "es", ("5 − 4", "1", True)),
        ("a half plus a quarter is three quarters", "en", ("1/2 + 1/4", "3/4", True)),
    ],
)
def test_a_result_in_words_for_an_operation_is_right_or_wrong(words, language, expected):
    assert facts(words, language=language) == [expected]


@pytest.mark.parametrize(
    "words",
    [
        "veintiséis más veinte son cuarenta... y seis",
        "veintiséis más veinte son cuarenta y",
        "veintiséis más veinte son cuarenta...",
        "quince más diez son veinte y cinco",
        "cinco más tres es uno y cuatro más cuatro es otro",
        # Rooms, not quarters.
        "dos cuartos más tres son cinco",
        "tres más uno son cuatro cuartos",
        "dos más un tercio son dos y un tercio",
        "cuatro soles veinte por cinco son veintiuno",
        "once más tres son las dos",
        "el doble de tres más dos son ocho",
        "dos veces cuatro más uno son nueve",
        "menos tres más cinco son dos",
    ],
)
def test_what_words_leave_in_doubt_is_never_called_wrong(words):
    assert all(right for _, _, right in facts(words))


@pytest.mark.parametrize(
    ("asked", "language", "expression"),
    [
        ("¿Cuánto suman 26 y 20?", "es", "26 + 20"),
        ("¿cuánto es 26 y 20 juntos?", "es", "26 + 20"),
        ("Suma 26 y 20, ¿cuánto te da?", "es", "26 + 20"),
        ("Una mide 26 cm. La otra mide 20 cm. ¿Cuánto suman las dos?", "es", "26 + 20"),
        ("¿Cuánto le falta a 20 para llegar a 66?", "es", "66 − 20"),
        ("What do 26 and 20 add up to?", "en", "26 + 20"),
        ("One bar is 26 and the other is 20. How long are they together?", "en", "26 + 20"),
        ("How much more does 20 need to get to 66?", "en", "66 − 20"),
    ],
)
def test_a_sum_or_a_difference_asked_with_no_sign_is_at_hand(asked, language, expression):
    checked = claims.check("46", [], [asked], language, last=asked)
    assert [fact.expression for fact in checked.facts] == [expression]
    assert checked.right and checked.direct


@pytest.mark.parametrize(
    "asked",
    [
        "¿Cuánto suman 26 y 20? Son 46.",
        "¿Cuánto suman 26 metros y 20 centímetros?",
        "Suma 26 y 20. Luego réstale 6.",
        "No sumes 26 y 20.",
        "Hay 26 cajas y en cada una 20. ¿Cuánto suman?",
        "Una mide 26 y la otra 20 más. ¿Cuánto suman?",
        "Ana tarda 26 horas y Luis 20. ¿Cuánto tardan juntos?",
        "Compra 26 cuadernos de 20 soles. ¿Cuánto suman?",
        "Una mide 26 y la otra 20. ¿Cuánto mide la más larga?",
    ],
)
def test_two_numbers_that_are_not_plainly_a_sum_are_not_read_as_one(asked):
    assert facts("46", tutors=[asked], last=asked) == []


def test_the_number_of_an_exercise_divides_nothing():
    assert facts("56", tutors=["Ejercicio 5: 7 por 8"]) == [("7 × 8", "56", True)]


@pytest.mark.parametrize(
    ("asked", "words", "language", "line"),
    [
        (BARS, "Veinte.", "es", "Sí, está bien: 9 más 11 es 20."),
        ("What is 9 and 11?", "Twenty.", "en", "Yes, that is right: 9 plus 11 is 20."),
    ],
)
def test_the_confirmation_says_the_sum_in_the_sessions_language(asked, words, language, line):
    checked = claims.check(words, [], [asked], language, last=asked)
    assert claims.confirmation(checked.awaited, language) == line


def test_only_a_result_given_for_the_exercise_posed_is_its_answer():
    checked = claims.check("Veinte.", [], [BARS], "es", last=BARS)
    assert claims.answer_to("9 + 11", checked) == claims.answer_to("11 + 9 = ?", checked) == "20"
    # Another operation that comes to the same, and no arithmetic at all.
    assert claims.answer_to("12 + 8", checked) is None
    assert claims.answer_to("2x + 3 = 11", checked) is None
    # Matched with something said before, it answers another question.
    earlier = claims.check("veinte", ["hice 9 + 11"], [], "es", last="¿Cuánto es 5 por 3?")
    assert earlier.right and claims.answer_to("9 + 11", earlier) is None


async def test_a_reply_that_refuses_a_right_answer_in_words_is_not_said():
    tutor = await tutor_with(SUM)
    model = ScriptedModel(said(AGAIN))

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        await (await tutor.typed("Cuarenta y seis."))

    assert shown(tutor.chat_ctx)[-1] == ("assistant", "Sí, está bien: 26 más 20 es 46.")


async def test_an_exercise_posed_after_its_right_answer_is_checked_with_that_answer():
    checker = ScriptedChecker(posed="Ask it and wait.", judged="It was right.")
    tutor = await tutor_with(BARS, checker=checker)
    turn_ctx, _ = await spoken(tutor, Session(), "Veinte.")
    assert "Right: 9 + 11 = 20." in calls_in(turn_ctx)[-1].output

    told = await tool(tutor, "pose_exercise")({"expression": "9 + 11"})

    assert told == "Ask it and wait. Their answer in this turn, checked: It was right."
    assert checker.calls == [("pose", "9 + 11", None, None), ("answer", "20")]


async def test_another_exercise_with_the_same_result_waits_for_its_own_answer():
    checker = ScriptedChecker(posed="Ask it and wait.", judged="It was right.")
    tutor = await tutor_with(BARS, checker=checker)
    await spoken(tutor, Session(), "Veinte.")

    assert await tool(tutor, "pose_exercise")({"expression": "12 + 8"}) == "Ask it and wait."
    assert checker.calls == [("pose", "12 + 8", None, None)]
