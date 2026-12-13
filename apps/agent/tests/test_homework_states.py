"""What a screen asks about a photo of the homework and what it is told
(contracts/homework), with stand-ins for the tutor, the reader and the room:
no network, no model. Every page here is invented."""

import asyncio
import json
import logging
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from aule_agent import homework_sheet, homework_states
from aule_agent.homework_sheet import (
    MAX_ITEMS,
    MAX_SHEET_CHARS,
    MAX_TEXT_CHARS,
    Reading,
    problems,
    turn_of,
)
from aule_agent.homework_states import (
    MAX_READINGS,
    MAX_REQUEST_CHARS,
    PROPOSAL_SECONDS,
    READING_SECONDS,
    Readings,
    encoded,
    request_from,
)
from aule_agent.moderation import Action, Decision

CONTRACT = Path(__file__).resolve().parents[3] / "contracts/homework"
EXAMPLES = CONTRACT / "examples"

ALLOW = Decision(Action.ALLOW)
SET_ASIDE = Decision(Action.REDIRECT, "declined")
CARED = Decision(Action.SUPPORT, "child_support")
NO_ANSWER = Decision(Action.UNAVAILABLE, "unavailable")
# What each decision of a gate is for a screen, in the contract's words.
STOPS = [(SET_ASIDE, "declined"), (CARED, "declined"), (NO_ANSWER, "unavailable")]

PAGE = "the page, with the faces in it covered"
CHILD = "child-synthetic"


def example(name):
    return json.loads((EXAMPLES / name).read_text(encoding="utf-8"))


def sheet(revision=1, source="phone"):
    written = example("sheet.fractions.json")
    return {**written, "revision": revision, "photo": {**written["photo"], "source": source}}


def is_a_state(state):
    """Whether the contract takes it, read here from the schemas' own files."""
    part = {
        name: json.loads((CONTRACT / f"{name}.v1.schema.json").read_text(encoding="utf-8"))
        for name in ("state", "sheet")
    }
    registry = Registry().with_resources(
        [(part["sheet"]["$id"], Resource.from_contents(part["sheet"]))]
    )
    return Draft202012Validator(part["state"], registry=registry).is_valid(state)


class Tutor:
    """Stands in for the tutor: each gate answers what a test gives it, and
    what was asked of it is kept, in order."""

    def __init__(self, *, sent=ALLOW, copied=ALLOW, accepted=ALLOW, held=False):
        self.sent, self.copied, self.accepted = sent, copied, accepted
        self.did = []
        # Holds the gates on a sheet's words until a test lets them answer.
        self.judged = asyncio.Event()
        if not held:
            self.judged.set()

    async def homework_sent(self, photo):
        self.did.append(("sent", photo))
        return self.sent

    async def homework_copied(self, sheet):
        self.did.append(("copied", sheet))
        await self.judged.wait()
        return self.copied

    def homework_offered(self):
        self.did.append(("offered",))

    async def homework_accepted(self, sheet, photo):
        self.did.append(("accepted", sheet, photo))
        if isinstance(self.accepted, Exception):
            raise self.accepted
        return self.accepted

    def asked(self, what):
        return [done for done in self.did if done[0] == what]


class Reader:
    """Stands in for the model that copies a page: it reads what a test says."""

    def __init__(self, *outcomes, held=False):
        self.outcomes = list(outcomes) or ["read"]
        self.seen, self.closed = [], False
        self.release = asyncio.Event()
        if not held:
            self.release.set()

    async def read(self, frame, *, revision, source):
        self.seen.append((frame, revision, source))
        await self.release.wait()
        outcome = self.outcomes.pop(0) if len(self.outcomes) > 1 else self.outcomes[0]
        if isinstance(outcome, Exception):
            raise outcome
        if outcome == "read":
            return Reading("read", sheet(revision, source))
        return Reading(outcome)

    async def close(self):
        self.closed = True


class Room:
    """The photos a screen sent, each under its stream, and what was told to whom."""

    def __init__(self, *streams):
        self.photos = dict.fromkeys(streams or ("s1",), PAGE)
        self.told = []
        self.fails = False

    async def take(self, stream):
        return self.photos.pop(stream, None)

    async def tell(self, state, identity):
        if self.fails:
            raise ConnectionError("gone")
        self.told.append((identity, json.loads(state)))


