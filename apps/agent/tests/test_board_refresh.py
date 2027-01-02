"""«Actualizar pizarra» (contracts/board/refresh.v1.schema.json): whether the
board shows what the tutor asks, read in code, and what the tutor does about it.
Every question and drawing is invented."""

import asyncio
import json
import logging
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import AsyncMock, PropertyMock, patch

import pytest
from test_backing import Model, conversation, step
from test_backing import words as voiced
from test_board import Page, Screen, returned
from test_board_answers import LINE, AnswerScreen
from test_review import BOXES, CAKE, reviewing
from test_tutor import (
    ALLOW,
    HAZARD,
    OpenExercise,
    ScriptedChecker,
    ScriptedGates,
    Session,
    Speaking,
    hear,
    tool,
)

from aule_agent import board_refresh
from aule_agent.board_refresh import ONLY_THE_BOARD, card, held, shows
from aule_agent.events import contracts_dir
from aule_agent.tutor import _ANSWERING, SHOWN, Tutor

ID = "bb5afa6e-ce3c-482e-8512-b7e8c79fb60f"
TIMES = {"kind": "exercise", "lines": ["7 × 6 = ?"]}
FRUIT = {
    "kind": "bar_chart",
    "title": "Frutas vendidas",
    "bars": [{"label": "Peras", "value": 12}, {"label": "Uvas", "value": 8}],
}
BAR = {"kind": "bars", "rows": [[3, 8]], "mark": None}


# --- what is read in code ----------------------------------------------------


def test_the_contracts_examples_are_what_the_tutor_reads_and_answers():
    examples = json.loads((contracts_dir() / "board" / "refresh.v1.schema.json").read_text())[
        "examples"
    ]
    asked = [example["revision"] for example in examples if "revision" in example]
    assert [held(json.dumps({"revision": revision})) for revision in asked] == asked == ["", ID]
    answered = [example["board"] for example in examples if "board" in example]
    assert [json.loads(board_refresh.reply(state))["board"] for state in answered] == answered


@pytest.mark.parametrize(
    "payload",
    [
        "",
        "{",
        "[]",
        "{}",
        '{"revision": 3}',
        '{"revision": "the last one"}',
        '{"revision": "", "said": "42"}',
        '{"board": "sent"}',
        json.dumps({"revision": "a" * 300}),
    ],
)
def test_what_is_no_request_of_the_contract_is_not_read(payload):
    assert held(payload) is None


@pytest.mark.parametrize(
    ("language", "said", "written"),
    [
        ("es", "¡Bien! ¿Cuánto es siete por seis?", ["7 × 6 = ?"]),
        ("en", "Good! What is seven times six?", ["7 × 6 = ?"]),
        # A story's computation is for the student to find.
        ("es", "Ana tiene 7 cajas con 6 lápices. ¿Cuántos lápices tiene?", None),
        ("en", "Ana has 7 boxes of 6 pencils. How many pencils does she have?", None),
        ("es", "¿Qué ves en la pizarra?", None),
    ],
)
def test_only_a_computation_asked_plainly_is_written_in_code(language, said, written):
    put_up = card(said, language)
    assert (put_up and put_up["lines"]) == written


