"""A right step beside a last result that nothing verified. Of «3 más 1 son 4, entonces
4,40» code verifies the 4, and the note said only that it was right: the model told the
student that 4,40 was. The note names that result now, and leaves every other turn as it
was, word for word. Every price, name and number here is invented."""

import pytest
from test_a_right_sum_of_other_numbers import checked
from test_checks import calls_in, spoken, the_tutor_said
from test_review import reviewing
from test_tutor import ScriptedChecker, Session

from aule_agent import claims
from aule_agent.review import Question

SHOP = "Un cuaderno cuesta S/ 3,80 y un lápiz, S/ 1,60. ¿Cuánto cuestan los dos?"
SHOP_IN_ENGLISH = "A notebook costs $3.80 and a pencil, $1.60. How much do they cost together?"
CHANGE = "Pagas con S/ 20 algo que cuesta S/ 13,70. ¿Cuánto te queda?"
CAPS = "En una caja hay 27 tapas y en otra hay 18. ¿Cuántas tapas hay en total?"
CAPS_IN_ENGLISH = "One box has 27 caps and another has 18. How many caps are there in all?"
SUM, SUM_IN_ENGLISH = "¿Cuánto es 27 más 18?", "What is 27 plus 18?"
QUARTERS, QUARTERS_IN_ENGLISH = "¿Cuánto es 3/4 más 1/4?", "What is 3/4 plus 1/4?"

VERIFIED = "Verified in code, exactly."
IT_ANSWERS = (
    "If that is what they are answering, tell them now that it is right; "
    "do not ask them to work it out again."
)
ONLY_THE_SUM = (
    "Only the sum was checked, not whether it answers you. If those are the numbers and the "
    "operation you asked for, or a sum of their own, tell them now that it is right; do not ask "
    "them to work it out again. If not, say that the sum is right, never that the answer is."
)
A_WRONG_ONE = (
    "Point them at the first wrong one without saying its result; do not question the right ones."
)


def not_checked(answer):
    return f" Their answer, {answer}, was not checked: work it out before you say right or wrong."


@pytest.mark.parametrize(
    ("line", "turn", "answer"),
    [
        # Prices: wrong, and right by steps that code does not join.
        (SHOP, "3 más 1 son 4, entonces 4,40", "4,40"),
        (SHOP, "3 más 1 son 4 y 80 más 60 es 140, entonces los dos cuestan S/ 4,40", "4,40"),
        (SHOP, "3 más 1 son 4 y 80 más 60 es 140, entonces 5,40", "5,40"),
        (SHOP, "Tres más uno son cuatro, entonces son cuatro soles con cuarenta", "4,40"),
        (SHOP, "3 más 1 son 4, entonces 4 con 40", "4,40"),
        (SHOP, "3 más 1 son 4, ¿entonces sale 4,40?", "4,40"),
        (SHOP, "3 más 1 son 4, entonces S/4,40", "4,40"),
        # As a price is said, and as a transcript may write it.
        (SHOP, "Tres más uno son cuatro, entonces cuatro cuarenta", "4,40"),
        (SHOP, "3 más 1 son 4, entonces cuestan cuatro cuarenta y cinco", "4,45"),
        (SHOP, "3 más 1 son 4, entonces 4 40", "4,40"),
        (SHOP, "3 más 1 son 4, entonces 4:40", "4,40"),
        (SHOP, "3 más 1 son 4, y quedan 40 céntimos, 4 soles 40", "4,40"),
        (CHANGE, "20 menos 13 son 7, entonces me queda 6,30", "6,30"),
        # Whole numbers.
        (SUM, "20 más 10 son 30, entonces 42", "42"),
        (CAPS, "7 más 8 son 15, entonces hay 35 tapas en total", "35"),
        (CAPS, "7 más 8 son 15, sumo todo y me da 35", "35"),
        (CAPS, "Son 35, porque 7 más 8 son 15", "35"),
        (CAPS, "Siete más ocho son quince, entonces son treinta y cinco", "35"),
        # Fractions.
        (QUARTERS, "3 más 1 son 4, entonces 4/8", "4/8"),
        (QUARTERS, "1/4 más 1/4 es 2/4, entonces 3/4", "3/4"),
        (QUARTERS, "1/4 más 1/4 es 2/4, entonces 1 y 1/4", "1 y 1/4"),
    ],
)
async def test_a_last_result_that_nothing_verified_is_named(line, turn, answer):
    told, marks = await checked(turn, line, drawn=None)

    assert told.startswith(f"{VERIFIED} Right: ") and marks == 0
    assert told.endswith(not_checked(answer))


