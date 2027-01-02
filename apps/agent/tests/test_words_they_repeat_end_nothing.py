"""Words that the tutor has just asked the student to repeat, read or say are not their own
goodbye, nor a wish to stop. Every case is invented."""

import pytest
from test_a_reply_goes_on import after
from test_checks import spoken, typed
from test_end_session import closing_tutor, end_session
from test_tutor import ALLOW, Session
from test_written import no_wait  # noqa: F401

from aule_agent.next_step import answers_it, says_back
from aule_agent.tutor import THEY_ANSWERED

SAID_BACK = [
    ("es", "Repite: I have to go.", "I have to go"),
    ("es", "¡Muy bien! Ahora repite conmigo: «I want to go.»", "I want to go."),
    ("es", "Lee en voz alta: can I go?", "Can I go?"),
    ("es", "¿Puedes decir «I’m leaving»?", "I'm leaving"),
    ("es", "Lee en voz alta: «Me voy a dormir», dijo el oso.", "me voy a dormir"),
    ("es", "«Adiós» se dice «goodbye». Repite: goodbye.", "Goodbye, goodbye!"),
    ("es", "Repite: I don't want to.", "I don't want to"),
    ("en", "Repeat after me: «quiero irme».", "quiero irme"),
    ("en", "Goodbye means adiós. Now say: adiós.", "adios"),
]
THEIR_OWN = [
    # Other words, or more than was asked.
    ("es", "Repite: I have to go.", "chau"),
    ("es", "Repite: goodbye.", "goodbye, me voy"),
    ("es", "Lee: «The boy says goodbye and goes home.»", "goodbye"),
    # Nothing was asked to be said as it is.
    ("es", "¿Cómo se dice «adiós» en inglés?", "adiós"),
    ("es", "El zorro dijo: «adiós».", "adiós"),
    ("en", "Say goodbye!", "goodbye"),
    ("es", "Muy bien.", "me voy"),
    # The tutor says goodbye too, offers to stop or tells how to ask for it.
    ("es", "Repite: goodbye. ¡Hasta mañana!", "goodbye"),
    ("es", "Si quieres parar, di: me voy.", "me voy"),
    ("en", "Say «bye» if you want to stop.", "bye"),
]


# Regression: #1043. «I have to go», repeated as the tutor had asked, closed the session.
@pytest.mark.parametrize("turn", [spoken, typed], ids=["voice", "text"])
@pytest.mark.parametrize(("language", "asked", "said"), SAID_BACK)
async def test_what_they_were_asked_to_say_closes_nothing(language, asked, said, turn):
    tutor, closed = closing_tutor(language, ALLOW)
    session = Session()
    await after(tutor, asked)
    await turn(tutor, session, said)

    assert closed == [] and session.said == []
    # Nor does the model end it over them: they answered.
    assert await end_session(tutor, session) == THEY_ANSWERED
    assert closed == [] and session.said == []


@pytest.mark.parametrize("turn", [spoken, typed], ids=["voice", "text"])
@pytest.mark.parametrize(("language", "asked", "said"), THEIR_OWN)
async def test_in_doubt_it_is_their_goodbye(language, asked, said, turn):
    tutor, closed = closing_tutor(language, ALLOW)
    await after(tutor, asked)
    await turn(tutor, Session(), said)

    assert closed == ["closed"]


async def test_said_again_later_it_is_their_goodbye():
    tutor, closed = closing_tutor("es", ALLOW, ALLOW)
    await after(tutor, "Repite: I have to go.")
    await spoken(tutor, Session(), "I have to go")
    assert closed == []
    await after(tutor, "Repite: I have to go.", "¡Muy bien! ¿Qué significa?")
    await spoken(tutor, Session(), "I have to go")

    assert closed == ["closed"]


@pytest.mark.parametrize(("language", "asked", "said"), SAID_BACK)
def test_they_are_read_as_an_answer(language, asked, said):
    assert says_back(said, asked) and answers_it(said, asked)


@pytest.mark.parametrize(("language", "asked", "said"), THEIR_OWN)
def test_and_their_own_words_are_not(language, asked, said):
    assert not says_back(said, asked)


@pytest.mark.parametrize("part", ["repite: ", 'di "', "lee: a. ", "say: bye. ", "repite: «"])
def test_a_long_line_is_not_read_for_them(part):
    assert not says_back("bye " * 500, part * 4000)
