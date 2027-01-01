"""«Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda?» is 20 - 12,60.

So is «¿cuánto es S/ 20 menos S/ 12,60?», and «¿cuánto es S/ 4,70 más S/ 1,60?» is their sum:
with the mark of the coins the operation was not read, and with nothing registered the model
judged the answer alone. Only when the one who has the money is the one who buys, one thing,
and nothing else changes it. Every number and name here is invented.
"""

from dataclasses import replace

import pytest
from test_a_sum_of_prices_is_posed import BOTH, over, posed, sent
from test_checks import spoken, the_tutor_said
from test_review import BOXES, reviewing
from test_tutor import ScriptedChecker, Session

KEPT = {
    "es": "Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda?",
    "en": "You have S/ 20 and buy a book for S/ 12.60. How much do you have left?",
}
OUTRIGHT = {
    "es": "¿Cuánto es S/ 4,70 más S/ 1,60?",
    "en": "How much is S/ 4.70 plus S/ 1.60?",
}
POSED = [
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda?", "20 - 12,60"),
    ("es", "Tienes S/ 20. Compras un libro de S/ 12,60. ¿Cuánto dinero te queda?", "20 - 12,60"),
    (
        "es",
        "Tienes 20 soles y compras un libro que cuesta 12 soles con 60. ¿Cuánto te queda?",
        "20 - 12,60",
    ),
    ("es", "Ana tiene S/ 20 y compra un libro de S/ 12,60. ¿Cuánto le queda?", "20 - 12,60"),
    (
        "es",
        "Ana tiene S/ 20 y se compra un libro de cuento de S/ 12,60. ¿Cuánto le queda?",
        "20 - 12,60",
    ),
    ("es", "Tienes S/ 20 y gastas S/ 12,60. ¿Cuánto te queda?", "20 - 12,60"),
    ("es", "Tienes S/ 20 y gastas S/ 12,60 en un libro. ¿Cuánto te sobra?", "20 - 12,60"),
    ("es", "Tenías S/ 20 y gastaste S/ 12,60. ¿Cuánto te queda ahora?", "20 - 12,60"),
    ("es", "Si tienes S/ 20 y compras un libro de S/ 12,60, ¿cuánto te queda?", "20 - 12,60"),
    (
        "es",
        "Tienes S/ 20 y un libro cuesta S/ 12,60. Si lo compras, ¿cuánto te queda?",
        "20 - 12,60",
    ),
    (
        "es",
        "¡Muy bien! Ahora otra. Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda?",
        "20 - 12,60",
    ),
    ("es", "¿Cuánto es S/ 20 menos S/ 12,60?", "20 - 12,60"),
    ("es", "Casi. ¿Cuánto es S/ 20 menos S/ 12,60?", "20 - 12,60"),
    ("es", "¿Cuánto es S/ 4,70 más S/ 1,60?", "4,70 + 1,60"),
    ("es", "S/ 4,70 más S/ 1,60, ¿cuánto es?", "4,70 + 1,60"),
    ("es", "¿Cuánto es 4,70 soles más 1,60 soles?", "4,70 + 1,60"),
    ("es", "¿Cuánto es 4 soles con 70 céntimos más 1 sol con 60 céntimos?", "4,70 + 1,60"),
    ("es", "¡Muy bien! Son S/ 5,10. ¿Y cuánto es S/ 4,70 más S/ 1,60?", "4,70 + 1,60"),
    ("es", "¿Cuánto es 4,70 más 1,60?", "4,70 + 1,60"),
    ("es", "¿Cuánto es 4,70 más 1,60 soles?", "4,70 + 1,60"),
    ("en", "You have S/ 20 and buy a book for S/ 12.60. How much do you have left?", "20 - 12.60"),
    (
        "en",
        "You have S/ 20. You buy a book that costs S/ 12.60. How much money do you have left?",
        "20 - 12.60",
    ),
    ("en", "Ana has $20 and spends $12.60. How much does she have left?", "20 - 12.60"),
    ("en", "Ana has $20 and buys a book for $12.60. How much is left?", "20 - 12.60"),
    ("en", "You had $20 and spent $12.60 on a book. How much do you have left over?", "20 - 12.60"),
    ("en", "If you have $20 and buy a book for $12.60, how much do you have left?", "20 - 12.60"),
    ("en", "How much is $20 minus $12.60?", "20 - 12.60"),
    ("en", "How much is S/ 4.70 plus S/ 1.60?", "4.70 + 1.60"),
    ("en", "What is $4.70 plus $1.60?", "4.70 + 1.60"),
]
# Another one buys, several things, a price that may change, or another question.
STAYS = [
    ("es", "Ana tiene S/ 20 y Luis compra un libro de S/ 12,60. ¿Cuánto le queda a Ana?"),
    ("es", "Ana tiene S/ 20 y Luis compra un libro de S/ 12,60. ¿Cuánto le queda?"),
    ("es", "Tu mamá tiene S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras dos libros de S/ 12,60. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras libros de S/ 12,60. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras un libro y un lápiz de S/ 2,60. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60 y un lápiz. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te falta?"),
    ("es", "Tienes S/ 10 y compras un libro de S/ 12,60. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60 con descuento. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y tu tía te da S/ 12,60. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y quieres un libro de S/ 12,60. ¿Cuánto te queda?"),
    ("es", "Pagas con S/ 20 un libro de S/ 12,60. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto le queda al vendedor?"),
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te dan de vuelto?"),
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60. Te quedan S/ 7,40. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60 cada mes. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras un libro de $ 12,60. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20, gastas S/ 12,60 y ganas S/ 5. ¿Cuánto te queda?"),
    ("es", "Gastas S/ 5. Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda?"),
    ("es", "No tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda?"),
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda, más o menos?"),
    (
        "es",
        "Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda? Primero resta los soles.",
    ),
    ("es", "¿Cuánto es S/ 4,70 más S/ 1,60 más S/ 2?"),
    ("es", "¿Cuánto es S/ 4,70 más S/ 1,60 entre 2?"),
    ("es", "¿Cuánto es S/ 4,70 más $ 1,60?"),
    ("es", "¿Cuánto es S/ 4,70 por S/ 1,60?"),
    ("es", "¿Cuánto es S/ 4,70 más 3?"),
    ("es", "¿Cuánto es S/ 4,70 más S/ 1,60? Son S/ 6,30."),
    ("es", "¿Empezamos con S/ 4,70 más S/ 1,60?"),
    ("es", "¿Cuánto más es S/ 4,70 que S/ 1,60?"),
    ("es", "¿Cuánto es S/ 1,60 menos S/ 4,70?"),
    ("es", "¿Cuánto es S/ 4,70 más S/ 1,60, más o menos?"),
    ("es", "¿Cuánto es S/ 4,70 más S/ 1,60 en céntimos?"),
    ("es", "¿Cuánto es 2 veces S/ 4,70 más S/ 1,60?"),
    ("es", "¿Cuánto es S/ 20 menos S/ 12,60 con descuento?"),
    ("es", "¿Cuánto es la parte entera de S/ 4,70 más S/ 1,60?"),
    ("es", "Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda si compras otro?"),
    ("en", "Ana has $20 and Ben buys a book for $12.60. How much does she have left?"),
    ("en", "You have $20 and buy two books for $12.60. How much do you have left?"),
    ("en", "You have $20 and buy books for $12.60 each. How much do you have left?"),
    ("en", "You have $20 and want a book for $12.60. How much do you have left?"),
    ("en", "How much is $4.70 plus $1.60 each?"),
    ("en", "About how much is $4.70 plus $1.60?"),
    ("en", "How much is $4.70 plus 3?"),
    ("en", "Ana has $20 and spends $12.60. How much do you have left?"),
]


