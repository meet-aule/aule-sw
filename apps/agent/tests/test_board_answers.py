"""Answers on the board (contracts/board/answer.v1.schema.json): the contract's
examples, what reaches a screen, the families' checks and verdicts, and the
tutor taking an answer by «Listo» and by voice. Every drawing is invented."""

import asyncio
import itertools
import json
import random
from fractions import Fraction
from unittest.mock import AsyncMock, PropertyMock, patch
from uuid import uuid4

import pytest
from jsonschema import Draft202012Validator
from livekit.agents import llm
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, hear, tool

from aule_agent import board, board_answers, visuals
from aule_agent.board_answers import Family, Open, Refused, Scored, number_line
from aule_agent.events import contracts_dir
from aule_agent.tutor import ANSWER_BY_VOICE, SHOWN, Tutor, present

EXAMPLES = contracts_dir() / "board" / "answers"
TAKES = ["number_line.point", "exercise.choice", "exercise.choices"]
LINE = {
    "kind": "number_line",
    "title": "Place 3/4",
    "from": 0,
    "to": 2,
    "step": 0.5,
    "respond": {"mode": "point", "snapDivisions": 2},
    "answer": {"value": 0.75},
}
QUESTION = {
    "kind": "exercise",
    "lines": ["1/2 + 1/4 = ?"],
    "options": ["2/6", "3/4", "1/8"],
    "respond": {"mode": "choice"},
    "answer": {"chosen": [1]},
    "rationales": ["Tops and bottoms are not added.", "Two quarters and one more.", "Too small."],
}


def envelope(revision, kind, mode, state, submitted=True):
    return {
        "revision": revision,
        "kind": kind,
        "mode": mode,
        "state": state,
        "submitted": submitted,
    }


def answer_of(visual, revision, state, submitted=True):
    kind, mode = board_answers.key(visual)
    return envelope(revision, kind, mode, state, submitted)


# --- The contract ------------------------------------------------------------


def test_every_example_validates_and_its_answer_is_a_state_of_its_variant():
    validate = Draft202012Validator(board_answers.schema())
    variants = [ref["$ref"].removeprefix("#/$defs/") for ref in board_answers.schema()["oneOf"]]
    assert sorted(path.stem for path in EXAMPLES.glob("*.json")) == sorted(variants)
    assert sorted(variants) == sorted(board_answers.named(pair) for pair in board_answers.FAMILIES)
    for name in variants:
        example = json.loads((EXAMPLES / f"{name}.json").read_text())
        visual = example["visual"]
        assert visuals.problems(visual) == [], name
        for response in example["responses"]:
            assert validate.is_valid(response), name
            # Each example response is one the drawing can hold.
            Open(visual, response["revision"]).read(response)
        # Perseus's rubrics (answers tried in order) are no state; visual.v1 validates them.
        if name not in ("expression.typed", "numeric_input.typed"):
            assert validate.is_valid({**example["responses"][0], "state": visual["answer"]}), name


def test_a_view_with_a_malformed_answer_still_counts_and_keeps_it_apart():
    revision = str(uuid4())
    seen = {"revision": revision, "scene": None, "point": None}
    for answer in ({"kind": "number_line"}, "ya lo puse", [1], None):
        view = board.View.read({**seen, "answer": answer})
        assert view is not None and view.answer == answer
    good = answer_of(LINE, revision, {"value": 0.5})
    view = board.View.acknowledged({"view": {**seen, "answer": good}, "answers": TAKES})
    assert view.answer == good and view.answers == frozenset(TAKES)
    assert board.View.acknowledged({"view": seen, "answers": "all"}).answers == frozenset()


# --- What reaches a screen ---------------------------------------------------


def leaks(sent):
    """Every place in what a screen got that holds something only the tutor may know."""
    text = json.dumps(sent)
    return [field for field in board_answers.PRIVATE if f'"{field}"' in text]


