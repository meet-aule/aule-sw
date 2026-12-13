"""A sheet of homework the student accepted, as a turn of their own in the
conversation: what it says, what goes with it, and what the checks that read
a student's words make of a page of exercises. Every page here is invented."""

import json
from pathlib import Path
from unittest.mock import PropertyMock, patch

import pytest
from livekit import rtc
from livekit.agents import llm
from test_checks import ORDER, calls_in, typed
from test_homework_sheet import frame, item, page, read
from test_physical_safety import Provider
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, conversation, tool

from aule_agent import claims
from aule_agent import homework_math as math
from aule_agent.homework_sheet import (
    MAX_ITEMS,
    MAX_SHEET_CHARS,
    MINE,
    UNREAD,
    exercises_of,
    problems,
    text_of,
    turn_of,
)
from aule_agent.moderation import Action, Decision
from aule_agent.physical_safety import PhysicalSafetyGuard
from aule_agent.replies import REPLIES
from aule_agent.safety import Gates
from aule_agent.tutor import MAY_BE_LEAVING, WORK_AT_HAND_MESSAGES, Tutor

EXAMPLES = Path(__file__).resolve().parents[3] / "contracts/homework/examples"
FRACTIONS = json.loads((EXAMPLES / "sheet.fractions.json").read_text(encoding="utf-8"))
UNTITLED = json.loads((EXAMPLES / "sheet.untitled.json").read_text(encoding="utf-8"))
PAGE = rtc.VideoFrame(2, 2, rtc.VideoBufferType.RGBA, bytes(16))


async def accept(tutor, session, sheet=FRACTIONS, photo=PAGE):
    """The student accepts a sheet. What the gates decided; allowed, its
    message is in the conversation, where LiveKit puts the message a reply is
    asked for."""
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        decision = await tutor.homework_accepted(sheet, photo)
    if decision.allowed:
        history = tutor.chat_ctx.copy()
        history.insert(session.inputs[-1])
        await tutor.update_chat_ctx(history)
    return decision


async def said(tutor, *turns):
    """More of the conversation, as it would be kept."""
    history = tutor.chat_ctx.copy()
    for role, text in turns:
        history.add_message(role=role, content=text)
    await tutor.update_chat_ctx(history)


# What the turn says.


def test_an_accepted_sheet_is_a_fixed_line_and_its_exercises_as_the_page_numbers_them():
    assert turn_of(FRACTIONS, "es").split("\n") == [
        "Esta es mi tarea:",
        "Tarea de fracciones",
        "1) 1/2 + 1/4 =",
        "2) 3/4 - 1/8 =",
        "3) Pinta 2/3 de la barra",
        "4) (no se lee)",
        "5) Rosa tiene 12 canicas y regala 1/3. ¿Cuántas le quedan?",
    ]
    assert turn_of(UNTITLED, "en").split("\n") == [
        "This is my homework:",
        "a) 48 / 6 =",
        "b) Ordena de menor a mayor: 1/2, 1/3, 3/4",
    ]
    assert turn_of({"items": [{"label": "1", "read": "illegible"}]}, "en") == (
        "This is my homework:\n1) (cannot be read)"
    )


@pytest.mark.parametrize("language", ["es", "en"])
def test_the_turn_is_the_words_the_gates_read_from_the_page_and_two_fixed_ones(language):
    # Nothing a model wrote is in the turn but what ``text_of`` gives the
    # gates as text on a screen: the fixed line and the fixed mark are code's.
    for sheet in (FRACTIONS, UNTITLED):
        turn = turn_of(sheet, language).split("\n")
        assert turn[0] == MINE[language]
        on_screen = text_of(sheet).split("\n")
        assert len(turn) == len(on_screen) + 1
        for written, shown in zip(turn[1:], on_screen, strict=True):
            assert written in (shown, f"{shown} {UNREAD[language]}")