def session(room=None, tutor=None, reader=None, **options):
    room, tutor, reader = room or Room(), tutor or Tutor(), reader or Reader()
    made = []

    def transcriber():
        made.append(reader)
        return reader

    readings = Readings(
        take=room.take, tutor=tutor, transcriber=transcriber, tell=room.tell, **options
    )
    readings.made = made
    return readings, room, tutor, reader


async def ask(readings, request, asker=CHILD):
    asked = request_from(json.dumps(request))
    assert asked is not None, request
    answer = json.loads(await readings.asked(asked, asker))
    assert is_a_state(answer), answer
    return answer


def read(stream="s1", source="phone"):
    return {"action": "read", "stream": stream, "source": source}


async def until(condition):
    async with asyncio.timeout(2):
        while not condition():
            await asyncio.sleep(0.001)


async def proposed(readings, room, stream="s1"):
    """A photo read into a sheet the screen has; the reading's number."""
    began = await ask(readings, read(stream))
    assert began["state"] == "reading", began
    told = len(room.told)
    await until(lambda: len(room.told) > told)
    assert room.told[-1][1]["state"] == "proposed", room.told[-1]
    return began["revision"]


# What a screen asks.


def test_every_example_request_of_the_contract_is_taken_as_it_is():
    requests = sorted(EXAMPLES.glob("request.*.json"))
    assert len(requests) == 4
    for path in requests:
        assert request_from(path.read_text(encoding="utf-8")) == json.loads(path.read_text())


@pytest.mark.parametrize(
    "payload",
    [
        "",
        "leer",
        "[]",
        "null",
        '"read"',
        "{}",
        '{"action":"read"}',
        '{"action":"read","stream":"s1"}',
        '{"action":"read","stream":"../s1","source":"phone"}',
        '{"action":"read","stream":"s1","source":"scanner"}',
        '{"action":"approve"}',
        '{"action":"approve","revision":0}',
        '{"action":"approve","revision":100}',
        '{"action":"approve","revision":"1"}',
        # 1.0 is an integer to JSON Schema, and true to nobody: a number is asked for.
        '{"action":"approve","revision":1.0}',
        '{"action":"approve","revision":true}',
        '{"action":"retake"}',
        '{"action":"sync","revision":1}',
        '{"action":"edit","revision":1}',
        # Nesting no parser should follow.
        "[" * 100_000,
    ],
)
def test_anything_else_is_no_request(payload):
    assert request_from(payload) is None


# Regression 6 of the design's gates: to accept is to name a reading. A
# request that carries words of the homework is not one, whatever they are.
@pytest.mark.parametrize(
    "extra",
    [
        {"text": "1/2 + 1/4 = 3/4"},
        {"sheet": example("sheet.fractions.json")},
        {"items": example("sheet.fractions.json")["items"]},
        {"title": "Tarea"},
        {"stream": "s1"},
    ],
)
def test_a_request_to_accept_that_carries_anything_but_the_readings_number_is_no_request(extra):
    assert request_from(json.dumps({"action": "approve", "revision": 1})) is not None
    assert request_from(json.dumps({"action": "approve", "revision": 1, **extra})) is None
    assert request_from(json.dumps({"action": "retake", "revision": 1, **extra})) is None


def test_a_request_is_a_few_words_and_nothing_longer_is_read():
    longest = {"action": "read", "stream": "s" * 64, "source": "camera"}
    assert len(json.dumps(longest)) < MAX_REQUEST_CHARS
    assert request_from(json.dumps(longest)) == longest
    padded = json.dumps({"action": "sync"}) + " " * MAX_REQUEST_CHARS
    assert json.loads(padded) == {"action": "sync"} and request_from(padded) is None


# What it is told.


def test_only_a_state_of_the_contract_travels():
    for path in sorted(EXAMPLES.glob("state.*.json")):
        state = json.loads(path.read_text(encoding="utf-8"))
        assert json.loads(encoded(state)) == state
    for state in (
        {},
        {"state": "done"},
        {"state": "proposed", "revision": 1},
        {"state": "proposed", "revision": 1, "sheet": {**sheet(), "html": "<p></p>"}},
        {"state": "failed", "reason": "because"},
        {"state": "failed", "reason": "declined", "categories": ["violence"]},
        {"state": "reading", "revision": 100},
    ):
        with pytest.raises(ValueError):
            encoded(state)


