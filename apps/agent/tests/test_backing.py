"""What a reply says that the session must back (``backing``): the table of
claims, the one way they are resolved, and the tutor that asks a reply again
or leaves out what the session does not back. Every case here is invented."""

import asyncio
import json
from unittest.mock import AsyncMock, patch

import pytest
from livekit.agents import Agent, ModelSettings, llm
from livekit.agents.types import NOT_GIVEN
from test_board import Screen
from test_pace import pace
from test_tutor import ALLOW, ScriptedGates, Session, hear, tool

from aule_agent import backing
from aule_agent.backing import STILL_OPEN, Again, State, resolve
from aule_agent.prompts import response_language
from aule_agent.providers import REQUEST
from aule_agent.replies import MEANWHILE, REPLIES, reply
from aule_agent.tutor import SHOWN, Tutor

# Invented lines of a lesson on reading the time: the tutor asks to look at a
# clock that is not on the board.
LOOK = "Vamos a mirar las agujas del reloj. ¿Qué ves en el centro de la esfera?"
ANY_MARK = "¿Ves algún número escrito arriba de todo?"
CLOCK = {"kind": "clock", "title": "¿Qué hora es?", "hour": 3}
# Minutes into a long session, the student answers and the tutor sums up the
# day and signs off by itself.
ANSWER = "Es la más chiquita."
SIGNED_OFF = (
    "¡Bien hecho, Gonzalo! Esa es la que avanza más despacio. "
    "Por hoy repasaste muy bien el reloj. ¡Nos vemos la próxima vez!"
)
CONFIRMED = "¡Bien hecho, Gonzalo! Esa es la que avanza más despacio."
GOES_ON = "¡Bien hecho, Gonzalo! Ahora prueba tú: ¿qué hora marca si la corta apunta al cuatro?"

SCREEN = State(screen=True, tools=frozenset({"show"}))
CHOSEN_SHOW = {"type": "function", "function": {"name": "show"}}


@pytest.fixture(autouse=True)
def no_waiting_for_a_missing_reply(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)


# --- the table ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("said", "showing", "unbacked"),
    [
        (LOOK, None, True),
        (LOOK, "exercise", True),
        (LOOK, "clock", False),
        # A diagram drawn by parts may show anything.
        (LOOK, "diagram", False),
        (ANY_MARK, None, True),
        (ANY_MARK, "clock", False),
        ("Fíjate en la recta numérica: ¿dónde está el siete?", "fraction_bars", True),
        ("Fíjate en la recta numérica: ¿dónde está el siete?", "number_line", False),
        # A board's own scene shows what it is.
        ("Mira las barras: ¿cuántas partes están pintadas?", "bars", False),
        ("Mira el modelo de barras.", "bar_model", False),
        ("Mira el modelo de barras.", "fraction_bars", True),
        # A plot shows a graph, its bars and its own kinds; a bar chart is no pictograph.
        ("Mira el gráfico: ¿qué día leyeron más?", "plot", False),
        ("Mira las barras del gráfico.", "plot", False),
        ("Observa el pictograma: ¿cuántas manzanas hay?", "plot", False),
        ("Observa el pictograma: ¿cuántas manzanas hay?", "bar_chart", True),
        ("Look at the line graph. When was it warmest?", "plot", False),
        ("Look at the dot plot.", "number_line", True),
        ("Look at the long division.", "long_division", False),
        ("Look at the long division.", "column_operation", True),
        ("Look at the number line. Where is seven?", None, True),
        ("Can you see the two hands of the clock?", "clock", False),
        ("What do you see on the screen?", "table", False),
        ("Point to the longer side of the rectangle.", "perimeter", False),
        # No look at the screen.
        ("Mira, cuando sumas, juntas todo. ¿Cuánto es tres más dos?", None, False),
        ("Fíjate bien: si tienes tres y te dan dos, ¿cuántas tienes?", None, False),
        ("¿Ves? No era tan difícil.", None, False),
        ("Mira tu cuaderno y dime qué escribiste.", None, False),
        ("¿Qué ves en tu casa que tenga forma de círculo?", None, False),
        ("Imagina un reloj grande: ¿qué ves en él?", None, False),
        ("Look, the answer is not seven. Can you try again?", None, False),
        ("Do you see why that works?", None, False),
        ("Look at your notebook and read me the first line.", None, False),
    ],
)
def test_a_look_at_the_screen_is_backed_by_a_drawing_that_shows_what_it_names(
    said, showing, unbacked
):
    state = State(showing=showing, screen=True)

    found = backing.unbacked(said, state)

    assert [claim.name for claim, _ in found] == (["look"] if unbacked else [])
    # Without a screen to look at, or while the student shows their own work, no
    # look is the screen's to back.
    assert backing.unbacked(said, State(showing=showing)) == []


