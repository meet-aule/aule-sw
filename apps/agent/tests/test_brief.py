"""A long reply said short (``brief``): which replies are cut, what is said of
them, and that the gate, the voice and the conversation get the same words.

Every reply here is invented: the shapes are the ones the model wrote in typed
sessions with a synthetic student (2026-12-12), not their words.
"""

import asyncio

import pytest
from livekit.agents import AgentSession
from test_asking import Engine, Gates, lines
from test_asking import reply as voiced
from test_checks import ScriptedModel, said, shown
from test_own_arithmetic import ADD_AGAIN, ASKED, AT_THE_SUM, FIXED, INSISTS, SLIPPED, tutor_with
from test_tutor import ALLOW, ScriptedGates

from aule_agent import brief, claims
from aule_agent.closing import SENTENCE
from aule_agent.next_step import LINES
from aule_agent.script import Reply
from aule_agent.tutor import _ANSWERING, Tutor

PRAISE_ES = "¡Muy bien, Lía!"
RECAP_ES = (
    " Lo hiciste paso a paso: primero contaste todas las tajadas y luego las repartiste "
    "entre cuatro."
)
NEXT_ES = " Ahora una más difícil: tres pizzas de seis tajadas se reparten entre tres amigos."
ASK_ES = " ¿Cuántas tajadas le tocan a cada uno?"

PRAISE_EN = "Yes, Sam, that is right!"
RECAP_EN = " You multiplied first to find all the slices and then you shared them out fairly."
NEXT_EN = " Now try a harder one: three pizzas of six slices shared by three friends."
ASK_EN = " How many slices does each friend get?"

TOLD_ES = (
    "¡Eso es, Lía!",
    " Primero juntaste las dieciséis tajadas y luego las repartiste entre los cuatro, así que "
    "a cada uno le tocan cuatro.",
    " Ese orden te ayudó mucho.",
    " Lo explicaste con mucha claridad.",
)
TOLD_EN = (
    "That is it, Sam!",
    " You found the sixteen slices first and then shared them among the four of you, so each "
    "one gets four.",
    " That order helped you a lot.",
    " You explained every step clearly.",
)


# Regression: #588, a third of the tutor's replies ran past twenty-five words,
# whatever its rules said. What is said of such a reply ends on its request.
@pytest.mark.parametrize(
    ("written", "heard"),
    [
        # The request, what it is about, and the first sentence, which still fits.
        (PRAISE_ES + RECAP_ES + NEXT_ES + ASK_ES, PRAISE_ES + NEXT_ES + ASK_ES),
        # The first sentence gives way when it does not fit.
        (PRAISE_EN + RECAP_EN + NEXT_EN + ASK_EN, (NEXT_EN + ASK_EN).strip()),
        # What follows the last request is not said.
        (PRAISE_ES + NEXT_ES + ASK_ES + RECAP_ES, PRAISE_ES + NEXT_ES + ASK_ES),
        # A task set without a question mark is a request too.
        (
            PRAISE_EN + RECAP_EN + NEXT_EN + " Tell me how many slices each friend gets.",
            (NEXT_EN + " Tell me how many slices each friend gets.").strip(),
        ),
    ],
)
def test_a_long_reply_ends_on_its_last_request_with_what_leads_to_it(written, heard):
    assert brief.short(written) == heard
    assert len(heard.split()) <= brief.MAX_WORDS


# Regression: #976. A request with no question mark was the sentence left out, and
# the student was told what they did well and left with nothing to do.
@pytest.mark.parametrize(
    ("written", "heard"),
    [
        (
            PRAISE_ES + RECAP_ES + " Prueba ahora con tres pizzas de seis tajadas.",
            (RECAP_ES + " Prueba ahora con tres pizzas de seis tajadas.").strip(),
        ),
        (
            PRAISE_EN + RECAP_EN + " Now count the slices of three pizzas.",
            (RECAP_EN + " Now count the slices of three pizzas.").strip(),
        ),
        # A question is still what they answer, whatever they are told after it.
        (
            PRAISE_ES + NEXT_ES + ASK_ES + " Cuenta con los dedos." + RECAP_ES,
            PRAISE_ES + NEXT_ES + ASK_ES,
        ),
    ],
)
def test_what_they_are_told_to_do_is_a_request_when_nothing_is_asked(written, heard):
    assert brief.short(written) == heard


