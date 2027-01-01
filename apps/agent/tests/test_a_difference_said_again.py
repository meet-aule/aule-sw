"""The totals that come after a question of a difference are read though the tutor says the
answer again: «¡Sí! 3 tapas más» was taken for 3 more tapas that the bars do not have. Only
with that very number, and of those bars. Every chart and turn here is invented."""

import pytest
from test_a_total_after_the_bars_are_told import CHART, WEDNESDAY, each, sought
from test_a_total_from_monday_to_friday import EXACTLY, OVER_AGAIN, answered, over
from test_backing import Model
from test_bars_after_a_story import after

# On Tuesday the Grupo Sol has 8 and the other one 5.
MORE = {
    "es": "¿Cuántas tapas más juntó el Grupo Sol que el Grupo Mar el martes?",
    "en": "How many more caps did the Sun Group collect than the Moon Group on Tuesday?",
}
THREE = {"es": ">Tres", "en": ">Three"}
AGAIN = {
    "es": [
        "¡Sí! 3 tapas más.",
        "¡Muy bien! Son 3 tapas más.",
        "Sí, juntó 3 más.",
        "El martes el Grupo Sol juntó 3 tapas más.",
        "El Grupo Mar juntó 3 menos.",
        "Sí, la diferencia es 3.",
        "La diferencia entre los dos grupos es de 3 tapas.",
        "Hay 3 tapas de diferencia.",
        "Ganó por 3.",
        "El Grupo Sol le ganó por 3 al Grupo Mar.",
        "El Grupo Mar perdió por 3.",
        "La barra naranja es 3 más alta.",
        "Sí, 3 tapas más, porque 8 menos 5 es 3.",
        "¡Exacto! Del 5 al 8 hay 3.",
        "8 menos 5 es 3, así que el Grupo Sol juntó 3 tapas más.",
        "El Grupo Sol juntó 8 y el Grupo Mar 5, así que juntó 3 más.",
        "La diferencia es 3: el Grupo Sol juntó 8 y el Grupo Mar, 5.",
    ],
    "en": [
        "Yes! 3 more caps.",
        "That's 3 more.",
        "The Sun Group collected 3 more caps on Tuesday.",
        "Yes, the difference is 3.",
        "The difference between the two groups is 3 caps.",
        "It won by 3.",
        "Yes, 3 more, because 8 minus 5 is 3.",
    ],
}
# Another number, other bars, the other one ahead, or something added or taken away.
A_STORY = {
    "es": [
        "¡Sí! 4 tapas más.",
        "¡Sí! 8 tapas más.",
        "Sí, la diferencia es 4.",
        "Ganó por 5.",
        "Sí, 3 tapas más, porque 9 menos 6 es 3.",
        "El Grupo Sol juntó 8 y el Grupo Mar 4, así que juntó 3 más.",
        "Juntaron 3 más el jueves.",
        "Juntó 3 más el jueves.",
        "El miércoles ganó por 3.",
        "El Grupo Mar juntó 3 más.",
        "El Grupo Mar: 3 más.",
        "El Grupo Mar juntó 5, así que juntó 3 más.",
        "El Grupo Mar ganó por 3.",
        "El Grupo Mar ganó por 3 de diferencia.",
        "El Equipo C juntó 3 más.",
        "Juntaron 3 más.",
        "Los dos grupos juntaron 3 más.",
        "Luego juntó 3 más.",
        "También juntó 3 más.",
        "Y juntó 3 más.",
        "Juntó 3 más después.",
        "Sí, 3 más, y juntó 3 más.",
        "Sí, 3 más, y luego perdió 5.",
        "Ganó 3 más.",
        "Perdió 3.",
        "Le regalaron 3 más.",
        "Trajo 3 más.",
        "Le faltan 3 más.",
        "No juntó 3 más.",
    ],
    "en": [
        "Yes! 4 more caps.",
        "They collected 3 more on Thursday.",
        "Then it collected 3 more.",
        "It also collected 3 more.",
        "The Moon Group won by 3.",
        "It lost 3.",
        "It needs 3 more.",
    ],
}


