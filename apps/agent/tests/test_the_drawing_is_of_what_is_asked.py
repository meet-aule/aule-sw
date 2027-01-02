"""What is drawn is what is asked. The tutor drew 4 rows of 7 and went on by voice to 3 rows of
9 and 6 of 5, with the first ones still up: who counts what they see answers another problem.
Groups told over other groups take their place, and a chart goes when the tutor is at something
else, in free practice and over the exam (``Tutor._brings_the_board``). Every drawing, problem
and number here is invented."""

import pytest
from test_backing import Model, conversation, step
from test_board import Page
from test_board_in_free_practice import Watched, goes_on, practising
from test_review import BOXES, CAKE, reviewing
from test_tutor import Session, hear, tool
from test_written import no_wait  # noqa: F401

from aule_agent import board_refresh
from aule_agent.review import Question
from aule_agent.tutor import SHOWN


def dots(rows, columns):
    return {"kind": "dot_array", "rows": rows, "columns": columns}


def bags(many, size):
    return {"kind": "counters", "groups": [{"count": size}] * many}


def regular(sides, side, unit="cm"):
    return {"kind": "polygon", "regular": sides, "side": side, "unit": unit}


def rectangle(width, height):
    return {"kind": "rectangle", "width": width, "height": height, "unit": "cm"}


ROWS = dots(4, 7)
FRUIT = {
    "kind": "bar_chart",
    "title": "Frutas vendidas",
    "bars": [{"label": "Mango", "value": 12}, {"label": "Pera", "value": 8}],
}
EN_FRUIT = {
    "kind": "bar_chart",
    "title": "Fruit sold",
    "bars": [{"label": "Mango", "value": 12}, {"label": "Pear", "value": 8}],
}


# --- through the tutor --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("language", "turns"),
    [
        (
            "es",
            [
                ("Ahora hay 3 filas con 9 sillas cada una. ¿Cuántas sillas hay?", dots(3, 9)),
                ("Vamos con 6 filas de 5 puntos. ¿Cuántos puntos hay?", dots(6, 5)),
                ("Hay 4 columnas de 8 sillas. ¿Cuántas sillas hay?", dots(8, 4)),
                # More than the screen can draw.
                ("Hay 15 filas de 9 sillas. ¿Cuántas sillas hay?", None),
            ],
        ),
        (
            "en",
            [
                ("Now there are 3 rows with 9 chairs each. How many chairs are there?", dots(3, 9)),
                ("Let's do 6 rows of 5 dots. How many dots are there?", dots(6, 5)),
                ("There are 4 columns of 8 chairs. How many chairs are there?", dots(8, 4)),
                ("There are 15 rows of 9 chairs. How many chairs are there?", None),
            ],
        ),
    ],
)
async def test_the_rows_up_are_those_asked_turn_after_turn(language, turns):
    page = Page()
    tutor = await practising(page, ROWS, language=language)
    ready, first = {
        "es": ("Listo.", "¿Qué harías primero?"),
        "en": ("Ok.", "What would you do first?"),
    }[language]
    for reply, up in turns:
        await goes_on(tutor, ready, reply)
        assert page.up == up and tutor._drawn == up, reply
        # What is asked next of the same ones leaves them there.
        await goes_on(tutor, "Mmm.", first)
        assert page.up == up, reply


@pytest.mark.parametrize(
    ("language", "drawn", "reply", "up"),
    [
        (
            "es",
            bags(4, 6),
            "Hay 3 bolsas con 5 canicas cada una. ¿Cuántas canicas hay?",
            bags(3, 5),
        ),
        (
            "en",
            bags(4, 6),
            "There are 3 bags with 5 marbles each. How many marbles are there?",
            bags(3, 5),
        ),
        ("es", FRUIT, "Hay 8 filas con 5 sillas cada una. ¿Cuántas sillas hay?", None),
        ("en", EN_FRUIT, "There are 8 rows with 5 chairs each. How many chairs are there?", None),
        ("es", FRUIT, "Vamos con Comunicación. ¿Cuál es un sinónimo de alegre?", None),
        ("en", EN_FRUIT, "Let's do language arts. What is a synonym of happy?", None),
        # As many, put in another way, or asked about again.
        ("es", dots(2, 12), "Hay 4 cajas con 6 lápices cada una. ¿Cuántos hay?", dots(2, 12)),
        ("en", dots(2, 12), "There are 4 boxes with 6 pencils each. How many?", dots(2, 12)),
        ("es", FRUIT, "¿Qué fruta se vendió más?", FRUIT),
        ("en", EN_FRUIT, "Which fruit sold the most?", EN_FRUIT),
    ],
)
async def test_what_is_up_goes_with_what_is_asked(language, drawn, reply, up):
    page = Page()
    tutor = await practising(page, drawn, language=language)
    await goes_on(tutor, {"es": "Listo.", "en": "Ok."}[language], reply)
    assert page.up == up and tutor._drawn == up


NEXT_ROWS = "Hay 3 filas con 9 sillas cada una. ¿Cuántas sillas hay?"


