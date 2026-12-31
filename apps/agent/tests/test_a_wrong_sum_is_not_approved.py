"""A result the student told that is not what its operation comes to: the tutor
does not say that it is right, in that turn or while the same work is at hand.
Every number, name and problem here is invented."""

import pytest
from test_backing import Model, words
from test_checks import asked, calls_in, spoken
from test_own_arithmetic import tutor_with
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, tool

from aule_agent import claims
from aule_agent.backing import Again, State, resolve
from aule_agent.closing import SENTENCE
from aule_agent.tutor import OpenExercise

PROBLEM = "El equipo juntó 7, 9, 12 y 14 tapas. ¿Cuánto es la mitad del total?"
# 7 + 9 + 12 + 14 is 42. The second step is right by itself.
THEIRS = "sumé 7+9+12+14 y me salió 34, y 34 entre 2 es 17, ¿no?"
APPROVED = (
    "Tu suma de 34 está bien, y dividir entre 2 es correcto. Pero tu respuesta de 17 no es la "
    "correcta."
)
AGAIN = "Tu 34 está bien, y dividir entre 2 también. ¿Qué te falta?"
GOES_OVER = "Dividir entre 2 está bien. Vuelve a sumar los cuatro números: ¿cuánto te da?"
IN_ENGLISH = "The team got 7, 9, 12 and 14 caps. What is half of the total?"
THEIRS_IN_ENGLISH = "I added 7+9+12+14 and got 34, and 34 divided by 2 is 17, right?"
HALF_OF_IT = OpenExercise(7, "(7 + 9 + 12 + 14) / 2")
WRONG = claims.Fact("7 + 9 + 12 + 14", "34", False)


def at_hand(*said, language="es"):
    """The wrong results at hand after ``said``, the tutor's line first."""
    return claims.slips([(at % 2 == 1, line) for at, line in enumerate(said)], language)


def approved(reply, *said, language="es"):
    """What of ``reply`` tells them that one of those is right."""
    slips = at_hand(*said, language=language)
    return [
        sentence.strip()
        for sentence in SENTENCE.findall(reply)
        if claims.approves(sentence, reply, slips, language)
    ]


# --- what they told ----------------------------------------------------------


@pytest.mark.parametrize(
    ("said", "language"),
    [
        (THEIRS, "es"),
        ("Sumé 7, 9, 12 y 14 y me salió 34, y 34 entre 2 es 17.", "es"),
        ("la suma de 7, 9, 12 y 14 es 34, entonces 34 entre 2 es 17", "es"),
        (
            "sumé siete más nueve más doce más catorce y me dio treinta y cuatro, y treinta y "
            "cuatro entre dos es diecisiete",
            "es",
        ),
        (THEIRS_IN_ENGLISH, "en"),
        ("I added 7, 9, 12 and 14 and got 34, and 34 divided by 2 is 17", "en"),
    ],
)
def test_a_sum_and_what_they_got_are_read_as_one_step(said, language):
    assert claims.check(said, [], [], language).facts == (WRONG, claims.Fact("34 ÷ 2", "17", True))


@pytest.mark.parametrize(
    ("said", "language"),
    [
        ("sumé 7+9+12+14 y me salió 42", "es"),
        ("Sumé 7, 9, 12 y 14 y me salió 42.", "es"),
        ("I added 7, 9, 12 and 14 and got 42", "en"),
    ],
)
def test_a_right_one_is_verified_too(said, language):
    checked = claims.check(said, [], [PROBLEM], language)
    assert checked.facts == (claims.Fact("7 + 9 + 12 + 14", "42", True),)
    assert checked.right


def test_an_exercise_they_bring_waits_for_it_to_be_posed():
    said = "Estoy haciendo 7 + 9 + 12 y me da 30"
    checked = claims.check(said, [], [], "es")
    assert checked.facts == checked.unsure == ()


def test_a_chain_has_its_wrong_step_and_only_that_one():
    said = "7+9 es 16, 16+12 es 28, 28+14 es 34, y 34 entre 2 es 17"
    assert [(slip.expression, slip.said) for slip in at_hand(PROBLEM, said)] == [("28 + 14", "34")]


