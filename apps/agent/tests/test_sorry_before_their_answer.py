"""«Ah perdón, 3 filas. 8, 16, 24. son 24 fichas, es 3 x 8» is the answer 24.

Corrected, a student says sorry and answers again. Said before any number, it takes back
what they told the turn before, and what follows is their answer. After a number it takes
back that one. Every number and name here is invented.
"""

import pytest
from test_an_answer_with_its_working import ROWS, sent_by
from test_checks import spoken, the_tutor_said
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, tool

from aule_agent import claims
from aule_agent.tutor import Tutor

CORRECTED = {
    "es": "Revisa la pantalla: son 3 filas, no 4. ¿Cuántas filas hay, y cuánto da 3 por 8?",
    "en": "Look at the screen: there are 3 rows, not 4. How many rows are there, and what is 3 "
    "times 8?",
}
WHOLE = {
    "es": "3 filas. 8, 16, 24. son 24 fichas, es 3 x 8",
    "en": "3 rows. 8, 16, 24. there are 24 counters, it's 3 x 8",
}
SORRY = [
    ("es", "ah perdón, "),
    ("es", "Perdón. "),
    ("es", "perdón "),
    ("es", "ay, me equivoqué, "),
    ("es", "ay perdón, me equivoqué. "),
    ("es", "ah no, perdón, "),
    ("es", "ups, "),
    ("es", "¡Ay, perdón! No, "),
    ("en", "oops, sorry, "),
    ("en", "Oh sorry, I was wrong. "),
    ("en", "my mistake, "),
]
OTHERS = [
    # Wrong again, it is their answer too.
    ("es", "perdón, 8, 16, 24, 32. son 32. es 3 x 8", "32"),
    ("es", "ay, me equivoqué, 8 y 8 y 8, son 25, es 3 x 8", "25"),
    ("en", "sorry, 8, 16, 24, 32. there are 32. it's 3 x 8", "32"),
    # In the way they were read before.
    ("es", "ah perdón, 24", "ah perdón, 24"),
    ("es", "ah perdón, 3 filas. 8, 16, 24. son 24 fichas", "24"),
]
IN_DOUBT = [
    # After a number, it takes back that one.
    ("es", "8, 16, 24. son 24, perdón, 27, es 3 x 8"),
    ("es", "8, 16, 24. son 24 fichas, es 3 x 8. ay, me equivoqué"),
    ("es", "perdón, 8, 16, 24. son 24, no, 25. es 3 x 8"),
    ("en", "8, 16, 24. there are 24, sorry, 27, it's 3 x 8"),
    # What they say after it is no answer.
    ("es", "perdón, 8, 16, 24. no son 24, es 3 x 8"),
    ("es", "perdón, no son 24 y es 3 x 8. 8, 16"),
    ("es", "perdón, 8, 16, 24. ¿son 24? es 3 x 8"),
    ("es", "perdón, 8 y 8 y 8, casi 24, es 3 x 8"),
    ("es", "perdón, 8 y 8 y 8, son 24 o 25, es 3 x 8"),
    # It is of the number that it names.
    ("es", "me equivoqué en el 24, 8 y 8 y 8, es 3 x 8"),
    ("es", "me equivoqué por 8, 8 y 8 y 8, son 24, es 3 x 8"),
    ("en", "I was wrong about the 24, 8 and 8 and 8, it's 3 x 8"),
]


async def corrected(language):
    checker = ScriptedChecker(posed="Ask it.", judged="What the platform says.")
    tutor = Tutor(language=language, gates=ScriptedGates(*[ALLOW] * 4), checker=checker)
    await tool(tutor, "pose_exercise")({"expression": "3 × 8"})
    await the_tutor_said(tutor, ROWS[language])
    await spoken(tutor, Session(), "32")
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=["32"])
    await tutor.update_chat_ctx(context)
    await the_tutor_said(tutor, CORRECTED[language])
    assert sent_by(checker) == ["32"]
    return tutor, checker


@pytest.mark.parametrize("language", ["es", "en"])
async def test_corrected_their_whole_answer_goes_to_the_platform(language):
    tutor, checker = await corrected(language)

    await spoken(tutor, Session(), WHOLE[language])

    assert sent_by(checker)[1:] == ["24"]


@pytest.mark.parametrize(("language", "sorry"), SORRY)
async def test_so_it_does_with_a_sorry_before_it(language, sorry):
    tutor, checker = await corrected(language)

    await spoken(tutor, Session(), sorry + WHOLE[language])

    assert sent_by(checker)[1:] == ["24"]
    # The try is counted once, though the model asks for it too.
    told = await tool(tutor, "check_answer")({"said": sorry + WHOLE[language]})
    assert told == "What the platform says." and sent_by(checker)[1:] == ["24"]


@pytest.mark.parametrize(("language", "words", "result"), OTHERS)
async def test_what_follows_is_their_answer_right_or_wrong(language, words, result):
    tutor, checker = await corrected(language)

    await spoken(tutor, Session(), words)

    assert sent_by(checker)[1:] == [result]


@pytest.mark.parametrize(("language", "words"), IN_DOUBT)
async def test_in_doubt_nothing_is_sent(language, words):
    tutor, checker = await corrected(language)

    await spoken(tutor, Session(), words)

    assert sent_by(checker)[1:] == []


def test_a_sorry_changes_nothing_else_of_what_is_read():
    told = f"{ROWS['es']} {CORRECTED['es']}"
    for words in ("mi hermano tiene 24, es 3 x 8", "24 y algo, es 3 x 8", "24 fichas. es 4 x 6"):
        assert claims.result_beside_its_working(words, "3 × 8", told, "es") is None
        assert claims.result_beside_its_working(f"perdón, {words}", "3 × 8", told, "es") is None
