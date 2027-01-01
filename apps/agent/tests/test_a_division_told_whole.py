"""A division with something left over that the tutor tells as a sharing out has
to add up before it is said: what each one gets, how many they are, what was
shared out and what is left. Every number and name here is invented."""

import pytest
from test_backing import Model, words
from test_checks import asked
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent.backing import Again, State, resolve, unbacked
from aule_agent.next_step import LINES
from aule_agent.tutor import Tutor

# 4 × 7 is 28: the quotient and the remainder are right, and 24 is not.
TOLD = "31 entre 4 son 7 en cada bolsa, con {} repartidas y {} sobrantes."
IN_ENGLISH = "31 divided by 4 is 7 in each bag, with {} shared out and {} left over."
FALSE, WELL = TOLD.format(24, 3), TOLD.format(28, 3)


def does_not_add_up(reply, language="es", **state):
    found = unbacked(reply, State(language=language, **state))
    return any(claim.name == "division" for claim, _ in found)


@pytest.mark.parametrize(
    "told",
    [
        "31 entre 4 son 7 en cada bolsa, con {} repartidas y 3 sobrantes.",
        "¡Correcto! 31 entre 4 son 7 en cada bolsa, con {} repartidas y 3 sobrantes.",
        "Lo hiciste muy bien. 31 entre 4 son 7 en cada bolsa, con {} repartidas y 3 sobrantes.",
        "Ya está: 31 entre 4 son 7 en cada bolsa, con {} repartidas y 3 sobrantes, ¿verdad?",
        "31 entre 4 son 7 en cada bolsa, con {} repartidas y 3 sobrantes. ¿Seguimos con otra?",
        "31 entre 4 no es exacta: 7 en cada bolsa, {} repartidas y 3 que sobran.",
        "31 entre 4 es 7, porque repartes {} y sobran 3.",
        "31 dividido entre 4 da 7: repartiste {} canicas y te quedan 3.",
        "31 ÷ 4 = 7, con {} canicas usadas y resto 3.",
        "Si repartes 31 canicas entre 4 bolsas, van 7 en cada una, usas {} y sobran 3.",
        "Repartimos 31 canicas en 4 bolsas: 7 en cada bolsa, {} repartidas y 3 que sobran.",
        "Al repartir 31 canicas entre 4, a cada uno le tocan 7, son {} repartidas y sobran 3.",
    ],
)
def test_what_was_shared_out_is_what_each_one_gets_times_how_many_they_are(told):
    assert does_not_add_up(told.format(24))
    assert not does_not_add_up(told.format(28))


@pytest.mark.parametrize(
    "told",
    [
        "31 divided by 4 is 7 in each bag, with {} shared out and 3 left over.",
        "That's right! 31 divided by 4 is 7 in each bag, with {} shared and 3 left over, right?",
        "31 ÷ 4 = 7, with {} handed out and a remainder of 3.",
        "If you share 31 marbles among 4 bags, each bag gets 7, you use {} and 3 are left over.",
        "Sharing 31 marbles into 4 bags puts 7 in each bag, {} used and 3 left.",
        "31 divided by 4 isn't even: 7 in each bag, {} shared and 3 left over.",
    ],
)
def test_so_it_is_in_english(told):
    assert does_not_add_up(told.format(24), "en")
    assert not does_not_add_up(told.format(28), "en")


def test_that_and_what_is_left_are_all_there_was():
    assert does_not_add_up(TOLD.format(28, 2))
    assert does_not_add_up(IN_ENGLISH.format(28, 2), "en")
    # Not shared as far as it goes, and it adds up.
    assert not does_not_add_up("31 entre 4 son 6 en cada bolsa, con 24 repartidas y 7 sobrantes.")


def test_the_numbers_may_be_said_in_words():
    spanish = (
        "Treinta y uno entre cuatro son siete en cada bolsa, con {} repartidas y tres sobrantes."
    )
    assert does_not_add_up(spanish.format("veinticuatro"))
    assert not does_not_add_up(spanish.format("veintiocho"))
    english = "Thirty-one divided by four is seven in each bag, with {} shared and three left over."
    assert does_not_add_up(english.format("twenty-four"), "en")
    assert not does_not_add_up(english.format("twenty-eight"), "en")


