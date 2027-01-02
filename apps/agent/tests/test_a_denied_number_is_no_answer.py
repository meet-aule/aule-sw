"""«No es 20» to «¿cuánto es 4 por 5?» is no answer, and least of all the right one.

Code read the 20 alone, found that it is what 4 × 5 comes to and had the tutor mark it as a
hit. With the exercise open, «20 no es» went to the platform as the answer. A number that the
student denies is no result, right or wrong; with another one after it, that one is.
"""

import pytest
from test_checks import calls_in, spoken, the_tutor_said
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent.platform import OpenExercise
from aule_agent.tutor import Tutor

ASKS = {"es": "¿Cuánto es 4 por 5?", "en": "What is 4 times 5?"}
DENIED = [
    ("es", "no es 20"),
    ("es", "no son 20"),
    ("es", "20 no es"),
    ("es", "20 no puede ser"),
    ("es", "20 está mal"),
    ("es", "no creo que sea 20"),
    ("es", "no creo que 4 por 5 sea 20"),
    ("es", "creo que no es 20"),
    ("es", "no, no es 20"),
    ("es", "no me da 20"),
    ("es", "no puede ser 20"),
    ("es", "tampoco es 20"),
    ("es", "4 por 5 no es 20"),
    ("es", "no es 20 ni 25"),
    ("es", "no es 20, ¿verdad?"),
    ("es", "no son 20, no sé"),
    ("es", "no es veinte"),
    # «Ah no, es 20» is heard the same, and «20 no es 25» compares the two.
    ("es", "24, ah no es 20"),
    ("es", "20 no es 25"),
    ("es", "20, no creo que sea 20"),
    ("es", "no es 4n + 2"),
    ("es", "no son 20 soles con 50"),
    ("es", "no son veinte soles con 50 céntimos"),
    ("en", "it's not 20"),
    ("en", "I don't think it's 20"),
    ("en", "I don't think 4 times 5 is 20"),
    ("en", "it isn't 20"),
    ("en", "it can't be 20"),
    ("en", "not 20"),
    ("en", "20 is not it"),
    ("en", "no, it's not 20"),
]
# The turn, the number that is their answer after all, and whether it is right.
ANOTHER = [
    ("es", "no es 20, es 25", "es 25", False),
    ("es", "no es 20 sino 25", "25", False),
    ("es", "no es 20 es 25", "es 25", False),
    ("es", "20 no, 25", "25", False),
    ("es", "no es veinte, es veinticinco", "es 25", False),
    ("es", "no es 25, es 20", "es 20", True),
    ("es", "no, no es 25, son 20", "no, son 20", True),
    ("es", "no es 15 ni 25, es 20", "es 20", True),
    ("es", "4 por 5 es 20, no es 25", "20", True),
    ("en", "it's not 20, it's 25", "it's 25", False),
    ("en", "it's not 25, it's 20", "it's 20", True),
    ("en", "I don't think it's 25, it's 20", "it's 20", True),
    ("en", "not 25, 20", "20", True),
    ("en", "20, not 25", "20", True),
]
# A «no» that denies nothing of the number, and what goes of it with the exercise open.
AS_BEFORE = [
    ("es", "no, son 20", "no, son 20"),
    ("es", "no, 20", "no, 20"),
    ("es", "no sé, 20", "no sé, 20"),
    ("es", "no sé, ¿20?", None),
    ("es", "¿no es 20?", None),
    ("es", "son 20, ¿no?", "son 20, ¿no?"),
    ("es", "no estoy seguro, 20", "no estoy seguro, 20"),
    ("es", "no es difícil, es 20", "no es difícil, es 20"),
    ("es", "20, no es difícil", "20, no es difícil"),
    ("en", "no, it's 20", "no, it's 20"),
    ("en", "I don't know, 20", "I don't know, 20"),
    ("en", "I'm not sure, 20", "I'm not sure, 20"),
    ("en", "isn't it 20?", None),
    ("en", "20, isn't it?", None),
]


async def told(language, words):
    """What code tells the model of a turn when nothing is open."""
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 4),
        checker=ScriptedChecker(posed=None, judged=None),
    )
    await the_tutor_said(tutor, ASKS[language])
    turn_ctx, _ = await spoken(tutor, Session(), words)
    return [item.output for item in calls_in(turn_ctx) if item.type == "function_call_output"]


async def sent(language, words):
    """What of a turn goes to the platform while 4 × 5 is open."""
    checker = ScriptedChecker(judged="Judged.", exercise=OpenExercise(7, "4 × 5"))
    tutor = Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 4), checker=checker)
    await the_tutor_said(tutor, ASKS[language])
    await spoken(tutor, Session(), words)
    return [said for kind, said, *_ in checker.calls if kind == "answer"]


@pytest.mark.parametrize(("language", "words"), DENIED)
async def test_a_number_they_deny_is_no_result_of_theirs(language, words):
    assert await told(language, words) == []
    assert await sent(language, words) == []

    # The same number given is their answer.
    assert "Right: 4 × 5 = 20." in (await told(language, "20"))[0]
    assert await sent(language, "20") == ["20"]


@pytest.mark.parametrize(("language", "words", "goes", "right"), ANOTHER)
async def test_the_number_after_the_denied_one_is_their_answer(language, words, goes, right):
    facts = await told(language, words)
    assert any("Right: 4 × 5 = 20." in fact for fact in facts) == right
    # What is told of a wrong one is of the one they give instead.
    assert right or all("25" in fact for fact in facts)
    assert await sent(language, words) == [goes]


@pytest.mark.parametrize(("language", "words", "goes"), AS_BEFORE)
async def test_a_no_to_something_else_denies_no_number(language, words, goes):
    assert "Right: 4 × 5 = 20." in (await told(language, words))[0]
    assert await sent(language, words) == ([] if goes is None else [goes])
