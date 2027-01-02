"""What is said after a reply that leaves nothing to do (``next_step``): which
replies ask for something, which turns of the student are left alone, and which
line is said. Every sentence is invented."""

import pytest

from aule_agent import answers, board_refresh, farewell, next_step
from aule_agent.next_step import LINES, asks_for_something, leaves_something, line, not_now
from aule_agent.review import SETTLED

# Regression: #976. Said well, and nothing to do after them: «¿y ahora qué sigue?».
NOTHING_ES = (
    "Muy bien, Ana, 5/7.",
    "Por eso 4/5 es mayor.",
    "Hiciste bien en pensarlo con porciones.",
)
NOTHING_EN = (
    "Well done, Sam, 5/7.",
    "That is why 4/5 is bigger.",
    "You did well to think of slices.",
)


@pytest.mark.parametrize(
    "sentence",
    [
        "¿Cuánto es?",
        "Prueba con 3.",
        "Piensa en la torta.",
        "Fíjate en el 8.",
        "Cuenta las partes pintadas.",
        "Suma 3 y 4.",
        "Dibújalo en tu cuaderno.",
        "Muy bien, Ana, ahora cuenta las que faltan.",
        "Bien. Y ahora solo suma los de arriba.",
        "Pinta 3 de las 4 partes; luego compara.",
        "Ayúdame a contarlos.",
        "Tienes que juntar los dos grupos.",
        "Puedes usar la barra para contarlas.",
        "Quiero que lo expliques con tus palabras.",
        "Contemos juntos las partes.",
        "Imagina una torta partida en 4.",
        "Imagínate 3 panes y súmales 2.",
        "Tienes 9 canicas y quítales 4.",
        "Ahora tú.",
        "Entonces, tres cuartos es…",
        "6 × 7 =",
        "Try with 3.",
        "Think about the cake.",
        "Good, Sam, now add the other two.",
        "Let's count the parts.",
        "You can use the bar to count them.",
        "First, split the cake into four.",
        "Imagine three cakes and cut each in two.",
        "Have a go.",
        "That is 5, not 4. Check that one.",
        "Avísame cuando termines.",
    ],
)
def test_a_request_needs_no_question_mark(sentence):
    assert asks_for_something(sentence) and leaves_something(sentence)


@pytest.mark.parametrize(
    "sentence",
    [
        *NOTHING_ES,
        *NOTHING_EN,
        # The words of a request, in what tells them something.
        "Suma es lo que hiciste.",
        "La barra azul cuenta siete.",
        "María suma 3 y 4.",
        "Mira, 4/5 es mayor.",
        "Piensa que 4/5 es mayor.",
        "Recuerda que el denominador no cambia.",
        "¡Sigue así, Ana!",
        "Tu cuenta está bien.",
        "Siempre puedes partir un número en dos partes.",
        "Con esto puedes saber cuánto falta.",
        "Así puedes comparar las dos partes.",
        "¡Imagínate!",
        "Imagina que tienes 3 panes.",
        "Lo hiciste con calma.",
        "Look, 4/5 is bigger.",
        "Look at you!",
        "Say that 4/5 is bigger.",
        "Keep it up!",
        "The count is right.",
        "When you add 3 and 4 you get 7.",
        "Adding them gives 12.",
        "You can always split a number in two parts.",
        "With this you can find how many are left.",
        # It says that they go on, and not what to do.
        "Vamos con la siguiente.",
        "Seguimos con las fracciones.",
    ],
)
def test_what_only_tells_them_something_leaves_nothing_to_do(sentence):
    assert not leaves_something(sentence)


@pytest.mark.parametrize(
    "reply",
    [
        "Tómate tu tiempo.",
        "Aquí te espero.",
        "Muy bien. Cuando termines, seguimos.",
        "Siento que hayas pasado por eso.",
        "Hoy trabajaste muy bien las fracciones.",
        "¡Hasta pronto!",
        "Take your time.",
        "I'll wait.",
        "I'm so sorry, Sam.",
        "See you soon!",
    ],
)
def test_a_reply_that_waits_comforts_or_says_goodbye_is_said_as_it_is(reply):
    assert leaves_something(reply) and not asks_for_something(reply)


@pytest.mark.parametrize(
    ("language", "heard"),
    [
        # Time.
        ("es", "espera"),
        ("es", "dame un momento"),
        ("es", "déjame pensar"),
        ("es", "ya vuelvo"),
        ("en", "hold on"),
        ("en", "give me a minute"),
        ("en", "I'm thinking"),
        # Not all said.
        ("es", "es mayor porque"),
        ("es", "y entonces..."),
        ("en", "because"),
        # Only thanks, which a question does not answer.
        ("es", "ya, gracias"),
        ("en", "thank you so much"),
        # Not well, or of their own.
        ("es", "me duele la panza"),
        ("es", "mi perro se murió"),
        ("es", "me peleé con mi amiga"),
        ("en", "my head hurts"),
        ("en", "yesterday we went to the beach"),
        (
            "es",
            "resulta que en el patio había una señora que vendía cosas y todos corrimos a verla",
        ),
    ],
)
def test_some_turns_are_left_alone(language, heard):
    assert not_now(heard, language)
    for at in LINES[language]:
        assert line("Muy bien.", heard, at, language, number=5) == ""


