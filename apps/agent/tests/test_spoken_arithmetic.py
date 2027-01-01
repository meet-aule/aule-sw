"""A learner's own arithmetic with its numbers said in words, and sums the
tutor asks with no sign. Every line here is invented.

The recognizer writes "46" or "cuarenta y seis" for the same answer. Read in
digits only, the second was verified by nobody, and the model alone told
children to add again what they had right.
"""

from unittest.mock import AsyncMock

import pytest
from livekit.agents import AgentSession
from test_checks import ScriptedModel, calls, calls_in, said, shown, spoken
from test_own_arithmetic import Unregistered, facts, tutor_with
from test_right_answer import Screen, after
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, tool

from aule_agent import answers, claims
from aule_agent.next_step import LINES
from aule_agent.tutor import OpenExercise, Tutor

SUM = "¿Cuánto es 26 más 20?"
AGAIN = "Revisemos eso con calma. ¿Cuánto es 26 más 20?"
BARS = "Una barra mide 9 y la otra 11. ¿Cuánto suman?"
# Asked of a drawing, with no number in it; and the refusal that names the sum.
TOWER = "¿Cuántas fichas usó la torre?"
TOWER_EN = "How many tiles did the tower use?"
ROWS = "Casi, mira las dos filas. Una tiene 7 y la otra 15. ¿Cuánto suman?"
RIGHT = "Sí, está bien: 7 más 15 es 22."
RIGHT_EN = "Yes, that is right: 7 plus 15 is 22."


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

    said_so = f"Sí, está bien: 26 más 20 es 46. {LINES['es']['unsure'][0]}"
    assert shown(tutor.chat_ctx)[-1] == ("assistant", said_so)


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


def held(words, reply, asked=TOWER, language="es"):
    """What is said in place of ``reply`` to a turn that answers ``asked``,
    None when it is said as written."""
    checked = claims.check(words, [], [asked], language, last=asked, asked=asked)
    assert checked.facts == ()
    refused = claims.contradicts(reply, checked, language)
    return claims.confirmation(refused, language) if refused else None


@pytest.mark.parametrize("words", ["Veintidós.", "22", "Son veintidós, creo.", "Usó 22 fichas."])
@pytest.mark.parametrize(
    "reply",
    [
        ROWS,
        "Casi casi. Una tiene 7 y la otra 15. ¿Cuánto tienen las dos juntas?",
        "Revisemos eso con calma. ¿Cuánto suman 7 y 15?",
        "Dijiste 22. Revisemos: la primera tiene 7 y la segunda 15. ¿Cuánto suman?",
        "Vamos con calma: ¿cuánto es siete más quince?",
        "A ver, sumemos 7 y 15. ¿Cuánto da?",
        "Todavía no. ¿Cuánto es 7 + 15?",
        "Mmm, no son 22. ¿Cuánto es 7 + 15?",
        "No es correcto. Vuelve a sumar siete y quince.",
        "Buen intento. ¿Cuánto es 7 más 15?",
    ],
)
def test_a_reply_that_asks_for_the_sum_they_just_gave_proves_them_right(words, reply):
    assert held(words, reply) == RIGHT


@pytest.mark.parametrize(
    "reply",
    [
        "Almost, check the two rows. One has 7 and the other has 15. What do they add up to?",
        "Not quite. What is 7 plus 15?",
        "Good try! What is seven plus fifteen?",
        "Let's look again, slowly. What is 7 plus 15?",
        "Let's see, let's add 7 and 15. How much is it?",
        "It's not 22. What is 7 + 15?",
    ],
)
def test_so_does_one_in_english(reply):
    assert held("Twenty-two.", reply, TOWER_EN, "en") == RIGHT_EN


def test_a_difference_proves_them_right_too():
    assert held("Ocho", "Casi. ¿Cuánto es 15 menos 7?") == "Sí, está bien: 15 menos 7 es 8."