def test_a_look_at_nothing_is_asked_again_to_draw_it_with_its_values():
    again = resolve(LOOK, SCREEN, asked_again=False)

    assert isinstance(again, Again)
    assert (again.claim, again.tool) == ("look", "show")
    assert "look at a clock" in again.note and "show(kind=clock)" in again.note
    assert "a clock at the time being read" in again.note
    # A look that names nothing is drawn as what the reply is about.
    unnamed = resolve(ANY_MARK, SCREEN, asked_again=False)
    assert isinstance(unnamed, Again) and "look at something" in unnamed.note


def test_a_look_that_cannot_be_drawn_now_is_left_out_and_never_asked_twice():
    # Asked again once already, or with no drawing possible this turn (the
    # board took one, or tools are off): its sentences are not said.
    for state, asked_again in ((SCREEN, True), (State(screen=True), False)):
        assert resolve(f"Muy bien. {LOOK}", state, asked_again=asked_again) == "Muy bien."
        assert resolve(LOOK, state, asked_again=asked_again) == ""


@pytest.mark.parametrize("closing", [False, True])
def test_a_goodbye_is_backed_only_by_a_session_that_is_closing(closing):
    state = State(closing=closing)

    said = resolve(SIGNED_OFF, state, asked_again=False)

    if closing:
        assert said is SIGNED_OFF
    else:
        # What is left asks nothing: the reply is asked again, to go on.
        assert said == Again("close", STILL_OPEN, None)


def test_a_goodbye_beside_a_question_is_left_out_without_asking_again():
    said = "¡Sigue practicando así! ¿Cuánto es tres más cuatro?"

    assert resolve(said, State(), asked_again=False) == "¿Cuánto es tres más cuatro?"


def test_a_goodbye_written_again_is_left_out():
    assert resolve(SIGNED_OFF, State(), asked_again=True) == CONFIRMED
    assert resolve("¡Hasta pronto, Gonzalo!", State(), asked_again=True) == ""


def test_a_reply_the_session_backs_is_said_as_written():
    for said in (GOES_ON, "Muy bien. Mira la pantalla: ¿qué hora marca?"):
        assert resolve(said, State(showing="clock", screen=True), asked_again=False) is said


def test_with_a_look_and_a_goodbye_unbacked_the_look_is_drawn_first():
    again = resolve(f"{LOOK} ¡Nos vemos pronto!", SCREEN, asked_again=False)

    assert isinstance(again, Again) and again.claim == "look"


# --- the tutor ---------------------------------------------------------------


class Model:
    """The tutor's model: for each request, the next step, a reply's words or
    a call to show (a dict); and what each request was asked with."""

    def __init__(self, *steps):
        self.steps = list(steps)
        self.asked = []

    def __call__(self, agent, chat_ctx, tools, model_settings):
        self.asked.append((REQUEST.get(), model_settings.tool_choice))
        return self._step(self.steps.pop(0))

    async def _step(self, step):
        if isinstance(step, dict):
            call = llm.FunctionToolCall(name="show", arguments=json.dumps(step), call_id="show_1")
            delta = llm.ChoiceDelta(role="assistant", tool_calls=[call])
        else:
            delta = llm.ChoiceDelta(role="assistant", content=step)
        yield llm.ChatChunk(id="step", delta=delta)


def conversation(*turns):
    chat_ctx = llm.ChatContext.empty()
    for role, words in turns:
        chat_ctx.add_message(role=role, content=words)
    return chat_ctx


async def step(tutor, model, chat_ctx):
    """One step of the tutor's node as LiveKit asks for it: what reaches the voice."""
    with patch.object(Agent.default, "llm_node", side_effect=model):
        chunks = [chunk async for chunk in tutor.llm_node(chat_ctx, tutor.tools, ModelSettings())]
    await asyncio.gather(*list(tutor._watches))
    return chunks


