"""«Un jugo cuesta S/ 4,70 y un pan, S/ 1,60. ¿Cuánto cuestan los dos?» is 4,70 + 1,60.

With nothing registered there was nothing to judge the answer against: «6,30» alone got no
word from code, and a right change was told «casi, pero no». Code poses the plainest two:
what two things cost together, and the change of a payment. With three things, or «dos
jugos», or any doubt, the story stays with the model.
"""

from dataclasses import replace

import pytest
from test_checks import spoken, the_tutor_said
from test_review import BOXES, reviewing
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent.platform import OpenExercise
from aule_agent.tutor import Tutor

BOTH = {
    "es": "Un jugo cuesta S/ 4,70 y un pan, S/ 1,60. ¿Cuánto cuestan los dos?",
    "en": "A juice costs S/ 4.70 and a roll, S/ 1.60. How much do both cost?",
}
CHANGE = {
    "es": "Pagas con S/ 20 algo de S/ 12,60. ¿Cuánto te dan de vuelto?",
    "en": "You pay with S/ 20 for something that costs S/ 12.60. How much change do you get?",
}
JUICE_AND_ROLL = "Un jugo cuesta S/ 4,70 y un pan, S/ 1,60."
POSED = [
    ("es", BOTH["es"], "4,70 + 1,60"),
    ("es", "Un jugo cuesta S/4.70 y un pan, S/1.60. ¿Cuánto pagas por los dos?", "4,70 + 1,60"),
    (
        "es",
        "El lápiz cuesta 3,50 soles. El borrador, 1,20 soles. ¿Cuánto es en total?",
        "3,50 + 1,20",
    ),
    (
        "es",
        "Compras un jugo de 4 soles con 70 céntimos y un pan de 50 céntimos. "
        "¿Cuánto pagas en total?",
        "4,70 + 0,50",
    ),
    (
        "es",
        "Una torta cuesta doce soles con cincuenta. Un té, tres soles. "
        "¿Cuánto cuestan los dos juntos?",
        "12,50 + 3",
    ),
    ("es", "¿Cuánto cuestan juntos un jugo de S/ 4,70 y un pan de S/ 1,60?", "4,70 + 1,60"),
    (
        "es",
        "Si compras un jugo de S/ 4,70 y un pan de S/ 1,60, ¿cuánto pagas en total?",
        "4,70 + 1,60",
    ),
    ("es", f"{JUICE_AND_ROLL} Si compras los dos, ¿cuánto pagas?", "4,70 + 1,60"),
    ("es", f"{JUICE_AND_ROLL} ¿Cuánto cuestan un jugo y un pan?", "4,70 + 1,60"),
    (
        "es",
        "Una torta cuesta S/ 7,90 y un té, S/ 2,30. ¿Cuánto cuestan la torta y el té juntos?",
        "7,90 + 2,30",
    ),
    ("es", f"{JUICE_AND_ROLL} ¿Cuánto pagas por las dos cosas?", "4,70 + 1,60"),
    ("es", f"{JUICE_AND_ROLL} ¿Cuánto es todo?", "4,70 + 1,60"),
    ("es", "Un kilo de papa cuesta S/ 2,80 y uno de arroz, S/ 4. ¿Cuánto es en total?", "2,80 + 4"),
    ("es", f"¡Muy bien! Son S/ 5,10. {BOTH['es']}", "4,70 + 1,60"),
    ("es", f"Ahora otra. {BOTH['es']}", "4,70 + 1,60"),
    ("es", f"Vamos a la tienda. {BOTH['es']}", "4,70 + 1,60"),
    ("es", f"{BOTH['es']} Tómate tu tiempo.", "4,70 + 1,60"),
    ("es", CHANGE["es"], "20 - 12,60"),
    (
        "es",
        "Un libro cuesta S/ 12,60 y pagas con un billete de S/ 20. ¿Cuánto es tu vuelto?",
        "20 - 12,60",
    ),
    (
        "es",
        "Pagas con 20 soles una torta de 12 soles con 60. ¿Cuánto vuelto recibes?",
        "20 - 12,60",
    ),
    ("es", "Ana compra un libro de S/ 12,60 y paga con S/ 20. ¿Cuánto le devuelven?", "20 - 12,60"),
    ("es", "Si pagas con S/ 20 algo de S/ 12,60, ¿cuánto te dan de vuelto?", "20 - 12,60"),
    ("en", BOTH["en"], "4.70 + 1.60"),
    (
        "en",
        "The juice costs $4.70. The roll costs $1.60. How much do they cost together?",
        "4.70 + 1.60",
    ),
    (
        "en",
        "You buy a juice for 4 soles and a roll for 50 cents. How much do you pay in total?",
        "4 + 0.50",
    ),
    ("en", CHANGE["en"], "20 - 12.60"),
    ("en", "You give S/ 20 for a book of S/ 12.60. What's your change?", "20 - 12.60"),
    ("en", "A juice is $4.70 and a muffin is $1.60. What's the total?", "4.70 + 1.60"),
    ("en", "A book costs S/ 12.60. You pay with a S/ 20 bill. What is your change?", "20 - 12.60"),
]
# What is not those two prices, or may not be.
LEFT = [
    # Three things, or several of one.
    "Un jugo cuesta S/ 4,70, un pan, S/ 1,60 y un té, S/ 2. ¿Cuánto cuestan en total?",
    "Un jugo cuesta S/ 4,70. Un pan, S/ 1,60. Un té, S/ 2. ¿Cuánto es en total?",
    f"{JUICE_AND_ROLL} ¿Cuánto cuestan dos jugos y un pan?",
    f"{JUICE_AND_ROLL} ¿Cuánto cuestan en total el jugo, el pan y el té?",
    f"{JUICE_AND_ROLL} ¿Cuánto cuestan un jugo y un té?",
    "Compras dos jugos de S/ 4,70 y un pan de S/ 1,60. ¿Cuánto pagas en total?",
    "Compras jugos a S/ 4,70 y panes a S/ 1,60. ¿Cuánto pagas en total?",
    "Los jugos cuestan S/ 4,70 y los panes, S/ 1,60. ¿Cuánto pagas en total?",
    f"Ana compra jugos y panes. {JUICE_AND_ROLL} ¿Cuánto paga en total?",
    "Compras un jugo, un pan y un té. El jugo cuesta S/ 4,70 y el pan, S/ 1,60. ¿Cuánto es todo?",
    "Un jugo y un pan cuestan S/ 4,70, y un té, S/ 1,60. ¿Cuánto cuestan en total?",
    "Cada jugo cuesta S/ 4,70 y cada pan, S/ 1,60. ¿Cuánto pagas en total?",
    # Another question.
    f"{JUICE_AND_ROLL} ¿Cuánto más cuesta el jugo?",
    f"{JUICE_AND_ROLL} ¿Cuál cuesta más?",
    f"{JUICE_AND_ROLL} ¿Cuánto cuesta el pan?",
    f"{JUICE_AND_ROLL} ¿Cuánto cuesta en total el pan?",
    f"{JUICE_AND_ROLL} ¿Cuánto cuestan los dos, más o menos?",
    f"{JUICE_AND_ROLL} ¿Cuántos soles enteros suman los dos?",
    f"{JUICE_AND_ROLL} ¿Cuánto cuestan los dos? ¿Cómo lo harías?",
    f"{JUICE_AND_ROLL} ¿Cuánto cuestan los dos? Primero suma los soles.",
    f"{JUICE_AND_ROLL} ¿Cuánto te dan de vuelto?",
    f"{JUICE_AND_ROLL} ¿Cuál es el total de los dos en céntimos?",
    "Pagas con S/ 20 un jugo de S/ 4,70. ¿Cuánto cuestan los dos?",
    f"{JUICE_AND_ROLL} Pagas con S/ 20. ¿Cuánto te dan de vuelto?",
    "Pagas con S/ 10 algo de S/ 12,60. ¿Cuánto te dan de vuelto?",
    "Pagas con S/ 20 dos panes de S/ 1,60. ¿Cuánto te dan de vuelto?",
    "Pagas con S/ 20 un libro de S/ 12,60 y compras un pan. ¿Cuánto te dan de vuelto?",
    "Pagas con S/ 20 panes de S/ 1,60. ¿Cuánto te dan de vuelto?",
    # Something may change what is paid.
    f"{JUICE_AND_ROLL} Ya pagaste el pan. ¿Cuánto pagas en total?",
    f"{JUICE_AND_ROLL} No llevas el pan. ¿Cuánto pagas en total?",
    f"{JUICE_AND_ROLL} Quieres un jugo. ¿Cuánto pagas en total?",
    f"{JUICE_AND_ROLL} Tu amigo compra un jugo. ¿Cuánto pagan en total?",
    f"Hoy hay descuento. {JUICE_AND_ROLL} ¿Cuánto cuestan los dos?",
    "Un jugo cuesta S/ 4,70 y un pan, la mitad. ¿Cuánto cuestan los dos?",
    "Un jugo cuesta S/ 4,70 y otro, S/ 1,60. ¿Cuánto cuestan los dos?",
    "Un jugo cuesta S/ 4,70 y un pan, S/ 1,60 más. ¿Cuánto cuestan los dos?",
    "Un jugo cuesta S/ 4,70 y un pan, $ 1,60. ¿Cuánto cuestan los dos?",
    # «Cincuenta y un té» is read as 51.
    "Una torta cuesta doce soles con cincuenta y un té, tres soles. ¿Cuánto cuestan los dos?",
    # Its result told, the one before told wrong, or a part of this one before it.
    "Un jugo cuesta S/ 4,70 y un pan, S/ 1,60: son S/ 6,30. ¿Cuánto cuestan los dos?",
    f"Casi, pero no. {BOTH['es']}",
    f"Un té cuesta S/ 2. {JUICE_AND_ROLL} ¿Cuánto cuestan en total?",
]
LEFT_IN_ENGLISH = [
    "Two juices cost S/ 4.70 and a roll, S/ 1.60. How much do you pay in total?",
    "A juice costs S/ 4.70 each and a roll, S/ 1.60. How much do you pay in total?",
    "Juices cost S/ 4.70 and rolls, S/ 1.60. How much do you pay in total?",
    "A juice costs S/ 4.70 and a roll, S/ 1.60. How much more is the juice?",
    "A juice costs S/ 4.70 and a roll, S/ 1.60. About how much do both cost?",
    "A juice costs S/ 4.70 and a roll, S/ 1.60. Pay with S/ 20. How much change do you get?",
]


