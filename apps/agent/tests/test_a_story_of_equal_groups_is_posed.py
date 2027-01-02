"""«Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay en total?» is 4 × 3, posed or not.

The tutor told the story and did not pose it. Nothing was open, the platform judged no
answer, and after «3, 6, 9, 12, son 12» the student was asked for the same total again. Code
poses it now, when the story is so plain that it can only be that product. With any doubt it
poses nothing: a wrong one would call a right answer wrong. Every story here is invented.
"""

import pytest
from test_backing import Model, conversation, step, words
from test_checks import calls_in, spoken, the_tutor_said
from test_own_arithmetic import tutor_with
from test_platform import SESSION, Recorder
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, hear

from aule_agent.platform import Platform
from aule_agent.script import Reviewed
from aule_agent.tutor import Tutor

STORY = {
    "es": "Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay en total?",
    "en": "There are 4 tables with 3 glasses on each one. How many glasses are there in all?",
}
# The one before came out right, and its number is said before the story.
AFTER = {
    "es": "¡Muy bien! Son 30 vasos. Ahora otra: hay 4 mesas con 3 platos en cada una. "
    "¿Cuántos platos hay en total?",
    "en": "Great! That's 30 glasses. Now another one: there are 4 tables with 3 plates on each "
    "one. How many plates are there in all?",
}
PLAIN = [
    ("es", STORY["es"], "4 × 3"),
    (
        "es",
        "¡Muy bien! Hay 4 mesas con 3 vasos en cada mesa. ¿Cuántos vasos hay en total?",
        "4 × 3",
    ),
    ("es", "Imagina 5 cajas. En cada caja hay 6 lápices. ¿Cuántos lápices hay?", "5 × 6"),
    ("es", "¡Sí, eso es! Hay 5 cajas con 6 lápices cada una. ¿Cuántos lápices hay?", "5 × 6"),
    ("es", "Cada bolsa tiene 7 canicas y hay 4 bolsas. ¿Cuántas canicas son en total?", "4 × 7"),
    ("es", "Hay cuatro mesas con tres vasos en cada una. ¿Cuántos vasos hay en total?", "4 × 3"),
    ("es", "Va otra: hay 6 filas de 5 sillas. ¿Cuántas sillas hay en total?", "6 × 5"),
    ("es", "Hay 4 mesas con 4 vasos en cada una. ¿Cuántos vasos hay en total? Con calma.", "4 × 4"),
    ("es", AFTER["es"], "4 × 3"),
    ("es", "¡Sí, son 30! Ahora: hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay?", "4 × 3"),
    ("es", "¡Exacto, 30! Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay?", "4 × 3"),
    (
        "es",
        "¡Sí! Son 5 cajas. Ahora otra: hay 4 bolsas con 3 dados en cada una. ¿Cuántos dados hay?",
        "4 × 3",
    ),
    (
        "es",
        "¡Perfecto! 5 por 6 son 30. Ahora hay 4 cajas con 3 dados cada una. ¿Cuántos dados hay?",
        "4 × 3",
    ),
    ("en", STORY["en"], "4 × 3"),
    ("en", AFTER["en"], "4 × 3"),
    (
        "en",
        "Exactly, 30! Now there are 4 tables with 3 plates on each. How many plates are there?",
        "4 × 3",
    ),
    ("en", "There are 4 bags with 7 marbles in each bag. How many marbles are there?", "4 × 7"),
    ("en", "Great! There are 5 boxes. Each box has 6 pencils. How many pencils in all?", "5 × 6"),
]
DOUBTFUL = [
    # Something is left over, missing, taken away or shared out, or there are two steps.
    ("es", "Hay 4 mesas con 3 vasos en cada una y sobran 2. ¿Cuántos vasos hay en total?"),
    ("es", "Hay 4 mesas con 3 vasos en cada una. Se rompe uno. ¿Cuántos vasos quedan?"),
    ("es", "Hay 4 mesas con 3 vasos en cada una. Una está vacía. ¿Cuántos vasos hay en total?"),
    ("es", "Reparte 12 vasos en 4 mesas. ¿Cuántos vasos hay en cada una?"),
    ("es", "Hay 4 mesas con 3 vasos más en cada una. ¿Cuántos vasos hay en total?"),
    ("es", "Ana tiene 3 vasos más que Luis, que tiene 4. ¿Cuántos vasos tiene Ana?"),
    ("es", "Hay 4 mesas con 3 vasos en cada una y 2 jarras. ¿Cuántos vasos hay en total?"),
    ("en", "There are 4 tables with 3 glasses on each. 2 break. How many glasses are left?"),
    ("en", "Share 12 glasses among 4 tables. How many glasses are on each one?"),
    # Money, and what was and is no more.
    ("es", "Hay 4 cajas de 3 soles. ¿Cuántos soles son en total?"),
    ("es", "Ana compra 4 cajas. Cada caja cuesta 3 soles. ¿Cuánto paga en total?"),
    ("en", "There are 4 bags with 3 coins in each. How many coins are there?"),
    ("es", "Había 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay ahora?"),
    ("en", "There were 4 tables with 3 glasses in each. How many glasses are there now?"),
    # About how many, and how many kinds, which may be the same in every box.
    ("es", "Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay en total? Estima."),
    ("es", "Hay 4 cajas con 3 colores en cada una. ¿Cuántos colores hay en total?"),
    # The total is not what it asks, or not all that it asks.
    ("es", "Hay 4 mesas con 3 vasos en cada una. ¿Cuántas mesas hay?"),
    ("es", "Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay en cada mesa?"),
    ("es", "Hay 4 mesas con 3 vasos en cada una. ¿Cuántas sillas hay en total?"),
    ("es", "Hay 4 mesas con 3 vasos en cada una. ¿Cuántos hay en total? ¿Cómo lo harías?"),
    ("es", "Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay? Primero dime cuántas mesas."),
    ("es", "Hay 4 mesas con 3 vasos en cada una."),
    # Groups of two kinds, a single one, or one of a single thing.
    ("es", "Hay 4 mesas. Cada caja tiene 3 vasos. ¿Cuántos vasos hay en total?"),
    ("es", "Hay 4 mesas con 3 vasos en cada caja. ¿Cuántos vasos hay en total?"),
    ("en", "There are 4 tables. Each box has 3 glasses. How many glasses are there in all?"),
    ("es", "Hay 1 mesa con 3 vasos. ¿Cuántos vasos hay en total?"),
    ("es", "Hay 4 mesas con 1 vaso en cada una. ¿Cuántos vasos hay en total?"),
    # It may go on from what was said before, which is no end of another one.
    ("es", "Hay 2 vasos en el piso. Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay?"),
    ("es", "¡Muy bien! Hay 5 salas. En cada sala hay 4 mesas de 3 sillas. ¿Cuántas sillas hay?"),
    ("es", "Una caja tiene 30 dados. Otra: 4 cajas con 3 dados cada una. ¿Cuántos dados hay?"),
    ("es", "¡Muy bien! Son 5 salones. Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay?"),
    ("es", "¡Muy bien! Imagina 5 pisos. Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay?"),
    ("es", "¡Muy bien! Mira 9 vasos. Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay?"),
    ("es", "¡Exacto, 5 cajas! Hay 4 bolsas con 3 dados en cada una. ¿Cuántos dados hay?"),
    ("en", "Great! There are 5 rooms. There are 4 bags with 3 cups in each. How many cups?"),
    ("en", "Great! There are 9 cups. There are 4 bags with 3 cups in each. How many cups?"),
    ("es", "¡Muy bien! Son 30 vasos. ¿Y si fueran 6 mesas?"),
    ("es", "¡Muy bien! Son 30 vasos. Ahora con 5 más, ¿cuántos vasos hay en total?"),
    ("es", "¡Muy bien! Son 30. También hay 4 mesas con 3 vasos cada una. ¿Cuántos vasos hay?"),
    ("en", "There are 2 cups on the floor. There are 4 bags with 3 cups in each. How many cups?"),
    # It asks something before, or tells them that they were wrong.
    ("es", "¡Muy bien! Son 30. ¿Otra? Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay?"),
    ("es", "No, son 30 vasos. Ahora otra: hay 4 mesas de 3 vasos. ¿Cuántos vasos hay en total?"),
    ("es", "Casi, son 30. Ahora otra: hay 4 mesas con 3 vasos cada una. ¿Cuántos vasos hay?"),
    ("en", "Not quite, it's 30. Now another one: 4 bags with 3 cups in each. How many cups?"),
    # Another number in the story, or one of them said again.
    ("es", "Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay en total? Son 12."),
    ("es", "Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay? Cuenta de 3 en 3."),
]


