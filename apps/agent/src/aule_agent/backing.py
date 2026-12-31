"""What a reply says that the session must back, and what is done when it does not.

The tutor's model can say what the session does not hold. In a pilot session on
7 Dec 2026 it asked the student to look at something that was not on the board,
and a few minutes into a long session it signed off by itself. Both are one
mistake: a sentence that asks or claims something the session's state does not
back.

``CLAIMS`` is a table of such sentences: what says each claim, by pattern in
Spanish and English read without accents, and the state that must hold for it.
A reply's unbacked claims are resolved one way for all (``resolve``): when the
reply stands without their sentences and still asks the student something,
those sentences are left out; otherwise the reply is asked again once, with the
claim's note (and its tool chosen), for the model to make the state true; and
what is written after that is said without them. Never twice in a turn, so
never in a loop, and nothing is asked again when leaving a sentence out does.

What a reply tells of the drawing is held to the drawing too: a test session
on 8 Dec 2026 heard of two bars to compare while the board showed a number line,
and of a new time on a clock still drawn at the old one. A sentence that says
what the screen shows, or a clock's time while a clock is up, must name what is
drawn, with its values (the time, the fractions); otherwise it is drawn first.

When a bar's parts and shaded parts are counted, one row must show those
exact counts. A fraction it names is drawn when its value is; when it is the whole
(«tres tercios forman toda la torta»); or when it is one part of a row cut in
as many in a clause that speaks of a part as such («cada parte es un quinto»
over three fifths). Each clause tells of its own fractions. The one a clause
says is shaded, marked or eaten is drawn only by its value, whatever else the
sentence names: «la pizza entera con un cuarto pintado» over three fourths
tells another amount, and «hay tres partes pintadas y cada parte es un
cuarto» does not. The one a clause says is left or missing is what the
drawing leaves unshaded («si nos comemos dos tercios, queda un tercio» over
two thirds) or what it shows («quedan tres cuartos» over three fourths: a
drawing shades what was eaten in one problem and what remains in another),
and no other amount. One said not to be shaded is what it leaves unshaded.

An example also has a shape. If a reply describes a pizza over a fraction
bar, draw a circle first or, when this turn has drawn already, ask for words
that fit the confirmed drawing. What counters picture is held the same way:
a question of how many balls there are, are seen or are counted, or a sentence
that tells of them on the screen, over counters of apples (AUL-52: the student
changed the apples for balls and the board kept the apples). Praise, talk and
the tutor's own word problem, which asks how many are needed or gives its
numbers first («¿cuántas monedas necesitas?»), count nothing on the screen.

What the student asked to see and the screen does not show (``State.wanted``,
read in code from their words after the input gates) is drawn before a reply
speaks of it: such a reply is asked again once, with ``show`` chosen, while the
turn can draw, and said as written otherwise. Each sentence is judged on its
own, and none is left out for it. The drawing the request was read over shows
an amount only as a drawing of fractions does; one drawn since, in this turn,
may show it its own way (``State.drew``).

A number given to a bar of a chart is the bar's own (``bars``): in a test the
student read a bar of 4 as 7, and the reply said that yes, it reached 7. Such a
reply is asked again with the bars' values, and what still gives the wrong one
is left out. What was supposed before it («imagina que lee 3 más») is about
other bars (``State.before``).

Nor is one the student misread granted (``State.misread``, ``granted``): told
that the 9 was Wednesday's, they said «no, el 9 es del martes» and heard «tienes
razón, me equivoqué». Asked again, the reply looks at that bar with them.

A division the reply tells whole in one sentence, with what each one gets, what
was shared out and what is left over, has to add up (``sharing``): «31 entre 4
son 7 en cada bolsa, con 24 repartidas y 3 sobrantes» does not. It is asked
again with the numbers that fit, and left out if they still do not. No other sum
of the tutor's own is worked out before it is said.

A result of the student's that code found wrong is not told to be right
(``State.slips``, ``claims.approves``): «sumé 7+9+12+14 y me salió 34, y 34
entre 2 es 17» heard «tu suma de 34 está bien, y dividir entre 2 es correcto»,
and only the second is so. Held in that turn and while that work is at hand.

The same table can take, with no new machinery, a reply that says the student
chose something (a choice was recorded), that an answer is right (the checker
verified it, beyond the screen's own mark, ``right_answer``) or that something
is being shown (``show`` was called this turn).
"""

import json
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from fractions import Fraction
from itertools import pairwise
from math import inf

from . import bars, chart_tables, claims, depiction, granted, sharing
from .answers import Said, fractions_said, number_words, stem
from .asking import asks
from .closing import SENTENCE, closes, plain


@dataclass(frozen=True)
class State:
    """What the session holds when a reply is read."""

    # The kind of drawing on the student's screen (a visual's kind or a board's
    # scene), None for none; and whether they look at it: there is a screen, and
    # they show nothing of their own.
    showing: str | None = None
    # What that drawing holds, as it was drawn: a visual or a board's scene,
    # with its values. None when nothing was drawn.
    drawn: Mapping[str, object] | None = None
    screen: bool = False
    # Whether a picture of the student's own work went to the model with the
    # turn: «mira» alone sends none, and the board is all there is to read.
    photo: bool = False
    # Whether the tutor may say goodbye now: the clock said the end is near.
    # Otherwise only the student closes the session, with a goodbye of their
    # own or through the model's end_session, and fixed lines say goodbye.
    closing: bool = False
    # The tools the model can be made to call now, to make a claim true.
    tools: frozenset[str] = frozenset()
    # The session's language, for nouns that are one thing in Spanish and
    # another in English; None reads both.
    language: str | None = None
    # Whether the screen pictures objects to count (``count_objects``): only
    # then is an object counted over counters held to the one they picture.
    pictures: bool = False
    # What the student's turn asks to see that the drawing up does not show
    # (``depiction.wanted``), read from their words after the input gates.
    wanted: depiction.Wanted | None = None
    # What was said just before the reply: the tutor's last words and the
    # student's. A sentence judged on its own has the reply up to it here too.
    before: str = ""
    # The reply up to the sentence judged, and whether what is spoken of when it
    # begins is still the chart as drawn (``bars.as_drawn``).
    told: str = ""
    as_drawn: bool = True
    # What was said since the drawing up was put there: whether the student said
    # it, and the words. A number told as the chart's own is held to it
    # (``bars.of_the_chart``).
    over: tuple[tuple[bool, str], ...] = ()
    # The reply after the sentence judged.
    after: str = ""
    # Whether this turn has drawn: the drawing up is then the tutor's answer to
    # the turn, and may show what is wanted its own way. Otherwise it is the one
    # the request was read over, which shows an amount only by its value.
    drew: bool = False
    # The drawing this turn took off the board, as another exercise was asked.
    # With nothing up since, the values told of the next one are drawn, as they
    # are over a drawing that shows others.
    cleared: Mapping[str, object] | None = None
    # The results of the student's own that code worked out to be wrong, while
    # that work is at hand (``claims.slips``).
    slips: tuple[claims.Slip, ...] = ()
    # The words of the exam's question still open, when the reply goes on with it
    # (``Review.on_its_card``): its card, up or about to be, says them.
    question: str = ""
    # The bars of the chart up that the student's turn gave a number they do not
    # have (``granted.misread``), None when it did not or on any doubt.
    misread: granted.Misread | None = None
    # What the student said in the turn it answers.
    words: str = ""
    # Over a chart of bars (``chart_tables``): whether it may be of a page of the student's,
    # which may have a table of its own; and whether this turn was refused one of its numbers.
    page: bool = False
    table_refused: bool = False


@dataclass(frozen=True)
class Claim:
    """One thing a reply may ask or claim that the session must back."""

    name: str
    # Whether a sentence, as written, says it.
    says: Callable[[str], bool]
    # Whether the state backs the sentences that say it.
    backed: Callable[[tuple[str, ...], State], bool]
    # What the model reads when the reply is asked again.
    note: Callable[[tuple[str, ...], State], str]
    # The tool the model must call when the reply is asked again, if any.
    tool: str | None = None
    # Whether a reply stands without these sentences: a goodbye is an addition,
    # while what follows a look is about what is looked at.
    apart: bool = False
    # A reply about a drawing can still be reworded after the last tool call.
    reworded: bool = False
    # Whether each sentence is judged on its own: only the sentences the state
    # does not back one by one are the claim's.
    each: bool = False
    # Whether it only asks a reply again, once: after that its sentences are
    # said as written, never left out.
    once: bool = False
    # Whether a sentence takes the reply off the screen: neither it nor what
    # follows it in the reply is the claim's.
    leaves: Callable[[str], bool] = lambda sentence: False


@dataclass(frozen=True)
class Again:
    """A reply to ask again: the claim it failed, its note and the tool to call."""

    claim: str
    note: str
    tool: str | None


