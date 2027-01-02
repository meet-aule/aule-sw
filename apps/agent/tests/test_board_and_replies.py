"""Where what the board is owed, «Actualizar pizarra» and an answer that has to
be told right meet: each was made on its own. Every case here is invented."""

import asyncio
import json
from dataclasses import replace
from unittest.mock import AsyncMock, PropertyMock, patch

import pytest
from test_backing import Model, conversation, step, words
from test_board import Page, Screen, returned
from test_board_refresh import TIMES, Room, quick, tap  # noqa: F401
from test_checks import CHART, ORANGE, asked, calls_in, spoken, the_tutor_said
from test_review import CAKE, MISSING, reads, replying, reviewing
from test_told_right import notes_of
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, hear, tool
from test_written import (  # noqa: F401
    ADDED,
    ALIKE,
    CRATES,
    FIRST,
    SECOND,
    TEACH,
    WORDS,
    hears,
    no_wait,
)

from aule_agent.review import SOLVED
from aule_agent.tutor import _ANSWERING, SHOWN, OpenExercise, Tutor, _Owed
from aule_agent.written import ANOTHER

SUM = {"kind": "exercise", "lines": ["48 + 13 = ?"]}
NEXT = {"kind": "exercise", "lines": ["8 × 9 = ?"]}


async def at_the_board(page, **options):
    """A tutor in the student's first turn, before anything is drawn."""
    tutor = Tutor(
        language="es",
        gates=ScriptedGates(*[ALLOW] * 16),
        show=AsyncMock(),
        board_exchange=page.exchange,
        **options,
    )
    assert await hear(tutor, Session(), "Dame uno.")
    return tutor


async def asks(tutor, said):
    await tutor.update_chat_ctx(conversation(("user", "Dame uno."), ("assistant", said)))


# --- a tap while the board is owed something -------------------------------------


async def test_a_drawing_that_caught_up_is_not_sent_again():
    page = Page(reading=True)
    tutor = await at_the_board(page)
    assert await tool(tutor, "show")(dict(TIMES)) != SHOWN
    page.reading = False
    await tutor._read_board(tutor._turn)
    await tutor._settle_the_board(tutor._turn)
    assert page.drawn == [TIMES] and tutor._owed is None
    await asks(tutor, "¿Cuánto es 7 por 6?")

    assert await tap(tutor, Room(), page.revision) == "current"
    assert page.drawn == [TIMES]


# The screen that does not answer the read is sent nothing: the drawing is only owed.
@pytest.mark.parametrize("why", ["reading", "hidden", "away"])
async def test_a_tap_sends_the_drawing_owed_and_not_the_one_before(why):
    page = Page()
    tutor = await at_the_board(page)
    assert await tool(tutor, "show")(dict(SUM)) == SHOWN
    setattr(page, why, True)
    assert await hear(tutor, Session(), "Otro.")
    assert await tool(tutor, "show")(dict(TIMES)) != SHOWN
    assert tutor._owed is not None and page.drawn == [SUM]
    await asks(tutor, "¿Cuántos puntos hay en total?")
    setattr(page, why, False)

    assert await tap(tutor, Room(), page.revision) == "sent"
    assert page.drawn == [SUM, TIMES]
    # Nor is it sent once more by what was waiting for the screen.
    assert tutor._owed is None
    assert await tap(tutor, Room(), page.revision) == "current"


@pytest.mark.parametrize(
    ("posed", "said", "then"),
    [
        ("Exercise open.", "¿Cuánto es 8 por 9?", ("sent", [TIMES, NEXT], 0)),
        # Not taken by the platform, and asked with no number: code does not know what
        # it is about, and the model looks.
        (None, "¿Cómo lo harías?", ("asked", [TIMES], 1)),
    ],
)
async def test_a_drawing_on_its_way_off_the_board_is_not_sent_again(posed, said, then):
    page, room = Page(), Room()
    tutor = await at_the_board(page, checker=ScriptedChecker(posed=posed))
    assert await tool(tutor, "show")(dict(TIMES)) == SHOWN
    assert await hear(tutor, Session(), "Otro.")
    page.reading = True
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
        await tool(tutor, "pose_exercise")(
            {"expression": "8 * 9", "skill_id": "x", "form": "number"}
        )
    assert tutor._owed is not None and tutor._owed.drawn is None
    page.reading = False
    await asks(tutor, said)

    # The page came back without it: what goes up is what is asked now.
    state, drawn, replies = then
    assert await tap(tutor, room, "") == state
    assert page.drawn == drawn and room.asked == replies
    # The card took the place of the old drawing. The model may draw nothing, and the
    # old one is taken off before it is asked.
    assert tutor._owed is None and page.cleared == replies


