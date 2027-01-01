"""Synthetic examples for the voice and both representations of the same drawing."""

from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest
from livekit.agents import ModelSettings, llm
from livekit.agents.types import NOT_GIVEN
from test_backing import CHOSEN_SHOW, LOOK, Model, calls, conversation, step, words
from test_board import Screen, counter_view
from test_tutor import (
    ALLOW,
    HAZARD,
    ScriptedChecker,
    ScriptedEngine,
    ScriptedGates,
    Session,
    hear,
    scripted_turn,
    tool,
)

from aule_agent import depiction, visuals
from aule_agent.backing import Again, State, resolve
from aule_agent.depiction import COUNTED, Wanted, counted, pictured
from aule_agent.next_step import LINES
from aule_agent.script import Line, Reply
from aule_agent.tutor import SHOWN, OpenExercise, Tutor


@pytest.fixture(autouse=True)
def no_waiting_for_a_missing_reply(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)


# Independent labels for comparing both versions of the reply checker.
ROUND = ("circles", "fraction_circle")
LONG = ("bars", "fraction_bars", "rectangle")
CLOCK = ("clock",)
EXAMPLES = [
    ("¿Cuántas porciones de pizza quedan?", ROUND),
    ("Dividimos la torta de chocolate.", ROUND),
    ("How much apple pie is left?", ROUND),
    ("How many slices of chocolate cake?", ROUND),
    ("¿Qué parte de la cinta está pintada?", LONG),
    ("Mira la barra de chocolate.", LONG),
    ("Queda un trozo de chocolate.", LONG),
    ("How much ribbon did we cut?", LONG),
    ("Look at the chocolate bar.", LONG),
    ("Can we split this strip of paper?", LONG),
    ("¿Qué hora marca el reloj?", CLOCK),
    ("Where are the hands on the clock?", CLOCK),
]


# Regression: #530 checked the values but could still describe a pizza over a bar.
@pytest.mark.parametrize("line,matching", EXAMPLES)
@pytest.mark.parametrize("showing", ROUND + LONG + CLOCK)
def test_the_example_fits_the_drawing(line: str, matching: tuple[str, ...], showing: str) -> None:
    state = State(showing=showing, screen=True, tools=frozenset({"show"}))
    result = resolve(line, state, asked_again=False)
    if showing in matching:
        assert result == line
    else:
        assert isinstance(result, Again) and result.tool == "show"
        assert f"kind={matching[1] if len(matching) > 1 else 'clock'}" in result.note


@pytest.mark.parametrize(
    "language,line,showing",
    [
        ("es", "¿Cuántos dedos tienes en un pie?", "bars"),
        ("es", "Imagina que esta barra es una pizza larga.", "bars"),
        ("en", "Look at your clock.", "circles"),
        ("en", "Think of the clock in your room.", "bars"),
        ("es", "Mira el gráfico de barras.", "plot"),
        ("en", "Look at the bar chart.", "bar_chart"),
        ("en", "The ribbon and the pizza have equal shares.", "bars"),
        ("es", "Una torta se puede dividir.", "diagram"),
        ("es", "Mira la barra de chocolate.", "rectangle"),
    ],
)
def test_unrelated_mentions_and_comparisons(language: str, line: str, showing: str) -> None:
    state = State(showing=showing, screen=True, language=language)
    assert resolve(line, state, asked_again=False) == line


# Regression: #592, the rectangle that stands for a chocolate bar is said once, in
# the table of things; the table of what a screen draws stays as the board's
# families left it, so bars that are no such thing still need their own drawing.
@pytest.mark.parametrize(
    "language,line,backed",
    [
        ("es", "Mira la barra de chocolate.", True),
        ("en", "Here is the ribbon. Can we split this strip of paper?", True),
        ("es", "Mira estas tiras de colores: ¿cuál es más larga?", False),
    ],
)
def test_a_rectangle_backs_only_the_thing_it_stands_for(
    language: str, line: str, backed: bool
) -> None:
    state = State(showing="rectangle", screen=True, language=language, tools=frozenset({"show"}))
    result = resolve(line, state, asked_again=False)
    if backed:
        assert result == line
    else:
        assert isinstance(result, Again) and result.claim == "look"
        assert "show(kind=fraction_bars)" in result.note


# Regression: #592, a thing the student is asked to imagine is the example all
# the same: a pizza to imagine over a bar was said as written.
@pytest.mark.parametrize(
    "language,line,showing,kind",
    [
        ("es", "Imagina una pizza con cuatro partes de colores. ¿Cuántas ves?", "bars", "circle"),
        ("en", "Think of a ribbon cut in five. How many pieces are shaded?", "clock", "bars"),
    ],
)
def test_an_imagined_example_is_held_to_the_drawing_too(
    language: str, line: str, showing: str, kind: str
) -> None:
    state = State(showing=showing, screen=True, language=language, tools=frozenset({"show"}))
    again = resolve(line, state, asked_again=False)
    assert isinstance(again, Again) and again.claim == "thing"
    assert f"show(kind=fraction_{kind})" in again.note
    # With nothing drawn there is no drawing to contradict: it is said as written.
    assert resolve(line, State(screen=True, language=language), asked_again=False) == line


def test_one_rewording_when_the_turn_has_drawn_then_only_supported_words() -> None:
    line = "¿Cuánto queda de la pizza? ¿Qué fracción ves?"
    state = State(screen=True, showing="bars", language="es")
    again = resolve(line, state, asked_again=False)
    assert isinstance(again, Again) and again.tool is None
    assert "bar" in again.note and "show(" not in again.note
    assert resolve(line, state, asked_again=True) == "¿Qué fracción ves?"
    assert resolve(line, State(showing="bars"), asked_again=False) == line


def test_a_supported_sentence_does_not_hide_a_second_mismatched_example() -> None:
    state = State(screen=True, showing="bars", language="es")
    line = "Tenemos una cinta. ¿Cuántos trozos de pizza quedan?"
    assert isinstance(resolve(line, state, asked_again=False), Again)


def test_a_wrong_value_still_needs_correcting_on_the_right_shape() -> None:
    state = State(
        showing="circles",
        drawn={"kind": "circles", "rows": [[1, 4]]},
        screen=True,
        tools=frozenset({"show"}),
    )
    again = resolve("La pizza muestra dos tercios.", state, asked_again=False)
    assert isinstance(again, Again) and "kind=fraction_circle" in again.note


FRACTIONS = [
    {"numerator": 1, "denominator": 4, "labelled": False},
    {"numerator": 2, "denominator": 8, "labelled": True},
]


@pytest.mark.parametrize(
    "language,request_line,proposed,expected",
    [
        ("es", "Usemos una pizza.", "fraction_bars", "fraction_circle"),
        ("en", "Can we cut a ribbon?", "fraction_circle", "fraction_bars"),
        ("es", "Comparemos la torta y la barra.", "fraction_bars", "fraction_bars"),
        ("en", "What about the clock?", "fraction_bars", "fraction_bars"),
        ("es", "Quiero una barra.", "fraction_bars", "fraction_bars"),
    ],
)
async def test_show_preserves_the_values_and_labels(
    language: str, request_line: str, proposed: str, expected: str
) -> None:
    send = AsyncMock()
    tutor = Tutor(language=language, gates=ScriptedGates(ALLOW, ALLOW), show=send)
    assert await hear(tutor, Session(), request_line)
    visual = {"kind": proposed, "fractions": FRACTIONS, "title": "A"}
    told = await tool(tutor, "show")(visual)
    assert SHOWN in told and visual["kind"] == proposed
    send.assert_awaited_once_with({**visual, "kind": expected})
    assert tutor._showing == expected


