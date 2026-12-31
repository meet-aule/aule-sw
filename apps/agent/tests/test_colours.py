"""The colour each bar is seen in, by its name (``colours``), and what the tutor
tells and reads of it. The page works out the same (contracts/visuals/bar-colours.json,
apps/playground/test/bar-colours.test.ts). Every chart and name here is invented."""

import json
import random
from itertools import pairwise

import pytest

from aule_agent import bars, colours, depiction
from aule_agent.events import contracts_dir

TABLE = json.loads((contracts_dir() / "visuals" / "bar-colours.json").read_text(encoding="utf-8"))


def teams(first: str, second: str, labels: tuple[str, str] = ("Lunes", "Martes")):
    values = ([6, 8], [5, 9])
    return {
        "kind": "bar_chart",
        "title": "Puntos",
        "series": [first, second],
        "bars": [
            {"label": name, "values": pair} for name, pair in zip(labels, values, strict=True)
        ],
    }


@pytest.mark.parametrize("case", TABLE["cases"], ids=lambda case: ", ".join(case["names"]))
def test_each_bar_has_the_colour_of_the_table_both_sides_are_held_to(case):
    assert list(colours.of(case["names"], case.get("beside", ()))) == case["colours"]


def test_no_bar_has_a_colour_another_is_named_after_and_none_is_next_to_its_own():
    pick = random.Random(7)
    words = [word for group in colours.WORDS.values() for word in sorted(group)]
    for _ in range(3000):
        names = [
            " ".join(pick.sample(["Equipo", "Los", "Salón A", pick.choice(words)], 2))
            for _ in range(pick.randint(1, 12))
        ]
        painted = colours.of(names)
        for at, colour in enumerate(painted):
            others = {
                said for n, name in enumerate(names) if n != at for said in colours.named(name)
            }
            assert colour not in others, names
        # With every colour of the page and the grey named, the ink alone is left.
        if "grey" not in {said for name in names for said in colours.named(name)}:
            assert all(one != next_ for one, next_ in pairwise(painted)), names


# Regression: in a class the chart of «Equipo Azul» and «Equipo Verde» was painted by
# place, Azul in orange and Verde in blue, and the tutor named them so.
@pytest.mark.parametrize(
    ("chart", "seen", "told"),
    [
        (
            teams("Equipo Azul", "Equipo Verde"),
            "The student sees Equipo Azul in blue, Equipo Verde in green: ",
            "Lunes: Equipo Azul (blue) 6, Equipo Verde (green) 8; "
            "Martes: Equipo Azul (blue) 5, Equipo Verde (green) 9",
        ),
        (
            teams("Equipo Verde", "Equipo Azul"),
            "The student sees Equipo Verde in green, Equipo Azul in blue: ",
            "Lunes: Equipo Verde (green) 6, Equipo Azul (blue) 8; "
            "Martes: Equipo Verde (green) 5, Equipo Azul (blue) 9",
        ),
        (
            teams("Niñas", "Niños", ("Azul", "Naranja")),
            "The student sees Niñas in green, Niños in pink: ",
            "Azul: Niñas (green) 6, Niños (pink) 8; Naranja: Niñas (green) 5, Niños (pink) 9",
        ),
    ],
)
def test_the_tutor_is_told_the_colours_that_are_seen(chart, seen, told):
    assert depiction.bars(chart).startswith(seen)
    assert bars.told(bars.of(chart)) == told


@pytest.mark.parametrize(
    ("said", "chart", "right"),
    [
        ("La barra azul del lunes llega a 6.", teams("Equipo Azul", "Equipo Verde"), True),
        ("La barra azul del lunes llega a 8.", teams("Equipo Azul", "Equipo Verde"), False),
        ("La barra verde del lunes llega a 8.", teams("Equipo Azul", "Equipo Verde"), True),
        ("Las verdes llegan a 5.", teams("Equipo Azul", "Equipo Verde"), False),
        # By the name's own colour, which the page does not have, and by the one seen.
        ("La barra roja del lunes llega a 6.", teams("Equipo Rojo", "Equipo Azul"), True),
        ("La barra roja del lunes llega a 8.", teams("Equipo Rojo", "Equipo Azul"), False),
        ("La barra naranja del lunes llega a 8.", teams("Equipo Rojo", "Equipo Azul"), False),
        # Over the label «Azul», the boys' bar is the green one.
        ("La barra verde de Azul llega a 8.", teams("Niñas", "Niños", ("Azul", "Rojo")), True),
        ("La barra verde de Azul llega a 6.", teams("Niñas", "Niños", ("Azul", "Rojo")), False),
        # Which one «azul» is cannot be told, and no bar here is orange: any of Monday's.
        ("La barra azul del lunes llega a 8.", teams("Azul claro", "Azul oscuro"), True),
        ("La barra azul del lunes llega a 6.", teams("Azul claro", "Azul oscuro"), True),
        ("La barra naranja del lunes llega a 8.", teams("Equipo Azul", "Equipo Verde"), True),
    ],
)
def test_a_bar_named_by_its_colour_is_read_as_the_one_seen(said, chart, right):
    read = bars.readings(said, chart, "es")

    assert [one.right for one in read] == [right]


def test_a_bar_of_one_series_is_named_by_any_form_of_its_colour():
    chart = {
        "kind": "bar_chart",
        "title": "Color favorito",
        "bars": [{"label": "Rojo", "value": 7}, {"label": "Azul", "value": 4}],
    }

    assert [one.right for one in bars.readings("La roja llega a 4.", chart, "es")] == [False]
    assert [one.right for one in bars.readings("La roja llega a 7.", chart, "es")] == [True]