def words(chunks):
    """What of a step's chunks is said."""
    said = []
    for chunk in chunks:
        delta = getattr(chunk, "delta", None)
        said.append(chunk if isinstance(chunk, str) else (delta.content or "") if delta else "")
    return "".join(said)


def calls(chunks):
    """The tools a step's chunks call."""
    deltas = [getattr(chunk, "delta", None) for chunk in chunks]
    return [call.name for delta in deltas if delta for call in delta.tool_calls or []]


# Regression: #496, in a pilot session the tutor asked the student to look at
# something that was not on the board: the reply is asked again with show chosen,
# and said after the drawing.
async def test_a_look_at_an_empty_screen_draws_first_and_is_said_after():
    screen = AsyncMock(return_value=None)
    gates = ScriptedGates(ALLOW, ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, show=screen)
    asked = "Ya sé dónde está el doce."
    assert await hear(tutor, Session(), asked)
    model = Model(LOOK, CLOCK)

    first = await step(tutor, model, conversation(("user", asked)))

    # Nothing of the reply reached the voice or the gate: the step was asked
    # again, with what to draw last among its notes, and show chosen.
    assert words(first) == reply(MEANWHILE[0], "es") and calls(first) == ["show"]
    assert gates.spoken_texts == []
    (before, auto), (again, chosen) = model.asked
    assert (auto, chosen) == (NOT_GIVEN, CHOSEN_SHOW)
    assert "show(kind=clock)" not in before.notes
    assert "show(kind=clock)" in again.notes
    assert again.notes.endswith(response_language("es"))
    # LiveKit runs the call; the clock goes up, and the reply is said after it.
    assert await tool(tutor, "show")(CLOCK) == SHOWN
    screen.assert_awaited_once_with(CLOCK)
    after = await step(tutor, Model(LOOK), conversation(("user", asked)))
    assert words(after) == LOOK and gates.spoken_texts == ["¿Qué hora es?", LOOK]


async def test_a_look_at_a_clock_already_on_the_screen_is_said_as_written():
    gates = ScriptedGates(ALLOW, ALLOW, ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(return_value=None))
    assert await hear(tutor, Session(), "¿Cómo se lee la hora?")
    assert await tool(tutor, "show")(CLOCK) == SHOWN
    assert await hear(tutor, Session(), "Ya lo veo.")
    model = Model(LOOK)

    said = await step(tutor, model, conversation(("user", "Ya lo veo.")))

    assert words(said) == LOOK and len(model.asked) == 1


async def test_a_drawing_that_fails_leaves_the_look_out_and_asks_no_third_time():
    gates = ScriptedGates(ALLOW, ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(return_value=False))
    assert await hear(tutor, Session(), "No sé.")
    model = Model(f"Muy bien. {LOOK}", CLOCK)

    await step(tutor, model, conversation(("user", "No sé.")))
    assert "did not confirm" in await tool(tutor, "show")(CLOCK)
    again = Model(f"Muy bien. {LOOK}")
    said = await step(tutor, again, conversation(("user", "No sé.")))

    assert words(said) == "Muy bien." and len(model.asked) + len(again.asked) == 3


async def test_a_boards_own_drawing_backs_a_look_at_it():
    board = Screen()
    board.scene = {"kind": "bars", "rows": [[1, 2]]}
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=board.exchange)
    assert await hear(tutor, Session(), "Ya pinté la mitad.")
    looked = "Mira las barras: ¿cuántas partes están pintadas?"
    model = Model(looked)

    said = await step(tutor, model, conversation(("user", "Ya pinté la mitad.")))

    assert words(said) == looked and len(model.asked) == 1


async def test_while_the_student_shows_their_own_work_a_look_is_at_it():
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock())
    assert await hear(tutor, Session(), "Mira mi cuaderno.")
    looked = "Fíjate en la primera línea: ¿qué número va arriba?"
    model = Model(looked)

    said = await step(tutor, model, conversation(("user", "Mira mi cuaderno.")))

    assert words(said) == looked and len(model.asked) == 1


