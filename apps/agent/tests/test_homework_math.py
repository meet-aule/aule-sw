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
        "Mi resultado es seis. No, cinco.",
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
    # What the model is given to read, and not the ids the context gives its
    # messages: an id is drawn at random and can hold any three digits.
    read = " ".join(item.text_content or "" for item in request.items if item.type == "message")
    assert "999" not in read
    assert "19,50" in read


@pytest.mark.parametrize(("second", "verdict"), [("ceil(250/30)", True), ("floor(250/30)", False)])
async def test_rounded_confirmation_requires_agreement_and_keeps_its_operation(second, verdict):
    import json
    from unittest.mock import AsyncMock, call

    from aule_agent.tutor import Tutor

    problem = "Necesitamos transportar a 250 alumnos, 30 por bus. ¿Cuántos buses hacen falta?"
    model = MagicMock()
    model.chat.return_value.collect = AsyncMock(
        side_effect=[
            MagicMock(
                text=json.dumps({"expression": expr, "cross_check": number, "hint": "¿Caben?"})
            )
            for expr, number in [("ceil(250/30)", "9"), (second, "9" if verdict else "8")]
        ]
    )
    checker = MagicMock()
    checker.verify_homework = AsyncMock(side_effect=[True, verdict])
    tutor = Tutor(language="es", gates=MagicMock(), checker=checker, homework_model=model)
    answer = await tutor._homework_feedback(math.Proposal(problem, "9", confirm_only=True))
    assert checker.verify_homework.await_args_list == [
        call("ceil(250/30)", "9", "9"),
        call(second, "9" if verdict else "8", "9"),
    ]
    if verdict:
        assert answer == math.feedback(True, "", "es")
        assert tutor._homework_verdict == ("ceil(250/30)", "9", True)
    else:
        assert answer == ""
        assert tutor._homework_verdict is None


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


@pytest.mark.parametrize("encoding", ["iso8859_2", "iso8859_16", "cp1250", "cp1251", "cp1252"])
def test_spanish_hints_recover_their_original_accents(encoding):
    hint = "¿Cuánto ganó Pilar después de un año? ¿Qué número de pingüinos contó?"
    assert math._readable_hint(hint.encode().decode(encoding), "es") == hint
    assert math._readable_hint(hint, "es") == hint


def test_mixed_intact_and_misdecoded_characters_in_a_visible_hint():
    hint = "¿CuĂĄnto dinero le queda cada aĂąo despuĂŠs de pagar?"
    assert math._readable_hint(hint, "es") == "¿Cuánto dinero le queda cada año después de pagar?"


def test_mixed_code_pages_in_the_spoken_marble_hint():
    hint = "¿CuĂ¡ntas canicas tenías y qué operaciĂ³n usarías?"
    assert math._readable_hint(hint, "es") == "¿Cuántas canicas tenías y qué operación usarías?"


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
    "claim,expected",
    [
        ("seis… no, cinco", "5"),
        ("6. No, 5 canicas", "5"),
        ("cinco canicas, no, seis", "6"),
        ("seis, no cinco", None),
        ("seis canicas, no, cinco lápices", None),
        ("seis... no, cinco o siete", None),
        ("seis... no, cinco... no, cuatro", None),
        ("seis porque regalé dos… no, tres", None),
    ],
)
def test_grade_only_an_unambiguous_self_correction(claim, expected):
    proposal = math.proposal(f"{MARBLES} Creo que me quedan {claim}. ¿Está bien?", [])
    assert (proposal.number if proposal else None) == expected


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


@pytest.mark.parametrize(
    "retry", [RETRY, f"{MARBLES} Creo que me quedan seis canicas… no, cinco. ¿Está bien?"]
)
async def test_voice_checks_the_remainder_before_speaking_and_accepts_the_retry(monkeypatch, retry):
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
        (retry, "Correcto."),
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


def test_a_retry_cannot_use_a_rejected_guess_as_the_problem():
    history = [MARBLES, "Creo que me quedan siete libros. ¿Está bien?"]
    assert math.proposal("Mi respuesta es cinco.", history) is None


@pytest.mark.parametrize("change", ["Regalo tres.", "Hoy he regalado tres canicas."])
def test_two_consecutive_facts_reach_the_solver_together(change):
    history = ["Me llamo Nube y tengo nueve años.", "Tengo ocho canicas.", change]
    problem = f"Tengo ocho canicas. {change} ¿Qué cantidad de canicas me queda?"
    assert math.proposal(GUESS, history) == math.Proposal(problem, "6")
    assert math.proposal(CONFIRM, [*history[-2:], GUESS]) == math.Proposal(problem, "6")
    assert math.proposal(RETRY, [*history[-2:], GUESS, CONFIRM]) == math.Proposal(problem, "5")
    assert math.proposal(f"{change} {GUESS}", history[:-1]) == math.Proposal(problem, "6")


