"""A student who never gives up a wrong idea: however they say it again it is read, only a
right step starts the count of their wrong turns again, and what they hear is not what they
have just heard. After a no to leaving the exam's question each reply brings something new,
and then they are offered to leave it once more. Every question and every number is invented."""

import itertools
from dataclasses import replace

import pytest
from test_a_reply_goes_on import after, talking
from test_a_right_answer_is_told_before_going_on import over_an_exam
from test_a_way_out_for_who_is_stuck import (
    BACK_TO_IT,
    GREATER,
    HINT,
    HINTED,
    LEAVES,
    LIKE_IT,
    OFFER,
    OFFER_NOW,
    SAME,
    over,
)
from test_backing import Model, conversation, step, words
from test_checks import spoken
from test_depiction import choices_of
from test_review import BOXES, CAKE, replying
from test_the_tutors_own_chart_in_an_exam import IN_ALL, SPORTS, VOTES
from test_tutor import Session
from test_written import NEXT_ONE, no_wait  # noqa: F401

from aule_agent import said_again
from aule_agent.next_step import LINES
from aule_agent.review import (
    NOT_THAT_ONE,
    OFFER_AGAIN_AFTER,
    SOLVED,
    THEY_SAID_YES,
    Question,
    Review,
)
from aule_agent.tutor import BRINGS, SAY_IT_ANEW
from aule_agent.written import IN_PARTS, SMALLER, Written

GREATER_EN = Question(
    4, "Which fraction is greater, 3/4 or 3/8?", "3/4", ("3/4", "3/8"), written=Written({}, HINT)
)
HOW_MANY = Question(3, "Hay 4 cajas con 6 lápices en cada una. ¿Cuántos lápices hay?", "24")
ASKS = {"es": "¿Qué harías ahora?", "en": "What would you do now?"}


def read(said, question=GREATER, language="es", since=None):
    return Review((question, CAKE)).heard(said, since or question.text, language)


async def goes_on(tutor, said, *replies):
    """What is heard after ``said``, with all that was said before it kept: of code, or of a
    model that writes these ``replies``, one after another."""
    return await answered_by(tutor, said, Model(*replies))


async def answered_by(tutor, said, model):
    """The same, with that model, which writes nothing when it is code that answers."""
    await spoken(tutor, Session(), said)
    items = [one for one in tutor.chat_ctx.items if one.type == "message"]
    talk = [(one.role, one.text_content) for one in items]
    if tutor._turn.exam_reply:
        model = Model()
    heard = words(await step(tutor, model, conversation(*talk, ("user", said))))
    await tutor.update_chat_ctx(conversation(*talk, ("user", said), ("assistant", heard)))
    return heard


# --- their answer, said again ------------------------------------------------------------

# With {} for the fraction they hold on to.
INSISTS = {
    "es": [
        "{} sigue siendo más grande",
        "{} sigue siendo mayor",
        "{} sigue siendo la más grande",
        "pero {} sigue siendo mayor porque 8 es más que 4, ¿no?",
        "No, {} sigue siendo mayor.",
        "sigue siendo {}",
        "sigo pensando {}",
        "Sigo pensando que es {}.",
        "sigo creyendo que {} es mayor",
        "sigo con {}",
        "para mí es {}",
        "para mi es {}",
        "Para mí, {}.",
        "ya te dije {}",
        "ya te dije que es {}",
        "{}, ya te dije",
        "me sigue saliendo {}",
        "{} todavía es mayor",
        "insisto, {}",
    ],
    "en": [
        "{} is still bigger",
        "{} is still greater",
        "but {} is still bigger because 8 is more than 4, right?",
        "I still think {}",
        "I still think it's {}",
        "it's still {}",
        "for me it's {}",
        "I already told you {}",
        "I keep getting {}",
    ],
}
SAYS = [(language, said) for language, all_of_it in INSISTS.items() for said in all_of_it]