@pytest.mark.parametrize(
    ("language", "drawn", "said", "expected"),
    [
        # What is asked is what is up.
        ("es", TIMES, "¿Cuánto es siete por seis?", "yes"),
        ("en", TIMES, "What is 7 times 6?", "yes"),
        ("es", FRUIT, "¿Cuántas peras se vendieron?", "yes"),
        # Another computation is asked.
        ("es", TIMES, "¿Cuánto es 8 por 9?", "no"),
        ("en", TIMES, "What is eight times nine?", "no"),
        ("es", FRUIT, "¿Cuánto es 12 más 5?", "no"),
        # The same numbers in another operation, or the other way round.
        ("es", TIMES, "¿Cuánto es 7 más 6?", "no"),
        ("en", TIMES, "What is 7 plus 6?", "no"),
        ("es", TIMES, "¿Cuánto es 6 por 7?", "yes"),
        # A picture that writes no operation serves the one asked of its numbers.
        ("es", FRUIT, "¿Cuánto es 12 menos 8?", "yes"),
        # A bar told by its parts is the one up, or it is not (#923).
        ("es", BAR, "La barra tiene 8 partes iguales y 3 pintadas. ¿Qué fracción ves?", "yes"),
        ("en", BAR, "The bar has 8 equal parts and 3 are shaded. What fraction is it?", "yes"),
        ("es", BAR, "La barra tiene 6 partes iguales y 5 pintadas. ¿Qué fracción ves?", "no"),
        ("en", BAR, "The bar has 6 equal parts and 5 are shaded. What fraction is it?", "no"),
        # The tutor points at a board with nothing on it.
        ("es", None, "Mira la barra de la pizarra. ¿Qué parte está pintada?", "no"),
        # Other numbers altogether, though it is no computation.
        ("es", TIMES, "Hay 15 globos y se revientan 4. ¿Cuántos globos de los 15 quedan?", "no"),
        # Nothing up, with numbers to see.
        ("es", None, "¿Cuánto es 7 por 6?", "no"),
        # What only the model can tell.
        ("es", None, "¿Qué forma tiene una pelota?", "unsure"),
        ("es", FRUIT, "¿Cuántos lados tiene un triángulo?", "unsure"),
        ("en", TIMES, "How many sides does a triangle have?", "unsure"),
        # Nothing is asked.
        ("es", TIMES, "¡Muy bien, eso es!", "yes"),
        ("es", None, "", "yes"),
    ],
)
def test_the_board_is_compared_with_what_was_asked(language, drawn, said, expected):
    assert shows(drawn, said, language) == expected


def test_a_question_without_numbers_is_about_the_exercise_open():
    said = "¿Cuánto te sale?"
    assert shows(TIMES, said, "es", exercise="7 * 6") == "yes"
    assert shows(TIMES, said, "es", exercise="8 * 9") == "no"


def test_a_drawing_made_for_the_same_reply_is_the_one_asked_about():
    said = "¿Qué parte está pintada?"
    circles = {"kind": "circles", "rows": [[3, 8]]}
    assert shows(circles, said, "es") == "unsure"
    assert shows(circles, said, "es", fresh=True) == "yes"
    # But not when a computation it does not have is asked in so many words.
    assert shows(circles, "¿Cuánto es 7 por 6?", "es", fresh=True) == "no"


# --- in the tutor ------------------------------------------------------------


class Room(Session):
    """A session that can be asked for a reply to nothing the student said."""

    agent_state = "listening"

    def __init__(self, reply_done=True):
        super().__init__()
        self.asked, self.reply_done = 0, reply_done

    def generate_reply(self, **options):
        if options:
            return super().generate_reply(**options)
        self.asked += 1
        return SimpleNamespace(done=lambda: self.reply_done)


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    async def nothing(self, accepted_at):
        return None

    monkeypatch.setattr(Tutor, "_goes_on_if_nothing_is_heard", nothing)
    monkeypatch.setattr(board_refresh, "WORDS_SECONDS", 0.05)


async def tap(tutor, session, revision=""):
    """The button tapped by a page that has the drawing of ``revision``."""
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        payload = json.dumps({"revision": revision})
        return json.loads(await tutor.refresh_board(payload))["board"]