# Regression: #496, in a pilot session the tutor signed off by itself minutes
# into a long session. Asked again, it goes on.
async def test_a_goodbye_nobody_asked_for_is_asked_again_and_the_tutor_goes_on():
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates)
    assert await hear(tutor, Session(), ANSWER)
    model = Model(SIGNED_OFF, GOES_ON)
    asked = conversation(("assistant", "¿Cuál de las dos avanza más lento?"), ("user", ANSWER))

    said = await step(tutor, model, asked)

    assert words(said) == GOES_ON and gates.spoken_texts == [GOES_ON]
    (before, auto), (again, kept) = model.asked
    assert auto is NOT_GIVEN and kept is NOT_GIVEN
    assert STILL_OPEN not in before.notes and STILL_OPEN in again.notes
    assert again.notes.endswith(response_language("es"))


async def test_a_goodbye_written_again_is_not_said_and_nothing_is_asked_a_third_time():
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates)
    assert await hear(tutor, Session(), ANSWER)
    model = Model(SIGNED_OFF, "¡Hasta pronto, Gonzalo!")

    said = await step(tutor, model, conversation(("user", ANSWER)))

    # Nothing of it was left: the line that takes the work back up instead.
    assert words(said) == REPLIES["declined"]["es"] and len(model.asked) == 2


async def test_once_the_clock_says_the_end_is_near_the_goodbye_is_the_tutors():
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates)
    assert await hear(tutor, Session(), ANSWER)
    model = Model(SIGNED_OFF)
    warned = conversation(("assistant", REPLIES["five_minutes_left"]["es"]), ("user", ANSWER))

    said = await step(tutor, model, warned)

    assert words(said) == SIGNED_OFF and len(model.asked) == 1


# Regression: #573, a student who said they had to go heard a goodbye of the
# model's own, and the session stayed open with its clock running. Such a
# goodbye is not said: the reply is asked again, told to end the session with
# end_session, whose fixed farewell closes it (test_end_session.py).
async def test_a_goodbye_of_the_models_to_a_student_who_is_leaving_is_asked_again_to_end_it():
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates)
    leaving = "Bueno, ya me tengo que ir, chau profe"
    assert await hear(tutor, Session(), leaving)
    goodbye = "¡Chau, Gonzalo! Hoy repasaste muy bien el reloj. ¡Hasta pronto!"
    model = Model(goodbye, GOES_ON)

    await step(tutor, model, conversation(("user", leaving)))

    (before, _), (again, chosen) = model.asked
    assert STILL_OPEN not in before.notes and STILL_OPEN in again.notes
    # The model is told how a session ends, and is left to judge whether to.
    assert "call end_session" in STILL_OPEN and chosen is NOT_GIVEN
    assert gates.spoken_texts == [GOES_ON]


async def test_a_students_chau_still_gets_the_fixed_farewell_and_no_reply_of_the_model():
    made, voice, _ = pace(minutes=45)
    farewells = []
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW))
    tutor.on_goodbye = lambda: farewells.append(asyncio.ensure_future(made.farewell()))

    # The model is never asked: the turn stops at the goodbye.
    assert not await hear(tutor, Session(), "chau")
    await asyncio.gather(*farewells)

    assert [text for _, text, *_ in voice.said] == [REPLIES["farewell"]["es"]]
    assert voice.closed_at is not None


async def test_when_time_is_up_the_fixed_goodbye_still_plays():
    made, voice, _ = pace(minutes=45)

    await made.run()

    assert [text for _, text, *_ in voice.said] == [
        REPLIES["five_minutes_left"]["es"],
        REPLIES["goodbye"]["es"],
    ]
    assert made.closed_for_time and voice.closed_at == 45 * 60


# --- what a reply tells of the drawing ---------------------------------------

LINE = {"kind": "number_line", "from": 0, "to": 10, "step": 1}
AT_THREE = {"kind": "clock", "hour": 3}
HALF_AND_QUARTERS = {
    "kind": "fraction_bars",
    "fractions": [{"numerator": 1, "denominator": 2}, {"numerator": 2, "denominator": 4}],
}
# Invented: the tutor tells of two bars while the board shows a number line.
TWO_BARS = "Aquí tienes dos barras, una de ocho cuadritos y otra de tres. ¿Cuál es más larga?"
NEW_TIME = "¿Y si fueran las cuatro y media, dónde estaría la aguja larga?"


