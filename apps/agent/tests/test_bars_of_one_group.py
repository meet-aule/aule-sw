"""A group named once for several bars («el Equipo Sol juntó 9 el miércoles y 5
el jueves»): each number is held to that group's bar, and not to the other's of
the same day. Every case here is invented."""

import pytest
from test_a_right_sum_of_other_numbers import CAPS, MISREAD, TEAMS
from test_backing import Model, words
from test_checks import asked
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent import bars
from aule_agent.backing import State, unbacked
from aule_agent.tutor import Tutor


def misread(reply, drawn=TEAMS, language="es"):
    """Whether the reply is asked again for a number that a bar does not have."""
    tools = frozenset({"show"})
    state = State("bar_chart", drawn=drawn, screen=True, tools=tools, language=language)
    return any(claim.name == "bar_values" for claim, _ in unbacked(reply, state))


@pytest.mark.parametrize(
    "told",
    [
        "El Equipo Sol juntó 9 tapas el miércoles y {} el jueves.",
        "El Equipo Sol juntó 9 el miércoles, {} el jueves y 11 el viernes.",
        "El miércoles el Equipo Sol juntó 9 y el jueves juntó {}.",
        "El miércoles el Equipo Sol juntó 9 y el jueves {}.",
        "El Equipo Sol: el miércoles 9 y el jueves {}.",
        "El Equipo Sol tiene 9 tapas del miércoles y {} del jueves.",
        "La barra naranja llega a 9 el miércoles y a {} el jueves.",
        "Mira el Equipo Sol. El miércoles juntó 9 y el jueves juntó {}.",
        # The question that goes with it asks for a total, and tells none.
        "El Equipo Sol juntó 9 el miércoles y {} el jueves, ¿cuántas juntó en total?",
        "Si el Equipo Sol juntó 9 el miércoles y {} el jueves, ¿cuántas juntó en total?",
        "¿Cuántas juntó en total el Equipo Sol, si juntó 9 el miércoles y {} el jueves?",
        # What only announces it makes no story of it.
        "Ahora una un poco más difícil: el Equipo Sol juntó 9 el miércoles y {} el jueves.",
        "Va otro reto más difícil. El Equipo Sol juntó 9 el miércoles y {} el jueves.",
        "Ahora una de dos pasos: el Equipo Sol juntó 9 el miércoles y {} el jueves.",
        "¡Muy bien! Ahora otra más larga: el Equipo Sol juntó 9 el miércoles y {} el jueves.",
    ],
)
def test_a_number_of_the_other_group_is_no_reading_of_this_one(told):
    assert misread(told.format(5))
    assert not misread(told.format(12))


@pytest.mark.parametrize(
    "told",
    [
        "Team Sun collected 9 caps on Wednesday and {} on Thursday.",
        "On Wednesday Team Sun collected 9 and on Thursday {}.",
        "Look at Team Sun. On Wednesday it got 9 and on Thursday it got {}.",
        "Now a slightly harder one: Team Sun collected 9 on Wednesday and {} on Thursday.",
        "If Team Sun collected 9 on Wednesday and {} on Thursday, how many in all?",
        "Team Sun collected 9 on Wednesday and {} on Thursday, so how many in total?",
    ],
)
def test_so_it_is_in_english(told):
    assert misread(told.format(5), CAPS, "en")
    assert not misread(told.format(12), CAPS, "en")


@pytest.mark.parametrize(
    "told",
    [
        # Both groups, whichever is named, and what one has over the other.
        "El Equipo Sol juntó 9 el miércoles y el Equipo Luna juntó 5 el jueves.",
        "El jueves el Equipo Sol juntó 12 y el otro 5.",
        "El Equipo Sol ganó el jueves: 12 a 5.",
        "Mira el Equipo Sol. El jueves juntaron 17 entre los dos.",
        "Mira el Equipo Sol. El jueves hubo 17 tapas.",
        "El jueves juntó 5, menos que el Equipo Sol.",
        "El Equipo Sol juntó 7 más que el Equipo Luna el jueves.",
        "El Equipo Sol juntó 9 el miércoles y 12 el jueves: 21 en total.",
        # A story, something supposed, a word of the student's and a date.
        "Imagina que el Equipo Sol juntó 9 el miércoles y 5 el jueves.",
        "El Equipo Sol perdió 7 tapas el jueves. El jueves le quedan 5.",
        "Al Equipo Sol le regalan 2 tapas el lunes: ahora el lunes tiene 6 y el martes 7.",
        "El Equipo Sol gastó 5 tapas el jueves y 2 el martes.",
        "Dijiste que el Equipo Sol juntó 9 el miércoles y 5 el jueves.",
        "¿El Equipo Sol juntó 5 el jueves?",
        "El Equipo Sol jugó el miércoles 9 y el jueves 10.",
        "Cada niño del Equipo Sol juntó 2 el lunes y 3 el martes.",
    ],
)
def test_what_is_not_told_of_that_group_is_said_as_written(told):
    assert not misread(told)


@pytest.mark.parametrize(
    ("line", "found"),
    [
        ("¿Cuántas juntó el Equipo Sol el lunes y el martes?", ([4, 7], 11)),
        ("Mira el Equipo Luna. ¿Cuántas juntó entre el lunes y el martes?", ([5, 3], 8)),
        ("¿Cuántas más juntó el Equipo Sol que el Equipo Luna el jueves?", ([12, 5], 7)),
        ("¿Cuántas juntó el Equipo Luna en total?", ([5, 3, 9, 5, 2], 24)),
        # The days between may count or not.
        ("¿Cuántas juntó el Equipo Sol entre el lunes y el jueves?", ([4, 7, 9, 12], None)),
        # The tutor's own misreading of a bar is still about that bar.
        (MISREAD, ([9, 12], 21)),
        # No bar is named, or not all of them, or it goes on from something else.
        ("¿Cuántas juntaron en total?", None),
        ("¿Cuántas juntó el Equipo Sol desde el jueves?", None),
        ("El jueves el Equipo Sol juntó 12. ¿Cuántas juntó en total?", None),
        ("¿Y con el viernes?", None),
        ("¿Cuántas le faltan al Equipo Sol el jueves para llegar a 20?", None),
        ("El Equipo Sol juntó 12 el jueves y regaló 5. ¿Cuántas le quedan?", None),
        ("Imagina que el Equipo Sol juntó 6 el lunes. ¿Cuántas juntó el lunes?", None),
    ],
)
def test_the_bars_a_question_is_about(line, found):
    sought = bars.sought([(False, "Mira el gráfico."), (True, "ya"), (False, line)], TEAMS, "es")

    assert (sought and ([bar.value for bar in sought.bars], sought.worth)) == found


async def test_the_tutor_is_asked_again_for_what_it_misread():
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 6),
        checker=ScriptedChecker(judged="Correct."),
    )
    tutor._showing, tutor._drawn = "bar_chart", TEAMS
    well = MISREAD.replace("y 5 el", "y 12 el")
    model = Model(MISREAD, well)

    assert words(await asked(tutor, Session(), model, "ya, otra")) == well
    assert len(model.asked) == 2