def later(told, *, language="es", asked=None, answer=None):
    """What the total of Wednesday comes to after the tutor says ``told``: asked in the same
    line, and a turn later."""
    before = asked or MORE[language], answer or THREE[language]
    total = WEDNESDAY[language]
    return (
        sought(*before, f"{told} {total}", language=language),
        sought(*before, f"{told} ¿Seguimos?", ">ya", total, language=language),
    )


@pytest.mark.parametrize(("language", "told"), each(AGAIN))
def test_the_difference_said_again_stops_nothing(language, told):
    assert later(told, language=language) == ((11, ("9 + 2",)),) * 2


@pytest.mark.parametrize(("language", "told"), each(A_STORY))
def test_another_number_or_a_story_does(language, told):
    assert later(told, language=language) == (None, None)


@pytest.mark.parametrize(
    ("asked", "answer", "told", "stops"),
    [
        ("¿Por cuánto ganó el Grupo Sol el martes?", ">3", "¡Sí! Ganó por 3.", False),
        ("¿Por cuánto ganó el Grupo Sol el martes?", ">3", "Sí, 3 tapas más.", False),
        ("¿Por cuánto ganó el Grupo Sol el martes?", ">3", "Ganó por 2.", True),
        ("¿Por cuánto perdió el Grupo Mar el martes?", ">3", "Perdió por 3.", False),
        ("¿Por cuánto perdió el Grupo Mar el martes?", ">3", "Perdió 3.", True),
        (
            "¿Cuál es la diferencia entre el Grupo Sol y el Grupo Mar el martes?",
            ">3",
            "Sí, la diferencia es 3.",
            False,
        ),
        (
            "¿Cuántas tapas menos juntó el Grupo Mar que el Grupo Sol el martes?",
            ">3",
            "Sí, juntó 3 menos.",
            False,
        ),
        (
            "¿Cuántas tapas menos juntó el Grupo Mar que el Grupo Sol el martes?",
            ">3",
            "Sí, juntó 3 más.",
            True,
        ),
        # Of the same group on two days: 9 and 8.
        (
            "¿Cuántas tapas más juntó el Grupo Sol el miércoles que el martes?",
            ">1",
            "¡Sí! Una tapa más.",
            False,
        ),
        (
            "¿Cuántas tapas más juntó el Grupo Sol el miércoles que el martes?",
            ">1",
            "El martes juntó 1 más.",
            True,
        ),
    ],
)
def test_so_it_is_however_it_was_asked(asked, answer, told, stops):
    expected = None if stops else (11, ("9 + 2",))
    assert later(told, asked=asked, answer=answer) == (expected, expected)


@pytest.mark.parametrize("told", ["¡Sí! 3 tapas más.", "Sí, la diferencia es 3.", "Ganó por 3."])
def test_it_is_only_the_difference_just_asked_for(told):
    # After a total, or one bar, nobody asked by how many.
    for asked, answer in (
        ("¿Cuántas tapas juntaron los dos grupos en total el martes?", ">13"),
        ("¿Cuántas tapas juntó el Grupo Sol el martes?", ">8"),
    ):
        assert later(told, asked=asked, answer=answer) == (None, None)
    assert sought(f"{told} {WEDNESDAY['es']}") is None


async def test_the_total_after_it_is_told_right():
    lines = MORE["es"], THREE["es"], f"¡Sí! 3 tapas más. {WEDNESDAY['es']}"
    for turn, right in (("Once.", True), ("Doce.", False)):
        tutor = await over(CHART["es"])
        await after(tutor, *lines)
        said, check = await answered(tutor, Model(OVER_AGAIN["es"], EXACTLY["es"]), turn)

        assert (said == EXACTLY["es"]) is right
        assert ("Right: " in check) is right