def fraction_step(action: str, n: int = 1) -> dict[str, object]:
    return {
        "kind": "board_step",
        "change": {"action": action, "numerator": n, "denominator": 4},
    }


async def test_a_second_step_preserves_rows_and_the_learners_point() -> None:
    screen = Screen()
    tutor = Tutor(
        language="en",
        gates=ScriptedGates(*[ALLOW] * 6),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), "Please show me an apple pie.")
    assert "circles" in await show(fraction_step("start_bars"))
    assert screen.scene == {"kind": "circles", "rows": [[1, 4]]}
    assert "wait" in await show(fraction_step("add_bar", 2))
    screen.point_at("r1c2")
    assert await hear(tutor, Session(), "Can I see two fourths too?")
    assert "circles" in await show(fraction_step("add_bar", 2))
    assert screen.scene == {"kind": "circles", "rows": [[1, 4], [2, 4]]}
    assert screen.point == "r1c2" and screen.actions == 2


async def test_a_bad_step_or_a_blocked_drawing_cannot_reach_the_screen() -> None:
    screen = Screen()
    gates = ScriptedGates(ALLOW, HAZARD)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    assert await hear(tutor, Session(), "Partamos una torta.")
    show = tool(tutor, "show")
    await show(fraction_step("start_bars", 5))
    await show(fraction_step("add_bar"))
    assert not gates.spoken_texts
    assert "withheld" in await show(fraction_step("start_bars"))
    assert "circles" in gates.spoken_texts[0]
    assert screen.actions == 0


async def test_an_unconfirmed_replacement_is_never_reported_as_drawn() -> None:
    send = AsyncMock(return_value=False)
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), show=send)
    assert await hear(tutor, Session(), "Dividamos una pizza.")
    show = tool(tutor, "show")
    await show({"kind": "fraction_bars", "fractions": FRACTIONS, "title": "La barra"})
    await show({"kind": "fraction_bars", "fractions": []})
    send.assert_not_awaited()
    told = await show({"kind": "fraction_bars", "fractions": FRACTIONS})
    assert "did not confirm" in told and tutor._showing is None


async def test_a_title_can_supply_the_example_when_the_question_names_none() -> None:
    send = AsyncMock()
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="en", gates=gates, show=send)
    assert await hear(tutor, Session(), "What is a quarter?")
    visual = {"kind": "fraction_bars", "title": "One pizza", "fractions": FRACTIONS}
    await tool(tutor, "show")(visual)
    assert gates.spoken_texts == ["One pizza"]
    send.assert_awaited_once_with({**visual, "kind": "fraction_circle"})


@pytest.mark.parametrize(
    "follow_up,expected",
    [("¿Y dos cuartos?", "fraction_circle"), ("Ahora con una cinta.", "fraction_bars")],
)
async def test_an_example_carries_to_the_next_turn_until_replaced(
    follow_up: str, expected: str
) -> None:
    send = AsyncMock()
    tutor = Tutor(language="es", gates=ScriptedGates(ALLOW, ALLOW), show=send)
    await tutor.update_chat_ctx(conversation(("assistant", "Dividamos la pizza en cuartos.")))
    assert await hear(tutor, Session(), follow_up)
    # «¿Y dos cuartos?» asks to see two fourths: the drawing shows them.
    fourths = [
        {"numerator": 1, "denominator": 4, "labelled": False},
        {"numerator": 2, "denominator": 4, "labelled": False},
    ]
    await tool(tutor, "show")({"kind": "fraction_bars", "fractions": fourths})
    send.assert_awaited_once_with({"kind": expected, "fractions": fourths})


async def test_a_mismatched_spoken_example_is_reworded_before_the_voice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("aule_agent.tutor.NO_REPLY_SECONDS", 0)
    screen = Screen()
    gates = ScriptedGates(*[ALLOW] * 5)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    question = "¿Cómo se ve un cuarto?"
    assert await hear(tutor, Session(), question)
    await tool(tutor, "show")(fraction_step("start_bars"))
    right = "¿Qué parte de la barra está pintada?"
    model = Model("¿Qué parte de la pizza está pintada?", right)
    said = await step(tutor, model, conversation(("user", question)))
    assert words(said) == right and gates.spoken_texts[-1] == right
    assert len(model.asked) == 2 and model.asked[-1][1] is NOT_GIVEN
    assert screen.actions == 1


# --- objects counters picture (AUL-52) ---------------------------------------

APPLES, BALLS = (next(each for each in COUNTED if each.icon == icon) for icon in ("🍎", "⚽"))


def test_every_icon_of_the_contract_names_its_object():
    assert {each.icon for each in COUNTED} == set(visuals.COUNTING_SUBJECTS)
    assert len(COUNTED) == len({each.icon for each in COUNTED})


@pytest.mark.parametrize(
    "words,language,found",
    [
        ("¿Cuántas pelotas hay?", "es", ("⚽",)),
        ("¿Cuántas pelotas hay?", "en", ()),
        ("How many balls are there?", "en", ("⚽",)),
        ("Cambia las manzanas por globos.", None, ("🎈", "🍎")),
        # Only the plural counts: a star of praise, an apple pie, a cake of apples.
        ("¡Eres una estrella!", "es", ()),
        ("Can you teach me what one half is with an apple pie?", "en", ()),
        ("Mi mamá hizo una torta de manzana.", "es", ()),
        ("Here are five pencils and two kites.", "en", ("✏️", "🪁")),
    ],
)
def test_an_object_to_count_is_named_in_the_plural_of_the_sessions_language(words, language, found):
    assert tuple(each.icon for each in counted(words, language)) == tuple(
        each.icon for each in COUNTED if each.icon in found
    )


@pytest.mark.parametrize(
    "showing,drawn,seen",
    [
        ("counters", {"kind": "counters", "icon": "🍎", "groups": [{"count": 4}]}, APPLES),
        (
            "counters",
            {
                "kind": "counters",
                "title": "Manzanas rojas y verdes",
                "groups": [{"count": 4, "label": "rojas"}, {"count": 3, "label": "verdes"}],
            },
            APPLES,
        ),
        ("counters", {"kind": "counters", "groups": [{"count": 4}]}, None),
        (
            "counters",
            {
                "kind": "counters",
                "title": "¿Qué grupo tiene más?",
                "groups": [{"count": 4, "label": "manzanas"}, {"count": 3, "label": "pelotas"}],
            },
            None,
        ),
        ("fraction_circle", {"kind": "fraction_circle", "title": "Manzanas"}, None),
        ("counters", None, None),
    ],
)
def test_counters_picture_their_icons_object_or_the_one_their_words_name(showing, drawn, seen):
    assert pictured(showing, drawn, "es") == seen


def test_a_cake_of_apples_is_still_a_round_example():
    assert depiction.named("Mi mamá hizo una torta de manzana.", "es") == (depiction.ROUND,)
    assert (
        depiction.example("Can you teach me what one half is with an apple pie?", "", "en")
        == depiction.ROUND
    )


# --- what the student asks to see (AUL-52) -----------------------------------

CIRCLES_THIRD = {"kind": "circles", "rows": [[1, 3]]}
EIGHTHS = {"kind": "circles", "rows": [[3, 8]]}
NUMBER_LINE = {"kind": "number_line", "from": 0, "to": 1, "step": 0.25}
PICTURED_APPLES = {"kind": "counters", "icon": "🍎", "groups": [{"count": 7}]}


