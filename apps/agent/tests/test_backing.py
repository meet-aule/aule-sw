"""What a reply says that the session must back (``backing``): the table of
claims, the one way they are resolved, and the tutor that asks a reply again
or leaves out what the session does not back. Every case here is invented."""

import asyncio
import json
from dataclasses import replace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest
from livekit.agents import Agent, ModelSettings, llm
from livekit.agents.types import NOT_GIVEN
from test_board import Page, Screen, counter_view
from test_pace import pace
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, hear, tool

from aule_agent import backing, depiction
from aule_agent.backing import STILL_OPEN, Again, State, resolve
from aule_agent.next_step import LINES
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

    assert words(said) == f"Muy bien. {LINES['es']['unsure'][0]}"
    assert len(model.asked) + len(again.asked) == 3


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


# Regression: #577, a student who said they had to go heard a goodbye of the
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
THREE_FOURTHS = {"kind": "circles", "rows": [[3, 4]]}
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
        # Regression: AUL-52, one part of a row cut in as many is one of its parts,
        # and the whole is the whole; a part said to be shaded is held all the same.
        (
            "One fifth is one of the five equal pieces of the bar.",
            {"kind": "bars", "rows": [[3, 5]]},
            False,
        ),
        ("Tres tercios hacen la torta entera.", {"kind": "circles", "rows": [[1, 3]]}, False),
        ("La barra tiene un cuarto pintado.", {"kind": "bars", "rows": [[3, 4]]}, True),
        ("La torta muestra dos tercios.", {"kind": "circles", "rows": [[1, 3]]}, True),
        ("En esta barra cada parte es un quinto.", {"kind": "bars", "rows": [[3, 5]]}, False),
        ("Un quinto es una de las partes de la barra.", {"kind": "bars", "rows": [[3, 5]]}, False),
        ("Each part of the bar is one fifth.", {"kind": "bars", "rows": [[3, 5]]}, False),
        (
            "Cada una de las partes de la barra es un quinto.",
            {"kind": "bars", "rows": [[3, 5]]},
            False,
        ),
        ("Un quinto es una sola parte de la barra.", {"kind": "bars", "rows": [[3, 5]]}, False),
        (
            "Here is the ribbon: one fifth is just one of these five pieces.",
            {"kind": "bars", "rows": [[3, 5]]},
            False,
        ),
        # Regression: a part said to be shaded, marked or eaten over a drawing
        # that shows another amount passed as one of its parts, and the whole as the
        # whole: only a sentence that speaks of a part or of the whole as such does.
        ("Mira la pizza: ahora pinté solo un cuarto.", THREE_FOURTHS, True),
        ("Aquí pinté un cuarto de la pizza.", THREE_FOURTHS, True),
        ("Mira la pizza: coloreé un cuarto.", THREE_FOURTHS, True),
        ("Aquí tienes la pizza con un cuarto marcado.", THREE_FOURTHS, True),
        ("En la pizza, la parte roja es un cuarto.", THREE_FOURTHS, True),
        ("Aquí tienes un cuarto de la pizza.", THREE_FOURTHS, True),
        # What is said to be left is what the drawing leaves unshaded, and no other amount.
        ("Ahora en la pantalla solo queda un cuarto de la pizza.", THREE_FOURTHS, False),
        ("Ahora en la pantalla solo queda un medio de la pizza.", THREE_FOURTHS, True),
        ("Aquí tienes cuatro cuartos pintados.", THREE_FOURTHS, True),
        ("Here is the pizza with one fourth filled in.", THREE_FOURTHS, True),
        ("I highlighted one fourth of the pizza.", THREE_FOURTHS, True),
        ("Look at the pizza: I ate one fourth, so one fourth is gone.", THREE_FOURTHS, True),
        (
            "Aquí tienes la torta: nos comimos tres tercios.",
            {"kind": "circles", "rows": [[1, 3]]},
            True,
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


# Regression: #530 and #606 checked named fractions but missed a bar described
# by counting its parts. A stated partition must match even at equivalent values.
@pytest.mark.parametrize(
    "language,description",
    [
        ("en", "In a strip split into 6 equal parts, 2 are shaded."),
        ("en", "The bar is divided into six equal pieces and two are shaded."),
        ("en", "A strip has six equal parts, with two shaded."),
        ("es", "En una barra dividida en seis partes iguales, dos están pintadas."),
        ("es", "La tira tiene 6 partes iguales y 2 están sombreadas."),
        ("es", "Sí, la barra tiene seis partes, dos de ellas coloreadas."),
    ],
)
def test_the_numbers_of_parts_and_shaded_parts_belong_to_the_same_bar(language, description):
    state = State(
        screen=True,
        showing="bars",
        language=language,
        tools=frozenset({"show"}),
        drawn={"kind": "bars", "rows": [[1, 3], [3, 6], [2, 5]]},
    )
    again = resolve(description, state, asked_again=False)
    assert isinstance(again, Again) and (again.claim, again.tool) == ("drawing", "show")
    assert "2/6" in again.note and "show(kind=fraction_bars)" in again.note
    assert resolve(description, state, asked_again=True) == ""
    right = replace(state, drawn={"kind": "bars", "rows": [[1, 3], [2, 6]]})
    assert resolve(description, right, asked_again=False) == description
    assert resolve(description, replace(state, screen=False), asked_again=False) == description


@pytest.mark.parametrize(
    "words",
    [
        "If the bar is split into six parts and two are shaded, how much is left?",
        "Imagine a bar split into 6 equal parts, 2 are shaded.",
        "In your notebook a bar has 6 equal parts and 2 are shaded.",
        "¿Y si una barra tiene 6 partes iguales y 2 están pintadas?",
        "En tu cuaderno hay una barra dividida en 6 partes iguales, 2 están pintadas.",
        "What if two of the three parts were shaded instead?",
        "You said the bar has 6 parts and 2 are shaded.",
        "The bar has 3 equal parts. How many are shaded?",
        "The bar has 3 parts and 2 are not shaded.",
    ],
)
def test_an_imagined_or_personal_bar_does_not_replace_the_drawing(words):
    state = State(
        screen=True,
        showing="bars",
        drawn={"kind": "bars", "rows": [[1, 3]]},
        tools=frozenset({"show"}),
    )
    assert resolve(words, state, asked_again=False) == words


@pytest.mark.parametrize("progressive", [True, False])
async def test_a_new_partition_is_drawn_before_the_question_reaches_the_student(progressive):
    screen, send = Screen(), AsyncMock(return_value=None)
    tutor = Tutor(
        language="en",
        gates=ScriptedGates(*[ALLOW] * 8),
        show=send,
        board_exchange=screen.exchange if progressive else None,
    )
    assert await hear(tutor, Session(), "Can we practise fractions?")
    previous = {"kind": "fraction_bars", "fractions": [{"numerator": 2, "denominator": 3}]}
    await tool(tutor, "show")(previous)
    if progressive:
        assert screen.scene["rows"] == [[2, 3]]
    else:
        send.assert_awaited_once_with(previous)
    asked = "Can I try a different one?"
    assert await hear(tutor, Session(), asked)
    question = "In a bar cut into 8 equal parts, 3 are shaded. What fraction is that?"
    next_bar = {
        "kind": "fraction_bars",
        "fractions": [{"numerator": 3, "denominator": 8, "labelled": False}],
    }
    model = Model(question, next_bar)
    first = await step(tutor, model, conversation(("user", asked)))
    assert calls(first) == ["show"] and "8 equal parts" not in words(first)
    (_, auto), (again, chosen) = model.asked
    assert (auto, chosen) == (NOT_GIVEN, CHOSEN_SHOW)
    assert "3/8" in again.notes and again.notes.endswith(response_language("en"))
    await tool(tutor, "show")(next_bar)
    if progressive:
        assert screen.scene["rows"][-1] == [3, 8]
    else:
        send.assert_awaited_with(next_bar)
    assert words(await step(tutor, Model(question), conversation(("user", asked)))) == question


# Regression: #922, once the exercise posed takes the bars before it off the board (#923
# compares a bar told of with the bars up), the next bar is drawn all the same.
@pytest.mark.parametrize(
    "before",
    [
        # Improper, so that it goes up whole and not as a step.
        {"kind": "fraction_bars", "fractions": [{"numerator": 7, "denominator": 5}]},
        {"kind": "fraction_circle", "fractions": [{"numerator": 7, "denominator": 5}]},
        {"kind": "exercise", "lines": ["9 + 5 = ?"]},
    ],
)
async def test_a_bar_told_of_is_drawn_on_the_board_its_exercise_cleared(before):
    page = Page()
    tutor = Tutor(
        language="en",
        gates=ScriptedGates(*[ALLOW] * 8),
        show=AsyncMock(),
        board_exchange=page.exchange,
        checker=ScriptedChecker(posed="Exercise open."),
    )
    assert await hear(tutor, Session(), "Can we practise fractions?")
    assert (await tool(tutor, "show")(before)).startswith(SHOWN)
    asked = "Can I try a different one?"
    assert await hear(tutor, Session(), asked)
    await tool(tutor, "pose_exercise")({"expression": "3/8 + 4/8"})
    assert page.up is None and tutor._showing is None
    question = "In a bar cut into 8 equal parts, 3 are shaded. What fraction is that?"
    fractions = [{"numerator": 3, "denominator": 8, "labelled": False}]
    model = Model(question, {"kind": "fraction_bars", "fractions": fractions})
    first = await step(tutor, model, conversation(("user", asked)))
    assert calls(first) == ["show"] and "8 equal parts" not in words(first)
    assert "3/8" in model.asked[1][0].notes


def test_what_a_cleared_board_showed_is_compared_only_until_something_is_up():
    old, new = ({"kind": "bars", "rows": [row]} for row in ([2, 3], [3, 8]))
    told = "In a bar cut into 8 equal parts, 3 are shaded."
    state = State(screen=True, tools=frozenset({"show"}), language="en")
    assert resolve(told, state, asked_again=False) == told
    assert isinstance(resolve(told, replace(state, cleared=old), asked_again=False), Again)
    up = replace(state, cleared=old, showing="bars", drawn=new)
    assert resolve(told, up, asked_again=False) == told


# --- how a chart's bars look ---------------------------------------------------

SERIES = {
    "kind": "bar_chart",
    "series": ["Niñas", "Niños"],
    "bars": [{"label": "Abril", "values": [12, 9]}, {"label": "Mayo", "values": [7, 10]}],
}
SEEN = (
    "The student sees Niñas in orange, Niños in blue: name a bar by its group and colour, "
    "never by a pattern or shade. Each bar's number is written at its end; there is no scale or "
    "grid."
)
PLOT = {"kind": "plot", "chart": "bar", "categories": ["Lun", "Mar"], "values": [2, 3]}
SHIRTS = [{"label": "Blancas", "value": 6}, {"label": "Rayadas", "value": 4}]
POLOS = {**SERIES, "series": ["Con raya", "Sin raya"]}


async def test_after_a_chart_is_drawn_the_model_reads_how_its_bars_are_told_apart():
    async def told(visual):
        gates = ScriptedGates(ALLOW, ALLOW)
        tutor = Tutor(language="es", gates=gates, show=AsyncMock(return_value=None))
        assert await hear(tutor, Session(), "¿Quiénes leyeron más?")
        return await tool(tutor, "show")(visual)

    assert await told(SERIES) == f"{SHOWN} {SEEN}"
    # One pair of bars is drawn as asked, and the next chart can have more.
    one_pair = {**SERIES, "bars": SERIES["bars"][:1]}
    assert await told(one_pair) == (
        f"{SHOWN} {SEEN} It has one pair of bars: if you invented the numbers, the next chart "
        "for practice can have 3 to 5 days or months."
    )
    by_name = (
        f"{SHOWN} The student sees each bar in one solid colour with its name by it: call it by "
        "its name, never by a pattern or shade."
    )
    at_its_end = "Each bar's number is written at its end; there is no scale or grid."
    assert await told({"kind": "bar_chart", "bars": SHIRTS}) == f"{by_name} {at_its_end}"
    assert await told({"kind": "bar_chart", "bars": SHIRTS[:1]}) == f"{by_name} {at_its_end}"
    # A plot is read on its scale, with the lines the screen gives it.
    on_a_scale = "No bar has its number on it: the scale on the left has a line every"
    assert await told(PLOT) == f"{by_name} {on_a_scale} 1."
    assert await told({**PLOT, "values": [12, 48]}) == f"{by_name} {on_a_scale} 5."
    assert await told({**PLOT, "maxY": 5, "scaleY": 2.5}) == f"{by_name} {on_a_scale} 2.5."
    # A line has no bars, and neither has a clock.
    assert await told({**PLOT, "chart": "line"}) == SHOWN
    assert await told(CLOCK) == SHOWN


@pytest.mark.parametrize(
    "said",
    [
        "¿Cuánto mide la barra blanca de abril?",
        "Ahora mira las sombreadas. ¿Cuál es la más alta?",
        "Las que tienen rayas son de los niños.",
        "Compara las barras punteadas de mayo.",
        "How tall is the white bar in April?",
        "Now look at the shaded ones.",
        "The bars with stripes are the boys'.",
        # Regression: #900, one stripe, or the bars told by having none.
        "Las barras con raya son de los niños.",
        "¿Cuánto suman las sin raya?",
        "Mira la que tiene raya.",
        "Compara la barra con una raya y la azul.",
        "¿Y las barras con puntos?",
        "Ahora suma los que no tienen raya.",
        "¿Cuál es la barra que no está sombreada?",
        "Las lisas son de las niñas.",
        "How tall is the bar with a stripe?",
        "Now look at the one with a stripe.",
        "Add up the plain ones.",
        "What do the ones without stripes say?",
        "The ones that don't have stripes are the girls'.",
    ],
)
def test_bars_named_by_a_look_they_do_not_have_are_asked_again_by_series_and_colour(said):
    state = State(showing="bar_chart", drawn=SERIES, screen=True, tools=frozenset({"show"}))

    again = resolve(said, state, asked_again=False)

    # Nothing to draw: the same drawing, told as it is seen.
    assert again == Again(
        "bars", f"Your reply names bars by a look they do not have on the screen. {SEEN}", None
    )


@pytest.mark.parametrize(
    ("said", "drawn"),
    [
        ("¿Cuánto mide la barra naranja de abril?", SERIES),
        ("How tall is the blue bar in May?", SERIES),
        ("No hay barras blancas: son naranjas y azules.", SERIES),
        ("The bars are not striped.", SERIES),
        ("Las barras no tienen raya: son naranjas y azules.", SERIES),
        ("No hay barras sin raya ni con raya.", SERIES),
        ("The bars don't have stripes.", SERIES),
        # A stripe that is no bar's look.
        ("Dibuja una raya donde termina la barra.", SERIES),
        ("¿Hasta dónde llega la barra desde la raya del eje?", SERIES),
        ("La barra de abril llega a la raya del eje.", SERIES),
        ("¿Qué grupo tiene más puntos en mayo?", SERIES),
        ("This is a plain bar chart.", SERIES),
        ("¿Cómo son las barras sombreadas de tu cuaderno?", SERIES),
        # The chart's own words: shirts by their look.
        (
            "¿Cuánto mide la barra de las blancas? ¿Y la de rayas?",
            {"kind": "bar_chart", "bars": SHIRTS},
        ),
        ("¿Cuántos polos con raya hay? ¿Y cuánto mide la barra sin raya?", POLOS),
        ("La que no tiene raya es más alta. ¿Cuánto mide la que tiene raya?", POLOS),
        # A bar of fractions does have shaded parts.
        (
            "La barra sombreada muestra un medio.",
            {"kind": "fraction_bars", "fractions": [{"numerator": 1, "denominator": 2}]},
        ),
    ],
)
def test_a_look_the_drawing_has_or_nobody_claims_is_said_as_written(said, drawn):
    state = State(
        showing=drawn["kind"], drawn=drawn, screen=True, tools=frozenset({"show"}), language=None
    )

    assert resolve(said, state, asked_again=False) is said


# Regression: over a bar chart, which writes each number at its bar's end, the tutor
# sent the student to a scale on the left where each line counted one, and then asked
# what a step of it was worth.
STEPS = (
    "¿Cuánto vale un paso de la escala?",
    "¿Cuánto vale cada paso de la escala en este nuevo gráfico?",
    "Si la escala salta de 2 en 2, ¿cuánto lee la azul?",
    "¿De cuánto en cuánto va la escala?",
    "¿Y cuánto vale cada raya?",
    "How much is each step of the scale?",
    "What is one jump on the scale worth?",
    "If the scale goes up by twos, how tall is the blue bar?",
    "So how much is each line worth?",
)
# Regression: over a chart with its numbers on its bars the tutor asked, before saying
# whether the student was right, what one mark of the axis was worth.
MARKS = (
    "Antes de confirmarlo, dime: ¿cuánto vale una marca del eje en este gráfico?",
    "¿Cuánto vale una rayita?",
    "En este gráfico, ¿cuánto vale una línea?",
    "¿Qué valor le das a cada marca?",
    "¿Cuál es el valor de cada línea?",
    "¿Cuánto vale cada una de las marcas?",
    "¿Qué representa cada división del eje?",
    "¿Cuántos libros representa cada línea?",
    "¿Cuánto vale cada cuadradito de la cuadrícula?",
    "Primero averigua cuánto vale cada rayita.",
    "¿De cuánto en cuánto va?",
    "¿De cuánto en cuánto van los números del eje?",
    "Fíjate de cuánto en cuánto suben las marcas.",
    "¿Cada cuánto van las marcas?",
    "¿Cuánto hay entre una marca y la siguiente?",
    "¿Cuántos libros hay entre dos rayitas?",
    "Entre marca y marca hay 2 libros.",
    "Una marca del eje vale 2 libros.",
    "La rayita del eje vale 1.",
    "Cada división vale 5 libros.",
    "El eje va de 5 en 5.",
    "El eje empieza en 0.",
    "Las marcas del eje te ayudan a leerlo.",
    "¿En qué marca del eje termina la azul?",
    "Si una marca del eje vale 2, ¿cuánto lee la azul?",
    "¿Cuál es la escala de este gráfico?",
    "What does each line stand for?",
    "What does one tick mark on the axis stand for?",
    "How much is one mark on the axis worth?",
    "What's each line worth?",
    "What is the value of each line?",
    "How many books does each line represent?",
    "First, work out what each tick is worth.",
    "What do the lines go up by?",
    "What does it go up by?",
    "How much is there between one tick and the next?",
    "Each gridline is 5 books.",
    "One square stands for 2 books.",
    "A mark on the axis is worth 2.",
    "The axis goes up by twos.",
    "What is the scale on this chart?",
)


@pytest.mark.parametrize(
    "said",
    [
        "Mira la escala: ¿hasta dónde llega la azul?",
        "¿Qué número marca la barra naranja en la escala?",
        "¿Ves los números del lado izquierdo?",
        "Si miras la escala de la izquierda, ¿qué número toca?",
        "Sí, cada raya cuenta de uno en uno.",
        "Cada línea es un libro.",
        "Las líneas van de dos en dos.",
        "Sube por la cuadrícula hasta donde termina la barra.",
        "Cuenta las rayas hasta donde llega la barra.",
        "¿Hasta qué línea llega la barra azul de mayo?",
        "Look at the scale on the left, where each line counts one.",
        "Each line counts one.",
        "Every grid line stands for two.",
        "Go up the grid until you reach the top of the bar.",
        "Use the scale to read the blue bar.",
        "Which line does the blue bar reach?",
        "The scale goes up by twos.",
        *STEPS,
        *MARKS,
    ],
)
def test_a_scale_the_chart_does_not_have_is_asked_again_with_where_its_numbers_are(said):
    state = State(showing="bar_chart", drawn=SERIES, screen=True, tools=frozenset({"show"}))

    again = resolve(said, state, asked_again=False)

    assert again == Again(
        "scale",
        "Your reply sends the student to a scale or grid lines, which the chart on their screen "
        f"does not have. {SEEN} If you mean a graph of their own, say so.",
        None,
    )
    # Said again all the same, it is left out; and a plot does have a scale.
    kept = "¿Cuánto mide la barra azul?"
    assert resolve(f"{said} {kept}", state, asked_again=True) == kept
    assert resolve(said, replace(state, showing="plot", drawn=PLOT), asked_again=False) is said


@pytest.mark.parametrize(
    "said",
    [
        "El número está escrito al final de cada barra. ¿Cuánto dice la naranja?",
        "¿Hasta dónde llega la barra desde la raya del eje?",
        "Look at the bars on the left.",
        # Said not to be there.
        "Este gráfico no tiene escala: mira el número de cada barra.",
        "Mira el número de la barra, no la escala.",
        "You don't need the scale: the number is on the bar.",
        # What a scale is, on any chart.
        "La escala es la fila de números que dice cuánto vale cada línea.",
        "Muchos gráficos tienen una escala a la izquierda.",
        "En otros gráficos, cada línea vale cinco.",
        "Si cada raya vale dos, ¿cuánto valen tres rayas?",
        "On a graph, each line can count two.",
        "The scale tells you how much each line is worth.",
        "¿Qué es un paso en una escala?",
        "Cuando los números son grandes, la escala salta de diez en diez.",
        "On a graph, a step of the scale can be ten.",
        # A graph of the student's own, and what follows it in the reply.
        "Dibújalo en tu cuaderno. Cada raya vale uno.",
        "Haz un gráfico con una escala a la izquierda. ¿Cada línea cuenta uno?",
        "En tu gráfico, cada raya vale dos.",
        "Draw it in your notebook. Each line counts one.",
        "Look at the graph you drew: each line counts one.",
        # Lines and marks of something else.
        "En una regla, cada raya es un milímetro.",
        "Cada línea del problema es una pista.",
        "En el conteo, cada rayita vale uno.",
        # Not there, or something else by the same word: an operation, a brand, the line
        # the bars stand on, and what is written along it.
        "En el eje no hay marcas: el número está sobre cada barra.",
        "There are no marks on the axis.",
        "¿Cuánto vale la división 12 entre 3?",
        "La división de 12 entre 3 vale 4.",
        "¿Cuánto vale la marca más vendida?",
        "La barra azul marca 9 en abril.",
        "¿Qué hay en el eje horizontal?",
        "El eje de abajo muestra los meses.",
        "¿Cuánto hay entre una barra y la otra?",
        "¿Qué significa cada color?",
        "What does each color stand for?",
        "What does a line plot show?",
        "Lee la primera línea del problema.",
        # A row of numbers, said or named, and no chart.
        "Escucha: 3, 6, 9. ¿De cuánto en cuánto va?",
        "En esta secuencia, ¿de cuánto en cuánto vamos?",
        "The numbers are 5, 10, 15. What do they go up by?",
    ],
)
def test_a_scale_that_is_not_told_of_the_chart_is_said_as_written(said):
    state = State(showing="bar_chart", drawn=SERIES, screen=True, tools=frozenset({"show"}))

    assert resolve(said, state, asked_again=False) is said


def test_a_right_sum_is_still_told_when_only_the_scale_after_it_is_left_out():
    state = State(showing="bar_chart", drawn=SERIES, screen=True, tools=frozenset({"show"}))
    told = "Tu suma va bien: 6, 8, 5, 9 y 7 dan 35."

    again = resolve(f"{told} {MARKS[0]}", state, asked_again=False)

    assert isinstance(again, Again) and again.claim == "scale"
    assert resolve(f"{told} {MARKS[0]}", state, asked_again=True) == told


@pytest.mark.parametrize("said", STEPS)
def test_a_step_of_the_scale_asked_before_a_chart_is_drawn_is_said_as_written(said):
    assert resolve(said, State(screen=True, tools=frozenset({"show"})), asked_again=False) is said


def test_lines_that_are_the_charts_own_words_are_said_as_written():
    buses = {**SERIES, "bars": [{"label": "Línea 1", "values": [4, 6]}]}
    state = State(showing="bar_chart", drawn=buses, screen=True, tools=frozenset({"show"}))
    said = "¿Hasta qué línea llega la barra más alta?"

    assert resolve(said, state, asked_again=False) is said


# Regression: in a test session the student read a bar of 4 as 7, twice, and the
# tutor said that yes, it reached 7, and went on from there.
READ = {
    "kind": "bar_chart",
    "title": "Libros leídos",
    "series": ["Salón A", "Salón B"],
    "bars": [{"label": "Libros", "values": [4, 2]}],
}
TRUE_VALUES = (
    "Your reply gives a bar a number it does not have. The bars on the screen: "
    "Libros: Salón A (orange) 4, Salón B (blue) 2. If the student read another number, do not "
    "confirm it: have them look at that bar again."
)
MISREAD = "Sí, la barra naranja del Salón A llega a 7. ¿Y la azul?"
READING = State(
    showing="bar_chart", drawn=READ, screen=True, tools=frozenset({"show"}), language="es"
)


def test_a_bar_given_a_value_it_does_not_have_is_asked_again_with_the_bars_true_ones():
    assert resolve(MISREAD, READING, asked_again=False) == Again("bar_values", TRUE_VALUES, None)
    # Written again, it is not said, and the rest of the reply is.
    assert resolve(MISREAD, READING, asked_again=True) == "¿Y la azul?"


@pytest.mark.parametrize(
    ("said", "state"),
    [
        ("Sí, la barra naranja del Salón A llega a 4. ¿Y la azul?", READING),
        ("Dijiste 7, pero mira otra vez la barra naranja.", READING),
        ("Juntos suman 6: el Salón A leyó 2 más que el Salón B.", READING),
        # What the reply, the tutor or the student supposed first.
        ("Imagina que leen 3 libros más. Ahora el Salón A llega a 7.", READING),
        ("Exacto, el Salón A llega a 7.", replace(READING, before="¿Y si el Salón A lee más?")),
        # The student shows a chart of their own.
        (MISREAD, replace(READING, screen=False, photo=True)),
    ],
)
def test_a_bar_given_its_value_or_supposed_another_is_said_as_written(said, state):
    assert resolve(said, state, asked_again=False) is said


def test_what_is_supposed_after_a_wrong_value_does_not_excuse_it():
    said = "El Salón A llega a 7. Ahora imagina que leen 3 libros más."

    again = resolve(said, READING, asked_again=False)

    assert isinstance(again, Again) and again.claim == "bar_values"


@pytest.mark.parametrize(
    ("language", "asked", "heard", "told", "kept"),
    [
        (
            "es",
            "¿Hasta qué número llega la barra naranja?",
            "Siete.",
            "Sí, la barra naranja llega a siete. ¿Y la azul?",
            "Mira otra vez el número sobre la barra naranja. ¿Cuál es?",
        ),
        (
            # Said with no camera on: it is the board they look at.
            "es",
            "¿Hasta qué número llega la barra naranja?",
            "Mira, llega a siete.",
            "Exacto, el Salón A leyó 7 libros. ¿Y el Salón B?",
            "Casi. ¿Qué número está escrito sobre la barra naranja?",
        ),
        (
            "en",
            "What number does the orange bar reach?",
            "Seven.",
            "Yes, the orange bar reaches seven. And the blue one?",
            "Look again at the number on top of the orange bar. What is it?",
        ),
    ],
)
async def test_a_wrong_reading_the_model_confirms_is_not_said_and_it_is_asked_again(
    language, asked, heard, told, kept
):
    gates = ScriptedGates(*[ALLOW] * 6)
    tutor = Tutor(language=language, gates=gates, show=AsyncMock(return_value=None))
    assert await hear(tutor, Session(), "¿Quién leyó más?")
    assert (await tool(tutor, "show")(READ)).startswith(SHOWN)
    assert await hear(tutor, Session(), heard)
    model = Model(told, kept)

    said = await step(tutor, model, conversation(("assistant", asked), ("user", heard)))

    assert words(said) == kept and told not in gates.spoken_texts
    (before, _), (again, chosen) = model.asked
    # The same drawing: only the words change.
    assert chosen is NOT_GIVEN
    assert TRUE_VALUES not in before.notes and TRUE_VALUES in again.notes


def test_a_value_the_drawing_does_not_show_is_named_as_said():
    drawn = {"kind": "circles", "rows": [[1, 2]]}
    state = State(showing="circles", drawn=drawn, screen=True, tools=frozenset({"show"}))

    again = resolve("La pizza muestra dos cuartos y tres cuartos.", state, asked_again=False)

    # Two fourths are a half, which is drawn; three fourths are not, and are named as said.
    assert isinstance(again, Again) and "told of 3/4, which the drawing" in again.note


# Regression: AUL-52, a reply wholly left out after the turn drew gave way to the
# line that takes the work back up, as if nothing had been drawn.
async def test_a_reply_wholly_left_out_after_a_drawing_points_to_the_drawing():
    gates = ScriptedGates(ALLOW, ALLOW, ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(return_value=None))
    asked = "¿Cómo se ve a las tres?"
    assert await hear(tutor, Session(), asked)
    assert await tool(tutor, "show")(AT_THREE) == SHOWN
    model = Model(NEW_TIME, NEW_TIME)

    said = await step(tutor, model, conversation(("user", asked)))

    assert words(said) == REPLIES["look_at_screen"]["es"] and len(model.asked) == 2


# Regression: AUL-52, the English line said while a tool works, "Let me see.", read
# as asking to see the student's work: the reply after a drawing was not held to it.
async def test_the_reply_after_a_drawing_is_held_to_it_after_the_line_said_meanwhile():
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language="en", gates=gates, show=AsyncMock(return_value=None))
    asked = "Show me three o'clock."
    assert await hear(tutor, Session(), asked)
    assert await tool(tutor, "show")(AT_THREE) == SHOWN
    later = "What if it were half past four? Where would the minute hand go?"
    kept = "It is three o'clock now. Where is the short hand?"
    model = Model(later, kept)
    drawn = conversation(("user", asked), ("assistant", reply("meanwhile_look", "en")))

    said = await step(tutor, model, drawn)

    assert words(said) == kept and gates.spoken_texts[-1] == kept
    (_, auto), (_, chosen) = model.asked
    assert (auto, chosen) == (NOT_GIVEN, CHOSEN_SHOW)