def over(language, **options):
    checker = ScriptedChecker(posed="Exercise posed.", judged="What the platform says.", **options)
    return Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 6), checker=checker), checker


def posed(checker):
    return [call[1] for call in checker.calls if call[0] == "pose"]


def sent(checker):
    return [call[1] for call in checker.calls if call[0] == "answer"]


@pytest.mark.parametrize(("language", "said", "expression"), POSED)
async def test_what_two_things_cost_and_the_change_of_one_are_posed(language, said, expression):
    tutor, checker = over(language)

    await tutor._pose_what_was_asked(said)

    assert posed(checker) == [expression]


@pytest.mark.parametrize(
    ("language", "said"),
    [*(("es", said) for said in LEFT), *(("en", said) for said in LEFT_IN_ENGLISH)],
)
async def test_any_other_story_of_prices_stays_with_the_model(language, said):
    tutor, checker = over(language)

    await tutor._pose_what_was_asked(said)

    assert posed(checker) == []
    # The plain one is posed by the same tutor.
    await tutor._pose_what_was_asked(BOTH[language])
    assert len(posed(checker)) == 1


@pytest.mark.parametrize(
    ("language", "story", "expression", "words"),
    [
        ("es", BOTH["es"], "4,70 + 1,60", "6,30"),
        ("es", BOTH["es"], "4,70 + 1,60", "5,30"),
        ("es", CHANGE["es"], "20 - 12,60", "7,40"),
        ("es", CHANGE["es"], "20 - 12,60", "me dan 7 soles con 40"),
        ("en", BOTH["en"], "4.70 + 1.60", "6.30"),
        ("en", CHANGE["en"], "20 - 12.60", "it's 7.40"),
    ],
)
async def test_the_answer_is_judged_the_first_time(language, story, expression, words):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(story)
    await the_tutor_said(tutor, story)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert posed(checker) == [expression] and len(sent(checker)) == 1
    assert turn_ctx.items[-1].output == "What the platform says."