# Regression: #1064. Only the first time was it read: «3/8», and not «3/8 sigue siendo mayor».
@pytest.mark.parametrize(("language", "said"), SAYS)
def test_an_answer_they_hold_on_to_is_read(language, said):
    question = GREATER if language == "es" else GREATER_EN
    for since in (question.text, ASKS[language]):
        wrong = read(said.format("3/8"), question, language, since)
        assert (wrong.at, wrong.read, wrong.option) == (0, "wrong", "3/8")
        assert wrong.misses is (language == "es")
        right = read(said.format("3/4"), question, language, since)
        assert (right.at, right.news) == (0, "reached")


AGAIN = {
    "es": [
        "otra vez {}",
        "Otra vez, {}.",
        "{} otra vez",
        "de nuevo {}",
        "me sale otra vez {}",
        "otra vez me sale {}",
        "no, sigue siendo {}",
        "No. Sigue siendo {}.",
        "no, para mí es {}",
        "no, igual es {}",
    ],
    "en": ["again, {}", "{} again", "it's {} again", "no, it's still {}", "no, still {}"],
}


# Regression: #1066. «Otra vez 3/8» and «no, sigue siendo 3/8», whose no is to the tutor.
@pytest.mark.parametrize(
    ("language", "said"), [(language, said) for language, ways in AGAIN.items() for said in ways]
)
def test_so_it_is_said_once_more_or_after_a_no(language, said):
    question = GREATER if language == "es" else GREATER_EN
    for since in (question.text, ASKS[language]):
        wrong = read(said.format("3/8"), question, language, since)
        assert (wrong.at, wrong.read, wrong.option) == (0, "wrong", "3/8")
        assert read(said.format("3/4"), question, language, since).reached


@pytest.mark.parametrize("said", ["me sigue saliendo {}", "sigo pensando que son {}", "sigue {}"])
def test_so_is_a_number(said):
    assert read(said.format(10).replace("sigue 10", "ya te dije 10"), HOW_MANY).missed == 1
    assert read(said.format(24).replace("sigue 24", "siguen siendo 24"), HOW_MANY).reached


@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("es", "3/8 no es mayor"),
        ("es", "3/8 ya no sigue siendo mayor"),
        ("es", "¿3/8 sigue siendo mayor?"),
        ("es", "¿y si 3/8 sigue siendo mayor?"),
        ("es", "no sé si 3/8 sigue siendo mayor"),
        ("es", "ya no sigo pensando 3/8"),
        ("es", "para mí no es 3/8"),
        ("es", "mi hermano sigue pensando que 3/8"),
        ("es", "8 sigue siendo más que 4"),
        ("es", "¿3/4 sigue siendo mayor?"),
        ("es", "3/4 no sigue siendo mayor"),
        ("es", "¿otra vez 3/8?"),
        ("es", "no otra vez 3/8"),
        ("es", "otra vez 3/8 no"),
        ("es", "explícame otra vez 3/8"),
        ("es", "no sigue siendo 3/8"),
        ("es", "no, para mí no es 3/8"),
        ("en", "explain 3/8 again"),
        ("en", "not 3/8 again"),
        ("en", "3/8 is still not bigger"),
        ("en", "is 3/8 still bigger?"),
        ("en", "is 3/4 still bigger?"),
        ("en", "I still don't think it's 3/8"),
    ],
)
def test_a_doubt_or_a_no_is_no_answer(language, said):
    now = read(said, GREATER if language == "es" else GREATER_EN, language)
    assert (now.at, now.reached, now.option) == (0, False, "")
    assert now.read != "wrong" and not now.misses


# --- what starts the count again ---------------------------------------------------------


