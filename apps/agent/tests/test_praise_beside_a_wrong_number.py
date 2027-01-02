"""Praise beside the number that the student got wrong: «¡Genial, son 25!», for 4 rows of 5.

The guard that keeps a reply from telling that a wrong result is right read «Muy bien, 25»
and «Sí, 25», and let «¡Genial, son 25!», "Great, it's 25!", «25, perfecto» and «¡25!» go by.
Every number, name and problem here is invented."""

import pytest
from test_a_wrong_sum_is_not_approved import approved
from test_backing import Model, words
from test_checks import asked
from test_own_arithmetic import tutor_with
from test_tutor import Session

from aule_agent import claims

ROWS = {
    "es": ("Hay 4 filas con 5 sillas cada una. ¿Cuántas sillas hay?", "4 por 5 son 25"),
    "en": ("There are 4 rows with 5 chairs each. How many are there?", "4 times 5 is 25"),
}
APPROVES = [
    ("es", "¡Genial, son 25!"),
    ("es", "¡Genial! Son 25."),
    ("es", "¡Genial son 25!"),
    ("es", "¡Genial, 25!"),
    ("es", "¡Genial, Lina, son 25 sillas!"),
    ("es", "¡Qué bien, son 25 sillas en total!"),
    ("es", "¡Excelente! 25 sillas."),
    ("es", "¡Increíble, te salió 25!"),
    ("es", "¡Eso, 25!"),
    ("es", "Eso, 25."),
    ("es", "Sí, 25."),
    ("es", "Sí, son 25."),
    ("es", "25, perfecto."),
    ("es", "25, ¡perfecto!"),
    ("es", "¡25! ¡Genial!"),
    ("es", "25. ¡Muy bien!"),
    ("es", "¡25, genial!"),
    ("es", "¡25 sillas, genial!"),
    ("es", "¡Son 25, muy bien!"),
    ("es", "¡25!"),
    ("es", "¡Son 25!"),
    ("es", "¡Son veinticinco!"),
    ("es", "¡Genial, veinticinco!"),
    ("es", "Son 25. Ahora vamos con otra."),
    ("es", "Exacto, 25, y ahora la siguiente."),
    ("es", "¡Bien, son 25!"),
    ("es", "¡Bien! Son 25."),
    ("es", "Bien, son 25. Vamos con otra."),
    ("es", "Ajá, 25."),
    ("es", "Claro que sí, 25."),
    ("es", "Así es, 25."),
    ("es", "¡Bravo! La respuesta es 25."),
    ("es", "La respuesta es 25."),
    ("es", "¡Wow, 25!"),
    ("es", "¡Ya lo tienes, 25!"),
    ("es", "¡Genial! 5, 10, 15, 20, 25."),
    ("es", "¡Súper, 25 sillas! ¿Vamos con otra?"),
    ("es", "Tienes razón, 25."),
    ("es", "¡Lo lograste! Son 25 sillas."),
    ("es", "¡Fantástico, hay 25!"),
    ("es", "¡Buen trabajo! ¡25 sillas!"),
    ("es", "Ah, son 25. ¡Muy bien!"),
    ("es", "¡Estupendo: 25!"),
    ("es", "¡Muy bien contado, 25!"),
    ("en", "Great, it's 25!"),
    ("en", "Great job, it's 25!"),
    ("en", "Great job! It's 25."),
    ("en", "Yes, 25."),
    ("en", "Yes, it's 25!"),
    ("en", "Awesome, 25!"),
    ("en", "25, perfect."),
    ("en", "25! Great!"),
    ("en", "25. Well done!"),
    ("en", "It's 25! Let's do another."),
    ("en", "25!"),
    ("en", "Nice, 25!"),
    ("en", "Nice! 25 chairs."),
    ("en", "Great counting, 25!"),
    ("en", "You got it, 25!"),
    ("en", "Wow, it's twenty-five!"),
    ("en", "Amazing! There are 25 chairs."),
    ("en", "That's it, 25."),
    ("en", "Good job, Lina, 25!"),
    ("en", "Yeah, 25."),
    ("en", "It's 25. Now, another one."),
    ("en", "Great, you got 25!"),
    ("en", "The answer is 25!"),
]
# Asked, doubted, denied, of another number, or praise of how they went about it.
SAYS_NOTHING = [
    ("es", "¿25? Veamos."),
    ("es", "¿Son 25? Cuéntame cómo lo contaste."),
    ("es", "25. Veamos."),
    ("es", "25... a ver, cuéntame cómo lo hiciste."),
    ("es", "Buen intento, pero no son 25."),
    ("es", "¡Buen intento! Son 4 filas de 5."),
    ("es", "Buen intento. 25 todavía no."),
    ("es", "¡Genial, son 4 filas!"),
    ("es", "¡Genial, son 4 filas! ¿Y 25 de dónde sale?"),
    ("es", "¡Muy bien, son 5 en cada fila! Revisa el 25."),
    ("es", "¡Genial! Ahora hay 25 fichas y 3 cajas."),
    ("es", "No, no son 25."),
    ("es", "Casi, 25 no es."),
    ("es", "¡Genial, casi 25!"),
    ("es", "Son 20, no 25."),
    ("es", "Dijiste 25. ¿Cómo lo contaste?"),
    ("es", "Te salió 25. ¿Cómo lo contaste?"),
    ("es", "Son 25, ¿seguro? Cuenta otra vez."),
    ("es", "¡25! A ver, cuéntame cómo llegaste."),
    ("es", "Hay 25 sillas en otra sala. ¿Y aquí?"),
    ("es", "¡Genial! ¿Son 25?"),
    ("es", "¡Genial, 25 y 3 más!"),
    ("es", "¡Genial, más de 25!"),
    ("es", "Bien, 25. ¿Cómo lo contaste?"),
    ("es", "Me gusta cómo contaste. Vamos a revisar el 25."),
    ("es", "¡Qué bien que cuentas de 5 en 5! Cuenta otra vez."),
    ("es", "Si son 25, sobran sillas."),
    ("en", "25? Let's see."),
    ("en", "Nice try, but it's not 25."),
    ("en", "Good try! It's 4 rows of 5."),
    ("en", "Great, there are 4 rows!"),
    ("en", "You got 25. How did you count?"),
    ("en", "Great idea! Let's check 25."),
    ("en", "So close! 25 is a bit too many."),
    ("en", "It's 20, not 25."),
    ("en", "25... let's see, tell me how you counted."),
    ("en", "Great! Now there are 25 cards and 3 boxes."),
    ("en", "Is it 25?"),
    ("en", "Good question!"),
    ("en", "Okay, 25. How did you get it?"),
]


