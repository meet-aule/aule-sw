"""A number told of a group is right only if it has it on the day spoken of. «El martes el
Grupo Sol juntó 8 tapas y el Grupo Mar juntó 7» was taken for the chart's, as the Grupo Mar
has 7 on Thursday, and totals were read over it. Every chart and turn here is invented."""

import pytest
from test_a_bar_told_whole import heard
from test_a_total_after_the_bars_are_told import CHART, THIRTEEN, TUESDAY, WEDNESDAY, each, sought

from aule_agent import bars

# On Tuesday they have 8 and 5, on Wednesday 9 and 2, and on Thursday 4 and 7.
SAME_DAY = {
    "es": [
        "El martes el Grupo Sol juntó 8 tapas y el Grupo Mar juntó {}.",
        "El martes el Grupo Sol juntó 8 tapas y el Grupo Mar {}.",
        "El Grupo Sol juntó 8 tapas el martes y el Grupo Mar juntó {}.",
        "El martes, el Grupo Sol juntó 8 tapas, pero el Grupo Mar juntó {} tapas.",
        "El martes la barra naranja llega a 8 y la azul llega a {}.",
        "El martes juntaron 13: el Grupo Sol juntó 8 y el Grupo Mar juntó {}.",
    ],
    "en": [
        "On Tuesday the Sun Group collected 8 caps and the Moon Group collected {}.",
        "The Sun Group collected 8 caps on Tuesday and the Moon Group collected {}.",
    ],
}
# With no day, they are of the one that was asked about.
NO_DAY = {
    "es": [
        "El Grupo Sol juntó 8 tapas y el Grupo Mar juntó {}.",
        "El martes el Grupo Sol juntó 8 tapas. El Grupo Mar juntó {}.",
        "El martes juntaron 13 en total: 8 del Grupo Sol y {} del Grupo Mar.",
    ],
    "en": ["The Sun Group collected 8 caps and the Moon Group collected {}."],
}
# Each number with its own day, or of the whole week.
OTHER_DAYS = {
    "es": [
        "El martes el Grupo Sol juntó 8 tapas y el jueves el Grupo Mar juntó 7.",
        "El martes el Grupo Sol juntó 8 tapas y el Grupo Mar juntó 7 el jueves.",
        "El Grupo Sol juntó 8 tapas el martes y el Grupo Mar juntó 7 el jueves.",
        "El Grupo Sol juntó 8 tapas el martes y 9 el miércoles.",
        "El martes el Grupo Sol juntó 8 tapas y el Grupo Mar juntó 18 en toda la semana.",
    ],
    "en": ["On Tuesday the Sun Group collected 8 caps and the Moon Group got 7 on Thursday."],
}


def later(told, language):
    """What the total of Wednesday comes to, a turn after the tutor says ``told``."""
    before = TUESDAY[language], THIRTEEN[language]
    found = sought(*before, told, ">ya", WEDNESDAY[language], language=language)
    return found and found[0]


@pytest.mark.parametrize(("language", "line"), each(SAME_DAY))
def test_a_group_told_after_another_is_of_the_same_day(language, line):
    for number, right in (("5", True), ("7", False), ("6", False)):
        *_, one = bars.readings(line.format(number), CHART[language], language)
        assert (one.said, one.right) == (number, right)
        assert [(bar.label, bar.value) for bar in one.bars] == [
            (CHART[language]["bars"][1]["label"], 5)
        ]


@pytest.mark.parametrize(("language", "line"), [*each(SAME_DAY), *each(NO_DAY)])
def test_what_it_has_on_another_day_stops_the_totals(language, line):
    assert later(line.format(5), language) == 11
    assert later(line.format(7), language) is None


@pytest.mark.parametrize(("language", "told"), each(OTHER_DAYS))
def test_a_number_with_its_own_day_is_of_that_one(language, told):
    assert all(one.right for one in bars.readings(told, CHART[language], language))
    assert later(told, language) == 11


def test_the_same_number_may_be_right_of_one_day_and_not_of_the_next():
    line = (
        "El martes el Grupo Sol juntó 8 y el Grupo Mar juntó 5, y el miércoles el Grupo Sol "
        "juntó 9 y el Grupo Mar juntó {}."
    )
    assert later(line.format(2), "es") == 11
    assert later(line.format(5), "es") is None


def test_so_it_is_when_the_student_tells_them():
    asked = "¿Cuántas tapas juntó el Grupo Sol el martes?"
    turn = "El Grupo Sol juntó 8 el martes y el Grupo Mar juntó {}"
    # The 5 was told wrong, as of the Grupo Sol.
    assert heard(turn.format(5), asked) == [("8", True, 1), ("5", True, 1)]
    assert heard(turn.format(7), asked) == [("8", True, 1), ("7", False, 1)]
