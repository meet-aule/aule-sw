"""The exam's question had a chart, and it is over. The student asks for one with two groups,
and what the model draws for it was refused as the exam's: from then on it gave its problems
by voice alone. A chart of other things, with other numbers or with a second series is the
tutor's own; the exam's own does not come back by itself, and the model is told what it may
draw instead. Every question, chart and number here is invented."""

import pytest
from test_checks import spoken
from test_question_put_again import PUT_AGAIN
from test_review import reviewing
from test_the_tutors_own_chart_in_an_exam import chart, of_one_group
from test_tutor import Session, tool

from aule_agent.review import Question, Review
from aule_agent.tutor import SHOWN

SPORT = Question(
    4,
    "¿Cuántos votos más tuvo fútbol que vóley?",
    "3 votos",
    ("3 votos", "5 votos", "8 votos", "13 votos"),
    of_one_group("Deporte favorito", Fútbol=8, Vóley=5),
)
SPORT_EN = Question(
    4,
    "How many more votes did soccer get than tennis?",
    "3 votes",
    ("3 votes", "5 votes", "8 votes", "13 votes"),
    of_one_group("Favorite sport", Soccer=8, Tennis=5),
)
# What they say to end the exam, what they ask for then, and its two groups.
TALK = {
    "es": (SPORT, ("3 votos", "Ya."), "Quiero uno con dos grupos, niños y niñas."),
    "en": (SPORT_EN, ("3 votes", "Okay."), "I want one with two groups, boys and girls."),
}
GROUPS = {"es": ["Niños", "Niñas"], "en": ["Boys", "Girls"]}
# The same things with a second series, and others with other numbers.
WITH_BOTH = {
    "es": chart("Deporte favorito", GROUPS["es"], Fútbol=(8, 3), Vóley=(5, 6)),
    "en": chart("Favorite sport", GROUPS["en"], Soccer=(8, 3), Tennis=(5, 6)),
}
OTHER_THINGS = {
    "es": chart("Fruta favorita", GROUPS["es"], Mango=(4, 7), Uva=(6, 2)),
    "en": chart("Favorite fruit", GROUPS["en"], Mango=(4, 7), Grape=(6, 2)),
}


async def asking_for_one(language):
    """A tutor whose exam is over, and who is asked for a chart with two groups."""
    question, turns, asks = TALK[language]
    tutor, drawn, _ = reviewing(question, language=language)
    for said in turns:
        await spoken(tutor, Session(), said)
    assert tutor._review.done
    await spoken(tutor, Session(), asks)
    return tutor, drawn, question


# Regression: #1066. The second series was named over bars of one number each. It was refused
# as the exam's, and not for what it lacked: a number for each group.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_second_series_over_the_same_bars_is_not_the_exams(language, caplog):
    tutor, drawn, question = await asking_for_one(language)
    before = list(drawn)
    caplog.set_level("INFO")

    told = await tool(tutor, "show")({**question.show, "series": GROUPS[language]})

    assert told != PUT_AGAIN.format(4) and "values" in told and drawn == before
    assert "already over refused" not in caplog.text
    assert (await tool(tutor, "show")(dict(WITH_BOTH[language]))).startswith(SHOWN)
    assert drawn == [*before, WITH_BOTH[language]]


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("charts", [WITH_BOTH, OTHER_THINGS], ids=["both groups", "others"])
async def test_the_chart_they_ask_for_goes_up(language, charts):
    tutor, drawn, _ = await asking_for_one(language)

    assert (await tool(tutor, "show")(dict(charts[language]))).startswith(SHOWN)
    assert drawn[-1] == charts[language]


# The exam's own stays off, under any title, and the refusal says what to draw instead.
@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("title", [None, "Votos", "Votes"])
async def test_the_exams_own_is_refused_and_one_of_the_tutors_is_asked_for(language, title):
    tutor, drawn, question = await asking_for_one(language)
    before, own = list(drawn), dict(question.show)

    told = await tool(tutor, "show")(own if title is None else {**own, "title": title})

    assert told == PUT_AGAIN.format(4) and drawn == before
    assert "draw one of your own, with other numbers" in told
    assert (await tool(tutor, "show")(dict(OTHER_THINGS[language]))).startswith(SHOWN)
    assert drawn == [*before, OTHER_THINGS[language]]


BY_GROUP = Question(
    6,
    "¿Cuántas niñas más que niños eligieron vóley?",
    "4",
    ("3", "4", "5", "8"),
    chart("Deporte favorito", ("Niños", "Niñas"), Fútbol=(8, 3), Vóley=(2, 6)),
)


@pytest.mark.parametrize(
    ("question", "drawn", "its_own"),
    [
        (SPORT, SPORT.show, True),
        (SPORT, WITH_BOTH["es"], False),
        (SPORT, {**SPORT.show, "series": ["Niños", "Niñas"]}, False),
        (SPORT, of_one_group("Deporte favorito", Fútbol=7, Vóley=4), False),
        (SPORT, of_one_group("Mascotas", Perro=8, Gato=5), False),
        (BY_GROUP, BY_GROUP.show, True),
        (BY_GROUP, {**BY_GROUP.show, "title": "Votos"}, True),
        (BY_GROUP, chart("Deporte favorito", ("A", "B"), Fútbol=(8, 3), Vóley=(2, 6)), False),
        (BY_GROUP, chart("Deporte favorito", ("Niños", "Niñas"), Fútbol=(7, 4)), False),
        (BY_GROUP, chart("Mascotas", ("Niños", "Niñas"), Perro=(8, 3), Gato=(2, 6)), False),
        (BY_GROUP, of_one_group("Deporte favorito", Fútbol=11, Vóley=8), False),
    ],
)
def test_only_its_very_bars_are_the_exams(question, drawn, its_own):
    review = Review((question,), 0, reached=True)

    refused = review.put_again(drawn, TALK["es"][2], "es")

    assert refused == (PUT_AGAIN.format(question.number) if its_own else "")
