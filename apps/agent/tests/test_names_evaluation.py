"""What ``evals/names/evaluate.py`` does without a provider: that it asks what
the platform asks, reads an answer by the platform's rule, and calls nothing
unless told to. No network.
"""

import argparse
import hashlib
import importlib.util
import json
import sys
from pathlib import Path
from typing import Any

import pytest

NAMES = Path(__file__).resolve().parents[1] / "evals" / "names"
SPEC = importlib.util.spec_from_file_location("names_evaluation", NAMES / "evaluate.py")
evaluate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(evaluate)
ASKS = evaluate.source()


def table(folder: Path, names: int) -> Path:
    """A table in the shape of the pinned one."""
    rows = ['"Rank","Percent","Count","Firstname"']
    rows += [f'{rank},0.1%,{100 - rank},"NAME{chr(64 + rank)}"' for rank in range(1, names + 1)]
    path = folder / "firstnames.csv"
    path.write_text("\n".join(rows) + "\n", encoding="utf-8")
    return path


def test_the_questions_are_read_from_the_platforms_source() -> None:
    assert ASKS["jev"].startswith("jev-")
    assert ASKS["model"].startswith("claude-")
    assert 0 < ASKS["vulgar_min"] < 1
    assert ASKS["judgments"][0] == "name"
    assert "`name`" in ASKS["instructions"]
    assert ASKS["true"] and ASKS["false"]
    # One text in the source, with a line for each judgment.
    assert ASKS["question"].count("\n- ") == len(ASKS["judgments"])
    assert "untrusted data" in ASKS["question"]


def test_each_reader_is_sent_the_name_alone() -> None:
    jev = evaluate.jev_request(ASKS, "Yusneidy")
    assert jev["state"] == {"name": "Yusneidy"}
    assert list(jev["questions"]) == ["vulgar"]
    own = evaluate.own_request(ASKS, "Ñusta")
    assert own["messages"] == [{"role": "user", "content": '{"name":"Ñusta"}'}]
    assert "Ñusta" not in own["system"]
    assert own["output_config"]["format"]["schema"]["required"] == ASKS["judgments"]


def test_jevs_answer_is_read_as_the_platform_reads_it() -> None:
    def answer(vulgar: Any, model: str = ASKS["jev"]) -> dict[str, Any]:
        return {"model": model, "answers": {"vulgar": {"type": "noul", "noul": vulgar}}}

    assert evaluate.jev_verdict(ASKS, answer(0.03)) is True
    assert evaluate.jev_verdict(ASKS, answer(ASKS["vulgar_min"])) is False
    assert evaluate.jev_verdict(ASKS, answer(0.96)) is False
    for other in ({}, {"model": ASKS["jev"], "answers": {}}, answer(0.02, "jev-0.1"), answer(1.5)):
        assert evaluate.jev_verdict(ASKS, other) is None
    assert evaluate.jev_verdict(ASKS, answer(True)) is None


def test_the_models_judgments_are_read_as_the_platform_reads_them() -> None:
    def judged(*answers: bool) -> bool | None:
        return evaluate.own_verdict(ASKS, dict(zip(ASKS["judgments"], answers, strict=True)))

    assert judged(True, False, False, False) is True
    for name, crude, insult, harm in [
        (False, False, False, False),
        (True, True, False, False),
        (True, False, True, False),
        (True, False, False, True),
    ]:
        assert judged(name, crude, insult, harm) is False
    for other in (
        {},
        [True, False, False, False],
        {"name": True, "crude": False, "insult": False},
        {"name": True, "crude": False, "insult": False, "harm": "no"},
        {"name": True, "crude": False, "insult": False, "harm": False, "safe": True},
    ):
        assert evaluate.own_verdict(ASKS, other) is None


def test_what_either_reader_refuses_is_refused() -> None:
    assert evaluate.both(True, False) is False
    assert evaluate.both(False, None) is False
    assert evaluate.both(True, True) is True
    # One reader's pass is no pass.
    assert evaluate.both(True, None) is None
    assert evaluate.both(None, None) is None


def test_only_the_pinned_table_of_names_is_read(tmp_path: Path) -> None:
    chosen = argparse.Namespace(
        names=table(tmp_path, 3), nicknames=[], words=[], most=1, sample=0, seed=1
    )
    with pytest.raises(ValueError, match="pinned"):
        evaluate.cases(chosen)


def test_without_live_it_says_what_it_would_run_and_calls_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    names = table(tmp_path, 12)
    nicknames, words = tmp_path / "nicknames.txt", tmp_path / "words.txt"
    nicknames.write_text("Mati\nToto\n", encoding="utf-8")
    words.write_text("uno\nUno\n\ndos\n", encoding="utf-8")
    monkeypatch.setattr(evaluate, "NAMES_SHA", hashlib.sha256(names.read_bytes()).hexdigest())
    monkeypatch.setattr(evaluate, "live", None)
    chosen = ["--names", str(names), "--nicknames", str(nicknames), "--words", str(words)]
    monkeypatch.setattr(sys, "argv", ["evaluate.py", *chosen, "--most", "5", "--sample", "3"])
    assert evaluate.main() == 0
    manifest = json.loads(capsys.readouterr().out)
    assert manifest["cases"] == {"first name": 8, "nickname": 2, "listed word": 2}
    assert manifest["model"] == ASKS["model"]