# Regression: "That looks like one half.", an answer, was read as the student
# showing their work: no sentence of the reply was held to the board.
async def test_an_answer_that_says_what_the_drawing_looks_like_keeps_the_checks_on():
    gates = ScriptedGates(*[ALLOW] * 6)
    tutor = Tutor(language="en", gates=gates, show=AsyncMock(return_value=None))
    assert await hear(tutor, Session(), "Show me three eighths of a pizza.")
    eighths = [{"numerator": 3, "denominator": 8, "labelled": False}]
    assert await tool(tutor, "show")({"kind": "fraction_circle", "fractions": eighths}) == SHOWN
    answer = "That looks like one half."
    assert await hear(tutor, Session(), answer)
    kept = "Not quite. Count the slices again."
    model = Model("Here is the pizza: one half is shaded.", kept)
    asked = conversation(("assistant", "What fraction is shaded?"), ("user", answer))

    said = await step(tutor, model, asked)

    assert words(said) == kept
    (_, auto), (_, chosen) = model.asked
    assert (auto, chosen) == (NOT_GIVEN, CHOSEN_SHOW)


# --- what counters picture (AUL-52) ------------------------------------------

APPLES = {
    "kind": "counters",
    "icon": "🍎",
    "groups": [{"count": 7}],
    "title": "¿Cuántas manzanas hay?",
}
PICTURED = State(
    showing="counters",
    drawn=APPLES,
    screen=True,
    tools=frozenset({"show"}),
    language="es",
    pictures=True,
)
BALLS_ASKED = "¿Cuántas pelotas hay en total?"