@pytest.mark.parametrize(
    ("language", "heard"),
    [
        ("es", "son cinco séptimos"),
        ("es", "no, espera, son 24"),
        ("es", "gracias, son 24"),
        ("es", "la B"),
        ("es", "mi mamá me enseñó a sumar así"),
        ("es", "mi hermano comió 3 panes y yo 2"),
        ("es", "¿y ahora qué sigue?"),
        ("es", "dame otro ejercicio"),
        ("en", "no wait, it's 24"),
        ("en", "my friend and I have 8 marbles"),
    ],
)
def test_an_answer_is_no_story_nor_a_call_for_time(language, heard):
    assert not not_now(heard, language)


@pytest.mark.parametrize("at", ["open", "alike", "next", "over", "unsure"])
@pytest.mark.parametrize(
    ("language", "replies", "heard"),
    [("es", NOTHING_ES, "lo pensé con porciones, 5/7"), ("en", NOTHING_EN, "I got 5/7")],
)
def test_the_line_says_what_comes_next(language, replies, heard, at):
    said = LINES[language][at][0].format(5)
    for reply in replies:
        assert line(reply, heard, at, language, number=5) == said
        assert line(f"{reply} {said}", heard, at, language, number=5) == ""


# Regression: #976. One line offered to stop: the model took it up, turn after turn.
@pytest.mark.parametrize("language", ["es", "en"])
def test_no_line_offers_to_stop(language):
    for ways in LINES[language].values():
        for way in ways:
            assert not farewell.offers_to_stop(f"Muy bien. {way.format(5)}")


@pytest.mark.parametrize("language", ["es", "en"])
def test_the_same_words_never_end_two_replies_running(language):
    for at in ("over", "open", "unsure"):
        once, again = LINES[language][at]
        assert line("Muy bien.", "24", at, language, before=f"Bien. {once}") == again
    # Of the exam's own there is one: it is not said twice either.
    once = LINES[language]["alike"][0]
    assert line("Muy bien.", "24", "alike", language, before=f"Bien. {once}") == ""


# With nothing that code knows of, it is asked only of who speaks of the work.
@pytest.mark.parametrize(
    ("language", "heard", "asked"),
    [
        ("es", "lo pensé con porciones", True),
        ("es", "ya", True),
        ("es", "¿y ahora qué sigue?", True),
        ("es", "me gusta el fútbol", False),
        ("es", "¿cuándo es tu cumpleaños?", False),
        ("en", "I used slices", True),
        ("en", "what's next?", True),
        ("en", "I like football", False),
    ],
)
def test_in_doubt_nothing_is_added(language, heard, asked):
    said = line("Muy bien.", heard, "unsure", language)
    assert said == (LINES[language]["unsure"][0] if asked else "")


@pytest.mark.parametrize(
    ("heard", "asks"),
    [
        ("¿está bien o está mal?", True),
        ("está bien o mal", True),
        ("¿Está bien?", True),
        ("pero ¿está bien o no?", True),
        ("no me dijiste si está bien", True),
        ("dime si mi respuesta es correcta", True),
        ("¿lo hice bien, Aule?", True),
        ("is it right or wrong?", True),
        ("Is that right?", True),
        ("am I right?", True),
        ("tell me if it is right", True),
        # It agrees, or has an answer or something else with it.
        ("está bien", False),
        ("sí, está bien", False),
        ("ok", False),
        ("¿es 10, está bien?", False),
        ("¿está bien si paramos?", False),
        ("¿está bien si uso la barra?", False),
        ("¿bien o te ayudo?", False),
        ("that's right", False),
        ("is it okay to stop?", False),
    ],
)
def test_who_asks_only_whether_they_are_right_is_read(heard, asks):
    assert next_step.asks_if_right(heard) is asks


# Read by what looks for an exercise in a reply, a line is none.
@pytest.mark.parametrize("language", ["es", "en"])
def test_no_line_is_taken_for_an_exercise(language):
    before = {"es": "Por eso haces 6 × 7. ", "en": "That is why you do 6 × 7. "}[language]
    for at, ways in LINES[language].items():
        for way in ways:
            said = way.format(5)
            assert answers.asked_computation(before + said, language) is None
            assert board_refresh.card(before + said, language) is None
            if at != "next":
                assert not answers.mentions_quantity(said, language)