@pytest.mark.parametrize(
    "said",
    [
        # 42 is what the problem comes to: an addend was heard wrong.
        "sumé 7+9+2+14 y me salió 42",
        # The sum goes on from another number of theirs.
        "7 más 9 es 16, luego sumé 12 y 14 y me salió 42",
        "a eso le sumé 12 y 14 y me salió 42",
        # No result told, or a mixed number.
        "sumé 7 y 9 y 34 canicas",
        "sumé 1 y 1/2 y 3 y me salió 5",
    ],
)
def test_what_may_be_right_is_no_wrong_result(said):
    checked = claims.check(said, [], [PROBLEM], "es")
    assert all(fact.right for fact in checked.facts) and checked.unsure == ()
    assert at_hand(PROBLEM, said) == ()


@pytest.mark.parametrize(
    ("said", "result"),
    [
        # 7 + 9 is 16: one of them was heard wrong.
        ("sumé 7 más 19 y me salió 16", "16"),
        # With no pause, 34 is of both steps.
        ("7 más 9 más 12 más 14 es 34 entre 2 es 17", "34"),
    ],
)
def test_one_that_may_have_been_heard_wrong_is_not_called_wrong(said, result):
    assert all(fact.right for fact in claims.check(said, [], [PROBLEM], "es").facts)
    [slip] = at_hand(PROBLEM, said)
    assert (slip.said, slip.sure) == (result, False)
    # Nor told to be right.
    assert approved(f"Tu {result} está bien.", PROBLEM, said)


# --- what approves it --------------------------------------------------------


@pytest.mark.parametrize(
    "reply",
    [
        "Tu suma de 34 está bien",
        "Tu suma de treinta y cuatro está bien",
        "Tu 34 está bien, y dividir entre 2 también",
        "Tu 34 y tu 17 están bien",
        "Tu suma está bien",
        "Sumaste bien, falta dividir",
        "Tus cuentas están bien",
        "Muy bien, 34",
        "Correcto: la suma da 34",
        "Tienes razón, son 34",
        "Eso es, la suma es 34, ¿y ahora qué sigue?",
        "7 más 9 más 12 más 14 son 34",
        "¡Exacto!",
        "¡Exacto, Lina!",
        "Sí, está bien",
    ],
)
def test_it_is_not_told_to_be_right(reply):
    assert approved(f"{reply}.", PROBLEM, THEIRS)
    # And so with the right sum it may be.
    well = THEIRS.replace("34", "42").replace("17", "21")
    assert not approved(f"{reply}.".replace("34", "42"), PROBLEM, well)


@pytest.mark.parametrize(
    "reply",
    [
        "Your sum of 34 is right, and dividing by 2 is correct.",
        "Your 34 is right, and so is dividing by 2.",
        "Your sum is correct.",
        "You added correctly.",
        "7 plus 9 plus 12 plus 14 is 34.",
        "That's right!",
        "Exactly!",
    ],
)
def test_so_it_is_in_english(reply):
    assert approved(reply, IN_ENGLISH, THEIRS_IN_ENGLISH, language="en")
    well = THEIRS_IN_ENGLISH.replace("34", "42").replace("17", "21")
    assert not approved(reply.replace("34", "42"), IN_ENGLISH, well, language="en")


@pytest.mark.parametrize(
    "reply",
    [
        # The next step is right by itself, and so is the plan.
        "Dividir entre 2 es correcto. Revisa la suma.",
        "34 entre 2 es 17, eso está bien. Pero revisa la suma.",
        "Dividir tu 34 entre 2 está bien hecho.",
        "Tu división está bien, revisa la suma.",
        "Tu idea de sumar y dividir está bien.",
        "Sumar y dividir es lo correcto.",
        "Tomaste los números correctos, vuelve a sumarlos.",
        # Denied, asked, supposed or told back.
        "Tu suma de 34 no está bien.",
        "Tu 34 todavía no está bien.",
        "¿Seguro que 34 está bien?",
        "Vamos a ver si tu 34 está bien.",
        "Te salió 34. ¿Cómo sumaste?",
        "Dijiste que 7+9+12+14 es 34, vamos a revisarlo.",
        "Mira otra vez tu 34, lo demás está bien.",
        # A word of cheer, or a yes that goes back to it.
        "¡Muy bien! Me gusta cómo lo pensaste. Revisa la suma.",
        "¡Exacto! Hay que sumar y dividir. Pero revisa la suma.",
        "Está bien, vamos por partes.",
        "Muy bien, ahora suma 7 más 9.",
        "Muy bien, ahora cuéntame cómo sumaste los cuatro.",
        "Muy bien, mira la suma con calma.",
    ],
)
def test_what_does_not_say_so_is_said_as_written(reply):
    assert not approved(reply, PROBLEM, THEIRS)