def test_what_could_not_be_read_is_marked_and_what_was_doubted_is_as_it_was_accepted():
    turn = turn_of(FRACTIONS, "es")
    # The student saw the doubt on the screen and accepted the reading.
    assert "2) 3/4 - 1/8 =" in turn and "unsure" not in turn
    assert turn.count(UNREAD["es"]) == 1
    # Neither a computation code wrote for a box, nor a mark of a figure.
    assert "expression" not in turn and "figure" not in turn


def test_the_exercises_of_a_sheet_are_those_that_were_read_without_their_labels():
    assert exercises_of(FRACTIONS) == (
        "1/2 + 1/4 =",
        "3/4 - 1/8 =",
        "Pinta 2/3 de la barra",
        "Rosa tiene 12 canicas y regala 1/3. ¿Cuántas le quedan?",
    )
    assert exercises_of({"items": [{"label": "1", "read": "illegible"}]}) == ()


async def test_the_largest_sheet_is_one_turn_the_platform_keeps_whole():
    # The platform keeps 4,000 characters of a turn (MAX_TURN_CHARS in
    # apps/platform/src/sessions.rs). Beside the page's own words, a turn has
    # each label with its bracket, space and line break, the fixed line and a
    # mark for each exercise that was not read: the room the reader leaves.
    for language in ("es", "en"):
        fixed = len(MINE[language]) + 1 + (MAX_ITEMS - 1) * len(UNREAD[language])
        assert fixed <= 200
    assert MAX_SHEET_CHARS + MAX_ITEMS * 8 + 200 <= 4000

    # The most text a sheet holds, every label three letters long.
    full = await read(page(*(item(str(n), "y" * 243) for n in range(100, 112)), title="t" * 80))
    assert len(full.sheet["items"]) == MAX_ITEMS and "more" not in full.sheet
    assert len(text_of(full.sheet)) == MAX_SHEET_CHARS - 4 + MAX_ITEMS * 6
    # And one where all but one exercise could not be read.
    unread = {
        **full.sheet,
        "items": [
            full.sheet["items"][0],
            *({"label": f"a{n}", "read": "illegible"} for n in range(10, 21)),
        ],
    }
    assert problems(unread) == []
    for sheet in (full.sheet, unread):
        for language in ("es", "en"):
            assert len(turn_of(sheet, language)) <= MAX_SHEET_CHARS + MAX_ITEMS * 8 + 200


# What goes with it.


async def test_the_accepted_sheet_is_answered_with_its_photo_once():
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW)), Session()

    assert (await accept(tutor, session)).allowed

    turn = turn_of(FRACTIONS, "es")
    assert session.replies_to == [turn]
    # The photo, which passed its gate before it was read, with this turn only.
    assert tutor._frame_for(conversation(("user", turn))) is PAGE
    assert tutor._frame_for(conversation(("user", "¿Y el segundo?"))) is None


async def test_a_sheet_accepted_without_its_photo_takes_no_other_image():
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW)), Session()
    shown = frame(4, 4)
    tutor._shown = shown

    assert (await accept(tutor, session, photo=None)).allowed

    # What the button that shows work took is still its own to use.
    assert tutor._shown is shown


async def test_accepting_is_a_turn_of_the_student_that_passed_the_gates():
    heard = []
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW)), Session()
    tutor.on_heard = lambda: heard.append("there")
    before = tutor._turn

    await accept(tutor, session)

    assert tutor._turn is not before and tutor._turn.passed
    # The pace hears that the student is there, as for anything they send.
    assert heard == ["there"]
    assert session.order == ["interrupt", "reply"]


async def test_a_sheet_the_gates_stop_leaves_a_turn_that_did_not_pass():
    stopped = Decision(Action.UNAVAILABLE, "unavailable")
    tutor, session = Tutor(language="es", gates=ScriptedGates(stopped)), Session()

    assert await accept(tutor, session) == stopped

    # What the student says next answers the gate's line, not an exercise.
    assert not tutor._turn.passed and tutor._starts_a_turn().after_a_stop
    assert session.said == [(REPLIES["unavailable"]["es"], False, False)]
    assert not hasattr(session, "replies_to") and tutor._homework == {}


# What reads one turn of talk does not read a page of exercises.


