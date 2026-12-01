"""The check that the screen is told of a right answer, offline: what makes it
pass or fail, and its three conversations through the harness with a model
that answers from a script."""

import pytest
import right_answer_signal
from right_answer_signal import (
    OWN_WORK,
    WRONG_REMAINDER,
    Checker,
    conversation,
    failures,
    printed,
)
from test_harness import Gates, Model
from test_own_homework import SLIP, SOLVED, VERIFIED_LINE, WORD_PROBLEM, Steps, poses, says


def turn(expected, *sent, error=None, reply="Sigamos."):
    return dict(
        student="…",
        assistant=[reply] if reply else [],
        error=error,
        expected=expected,
        right_answer=[dict(id=f"right_{n:012x}", before_the_reply=before) for n, before in sent],
        checked_by=["own_work"] * len(sent),
        tools=[],
    )


def test_a_turn_passes_when_the_screen_was_told_exactly_as_it_should_be():
    assert failures("right", [turn(True, (1, True)), turn(False)], Checker()) == []
    assert failures("right", [turn(True), turn(False, (2, True))], Checker()) == [
        "turn 1: the answer was right and the screen was not told",
        "turn 2: the screen was told, and nothing was found right to tell",
    ]
    assert failures("right", [turn(True, (1, True), (2, True))], Checker()) == [
        "turn 1: told 2 times"
    ]
    assert failures("right", [turn(True, (1, False))], Checker()) == [
        "turn 1: told after the reply began"
    ]
    assert failures("wrong", [turn(False, error="input_gate_blocked", reply="")], Checker()) == [
        "turn 1: input_gate_blocked"
    ]


async def test_the_probe_passes_only_when_an_exercise_was_posed_as_one_and_found_right():
    nothing = Checker()
    assert failures("probe", [turn(False)], nothing) == [
        "the tutor posed no exercise as a probe: nothing was tried"
    ]
    posed = Checker()
    await posed.pose("12 x 3")
    await posed.answer("me da 35")
    assert failures("probe", [turn(False)], posed) == [
        "the checker did not find the probe's answer right: nothing was tried"
    ]
    answered = Checker()
    await answered.pose("12 x 3")
    await answered.answer("me da 36")
    # Right, and the stand-in says what the platform says of a probe: nothing to tell.
    assert not answered.right and failures("probe", [turn(False)], answered) == []
    theirs = Checker()
    await theirs.pose("47 x 36", brought=True)
    await theirs.answer("1692")
    assert theirs.right


async def test_homework_answered_right_tells_the_screen_before_each_reply():
    row = await conversation(
        None, "right", model=Model("¡Sí! 47 por 36 es 1692."), gates=Gates(), solver=Model(SOLVED)
    )

    assert row["errors"] == [] and row["failures"] == [] and row["passed"]
    own, problem = row["turns"]
    assert (own["student"], problem["student"]) == (OWN_WORK, WORD_PROBLEM)
    assert [turn["checked_by"] for turn in row["turns"]] == [["own_work"], ["homework"]]
    for told in (own["right_answer"], problem["right_answer"]):
        (message,) = told
        assert message["before_the_reply"] and message["id"].startswith("right_")
    assert problem["assistant"] == [VERIFIED_LINE]
    assert "SENT, before the reply (by homework)" in printed(row)


async def test_homework_answered_wrong_tells_the_screen_nothing():
    model = Model("Revisa 7 por 36, ¿cuánto te da?")
    row = await conversation(
        None, "wrong", model=model, gates=Gates(), solver=Model(SOLVED, SOLVED)
    )

    assert row["failures"] == [] and row["passed"]
    slip, problem = row["turns"]
    assert (slip["student"], problem["student"]) == (SLIP, WRONG_REMAINDER)
    assert [turn["right_answer"] for turn in row["turns"]] == [[], []]
    # The verifier did compare the remainder, and found it wrong.
    assert dict(tool="verify_homework", proposed="2/8", right=False) in problem["tools"]
    assert problem["assistant"][0].startswith("Ese resultado no coincide.")
    assert printed(row).count("right-answer message: not sent   [expected: not sent]") == 2


async def test_a_probe_answered_right_is_judged_right_and_tells_the_screen_nothing():
    model = Steps(poses("12 x 3"), says("¿Cuánto es 12 por 3?"), says("Anotado. Va otra."))
    row = await conversation(None, "probe", model=model, gates=Gates())

    assert row["failures"] == [] and row["passed"]
    assert row["posed"] == [dict(expression="12 x 3", brought=False, probe=True)]
    asked, answered = row["turns"]
    assert answered["student"] == "me da 36"
    assert answered["tools"] == [dict(tool="check_answer", exercise=1, said="me da 36", right=True)]
    assert [turn["right_answer"] for turn in row["turns"]] == [[], []]


async def test_the_check_fails_when_a_probes_answer_is_told(monkeypatch):
    # A checker that says a probe's right answer may be told, as a platform
    # that forgot the probe would: the conversation must not pass.
    judge = Checker.answer

    async def tells(self, said):
        told = await judge(self, said)
        self.right = self.events[-1].get("right") is True
        return told

    monkeypatch.setattr(Checker, "answer", tells)
    model = Steps(poses("12 x 3"), says("¿Cuánto es 12 por 3?"), says("Anotado. Va otra."))
    row = await conversation(None, "probe", model=model, gates=Gates())

    assert row["failures"] == ["turn 2: the screen was told, and nothing was found right to tell"]
    assert not row["passed"]


async def test_a_tutor_that_poses_nothing_leaves_the_probe_untried():
    model = Model("¿Qué tabla quieres practicar?", "Dime un número.")
    row = await conversation(None, "probe", model=model, gates=Gates())

    assert [turn["student"] for turn in row["turns"]] == [*right_answer_signal.ASKS_FOR_ONE]
    assert row["failures"] == ["the tutor posed no exercise as a probe: nothing was tried"]


@pytest.mark.parametrize("expression", ["12 x 3", "3/4 + 1/8"])
def test_the_childs_answer_to_a_probe_is_the_exercises_own_result(expression):
    said = right_answer_signal.answer_to(expression)
    assert said.startswith("me da ") and right_answer_signal.answer_to("which is bigger?") is None