@pytest.mark.parametrize(
    ("language", "asks", "words", "goes"),
    [
        # A part of the work is no try at the whole, right or wrong.
        ("es", "Primero junta los soles. ¿Cuántos hay?", "5", []),
        ("es", "¿Cuánto suman los céntimos?", "130", []),
        ("es", "Casi. Suma solo los soles.", "4", []),
        ("es", "¿Cuántos años tienes?", "10", []),
        ("en", "How many dollars are there?", "5", []),
        ("en", "Almost. Add the cents first.", "130", []),
        # The whole again is.
        ("es", "Casi. ¿Cuánto cuestan los dos?", "6,30", ["6,30"]),
        ("es", "Casi. ¿Cuánto te sale ahora?", "6,30", ["6,30"]),
        ("es", "Casi. ¿Cuánto es S/ 4,70 más S/ 1,60?", "6,30", ["6,30"]),
        ("es", "Casi. Revisa los céntimos.", "6,30", ["6,30"]),
        ("en", "Almost. How much do both cost?", "6.30", ["6.30"]),
        ("en", "How much is 4.70 plus 1.60?", "6.30", ["6.30"]),
    ],
)
async def test_a_part_of_the_sum_is_no_try_at_it(language, asks, words, goes):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(BOTH[language])
    await the_tutor_said(tutor, BOTH[language])
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=["a ver"])
    await tutor.update_chat_ctx(context)
    await the_tutor_said(tutor, asks)

    await spoken(tutor, Session(), words)

    assert sent(checker) == goes


