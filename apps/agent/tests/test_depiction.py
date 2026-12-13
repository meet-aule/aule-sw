"""Synthetic examples for the voice and both representations of the same drawing."""

from unittest.mock import AsyncMock

import pytest
from livekit.agents.types import NOT_GIVEN
from test_backing import Model, conversation, step, words
from test_board import Screen
from test_tutor import ALLOW, HAZARD, ScriptedGates, Session, hear, tool

from aule_agent import depiction, visuals
from aule_agent.backing import Again, State, resolve
from aule_agent.depiction import COUNTED, counted, pictured
from aule_agent.tutor import SHOWN, Tutor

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
    await tool(tutor, "show")({"kind": "fraction_bars", "fractions": FRACTIONS})
    send.assert_awaited_once_with({"kind": expected, "fractions": FRACTIONS})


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