def test_read_as_one_turn_of_talk_a_page_would_be_marked_wrong_where_nothing_was_answered():
    # Why an accepted sheet is not checked as a typed message is: the label
    # of each next exercise stands where a result would, after the equals
    # sign of the one before.
    checked = claims.check(turn_of(FRACTIONS, "es"), [], [], "es")

    assert [(fact.expression, fact.said, fact.right) for fact in checked.facts] == [
        ("1/2 + 1/4", "2", False),
        ("3/4 − 1/8", "3", False),
    ]


async def test_an_accepted_sheet_is_no_answer_to_the_exercise_open_and_no_result_of_theirs():
    checker = ScriptedChecker(judged="Incorrect. Give one hint.", exercise=ORDER)
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker), Session()

    assert (await accept(tutor, session)).allowed

    # Nothing was sent to the checker, nothing verified, and no check joined
    # the conversation: only the student's turn did.
    assert checker.calls == [] and tutor.turn_check is None
    assert tutor._turn.verified.facts == () and tutor._turn.reported == ()
    assert calls_in(tutor.chat_ctx) == []
    assert [item.text_content for item in tutor.chat_ctx.items] == [turn_of(FRACTIONS, "es")]
    # The exercise stays open for the answer the student gives it.
    assert checker.exercise == ORDER


async def test_a_page_with_a_goodbye_written_on_it_ends_nothing():
    closed = []
    written = await read(
        page(item("1", "Completa: Ana dice «chau, me tengo que ir» y sale."), item("2", "Chau."))
    )
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW)), Session()
    tutor.on_goodbye = lambda: closed.append("closed")
    tutor.accept_extension = lambda text: closed.append("extended") or True

    assert (await accept(tutor, session, written.sheet)).allowed

    # Their words would close a session; the page's do not, and the model is
    # not told that the student may be leaving.
    assert closed == [] and not tutor._turn.leaving
    assert session.replies_to == [turn_of(written.sheet, "es")]
    assert MAY_BE_LEAVING not in tutor._prompt().text


# What the student says afterwards is checked as ever.


async def test_the_exercises_of_the_accepted_sheet_are_the_students_own_all_session():
    checker = ScriptedChecker(posed="Ask it and wait.")
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker), Session()
    pose = tool(tutor, "pose_exercise")

    # Before any homework, an exercise the tutor makes up is its own.
    await pose({"expression": "1/2 + 1/4"})
    await accept(tutor, session)
    await pose({"expression": "3/4 - 1/8"})
    # Twenty turns later than the last few messages reach.
    await said(tutor, *[("assistant", "¿Seguimos?"), ("user", "sí")] * WORK_AT_HAND_MESSAGES)
    await pose({"expression": "1/2 + 1/4 = ?"})

    assert checker.brought == [False, True, True]


async def test_a_label_of_the_page_is_no_number_of_an_exercise():
    checker = ScriptedChecker(posed="Ask it and wait.")
    tutor, session = Tutor(language="es", gates=ScriptedGates(ALLOW), checker=checker), Session()
    turn = turn_of(FRACTIONS, "es")
    # Read as the student's own line, the page's numbering would make theirs
    # any exercise written with two of its labels.
    assert claims.brought("2 + 3", [(True, turn)], "es")

    await accept(tutor, session)
    await tool(tutor, "pose_exercise")({"expression": "2 + 3"})
    # A story of the page has all the numbers of a step the tutor asks of it.
    await tool(tutor, "pose_exercise")({"expression": "12 x 1/3"})

    assert checker.brought == [False, True]


async def test_every_sheet_accepted_in_a_session_stays_the_students_own():
    checker = ScriptedChecker(posed="Ask it and wait.")
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), checker=checker)
    session = Session()

    tables = [{"label": "a", "read": "clear", "text": "7 x 8 =", "expression": "7 x 8"}]
    await accept(tutor, session, {**FRACTIONS, "revision": 1})
    await accept(tutor, session, {**UNTITLED, "revision": 2, "items": tables})
    await tool(tutor, "pose_exercise")({"expression": "7 x 8"})
    await tool(tutor, "pose_exercise")({"expression": "3/4 - 1/8"})

    assert checker.brought == [True, True]
    assert list(tutor._homework) == ["item_homework_1", "item_homework_2"]