@pytest.mark.parametrize(
    "text,found",
    [
        ("¿Y si nos comemos dos tercios?", ((2, 3),)),
        ("Muéstrame dos cuartos y 3/6.", ((2, 4), (3, 6))),
        ("Can you teach me what one half is with an apple pie?", ((1, 2),)),
        # A part of a number or of an hour is no amount to see.
        ("¿Cuánto es la mitad de 10?", ()),
        ("Dame un tercio de nueve.", ()),
        ("Half of the 10 candies.", ()),
        ("Espera un cuarto de hora.", ()),
        ("It is a quarter past four.", ()),
        ("¿Me muestras un cuarto para las tres?", ()),
        ("¿Qué es un cuarto para las cuatro?", ()),
        ("Falta un cuarto para la una.", ()),
        ("Son las tres menos un cuarto.", ()),
        ("Muéstrame en el reloj las tres menos cuarto.", ()),
        ("Show me a quarter to three on the clock.", ()),
        # More than a whole, or more than twelve parts.
        ("Show me five thirds.", ()),
        ("Muéstrame un treceavo.", ()),
    ],
)
def test_an_amount_to_see_is_kept_as_said(text, found):
    assert depiction.amounts(text) == found


@pytest.mark.parametrize(
    "words,language,showing,drawn,expected",
    [
        ("¿Y si nos comemos dos tercios?", "es", "circles", CIRCLES_THIRD, (2, 3)),
        (
            "¿Y si me como la mitad de la barra?",
            "es",
            "bars",
            {"kind": "bars", "rows": [[2, 6]]},
            (1, 2),
        ),
        (
            "Ya. ¿Y cómo se ven dos cuartos?",
            "es",
            "circles",
            {"kind": "circles", "rows": [[1, 4]]},
            (2, 4),
        ),
        (
            "Okay. Is two fourths the same amount? Show me.",
            "en",
            "circles",
            {"kind": "circles", "rows": [[1, 1]]},
            (2, 4),
        ),
        (
            "Okay. Is two fourths the same amount? Show me.",
            "en",
            "fraction_circle",
            {"kind": "fraction_circle", "fractions": [{"numerator": 1, "denominator": 2}]},
            (2, 4),
        ),
        ("Can you teach me what one half is with an apple pie?", "en", None, None, (1, 2)),
        # Shown already: as drawn, or one part of a row cut in as many.
        (
            "¿Y cómo se ven dos cuartos?",
            "es",
            "circles",
            {"kind": "circles", "rows": [[2, 4]]},
            None,
        ),
        (
            "And what does one fifth look like?",
            "en",
            "bars",
            {"kind": "bars", "rows": [[3, 5]]},
            None,
        ),
        # Two amounts, a clock up, or an answer: nothing.
        (
            "¿Es lo mismo dos cuartos que un medio?",
            "es",
            "circles",
            {"kind": "circles", "rows": [[1, 4]]},
            None,
        ),
        ("¿Y si nos comemos dos tercios?", "es", "clock", {"kind": "clock", "hour": 3}, None),
        ("¿Son tres cuartos?", "es", "circles", {"kind": "circles", "rows": [[3, 8]]}, None),
        (
            "Creo que son tres cuartos.",
            "es",
            "circles",
            {"kind": "circles", "rows": [[3, 8]]},
            None,
        ),
        ("tres cuartos", "es", "circles", {"kind": "circles", "rows": [[3, 8]]}, None),
        ("¿Y si es tres cuartos?", "es", None, None, None),
        ("Y sí, son dos tercios.", "es", None, None, None),
        ("Es igual a seis octavos.", "es", None, None, None),
        ("I think it's three fourths.", "en", None, None, None),
        ("Is it three fourths?", "en", None, None, None),
        ("Ya pinté la mitad.", "es", None, None, None),
        ("Dibujé dos tercios en mi cuaderno.", "es", None, None, None),
        # Regression: an amount was taken from anywhere in a sentence that held a
        # request's form. Only the clause the form governs is read: an answer with a
        # question after it, a guess, what the bar is said to show and what they do
        # not want ask for nothing.
        ("Tres cuartos, ¿me explicas?", "es", "circles", EIGHTHS, None),
        ("Tres cuartos, ¿y ahora?", "es", "circles", EIGHTHS, None),
        ("¿Qué es eso, tres cuartos?", "es", "circles", EIGHTHS, None),
        ("Tres cuartos, porfa explícame.", "es", "circles", EIGHTHS, None),
        ("dos tercios me explicas", "es", "circles", EIGHTHS, None),
        ("¿Y si fuera un medio?", "es", "circles", EIGHTHS, None),
        ("¿Y si te digo que son dos tercios?", "es", "circles", EIGHTHS, None),
        ("¿Puedo poner dos tercios?", "es", "circles", EIGHTHS, None),
        ("Muestra dos tercios.", "es", "circles", EIGHTHS, None),
        ("No quiero ver dos tercios.", "es", "circles", EIGHTHS, None),
        ("Ya no quiero ver la mitad.", "es", "circles", EIGHTHS, None),
        ("No puedes dibujar dos tercios.", "es", "circles", EIGHTHS, None),
        ("How about two thirds?", "en", "circles", EIGHTHS, None),
        ("What about one half?", "en", "circles", EIGHTHS, None),
        ("Does it look like one half?", "en", "circles", EIGHTHS, None),
        ("Three fourths, can you explain why?", "en", "circles", EIGHTHS, None),
        ("What is left, one fourth?", "en", "circles", EIGHTHS, None),
        # The requests are read as before.
        ("Muéstrame dos tercios", "es", "circles", CIRCLES_THIRD, (2, 3)),
        (
            "¿Cómo se ven dos cuartos?",
            "es",
            "circles",
            {"kind": "circles", "rows": [[1, 4]]},
            (2, 4),
        ),
        (
            "Is two fourths the same as one half?",
            "en",
            "fraction_circle",
            {"kind": "fraction_circle", "fractions": [{"numerator": 1, "denominator": 2}]},
            (2, 4),
        ),
        # Regression: a part to eat over three fourths passed as one of the parts
        # drawn. Only a part asked about as such does; this one is another amount.
        (
            "¿Y si nos comemos solo un cuarto?",
            "es",
            "circles",
            {"kind": "circles", "rows": [[3, 4]]},
            (1, 4),
        ),
        ("¿Qué es un cuarto?", "es", "circles", {"kind": "circles", "rows": [[3, 4]]}, None),
        # A clock's time is no amount.
        ("¿Me muestras un cuarto para las tres?", "es", None, None, None),
        ("¿Qué es un cuarto para las cuatro?", "es", None, None, None),
        ("Muéstrame en el reloj las tres menos cuarto.", "es", None, None, None),
        ("Show me a quarter to three on the clock.", "en", None, None, None),
        # Regression: a number line that was up passed as showing any amount. Only one
        # drawn for the request may show it its own way (``shows``).
        ("¿Y si nos comemos dos tercios?", "es", "number_line", NUMBER_LINE, (2, 3)),
    ],
)
def test_one_amount_asked_for_that_the_drawing_does_not_show_is_wanted(
    words, language, showing, drawn, expected
):
    found = depiction.wanted(words, language, showing, drawn, pictures=True)
    assert found == (None if expected is None else Wanted(amount=expected))


BALLS_FOR_APPLES = "Ahora cambia las manzanas por pelotas y pregúntame cuántas hay en total."


