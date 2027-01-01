"""Plain praise in front of a correction is not said.

After «32 menos 9, 21» the tutor said «Muy bien, Sara: 32 menos 9 es 23, no 21. Revisa esa
resta.». The correction is right, and the praise before it is the first thing a child hears
(``praise``, ``claims.without_praise``). Every name and number here is invented.
"""

from fractions import Fraction

import pytest
from test_backing import Model, words
from test_checks import asked
from test_not_yet import wrong_checker
from test_own_arithmetic import tutor_with
from test_tutor import ScriptedChecker, Session

from aule_agent import backing, bars, claims, granted
from aule_agent.moderation import Action, Decision
from aule_agent.next_step import LINES
from aule_agent.review import Question, Review
from aule_agent.tutor import OpenExercise, VoiceAhead, checked

ASKED = {"es": "¿Cuánto es 32 menos 9?", "en": "How much is 32 minus 9?"}
SUBTRACTION = OpenExercise(5, "32 - 9")
PRAISED = {
    "es": "Muy bien, Sara: 32 menos 9 es 23, no 21. Revisa esa resta.",
    "en": "Very good, Sara: 32 minus 9 is 23, not 21. Check that one.",
}
SAID = {
    "es": "Sara, 32 menos 9 es 23, no 21. Revisa esa resta.",
    "en": "Sara, 32 minus 9 is 23, not 21. Check that one.",
}
ONLY_PRAISE = {"es": "¡Muy bien, Sara!", "en": "Very good, Sara!"}
GOES_OVER = {"es": "Mira otra vez esa resta.", "en": "Look at that one again."}
WRONG = {"es": "32 menos 9 es 21", "en": "32 minus 9 is 21"}


def reads(reply, said, language="es", *, judged=None, asked_again=False, **state):
    """What is said of ``reply`` after the student ``said`` that; None when it is asked again.
    ``judged``: the answer that the platform found wrong for 32 - 9."""
    found = claims.slips([(False, ASKED[language]), (True, said)], language)
    if judged is not None:
        found = (*found, claims.slip_of(judged, SUBTRACTION.expression, language))
    held = backing.State(slips=found, words=said, language=language, **state)
    got = backing.resolve(reply, held, asked_again=asked_again)
    return None if isinstance(got, backing.Again) else got


@pytest.mark.parametrize(
    ("said", "language"),
    [("32 menos 9, 21", "es"), ("21", "es"), ("32 minus 9, 21", "en"), ("21", "en")],
)
async def test_the_platform_found_it_wrong(said, language):
    tutor = await tutor_with(
        ASKED[language], checker=wrong_checker(exercise=SUBTRACTION), language=language
    )
    model = Model(PRAISED[language])
    assert words(await asked(tutor, Session(), model, said)) == SAID[language]
    # The model is not asked again for it.
    assert len(model.asked) == 1

    # With nothing but praise it is.
    tutor = await tutor_with(
        ASKED[language], checker=wrong_checker(exercise=SUBTRACTION), language=language
    )
    model = Model(ONLY_PRAISE[language], GOES_OVER[language])
    assert words(await asked(tutor, Session(), model, said)) == GOES_OVER[language]


@pytest.mark.parametrize("language", ["es", "en"])
async def test_code_found_it_wrong(language):
    tutor = await tutor_with(ASKED[language], language=language)
    model = Model(PRAISED[language])
    assert words(await asked(tutor, Session(), model, WRONG[language])) == SAID[language]
    assert len(model.asked) == 1

    tutor = await tutor_with(ASKED[language], language=language)
    model = Model(ONLY_PRAISE[language], GOES_OVER[language])
    assert words(await asked(tutor, Session(), model, WRONG[language])) == GOES_OVER[language]


@pytest.mark.parametrize(
    ("said", "language"),
    [
        ("32 menos 9, 21", "es"),
        ("21, ¿no?", "es"),
        ("no sé, 21", "es"),
        ("I got 21", "en"),
        ("I don't know, 21", "en"),
    ],
)
async def test_the_reply_itself_tells_that_it_is_wrong(said, language):
    # No exercise is open.
    tutor = await tutor_with(ASKED[language], language=language)
    assert words(await asked(tutor, Session(), Model(PRAISED[language]), said)) == SAID[language]


