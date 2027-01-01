"""Children write their steps on with one equals sign after another: "6 x 13 = 6 x 10 = 60 y
6 x 3 = 18, entonces 60 más 18 = 78". The first is no claim that 6 × 13 is 6 × 10, and the
tutor said "Casi" to that right answer. Every number here is invented."""

import pytest
from test_a_wrong_sum_is_not_approved import at_hand
from test_backing import Model, words
from test_checks import asked, spoken
from test_own_arithmetic import told_in, tutor_with
from test_right_answer import own_work
from test_tutor import Session

from aule_agent import claims
from aule_agent.next_step import LINES

ASKED = {"es": "¿Cuánto es 6 × 13?", "en": "What is 6 × 13?"}
CHAIN = {
    "es": "6 x 13 = 6 x 10 = 60 y 6 x 3 = 18, entonces 60 más 18 = 78",
    "en": "6 x 13 = 6 x 10 = 60 and 6 x 3 = 18, so 60 plus 18 = 78",
}
STOPS = "6 x 13 = 6 x 10 = 60"
SLIPS_AT_THE_END = CHAIN["es"].replace("78", "79")
REFUSED = {"es": "Casi. Vuelve a sumar 60 más 18.", "en": "Almost. Add 60 plus 18 again."}


def facts(said, language="es"):
    return [
        (fact.expression, fact.said, fact.right)
        for fact in claims.check(said, [], [], language).facts
    ]


def wrong(said, language="es"):
    slips = at_hand("¡Hola! ¿Qué hacemos hoy?", said, language=language)
    return [(slip.expression, slip.said) for slip in slips]


# --- through the tutor -------------------------------------------------------


@pytest.mark.parametrize("language", ["es", "en"])
async def test_the_model_reads_no_wrong_step(language):
    tutor = await tutor_with(ASKED[language], language=language)
    told = told_in((await spoken(tutor, Session(), CHAIN[language]))[0])

    assert "Right: 6 × 10 = 60; 6 × 3 = 18; 60 + 18 = 78." in told and "Wrong" not in told
    assert "tell them now that it is right" in told


@pytest.mark.parametrize("language", ["es", "en"])
async def test_the_tutor_does_not_refuse_it(language):
    tutor = await tutor_with(ASKED[language], language=language)
    model = Model(REFUSED[language])

    said = words(await asked(tutor, Session(), model, CHAIN[language]))

    confirmed = claims.confirmation([claims.Fact("60 + 18", "78", True)], language)
    assert said == f"{confirmed} {LINES[language]['unsure'][0]}"


async def test_the_screen_marks_it_once_it_is_finished():
    _, screen = await own_work(CHAIN["es"], ASKED["es"])
    assert len(screen.told) == 1
    for said in (STOPS, SLIPS_AT_THE_END):
        _, screen = await own_work(said, ASKED["es"])
        assert screen.told == []


async def test_half_done_it_is_neither_right_nor_wrong():
    tutor = await tutor_with(ASKED["es"])
    told = told_in((await spoken(tutor, Session(), STOPS))[0])

    assert "Right: 6 × 10 = 60." in told and "Wrong" not in told
    assert "60 is not what 6 × 13 comes to" in told and "78" not in told
    assert "never that the answer is right" in told


async def test_a_slip_at_the_end_is_the_step_to_go_over():
    tutor = await tutor_with(ASKED["es"])
    told = told_in((await spoken(tutor, Session(), SLIPS_AT_THE_END))[0])

    assert "Wrong: 60 + 18 = 79." in told


# --- what is read ------------------------------------------------------------