@pytest.mark.parametrize(
    "words,language,drawn,expected",
    [
        (BALLS_FOR_APPLES, "es", PICTURED_APPLES, "⚽"),
        (
            BALLS_FOR_APPLES,
            "es",
            {"kind": "counters", "title": "Manzanas rojas y verdes", "groups": [{"count": 7}]},
            "⚽",
        ),
        ("Now make them balloons. How many are there?", "en", PICTURED_APPLES, "🎈"),
        # Plain counters stand for anything.
        (BALLS_FOR_APPLES, "es", {"kind": "counters", "groups": [{"count": 7}]}, None),
        # Talk of an object is no request.
        ("Me gusta jugar con pelotas.", "es", PICTURED_APPLES, None),
        # Regression: any object named in a request's form was wanted. Only one that
        # follows a verb that changes or draws the counters is.
        ("Bueno, ¿y con pelotas?", "es", PICTURED_APPLES, "⚽"),
        ("Pon globos.", "es", PICTURED_APPLES, "🎈"),
        ("¿Me dibujas estrellas?", "es", PICTURED_APPLES, "⭐"),
        ("¿Y cuándo me das mis estrellas?", "es", PICTURED_APPLES, None),
        ("¿Y mis estrellas?", "es", PICTURED_APPLES, None),
        ("Quiero ver mis estrellas.", "es", PICTURED_APPLES, None),
        ("¿Y si jugamos a las cartas?", "es", PICTURED_APPLES, None),
        ("¿Puedes explicarme las monedas?", "es", PICTURED_APPLES, None),
        ("¿Y si las manzanas son dulces?", "es", PICTURED_APPLES, None),
        ("And where are my stars?", "en", PICTURED_APPLES, None),
    ],
)
def test_an_object_asked_for_over_counters_of_another_is_wanted(words, language, drawn, expected):
    found = depiction.wanted(words, language, "counters", drawn, pictures=True)
    if expected is None:
        assert found is None
    else:
        assert found is not None and found.counted is not None
        assert found.amount is None and found.counted.icon == expected
    # A screen that does not picture objects wants none.
    assert depiction.wanted(words, language, "counters", drawn) is None


BALLS = Wanted(counted=next(each for each in COUNTED if each.icon == "⚽"))


@pytest.mark.parametrize(
    "showing,drawn,wanted,shown",
    [
        ("bars", {"kind": "bars", "rows": [[3, 6]]}, Wanted(amount=(1, 2)), True),
        ("circles", {"kind": "circles", "rows": [[1, 2]]}, Wanted(amount=(2, 4)), False),
        # One part of a row cut in as many is another amount («¿y si nos comemos
        # solo un quinto?»): ``wanted`` takes it as shown only when asked about as such.
        ("bars", {"kind": "bars", "rows": [[3, 5]]}, Wanted(amount=(1, 5)), False),
        # What is left unshaded is never what is shown.
        ("circles", {"kind": "circles", "rows": [[1, 4]]}, Wanted(amount=(3, 4)), False),
        # Regression: a number line, a clock, a rectangle or counters drawn for an
        # amount were refused, having no rows. Only a drawing of fractions is held to
        # an amount; any other may show it its own way, and nothing up shows nothing.
        ("number_line", NUMBER_LINE, Wanted(amount=(3, 4)), True),
        ("clock", {"kind": "clock", "hour": 2, "minute": 45}, Wanted(amount=(1, 4)), True),
        ("rectangle", {"kind": "rectangle", "width": 4, "height": 1}, Wanted(amount=(1, 4)), True),
        (
            "counters",
            {"kind": "counters", "groups": [{"count": 4}, {"count": 4}]},
            Wanted(amount=(1, 2)),
            True,
        ),
        ("dot_array", {"kind": "dot_array", "rows": 2, "columns": 4}, Wanted(amount=(1, 2)), True),
        ("polygon", {"kind": "polygon", "sides": 4}, Wanted(amount=(1, 4)), True),
        ("exercise", {"kind": "exercise", "title": "", "lines": []}, Wanted(amount=(1, 2)), True),
        (
            "fraction_bars",
            {"kind": "fraction_bars", "fractions": [{"numerator": 1, "denominator": 4}]},
            Wanted(amount=(3, 4)),
            False,
        ),
        (None, None, Wanted(amount=(1, 2)), False),
        ("diagram", {"kind": "diagram", "items": []}, Wanted(amount=(2, 3)), True),
        ("diagram", {"kind": "diagram", "items": []}, BALLS, True),
        ("counters", PICTURED_APPLES, BALLS, False),
        ("numeric_input", {"kind": "numeric_input"}, BALLS, False),
        ("counters", {"kind": "counters", "groups": [{"count": 7}]}, BALLS, True),
        ("counters", {**PICTURED_APPLES, "icon": "⚽"}, BALLS, True),
    ],
)
def test_what_a_drawing_shows_of_what_is_wanted(showing, drawn, wanted, shown):
    assert depiction.shows(showing, drawn, wanted, "es") is shown


def test_only_an_amount_over_fractions_or_an_object_over_counters_replaces_the_drawing():
    half = Wanted(amount=(1, 2))
    for kind in ("fraction_circle", "fraction_bars", "circles", "bars"):
        assert depiction.replaces(half, kind) and not depiction.replaces(BALLS, kind)
    assert depiction.replaces(BALLS, "counters") and not depiction.replaces(half, "counters")
    assert not any(depiction.replaces(each, None) for each in (half, BALLS, None))
    assert not depiction.replaces(half, "clock")


def test_what_is_wanted_is_named_with_numbers_kinds_and_icons_only():
    third = depiction.refusal(Wanted(amount=(2, 3)), "fraction_circle")
    assert "2/3" in third and "show(kind=fraction_circle)" in third
    balls = depiction.asked_note(BALLS, "count_objects")
    assert "balls" in balls and "show(kind=count_objects, icon=⚽)" in balls
    assert depiction.drawn_as(Wanted(amount=(1, 2)), depiction.LONG, None) == "fraction_bars"
    assert depiction.drawn_as(Wanted(amount=(1, 2)), None, "bars") == "fraction_bars"
    assert depiction.drawn_as(Wanted(amount=(1, 2)), depiction.CLOCK, None) == "fraction_circle"
    assert depiction.drawn_as(BALLS, depiction.ROUND, "counters") == "count_objects"


# Regression: a number line asked for by name was answered with a note to draw a
# fraction circle. An amount asked for in a drawing of their own names no kind.
@pytest.mark.parametrize(
    "words,language,amount",
    [
        ("¿Me muestras tres cuartos en la recta numérica?", "es", (3, 4)),
        ("Pon un medio en la recta numérica.", "es", (1, 2)),
        ("Can you show me one half on a number line?", "en", (1, 2)),
        ("¿Puedes dibujar un rectángulo y pintar un cuarto?", "es", (1, 4)),
        ("¿Me enseñas dos tercios con fichas?", "es", (2, 3)),
    ],
)
def test_an_amount_asked_for_in_a_drawing_of_their_own_names_no_kind(words, language, amount):
    found = depiction.wanted(words, language, None, None)

    assert found == Wanted(amount=amount, own_drawing=True)
    top, bottom = amount
    for told in (
        depiction.refusal(found, "fraction_circle"),
        depiction.asked_note(found, "fraction_circle"),
    ):
        assert f"{top}/{bottom}" in told and "kind=" not in told and "circle" not in told
    plain = depiction.wanted("¿Me explicas qué es la mitad?", "es", None, None)
    assert plain == Wanted(amount=(1, 2))
    assert "show(kind=fraction_circle)" in depiction.refusal(plain, "fraction_circle")