@pytest.mark.parametrize(("language", "said", "expression"), POSED)
async def test_what_is_left_and_an_operation_of_two_prices_are_posed(language, said, expression):
    tutor, checker = over(language)

    await tutor._pose_what_was_asked(said)

    assert posed(checker) == [expression]


@pytest.mark.parametrize(("language", "said"), STAYS)
async def test_any_other_question_of_what_is_left_stays_with_the_model(language, said):
    tutor, checker = over(language)

    await tutor._pose_what_was_asked(said)

    assert posed(checker) == []
    # The plain one is posed by the same tutor.
    await tutor._pose_what_was_asked(KEPT[language])
    assert len(posed(checker)) == 1


@pytest.mark.parametrize(
    ("language", "story", "expression", "words", "goes"),
    [
        ("es", KEPT["es"], "20 - 12,60", "7,40", "7,40"),
        ("es", KEPT["es"], "20 - 12,60", "me quedan 7,40", "me quedan 7,40"),
        ("es", KEPT["es"], "20 - 12,60", "8,40", "8,40"),
        ("en", KEPT["en"], "20 - 12.60", "7.40", "7.40"),
        ("es", OUTRIGHT["es"], "4,70 + 1,60", "son 6,30", "son 6,30"),
        ("es", OUTRIGHT["es"], "4,70 + 1,60", "5,30", "5,30"),
        ("en", OUTRIGHT["en"], "4.70 + 1.60", "it's 6.30", "it's 6.30"),
    ],
)
async def test_their_answer_is_judged_the_first_time(language, story, expression, words, goes):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(story)
    await the_tutor_said(tutor, story)

    turn_ctx, _ = await spoken(tutor, Session(), words)

    assert posed(checker) == [expression] and sent(checker) == [goes]
    assert turn_ctx.items[-1].output == "What the platform says."