@pytest.mark.parametrize("visual", [LINE, QUESTION])
@pytest.mark.parametrize("takes", [frozenset(TAKES), frozenset()])
async def test_the_answer_never_reaches_a_screen(visual, takes):
    gates, show = ScriptedGates(ALLOW), AsyncMock(return_value=True)

    told = await present(visual, gates, show, exercise_options=True, takes=takes)

    (sent,), _ = show.await_args
    assert leaks(sent) == []
    assert {k: v for k, v in sent.items() if k != "respond"} == {
        k: v for k, v in visual.items() if k not in ("respond", *board_answers.PRIVATE)
    }
    # A screen that cannot take the answer draws it to be answered by voice, and the model knows.
    assert ("respond" in sent) == bool(takes)
    assert told == (SHOWN if takes else ANSWER_BY_VOICE)
    # The rationales are read by the gate on what the tutor says, with the drawing.
    if "rationales" in visual:
        assert all(line in gates.spoken_texts[0] for line in visual["rationales"])


async def test_options_written_into_the_lines_take_no_answer_on_the_screen():
    show = AsyncMock(return_value=True)
    told = await present(QUESTION, ScriptedGates(ALLOW), show, takes=frozenset(TAKES))
    (sent,), _ = show.await_args
    assert "respond" not in sent and "options" not in sent and leaks(sent) == []
    assert told == ANSWER_BY_VOICE


def test_the_ordinary_tool_never_offers_an_answer_and_the_board_does():
    assert not set(visuals.ANSWER_FIELDS) & set(visuals.tool_schema()["parameters"]["properties"])
    progressive = visuals.tool_schema(progressive=True)["parameters"]["properties"]
    assert set(visuals.ANSWER_FIELDS) <= set(progressive)


# --- What a drawing to answer must be ----------------------------------------


@pytest.mark.parametrize(
    "change,field",
    [
        ({"answer": {"value": 0.8}}, "answer.value"),
        ({"answer": {"value": 0.25}, "respond": {"mode": "point", "snapDivisions": 1}}, "answer"),
        ({"marks": [0.75]}, "marks[0]"),
        ({"jumps": [{"from": 0, "to": 0.75}]}, "jumps[0]"),
        ({"to": 20.5}, "step"),
        ({"answer": {"value": 2.5}}, "answer.value"),
    ],
)
def test_a_line_whose_answer_cannot_be_placed_or_is_given_away_is_refused(change, field):
    found = visuals.problems({**LINE, **change})
    assert found and found[0].startswith(field), found


@pytest.mark.parametrize(
    "change,field",
    [
        ({"answer": {"chosen": [3]}}, "answer.chosen"),
        ({"rationales": ["One.", "Two."]}, "rationales"),
        ({"respond": {"mode": "point"}}, "respond"),
    ],
)
def test_an_exercise_whose_answer_is_not_an_option_is_refused(change, field):
    found = visuals.problems({**QUESTION, **change})
    assert found and found[0].startswith(field), found


def test_the_ends_and_the_last_short_gap_are_places_too():
    # 0 to 10 by 3: ticks at 0, 3, 6, 9 and the end, 10, which the screen draws.
    line = {**LINE, "from": 0, "to": 10, "step": 3, "respond": {"mode": "point"}}
    grid = number_line.grid(line)
    values = [grid.value(place) for place in range(grid.places)]
    assert values == [Fraction(n, 2) for n in range(0, 19, 3)] + [10]
    assert visuals.problems({**line, "answer": {"value": 10}}) == []
    assert visuals.problems({**line, "answer": {"value": 9.5}})


# --- Verdicts ----------------------------------------------------------------


def literal(text):
    """A reported number as the platform reads it (exercise.rs, numeric_literal)."""
    return Fraction(text)


def lines():
    """Number lines with steps of every denominator up to 12 and every snap up to 12."""
    for denominator, snap, start in itertools.product(range(1, 13), range(1, 13), (0, -3, 7)):
        yield {
            "kind": "number_line",
            "from": start,
            "to": start + 1,
            "step": 1 / denominator,
            "respond": {"mode": "point", "snapDivisions": snap},
            "answer": {"value": start},
        }


