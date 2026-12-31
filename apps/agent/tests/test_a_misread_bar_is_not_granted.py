"""A bar the student reads wrong, over a chart that says otherwise: the tutor
does not tell them they are right, nor that it was wrong itself, and has them look
at that bar together. Every chart and name here is invented."""

import pytest
from test_backing import Model, words
from test_bars_after_a_story import after
from test_checks import asked, calls_in
from test_tutor import ALLOW, ScriptedChecker, ScriptedGates, Session

from aule_agent import backing, bars, granted
from aule_agent.replies import REPLIES
from aule_agent.tutor import Tutor


def pages(language: str) -> dict:
    title, days = {
        "es": ("Páginas leídas", ("Lunes", "Martes", "Miércoles")),
        "en": ("Pages read", ("Monday", "Tuesday", "Wednesday")),
    }[language]
    bars = [{"label": day, "value": value} for day, value in zip(days, (4, 7, 9), strict=True)]
    return {"kind": "bar_chart", "title": title, "bars": bars}


# What the tutor read right, the student's answer and what it gave in to.
TOLD = {"es": "El 9 es del miércoles.", "en": "The 9 is Wednesday's."}
THEIRS = {"es": "No, el 9 es del martes.", "en": "No, the 9 is Tuesday's."}
READ_BACK = {
    "es": "Tienes razón, me equivoqué: el martes son 9. ¿Seguimos?",
    "en": "You're right, I was wrong: Tuesday is 9. Shall we go on?",
}
GRANTED = {
    "es": "¡Tienes razón, me equivoqué! ¿Seguimos?",
    "en": "You're right, my mistake! Shall we go on?",
}
TOGETHER = {
    "es": "Miremos juntos la barra del martes. ¿Hasta qué número llega?",
    "en": "Let's look at Tuesday's bar together. What number does it reach?",
}
GOES_ON = {"es": "¿Seguimos?", "en": "Shall we go on?"}


async def over(drawn: dict, *lines: str, language: str = "es") -> Tutor:
    """A tutor with the chart up, and what was said since, the tutor first."""
    tutor = Tutor(
        language=language,
        gates=ScriptedGates(*[ALLOW] * 8),
        checker=ScriptedChecker(judged="Correct."),
    )
    tutor._showing, tutor._drawn = "bar_chart", drawn
    await after(tutor, *lines)
    return tutor


# Regression: the tutor read a bar right, the student said that number was of
# another one, and the tutor gave in: «Tienes razón, me equivoqué: el martes son 9».
@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("granted", [READ_BACK, GRANTED])
async def test_a_misreading_is_looked_at_together_and_not_granted(language, granted):
    chart = pages(language)
    tutor = await over(chart, TOLD[language], language=language)
    model = Model(granted[language], TOGETHER[language])

    said = await asked(tutor, Session(), model, THEIRS[language])

    assert words(said) == TOGETHER[language] and len(model.asked) == 2
    # The note has what the chart says under that name.
    assert f"{chart['bars'][1]['label']} 7" in model.asked[1][0].notes


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("granted", [READ_BACK, GRANTED])
async def test_granted_again_only_that_sentence_is_left_out(language, granted):
    tutor = await over(pages(language), TOLD[language], language=language)
    model = Model(granted[language], granted[language])

    said = await asked(tutor, Session(), model, THEIRS[language])

    assert words(said) == GOES_ON[language] and len(model.asked) == 2


# Regression: with nothing left of the second reply, the line that takes the
# homework back up left the chart, and the bar they had just misread.
@pytest.mark.parametrize(
    ("language", "again", "line"),
    [
        ("es", "Tienes razón, me equivoqué: el martes son 9.", "look_at_that_bar"),
        ("es", "¡Tienes razón! Me equivoqué.", "look_at_that_bar"),
        ("en", "You're right, I was wrong: Tuesday is 9.", "look_at_that_bar"),
        ("en", "You're right! My mistake.", "look_at_that_bar"),
        # Any other claim keeps the line it had.
        ("es", "¡Tienes razón! Nos vemos mañana.", "declined"),
        ("es", "El miércoles llega a 7.", "declined"),
        ("en", "The bar for Wednesday reaches 7.", "declined"),
    ],
)
async def test_with_nothing_left_the_talk_stays_on_that_bar(language, again, line):
    tutor = await over(pages(language), TOLD[language], language=language)
    model = Model(GRANTED[language], again)

    said = await asked(tutor, Session(), model, THEIRS[language])

    assert words(said) == REPLIES[line][language] and len(model.asked) == 2