@pytest.mark.parametrize(("said", "language"), [("32 menos 9, 21", "es"), ("32 minus 9, 21", "en")])
async def test_with_no_exercise_open_praise_alone_is_asked_again_too(said, language):
    tutor = await tutor_with(ASKED[language], language=language)
    model = Model(ONLY_PRAISE[language], GOES_OVER[language])
    assert words(await asked(tutor, Session(), model, said)) == GOES_OVER[language]


@pytest.mark.parametrize(
    ("said", "reply", "language"),
    [
        ("23", "¡Muy bien, Sara! 32 menos 9 es 23.", "es"),
        ("32 menos 9 es 21, no, 23", "¡Muy bien, Sara! 32 menos 9 es 23, no 21.", "es"),
        ("23", "Very good, Sara! 32 minus 9 is 23.", "en"),
        ("32 minus 9 is 21, no, 23", "Very good, Sara! 32 minus 9 is 23, not 21.", "en"),
    ],
)
async def test_a_right_answer_is_praised_as_the_model_wrote_it(said, reply, language):
    checker = ScriptedChecker(judged="Correct.", exercise=SUBTRACTION, right=True)
    for each in (checker, None):
        tutor = await tutor_with(ASKED[language], checker=each, language=language)
        model = Model(reply)
        heard = words(await asked(tutor, Session(), model, said))
        assert heard == f"{reply} {LINES[language]['open' if each else 'unsure'][0]}"
        assert len(model.asked) == 1


SHARED = {
    "es": "Muy bien, Sara: 25 entre 5 da 5 cajas, no 4. Revisa la división.",
    "en": "Very good, Sara: 25 divided by 5 is 5 boxes, not 4. Check that one.",
}
# The right result is one of the numbers of the operation, as in 12 − 6 and 9 ÷ 3.
SHARED_WRONG = [
    ("primero 25 entre 5, 4 cajas", "es"),
    ("25 entre 5 es 4", "es"),
    ("reparto 25 en 5, 4 cajas", "es"),
    ("25/5, 4", "es"),
    ("4 cajas", "es"),
    ("first 25 divided by 5, 4 boxes", "en"),
]
SHARED_RIGHT = [
    ("25 entre 5, 4, no, 5", "es"),
    ("4, no, 5", "es"),
    ("reparto 25 en 5, 5 cajas", "es"),
    ("25 divided by 5, 4, no, 5", "en"),
]


@pytest.mark.parametrize(("said", "language"), SHARED_WRONG)
async def test_the_right_result_may_be_a_number_of_the_operation(said, language):
    ask = {"es": "¿Cómo empiezas?", "en": "How do you start?"}[language]
    tutor = await tutor_with(ask, language=language)
    model = Model(SHARED[language])
    left = SHARED[language].partition(", ")[2].replace("Sara:", "Sara,")
    assert words(await asked(tutor, Session(), model, said)) == left
    assert len(model.asked) == 1


@pytest.mark.parametrize(("said", "language"), SHARED_RIGHT)
def test_and_they_may_have_given_it_all_the_same(said, language):
    assert reads(SHARED[language], said, language) == SHARED[language]


def test_so_it_is_in_a_subtraction():
    reply = "¡Muy bien, Sara! 12 menos 6 es 6, no 8."
    for said in ("12 menos 6, 8", "12 menos 6 es 8", "a 12 le quito 6, 8"):
        assert reads(reply, said) == "12 menos 6 es 6, no 8."
    assert reads(reply, "12 menos 6, 6") == reply


@pytest.mark.parametrize(
    ("reply", "language"),
    [("Muy bien, 21. ¿Seguimos?", "es"), ("Very good, 21. Shall we go on?", "en")],
)
def test_very_good_approves_a_wrong_result_as_muy_bien_does(reply, language):
    assert reads(reply, WRONG[language], language) is None


@pytest.mark.parametrize(
    ("reply", "right"),
    [
        ("Very good, Sara!", True),
        ("Very good!", True),
        ("Very good question!", False),
        ("Very good try!", False),
    ],
)
def test_very_good_tells_that_an_answer_is_right(reply, right):
    assert claims.takes(reply, "23", "en") is right


