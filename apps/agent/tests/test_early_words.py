"""A first meeting whose student speaks before the next question is heard.

LiveKit answers a turn only once the one before is over, and a script's turn is over
when its last line was said. The button cut the line being said and the next one, the
new question, was said all the same: the words went to it as its answer.
"""

import asyncio
from types import SimpleNamespace
from unittest.mock import Mock, PropertyMock, patch

import pytest
from test_reconnect import participant
from test_tutor import ScriptedEngine, ScriptedGates, scripted_turn

from aule_agent import tutor as tutor_module
from aule_agent.moderation import Action, Decision
from aule_agent.reconnect import ReconnectGrace
from aule_agent.script import Line, Reply, reply_from
from aule_agent.tutor import Tutor

ACK, QUESTION = Line("¡Qué bonito!"), Line("¿Tienes una mascota?")


@pytest.fixture(autouse=True)
def no_wait_after_the_goodbye(monkeypatch):
    monkeypatch.setattr(tutor_module, "GOODBYE_SECONDS", 0.0)


class Meeting(ScriptedEngine):
    """The platform's engine in a first meeting: what each turn told it about its words."""

    def __init__(self, *replies: Reply | None) -> None:
        super().__init__((), *replies)
        self.early: list[bool] = []

    async def said(self, text, *, unheard=False, early=False):
        self.early.append(early)
        return await super().said(text)


class OpenGates(ScriptedGates):
    """Lets every turn through."""

    async def heard(self, context, message):
        return Decision(Action.ALLOW)

    async def spoken(self, text):
        return Decision(Action.ALLOW)


class Session:
    """Says lines; the student presses the button while ``at`` is being said."""

    def __init__(self, at: str | None = None) -> None:
        self.at, self.press = at, lambda: None
        self.said: list[str] = []
        self.closed = False
        self.current_speech = None
        self.agent_state = "listening"

    async def say(self, text, **_):
        self.said.append(text)
        cut = text == self.at
        if cut:
            self.at = None
            self.press()
        return SimpleNamespace(interrupted=cut)

    async def interrupt(self):
        pass

    def shutdown(self):
        self.closed = True


def meeting(at: str | None, *replies: Reply | None) -> tuple[Tutor, Session, Meeting]:
    engine, session = Meeting(*replies), Session(at)
    tutor = Tutor(language="es", gates=OpenGates(), engine=engine, first_session=True)
    session.press = tutor.hold_started
    return tutor, session, engine


async def test_words_said_over_the_acknowledgement_do_not_answer_the_question_after_it():
    repeated = Reply(lines=(QUESTION,), again=True)
    then = Reply(lines=(Line("Gracias."),))
    tutor, session, engine = meeting(ACK.say, Reply(lines=(ACK, QUESTION)), repeated, then)

    await scripted_turn(tutor, session, "me gusta dibujar")
    # The question waits for the student, who has the floor.
    assert session.said == [ACK.say]

    await scripted_turn(tutor, session, "y también pintar")
    # The engine is told, and the question is then said, once.
    assert engine.early == [False, True]
    assert session.said == [ACK.say, QUESTION.say]

    await scripted_turn(tutor, session, "sí, un perro")
    assert engine.early == [False, True, False]


async def test_what_the_engine_answers_to_early_words_is_said_as_it_is():
    # To stop, or to have something forgotten, is heard whenever it is said.
    stop = Reply(lines=(Line("Está bien, paramos aquí."),), closed=True)
    tutor, session, engine = meeting(ACK.say, Reply(lines=(ACK, QUESTION)), stop)

    await scripted_turn(tutor, session, "me gusta dibujar")
    await scripted_turn(tutor, session, "quiero parar")

    assert engine.early == [False, True]
    assert session.said == [ACK.say, "Está bien, paramos aquí."] and session.closed


async def test_an_answer_said_three_times_answers_one_question():
    # The button pressed three times, "tres" each time: over the acknowledgement, and
    # again as the next question begins.
    again = Reply(lines=(QUESTION,), again=True)
    tutor, session, engine = meeting(ACK.say, Reply(lines=(ACK, QUESTION)), again, again, Reply())

    await scripted_turn(tutor, session, "tres")
    session.at = QUESTION.say
    await scripted_turn(tutor, session, "tres")
    await scripted_turn(tutor, session, "tres")
    assert engine.early == [False, True, True]
    assert session.said == [ACK.say, QUESTION.say, QUESTION.say]

    # Heard to its end, the question takes the next words.
    await scripted_turn(tutor, session, "sí")
    assert engine.early[-1] is False