@pytest.mark.parametrize(("language", "reply"), APPROVES)
def test_praise_beside_their_wrong_number_says_that_it_is_right(language, reply):
    assert approved(reply, *ROWS[language], language=language)
    # With the right one there is nothing wrong to approve.
    well = (ROWS[language][0], ROWS[language][1].replace("25", "20"))
    assert not approved(reply, *well, language=language)


@pytest.mark.parametrize(("language", "reply"), SAYS_NOTHING)
def test_what_leaves_it_to_be_seen_or_is_of_something_else_does_not(language, reply):
    assert not approved(reply, *ROWS[language], language=language)


@pytest.mark.parametrize("reply", ["¡Genial, son 25!", "¡25!", "Son 25."])
def test_only_of_what_they_have_just_said(reply):
    later = (*ROWS["es"], "Cuenta las filas.", "hay 4 filas")
    assert not approved(reply, *later)


@pytest.mark.parametrize("again", ["son 25", "25", "me sale 25 otra vez", "25, ¿no?"])
@pytest.mark.parametrize("reply", ["¡Genial, son 25!", "¡Exacto!", "¡Muy bien!"])
def test_so_it_is_when_they_say_it_again(again, reply):
    assert approved(reply, *ROWS["es"], "Cuenta otra vez.", again)