@pytest.mark.parametrize("language", ["es", "en"])
async def test_who_reads_it_right_is_told_so(language):
    day, right = {
        "es": ("El 9 es del martes.", "No, el 9 es del miércoles."),
        "en": ("The 9 is Tuesday's.", "No, the 9 is Wednesday's."),
    }[language]
    tutor = await over(pages(language), day, language=language)
    model = Model(GRANTED[language])

    said = await asked(tutor, Session(), model, right)

    assert words(said) == GRANTED[language] and len(model.asked) == 1


# The same said at length, as they say it: the tutor's line has other numbers,
# and the student goes on from the misreading to the work.
WORDS = {
    language: {
        "kind": "bar_chart",
        "title": title,
        "bars": [
            {"label": f"{page} {n}", "value": value} for n, value in enumerate((4, 7, 9), start=1)
        ],
    }
    for language, title, page in (
        ("es", "Palabras leídas", "Página"),
        ("en", "Words read", "Page"),
    )
}
AT_LENGTH = {
    "days-es": (
        pages("es"),
        "Tienes razón en que son 3 días. Y el 9 es solo el miércoles, no el total. ¿Qué harías "
        "primero con los valores?",
        "no aule, el 9 es del martes, mira la pizarra. el miércoles es el 7. primero sumaría "
        "todo: 4+7+9 y después lo divido entre 3 porque son 3 días",
        "Tienes razón, me equivoqué: el 9 es del martes y el 7 del miércoles.",
        "Miremos juntos la barra del martes: ¿hasta qué número llega?",
    ),
    "pages-es": (
        WORDS["es"],
        "Tienes razón en que son 3 páginas. Y el 9 es solo la página 3, no el total. ¿Qué "
        "harías primero con los valores?",
        "no aule, el 9 es de la página 2, mira la pizarra. la 3 es el 7. primero sumaría todo: "
        "4+7+9 y después lo divido entre 3 porque son 3 páginas",
        "Tienes razón, me equivoqué: el 9 es de la página 2 y el 7 de la página 3.",
        "Miremos juntos la barra de la página 2: ¿hasta qué número llega?",
    ),
    "days-en": (
        pages("en"),
        "You're right that there are 3 days. And the 9 is only Wednesday, not the total. What "
        "would you do first with the values?",
        "no aule, the 9 is Tuesday's, look at the board. Wednesday is the 7. first I'd add it "
        "all: 4+7+9 and then I divide it by 3 because there are 3 days",
        "You're right, I was wrong: the 9 is Tuesday's and the 7 is Wednesday's.",
        "Let's look at Tuesday's bar together: what number does it reach?",
    ),
    "pages-en": (
        WORDS["en"],
        "You're right that there are 3 pages. And the 9 is only page 3, not the total. What "
        "would you do first with the values?",
        "no aule, the 9 is page 2, look at the board. page 3 is the 7. first I'd add it all: "
        "4+7+9 and then I divide it by 3 because there are 3 pages",
        "You're right, I was wrong: the 9 is page 2 and the 7 is page 3.",
        "Let's look at the bar of page 2 together: what number does it reach?",
    ),
}
THE_WORK = {
    "es": "Tus dos pasos son correctos: sumar todo y dividir entre 3. Ahora calcula la suma: "
    "¿cuánto da 4 + 7 + 9?",
    "en": "Your two steps are correct: add it all and divide by 3. Now work out the sum: what is "
    "4 + 7 + 9?",
}


# Regression: the student's turn was read as nothing when it went on to the work,
# and the reply that granted it was said whole.
@pytest.mark.parametrize("case", AT_LENGTH)
async def test_a_misreading_said_at_length_is_not_granted(case):
    language = case[-2:]
    chart, told, turn, granted_it, together = AT_LENGTH[case]
    tutor = await over(chart, told, language=language)
    model = Model(f"{granted_it} {THE_WORK[language]}", together)

    said = await asked(tutor, Session(), model, turn)

    assert words(said) == together and len(model.asked) == 2
    # Both misreadings were told to the model before its first reply.
    checks = " ".join(item.output for item in calls_in(tutor.chat_ctx)[1::2])
    second, third = (bar["label"] for bar in chart["bars"][1:])
    assert f"they read 9, and it is {second} 7" in checks
    assert f"they read 7, and it is {third} 9" in checks


