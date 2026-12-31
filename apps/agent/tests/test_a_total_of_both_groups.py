"""A question that says how its total is made, «¿cuántos votos tiene Perro en
total, sumando los dos grupos?», asks for that sum: the right one was told
«Casi». Every chart and turn here is invented."""

import pytest
from test_a_total_from_monday_to_friday import OVER_AGAIN, is_told_right, turn_over

from aule_agent import bars

PETS = {
    "es": {
        "kind": "bar_chart",
        "title": "Mascota favorita",
        "series": ["Grupo 1", "Grupo 2"],
        "bars": [
            {"label": "Gato", "values": [5, 3]},
            {"label": "Perro", "values": [6, 9]},
            {"label": "Pez", "values": [2, 4]},
        ],
    },
    "en": {
        "kind": "bar_chart",
        "title": "Favorite pet",
        "series": ["Group 1", "Group 2"],
        "bars": [
            {"label": "Cat", "values": [5, 3]},
            {"label": "Dog", "values": [6, 9]},
            {"label": "Fish", "values": [2, 4]},
        ],
    },
}
ADDED = {
    "es": [
        "¿Cuántos votos tiene Perro en total, sumando los dos grupos?",
        "¿Cuántos votos tiene Perro sumando los dos grupos?",
        "¿Cuántos votos tiene Perro en total, juntando los dos grupos?",
        "¿Cuántos votos tiene Perro en total, contando los dos?",
        "¿Cuántos votos tiene Perro en total, contando a los dos grupos?",
        "¿Cuántos votos tiene Perro en total, uniendo los dos grupos?",
        "¿Cuántos votos tuvo Perro en total, sumando las dos barras?",
        "¿Cuántos votos tiene Perro en total, sumando ambos grupos?",
        "¿Cuántos votos tiene Perro en total si sumamos los dos grupos?",
        "¿Cuántos votos tiene Perro si sumas ambos grupos?",
        "Si juntas los dos grupos, ¿cuántos votos tiene Perro?",
        # It goes on from another question, or from what was just looked at.
        "¿Y cuántos votos tiene Perro en total, sumando los dos grupos?",
        "Mira Perro. ¿Cuántos votos tiene en total, sumando los dos grupos?",
    ],
    "en": [
        "How many votes does Dog have in all, adding both groups?",
        "How many votes does Dog have if you add the two groups?",
        "How many votes does Dog have if we add both groups?",
        "How many votes does Dog have altogether, adding the two groups together?",
        "How many votes does Dog have in total, counting both groups?",
        "How many votes does Dog have if you put both groups together?",
        "If you add both groups, how many votes does Dog have?",
        "Look at Dog. How many votes does it have in all, adding both groups?",
    ],
}
# What it asked next, with a number for each group and the pet named once.
BOTH_TOLD = {
    "es": [
        "Perro tiene 6 del Grupo 1 y 9 del Grupo 2. ¿Cuánto suman esos dos números?",
        "En Perro, el Grupo 1 tiene 6 y el Grupo 2 tiene 9. ¿Cuánto suman?",
    ],
    "en": ["Dog has 6 from Group 1 and 9 from Group 2. How much do they add up to?"],
}
# It adds something else, or takes only some of them.
OTHERS = {
    "es": [
        "¿Cuántos votos tiene Perro sumando 2 más?",
        "¿Cuántos votos tiene Perro en total, sumando los dos grupos y 2 más?",
        "¿Cuántos votos tiene Perro en total, sumando los de Gato?",
        "¿Cuántos votos tiene Perro en total, sumando los del Grupo 2?",
        "¿Cuántos votos tiene Perro en total, sumando otro grupo?",
        "¿Cuántos votos tiene Perro en total, sumando los tres grupos?",
        "¿Cuántos votos tiene Perro contando los nuevos?",
        "¿Cuántos votos tiene Perro en total, contando un grupo?",
        "¿Cuántos votos tiene Perro en total, contando solo el primer grupo?",
        "¿Cuántos votos tiene Perro en total, sumando los dos grupos y quitando los nulos?",
        "¿Cuántos votos tiene Perro en total, sumando los dos últimos?",
        "¿Cuántos votos tiene Perro en total, sin sumar los dos grupos?",
        "¿Cuántos votos más que Gato tiene Perro, sumando los dos grupos?",
        "¿Cuántos votos tiene cada mascota, sumando los dos grupos?",
        # Of two pets: it does not say whose the numbers are.
        "Gato y Perro tienen 6 del Grupo 1 y 9 del Grupo 2. ¿Cuánto suman?",
    ],
    "en": [
        "How many votes does Dog have adding 2 more?",
        "How many votes does Dog have in all, adding the ones for Cat?",
        "How many votes does Dog have if you add 2 votes?",
        "How many votes does Dog have if you add another group?",
        "How many votes does Dog have if you count only one group?",
        "How many votes does Dog have without adding both groups?",
    ],
}


def each(of):
    return [(language, line) for language in of for line in of[language]]


# Regression: nothing was verified, and the model alone told the right sum «Casi».
@pytest.mark.parametrize(("language", "line"), each(ADDED) + each(BOTH_TOLD))
async def test_the_sum_it_asks_for_is_told_right(language, line):
    await is_told_right(PETS[language], language, line, "15", "6 + 9 = 15")


@pytest.mark.parametrize(("language", "line"), each(OTHERS))
async def test_nothing_is_told_when_it_adds_something_else(language, line):
    said, check, times = await turn_over(PETS[language], language, line, "15")

    assert (said, times) == (OVER_AGAIN[language], 1) and "Right" not in check


async def test_nor_of_a_wrong_sum():
    said, check, times = await turn_over(PETS["es"], "es", ADDED["es"][0], "14")

    assert (said, times) == (OVER_AGAIN["es"], 1) and "Verified" not in check


@pytest.mark.parametrize(
    ("language", "line", "worth"),
    [
        *((language, line, 15) for language, line in each(ADDED) + each(BOTH_TOLD)),
        *((language, line, None) for language, line in each(OTHERS)),
    ],
)
def test_what_such_a_question_comes_to(language, line, worth):
    sought = bars.sought([(False, line)], PETS[language], language)

    assert (sought and sought.worth) == worth
