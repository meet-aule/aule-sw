"""The platform's verdict is of the exercise it has open. The tutor may ask another one aloud
without posing it, and then the answer is to that one: it was judged against the exercise before,
and a right answer was told to be wrong. Every number and problem here is invented."""

import pytest
from livekit.agents import llm
from test_checks import calls_in, spoken
from test_own_arithmetic import tutor_with
from test_tutor import ScriptedChecker, Session, tool

from aule_agent import board_refresh, claims
from aule_agent.replies import REPLIES
from aule_agent.tutor import UNCHECKED, OpenExercise

WRONG = "Incorrect. Give one hint."
OPEN = OpenExercise(7, "24 ÷ 8")
ORDER = OpenExercise(7, "25 + 3 * 2")
ASKED = {"es": "¿Cuánto es 24 entre 8?", "en": "What is 24 divided by 8?"}
SQUARE = {
    "es": "¡Bien! Si un cuadrado tiene un lado de 6 cm, ¿cuánto mide su perímetro?",
    "en": "Nice! If a square has a side of 6 cm, what is its perimeter?",
}
SIDES = {
    "es": "Casi. ¿Cuántos lados iguales tiene un cuadrado?",
    "en": "Almost. How many equal sides does a square have?",
}
FOUR_SIDES = {
    "es": "ah, sumé solo 2 lados. entonces 6+6+6+6 = 24 cm",
    "en": "oh, I only added 2 sides. so 6+6+6+6 = 24 cm",
}


class Marks(ScriptedChecker):
    """A platform that finds every answer wrong, as it did."""

    wrong = True

    def __init__(self, exercise=OPEN, judged=WRONG, **more):
        super().__init__(judged=judged, exercise=exercise, **more)


async def checked(said, *lines, language="es", exercise=OPEN, passed=None, judged=WRONG):
    """What the model reads when it checks ``said`` after these ``lines``, the tutor's first,
    and what the platform was asked."""
    checker = Marks(exercise, judged)
    tutor = await tutor_with(*lines, checker=checker, language=language)
    turn_ctx, _ = await spoken(tutor, Session(), said)
    in_code = [item.output for item in calls_in(turn_ctx) if item.type == "function_call_output"]
    told = await tool(tutor, "check_answer")({"said": passed or said})
    return told, in_code, checker.calls


# --- another exercise asked aloud ------------------------------------------------------


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("passed", [None, "24", "24 cm"])
@pytest.mark.parametrize("turns", ["at once", "after a hint"])
async def test_a_right_sum_is_not_judged_against_the_exercise_before(
    language, passed, turns, caplog
):
    caplog.set_level("INFO")
    lines = [ASKED[language], "3", SQUARE[language]]
    if turns == "after a hint":
        # The hint has no number: it goes on with the square all the same.
        lines += ["12", SIDES[language]]

    told, in_code, asked = await checked(
        FOUR_SIDES[language], *lines, language=language, passed=passed
    )

    assert asked == [] and "wrong answer told" not in caplog.text
    assert "Right: 6 + 6 + 6 + 6 = 24." in told and "Wrong" not in told
    # Code had told the model so before it asked.
    assert in_code == [told]


# Regression: #973. #970 and #971 together: the line said in place of a held reply goes
# «back to the exercise», and that was read as the one left open before.
@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("heard", [{}, {"es": "Vamos bien. ", "en": "Good so far. "}])
@pytest.mark.parametrize("turns", ["at once", "after a hint"])
async def test_the_line_of_a_held_reply_goes_back_to_the_exercise_asked_last(
    language, heard, turns
):
    # What of that reply was heard before it was held comes first.
    line = heard.get(language, "") + REPLIES["redirect"][language]
    lines = [ASKED[language], "3", SQUARE[language], "12", line]
    if turns == "after a hint":
        lines += ["Mmm.", SIDES[language]]

    told, _, asked = await checked(FOUR_SIDES[language], *lines, language=language)

    assert asked == [] and "Wrong" not in told and WRONG not in told


