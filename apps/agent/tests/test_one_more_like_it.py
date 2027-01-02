"""What comes before a new exercise is no part of it: «Una más parecida:», and what the one
before came to, «Sí, 24 cm es el perímetro.». Code read none of them, and said nothing of the
answer. «Una caja más:» adds one, and with any doubt it is none. Every case here is invented."""

import pytest
from test_checks import spoken
from test_own_arithmetic import told_in, tutor_with
from test_tutor import Session

from aule_agent import equal_groups

SIDES = {
    "es": "Un hexágono tiene 6 lados iguales de 3 cm cada uno. ¿Cuánto mide su perímetro?",
    "en": "A hexagon has 6 equal sides of 3 cm each. What is its perimeter?",
}
BOXES = {
    "es": "Hay 3 cajas con 5 lápices cada una. ¿Cuántos lápices hay?",
    "en": "There are 3 boxes with 5 pencils each. How many pencils are there?",
}
BEFORE = [
    ("es", "Una más parecida:"),
    ("es", "Una más:"),
    ("es", "Va una más:"),
    ("es", "Va una más parecida:"),
    ("es", "Ahora una más:"),
    ("es", "Otra más:"),
    ("es", "¡Exacto! Una más:"),
    ("es", "Ahora una parecida:"),
    ("es", "Sí, 24 cm es el perímetro."),
    ("es", "¡Muy bien! Sí, 24 cm es el perímetro. Va una más:"),
    ("es", "Sí, el perímetro es 24 cm."),
    ("es", "Sí, son 20."),
    ("en", "One more:"),
    ("en", "One more like it:"),
    ("en", "Here's one more:"),
    ("en", "Yes, 24 cm is the perimeter."),
    ("en", "Yes, the perimeter is 24 cm. One more:"),
]
PART_OF_IT = [
    ("es", f"Una caja más: {BOXES['es']}"),
    ("es", f"Hay una más: {BOXES['es']}"),
    ("es", "Hay 3 cajas con 5 lápices cada una. Una más: ¿cuántos lápices hay?"),
    ("es", "Hay 3 cajas con 5 lápices cada una. Y una más. ¿Cuántos lápices hay?"),
    ("es", f"Sí, hay 8 lápices en la mesa. {BOXES['es']}"),
    ("es", f"Luis tiene 8 lápices. {BOXES['es']}"),
    ("es", "Sí, son 8 lápices. También hay 3 cajas con 5 lápices cada una. ¿Cuántos lápices hay?"),
    ("es", f"No, 24 cm no es el perímetro. {SIDES['es']}"),
    ("es", f"24 cm es el perímetro. {SIDES['es']}"),
    ("en", f"One more box: {BOXES['en']}"),
    ("en", f"There is one more: {BOXES['en']}"),
    ("en", "There are 3 boxes with 5 pencils each. One more: how many pencils are there?"),
    ("en", f"No, 24 cm is not the perimeter. {SIDES['en']}"),
]


@pytest.mark.parametrize(("language", "before"), BEFORE)
def test_it_is_no_part_of_the_new_one(language, before):
    assert equal_groups.asked(f"{before} {SIDES[language]}", language) == (6, 3)
    assert equal_groups.asked(f"{before} {BOXES[language]}", language) == (3, 5)


@pytest.mark.parametrize(("language", "line"), PART_OF_IT)
def test_what_may_be_part_of_it_leaves_it_unread(language, line):
    assert equal_groups.asked(line, language) is None


@pytest.mark.parametrize(
    ("language", "before"), [BEFORE[0], BEFORE[2], BEFORE[8], BEFORE[13], BEFORE[15]]
)
async def test_so_the_answer_is_told_right_or_wrong(language, before):
    for turn, verdict in (("18", "Right: 6 × 3 = 18."), ("21", "Wrong: 6 × 3 = 21.")):
        tutor = await tutor_with(f"{before} {SIDES[language]}", language=language)
        turn_ctx, _ = await spoken(tutor, Session(), turn)

        assert verdict in told_in(turn_ctx)


async def test_and_with_a_box_more_it_is_told_nothing():
    tutor = await tutor_with(f"Una caja más: {BOXES['es']}")
    await spoken(tutor, Session(), "15")

    assert tutor._turn.verified.facts == ()