@pytest.mark.parametrize(
    ("words", "goes"),
    [
        ("6 con 30", "6,30"),
        ("seis con treinta", "6,30"),
        ("son 6 con 30", "son 6,30"),
        ("cuestan 6 soles con 30", "cuestan 6,30"),
    ],
)
async def test_an_amount_said_in_two_parts_is_an_answer(words, goes):
    tutor, checker = over("es", exercise=OpenExercise(7, "4,70 + 1,60"))
    await the_tutor_said(tutor, BOTH["es"])

    await spoken(tutor, Session(), words)

    assert sent(checker) == [goes]


@pytest.mark.parametrize("words", ["6 con 3", "tengo 6 con 30 figuritas", "6 con 30 o 6 con 40"])
async def test_an_amount_in_doubt_stays_with_the_model(words):
    tutor, checker = over("es", exercise=OpenExercise(7, "4,70 + 1,60"))
    await the_tutor_said(tutor, BOTH["es"])

    await spoken(tutor, Session(), words)

    assert sent(checker) == []


async def test_six_with_thirty_is_no_amount_in_another_exercise():
    tutor, checker = over("es", exercise=OpenExercise(7, "4 × 5"))
    await the_tutor_said(tutor, "¿Cuánto es 4 por 5?")

    await spoken(tutor, Session(), "6 con 30")

    assert sent(checker) == []


async def test_a_problem_that_the_student_brought_is_not_posed():
    tutor, checker = over("es")
    await spoken(tutor, Session(), "un jugo cuesta S/ 4,70 y un pan S/ 1,60, cuánto es todo")

    await tutor._pose_what_was_asked(BOTH["es"])

    assert posed(checker) == []


@pytest.mark.parametrize(("answered", "expected"), [(False, []), (True, ["4,70 + 1,60"])])
async def test_over_an_exam_only_what_is_the_tutors_own_is_posed(answered, expected):
    checker = ScriptedChecker(posed="Exercise posed.", judged=None)
    tutor, _, _ = reviewing(BOXES, checker=checker)
    tutor._review = replace(tutor._review, reached=answered)

    await tutor._pose_what_was_asked(BOTH["es"])

    assert posed(checker) == expected