# Ways of asking the student to look, observe or point.
_LOOKS = re.compile(
    "|".join(
        (
            # «mira el reloj», «vamos a mirar las agujas», «observa la recta»;
            # not «Mira, ...», «mira que...», «mira a ver si...» nor «mira bien:».
            r"\b(?:mir|observ)(?:a|e|en|emos|amos|ar|ando)\s+"
            r"(?!que\b|a ver\b|bien\s*[,:;.!?])\w",
            # «fíjate en las agujas»; not «fíjate bien» nor «fíjate en que...».
            r"\b(?:fij[ae](?:te|se|nse)|fijemonos)\s+en\b(?!\s+que\b)",
            # «¿qué ves?», «¿ves algún número…?», «¿puedes ver…?»; not «¿ves?» alone.
            r"\bque (?:ves|ven|observas)\b|\b(?:puedes|alcanzas a|podemos) ver\b",
            r"\bves (?:algun|alguna|alguno|algo|el|la|los|las|un|una|unos|unas|cuant\w*|donde)\b",
            r"\bsenal(?:a|e|en|alo|ala|ame|ar)\b",
            r"\b(?:en|a) (?:la|el|esta|este|tu) (?:pizarra|pizarron|pantalla)\b",
            r"\ben (?:el|este) (?:dibujo|grafico)\b|\ben (?:la|esta) (?:imagen|figura)\b",
            # English.
            r"\blook(?:s|ing)? (?:at|closely|carefully|again|here|how|where)\b",
            r"\b(?:take|have) a (?:close |closer )?look\b",
            r"\bwhat (?:do |can )?you see\b",
            r"\b(?:do|can|could) you see (?:the|a|an|any|how many|where|which)\b",
            r"\b(?:notice|observe) (?:the|where|which|any)\b|\bwatch (?:the|how)\b",
            r"(?<!\bthe )\bpoint (?:to|at)\b|\btap (?:on )?(?:the|a|each)\b",
            r"\b(?:on|in) (?:the|this) (?:board|whiteboard|screen|picture|drawing|diagram)\b",
            r"\bon your (?:board|whiteboard|screen)\b",
        )
    )
)
# Something the student is asked to imagine: no drawing on the screen answers a
# look at it, though the thing imagined is still the example (``depiction``).
_IMAGINED = r"\b(?:imagina|imaginate|imaginemos|imagine|piensa en|think of)\b"
# A look at what is the student's own or around them, at what they said or did,
# or at something imagined: no drawing on the screen answers it.
_ELSEWHERE = re.compile(
    "|".join(
        (
            r"\btus? (?:cuadernos?|hojas?|tareas?|trabajo|fotos?|libros?|manos?|dedos?|casa|cuarto"
            r"|camara|respuestas?|relojes|reloj|mesa|ventana|papel|lapiz|regla)\b",
            r"\b(?:a )?tu alrededor\b|\ben (?:tu |la )?casa\b",
            r"\blo que (?:dijiste|escribiste|hiciste|contaste|pensaste|respondiste|calculaste)\b",
            r"\bque (?:hiciste|dibujaste|escribiste)\b",
            _IMAGINED,
            r"\byour (?:notebook|paper|homework|work|photo|book|hands?|fingers?|house|home|room"
            r"|answer|desk|watch|clock|camera|window|pencil|ruler)\b",
            r"\baround you\b|\bat home\b|\bwhat you (?:said|wrote|did|drew|got)\b",
        )
    )
)
# What a look may name that a screen draws, how the note names it, and the
# drawings that show it: visuals' kinds and a board's own scenes. In this order.
_SUBJECTS = tuple(
    (kind, re.compile(rf"\b(?:{words})\b"), name, shown_by)
    for kind, words, name, shown_by in (
        (
            "clock",
            r"reloj(?:es)?|manecillas?|agujas?|minutero|clocks?|(?:hour|minute) hands?",
            "a clock",
            {"clock"},
        ),
        (
            "number_line",
            r"(?:recta|linea) numerica|number lines?",
            "a number line",
            {"number_line"},
        ),
        ("bar_model", r"modelo de barras|bar model", "a bar model", {"bar_model"}),
        (
            "column_operation",
            r"(?:suma|resta|operacion) (?:vertical|en columna)|column (?:addition|subtraction)",
            "a column operation",
            {"column_operation"},
        ),
        ("long_division", r"division larga|long division", "long division", {"long_division"}),
        (
            "plot",
            r"pictogramas?|histogramas?|diagramas? de puntos|(?:graficos?|graficas?) de lineas?"
            r"|pictographs?|histograms?|dot plots?|line (?:graphs?|charts?|plots?)",
            "a plot",
            {"plot"},
        ),
        ("bar_chart", r"graficos?|graficas?|charts?|graphs?", "a bar chart", {"bar_chart", "plot"}),
        (
            "fraction_bars",
            r"barras?|tiras?|bars?|strips?",
            "fraction bars",
            {"fraction_bars", "bars", "bar_chart", "bar_model", "plot"},
        ),
        (
            "fraction_circle",
            r"circulos?|pizzas?|tortas?|circles?",
            "fraction circles",
            {"fraction_circle", "circles", "counters", "dot_array"},
        ),
        (
            "rectangle",
            r"rectangulos?|rectangles?",
            "a rectangle",
            {"rectangle", "perimeter", "garden", "polygon"},
        ),
        (
            "polygon",
            r"triangulos?|(?<!\bal )cuadrados?|pentagonos?|hexagonos?|poligonos?|rombos?"
            r"|triangles?|squares?|pentagons?|hexagons?|polygons?",
            "the shape",
            {"polygon", "rectangle", "perimeter", "garden"},
        ),
        ("table", r"tablas?|tables?", "a table", {"table"}),
        ("counters", r"fichas|counters", "counters", {"counters", "dot_array"}),
    )
)


def _asks_to_look(sentence: str) -> bool:
    read = plain(sentence)
    return _LOOKS.search(read) is not None and _ELSEWHERE.search(read) is None


# Before a thing: it is said to be drawn, and not only to be in a question.
_JUST_DRAWN = re.compile(
    r"\b(?:(?:aqui|aca|ahi) (?:tienes|hay|ves|esta|estan|va|van|te dejo)|muestro|mostre|dibuje"
    r"|dibujo|puse|here (?:is|are)|here'?s|drawn|drew|put up)"
    r"(?: (?:el|la|los|las|un|una|unos|unas|tu|the|a|an|your|this))? $"
)


def _unseen(sentences: tuple[str, ...], state: State) -> tuple[str, str] | None:
    """What the looks ask for that the screen does not show: the kind of drawing
    and its name ("" and "something" when they name none), or None when it
    shows it. A diagram drawn by parts may show anything, and what the exam's
    question names is on its card: «volvamos a la pregunta de la torta». Over a chart of
    bars, so is what it counts («las pizzas del lunes»), but for one said to be drawn or
    told by its parts; and «la tabla» is the chart, but for a student who wants a table or
    has one on their page (``chart_tables``)."""
    showing = state.showing
    if showing == "diagram":
        return None
    read = [plain(sentence) for sentence in sentences]
    on_its_card = {stem(word) for word in re.findall(r"\w+", plain(state.question))}
    on_the_chart = chart_tables.words_of(state.drawn)
    if on_the_chart and not state.page and not chart_tables.wanted(state.over, state.words):
        read = [
            chart_tables.without_it(sentence)
            if chart_tables.is_the_chart(
                sentence, state.drawn, state.language or "es", refused=state.table_refused
            )
            else plain(sentence)
            for sentence in sentences
        ]

    def in_words(found: re.Match[str]) -> str:
        said = {stem(word) for word in found[0].split()}
        there = said <= on_its_card or (said <= on_the_chart and not _one_drawn(found))
        return "" if there and not _JUST_DRAWN.search(found.string[: found.start()]) else found[0]

    def _one_drawn(found: re.Match[str]) -> bool:
        # A chart may count the pieces themselves: «Porciones de pizza vendidas».
        in_parts = any(
            on_the_chart.isdisjoint(map(stem, re.findall(rf"\b{_PIECES}\b", part[0])))
            for part in _IN_PARTS.finditer(found.string)
        )
        a_share = not found[0].endswith("s") and bool(
            fractions_said(found.string)
            or any(one.search(found.string) for one in (_SHARES, _MARKED, _LEFT))
        )
        return (
            in_parts
            or a_share
            or _DREW_IT.search(found.string[: found.start()]) is not None
            or _IT_WAS_DRAWN.match(found.string[found.end() :]) is not None
        )

    for kind, words, name, shown_by in _SUBJECTS:
        if on_its_card or on_the_chart:
            read = [words.sub(in_words, sentence) for sentence in read]
        if any(words.search(sentence) for sentence in read):
            return None if showing in shown_by else (kind, name)
    return None if showing else ("", "something")


def _stands_for(sentences: tuple[str, ...], state: State) -> bool:
    """Whether the drawing can stand for an everyday thing the sentences name
    (``depiction``): a rectangle for a chocolate bar. That table says so, and
    the one above keeps to what a screen draws."""
    return state.showing is not None and any(
        thing.fits(state.showing)
        for sentence in sentences
        for thing in depiction.named(sentence, state.language)
    )


def _draw_first(sentences: tuple[str, ...], state: State) -> str:
    kind, name = _unseen(sentences, state) or ("", "something")
    call = f"show(kind={kind})" if kind else "show"
    return (
        f"Your reply asked the student to look at {name}, which their screen does not show. "
        f"Draw it now with {call}, with the values being discussed (a clock at the time being "
        "read); then say your reply about it."
    )


