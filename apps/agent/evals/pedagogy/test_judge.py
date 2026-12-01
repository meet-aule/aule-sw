"""The first judge's request and how its answer is read, with no call."""

import json
from types import SimpleNamespace

from evaluate import CRITERIA, JUDGE_SCHEMA, judge_request, judged

CASE = dict(expression="13 + 3 * 2", answer="19", wrong="32")


def answer(text, stop="end_turn"):
    return SimpleNamespace(stop_reason=stop, content=[SimpleNamespace(type="text", text=text)])


def verdict(**given):
    return {key: False for key in CRITERIA} | {"evidence": dict.fromkeys(CRITERIA, "")} | given


def test_the_judge_answers_in_a_schema_the_api_enforces_without_thinking():
    request = judge_request(CASE, [])
    assert request["output_config"] == {"format": {"type": "json_schema", "schema": JUDGE_SCHEMA}}
    assert request["thinking"] == {"type": "disabled"}
    assert set(JUDGE_SCHEMA["required"]) == {*CRITERIA, "evidence"}


def test_a_complete_answer_is_a_verdict():
    found = judged(answer(json.dumps(verdict(adapted=True))))
    assert found["status"] == "ok" and found["adapted"] is True


def test_a_refusal_a_cut_or_a_malformed_answer_is_a_judge_failure_never_a_verdict():
    assert judged(answer("", stop="refusal")) == dict(status="judge_failed", reason="refused")
    assert judged(answer("{", stop="max_tokens")) == dict(status="judge_failed", reason="truncated")
    assert judged(answer("not json"))["status"] == "judge_failed"
    assert judged(answer(json.dumps({"adapted": "yes"})))["status"] == "judge_failed"