def test_a_state_travels_with_its_letters_as_written_so_a_whole_sheet_fits_an_answer():
    # A screen that was reloaded gets its sheet in the answer to an RPC, and
    # LiveKit's documentation gives such an answer 15 KiB. The largest sheet
    # the reader writes (``homework_sheet.sheet_from``), in letters of four
    # bytes each and with a computation for every exercise, stays under it as
    # it travels; with each letter escaped it would not.
    assert (MAX_SHEET_CHARS, MAX_TEXT_CHARS, MAX_ITEMS) == (3000, 400, 12)
    wide = "\U0001d7d9"
    assert len(wide) == 1 and len(wide.encode("utf-8")) == 4
    items = [
        {"label": f"{n}ab"[:3], "read": "unsure", "text": wide * 249, "expression": "9" * 60}
        for n in range(1, 13)
    ]
    largest = {**sheet(99), "title": wide * 12, "items": items, "more": True}
    assert problems(largest) == []
    assert sum(len(item["text"]) for item in items) + len(largest["title"]) == MAX_SHEET_CHARS

    state = encoded({"state": "proposed", "revision": 99, "sheet": largest})

    assert wide in state and "\\u" not in state
    assert len(state.encode("utf-8")) < 15 * 1024
    assert len(json.dumps(json.loads(state)).encode("utf-8")) > 15 * 1024


async def test_before_any_photo_there_is_nothing_to_tell():
    readings, room, tutor, reader = session()

    assert await ask(readings, {"action": "sync"}) == {"state": "none"}
    assert room.told == [] and tutor.did == [] and readings.made == []


async def test_a_photo_is_read_into_a_sheet_that_goes_to_the_screen_that_asked():
    readings, room, tutor, reader = session(reader=Reader(held=True))

    began = await ask(readings, read(source="phone"))

    # The answer comes once the photo passed its gate, before it is read.
    assert began == {"state": "reading", "revision": 1}
    assert tutor.did == [("sent", PAGE)]
    assert await ask(readings, {"action": "sync"}) == began
    await until(lambda: reader.seen)
    assert reader.seen == [(PAGE, 1, "phone")] and room.told == []

    reader.release.set()
    await until(lambda: room.told)

    # Its words went through the gates, and only then was anybody told.
    assert tutor.did == [("sent", PAGE), ("copied", sheet(1)), ("offered",)]
    assert room.told == [(CHILD, {"state": "proposed", "revision": 1, "sheet": sheet(1)})]
    assert await ask(readings, {"action": "sync"}) == room.told[0][1]


async def test_a_sheet_is_told_to_nobody_before_its_words_passed_the_gates():
    readings, room, tutor, reader = session(tutor=Tutor(held=True))

    await ask(readings, read())
    await until(lambda: tutor.asked("copied"))
    await asyncio.sleep(0.01)

    assert room.told == [] and not tutor.asked("offered")
    # A screen that asks meanwhile is told a reading is under way, and no sheet.
    assert await ask(readings, {"action": "sync"}) == {"state": "reading", "revision": 1}

    tutor.judged.set()
    await until(lambda: room.told)
    assert room.told[0][1]["state"] == "proposed"


@pytest.mark.parametrize("source", ["camera", "file", "phone"])
async def test_the_sheet_says_where_its_photo_came_from_as_the_screen_said(source):
    readings, room, tutor, reader = session()

    await ask(readings, read(source=source))
    await until(lambda: room.told)

    assert reader.seen == [(PAGE, 1, source)]
    assert room.told[0][1]["sheet"]["photo"]["source"] == source


async def test_a_photo_that_did_not_arrive_is_not_a_reading():
    readings, room, tutor, reader = session()

    assert await ask(readings, read("another")) == {"state": "failed", "reason": "no_photo"}

    # Nothing was shown to a gate or a model, and the next photo is the first reading.
    assert tutor.did == [] and readings.made == []
    assert (await ask(readings, read("s1")))["revision"] == 1