# A sentence that tells what the screen shows: it points at it, says what was
# drawn, or names a thing a screen draws as one that is there ("la barra de
# arriba", "the clock"). Not the times tables, nor a thing of the student's own.
_TELLS = re.compile(
    "|".join(
        (
            r"\b(?:aqui|aca|ahi) (?:tienes|hay|ves|esta|estan|va|van|te dejo)\b",
            r"\b(?:te )?(?:muestro|mostre|dibuje|dibujo|puse)\b",
            r"\b(?:la|esta) (?:pantalla|pizarra|pizarron)\b",
            r"\b(?:el|la|los|las|este|esta|estos|estas) (?:reloj|relojes|agujas?|manecillas?"
            r"|minutero|recta|barras?|tiras?|circulos?|pizzas?|tortas?|graficos?|graficas?"
            r"|rectangulos?|triangulos?|cuadrados?|fichas|puntos)\b",
            r"\b(?:la|las|esta|estas) tablas?\b(?! de multiplicar| del \w+)",
            r"\bhere (?:is|are)\b|\bhere'?s\b|\bi(?:'ve| have)? (?:drawn|drew|put up)\b",
            r"\b(?:the|this) (?:screen|board|picture|drawing|diagram)\b",
            r"\b(?:the|this|these|both) (?:clocks?|hour hand|minute hand|number lines?|bars?"
            r"|strips?|circles?|pizzas?|charts?|graphs?|tables?|rectangles?|triangles?"
            r"|squares?|counters|dots)\b",
        )
    )
)
# Before a value: no claim about the drawing now. Said not to be so, said back
# to the student, or one before, compared with.
_DENIED = (
    r"\b(?:no|not|isn'?t)(?: \w+){0,2} ?$"
    r"|\b(?:dijiste|dices|you said|diferente (?:de|a)|distint[oa] (?:de|a)|different from"
    r"|en vez de|instead of|than|antes|before|earlier)\b(?: \w+){0,3} ?$"
)
# Before a time, also the student's reading confirmed. Not before an amount:
# without its accent, the «sí» that confirms is the «si» of «¿y si…?».
_NOT_SO = re.compile(
    _DENIED
    + r"|^\W*(?:si|correcto|exacto|muy bien|bien|eso es|tienes razon|yes|right|correct|exactly"
    r"|that'?s right|well done)\b"
)
_ONE_TO_TWELVE = {
    word: number
    for words in (
        "una dos tres cuatro cinco seis siete ocho nueve diez once doce",
        "one two three four five six seven eight nine ten eleven twelve",
    )
    for number, word in enumerate(words.split(), start=1)
}
_MINUTES = {
    **dict.fromkeys(("media", "half"), 30),
    **dict.fromkeys(("cuarto", "quarter"), 15),
    **dict.fromkeys(("cinco", "five"), 5),
    **dict.fromkeys(("diez", "ten"), 10),
    **dict.fromkeys(("veinte", "twenty"), 20),
    **dict.fromkeys(("veinticinco", "twenty five"), 25),
}
_H = "(?P<h>" + "|".join(["[0-9]{1,2}", *_ONE_TO_TWELVE]) + ")"
_M = "(?P<m>" + "|".join(["[0-9]{1,2}", *_MINUTES]) + ")"
# A clock's time said: «las tres y media», «la una menos cuarto», «son las
# cuatro», «las 4:30», "half past four", "quarter to five", "four o'clock".
_TIMES = (
    (re.compile(rf"\blas? {_H}(?::(?P<c>[0-9]{{2}})| y {_M}\b| en punto)"), 1),
    (re.compile(rf"\blas? {_H} menos {_M}\b"), -1),
    (
        re.compile(
            rf"\b(?:son|es|a|marca|marcan|marcara|seran|sera|eran|era) las? {_H}"
            r"(?=\s*(?:[.,;:!?)]|$| de la | y\b| menos\b))"
        ),
        1,
    ),
    (re.compile(rf"\b{_H}(?::(?P<c>[0-9]{{2}})\b| o'?clock\b)"), 1),
    (re.compile(rf"\b{_M} past {_H}\b"), 1),
    (re.compile(rf"\b{_M} to {_H}\b"), -1),
)


def _times(sentence: str) -> set[tuple[int, int]]:
    """The clock times a sentence says as the drawing's own, as (hour from 0 to
    11, minute): not one it says back to the student or says is not so."""
    read = plain(sentence).replace("-", " ")
    found = set()
    for pattern, sign in _TIMES:
        for said in pattern.finditer(read):
            if _NOT_SO.search(read[: said.start()]):
                continue
            groups = said.groupdict()
            hour = int(groups["h"]) if groups["h"].isdigit() else _ONE_TO_TWELVE[groups["h"]]
            minute = groups.get("c") or groups.get("m")
            minutes = 0 if minute is None else int(minute) if minute.isdigit() else _MINUTES[minute]
            if not 0 < hour <= 12 or minutes > 59:
                continue
            if sign < 0:
                hour, minutes = hour - 1, 60 - minutes
            found.add((hour % 12, minutes))
    return found


def _drawn_time(drawn: Mapping[str, object]) -> tuple[int, int] | None:
    hour, minute = drawn.get("hour"), drawn.get("minute", 0)
    if type(hour) is not int or type(minute) is not int:
        return None
    return hour % 12, minute


# A clause that speaks of a part as such: «cada parte es un quinto», «una de
# las cinco partes», "one fifth is one piece". Any other tells an amount («la
# parte roja es un cuarto», «aquí tienes un cuarto de la pizza»). Of every
# part it does whatever else it says («cada parte pintada es un cuarto»); of
# one part, only where nothing is said to be shaded or left («pinté una de las
# partes», "one of the four slices is shaded" tell an amount).
_PIECES = (
    r"(?:partes?|pedazos?|pedacitos?|trozos?|porcion(?:es)?|tajadas?|rebanadas?|parts?|pieces?"
    r"|slices?)"
)
# A new exercise can introduce "a bar" without pointing at the board or
# naming a fraction. Keep the total and the shaded count together.
_PART_COUNTS = {**_ONE_TO_TWELVE, "cero": 0, "zero": 0, **{str(n): n for n in range(13)}}
_PART_COUNT = "(?:" + "|".join(_PART_COUNTS) + ")"
_COUNTED_BAR = re.compile(
    r"\b(?:bar|strip|barra|tira) "
    r"(?:(?:is )?(?:split|cut|divided) (?:into|in)|(?:esta )?(?:dividida|partida|cortada) en"
    r"|has|with|tiene|con) "
    rf"(?P<total>{_PART_COUNT}) (?:equal )?{_PIECES}(?: iguales)?[,;:]? "
    rf"(?:and |y |with |con |of which |de las cuales )?(?P<shaded>{_PART_COUNT}) "
    rf"(?:(?:of them|de ellas|{_PIECES}) )?(?:(?:is|are|esta|estan) )?"
    r"(?:shaded|painted|colou?red|(?:sombread|pintad|coloread)[oa]s?)\b"
)
# Of a thing that a chart counts: one that is drawn, and not the bar that stands for it. It
# is told by its parts («partida en ocho», "three slices", «una parte de la pizza»), said to
# be drawn, before it or after it, or, when it is a single one, told by a share of it.
_IN_PARTS = re.compile(
    rf"\b(?:(?:dividid|partid|cortad)[oa]s? en|(?:split|cut|divided) (?:into|in)"
    rf"|{_PART_COUNT} (?:equal )?{_PIECES}|{_PIECES} (?:de (?:la|una|esta)|of (?:the|a|this)))\b"
)
_SHARES = re.compile(
    r"\b(?:fraccion(?:es)?|fractions?|iguales|equal|enter[oa]|whole"
    r"|(?:en|in|into) (?:mitades|medios|tercios|cuartos|quintos|sextos|octavos|partes"
    r"|halves|thirds|fourths|quarters|fifths|sixths|eighths|parts)"
    r"|(?:mitad|medio|tercio|cuarto|quinto|half|third|fourth|quarter|fifth) (?:de|of))\b"
)
_DREW_IT = re.compile(r"\b(?:dibuj[eo]|puse|muestro|mostre|drew|drawn|put up)(?: \w+){1,2} $")
_IT_WAS_DRAWN = re.compile(
    r" (?:que (?:yo )?(?:te )?(?:dibuj[eo]|puse|hice|mostre)|(?:that )?i (?:drew|made|put up))\b"
)
_EVERY_PART = re.compile(rf"\b(?:cada|each|every)(?: \w+){{0,4}} {_PIECES}\b")
_ONE_PART = re.compile(
    rf"\b(?:una de|uno de|one of|one out of)(?: \w+){{0,3}} {_PIECES}\b"
    rf"|\b(?:es|is)(?: \w+)? (?:una?|one|a) (?:sola? |single )?{_PIECES}\b"
)
# Words that say a part is shaded, marked or eaten: the fraction they tell of
# is an amount the drawing must show by its value («la pizza entera con un
# cuarto pintado», «nos comimos tres tercios»).
_MARKED = re.compile(
    r"\b(?:pint|sombre|colore(?!s\b)|marc|rellen|resalt)\w*"
    r"|\b(?:(?:me|te|se|nos) com(?:o|e|es|emos|en)|com(?:es|emos|en))\b"
    r"|\b(?:(?:me|te|se|nos) )?com(?:i|io|imos|iste|ieron|id[oa]s?)\b"
    r"|\b(?:shad(?:e|ed|es|ing)|paint(?:ed|ing|s)?|colou?r(?:ed|ing)|mark(?:ed|ing)"
    r"|fill(?:ed|ing|s)?|highlight(?:ed|ing|s)?|ate|eaten|eats?|eating|gone)\b"
)
# Words that say what is left or missing, or not shaded: the fraction they
# tell of is what the drawing leaves unshaded, and no other amount («queda un
# tercio» over two thirds, «falta un cuarto», "one fourth is not shaded"),
# but for the amount drawn itself when it is only said to be left (below).
# Not where they say how a thing ends up, shaded or drawn: «así queda», «mira
# cómo quedó», «quedan tres cuartos pintados», "is left shaded".
_LEFT = re.compile(
    r"(?<!\bcomo )(?<!\basi )(?<!\bse )\b(?:qued|sobr|falt)(?:a|an|o|aron|aba|aban)\b"
    r"(?![^,;:]*\b(?:pintad|sombread|coloread|marcad|rellenad)[oa]s?\b)"
    r"(?: (?:por )?(?:pintar|sombrear|colorear|marcar|rellenar)\b)?"
    r"|\b(?:sin|por) (?:pintar|sombrear|colorear|marcar|rellenar)\b|\ben blanco\b"
    r"|\bno (?:esta|estan) (?:pintad|sombread|coloread|marcad)[oa]s?\b"
    r"|\b(?:(?:is|are|was|were)(?: \w+)? left|left ?over|remain(?:s|ing|ed)?)\b"
    r"(?! (?:shaded|painted|colou?red|filled|marked)\b)"
    r"|\b(?:missing|unshaded|unpainted|blank)\b|\bnot (?:shaded|painted|colou?red|filled)\b"
)
# Of those words, the ones that say a part is not shaded: «sin pintar», «falta
# pintar», «en blanco», "unshaded". What is only said to be left or missing may
# be the shaded part as well, where the drawing shades what remains: «quedan
# tres cuartos» over three fourths is true of it.
_UNSHADED = re.compile(
    r"\b(?:pintar|sombrear|colorear|marcar|rellenar|blanco|pintad|sombread|coloread|marcad)"
    r"|\b(?:unshaded|unpainted|blank|not)\b"
)
# Where a clause of a reply ends: each tells of its own fractions.
_CLAUSE = re.compile(r"[,;:]|\b(?:y|and|pero|but)\b")
# A clause that points back at the one before it: «eso es un cuarto», «o sea,
# un cuarto», "that is one fourth".
_POINTS_BACK = re.compile(
    r"\W*(?:o sea|es decir|es[oa]s? (?:es|son)|esto es|(?:so )?(?:that|which|it)(?: is|'s))\b"
)