@pytest.mark.parametrize(
    ("line", "turn", "answer"),
    [
        (SHOP_IN_ENGLISH, "3 plus 1 is 4, so 4.40", "4.40"),
        (SHOP_IN_ENGLISH, "3 plus 1 is 4 and 80 plus 60 is 140, so they cost $4.40", "4.40"),
        (SHOP_IN_ENGLISH, "Three plus one is four, so four dollars and forty cents", "4.40"),
        (SHOP_IN_ENGLISH, "3 plus 1 is 4, so they're 4.40 in all", "4.40"),
        (SHOP_IN_ENGLISH, "Three plus one is four, so four forty-five", "4.45"),
        (SHOP_IN_ENGLISH, "3 plus 1 is 4, so it's 4:40", "4.40"),
        (SUM_IN_ENGLISH, "20 plus 10 is 30, so it's 42", "42"),
        (SUM_IN_ENGLISH, "20 plus 10 is 30, then I added it all and got 42", "42"),
        (CAPS_IN_ENGLISH, "7 plus 8 is 15, so there are 35 caps in all", "35"),
        (CAPS_IN_ENGLISH, "It's 35, because 7 plus 8 is 15", "35"),
        (QUARTERS_IN_ENGLISH, "3 plus 1 is 4, so 4/8", "4/8"),
    ],
)
async def test_it_is_named_in_english(line, turn, answer):
    told, marks = await checked(turn, line, drawn=None, language="en")

    assert told.startswith(f"{VERIFIED} Right: ") and marks == 0
    assert told.endswith(not_checked(answer))


@pytest.mark.parametrize(
    ("line", "turn", "answer", "language"),
    [
        (SHOP, "3 más 1 son 4, y 80 más 60 es 40, entonces 4,40", "4,40", "es"),
        # As children say it.
        (SHOP, "3 más 1 son 4, y 80 más 60 es 40 céntimos, entonces 4,40", "4,40", "es"),
        (SHOP, "3 más 1 son 4, y 80 y 60 son 40, entonces 4,40", "4,40", "es"),
        (SHOP, "3 más 1 son 4, 80 y 60 son 40, entonces 4,40", "4,40", "es"),
        (SHOP, "3 más 1 son 4, y ochenta y sesenta son cuarenta céntimos, 4,40", "4,40", "es"),
        (SHOP_IN_ENGLISH, "3 plus 1 is 4, and 80 plus 60 is 40, so 4.40", "4.40", "en"),
        (SHOP_IN_ENGLISH, "3 plus 1 is 4, and 80 plus 60 is 40 cents, so 4.40", "4.40", "en"),
        (SHOP_IN_ENGLISH, "3 plus 1 is 4, and 80 and 60 is 40, so 4.40", "4.40", "en"),
    ],
)
async def test_a_wrong_step_is_still_told_first(line, turn, answer, language):
    told, _ = await checked(turn, line, drawn=None, language=language)

    assert told == (
        f"{VERIFIED} Right: 3 + 1 = 4. Wrong: 80 + 60 = 40. {A_WRONG_ONE}{not_checked(answer)}"
    )


