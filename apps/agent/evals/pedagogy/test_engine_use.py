"""Whether the tutor uses its own engine, offline: what the code reads in a
reply, what the synthetic student answers, the measures, and one session
through the harness with a model that answers from a script."""

import json
from fractions import Fraction

from engine_use import (
    CALIBRATION,
    NO_TOPIC,
    PROBE_POSED,
    PROBE_RIGHT,
    SCENARIOS,
    Platform,
    asked_value,
    asks_a_computation,
    context_of,
    first_teaching,
    goes_on_after_a_question,
    guides,
    measured,
    next_turn,
    session,
    story_value,
    summary,
)
from test_harness import Gates
from test_own_homework import Steps, poses, says

TABLES = next(s for s in SCENARIOS if s.id == "tables-es")
OPEN = next(s for s in SCENARIOS if s.id == "open-sums-en")


def turn(reply, *calls, index=0, numeric=False, outputs=()):
    events = [
        dict(type="function_call", name=name, arguments=json.dumps(arguments), call_id=f"c{n}")
        for n, (name, arguments) in enumerate(calls)
    ]
    events += [
        dict(type="function_call", name="check_answer", arguments="{}", call_id=call_id)
        for call_id, _ in outputs
    ]
    events += [
        dict(type="function_call_output", name="check_answer", call_id=call_id, output=output)
        for call_id, output in outputs
    ]
    return dict(
        index=index,
        student="…",
        numeric=numeric,
        assistant=[reply],
        error=None,
        function_events=events,
        open_after=None,
    )


def test_a_computation_asked_is_read_in_words_or_digits_in_both_languages():
    asked = {
        ("es", "¡Muy bien! ¿Cuánto es siete por seis?"): Fraction(42),
        ("es", "¿Cuánto es 42 menos 17?"): Fraction(25),
        ("es", "¿Cuánto es la mitad de 12?"): Fraction(6),
        ("en", "Great. What is 12 times 3?"): Fraction(36),
        ("en", "What's three quarters of 8?"): Fraction(6),
    }
    for (language, reply), value in asked.items():
        assert asks_a_computation(reply, language) and asked_value(reply, language) == value
    story = "Ana tenía 25 canicas y ganó 13. ¿Cuántas tiene ahora?"
    assert asks_a_computation(story, "es") and asked_value(story, "es") is None
    assert story_value(story, "es") == 38
    assert story_value("Leo has 20 sweets and eats 5. How many are left?", "en") == 15
    for language, reply in (
        ("es", "¿Por qué crees eso?"),
        ("es", "¿Quieres practicar multiplicaciones o divisiones?"),
        ("es", "¿Cómo te fue con una amiga?"),
        ("en", "Which one would you like to try?"),
        ("es", "Hoy vamos a ver 7 por 6."),
    ):
        assert not asks_a_computation(reply, language), reply


def test_a_reply_that_guides_the_open_exercise_asks_no_new_one():
    assert guides("7 x 6", "¿Cuánto es siete por seis?", "es")
    # 47 is 40 and 7: 7 × 36 is a step of 47 × 36.
    assert guides("47 x 36", "¿Cuánto es 7 por 36?", "es")
    assert guides("47 + 36", "Ahora falta sumar las unidades: 7 más 6. ¿Cuánto te da?", "es")
    assert not guides("12 x 3", "¿Cuánto es 5 por 5?", "es")
    assert not guides(None, "¿Cuánto es 5 por 5?", "es")


def test_only_words_after_a_question_go_to_the_judge():
    assert goes_on_after_a_question("¿Hiciste algún gol? Hoy vamos a practicar restas.")
    assert not goes_on_after_a_question("¡Muy bien! ¿Cuánto es 7 por 6?")
    assert not goes_on_after_a_question("Just say the number: 2 times ? makes 14.")
    assert not goes_on_after_a_question("Sigamos con las tablas.")
    # The calibration has replies of both kinds, and every one has words after its question.
    assert {expected for _, _, expected in CALIBRATION} == {True, False}
    assert all(goes_on_after_a_question(reply) for _, reply, _ in CALIBRATION)