@pytest.mark.parametrize(
    "reply",
    [
        # No refusal: a new question whose result is the same number.
        "¡Muy bien! Ahora dime, ¿cuánto es 7 más 15?",
        "¡Exacto! Otra: ¿cuánto suman 7 y 15?",
        "¡Qué rápido! A ver, ¿cuánto es 7 más 15?",
        "¿Cuánto es 7 más 15?",
        "Ya casi terminamos. ¿Cuánto es 7 más 15?",
        # They are told right, or go on to something else, whatever else is said.
        "Sí, 22. Revisemos: ¿cuánto es 7 más 15?",
        "¡Bien! Revisemos otra: ¿cuánto es 7 más 15?",
        "Casi. Ahora mira la otra torre: ¿cuánto es 7 más 15?",
        # Another operation, more of it, or a step of a longer one.
        "Casi. ¿Cuánto es 7 más 16?",
        "Casi. ¿Cuánto es 7 más 15 más 4?",
        "Casi. Una tiene 7, otra 15 y otra 4. ¿Cuánto suman?",
        "Casi, te faltó una fila. ¿Cuánto es 7 más 15?",
        "Casi. Primero, ¿cuánto es 7 más 15?",
        "Casi. ¿Cuánto es 7 más 15? Y súmale las de la base.",
        "Casi. ¿Cuánto es 7 más 15? ¿Y con las de la base?",
        "Casi. ¿Cuánto es 7 más 15? ¿Y cuánto es 22 más 4?",
        # Its result is said, or no operation is.
        "Casi. 7 más 15 es 22. ¿Y la base?",
        "Casi, mira las dos filas.",
    ],
)
def test_a_reply_that_may_be_no_refusal_of_their_number_is_said_as_written(reply):
    assert held("Veintidós.", reply) is None


@pytest.mark.parametrize(
    "reply",
    [
        "Great! Now, what is 7 plus 15?",
        "What is 7 plus 15?",
        "We're almost there! What is 7 plus 15?",
        "Right! Let's check: what is 7 plus 15?",
        "Let's see. What is 7 plus 15?",
        "Almost. What is 7 plus 15? Then add the base.",
        "Not quite. What is 7 plus 16?",
    ],
)
def test_neither_is_one_in_english(reply):
    assert held("Twenty-two.", reply, TOWER_EN, "en") is None


@pytest.mark.parametrize(
    ("words", "asked"),
    [
        # Two numbers, or one that is about something else.
        ("Siete y veintidós", TOWER),
        ("Veintidós o veintitrés", TOWER),
        ("22, no, 23", TOWER),
        ("tengo veintidós años", TOWER),
        ("tengo 22 años", TOWER),
        ("Dame veintidós minutos", TOWER),
        ("El ejercicio veintidós", TOWER),
        ("Casi veintidós", TOWER),
        ("No son veintidós", TOWER),
        # One of the two the reply asks to add.
        ("Quince", TOWER),
        # Asked about themselves, or nothing a number answers.
        ("Veintidós", "¿Cuántos años tiene tu mamá?"),
        ("Veintidós", "¿Cómo te fue hoy?"),
        # What was asked had numbers of its own.
        ("Veintidós", "En el reto 3, ¿cuántas fichas usó la torre?"),
    ],
)
def test_a_number_that_may_not_answer_what_was_asked_is_left_to_the_model(words, asked):
    assert held(words, ROWS, asked) is None


# Only the last question counts: what the tutor told before it does not matter.
@pytest.mark.parametrize(
    "asked",
    [
        f"¡Exacto! 6 más 12 es 18. {TOWER}",
        "Tienes razón, son 18. Ahora, ¿cuántas fichas usaron las dos torres juntas?",
        f"¿Cuánto es 6 más 12? Son 18, muy bien. {TOWER}",
        f"¡Eso! Dieciocho. {TOWER} Tómate tu tiempo.",
    ],
)
def test_numbers_told_before_the_last_question_do_not_keep_a_reply_from_proving_it(asked):
    assert held("Veintidós.", ROWS, asked) == RIGHT


@pytest.mark.parametrize(
    "asked",
    [
        # That question names a quantity itself.
        "Muy bien. ¿Cuántas fichas le faltan a la torre para tener 30?",
        "Muy bien. ¿Cuántas fichas usó la torre en tres pisos?",
        # Their number was just told: they may be saying it back.
        f"¡Exacto! 6 más 16 es 22. {TOWER}",
        f"Tienes razón, son veintidós. {TOWER}",
        # An operation was left open, and they may answer that.
        f"¿Cuánto es 6 más 12? Mira la torre. {TOWER}",
        # What was asked last is something else, or nothing.
        f"{TOWER} ¿Y cuántos años tienes?",
        f"{TOWER} ¿Te gusta armar torres?",
        "Mira cuántas fichas usó la torre.",
    ],
)
def test_the_last_question_may_still_leave_their_number_to_the_model(asked):
    checked = claims.check("Veintidós.", [], [asked], "es", last=asked, asked=asked)
    assert not claims.contradicts(ROWS, checked, "es")