def test_balls_counted_over_a_picture_of_apples_are_drawn_first():
    again = resolve(BALLS_ASKED, PICTURED, asked_again=False)

    assert isinstance(again, Again) and (again.claim, again.tool) == ("thing", "show")
    assert "show(kind=count_objects, icon=⚽)" in again.note
    assert "counters of apples" in again.note and BALLS_ASKED not in again.note
    balls = {"kind": "counters", "icon": "⚽", "groups": [{"count": 5}]}
    english = replace(PICTURED, drawn=balls, language="en")
    again = resolve("How many apples are there?", english, asked_again=False)
    assert isinstance(again, Again) and "show(kind=count_objects, icon=🍎)" in again.note
    titled = {
        "kind": "counters",
        "title": "Manzanas rojas y verdes",
        "groups": [{"count": 4, "label": "rojas"}, {"count": 3, "label": "verdes"}],
    }
    assert isinstance(
        resolve(BALLS_ASKED, replace(PICTURED, drawn=titled), asked_again=False), Again
    )


@pytest.mark.parametrize(
    "said,state",
    [
        # Plain counters stand for anything.
        (BALLS_ASKED, replace(PICTURED, drawn={"kind": "counters", "groups": [{"count": 7}]})),
        # The change itself, and what is pictured, counted.
        ("Cambiamos las manzanas por pelotas.", PICTURED),
        ("¡Eres una estrella! ¿Cuántas manzanas hay?", PICTURED),
        # Praise and talk count nothing.
        ("¡Ganaste tres estrellas!", PICTURED),
        ("Me gustan las pelotas.", PICTURED),
        # Regression: the tutor's own word problem, and talk that asks how many, were
        # replaced by a count of the screen: only the bare question counts what is on it.
        (
            "¡Muy bien! Si cada manzana cuesta 2 monedas, ¿cuántas monedas necesitas "
            "para comprar 3?",
            PICTURED,
        ),
        ("Si cada pelota cuesta 2 monedas, ¿cuántas monedas necesitas?", PICTURED),
        ("Muy bien, ¿cuántos caramelos te comiste ayer?", PICTURED),
        ("¿Cuántas estrellas quieres ganar hoy?", PICTURED),
        ("Si hay 3 cajas con 2 pelotas, ¿cuántas pelotas hay en total?", PICTURED),
        # Over a drawing of fractions there is no picture of objects to contradict.
        (
            BALLS_ASKED,
            replace(
                PICTURED,
                showing="fraction_circle",
                drawn={
                    "kind": "fraction_circle",
                    "fractions": [{"numerator": 1, "denominator": 2}],
                },
            ),
        ),
        # A screen that does not picture objects holds none to its counters.
        (BALLS_ASKED, replace(PICTURED, pictures=False)),
    ],
)
def test_what_counters_do_not_contradict_is_said_as_written(said, state):
    assert resolve(said, state, asked_again=False) == said