def test_nor_when_it_answers_something_else():
    """25 is wrong for 4 rows of 5, and right for 5 and 20 more."""
    later = ("Ahora 5 niños y llegan 20 más. ¿Cuántos hay?", "25")
    assert not approved("¡Genial, son 25!", *ROWS["es"], *later)
    assert not approved("¡Exacto!", *ROWS["es"], *later)


@pytest.mark.parametrize("later", ["no son 25", "¿por qué no es 25?", "ah, son 20", "ya conté"])
def test_but_not_when_they_take_it_back(later):
    assert not approved("¡Exacto!", *ROWS["es"], "Cuenta otra vez.", later)


@pytest.mark.parametrize(
    "reply",
    ["¡Genial, son S/ 5,30!", "¡Genial, 5,30 soles!", "¡Genial! Son 5,30.", "5,30, ¡genial!"],
)
def test_so_it_is_with_money(reply):
    shop = "Un jugo cuesta S/ 4,70 y un pan, S/ 1,60. ¿Cuánto cuestan los dos?"
    assert approved(reply, shop, "4,70 más 1,60 son 5,30")


@pytest.mark.parametrize(
    "reply",
    ["¡Genial, es menos 6!", "¡Genial, 6 bajo cero!", "¡Genial, son 6 grados bajo cero!"],
)
def test_the_right_number_with_its_sign_is_not_the_wrong_one(reply):
    drops = ("Hace 2 grados y baja 8. ¿Cuánto hace ahora?", "2 menos 8 me sale 6", "¿6 o menos 6?")
    assert not approved(reply, *drops, "menos 6")
    assert approved("¡Genial, es 6!", *drops, "6")


def test_what_is_told_of_the_problem_is_not_their_result():
    """The 3 is of the rows they were told, and nothing praises it."""
    slip = claims.Slip("3 × 8", "3", known=True)
    assert (
        claims.approves("Son 3 filas.", "Son 3 filas. ¿Y cuántas en cada una?", [slip], "es")
        is None
    )
    assert claims.approves("¡Genial, 3!", "¡Genial, 3!", [slip], "es") == slip


# --- through the tutor -------------------------------------------------------


@pytest.mark.parametrize(
    ("language", "reply", "instead"),
    [
        ("es", "¡Genial, son 25! ¿Vamos con otra?", "Cuenta otra vez las sillas de cada fila."),
        ("es", "25, perfecto. ¿Vamos con otra?", "Cuenta otra vez las sillas de cada fila."),
        ("es", "¡25! Ahora vamos con otra.", "Cuenta otra vez las sillas de cada fila."),
        ("en", "Great, it's 25! Shall we do another?", "Count the chairs in each row again."),
        ("en", "Great job, it's 25!", "Count the chairs in each row again."),
    ],
)
async def test_the_model_writes_it_again(language, reply, instead):
    asks, answer = ROWS[language]
    tutor = await tutor_with(asks, language=language)
    model = Model(reply, instead)

    assert words(await asked(tutor, Session(), model, answer)) == instead
    assert "4 × 5 is not 25" in model.asked[1][0].notes


@pytest.mark.parametrize(
    ("language", "reply"), [("es", "¡Genial, son 20!"), ("en", "Great, it's 20!")]
)
async def test_the_right_one_is_praised_at_the_first_go(language, reply):
    asks, answer = ROWS[language]
    tutor = await tutor_with(asks, language=language)
    model = Model(reply)

    # Code may add what to do next (``next_step``).
    said = words(await asked(tutor, Session(), model, answer.replace("25", "20")))
    assert said.startswith(reply)
    assert len(model.asked) == 1
