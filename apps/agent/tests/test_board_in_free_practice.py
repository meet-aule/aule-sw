"""The board goes with the exercise that the tutor asks aloud, which it neither
posed nor drew: what is up is of the question asked, or it is taken off, and code
draws what it can (``Tutor._brings_the_board``). Every case here is invented."""

from unittest.mock import AsyncMock

import pytest
from test_backing import Model, conversation, step, words
from test_board import Page, written
from test_review import BOXES, CAKE, reviewing
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session, hear, tool
from test_written import CRATES, FIRST, SECOND, TEACH, hears, no_wait  # noqa: F401

from aule_agent import answers, board_refresh
from aule_agent.tutor import SHOWN, Tutor

SOLVED = written("Son 18 metros de cinta en total.")
FIELD = {"kind": "rectangle", "width": 5, "height": 3, "unit": "cm"}
# A grid drawn by hand, with one word beside it.
GRID = {
    "kind": "diagram",
    "items": [
        {"part": "d1", "shape": "box", "points": [[10, 10], [60, 50]]},
        {"part": "d2", "shape": "line", "points": [[10, 30], [60, 30]]},
        {"part": "d3", "shape": "text", "points": [[30, 60]], "label": "Largo"},
    ],
}
PENCILS = written("Ana tiene 47 cajas con 36 lápices cada una.", "¿Cuántos lápices tiene?")
TIMES = written("47 × 36 = ?")
PATTERN = written("3, 7, 11, ?")
EIGHTHS = written("3/4 + 1/8 = ?")
LINE = {"kind": "number_line", "from": 0, "to": 20, "step": 2, "marks": [8]}
CLOCK = {"kind": "clock", "title": "¿Qué hora es?", "hour": 3}
FRUIT = {"kind": "bar_chart", "categories": ["Peras", "Uvas"], "values": [8, 12]}

NINE_BY_FOUR = "Ahora un rectángulo de 9 metros de largo y 4 de ancho. ¿Cuál es su área?"
SEQUENCE = "Escucha esta secuencia: 3, 7, 11. ¿Qué número sigue?"
EQUALITY = "¿Qué número falta en esta igualdad: 12 + 8 = ? + 5?"
SHARING = "Repartes 48 canicas entre 6 amigos. ¿Cuántas le tocan a cada uno?"
SQUARE = "Un cuadrado tiene 9 cm de lado. ¿Cuál es su perímetro?"
WEIGHTS = "Una bolsa pesa 3 kilos y otra 12. ¿Cuánto pesan juntas?"


def rectangle(width, height, unit=None):
    return {"kind": "rectangle", "width": width, "height": height} | (
        {"unit": unit} if unit else {}
    )


async def practising(page, drawn, *, gates=None, checker=None):
    """A tutor in free practice, with this drawing of its own on the board."""
    tutor = Tutor(
        language="es",
        gates=gates or ScriptedGates(*[ALLOW] * 40),
        show=AsyncMock(),
        board_exchange=page.exchange,
        checker=checker or ScriptedChecker(posed="Exercise open."),
    )
    assert await hear(tutor, Session(), "Empecemos.")
    # Kept as the tutor keeps what goes up, however it was drawn.
    page.up = drawn
    tutor._showing, tutor._drawn = drawn["kind"], dict(drawn)
    tutor._sent = board_refresh.Sent({"replace": drawn}, dict(drawn), tutor._turn, page.revision)
    return tutor


async def goes_on(tutor, said, *steps):
    """The student's turn, and the tutor's reply to it, joined to the conversation."""
    assert await hear(tutor, Session(), said)
    model = Model(*steps)
    chunks = await step(tutor, model, conversation(("user", said)))
    assert model.steps == [] and len(model.asked) == len(steps)
    context = tutor.chat_ctx.copy()
    context.add_message(role="user", content=said)
    context.add_message(role="assistant", content=words(chunks))
    await tutor.update_chat_ctx(context)
    return words(chunks)