@pytest.mark.parametrize(
    ("said", "steps", "language"),
    [
        (CHAIN["es"], ["6 × 10", "6 × 3", "60 + 18"], "es"),
        (CHAIN["en"], ["6 × 10", "6 × 3", "60 + 18"], "en"),
        (
            "6 por 13 es 6 por 10 es 60 y 6 por 3 es 18 y 60 más 18 son 78",
            ["6 × 10", "6 × 3", "60 + 18"],
            "es",
        ),
        (
            "6 times 13 equals 6 times 10 equals 60 and 6 times 3 is 18, so 60 plus 18 is 78",
            ["6 × 10", "6 × 3", "60 + 18"],
            "en",
        ),
        ("38 + 25 = 38 + 20 = 58 + 5 = 63", ["38 + 20", "58 + 5"], "es"),
        # Each number split, one left for later, a rounded one, and the other signs.
        (
            "38 + 25 = 30 + 20 = 50 y 8 + 5 = 13, 50 + 13 = 63",
            ["30 + 20", "8 + 5", "50 + 13"],
            "es",
        ),
        ("15 + 8 + 7 = 15 + 8 = 23 + 7 = 30", ["15 + 8", "23 + 7"], "es"),
        ("38 + 25 = 40 + 25 = 65 - 2 = 63", ["40 + 25", "65 − 2"], "es"),
        ("52 - 17 = 52 - 10 = 42 - 7 = 35", ["52 − 10", "42 − 7"], "es"),
        # A product added up.
        ("4 x 15 = 15 + 15 = 30 + 15 = 45 + 15 = 60", ["15 + 15", "30 + 15", "45 + 15"], "es"),
        (
            "3 times 15 is 15 plus 15 is 30, 30 plus 15 is 45",
            ["15 + 15", "30 + 15"],
            "en",
        ),
        ("96 ÷ 4 = 80 ÷ 4 = 20 y 16 ÷ 4 = 4, 20 + 4 = 24", ["80 ÷ 4", "16 ÷ 4", "20 + 4"], "es"),
    ],
)
def test_steps_that_end_in_the_result_are_right(said, steps, language):
    checked = claims.check(said, [], [], language)
    assert checked.right and checked.unsure == ()
    assert [fact.expression for fact in checked.facts] == steps
    assert wrong(said, language) == []


def test_a_step_written_on_from_the_one_before_is_read_by_itself():
    said = "6 x 13 = 6 x 10 = 60 + 6 x 3 = 18 = 78"
    assert ("6 × 3", "18", True) in facts(said)
    assert claims.check(said, [], [ASKED["es"]], "es", last=ASKED["es"]).right
    assert wrong(said) == []


@pytest.mark.parametrize(
    "said", [STOPS, "38 + 25 = 38 + 20 = 58", "6 por 13 es 6 por 10 es 60", STOPS + " + 3 = 63"]
)
def test_steps_that_stop_before_it_are_not_the_answer(said):
    checked = claims.check(said, [], [ASKED["es"]], "es", last=ASKED["es"])
    assert not checked.right and not checked.direct and checked.awaited == ()
    assert all(fact.right for fact in checked.facts) and "may still be to do" in checked.aside
    assert wrong(said) == []


def test_going_on_past_it_is_not_the_answer_either():
    said = "3 x 15 = 15 + 15 = 30 + 15 = 45, 45 + 15 = 60"
    checked = claims.check(said, [], [], "es")
    assert not checked.right and "60 is not what 3 × 15 comes to" in checked.aside


def test_only_the_wrong_step_is_wrong():
    assert wrong(SLIPS_AT_THE_END) == [("60 + 18", "79")]
    assert [fact for fact in facts(SLIPS_AT_THE_END) if not fact[2]] == [("60 + 18", "79", False)]
    assert wrong("6 x 13 = 6 x 10 = 50") == [("6 × 10", "50")]


@pytest.mark.parametrize(
    ("said", "false"),
    [
        ("6 x 13 = 60", ("6 × 13", "60", False)),
        ("3 + 4 = 8 + 1", ("3 + 4", "8 + 1", False)),
        ("3 + 4 = 8 + 1 = 9", ("3 + 4", "8 + 1", False)),
        # No result after it: it says that they are the same.
        ("6 x 13 = 6 x 10", ("6 × 13", "6 × 10", False)),
        # Added first: a mistake, and no part of it.
        ("25 + 3 x 2 = 25 + 3 = 28 x 2 = 56", ("25 + 3 × 2", "25 + 3", False)),
        # With nothing before it, the 5 is left out.
        ("5 + 2 x 3 = 6", ("5 + 2 × 3", "6", False)),
    ],
)
def test_a_false_equality_is_still_one(said, false):
    assert false in facts(said)


def test_the_product_of_equal_groups_worked_out_in_parts_answers():
    question = "6 cajas con 13 lápices cada una. ¿Cuántos lápices hay?"
    checked = claims.check(CHAIN["es"], [], [question], "es", last=question)
    held = claims.of_a_product(checked, CHAIN["es"], question, (6, 13), "es")
    assert held.right and held.direct