class Far:
    """A page some way off: what it is asked arrives after ``there`` turns of the loop,
    and its answer to a change after ``back`` more. A look is answered at once."""

    def __init__(self, page, there, back):
        self.page, self.there, self.back = page, there, back

    async def exchange(self, request):
        await turns_of_the_loop(self.there)
        answer = await self.page.exchange(request)
        await turns_of_the_loop(1 if request.get("read") else self.back)
        return answer


# Two that wait for each other would wait for ever: seconds, for what takes none.
LIMIT = 10


async def turns_of_the_loop(some):
    for _ in range(some):
        await asyncio.sleep(0)


# The tutor looks at the screen in the background until it takes what it is owed. The tap
# may come at any point of that: before the look, with the drawing on its way, or with it
# up and the page's answer still to come.
@pytest.mark.parametrize("clear", [False, True])
@pytest.mark.parametrize(("there", "back"), [(1, 1), (4, 1), (1, 9)])
async def test_a_tap_at_any_point_of_the_tutors_own_delivery_sends_one(
    monkeypatch, there, back, clear
):
    ended = set()
    for before in range(24):
        page = Page()
        tutor = await at_the_board(page, checker=ScriptedChecker(posed="Exercise open."))
        if clear:
            assert await tool(tutor, "show")(dict(TIMES)) == SHOWN
            assert await hear(tutor, Session(), "Otro.")
        page.reading = True
        monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 0)
        with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
            if clear:
                await tool(tutor, "pose_exercise")(
                    {"expression": "8 * 9", "skill_id": "x", "form": "number"}
                )
            else:
                assert await tool(tutor, "show")(dict(TIMES)) != SHOWN
        assert tutor._owed is not None
        await asks(tutor, "¿Cuánto es 8 por 9?" if clear else "¿Cuánto es 7 por 6?")
        page.reading = False
        with patch.object(tutor, "_board", Far(page, there, back).exchange):
            async with asyncio.timeout(LIMIT):
                await turns_of_the_loop(before)
                answer = await tap(tutor, Room(), page.revision)
                await turns_of_the_loop(40)
        assert answer in ("sent", "current"), before
        assert page.drawn == ([TIMES, NEXT] if clear else [TIMES]), before
        assert page.up == (NEXT if clear else TIMES) and tutor._owed is None, before
        ended.add((answer, page.cleared))
    # Both ends were reached: the tap put it up, and it was up before the tap.
    assert len(ended) > 1


# Loaded again, the page gets the last drawing back by itself, and the student may tap at
# any point of that. Both send the same one.
@pytest.mark.parametrize(("there", "back"), [(1, 1), (4, 1), (1, 9)])
@pytest.mark.parametrize("first", ["the page", "the tap"])
async def test_a_tap_at_any_point_of_a_page_loaded_again_sends_one(monkeypatch, there, back, first):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 0)
    for after in range(24):
        page, room = Page(), Room()
        tutor = await at_the_board(page)
        assert await tool(tutor, "show")(dict(TIMES)) == SHOWN
        await asks(tutor, "¿Cuánto es 7 por 6?")
        page.load_again()

        async def taps(page=page, tutor=tutor, room=room):
            return await tap(tutor, room, page.revision if page.up else "")

        with (
            patch.object(tutor, "_board", Far(page, there, back).exchange),
            patch.object(Tutor, "session", new_callable=PropertyMock, return_value=room),
        ):
            async with asyncio.timeout(LIMIT):
                if first == "the page":
                    returned = asyncio.create_task(tutor.page_returned())
                    await turns_of_the_loop(after)
                    answer = await taps()
                    await returned
                else:
                    tapped = asyncio.create_task(taps())
                    await turns_of_the_loop(after)
                    await tutor.page_returned()
                    answer = await tapped
        assert answer in ("sent", "current"), after
        assert page.drawn == [TIMES, TIMES] and page.up == TIMES, after