# Regression: #1064. «Ya te dije 3/8» went on to the next question, as «ya te dije» does.
def test_who_has_said_it_already_stays_at_the_question():
    now = read(SAME).heard("ya te dije 3/8", ASKS["es"], "es")
    assert (now.at, now.missed) == (0, 2)
    for said in ("ya te dije", "ya te dije la respuesta", "ya te lo dije 2 veces"):
        assert read(SAME).heard(said, ASKS["es"], "es").at == 1
    # Nor without the options to know how it went, or when it is why they think so.
    unknown = Review((replace(GREATER, options=()), CAKE))
    for said in ("ya te dije 3/8", "ya te dije que 8 es más que 4", "I already told you 3/8"):
        assert unknown.heard(said, ASKS["es"], "es").at == 0


@pytest.mark.parametrize(
    ("since", "missed"),
    [
        ("Eso es normal en fracciones. ¿Qué harías ahora?", 3),
        ("Eso es común. ¿Cómo seguirías?", 3),
        ("Está bien equivocarse. ¿Qué harías ahora?", 3),
        ("Tienes razón, ya te lo dije. ¿Qué harías ahora?", 3),
        ("Bien, miremos otra vez. ¿Cuál es mayor?", 3),
        ("¡Eso es, son 4! ¿Y la otra?", 1),
        ("Eso es. ¿Y la otra?", 1),
        ("Eso es correcto: 4 partes. ¿Y la otra?", 1),
        ("¡Muy bien, 4! ¿Y la otra?", 1),
        ("Eso es genial. ¿Y la otra?", 1),
        ("Eso es excelente, 4 partes. ¿Y la otra?", 1),
        ("Eso es lo correcto. ¿Y la otra?", 1),
        ("Eso es un acierto. ¿Y la otra?", 1),
        ("Eso es justo lo que buscaba. ¿Y la otra?", 1),
        ("Tienes razón, lo de abajo son las partes. ¿Y la otra?", 1),
        ("Eso es difícil al inicio. ¿Y la otra?", 3),
        ("Eso es un error común. ¿Y la otra?", 3),
        ("Eso es lo que te pide la pregunta. ¿Y la otra?", 3),
    ],
)
def test_only_a_right_step_told_as_such_starts_the_count_again(since, missed):
    now = read(SAME).heard(SAME, ASKS["es"], "es").heard("son 4 partes", ASKS["es"], "es")
    assert now.missed == 2 and not now.misses
    assert now.heard(SAME, since, "es").missed == missed


# --- what was just said ------------------------------------------------------------------

PUT_OFF = "Cuando quieras, retomamos la pregunta 4 con calma."
TOLD = "Las tajadas de la segunda torta son más chicas."


@pytest.mark.parametrize(
    ("reply", "kept"),
    [
        (f"Mira otra torta. {PUT_OFF}", "Mira otra torta."),
        (f"Entiendo. {PUT_OFF} ¿Cuántas partes ves?", "Entiendo. ¿Cuántas partes ves?"),
        (f"{PUT_OFF} ¿Qué harías ahora?", "¿Qué harías ahora?"),
        (PUT_OFF.replace(",", "").lower(), ""),
        # What they are asked, or how their answer went, may be the same.
        ("¿Cuántas tajadas tiene la primera torta?", None),
        ("Piensa en las dos tortas de antes.", None),
        ("Todavía no es la respuesta correcta.", None),
        ("¡Muy bien, esa es la respuesta correcta!", None),
        # And so may what is short.
        ("Me gusta cómo lo piensas.", None),
        # And the numbers of what is asked after them.
        ("Son 4 cajas con 2 lápices en cada una. ¿Cuántos lápices hay?", None),
        ("Son 4 cajas con 2 lápices en cada una. Muy bonitas.", "Muy bonitas."),
        ("Ahora tres pizzas de seis tajadas entre todos. ¿Cuántas tajadas hay?", None),
    ],
)
def test_only_what_tells_the_same_is_left_out(reply, kept):
    told = PUT_OFF if PUT_OFF in reply or kept == "" else reply
    assert said_again.without(reply, [told], "es") == (reply if kept is None else kept)
    # Of another question it is not the same.
    other = PUT_OFF.replace("4", "5")
    assert said_again.without(other, [PUT_OFF], "es") == other