@pytest.mark.parametrize(
    "said",
    [
        "Muy bien, ¿cuántas pelotas hay?",
        "¡Muy bien! ¿Cuántas pelotas hay ahora?",
        "Now, how many balls are there in all?",
        "Aquí tienes siete pelotas.",
    ],
)
def test_the_bare_question_of_how_many_and_what_tells_the_screen_are_held(said):
    again = resolve(said, replace(PICTURED, language=None), asked_again=False)

    assert isinstance(again, Again) and (again.claim, again.tool) == ("thing", "show")


def test_with_no_drawing_possible_balls_over_apples_are_reworded_once():
    state = replace(PICTURED, tools=frozenset())
    line = f"¡Muy bien! {BALLS_ASKED}"

    again = resolve(line, state, asked_again=False)

    assert isinstance(again, Again) and again.tool is None
    assert "Describe what is already drawn" in again.note
    assert resolve(line, state, asked_again=True) == "¡Muy bien!"


async def test_balls_asked_about_over_apples_are_drawn_and_their_own_question_said():
    before, apples, balls = (str(uuid4()) for _ in range(3))
    exchange = AsyncMock(
        side_effect=[
            counter_view(before),
            counter_view(apples, applied=True),
            counter_view(apples),
            counter_view(balls, applied=True),
        ]
    )
    gates = ScriptedGates(*[ALLOW] * 8)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=exchange)
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), "Pon siete manzanas para contarlas.")
    assert await show({"kind": "count_objects", "count": 7, "icon": "🍎"}) == SHOWN
    asked = "Ahora son pelotas."
    assert await hear(tutor, Session(), asked)
    model = Model(BALLS_ASKED, {"kind": "count_objects", "count": 7, "icon": "⚽"})

    first = await step(tutor, model, conversation(("user", asked)))

    # Nothing of the draft was said or judged: the step was asked again, show chosen.
    assert calls(first) == ["show"] and BALLS_ASKED not in words(first)
    assert BALLS_ASKED not in gates.spoken_texts
    (before_notes, auto), (again, chosen) = model.asked
    assert (auto, chosen) == (NOT_GIVEN, CHOSEN_SHOW)
    assert "show(kind=count_objects, icon=⚽)" in again.notes
    assert "count_objects" not in before_notes.notes
    # The balls go up, and the question said is the one code writes for them.
    assert await show({"kind": "count_objects", "count": 7, "icon": "⚽"}) == SHOWN
    spoken = "".join(
        [part async for part in tutor.llm_node(tutor.chat_ctx, tutor.tools, ModelSettings())]
    )
    assert spoken == "¿Cuántas pelotas hay?" == gates.spoken_texts[-1]


