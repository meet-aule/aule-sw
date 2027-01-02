"""A sum told by what they do, «sumo 13 y 18 y me da 31», is read as «13 más 18 son 31»
is: right or wrong. And when its result is the answer and one of its numbers is not one of
those asked, the voice may have lost a digit of it: «sumo 3 y 18 y me da 31» is no wrong
sum then. Every number, name and problem here is invented."""

import time

import pytest
from test_a_misread_bar_is_not_granted import over
from test_a_number_after_that_bar import answered
from test_a_right_sum_of_other_numbers import BESIDE, ONLY_THE_SUM, RIGHT_NOW
from test_a_total_from_monday_to_friday import TEAMS
from test_backing import Model, words
from test_checks import asked, calls_in, spoken, typed
from test_own_arithmetic import told_in, tutor_with
from test_review import reviewing
from test_tutor import ScriptedChecker, Session
from test_written import CAKE, no_wait  # noqa: F401

from aule_agent import claims
from aule_agent.next_step import LINES
from aule_agent.review import Question
from aule_agent.tutor import RIGHT_IN_THE_EXAM, OpenExercise

RIGHT = [
    ("es", "Sumo 13 y 18 y me da 31", "13 + 18 = 31"),
    ("es", "Sumo 13 y 18 y me da 31, ¿no?", "13 + 18 = 31"),
    ("es", "sumo trece y dieciocho y me da treinta y uno", "13 + 18 = 31"),
    ("es", "Sumé 13 y 18. Me salió 31.", "13 + 18 = 31"),
    ("es", "sumando 13 y 18 me sale 31", "13 + 18 = 31"),
    ("es", "si sumo 13 y 18 son 31", "13 + 18 = 31"),
    ("es", "sumo 13, 18 y 4 y me da 35", "13 + 18 + 4 = 35"),
    ("es", "sumo los dos números, 13 y 18, y me da 31", "13 + 18 = 31"),
    ("es", "junto 13 latas y 18 latas y son 31 latas", "13 + 18 = 31"),
    ("es", "sumo 13 manzanas y 18 peras y me da 31 frutas", "13 + 18 = 31"),
    ("es", "le sumo 18 a 13 y me da 31", "13 + 18 = 31"),
    ("es", "a 13 le sumo 18 y es 31", "13 + 18 = 31"),
    ("es", "a 17 le quito 6 y me quedan 11", "17 − 6 = 11"),
    ("es", "le quito 6 a 17 y me da 11", "17 − 6 = 11"),
    ("es", "si a los 17 caramelos les quito 6 me quedan 11", "17 − 6 = 11"),
    ("es", "de 17 resto 6 y da 11", "17 − 6 = 11"),
    ("es", "multiplico 6 por 7 y me da 42", "6 × 7 = 42"),
    ("es", "multiplico 6 y 7 y es 42", "6 × 7 = 42"),
    ("es", "divido 24 entre 6 y me sale 4", "24 ÷ 6 = 4"),
    ("es", "sumo S/ 3,80 y S/ 1,60 y me da S/ 5,40", "3,80 + 1,60 = 5,40"),
    ("es", "sumo 1/5 y 3/5 y me da 4/5", "1/5 + 3/5 = 4/5"),
    ("en", "I add 13 and 18 and get 31", "13 + 18 = 31"),
    ("en", "I added thirteen and eighteen and I got thirty-one", "13 + 18 = 31"),
    ("en", "if I add 13 and 18 it's 31, right?", "13 + 18 = 31"),
    ("en", "I add 13, 18 and 4 and get 35", "13 + 18 + 4 = 35"),
    ("en", "I add 18 to 13 and that makes 31", "13 + 18 = 31"),
    ("en", "I took 6 from 17 and got 11", "17 − 6 = 11"),
    ("en", "I take 6 away from 17 and get 11", "17 − 6 = 11"),
    ("en", "from 17 I take 6 and get 11", "17 − 6 = 11"),
    ("en", "I multiply 6 by 7 and get 42", "6 × 7 = 42"),
    ("en", "I divided 24 by 6 and got 4", "24 ÷ 6 = 4"),
]
WRONG = [
    ("es", "Sumo 3 y 18 y me da 31", "3 + 18 = 31"),
    ("es", "sumo tres y dieciocho y me da treinta y uno", "3 + 18 = 31"),
    ("es", "sumo 13, 18 y 4 y me sale 36", "13 + 18 + 4 = 36"),
    ("es", "le quito 6 a 17 y me da 12", "17 − 6 = 12"),
    ("es", "a 17 le quito 6 y me quedan 12", "17 − 6 = 12"),
    ("es", "multiplico 6 por 7 y son 43", "6 × 7 = 43"),
    ("es", "divido 24 entre 6 y me da 5", "24 ÷ 6 = 5"),
    ("en", "I add 3 and 18 and get 31", "3 + 18 = 31"),
    ("en", "I took 6 from 17 and got 12", "17 − 6 = 12"),
    ("en", "I multiply 6 by 7 and get 43", "6 × 7 = 43"),
    ("en", "I divided 24 by 6 and got 5", "24 ÷ 6 = 5"),
]