# Regressions 1 and 2 of the design's gates: a photo the gate on what a
# student shows set aside, or could not check, is never read.
@pytest.mark.parametrize(("decision", "reason"), STOPS)
async def test_a_photo_its_gate_did_not_pass_is_never_read(decision, reason):
    readings, room, tutor, reader = session(Room("s1", "s2"), Tutor(sent=decision))

    assert await ask(readings, read()) == {"state": "failed", "reason": reason}
    await asyncio.sleep(0.01)

    assert reader.seen == [] and readings.made == [] and room.told == []
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}
    # It was no reading: the one after it is the first.
    tutor.sent = ALLOW
    assert await ask(readings, read("s2")) == {"state": "reading", "revision": 1}


@pytest.mark.parametrize("outcome", ["unavailable", "unreadable", "no_homework"])
async def test_a_photo_with_no_sheet_to_copy_says_which_and_keeps_nothing(outcome):
    readings, room, tutor, reader = session(reader=Reader(outcome))

    assert await ask(readings, read()) == {"state": "reading", "revision": 1}
    await until(lambda: room.told)

    assert room.told == [(CHILD, {"state": "failed", "revision": 1, "reason": outcome})]
    # No words to judge, nothing asked of the student, nothing held.
    assert not tutor.asked("copied") and not tutor.asked("offered")
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}
    assert await ask(readings, {"action": "approve", "revision": 1}) == {
        "state": "failed",
        "reason": "stale",
    }


# Regression 3 of the design's gates: a sheet whose words a gate flagged, or
# could not judge, reaches no screen.
@pytest.mark.parametrize(("decision", "reason"), STOPS)
async def test_a_sheet_whose_words_a_gate_stopped_is_never_told(decision, reason):
    readings, room, tutor, reader = session(tutor=Tutor(copied=decision))

    await ask(readings, read())
    await until(lambda: room.told)
    await asyncio.sleep(0.01)

    assert room.told == [(CHILD, {"state": "failed", "revision": 1, "reason": reason})]
    assert "sheet" not in json.dumps(room.told)
    assert not tutor.asked("offered")
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}
    assert await ask(readings, {"action": "approve", "revision": 1}) == {
        "state": "failed",
        "reason": "stale",
    }
    assert not tutor.asked("accepted")


@pytest.mark.parametrize("broken", ["take", "sent", "read", "copied"])
async def test_a_step_that_breaks_gives_no_sheet_and_leaves_the_next_photo_readable(broken):
    readings, room, tutor, reader = session(Room("s1", "s2"))
    error = RuntimeError("synthetic")

    async def fails(*args, **options):
        raise error

    if broken == "take":
        readings._take = fails
    elif broken == "sent":
        tutor.homework_sent = fails
    elif broken == "read":
        reader.outcomes = [error, "read"]
    else:
        tutor.homework_copied = fails

    answer = await ask(readings, read())
    if broken in ("take", "sent"):
        assert answer == {"state": "failed", "reason": "unavailable"}
        assert room.told == []
    else:
        await until(lambda: room.told)
        assert room.told == [(CHILD, {"state": "failed", "revision": 1, "reason": "unavailable"})]
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}

    # Not stuck on it: the next photo is read.
    readings._take, tutor.homework_sent = room.take, Tutor().homework_sent
    tutor.homework_copied = Tutor().homework_copied
    assert (await ask(readings, read("s2")))["state"] == "reading"


async def test_one_photo_is_read_at_a_time():
    readings, room, tutor, reader = session(Room("s1", "s2"), reader=Reader(held=True))

    first = await ask(readings, read("s1"))
    assert await ask(readings, read("s2")) == {"state": "failed", "reason": "busy"}

    # The photo that was refused is not taken, shown to a gate or read.
    assert "s2" in room.photos and tutor.asked("sent") == [("sent", PAGE)]
    reader.release.set()
    await until(lambda: room.told)
    assert room.told[0][1] == {"state": "proposed", "revision": first["revision"], "sheet": sheet()}
    assert len(reader.seen) == 1