@pytest.mark.parametrize(
    ("line", "turn", "right", "then", "language"),
    [
        # What they give as the answer is what was verified.
        (SUM, "27 más 18 son 45", "27 + 18 = 45", IT_ANSWERS, "es"),
        (SUM, "27 más 18 son 45, entonces 45", "27 + 18 = 45", IT_ANSWERS, "es"),
        (SUM_IN_ENGLISH, "27 plus 18 is 45, so 45", "27 + 18 = 45", IT_ANSWERS, "en"),
        (SHOP, "3,80 más 1,60 es 5,40", "3,80 + 1,60 = 5,40", ONLY_THE_SUM, "es"),
        (SHOP, "3,80 más 1,60 es 5,40, entonces 5,40", "3,80 + 1,60 = 5,40", ONLY_THE_SUM, "es"),
        (
            SHOP,
            "3,80 más 1,60 es 5,40, entonces 5 soles con 40",
            "3,80 + 1,60 = 5,40",
            ONLY_THE_SUM,
            "es",
        ),
        (
            QUARTERS,
            "3/4 más 1/4 es 4/4, entonces 1",
            "3/4 + 1/4 = 4/4; 3/4 + 1/4 = 1",
            IT_ANSWERS,
            "es",
        ),
        (
            "¿Cuánto le falta a 7 para llegar a 12?",
            "7 más 5 son 12, entonces 5",
            "7 + 5 = 12; 12 − 7 = 5",
            IT_ANSWERS,
            "es",
        ),
        (
            SHOP,
            "3,80 más 1,60 es 5,40, entonces cinco cuarenta",
            "3,80 + 1,60 = 5,40",
            ONLY_THE_SUM,
            "es",
        ),
        # An hour, or two numbers, when nothing was asked of prices.
        (SUM, "20 más 10 son 30, entonces 4:40", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (CAPS, "20 más 10 son 30, entonces cuatro cuarenta", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        # A step, and no answer yet.
        (SUM, "20 más 10 son 30", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (SUM_IN_ENGLISH, "20 plus 10 is 30", "20 + 10 = 30", ONLY_THE_SUM, "en"),
        # Another number, and no result of theirs.
        (SUM, "20 más 10 son 30 y llevo 1", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (CAPS, "20 más 10 son 30. 9, 18", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (SUM, "20 más 10 son 30. ¿Y la 3?", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (SUM, "20 más 10 son 30 y mi hermano tiene 8", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (SUM, "20 más 10 son 30, dame 2 minutos", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (SUM, "Ya hice la 5. 20 más 10 son 30", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (SUM_IN_ENGLISH, "20 plus 10 is 30, give me 2 minutes", "20 + 10 = 30", ONLY_THE_SUM, "en"),
        (CAPS, "27 tapas. 20 más 10 son 30", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        # Nor one that they do not stand by.
        (SUM, "20 más 10 son 30, entonces 42 o 43", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (SUM, "20 más 10 son 30, entonces casi 42", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (SUM, "20 más 10 son 30, entonces no son 42", "20 + 10 = 30", ONLY_THE_SUM, "es"),
        (
            SUM,
            "20 más 10 son 30, entonces 42, no, me equivoqué",
            "20 + 10 = 30",
            ONLY_THE_SUM,
            "es",
        ),
    ],
)
async def test_any_other_note_stays_word_for_word(line, turn, right, then, language):
    told, _ = await checked(turn, line, drawn=None, language=language)

    assert told == f"{VERIFIED} Right: {right}. {then}"


@pytest.mark.parametrize(
    ("turn", "language"),
    [
        # The sol is there, or carried.
        ("80 más 60 es 40 céntimos y un sol", "es"),
        ("80 más 60 es 1 sol con 40 céntimos", "es"),
        ("80 más 60 es 40 céntimos y llevo 1", "es"),
        ("80 más 60 son 40 céntimos, 3 más 1 son 4 y 1 son 5, entonces 5,40", "es"),
        ("80 y 60 son 40 y me llevo 1", "es"),
        ("80 plus 60 is 40 cents, carry the 1", "en"),
        ("80 and 60 is 40 cents and a dollar", "en"),
        # A sol less 70 céntimos.
        ("1 menos 70 es 30 céntimos", "es"),
        # No sum, or not surely one.
        ("12 y 5 son 7", "es"),
        ("70 y 50 son 20", "es"),
        ("el promedio de 5 y 15 es 10", "es"),
        ("the GCD of 9 and 2 is 1", "en"),
        ("20, 7 y 8 son 5", "es"),
        ("3 y 5 son 2 números", "es"),
        ("27 y 36 son 9 veces", "es"),
        ("10, 80 y 60 son 40", "es"),
    ],
)
def test_what_may_be_right_is_not_called_wrong(turn, language):
    checked = claims.check(turn, [], [], language)

    assert all(fact.right for fact in (*checked.facts, *checked.unsure))


async def test_a_right_sum_said_with_and_is_not_taken_for_their_answer():
    told, _ = await checked("3 más 1 son 4 y 80 y 60 son 140", SHOP, drawn=None)

    assert told == f"{VERIFIED} Right: 3 + 1 = 4. {ONLY_THE_SUM}"


async def test_a_wrong_result_said_again_is_told_once():
    told, _ = await checked("27 más 18 son 42, entonces 42", SUM, drawn=None)

    assert told == f"{VERIFIED} Wrong: 27 + 18 = 42. {A_WRONG_ONE}"


def test_the_answer_to_the_exercise_open_is_the_platforms_to_judge():
    turn, asked = "20 más 10 son 30, entonces 42", [SUM]

    assert claims.check(turn, [], asked, "es").last == "42"
    assert claims.check(turn, [], asked, "es", leave="27 + 18").last == ""


# --- in a session over their exam ---------------------------------------------------

RULER = Question(
    4, "Una regla cuesta S/ 12,40 y un borrador, S/ 3,25. ¿Cuánto cuestan?", "S/ 15,65"
)
RULER_IN_ENGLISH = Question(
    4, "A ruler costs $12.40 and an eraser, $3.25. How much do they cost?", "$15.65"
)
NEXT_ONE = Question(9, "¿Cuánto es 6 por 3?", "18")
MAY_BE_A_STEP = "Say that it answers exam question 4 only if it does: it may be just a step."


async def in_the_exam(*turns, questions, language="es"):
    """What the model reads of the last of ``turns`` in a session over an exam: each is what
    the tutor said before it, "" when it only put the question, and what the student says."""
    tutor, _, marked = reviewing(*questions, checker=ScriptedChecker(), language=language)
    for line, said in turns:
        if line:
            await the_tutor_said(tutor, line)
        before = len(marked)
        turn_ctx, message = await spoken(tutor, Session(), said)
        made = calls_in(turn_ctx)
        turn_ctx.items.append(message)
        await tutor.update_chat_ctx(turn_ctx)
    return made[-1].output, len(marked) - before


@pytest.mark.parametrize(
    ("question", "said", "answer", "language"),
    [
        (RULER, "12 más 3 son 15, entonces 15,55", "15,55", "es"),
        (RULER, "Doce más tres son quince, entonces quince cincuenta y cinco", "15,55", "es"),
        (RULER_IN_ENGLISH, "12 plus 3 is 15, so 15.55", "15.55", "en"),
    ],
)
async def test_over_the_exams_own_question_the_answer_is_named_too(
    question, said, answer, language
):
    told, marks = await in_the_exam(("", said), questions=(question,), language=language)

    assert told == (
        f"{VERIFIED} Right: 12 + 3 = 15. {IT_ANSWERS} {MAY_BE_A_STEP}{not_checked(answer)}"
    )
    assert marks == 0


@pytest.mark.parametrize("questions", [(RULER,), (RULER, NEXT_ONE)])
async def test_the_answer_that_the_sheet_finds_right_was_checked(questions):
    told, marks = await in_the_exam(("", "12 más 3 son 15, entonces 15,65"), questions=questions)

    assert "was not checked" not in told and marks == 1


@pytest.mark.parametrize("questions", [(RULER,), (RULER, NEXT_ONE)])
@pytest.mark.parametrize("answer", ["4,40", "5,40"])
async def test_a_problem_of_the_tutors_own_after_it_is_told_as_any_other(questions, answer):
    told, marks = await in_the_exam(
        ("", "15,65"),
        (
            f"¡Muy bien, es correcto! Ahora uno parecido. {SHOP}",
            f"3 más 1 son 4, entonces {answer}",
        ),
        questions=questions,
    )

    assert told.startswith(f"{VERIFIED} Right: 3 + 1 = 4.") and marks == 0
    assert told.endswith(not_checked(answer))


async def test_an_answer_that_was_verified_is_not_named_there_either():
    told, _ = await in_the_exam(
        ("", "15,65"),
        (f"¡Muy bien, es correcto! Ahora uno parecido. {SHOP}", "3,80 más 1,60 es 5,40"),
        questions=(RULER,),
    )

    assert told.startswith(f"{VERIFIED} Right: 3,80 + 1,60 = 5,40.")
    assert "was not checked" not in told