@pytest.mark.parametrize(
    "said",
    [
        # Not all of it is told.
        "31 entre 4 son 7 y sobran 3.",
        "31 entre 4 son 7 en cada bolsa, con 24 repartidas.",
        "31 entre 4 son 7 en cada bolsa. Son 24 repartidas y 3 sobrantes.",
        # Asked, or left to judge.
        "¿31 entre 4 son 7 en cada bolsa, con 24 repartidas y 3 sobrantes?",
        f"{FALSE[:-1]}, ¿es verdad?",
        f"{FALSE} ¿Te cuadra?",
        f"Dime si es correcto: {FALSE}",
        # A mistake to find.
        f"Encuentra el error. {FALSE}",
        f"{FALSE} ¿Dónde está el error?",
        # Someone else's.
        f"Dijiste que {FALSE}",
        f"En tu cuaderno, {FALSE}",
        f"Lina escribió esto. {FALSE}",
        # Denied, or about so many.
        "31 entre 4 no son 7 en cada bolsa con 24 repartidas y 3 sobrantes.",
        f"Casi {FALSE}",
        # Not shared out yet.
        "31 entre 4 son 7 en cada bolsa, con 24 repartidas hasta ahora y 7 sobrantes.",
        "31 entre 4 son 7 en cada bolsa: primero repartes 24 y sobran 7.",
        "31 entre 4 son 7 en cada bolsa, ya repartiste 24 y sobran 7.",
        # How many they are, and not what was shared.
        "31 canicas entre 4: usas 4 bolsas, van 7 en cada una y sobran 3.",
        "31 entre 4 bolsas son 7 en cada una: quedan 4 bolsas, con 28 repartidas.",
        # Things of two kinds, another number, or another division.
        "31 canicas entre 4 son 7 en cada bolsa, con 24 fichas repartidas y 3 canicas sobrantes.",
        "31 entre 4 son 7 en cada bolsa, con 24 repartidas, 3 sobrantes y 5 azules.",
        "31 entre 4 son 7 en cada bolsa y 40 entre 5 son 8, con 24 repartidas y 3 sobrantes.",
        # A decimal, a fraction, an hour.
        "31 entre 4 son 7,75 en cada bolsa, con 24 repartidas y 3 sobrantes.",
        "31 entre 4 son 7 3/4 en cada bolsa, con 24 repartidas y 3 sobrantes.",
        "31 entre 4 son 7 en cada bolsa, con 24 repartidas a las 5:30 y 3 sobrantes.",
        # No division.
        "Entre 24 y 31 hay 7 números, y sobran 3.",
        "La barra está entre 4 y 8: 24 repartidas, 7 en cada una y 3 sobrantes.",
    ],
)
def test_on_any_doubt_it_is_said_as_written(said):
    assert not does_not_add_up(said)


@pytest.mark.parametrize(
    "said",
    [
        "31 divided by 4 is 7 with 3 left over.",
        "31 divided by 4 is 7 in each bag, with 24 shared out.",
        "Is 31 divided by 4 equal to 7 in each bag, with 24 shared and 3 left over?",
        "31 divided by 4 is 7 in each bag, with 24 shared and 3 left over. Is that right?",
        "Find the mistake. 31 divided by 4 is 7 in each bag, with 24 shared and 3 left over.",
        "You said 31 divided by 4 is 7 in each bag, with 24 shared and 3 left over.",
        "Lina wrote this. 31 divided by 4 is 7 in each bag, with 24 shared and 3 left over.",
        "31 divided by 4 isn't 7 in each bag with 24 shared and 3 left over.",
        "So far, 31 divided by 4 is 7 in each bag, with 24 shared and 7 left over.",
        "31 marbles among 4 is 7 in each bag, with 24 stickers shared and 3 marbles left over.",
        "31 divided by 4 is 7.75 in each bag, with 24 shared and 3 left over.",
    ],
)
def test_and_so_in_english(said):
    assert not does_not_add_up(said, "en")


def test_a_mistake_agreed_on_the_turn_before_is_wrong_on_purpose():
    assert not does_not_add_up(FALSE, before="Te digo una cuenta con un error y la buscas. Ya.")
    # Theirs is no reason to tell them a false one.
    assert does_not_add_up(FALSE, before="¿Cuánto te salió? Creo que está mal.")


def test_over_a_photo_it_may_be_what_the_student_wrote():
    assert not does_not_add_up(FALSE, photo=True)


def test_it_is_asked_again_with_the_numbers_that_fit_and_then_left_out():
    reply = f"{FALSE} ¿Seguimos?"
    again = resolve(reply, State(language="es"), asked_again=False)
    assert isinstance(again, Again)
    assert (again.claim, again.tool) == ("division", None)
    assert "4 × 7 is 28, not 24; 24 + 3 is 27, not 31." in again.note
    assert "31 ÷ 4 is 7 for each, 28 shared out and 3 left over." in again.note
    assert resolve(reply, State(language="es"), asked_again=True) == "¿Seguimos?"
    assert resolve(WELL, State(language="es"), asked_again=False) == WELL


async def test_the_tutor_never_says_the_false_one():
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 6),
        checker=ScriptedChecker(judged="Correct."),
    )
    model = Model(FALSE, WELL)

    said = words(await asked(tutor, Session(), model, "explícame cómo quedó repartido"))
    assert said == f"{WELL} {LINES['es']['unsure'][0]}"
    assert len(model.asked) == 2
    assert "4 × 7 is 28, not 24" in model.asked[1][0].notes