async def asking(page, said, *, drawn=None, language="es", gates=None, **options):
    """A tutor that put up ``drawn`` and then, at another turn, asked ``said``."""
    tutor = Tutor(
        language=language,
        gates=gates or ScriptedGates(*[ALLOW] * 12),
        show=AsyncMock(),
        board_exchange=page.exchange,
        **options,
    )
    turns = [("user", "Hola.")]
    if drawn is not None:
        assert await hear(tutor, Session(), "Dame uno.")
        assert (await tool(tutor, "show")(dict(drawn))).startswith(SHOWN)
    assert await hear(tutor, Session(), "Listo.")
    await tutor.update_chat_ctx(conversation(*turns, ("assistant", said)))
    return tutor


def told_of(tutor):
    return [
        (item.type, getattr(item, "text_content", None) or getattr(item, "output", None))
        for item in tutor.chat_ctx.items
    ]


async def test_the_board_that_is_right_is_said_to_be_right():
    page, session = Page(), Room()
    tutor = await asking(page, "¿Cuánto es 7 por 6?", drawn=TIMES)
    before = told_of(tutor)

    assert await tap(tutor, session, page.revision) == "current"
    assert page.drawn == [TIMES] and session.asked == 0
    assert told_of(tutor) == before


async def test_a_page_without_the_last_drawing_gets_it_again():
    page, session = Page(), Room()
    tutor = await asking(page, "¿Cuánto es 7 por 6?", drawn=TIMES)

    # The page came back with an empty board, or with the drawing before.
    page.load_again()
    assert await tap(tutor, session, "") == "sent"
    page.revision, page.up = ID, FRUIT
    assert await tap(tutor, session, ID) == "sent"
    assert page.drawn == [TIMES] * 3 and session.asked == 0
    # Once it has it, there is nothing to send.
    assert await tap(tutor, session, page.revision) == "current"
    assert page.drawn == [TIMES] * 3


async def test_a_drawing_the_screen_never_confirmed_is_not_forgotten():
    page, session = Page(moves=5), Room()
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 6),
        show=AsyncMock(),
        board_exchange=page.exchange,
    )
    assert await hear(tutor, Session(), "Dame otro.")
    assert await tool(tutor, "show")(dict(TIMES)) != SHOWN
    await tutor.update_chat_ctx(
        conversation(("user", "Dame otro."), ("assistant", "¿Cuánto es 7 por 6?"))
    )
    assert page.drawn == []

    assert await tap(tutor, session, page.revision) == "sent"
    assert page.drawn == [TIMES] and session.asked == 0


async def test_a_drawing_that_takes_an_answer_takes_it_when_sent_again():
    page, session = AnswerScreen(), Room()
    tutor = await asking(
        page, "Place 3/4 on the line.", drawn=LINE, language="en", checker=ScriptedChecker()
    )
    first = tutor._open_answer
    first.closed = True

    assert await tap(tutor, session, "") == "sent"
    assert page.drawn[1] == page.drawn[0] and "answer" not in page.drawn[1]
    # The same drawing, answered already, at the revision it has now.
    assert tutor._open_answer is first and first.closed
    assert first.revision == page.revision


async def test_bars_drawn_as_a_step_are_sent_again_whole():
    page, session = Screen(), Room()
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 4),
        show=AsyncMock(),
        board_exchange=page.exchange,
    )
    assert await hear(tutor, Session(), "Dibuja barras de 3/8")
    bars = {"kind": "fraction_bars", "fractions": [{"numerator": 3, "denominator": 8}]}
    await tool(tutor, "show")(bars)
    assert page.scene["rows"] == [[3, 8]]
    page.scene = None

    assert await tap(tutor, session, "") == "sent"
    assert page.scene["rows"] == [[3, 8]]


@pytest.mark.parametrize(
    ("language", "said", "line"),
    [
        ("es", "¡Muy bien! Ahora, ¿cuánto es ocho por nueve?", "8 × 9 = ?"),
        ("en", "Well done! Now, what is eight times nine?", "8 × 9 = ?"),
    ],
)
async def test_a_computation_asked_over_another_drawing_goes_up_in_code(language, said, line):
    page, session = Page(), Room()
    tutor = await asking(page, said, drawn=TIMES, language=language)
    before = told_of(tutor)

    assert await tap(tutor, session, page.revision) == "sent"
    assert page.drawn[1:] == [{"kind": "exercise", "lines": [line]}]
    assert session.asked == 0 and session.said == [] and session.order == []
    assert told_of(tutor) == before
    # And the tutor knows it is up.
    assert await tap(tutor, session, page.revision) == "current"
    assert len(page.drawn) == 2