STICKERS = Question(8, "Rosa has 27 stickers and wants to reach 45. How many more?", "18")
SHARED_OUT = Question(7, "Which one is bigger, 1/2 or 1/3?", "1/2", ("1/2", "1/3"))
PENCILS = Question(9, "There are 4 boxes with 6 pencils. How many pencils are there?", "24")


@pytest.mark.parametrize(
    ("question", "said", "reply", "right"),
    [
        (STICKERS, "maybe 18 or so", "Very good, Sara! With 18 stickers she reaches 45.", True),
        (PENCILS, "do I multiply? 24", "Very good! There are 24 pencils in the 4 boxes.", True),
        # A wrong answer, whatever the reply says of it, and a right one still looked at.
        (STICKERS, "maybe 20 or so", "Very good, Sara! With 20 stickers she reaches 45.", False),
        (STICKERS, "maybe 20 or so", "Very good, Sara!", False),
        (PENCILS, "do I add? 10", "Very good! There are 10 pencils in the 4 boxes.", False),
        (STICKERS, "maybe 18 or so", "Very good, Sara! But look at 18 again.", False),
    ],
)
def test_the_review_of_an_exam_takes_very_good_as_a_yes_to_a_right_answer(
    question, said, reply, right
):
    review = Review((question, SHARED_OUT)).heard(f"not sure, {said}", "", "en")

    assert not review.reached
    assert review.confirmed_by(reply, "en").reached is right
    assert review.heard("ok", reply, "en").reached is right


async def test_the_voice_is_given_the_reply_without_it():
    """The first sentence may be voiced while the gate judges the reply: never the praise."""
    given = []

    class Gates:
        checks_spoken = True

        async def spoken(self, text):
            given.append(("judged", text))
            return Decision(Action.ALLOW)

    async def written():
        for piece in ("Muy bien, Sara: ", "32 menos 9 es 23, no 21. ", "Revisa esa resta."):
            yield piece

    ahead = VoiceAhead(
        give=lambda text, whole: given.append(("voiced", text)),
        approve=lambda text: None,
        drop=lambda: None,
    )
    said = [
        chunk
        async for chunk in checked(
            written(), Gates(), "es", ahead=ahead, kept=lambda reply: reads(reply, WRONG["es"])
        )
    ]
    assert "".join(said) == SAID["es"]
    assert [kind for kind, _ in given] == ["voiced", "judged"]
    assert all(text.startswith("Sara, 32 menos 9") for _, text in given)


@pytest.mark.parametrize(
    ("reply", "said", "language"),
    [
        ("¡Muy bien! 32 menos 9 es 23, no 21.", "32 menos 9 es 23, no 21.", "es"),
        ("¡Correcto! Pero revisa la resta.", "Revisa la resta.", "es"),
        ("Muy bien, pero revisa la resta.", "Revisa la resta.", "es"),
        ("¡Exacto! ¡Muy bien, Sara! La respuesta es 23.", "La respuesta es 23.", "es"),
        ("Sara, muy bien: 32 menos 9 no es 21.", "Sara, 32 menos 9 no es 21.", "es"),
        ("¡Muy bien! ¿Cómo lo hiciste?", "¿Cómo lo hiciste?", "es"),
        ("¡Genial, Sara! Mira otra vez la resta.", "Mira otra vez la resta.", "es"),
        ("That's right! Check it again.", "Check it again.", "en"),
        ("Good job, but check the subtraction.", "Check the subtraction.", "en"),
        ("Great, how did you get it?", "How did you get it?", "en"),
    ],
)
@pytest.mark.parametrize("judged", [None, "21"])
def test_only_the_praise_is_left_out(reply, said, language, judged):
    turn = WRONG[language] if judged is None else "21"
    assert reads(reply, turn, language, judged=judged) == said


@pytest.mark.parametrize(
    ("reply", "language"),
    [
        ("Muy bien pensado lo de restar primero, pero revisa la resta.", "es"),
        ("Tu primer paso está muy bien. Revisa la resta.", "es"),
        ("Muy bien, separaste las decenas, pero revisa la resta.", "es"),
        ("Muy bien, Sara, por separar las decenas. Revisa la resta.", "es"),
        ("Muy bien la idea de restar, pero revisa la cuenta.", "es"),
        ("¡Buena idea! Revisa la resta.", "es"),
        ("Buen intento, Sara. Revisa la resta.", "es"),
        ("Bien, revisemos la resta.", "es"),
        ("¡Genial! ¿Cómo se llama tu perro?", "es"),
        ("Very good thinking, Sara, but check the subtraction.", "en"),
        ("Good job starting with the tens. Check the subtraction.", "en"),
        ("Your first step is very good. Check the subtraction.", "en"),
        ("Good try! Check it again.", "en"),
    ],
)
def test_praise_with_something_of_its_own_stays(reply, language):
    assert reads(reply, WRONG[language], language) == reply


