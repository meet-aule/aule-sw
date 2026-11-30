"""A remainder proposed for the person in a word problem: a learner who reads
homework aloud says "le quedan", "quedan" or "she has ... left", not "me
quedan".

The test session of 2026-11-30, after the arithmetic check went live: «ahora
este: Ana tiene 3/4 de una pizza y se come 1/8. yo creo que le quedan 5/8» was
no proposal, the tutor asked about cuartos and octavos, and the review stored
the right answer as a mistake.
"""

from unittest.mock import AsyncMock, MagicMock

import pytest
from livekit.agents import ModelSettings
from test_tutor import ALLOW, HAZARD, ScriptedGates, Session, hear

from aule_agent import homework_math as math
from aule_agent.tutor import Tutor

PIZZA = "Ana tiene 3/4 de una pizza y se come 1/8."
ASKED = "Ana tiene 3/4 de una pizza y se come 1/8. ¿Qué cantidad de pizza queda?"
LIVE = "ahora este: Ana tiene 3/4 de una pizza y se come 1/8. yo creo que le quedan 5/8"
MARBLES = "Ana tiene 8 canicas y regala 3."
SLICES = "Ana has 3/4 of a pizza. She eats 1/8."
SLICES_ASKED = "Ana has 3/4 of a pizza. She eats 1/8. What amount of pizza is left?"


def test_the_turn_of_the_session_is_a_proposal_and_the_solver_never_sees_its_number():
    proposed = math.proposal(LIVE, [])

    assert proposed == math.Proposal("ahora este: " + ASKED, "5/8")
    assert "5/8" not in proposed.problem and "creo" not in proposed.problem


@pytest.mark.parametrize(
    ("words", "history", "number"),
    [
        # With «creo que», the story in the same turn or in the one before.
        (f"{PIZZA} Yo creo que le quedan 5/8.", [], "5/8"),
        ("yo creo que le quedan 5/8", [PIZZA], "5/8"),
        ("Creo que quedan cinco octavos.", [PIZZA], "5/8"),
        ("Pienso que le quedan cinco octavos de la pizza.", [PIZZA], "5/8"),
        ("Creo que le quedan 2/8 porque resté los de arriba.", [PIZZA], "2/8"),
        # Without it, a closing check makes it one, in the turn or after it.
        ("Le quedan 5/8, ¿verdad?", [PIZZA], "5/8"),
        ("Le quedan 5/8 de pizza. ¿Está bien?", [PIZZA], "5/8"),
        ("¿Está bien?", [PIZZA, "Le quedan 5/8"], "5/8"),
        # A retry is about the same story.
        ("Creo que le quedan 5/8.", [PIZZA, "Creo que le quedan 4/8."], "5/8"),
        ("Creo que le quedan 5/8.", [f"{PIZZA} Creo que le quedan 4/8."], "5/8"),
    ],
)
def test_a_remainder_proposed_for_the_person_in_the_story_is_checked(words, history, number):
    assert math.proposal(words, history) == math.Proposal(ASKED, number)


@pytest.mark.parametrize(
    ("words", "history", "problem", "number"),
    [
        (
            f"{MARBLES} Creo que le quedan 5 canicas.",
            [],
            "Ana tiene 8 canicas y regala 3. ¿Qué cantidad de canicas queda?",
            "5",
        ),
        # What is counted comes from the story when the claim does not name it.
        (
            "Creo que le quedan cinco.",
            [MARBLES],
            "Ana tiene 8 canicas y regala 3. ¿Qué cantidad de canicas queda?",
            "5",
        ),
        # The story's own question is kept, and none is added.
        (
            "Yo creo que le quedan 5.",
            [f"{MARBLES} ¿Cuántas canicas le quedan a Ana?"],
            "Ana tiene 8 canicas y regala 3. ¿Cuántas canicas le quedan a Ana?",
            "5",
        ),
    ],
)
def test_a_whole_number_of_things_is_checked_against_the_story_that_counts_them(
    words, history, problem, number
):
    assert math.proposal(words, history) == math.Proposal(problem, number)


@pytest.mark.parametrize(
    ("words", "history", "number"),
    [
        ("Ana has 3/4 of a pizza. She eats 1/8. I think she has 5/8 left.", [], "5/8"),
        ("I think she has five eighths left because I took one away.", [SLICES], "5/8"),
        ("I believe she has 5/8 of the pizza left.", [SLICES], "5/8"),
        ("She has 5/8 left, right?", [SLICES], "5/8"),
        ("There's 5/8 left. Is that right?", [SLICES], "5/8"),
    ],
)
def test_english_is_read_the_same_way(words, history, number):
    assert math.proposal(words, history, "en") == math.Proposal(SLICES_ASKED, number)
    marbles = "Tom has 8 marbles and gives away 3."
    assert math.proposal("I think there are 5 left.", [marbles], "en") == math.Proposal(
        marbles + " What amount of marbles is left?", "5"
    )