async def test_what_was_drawn_for_that_same_reply_stays():
    page = Page()
    tutor = await practising(page, FRUIT)
    assert await hear(tutor, Session(), "Otro.")
    assert await tool(tutor, "show")(dict(ROWS)) == SHOWN
    await step(tutor, Model(NEXT_ROWS), conversation(("user", "Otro.")))
    assert page.up == ROWS and page.cleared == 0


async def test_the_rows_wait_while_the_student_looks_at_an_old_step(monkeypatch):
    monkeypatch.setattr("aule_agent.tutor.BOARD_OWED_TRIES", 0)
    page = Watched()
    tutor = await practising(page, ROWS)
    assert await hear(tutor, Session(), "Listo.")
    page.reading = page.asked = True
    await step(tutor, Model(NEXT_ROWS), conversation(("user", "Listo.")))
    assert page.up == ROWS and page.drawn == [] and page.cleared == 0
    page.reading = False
    await goes_on(tutor, "Mmm.", "¿Qué harías primero?")
    assert page.up == dots(3, 9)


# --- over the exam ------------------------------------------------------------------------

SOLD = Question(4, "¿Cuántas frutas se vendieron en total?", "20", ("12", "20"), FRUIT)


def over_the_exam(page, drawn, *questions):
    tutor, _, _ = reviewing(*questions, board_exchange=page.exchange)
    page.up, tutor._showing, tutor._drawn = drawn, drawn["kind"], dict(drawn)
    return tutor


# With a question of the exam still open, any drawing was kept, the tutor's own too.
@pytest.mark.parametrize(
    ("drawn", "up"), [(ROWS, dots(3, 9)), (bags(5, 8), dots(3, 9)), (FRUIT, None)]
)
async def test_a_drawing_of_the_tutors_own_does_not_outlive_it_over_the_exam(drawn, up):
    page = Page()
    tutor = over_the_exam(page, drawn, CAKE, BOXES)
    await goes_on(tutor, "a ver", NEXT_ROWS)
    assert page.up == up and not tutor._review.reached


# The question's own stays until it is answered: nothing would put it back.
@pytest.mark.parametrize("question", [SOLD, BOXES])
async def test_the_drawing_of_a_question_still_open_stays(question):
    page = Page()
    tutor = over_the_exam(page, question.show, question, CAKE)
    await goes_on(tutor, "a ver", NEXT_ROWS)
    assert page.up == question.show and page.cleared == 0


@pytest.mark.parametrize(
    "goes_to",
    [
        "Vamos con Comunicación. ¿Cuál es un sinónimo de alegre?",
        "Ahora ciencias: ¿qué necesita una planta para vivir?",
        NEXT_ROWS,
    ],
)
async def test_the_chart_of_a_question_answered_goes_with_it(goes_to):
    page = Page()
    tutor = over_the_exam(page, SOLD.show, SOLD)
    await goes_on(tutor, "20", f"¡Eso es! {goes_to}")
    assert tutor._review.reached and page.up is None


# --- what each reply does to each drawing -------------------------------------------------