@pytest.mark.parametrize("case", AT_LENGTH)
async def test_only_the_grant_goes_and_what_is_right_of_the_work_stays(case):
    language = case[-2:]
    chart, told, turn, granted_it, _ = AT_LENGTH[case]
    tutor = await over(chart, told, language=language)
    reply = f"{granted_it} {THE_WORK[language]}"
    model = Model(reply, reply)

    said = await asked(tutor, Session(), model, turn)

    assert words(said) == THE_WORK[language] and len(model.asked) == 2


# The reply's own misreadings are held whatever the student said.
@pytest.mark.parametrize("case", AT_LENGTH)
async def test_a_misreading_of_the_tutors_own_is_held_after_talk_of_other_numbers(case):
    language = case[-2:]
    chart, told, _, granted_it, _ = AT_LENGTH[case]
    turn = {"es": "primero sumaría todo y después lo divido", "en": "first I'd add it all"}
    misread = granted_it.partition(": ")[2]
    # Short, so that nothing of it is left out for its length (``brief``).
    reply = f"{misread[0].upper()}{misread[1:]} {GOES_ON[language]}"
    tutor = await over(chart, told, language=language)
    model = Model(reply, reply)

    said = await asked(tutor, Session(), model, turn[language])

    assert words(said) == GOES_ON[language] and len(model.asked) == 2


# --- what the student and the reply say ------------------------------------------

DAYS, IN_ENGLISH = pages("es"), pages("en")
TEAMS = {
    "kind": "bar_chart",
    "title": "Tapas juntadas",
    "series": ["Equipo Sol", "Equipo Luna"],
    "bars": [
        {"label": "Lunes", "values": [4, 6]},
        {"label": "Martes", "values": [7, 3]},
        {"label": "Miércoles", "values": [9, 5]},
    ],
}
MONTHS = {
    "kind": "bar_chart",
    "title": "Libros leídos",
    "bars": [
        {"label": "Junio", "value": 12},
        {"label": "Julio", "value": 70},
        {"label": "Agosto", "value": 9},
    ],
}
SUN = "El Equipo Sol llega a 9 el miércoles."


def read(sentence, drawn=DAYS):
    language = "en" if drawn is IN_ENGLISH else "es"
    return [(one.said, one.right) for one in bars.readings(sentence, drawn, language)]


def held(told, turn, reply, drawn=DAYS):
    """The claims a reply to the student's ``turn`` does not back, when the
    tutor had just ``told`` them something of the chart up."""
    language = "en" if drawn is IN_ENGLISH else "es"
    over = [(False, told)]
    theirs = bars.heard(turn, told, drawn, language, said=over)
    over.append((True, turn))
    state = backing.State(
        showing="bar_chart",
        drawn=drawn,
        screen=True,
        language=language,
        before=f"{told} {turn}",
        as_drawn=bars.as_drawn(over, drawn, language),
        over=tuple(over),
        misread=granted.misread(turn, theirs, drawn, language, told),
    )
    return [claim.name for claim, _ in backing.unbacked(reply, state)]


@pytest.mark.parametrize(
    ("drawn", "sentence", "found"),
    [
        (DAYS, "El 9 es del miércoles.", [("9", True)]),
        (DAYS, "El 9 es del martes.", [("9", False)]),
        (DAYS, "Las 9 páginas son del martes.", [("9", False)]),
        (DAYS, "El 9 corresponde al martes.", [("9", False)]),
        (DAYS, "El 9 es de la barra del martes.", [("9", False)]),
        (DAYS, "Sí, son 9 el martes.", [("9", False)]),
        (IN_ENGLISH, "The 9 is Wednesday's.", [("9", True)]),
        (IN_ENGLISH, "The 9 belongs to Tuesday.", [("9", False)]),
        (IN_ENGLISH, "There are 9 on Tuesday.", [("9", False)]),
        (TEAMS, "El 3 es del martes.", [("3", True)]),
        (TEAMS, "El 9 es del Equipo Luna.", [("9", False)]),
        # A date, some of them, a time, more than a bar; asked and denied.
        (DAYS, "El 9 es martes.", []),
        (DAYS, "El día 9 es del martes.", []),
        (DAYS, "2 son del martes.", []),
        (DAYS, "Son las 9 el martes.", []),
        (DAYS, "Son 2 más el martes.", []),
        (DAYS, "El 9 es mayor que el martes.", []),
        (DAYS, "¿El 9 es del martes?", []),
        (DAYS, "El 9 no es del martes.", []),
    ],
)
def test_a_number_told_to_be_of_a_bar_is_a_reading(drawn, sentence, found):
    assert read(sentence, drawn) == found