async def choices_of(tutor):
    """The tool chosen for the first two steps of the model in the turn heard."""
    settings, chosen = ModelSettings(), []

    async def stream(agent, ctx, tools, model_settings):
        chosen.append(model_settings.tool_choice)
        yield "A sample reply."

    with (
        patch("aule_agent.tutor.Agent.default.llm_node", stream),
        patch.object(tutor, "_said", side_effect=lambda chunks, *_, **__: chunks),
    ):
        for _ in range(2):
            async for _chunk in tutor.llm_node(llm.ChatContext.empty(), tutor.tools, settings):
                pass
    return chosen


def board_with(scene=None):
    screen = Screen()
    screen.scene = scene
    return screen


def thirds(action, n):
    return {"kind": "board_step", "change": {"action": action, "numerator": n, "denominator": 3}}


# Regression: AUL-52, «¿Y si nos comemos dos tercios?» over a third was answered by
# voice while the board kept the third: the first step is asked with show chosen.
# So is a part to eat over a drawing cut in as many, which is another amount.
@pytest.mark.parametrize(
    "scene,asked",
    [
        (CIRCLES_THIRD, "¿Y si nos comemos dos tercios?"),
        ({"kind": "circles", "rows": [[3, 4]]}, "¿Y si nos comemos solo un cuarto?"),
    ],
)
async def test_an_amount_asked_for_over_another_is_drawn_at_the_first_step(scene, asked):
    screen = board_with(scene)
    tutor = Tutor(
        language="es", gates=ScriptedGates(ALLOW), show=AsyncMock(), board_exchange=screen.exchange
    )
    assert await hear(tutor, Session(), asked)

    assert await choices_of(tutor) == [CHOSEN_SHOW, NOT_GIVEN]


# Regression: a number line drawn for «tres cuartos en la recta numérica» was refused
# as not showing them, and on a screen without the board the reply about it was held
# back to draw a fraction circle in its place.
async def test_an_amount_asked_for_on_a_number_line_is_drawn_there_and_spoken_of():
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(return_value=None))
    asked = "¿Me muestras tres cuartos en la recta numérica?"
    assert await hear(tutor, Session(), asked)
    assert tutor._turn.wanted == Wanted(amount=(3, 4), own_drawing=True)

    assert await tool(tutor, "show")(NUMBER_LINE) == SHOWN

    told = "Aquí tienes la recta: tres cuartos está en la tercera marca."
    model = Model(told)
    said = await step(tutor, model, conversation(("user", asked)))
    assert words(said) == f"{told} {LINES['es']['unsure'][0]}" and len(model.asked) == 1


# Text the model wrote as a kind stays out of the log of a refusal.
async def test_a_refused_drawing_of_a_kind_the_model_wrote_is_logged_as_other(caplog):
    caplog.set_level("INFO", logger="aule.agent.tutor")
    before, apples = str(uuid4()), str(uuid4())
    exchange = AsyncMock(
        side_effect=[
            counter_view(before),
            counter_view(apples, applied=True),
            counter_view(apples),
        ]
    )
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=exchange)
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), "Pon en la pizarra siete manzanas para contarlas.")
    assert await show({"kind": "count_objects", "count": 7, "icon": "🍎"}) == SHOWN
    assert await hear(tutor, Session(), BALLS_FOR_APPLES)
    written = "siete pelotas rojas en una fila"

    assert (await show({"kind": written})).startswith("Not drawn")

    refused = [each for each in caplog.records if each.message == "drawing refused for the request"]
    assert [each.kind for each in refused] == ["other"]
    assert written not in caplog.text


async def test_a_drawing_that_does_not_show_what_was_asked_is_refused_once_a_turn():
    screen = board_with(CIRCLES_THIRD)
    gates = ScriptedGates(*[ALLOW] * 6)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), "¿Y si nos comemos dos tercios?")

    refused = await show(thirds("add_bar", 1))

    assert refused.startswith("Not drawn") and "2/3" in refused
    assert screen.actions == 0 and not gates.spoken_texts
    assert "wait" in await show(thirds("start_bars", 2))
    assert screen.scene == {"kind": "bars", "rows": [[2, 3]]}
    # In a new turn, of two calls that do not show what it asks, the second goes through.
    assert await hear(tutor, Session(), "¿Y tres tercios?")
    assert (await show(thirds("add_bar", 1))).startswith("Not drawn")
    assert "wait" in await show(thirds("add_bar", 1))
    assert screen.scene == {"kind": "bars", "rows": [[2, 3], [1, 3]]} and screen.actions == 2


# Regression: AUL-52, «cambia las manzanas por pelotas» kept the apples on the board in
# six of ten runs: the first step draws, an apple drawn again comes out as balls, with
# the question code writes for them.
async def test_balls_asked_for_over_apples_are_drawn_as_balls_with_their_own_question():
    before, apples, balls = (str(uuid4()) for _ in range(3))
    exchange = AsyncMock(
        side_effect=[
            counter_view(before),
            counter_view(apples, applied=True),
            counter_view(apples),
            counter_view(balls, applied=True),
        ]
    )
    gates = ScriptedGates(*[ALLOW] * 6)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=exchange)
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), "Pon en la pizarra siete manzanas para contarlas.")
    assert await show({"kind": "count_objects", "count": 7, "icon": "🍎"}) == SHOWN
    assert await hear(tutor, Session(), BALLS_FOR_APPLES)
    assert await choices_of(tutor) == [CHOSEN_SHOW, NOT_GIVEN]

    exercise = {"kind": "exercise", "title": "¿Cuántas hay?", "lines": ["Siete en total."]}
    assert (await show(exercise)).startswith("Not drawn")
    told = await show({"kind": "count_objects", "count": 7, "icon": "🍎"})

    assert told == f"Drawn as balls. {SHOWN}"
    assert exchange.await_args.args[0]["replace"] == {
        "kind": "counters",
        "icon": "⚽",
        "groups": [{"count": 7}],
        "title": "¿Cuántas pelotas hay?",
    }
    spoken = "".join(
        [part async for part in tutor.llm_node(tutor.chat_ctx, tutor.tools, ModelSettings())]
    )
    assert spoken == "¿Cuántas pelotas hay?" == gates.spoken_texts[-1]


def started(numerator, denominator):
    change = {"action": "start_bars", "numerator": numerator, "denominator": denominator}
    return {"kind": "board_step", "change": change}


# Regression: AUL-52, a whole pie was drawn while the tutor told of half of one.
async def test_a_whole_under_an_asked_half_is_refused_once_and_the_half_drawn():
    screen = board_with()
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = Tutor(language="en", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    show = tool(tutor, "show")
    assert await hear(tutor, Session(), "Can you teach me what one half is with an apple pie?")
    # Nothing is up to take the place of: the model chooses.
    assert await choices_of(tutor) == [NOT_GIVEN, NOT_GIVEN]

    whole = await show(started(1, 1))

    assert whole.startswith("Not drawn") and "show(kind=fraction_circle)" in whole
    assert screen.actions == 0
    assert "circles" in await show(started(1, 2))
    assert screen.scene == {"kind": "circles", "rows": [[1, 2]]}


@pytest.mark.parametrize(
    "answer",
    [
        "¿Son tres cuartos?",
        "Creo que son tres cuartos.",
        "tres cuartos",
        # Regression: an answer with a question after it, a guess, what the drawing
        # is said to show and what they do not want chose the show tool for the
        # first step and had the drawing kept refused.
        "Tres cuartos, ¿me explicas?",
        "Tres cuartos, ¿y ahora?",
        "¿Qué es eso, tres cuartos?",
        "¿Y si fuera un medio?",
        "Muestra dos tercios.",
        "No quiero ver dos tercios.",
    ],
)
async def test_an_answer_about_the_drawing_draws_nothing_and_refuses_nothing(answer):
    screen = board_with({"kind": "circles", "rows": [[3, 8]]})
    gates = ScriptedGates(ALLOW, ALLOW)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(), board_exchange=screen.exchange)
    await tutor.update_chat_ctx(conversation(("assistant", "¿Qué fracción está pintada?")))
    assert await hear(tutor, Session(), answer)

    assert await choices_of(tutor) == [NOT_GIVEN, NOT_GIVEN] and screen.actions == 0
    mark = {"kind": "board_step", "change": {"action": "mark", "part": "r1c1"}}
    assert "wait" in await tool(tutor, "show")(mark) and screen.actions == 1