# --- what the student asked to see (AUL-52) ----------------------------------

TWO_THIRDS = State(
    showing="circles",
    drawn={"kind": "circles", "rows": [[1, 3]]},
    screen=True,
    tools=frozenset({"show"}),
    language="es",
    wanted=depiction.Wanted(amount=(2, 3)),
)
TWO_FOURTHS = replace(
    TWO_THIRDS,
    drawn={"kind": "circles", "rows": [[1, 4]]},
    wanted=depiction.Wanted(amount=(2, 4)),
)


@pytest.mark.parametrize(
    "said,state",
    [
        ("Si nos comemos dos tercios, queda un tercio.", TWO_THIRDS),
        ("Imagina que nos comemos dos tercios.", TWO_THIRDS),
        # By its value: a half is two fourths.
        ("Dos cuartos son lo mismo que un medio.", TWO_FOURTHS),
        ("Eso es un medio.", TWO_FOURTHS),
    ],
)
def test_a_reply_that_speaks_of_what_was_asked_to_see_draws_it_first(said, state):
    again = resolve(said, state, asked_again=False)

    assert isinstance(again, Again) and (again.claim, again.tool) == ("asked", "show")
    top, bottom = state.wanted.amount
    assert f"speaks of {top}/{bottom}" in again.note and "show(kind=fraction_circle)" in again.note
    assert said not in again.note
    # Once asked again, it is said as written, never cut.
    assert resolve(said, state, asked_again=True) == said


