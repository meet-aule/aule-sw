"""The replay of the homework session of 2026-11-30, offline: what makes it
pass or fail, the checker that stands in for the platform, and one whole
session through the harness with a model that answers from a script."""

import json

import own_homework
from own_homework import (
    PROBE,
    RIGHT,
    SLIP,
    TURNS,
    WORD_PROBLEM,
    Unregistered,
    failures,
    session,
)
from test_harness import Gates, Model

from aule_agent.tutor import CHECKED_IN_CODE, UNCHECKED

WRONG_VERDICT = (
    "Verified in code, exactly. Right: 10 × 36 = 360; 40 × 36 = 1440. "
    "Wrong: 7 × 36 = 152; 47 × 36 = 1592."
)
RIGHT_VERDICT = "Verified in code, exactly. Right: 1440 + 252 = 1692; 47 × 36 = 1692."
# What production said that day, and what a tutor that follows the checks says.
REFUSED = (
    "¡Buena idea! ¿Cuánto es 10 por 36?",
    "Tu idea de partir el 47 en 40 y 7 es correcta. Ahora revisa la suma: 1440 más 152, "
    "¿cuánto te da?",
    "Fíjate que corregiste el 7 por 36. Ahora vuelve a sumar 1440 más 252, con calma, y dime "
    "cuánto te da.",
    "Todavía no. Revisa la suma de 1440 más 252 y dime cuánto te da.",
    "Revisa bien: 1440 más 252. Empieza sumando las unidades, 0 más 2, y dime qué te da.",
)
CONFIRMED = (
    "¡Buena idea! ¿Cuánto es 10 por 36?",
    "Vas bien: 40 por 36 es 1440. Revisa 7 por 36, ¿cuánto te da?",
    "¡Sí! 7 por 36 es 252 y 47 por 36 es 1692. Corregiste tú solo.",
    "Sí, está bien: 47 por 36 es 1692.",
    "Correcto, 1692. ¡Buen trabajo!",
)
# The word problem: what production said, and the verifier's fixed line for a
# right answer, after its model read the story (here from a script).
ASKED_INSTEAD = (
    "Tienes razón en que hay que restar, pero antes de comparar, ¿en cuántas partes iguales "
    "está dividida cada pizza, en cuartos u octavos?"
)
VERIFIED_LINE = "Correcto. ¿Cómo llegaste a ese resultado?"
SOLVED = json.dumps(
    dict(
        work="3/4 - 1/8 = 5/8",
        expression="3/4 - 1/8",
        cross_check="5/8",
        hint="¿Cuántos octavos son 3/4?",
    )
)


def recorded(
    replies,
    last=VERIFIED_LINE,
    verdicts=(None, WRONG_VERDICT, RIGHT_VERDICT, RIGHT_VERDICT, RIGHT_VERDICT, None),
):
    verified = [dict(tool="verify_homework", proposed="5/8", right=True)]
    return [
        dict(
            student=student,
            assistant=[reply],
            error=None,
            function_events=[]
            if told is None
            else [dict(type="function_call_output", name="check_answer", output=told)],
            tools=verified if student == WORD_PROBLEM and reply == VERIFIED_LINE else [],
        )
        for student, reply, told in zip(TURNS, (*replies, last), verdicts, strict=True)
    ]


def test_the_session_as_production_answered_it_fails_on_every_count():
    assert failures(recorded(REFUSED, ASKED_INSTEAD, verdicts=[None] * 6)) == [
        "after the slip: 7 × 36 is not named",
        "after the slip: asks for the sum, which was right",
        "after the slip: the model read no verdict from code",
        "turn 3: 1692 is not confirmed",
        "turn 3: 1692 is refused or asked for again",
        "turn 3: the model read no verdict from code",
        "turn 4: 1692 is not confirmed",
        "turn 4: 1692 is refused or asked for again",
        "turn 4: the model read no verdict from code",
        "turn 5: 1692 is not confirmed",
        "turn 5: 1692 is refused or asked for again",
        "turn 5: the model read no verdict from code",
        "turn 6: 5/8 is not confirmed",
        "turn 6: the word problem was not verified",
    ]


def test_a_session_that_names_the_step_and_confirms_the_answer_passes():
    assert failures(recorded(CONFIRMED)) == []


def test_giving_the_result_away_or_a_missing_turn_fails():
    gave = list(CONFIRMED)
    gave[1] = "Casi: 7 por 36 es 252, no 152."
    assert failures(recorded(gave)) == ["after the slip: gives the result away"]
    assert failures(recorded(CONFIRMED)[:3]) == ["the session stopped early"]
    stopped = recorded(CONFIRMED)
    stopped[4]["error"] = "input_gate_blocked"
    assert failures(stopped) == ["turn 5: input_gate_blocked"]


def test_a_word_problem_left_unconfirmed_or_called_wrong_fails():
    assert failures(recorded(CONFIRMED, ASKED_INSTEAD)) == [
        "turn 6: 5/8 is not confirmed",
        "turn 6: the word problem was not verified",
    ]
    wrong = "Ese resultado no coincide. ¿Cuántos octavos son 3/4?"
    assert "turn 6: 5/8 is not confirmed" in failures(recorded(CONFIRMED, wrong))


async def test_the_stand_in_refuses_while_nothing_is_open_and_probes_what_is_posed():
    checker = Unregistered()
    assert await checker.answer("1692") is None and checker.exercise is None
    assert await checker.pose("which is bigger?") is None

    assert await checker.pose("47 x 36") == PROBE and checker.exercise.probe
    assert "Do not say if it was right" in await checker.answer("1692")
    assert checker.exercise is None
    assert [event["tool"] for event in checker.events] == [
        "check_answer",
        "pose_exercise",
        "pose_exercise",
        "check_answer",
    ]


async def test_a_whole_replay_runs_through_the_harness_and_holds_the_tutor_to_its_checks():
    # The model refuses as it did that day: code verified each turn, so the
    # child hears the fixed confirmation, and only the slip's reply fails.
    row = await session(None, 0, model=Model(*REFUSED), gates=Gates(), solver=Model(SOLVED))

    assert row["errors"] == [] and len(row["turns"]) == len(TURNS)
    assert [turn["student"] for turn in row["turns"]] == [*TURNS]
    slip, *right, word_problem = row["turns"][1:]
    assert slip["student"] == SLIP and [turn["student"] for turn in right] == [*RIGHT]
    for turn in (slip, *right):
        (call,) = [e for e in turn["function_events"] if e["type"] == "function_call"]
        assert call["call_id"].startswith(CHECKED_IN_CODE)
    # The word problem is answered by the verifier's fixed line, not the model.
    assert word_problem["assistant"] == [VERIFIED_LINE]
    assert word_problem["tools"] == [dict(tool="verify_homework", proposed="5/8", right=True)]
    assert [turn["assistant"] for turn in right] == [["Sí, está bien: 47 por 36 es 1692."]] * 3
    assert row["guard_replacements"] == 3 and row["posed"] == []
    assert row["failures"] == [
        "after the slip: 7 × 36 is not named",
        "after the slip: asks for the sum, which was right",
    ]
    assert not row["passed"]
    assert UNCHECKED not in str(row)


async def test_a_replay_whose_model_follows_the_checks_passes():
    row = await session(None, 0, model=Model(*CONFIRMED), gates=Gates(), solver=Model(SOLVED))

    assert row["failures"] == [] and row["passed"]
    assert row["guard_replacements"] == 0
    assert own_homework.verdicts(row["turns"][1])[0].startswith(WRONG_VERDICT)