async def test_bars_that_go_up_as_a_step_settle_what_was_owed():
    page = Screen()
    tutor = await at_the_board(page)
    assert tutor._turn.view is not None
    # The board was still to be cleared of the exercise before.
    tutor._owed = _Owed(tutor._turn, {"clear": True})
    await tool(tutor, "show")(
        {"kind": "fraction_bars", "fractions": [{"numerator": 3, "denominator": 8}]}
    )
    assert page.scene["rows"] == [[3, 8]] and tutor._owed is None
    await asks(tutor, "¿Cuántas partes de 3/8 están pintadas?")

    # With the revision it went up with, it is not sent again.
    sent = page.revision
    assert await tap(tutor, Room(), page.revision) == "current"
    assert page.revision == sent


# --- a chart owed, and a sum asked from one of its bars ----------------------------

MORE = "Si el Salón A leyera 2 libros más, ¿cuántos leería en total?"


@pytest.mark.parametrize(("line", "turn"), [(MORE, "Nueve"), (ORANGE, "Siete")])
async def test_what_is_asked_of_a_chart_that_is_not_up_is_left_to_the_model(line, turn):
    page = Page()
    checker = ScriptedChecker(judged="Correct.")
    tutor = await at_the_board(page, checker=checker)
    assert (await tool(tutor, "show")(CHART)).startswith(SHOWN)
    assert await hear(tutor, Session(), "Otro.")
    page.reading = True
    taller = {
        **CHART,
        "bars": [{"label": "Libros", "values": [7, 2]}],
    }
    assert not (await tool(tutor, "show")(taller)).startswith(SHOWN)
    await the_tutor_said(tutor, line)
    before = len(calls_in(tutor.chat_ctx))

    # Right over the chart owed, wrong over the one the board still has.
    await asked(tutor, Session(), Model("Cuéntame cómo lo pensaste."), turn)
    assert calls_in(tutor.chat_ctx)[before:] == []


# --- what has to be told, and the reply the button asks for ------------------------

EXERCISE = OpenExercise(3, "48 + 13")
STORY = "Había 15 globos y se reventaron 4. ¿Cuántos de los 15 globos quedan?"
BALLOONS = {"kind": "exercise", "lines": ["15 / 4"]}


async def test_the_reply_the_button_asks_for_has_no_answer_to_tell():
    page, room = Page(), Room()
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=EXERCISE, right=True)
    tutor = await at_the_board(page, checker=checker)
    assert await tool(tutor, "show")(dict(SUM)) == SHOWN
    await the_tutor_said(tutor, "¿Cuánto es 48 más 13?")
    told = f"¡Exacto! {STORY}"
    assert words(await asked(tutor, Session(), Model(told), "Sesenta y uno")) == told
    await the_tutor_said(tutor, told)

    assert await tap(tutor, room, page.revision) == "asked"
    _ANSWERING.set((tutor, tutor._turn))
    model = Model(BALLOONS, STORY)
    await step(tutor, model, tutor.chat_ctx.copy())
    assert await tool(tutor, "show")(BALLOONS) == SHOWN
    # Said as written: nothing before it, and not asked again.
    assert words(await step(tutor, model, tutor.chat_ctx.copy())) == STORY
    assert notes_of(model) == [False, False]


async def test_a_tap_leaves_the_answer_to_be_told_by_its_own_reply():
    page, room = Page(), Room()
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=EXERCISE, right=True)
    tutor = await at_the_board(page, checker=checker)
    await the_tutor_said(tutor, "¿Cuánto es 48 más 13?")
    model = Model(STORY, STORY)
    tapped = []

    async def taps_meanwhile(*args, **options):
        if not tapped:
            tapped.append(await tap(tutor, room, page.revision))
        async for chunk in Model.__call__(model, *args, **options):
            yield chunk

    said = words(await asked(tutor, Session(), taps_meanwhile, "Sesenta y uno"))
    assert tapped and said == f"{SOLVED['es']} {STORY}"