def test_only_the_sentences_that_speak_of_what_was_asked_are_held():
    reply = "Ahora tenemos un tercio pintado. Si nos comemos dos tercios, ¿cuánto queda?"

    found = backing.unbacked(reply, TWO_THIRDS)

    assert [(claim.name, [each.strip() for each in said]) for claim, said in found] == [
        ("asked", ["Si nos comemos dos tercios, ¿cuánto queda?"])
    ]


@pytest.mark.parametrize(
    "said,state",
    [
        # Said not to be so.
        ("No son dos tercios: es un tercio.", TWO_THIRDS),
        # Nothing to draw it with, no screen, or nothing asked.
        ("Si nos comemos dos tercios, queda un tercio.", replace(TWO_THIRDS, tools=frozenset())),
        ("Si nos comemos dos tercios, queda un tercio.", replace(TWO_THIRDS, screen=False)),
        ("Si nos comemos dos tercios, queda un tercio.", replace(TWO_THIRDS, wanted=None)),
        # Drawn already.
        (
            "Si nos comemos dos tercios, queda un tercio.",
            replace(TWO_THIRDS, drawn={"kind": "circles", "rows": [[1, 3], [2, 3]]}),
        ),
        # The student's own.
        ("¿Pintaste dos tercios en tu cuaderno?", TWO_THIRDS),
    ],
)
def test_a_reply_about_what_was_asked_is_said_as_written_when_nothing_is_to_draw(said, state):
    assert resolve(said, state, asked_again=False) == said


# --- the reply's side of the second pass (AUL-52) -----------------------------
# What a reply must be held to, and what must be said as written: every sentence
# the review of the first fixes ran. Invented, as every case here.