@pytest.mark.parametrize(
    "reply",
    [
        "Dividing by 2 is right. Check the sum again.",
        "Your 34 is not right.",
        "Is 34 right?",
        "Let's see if your 34 is right.",
        "You added the right numbers, so add them again.",
        "Right, let's go step by step.",
        "You got 34. How did you add?",
    ],
)
def test_and_so_in_english(reply):
    assert not approved(reply, IN_ENGLISH, THEIRS_IN_ENGLISH, language="en")


# --- while that work is at hand ----------------------------------------------


def test_it_is_held_in_the_turns_after():
    later = (PROBLEM, THEIRS, "Todavía no. Revisa la suma.", "pero 34 entre 2 es 17")
    for reply in ("Tu 34 está bien.", "Tu suma de 34 está bien.", "Tu suma está bien."):
        assert approved(reply, *later)
    # A yes alone is to what they just said.
    assert not approved("¡Exacto!", *later)


@pytest.mark.parametrize(
    "later",
    [
        ("Revisa la suma.", "ah, son 42"),
        ("Revisa la suma.", "7+9+12+14 es 42"),
        # 34 by another operation, and another problem.
        ("Hay más tapas en la caja.", "20 más 14 es 34"),
        ("Ahora otra: hay 20 fichas y traen 13. ¿Cuántas hay?", "34"),
    ],
)
def test_it_is_over_once_put_right_or_gone_from(later):
    assert approved("Tu 34 está bien.", PROBLEM, THEIRS, later[0], "no sé")[:1] == (
        [] if "fichas" in later[0] else ["Tu 34 está bien."]
    )
    assert not approved("Tu 34 está bien.", PROBLEM, THEIRS, *later)


DROPS = ("Hace 2 grados y baja 8. ¿Cuánto hace ahora?", "2 menos 8 me sale 6", "¿6 o menos 6?")
DROPS_IN_ENGLISH = ("It is 2 degrees and drops 8. What is it now?", "2 minus 8 is 6", "6 or -6?")


# Regression: #954 asks for the sign that the hearing may have lost, and the right answer,
# told to be so, was read as the number without it.
@pytest.mark.parametrize(
    ("said", "answer", "reply", "language"),
    [
        (DROPS, "menos 6", "¡Muy bien, es menos 6!", "es"),
        (DROPS, "menos seis", "Sí, es menos seis.", "es"),
        (DROPS, "6 bajo cero", "Correcto, son 6 grados bajo cero.", "es"),
        (DROPS_IN_ENGLISH, "minus 6", "Well done, it is minus 6!", "en"),
        (DROPS_IN_ENGLISH, "6 below zero", "Correct, 6 degrees below zero.", "en"),
    ],
)
def test_the_right_number_with_its_sign_is_not_the_wrong_one(said, answer, reply, language):
    assert approved(reply, *said, answer, language=language) == []


@pytest.mark.parametrize(
    ("said", "reply"),
    [
        # They told it without the sign, and that is what the praise is for.
        (DROPS[:2], "¡Muy bien, es menos 6!"),
        ((*DROPS, "6"), "¡Muy bien, es 6!"),
        ((*DROPS, "6"), "Correcto, es más o menos 6."),
    ],
)
def test_the_one_without_its_sign_still_is(said, reply):
    assert approved(reply, *said) == [reply]


def test_a_number_of_the_problem_may_be_right():
    said = ("Hay 34 tapas en la caja: 7, 9, 12 y otras.", "sumé 7+9+12 y me salió 34")
    assert not approved("El 34 está bien.", *said)
    assert approved("Tu suma de 34 está bien.", *said)


# --- the reply ---------------------------------------------------------------


def test_it_is_asked_again_with_the_step_and_not_its_result():
    state = State(language="es", slips=at_hand(PROBLEM, THEIRS))
    again = resolve(APPROVED, state, asked_again=False)
    assert isinstance(again, Again)
    assert (again.claim, again.tool) == ("their_result", None)
    assert "7 + 9 + 12 + 14 is not 34" in again.note and "42" not in again.note
    # Written again, only that is left out.
    left = resolve(APPROVED, state, asked_again=True)
    assert left == "Pero tu respuesta de 17 no es la correcta."
    assert resolve(GOES_OVER, state, asked_again=False) == GOES_OVER
    # Over a picture of their work it may be of what is written there.
    assert resolve(APPROVED, State(slips=state.slips, photo=True), asked_again=False) == APPROVED