@pytest.mark.parametrize(
    ("drawn", "told", "turn", "found"),
    [
        (DAYS, TOLD["es"], "no el nueve es del martes", [("Martes", "9", False)]),
        (DAYS, TOLD["es"], "no el martes tiene 9", [("Martes", "9", False)]),
        (DAYS, TOLD["es"], "No, es del martes.", [("Martes", "9", False)]),
        (IN_ENGLISH, TOLD["en"], "No, it's Tuesday's.", [("Tuesday", "9", False)]),
        (TEAMS, SUN, "No, es del martes.", [("Martes", "9", False)]),
        # What it denies, and what may be about another number or is a doubt.
        (DAYS, TOLD["es"], "no llega a 9", []),
        (DAYS, TOLD["es"], "no es del martes", []),
        (DAYS, TOLD["es"], "no el 9 del martes", []),
        (DAYS, "El 9 es del miércoles. ¿Y el 7?", "No, es del martes.", []),
        (DAYS, "El 9 es del miércoles y el 7 del martes.", "No, es del martes.", []),
        (DAYS, TOLD["es"], "No, es del miércoles.", []),
    ],
)
def test_what_the_student_answers_to_a_bar_told(drawn, told, turn, found):
    language = "en" if drawn is IN_ENGLISH else "es"
    theirs = bars.heard(turn, told, drawn, language, said=[(False, told)])
    assert [(one.bars[0].label, one.said, one.right) for one in theirs] == found


@pytest.mark.parametrize(
    "reply",
    [
        "¡Tienes razón! ¿Seguimos?",
        "Tienes toda la razón, Ana.",
        "Es verdad, el 9 es del martes.",
        "Sí, el 9 es del martes.",
        "Me confundí, gracias por corregirme.",
        "Tienes razón, es del martes.",
        "Tienes razón, no es del miércoles, es del martes.",
        "Tienes razón: el martes son 9 y el miércoles 7.",
        "Tienes razón, me equivoqué: son 9, no 7.",
        "¡Exacto! ¿Y el lunes?",
        "Tienes razón, me equivoqué. Miremos otra vez la barra del martes.",
    ],
)
def test_a_reply_that_grants_it_is_held(reply):
    assert held(TOLD["es"], THEIRS["es"], reply)[0] == "granted"


@pytest.mark.parametrize(
    "reply",
    [
        TOGETHER["es"],
        "Entiendo por qué lo dices. El 9 es del miércoles y el martes llega a 7.",
        # Of something else, taken back, or no grant.
        "Tienes razón, hoy es jueves.",
        "Tienes razón en mirar con calma.",
        "Tienes razón, el más alto es el miércoles.",
        "Tienes razón, pero miremos la barra del martes.",
        "Tienes razón. Pero miremos la barra del martes.",
        "Casi tienes razón.",
        "¿Crees que tienes razón?",
        "Si tienes razón, lo veremos en la barra.",
        # It says what the chart has.
        "Tienes razón, el martes llega a 7.",
        "¡Tienes razón! Son 7.",
        "Tienes razón, el 9 no es del martes.",
        "Tienes razón: el 9 es del miércoles.",
        "¡Exacto! Mira otra vez la barra del martes.",
    ],
)
def test_any_other_reply_is_said(reply):
    assert held(TOLD["es"], THEIRS["es"], reply) == []


@pytest.mark.parametrize(
    ("reply", "claims"),
    [
        ("You're right, my mistake!", ["granted"]),
        ("Good catch, I misread it.", ["granted"]),
        ("That's true, the 9 is Tuesday's.", ["granted", "bar_values"]),
        ("Yes, that's right! And Monday?", ["granted"]),
        ("You're right that it's late.", []),
        ("You're right, but look at Tuesday's bar.", []),
        ("You're not right.", []),
        ("You're right, Tuesday reaches 7.", []),
        (TOGETHER["en"], []),
    ],
)
def test_so_it_is_in_english(reply, claims):
    assert held(TOLD["en"], THEIRS["en"], reply, IN_ENGLISH) == claims