@pytest.mark.parametrize(
    ("heard", "again"),
    [
        ("¿Me lo repites?", True),
        ("No te escuché.", True),
        ("¿Qué?", True),
        ("say that again please", True),
        ("Me dijiste lo mismo otra vez.", False),
        ("you said the same again", False),
        ("¿Por qué repites lo mismo?", False),
        ("¿Cuál era la pregunta?", True),
        ("No veo la pregunta.", True),
        ("what was the question?", True),
        (SAME, False),
        ("Sí.", False),
    ],
)
def test_who_asks_to_hear_it_again_does(heard, again):
    assert said_again.asks_to_hear_it(heard, f"{TOLD} ¿Y la otra?") is again


def test_so_does_who_says_yes_to_hearing_it():
    for line in ("¿Te lo repito?", f"{TOLD} ¿Quieres que te lo explique otra vez?"):
        assert said_again.asks_to_hear_it("Sí.", line)
        assert not said_again.asks_to_hear_it("No, ya entendí.", line)


# Regression: #1064. The fixed lines alone were never said twice running: the model's own
# sentence was said nine turns in a row.
@pytest.mark.parametrize("language", ["es", "en"])
async def test_a_sentence_of_the_last_reply_is_not_said_in_the_next(language):
    told = {"es": TOLD, "en": "The slices of the second cake are smaller."}[language]
    asks = {
        "es": ["¿Y el de arriba?", "¿Cuál tiene más partes?", "¿Cuántas tomas?", "¿Y ahora?"],
        "en": ["And the one above?", "Which has more parts?", "How many do you take?", "And now?"],
    }[language]
    tutor, _ = talking(language)
    heard = [await goes_on(tutor, "3/8", f"{told} {ask}") for ask in asks]
    assert heard == [f"{told} {asks[0]}", *asks[1:]]
    # Once the model lets it go it may be told again, and at once to who asks for it.
    again = {"es": "¿Me lo repites?", "en": "Can you repeat that?"}[language]
    assert await goes_on(tutor, "3/8", asks[0]) == asks[0]
    for said in ("3/8", again):
        assert await goes_on(tutor, said, f"{told} {asks[0]}") == f"{told} {asks[0]}"


async def test_with_nothing_else_in_the_reply_it_is_asked_again_once():
    new = "¿En cuántas partes se corta la primera?"
    for second in (new, TOLD):
        tutor, _ = talking()
        await after(tutor, TOLD)
        await spoken(tutor, Session(), "3/8")
        model = Model(TOLD, second)
        heard = await replying(tutor, model, "3/8")
        assert heard == new if second == new else heard and TOLD not in heard
        assert SAY_IT_ANEW in model.asked[1][0].text


# --- after a no to the offer -------------------------------------------------------------

STAY = "No, quiero seguir con esta."


def asked_with(cakes):
    """Four smaller steps, as a model with something new each time asks them."""
    return [
        f"Imagina dos {cakes} iguales. ¿Cuál tiene las tajadas más grandes?",
        f"Corta una en 4 y la otra en 8. ¿En cuál te toca más de esas {cakes}?",
        f"¿Cuántos octavos de {cakes} hacen un cuarto?",
        f"Piensa en 3 tajadas de cada una. ¿Con cuál de esas {cakes} te llenas más?",
    ]


STEPS = asked_with("tortas")


async def at_the_offer(*questions):
    """A tutor that has just offered to leave the first of these questions, and its board."""
    tutor, page, _ = over(*questions)
    for reply in ("¿Cómo lo sabes?", "¿Qué dice el 8?", "¿Y qué dice el 4?"):
        assert await goes_on(tutor, SAME, reply) == reply
    assert await goes_on(tutor, SAME, "¿Me lo muestras en una torta?") != OFFER
    assert await goes_on(tutor, SAME) == IN_PARTS
    assert await goes_on(tutor, SAME) == OFFER
    return tutor, page