@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_number_alone_gets_no_verdict(language):
    lines = (ASKED[language], "3", SQUARE[language], "12", SIDES[language])
    assert await checked("24", *lines, language=language) == (UNCHECKED, [], [])


@pytest.mark.parametrize(
    ("language", "asks", "said", "right"),
    [
        ("es", "Ahora otra: ¿cuánto es 7 por 6?", "42", "7 × 6 = 42"),
        ("en", "Now another one: what is 7 times 6?", "42", "7 × 6 = 42"),
        (
            "es",
            "Luis tiene 5 cajas con 6 lápices cada una. ¿Cuántos lápices tiene?",
            "5 por 6 son 30",
            "5 × 6 = 30",
        ),
        (
            "en",
            "Now 5 boxes have 6 pencils each. How many pencils are there?",
            "5 times 6 is 30",
            "5 × 6 = 30",
        ),
    ],
)
async def test_nor_is_the_answer_to_a_computation_or_a_story(language, asks, said, right):
    told, _, asked = await checked(said, ASKED[language], "3", asks, language=language)
    assert asked == [] and f"Right: {right}." in told


async def test_a_wrong_sum_is_told_by_what_code_reads_of_it():
    told, _, asked = await checked("6+6+6+6 = 20", ASKED["es"], "3", SQUARE["es"])
    assert asked == [] and "Wrong: 6 + 6 + 6 + 6 = 20." in told


async def test_a_number_the_two_exercises_share_does_not_make_them_one():
    # 24 ÷ 6 and a square of side 6, whose perimeter is 24.
    told, _, asked = await checked(
        "6+6+6+6 = 24",
        "¿Cuánto es 24 entre 6?",
        "4",
        SQUARE["es"],
        exercise=OpenExercise(7, "24 / 6"),
    )
    assert asked == [] and "Right: 6 + 6 + 6 + 6 = 24." in told
    # And one that comes to the same as the one open is still told.
    told, _, asked = await checked(
        "6+6+6+6 = 24",
        "¿Cuánto es 12 más 12?",
        "20",
        SQUARE["es"],
        exercise=OpenExercise(7, "12 + 12"),
    )
    assert asked == [] and "Right: 6 + 6 + 6 + 6 = 24." in told


# --- a step the tutor asked ------------------------------------------------------------


@pytest.mark.parametrize(
    ("language", "asks", "said"),
    [
        ("es", "Vamos por partes. ¿Cuánto es 3 × 2?", "6"),
        ("es", "Vamos por partes. ¿Cuánto es tres por dos?", "me sale seis"),
        ("en", "One step at a time. What is 3 times 2?", "It's 6"),
        ("en", "One step at a time. What is 3 times 2?", "six"),
    ],
)
async def test_the_right_result_of_a_step_is_no_wrong_answer(language, asks, said):
    lines = ("¿Cuánto es 25 + 3 × 2?" if language == "es" else "What is 25 + 3 × 2?", "56", asks)
    told, in_code, asked = await checked(
        said, *lines, language=language, exercise=ORDER, passed="6"
    )
    assert asked == [] and in_code == [told]
    assert "Right: 3 × 2 = 6." in told


async def test_a_step_with_a_number_of_its_own_is_none_either():
    told, _, asked = await checked(
        "1440",
        "¿Cuánto es 47 × 36?",
        "no sé",
        "Parte el 47. ¿Cuánto es 40 × 36?",
        exercise=OpenExercise(7, "47 * 36"),
    )
    assert asked == [] and "Right: 40 × 36 = 1440." in told


# --- the exercise open, as ever --------------------------------------------------------


