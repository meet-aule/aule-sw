"""Told «Ahora dime cuántas tapas juntó el Grupo Sol el miércoles», with no question mark,
the number a student gives is read as of that bar, as when they are asked. It is how the
tutor goes on once the chart is back up. Every chart and turn here is invented."""

import pytest
from test_a_bar_told_whole import CAPS, heard, with_the_chart
from test_backing import Model
from test_bars_after_a_story import turn_of

from aule_agent import bars

# On Wednesday the Grupo Sol has 9 and the other one 2.
TO_SAY_IT = {
    "es": [
        "Ahora dime cuántas tapas juntó el Grupo Sol el miércoles.",
        "Dime cuántas tapas juntó el Grupo Sol el miércoles.",
        "Ahora, dime cuántas tapas juntó el Grupo Sol el miércoles.",
        "Mira el miércoles y dime cuántas tapas juntó el Grupo Sol.",
        "Ahora mira el miércoles y dime cuántas tapas juntó el Grupo Sol ese día.",
        "Ahora te toca una tabla. Mira el gráfico y dime cuántas tapas juntó el Grupo Sol el "
        "miércoles.",
        "Mira el miércoles: dime cuántas tapas juntó el Grupo Sol.",
        "Aquí está otra vez el gráfico. Ahora dime cuántas tapas juntó el Grupo Sol el miércoles.",
        "Ahora cuéntame cuántas tapas juntó el Grupo Sol el miércoles.",
        "Ahora dime hasta qué número llega la barra naranja del miércoles.",
    ],
    "en": [
        "Now tell me how many caps the Sun Group collected on Wednesday.",
        "Now look at Wednesday and tell me how many caps the Sun Group collected that day.",
        "Look at Wednesday: tell me how many caps the Sun Group collected.",
    ],
}
# No number, or another one than what the bar has.
SOMETHING_ELSE = {
    "es": [
        "Dime cómo lo pensaste.",
        "Ahora mira el Grupo Sol el miércoles y dime cómo lo pensaste.",
        "Ahora dime cómo sabes cuántas tapas juntó el Grupo Sol el miércoles.",
        "Ahora dime qué día juntó más tapas el Grupo Sol.",
        "Ahora dime cuántas tapas más juntó el Grupo Sol el miércoles.",
        "Ahora dime cuántas tapas le faltan al Grupo Sol el miércoles.",
        "Dime cuántas tapas tiene ahora el Grupo Sol el miércoles.",
        "El Grupo Sol regaló 2 el miércoles. Ahora dime cuántas tapas tiene el Grupo Sol.",
    ],
    "en": [
        "Tell me how you thought about it.",
        "Now tell me how you know how many caps the Sun Group collected on Wednesday.",
        "Now tell me how many more caps the Sun Group collected on Wednesday.",
    ],
}


def each(of):
    return [(language, one) for language in of for one in of[language]]


@pytest.mark.parametrize(("language", "told"), each(TO_SAY_IT))
def test_the_number_is_of_that_bar(language, told):
    assert heard("9", told, language=language) == [("9", True, 1)]
    assert heard("7", told, language=language) == [("7", False, 1)]


@pytest.mark.parametrize(("language", "told"), each(SOMETHING_ELSE))
def test_nothing_is_read_when_it_asks_for_something_else(language, told):
    for number in ("9", "7"):
        assert heard(number, told, language=language) == []


@pytest.mark.parametrize(
    ("language", "told"),
    [
        ("es", "Ahora dime cuántas tapas juntaron los dos grupos en total el miércoles."),
        ("es", "Ahora mira el miércoles y dime cuántas tapas juntaron los dos grupos en total."),
        ("en", "Now tell me how many caps the two groups collected in all on Wednesday."),
    ],
)
def test_so_it_is_with_their_total(language, told):
    of_it = bars.sought([(False, told)], CAPS[language], language)

    assert of_it and (of_it.worth, of_it.worked) == (11, ("9 + 2",))


async def test_the_model_reads_whether_it_is_right():
    for turn, verdict in (("Nueve", "Right: "), ("Siete", "Wrong: they read 7")):
        tutor = await with_the_chart("es", TO_SAY_IT["es"][0])
        _, checks = await turn_of(tutor, Model(*["¿Seguimos?"] * 4), turn)

        assert len(checks) == 1 and verdict in checks[0]
