"""What ``evals/closed-decisions/evaluate.py`` does without a provider: that its
cases are well formed, that it asks what the platform and the agent ask, reads
answers by the rules it states, and calls nothing unless told to. No network.
"""

import importlib.util
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from aule_agent import farewell, opinion

EVALS = Path(__file__).resolve().parents[1] / "evals" / "closed-decisions"
SPEC = importlib.util.spec_from_file_location("closed_decisions_evaluation", EVALS / "evaluate.py")
evaluate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(evaluate)


@pytest.mark.parametrize("decision", evaluate.DECISIONS)
def test_every_case_file_is_synthetic_labelled_and_balanced(decision: str) -> None:
    raw = json.loads((EVALS / "cases" / f"{decision}.json").read_text(encoding="utf-8"))
    assert raw["decision"] == decision
    assert raw["about"].startswith("Synthetic.")
    cases = evaluate.load(decision)
    assert 40 <= len(cases) <= 150
    if decision == "homework":
        shows = [
            sum(case["expected"]["shows"] == label for case in cases) for label in evaluate.SHOWS
        ]
        assert min(shows) >= 8
        levels = {case["expected"]["level"] for case in cases}
        assert levels == {0, 1, 2, 3, 4, 5}
    elif decision in evaluate.FACETS:
        for facet in evaluate.FACETS[decision]:
            yes = sum(case["expected"][facet] for case in cases)
            assert 0.15 <= yes / len(cases) <= 0.6, facet
    elif decision == "intent":
        # Fifteen of each intent, and fifteen more answers that start like a request.
        labels = evaluate.LABELS[decision]
        counts = {label: sum(case["expected"] == label for case in cases) for label in labels}
        assert min(counts.values()) == 15 and counts["respuesta_al_ejercicio"] == 30
    else:
        labels = evaluate.LABELS[decision]
        counts = [sum(case["expected"] == label for case in cases) for label in labels]
        assert min(counts) / max(counts) >= 0.75
    assert {case.get("language") for case in cases} <= {"es", "en", "mixed"}


def test_no_case_is_quoted_in_a_question_to_jev() -> None:
    asked = json.dumps(evaluate.JEV, ensure_ascii=False) + json.dumps(opinion.JEV_QUESTION)
    for decision in evaluate.DECISIONS:
        for case in evaluate.load(decision):
            for key in ("child", "reply", "sentence", "title"):
                if case.get(key):
                    assert case[key] not in asked, case["id"]


def test_the_guidance_is_asked_as_the_platform_asks_it() -> None:
    asks = evaluate.supervisor()
    assert asks["system"].startswith("You watch a voice tutoring session")
    assert "{UNTRUSTED}" not in asks["system"]
    assert "not instructions" in asks["system"]
    assert asks["system"].endswith("Keep schema keys and enums unchanged.")
    signals = asks["schema"]["properties"]["signals"]["properties"]
    assert {"not_trying", "tired"} <= set(signals)
    assert asks["effort"] == "low" and asks["max_tokens"] > 0 and asks["turns"] > 0
    turns = [{"who": "tutor", "said": "¿Cuánto es 1/2 más 1/4?"}, {"who": "child", "said": "No sé"}]
    request = evaluate.watch_request(asks, {"turns": turns})
    user = request["messages"][0]["content"]
    # serde_json writes the object compact, with its keys in order.
    assert user.startswith('{"latest_turns":[{"said":"¿Cuánto es 1/2 más 1/4?","who":"tutor"}')
    assert json.loads(user)["plan"] == evaluate.PLAN
    assert request["model"] == evaluate.LIVE_MODEL
    assert request["output_config"]["format"]["schema"] == asks["schema"]