@pytest.mark.parametrize(
    ("language", "lines"),
    [
        (
            "es",
            (
                "¿Cuánto es 47 × 36?",
                "40 por 36 es 1440 y 7 por 36 es 252",
                "¡Bien! ¿Y cuánto es 1440 + 252?",
            ),
        ),
        (
            "en",
            (
                "What is 47 × 36?",
                "40 times 36 is 1440 and 7 times 36 is 252",
                "Nice! And what is 1440 + 252?",
            ),
        ),
    ],
)
async def test_the_step_that_ends_the_exercise_is_its_answer(language, lines):
    whole = OpenExercise(7, "47 * 36")
    _, _, asked = await checked(
        "1692", *lines, language=language, exercise=whole, judged="Correct."
    )
    assert asked[0] == ("answer", "1692")


@pytest.mark.parametrize(
    ("language", "lines", "said"),
    [
        ("es", (ASKED["es"],), "4"),
        (
            "es",
            (ASKED["es"], "no sé", "Reparte 24 galletas entre 8 amigos. ¿Cuántas le tocan?"),
            "4",
        ),
        ("en", (ASKED["en"], "I don't know", "Share 24 cookies among 8. How many each?"), "4"),
        # A step answered wrong.
        ("es", (ASKED["es"], "no sé", "¿Cuánto es 8 × 3?"), "21"),
        # Back to it, by its numbers or in words.
        ("es", (ASKED["es"], "4", SQUARE["es"], "24", "¡Eso! Y ahora, ¿cuánto es 24 ÷ 8?"), "4"),
        ("es", (ASKED["es"], "4", SQUARE["es"], "24", "¡Eso! Volvamos a la de antes."), "4"),
        ("en", (ASKED["en"], "4", SQUARE["en"], "24", "Yes! Now back to the one before."), "4"),
    ],
)
async def test_a_wrong_answer_to_the_exercise_open_is_still_the_platforms(language, lines, said):
    told, _, asked = await checked(said, *lines, language=language)
    assert told == WRONG and asked == [("answer", said)]


async def test_so_is_a_result_they_give_for_it_after_another_was_asked():
    said = "espera, 24 entre 8 es 4"
    told, _, asked = await checked(said, ASKED["es"], "no sé", SQUARE["es"], passed="4")
    assert told == WRONG and asked == [("answer", "4")]


async def test_and_a_right_one_is_told_right():
    told, _, asked = await checked(
        "espera, 24 entre 8 es 3", ASKED["es"], "no sé", SQUARE["es"], passed="3", judged="Correct."
    )
    assert told == "Correct." and asked == [("answer", "3")]


async def test_and_so_is_the_exercise_posed_again():
    checker = Marks(posed="Same exercise as before: carry on with it.")
    tutor = await tutor_with(ASKED["es"], "4", SQUARE["es"], "24", checker=checker)
    await tool(tutor, "pose_exercise")({"expression": "24 ÷ 8"})
    context = tutor.chat_ctx.copy()
    context.items.append(
        llm.FunctionCall(
            call_id="toolu_pose", name="pose_exercise", arguments='{"expression": "24 ÷ 8"}'
        )
    )
    context.add_message(role="assistant", content="¡Eso! ¿Y ahora cuánto te da?")
    await tutor.update_chat_ctx(context)

    await spoken(tutor, Session(), "4")

    assert checker.calls[-1] == ("answer", "4")


async def test_a_question_that_finds_the_level_is_not_answered_by_another():
    probe = OpenExercise(7, "24 ÷ 8", probe=True)
    told, _, asked = await checked(
        FOUR_SIDES["es"], ASKED["es"], "3", SQUARE["es"], exercise=probe, judged="Go on."
    )
    assert asked == [] and "Right: 6 + 6 + 6 + 6 = 24." in told