def test_so_does_the_praise_of_a_right_result_beside_the_wrong_one():
    both = "40 x 36 es 1400 y 7 x 36 es 252"
    for reply in (
        "¡Muy bien, Sara! 7 × 36 es 252. Pero revisa 40 × 36.",
        "Muy bien, 252. Pero revisa 40 × 36.",
    ):
        assert reads(reply, both) == reply
    assert reads("Muy bien: 40 × 36 es 1440, no 1400.", both) == "40 × 36 es 1440, no 1400."


@pytest.mark.parametrize("said", ["está mal, no es 21", "eso no es 21", "21 está mal"])
def test_so_does_the_praise_of_who_caught_the_mistake(said):
    reply = "¡Muy bien, Sara! 32 menos 9 es 23, no 21."
    assert reads(reply, said) == reply


def test_praise_and_nothing_that_corrects_them_is_asked_again():
    for reply in ("¡Muy bien!", "¡Muy bien, Sara! ¿Cuánto es 40 menos 8?"):
        assert reads(reply, WRONG["es"]) is None
    # Once: then it is left out.
    again = "¡Muy bien, Sara! ¿Cuánto es 40 menos 8?"
    assert reads(again, WRONG["es"], asked_again=True) == "¿Cuánto es 40 menos 8?"
    # Not over a picture of their work: it may be about what is written there.
    assert reads("¡Muy bien!", WRONG["es"], photo=True) == "¡Muy bien!"


def test_a_misread_bar_is_corrected_with_no_praise_either():
    tuesday = bars.Reading((bars.Bar("Martes", "", Fraction(7)),), "9", False)
    misread = granted.Misread((tuesday,), True, False)
    reply = "¡Muy bien, Sara! La barra del martes llega a 7, no a 9."
    assert reads(reply, "9", misread=misread) == "La barra del martes llega a 7, no a 9."


@pytest.mark.parametrize(
    ("said", "expression", "slip"),
    [
        ("21", "32 - 9", ("32 − 9", "21")),
        ("veintiuno", "32 - 9", ("32 − 9", "21")),
        ("23", "32 - 9", None),
        ("21 o 23", "32 - 9", None),
        ("no sé", "32 - 9", None),
        ("5", "x + 3 = 7", None),
    ],
)
def test_the_result_that_the_platform_found_wrong(said, expression, slip):
    found = claims.slip_of(said, expression, "es")
    assert (found and (found.expression, found.said)) == slip


@pytest.mark.parametrize(
    ("said", "language", "wrong"),
    [
        ("32 menos 9, 21", "es", ["21"]),
        ("treinta y dos menos nueve, veintiuno.", "es", ["21"]),
        ("32 minus 9, 21", "en", ["21"]),
        ("32 menos 9, 23", "es", []),
        # A number written with a comma, and an operation and nothing given for it.
        ("32 menos 9,21", "es", []),
        ("32 menos 9", "es", []),
        ("300 más 1 000", "es", []),
        ("primero 32 menos 9, 21 panes", "es", ["21"]),
        ("first 32 minus 9, 21 rolls", "en", ["21"]),
        ("32 menos 9, 21 no", "es", []),
        ("32 menos 9, 21 menos", "es", []),
        # More than that is not all of the turn.
        ("32 menos 9, 21, no, 23", "es", []),
        ("32 menos 9, 21 menos 8", "es", []),
    ],
)
def test_an_operation_and_a_number_and_nothing_else_is_its_result(said, language, wrong):
    found = claims.slips([(False, ASKED[language]), (True, said)], language)
    assert [one.said for one in found] == wrong


def test_what_is_plain_praise():
    from aule_agent import praise

    for sentence in ("¡Muy bien!", "¡Muy bien, Sara!", "¡Sí, exacto!", "Correcto.", "Well done!"):
        assert praise.is_all(sentence)
    for sentence in ("¡Genial!", "Muy bien pensado.", "Buen intento.", "Bien, sigamos.", "Sara."):
        assert not praise.is_all(sentence)