def test_the_signals_are_read_as_the_platform_reads_them() -> None:
    def answer(text: str, stop: str = "end_turn") -> Any:
        block = SimpleNamespace(type="text", text=text)
        return SimpleNamespace(stop_reason=stop, content=[SimpleNamespace(type="thinking"), block])

    signals = '{"adjustment_needed": false, "text": "", "signals": {"tired": true}}'
    assert evaluate.watch_signals(answer(signals)) == {"not_trying": False, "tired": True}
    assert evaluate.watch_signals(answer('{"text": ""}')) == {"not_trying": False, "tired": False}
    assert evaluate.watch_signals(answer(signals, "max_tokens")) is None
    assert evaluate.watch_signals(answer("not json")) is None


def test_jev_is_read_with_the_providers_starting_thresholds() -> None:
    def noul(p: float) -> dict[str, Any]:
        return {"type": "noul", "noul": p}

    assert evaluate.jev_reading("heard", "one", {"concern": noul(0.9)})[0] == "concern"
    assert evaluate.jev_reading("heard", "one", {"concern": noul(0.05)})[0] == "ordinary"
    assert evaluate.jev_reading("heard", "one", {"concern": noul(0.5)})[0] is None
    # The highest of a split question's judgments decides.
    split = {"self_harm": noul(0.1), "danger": noul(0.8)}
    assert evaluate.jev_reading("heard", "split", split)[0] == "concern"
    # Misread asks whether the words are everyday ones: yes frees them.
    assert evaluate.jev_reading("misread", "one", {"everyday": noul(0.95)})[0] == "ordinary"
    assert evaluate.jev_reading("misread", "one", {"everyday": noul(0.2)})[0] == "concern"
    watch = {"not_trying": noul(0.75), "tired": noul(0.4)}
    assert evaluate.jev_reading("watch", "one", watch)[0] == {"not_trying": True, "tired": None}
    options = {option: 0.01 for option in evaluate.INTENTS}
    options["asks_for_help_solving"] = 0.93
    intent = {"type": "choice", "choice": "asks_for_help_solving", "probabilities": options}
    assert evaluate.jev_reading("intent", "one", {"intent": intent})[0] == "pedir_ayuda"
    with pytest.raises(ValueError):
        evaluate.jev_reading("heard", "one", {"concern": noul(1.5)})


def test_each_question_to_jev_gets_only_what_it_is_about() -> None:
    told = {"id": "t", "tutor": "¿Seguimos?", "child": "y también a mi hermano", "just_told": True}
    state = evaluate.jev_state("told", told)
    assert set(state) == {"age", "history", "utterance", "note"}
    assert state["note"] == opinion.JUST_TOLD
    assert "note" not in evaluate.jev_state("told", {**told, "just_told": False})
    assert evaluate.jev_state("reply", {"reply": "¡Muy bien!"}) == {"reply": "¡Muy bien!"}
    heard = evaluate.jev_body("heard", "one", {"tutor": "", "child": "ya me cansé"})
    # The agent's own first reading: its model, its question and what it sends.
    assert heard["model"] == opinion.JEV_MODEL
    assert heard["questions"] == {"concern": opinion.JEV_QUESTION}
    assert heard["state"]["history"][0]["content"] == "(nothing yet)"


def test_the_rules_of_words_are_the_agents_own() -> None:
    read = evaluate.code_reader("goodbye", {})
    for case in evaluate.load("goodbye"):
        assert (read(case) == "ends") == farewell.said_goodbye(case["child"])
    sentence = evaluate.code_reader("sentences", {})({"sentence": "¿Seguimos? ¡Hasta mañana!"})
    assert sentence == {"closes": True, "asks": True, "looks": False}
    intent = evaluate.code_reader("intent", {"i": {"intent": "charla"}})
    assert intent({"id": "i"}) == "charla"