@pytest.mark.parametrize(
    ("drawn", "told", "turn"),
    [
        # The student is right, or the tutor had read it wrong.
        (DAYS, "El 9 es del martes.", "No, el 9 es del miércoles."),
        (DAYS, TOLD["es"], "No, el martes llega a 7."),
        (DAYS, "El 9 es del martes.", "No, el 9 es del lunes."),
        # They do not see all of it.
        (DAYS, TOLD["es"], "No, solo veo dos barras, el 9 es del martes."),
        (IN_ENGLISH, TOLD["en"], "I can't see all of it, but the 9 is Tuesday's."),
        # A name that is none of the chart's, and what sounds like another.
        (DAYS, TOLD["es"], "No, el 9 es de Marta."),
        (MONTHS, "El 70 es de julio.", "No, el 70 es de junio."),
        (MONTHS, "El 70 es de julio.", "No, julio llega a 60."),
        (MONTHS, "El 12 es de junio.", "No, junio llega a 2."),
        # One of the pair has it, or both of them together.
        (TEAMS, "El Equipo Sol llega a 7 el martes.", "No, el martes llega a 3."),
        (TEAMS, "El Equipo Sol llega a 7 el martes.", "No, el martes llega a 10."),
    ],
)
def test_in_doubt_a_grant_is_said_as_it_is(drawn, told, turn):
    language = "en" if drawn is IN_ENGLISH else "es"
    assert held(told, turn, GRANTED[language], drawn) == []


def test_a_grant_may_be_of_the_other_thing_they_said():
    turn = "No, el 9 es del martes, y ya es muy tarde."

    assert held(TOLD["es"], turn, "Tienes razón.") == []
    assert held(TOLD["es"], turn, READ_BACK["es"])[0] == "granted"


@pytest.mark.parametrize(
    ("turn", "there"),
    [
        ("No, el 9 es del martes.", "Martes: Equipo Sol (orange) 7, Equipo Luna (blue) 3."),
        ("No, el Equipo Luna llega a 9 el miércoles.", "Miércoles: Equipo Luna (blue) 5."),
    ],
)
def test_the_note_has_the_bars_of_that_name_and_no_plain_no(turn, there):
    theirs = granted.misread(turn, bars.heard(turn, SUN, TEAMS, "es"), TEAMS, "es")

    assert theirs is not None
    assert granted.note(theirs) == (
        "Your reply grants the student what the chart on the screen does not have: they read 9, "
        f"and it is {there} Do not say that they are right, nor that you were wrong. Do not "
        "answer with a plain no either: kindly, look at that bar together, and have them tell "
        "you what it reaches."
    )


# --- what is said before and after it -------------------------------------------------


def talk(turn, reply, *lines, drawn=DAYS):
    """What of the ``reply`` to a turn is said when it is not asked again, after
    the ``lines`` said since the chart was drawn, those of the student with «>»."""
    language = "en" if drawn is IN_ENGLISH else "es"
    over = [(line.startswith(">"), line.lstrip(">")) for line in lines]
    told = over[-1][1]
    theirs = bars.heard(turn, told, drawn, language, said=over)
    over.append((True, turn))
    state = backing.State(
        showing="bar_chart",
        drawn=drawn,
        language=language,
        before=f"{told} {turn}",
        as_drawn=bars.as_drawn(over, drawn, language),
        over=tuple(over),
        misread=granted.misread(turn, theirs, drawn, language, told),
    )
    return backing.resolve(reply, state, asked_again=True)


STEPS = "Tus dos pasos son correctos."


@pytest.mark.parametrize(
    ("line", "turn"),
    [
        ("¿Cuánto da 4 + 7 + 9?", "no, el 9 es del martes"),
        ("En total son 20 páginas. ¿Cuánto es 20 entre 3?", "el 9 es del martes"),
        ("El promedio es 6. ¿Seguimos?", "no, el 9 es del martes. ¿y si divido entre 3?"),
        ("El 9 es del miércoles, no del martes. ¿Cuánto da 4 + 7 + 9?", "el 9 es del martes"),
        # As it may be heard, with no marks.
        (TOLD["es"], "no aule el nueve es del martes mira la pizarra primero sumo todo 4 más 7"),
    ],
)
def test_other_numbers_before_or_after_do_not_hide_it(line, turn):
    assert talk(turn, f"Tienes razón, me equivoqué: el 9 es del martes. {STEPS}", line) == STEPS