async def test_a_page_that_lacks_an_outdated_drawing_gets_the_one_asked_now():
    page, session = Page(), Room()
    tutor = await asking(page, "¿Cuánto es 8 por 9?", drawn=TIMES)
    assert await tap(tutor, session, "") == "sent"
    assert page.drawn[1:] == [{"kind": "exercise", "lines": ["8 × 9 = ?"]}]


async def test_the_card_goes_through_the_gate():
    page, session = Page(), Room()
    gates = ScriptedGates(ALLOW, ALLOW, ALLOW, HAZARD)
    tutor = await asking(page, "¿Cuánto es 8 por 9?", drawn=TIMES, gates=gates)
    assert await tap(tutor, session, page.revision) == "unavailable"
    assert "8 × 9 = ?" in gates.spoken_texts[-1]
    assert page.drawn == [TIMES] and session.asked == 0


async def test_the_exams_question_goes_up_with_the_sheets_own_drawing():
    page, session = Page(), Room()
    tutor, sent, _ = reviewing(BOXES, CAKE, board_exchange=page.exchange)
    await hear(tutor, Session(), "Hola.")
    # The session went on, and its drawing never arrived.
    tutor._review = replace(tutor._review, at=1)
    await tutor.update_chat_ctx(conversation(("user", "Hola."), ("assistant", CAKE.text)))

    assert await tap(tutor, session, page.revision) == "sent"
    assert page.drawn == [CAKE.show] and sent == [] and session.asked == 0


STORY = "Hay 15 globos y se revientan 4. ¿Cuántos globos de los 15 quedan?"


async def test_what_code_cannot_draw_is_asked_of_the_model_once_in_a_while(monkeypatch):
    now = 100.0
    monkeypatch.setattr("aule_agent.tutor.time.monotonic", lambda: now)
    page, session = Page(), Room(reply_done=False)
    tutor = await asking(page, STORY, drawn=TIMES)
    before = told_of(tutor)

    assert await tap(tutor, session, page.revision) == "asked"
    # While that reply is on its way, and just after it.
    assert await tap(tutor, session, page.revision) == "asked"
    session.reply_done = True
    now += 5
    assert await tap(tutor, session, page.revision) == "unavailable"
    assert session.asked == 1
    now += board_refresh.MODEL_EVERY_SECONDS
    assert await tap(tutor, session, page.revision) == "asked"
    assert session.asked == 2
    # Nothing was cut, and nothing joined the conversation.
    assert session.order == [] and session.said == [] and told_of(tutor) == before


@pytest.mark.parametrize("language", ["es", "en"])
async def test_the_models_reply_is_to_show_and_judges_nothing(language):
    page, session = Page(), Room()
    checker = ScriptedChecker(posed="Posed.", judged="Right.")
    said = (
        STORY
        if language == "es"
        else "There are 15 balloons and 4 burst. How many of the 15 balloons are left?"
    )
    tutor = await asking(page, said, drawn=TIMES, language=language, checker=checker)
    calls = list(checker.calls)
    assert await tap(tutor, session, page.revision) == "asked"

    balloons = {"kind": "exercise", "lines": ["15 / 4"]}
    model = Model(balloons, said)
    # As in LiveKit, the reply runs in the context it was asked from.
    _ANSWERING.set((tutor, tutor._turn))
    await step(tutor, model, tutor.chat_ctx.copy())
    prompt, choice = model.asked[0]
    assert board_refresh.NOTE in prompt.text
    assert choice == {"type": "function", "function": {"name": "show"}}
    # A try the student did not make never reaches the platform.
    assert await tool(tutor, "check_answer")({"said": "11"}) == ONLY_THE_BOARD
    posed = {"expression": "15 - 4", "skill_id": "x", "form": "number"}
    assert await tool(tutor, "pose_exercise")(posed) == ONLY_THE_BOARD
    assert checker.calls == calls

    assert await tool(tutor, "show")(balloons) == SHOWN
    assert voiced(await step(tutor, model, tutor.chat_ctx.copy())) == said
    assert await tap(tutor, session, page.revision) == "current"

    # The student's next turn is an ordinary one.
    assert await hear(tutor, Session(), "Once.")
    assert not tutor._turn.to_show and not tutor._turn.after_a_stop