async def test_words_said_over_a_question_under_way_answer_it(monkeypatch):
    monkeypatch.setattr(tutor_module, "QUESTION_HEARD_SECONDS", 0.0)
    tutor, session, engine = meeting(QUESTION.say, Reply(lines=(ACK, QUESTION)), Reply())

    await scripted_turn(tutor, session, "me gusta dibujar")
    await scripted_turn(tutor, session, "sí")

    assert engine.early == [False, False]


async def test_a_hold_with_nothing_heard_lets_the_question_be_said():
    tutor, session, engine = meeting(ACK.say, Reply(lines=(ACK, QUESTION)))
    await scripted_turn(tutor, session, "me gusta dibujar")
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        tutor.hold_ended(heard=False)
        for _ in range(20):
            await asyncio.sleep(0)

    assert session.said == [ACK.say, QUESTION.say]


class Page:
    """The student's page, which leaves the room and comes back as the worker
    hears of it, with nothing said of a talk button it had down."""

    def __init__(self, tutor: Tutor) -> None:
        self.tutor, self.tasks = tutor, []
        self.grace = ReconnectGrace(Mock(), Mock(), back=self._back)

    def _back(self) -> None:
        self.tasks.append(asyncio.create_task(self.tutor.page_returned()))

    async def goes(self) -> None:
        self.grace.left(participant())
        await self._settles()

    async def comes_back(self) -> None:
        self.grace.returned(participant())
        await self._settles()

    async def _settles(self) -> None:
        await asyncio.gather(*self.tasks)
        for _ in range(20):
            await asyncio.sleep(0)


# Regression: #956. A page loaded again with the talk button down never says that it was
# let go: the question that the press held back was not said, and the student met silence.
@pytest.mark.parametrize(
    ("ack", "question"),
    [(ACK, QUESTION), (Line("How nice!"), Line("Do you have a pet?"))],
)
async def test_a_page_that_went_with_the_button_down_hears_the_question_once_back(ack, question):
    tutor, session, _ = meeting(ack.say, Reply(lines=(ack, question)))
    await scripted_turn(tutor, session, "me gusta dibujar")
    page = Page(tutor)
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await page.goes()
        # Nobody is there to hear it.
        assert session.said == [ack.say]
        await page.comes_back()
        assert session.said == [ack.say, question.say]
        # Once, however many times the page goes.
        await page.goes()
        await page.comes_back()
    assert session.said == [ack.say, question.say]
    page.grace.close()


# Nor was anything else the program said until they pressed it again.
async def test_what_is_typed_after_the_page_came_back_is_answered_aloud():
    thanks = Line("Gracias por contarme.")
    tutor, session, _ = meeting(None, Reply(lines=(thanks,)))
    tutor.hold_started()
    page = Page(tutor)
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Tutor, "update_chat_ctx"),
        patch.object(Tutor, "update_instructions"),
    ):
        await page.goes()
        await page.comes_back()
        await tutor.typed("sí, un perro")
    assert session.said == [thanks.say]
    page.grace.close()


async def test_a_goodbye_is_said_whole():
    bye = Reply(lines=(ACK, Line("¡Hasta la próxima!")), closed=True)
    tutor, session, _ = meeting(ACK.say, bye)

    await scripted_turn(tutor, session, "listo")

    assert session.said == [ACK.say, "¡Hasta la próxima!"] and session.closed


async def test_what_is_typed_is_never_early():
    # Who types reads the question on the screen, before it is said.
    tutor, session, engine = meeting(ACK.say, Reply(lines=(ACK, QUESTION)), Reply(closed=True))
    await scripted_turn(tutor, session, "me gusta dibujar")
    with (
        patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session),
        patch.object(Tutor, "update_chat_ctx"),
        patch.object(Tutor, "update_instructions"),
    ):
        await tutor.typed("sí, un perro")

    assert engine.early == [False, False]


@pytest.mark.parametrize(("sent", "read"), [(True, True), ("yes", False), (None, False)])
def test_the_engine_says_when_it_only_asks_again(sent, read):
    answer = reply_from({"lines": [{"say": "¿Y tú?", "echoes": False}], "again": sent})
    assert answer is not None and answer.again is read