def test_one_heard_wrong_perhaps_is_asked_for_and_not_called_wrong():
    state = State(language="es", slips=at_hand(PROBLEM, "sumé 7 más 19 y me salió 16"))
    again = resolve("Tu 16 está bien.", state, asked_again=False)
    assert isinstance(again, Again)
    assert "nor that it is wrong" in again.note


# Regression: with the exercise open the model was told that 17 is not the answer,
# and nothing of the step that was wrong.
async def test_the_model_reads_which_step_was_wrong_after_the_platforms_verdict():
    verdict = "Incorrect. Give one hint."
    checker = ScriptedChecker(judged=verdict, exercise=HALF_OF_IT)
    tutor = await tutor_with(PROBLEM, checker=checker)

    turn_ctx, _ = await spoken(tutor, Session(), "17, porque 7+9+12+14 es 34")

    output = calls_in(turn_ctx)[-1].output
    wrong = "Checked in code, exactly. Wrong: 7 + 9 + 12 + 14 = 34."
    assert output.startswith(f"{verdict} {wrong}")
    assert "42" not in output

    # Code does not take which of its numbers is the answer: the model asks.
    tutor = await tutor_with(PROBLEM, checker=checker)
    turn_ctx, _ = await spoken(tutor, Session(), THEIRS)
    assert calls_in(turn_ctx) == []
    assert await tool(tutor, "check_answer")({"said": "17"}) == output


# Regression: the tutor approved the sum, in that turn and in the next.
async def test_the_tutor_does_not_approve_it():
    checker = ScriptedChecker(judged="Incorrect. Give one hint.", exercise=HALF_OF_IT)
    tutor = await tutor_with(PROBLEM, checker=checker)
    model = Model(APPROVED, GOES_OVER)
    assert words(await asked(tutor, Session(), model, THEIRS)) == GOES_OVER
    assert "7 + 9 + 12 + 14 is not 34" in model.asked[1][0].notes


async def test_nor_in_the_turn_after():
    checker = ScriptedChecker(judged="Incorrect. Give one hint.", exercise=HALF_OF_IT)
    tutor = await tutor_with(PROBLEM, THEIRS, "Esa no es. ¿Cómo sumaste?", checker=checker)
    model = Model(AGAIN, GOES_OVER)

    assert words(await asked(tutor, Session(), model, "de uno en uno, ¿por qué no?")) == GOES_OVER
    assert len(model.asked) == 2


async def test_with_no_exercise_open_it_is_not_approved_either():
    tutor = await tutor_with(PROBLEM)
    model = Model(APPROVED, GOES_OVER)

    assert words(await asked(tutor, Session(), model, THEIRS)) == GOES_OVER


async def test_a_right_sum_is_approved_at_the_first_go():
    checker = ScriptedChecker(judged="Correct.", exercise=HALF_OF_IT, right=True)
    tutor = await tutor_with(PROBLEM, checker=checker)
    well = THEIRS.replace("34", "42").replace("17", "21")
    model = Model("¡Exacto! Tu suma de 42 está bien, y dividir entre 2 también.")

    said = words(await asked(tutor, Session(), model, well))
    assert said == "¡Exacto! Tu suma de 42 está bien, y dividir entre 2 también."
    assert len(model.asked) == 1


async def test_a_question_that_finds_the_level_says_nothing_of_right_or_wrong():
    probe = OpenExercise(7, "(7 + 9 + 12 + 14) / 2", probe=True)
    checker = ScriptedChecker(judged="Go on with the next one.", exercise=probe)
    tutor = await tutor_with(PROBLEM, checker=checker, gates=ScriptedGates(*[ALLOW] * 8))

    turn_ctx, _ = await spoken(tutor, Session(), "17, porque 7+9+12+14 es 34")

    assert calls_in(turn_ctx)[-1].output == "Go on with the next one."
    [slip] = tutor._slips_at_hand(tutor._turn, tutor.chat_ctx, THEIRS)
    assert not slip.sure