# What the model is told in that turn alone, and the drawing is asked of it once.
async def test_after_a_no_each_reply_is_to_bring_something_new():
    tutor, _ = await at_the_offer(GREATER, CAKE)
    show = {"type": "function", "function": {"name": "show"}}
    await spoken(tutor, Session(), STAY)
    first, then = await choices_of(tutor)
    assert first == show and then != show
    assert BRINGS["drawing"] in tutor._prompt().text
    assert await replying(tutor, Model(STEPS[0]), STAY) == STEPS[0]
    for one in STEPS[1:]:
        await spoken(tutor, Session(), SAME)
        assert BRINGS["step"] in tutor._prompt().text and not tutor._turn.request_display
        assert await replying(tutor, Model(one), SAME) == one
    # And not in one that goes on with the step they were asked.
    tutor, _ = await at_the_offer(GREATER, CAKE)
    assert await goes_on(tutor, STAY, STEPS[0]) == STEPS[0]
    await spoken(tutor, Session(), "la primera")
    assert not [note for note in BRINGS.values() if note and note in tutor._prompt().text]


async def test_a_hint_they_have_not_heard_comes_before_anything_else():
    now, _ = replace(Review((HINTED, CAKE)).heard(SAME, GREATER.text, "es"), missed=2).way_out()
    now, words = now.heard(STAY, OFFER, "es").follows(hurry=False)
    assert words == HINT
    now, words = now.heard(SAME, HINT, "es").follows(hurry=False)
    assert words == "" and now.brings == "drawing"


# Regression: #1064. The offer was made once: who said no to it was then taken off the question.
async def test_it_is_offered_again_and_not_before_three_turns():
    tutor, page = await at_the_offer(GREATER, CAKE)
    for cakes in ("tortas", "pizzas", "tartas"):
        steps = asked_with(cakes)
        assert await goes_on(tutor, STAY, steps[0]) == steps[0]
        between = [await goes_on(tutor, SAME, one) for one in steps[1:]]
        assert between == steps[1:] and len(between) == OFFER_AGAIN_AFTER
        assert await goes_on(tutor, SAME) == OFFER_NOW
        assert page.drawn == [] and tutor._review.at == 0
    assert await goes_on(tutor, "Sí.") == NEXT_ONE
    assert page.drawn == [CAKE.show]

    # Who answers it with the same once more is taken on, as after the first one.
    tutor, page = await at_the_offer(GREATER, CAKE)
    await goes_on(tutor, STAY, STEPS[0])
    for reply in (*STEPS[1:], ""):
        await goes_on(tutor, SAME, reply)
    assert await goes_on(tutor, SAME) == f"{LEAVES} {NEXT_ONE}"


async def test_a_right_step_after_the_no_gives_them_more_time():
    tutor, _ = await at_the_offer(GREATER, CAKE)
    await goes_on(tutor, STAY, STEPS[0])
    for one in STEPS[1:3]:
        assert await goes_on(tutor, SAME, one) == one
    assert await goes_on(tutor, "son 2", "¡Eso es, son 2! ¿Y ahora?") == "¡Eso es, son 2! ¿Y ahora?"
    for one in asked_with("pizzas")[1:]:
        assert await goes_on(tutor, SAME, one) == one
    assert await goes_on(tutor, SAME) == OFFER_NOW


# --- and with what else a turn may be ----------------------------------------------------

EXAMPLE = "¿Quieres que veamos un ejemplo?"
SHOWN = "Una pizza cortada en 2 tiene tajadas más grandes que una cortada en 6. ¿Ves por qué?"