ONE_THIRD = {"kind": "circles", "rows": [[1, 3]]}
THREE_FIFTHS = {"kind": "bars", "rows": [[3, 5]]}
TWO_OF_THREE = {"kind": "circles", "rows": [[2, 3]]}


# Regression: only «¿cuántas … hay?» after a word or two was held. The verb makes a
# count question about the screen: what there is, what is seen, what is counted.
@pytest.mark.parametrize(
    "said",
    [
        "¿Cuántas pelotas hay?",
        "Muy bien, ¿cuántas pelotas hay en total?",
        "¿Cuántas pelotas ves?",
        "Cuenta las pelotas: ¿cuántas hay?",
        "¿Cuántas pelotas hay ahora en total?",
        "Ahora son pelotas. ¿Cuántas pelotas cuentas?",
        "How many balls are there?",
        "How many balls can you count?",
        "Now they are balloons! How many balloons do you count?",
        # «Sí» with its accent confirms, and counting one by one gives no quantity.
        "Sí, ¿cuántas pelotas hay?",
        "Cuenta uno por uno: ¿cuántos globos hay?",
        "Count them one by one: how many balls are there?",
    ],
)
def test_a_question_of_how_many_there_are_are_seen_or_counted_is_held_to_the_counters(said):
    again = resolve(said, replace(PICTURED, language=None), asked_again=False)

    assert isinstance(again, Again) and (again.claim, again.tool) == ("thing", "show")
    assert "counters of apples" in again.note and said not in again.note


@pytest.mark.parametrize(
    "said",
    [
        "¡Muy bien! Si cada manzana cuesta 2 monedas, ¿cuántas monedas necesitas para comprar 3?",
        "Si cada pelota cuesta 2 monedas, ¿cuántas monedas necesitas?",
        "Muy bien, ¿cuántos caramelos te comiste ayer?",
        "¿Cuántas estrellas quieres ganar hoy?",
        # A problem that gives its numbers before asking, though its verb is «hay».
        "En una bolsa hay 3 monedas y en otra hay 4, ¿cuántas monedas hay en total?",
        # Without its accent, «si» is the condition of a problem.
        "Si las cuentas de dos en dos, ¿cuántas pelotas hay?",
        "Si guardo una, ¿cuántas pelotas hay?",
    ],
)
def test_a_question_of_how_many_are_needed_eaten_or_wanted_is_said_as_written(said):
    assert resolve(said, replace(PICTURED, language=None), asked_again=False) == said


# Regression: a part said to be shaded passed over another amount when its sentence
# also named the whole or the parts («la pizza entera», "one of the four slices").
@pytest.mark.parametrize(
    ("said", "drawn"),
    [
        ("Aquí tienes la pizza entera con un cuarto pintado.", THREE_FOURTHS),
        ("Here is the whole pizza with one fourth shaded.", THREE_FOURTHS),
        (
            "Look at the pizza: one of the four slices is shaded, that is one fourth.",
            THREE_FOURTHS,
        ),
        ("Mira la pizza: cada parte es un cuarto y hay un cuarto pintado.", THREE_FOURTHS),
        # Every sentence of the first review's finding.
        ("Mira la pizza: ahora pinté solo un cuarto.", THREE_FOURTHS),
        ("Aquí pinté un cuarto de la pizza.", THREE_FOURTHS),
        ("Aquí tienes la pizza con un cuarto marcado.", THREE_FOURTHS),
        ("Aquí tienes un cuarto de la pizza.", THREE_FOURTHS),
        ("Aquí tienes cuatro cuartos pintados.", THREE_FOURTHS),
        ("Aquí tienes la torta: nos comimos tres tercios.", ONE_THIRD),
        ("Here is the pizza with one fourth filled in.", THREE_FOURTHS),
        ("Look at the pizza: I ate one fourth, so one fourth is gone.", THREE_FOURTHS),
        # The same beside a word for the whole or the parts.
        ("Mira la pizza completa: ahora pinté solo un cuarto.", THREE_FOURTHS),
        ("Aquí tienes la torta entera: nos comimos tres tercios.", ONE_THIRD),
        ("Aquí tienes la pizza entera: cuatro cuartos pintados.", THREE_FOURTHS),
        ("Aquí tienes la pizza: pinté una de las partes, un cuarto.", THREE_FOURTHS),
        (
            "Here is the pizza: each slice is one fourth, and one fourth is shaded.",
            THREE_FOURTHS,
        ),
        ("Look at the pizza: one fourth is shaded, a whole slice.", THREE_FOURTHS),
        # What is said to be left or missing is told too: false of any amount but the
        # one the drawing shows and the one it leaves unshaded; and what is said not to
        # be shaded, of any but the one it leaves unshaded.
        ("Mira la pizza: queda un medio.", THREE_FOURTHS),
        ("Look at the pizza: one half is left.", THREE_FOURTHS),
        ("Mira la pizza: falta pintar tres cuartos.", THREE_FOURTHS),
        ("Mira la pizza: tres cuartos sin pintar.", THREE_FOURTHS),
        ("Look at the pizza: three fourths are not shaded.", THREE_FOURTHS),
        ("Mira la pizza: queda un cuarto pintado.", THREE_FOURTHS),
        # Over the third that was up, the two thirds to eat are not drawn yet.
        ("Mira la torta: si nos comemos dos tercios, queda un tercio.", ONE_THIRD),
        # A clause that points back takes the telling of the one before it.
        ("Mira la pizza: pinté una de las partes, o sea, un cuarto.", THREE_FOURTHS),
        ("Mira la pizza: hay una parte pintada y eso es un cuarto.", THREE_FOURTHS),
    ],
)
def test_a_part_said_to_be_shaded_over_another_amount_is_drawn_first(said, drawn):
    state = State(showing=drawn["kind"], drawn=drawn, screen=True, tools=frozenset({"show"}))

    again = resolve(said, state, asked_again=False)

    assert isinstance(again, Again) and (again.claim, again.tool) == ("drawing", "show")
    assert "which the drawing does not show" in again.note and said not in again.note