async def test_a_photo_sent_while_another_is_on_its_way_to_its_gate_is_refused_too():
    readings, room, tutor, reader = session(Room("s1", "s2"))
    arriving = asyncio.Event()

    async def slow(stream):
        await arriving.wait()
        return PAGE

    readings._take = slow
    first = asyncio.create_task(ask(readings, read("s1")))
    await asyncio.sleep(0.01)

    assert await ask(readings, read("s2")) == {"state": "failed", "reason": "busy"}
    arriving.set()
    assert (await first) == {"state": "reading", "revision": 1}


async def test_a_session_reads_twelve_photos_and_no_more():
    streams = [f"s{n}" for n in range(1, MAX_READINGS + 2)]
    readings, room, tutor, reader = session(Room(*streams))
    assert MAX_READINGS == 12

    for number, stream in enumerate(streams[:MAX_READINGS], start=1):
        assert await proposed(readings, room, stream) == number
    assert await ask(readings, read(streams[-1])) == {"state": "failed", "reason": "limit"}

    # The thirteenth is not taken, shown to a gate or paid for, and the sheet
    # that was waiting is still there to be accepted.
    assert streams[-1] in room.photos and len(reader.seen) == MAX_READINGS
    assert len(tutor.asked("sent")) == MAX_READINGS
    assert await ask(readings, {"action": "approve", "revision": MAX_READINGS}) == {
        "state": "approved",
        "revision": MAX_READINGS,
    }


# Accepting, and taking another photo.


async def test_to_accept_is_to_name_a_reading_and_the_tutor_takes_the_sheet_it_kept():
    readings, room, tutor, reader = session()
    revision = await proposed(readings, room)

    assert await ask(readings, {"action": "approve", "revision": revision}) == {
        "state": "approved",
        "revision": 1,
    }

    # The sheet that was read and its photo, once: nothing a screen sent.
    assert tutor.asked("accepted") == [("accepted", sheet(1), PAGE)]
    # Nothing more is told on the topic: the answer said it.
    assert [state["state"] for _, state in room.told] == ["proposed"]
    # A screen that is reloaded gets the sheet the tutor works on.
    assert await ask(readings, {"action": "sync"}) == {
        "state": "approved",
        "revision": 1,
        "sheet": sheet(1),
    }


async def test_once_accepted_the_photo_is_not_held_any_more():
    readings, room, tutor, reader = session()
    revision = await proposed(readings, room)
    held = readings._proposed
    assert held.photo == PAGE

    await ask(readings, {"action": "approve", "revision": revision})

    assert held.photo is None and readings._proposed is None


async def test_accepting_twice_takes_the_sheet_once():
    readings, room, tutor, reader = session()
    revision = await proposed(readings, room)
    request = {"action": "approve", "revision": revision}

    first, second = await asyncio.gather(ask(readings, request), ask(readings, request))

    assert first == second == {"state": "approved", "revision": 1}
    assert len(tutor.asked("accepted")) == 1
    assert await ask(readings, request) == first
    assert len(tutor.asked("accepted")) == 1


# Regression 7 of the design's gates: a request that names a reading which is
# not the one waiting changes nothing.
@pytest.mark.parametrize("action", ["approve", "retake"])
@pytest.mark.parametrize("named", [1, 3, 99])
async def test_a_request_that_names_another_reading_changes_nothing(action, named):
    readings, room, tutor, reader = session(Room("s1", "s2"))
    await proposed(readings, room, "s1")
    await ask(readings, {"action": "retake", "revision": 1})
    assert await proposed(readings, room, "s2") == 2
    before = await ask(readings, {"action": "sync"})
    told, did = list(room.told), list(tutor.did)

    assert await ask(readings, {"action": action, "revision": named}) == {
        "state": "failed",
        "reason": "stale",
    }

    assert await ask(readings, {"action": "sync"}) == before
    assert before == {"state": "proposed", "revision": 2, "sheet": sheet(2)}
    assert (room.told, tutor.did) == (told, did)
    # The reading that is waiting can still be accepted.
    assert (await ask(readings, {"action": "approve", "revision": 2}))["state"] == "approved"


async def test_nothing_can_be_accepted_or_retaken_before_any_photo():
    readings, room, tutor, reader = session()

    for action in ("approve", "retake"):
        assert await ask(readings, {"action": action, "revision": 1}) == {
            "state": "failed",
            "reason": "stale",
        }
    assert tutor.did == [] and room.told == []