@pytest.mark.parametrize(
    ("language", "story", "asks", "words", "goes"),
    [
        # Another operation, of the soles alone or of the cents, is no try at the whole.
        ("es", BOTH["es"], "Casi. ¿Cuánto es 4 más 1?", "5", []),
        ("es", BOTH["es"], "Casi. ¿Cuánto es S/ 4 más S/ 1?", "5", []),
        ("en", BOTH["en"], "Almost. How much is S/ 4 plus S/ 1?", "5", []),
        ("es", KEPT["es"], "Casi. ¿Cuánto es 20 menos 12?", "8", []),
        ("es", KEPT["es"], "Casi. ¿Cuánto es S/ 20 menos S/ 12?", "8", []),
        ("es", KEPT["es"], "Resta solo los soles.", "8", []),
        # The whole again is.
        ("es", KEPT["es"], "Casi. ¿Cuánto te queda?", "7,40", ["7,40"]),
        ("es", KEPT["es"], "Casi. ¿Cuánto es S/ 20 menos S/ 12,60?", "7,40", ["7,40"]),
        ("en", KEPT["en"], "Almost. How much do you have left?", "7.40", ["7.40"]),
        ("es", OUTRIGHT["es"], "Casi. ¿Cuánto te sale?", "6,30", ["6,30"]),
    ],
)
async def test_another_operation_of_it_is_no_try_at_the_whole(language, story, asks, words, goes):
    tutor, checker = over(language)
    await tutor._pose_what_was_asked(story)
    await the_tutor_said(tutor, story)
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=["a ver"])
    await tutor.update_chat_ctx(context)
    await the_tutor_said(tutor, asks)

    await spoken(tutor, Session(), words)

    assert sent(checker) == goes


async def test_what_is_left_in_a_problem_of_theirs_is_not_posed():
    tutor, checker = over("es")
    await spoken(tutor, Session(), "tengo S/ 20 y compro un libro de S/ 12,60, cuánto me queda")

    await tutor._pose_what_was_asked(KEPT["es"])

    assert posed(checker) == []


@pytest.mark.parametrize("said", [KEPT["es"], OUTRIGHT["es"]])
@pytest.mark.parametrize("answered", [False, True])
async def test_over_an_exam_only_the_tutors_own_question_is_posed(said, answered):
    checker = ScriptedChecker(posed="Exercise posed.", judged=None)
    tutor, _, _ = reviewing(BOXES, checker=checker)
    tutor._review = replace(tutor._review, reached=answered)

    await tutor._pose_what_was_asked(said)

    assert len(posed(checker)) == answered