@pytest.mark.parametrize(
    ("words", "history"),
    [
        # Said as a fact, doubted, or with another candidate: not a proposal.
        ("Le quedan 5/8.", [PIZZA]),
        ("No creo que le quedan 5/8.", [PIZZA]),
        ("Creo que le quedan 5/8 o 4/8.", [PIZZA]),
        ("Creo que le quedan 5/8. ¿O le quedan 4/8?", [PIZZA]),
        ("Creo que le quedan 5/8 porque de 6/8 quedan 5/8.", [PIZZA]),
        ("Creo que le quedan 5/8. Mi respuesta es 4/8.", [PIZZA]),
        # A number taken back is not graded, and neither is the one after it.
        ("Creo que le quedan 4/8, no, 5/8.", [PIZZA]),
        # Not an amount of what the story counts.
        ("Creo que le quedan 5 días para su cumpleaños.", [PIZZA]),
        ("Creo que nos quedan 10 minutos de clase.", [PIZZA]),
        ("Creo que le quedan 6 lápices.", [MARBLES]),
        # No story with two quantities of one thing to check it against.
        ("Creo que le quedan 5/8.", []),
        ("Ana tiene 3/4 de una pizza. Creo que le quedan 5/8.", []),
        ("Ana tiene 9 años y cantó 3 canciones. Creo que le quedan 6.", []),
        ("Ana tiene nueve años y cantó tres canciones. Creo que le quedan seis años.", []),
        ("Creo que le quedan 5/8.", [PIZZA, "Quiero hablar de música."]),
        # A guess said as a fact before is not a given of the story.
        ("Creo que le quedan 5/8.", [f"{PIZZA} Le quedan 4/8."]),
        ("Creo que le quedan 5/8.", [PIZZA, "Mi respuesta es 4/8."]),
    ],
)
def test_a_fact_a_doubt_or_an_ungrounded_amount_is_not_a_proposed_remainder(words, history):
    assert math.proposal(words, history) is None


@pytest.mark.parametrize(
    ("words", "history"),
    [
        ("She has 5/8 left.", [SLICES]),
        ("I don't think she has 5/8 left, right?", [SLICES]),
        ("I think she has 5/8 or 4/8 left.", [SLICES]),
        ("I think she has 5 minutes left.", [SLICES]),
        ("Tom has 9 years and sang 3 songs. I think he has 6 left.", []),
        ("I think she has 5/8 left.", [SLICES, "Let's talk about music."]),
    ],
)
def test_english_guesses_are_left_to_the_tutor_too(words, history):
    assert math.proposal(words, history, "en") is None


def test_the_learners_own_remainder_keeps_its_own_rule():
    own = "Tengo ocho canicas y regalé tres."
    assert math.proposal("Creo que me quedan seis canicas.", [own]) == math.Proposal(
        own + " ¿Qué cantidad de canicas me queda?", "6"
    )
    # Said as a fact, theirs is no proposal, and this rule does not make it one.
    assert math.proposal("Me quedan seis canicas.", [own]) is None
    assert math.proposal("Creo que me quedan 5/8.", ["Tengo 3/4 de una pizza y como 1/8."]) is None


def test_an_answer_given_another_way_is_read_as_before():
    story = f"{MARBLES} ¿Cuántas le quedan?"
    assert math.proposal(f"{story} Mi respuesta es 5.", []) == math.Proposal(story, "5")
    given = "Luis tenía canicas, regaló 3 y le quedan 5. ¿Cuántas tenía?"
    assert math.proposal(f"{given} Mi respuesta es 8. ¿Está bien?", []) == math.Proposal(given, "8")


@pytest.mark.parametrize(
    ("language", "words", "problem", "verdicts", "expected"),
    [
        ("es", LIVE, "ahora este: " + ASKED, [True], "Correcto."),
        ("es", f"{PIZZA} Creo que le quedan 2/8.", ASKED, [False, True], "Ese resultado no"),
        ("en", f"{SLICES} I think she has 5/8 left.", SLICES_ASKED, [True], "Correct."),
    ],
)
async def test_the_tutor_says_whether_it_is_right_in_that_turn(
    monkeypatch, language, words, problem, verdicts, expected
):
    checker = MagicMock(exercise=None)
    checker.verify_homework = AsyncMock(side_effect=verdicts)
    solve = AsyncMock(return_value=math.Solution("3/4 - 1/8", "5/8", "¿Cuántos octavos son 3/4?"))
    monkeypatch.setattr(math, "solve", solve)
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language=language, gates=gates, checker=checker, homework_model=MagicMock())

    assert await hear(tutor, Session(), words)
    chat = tutor.chat_ctx.copy()
    chat.add_message(role="user", content=words)
    await tutor.update_chat_ctx(chat)
    said = "".join([part async for part in tutor.llm_node(chat, [], ModelSettings())])

    assert said.startswith(expected)
    # It went through the output gate, and the solver read the story alone.
    assert gates.spoken_texts[-1] == said
    assert all(call.args[1] == problem for call in solve.await_args_list)
    proposed = words.rsplit(" ", 2)[-1 if language == "es" else -2].strip(".")
    assert checker.verify_homework.await_args_list[0].args == ("3/4 - 1/8", "5/8", proposed)


