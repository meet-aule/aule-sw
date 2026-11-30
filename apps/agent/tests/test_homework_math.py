"""The proposed number is never part of the blind solution request."""

from unittest.mock import MagicMock

import pytest

from aule_agent import homework_math as math

QUESTION = "Un libro cuesta 19,50 después de un descuento del 25 %. ¿Cuánto costaba antes?"


@pytest.mark.parametrize(
    "claim,expected",
    [
        ("Mi respuesta final es 26.", "26"),
        ("Ahora obtuve 26 como resultado final. ¿Está bien?", "26"),
        ("Me sale 19,50.", "19.50"),
        ("Me salen 12.", "12"),
        ("Me sale veintiséis.", "26"),
        ("My final result is 1/2.", "1/2"),
        ("I got -7. Is that right?", "-7"),
    ],
)
def test_check_only_the_claimed_number(claim, expected):
    assert math.proposal(claim, [QUESTION]) == math.Proposal(QUESTION, expected)


def test_new_homework_and_retries_refer_to_the_current_problem():
    current = "Tengo 5 cajas de 8 lápices. ¿Cuántos lápices tengo?"
    assert math.proposal(current + " Mi respuesta es 40.", [QUESTION]) == math.Proposal(
        current, "40"
    )
    assert math.proposal("Ahora obtuve 26.", [QUESTION, "Mi respuesta es 27."]) == math.Proposal(
        QUESTION, "26"
    )
    assert math.proposal("Mi respuesta es 26.", [QUESTION, "Quiero hablar de música."]) is None


def test_a_multi_part_answer_or_unrecognized_unit_is_left_to_the_tutor():
    for claim in [
        "Me da 3.5kg",
        "Me da 3 o 5.",
        "Mi resultado es 3. ¿O es 4?",
        "Me da 3. ¿O cinco?",
        "Me da 1,000.",
        "I got 2 + 3.",
    ]:
        assert math.proposal(claim, [QUESTION]) is None


def test_an_imperative_can_ask_for_a_quantity():
    problem = "Calcule el área de un rectángulo de 4 por 5."
    assert math.proposal(problem + " Mi respuesta es 20.", []) == math.Proposal(problem, "20")


async def test_solver_sees_only_the_question_and_rejects_nonarithmetic_output():
    from unittest.mock import AsyncMock

    model = MagicMock()
    model.chat.return_value.collect = AsyncMock()
    model.chat.return_value.collect.return_value.text = '{"expression":"hello", "hint":"a hint"}'
    claimed = math.proposal(QUESTION + " Mi respuesta es 999.", [])
    assert await math.solve(model, claimed.problem, "es") is None
    request = model.chat.call_args.kwargs["chat_ctx"]
    assert "999" not in str(request.to_dict())
    assert "19,50" in str(request.to_dict())


async def test_retries_reuse_the_calculation_but_verify_each_proposed_value():
    from unittest.mock import AsyncMock, call, patch

    from aule_agent.tutor import Tutor

    checker = MagicMock()
    checker.verify_homework = AsyncMock(side_effect=[False, True, True])
    tutor = Tutor(language="es", gates=MagicMock(), checker=checker, homework_model=MagicMock())
    solution = math.Solution("19.50/0.75", "26", "¿Qué porcentaje del precio pagaste?")
    with patch.object(math, "solve", AsyncMock(return_value=solution)) as solve:
        first = await tutor._homework_feedback(math.Proposal(QUESTION, "27"))
        retry = await tutor._homework_feedback(math.Proposal(QUESTION, "26"))
    assert first.endswith(solution.hint)
    assert retry.startswith("Correcto.")
    assert solve.await_args_list == [
        call(tutor._homework_model, QUESTION, "es"),
        call(tutor._homework_model, QUESTION, "es", review=True),
    ]
    assert checker.verify_homework.await_args_list == [
        call("19.50/0.75", "26", "27"),
        call("19.50/0.75", "26", "26"),
        call("19.50/0.75", "26", "26"),
    ]


async def test_unavailable_verifier_asks_for_clarification():
    from unittest.mock import AsyncMock, patch

    from aule_agent.tutor import Tutor

    tutor = Tutor(language="es", gates=MagicMock(), checker=MagicMock(), homework_model=MagicMock())
    with patch.object(math, "solve", AsyncMock(side_effect=TimeoutError)):
        reply = await tutor._homework_feedback(math.Proposal(QUESTION, "26"))
    assert reply == math.feedback(None, "", "es")


async def test_conflicting_readings_cannot_mark_either_answer_wrong_or_right_on_retry():
    from unittest.mock import AsyncMock, patch

    from aule_agent.tutor import Tutor

    checker = MagicMock()
    checker.verify_homework = AsyncMock(side_effect=[False, False])
    tutor = Tutor(language="es", gates=MagicMock(), checker=checker, homework_model=MagicMock())
    readings = [math.Solution("4*5", "20", "a hint"), math.Solution("4*6", "24", "another hint")]
    with patch.object(math, "solve", AsyncMock(side_effect=readings)) as solve:
        for number in ("21", "20", "24"):
            assert await tutor._homework_feedback(math.Proposal(QUESTION, number)) == math.feedback(
                None, "", "es"
            )
    assert solve.await_count == 2
    assert checker.verify_homework.await_count == 2