# They get that example, and no note of theirs asks for something else beside it.
@pytest.mark.parametrize("said", ["Sí.", "Sí, un ejemplo, no entiendo."])
async def test_a_yes_to_an_example_brings_that_and_nothing_else(said):
    tutor, _ = await at_the_offer(GREATER, CAKE)
    assert await goes_on(tutor, STAY, STEPS[0]) == STEPS[0]
    for one in (*STEPS[1:3], EXAMPLE):
        assert await goes_on(tutor, SAME, one) == one

    await spoken(tutor, Session(), said)
    prompt = tutor._prompt().text
    assert prompt.count(THEY_SAID_YES.strip()) == 1 and not tutor._turn.request_display
    assert not [note for note in BRINGS.values() if note and note in prompt]
    assert await goes_on(tutor, said, SHOWN) == SHOWN
    # Nor is the offer to leave it said in its place, by a model that has no example.
    assert await goes_on(tutor, "No entiendo.", EXAMPLE, EXAMPLE) in (OFFER_NOW, *SMALLER)


async def test_a_yes_to_an_example_never_hears_the_offer_to_leave_it():
    tutor, _ = await at_the_offer(GREATER, CAKE)
    assert await goes_on(tutor, STAY, STEPS[0]) == STEPS[0]
    for one in (*STEPS[1:3], EXAMPLE):
        assert await goes_on(tutor, SAME, one) == one
    heard = await goes_on(tutor, "Sí.", EXAMPLE, EXAMPLE)
    assert heard == LINES["es"]["open"][0]


# What they say of a problem or a chart of the tutor's own is no turn at the exam's question.
@pytest.mark.parametrize(
    ("question", "since", "drawn", "said"),
    [(BOXES, LIKE_IT, None, "6"), (BOXES, LIKE_IT, None, "8"), (VOTES, IN_ALL, SPORTS, "Son 12")],
)
@pytest.mark.parametrize("stayed", [0, 1, 4])
def test_what_answers_the_tutors_own_is_no_turn_since_the_no(question, since, drawn, said, stayed):
    now = replace(Review((question, CAKE)), missed=3, stayed=stayed, offered=True)
    now = now.heard(said, since, "es", drawn=drawn)
    assert now.answers_another and now.over_its_own is (drawn is not None)
    assert (now.stayed, now.missed, now.brings, now.pictured) == (stayed, 3, "", False)
    assert not now.needs_news and now.follows(hurry=False)[1] == ""


# Right over that chart, with a model that has nothing new: it is told once, and then the line.
async def test_who_is_right_hears_it_once_before_the_line():
    tutor, _ = over_an_exam(VOTES, CAKE, up=SPORTS)
    tutor._review = replace(tutor._review, missed=3, stayed=3, offered=True)
    assert await goes_on(tutor, "¿Podemos ver otros gráficos?", f"{TOLD} {IN_ALL}")
    heard = await goes_on(tutor, "Son 11", TOLD, TOLD)
    assert heard == f"{SOLVED['es']} {LINES['es']['open'][0]}"
    assert (tutor._review.missed, tutor._review.stayed) == (3, 3)


# One more try in a turn, whichever of the two it is for.
@pytest.mark.parametrize("back_first", [True, False])
async def test_a_reply_is_asked_again_once_in_a_turn(back_first):
    tutor, _, _ = over(BOXES, CAKE)
    assert await goes_on(tutor, "Dejemos esta.") == f"{LEAVES} {NEXT_ONE}"
    tables = "¡Eso es! Hay 4 mesas con 3 vasos en cada una. ¿Cuántos vasos hay en total?"
    assert await goes_on(tutor, CAKE.right, tables) == tables
    told = "Las mesas de la clase son todas iguales."
    assert await goes_on(tutor, "a ver", f"{told} ¿Cuántas ves?")

    model = Model(*((BACK_TO_IT[0], told) if back_first else (told, "Mira bien una mesa. ¿Y?")))
    heard = await answered_by(tutor, "mmm", model)
    notes = [note for note in (NOT_THAT_ONE, SAY_IT_ANEW) if note in model.asked[1][0].text]
    assert notes == [NOT_THAT_ONE if back_first else SAY_IT_ANEW]
    assert len(model.asked) == 2 and heard and told not in heard