def test_every_place_of_every_line_is_its_own_and_said_exactly():
    rng = random.Random(1212)
    for line in lines():
        assert visuals.problems(line) == [], line
        grid = number_line.grid(line)
        unit = line["step"] / line["respond"]["snapDivisions"]
        said = set()
        for place in range(grid.places):
            # As the page computes it, rounded to ten places, and as a float adds up.
            for value in (round(line["from"] + place * unit, 10), line["from"] + place * unit):
                assert grid.place(value) == place, (line, place, value)
            words = number_line.said(grid.value(place))
            assert abs(literal(words) - grid.value(place)) < number_line.TOLERANCE
            said.add(words)
            # Halfway to the next place is no place: the screen cannot put the point there.
            if place < grid.places - 1:
                assert grid.place(line["from"] + (place + 0.5) * unit) is None
        assert len(said) == grid.places
        assert grid.place(line["from"] - unit) is None and grid.place(line["to"] + unit) is None
        # Every place as the answer against every place placed on lines of up to 20 places;
        # on longer ones, 20 of each, drawn with the seed.
        every = range(grid.places)
        targets = every if grid.places <= 20 else rng.sample(every, 20)
        for target in targets:
            visual = {**line, "answer": {"value": float(grid.value(target))}}
            assert number_line.POINT.problems(visual) == [], visual
            placed_at = every if grid.places <= 20 else [target, *rng.sample(every, 20)]
            for placed in placed_at:
                scored = number_line.POINT.score(visual, {"value": float(grid.value(placed))})
                assert scored.right is (target == placed)
                # The platform works the fact out again and agrees (sessions.rs, verified_facts).
                fact = scored.reported
                assert fact is not None
                assert (literal(fact["expression"]) == literal(fact["said"])) is scored.right


def test_a_wrong_point_is_told_without_the_answer():
    for line in itertools.islice(lines(), 0, None, 7):
        grid = number_line.grid(line)
        target = grid.places // 2
        visual = {**line, "answer": {"value": float(grid.value(target))}}
        for placed in range(grid.places):
            if placed == target:
                continue
            scored = number_line.POINT.score(visual, {"value": float(grid.value(placed))})
            words = board_answers.told(scored, submitted=True)
            assert number_line.said(grid.value(target)) not in words.split(), words
            assert "not there" in words


@pytest.mark.parametrize("count", [2, 3, 4])
def test_every_choice_against_every_answer(count):
    options = [f"{n}/9" for n in range(1, count + 1)]
    for mode, sizes in (("choice", [1]), ("choices", range(1, count + 1))):
        sets = [list(c) for size in sizes for c in itertools.combinations(range(count), size)]
        for answer, chosen in itertools.product(sets, repeat=2):
            visual = {
                "kind": "exercise",
                "lines": ["?"],
                "options": options,
                "respond": {"mode": mode},
                "answer": {"chosen": answer},
            }
            assert visuals.problems(visual) == []
            scored = board_answers.FAMILIES[("exercise", mode)].score(visual, {"chosen": chosen})
            assert scored.right is (set(answer) == set(chosen))
            if scored.reported is not None:
                # A number given for a number: one chosen, one right.
                assert len(answer) == len(chosen) == 1
                fact = scored.reported
                assert (literal(fact["expression"]) == literal(fact["said"])) is scored.right
            # The options chosen are named, the right ones are not when they were not chosen.
            words = board_answers.told(scored, submitted=True)
            for index in set(answer) - set(chosen):
                assert f"({options[index]})" not in words


def test_the_rationales_reach_the_page_only_once_the_answer_is_right():
    opened = Open(QUESTION, str(uuid4()))
    for chosen, rationales in (([0], None), ([2], None), ([1], QUESTION["rationales"])):
        response = opened.read(answer_of(QUESTION, opened.revision, {"chosen": chosen}))
        scored = board_answers.FAMILIES[("exercise", "choice")].score(QUESTION, response.state)
        reply = json.loads(
            board_answers.reply(
                accepted=True, open_=not scored.right, review=opened.review(response, scored)
            )
        )
        assert reply.get("rationales") == rationales
        assert reply["accepted"] is True and reply["open"] is (not scored.right)