def read(said, language):
    """What is told right and wrong of a turn, with nothing asked at hand."""
    checked = claims.check(said, [], [], language)
    return [(f"{fact.expression} = {fact.said}", fact.right) for fact in checked.facts]


# Regression: in a class by voice nothing of a right one was read, and the tutor told the
# student that they had added another number.
@pytest.mark.parametrize(
    ("language", "said", "told", "right"),
    [*((*one, True) for one in RIGHT), *((*one, False) for one in WRONG)],
)
def test_it_is_read_with_the_operation_it_shows(language, said, told, right):
    assert read(said, language) == [(told, right)]


def test_each_of_two_steps_is_read_by_itself():
    said = "sumo 7 y 9 y me da 16 y sumo 16 y 4 y me da 21"
    assert read(said, "es") == [("7 + 9 = 16", True), ("16 + 4 = 21", False)]


@pytest.mark.parametrize(
    ("language", "said"),
    [
        # A plan, or a question about what to do.
        *(("es", said) for said in ("sumo 13 y 18", "¿sumo 13 y 18?", "voy a sumar 13 y 18")),
        ("es", "¿Sumo 13 y 18? Me da 31"),
        *(("en", said) for said in ("I add 13 and 18", "do I add 13 and 18?")),
        # Denied, or done in the place of something else.
        ("es", "no sumo 13 y 18 y me da 31"),
        ("es", "sumo 13 y 18 y no me da 31"),
        ("es", "en vez de sumar 13 y 18 me da 31"),
        ("en", "I don't add 13 and 18 and get 31"),
        ("en", "I add 13 and 18 and don't get 31"),
        # Numbers of two steps.
        ("es", "sumo 13 y 18 y después le quito 5 y me da 26"),
        ("es", "sumo 13 y 18, 3 y 4 y me da 7"),
        ("es", "a 17 le quito 6 y 2 y me da 9"),
        ("es", "multiplico 6 por 7 y sumo 2 y me da 44"),
        ("en", "I add 13 and 18 then take 5 and get 26"),
        # Near it, or the beginning of something else.
        ("es", "sumo 13 y 18 y me da casi 31"),
        ("es", "sumo 13 y 18 y me da más de 30"),
        ("es", "sumo 13 y 18 y me da 31 %"),
        ("en", "I add 13 and 18 and get about 31"),
        # How many of each, or two measures: 13 and 18 are not all of it.
        ("es", "sumo 3 veces 5 y me da 15"),
        ("es", "junto 3 bolsas de 5 caramelos y son 15"),
        ("es", "junto 3 bolsas y 5 caramelos y son 15"),
        ("es", "sumo 4 decenas y 5 unidades y me da 45"),
        ("es", "sumo 4 soles y 50 céntimos y me da 4,50"),
        ("es", "sumo 1 metro y 50 centímetros y me da 51"),
        ("en", "I add 4 dollars and 50 cents and get 54"),
        # It may be one number, or three.
        ("es", "sumo 1 y 1/2 y 3 y me da 5"),
        ("es", "sumo 4,5 y 6 y me da 15"),
        ("es", "sumo los 2, 4 y 5, y me da 9"),
    ],
)
def test_what_tells_no_such_sum_is_not_read(language, said):
    assert read(said, language) == []