async def test_a_turn_that_asks_to_see_something_is_about_the_board_though_it_says_mira():
    asked = "Mira, ¿y si me como la mitad?"
    tutor = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 3), show=AsyncMock())
    assert await hear(tutor, Session(), asked)
    model = Model(LOOK, "Muy bien.")

    await step(tutor, model, conversation(("user", asked)))

    # The look at a clock that is not drawn was held to the screen: asked again.
    assert len(model.asked) == 2
    own = Tutor(language="es", gates=ScriptedGates(*[ALLOW] * 2), show=AsyncMock())
    assert await hear(own, Session(), "Mira mi cuaderno.")
    looked = Model(LOOK)
    await step(own, looked, conversation(("user", "Mira mi cuaderno.")))
    assert len(looked.asked) == 1


async def test_nothing_is_wanted_with_an_exercise_open_after_a_stop_or_with_the_engine():
    asked = "¿Y si nos comemos dos tercios?"
    free = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW),
        show=AsyncMock(),
        board_exchange=board_with(CIRCLES_THIRD).exchange,
    )
    assert await hear(free, Session(), asked)
    assert free._turn.wanted == Wanted(amount=(2, 3))

    exercise = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW),
        show=AsyncMock(),
        board_exchange=board_with(CIRCLES_THIRD).exchange,
        checker=ScriptedChecker(exercise=OpenExercise(1, "2 + 3")),
    )
    assert await hear(exercise, Session(), asked)
    assert exercise._turn.wanted is None

    stopped = Tutor(
        language="es",
        gates=ScriptedGates(HAZARD, ALLOW),
        show=AsyncMock(),
        board_exchange=board_with(CIRCLES_THIRD).exchange,
    )
    assert not await hear(stopped, Session(), "¿Lo desenchufo?")
    assert await hear(stopped, Session(), asked)
    assert stopped._turn.wanted is None

    engine = ScriptedEngine([Line("hola")], Reply(converse="No hints."))
    scripted = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW, ALLOW),
        show=AsyncMock(),
        board_exchange=board_with(CIRCLES_THIRD).exchange,
        engine=engine,
    )
    answered, _ = await scripted_turn(scripted, Session(), asked)
    assert answered and scripted._turn.wanted is None

    # A screen that does not picture objects: the apples drawn before are not changed for balls.
    plain = Tutor(
        language="es",
        gates=ScriptedGates(ALLOW),
        show=AsyncMock(),
        board_exchange=Screen().exchange,
    )
    plain._showing, plain._drawn = "counters", dict(PICTURED_APPLES)
    assert await hear(plain, Session(), BALLS_FOR_APPLES)
    assert plain._turn.wanted is None


# --- the requests and the answers of the second pass (AUL-52) -----------------
# The first fixes read a request only in the words after its form, and took any
# drawing that is not of fractions for one that shows the amount. Both lists are
# held here, whole: what must be read as a request, and what must not.