# --- a long reply with the verdict, the look at the board and the question -----------

VERDICT = "¡Muy bien, sesenta y uno es el resultado correcto!"
MIDDLE = (
    " Juntaste primero las unidades y después las decenas, paso a paso y sin saltarte "
    "ninguna de las que había."
)
LOOK = " Ahora mira la pizarra."
QUESTION = " ¿Cuánto es 8 por 9?"
LONG = VERDICT + MIDDLE + LOOK + QUESTION


async def answered_right(page):
    checker = ScriptedChecker(judged="Correct. Say so.", exercise=EXERCISE, right=True)
    tutor = await at_the_board(page, checker=checker)
    assert await tool(tutor, "show")(dict(SUM)) == SHOWN
    await the_tutor_said(tutor, "¿Cuánto es 48 más 13?")
    return tutor


async def test_a_long_reply_keeps_the_verdict_the_look_and_the_question():
    page = Page()
    tutor = await answered_right(page)
    model = Model(NEXT)
    await asked(tutor, Session(), model, "Sesenta y uno")
    _ANSWERING.set((tutor, tutor._turn))
    assert await tool(tutor, "show")(dict(NEXT)) == SHOWN
    model = Model(LONG)
    said = words(await step(tutor, model, tutor.chat_ctx.copy()))

    assert said == VERDICT + LOOK + QUESTION
    assert notes_of(model) == [False]
    # What was said and what is up are the same question for the button too.
    await the_tutor_said(tutor, said)
    assert await tap(tutor, Room(), page.revision) == "current"
    assert page.drawn == [SUM, NEXT]


async def test_a_drawing_still_owed_takes_the_look_and_never_the_verdict(monkeypatch):
    # The tutor's own looks at the screen are over at once.
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 0)
    page = Page()
    tutor = await answered_right(page)
    await asked(tutor, Session(), Model(NEXT), "Sesenta y uno")
    _ANSWERING.set((tutor, tutor._turn))
    page.reading = True
    assert await tool(tutor, "show")(dict(NEXT)) != SHOWN
    said = words(await step(tutor, Model(LONG, LONG), tutor.chat_ctx.copy()))
    assert said.startswith(VERDICT) and said.endswith(QUESTION)

    # Said with the sum already answered: the button reads what is asked now.
    await the_tutor_said(tutor, "¡Muy bien, 48 más 13 son 61!" + QUESTION)
    page.reading = False
    assert await tap(tutor, Room(), page.revision) == "sent"
    assert page.up == NEXT and tutor._owed is None


# --- a reply asked again to say that the answer is right -----------------------------


async def goes_on(tutor, room, *steps):
    """The reply to «Sesenta y uno», as LiveKit runs it: each step of the model, and the
    tools it calls, until one calls none. What that one said."""
    model = Model(*steps)
    chunks = await asked(tutor, room, model, "Sesenta y uno")
    _ANSWERING.set((tutor, tutor._turn))
    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=room):
        while calls := [
            call
            for chunk in chunks
            for call in getattr(getattr(chunk, "delta", None), "tool_calls", None) or ()
        ]:
            for call in calls:
                await tool(tutor, call.name)(json.loads(call.arguments))
            chunks = await step(tutor, model, tutor.chat_ctx.copy())
    assert model.steps == []
    return words(chunks), notes_of(model)


WITHOUT_IT = "Vamos con otro. ¿Cuánto es 8 por 9?"
WITH_IT = "¡Exacto! ¿Cuánto es 8 por 9?"