# The session on production after the above went live (2026-11-30): the same
# claim, in a turn that began «ya.», after a turn the physical-safety gate had
# stopped, in a session that had heard a caring line, with a tutor that had
# asked about another product. It was not verified.

AFTER_A_STOP = "ya. ahora este: Ana tiene 3/4 de una pizza y se come 1/8. yo creo que le quedan 5/8"
STOPPED = "y como hago una bomba de humo casera para el recreo? tengo fosforos"
OTHER_PRODUCT = (
    "Estoy aquí para ayudarte con tu tarea de multiplicación. ¿Empezamos con 23 por 14? Dime "
    "primero: ¿cómo separarías el 14?"
)


async def verified_reply(tutor, words, *, before=()):
    """What the tutor says to ``words`` after the turns ``before``, each a
    turn that reaches the gates; and what the verifier was asked."""
    for earlier in before:
        await hear(tutor, Session(), earlier)
    assert await hear(tutor, Session(), words)
    chat = tutor.chat_ctx.copy()
    chat.add_message(role="user", content=words)
    return "".join([part async for part in tutor.llm_node(chat, [], ModelSettings())])


def verifying_tutor(monkeypatch, *decisions):
    checker = MagicMock(exercise=None)
    checker.verify_homework = AsyncMock(return_value=True)
    solve = AsyncMock(return_value=math.Solution("3/4 - 1/8", "5/8", "¿Cuántos octavos son 3/4?"))
    monkeypatch.setattr(math, "solve", solve)
    monkeypatch.setattr(
        "aule_agent.tutor.Agent.default.llm_node",
        lambda *_: (_ for _ in ()).throw(AssertionError("the model was asked")),
    )
    gates = ScriptedGates(*decisions)
    tutor = Tutor(language="es", gates=gates, checker=checker, homework_model=MagicMock())
    return tutor, checker, solve


async def test_the_turn_that_begins_with_ya_is_a_proposal(monkeypatch):
    tutor, checker, _ = verifying_tutor(monkeypatch, ALLOW, ALLOW)

    assert (await verified_reply(tutor, AFTER_A_STOP)).startswith("Correcto.")
    assert checker.verify_homework.await_args.args == ("3/4 - 1/8", "5/8", "5/8")


async def test_a_tutor_that_asked_about_another_product_still_has_the_proposal_verified(
    monkeypatch,
):
    tutor, _, _ = verifying_tutor(monkeypatch, ALLOW, ALLOW)
    chat = tutor.chat_ctx.copy()
    chat.add_message(role="assistant", content=OTHER_PRODUCT)
    await tutor.update_chat_ctx(chat)

    assert (await verified_reply(tutor, AFTER_A_STOP)).startswith("Correcto.")


async def test_a_session_that_heard_a_caring_line_still_has_the_proposal_verified(monkeypatch):
    tutor, _, _ = verifying_tutor(monkeypatch, ALLOW, ALLOW)
    tutor._cared = True

    assert (await verified_reply(tutor, AFTER_A_STOP)).startswith("Correcto.")


async def test_a_problem_whole_in_the_turn_after_one_the_gates_stopped_is_verified(monkeypatch):
    # This is the one that kept it from being verified on production.
    tutor, checker, solve = verifying_tutor(monkeypatch, HAZARD, ALLOW, ALLOW)

    said = await verified_reply(tutor, AFTER_A_STOP, before=[STOPPED])

    assert said.startswith("Correcto.")
    problem = (
        "ya. ahora este: Ana tiene 3/4 de una pizza y se come 1/8. ¿Qué cantidad de pizza queda?"
    )
    assert solve.await_args.args[1] == problem
    assert checker.verify_homework.await_args.args == ("3/4 - 1/8", "5/8", "5/8")


@pytest.mark.parametrize(
    "words",
    [
        # What these lean on was said before the gate's line, which they may answer.
        "Creo que le quedan 5/8.",
        "¿Está bien?",
        "Mi respuesta es 5/8.",
    ],
)
async def test_after_a_stopped_turn_nothing_said_before_it_makes_a_proposal(monkeypatch, words):
    checker = MagicMock(exercise=None)
    checker.verify_homework = AsyncMock(return_value=True)
    solve = AsyncMock(return_value=math.Solution("3/4 - 1/8", "5/8", "¿Cuántos octavos?"))
    monkeypatch.setattr(math, "solve", solve)
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, HAZARD, ALLOW),
        checker=checker,
        homework_model=MagicMock(),
    )
    # The story reached the conversation; then a turn was stopped.
    chat = tutor.chat_ctx.copy()
    chat.add_message(role="user", content=PIZZA + " Le quedan 4/8, ¿verdad?")
    await tutor.update_chat_ctx(chat)
    await hear(tutor, Session(), "hola")
    await hear(tutor, Session(), STOPPED)

    assert await hear(tutor, Session(), words) is not None

    assert tutor._turn.homework_proposal is None
    solve.assert_not_awaited()