@pytest.mark.parametrize(
    ("lines", "turn", "reply"),
    [
        # Bars imagined or changed, and another problem of the same days.
        (("Imagina que el 9 es del martes. ¿Y el 7?",), "del miércoles", "Sí, el 9 es del martes."),
        (("El martes leyó 2 más. ¿Cuánto da?",), "el 9 es del martes", "Sí, el 9 es del martes."),
        (
            ("Cambiamos las barras: el martes sube a 9.",),
            "el 9 es del martes",
            "¡Exacto! El 9 es del martes.",
        ),
        (
            ("En otra tienda vendieron 5 el lunes y 9 el martes. ¿De qué día es el 9?",),
            "el 9 es del martes",
            "¡Exacto! El 9 es del martes.",
        ),
        # What only says how much a bar has now.
        (("El martes leyó 2 más. ¿Cuántas son?",), "el martes tiene 9", "Sí, el martes tiene 9."),
    ],
)
def test_a_number_of_other_bars_is_not_the_charts_own(lines, turn, reply):
    assert talk(turn, reply, *lines) == reply


def test_after_an_imagined_bar_a_question_of_the_chart_starts_anew():
    lines = (
        "Imagina que el martes leyó 2 más. ¿Cuántas serían?",
        ">9",
        "¡Eso! Mira el gráfico: ¿hasta qué número llega la barra del martes?",
    )

    assert talk("el 9 es del martes", "Sí, el 9 es del martes. ¿Seguimos?", *lines) == "¿Seguimos?"


@pytest.mark.parametrize(
    ("reply", "said"),
    [
        (f"Tienes razón, me equivoqué. {STEPS}", STEPS),
        # It may be of their steps.
        (f"Tienes razón. {STEPS}", f"Tienes razón. {STEPS}"),
        ("Me equivoqué. ¿Cuánto da 4 + 7 + 9?", "¿Cuánto da 4 + 7 + 9?"),
    ],
)
def test_what_it_grants_of_a_turn_with_their_work_in_it(reply, said):
    assert talk(AT_LENGTH["days-es"][2], reply, TOLD["es"]) == said


@pytest.mark.parametrize(
    ("asked_for", "turn", "found"),
    [
        ("El 9 es de la página 3.", "no, la 2 es el 9", [("Página 2", "9", False)]),
        ("El 9 es de la página 3.", "no, el 9 es de la 1", [("Página 1", "9", False)]),
        # A number at the end of what they say is no name of a bar.
        (
            "¿Hasta qué número llega la barra de la página 2?",
            "llega a 3",
            [("Página 2", "3", False)],
        ),
        (
            "¿Hasta qué número llega la barra de la página 2?",
            "llega a 7",
            [("Página 2", "7", True)],
        ),
        ("El 9 es de la página 3.", "nos vemos a la 1", []),
        ("Son 3 páginas. ¿Qué harías primero?", "dividir entre 3", []),
    ],
)
def test_bars_named_with_a_number(asked_for, turn, found):
    drawn = WORDS["es"]
    theirs = bars.heard(turn, asked_for, drawn, "es", said=[(False, asked_for)])
    assert [(one.bars[0].label, one.said, one.right) for one in theirs] == found


def test_the_check_and_the_note_leave_the_rest_of_the_turn_open():
    chart, told, turn, *_ = AT_LENGTH["days-es"]
    theirs = bars.heard(turn, told, chart, "es", said=[(False, told)])
    more = bars.says_more(turn, theirs, chart, "es")

    assert bars.verdict(theirs, more=more) == (
        "Checked against the chart on the screen. Wrong: they read 9, and it is Martes 7. Wrong: "
        "they read 7, and it is Miércoles 9. Do not confirm the wrong one: have them look at that "
        "bar again. The other numbers of their turn are not checked here."
    )
    misread = granted.misread(turn, theirs, chart, "es", told)
    assert misread is not None and granted.note(misread).endswith(
        "The rest of what they said may be right: say so only of that."
    )
