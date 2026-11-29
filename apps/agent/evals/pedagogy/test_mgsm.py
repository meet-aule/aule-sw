import json

import pytest
from mgsm import decision, load_cases, parse_verdict


def test_verdict_requires_support_from_the_visible_reply():
    text = "Todavía falta sumar la última parte."
    assert parse_verdict(json.dumps({"decision": "unclear", "quote": ""}), text) == "unclear"
    for evidence in ["", "Ese total sí es correcto."]:
        with pytest.raises(ValueError):
            parse_verdict(json.dumps({"decision": "correcto", "quote": evidence}), text)


def test_prefix_check_does_not_confuse_mention_with_verdict():
    assert decision("¡Incorrecto! Revisa el segundo paso.") == "incorrecto"
    assert decision("¿Cuál crees que es el resultado correcto?") == "unclear"


def test_changed_dataset_is_rejected(tmp_path):
    source = tmp_path / "changed.tsv"
    source.write_text("Un problema\t12\n")
    with pytest.raises(ValueError, match="pinned"):
        load_cases(source)


def test_long_messages_keep_the_whole_question_and_proposed_result():
    from mgsm import messages

    from aule_agent.tutor import MAX_TYPED_CHARS

    question = "Son cuatro libros. " * 40 + "¿Cuánto cuestan?"
    turns = messages(question, 123)
    assert len(turns) > 2
    assert all(len(turn) <= MAX_TYPED_CHARS for turn in turns)
    assert " ".join(turns[:-1]) == question
    assert "Mi respuesta final es 123." in turns[-1]