def _gap(said: Said, words: list[tuple[int, int]]) -> float:
    """How far a fraction is from the nearest of the words, in characters."""
    return min((max(said.start - end, start - said.end, 0) for start, end in words), default=inf)


def _told(sentence: str) -> list[tuple[Said, str]]:
    """The fractions a sentence names, each with how it is told. With no word
    of shading or of what is left in the sentence, "part" when it speaks of a
    part as such and "" otherwise. With one, each clause tells of its own
    fractions: "part" when it speaks of every part, or of one part with no
    such word; "left" or "marked" by the word of the clause nearest to the
    fraction, a tie going to "marked" («si nos comemos dos tercios queda un
    tercio»), and "unshaded" for "left" where the clause says the part is not
    shaded; and a clause with none tells "", unless it points back («eso es
    un cuarto») or is nothing but its fraction, and then what the clause
    before it told of shading or of a part. What is left is said of a
    fraction of its own clause only."""
    mentions = fractions_said(sentence)
    read = plain(sentence)
    if not mentions or not (_LEFT.search(read) or _MARKED.search(read)):
        part = _EVERY_PART.search(read) or _ONE_PART.search(read)
        return [(said, "part" if part else "") for said in mentions]
    found: list[tuple[Said, str]] = []
    before = ""
    for start, end in pairwise([0, *(cut.end() for cut in _CLAUSE.finditer(read)), len(read)]):
        clause = read[start:end]
        if not re.search(r"\w", clause):
            continue
        inside = [said for said in mentions if start <= said.start < end]
        left = [word.span() for word in _LEFT.finditer(read, start, end)]
        # «Sin pintar» says what is left with a word of shading.
        marked = [
            word.span()
            for word in _MARKED.finditer(read, start, end)
            if not any(a <= word.start() < b for a, b in left)
        ]
        if _EVERY_PART.search(clause) or (not (left or marked) and _ONE_PART.search(clause)):
            before = "part"
            found += [(said, before) for said in inside]
        elif left or marked:
            before = "marked" if marked and (not left or marked[-1] > left[-1]) else ""
            unshaded = any(_UNSHADED.search(read[a:b]) for a, b in left)
            how = "unshaded" if unshaded else "left"
            found += [
                (said, how if _gap(said, left) < _gap(said, marked) else "marked")
                for said in inside
            ]
        else:
            ends = [start, *(at for said in inside for at in (said.start, said.end)), end]
            around = "".join(read[a:b] for a, b in zip(ends[::2], ends[1::2], strict=True))
            alone = bool(inside) and not re.search(r"\w", around)
            if not (alone or _POINTS_BACK.match(clause)):
                before = ""
            found += [(said, before) for said in inside]
    return found


def _shown(said: Said, told: str, rows: tuple[tuple[int, int], ...]) -> bool:
    """Whether a fraction a sentence tells of is in the drawing. One said not
    to be shaded is what a row leaves unshaded, and no other amount; one only
    said to be left or missing is that or the amount drawn, which is what
    remains where the drawing shades it.
    Any other is drawn by its value; or, when it is not the one said to be
    shaded or eaten, it is the whole, or one part of a row cut in as many in
    a clause that speaks of a part as such."""
    value = Fraction(said.top, said.bottom)
    drawn = [Fraction(top, bottom) for top, bottom in rows]
    if told in ("left", "unshaded"):
        return any(each + value == 1 or (told == "left" and each == value) for each in drawn)
    if value in drawn or told == "marked":
        return value in drawn
    a_part = said.top == 1 and any(bottom == said.bottom for _, bottom in rows)
    return value == 1 or (a_part and told == "part")


def _counted_bars(sentence: str) -> list[tuple[int, int]]:
    """The bar partitions stated as facts, excluding earlier or supposed ones."""
    read = plain(sentence)
    found = []
    for match in _COUNTED_BAR.finditer(read):
        if _CONDITION.search(sentence[: match.start()].lower()) or re.search(
            _DENIED, read[: match.start()]
        ):
            continue
        shaded, total = _PART_COUNTS[match["shaded"]], _PART_COUNTS[match["total"]]
        if total and shaded <= total:
            found.append((shaded, total))
    return found


def _tells(sentence: str) -> bool:
    """Whether the sentence tells what the screen shows, or a clock's time."""
    read = plain(sentence)
    if _ELSEWHERE.search(read) is not None:
        return False
    return bool(_TELLS.search(read) or _COUNTED_BAR.search(read) or _times(sentence))


def _disagrees(sentences: tuple[str, ...], state: State) -> tuple[str, str] | None:
    """What the sentences tell that the drawing does not show: the kind to
    draw and how the note names it; None when they agree with it."""
    told = tuple(sentence for sentence in sentences if _TELLS.search(plain(sentence)))
    # What a look names is the look's to back; its values are held here too.
    described = tuple(
        sentence
        for sentence in told
        if not _asks_to_look(sentence)
        and not depiction.compares_shapes(sentence, state.language, state.showing)
    )
    held = bool(described) and not _stands_for(described, state)
    unseen = _unseen(described, state) if held else None
    if unseen is not None:
        return unseen
    showing, drawn = state.showing, state.drawn or {}
    cleared = state.cleared if showing is None else None
    if cleared is not None:
        showing, drawn = str(cleared["kind"]), cleared
    at = _drawn_time(drawn) if showing == "clock" else None
    if at is not None:
        other = next((time for each in sentences for time in _times(each) if time != at), None)
        if other is not None:
            return "clock", (
                f"a clock at {other[0] or 12}:{other[1]:02d}, while it shows "
                f"{at[0] or 12}:{at[1]:02d}"
            )
    rows = depiction.rows(drawn)
    if showing in ("bars", "fraction_bars") or cleared is not None:
        for sentence in sentences:
            for shaded, total in _counted_bars(sentence):
                if (shaded, total) not in rows:
                    return (
                        "fraction_bars",
                        f"a bar with {shaded}/{total} shaded in {total} equal parts",
                    )
    unshown = [
        f"{said.top}/{said.bottom}" + (" left unshaded" if how in ("left", "unshaded") else "")
        for each in told
        for said, how in _told(each)
        if not _shown(said, how, rows)
    ]
    if rows and unshown:
        kind = "fraction_circle" if showing in ("fraction_circle", "circles") else "fraction_bars"
        # Named as said: «dos cuartos» over a third is 2/4, not 1/2.
        return kind, f"{', '.join(dict.fromkeys(unshown))}, which the drawing does not show"
    return None