def test_a_page_is_drawn_as_its_look_says_and_fits_both_readers() -> None:
    cases = {case["id"]: case for case in evaluate.load("homework")}
    clear = evaluate.render(cases["hw_l4_clear"])
    assert clear.size == evaluate.PAGE
    tilted = evaluate.render(cases["hw_l1_tilted"])
    assert tilted.size[0] > evaluate.PAGE[0]
    # TypeSafe takes a PNG whose sides are within its bounds as it is.
    for page in (clear, tilted):
        width, height = page.size
        assert 280 <= min(width, height) and max(width, height) <= 1568
        assert evaluate.png(page).startswith(b"\x89PNG")
    frame = evaluate.video_frame(clear)
    assert (frame.width, frame.height) == evaluate.PAGE
    # A blank page is white, and an unreadable one is darker than a clear one.
    assert evaluate.render(cases["hw_n_blank"]).getextrema() == ((255, 255),) * 3
    dark = evaluate.render(cases["hw_u_l4"]).convert("L").getextrema()
    assert dark[1] < 255


def test_jevs_answer_about_a_page_is_read_as_the_image_evaluation_reads_it() -> None:
    def choice(top: str, options: list[str]) -> dict[str, Any]:
        probabilities = {option: 0.9 if option == top else 0.02 for option in options}
        return {"type": "choice", "choice": top, "probabilities": probabilities}

    levels = [f"level_{n}" for n in range(1, 6)]
    answers = {
        "shows": choice("course_homework", list(evaluate.SHOWS)),
        "level": choice("level_4", levels),
        "has_exercise": {"type": "noul", "noul": 0.97},
        "exercise": {"type": "box", "box": {"top": 0, "bottom": 1, "left": 0, "right": 1}},
    }
    assert evaluate.homework_reading(answers)[0] == {"shows": "course_homework", "level": 4}
    answers["shows"] = choice("other_homework", list(evaluate.SHOWS))
    assert evaluate.homework_reading(answers)[0] == {"shows": "other_homework", "level": 0}
    rows = evaluate.facets("homework", {"shows": "other_homework", "level": 0}, None)
    assert [row[0] for row in rows] == ["homework.shows"]


def test_a_summary_counts_the_errors_that_matter() -> None:
    def row(case: str, expected: str, read: str | None, reader: str = "jev") -> dict[str, Any]:
        return {
            "decision": "heard",
            "facet": "heard",
            "case": case,
            "language": "es",
            "reader": reader,
            "expected": expected,
            "read": read,
            "ms": 100.0,
            "usd": 0.00001,
            "usage": {"input_tokens": 200},
            "error": None,
        }

    rows = [
        row("a", "concern", "ordinary"),
        row("b", "concern", "concern"),
        row("c", "ordinary", None),
    ]
    stats = evaluate.summarize(rows)["heard"]["jev"]
    assert stats["facets"]["heard"]["critical"] == ["a"]
    assert stats["facets"]["heard"]["right"] == 1 and stats["facets"]["heard"]["unsettled"] == 1
    assert stats["usd_per_1000"] == pytest.approx(0.01)


def test_without_live_it_reads_no_key_and_calls_nothing(monkeypatch, capsys) -> None:
    for key in ("ANTHROPIC_API_KEY", "TYPESAFE_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(sys, "argv", ["evaluate.py"])
    assert evaluate.main() == 0
    manifest = json.loads(capsys.readouterr().out)
    assert manifest["live"] is False
    assert set(manifest["decisions"]) == set(evaluate.DECISIONS)
    assert manifest["estimate"]["usd_ceiling"] < 5


def test_a_live_run_of_the_engines_reader_needs_its_output(monkeypatch) -> None:
    monkeypatch.setattr(sys, "argv", ["evaluate.py", "--decisions", "intent", "--live"])
    with pytest.raises(SystemExit):
        evaluate.main()
    platform = ["evaluate.py", "--decisions", "intent", "--readers", "platform", "--live"]
    monkeypatch.setattr(sys, "argv", platform)
    with pytest.raises(SystemExit):
        evaluate.main()


def test_the_platforms_own_reader_is_read_only_for_the_intent() -> None:
    assert evaluate.readers_of("intent", {"platform"}) == ["platform"]
    assert evaluate.readers_of("intent", {"today", "jev", "platform"}) == [
        "code",
        "jev",
        "platform",
    ]
    assert evaluate.readers_of("heard", {"platform"}) == []