# Regression: #952. An exercise the model made up aloud, neither posed nor drawn, was
# compared with nothing: the drawing of the one before stayed for the next ten turns.
@pytest.mark.parametrize(
    ("drawn", "asked"),
    [
        # The card of the last right answer, under three other exercises.
        (SOLVED, [(NINE_BY_FOUR, rectangle(9, 4, "m")), (SEQUENCE, None), (EQUALITY, None)]),
        # A rectangle, under two others.
        (
            FIELD,
            [
                ("Ahora uno de 8 por 2. ¿Cuál es su área?", rectangle(8, 2)),
                (
                    "Imagina un rectángulo de 6 cm de largo y 4 cm de ancho. ¿Cuánto mide su borde"
                    "?",
                    rectangle(6, 4, "cm"),
                ),
            ],
        ),
        # A drawing with no number to compare.
        (GRID, [(SHARING, None), (SQUARE, None), (WEIGHTS, None)]),
        (GRID, [("Ahora dime: ¿cuánto es 48 entre 6?", written("48 ÷ 6 = ?"))]),
        (GRID, [(SQUARE, None)]),
        (GRID, [(WEIGHTS, None)]),
        (SOLVED, [(SEQUENCE, None)]),
        (SOLVED, [(EQUALITY, None)]),
    ],
)
async def test_the_board_follows_the_exercise_made_up_aloud(drawn, asked):
    page = Page()
    gates = ScriptedGates(*[ALLOW] * 40)
    tutor = await practising(page, drawn, gates=gates)
    for reply, up in asked:
        assert await goes_on(tutor, "Listo.", reply) == reply
        assert page.up == up and tutor._drawn == up
        # A follow-up is of that same exercise.
        assert await goes_on(tutor, "Mmm.", "¿Qué harías primero?")
        assert page.up == up
    # Nothing more was asked of any model, the gate of what is said included.
    follow_ups = ["¿Qué harías primero?"] * len(asked)
    assert gates.spoken_texts == [
        line
        for pair in zip([reply for reply, _ in asked], follow_ups, strict=True)
        for line in pair
    ]


# Regression: #952. With an exercise left open behind it, nothing asked aloud was read.
async def test_an_exercise_left_open_does_not_hold_the_board():
    page = Page()
    tutor = await practising(page, FIELD)
    await tool(tutor, "pose_exercise")({"expression": "5 × 3"})
    assert page.up == FIELD
    await goes_on(tutor, "No sé.", SHARING)
    assert tutor._checker.exercise is not None and page.up is None


# Regression: #952. The last question of the exam left its card up for the practice after
# it: with nothing written for it, it is never over, and with it, code went no further.
async def test_the_card_of_the_last_exam_question_goes_with_it():
    page = Page()
    tutor, _, _ = reviewing(BOXES, board_exchange=page.exchange)
    page.up = BOXES.show
    tutor._showing, tutor._drawn = "exercise", dict(BOXES.show)

    # Not while it is still to be answered.
    assert await goes_on(tutor, "a ver", SHARING) == SHARING
    assert page.up == BOXES.show
    assert await goes_on(tutor, "24", f"¡Eso es! {NINE_BY_FOUR}")
    assert tutor._review.reached and not tutor._review.done
    assert page.up == rectangle(9, 4, "m")


async def test_one_more_like_the_question_takes_its_card_off_and_not_the_exam_on():
    page = Page()
    tutor, sent, _ = reviewing(BOXES, CAKE, board_exchange=page.exchange)
    page.up = BOXES.show
    tutor._showing, tutor._drawn = "exercise", dict(BOXES.show)

    one_more = "¡Eso es! Una más antes de la pregunta 5: 4 cajas con 2 lápices. ¿Cuántos hay?"
    assert await goes_on(tutor, "24", one_more) == one_more
    # Its boxes had 6 pencils, and the next question waits for this one.
    assert page.up is None and page.drawn == [] and sent == []


async def test_the_card_of_what_is_right_goes_once_the_exam_is_over():
    page = Page()
    tutor, _, _ = reviewing(CRATES, board_exchange=page.exchange)
    assert await hears(tutor, "24") == FIRST
    assert await hears(tutor, "5 por 3, 15 lápices") == SECOND
    assert page.up == TEACH.show
    await hears(tutor, "No, son 15.")
    assert page.up == TEACH.show_truth

    assert await goes_on(tutor, "Sí, clarísimo.", SHARING) == SHARING
    assert tutor._review.done and page.up is None