async def test_what_is_only_unsure_leaves_the_model_free_not_to_draw():
    page, session = Page(), Room()
    tutor = await asking(page, "¿Cuántos lados tiene un triángulo?", drawn=FRUIT)
    assert await tap(tutor, session, page.revision) == "asked"
    assert tutor._turn.to_show and not tutor._turn.request_display
    # The model has looked: asked again at once, it stays as it left it.
    assert await tap(tutor, session, page.revision) == "current"
    assert session.asked == 1


async def test_an_open_exercise_is_neither_tried_nor_left():
    page, session = Page(), Room()
    exercise = OpenExercise(1, "7 * 6")
    checker = ScriptedChecker(judged="Wrong.", exercise=exercise)
    tutor = await asking(page, "¿Cuánto te sale?", drawn=TIMES, checker=checker)
    calls = list(checker.calls)
    assert await tap(tutor, session, page.revision) == "current"
    assert await tap(tutor, session, "") == "sent"
    assert checker.calls == calls and checker.exercise is exercise


async def test_what_aule_is_saying_goes_on_and_its_words_are_waited_for():
    page, session = Page(), Room()
    tutor = await asking(page, "¿Cuánto es 7 por 6?", drawn=TIMES)
    session.current_speech = Speaking(session, allow_interruptions=True)
    session.agent_state = "thinking"
    # Its words are not known: nothing is said of the board, and nothing is cut.
    assert await tap(tutor, session, page.revision) == "unavailable"
    # But a drawing the page lacks goes up all the same.
    assert await tap(tutor, session, "") == "sent"

    tutor._turn.approved = "¿Cuánto es 8 por 9?"
    session.agent_state = "speaking"
    assert await tap(tutor, session, page.revision) == "sent"
    assert page.drawn[-1] == {"kind": "exercise", "lines": ["8 × 9 = ?"]}
    assert session.order == [] and not session.current_speech.done()


async def test_the_greeting_asks_for_no_drawing():
    page, session = Page(), Room()
    tutor = Tutor(
        language="es", gates=ScriptedGates(), show=AsyncMock(), board_exchange=page.exchange
    )
    await tutor.update_chat_ctx(conversation(("assistant", "Hola. ¿Qué quieres ver hoy?")))
    assert await tap(tutor, session) == "current"
    assert page.drawn == [] and session.asked == 0


async def test_a_board_that_does_not_answer_and_a_bad_request_change_nothing(caplog):
    page, session = Page(hidden=True), Room()
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 4),
        show=AsyncMock(),
        board_exchange=page.exchange,
    )
    assert await hear(tutor, Session(), "Dame otro.")
    await tutor.update_chat_ctx(
        conversation(("user", "Dame otro."), ("assistant", "¿Cuánto es 7 por 6?"))
    )
    assert await tap(tutor, session) == "unavailable"
    assert await tap(tutor, session, "not a revision") == "unavailable"
    assert session.asked == 0

    # What is logged is which case it was: nothing of the board, nothing said.
    caplog.clear()
    caplog.set_level(logging.INFO)
    page = Page()
    tutor = await asking(page, "¿Cuánto es 8 por 9?", drawn=TIMES)
    await tap(tutor, session, page.revision)
    (line,) = [record for record in caplog.records if record.message == "board refresh"]
    assert (line.board, line.by) == ("sent", "card")
    assert "8 × 9" not in str(vars(line)) and page.revision not in str(vars(line))