# --- a yes in front of it --------------------------------------------------------

TWELFTHS = {
    "es": "¿A cuántos doceavos es igual 2/3?",
    "en": "How many twelfths is 2/3 equal to?",
}
AGREED = {
    "es": "Sí, Sara, 2/3 es igual a 8/12, no 6/12.",
    "en": "Yes, Sara, 2/3 is equal to 8/12, not 6/12.",
}
CORRECTED = {
    "es": "Sara, 2/3 es igual a 8/12, no 6/12.",
    "en": "Sara, 2/3 is equal to 8/12, not 6/12.",
}


@pytest.mark.parametrize(
    ("said", "language"),
    [
        ("6/12", "es"),
        ("seis doceavos", "es"),
        ("2/3 es igual a 6/12", "es"),
        ("creo que 6/12, ¿está bien?", "es"),
        ("6/12", "en"),
        ("2/3 is equal to 6/12, right?", "en"),
    ],
)
async def test_a_yes_is_not_said_before_the_correction_of_their_number(said, language):
    tutor = await tutor_with(TWELFTHS[language], language=language)
    model = Model(AGREED[language])
    heard = words(await asked(tutor, Session(), model, said))
    assert heard == f"{CORRECTED[language]} {LINES[language]['unsure'][0]}"
    assert len(model.asked) == 1


@pytest.mark.parametrize(
    ("said", "language"),
    [
        ("8/12", "es"),
        ("es 8/12, no 6/12", "es"),
        ("primero pensé 6/12 pero es 8/12", "es"),
        ("8/12", "en"),
    ],
)
async def test_it_is_said_to_who_was_right(said, language):
    tutor = await tutor_with(TWELFTHS[language], language=language)
    heard = words(await asked(tutor, Session(), Model(AGREED[language]), said))
    assert heard == f"{AGREED[language]} {LINES[language]['unsure'][0]}"


@pytest.mark.parametrize(
    ("reply", "turn", "said"),
    [
        ("Sí, 32 menos 9 es 23, no 21.", "21", "32 menos 9 es 23, no 21."),
        ("¡Sí! 32 menos 9 es 23, no 21.", "21, ¿no?", "32 menos 9 es 23, no 21."),
        ("Sí, 32 menos 9 es 23.", "32 menos 9 es 21", "32 menos 9 es 23."),
        ("Sí, pero es 23, no 21.", "21", "Es 23, no 21."),
        ("Sí, el mayor es 16, no 15.", "15", "El mayor es 16, no 15."),
        # The same with praise: two fractions that are equal are no operation.
        ("Muy bien, Sara: 2/3 es igual a 8/12, no 6/12.", "6/12", CORRECTED["es"]),
    ],
)
def test_the_correction_may_be_of_any_number_they_gave(reply, turn, said):
    assert reads(reply, turn) == said


@pytest.mark.parametrize(
    ("reply", "turn"),
    [
        # What follows is right for them.
        ("Sí, 16 es más que 15.", "16 es más que 15"),
        ("Sí, 16, no 15.", "16 es más que 15"),
        ("Sí, 32 menos 9 es 23.", "23"),
        ("Sí, 32 menos 9 es 23, no 21.", "está mal, no es 21"),
        ("Sí, 7 × 36 es 252. Pero 40 × 36 es 1440.", "40 x 36 es 1400 y 7 x 36 es 252"),
        # It answers something else that they asked, or says yes to something else.
        ("Sí, puedes usar fichas. 32 menos 9 es 23, no 21.", "21, ¿puedo usar fichas?"),
        ("Sí, 32 menos 9 es 23, no 21.", "¿es 21?"),
        ("Sí, hay que restar: 32 menos 9 es 23, no 21.", "hay que restar, me da 21"),
        ("Sí. Hay que restar. 32 menos 9 es 23, no 21.", "restando me da 21"),
        ("Sí que se puede: es 23, no 21.", "21"),
        # And sending them back corrects no number.
        ("Sí, revisa la resta.", "32 menos 9 es 21"),
    ],
)
def test_any_other_yes_stays(reply, turn):
    assert reads(reply, turn) == reply