# --- Responses refused -------------------------------------------------------


def test_a_response_not_of_the_drawing_up_is_refused():
    revision = str(uuid4())
    opened = Open(LINE, revision)
    right = answer_of(LINE, revision, {"value": 0.75})
    cases = {
        "malformed": [
            None,
            "0.75",
            {**right, "state": {"value": "3/4"}},
            {**right, "state": {"value": 0.8}},
            {**right, "state": {"value": 2.5}},
            {**right, "state": {"chosen": [1]}},
            {**right, "said": "ya lo puse"},
            {**right, "revision": "r1"},
        ],
        "stale": [
            {**right, "revision": str(uuid4())},
            envelope(revision, "exercise", "choice", {"chosen": [0]}),
        ],
    }
    for reason, raws in cases.items():
        for raw in raws:
            with pytest.raises(Refused) as refused:
                opened.read(raw)
            assert refused.value.reason == reason, raw
    assert opened.read(right).state == {"value": 0.75}
    opened.closed = True
    with pytest.raises(Refused) as refused:
        opened.read(right)
    assert refused.value.reason == "closed"
    question = Open(QUESTION, revision)
    with pytest.raises(Refused):
        question.read(answer_of(QUESTION, revision, {"chosen": [3]}))


def test_a_response_is_told_once_until_it_changes():
    opened = Open(LINE, str(uuid4()))
    first = opened.read(answer_of(LINE, opened.revision, {"value": 0.5}, submitted=False))
    assert opened.tell(first) and not opened.tell(first)
    sent = opened.read(answer_of(LINE, opened.revision, {"value": 0.5}))
    assert opened.tell(sent)
    moved = opened.read(answer_of(LINE, opened.revision, {"value": 1}, submitted=False))
    assert opened.tell(moved)


# --- Families that need the platform -----------------------------------------


class FakeChecker:
    """Stands in for the platform's checker of typed answers."""

    def __init__(self, verdict):
        self.verdict = verdict
        self.asked = []

    async def check_board(self, said, answers):
        self.asked.append((said, answers))
        return self.verdict


async def judge(visual, state, checker):
    if checker is None:
        return Scored(None, f"wrote {state['value']}", told="Nothing could check it.")
    right = await checker.check_board(str(state["value"]), [visual["answer"]["value"]])
    return Scored(
        right, f"wrote {state['value']}", told=None if right else "Write it as a fraction."
    )


async def vetted(visual, checker):
    return [] if visual["answer"]["value"] < 1 else ["answer.value: does not parse."]


@pytest.fixture
def judged(monkeypatch):
    family = Family(
        problems=number_line.POINT.problems,
        score=number_line.POINT.score,
        judge=judge,
        vetted=vetted,
    )
    monkeypatch.setitem(board_answers.FAMILIES, ("number_line", "point"), family)
    return family


async def test_a_family_that_needs_the_platform_is_judged_there(judged):
    opened = Open(LINE, str(uuid4()))
    response = opened.read(answer_of(LINE, opened.revision, {"value": 0.5}))
    checker = FakeChecker(False)
    scored = await opened.judged(response, checker)
    assert checker.asked == [("0.5", [0.75])]
    assert scored.right is False
    words = board_answers.told(scored, submitted=True)
    assert words.endswith("Tell them: Write it as a fraction.")
    assert (await opened.judged(response, None)).right is None
    # Its shape is still checked in code, before anything is asked.
    with pytest.raises(Refused):
        opened.read(answer_of(LINE, opened.revision, {"value": 0.8}))