# --- the reading alone -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("expression", "posed", "lines", "elsewhere", "behind"),
    [
        ("24 / 8", ASKED["es"], ("3", SQUARE["es"]), False, True),
        ("24 / 8", ASKED["es"], ("12", SIDES["es"]), False, False),
        # The exercise was that very square.
        (
            "6 * 4",
            SQUARE["es"],
            ("20", "Otra vez: un cuadrado de lado 6. ¿Su borde?"),
            False,
            False,
        ),
        # They asked for it: its numbers are not said of the exercise.
        ("24 / 8", ASKED["es"], ("quiero 7 por 6", "Va. ¿Cuánto es 7 por 6?"), False, True),
        ("47 * 36", "¿Cuánto es 47 × 36?", ("50 por 36", "¿Cuánto es 50 por 36?"), False, False),
        # What they worked out from it is said of the exercise, and so is the step that ends it.
        (
            "47 * 36",
            "¿Cuánto es 47 × 36?",
            ("40 por 36 es 1440 y 7 por 36 es 252", "¿Y cuánto es 1440 + 252?"),
            False,
            False,
        ),
        (
            "47 * 36",
            "¿Cuánto es 47 × 36?",
            ("40 x 30 es 1200 y 40 x 6 es 240", "¿Y cuánto es 1200 + 240?"),
            False,
            False,
        ),
        ("47 * 36", "¿Cuánto es 47 × 36?", ("me salió 1440 y 252", "¿Y 1440 + 252?"), False, False),
        # What was said of another exercise is not said of this one, once it is back.
        (
            "24 / 8",
            ASKED["es"],
            (
                "3",
                "Luis tiene 15 canicas y gana 40. ¿Cuántas canicas tiene ahora?",
                "55",
                "¡Bien! Volvamos: ¿cuánto es 24 entre 8?",
                "mmm, 3",
                "Ana tiene 40 stickers y compra 13. ¿Cuántos stickers tiene?",
            ),
            False,
            True,
        ),
        (
            "47 * 36",
            "¿Cuánto es 47 × 36?",
            (
                "no sé",
                "Luis tiene 15 canicas y gana 20. ¿Cuántas canicas tiene ahora?",
                "35",
                "¡Bien! Volvamos a la de antes. ¿Cómo la partirías?",
                "40 por 36 es 1440 y 7 por 36 es 252",
                "¿Y cuánto es 1440 + 252?",
            ),
            False,
            False,
        ),
        # It shares a number with the exercise: a doubt, unless the tutor was off it already.
        ("25 + 3 * 2", "", ("56", "Mira 4 + 2 × 5: ¿qué va primero?"), False, False),
        ("25 + 3 * 2", "", ("56", "Mira 4 + 2 × 5: ¿qué va primero?"), True, True),
        ("25 + 3 * 2", "", ("56", "Como 4 + 2 × 5. ¿Y 25 + 3 × 2?"), True, False),
        # «Vuelve a sumar» is no way back to it, and «el tuyo» is.
        ("24 / 8", ASKED["es"], ("3", SQUARE["es"], "20", "Vuelve a sumar."), False, True),
        ("24 / 8", ASKED["es"], ("3", SQUARE["es"], "24", "¡Eso! Ahora el tuyo."), False, False),
    ],
)
def test_the_exercise_left_behind_is_told_from_a_step_of_it(
    expression, posed, lines, elsewhere, behind
):
    said = [(at % 2 == 0, line) for at, line in enumerate(lines)]
    assert (
        board_refresh.left_behind(expression, said, "es", posed=posed, elsewhere=elsewhere)
        is behind
    )


@pytest.mark.parametrize(
    ("words", "expression", "language", "again"),
    [
        ("24 entre 8 es 3", "24 / 8", "es", True),
        ("veinticuatro entre ocho son cuatro", "24 ÷ 8", "es", True),
        ("24 divided by 8 is 3", "24 / 8", "en", True),
        ("3/4 + 1/8 = 7/8", "3/4 + 1/8", "es", True),
        ("6+6+6+6 = 24", "24 / 6", "es", False),
        ("6+6+6+6 = 24", "6 + 6", "es", False),
        ("24", "24 / 8", "es", False),
    ],
)
def test_a_result_is_of_the_operation_it_was_given_for(words, expression, language, again):
    assert claims.says_again(words, expression, language) is again