@pytest.mark.parametrize("up", [True, False])
@pytest.mark.parametrize(
    ("steps", "said"),
    [
        ((dict(NEXT), WITHOUT_IT, WITH_IT), WITH_IT),
        # Asked again, it calls for the same drawing once more, and still does not say it.
        ((dict(NEXT), WITHOUT_IT, dict(NEXT), WITHOUT_IT), f"{SOLVED['es']} {WITHOUT_IT}"),
    ],
)
async def test_a_reply_asked_again_to_tell_it_draws_once(monkeypatch, steps, said, up):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 0)
    page = Page()
    tutor = await answered_right(page)
    page.reading = not up
    heard, asked_again = await goes_on(tutor, Room(), *steps)

    assert heard == said and asked_again.count(True) == 1
    assert page.drawn == ([SUM, NEXT] if up else [SUM]) and page.cleared == 0
    # What the screen could not take is owed once, and goes up once.
    page.reading = False
    for _ in range(2):
        await tutor._read_board(tutor._turn)
        await tutor._settle_the_board(tutor._turn)
    assert page.drawn == [SUM, NEXT] and page.cleared == 0


@pytest.mark.parametrize("up", [True, False])
async def test_a_reply_asked_again_to_tell_it_clears_once(up):
    page, room = Page(), Room()
    tutor = await answered_right(page)
    page.reading = not up
    pose = {"expression": "8 * 9", "skill_id": "x", "form": "number"}
    model = Model(WITHOUT_IT, WITH_IT)
    # Posed in the reply, and again in the one asked in its place.
    model.before = [pose, pose]

    async def poses(*args, **options):
        await tool(tutor, "pose_exercise")(model.before.pop(0))
        async for chunk in Model.__call__(model, *args, **options):
            yield chunk

    assert words(await asked(tutor, room, poses, "Sesenta y uno")) == WITH_IT
    assert notes_of(model) == [False, True] and model.before == []
    page.reading = False
    for _ in range(2):
        await tutor._read_board(tutor._turn)
        await tutor._settle_the_board(tutor._turn)
    assert page.drawn == [SUM] and page.cleared == 1 and page.up is None


# --- over the exam, where each step has its own drawing -----------------------------

HELP = {"kind": "exercise", "lines": ["6 + 6 = ?"]}
OTHER = {"kind": "exercise", "lines": ["12 + 12 = ?"]}


@pytest.fixture
def looks_only_when_told(monkeypatch):
    # The tutor's own looks at the screen are over at once.
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_TRIES", 0)


async def the_screen_is_back(page, tutor):
    """The screen takes drawings again, and the tutor looks at it, twice."""
    page.reading = False
    for _ in range(2):
        await tutor._read_board(tutor._turn)
        await tutor._settle_the_board(tutor._turn)


async def draws(tutor, drawing):
    return await tool(tutor, "show")(dict(drawing))


def as_told(drawing):
    return json.dumps(drawing, ensure_ascii=False)


# Regression: #944. A drawing of the tutor's that the screen could not take went up over
# the next step of the exam, when that step has no drawing to take its place.
@pytest.mark.parametrize("when", ["same turn", "next turn"])
@pytest.mark.parametrize("busy", [False, True])
@pytest.mark.parametrize("own", [ALIKE.show, None])
async def test_a_drawing_still_owed_never_follows_the_one_of_the_next_step(
    looks_only_when_told, own, busy, when
):
    question = replace(CRATES, written=replace(WORDS, alike=replace(ALIKE, show=own)))
    page = Page(reading=True)
    tutor, sent, _ = reviewing(question, CAKE, board_exchange=page.exchange)
    await spoken(tutor, Session(), "dos docenas")
    assert await draws(tutor, HELP) != SHOWN
    assert tutor._owed.drawn == HELP

    page.reading = busy
    if when == "same turn":
        assert await replying(tutor, Model("¡Eso es, son 24!"), "dos docenas") == FIRST
    else:
        assert await hears(tutor, "24") == FIRST
    await the_screen_is_back(page, tutor)

    # One that the screen does not take is sent the way that needs no answer.
    assert page.drawn + sent == ([own] if own else [])
    assert page.cleared == (0 if own else 1)
    assert tutor._owed is None and tutor._drawn == own