WHY_ES = (
    " La mitad equivale a dos cuartos porque cada mitad se parte en dos pedazos iguales, y dos "
    "cuartos más un cuarto son tres cuartos.",
    " ¿Cómo lo harías tú con un tercio y un sexto?",
)
WHY_EN = (
    " A half is the same as two quarters because each half is cut into two equal pieces, and "
    "two quarters plus one quarter make three quarters.",
    " How would you do it with a third and a sixth?",
)


# Regression: #588. A student who asks why hears the reason: the sentence
# before the request is said with it, however long the two are.
@pytest.mark.parametrize(
    ("opening", "why"),
    [
        ("Buena pregunta, Lía. Las partes no son del mismo tamaño.", WHY_ES),
        ("Good question, Sam. The pieces are not the same size.", WHY_EN),
    ],
)
def test_the_sentence_before_the_request_is_said_with_it_however_long(opening, why):
    heard = brief.short(opening + "".join(why))

    assert heard == "".join(why).strip()
    assert len(heard.split()) > brief.MAX_WORDS


@pytest.mark.parametrize("told", [TOLD_ES, TOLD_EN])
def test_a_long_reply_that_asks_nothing_keeps_its_first_two_sentences(told):
    assert brief.short("".join(told)) == "".join(told[: brief.MAX_SENTENCES])


@pytest.mark.parametrize(
    "written",
    [
        # One sentence, however long: a sentence is never cut.
        "Para comparar dos fracciones con distinto denominador puedes dibujar dos barras del "
        "mismo tamaño, partir una en tercios y la otra en quintos, y mirar cuál de las dos "
        "partes pintadas llega más lejos.",
        "To compare two fractions with different bottoms you can draw two bars of the same "
        "size, cut one into thirds and the other into fifths, and see which shaded part "
        "reaches further along its bar.",
        # Two sentences, the most the model is asked for.
        "Primero juntaste las dieciséis tajadas y luego las repartiste entre los cuatro, así "
        "que a cada uno le tocan cuatro. Ahora una más difícil con tres pizzas de seis tajadas "
        "para tres amigos: ¿cuántas le tocan a cada uno?",
        "You found the sixteen slices first and then shared them among the four of you, so "
        "each one gets four. Now try a harder one with three pizzas of six slices for three "
        "friends: how many does each one get?",
        # Within twenty-five words, however many sentences: the exercise is in
        # the middle one.
        "Claro, Lía. Este es: dos por siete. ¿Cuánto da?",
        "Sure, Sam. Here it is: two times seven. What does it make?",
        # A point inside a number is no end of a sentence.
        "Mide 2.5 metros de largo y cada lado es igual a los otros tres lados del cuadrado. "
        "Entonces piensa en el borde completo del cuadrado grande. ¿Cuánto mide todo el borde?",
        # The tutor's goodbye, where the session lets it say one.
        "Hoy trabajaste muy bien las fracciones, Lía. Comparaste tercios con quintos y "
        "explicaste cada paso con tus propias palabras. Me gustó mucho cómo corregiste tu "
        "primera idea. ¡Hasta pronto!",
        "You worked hard on fractions today, Sam. You compared thirds with fifths and you "
        "explained every single step in your own words. I liked how you fixed your first "
        "idea. See you soon!",
        "",
    ],
)
def test_a_reply_within_either_limit_a_goodbye_and_a_number_are_said_whole(written):
    assert brief.short(written) == written


