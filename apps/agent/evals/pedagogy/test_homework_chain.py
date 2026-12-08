"""The homework chain's measurement (``homework_chain.py``) on an invented
problem: no model, no compiled checker and no MGSM file."""

import json
import re
from fractions import Fraction

import homework_chain as chain

from aule_agent import homework_math as math

BOXES = chain.Problem(
    "boxes",
    "Un tren tiene 15 vagones y cada vagón lleva 11 cajas. ¿Cuántas cajas lleva el tren?",
    ("165",),
    (("plus one", "166"),),
    "cajas",
)
SOLVED = {"expression": "15*11", "cross_check": "165", "hint": "¿Cuántos vagones hay?"}


def test_the_unit_is_what_the_question_counts():
    assert chain.asked_unit(BOXES.text) == "cajas"
    assert chain.asked_unit("Tiene 5 soles y gasta 2. ¿Cuánto dinero le queda?") == ""


def test_a_phrasing_is_said_only_when_the_problem_has_what_it_needs():
    assert chain.turns(chain.SAID["me salen N unidad"], BOXES, "165") == [
        BOXES.text + " Me salen 165 cajas."
    ]
    assert chain.turns(chain.SAID["(otro turno) N"], BOXES, "165") == [BOXES.text, "165."]
    no_unit = chain.Problem("x", "Tiene 5 soles y gasta 2. ¿Cuánto dinero le queda?", ("3",), ())
    assert chain.turns(chain.SAID["me salen N unidad"], no_unit, "3") is None
    step = chain.NOT_RESULTS["(otro turno) un paso que el tutor pidió"]
    assert chain.between("(otro turno) un paso que el tutor pidió", BOXES) == (
        "Vamos por partes. ¿Cuánto es 15 por 11?"
    )
    assert chain.turns(step, BOXES) == [BOXES.text, "165"]


def test_more_problems_are_read_in_the_shape_documented(tmp_path):
    path = tmp_path / "problems.json"
    item = {"id": "a", "problem": BOXES.text, "right": ["165"], "wrong": ["166"], "unit": ""}
    path.write_text(json.dumps([item]))

    assert chain.read_problems(path) == [
        chain.Problem("a", BOXES.text, ("165",), (("listed", "166"),), "cajas")
    ]


def test_how_the_tutor_ends_is_the_verdict():
    assert chain.verdict(math.feedback(True, "", "es")) == "accepted"
    assert chain.verdict(math.feedback(False, "una pista", "es")) == "rejected"
    assert chain.verdict(math.feedback(None, "", "es")) == "unsure"
    assert chain.verdict("") == "left"


class Reads:
    """The platform here: the one number in the words, and its comparison."""

    exercise = None

    async def read_homework(self, said):
        numbers = re.findall(r"\d+", said)
        return numbers[0] if len(numbers) == 1 else None

    async def verify_homework(self, expression, cross_check, proposed, rounding="none"):
        return Fraction(proposed) == Fraction(cross_check)


async def test_each_phrasing_is_judged_as_the_tutor_judges_it(monkeypatch):
    said = {name: chain.SAID[name] for name in ("me salen N unidad", "(otro turno) N")}
    step = "(otro turno) un paso que el tutor pidió"
    monkeypatch.setattr(chain, "SAID", said)
    monkeypatch.setattr(chain, "NOT_RESULTS", {step: chain.NOT_RESULTS[step]})
    rows = []

    await chain.judge(BOXES, 1, {"first": SOLVED, "review": SOLVED}, Reads(), rows.append)

    assert {(row["said"], row["truth"]): row["outcome"] for row in rows} == {
        ("(directo)", "right"): "accepted",
        ("(directo)", "wrong"): "rejected",
        ("me salen N unidad", "right"): "accepted",
        ("me salen N unidad", "wrong"): "rejected",
        # A later number that is not the result: nothing is said of it.
        ("(otro turno) N", "right"): "accepted",
        ("(otro turno) N", "wrong"): "left",
        # The number answers the step the tutor asked, not the problem.
        (step, "none"): "not heard",
    }
    # The stand-in solver is gone once the problem is judged.
    assert math.solve.__module__ == "aule_agent.homework_math"