THREE_FOURTHS_BARS = {"kind": "fraction_bars", "fractions": [{"numerator": 3, "denominator": 4}]}
PLAIN_COUNTERS = {"kind": "counters", "groups": [{"count": 4}, {"count": 4}]}
NOT_OF_FRACTIONS = [
    PLAIN_COUNTERS,
    PICTURED_APPLES,
    NUMBER_LINE,
    {"kind": "rectangle", "width": 4, "height": 1},
    {"kind": "polygon", "sides": 4},
    {"kind": "dot_array", "rows": 2, "columns": 4},
    {"kind": "exercise", "title": "", "lines": []},
]
AN_AMOUNT_ASKED_FOR = [
    ("¿Me muestras dos tercios de una pizza?", "es", (2, 3)),
    ("Muéstrame dos tercios", "es", (2, 3)),
    ("¿Y si nos comemos dos tercios?", "es", (2, 3)),
    ("¿Cómo se ven dos cuartos?", "es", (2, 4)),
    # A courtesy or a hesitation between commas.
    ("Muéstrame, por favor, dos tercios.", "es", (2, 3)),
    ("¿Y si nos comemos, no sé, dos tercios?", "es", (2, 3)),
    ("Could you show me, please, two thirds?", "en", (2, 3)),
    # The amount said first, and a form that points back at it.
    ("Dos cuartos, ¿me los muestras?", "es", (2, 4)),
    ("Dos cuartos, ¿cómo se ven?", "es", (2, 4)),
    ("¿Dos cuartos cómo se ven?", "es", (2, 4)),
    # Bare «muestra» with the board named, and a negative question.
    ("Muestra dos tercios en la pizarra.", "es", (2, 3)),
    ("¿No me muestras dos tercios?", "es", (2, 3)),
    ("¿Por qué no me muestras dos tercios?", "es", (2, 3)),
    ("¿No puedes dibujar dos tercios?", "es", (2, 3)),
    ("Can't you show me two thirds?", "en", (2, 3)),
    ("Why don't you show me two thirds?", "en", (2, 3)),
    # One amount in place of another.
    ("En vez de un tercio, dos tercios.", "es", (2, 3)),
    ("Mejor dos tercios en vez de un tercio.", "es", (2, 3)),
    ("Two thirds instead of one third.", "en", (2, 3)),
    # A part to eat is another amount, also over a drawing cut in as many.
    ("¿Y si nos comemos solo un cuarto?", "es", (1, 4)),
]
# A comparison names two amounts: it asks for the one the drawing up does not show.
THE_SAME = "Is two fourths the same as one half?"
HALF = {"kind": "circles", "rows": [[1, 2]]}
AN_ANSWER_OR_A_REFUSAL = [
    ("Tres cuartos.", "es"),
    ("¿Son tres cuartos?", "es"),
    ("Creo que son tres cuartos.", "es"),
    ("Tres cuartos, ¿me explicas?", "es"),
    ("Tres cuartos, ¿y ahora?", "es"),
    ("¿Qué es eso, tres cuartos?", "es"),
    ("Tres cuartos, porfa explícame.", "es"),
    ("dos tercios me explicas", "es"),
    ("¿Y si fuera un medio?", "es"),
    ("¿Puedo poner dos tercios?", "es"),
    ("¿Y si te digo que son dos tercios?", "es"),
    ("How about two thirds?", "en"),
    ("What about one half?", "en"),
    ("Does it look like one half?", "en"),
    ("Three fourths, can you explain why?", "en"),
    ("What is left, one fourth?", "en"),
    ("Is it two thirds?", "en"),
    # What they do not want, and a statement of what cannot be done.
    ("No quiero ver dos tercios.", "es"),
    ("Ya no quiero ver la mitad.", "es"),
    ("No puedes dibujar dos tercios.", "es"),
    # «En vez de» and "instead" in an answer: what they meant, wrote or got.
    ("How about one half instead?", "en"),
    ("Entonces es un medio en vez de un cuarto.", "es"),
    ("Quise decir un medio en vez de un tercio.", "es"),
    ("I meant one half instead of one fourth.", "en"),
    ("Puse dos tercios en vez de un tercio.", "es"),
    ("So it's one half instead of one third?", "en"),
    ("Me salió un medio en vez de tres octavos.", "es"),
    # A refusal that ends in a question mark, and what they can see for themselves.
    ("No quiero ver dos tercios, ok?", "es"),
    ("No quiero ver dos tercios, ya?", "es"),
    ("No quiero ver dos tercios?", "es"),
    ("Ya no quiero ver la mitad, sí?", "es"),
    ("No puedes dibujar dos tercios, o sí?", "es"),
    ("¿No puedes ver que son dos tercios?", "es"),
    ("¿Y si no quiero ver dos tercios?", "es"),
]
AN_OBJECT_ASKED_FOR = [
    ("¿Y si contamos pelotas?", "es", "⚽"),
    ("¿Y si fueran pelotas?", "es", "⚽"),
    ("¿Y si ahora son pelotas?", "es", "⚽"),
    ("Muéstrame pelotas.", "es", "⚽"),
    ("Quiero ver pelotas.", "es", "⚽"),
    ("¿Me muestras pelotas?", "es", "⚽"),
    ("Pelotas en vez de manzanas.", "es", "⚽"),
    ("¿Podemos contar pelotas en vez de manzanas?", "es", "⚽"),
    ("Bueno, ¿y con pelotas?", "es", "⚽"),
    ("Pon globos.", "es", "🎈"),
    ("¿Me dibujas estrellas?", "es", "⭐"),
    ("Now make them balloons", "en", "🎈"),
    ("Show me balloons.", "en", "🎈"),
    ("What about balloons?", "en", "🎈"),
    ("Can you show me balls instead?", "en", "⚽"),
    ("What if they were balloons?", "en", "🎈"),
    ("I want to see balloons.", "en", "🎈"),
]
TALK_THAT_NAMES_AN_OBJECT = [
    # A possessive: a reward of their own, not what the counters picture.
    ("¿Y cuándo me das mis estrellas?", "es"),
    ("¿Y mis estrellas?", "es"),
    ("Quiero ver mis estrellas.", "es"),
    ("And where are my stars?", "en"),
    ("I want to see my stars", "en"),
    # A verb that neither shows, draws, changes nor counts it.
    ("¿Y si jugamos a las cartas?", "es"),
    ("¿Puedes explicarme las monedas?", "es"),
    ("¿Y si las manzanas son dulces?", "es"),
    # «En vez de» after anything but a bare noun.
    ("Prefiero jugar con pelotas en vez de contar manzanas.", "es"),
    ("En mi casa tengo globos en vez de manzanas.", "es"),
    ("I have balloons at home instead of apples.", "en"),
    ("Prefiero caramelos en vez de tarea.", "es"),
    # After the noun, a place, a time, a condition, a relative clause or another noun.
    ("How about we play cards?", "en"),
    ("What about a game with cards?", "en"),
    ("What about the stars you promised me?", "en"),
    ("Quiero ver las estrellas del cielo.", "es"),
    ("¿Podemos ver las estrellas esta noche?", "es"),
    ("Can we see the stars tonight?", "en"),
    ("¿Puedes contar hasta diez con los dedos y no con pelotas?", "es"),
    ("¿Me pones estrellas si lo hago bien?", "es"),
    ("¿Y si hacemos pelotas de nieve?", "es"),
    ("¿Y si hacemos pelotas y jugamos?", "es"),
    ("Can you make the stars come out?", "en"),
]


@pytest.mark.parametrize("drawn", [CIRCLES_THIRD, THREE_FOURTHS_BARS, *NOT_OF_FRACTIONS, None])
@pytest.mark.parametrize("words,language,amount", AN_AMOUNT_ASKED_FOR)
def test_an_amount_asked_for_is_wanted_over_whatever_does_not_show_it(
    words, language, amount, drawn
):
    showing = drawn["kind"] if drawn else None

    found = depiction.wanted(words, language, showing, drawn, pictures=True)

    assert found == Wanted(amount=amount)
    # Only over a drawing of fractions does it take the drawing's place at the first step.
    assert depiction.replaces(found, showing) is (showing in depiction.FRACTIONS)


@pytest.mark.parametrize(
    "drawn,amount",
    [
        (HALF, (2, 4)),
        ({"kind": "fraction_circle", "fractions": [{"numerator": 1, "denominator": 2}]}, (2, 4)),
        # Neither is up: two things are asked for, and no one of them is drawn first.
        (CIRCLES_THIRD, None),
        (PLAIN_COUNTERS, None),
        (None, None),
    ],
)
def test_a_comparison_of_two_amounts_asks_for_the_one_the_drawing_does_not_show(drawn, amount):
    showing = drawn["kind"] if drawn else None

    found = depiction.wanted(THE_SAME, "en", showing, drawn, pictures=True)

    assert found == (None if amount is None else Wanted(amount=amount))


@pytest.mark.parametrize(
    "drawn,amount,held",
    [
        ({"kind": "bars", "rows": [[3, 6]]}, (1, 2), True),
        ({"kind": "circles", "rows": [[1, 2]]}, (2, 4), False),
        ({"kind": "circles", "rows": [[1, 4]]}, (3, 4), False),
        ({"kind": "diagram", "items": []}, (2, 3), True),
        (None, (1, 2), False),
        *[(drawn, (1, 2), False) for drawn in NOT_OF_FRACTIONS],
    ],
)
def test_a_drawing_already_up_shows_an_amount_only_as_one_of_fractions_does(drawn, amount, held):
    showing = drawn["kind"] if drawn else None

    assert depiction.holds(showing, drawn, amount) is held
    # Drawn for the request, a kind that is not of fractions may show it its own way.
    if drawn in NOT_OF_FRACTIONS:
        assert depiction.shows(showing, drawn, Wanted(amount=amount), "es")


@pytest.mark.parametrize("drawn", [EIGHTHS, PLAIN_COUNTERS, NUMBER_LINE, None])
@pytest.mark.parametrize("words,language", AN_ANSWER_OR_A_REFUSAL)
def test_an_answer_a_guess_or_a_refusal_wants_nothing_over_any_drawing(words, language, drawn):
    showing = drawn["kind"] if drawn else None

    assert depiction.wanted(words, language, showing, drawn, pictures=True) is None


@pytest.mark.parametrize(
    "said,asked,language",
    [
        ("la mitad de 10", "¿Me muestras la mitad de 10?", "es"),
        ("un cuarto de hora", "Muéstrame un cuarto de hora.", "es"),
        ("un cuarto para las tres", "¿Me muestras un cuarto para las tres?", "es"),
        ("las tres menos cuarto", "Muéstrame las tres menos cuarto.", "es"),
        ("quarter to three", "Show me a quarter to three.", "en"),
    ],
)
def test_a_part_of_a_number_or_of_an_hour_is_no_amount_to_see(said, asked, language):
    assert depiction.amounts(said) == () == depiction.amounts(asked)
    for drawn in (EIGHTHS, PLAIN_COUNTERS, None):
        showing = drawn["kind"] if drawn else None
        assert depiction.wanted(asked, language, showing, drawn) is None