@pytest.mark.parametrize(
    "story",
    [
        "Mi abuela me dio ocho canicas y regalé tres.",
        "Tenía ocho canicas rojas y regalé tres.",
        "Tengo ocho canicas. Le regalé tres canicas a mi hermano.",
        "Tengo ocho canicas y regalé tres a mi hermano.",
        "Compré ocho canicas y repartí tres.",
    ],
)
def test_a_complete_new_problem_keeps_its_own_facts(story):
    assert math.proposal(f"{story} {GUESS}", ["Tenía doce canicas y perdí once."]) == math.Proposal(
        f"{story} ¿Qué cantidad de canicas me queda?", "6"
    )


@pytest.mark.parametrize(
    "history",
    [
        ["Me llamo Nube y tengo nueve años."],
        ["Me llamo Nube, tengo nueve años y canté tres canciones."],
        ["Tengo treinta y dos canicas."],
        ["Tengo ocho canicas.", "Cambiemos de tema.", "Regalé tres."],
        ["Tengo ocho canicas.", "Leí tres historias sobre canicas."],
        ["Tengo ocho libros.", "Regalé tres canicas."],
        ["Tengo ocho años. Hoy regalé tres canicas."],
        ["Conté ocho letras en la palabra canicas.", "Regalé tres canicas."],
        ["A un amigo le regalé tres canicas."],
        [MARBLES, "Creo que me quedan siete libros."],
    ],
)
def test_a_quantity_or_a_repeated_word_does_not_link_unrelated_turns(history):
    assert math.proposal("Ahora me quedan cinco. ¿Está bien?", history) is None


@pytest.mark.parametrize(
    "ending",
    [
        "¿O cinco?",
        "O me quedan cinco. ¿Está bien?",
        "Mi respuesta es cinco.",
    ],
)
def test_a_second_claim_after_the_reason_is_not_graded_as_the_first(ending):
    words = f"Creo que me quedan seis canicas porque ocho menos tres es cinco. {ending}"
    assert math.proposal(words, [MARBLES]) is None


def test_a_confirmation_does_not_turn_a_previous_guess_into_a_given_for_the_next():
    words = f"{MARBLES} {GUESS} {CONFIRM} Mi respuesta es cinco."
    assert math.proposal(words, []) is None


def test_two_counts_of_different_things_do_not_establish_a_remainder():
    words = "Tengo nueve años y canté tres canciones. Creo que me quedan seis años. ¿Está bien?"
    assert math.proposal(words, []) is None


@pytest.mark.parametrize(
    "language,problem,claim,number",
    [
        (
            "es",
            "Hay 8 fichas verdes, 8 azules y 4 rojas. ¿Qué fracción de todas son rojas?",
            "Me salió 4/16, o sea un cuarto: puse abajo las 8 verdes más las 8 azules. "
            "¿Así se hace?",
            "4/16",
        ),
        (
            "en",
            "There are 6 oaks, 5 elms and 4 pines. What fraction of the trees are oaks?",
            "My answer is 6/15 because I added 6, 5 and 4 to get the total. Is that right?",
            "6/15",
        ),
        (
            "en",
            "There are 9 red beads and 15 blue beads. What fraction are red?",
            "I got 9/24, that is three eighths. Is that correct?",
            "9/24",
        ),
    ],
)
def test_explained_fraction_excludes_all_of_the_learners_work_from_the_solver(
    language, problem, claim, number
):
    assert math.proposal(claim, [problem], language) == math.Proposal(problem, number, True)
    retry = "Mi respuesta es 1/5." if language == "es" else "My answer is 1/5."
    assert math.proposal(retry, [problem, claim], language) == math.Proposal(problem, "1/5")


@pytest.mark.parametrize(
    "language,claim",
    [
        ("es", "Me salió 4/16, o sea un tercio: sumé las otras dos filas."),
        ("es", "Me salió 4/16, o sea un cuarto o un quinto."),
        ("es", "Me salió 4/16 porque sumé 8 y 8. Mi respuesta es 3/4."),
        ("en", "I got 3/4 because I counted 3. How many were absent?"),
        ("en", "I got 3/4 because I counted 3 or 4."),
        ("en", "My answer is 1/0 because there are no tickets left."),
        ("en", "My answer is 1/4 because I simplified it to 1/2."),
        ("en", "I don't think my answer is 1/4 because I only counted one group."),
        ("es", "No me salió 1/4, porque conté los dos grupos."),
        ("es", "Si me salió 1/4, porque conté dos grupos, ¿así se hace?"),
    ],
)
def test_conflicting_or_undefined_explained_fractions_stay_with_the_tutor(language, claim):
    assert math.proposal(claim, [QUESTION], language) is None