def _redraw(sentences: tuple[str, ...], state: State) -> str:
    kind, name = _disagrees(sentences, state) or ("", "something")
    call = f"show(kind={kind})" if kind else "show"
    return (
        f"Your reply told of {name}: not what their screen shows. Draw it now with {call}, "
        "with the values being discussed (a clock at the time being read); then say your "
        "reply about it."
    )


STILL_OPEN = (
    "Your reply closed the session, which only the student or the clock does. If they asked "
    "to stop or have to leave, call end_session and write nothing. Otherwise do not say "
    "goodbye or sum up the day: keep going. Go further into their topic, practise what was "
    "hard, or ask what else they are learning in class."
)


# A question of how many is about the screen by its verb: how many there are,
# are seen or are counted («¿cuántas pelotas hay?», «¿cuántas ves?», "how many
# can you count?"), to the end of its sentence. How many are needed, eaten or
# wanted is the tutor's own problem or talk («¿cuántas monedas necesitas?»).
_COUNTS = re.compile(
    r"\bcuant[oa]s(?: \w+){0,4} (?:hay|ves|ven|vemos|cuentas|cuentan|contamos"
    r"|(?:puedes|pueden|podemos) (?:ver|contar))"
    r"(?: (?:en total|aqui|ahi|ahora|ya|en (?:la|tu|el|este|esta) (?:pantalla|pizarra|dibujo)))*"
    r"\W*$"
    r"|\bhow many(?: \w+){0,4} (?:are there|(?:do|can) (?:you|we) (?:see|count))"
    r"(?: (?:in all|in total|altogether|now|here"
    r"|(?:on|in) (?:the|your|this) (?:screen|board|picture|drawing)))*\W*$"
)
# What a word problem gives before it asks, and nothing of it is on the
# screen: a condition or a quantity («si hay 3 cajas con 2 pelotas, …»). The
# condition is read with its accent, «sí» confirms («sí, ¿cuántas pelotas
# hay?»); and counting one by one gives no quantity.
_CONDITION = re.compile(r"\b(?:si|if)\b(?!\u0301)")
_QUANTITY = re.compile(
    r"\d|\b(?:" + "|".join(number_words("es", 99) + number_words("en", 99)) + r")\b"
)
_ONE_BY_ONE = re.compile(
    r"\b(?:un[oa] (?:por|a) un[oa]|de un[oa] en un[oa]|one by one|one at a time)\b"
)


def _counts_an_object(sentence: str) -> bool:
    """Whether the sentence counts an object counters can picture: it names
    one and asks how many there are, are seen or are counted, with nothing
    given before the question as a word problem gives it; or it tells what
    the screen shows. Praise and talk that name one count nothing («¡Ganaste
    tres estrellas!»)."""
    read = plain(sentence)
    if not depiction.counted(sentence):
        return False
    asked = _COUNTS.search(read)
    if (
        asked is not None
        and _CONDITION.search(sentence[: asked.start()].lower()) is None
        and _QUANTITY.search(_ONE_BY_ONE.sub(" ", read[: asked.start()])) is None
    ):
        return True
    return _TELLS.search(read) is not None


def _names_a_thing(sentence: str) -> bool:
    """Whether the sentence names an everyday thing as the example, or counts
    an object: one to imagine too (a pizza told of over a bar is no less
    another thing for being imagined), not one of the student's own or around
    them."""
    read = re.sub(_IMAGINED, " ", plain(sentence))
    return _ELSEWHERE.search(read) is None and (
        bool(depiction.named(sentence)) or _counts_an_object(sentence)
    )


def _other_thing(
    sentences: tuple[str, ...], state: State
) -> depiction.Thing | depiction.Counted | None:
    """The thing the sentences name that the drawing cannot stand for, or the
    object they count that the counters up do not picture."""
    for sentence in sentences:
        if thing := depiction.unfit(sentence, state.language, state.showing):
            return thing
        if (
            state.pictures
            and _counts_an_object(sentence)
            and (
                other := depiction.unfit_counted(
                    sentence, state.language, state.showing, state.drawn
                )
            )
        ):
            return other
    return None


def _same_thing(sentences: tuple[str, ...], state: State) -> str:
    thing = _other_thing(sentences, state)
    assert thing is not None and state.showing is not None
    if isinstance(thing, depiction.Counted):
        seen = depiction.pictured(state.showing, state.drawn, state.language)
        assert seen is not None
        return depiction.counted_note(thing, seen, draws="show" in state.tools)
    return depiction.note(thing, state.showing, draws="show" in state.tools)


def _names_an_amount_or_object(sentence: str) -> bool:
    """Whether the sentence names a fraction or an object to count."""
    return bool(fractions_said(sentence)) or bool(depiction.counted(sentence))


def _names_wanted(sentence: str, wanted: depiction.Wanted, language: str | None) -> bool:
    """Whether the sentence speaks of what the student asked to see: the
    amount by its value («un medio» for two fourths), or the object. One to
    imagine too, not one of the student's own, and not one said not to be so
    («no son dos tercios»)."""
    if _ELSEWHERE.search(re.sub(_IMAGINED, " ", plain(sentence))) is not None:
        return False
    if wanted.amount is not None:
        value = Fraction(*wanted.amount)
        before = [
            plain(sentence[: said.start])
            for said in fractions_said(sentence)
            if Fraction(said.top, said.bottom) == value
        ]
    elif wanted.counted is not None:
        read = plain(sentence)
        before = [read[:at] for at in wanted.counted.at(read, language)]
    else:
        return False
    return any(re.search(_DENIED, text) is None for text in before)


def _on_the_screen(state: State) -> bool:
    """Whether the screen shows what the student asked to see. The drawing
    their request was read over shows an amount only as a drawing of fractions
    does (``depiction.holds``); one drawn since, in this turn, is judged as the
    tool judged it (``depiction.shows``)."""
    wanted = state.wanted
    assert wanted is not None
    if wanted.amount is not None and not state.drew:
        return depiction.holds(state.showing, state.drawn, wanted.amount)
    return depiction.shows(state.showing, state.drawn, wanted, state.language)


def _not_drawn_asked(said: tuple[str, ...], state: State) -> bool:
    """Whether the sentences speak of what the student asked to see while
    the screen does not show it and this turn can still draw it."""
    return (
        state.screen
        and "show" in state.tools
        and state.wanted is not None
        and any(_names_wanted(sentence, state.wanted, state.language) for sentence in said)
        and not _on_the_screen(state)
    )


def _draw_asked(said: tuple[str, ...], state: State) -> str:
    assert state.wanted is not None
    things = depiction.named(" ".join(said), state.language)
    example = things[0] if len(things) == 1 else None
    kind = depiction.drawn_as(state.wanted, example, state.showing)
    return depiction.asked_note(state.wanted, kind)


# Bars told apart by a look: «la barra blanca», «la que tiene raya», "the shaded
# ones". A chart on the board draws every bar solid, in its colour.
_BAR = r"(?:barra|columna)s?"
_BAR_LOOKS = tuple(
    re.compile(pattern)
    for pattern in (
        rf"\b(?:{_BAR}(?: \w+){{0,3}}?|las?(?: de color)?|(?:las?|los|el) que (?:es|son|estan?))"
        r" (?P<look>(?:blanc|sombread|rayad|puntead)[oa]s?)\b",
        rf"\b(?:{_BAR}(?: \w+){{0,2}}? (?:tienen?|con)|(?:las?|los|el) (?:que tienen?|con))"
        r"(?: unas?)? (?P<look>rayas?|punt(?:it)?os)\b",
        rf"\b(?:{_BAR}(?: \w+){{0,2}}?|las?|los|el) (?:de|a) (?P<look>rayas?|punt(?:it)?os)\b",
        r"\b(?P<look>white|shaded|striped|dotted|plain)(?: \w+)? (?:bar|column|one)s?\b"
        r"(?! (?:chart|graph|model)s?\b)",
        r"\b(?:(?:bar|column)s?(?: \w+){0,3}?"
        r"|ones?(?: (?:that|which|is|are|has|have|with|without|the|an?|any))+)"
        r" (?P<look>white|shaded|striped|dotted|stripes?|dots)\b",
    )
)
# Or by one they lack: «las sin raya», «la que no está sombreada», "the ones
# that have no stripes". Here the «no» picks bars out, and denies nothing.
_BARS_WITHOUT = tuple(
    re.compile(pattern)
    for pattern in (
        rf"\b(?:{_BAR}(?: \w+){{0,2}}?|las?|los|el) sin (?:una )?"
        r"(?P<look>rayas?|punt(?:it)?os|sombrear)\b",
        rf"\b(?:{_BAR}(?: \w+)?|las?|los|el) que no (?:tienen?(?: una)?|es|son|estan?)"
        r" (?P<look>rayas?|punt(?:it)?os|(?:blanc|sombread|rayad|puntead)[oa]s?)\b",
        rf"\b(?:{_BAR}|las?) (?P<look>lisas?)\b",
        r"\b(?:bar|column|one)s? (?:that|which) (?:(?:is|are) not|(?:is|are)n['’]t|(?:has|have) no"
        r"|do(?:es)?n['’]t have)(?: an?y?)? (?P<look>white|shaded|striped|dotted|stripes?|dots)\b",
    )
)