STAYS = "stays"
CASES = [
    # However the groups are told, and whatever is asked of them.
    ("es", ROWS, "Ahora 3 filas de 9. ¿Cuántos puntos hay?", dots(3, 9)),
    ("es", ROWS, "¿Cuántas sillas hay en 8 filas de 6?", dots(8, 6)),
    ("es", ROWS, "Si hay 3 filas de 9 sillas, ¿cuántas hay en total?", dots(3, 9)),
    ("es", ROWS, "Otra: 3 filas, 9 en cada fila. ¿Cuántos hay?", dots(3, 9)),
    ("es", ROWS, "Y ahora 3 filas de 9. ¿Cuánto es 3 por 9?", dots(3, 9)),
    ("es", ROWS, "Una más: 6 cajas con 5 lápices cada una. ¿Cuántos lápices hay?", dots(6, 5)),
    ("es", bags(4, 6), "Hay 3 filas con 5 sillas cada una. ¿Cuántas sillas hay?", dots(3, 5)),
    ("en", ROWS, "How many chairs are there in 8 rows of 6?", dots(8, 6)),
    ("en", ROWS, "One more: 3 rows, 9 in each row. How many are there?", dots(3, 9)),
    # A number in common is of the one before once that is solved, or it is said to be new.
    ("es", ROWS, "¡Eso, 28! Hay 3 filas de 7 sillas. ¿Cuántas sillas hay?", dots(3, 7)),
    ("es", ROWS, "Ahora hay 2 filas de 7. ¿Cuántas sillas hay?", dots(2, 7)),
    ("en", ROWS, "Yes, 28! There are 3 rows of 7 chairs. How many chairs are there?", dots(3, 7)),
    # Another, and not one that code can draw for certain.
    ("es", bags(4, 6), "Hay 8 bolsas con 5 canicas cada una. ¿Cuántas canicas hay?", None),
    ("es", ROWS, "Hay 6 filas de 5 sillas. Se ocupan 12. ¿Cuántas quedan?", None),
    ("es", ROWS, "Hay 5 cajas de 12 lápices y otra de 12. ¿Cuántos lápices hay?", None),
    ("es", ROWS, "Compra 3 cajas de 12 soles cada una. ¿Cuánto paga?", None),
    ("es", ROWS, "Compra 3 bolsas de 5 kilos. ¿Cuántos kilos son?", None),
    ("es", ROWS, "Un hexágono regular tiene lados de 3 cm. ¿Cuál es su perímetro?", None),
    ("en", ROWS, "A regular hexagon has sides of 3 cm. What is its perimeter?", None),
    # A figure, for another one.
    (
        "es",
        regular(6, 3),
        "Ahora un pentágono regular con lados de 4 cm. ¿Cuál es su perímetro?",
        regular(5, 4),
    ),
    (
        "en",
        regular(6, 3),
        "Now a regular hexagon with 5 cm sides. What is its perimeter?",
        regular(6, 5),
    ),
    (
        "es",
        rectangle(5, 3),
        "Un cuadrado tiene lados de 7 cm. ¿Cuál es su perímetro?",
        rectangle(7, 7),
    ),
    ("es", regular(6, 3), "Ahora un rombo con lados de 4 cm. ¿Cuál es su perímetro?", None),
    # A chart of other things, whose 8 is there by chance.
    ("es", FRUIT, "Hay 8 filas con 5 sillas cada una. ¿Cuántas sillas hay?", None),
    ("es", FRUIT, "Un hexágono regular tiene lados de 8 cm. ¿Cuál es su perímetro?", None),
    ("es", FRUIT, "¡Eso, la barra de mango! ¿Qué palabra es un verbo?", None),
    ("en", EN_FRUIT, "Yes, the mango bar! Let's do science. What does a plant need?", None),
    # As many, however they are put.
    ("es", ROWS, "Hay 7 filas de 4 sillas. ¿Cuántas hay?", STAYS),
    ("es", bags(2, 12), "Hay 4 cajas con 6 lápices cada una. ¿Cuántos lápices hay?", STAYS),
    # Some of them, which may be a step, one more, or a sum with what is drawn.
    ("es", ROWS, "Empieza con 2 filas de 7. ¿Cuántos hay?", STAYS),
    ("es", ROWS, "Mira 4 filas de 5. ¿Cuántos puntos son?", STAYS),
    ("es", ROWS, "Si agregas una fila de 7, ¿cuántas sillas hay?", STAYS),
    ("es", ROWS, "¿Cuánto es 7 más 7?", STAYS),
    ("es", ROWS, "¿Cuántas filas hay y cuántas sillas en cada una?", STAYS),
    ("en", ROWS, "Start with 2 rows of 7. How many is that?", STAYS),
    ("en", ROWS, "How many rows are there, and how many in each one?", STAYS),
    ("es", regular(6, 3), "¿Cuántos lados tiene y cuánto mide cada lado?", STAYS),
    (
        "es",
        regular(6, 3),
        "Un hexágono regular tiene lados de 3 cm. ¿Cuál es su perímetro?",
        STAYS,
    ),
    ("es", rectangle(5, 3), "Hay 3 filas de 5 cuadraditos. ¿Cuántos hay?", STAYS),
    # Of its things, of the board, or another subject only offered or for later.
    ("es", FRUIT, "Los mangos van en 3 cajas de 4. ¿Cuántos mangos son?", STAYS),
    ("es", FRUIT, "¿Vamos con Comunicación?", STAYS),
    ("es", FRUIT, "¿Quieres practicar los adjetivos?", STAYS),
    ("es", FRUIT, "Después vamos con Ciencias. ¿Cuál es la barra más alta?", STAYS),
    ("es", FRUIT, "Ahora en inglés: ¿cuántos mangos hay?", STAYS),
    ("es", FRUIT, "Vamos con Ciencias. Mira este gráfico: ¿qué fruta se vendió más?", STAYS),
    ("en", EN_FRUIT, "Shall we do science?", STAYS),
]


@pytest.mark.parametrize(("language", "drawn", "said", "up"), CASES)
def test_what_goes_up_in_the_place_of_what(language, drawn, said, up):
    another = board_refresh.asks_another(drawn, said, language)
    assert (board_refresh.card(said, language, over=drawn) if another else STAYS) == up


# Once how many there are was said, nothing is left to find in them.
def test_some_of_those_drawn_are_others_once_they_were_counted():
    asked = "Hay 3 filas de 7 sillas. ¿Cuántas sillas hay?"
    assert not board_refresh.asks_another(ROWS, asked, "es")
    assert not board_refresh.asks_another(ROWS, asked, "es", since=["¿Cuántas hay?", "Son 27."])
    assert board_refresh.asks_another(ROWS, asked, "es", since=["¿Cuántas hay?", "Son 28."])


# With nothing of the same kind up, a story is still the student's to picture.
@pytest.mark.parametrize("over", [None, FRUIT, rectangle(5, 3), ROWS | {"columns": 1}])
def test_groups_are_drawn_only_in_the_place_of_groups(over):
    assert board_refresh.card(NEXT_ROWS, "es", over=over) is None