def posed(checker):
    return [expression for kind, expression, *_ in checker.calls if kind == "pose"]


# --- through the tutor's reply and the student's turn --------------------------


@pytest.mark.parametrize(
    ("language", "words_said"),
    [
        ("es", "3, 6, 9, 12, son 12"),
        ("es", "12 vasos"),
        ("es", "3 + 3 = 6, 6 + 3 = 9, 9 + 3 = 12"),
        ("en", "3, 6, 9, 12, it's 12"),
        ("en", "12"),
    ],
)
async def test_the_answer_to_a_story_nobody_posed_is_judged_the_first_time(language, words_said):
    send = Recorder(
        {"exercise": 7, "say": "Ask it and wait."},
        {"verdict": "correct", "closed": True, "say": "Correct. Say so."},
    )
    platform = Platform(SESSION, send)
    tutor = Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 8), checker=platform)
    await hear(tutor, Session(), "Ya." if language == "es" else "Ready.")
    reply = await step(tutor, Model(STORY[language]), conversation(("user", "Ya.")))
    assert words(reply) == STORY[language]
    await the_tutor_said(tutor, STORY[language])

    turn_ctx, _ = await spoken(tutor, Session(), words_said)

    paths = [(path, body.get("expression", body.get("said"))) for _, path, body in send.calls]
    assert paths[0] == ("/v1/agent/session/exercises", "4 × 3")
    assert paths[1][0] == "/v1/agent/session/answers" and "12" in paths[1][1]
    assert turn_ctx.items[-1].output == "Correct. Say so."
    assert platform.exercise is None and len(paths) == 2