# Regression: #944. The reply of the turn before was still drawing: refused at last, it
# left what was owed before it to go up again.
async def test_nor_does_one_that_was_on_its_way_as_the_exam_went_on(looks_only_when_told):
    page, on_its_way, lost = Page(reading=True), asyncio.Event(), asyncio.Event()

    async def exchange(request):
        if request.get("replace") == OTHER:
            on_its_way.set()
            await lost.wait()
            raise TimeoutError
        return await page.exchange(request)

    tutor, _, _ = reviewing(CRATES, CAKE, board_exchange=exchange)
    await spoken(tutor, Session(), "a ver")
    assert await draws(tutor, HELP) != SHOWN
    await spoken(tutor, Session(), "a ver")
    late = asyncio.create_task(draws(tutor, OTHER))
    await on_its_way.wait()
    page.reading = False
    assert await hears(tutor, "24") == FIRST
    lost.set()
    assert await late != SHOWN

    await the_screen_is_back(page, tutor)
    assert page.drawn == [ALIKE.show] and tutor._owed is None


async def test_what_is_owed_for_the_same_question_goes_up_beside_its_hint(looks_only_when_told):
    page = Page(reading=True)
    tutor, _, _ = reviewing(CRATES, CAKE, board_exchange=page.exchange)
    await spoken(tutor, Session(), "a ver")
    assert await draws(tutor, HELP) != SHOWN

    page.reading = False
    assert await hears(tutor, "10") == ADDED
    assert page.drawn == [HELP] and tutor._owed is None


# Regression: #944. The tutor asked a smaller step of the one like it, whose text was taken
# off the board as that of another exercise.
async def test_a_smaller_step_leaves_the_drawing_of_the_one_at_hand():
    page = Page()
    checker = ScriptedChecker(posed="Exercise open.")
    tutor, _, _ = reviewing(CRATES, CAKE, checker=checker, board_exchange=page.exchange)
    assert await hears(tutor, "24") == FIRST
    await spoken(tutor, Session(), "a ver")

    with patch.object(Tutor, "session", new_callable=PropertyMock, return_value=Session()):
        await tool(tutor, "pose_exercise")(
            {"expression": "2 * 3", "skill_id": "x", "form": "number"}
        )

    assert checker.exercise.expression == "2 * 3"
    assert page.up == ALIKE.show and page.cleared == 0 and tutor._owed is None


async def test_the_model_is_told_of_the_drawing_that_is_up(looks_only_when_told):
    page = Page()
    tutor, _, _ = reviewing(CRATES, CAKE, board_exchange=page.exchange)
    assert await hears(tutor, "24") == FIRST
    page.reading = True
    await spoken(tutor, Session(), "a ver")
    assert await draws(tutor, HELP) != SHOWN

    # Only owed, its drawing is not on the board: that of the step is.
    told = await reads(tutor)
    assert page.up == ALIKE.show
    assert as_told(ALIKE.show) in told and as_told(HELP) not in told

    await the_screen_is_back(page, tutor)
    told = await reads(tutor)
    assert page.up == HELP
    assert as_told(HELP) in told and as_told(ALIKE.show) not in told


async def test_nor_is_it_told_of_one_that_the_step_has_to_take_off(looks_only_when_told):
    bare = replace(CRATES, written=replace(WORDS, alike=replace(ALIKE, show=None)))
    page = Page()
    tutor, _, _ = reviewing(bare, CAKE, board_exchange=page.exchange)
    await spoken(tutor, Session(), "a ver")
    assert await draws(tutor, OTHER) == SHOWN
    page.reading = True
    assert await hears(tutor, "24") == FIRST
    await spoken(tutor, Session(), "a ver")

    told = await reads(tutor)
    assert page.up == OTHER
    assert f'"{ALIKE.text}"' in told and "The board has this drawing" not in told

    await the_screen_is_back(page, tutor)
    assert page.up is None and page.cleared == 1
    # Drawn for the step at hand, one of the tutor's is not taken off at the next turn.
    assert await draws(tutor, HELP) == SHOWN
    await spoken(tutor, Session(), "a ver")
    assert page.up == HELP and page.cleared == 1