# --- with nothing new, and the whole of it -----------------------------------------------


# What the tutor takes up again after they told of something else is no repetition.
async def test_after_something_else_the_same_question_may_be_asked():
    tutor, _ = await at_the_offer(GREATER, CAKE)
    asks = f"{TOLD} {STEPS[0]}"
    assert await goes_on(tutor, STAY, asks) == asks
    again = f"¡Qué lindo viaje! {asks}"
    assert await goes_on(tutor, "Mañana viajo a la playa con mi mamá.", again) == again

    tutor, _ = talking()
    await after(tutor, asks)
    assert await goes_on(tutor, "Ayer fui al parque con mi hermano.", again) == again


# One that only says what it has said is asked again once, and then code asks it otherwise.
async def test_a_model_with_nothing_new_gives_way_to_another_way_to_ask():
    tutor, _ = await at_the_offer(GREATER, CAKE)
    assert await goes_on(tutor, STAY, STEPS[0]) == STEPS[0]
    assert await goes_on(tutor, SAME, STEPS[0], STEPS[1]) == STEPS[1]
    assert await goes_on(tutor, SAME, STEPS[0], STEPS[1]) == SMALLER[0]
    assert await goes_on(tutor, SAME, STEPS[1], STEPS[0]) == SMALLER[1]
    assert await goes_on(tutor, SAME) == OFFER_NOW


# Regression: #1064, the whole of it. They say no to every offer and never let their answer go,
# and the model writes the same each time, or nothing that may be said.
@pytest.mark.parametrize("question", [GREATER, HINTED])
@pytest.mark.parametrize(
    "writes",
    [
        f"Entiendo que lo veas así. {PUT_OFF}",
        "Hoy dominaste el promedio. Las fracciones las retomamos otro día.",
        f"3/8 son 3 pedazos chicos. {PUT_OFF} ¿Qué harías ahora?",
    ],
)
async def test_a_long_conversation_with_who_never_lets_it_go(question, writes):
    tutor, page, marked = over(question, CAKE)
    insists = itertools.cycle(
        [
            SAME,
            "pero 3/8 sigue siendo mayor porque 8 es más que 4, ¿no?",
            "ya te dije 3/8",
            "para mí es 3/8",
            "3/8 sigue siendo más grande",
            "sigo pensando 3/8",
            "me dijiste lo mismo otra vez",
        ]
    )
    heard, offers = [], []
    for turn in range(70):
        offered = bool(heard) and heard[-1] in (OFFER, OFFER_NOW)
        said = STAY if offered else next(insists)
        heard.append(await goes_on(tutor, said, writes, writes))
        if heard[-1] in (OFFER, OFFER_NOW):
            offers.append(turn)

    # Nobody takes them off a question that they want to stay with, nor tells them it is right.
    assert tutor._review.at == 0 and page.drawn == [] and marked == []
    assert all(heard) and [one for one, then in itertools.pairwise(heard) if one == then] == []
    # No sentence of a reply is in the next, and none is put off turn after turn.
    assert [
        one for one, then in itertools.pairwise(heard) if PUT_OFF in one and PUT_OFF in then
    ] == []
    assert len([line for line in heard if PUT_OFF in line]) == ("calma" in writes)
    # The offer comes soon, again and again, and never before three turns since their no.
    assert offers[0] < 8 and len(offers) > 8
    apart = [then - one for one, then in itertools.pairwise(offers)]
    assert min(apart) > OFFER_AGAIN_AFTER + 1 and max(apart) < 10
    # And «¿cómo seguirías?» is not all they hear.
    only_asks = [line in LINES["es"]["open"] for line in heard]
    assert not any(one and then for one, then in itertools.pairwise(only_asks))
    assert set(SMALLER) <= set(heard)