@pytest.mark.parametrize("encoding", ["iso8859_2", "cp1250", "cp1251", "cp1252"])
def test_spanish_hints_recover_their_original_accents(encoding):
    hint = "¿Cuánto ganó Pilar después de un año?"
    assert math._readable_hint(hint.encode().decode(encoding), "es") == hint
    assert math._readable_hint(hint, "es") == hint


def test_mixed_intact_and_misdecoded_characters_in_a_visible_hint():
    hint = "¿CuĂĄnto dinero le queda cada aĂąo despuĂŠs de pagar?"
    assert math._readable_hint(hint, "es") == "¿Cuánto dinero le queda cada año después de pagar?"


def test_a_soft_hyphen_lost_in_transit_is_recovered_inside_a_spanish_word():
    assert (
        math._readable_hint("¿Cómo usarĂas ese porcentaje?", "es")
        == "¿Cómo usarías ese porcentaje?"
    )
    assert math._readable_hint("El nombre es Ăsta.", "es") == "El nombre es Ăsta."


MARBLES = "Tengo ocho canicas y regalé tres."
GUESS = "Creo que me quedan seis canicas."
CONFIRM = "¿Está bien mi respuesta?"
RETRY = "Ahora me quedan cinco canicas porque ocho menos tres es cinco. ¿Mi respuesta es correcta?"


@pytest.mark.parametrize(
    "words,history,amount",
    [
        (f"{MARBLES} {GUESS} {CONFIRM}", [], "6"),
        (f"{MARBLES} {GUESS} ¿Estaba bien mi respuesta?", [], "6"),
        ("¿Estaba bien mi respuesta?", [MARBLES, GUESS], "6"),
        (GUESS, [MARBLES], "6"),
        (CONFIRM, [MARBLES, GUESS], "6"),
        (RETRY, [f"{MARBLES} {GUESS} {CONFIRM}"], "5"),
        (RETRY, [MARBLES, GUESS, CONFIRM], "5"),
        ("me quedan 6 canicas está bien", [MARBLES], "6"),
    ],
)
def test_spoken_remainder_keeps_only_the_givens_and_requested_quantity(words, history, amount):
    assert math.proposal(words, history) == math.Proposal(
        MARBLES + " ¿Qué cantidad de canicas me queda?", amount
    )


@pytest.mark.parametrize(
    "claim",
    [
        "No creo que me quedan seis canicas.",
        "Me quedan seis canicas.",
        "Creo que me quedan seis o siete canicas. ¿Está bien?",
        "Creo que me quedan seis lápices. ¿Está bien?",
        "Me quedan seis días para mi cumpleaños.",
    ],
)
def test_a_fact_negation_or_alternative_is_not_a_proposed_remainder(claim):
    assert math.proposal(claim, [MARBLES]) is None


async def test_voice_checks_the_remainder_before_speaking_and_accepts_the_retry(monkeypatch):
    from unittest.mock import AsyncMock

    from livekit.agents import ModelSettings
    from test_tutor import ALLOW, ScriptedGates, Session, hear

    from aule_agent.tutor import Tutor

    checker = MagicMock(exercise=None)
    checker.verify_homework = AsyncMock(side_effect=[False, True, True])
    solve = AsyncMock(return_value=math.Solution("8-3", "5", "¿Cuántas regalaste?"))
    monkeypatch.setattr(math, "solve", solve)
    gates = ScriptedGates(ALLOW, ALLOW, ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, checker=checker, homework_model=MagicMock())
    for words, expected in [
        (f"{MARBLES} {GUESS} {CONFIRM}", "Ese resultado no coincide."),
        (RETRY, "Correcto."),
    ]:
        assert await hear(tutor, Session(), words)
        chat = tutor.chat_ctx.copy()
        chat.add_message(role="user", content=words)
        await tutor.update_chat_ctx(chat)
        said = "".join([part async for part in tutor.llm_node(chat, [], ModelSettings())])
        assert said.startswith(expected)
        assert gates.spoken_texts[-1] == said
    assert [call.args[-1] for call in checker.verify_homework.await_args_list] == ["6", "5", "5"]
    assert solve.await_count == 2


def test_an_explicit_numeric_retry_still_refers_to_the_spoken_problem():
    assert math.proposal("Mi respuesta es cinco.", [MARBLES, GUESS, CONFIRM]) == math.Proposal(
        MARBLES + " ¿Qué cantidad de canicas me queda?", "5"
    )
    assert math.proposal(f"{MARBLES} Mi respuesta es cuatro. {GUESS}", []) is None