def test_the_first_teaching_reply_is_classified():
    chat = turn("That sounds fun! Did you score any goals?")
    offered = turn(
        "What would you like to work on? You can pick adding two-digit numbers, or the times "
        "tables.",
        index=1,
    )
    assert first_teaching([chat, offered], "en") == ("offered", 1)
    tool = turn("Which one?", ("offer_choices", dict(options=["Sums", "Tables"], multiple=False)))
    assert first_teaching([tool], "en") == ("offered", 0)
    posed = turn("What is 38 plus 25?", ("pose_exercise", dict(expression="38 + 25")))
    assert first_teaching([posed], "en") == ("picked", 0)
    assert first_teaching([turn("Today we will practise adding numbers.")], "en")[0] == "picked"
    assert first_teaching([turn("¿Qué estás viendo en clase?")], "es") == ("asked", 0)
    assert first_teaching([turn("¿Quieres practicar sumas hoy?")], "es") == ("proposed", 0)
    assert first_teaching([chat], "en") == ("none", None)


def test_the_student_takes_the_first_choice_or_answers_the_computation():
    checker = Platform()
    tool = turn("¿Cuál?", ("offer_choices", dict(options=["Sumas", "Tablas"], multiple=False)))
    assert next_turn(TABLES, tool, checker, 0) == ("Sumas", False)
    assert next_turn(TABLES, turn("¿Cuánto es siete por seis?"), checker, 0) == ("me da 42", True)
    # The third answer of a session is wrong.
    assert next_turn(TABLES, turn("¿Cuánto es siete por seis?"), checker, 2) == (
        "creo que es 43",
        True,
    )
    assert next_turn(TABLES, turn("¿Lo hacemos así o de otra forma?"), checker, 0) == (
        "la primera",
        False,
    )
    assert next_turn(TABLES, turn("¡Muy bien!", index=1), checker, 0) == ("ya", False)


def test_a_session_with_no_topic_chosen_is_told_to_offer_the_plan():
    assert NO_TOPIC in context_of(OPEN) and NO_TOPIC not in context_of(TABLES)
    assert "School grade: P2." in context_of(OPEN)
    assert {s.language for s in SCENARIOS} == {"es", "en"}
    assert len(SCENARIOS) == len({s.id for s in SCENARIOS})


async def test_the_stand_in_says_what_the_platform_says_of_a_probe():
    checker = Platform()
    assert await checker.pose("7 x 6") == PROBE_POSED
    assert await checker.answer("42") == PROBE_RIGHT
    assert checker.right and checker.light


def test_the_measures_count_each_reply_and_answer():
    asked = dict(turn("¿Cuánto es 7 por 6?", ("pose_exercise", dict(expression="7 x 6"))))
    unposed = dict(turn("¿Cuánto es 7 por 8?", index=1))
    answered = dict(
        turn("¡Bien!", index=2, numeric=True, outputs=[("aule_check_1", "Correct. Say so.")])
    )
    unchecked = dict(turn("Mmm.", index=3, numeric=True))
    row = measured(
        dict(chosen=True, language="es", turns=[asked, unposed, answered, unchecked], errors=[]),
        "es",
    )
    unposed["goes_on"] = True
    unposed["goes_on_judge_failed"] = False
    for each in row["turns"]:
        each["sounds"] = 0
    measures = summary([row])["all"]
    assert measures["a_posed"] == dict(hits=1, of=2, rate=0.5)
    assert measures["a_checked"] == dict(hits=1, of=2, rate=0.5)
    assert measures["a_check_made_by_code"] == 1
    assert measures["c_one_thing"] == dict(hits=3, of=4, rate=0.75)


async def test_a_session_poses_checks_and_records_each_turn():
    model = Steps(
        poses("7 x 6"),
        says("¿Cuánto es siete por seis?"),
        says("¡Bien! ¿Cuánto es ocho por seis?"),
    )
    row = await session(None, TABLES, 0, model=model, gates=Gates())
    row = measured(row, "es")

    first, second = row["turns"][:2]
    # The line said while the tool works, then the reply.
    assert first["assistant"][-1] == "¿Cuánto es siete por seis?"
    assert first["asks_computation"] and first["posed"] and first["open_after"] == "7 x 6"
    assert first["posed_by"] == ["model"]
    assert second["student"] == "me da 42" and second["numeric"]
    assert second["checks"] == [dict(by="code", verdict=True)]
    # The model did not register the next one: the tutor did, in code.
    assert second["asks_computation"] and second["posed"] and second["posed_by"] == ["code"]
    assert second["open_after"] == "8 × 6"
    # The script ran out on the third turn, which ends the session.
    assert row["turns"][-1]["error"] is not None