@pytest.mark.parametrize("words,language,icon", AN_OBJECT_ASKED_FOR)
def test_an_object_asked_for_is_wanted_over_pictured_counters_of_another(words, language, icon):
    found = depiction.wanted(words, language, "counters", PICTURED_APPLES, pictures=True)

    assert found is not None and found.amount is None
    assert found.counted is not None and found.counted.icon == icon
    assert depiction.replaces(found, "counters")
    # Plain counters stand for anything, and a screen that pictures nothing wants none.
    assert depiction.wanted(words, language, "counters", PLAIN_COUNTERS, pictures=True) is None
    assert depiction.wanted(words, language, "counters", PICTURED_APPLES) is None


@pytest.mark.parametrize("words,language", TALK_THAT_NAMES_AN_OBJECT)
def test_talk_that_names_an_object_asks_nothing_of_the_counters(words, language):
    assert depiction.wanted(words, language, "counters", PICTURED_APPLES, pictures=True) is None


def test_what_about_asks_for_an_object_over_counters_and_never_for_an_amount():
    asked = "What about balloons?"
    balloons = depiction.wanted(asked, "en", "counters", PICTURED_APPLES, pictures=True)
    assert balloons is not None and balloons.counted is not None
    assert balloons.counted.icon == "🎈"
    # After a question about the drawing, the same words with an amount are an answer.
    for drawn in (EIGHTHS, PICTURED_APPLES):
        guess = depiction.wanted("What about one half?", "en", drawn["kind"], drawn, pictures=True)
        assert guess is None
    # Over a drawing of fractions there are no counters to change.
    assert depiction.wanted(asked, "en", "circles", EIGHTHS, pictures=True) is None


@pytest.mark.parametrize(
    "scene,words,language,amount",
    [*[(CIRCLES_THIRD, *row) for row in AN_AMOUNT_ASKED_FOR], (HALF, THE_SAME, "en", (2, 4))],
)
async def test_an_amount_asked_for_over_fractions_of_another_chooses_show_first(
    scene, words, language, amount
):
    screen = board_with(scene)
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(ALLOW),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    assert await hear(tutor, Session(), words)

    assert tutor._turn.wanted == Wanted(amount=amount)
    assert await choices_of(tutor) == [CHOSEN_SHOW, NOT_GIVEN]


@pytest.mark.parametrize("words,language", AN_ANSWER_OR_A_REFUSAL)
async def test_an_answer_a_guess_or_a_refusal_chooses_no_tool_and_keeps_the_drawing(
    words, language
):
    screen = board_with(EIGHTHS)
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(ALLOW, ALLOW),
        show=AsyncMock(),
        board_exchange=screen.exchange,
    )
    question = "¿Qué fracción está pintada?" if language == "es" else "What fraction is shaded?"
    await tutor.update_chat_ctx(conversation(("assistant", question)))
    assert await hear(tutor, Session(), words)

    assert tutor._turn.wanted is None
    assert await choices_of(tutor) == [NOT_GIVEN, NOT_GIVEN] and screen.actions == 0
    mark = {"kind": "board_step", "change": {"action": "mark", "part": "r1c1"}}
    assert "wait" in await tool(tutor, "show")(mark) and screen.actions == 1


async def apples_up(language):
    """A tutor whose board pictures seven apples, drawn in an earlier turn."""
    before, apples = str(uuid4()), str(uuid4())
    exchange = AsyncMock(
        side_effect=[counter_view(before), counter_view(apples, applied=True), counter_view(apples)]
    )
    gates = ScriptedGates(*[ALLOW] * 6)
    tutor = Tutor(language=language, gates=gates, show=AsyncMock(), board_exchange=exchange)
    assert await hear(tutor, Session(), "Pon en la pizarra siete manzanas para contarlas.")
    assert await tool(tutor, "show")({"kind": "count_objects", "count": 7, "icon": "🍎"}) == SHOWN
    return tutor


@pytest.mark.parametrize("words,language,icon", AN_OBJECT_ASKED_FOR)
async def test_an_object_asked_for_over_counters_of_another_chooses_show_first(
    words, language, icon
):
    tutor = await apples_up(language)
    assert await hear(tutor, Session(), words)

    wanted = tutor._turn.wanted
    assert wanted is not None and wanted.counted is not None and wanted.counted.icon == icon
    assert await choices_of(tutor) == [CHOSEN_SHOW, NOT_GIVEN]


@pytest.mark.parametrize("words,language", TALK_THAT_NAMES_AN_OBJECT)
async def test_talk_that_names_an_object_chooses_no_tool_over_the_counters(words, language):
    tutor = await apples_up(language)
    assert await hear(tutor, Session(), words)

    assert tutor._turn.wanted is None
    assert await choices_of(tutor) == [NOT_GIVEN, NOT_GIVEN]


# Regression: with counters up, «¿Me muestras dos tercios de una pizza?» was read as
# shown already, and the reply told of two thirds over the counters. A drawing that
# was up shows an amount only as a drawing of fractions does.
async def test_an_amount_asked_for_over_counters_is_drawn_before_the_reply_speaks_of_it():
    gates = ScriptedGates(*[ALLOW] * 6)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(return_value=None))
    tutor._showing, tutor._drawn = "counters", dict(PLAIN_COUNTERS)
    asked = "¿Me muestras dos tercios de una pizza?"
    assert await hear(tutor, Session(), asked)
    assert tutor._turn.wanted == Wanted(amount=(2, 3))
    told = "Aquí tienes dos tercios de la pizza."
    circle = {
        "kind": "fraction_circle",
        "fractions": [{"numerator": 2, "denominator": 3, "labelled": False}],
    }
    model = Model(told, circle)

    first = await step(tutor, model, conversation(("user", asked)))

    # Nothing of the reply was said: the step was asked again with show chosen.
    assert calls(first) == ["show"] and told not in words(first)
    (_, auto), (again, chosen) = model.asked
    assert (auto, chosen) == (NOT_GIVEN, CHOSEN_SHOW)
    assert "speaks of 2/3" in again.notes and "show(kind=fraction_circle)" in again.notes
    # The circle goes up, and the reply about it is said.
    assert await tool(tutor, "show")(circle) == SHOWN
    said = await step(tutor, Model(told), conversation(("user", asked)))
    assert words(said) == f"{told} {LINES['es']['unsure'][0]}"


# Regression: once the two thirds asked for were drawn, the reply that said what is
# left («queda un tercio») was left out whole, and the fixed line was said in its
# place. What a reply says is left is what the drawing leaves unshaded.
async def test_the_part_left_is_said_as_written_once_the_amount_asked_for_is_drawn():
    gates = ScriptedGates(*[ALLOW] * 6)
    tutor = Tutor(language="es", gates=gates, show=AsyncMock(return_value=None))
    third = {"kind": "fraction_circle", "fractions": [{"numerator": 1, "denominator": 3}]}
    tutor._showing, tutor._drawn = "fraction_circle", third
    asked = "¿Y si nos comemos dos tercios?"
    assert await hear(tutor, Session(), asked)
    assert tutor._turn.wanted == Wanted(amount=(2, 3))
    thirds = [{"numerator": 2, "denominator": 3, "labelled": False}]
    assert await tool(tutor, "show")({"kind": "fraction_circle", "fractions": thirds}) == SHOWN
    told = "Mira la torta: si nos comemos dos tercios, queda un tercio."

    said = await step(tutor, Model(told), conversation(("user", asked)))

    assert words(said) == told