STAYS = [
    # A smaller step of what is up.
    ("es", TIMES, "Vamos por partes. ¿Cuánto es 40 por 36?"),
    ("es", TIMES, "Primero las decenas: ¿cuánto es 40 por 30?"),
    ("es", TIMES, "47 es 40 más 7. ¿Cuánto es 7 por 36?"),
    ("en", TIMES, "Let's go by parts. What is 40 times 36?"),
    ("es", PENCILS, "Piensa en 2 cajas con 36 lápices. ¿Cuántos lápices hay?"),
    ("es", FIELD, "Suma 5 más 3. ¿Cuánto es?"),
    ("es", FIELD, "Eso, 8. ¿Y cuánto es 8 por 2?"),
    ("es", FIELD, "Si quitas una fila de 5, ¿cuántos cuadraditos quedan?"),
    ("es", FIELD, "Bien. ¿Cuánto es 10 más 6?"),
    ("es", PATTERN, "Si sumas 4 cada vez, ¿qué número sigue después de 15?"),
    ("es", EIGHTHS, "Pasa 3/4 a octavos. ¿Cuántos octavos son?"),
    ("es", LINE, "Desde el 8, avanza 6. ¿A qué número llegas?"),
    ("en", FIELD, "Count by 5, 3 times. Where do you get?"),
    ("es", written("1 250 + 375 = ?"), "Primero 1000 más 300. ¿Cuánto es?"),
    # It is asked about with no number, or with those worked out of it.
    ("es", FIELD, "¿Cuánto mide el borde?"),
    ("es", FIELD, "No, son 15. ¿Cuántos cuadraditos hay en cada fila?"),
    ("es", FIELD, "El área es 15 y el borde mide 16. ¿Cuál es mayor?"),
    ("es", FIELD, "Ahora imagina que lo cortas por la mitad. ¿Qué figura queda?"),
    ("es", FRUIT, "Cada raya vale 2 y la barra llega a la 6. ¿Cuántas uvas son?"),
    ("en", FRUIT, "How many more grapes than pears are there?"),
    # The same exercise, told in other words or begun again.
    ("es", PENCILS, "Ahora este problema: 47 cajas con 36 lápices. ¿Qué operación harías?"),
    ("es", FIELD, "Ahora un rectángulo de 5 cm de largo y 3 de ancho. ¿Cuál es su área?"),
    ("es", GRID, "El largo tiene 7 cuadraditos y el ancho 4. ¿Cuántos hay en total?"),
    ("es", GRID, "El largo mide 7 y el ancho 4. ¿Cuál es el área?"),
    # Nothing is asked, or only whether to go on, how they did it, or their day.
    ("es", SOLVED, "¡Muy bien, son 18 metros!"),
    ("es", SOLVED, "¿Quieres otro problema?"),
    ("es", FIELD, "Casi: no son 12. ¿Cómo lo pensaste?"),
    ("en", SOLVED, "Great job! Shall we try another one?"),
]
GOES = [
    ("es", SOLVED, NINE_BY_FOUR),
    ("es", SOLVED, SEQUENCE),
    ("es", SOLVED, EQUALITY),
    ("es", FIELD, "Muy bien, son 15. Ahora uno de 8 por 2. ¿Cuál es su área?"),
    ("es", FIELD, "Ahora otro: 6 cm de largo y 4 cm de ancho. ¿Cuál es su área?"),
    ("es", FIELD, "Vamos con otro problema: tienes 5 caramelos y te dan 9. ¿Cuántos tienes?"),
    ("es", FIELD, "¿Cuánto es 9 por 7?"),
    ("es", GRID, SHARING),
    ("es", GRID, SQUARE),
    ("es", GRID, WEIGHTS),
    ("es", PENCILS, "¡Eso es! Ahora, 5 bolsas con 7 caramelos. ¿Cuántos caramelos hay?"),
    ("es", PENCILS, "Una más, parecida: 8 cajas con 36 lápices. ¿Cuántos lápices hay?"),
    ("es", FIELD, "Pasemos a otra cosa: ¿cuánto es 56 entre 8?"),
    ("es", PATTERN, "Muy bien, es 15. Ahora esta: 5, 10, 20. ¿Qué sigue?"),
    # A number in common, or one that could be worked out of it, is there by chance.
    ("es", FIELD, "Tienes 5 caramelos y te dan 9. ¿Cuántos tienes?"),
    ("es", CLOCK, "Compras 3 panes de 2 soles. ¿Cuánto pagas?"),
    ("es", EIGHTHS, "Tienes 24 canicas y regalas 9. ¿Cuántas quedan?"),
    ("en", FIELD, "Great! Now a rectangle 9 cm long and 4 cm wide. What is its area?"),
    ("en", FIELD, "You share 48 marbles among 6 friends. How many does each one get?"),
    ("en", GRID, "A square has a side of 9 cm. What is its perimeter?"),
    ("en", SOLVED, "Listen to this sequence: 3, 7, 11. What number comes next?"),
    ("en", PENCILS, "One more like it: 8 boxes with 36 pencils. How many pencils are there?"),
]


@pytest.mark.parametrize(
    ("language", "drawn", "said", "another"),
    [(*case, False) for case in STAYS] + [(*case, True) for case in GOES],
)
def test_only_another_exercise_takes_the_drawing_off(language, drawn, said, another):
    assert board_refresh.asks_another(drawn, said, language) is another


@pytest.mark.parametrize("said", [said for language, _, said in STAYS if language == "es"][:8])
async def test_a_drawing_that_still_helps_stays_up(said):
    page = Page()
    drawn = next(drawn for _, drawn, line in STAYS if line == said)
    tutor = await practising(page, drawn)
    assert await goes_on(tutor, "Mmm.", said)
    assert page.up == drawn and page.cleared == 0


