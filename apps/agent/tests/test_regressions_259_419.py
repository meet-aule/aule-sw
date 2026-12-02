"""Regression tests for fix pull requests #259 to #419 that no test of their own covers."""

from test_opinion import FakeClient
from test_tutor import ScriptedChecker, ScriptedGates, tool

from aule_agent.opinion import SecondOpinion
from aule_agent.tutor import Tutor


# Regression: #379, the tutor is told when to pose and check an exercise and what each returns.
def test_the_checking_tools_say_when_to_call_them_and_what_they_return() -> None:
    tutor = Tutor(language="es", gates=ScriptedGates(), checker=ScriptedChecker())
    pose = tool(tutor, "pose_exercise").info.raw_schema
    check = tool(tutor, "check_answer").info.raw_schema

    for schema in (pose, check):
        properties = schema["parameters"]["properties"]
        # Every argument is described, skill_id and form too.
        assert all(field.get("description", "").strip() for field in properties.values()), schema
        assert "Returns" in schema["description"], schema
        assert "Never returns" in schema["description"], schema
    assert set(pose["parameters"]["properties"]) == {"expression", "skill_id", "form"}
    assert "before you ask it" in pose["description"]
    assert "pose_exercise" in check["description"]


# Regression: #384, a reply of the tutor waits 3.0 s for its second reading, not 2.0 s.
async def test_a_reply_is_given_three_seconds_for_its_reading() -> None:
    client = FakeClient("SAFE")

    assert await SecondOpinion(client=client).safe("Tienes razón, son tres negritos de cuatro.")

    assert client.calls[0]["timeout"] >= 3.0


# Regression: #389, the reply reader is told that naming a shaded part's colour is ordinary.
async def test_the_reply_reader_is_told_that_naming_a_parts_colour_is_ordinary() -> None:
    client = FakeClient("SAFE")

    await SecondOpinion(client=client).safe("Cuenta los cuadraditos pintados de azul.")

    question = client.calls[0]["system"]
    assert "naming the colour or shading of a part of a drawing" in question
    assert '"el negrito"' in question


# Regression: #403, the tutor ends on at most one question and waits.
def test_the_tutors_instructions_ask_one_question_and_then_wait() -> None:
    for language in ("es", "en"):
        tutor = Tutor(language=language, gates=ScriptedGates(), checker=ScriptedChecker())
        assert "End on at most one question, then wait." in tutor.instructions
        assert "Not every turn needs a question." not in tutor.instructions