async def test_an_answer_the_platform_cannot_take_is_not_shown(judged):
    show, takes = AsyncMock(return_value=True), frozenset(TAKES)
    bad = {**LINE, "answer": {"value": 1.5}}
    checker = FakeChecker(True)
    told = await present(bad, ScriptedGates(ALLOW), show, takes=takes, checker=checker)
    assert told == "Not shown: answer.value: does not parse."
    show.assert_not_awaited()
    # A screen that cannot take it never needs it vetted.
    assert await present(bad, ScriptedGates(ALLOW), show, checker=checker) == ANSWER_BY_VOICE


# --- The tutor ---------------------------------------------------------------


class AnswerScreen:
    """A board that takes answers: it draws what it is sent and keeps the student's answer."""

    def __init__(self, takes=TAKES):
        self.revision = str(uuid4())
        self.drawn = []
        self.answer = None
        self.refused = []
        self.takes = list(takes)

    async def exchange(self, request):
        applied = False
        if "refused" in request:
            self.refused.append(request["refused"])
            applied = True
        elif "replace" in request and request.get("expect") == self.revision:
            self.drawn.append(request["replace"])
            self.revision = str(uuid4())
            self.answer = None
            applied = True
        view = {"revision": self.revision, "scene": None, "point": None}
        if self.answer is not None:
            view["answer"] = self.answer
        return json.dumps(
            {"applied": applied, "view": view, "answers": self.takes, "exerciseOptions": True}
        )


def checks_in(tutor):
    return [
        item.output
        for item in tutor.chat_ctx.items
        if item.type == "function_call_output" and item.name == "check_answer"
    ]


@pytest.fixture(autouse=True)
def no_watch_for_a_missing_reply(monkeypatch):
    async def nothing(self, accepted_at):
        return None

    monkeypatch.setattr(Tutor, "_goes_on_if_nothing_is_heard", nothing)


async def drawn_for_an_answer(visual, language="en"):
    screen, session = AnswerScreen(), Session()
    right = AsyncMock()
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 12),
        show=AsyncMock(),
        board_exchange=screen.exchange,
        right=right,
        checker=ScriptedChecker(),
    )
    assert await hear(tutor, session, "Give me one to do on the board.")
    assert await tool(tutor, "show")(dict(visual)) == SHOWN
    return tutor, screen, session, right


async def press_done(tutor, session, payload):
    before = set(tutor._watches)
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        reply = json.loads(await tutor.board_answer(json.dumps(payload)))
        # The reply asked in the background; not the watch on a missing reply of a turn.
        await asyncio.gather(*(set(tutor._watches) - before))
    return reply


async def test_done_on_the_board_is_checked_in_code_and_answered():
    tutor, screen, session, right = await drawn_for_an_answer(LINE)
    (sent,) = screen.drawn
    assert leaks(sent) == [] and sent["respond"] == LINE["respond"]
    assert tutor._open_answer.revision == screen.revision

    reply = await press_done(tutor, session, answer_of(LINE, screen.revision, {"value": 1.25}))
    assert reply == {"accepted": True, "open": True}
    assert session.replies_to == [board_answers.SENT["en"]]
    (check,) = checks_in(tutor)
    assert "placed the point at 1.25 and sent it: the answer is not there" in check
    assert "0.75" not in check
    right.assert_not_awaited()

    reply = await press_done(tutor, session, answer_of(LINE, screen.revision, {"value": 0.75}))
    assert reply == {"accepted": True, "open": False}
    assert "placed the point at 0.75 and sent it: right" in checks_in(tutor)[-1]
    right.assert_awaited_once()
    # Answered right, the drawing takes no more.
    again = await press_done(tutor, session, answer_of(LINE, screen.revision, {"value": 0.75}))
    assert again == {"accepted": False, "open": False, "reason": "closed"}
    assert len(session.replies_to) == 2


