"""A chart asked for over several days or months, sent with only one of them
(``groups``). Every case here is invented."""

from unittest.mock import AsyncMock

import pytest
from test_tutor import ALLOW, ScriptedGates, Session, hear, tool

from aule_agent.tutor import SHOWN, Tutor

DAYS = {
    "es": ("Lunes", "Martes", "Miércoles", "Jueves", "Viernes"),
    "en": ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday"),
}
TEAMS = {"es": ["Equipo Sol", "Equipo Luna"], "en": ["Sun team", "Moon team"]}
ASKED = {
    "es": "Hazme un gráfico de barras dobles de lunes a viernes, de dos equipos.",
    "en": "Make me a double bar chart from Monday to Friday, with two teams.",
}


def pairs(language: str, *labels: str) -> dict:
    return {
        "kind": "bar_chart",
        "series": TEAMS[language],
        "bars": [{"label": label, "values": [6 + at, 9 - at]} for at, label in enumerate(labels)],
    }


# Regression: asked for a double bar chart from Monday to Friday, the tutor drew a
# single pair, «Día 1», and stayed with it.
@pytest.mark.parametrize(("language", "only"), [("es", "Día 1"), ("en", "Monday")])
async def test_one_pair_for_a_week_goes_back_to_the_model_once(language, only):
    screen = AsyncMock(return_value=None)
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language=language, gates=gates, show=screen)
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), ASKED[language])

    refused = await show(pairs(language, only))

    # Nothing went up, and the note says what the chart is short of.
    named = ", ".join(DAYS[language][:4])
    assert refused.startswith("Not drawn") and named.lower() in refused.lower()
    screen.assert_not_awaited()
    assert not gates.spoken_texts
    # The one with the five days goes up; and so does the same one, sent again.
    assert (await show(pairs(language, *DAYS[language]))).startswith(SHOWN)
    screen.assert_awaited_once()
    assert await hear(tutor, Session(), ASKED[language])
    assert (await show(pairs(language, only))).startswith("Not drawn")
    assert (await show(pairs(language, only))).startswith(SHOWN)


@pytest.mark.parametrize(
    ("words", "drawn"),
    [
        (ASKED["es"], pairs("es", *DAYS["es"])),
        ("Hazme un gráfico de barras dobles de dos equipos.", pairs("es", "Día 1")),
        ("Hazme un gráfico de barras dobles del lunes.", pairs("es", "Lunes")),
        (ASKED["es"], {"kind": "exercise", "title": "Datos", "lines": ["Lunes: 6 y 9"]}),
    ],
)
async def test_any_other_chart_goes_up_at_once(words, drawn):
    screen = AsyncMock(return_value=None)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), show=screen)
    assert await hear(tutor, Session(), words)

    assert (await tool(tutor, "show")(drawn)).startswith(SHOWN)
    screen.assert_awaited_once()