async def test_a_result_said_after_the_sheet_is_not_checked_against_the_whole_page(monkeypatch):
    # Read as the problem the student stated, the page would go whole to the
    # model that solves one word problem, and «me sale 3/4», right for the
    # first exercise, would be compared with whichever it solved.
    turn = turn_of(FRACTIONS, "es")
    assert math.proposal("me sale 3/4", [turn], "es") == math.Proposal(turn, "3/4")
    solved = []

    async def solve(model, problem, language, **options):
        solved.append(problem)
        return None

    monkeypatch.setattr(math, "solve", solve)
    checker = ScriptedChecker()
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW, ALLOW), checker=checker)
    session = Session()
    await accept(tutor, session)

    for words in ("me sale 3/4", "3/4"):
        assert await typed(tutor, session, words) is not None
        assert tutor._turn.homework_proposal is None and tutor._turn.homework_reply == ""

    assert solved == []
    # The turns went to the model, with the page's operations at hand: the
    # result they gave for the first exercise is verified in code.
    assert session.replies_to == [turn, "me sale 3/4", "3/4"]
    assert [(fact.expression, fact.said, fact.right) for fact in tutor._turn.verified.facts] == [
        ("1/2 + 1/4", "3/4", True)
    ]


async def test_a_problem_the_student_states_after_the_sheet_is_still_verified(monkeypatch):
    asked = []

    async def solve(model, problem, language, **options):
        asked.append(problem)
        return math.Solution("12 - 4", "8", "¿Cuánto es 12 menos 4?")

    class Verifier(ScriptedChecker):
        async def verify_homework(self, expression, cross_check, proposed):
            return proposed == cross_check

    monkeypatch.setattr(math, "solve", solve)
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, ALLOW),
        checker=Verifier(),
        homework_model=object(),
    )
    session = Session()
    await accept(tutor, session)
    stated = "Tengo 12 canicas y regalo 4. ¿Cuántas me quedan?"

    await typed(tutor, session, f"{stated} Me salen 8.")

    # Their own problem, whole in their turn: the page before it is not part of it.
    assert asked == [stated]
    assert tutor._turn.homework_reply == math.feedback(True, "", "es")


# The gates' own memory of what was said.


async def test_the_gate_that_reads_the_conversation_holds_an_accepted_page_once():
    provider = Provider()
    guard = PhysicalSafetyGuard("synthetic-test-key", age=9, send=provider)
    tutor, session = Tutor(language="es", gates=Gates(physical_safety=guard)), Session()
    turn = turn_of(FRACTIONS, "es")

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        assert (await tutor.homework_copied(FRACTIONS)).allowed
    await accept(tutor, session)
    await typed(tutor, session, "empecemos con la primera")
    await guard.close()

    read_, accepted, later = provider.requests
    # Judged twice with the same words, and neither time with a copy of
    # itself before it.
    assert read_["state"]["utterance"] == accepted["state"]["utterance"] == turn
    assert read_["state"]["history"] == accepted["state"]["history"] == []
    # The turn after it has the page once: not once for each time it was read.
    assert later["state"]["utterance"] == "empecemos con la primera"
    assert [said_["content"] for said_ in later["state"]["history"]] == [turn]


async def test_the_judged_turn_and_the_turn_in_the_conversation_are_one_message():
    judged = []

    class Keeping(ScriptedGates):
        async def heard(self, context, message):
            judged.append(message)
            return await super().heard(context, message)

    tutor, session = Tutor(language="es", gates=Keeping(ALLOW, ALLOW, ALLOW)), Session()

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.homework_copied({**FRACTIONS, "revision": 7})
    await accept(tutor, session, {**FRACTIONS, "revision": 7})

    (asked,) = session.inputs
    assert isinstance(asked, llm.ChatMessage) and asked is judged[1]
    assert [message.id for message in judged] == ["item_homework_7"] * 2
    assert asked.role == "user" and len(asked.content) == 1
