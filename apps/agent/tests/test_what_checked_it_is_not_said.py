"""That something verified their answer is never told to the student. Every case is
invented."""

import pytest
from test_review import CAKE, reviewing
from test_written import hears, no_wait  # noqa: F401

from aule_agent.unsaid import without_our_checks


# Regression: #992. «Tu respuesta verificada» was read aloud to a child.
@pytest.mark.parametrize(
    ("said", "heard"),
    [
        ("Tu respuesta verificada es 28.", "Tu respuesta es 28."),
        ("Tu respuesta, verificada, es 28.", "Tu respuesta es 28."),
        ("Tu respuesta correcta verificada es 28.", "Tu respuesta correcta es 28."),
        ("28, respuesta verificada.", "28."),
        ("¡Muy bien! Tu respuesta está verificada.", "¡Muy bien! Tu respuesta es correcta."),
        ("Verificado: son 28 gansos.", "Son 28 gansos."),
        ("¡Comprobado: son 28!", "¡Son 28!"),
        ("Bien. Está comprobado: son 28.", "Bien. Son 28."),
        ("Correcto y verificado. ¿Vamos con otra?", "Correcto. ¿Vamos con otra?"),
        ("28 está verificada y es correcta.", "28 es correcta."),
        ("Your verified answer is 28.", "Your answer is 28."),
        ("Your answer is verified. Next one?", "Your answer is right. Next one?"),
    ],
)
def test_what_verified_the_answer_is_left_out(said, heard):
    assert without_our_checks(said) == heard


@pytest.mark.parametrize(
    "said",
    [
        "Comprueba tu suma: 14 + 14.",
        "¿Ya la comprobaste contando?",
        "Tu respuesta todavía no está comprobada: cuenta otra vez.",
        "Es una ley comprobada por la ciencia.",
        "Check your answer: is it 28?",
    ],
)
def test_what_they_check_themselves_stays(said):
    assert without_our_checks(said) == said


async def test_the_student_does_not_hear_it():
    tutor, _, _ = reviewing(CAKE)
    heard = await hears(tutor, "¿así?", "Tu respuesta verificada va bien. ¿Cuántas tajadas hay?")
    assert heard == "Tu respuesta va bien. ¿Cuántas tajadas hay?"