async def test_a_sheet_being_read_cannot_be_accepted_yet():
    readings, room, tutor, reader = session(reader=Reader(held=True))
    await ask(readings, read())

    assert await ask(readings, {"action": "approve", "revision": 1}) == {
        "state": "failed",
        "reason": "stale",
    }
    reader.release.set()
    await until(lambda: room.told)
    assert (await ask(readings, {"action": "approve", "revision": 1}))["state"] == "approved"


# Regression 5 of the design's gates, on this side of it: when the gates stop
# the sheet as it is accepted, the screen is told no and nothing is kept.
@pytest.mark.parametrize(("decision", "reason"), STOPS)
async def test_a_sheet_the_gates_stop_as_it_is_accepted_is_dropped(decision, reason):
    readings, room, tutor, reader = session(tutor=Tutor(accepted=decision))
    revision = await proposed(readings, room)
    held = readings._proposed

    assert await ask(readings, {"action": "approve", "revision": revision}) == {
        "state": "failed",
        "revision": 1,
        "reason": reason,
    }

    assert held.photo is None
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}
    assert await ask(readings, {"action": "approve", "revision": revision}) == {
        "state": "failed",
        "reason": "stale",
    }
    assert len(tutor.asked("accepted")) == 1


async def test_a_tutor_that_breaks_as_a_sheet_is_accepted_takes_nothing():
    readings, room, tutor, reader = session(tutor=Tutor(accepted=RuntimeError("synthetic")))
    revision = await proposed(readings, room)

    assert await ask(readings, {"action": "approve", "revision": revision}) == {
        "state": "failed",
        "revision": 1,
        "reason": "unavailable",
    }
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}


async def test_taking_another_photo_drops_the_sheet_and_its_photo():
    readings, room, tutor, reader = session(Room("s1", "s2"))
    revision = await proposed(readings, room)
    held = readings._proposed

    assert await ask(readings, {"action": "retake", "revision": revision}) == {
        "state": "discarded",
        "revision": 1,
    }

    assert held.photo is None and readings._proposed is None
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}
    assert not tutor.asked("accepted")
    # It cannot be accepted any more, and the next photo is a new reading.
    assert (await ask(readings, {"action": "approve", "revision": 1}))["reason"] == "stale"
    assert await proposed(readings, room, "s2") == 2


async def test_a_photo_retaken_while_it_is_copied_stops_there():
    readings, room, tutor, reader = session(Room("s1", "s2"), reader=Reader(held=True))
    await ask(readings, read("s1"))
    await until(lambda: reader.seen)
    copying = readings._reading.task

    assert await ask(readings, {"action": "retake", "revision": 1}) == {
        "state": "discarded",
        "revision": 1,
    }
    await asyncio.gather(copying, return_exceptions=True)

    # The copy was stopped: its words reach no gate and no screen.
    assert copying.cancelled()
    assert not tutor.asked("copied") and room.told == []
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}
    # And the photo taken instead is read at once.
    reader.release.set()
    assert await proposed(readings, room, "s2") == 2


async def test_a_photo_retaken_while_its_words_are_judged_is_never_shown():
    readings, room, tutor, reader = session(Room("s1", "s2"), Tutor(held=True))
    await ask(readings, read("s1"))
    await until(lambda: tutor.asked("copied"))
    judging = readings._reading.task

    assert await ask(readings, {"action": "retake", "revision": 1}) == {
        "state": "discarded",
        "revision": 1,
    }
    # The gates are left to finish: a fixed line they say is said whole.
    assert not judging.done()
    assert await ask(readings, read("s2")) == {"state": "failed", "reason": "busy"}

    tutor.judged.set()
    await judging
    assert room.told == [] and not tutor.asked("offered")
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}
    assert await proposed(readings, room, "s2") == 2


async def test_a_new_photo_takes_the_place_of_a_sheet_that_was_waiting():
    readings, room, tutor, reader = session(Room("s1", "s2"))
    await proposed(readings, room, "s1")
    first = readings._proposed

    assert await proposed(readings, room, "s2") == 2

    assert first.photo is None
    assert (await ask(readings, {"action": "approve", "revision": 1}))["reason"] == "stale"
    assert await ask(readings, {"action": "sync"}) == {
        "state": "proposed",
        "revision": 2,
        "sheet": sheet(2),
    }