@pytest.mark.parametrize("join", [" y ", ", ", " más "])
@pytest.mark.parametrize("end", ["me da 300", "no sé cuánto da"])
def test_a_turn_with_many_numbers_is_read_at_once(join, end):
    started = time.perf_counter()
    for begins in ("Sumo ", "le quito 5 a ", "a 12 le quito "):
        claims.check(f"{begins}{join.join(['5'] * 60)} y {end}", [], [], "es")
    assert time.perf_counter() - started < 1


# --- a number that may have been heard wrong -----------------------------------------

# Theirs is 13 + 18: the voice lost the 1 of the 13.
HEARD = {"es": "Sumo 3 y 18 y me da 31", "en": "I add 3 and 18 and get 31"}
ASKS = {"es": "¿Cuánto es 13 más 18?", "en": "What is 13 plus 18?"}
ASKS_OTHERS = {"es": "¿Cuánto es 7 más 16?", "en": "What is 7 plus 16?"}
ASKS_NOTHING = {"es": "Muy bien. Sigue tú.", "en": "Good. Your turn."}
STORY = {
    "es": "Leo tenía 13 canicas y ganó 18. ¿Cuántas canicas tiene ahora?",
    "en": "Leo had 13 marbles and won 18. How many marbles does he have now?",
}
IN_ALL = {
    "es": "Juntó 13 latas el lunes y 18 el martes. ¿Cuántas latas tiene en total?",
    "en": "Ana got 13 cans on Monday and 18 on Tuesday. How many cans is that in all?",
}
APPROVED = {"es": "¡Sí, 31 está bien!", "en": "Yes, 31 is right!"}
NOTE = "One number of their sum may have been heard wrong: say nothing of it."
LANGUAGES = pytest.mark.parametrize("language", ["es", "en"])


async def told_of(said, *lines, language, **options):
    """What the model reads of a spoken turn, after what was said before it."""
    tutor = await tutor_with(*lines, language=language, **options)
    turn_ctx, _ = await spoken(tutor, Session(), said)
    return told_in(turn_ctx)


# 1. The result is the answer: one number is off, and may have been heard so.
@LANGUAGES
@pytest.mark.parametrize("line", [ASKS, STORY, IN_ALL])
async def test_a_right_answer_is_told_right_whatever_was_heard_of_one_number(language, line):
    told = await told_of(HEARD[language], line[language], language=language)

    assert "Right: 13 + 18 = 31." in told and RIGHT_NOW in told
    assert told.endswith(NOTE) and "Wrong" not in told


# 2. It is not the answer to what was asked, or nothing was: wrong as any other.
@LANGUAGES
@pytest.mark.parametrize("line", [ASKS_OTHERS, ASKS_NOTHING])
async def test_with_another_answer_or_none_asked_it_is_a_wrong_sum(language, line):
    told = await told_of(HEARD[language], line[language], language=language)

    assert "Wrong: 3 + 18 = 31." in told
    assert "Right" not in told and "heard wrong" not in told


# 3. The sum is right, and it is not the one asked.
@LANGUAGES
async def test_a_right_sum_that_does_not_answer_is_told_as_today(language):
    said = HEARD[language].replace("31", "21")

    told = await told_of(said, ASKS[language], language=language)
    assert "Right: 3 + 18 = 21." in told and ONLY_THE_SUM in told and "heard" not in told

    told = await told_of(said, IN_ALL[language], language=language)
    assert f"{BESIDE} 13 and 18, not about 3" in told and "heard" not in told


@LANGUAGES
async def test_with_every_number_heard_right_there_is_no_note(language):
    well = HEARD[language].replace("3 ", "13 ", 1)
    told = await told_of(well, ASKS[language], language=language)
    assert "Right: 13 + 18 = 31." in told and "heard" not in told