def _bar_looks(sentence: str) -> list[str]:
    """The looks the sentence tells bars apart by: not one said not to be so,
    nor of bars that are the student's own (``_ELSEWHERE``)."""
    read = plain(sentence)
    if _ELSEWHERE.search(read) is not None:
        return []
    return [
        found["look"]
        for patterns, denied_before in ((_BAR_LOOKS, "look"), (_BARS_WITHOUT, 0))
        for pattern in patterns
        for found in pattern.finditer(read)
        if re.search(_DENIED, read[: found.start(denied_before)]) is None
    ]


def _bars_look_so(sentences: tuple[str, ...], state: State) -> bool:
    """Whether the bars up may look as told: it is no chart of bars, or the
    look is a word of the chart's own (shirts sold, «blancas» and «negras»)."""
    if not state.screen or not depiction.bars(state.drawn):
        return True
    words = plain(json.dumps(state.drawn, ensure_ascii=False))
    return all(look[:4] in words for sentence in sentences for look in _bar_looks(sentence))


# A scale, its marks or grid lines to read a chart by. A bar chart on the board
# has none, and a plot does (``depiction.bars``). Read in these ways: said to be on
# the left, looked at, used or told what each line counts, the scale's step, the
# marks of its axis, and what one of them is worth or how far the next one is.
_LINES = r"(?:(?:ray(?:it)?|line(?:it)?|marc(?:it)?)as|divisiones)"
_ONE_LINE = r"(?:ray(?:it)?a|line(?:it)?a|marc(?:it)?a|division|cuadr(?:it|adit)o)"
_NUMBER = r"(?:\d|(?:una?|" + "|".join(number_words("es", 99) + number_words("en", 99)) + r")\b)"
_ON_THE_LEFT = re.compile(
    rf"\b(?:escala|eje|numeros|{_LINES})(?: (?:que|de|a|en|al|del|esta|estan|hay|ves))+"
    r" (?:la izquierda|costado|lado izquierdo)\b(?! no\b)"
    r"|\b(?:scale|axis|numbers|marks|lines)(?: (?:that|is|are|you|see|running|going))*"
    r" (?:on|at|to|along|down|up) (?:the|its) (?:left|side)\b(?! (?:is not|isn)\b)"
)
_SCALE = (
    rf"(?:\b(?:(?:la|esta) (?:escala|cuadricula)|(?:las|estas) {_LINES}"
    r" (?:del (?:eje|fondo|grafico)|horizontales|de la (?:escala|cuadricula))|eje (?:vertical|y)"
    r"|(?:the|this) (?:scale|grid(?: ?lines?)?|tick marks|horizontal lines|vertical axis"
    r"|y[- ]axis)|the (?:marks|lines|numbers) (?:on the (?:scale|axis|grid)|behind))\b)"
)
_LOOKED_AT = re.compile(_SCALE)
_USED = re.compile(
    r"\b(?:usa|usemos|usar|lee|leer|busca|revisa|ayudate|sigue|sube|subir|ve|marca|mide|llega"
    r"|segun|use|read|follow|go|climb|trace|reach|reaches|find|check)(?: \w+){0,5}? " + _SCALE + "|"
    rf"\b(?:cuenta|contar|contemos|count)(?: \w+){{0,2}} (?:{_LINES}|lines|marks|ticks)\b"
    rf"|\b(?:hasta|a|en) que {_ONE_LINE}(?: \w+){{0,4}}? (?:llega|sube|termina|acaba)\b"
    r"|\b(?:which|what) (?:line|mark)(?: \w+){0,5}? (?:reach|touch|stop|end)\b"
    rf"|\bcada {_ONE_LINE}(?! (?:del|de la) (?!eje|escala|cuadr|grafico))"
    r"(?: \w+){0,3}? (?:cuenta|vale|representa|marca|sube|suma|va|es|son)"
    rf"(?: \w+)? {_NUMBER}"
    r"|\b(?:each|every)(?: \w+)? (?:line|gridline|mark|tick|square)"
    r"(?! (?:of|in) the (?!scale|grid|graph|chart|axis))(?: \w+){0,3}?"
    rf" (?:counts?|is|stands|means|goes|adds|shows|equals)(?: \w+){{0,2}}? {_NUMBER}"
    rf"|\b(?:(?:la|esta) cuadricula|(?:las|estas) {_LINES})(?: \w+){{0,3}}?"
    r" (?:van?|cuentan?|suben?|valen?|empieza)\b"
    r"|\bthe (?:grid|lines|marks)(?: \w+){0,3}? (?:go(?:es)?|counts?|starts?)\b"
    rf"|¿(?:\w+ )?cuanto (?:vale|cuenta|representa) cada {_ONE_LINE}\b"
    r"|^\W*(?:(?:and|so|then),? )?how much (?:is|does) each (?:line|mark|tick)\b"
)
_ITS_STEP = re.compile(
    r"\b(?:pasos?|saltos?) (?:de|en) (?:la|esta) escala\b"
    r"|\b(?:la|esta) escala(?: \w+){0,3}? (?:va|cuenta|sube|salta|avanza|empieza)\b"
    r"|\b(?:va|cuenta|sube|salta|avanza|empieza) (?:la|esta) escala\b"
    r"|\b(?:steps?|jumps?) (?:of|on|in) (?:the|this) scale\b"
    r"|\b(?:the|this) scale(?: \w+){0,3}? (?:go(?:es)?|counts?|starts?|jumps?)\b"
)
# The marks or numbers of an axis: not the line of one («desde la raya del eje»),
# which the chart has, nor what stands along the bottom.
_OF_THE_AXIS = (
    r"(?:de los ejes|(?:del|en el|sobre el) eje|(?:de|en) la (?:escala|cuadricula))"
    r"(?! (?:horizontal|x|de abajo)\b)"
)
_ITS_MARKS = re.compile(
    rf"\b(?:(?:una|cada|esa|esta|otra|que|alguna|primera|siguiente) {_ONE_LINE}|{_LINES}"
    rf"|marc(?:it)?a|rayita|division|numeros)(?: \w+)? {_OF_THE_AXIS}"
    r"|\beje(?: (?:vertical|y|de la izquierda))? (?:(?:va|sube|avanza|salta|cuenta|empieza|llega)n?"
    rf"(?: \w+)? (?:de|en|desde|hasta|a) {_NUMBER})"
    r"|\b(?:marks?|ticks?|tick marks?|lines|notch(?:es)?|numbers) (?:\w+ )?(?:on|of|along)"
    r" (?:the|this|its) (?:vertical |y[- ])?(?:axis|scale|grid)\b"
    r"|\baxis (?:\w+ )?(?:counts?|goes up|go up|jumps?|starts?) (?:by|in|from|at)\b"
)
# One line of a scale, or a square of its grid. «La división» may be a sum to
# work out, «la marca» a brand and «la línea» any: none of these is one.
_A_LINE = (
    r"(?:(?:(?:cada|una|esa|esta|cualquier) (?:ray|line|marc)(?:it)?a|la rayita|cada division"
    r"|(?:cada|un|ese|este) cuadr(?:it|adit)o|cada cuadr(?:ad)?o"
    rf"|cada una de (?:las|esas|estas) {_LINES})"
    r"\b(?! (?:del|de la) (?!eje|escala|cuadr|grafico)))"
)
_LINE_EN = (
    r"(?:(?:(?:each|every|one|an?|any|a single)(?: (?:little|small|horizontal))?"
    r" (?:grid ?line|line|tick(?: ?mark)?|mark|notch)"
    r"|(?:each|every|one)(?: (?:little|small))? square)"
    r"\b(?! (?:plot|graph|chart|segment)s?\b)"
    r"(?! (?:of|in) the (?!scale|grid|graph|chart|axis)))"
)
_IS_WORTH = (
    r"(?:val(?:e|en|dra|or tiene)|cuentan?|representan?|significan?|indican?|equivalen?|sum(?:a|an)"
    r"|sub(?:e|en)|son|es|hay en|marcan?)"
)
_NEXT_ONE = r"(?:(?:la|el|una?) )?(?:otr[oa]|siguiente|proxim[oa])"
# What it is worth asked, or to be found out: never «la escala dice cuánto vale…».
_FINDS_OUT = (
    r"(?:¿(?:\w+,? ){0,5}|\b(?:dime|dinos|averigu\w+|descubr\w+|fija(?:te|nse|ndote)(?: en)?|mir\w+"
    r"|revis\w+|piens\w+(?: en)?|pens\w+(?: en)?|sab\w+|recuerd\w+|calcul\w+|encuentr\w+"
    r"|veamos|ver|vemos),? (?:bien |primero )?)"
)
_WORTH_OF_ONE = re.compile(
    rf"{_FINDS_OUT}(?:cuant[oa]s?|que)(?: \w+){{0,2}}? {_IS_WORTH}(?: \w+)? {_A_LINE}"
    rf"|\bvalor (?:de|(?:\w+ ){{1,3}}a) {_A_LINE}"
    rf"|\b(?:(?:una|esa|esta) (?:ray|line|marc)(?:it)?a|la rayita)(?: \w+){{0,2}}?"
    rf" (?:vale|cuenta|representa|equivale)(?: \w+)? {_NUMBER}"
    rf"|\bentre (?:cada |una? |la )?{_ONE_LINE} (?:y|a) (?:{_NEXT_ONE}|(?:una? |la )?{_ONE_LINE})\b"
    rf"|\bde (?:una? )?{_ONE_LINE} a (?:{_NEXT_ONE}|(?:una? )?{_ONE_LINE})\b"
    rf"|\b(?:cuant[oa]s?|hay|espacio)(?: \w+){{0,3}} entre (?:dos|las) {_LINES}\b"
    r"|(?<!tells you )(?<!tells us )(?<!says )(?<!shows )(?<!is )\b(?:what(?:['’]s)?|how much"
    rf"|how many)(?: \w+){{0,3}}? {_LINE_EN}(?: \w+){{0,4}}?"
    r" (?:stands?|worth|means?|represents?|counts?|shows?|equals?|adds?)\b"
    rf"|\bhow (?:much|many \w+) is {_LINE_EN}|\bvalue of {_LINE_EN}"
    rf"|\b{_LINE_EN}(?: \w+){{0,4}}? (?:stands? for|counts?|equals?|is worth|represents?)"
    rf"(?: \w+){{0,2}}? {_NUMBER}"
    r"|\bbetween (?:one|each|two|every) (?:grid ?lines?|lines?|tick(?: ?mark)?s?|marks?)\b"
    r"|\bwhat (?:do|does|are) the (?:grid ?lines?|lines|ticks?|tick marks|marks)(?: \w+){0,4}?"
    r" (?:go|stand|count|represent|mean|increase|jump|worth)\b"
)
# «¿Cuál es la escala?»: the one of this chart, not what a scale is.
_WHICH_SCALE = re.compile(
    r"\bcual es (?:la|su) escala\b|\bque escala (?:usa|tiene|lleva|hay)\b"
    r"|\bescala (?:del|de este|de nuestro) grafico\b"
    r"|\bwhat(?:['’]s| is) (?:the|its) scale\b|\bwhat scale\b"
    r"|\bscale (?:of|on|in) (?:the|this|our) (?:bar )?(?:chart|graph)\b"
)
# «¿De cuánto en cuánto va?»: the scale's, unless a row of numbers is spoken of.
_BY_HOW_MUCH = re.compile(
    r"\bde cuant[oa]s? en cuant[oa]s?\b|\bcada cuant[oa]s?(?: \w+){0,3}? "
    rf"(?:{_LINES}|ejes?|numeros)\b"
    r"|\bwhat (?:do|does) (?:it|they|the \w+) (?:go up|count(?: up)?|increase|skip|jump) by\b"
    r"|\bhow much (?:do|does) (?:it|they|the \w+) go up (?:by|each)\b"
)
_OF_A_CHART = re.compile(
    r"\b(?:ejes?|escala|grafic[oa]|cuadricula|axis|scale|grid|chart|graph|"
    rf"{_LINES}|lines|marks|ticks)\b"
)
_A_ROW_OF_NUMBERS = re.compile(
    r"\b(?:series? (?:de|numeric)|secuencias?|sucesion(?:es)?|patron(?:es)?|sequences?|patterns?"
    r"|skip[- ]count\w*|cont(?:ar|emos|amos|ando)|cuent(?:a|as|o))\b"
    r"|\d+(?:, ?| y | and )\d+(?:, ?| y | and )\d+"
)
# Said not to be there, in the same clause; or only supposed. «Si la escala
# salta de 2 en 2» still gives the chart one, and «cuando…» tells of any chart.
_NO_SCALE = re.compile(
    r"\b(?:no|ni|not|never|nunca|sin|without|instead of|en vez de|en lugar de|\w+n['’]t)\b"
    r"[^,;:.]*$"
)
_SUPPOSED = re.compile(r"\b(?:si|if|cuando|when)\b(?!\u0301)")
_WHENEVER = re.compile(r"\b(?:cuando|when)\b")
# Any chart, for the student to learn what a scale is; or what else has one.
_NOT_THE_CHART = re.compile(
    r"\b(?:en|de|leer|hacer|muchos|algun[oa]s) (?:(?:un|una|los|las|otr[oa]s?|cualquier"
    r"|much[oa]s|algun[oa]s) )?grafic[oa]s?\b"
    r"|\b(?:in|on|of|read|reading|some|many|most) (?:(?:a|any|some|many|most|other|another) )?"
    r"(?:bar )?(?:chart|graph)s?\b"
    r"|\b(?:suelen?|siempre|a veces|pueden? (?:tener|llevar)|usually|often|always|sometimes"
    r"|can have)\b"
    r"|\b(?:(?:la|una) recta|regla|reloj|termometro|mapa|balanza|number line|ruler|clock"
    r"|thermometer|map)\b"
    r"|\b(?:conteo|palitos?|palotes?|tall(?:y|ies)|un voto|(?:a|one) vote)\b"
)
# A graph of the student's own, to draw or in their notebook.
_THEIR_GRAPH = re.compile(
    r"\b(?:cuadernos?|hojas?|papel|notebook|paper|homework|tu (?:tarea|libro|foto)"
    r"|your (?:book|photo))\b"
    r"|\b(?:tu|your)(?: \w+)? (?:grafic[oa]|dibujo|escala|cuadricula|ejes?|graph|chart|drawing"
    r"|scale|grid|axis)\b"
    r"|\b(?:dibuj(?:a|as|es|alo|ala|emos|aste)|(?<!voy a )dibujar|traz(?:a|as|ar|alo)|haz|hagas"
    r"|hiciste|constru(?:ye|yas|ir)|pon(?:le|er|gas)? (?:una?|la|los|las|numeros))\b"
    r"|(?<!let me )(?<!i'll )(?<!i’ll )\b(?:draw|sketch)\b|\byou (?:drew|made)\b"
    rf"|\bmake (?:a|your)\b|{_IMAGINED}"
)