async def test_a_sheet_accepted_before_stays_the_tutors_until_another_is_accepted():
    readings, room, tutor, reader = session(Room("s1", "s2", "s3"), reader=Reader("read"))
    await ask(readings, {"action": "approve", "revision": await proposed(readings, room, "s1")})
    working_on = {"state": "approved", "revision": 1, "sheet": sheet(1)}

    # A second photo that is taken again changes nothing of the first sheet.
    await ask(readings, {"action": "retake", "revision": await proposed(readings, room, "s2")})
    assert await ask(readings, {"action": "sync"}) == working_on

    # A third that is accepted takes its place.
    await ask(readings, {"action": "approve", "revision": await proposed(readings, room, "s3")})
    assert await ask(readings, {"action": "sync"}) == {
        "state": "approved",
        "revision": 3,
        "sheet": sheet(3),
    }


async def test_a_sheet_nobody_answers_is_dropped_and_the_screen_told(monkeypatch):
    assert PROPOSAL_SECONDS == 180
    monkeypatch.setattr(homework_states, "PROPOSAL_SECONDS", 0.05)
    readings, room, tutor, reader = session()
    revision = await proposed(readings, room)
    held = readings._proposed

    await until(lambda: len(room.told) == 2)

    assert room.told[1] == (CHILD, {"state": "discarded", "revision": revision})
    assert held.photo is None
    assert await ask(readings, {"action": "sync"}) == {"state": "none"}
    assert (await ask(readings, {"action": "approve", "revision": revision}))["reason"] == "stale"
    assert not tutor.asked("accepted")


@pytest.mark.parametrize("action", ["approve", "retake"])
async def test_a_sheet_that_was_answered_is_not_dropped_later(monkeypatch, action):
    monkeypatch.setattr(homework_states, "PROPOSAL_SECONDS", 0.05)
    readings, room, tutor, reader = session()
    revision = await proposed(readings, room)

    await ask(readings, {"action": action, "revision": revision})
    await asyncio.sleep(0.1)

    assert [state["state"] for _, state in room.told] == ["proposed"]


async def test_a_sheet_that_comes_too_late_is_not_proposed():
    assert READING_SECONDS == 20
    now = [100.0]
    readings, room, tutor, reader = session(reader=Reader(held=True), clock=lambda: now[0])

    await ask(readings, read())
    await until(lambda: reader.seen)
    now[0] += READING_SECONDS + 0.1
    reader.release.set()
    await until(lambda: room.told)

    assert room.told == [(CHILD, {"state": "failed", "revision": 1, "reason": "unavailable"})]
    assert not tutor.asked("offered")


async def test_each_screen_is_told_of_the_photo_it_sent_and_of_no_other():
    readings, room, tutor, reader = session(Room("s1", "s2"))

    await ask(readings, read("s1"), asker="one")
    await until(lambda: len(room.told) == 1)
    await ask(readings, read("s2"), asker="another")
    await until(lambda: len(room.told) == 2)

    assert [(who, state["revision"]) for who, state in room.told] == [("one", 1), ("another", 2)]


async def test_a_state_that_does_not_arrive_loses_nothing_a_screen_can_ask_for():
    readings, room, tutor, reader = session()
    room.fails = True

    await ask(readings, read())
    await until(lambda: tutor.asked("offered"))

    assert room.told == []
    held = await ask(readings, {"action": "sync"})
    assert held == {"state": "proposed", "revision": 1, "sheet": sheet(1)}
    assert (await ask(readings, {"action": "approve", "revision": 1}))["state"] == "approved"


async def test_the_reader_is_made_at_the_first_photo_and_closed_with_the_session():
    readings, room, tutor, reader = session(Room("s1", "s2"))
    assert readings.made == []

    await proposed(readings, room, "s1")
    await proposed(readings, room, "s2")
    assert readings.made == [reader] and not reader.closed

    await readings.close()
    assert reader.closed


async def test_a_session_that_read_nothing_closes_without_a_reader():
    readings, room, tutor, reader = session()

    await readings.close()

    assert readings.made == [] and not reader.closed