def test_a_fraction_cannot_answer_two_different_questions():
    question = "Hay 6 rojas y 9 azules. ¿Qué fracción son rojas? ¿Qué fracción son azules?"
    assert math.proposal("Me salió 2/5 porque conté 6.", [question]) is None


@pytest.mark.parametrize(
    "language,words",
    [
        ("en", "I got one quarter because I counted the groups."),
        ("es", "Me salió un cuarto porque conté todos los grupos."),
    ],
)
def test_spoken_explained_fractions_use_the_same_verified_value(language, words):
    question = "There are two jars with 4 and 12 beads. What fraction are in the first jar?"
    assert math.proposal(words, [question], language) == math.Proposal(question, "1/4", True)


async def test_normal_turn_checks_the_fraction_in_an_explanation_before_giving_feedback(
    monkeypatch,
):
    from unittest.mock import AsyncMock

    from livekit.agents import ModelSettings
    from test_tutor import ALLOW, ScriptedGates, Session, hear

    from aule_agent.tutor import Tutor

    question = "There are 4 red, 10 blue and 6 green buttons. What fraction is red?"
    checker = MagicMock(exercise=None)
    checker.verify_homework = AsyncMock(side_effect=[False, True, True])
    solve = AsyncMock(return_value=math.Solution("4/(4+10+6)", "1/5", "Which colors count?"))
    monkeypatch.setattr(math, "solve", solve)
    gates = ScriptedGates(ALLOW, ALLOW, ALLOW, ALLOW)
    tutor = Tutor(language="en", gates=gates, checker=checker, homework_model=MagicMock())
    chat = tutor.chat_ctx.copy()
    chat.add_message(role="user", content=question)
    await tutor.update_chat_ctx(chat)
    for words, expected in [
        ("I got 4/16 because I counted 10 plus 6.", "Not quite."),
        ("My answer is 4/20, which is one fifth.", "Your fraction has the right value."),
    ]:
        assert await hear(tutor, Session(), words)
        chat = tutor.chat_ctx.copy()
        chat.add_message(role="user", content=words)
        await tutor.update_chat_ctx(chat)
        said = "".join([part async for part in tutor.llm_node(chat, [], ModelSettings())])
        assert said.startswith(expected)
        assert gates.spoken_texts[-1] == said
    assert all(call.args[1] == question for call in solve.await_args_list)
    assert [call.args[-1] for call in checker.verify_homework.await_args_list] == [
        "4/16",
        "1/5",
        "4/20",
    ]


@pytest.mark.parametrize(
    ("question", "unit", "accepted"),
    [
        ("Hay 1 kg y 200 g. ¿Cuántos gramos hay en total?", "g", True),
        ("Hay 1 kg y 200 g. ¿Cuántos gramos hay en total?", "kg", False),
        ("Hay 3 sobres de 400 gramos. ¿Cuántos hay?", "kg", False),
        ("Hay 1 kg y 200 g. ¿Cuántos gramos o kilogramos hay en total?", "kg", True),
        ("How many grams per litre are in the mixture?", "g", False),
    ],
)
async def test_the_blind_solution_identifies_the_unit_of_its_result(question, unit, accepted):
    import json
    from unittest.mock import AsyncMock

    model = MagicMock()
    model.chat.return_value.collect = AsyncMock(
        return_value=MagicMock(
            text=json.dumps(
                {"expression": "2*3", "cross_check": "6", "hint": "¿Cómo?", "mass_unit": unit}
            )
        )
    )
    solution = await math.solve(model, question, "es")
    assert (solution is not None) == accepted
    if accepted:
        assert solution.mass_unit == unit


async def test_a_second_solution_that_disagrees_on_the_mass_unit_cannot_confirm_the_number():
    from unittest.mock import AsyncMock, patch

    from aule_agent.tutor import Tutor

    problem = "Una bolsa pesa 1 kg y otra 200 g. ¿Cuánto pesan juntas?"
    checker = MagicMock()
    checker.verify_homework = AsyncMock(return_value=True)
    tutor = Tutor(language="es", gates=MagicMock(), checker=checker, homework_model=MagicMock())
    solutions = [math.Solution("1*1200", "1200", "hint", unit) for unit in ("g", "kg")]
    with patch.object(math, "solve", AsyncMock(side_effect=solutions)):
        reply = await tutor._homework_feedback(math.Proposal(problem, "1200", mass_unit="g"))
    assert reply == math.feedback(None, "", "es")
    assert tutor._homework_verdict is None