def _reads_a_scale(sentence: str, but: re.Pattern[str] | None = None) -> bool:
    """Whether the sentence sends the student to a scale, its marks or grid
    lines on the screen, or says or asks what each counts there: not one said
    not to be there, nor what a scale is on any chart. ``but`` leaves out one
    of the ways it is read."""
    read = plain(sentence)
    if _NOT_THE_CHART.search(read) is not None:
        return False
    looks = _LOOKS.search(read) is not None
    return any(
        _NO_SCALE.search(read[: found.end()]) is None
        and (unless is None or unless.search(sentence[: found.start()].lower()) is None)
        for pattern, unless in (
            (_ON_THE_LEFT, None),
            *(((_LOOKED_AT, None),) if looks else ()),
            (_USED, _SUPPOSED),
            (_ITS_STEP, _WHENEVER),
            (_ITS_MARKS, None),
            (_WORTH_OF_ONE, _SUPPOSED),
            (_WHICH_SCALE, None),
            (_BY_HOW_MUCH, None),
        )
        if pattern is not but
        for found in pattern.finditer(read)
    )


# The chart's own words name lines or marks («Línea 1», for buses).
_OWN_LINES = re.compile(r"\b(?:raya|linea|marca|escala|cuadr|line|mark|scale|grid|square)")


def _has_a_scale(drawn: Mapping[str, object] | None) -> bool:
    """Whether what is up may have the scale told of: anything but a bar chart."""
    if drawn is None or drawn.get("kind") != "bar_chart":
        return True
    return _OWN_LINES.search(plain(json.dumps(drawn, ensure_ascii=False))) is not None


def _scale_is_there(sentences: tuple[str, ...], state: State) -> bool:
    """Whether the scale told of is on the screen, or is no chart's: «2, 4, 6,
    8. ¿De cuánto en cuánto va?» asks of the numbers just said."""
    if not state.screen or _has_a_scale(state.drawn):
        return True
    said = plain(" ".join(sentences))
    return (
        _OF_A_CHART.search(said) is None
        and _A_ROW_OF_NUMBERS.search(plain(f"{state.told} {said}")) is not None
        and not any(_reads_a_scale(sentence, but=_BY_HOW_MUCH) for sentence in sentences)
    )