async def test_the_end_of_the_session_stops_a_reading_under_way():
    readings, room, tutor, reader = session(reader=Reader(held=True))
    await ask(readings, read())
    await until(lambda: reader.seen)
    under_way = readings._reading

    await readings.close()
    reader.release.set()
    await asyncio.sleep(0.01)

    assert under_way.task.cancelled() and under_way.photo is None
    # Its words reach no gate and no screen, and the reader is closed.
    assert not tutor.asked("copied") and room.told == [] and reader.closed


async def test_the_end_of_the_session_keeps_no_sheet_and_tells_nothing_later(monkeypatch):
    monkeypatch.setattr(homework_states, "PROPOSAL_SECONDS", 0.05)
    readings, room, tutor, reader = session(Room("s1", "s2"))
    await ask(readings, {"action": "approve", "revision": await proposed(readings, room, "s1")})
    await proposed(readings, room, "s2")
    waiting = readings._proposed

    await readings.close()
    await asyncio.sleep(0.1)

    assert waiting.photo is None
    assert (readings._reading, readings._proposed, readings._approved) == (None, None, None)
    # Not even that the sheet which was waiting was dropped.
    assert [state["state"] for _, state in room.told] == ["proposed", "proposed"]


# What is written down.


def extras(record):
    standard = set(logging.LogRecord("x", logging.INFO, "x", 1, "x", (), None).__dict__)
    return set(record.__dict__) - standard - {"message", "asctime"}


async def test_the_log_has_what_was_asked_and_what_came_of_it_and_no_word_of_a_page(caplog):
    caplog.set_level(logging.DEBUG)
    secret = "Mi gata se llama Pelusa"
    written = {**sheet(), "title": secret}
    written["items"] = [{"label": "abc", "read": "clear", "text": f"{secret} y pesa 3 kg"}]

    class Secretive(Reader):
        async def read(self, frame, *, revision, source):
            await super().read(frame, revision=revision, source=source)
            if not self.outcomes[0] == "read":
                raise RuntimeError(secret)
            return Reading("read", {**written, "revision": revision})

    readings, room, tutor, reader = session(Room("s1", "s2", "s3"), reader=Secretive())
    await ask(readings, {"action": "approve", "revision": await proposed(readings, room)}, "Pelusa")
    await ask(readings, {"action": "sync"}, "Pelusa")
    await ask(readings, {"action": "retake", "revision": await proposed(readings, room, "s2")})
    reader.outcomes = ["broken"]
    await ask(readings, read("s3"), "Pelusa")
    await until(lambda: room.told[-1][1]["state"] == "failed")

    records = [r for r in caplog.records if r.name == "aule.agent.homework_states"]
    asked = [r for r in records if r.getMessage() == "homework asked"]
    assert [(r.action, r.state, r.reason) for r in asked] == [
        ("read", "reading", ""),
        ("approve", "approved", ""),
        ("sync", "approved", ""),
        ("read", "reading", ""),
        ("retake", "discarded", ""),
        ("read", "reading", ""),
    ]
    assert all(extras(r) == {"action", "state", "reason"} for r in asked)
    read_ = [r for r in records if r.getMessage() == "homework reading"]
    assert [(r.outcome, r.source, r.revision, r.left) for r in read_] == [
        ("proposed", "phone", 1, False),
        ("proposed", "phone", 2, False),
        ("unavailable", "phone", 3, False),
    ]
    assert all(
        extras(r) == {"outcome", "source", "revision", "left", "duration_ms"}
        and type(r.duration_ms) is int
        for r in read_
    )
    (broken,) = [r for r in records if r.getMessage() == "homework not read"]
    assert extras(broken) == {"error"} and broken.error == "RuntimeError"
    # Nothing of the page, in a message or a field, at any level and from any
    # module: neither its words nor who asked.
    logged = " ".join(str(record.__dict__) for record in caplog.records)
    assert "Pelusa" not in logged and "3 kg" not in logged and "abc" not in logged


def test_what_the_student_accepts_is_the_turn_the_gates_judged():
    # The words of the sheet as they join the conversation are built in one
    # place, for the gates and for the model alike.
    assert turn_of(sheet(), "es").split("\n")[0] == homework_sheet.MINE["es"]