@pytest.mark.parametrize(
    ("language", "heard", "stops"),
    [
        ("es", "paremos", True),
        ("es", "mejor paramos", True),
        ("es", "sí", False),
        ("es", "sí, sigamos", False),
        ("es", "otro", False),
        ("es", "no", False),
        ("en", "let's stop", True),
        ("en", "yes", False),
        ("en", "another one", False),
    ],
)
def test_what_answers_an_offer_of_the_models_is_read(language, heard, stops):
    offer = {
        "es": "¿Seguimos con otro, o paramos aquí?",
        "en": "Shall we do another, or stop here?",
    }
    assert farewell.takes_the_offer_to_stop(f"Muy bien. {offer[language]}", heard) is stops


@pytest.mark.parametrize(
    "heard",
    [
        "otro",
        "dame otro",
        "quiero más",
        "no, otro más",
        "sí, otro",
        "la siguiente",
        "más ejercicios porfa",
        "¿hacemos otro?",
        "¿por qué no hacemos otro?",
        "sigamos",
        "¿podemos hacer multiplicaciones?",
        "¿y si hacemos fracciones?",
        "me aburrí, ¿podemos hacer multiplicaciones?",
        "no quiero más sumas, ¿podemos hacer fracciones?",
        "quiero practicar la tabla del 7",
        "¿podemos cambiar de tema?",
        "another one",
        "one more please",
        "can we do multiplication?",
        "I want to try a harder one",
        "let's keep going",
    ],
)
def test_who_asks_for_more_or_for_other_work_is_read(heard):
    assert next_step.wants_more(heard)


@pytest.mark.parametrize(
    "heard",
    [
        "no",
        "sí",
        "son 20",
        "no quiero otro",
        "ya no quiero hacer más",
        "quiero parar",
        "quiero jugar",
        "otra vez me salió mal",
        "otro día",
        "mañana quiero hacer divisiones",
        "más",
        "tiene uno más que el otro",
        "estoy cansada",
        "I don't want another",
        "I want to stop",
        "it's more than half",
    ],
)
def test_who_asks_for_no_more_work_is_not(heard):
    assert not next_step.wants_more(heard)


@pytest.mark.parametrize(
    ("before", "heard", "answer"),
    [
        *((f"Muy bien. {way}", "sí", "yes") for way in LINES["es"]["over"]),
        *((f"Well done. {way}", "yes", "yes") for way in LINES["en"]["over"]),
        ("¿Hacemos otro?", "sí, vamos", "yes"),
        ("¿Vamos con otro?", "no", "no"),
        ("¿Vamos con otro?", "son 20", ""),
        # The thanks before a yes are no «no, gracias».
        ("¿Vamos con otra?", "gracias, sí", "yes"),
        ("¿Vamos con otra?", "ay, muchas gracias, sí, vamos", "yes"),
        ("Ready for another?", "thank you, yes please", "yes"),
        ("¿Vamos con otra?", "gracias", "no"),
        ("¿Vamos con otra?", "gracias, no", "no"),
        ("¿Vamos con otra?", "gracias, ya está", "no"),
        ("¿Vamos con otra?", "gracias, está bien", "no"),
        ("¿Vamos con otra?", "gracias, si quieres", "no"),
        ("¿Vamos con otra?", "gracias, sí, pero mañana", "no"),
        ("Ready for another?", "thanks, I'm good", "no"),
        ("Ready for another?", "I'm done, yes", "no"),
        # A yes does not say which of the two.
        ("¿Seguimos con otro, o paramos aquí?", "sí", ""),
        ("¿Cuánto es la suma?", "sí", ""),
    ],
)
def test_the_answer_to_our_line_is_read(before, heard, answer):
    assert next_step.answer_to_another(heard, before) == answer


@pytest.mark.parametrize(
    ("language", "heard", "ends_on"),
    [
        ("es", "5, 10, 15, 20, son 20", 20),
        ("es", "cinco, diez, quince, veinte, son veinte", 20),
        ("es", "8, 9, 10, 11", 11),
        ("en", "5, 10, 15, 20, it's 20", 20),
        # It goes past it, or is in doubt, or is no count.
        ("es", "5, 10, 15, 20, 25, son 25", 25),
        ("es", "5, 10, 15 o 20", None),
        ("es", "5, 10, 15, 20, no sé", None),
        ("es", "5, 10, 15, 20 menos 1", None),
        ("es", "20, 25", None),
        ("es", "10, 15, 20", None),
        ("es", "primero 20 y luego 30", None),
        ("es", "no es 20", None),
        ("en", "5, 10, 15, or 20", None),
    ],
)
def test_what_a_count_ends_on_is_read(language, heard, ends_on):
    assert next_step.counts_up_to(heard, language) == ends_on


# The line of the exam's own, as it is said in place of a reply (``review``).
@pytest.mark.parametrize("language", ["es", "en"])
def test_one_more_like_it_is_asked_for_in_the_same_words(language):
    assert SETTLED[language].endswith(LINES[language]["alike"][0])
