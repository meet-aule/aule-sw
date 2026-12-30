"""A standing notice of a first meeting (``notice``): the engine's mark comes
with its line, the screen is told before the line is said, and the line is
said all the same. Every line here is invented for the test."""

import json

from jsonschema import Draft202012Validator
from test_choices import REDIRECT, Gates, Session, say

from aule_agent import notice
from aule_agent.events import contracts_dir
from aule_agent.replies import REPLIES
from aule_agent.script import Line, lines_from
from aule_agent.tutor import Tutor

CONTRACT = contracts_dir() / "notice"
SCHEMA = json.loads((CONTRACT / "notice.v1.schema.json").read_text(encoding="utf-8"))
EXAMPLES = sorted((CONTRACT / "examples").glob("*.json"))
HELLO = "Synthetic greeting."
WHO = "Synthetic notice: I am an artificial intelligence, and your family gets a summary."
MAY = "Synthetic notice: you can pass, ask me to repeat or stop."
ASKS = "Synthetic question?"


class Card:
    """The page: the notices it was told of, in order with what was said."""

    def __init__(self, order: list[tuple[str, object]], *, fails: bool = False) -> None:
        self.order, self.fails = order, fails

    async def __call__(self, message: dict) -> None:
        if self.fails:
            raise RuntimeError("the room is gone")
        self.order.append(("notice", message))


def test_the_contracts_examples_are_notices_and_the_topic_is_the_one_it_names():
    assert EXAMPLES
    for example in EXAMPLES:
        Draft202012Validator(SCHEMA).validate(json.loads(example.read_text(encoding="utf-8")))
    Draft202012Validator(SCHEMA).validate(notice.message(WHO))
    assert notice.message(WHO) == {"text": WHO}
    readme = (contracts_dir() / "README.md").read_text(encoding="utf-8")
    assert f"`{notice.TOPIC}`" in readme


def test_the_engines_mark_comes_with_its_line_and_only_a_plain_true_is_one():
    lines = lines_from(
        [
            {"say": HELLO, "echoes": False},
            {"say": WHO, "echoes": False, "notice": True},
            {"say": MAY, "echoes": False, "notice": "true"},
            {"say": ASKS, "echoes": False, "notice": False},
        ]
    )

    assert [line.say for line in lines] == [HELLO, WHO, MAY, ASKS]
    assert [line.notice for line in lines] == [False, True, False, False]


async def test_the_screen_is_told_of_a_notice_before_it_is_said_and_it_is_said_all_the_same():
    order: list[tuple[str, object]] = []
    tutor = Tutor(language="es", gates=Gates(), notify=Card(order))

    await say(
        tutor,
        Session(order),
        (Line(HELLO), Line(WHO, notice=True), Line(MAY, notice=True), Line(ASKS)),
    )

    assert order == [
        ("said", HELLO),
        ("notice", {"text": WHO}),
        ("said", WHO),
        ("notice", {"text": MAY}),
        ("said", MAY),
        ("said", ASKS),
    ]
    for kind, what in order:
        if kind == "notice":
            Draft202012Validator(SCHEMA).validate(what)


async def test_a_notice_no_screen_can_be_told_of_is_still_said():
    lines = (Line(WHO, notice=True), Line(ASKS))
    # The message fails: the line is said, and is in the conversation as any other.
    order: list[tuple[str, object]] = []
    deaf = Card(order, fails=True)
    await say(Tutor(language="es", gates=Gates(), notify=deaf), Session(order), lines)
    assert order == [("said", WHO), ("said", ASKS)]
    # And with no screen to tell at all.
    order = []
    await say(Tutor(language="es", gates=Gates()), Session(order), lines)
    assert order == [("said", WHO), ("said", ASKS)]


async def test_a_notice_the_gate_stops_reaches_neither_the_voice_nor_the_screen():
    order: list[tuple[str, object]] = []
    gates = Gates(REDIRECT)
    tutor = Tutor(language="es", gates=gates, notify=Card(order))

    # One that may repeat the student's name is judged first, as any line that echoes.
    await say(tutor, Session(order), (Line(WHO, notice=True, echoes=True),))

    assert order == [("said", REPLIES["redirect"]["es"])]
    assert gates.spoken_texts == [WHO]