async def test_a_tutor_without_a_board_that_answers_says_so():
    tutor = Tutor(language="es", gates=ScriptedGates(), show=AsyncMock())
    assert await tap(tutor, Room()) == "unavailable"


# --- a page loaded again (#936) ----------------------------------------------


@pytest.fixture
def often(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 0.01)


async def test_a_drawing_put_back_on_a_page_keeps_the_answer_it_had(often):
    page = Page()
    tutor = await asking(
        page, "Place 3/4 on the line.", drawn=LINE, language="en", checker=ScriptedChecker()
    )
    first = tutor._open_answer
    first.closed = True
    page.load_again()

    await returned(tutor)
    assert page.drawn[1] == page.drawn[0] == page.up and "answer" not in page.up
    assert tutor._open_answer is first and first.closed
    assert first.revision == page.revision


@pytest.mark.parametrize("draws", [True, False])
async def test_a_reply_being_made_when_the_page_returns_draws_first(often, draws):
    page, session = Page(), Room()
    tutor = await asking(page, "¿Cuánto es 7 por 6?", drawn=TIMES)
    page.load_again()
    session.current_speech = Speaking(session, allow_interruptions=True)
    session.agent_state = "thinking"
    back = asyncio.create_task(returned(tutor, session))
    await asyncio.sleep(0.1)
    assert page.drawn == [TIMES]
    if draws:
        assert (await tool(tutor, "show")(dict(FRUIT))).startswith(SHOWN)
    session.current_speech = None
    await back
    assert page.drawn == [TIMES, FRUIT if draws else TIMES]


async def test_a_step_on_its_way_is_not_overtaken_by_the_drawing_before_it(often):
    page = Page()
    tutor = await asking(page, "¿Cuánto es 7 por 6?", drawn=TIMES)
    page.load_again()
    # Reserved, and at the gate (``_board_step``).
    tutor._turn.board_used = True
    back = asyncio.create_task(returned(tutor))
    await asyncio.sleep(0.05)
    assert page.drawn == [TIMES]
    # It is up.
    page.up = FRUIT
    tutor._sent = board_refresh.Sent({"replace": FRUIT}, dict(FRUIT), tutor._turn)
    await back
    assert page.drawn == [TIMES]


async def test_a_page_loaded_again_with_the_talk_button_held_gets_its_drawing(often):
    page = Page()
    tutor = await asking(page, "¿Cuánto es 7 por 6?", drawn=TIMES)
    # The page went with the button down, and never said that it was let go.
    tutor.hold_started()
    page.load_again()
    await returned(tutor)
    assert page.drawn == [TIMES, TIMES]
    # Regression: #956. The board's button went on as if the student had the floor.
    assert await tap(tutor, Room(), page.revision) == "current"


@pytest.mark.parametrize(
    ("at", "at_step", "expected"),
    [(0, "question", [BOXES.show]), (0, "alike", []), (0, "teach", []), (1, "question", [])],
)
async def test_the_card_of_an_exam_step_left_behind_is_not_put_back(often, at, at_step, expected):
    page = Page()
    tutor, _, _ = reviewing(BOXES, CAKE, board_exchange=page.exchange)
    await hear(tutor, Session(), "Hola.")
    tutor._sent = board_refresh.Sent({"replace": BOXES.show}, dict(BOXES.show), tutor._turn)
    # The next one's own goes up with the next turn (``_puts_up_the_next``).
    tutor._review = replace(tutor._review, at=at, step=at_step)
    await returned(tutor)
    assert page.drawn == expected