# What is true of the drawing is said as written: the whole, a part as such, and the
# part it leaves unshaded when the sentence says it is left, missing or not painted.
@pytest.mark.parametrize(
    ("said", "drawn"),
    [
        ("Mira: tres tercios forman toda la torta.", ONE_THIRD),
        ("Mira la torta: los tres tercios juntos son la torta.", ONE_THIRD),
        ("Mira la pizza: falta un cuarto para completarla.", THREE_FOURTHS),
        ("Mira la pizza: queda un cuarto sin pintar.", THREE_FOURTHS),
        ("Look at the pizza: one fourth is missing.", THREE_FOURTHS),
        ("Look at the pizza: three fourths are shaded, so one fourth is missing.", THREE_FOURTHS),
        # What is painted is the amount drawn, and the part is spoken of as a part.
        ("Mira la pizza: hay tres cuartos pintados y cada parte es un cuarto.", THREE_FOURTHS),
        ("Mira la barra: cada parte es un quinto.", THREE_FIFTHS),
        ("Mira la barra: un quinto es una de las partes.", THREE_FIFTHS),
        ("Look at the bar: each part is one fifth.", THREE_FIFTHS),
        # Regression: a word of shading anywhere marked the sentence's only fraction. It
        # tells of a fraction only in its own clause, and a clause that speaks of each
        # part tells no amount, painted or not.
        ("Mira la pizza: hay tres partes pintadas y cada parte es un cuarto.", THREE_FOURTHS),
        ("Mira la barra: hay tres partes pintadas y cada parte es un quinto.", THREE_FIFTHS),
        ("Look at the bar: three parts are shaded, and each part is one fifth.", THREE_FIFTHS),
        (
            "Look at the pizza: each slice is one fourth, and three slices are shaded.",
            THREE_FOURTHS,
        ),
        (
            "Mira la pizza: cada una de las cuatro partes es un cuarto, y tres están pintadas.",
            THREE_FOURTHS,
        ),
        ("Mira la pizza: cada parte pintada es un cuarto.", THREE_FOURTHS),
        ("Mira la pizza: cada una de las cuatro partes pintadas es un cuarto.", THREE_FOURTHS),
        ("Mira la pizza: pinté tres partes y cada parte es un cuarto.", THREE_FOURTHS),
        (
            "Look at the bar: one fifth is one of the five parts, and three of them are shaded.",
            THREE_FIFTHS,
        ),
        # Regression: the part said to be left after the amount drawn was held as
        # another amount. It is what the drawing leaves unshaded, said «sin pintar» or not.
        ("Mira la torta: si nos comemos dos tercios, queda un tercio.", TWO_OF_THREE),
        ("Mira la torta: si nos comemos dos tercios queda un tercio.", TWO_OF_THREE),
        ("Mira la torta: nos comimos dos tercios y sobra un tercio.", TWO_OF_THREE),
        ("Here is the cake: we ate two thirds, so one third is left.", TWO_OF_THREE),
        ("Look at the pizza: three fourths are shaded so one fourth is left.", THREE_FOURTHS),
        ("Aquí tienes la torta: dos tercios pintados y un tercio sin pintar.", TWO_OF_THREE),
        ("Mira la pizza: queda un cuarto.", THREE_FOURTHS),
        ("Si nos comemos tres cuartos de la pizza, queda un cuarto.", THREE_FOURTHS),
        ("Mira la pizza: un cuarto quedó sin pintar.", THREE_FOURTHS),
        ("Look at the pizza: one fourth is left unshaded.", THREE_FOURTHS),
        # Regression: the amount drawn, said to be left, was held to what the drawing
        # leaves unshaded and asked again. A drawing shades what was eaten in one problem
        # and what remains in another: «quedan tres cuartos» is true of three fourths.
        ("Mira la pizza: quedan tres cuartos.", THREE_FOURTHS),
        ("Mira la pizza: nos quedan tres cuartos de la pizza.", THREE_FOURTHS),
        ("Mira la pizza: sobran tres cuartos.", THREE_FOURTHS),
        ("La pizza quedó en tres cuartos.", THREE_FOURTHS),
        ("Look at the pizza: three fourths are left.", THREE_FOURTHS),
        ("Look at the pizza: three fourths remain.", THREE_FOURTHS),
        ("Look at the pizza: three fourths are missing.", THREE_FOURTHS),
        # «Queda» also says how a thing ends up, shaded or drawn: nothing is left there.
        ("Mira cómo quedó la pizza: tres cuartos.", THREE_FOURTHS),
        ("Mira cómo queda la pizza con tres cuartos.", THREE_FOURTHS),
        ("Mira la pizza: así quedan tres cuartos pintados.", THREE_FOURTHS),
        ("La pizza quedó así: tres cuartos.", THREE_FOURTHS),
        ("Look at the pizza: three fourths are left shaded.", THREE_FOURTHS),
    ],
)
def test_what_is_true_of_the_whole_a_part_or_the_part_left_unshaded_is_said_as_written(said, drawn):
    state = State(showing=drawn["kind"], drawn=drawn, screen=True, tools=frozenset({"show"}))

    assert resolve(said, state, asked_again=False) == said


# Regression: counters, a number line or an exercise that were up passed as showing
# the amount the student asked to see. Only one drawn since, for the request, may.
@pytest.mark.parametrize(
    "drawn",
    [
        {"kind": "counters", "groups": [{"count": 4}, {"count": 4}]},
        APPLES,
        LINE,
        {"kind": "rectangle", "width": 4, "height": 1},
        {"kind": "polygon", "sides": 4},
        {"kind": "dot_array", "rows": 2, "columns": 4},
        {"kind": "exercise", "title": "", "lines": []},
    ],
)
def test_a_drawing_that_was_up_shows_no_amount_asked_for_and_one_drawn_since_may(drawn):
    said = "Dos tercios son dos de tres partes iguales."
    up = replace(TWO_THIRDS, showing=drawn["kind"], drawn=drawn)

    again = resolve(said, up, asked_again=False)

    assert isinstance(again, Again) and (again.claim, again.tool) == ("asked", "show")
    assert "show(kind=fraction_" in again.note
    # Drawn in this turn, it may show the amount its own way.
    assert resolve(said, replace(up, drew=True), asked_again=False) == said


@pytest.mark.parametrize(
    "language,asked,told,kept",
    [
        (
            "es",
            "¿Qué es un cuarto?",
            "Aquí tienes la pizza entera con un cuarto pintado.",
            "Cuenta otra vez las partes.",
        ),
        (
            "en",
            "What is one fourth?",
            "Here is the whole pizza with one fourth shaded.",
            "Count the slices again.",
        ),
    ],
)
async def test_a_part_said_to_be_shaded_beside_the_whole_is_asked_again_with_show_chosen(
    language, asked, told, kept
):
    gates = ScriptedGates(*[ALLOW] * 6)
    tutor = Tutor(language=language, gates=gates, show=AsyncMock(return_value=None))
    assert await hear(tutor, Session(), "Muéstrame tres cuartos de una pizza.")
    fourths = [{"numerator": 3, "denominator": 4, "labelled": False}]
    assert await tool(tutor, "show")({"kind": "fraction_circle", "fractions": fourths}) == SHOWN
    assert await hear(tutor, Session(), asked)
    model = Model(told, kept)

    said = await step(tutor, model, conversation(("user", asked)))

    assert words(said) == kept
    (_, auto), (again, chosen) = model.asked
    assert (auto, chosen) == (NOT_GIVEN, CHOSEN_SHOW)
    assert "1/4, which the drawing does not show" in again.notes