@pytest.mark.parametrize(
    ("language", "words_said", "goes"),
    [
        ("es", "3, 6, 9, 12, son 12", "12"),
        ("es", "12 platos", "12 platos"),
        ("es", "son 9", "9"),
        ("en", "3, 6, 9, 12, it's 12", "12"),
        ("en", "10", "10"),
    ],
)
async def test_what_the_one_before_came_to_does_not_keep_the_answer_from_being_judged(
    language, words_said, goes
):
    checker = ScriptedChecker(posed="Ask it.", judged="What the platform says.")
    tutor = await tutor_with(AFTER[language], checker=checker, language=language)
    await tutor._pose_what_was_asked(AFTER[language])
    assert posed(checker) == ["4 × 3"]

    turn_ctx, _ = await spoken(tutor, Session(), words_said)

    [said] = [said for kind, said, *_ in checker.calls if kind == "answer"]
    assert said.endswith(goes)
    assert turn_ctx.items[-1].output == "What the platform says."


async def test_a_wrong_answer_to_it_is_a_try_as_any_other():
    checker = ScriptedChecker(posed="Ask it.", judged="Not yet. Give one hint.")
    tutor = await tutor_with(STORY["es"], checker=checker)
    await tutor._pose_what_was_asked(STORY["es"])

    turn_ctx, _ = await spoken(tutor, Session(), "son 9 vasos")

    assert [call for call in checker.calls if call[0] == "answer"] == [("answer", "son 9 vasos")]
    assert turn_ctx.items[-1].output == "Not yet. Give one hint."


# --- what is posed, and what is not -------------------------------------------


@pytest.mark.parametrize(("language", "reply", "product"), PLAIN)
async def test_the_plainest_story_is_posed(language, reply, product):
    checker = ScriptedChecker(posed="Ask it.")
    tutor = Tutor(language=language, gates=ScriptedGates(ALLOW), checker=checker)

    await tutor._pose_what_was_asked(reply)

    assert posed(checker) == [product] and checker.brought == [False]
    call, output = calls_in(tutor.chat_ctx)
    assert call.name == "pose_exercise" and output.output == "Ask it."


@pytest.mark.parametrize(("language", "reply"), DOUBTFUL)
async def test_with_any_doubt_nothing_is_posed(language, reply):
    checker = ScriptedChecker(posed="Ask it.")
    tutor = Tutor(language=language, gates=ScriptedGates(ALLOW), checker=checker)

    await tutor._pose_what_was_asked(reply)

    assert checker.calls == [] and calls_in(tutor.chat_ctx) == []
    # The same tutor does pose one: it is this story that is in doubt.
    await tutor._pose_what_was_asked(STORY[language])
    assert posed(checker) == ["4 × 3"]


@pytest.mark.parametrize(
    ("said", "expected"),
    [
        # Theirs, in one message or in two.
        (("Mi problema dice que hay 4 mesas con 3 vasos en cada una",), []),
        (("Tengo 4 mesas", "y 3 vasos en cada mesa"), []),
        # Their numbers of something else, as in the count of another one.
        (("Quiero practicar",), ["4 × 3"]),
        (("3, 6, 9, 12, son 12", "y 4 grupos"), ["4 × 3"]),
        (("Me gustan las mesas", "ya", "3", "ya", "4"), ["4 × 3"]),
    ],
)
@pytest.mark.parametrize(
    "reply", [STORY["es"], "¡Muy bien! Son 30 vasos. Ahora la tuya: h" + STORY["es"][1:]]
)
async def test_a_story_of_the_students_own_stays_with_the_model(reply, said, expected):
    checker = ScriptedChecker(posed="Ask it.")
    lines = [line for words_said in said for line in ("Cuéntame.", words_said)]
    tutor = await tutor_with(*lines, checker=checker)

    await tutor._pose_what_was_asked(reply)

    assert posed(checker) == expected


async def test_over_an_exam_whose_questions_were_not_sent_no_story_is_told_from_them():
    checker = ScriptedChecker(posed="Ask it.")
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW),
        checker=checker,
        reviewed=Reviewed(show=None),
    )

    await tutor._pose_what_was_asked(STORY["es"])
    assert posed(checker) == []
    # What is asked as a computation is posed there as before.
    await tutor._pose_what_was_asked("¿Cuánto es 4 por 3?")
    assert posed(checker) == ["4 × 3"]


async def test_with_an_exercise_open_no_story_takes_its_place():
    checker = ScriptedChecker(posed="Ask it.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker)
    await tutor._pose_what_was_asked("¿Cuánto es 5 por 6?")

    await tutor._pose_what_was_asked(STORY["es"])

    assert posed(checker) == ["5 × 6"]