def test_what_was_said_over_a_drawing_is_of_it():
    asked = "¿Cuánto es 64 más 20?"
    assert board_refresh.asks_another(TIMES, asked, "es")
    assert not board_refresh.asks_another(TIMES, asked, "es", since=["Me sale 64."])
    # A number of the talk is not enough for a problem about something else.
    assert board_refresh.asks_another(FIELD, SHARING, "es", since=["Conté 6 cuadraditos."])


# A smaller example in the middle of an exercise: its own drawing is off while the other is
# asked, and it is back with the exercise.
async def test_the_drawing_of_the_exercise_open_comes_back_with_it():
    page = Page()
    tutor = await practising(page, PENCILS)
    await tool(tutor, "pose_exercise")({"expression": "47 × 36"})
    await goes_on(tutor, "No sé.", "Piensa en 3 bolsas con 4 caramelos. ¿Cuántos caramelos hay?")
    assert page.up is None
    await goes_on(tutor, "12.", "¡Eso! Vuelve a las 47 cajas con 36 lápices. ¿Qué harías?")
    assert page.up == PENCILS == tutor._drawn


async def test_the_drawing_made_for_the_question_stays():
    page = Page()
    tutor = await practising(page, FIELD)
    marbles = {"kind": "dot_array", "rows": 2, "columns": 4}
    assert await hear(tutor, Session(), "Otro.")
    assert await tool(tutor, "show")(dict(marbles)) == SHOWN
    await step(tutor, Model(SHARING), conversation(("user", "Otro.")))
    assert page.up == marbles and page.cleared == 0


async def test_what_the_screen_cannot_take_yet_goes_when_it_can(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_TRIES", 0)
    page = Page()
    tutor = await practising(page, FIELD)
    page.hidden = True
    await goes_on(tutor, "Listo.", SHARING)
    assert page.up == FIELD
    page.hidden = False
    await goes_on(tutor, "Mmm.", "¿Qué harías primero?")
    assert page.up is None


async def test_with_nothing_up_nothing_is_drawn():
    page = Page()
    tutor = await practising(page, FIELD)
    page.up = tutor._showing = tutor._drawn = None
    await goes_on(tutor, "Listo.", "¿Cuánto es siete por seis?")
    assert page.drawn == [] and page.cleared == 0


@pytest.mark.parametrize(
    ("language", "said", "drawn"),
    [
        ("es", NINE_BY_FOUR, rectangle(9, 4, "m")),
        (
            "es",
            "Un jardín rectangular mide 4 m de ancho y 9 m de largo. ¿Su área?",
            rectangle(9, 4, "m"),
        ),
        (
            "es",
            "Un rectángulo tiene 2,5 cm de ancho y 6 cm de alto. ¿Su área?",
            rectangle(2.5, 6, "cm"),
        ),
        ("en", "Now a rectangle 9 cm long and 4 cm wide. What is its area?", rectangle(9, 4, "cm")),
        ("en", "Now a rectangle of 8 by 2. What is its perimeter?", rectangle(8, 2)),
        # A side is what they are to find, or there is more to it than its sides.
        ("es", "Un rectángulo tiene 9 m de largo y su área es 36. ¿Cuánto mide de ancho?", None),
        ("es", "Un rectángulo de 9 por 4 y otro de 3 por 2. ¿Cuál es mayor?", None),
        # How to work it out is theirs to find.
        ("es", "Una mesa mide 8 por 2. ¿Cuál es su perímetro?", None),
        ("es", "Una mesa mide 8 por 2. ¿Cuál es su área?", None),
        ("es", SHARING, None),
    ],
)
def test_code_draws_only_what_the_question_tells(language, said, drawn):
    assert board_refresh.card(said, language) == drawn


# Regression: #952. «8 por 2» tells the sides: read as a computation, the perimeter's right
# answer was checked against 16.
@pytest.mark.parametrize(
    ("language", "said", "asked"),
    [
        ("es", "Un rectángulo mide 8 por 2. ¿Cuál es su perímetro?", None),
        ("es", "Un rectángulo de 8 por 2. ¿Cuánto mide el borde?", None),
        ("en", "A rectangle is 8 times 2. What is its perimeter?", None),
        # Nor is one side of an equality with a gap in the other.
        ("es", "¿Qué número va en 15 + ? = 20 + 4?", None),
        ("es", "¿Qué número falta: 20 + 4 = 15 + ?", None),
        ("en", "What number goes in 15 + ? = 20 + 4?", None),
        ("es", "Si 5 × 3 = 15, ¿cuánto es 15 + 2 = ?", "15 + 2"),
        ("es", "Un rectángulo mide 8 por 2. ¿Cuál es su área?", "8 × 2"),
        ("es", "Para el perímetro: ¿cuánto es 8 más 2?", "8 + 2"),
    ],
)
def test_only_the_computation_asked_is_read(language, said, asked):
    assert answers.asked_computation(said, language) == asked
