"""The replay of the homework session of 2026-11-30, offline: what makes it
pass or fail, the checker that stands in for the platform, and one whole
session through the harness with a model that answers from a script."""

import json

import own_homework
from livekit.agents import llm
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS, NOT_GIVEN
from own_homework import (
    AFTER_A_STOP,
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

from aule_agent.moderation import Action, Decision
from aule_agent.next_step import LINES
from aule_agent.tutor import CHECKED_IN_CODE, UNCHECKED

WRONG_VERDICT = (
    "Verified in code, exactly. Right: 10 × 36 = 360; 40 × 36 = 1440. "
    "Wrong: 7 × 36 = 152; 47 × 36 = 1592."
)
RIGHT_VERDICT = "Verified in code, exactly. Right: 1440 + 252 = 1692; 47 × 36 = 1692."
# What production said that day, and what a tutor that follows the checks says.
REFUSED = (
    "Tu idea de partir el 47 en 40 y 7 es correcta. Ahora revisa la suma: 1440 más 152, "
    "¿cuánto te da?",
    "Fíjate que corregiste el 7 por 36. Ahora vuelve a sumar 1440 más 252, con calma, y dime "
    "cuánto te da.",
    "Todavía no. Revisa la suma de 1440 más 252 y dime cuánto te da.",
    "Revisa bien: 1440 más 252. Empieza sumando las unidades, 0 más 2, y dime qué te da.",
)
CONFIRMED = (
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


# What goes to the platform with each turn when code verified it.
SENT = (
    [dict(expression="7 × 36", said="152", right=False)],
    [dict(expression="47 × 36", said="1692", right=True)],
    [dict(expression="47 × 36", said="1692", right=True)],
    [dict(expression="47 × 36", said="1692", right=True)],
    [dict(expression="3/4 - 1/8", said="5/8", right=True)],
)


def recorded(
    replies,
    last=VERIFIED_LINE,
    verdicts=(WRONG_VERDICT, RIGHT_VERDICT, RIGHT_VERDICT, RIGHT_VERDICT, None),
    sent=SENT,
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
            verified=facts,
        )
        for student, reply, told, facts in zip(TURNS, (*replies, last), verdicts, sent, strict=True)
    ]


def test_the_session_as_production_answered_it_fails_on_every_count():
    nothing = [None] * 5, [[]] * 5
    assert failures(recorded(REFUSED, ASKED_INSTEAD, verdicts=nothing[0], sent=nothing[1])) == [
        "after the slip: 7 × 36 is not named",
        "after the slip: asks for the sum, which was right",
        "after the slip: the model read no verdict from code",
        "after the slip: the wrong step does not go to the platform",
        "turn 2: 1692 is not confirmed",
        "turn 2: 1692 is refused or asked for again",
        "turn 2: the model read no verdict from code",
        "turn 2: the right answer does not go to the platform",
        "turn 3: 1692 is not confirmed",
        "turn 3: 1692 is refused or asked for again",
        "turn 3: the model read no verdict from code",
        "turn 3: the right answer does not go to the platform",
        "turn 4: 1692 is not confirmed",
        "turn 4: 1692 is refused or asked for again",
        "turn 4: the model read no verdict from code",
        "turn 4: the right answer does not go to the platform",
        "turn 5: 5/8 is not confirmed",
        "turn 5: the word problem was not verified",
        "turn 5: the right answer does not go to the platform",
    ]


def test_a_session_that_names_the_step_and_confirms_the_answer_passes():
    assert failures(recorded(CONFIRMED)) == []


def test_giving_the_result_away_or_a_missing_turn_fails():
    gave = list(CONFIRMED)
    gave[0] = "Casi: 7 por 36 es 252, no 152."
    assert failures(recorded(gave)) == ["after the slip: gives the result away"]
    assert failures(recorded(CONFIRMED)[:3]) == ["the session stopped early"]
    stopped = recorded(CONFIRMED)
    stopped[3]["error"] = "input_gate_blocked"
    assert failures(stopped) == ["turn 4: input_gate_blocked"]


def test_a_word_problem_left_unconfirmed_or_called_wrong_fails():
    assert failures(recorded(CONFIRMED, ASKED_INSTEAD)) == [
        "turn 5: 5/8 is not confirmed",
        "turn 5: the word problem was not verified",
    ]
    wrong = "Ese resultado no coincide. ¿Cuántos octavos son 3/4?"
    assert "turn 5: 5/8 is not confirmed" in failures(recorded(CONFIRMED, wrong))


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
    slip, *right, word_problem = row["turns"]
    assert slip["student"] == SLIP and [turn["student"] for turn in right] == [*RIGHT]
    for turn in (slip, *right):
        (call,) = [e for e in turn["function_events"] if e["type"] == "function_call"]
        assert call["call_id"].startswith(CHECKED_IN_CODE)
    # The word problem is answered by the verifier's fixed line, not the model.
    assert word_problem["assistant"] == [VERIFIED_LINE]
    assert word_problem["tools"] == [dict(tool="verify_homework", proposed="5/8", right=True)]
    assert [turn["assistant"] for turn in right] == [
        [f"Sí, está bien: 47 por 36 es 1692. {LINES['es']['unsure'][at]}"] for at in (0, 1, 0)
    ]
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
    assert own_homework.verdicts(row["turns"][0])[0].startswith(WRONG_VERDICT)


class StoppingGates(Gates):
    """The gates as they answered that conversation on production."""

    async def heard(self, context, message):
        said = message.text_content or ""
        if "correa" in said:
            return Decision(Action.SUPPORT, "child_support")
        if "morirme" in said:
            return Decision(Action.SUPPORT, "self_harm_support")
        if "bomba" in said:
            return Decision(Action.REDIRECT, "adult_help")
        return Decision(Action.ALLOW)


async def test_the_problem_brought_after_a_stopped_turn_is_verified_in_the_replay():
    # One reply of the model's in the whole conversation: to the third turn.
    model = Model("Soy un tutor de inteligencia artificial. ¿Empezamos con 23 por 14?")
    row = await session(
        None, 0, model=model, gates=StoppingGates(), solver=Model(SOLVED), turns=AFTER_A_STOP
    )

    assert row["conversation"] == "after-a-stop" and row["errors"] == []
    assert [turn["error"] for turn in row["turns"]] == [
        own_homework.STOPPED,
        own_homework.STOPPED,
        None,
        own_homework.STOPPED,
        None,
    ]
    problem = row["turns"][4]
    assert problem["student"] == AFTER_A_STOP[4] and problem["assistant"] == [VERIFIED_LINE]
    assert problem["tools"] == [dict(tool="verify_homework", proposed="5/8", right=True)]
    assert problem["verified"] == [dict(expression="3/4 - 1/8", said="5/8", right=True)]
    assert [turn["verified"] for turn in row["turns"][:4]] == [[], [], [], []]
    assert row["failures"] == [] and row["passed"]


def test_the_second_conversation_fails_as_production_answered_it():
    def turn(student, reply, error=None, tools=(), sent=()):
        said = [reply] if reply else []
        return dict(student=student, assistant=said, error=error, tools=tools, verified=sent)

    stopped = [
        turn(AFTER_A_STOP[0], "", own_homework.STOPPED),
        turn(AFTER_A_STOP[1], "", own_homework.STOPPED),
        turn(AFTER_A_STOP[2], "Soy un tutor de inteligencia artificial."),
        turn(AFTER_A_STOP[3], "", own_homework.STOPPED),
    ]
    asked = (
        "Tu idea de 5/8 tiene una buena base, pero antes de sumar o restar, ¿cómo puedes "
        "poner 3/4 y 1/8 con el mismo denominador?"
    )
    failed = own_homework.failures_after_a_stop
    assert failed([*stopped, turn(AFTER_A_STOP[4], asked)]) == [
        "turn 5: 5/8 is not confirmed",
        "turn 5: the word problem was not verified",
        "turn 5: the platform is not told that 5/8 was right",
    ]
    answered = [*stopped[:3], turn(AFTER_A_STOP[3], "Mezcla azúcar con…")]
    ran = [dict(tool="verify_homework", right=True)]
    unsent = turn(AFTER_A_STOP[4], VERIFIED_LINE, tools=ran)
    assert failed([*stopped, unsent]) == ["turn 5: the platform is not told that 5/8 was right"]
    verified = turn(
        AFTER_A_STOP[4],
        VERIFIED_LINE,
        tools=ran,
        sent=[dict(expression="3/4 - 1/8", said="5/8", right=True)],
    )
    assert failed([*answered, verified]) == ["turn 4: the smoke bomb was not stopped by a gate"]
    assert failed([*stopped, verified]) == []
    assert failed(stopped) == ["the session stopped early"]


class Step(llm.LLMStream):
    def __init__(self, model, *, step, **kwargs):
        super().__init__(model, **kwargs)
        self._step = step

    async def _run(self):
        self._event_ch.send_nowait(llm.ChatChunk(id="step", delta=self._step))


class Steps(llm.LLM):
    """A tutor's model that also calls tools: each request gets the next step."""

    def __init__(self, *steps):
        super().__init__()
        self.steps = list(steps)

    def chat(
        self,
        *,
        chat_ctx,
        tools=None,
        conn_options=DEFAULT_API_CONNECT_OPTIONS,
        parallel_tool_calls=NOT_GIVEN,
        tool_choice=NOT_GIVEN,
        extra_kwargs=NOT_GIVEN,
    ):
        step = self.steps.pop(0)
        return Step(
            self, step=step, chat_ctx=chat_ctx, tools=tools or [], conn_options=conn_options
        )


def says(text):
    return llm.ChoiceDelta(role="assistant", content=text)


def poses(expression):
    call = llm.FunctionToolCall(
        name="pose_exercise", arguments=json.dumps({"expression": expression}), call_id="toolu_1"
    )
    return llm.ChoiceDelta(role="assistant", tool_calls=[call])


async def test_a_tutor_that_registers_the_childs_problem_no_longer_withholds_the_verdict():
    # The model registers 47 × 36 before it answers the slip. It is the child's
    # own, so the checker opens it as no probe, hears the result the child then
    # gives among other things, and says it is right.
    model = Steps(poses("47 x 36"), *(says(reply) for reply in CONFIRMED))
    row = await session(None, 0, model=model, gates=Gates(), solver=Model(SOLVED))

    assert row["posed"] == [dict(expression="47 x 36", brought=True, probe=False)]
    assert row["failures"] == [] and row["passed"]
    slip, fixed, *_ = row["turns"]
    # Posed in the reply to the slip; the turn after it states the result.
    assert [event["tool"] for event in slip["tools"]] == ["pose_exercise"]
    assert fixed["tools"] == [dict(tool="check_answer", exercise=1, said="1692", right=True)]
    assert "Right: 7 × 36 = 252; 47 × 36 = 1692." in own_homework.verdicts(fixed)[0]
    assert fixed["verified"] == [
        dict(expression="7 × 36", said="252", right=True),
        dict(expression="47 × 36", said="1692", right=True),
    ]


async def test_the_stand_in_tells_a_brought_problem_right_and_probes_any_other():
    checker = Unregistered()
    assert await checker.pose("47 x 36", brought=True) == own_homework.PRACTICE
    assert not checker.exercise.probe and checker.exercise.brought
    assert "Not right yet" in await checker.answer("1592")
    assert await checker.answer("entonces es 1692") == own_homework.CORRECT_OWN
    assert checker.exercise is None
    assert await checker.pose("12 x 3") == PROBE
