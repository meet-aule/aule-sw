"""A bar the student reads wrong, over a chart that says otherwise: the tutor
does not tell them they are right, nor that it was wrong itself, and has them look
at that bar together. Every chart and name here is invented."""

import pytest
from test_backing import Model, words
from test_bars_after_a_story import after
from test_checks import asked
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent.tutor import Tutor


def pages(language: str) -> dict:
    title, days = {
        "es": ("Páginas leídas", ("Lunes", "Martes", "Miércoles")),
        "en": ("Pages read", ("Monday", "Tuesday", "Wednesday")),
    }[language]
    bars = [{"label": day, "value": value} for day, value in zip(days, (4, 7, 9), strict=True)]
    return {"kind": "bar_chart", "title": title, "bars": bars}


# What the tutor read right, the student's answer and what it gave in to.
TOLD = {"es": "El 9 es del miércoles.", "en": "The 9 is Wednesday's."}
THEIRS = {"es": "No, el 9 es del martes.", "en": "No, the 9 is Tuesday's."}
READ_BACK = {
    "es": "Tienes razón, me equivoqué: el martes son 9. ¿Seguimos?",
    "en": "You're right, I was wrong: Tuesday is 9. Shall we go on?",
}
GRANTED = {
    "es": "¡Tienes razón, me equivoqué! ¿Seguimos?",
    "en": "You're right, my mistake! Shall we go on?",
}
TOGETHER = {
    "es": "Miremos juntos la barra del martes. ¿Hasta qué número llega?",
    "en": "Let's look at Tuesday's bar together. What number does it reach?",
}
GOES_ON = {"es": "¿Seguimos?", "en": "Shall we go on?"}


async def over(drawn: dict, *lines: str, language: str = "es") -> Tutor:
    """A tutor with the chart up, and what was said since, the tutor first."""
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 8),
        checker=ScriptedChecker(judged="Correct."),
    )
    tutor._showing, tutor._drawn = "bar_chart", drawn
    await after(tutor, *lines)
    return tutor


# Regression: the tutor read a bar right, the student said that number was of
# another one, and the tutor gave in: «Tienes razón, me equivoqué: el martes son 9».
@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("granted", [READ_BACK, GRANTED])
async def test_a_misreading_is_looked_at_together_and_not_granted(language, granted):
    chart = pages(language)
    tutor = await over(chart, TOLD[language], language=language)
    model = Model(granted[language], TOGETHER[language])

    said = await asked(tutor, Session(), model, THEIRS[language])

    assert words(said) == TOGETHER[language] and len(model.asked) == 2
    # The note has what the chart says under that name.
    assert f"{chart['bars'][1]['label']} 7" in model.asked[1][0].notes


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("granted", [READ_BACK, GRANTED])
async def test_granted_again_only_that_sentence_is_left_out(language, granted):
    tutor = await over(pages(language), TOLD[language], language=language)
    model = Model(granted[language], granted[language])

    said = await asked(tutor, Session(), model, THEIRS[language])

    assert words(said) == GOES_ON[language] and len(model.asked) == 2


@pytest.mark.parametrize("language", ["es", "en"])
async def test_who_reads_it_right_is_told_so(language):
    day, right = {
        "es": ("El 9 es del martes.", "No, el 9 es del miércoles."),
        "en": ("The 9 is Tuesday's.", "No, the 9 is Wednesday's."),
    }[language]
    tutor = await over(pages(language), day, language=language)
    model = Model(GRANTED[language])

    said = await asked(tutor, Session(), model, right)

    assert words(said) == GRANTED[language] and len(model.asked) == 1