# Regression: #530, a test session heard of two bars to compare while the board
# showed a number line, and of a new time on a clock still drawn at the old one.
@pytest.mark.parametrize(
    ("said", "drawn", "unbacked"),
    [
        (TWO_BARS, LINE, True),
        ("En la recta, el ocho está aquí. ¿Dónde está el once?", LINE, False),
        (NEW_TIME, AT_THREE, True),
        ("¡Bien! Son las tres en punto. ¿Qué hora será en una hora?", AT_THREE, False),
        # The student's answer said back is no claim about the drawing.
        ("No son las cuatro: fíjate en la aguja corta.", AT_THREE, False),
        ("La barra de arriba tiene tres cuartos pintados. ¿Lo ves?", HALF_AND_QUARTERS, True),
        (
            "La barra de arriba tiene una mitad pintada y la de abajo dos cuartos. ¿Son iguales?",
            HALF_AND_QUARTERS,
            False,
        ),
        (
            "Las barras muestran un tercio. ¿Cuántas partes hay?",
            {"kind": "bars", "rows": [[1, 2]]},
            True,
        ),
        ("Aquí tienes un reloj. ¿Qué hora marca?", None, True),
        ("Practiquemos la tabla del siete. ¿Cuánto es siete por seis?", AT_THREE, False),
        ("Here are two bars, one of eight squares and one of three. Which is longer?", LINE, True),
        ("What if it were half past four? Where would the minute hand go?", AT_THREE, True),
        ("Yes, it's three o'clock. What time will it be in an hour?", AT_THREE, False),
        # The time before, compared with, and the student's reading confirmed
        # before a new clock: no claim about the clock drawn now.
        (
            "What do you notice that is different from half past four?",
            {"kind": "clock", "hour": 6},
            False,
        ),
        (
            "¡Sí, son las tres! Ahora mira este otro reloj: ¿qué hora marca?",
            {"kind": "clock", "hour": 7},
            False,
        ),
    ],
)
def test_what_a_reply_tells_of_the_drawing_is_what_it_shows_with_its_values(said, drawn, unbacked):
    showing = drawn["kind"] if drawn else None
    state = State(showing=showing, drawn=drawn, screen=True)

    found = backing.unbacked(said, state)

    assert [claim.name for claim, _ in found if claim.name == "drawing"] == (
        ["drawing"] if unbacked else []
    )
    # Without a screen there is no drawing to hold the words to.
    assert backing.unbacked(said, State(showing=showing, drawn=drawn)) == []


def test_a_reply_about_a_new_time_draws_the_clock_at_it_first():
    state = State(showing="clock", drawn=AT_THREE, screen=True, tools=frozenset({"show"}))

    again = resolve(NEW_TIME, state, asked_again=False)

    assert isinstance(again, Again) and (again.claim, again.tool) == ("drawing", "show")
    assert "a clock at 4:30, while it shows 3:00" in again.note
    assert "show(kind=clock)" in again.note
    # A reply that told of what is not drawn, once asked again or with no
    # drawing possible, is said without those sentences.
    assert resolve(f"Muy bien. {NEW_TIME}", state, asked_again=True) == "Muy bien."


async def test_bars_told_of_over_a_number_line_are_drawn_before_they_are_said():
    screen = AsyncMock(return_value=None)
    gates = ScriptedGates(ALLOW, ALLOW, ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, show=screen)
    asked = "¿Cómo comparo ocho y tres?"
    assert await hear(tutor, Session(), asked)
    assert await tool(tutor, "show")(LINE) == SHOWN
    bars = {"kind": "bar_chart", "bars": [{"label": "A", "value": 8}, {"label": "B", "value": 3}]}
    model = Model(TWO_BARS, bars)

    first = await step(tutor, model, conversation(("user", asked)))

    # Asked again with show chosen and the note on what to draw; nothing said.
    assert calls(first) == ["show"] and TWO_BARS not in words(first)
    (_, auto), (again, chosen) = model.asked
    assert (auto, chosen) == (NOT_GIVEN, CHOSEN_SHOW)
    assert "not what their screen shows" in again.notes
    assert again.notes.endswith(response_language("es"))