def test_with_something_open_no_reply_proves_a_number():
    # ``asked`` is only given when nothing else may be what they answer.
    checked = claims.check("Veintidós.", [], [TOWER], "es", last=TOWER)
    assert checked == claims.Checked() and not claims.contradicts(ROWS, checked, "es")


async def answered(words, *steps, checker=None, show=None, drawn=None, asked=TOWER):
    """What a tutor that ``asked`` said last, and its screen, after the model
    answered ``words`` with ``steps``."""
    screen = Screen()
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 8),
        checker=Unregistered() if checker is None else checker,
        right=screen,
        show=show,
    )
    if drawn is not None:
        await tool(tutor, "show")(drawn)
    await after(tutor, asked)
    async with AgentSession(llm=ScriptedModel(*steps), user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        await (await tutor.typed(words))
    said_last = [item for item in tutor.chat_ctx.items if item.type == "message"][-1]
    return said_last.text_content, screen


async def test_a_reply_that_proves_the_answer_it_refuses_is_not_said():
    line, screen = await answered("Veintidós.", said(ROWS))

    assert line == f"{RIGHT} {LINES['es']['unsure'][0]}"
    # Verified now, it is marked on the screen as any other: once.
    assert len(screen.told) == 1


async def test_it_is_read_whole_before_what_the_drawing_does_not_back_is_left_out():
    bars = [{"label": "Arriba", "value": 6}, {"label": "Abajo", "value": 16}]
    drawn = {"kind": "bar_chart", "bars": bars}
    line, screen = await answered(
        "Veintidós.", said(ROWS), show=AsyncMock(return_value=None), drawn=drawn
    )

    assert line == f"{RIGHT} {LINES['es']['unsure'][0]}" and len(screen.told) == 1


async def test_neither_is_one_after_the_tutor_told_the_result_before_it():
    asked = "Tienes razón, son 18. Ahora, ¿cuántas fichas usaron las dos torres juntas?"
    line, screen = await answered("Veintidós.", said(ROWS), asked=asked)

    assert line == f"{RIGHT} {LINES['es']['unsure'][0]}" and len(screen.told) == 1


async def test_praise_that_goes_on_to_the_same_result_is_said_as_written():
    goes_on = "¡Muy bien! Ahora dime, ¿cuánto es 7 más 15?"
    line, screen = await answered("Veintidós.", said(goes_on))

    assert line == goes_on and screen.told == []


@pytest.mark.parametrize("aside", [False, True])
async def test_the_answer_to_an_exercise_open_is_the_platforms_to_judge(aside):
    checker = ScriptedChecker(exercise=OpenExercise(3, "9 + 13", aside=aside))
    line, screen = await answered("Veintidós.", said(ROWS), checker=checker)

    assert line == ROWS and screen.told == []


async def test_neither_is_one_posed_in_the_same_turn_proved_by_the_reply():
    checker = ScriptedChecker(posed="Ask it and wait.")
    pose = calls("pose_exercise", {"expression": "7 + 15"})
    line, screen = await answered("Veintidós.", pose, said(ROWS), checker=checker)

    assert line == ROWS and screen.told == []


async def test_an_answer_in_words_to_an_exercise_open_goes_to_the_platform_in_digits():
    exercise = OpenExercise(3, "26 + 20")
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=exercise, right=True)
    tutor = await tutor_with(SUM, checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "Son cuarenta y seis.")

    assert checker.calls == [("answer", "46")]
    assert calls_in(turn_ctx)[-1].output == "Correct. Say so."


async def test_a_number_in_words_that_may_be_no_answer_costs_no_try():
    checker = ScriptedChecker(judged="Incorrect.", exercise=OpenExercise(3, "26 + 20"))
    tutor = await tutor_with(SUM, checker=checker)

    for words in ("Tengo ocho años.", "Cuarenta... y seis.", "Cuarenta."):
        await spoken(tutor, Session(), words)

    assert checker.calls == []