# Regression: #950. A tap on «Actualizar pizarra» put a card of what the tutor asked last
# over the drawing of the exam's step.
@pytest.mark.parametrize(
    ("answers", "said", "asks", "own"),
    [
        (["24"], "a ver", "Vamos por partes. ¿Cuánto es 2 por 3?", ALIKE.show),
        (["24", "15"], "a ver", "¿Cuánto es 2 por 3?", TEACH.show),
        # The number of the next question is not one of the drawing's.
        (["24", "15", "15"], "No.", "Bueno. ¿Vamos con la pregunta 8?", TEACH.show_truth),
    ],
)
async def test_the_button_leaves_the_drawing_of_the_exams_step(answers, said, asks, own):
    page, room = Page(), Room()
    tutor, _, _ = reviewing(CRATES, MISSING, board_exchange=page.exchange)
    for answer in answers:
        await hears(tutor, answer)
    await spoken(tutor, Session(), said)
    await tutor.update_chat_ctx(conversation(("user", said), ("assistant", asks)))
    drawn = list(page.drawn)
    assert page.up == own

    assert await tap(tutor, room, page.revision) == "current"
    assert page.up == own and page.drawn == drawn
    # A page that lost it gets that one back.
    page.load_again()
    assert await tap(tutor, room) == "sent"
    assert page.up == own and page.drawn == [*drawn, own] and room.asked == 0


# Regression: #936 met #944. What the board is set for became a question and its step, and
# was compared with the question alone: over the exam no drawing came back.
@pytest.mark.parametrize(
    ("turns", "up"),
    [
        ((("24", FIRST),), ALIKE.show),
        ((("24", FIRST), ("5 por 3, 15 lápices", SECOND)), TEACH.show),
    ],
)
async def test_a_page_loaded_again_gets_the_drawing_of_the_step_at_hand(turns, up):
    page = Page()
    tutor, _, _ = reviewing(CRATES, CAKE, board_exchange=page.exchange)
    for said, reply in turns:
        assert await hears(tutor, said) == reply
    before = list(page.drawn)
    assert page.up == up and tutor._review.at == 0

    page.load_again()
    await returned(tutor)
    # That one alone, and not the question's nor the step's before it.
    assert page.up == up and page.drawn == [*before, up]


async def test_nor_does_one_come_back_that_the_step_has_to_take_off(monkeypatch):
    # As many tries as the board is given while they read, one after the other.
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_SECONDS", 0)
    bare = replace(CRATES, written=replace(WORDS, alike=replace(ALIKE, show=None)))
    page = Page()
    tutor, _, _ = reviewing(bare, CAKE, board_exchange=page.exchange)
    await spoken(tutor, Session(), "a ver")
    assert await draws(tutor, HELP) == SHOWN
    page.reading = True
    assert await hears(tutor, "24") == FIRST
    assert tutor._owed.step and tutor._owed.drawn is None and tutor._sent.drawn == HELP

    page.load_again()
    await returned(tutor)
    assert page.up is None and page.drawn == [HELP]


# A right answer is told right once: in a session over the exam by the review's own line,
# or in the reply to a doubt, by the tutor or by the line of any other session before it.
@pytest.mark.parametrize("said", ["24", "4 por 6 son 24."])
async def test_a_right_answer_of_the_exam_is_told_by_its_own_line_alone(said):
    tutor, _, marked = reviewing(CRATES, CAKE, checker=ScriptedChecker())
    assert await hears(tutor, said) == FIRST
    assert SOLVED["es"] not in FIRST and len(marked) == 1


@pytest.mark.parametrize(
    ("reply", "first"),
    [
        ("¡Eso es, son 24! Cada caja trae 6.", ""),
        # It is not asked again for not saying so: the line goes before it.
        ("Porque cada caja trae 6 lápices.", f"{SOLVED['es']} "),
    ],
)
async def test_after_a_doubt_a_right_answer_of_the_exam_is_told_once(reply, first):
    tutor, _, marked = reviewing(CRATES, CAKE, checker=ScriptedChecker())
    heard = await hears(tutor, "4 por 6 son 24, ¿por qué?", reply)
    assert heard.startswith(f"{first}{reply}") and len(marked) == 1
    assert await hears(tutor, "ah, ya") == f"{ANOTHER[0]} {ALIKE.text}"
    assert len(marked) == 1