# Regression: #885. Told of their day, the tutor went straight to the plan: the
# sentence that answered them did not fit, and was the one left out.
@pytest.mark.parametrize(
    ("written", "heard"),
    [
        (PRAISE_EN + RECAP_EN + NEXT_EN + ASK_EN, PRAISE_EN + NEXT_EN + ASK_EN),
        # One of very few words is said with the next, which is what answers.
        (
            "¡Qué bonito! Un viaje para ver a la familia se espera con muchas ganas."
            + NEXT_ES
            + ASK_ES,
            "¡Qué bonito! Un viaje para ver a la familia se espera con muchas ganas."
            + NEXT_ES
            + ASK_ES,
        ),
        # Nothing is said twice when the request is right after it.
        (PRAISE_ES + NEXT_ES + ASK_ES + RECAP_ES, PRAISE_ES + NEXT_ES + ASK_ES),
    ],
)
def test_how_a_reply_begins_is_always_said_when_it_answers_what_they_told(written, heard):
    assert brief.short(written, opening=True) == heard


# Regression: a right answer was followed by a long reply, and what was said of
# it left out that they were right: only the next task was heard.
@pytest.mark.parametrize(
    ("written", "heard", "language"),
    [
        (PRAISE_EN + RECAP_EN + NEXT_EN + ASK_EN, PRAISE_EN + NEXT_EN + ASK_EN, "en"),
        # Wherever it stands, and also that it is not right yet.
        ("Son ocho tajadas." + PRAISE_ES + RECAP_ES + NEXT_ES + ASK_ES, None, "es"),
        ("Todavía no." + RECAP_ES + NEXT_ES + ASK_ES, None, "es"),
        ("No exactamente." + RECAP_ES + NEXT_ES + ASK_ES, None, "es"),
        # Nothing else of the reply is kept for it.
        ("Contaste con calma cada una de ellas." + RECAP_ES + NEXT_ES + ASK_ES, "", "es"),
        # With no request, it is said after how the reply begins.
        (TOLD_ES[1] + TOLD_ES[2] + TOLD_ES[3] + " ¡Eso es!", None, "es"),
    ],
)
def test_the_sentence_that_says_whether_they_were_right_is_always_said(written, heard, language):
    said = brief.short(written, tells=lambda one: claims.tells(one, "", language))

    if heard is None:
        verdict = next(one for one in SENTENCE.findall(written) if claims.tells(one, "", language))
        assert verdict in said and said != written
    else:
        assert said == (heard or (NEXT_ES + ASK_ES).strip())


# --- the reply on its way to the voice ---------------------------------------------


# Regression: #588. The gate judges what is said, and the conversation keeps
# it: the model reads next turn what the student heard, and no more.
@pytest.mark.parametrize(
    ("language", "written", "heard"),
    [
        ("es", PRAISE_ES + RECAP_ES + NEXT_ES + ASK_ES, PRAISE_ES + NEXT_ES + ASK_ES),
        # That they were right is said, though it goes past the words.
        ("en", PRAISE_EN + RECAP_EN + NEXT_EN + ASK_EN, PRAISE_EN + NEXT_EN + ASK_EN),
    ],
)
async def test_a_long_reply_is_judged_said_and_kept_short(language, written, heard, caplog):
    caplog.set_level("INFO", logger="aule.agent.tutor")
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = await tutor_with("¿Cómo lo pensaste?", gates=gates, language=language)
    model, reported = ScriptedModel(said(written)), []

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        session.on(
            "conversation_item_added",
            lambda event: (
                event.item.type == "message"
                and reported.append((event.item.role, event.item.text_content))
            ),
        )
        await session.start(agent=tutor, session_host=False)
        handle = await tutor.typed("listo")
        await handle
        assert handle.exception() is None

    assert gates.spoken_texts[-1] == heard
    assert shown(tutor.chat_ctx)[-1] == ("assistant", heard)
    assert reported[-1] == ("assistant", heard)
    # Counts only: what was left out is never logged.
    assert "a long reply said short" in caplog.text
    assert "paso a paso" not in caplog.text and "multiplied" not in caplog.text


TRIP_ES = "¡Qué lindo que mañana viajes a la playa con tus primos!"
TRIP_EN = "How lovely that you are going to the beach with your cousins tomorrow!"