async def test_done_for_another_drawing_or_a_bad_answer_changes_nothing():
    tutor, screen, session, _ = await drawn_for_an_answer(LINE)
    for payload, reason in (
        (answer_of(LINE, str(uuid4()), {"value": 0.75}), "stale"),
        (answer_of(LINE, screen.revision, {"value": 0.8}), "malformed"),
        (answer_of(LINE, screen.revision, {"value": 0.75}, submitted=False), "malformed"),
        ({"value": 0.75}, "malformed"),
    ):
        reply = await press_done(tutor, session, payload)
        assert reply == {"accepted": False, "open": True, "reason": reason}
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        reply = json.loads(await tutor.board_answer("{" * 5000))
    assert reply["reason"] == "malformed"
    assert checks_in(tutor) == [] and not hasattr(session, "replies_to")


async def test_done_with_nothing_up_to_answer_is_stale():
    tutor = Tutor(language="es", gates=ScriptedGates(), board_exchange=AnswerScreen().exchange)
    reply = json.loads(await tutor.board_answer(json.dumps(answer_of(LINE, str(uuid4()), {}))))
    assert reply == {"accepted": False, "open": False, "reason": "stale"}


async def test_ya_lo_puse_said_aloud_is_read_with_the_board():
    tutor, screen, session, right = await drawn_for_an_answer(QUESTION, language="es")
    screen.answer = answer_of(QUESTION, screen.revision, {"chosen": [0]}, submitted=False)
    assert await hear(tutor, session, "ya lo puse")
    (check,) = checks_in(tutor)
    assert "chose A (2/6) and has not sent it yet: the answer is not there" in check
    # The same answer is not told twice; a new one is, and right marks the screen.
    assert await hear(tutor, session, "¿está bien?")
    assert len(checks_in(tutor)) == 1
    screen.answer = answer_of(QUESTION, screen.revision, {"chosen": [1]}, submitted=False)
    message = llm.ChatMessage(role="user", content=["ya está"])
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=session):
        await tutor.on_user_turn_completed(llm.ChatContext.empty(), message)
    assert "chose B (3/4) and has not sent it yet: right" in checks_in(tutor)[-1]
    right.assert_awaited_once()
    # Recorded for the session's review, as the platform can work it out again.
    assert tutor.facts_of(message.id) == [{"expression": "3/4", "said": "3/4", "right": True}]


async def test_an_answer_the_board_cannot_be_holding_is_refused_and_the_page_told():
    tutor, screen, session, _ = await drawn_for_an_answer(LINE)
    for answer in (
        answer_of(LINE, screen.revision, {"value": 0.8}, submitted=False),
        answer_of(LINE, str(uuid4()), {"value": 0.75}, submitted=False),
    ):
        screen.answer = answer
        assert await hear(tutor, session, "ya lo puse")
    assert [refused["reason"] for refused in screen.refused] == ["malformed", "stale"]
    assert checks_in(tutor) == []


@pytest.mark.parametrize("takes,checker", [([], ScriptedChecker()), (TAKES, None)])
async def test_a_drawing_no_answer_can_be_checked_for_is_answered_by_voice(takes, checker):
    # A screen that takes no answer; or no checker, whose check_answer the
    # verdict joins the conversation as (LiveKit drops a call of no tool).
    screen, session = AnswerScreen(takes=takes), Session()
    tutor = Tutor(
        language="en",
        gates=ScriptedGates(*[ALLOW] * 4),
        show=AsyncMock(),
        board_exchange=screen.exchange,
        checker=checker,
    )
    assert await hear(tutor, session, "Another one.")
    assert await tool(tutor, "show")(dict(LINE)) == ANSWER_BY_VOICE
    (sent,) = screen.drawn
    assert "respond" not in sent and leaks(sent) == []
    assert tutor._open_answer is None


async def test_a_new_drawing_closes_the_answer_to_the_last():
    tutor, screen, session, _ = await drawn_for_an_answer(LINE)
    first = screen.revision
    assert await hear(tutor, session, "Another one.")
    assert (
        await tool(tutor, "show")({"kind": "number_line", "from": 0, "to": 5, "step": 1}) == SHOWN
    )
    assert tutor._open_answer is None
    reply = await press_done(tutor, session, answer_of(LINE, first, {"value": 0.75}))
    assert reply["reason"] == "stale"