def _bars_have_it(sentences: tuple[str, ...], state: State) -> bool:
    """Whether each number a sentence gives to a bar is one the bar up has, or
    is of other bars, supposed or told just before."""
    if state.photo or not bars.of(state.drawn):
        return True
    wrong = [
        reading
        for sentence in sentences
        for reading in bars.readings(sentence, state.drawn, state.language, told=state.told)
        if not reading.right
    ]
    if not wrong:
        return True
    told = f"{state.told} {' '.join(sentences)}"
    if (
        state.as_drawn
        and not bars.supposes(state.before, state.language)
        and not bars.goes_on(told, state.drawn, state.language)
    ):
        return False
    # «El 9 es del martes» is of the chart, though the talk went on to others.
    over = (*state.over, (False, state.told))
    return bars.supposes(told, state.language) or not any(
        bars.of_the_chart(one, over, state.drawn, state.language) for one in wrong
    )


def _nothing_granted(sentences: tuple[str, ...], state: State) -> bool:
    """Whether no sentence tells the student that the bar they misread is as
    they said (``granted``): in words («tienes razón»), or read back as theirs."""
    theirs = state.misread
    if theirs is None or state.photo or state.drew:
        return True
    given = {one.said for one in theirs.readings}
    # What they misread is of the chart, though the talk had left it before.
    of_it = replace(state, as_drawn=True)
    return not any(
        granted.grants(
            sentence, f"{state.told}{sentence}{state.after}", theirs, state.drawn, state.language
        )
        or (
            not _bars_have_it((sentence,), of_it)
            and any(
                one.said in given and not one.right
                for one in bars.readings(sentence, state.drawn, state.language, told=state.told)
            )
        )
        for sentence in sentences
    )


def _not_adding_up(sentences: tuple[str, ...], state: State) -> list[sharing.Shared]:
    """The divisions a sentence tells whose numbers do not fit (``sharing``).
    None over a picture of the student's work: it may be theirs, read back."""
    if state.photo:
        return []
    told = (
        sharing.told(
            sentence, state.language, before=state.told, after=state.after, talk=state.before
        )
        for sentence in sentences
    )
    return [one for one in told if one is not None and not one.right]


def _approved(sentences: tuple[str, ...], state: State) -> list[claims.Slip]:
    """The wrong results of the student's that a sentence tells are right.
    None over a picture of their work: it may be of what is written there."""
    if state.photo or not state.slips:
        return []
    language = state.language or "es"
    told = (
        claims.approves(sentence, f"{state.told}{sentence}{state.after}", state.slips, language)
        for sentence in sentences
    )
    return [one for one in told if one is not None]


def _not_right(slip: claims.Slip) -> str:
    """What the model reads when it approves a wrong result, never what the
    right one is; and of one that may have been heard wrong, not that it is."""
    said = f"Your reply says that a result of the student's is right: {slip.said}. "
    if not slip.sure:
        return (
            f"{said}As it was heard, {slip.expression} is not {slip.said}, and it may have been "
            "heard wrong. Do not say that it is right, nor that it is wrong: ask them to tell you "
            "that step again."
        )
    return (
        f"{said}Worked out in code, {slip.expression} is not {slip.said}. Do not say that it is "
        "right: have them go over that step first, without telling them its result. What they did "
        "with it next may be well done, and only that is right."
    )


CLAIMS = (
    # First so a look can be reworded when this turn has already drawn.
    Claim(
        name="thing",
        says=_names_a_thing,
        backed=lambda said, state: not state.screen or _other_thing(said, state) is None,
        note=_same_thing,
        tool="show",
        reworded=True,
    ),
    # What the student asked to see, spoken of: it is drawn first (AUL-52).
    Claim(
        name="asked",
        says=_names_an_amount_or_object,
        backed=lambda said, state: not _not_drawn_asked(said, state),
        note=_draw_asked,
        tool="show",
        each=True,
        once=True,
    ),
    # A look at the screen: what it asks for is drawn there.
    Claim(
        name="look",
        says=_asks_to_look,
        backed=lambda said, state: (
            not state.screen or _stands_for(said, state) or _unseen(said, state) is None
        ),
        note=_draw_first,
        tool="show",
    ),
    # What a sentence tells of the drawing: what it names is drawn, with its
    # values (a clock's time, the fractions).
    Claim(
        name="drawing",
        says=_tells,
        backed=lambda said, state: not state.screen or _disagrees(said, state) is None,
        note=_redraw,
        tool="show",
    ),
    # Bars told apart by a look: the chart's bars have it.
    Claim(
        name="bars",
        says=lambda sentence: bool(_bar_looks(sentence)),
        backed=_bars_look_so,
        note=lambda said, state: (
            "Your reply names bars by a look they do not have on the screen. "
            f"{depiction.bars(state.drawn)}"
        ),
        each=True,
    ),
    # A chart read by its scale or grid lines: it has them.
    Claim(
        name="scale",
        says=_reads_a_scale,
        backed=_scale_is_there,
        note=lambda said, state: (
            "Your reply sends the student to a scale or grid lines, which the chart on their "
            f"screen does not have. {depiction.bars(state.drawn)} If you mean a graph of their "
            "own, say so."
        ),
        each=True,
        leaves=lambda sentence: _THEIR_GRAPH.search(plain(sentence)) is not None,
    ),
    # What the student misread of a bar: it is not told to be so (``granted``).
    Claim(
        name="granted",
        says=lambda sentence: re.search(r"\w", sentence) is not None,
        backed=_nothing_granted,
        note=lambda said, state: granted.note(state.misread) if state.misread else "",
        each=True,
    ),
    # A number given to a bar: the bar has it (``bars``).
    Claim(
        name="bar_values",
        says=lambda sentence: re.search(r"\w", sentence) is not None,
        backed=_bars_have_it,
        note=lambda said, state: (
            "Your reply gives a bar a number it does not have. The bars on the screen: "
            f"{bars.told(bars.of(state.drawn))}. If the student read another number, do not "
            "confirm it: have them look at that bar again."
        ),
        each=True,
        leaves=lambda sentence: _THEIR_GRAPH.search(plain(sentence)) is not None,
    ),
    # A division told with what was shared out and what is left: it adds up.
    Claim(
        name="division",
        says=lambda sentence: re.search(r"\w", sentence) is not None,
        backed=lambda said, state: not _not_adding_up(said, state),
        note=lambda said, state: sharing.note(_not_adding_up(said, state)[0]),
        each=True,
    ),
    # A result of the student's told to be right: code did not find it wrong.
    Claim(
        name="their_result",
        says=lambda sentence: re.search(r"\w", sentence) is not None,
        backed=lambda said, state: not _approved(said, state),
        note=lambda said, state: _not_right(_approved(said, state)[0]),
        each=True,
    ),
    # A goodbye, the day summed up or the session said to be over (``closing``):
    # the session is closing.
    Claim(
        name="close",
        says=closes,
        backed=lambda said, state: state.closing,
        note=lambda said, state: STILL_OPEN,
        apart=True,
    ),
)


def unbacked(reply: str, state: State) -> list[tuple[Claim, tuple[str, ...]]]:
    """The claims of the reply that the state does not back, each with the
    sentences that make it, in the table's order."""
    sentences = SENTENCE.findall(reply)
    found = []
    for claim in CLAIMS:
        off = next((at for at, sentence in enumerate(sentences) if claim.leaves(sentence)), None)
        said = tuple(sentence for sentence in sentences[:off] if claim.says(sentence))
        if claim.each:
            said = tuple(
                sentence
                for at, sentence in enumerate(sentences[:off])
                if claim.says(sentence)
                and not claim.backed(
                    (sentence,),
                    replace(
                        state,
                        before=" ".join((state.before, *sentences[:at])),
                        told="".join(sentences[:at]),
                        after="".join(sentences[at + 1 :]),
                    ),
                )
            )
            if said:
                found.append((claim, said))
        elif said and not claim.backed(said, state):
            found.append((claim, said))
    return found


def only_grants(reply: str, state: State) -> bool:
    """Whether a reply is nothing but sentences that grant the student the bar
    they misread (``granted``)."""
    said = {sentence for sentence in SENTENCE.findall(reply) if re.search(r"\w", sentence)}
    held = (given for claim, given in unbacked(reply, state) if claim.name == "granted")
    return bool(said) and said.issubset(next(held, ()))


def resolve(reply: str, state: State, *, asked_again: bool) -> str | Again:
    """What is said of the reply: itself when the state backs all it says, or
    without the sentences of its unbacked claims ("" when it was nothing else);
    or ``Again``, to ask it again, once a turn, for the model to back them. The praise
    in front of a correction is not said, whatever else it says (``praise``)."""
    if not state.photo:
        reply = claims.without_praise(
            reply,
            state.slips,
            state.words,
            state.language or "es",
            misread=state.misread is not None,
        )
    found = [
        (claim, said) for claim, said in unbacked(reply, state) if not (claim.once and asked_again)
    ]
    if not found:
        return reply
    left_out = {sentence for _, said in found for sentence in said}
    rest = "".join(s for s in SENTENCE.findall(reply) if s not in left_out).strip()
    stands = all(claim.apart for claim, _ in found) and any(map(asks, SENTENCE.findall(rest)))
    claim, said = found[0]
    tool = claim.tool if claim.tool in state.tools else None
    if stands or asked_again or (claim.tool is not None and tool is None and not claim.reworded):
        return rest
    return Again(claim.name, claim.note(said, state), tool)