@LANGUAGES
async def test_after_the_platforms_verdict_the_sum_is_not_told_wrong(language):
    of_it = OpenExercise(7, "13 + 18")
    checker = ScriptedChecker(judged="Correct.", exercise=of_it, right=True)
    line = STORY[language]
    told = await told_of(HEARD[language], line, language=language, checker=checker)
    assert told == f"Correct. {NOTE}"

    # Nothing says right or wrong of a question that finds the level.
    checker.exercise = OpenExercise(7, "13 + 18", probe=True)
    told = await told_of(HEARD[language], line, language=language, checker=checker)
    assert told == "Correct."


@LANGUAGES
async def test_so_it_is_of_the_exams_question(language):
    question = Question(2, STORY[language], "31", ("31", "21", "5"))
    tutor, _, marked = reviewing(question, CAKE, checker=ScriptedChecker(), language=language)

    await spoken(tutor, Session(), HEARD[language])

    assert calls_in(tutor.chat_ctx)[-1].output == f"{RIGHT_IN_THE_EXAM} {NOTE}"
    assert len(marked) == 1


@LANGUAGES
async def test_so_it_is_of_the_bars_that_a_question_names(language):
    # On Thursday one team has 8 and the other 7.
    line, said, reply = {
        "es": (
            "¿Cuántas latas juntaron en total los dos equipos el jueves?",
            "Sumo 3 y 7 y me da 15",
            "¡Sí, 15 está bien!",
        ),
        "en": (
            "How many cans did the two teams collect in all on Thursday?",
            "I add 3 and 7 and get 15",
            "Yes, 15 is right!",
        ),
    }[language]
    tutor = await over(TEAMS[language], line, language=language)
    model = Model(reply)

    heard, told = await answered(tutor, model, said)

    assert "Right: 8 + 7 = 15." in told and RIGHT_NOW in told and told.endswith(NOTE)
    # Nor is the reply that says so taken for one that approves a wrong sum: it is said,
    # with what comes next after it, which it did not ask.
    assert (heard, len(model.asked)) == (f"{reply} {LINES[language]['unsure'][0]}", 1)


@LANGUAGES
async def test_the_tutor_may_say_that_it_is_right_then_and_later(language):
    tutor = await tutor_with(STORY[language], language=language)
    for said in (HEARD[language], {"es": "¿seguro?", "en": "are you sure?"}[language]):
        model = Model(APPROVED[language])
        heard = words(await asked(tutor, Session(), model, said))
        assert heard.startswith(APPROVED[language])
        assert len(model.asked) == 1


@LANGUAGES
async def test_what_they_type_was_not_heard(language):
    tutor = await tutor_with(ASKS[language], language=language)
    await typed(tutor, Session(), HEARD[language])
    assert "heard" not in " ".join(
        item.output for item in calls_in(tutor.chat_ctx) if item.type == "function_call_output"
    )


@pytest.mark.parametrize(
    ("said", "line", "meant"),
    [
        ("le quito 6 a 7 y me da 11", "¿Cuánto es 17 menos 6?", "17 − 6"),
        ("multiplico 6 por 17 y me da 42", "¿Cuánto es 6 por 7?", "6 × 7"),
        ("sumo 7 y 7 y 17 y me da 21", "¿Cuánto es 3 por 7?", "7 + 7 + 7"),
        ("divido 4 entre 6 y me da 4", "¿Cuánto es 24 entre 6?", "24 ÷ 6"),
        ("3 más 18 son 31", "¿Cuánto es 13 más 18?", "13 + 18"),
        # Two numbers are off, or only the result is.
        ("sumo 3 y 8 y me da 31", "¿Cuánto es 13 más 18?", None),
        ("sumo 13 y 18 y me da 41", "¿Cuánto es 13 más 18?", None),
        # Both are of what was asked: it is the operation that is not.
        ("sumo 3 y 7 y me da 21", "¿Cuánto es 3 por 7?", None),
        # Which of two sums is off is not plain.
        ("sumo 3 y 18 y me da 31, y 31 más 5 son 36", "¿Cuánto es 13 más 18?", None),
    ],
)
def test_it_is_the_one_number_with_which_they_are_right(said, line, meant):
    found = claims.misheard(said, [], line, "es")
    if meant is None:
        assert found is None
    else:
        [fact] = claims.check(found, [], [], "es").facts
        assert (fact.expression, fact.right) == (meant, True)