# Regression: #885. The turn that answers the greeting's question about their
# day is answered, however long the reply; later turns are shortened as before.
@pytest.mark.parametrize(
    ("language", "told", "written", "heard"),
    [
        (
            "es",
            "Estoy de vacaciones y mañana viajo a la playa",
            TRIP_ES + RECAP_ES + NEXT_ES + ASK_ES,
            TRIP_ES + NEXT_ES + ASK_ES,
        ),
        (
            "en",
            "I am on holiday and tomorrow I go to the beach",
            TRIP_EN + RECAP_EN + NEXT_EN + ASK_EN,
            TRIP_EN + NEXT_EN + ASK_EN,
        ),
    ],
)
async def test_what_they_tell_of_their_day_is_answered_before_the_plan(
    language, told, written, heard
):
    gates = ScriptedGates(*[ALLOW] * 8)
    tutor = Tutor(language=language, gates=gates, session_number=2)
    model = ScriptedModel(said(written), said(written))

    async with AgentSession(llm=model, user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        async with asyncio.timeout(5):
            while not shown(tutor.chat_ctx):
                await asyncio.sleep(0.01)
        await (await tutor.typed(told))
        first = shown(tutor.chat_ctx)[-1]
        await (await tutor.typed(told))
        later = shown(tutor.chat_ctx)[-1]

    assert first == ("assistant", heard)
    assert later == ("assistant", brief.short(written)) != first


async def test_a_refusal_in_a_sentence_that_would_not_be_said_still_gets_the_fixed_line():
    # What code verified of the turn is read in the whole reply, before it is
    # said short: the refusal is in the sentence that would be left out.
    refusal = (
        "Vas muy bien con tu forma de partir el número. Todavía no: revisa la suma de 1440 más "
        "252. Piensa otra vez con calma cómo juntaste las unidades, las decenas y las centenas "
        "de los dos números grandes. ¿Qué número te sale ahora?"
    )
    assert "1440" not in brief.short(refusal)
    gates = ScriptedGates(*[ALLOW] * 4)
    tutor = await tutor_with(ASKED, SLIPPED, AT_THE_SUM, FIXED, ADD_AGAIN, gates=gates)

    async with AgentSession(llm=ScriptedModel(said(refusal)), user_away_timeout=None) as session:
        await session.start(agent=tutor, session_host=False)
        await (await tutor.typed(INSISTS))

    # The fixed line, whole.
    confirmed = f"Sí, está bien: 47 por 36 es 1692. {LINES['es']['unsure'][0]}"
    assert shown(tutor.chat_ctx)[-1] == ("assistant", confirmed)
    assert gates.spoken_texts[-1] == confirmed


async def test_in_a_session_the_engine_runs_its_question_follows_the_short_answer():
    gates = Gates()
    tutor = Tutor(language="es", gates=gates, engine=Engine())
    asked = "¿Qué fracción de tus canicas son azules? Dila simplificada."
    tutor._asked_by_the_engine(Reply(lines=lines("Para sumar, juntas los pedazos.", asked)))

    heard = await voiced(tutor, *TOLD_ES, " Ahora te toca a ti: ¿cuánto es un cuarto más dos?")

    # Two sentences of the model's, and the engine's question as it wrote it.
    assert heard == f"{TOLD_ES[0]}{TOLD_ES[1]} {asked}"
    assert gates.spoken_texts == [heard]


async def test_a_reply_code_wrote_is_said_as_written():
    # What the board answers is written by code, and is no reply of the model's.
    gates = Gates()
    tutor = Tutor(language="es", gates=gates)
    written = PRAISE_ES + RECAP_ES + NEXT_ES + ASK_ES
    tutor._turn.board_reply = written
    answering = _ANSWERING.set((tutor, tutor._turn))
    try:
        heard = await voiced(tutor, "never asked")
    finally:
        _ANSWERING.reset(answering)

    assert heard == written
    assert gates.spoken_texts == [written]
