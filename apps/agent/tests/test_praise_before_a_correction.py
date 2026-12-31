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
        ("23", "Exactly, Sara! 32 minus 9 is 23.", "en"),
        ("32 minus 9 is 21, no, 23", "Exactly, Sara! 32 minus 9 is 23, not 21.", "en"),
    ],
)
async def test_a_right_answer_is_praised_as_the_model_wrote_it(said, reply, language):
    checker = ScriptedChecker(judged="Correct.", exercise=SUBTRACTION, right=True)
    for each in (checker, None):
        tutor = await tutor_with(ASKED[language], checker=each, language=language)
        model = Model(reply)
        assert words(await asked(tutor, Session(), model, said)) == reply
        assert len(model.asked) == 1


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
