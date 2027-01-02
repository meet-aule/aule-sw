"""One acknowledged whiteboard step per learner turn. Room memory only."""

from __future__ import annotations

import json
import re
import textwrap
from collections.abc import Awaitable, Callable, Iterable, Iterator, Mapping
from dataclasses import dataclass
from fractions import Fraction
from functools import cache
from typing import Any

from jsonschema import Draft202012Validator, validators
from jsonschema.protocols import Validator
from referencing import Registry, Resource

from . import answers, asking, powers, sequences
from .closing import plain
from .events import contracts_dir

RPC = "aule.board.v1"
Exchange = Callable[[dict[str, Any]], Awaitable[str]]
RULE = (
    "Build the current explanation one visible step at a time with show(kind=board_step, "
    "change=...). When a learner wants to move a rectangle's width under a fixed perimeter, "
    "choose board_step with change.action=compare_rectangles. Draw, label, mark or erase "
    "an item for a diagram. Ask one question and wait. Leave the drawing visible for feedback. "
    "A confirmed tap identifies exactly what 'this' means. Name that part and explain it before "
    "asking a teaching question. Follow the exercise's hint rules. Never draw its answer."
)
TOOL_HELP = (
    ' Interactive example: {"kind":"board_step","change":{"action":"start_bars"}} '
    "with the lesson's own numerator and denominator draws a fraction's first row; add_bar "
    "takes the same fields. When no kind shows what is asked, draw nothing and explain. "
    "start_rectangle takes width and height in cm. For adjustable equal-perimeter designs use "
    '{"kind":"board_step","change":{"action":"compare_rectangles","width":7,"height":3,'
    '"unit":"cm"}} with the actual starting sides and unit. Read an unlabeled A × B as '
    "width A and height B, preserving the exercise's written order. "
    "mark takes part: top, right, bottom, left, "
    "or r2c3 for row 2 cell 3 counting from the left. On a screen that supports diagrams, "
    'draw related items in one step with {"action":"draw","items":[{"part":"d1","shape":"arrow",'
    '"points":[[10,50],[70,50]]}]}. Coordinates are percentages from top left. Use two points '
    "for a line, arrow, box or ellipse, 2–12 for a stroke or plotted curve, one point and label "
    "for text or an equation. Reuse its ID (d1–d8) to edit; mark or erase takes its part."
)


# A shape a child asks to see drawn, in so many words: «dibújame un triángulo».
SHAPES = (
    r"(?:triangulo|rectangulo|cuadrado|circulo|poligono|pentagono|hexagono|rombo|trapecio|angulo|"
    r"recta numerica|grafico|grafica|figura|triangle|rectangle|square|circle|polygon|angle|"
    r"number line|graph|shape)"
)


def requests_display(words: str) -> bool:
    text = plain(words)
    programming = re.search(
        r"\b(?:codigo|code|python|javascript|typescript|programacion|sangria|indentation)\b"
        r"|\b(?:print|console\.log)\s*\(",
        text,
    )
    for clause in re.split(r"[.!?]", text):
        # A drawing asked for directly needs no word for the board (2026-12-02:
        # «dibújame un triángulo» was promised and not drawn). «No me dibujes…»
        # is no request: the imperative's forms below never match it.
        if re.search(
            rf"\b(?:dibuja(?:s|me|nos|lo|la|r)?|draw(?: me| us)?)\b[^,;]*\b{SHAPES}\b", clause
        ) and not re.search(r"\b(?:don't|do not|never)\s+draw\b", clause):
            return True
        if not re.search(r"\b(?:pizarra|whiteboard|board)\b", clause):
            continue
        if not programming and not re.search(
            r"\b(?:opciones|alternativas|options|choices|rectangulo|rectangle|triangulo|triangle|"
            r"ecuacion|equation|sucesion|sequence|terminos|terms|pistas|clues)\b"
            r"|\b(?:datos (?:del|de este) problema|problem data|given values|givens)\b",
            clause,
        ):
            continue
        if re.search(
            r"\b(?:sin|without|don't|do not|no (?:uses|muestres))\b[^,;]*"
            r"\b(?:pizarra|whiteboard|board)\b",
            clause,
        ):
            continue
        if re.search(
            r"(?:^|,)\s*¿?\s*(?:por favor[,]? |please )?(?:puedes |podrias |can you |could you )?"
            r"(?:pon(?:er)?|mostrar|muestra(?:me)?|escrib(?:e|ir)|actualiz(?:a|ar)|"
            r"dibuja(?:r)?|organiz(?:a|ar)|organi[sz]e|draw|show|put|write|update|display)\b",
            clause,
        ):
            return True
    return False


# What a student says to see something drawn (``asked``), read without accents.
# A clause opens it, after «y», "and" or a word such as «ahora» or "please":
# «muéstrame», «ahora cambia las manzanas por pelotas», "now make them
# balloons". Only the forms of a request: «pinté», «dibujé» and "I drew" are
# none of them. Each form ends where what it asks for begins.
_OPENS = (
    r"(?:^|[¿¡,;:]|\b(?:y|pero|and|but|then)\b)\s*"
    r"(?:(?:ahora|ya|bueno|ok|okay|oye|porfa|por favor|entonces|tambien|now|please|so|also"
    r"|just)[\s,]+)*"
)
_PRONOUN = r"(?:(?:me|te|se|nos)(?:lo|la|los|las)?|lo|la|los|las|le|les)"
_CLITICS = _PRONOUN + "?"
# The verbs that show or draw, as said to the tutor: the only ones that still
# ask after «no» («¿no me muestras…?», «¿no puedes dibujar…?», "can't you show…?").
_YOU_SHOW = r"(?:muestras|ensenas|dibujas|pintas|pones|marcas)"
_TO_SHOW = r"(?:mostrar|ensenar|dibujar|pintar|poner|marcar)"
_SHOWS_EN = r"(?:show|draw|shade|colou?r|paint)"
_VERBS_EN = rf"(?:{_SHOWS_EN}|change|make|turn|teach|explain|put)"
_BOARD = r"(?:pizarra|pizarron|pantalla|board|whiteboard|screen)"
_ASKS = re.compile(
    "|".join(
        (
            # With its pronoun, or with the board to show it on: alone, «muestra
            # dos tercios» also says what a drawing shows, an answer.
            _OPENS + r"(?:muestra|ensena)" + _PRONOUN + r"\b",
            _OPENS + rf"(?:muestra|ensena)\b(?=[^,;:]*\b{_BOARD}\b)",
            _OPENS + r"(?:explica|dibuja|pinta|pon|marca|cambia|convierte|haz)" + _CLITICS + r"\b",
            _OPENS + _VERBS_EN + r"\b",
            # «¿me lo muestras?», «¿puedes dibujar…?», «quiero ver», "can you show".
            # «¿Puedo poner dos tercios?» offers an answer: of the student's own
            # doing, only seeing asks. To see that something is so is not to be
            # shown it: «¿puedes ver que son dos tercios?».
            rf"\bme (?:(?:lo|la|los|las) )?(?:{_YOU_SHOW}|explicas|haces|cambias)\b",
            rf"\b(?:puedes|podrias|podemos) (?:(?:me|nos|lo|la|los|las) )?(?:{_TO_SHOW}"
            r"|explicar|hacer|cambiar|contar|ver(?! que\b))" + _CLITICS + r"\b",
            r"\b(?:puedo|quiero|quisiera|me gustaria) ver\b(?! que\b)",
            rf"\b(?:can|could|would|will) you (?:please )?{_VERBS_EN}\b",
            r"\b(?:can (?:i|we)|i(?: would|'d)? (?:want|like) to) see\b(?! that\b)",
            # What if, how it looks, what is not understood.
            r"\bque (?:pasa|pasaria|pasara) si\b|\bwhat if\b",
            r"\bcomo se (?:ve|ven|veria|verian)\b|\bcomo (?:seria|serian)\b",
            r"\bno entiendo (?:que|como)\b|\bi (?:don'?t|do not) (?:understand|get) (?:what|how)\b",
        )
    )
)
# Forms an answer can take too, so only in a question: «¿y si…?», «¿qué es…?»,
# «¿y con…?», a question that opens with «y» or "and" («¿Y dos cuartos?»),
# "what does … look like?" (not "does it look like one half?", a guess),
# «¿es lo mismo…?» or "is … the same", which ask about their whole clause, and
# the tutor asked to show or draw by a negative ("can't you show me…?", "why
# don't you draw…?"; "you can't draw two thirds" states).
_ASKS_IN_A_QUESTION = re.compile(
    "|".join(
        (
            r"\by (?:si|con)\b",
            rf"\b(?:can'?t|couldn'?t|won'?t|wouldn'?t|don'?t) you (?:please )?{_SHOWS_EN}\b",
            r"(?:^|¿)\s*(?:y )?que (?:es|son)\b|(?:^|¿)\s*(?:and )?what(?: is|'s| are)\b",
            r"(?:^|(?<=[,;:]))[^,;:]*\b(?:es|son) (?:lo mismo|igual(?:es)?)\b",
            r"(?:^|(?<=[,;:]))[^,;:]*\b(?:is|are)\b[^,;:]*\b(?:the same|equal)\b",
            r"\b(?:what|how) (?:does|do|would|will)\b(?=[^,;:]*\blooks? like\b)",
            r"(?:^|¿)\s*(?:y|and)\b",
        )
    )
)
# An answer, whatever its form: what the student thinks, guesses or says it
# is, or one put as a question («¿son tres cuartos?», «¿y si fuera…?», "is it…?").
_ANSWERS = re.compile(
    r"\b(?:creo que|digo que|tal vez|quizas?|a lo mejor|i think|i(?:'d| would)? say|maybe"
    r"|perhaps)\b"
    r"|(?:^|¿)\s*(?:(?:y|and) )?(?:si (?:es|son|fuera|fueran|fuese|fuesen)\b|son\b"
    r"|es\b(?! (?:lo mismo|igual))|is (?:it|that)\b|are (?:they|those)\b)"
    r"|\bwhat if (?:it'?s|it is|it were|it was|they are|they'?re|they were)\b"
)
# A question put only by a closing tag is none of its own: an answer offered
# («…, ¿verdad?») or a statement checked («no quiero ver dos tercios, ¿ok?»).
_CHECKED = re.compile(
    r"(?:,\s*(?:¿\s*)?(?:verdad|no|cierto|ok|okay|ya|si|right|correct|isn'?t it)"
    r"|(?<![\s,])[\s,]+(?:¿\s*)?o (?:si|no))\s*\?$"
)
# Before a form, what makes it no request: «no quiero ver dos tercios». A wish
# of the student's own never asks in the negative, question or not. Only the
# tutor asked to show or draw is asked so, in a question of its own: «¿no me
# muestras dos tercios?», «¿por qué no puedes dibujar dos tercios?».
_REFUSED = re.compile(r"\b(?:no|nunca|tampoco)\s+$")
_ASKED_TO_SHOW = re.compile(
    rf"me (?:(?:lo|la|los|las) )?{_YOU_SHOW}\b"
    rf"|(?:puedes|podrias) (?:(?:me|nos|lo|la|los|las) )?{_TO_SHOW}"
)
_CLAUSE_ENDS = re.compile(r"[,;:]")
# A courtesy or a hesitation set between commas ends no clause: «muéstrame,
# por favor, dos tercios», «¿y si nos comemos, no sé, dos tercios?».
_ASIDE = re.compile(
    r",\s*(?:por favor|porfa|porfis|no se|o sea|digamos|a ver|este|please|i don'?t know"
    r"|let'?s say|i mean|um+|uh+|eh+|mm+)\s*,\s*"
)
# A form that points back at what was said before it, and so governs that too:
# a verb of showing with its object pronoun («dos cuartos, ¿me los muestras?»),
# or how it looks with nothing after it («¿dos cuartos cómo se ven?»). «Tres
# cuartos, ¿me explicas?» points at nothing: an answer, then a question.
_POINTS_BACK = re.compile(
    r"\b(?:lo|la|los|las) (?:muestras|ensenas|dibujas|pintas|pones)\b"
    r"|\b(?:muestra|ensena|dibuja|pinta|pon)(?:me|nos)?(?:lo|la|los|las)\b"
    r"|\b(?:show|draw)(?: me| us)? (?:it|them)\b"
    r"|\bcomo se ve(?:n|ria|rian)?\W*$|\b(?:it|they) looks? like\W*$"
)
# A bare noun phrase: the noun, after a determiner or a number at most («dos
# tercios», «la mitad», «pelotas», "three balloons"). «Mis estrellas» is none:
# they are the student's own, a reward they are owed.
_NOUN = (
    r"(?:(?:(?:el|la|los|las|un|una|unos|unas|the|a|an|some|\d+|"
    + "|".join(answers.number_words("es", 99) + answers.number_words("en", 99))
    + r") )?\w+|\d+ ?/ ?\d+)"
)
# One thing in place of another: «dos tercios en vez de un tercio», "balls
# instead". With no form of a request it asks only for a bare amount or noun
# said before it, a word such as «mejor» apart; when it opens its clause («en
# vez de un tercio, dos tercios»), for one that is all of the clause after.
# Never for what follows it. After anything else it is part of an answer or
# of talk: «quise decir un medio en vez de un tercio», «prefiero jugar con
# pelotas en vez de contar manzanas».
_IN_PLACE_OF = r"(?:en (?:vez|lugar) de|instead(?: of)?)"
_INSTEAD = re.compile(rf"\b{_IN_PLACE_OF}\b")
_BARE = re.compile(rf"(?:(?:mejor|ahora|y|pero|entonces|better|now|and|but|then)[\s,]+)*{_NOUN}")
# The forms that ask only of counters: what they would be («¿y si fueran
# pelotas?», "what if they were balloons?") and "what about balloons?". With
# an amount the same words guess, or answer a question about the drawing («¿y
# si fuera un medio?», "what about one half?"): ``asked`` reads none of them.
_ASKS_OF_COUNTERS = (
    r"\by si (?:(?:ahora|ya|mejor|entonces) )?(?:son|fueran|fuesen|sean)\b"
    r"|\bwhat if (?:they|these|those) (?:were|are|become|became)\b|\bwhat if they'?re\b"
    r"|\b(?:what|how) about\b"
)
# In a clause that asks, what makes an object the one the counters should
# picture: a verb that changes or makes them («cambia las manzanas por
# pelotas», "make them balloons"), one that shows or sees it, draws, puts or
# counts it («muéstrame pelotas», «pon globos», «¿y si contamos pelotas?»),
# «¿y con pelotas?», or one of the forms above. After any other verb the
# object is talked of: «¿y si jugamos a las cartas?», «¿puedes explicarme las
# monedas?».
_OF_COUNTERS = re.compile(
    r"(?P<changes>\b(?:cambi(?:a|as|ar|amos|emos)|conviert(?:e|es)|convertir|haz"
    r"|hac(?:es|er|emos)|hagamos)" + _CLITICS + r"\b|\b(?:change|make|turn)\b)"
    r"|\b(?:muestr(?:a|as|en)|mostrar|ensen(?:a|as|ar|en)|dibuj(?:a|as|ar|amos|emos)"
    r"|pon(?:es|er|emos|gamos)?)" + _CLITICS + r"\b"
    # Without a pronoun: «contarme un cuento con estrellas» tells, and counts nothing.
    r"|\b(?:cuent(?:a|as)|cont(?:ar|amos|emos)|ver)\b"
    r"|\b(?:show|see|draw|put|count)\b|\b(?:y con|and with)\b"
    r"|" + _ASKS_OF_COUNTERS
)
# The object is the bare noun phrase that ends the clause, right after the
# verb (whom it is shown to apart: "show me balloons"), with nothing after it
# but what it takes the place of and a closing courtesy. A place, a time, a
# condition, a relative clause or another noun after it says the sentence is
# about something else: «las estrellas del cielo», "the stars tonight",
# «estrellas si lo hago bien», "the stars you promised me", "a game with cards".
_ENDS = rf"(?: {_IN_PLACE_OF}\b.*)?(?:[\s,]+(?:por favor|porfa|please|ahora|now))*\W*"
_OBJECT = re.compile(rf"\s*(?:(?:me|us) )?(?P<object>{_NOUN}){_ENDS}")
# A change that says what is changed, or points at it, asks for what the
# others become, and another clause may follow it: «cambia las manzanas por
# pelotas y pregúntame cuántas hay», "make them balloons". With neither it is
# read as any other verb: «¿y si hacemos pelotas y jugamos?» is talk.
_BECOMES = re.compile(
    rf"\s*(?:(?:(?:them|it|these|those|{_NOUN}) )?(?:por|en|a|for|to|into) "
    rf"|(?:them|it|these|those) )(?P<object>{_NOUN})(?:{_ENDS}| (?:y|and)\b.*)"
)


def _read(sentence: str) -> tuple[str, bool]:
    """A sentence as the forms read it, without accents nor an aside between
    commas; and whether it is a question, not one put only by a closing check."""
    read = _ASIDE.sub(" ", plain(sentence).strip())
    question = read.endswith("?") or read.startswith("¿")
    return read, question and _CHECKED.search(read) is None


def _governed(read: str, forms: Iterable[re.Match[str]], question: bool) -> list[str]:
    """The clause each form governs: from the form to the next comma, and
    from the start of the sentence when the form points back. None for a form
    said after «no», unless it asks the tutor to show or draw and stands in
    the question itself; and what is refused takes its clause with it («¿y si
    no quiero ver dos tercios?»). Forms that end in one clause share it: the
    first of them governs it all."""
    spans: dict[int, int] = {}
    refused: set[int] = set()
    for form in forms:
        ends = _CLAUSE_ENDS.search(read, form.end())
        end = ends.start() if ends else len(read)
        asks_so = (
            question
            and "¿" not in read[form.end() :]
            and _ASKED_TO_SHOW.match(read, form.start()) is not None
        )
        if _REFUSED.search(read[: form.start()]) and not asks_so:
            refused.add(end)
            continue
        start = 0 if _POINTS_BACK.search(read[form.start() : end]) else form.start()
        spans[end] = min(start, spans.get(end, start))
    return [
        read[start:end].strip(" ¿¡,;:")
        for end, start in sorted(spans.items())
        if end not in refused
    ]


def _in_place(read: str) -> list[str]:
    """What a sentence puts in place of another thing with no other form
    of a request, for the first «en vez de» of a clause: the words before it
    in its clause or, when it opens its clause, the clause after, when they
    are a bare amount or noun and nothing else. All that follows it in its
    clause is replaced."""
    kept: list[str] = []
    last = -1
    for form in _INSTEAD.finditer(read):
        start = max(read.rfind(mark, 0, form.start()) for mark in ",;:") + 1
        if start <= last:
            continue
        last = form.start()
        before = read[start : form.start()].strip(" ¿¡")
        ends = None if before else _CLAUSE_ENDS.search(read, form.end())
        if ends is not None:
            after = _CLAUSE_ENDS.search(read, ends.end())
            before = read[ends.end() : after.start() if after else None].strip(" ¿¡,;:")
        if _BARE.fullmatch(before.rstrip(" .!?")):
            kept.append(before)
    return kept


def asked(sentence: str) -> tuple[str, ...]:
    """What a sentence of the student's asks to see drawn, read without
    accents: for each form of a request, the clause it governs, from the form
    to the next comma, an aside between commas apart («muéstrame, por favor,
    dos tercios»). What is said before the form or after that comma is not
    asked for («tres cuartos, ¿me explicas?» and «¿qué es eso, tres cuartos?»
    are an answer with a question), unless the form points back at it («dos
    cuartos, ¿me los muestras?»). Also a bare amount or noun put in place of
    another («dos tercios en vez de un tercio»; not «quise decir un medio en
    vez de un tercio»). Nothing for an answer («creo que son tres cuartos»,
    «¿son tres cuartos?», "is it three fourths?") nor for a form said after
    «no» («no quiero ver dos tercios», with a question mark or not), unless a
    question asks the tutor to show or draw that way («¿no me muestras dos
    tercios?»). The forms an answer can also take («¿y si…?», «¿es lo
    mismo…?», «¿y dos cuartos?») count only in a question, and a question put
    only by a closing tag is none («…, ¿verdad?», «…, ok?»)."""
    read, question = _read(sentence)
    if _ANSWERS.search(read):
        return ()
    forms = list(_ASKS.finditer(read))
    if question:
        forms += _ASKS_IN_A_QUESTION.finditer(read)
    return tuple(_governed(read, forms, question) + _in_place(read))


def asked_to_count(sentence: str) -> tuple[str, ...]:
    """The noun phrases in which a sentence of the student's names an object
    it asks the counters to picture, read without accents: the bare one that
    ends a clause that asks (``asked``) or a question about what the counters
    would be, right after the verb that makes it theirs («muéstrame pelotas»,
    "what about balloons?") or, in a change, after what is changed («cambia
    las manzanas por pelotas»); and the bare one put in place of another
    («pelotas en vez de manzanas»). None when anything else follows the noun
    («las estrellas del cielo», «estrellas si lo hago bien»)."""
    read, question = _read(sentence)
    clauses = list(asked(sentence))
    if question:
        clauses += _governed(read, re.finditer(_ASKS_OF_COUNTERS, read), question)
    named: list[str] = []
    for clause in clauses:
        verb = _OF_COUNTERS.search(clause)
        if verb is None:
            continue
        phrase = _BECOMES.fullmatch(clause, verb.end()) if verb["changes"] else None
        phrase = phrase or _OBJECT.fullmatch(clause, verb.end())
        if phrase is not None:
            named.append(phrase["object"])
    return tuple(named + _in_place(read))


def asks_for_drawing(sentence: str) -> bool:
    """Whether a sentence of the student's asks to see something drawn: in
    the words of a request (``asked``), never of an answer."""
    return bool(asked(sentence))


def givens_visual(words: str, language: str) -> dict[str, Any] | None:
    """Copy a short worksheet's givens when the learner explicitly asks for them on the board."""
    if not requests_display(words):
        return None
    parts = re.split(r"(?<=[.!?])\s+(?=[^0-9])", words.strip())
    request = plain(parts[-1])
    if not re.search(r"\b(?:datos|givens|given values|problem data)\b", request):
        return None
    problem = " ".join(parts[:-1])
    if not problem or not answers.mentions_quantity(problem, language):
        return None
    # Keep whole sentences and their units. If the task needs a different layout,
    # the regular drawing tool can still choose one; never silently cut off a fact.
    statements = parts[:-1]
    title = "Datos del problema" if language == "es" else "Given information"
    if len(statements) > 1 and statements[-1].endswith("?") and len(statements[-1]) <= 80:
        title = statements[-1]
        statements = statements[:-1]
    wrap = textwrap.TextWrapper(width=60, break_long_words=False, break_on_hyphens=False)
    lines = [line for statement in statements for line in wrap.wrap(statement)]
    if len(lines) > 6:
        lines = wrap.wrap(" ".join(statements))
    if not lines or len(lines) > 6 or any(len(line) > 60 for line in lines):
        return None
    return {"kind": "exercise", "title": title, "lines": lines}


# These short questions are entirely about the tap. More specific follow-ups go
# to the model with the same confirmed selection.
REFERENCE = re.compile(
    r"(?:y )?por ?que (?:est[aeo]|es[aeo])(?: (?:parte|lado|barra|pedazo))?"
    r"(?: (?:quedo|esta|es) (?:sin pintar|sin sombrear|pintad[ao]|sombread[ao])| mide (?:eso|asi))?"
    r"|(?:and )?why (?:is )?(?:this|that)(?: (?:one|part|side|piece|cell))?"
    r"(?: (?:shaded|unshaded|unpainted|blank|not (?:shaded|painted)|that length))?"
)
# Only a question asking for the shaded share of a single whole. Counts, unshaded
# shares, comparisons and multiple rows need the surrounding conversation.
SHADED_SHARE = re.compile(
    r"(?:que fraccion(?: (?:del (?:entero|circulo)|de la (?:barra|pizza|figura)))? "
    r"(?:esta|queda) (?:sombread[ao]|pintad[ao])|"
    r"(?:what fraction|how much)(?: of (?:it|the (?:whole|bar|strip|circle|pizza|figure)))? "
    r"is shaded)"
)
SIDES_ES = {"top": "superior", "right": "derecho", "bottom": "inferior", "left": "izquierdo"}
OPPOSITE = {"left": "right", "right": "left", "top": "bottom", "bottom": "top"}


def written_rectangle(words: str) -> tuple[int, int, str] | None:
    """One unlabelled pair such as '2 × 8 m', in the order the learner wrote it."""
    words = words.lower()
    pairs = list(re.finditer(r"(?<![\w.,+−-])(\d{1,2})\s*[×x]\s*(\d{1,2})\s*(cm|m)\b", words))
    if len(pairs) != 1:
        return None
    pair = pairs[0]
    before = re.split(r"[.!?;\n]", words[: pair.start()])[-1]
    after = re.split(r"[.!?;\n]", words[pair.end() :])[0]
    if re.search(
        r"\b(ancho|ancha|alto|alta|altura|largo|larga|width|wide|height|high|length|long)\b",
        before + " " + after,
    ):
        return None
    return int(pair[1]), int(pair[2]), pair[3]


def ordered_sides(
    width: int, height: int, unit: str, written: tuple[int, int, str] | None
) -> tuple[int, int]:
    if written == (height, width, unit):
        return height, width
    return width, height


@cache
def schema(name: str) -> dict:
    path = contracts_dir() / "board" / f"{name}.v1.schema.json"
    return json.loads(path.read_text(encoding="utf-8"))


# JSON Schema counts 2.0 as an integer, and both the model's arguments and a
# screen's reply can carry one; the board's numbers become a Fraction and words.
_Integers = validators.extend(
    Draft202012Validator,
    type_checker=Draft202012Validator.TYPE_CHECKER.redefine(
        "integer", lambda _, value: isinstance(value, int) and not isinstance(value, bool)
    ),
)


@cache
def validator(name: str) -> Validator:
    registry = Registry().with_resources(
        (part["$id"], Resource.from_contents(part))
        for part in (schema("diagram-item"), schema("answer"))
    )
    return _Integers(schema(name), registry=registry)


def has_part(scene: dict | None, part: str) -> bool:
    if not scene or scene["kind"] in ("garden", "perimeter"):
        return False
    if scene["kind"] == "rectangle":
        return part in ("top", "right", "bottom", "left")
    if scene["kind"] == "diagram":
        return any(item["part"] == part for item in scene["items"])
    # Only IDs admitted by the schema can reach this function.
    if not part.startswith("r") or "c" not in part:
        return False
    row, cell = (int(n) for n in part[1:].split("c"))
    return row <= len(scene["rows"]) and cell <= scene["rows"][row - 1][1]


@dataclass(frozen=True)
class View:
    revision: str
    scene: dict | None
    point: str | None
    diagrams: bool = False
    confirmed_labels: tuple[tuple[str, str], ...] = ()
    perimeter: bool = False
    exercise_options: bool = False
    counter_icons: bool = False
    method_visuals: bool = False
    maps: bool = False
    # Whether the student has an earlier step in front of them, not the live drawing.
    reviewing: bool = False
    # The families of answers on the board the screen takes («number_line.point»),
    # and what the student has answered on the drawing up, as the screen sent it:
    # read against that drawing only (``board_answers.Open.read``).
    answers: frozenset[str] = frozenset()
    answer: object = None

    @classmethod
    def acknowledged(cls, result: dict, *, labels: tuple[tuple[str, str], ...] = ()) -> View | None:
        named = result.get("answers")
        taken = named if isinstance(named, list) and len(named) <= 64 else []
        return cls.read(
            result.get("view"),
            diagrams=result.get("diagrams") is True,
            perimeter=result.get("perimeter") is True,
            exercise_options=result.get("exerciseOptions") is True,
            counter_icons=result.get("counterIcons") is True,
            method_visuals=result.get("methodVisuals") is True,
            maps=result.get("maps") is True,
            reviewing=result.get("reviewing") is True,
            answers=frozenset(name for name in taken if isinstance(name, str) and len(name) <= 64),
            labels=labels,
        )

    @classmethod
    def read(
        cls,
        raw: object,
        *,
        diagrams: bool = False,
        perimeter: bool = False,
        exercise_options: bool = False,
        counter_icons: bool = False,
        method_visuals: bool = False,
        maps: bool = False,
        reviewing: bool = False,
        answers: frozenset[str] = frozenset(),
        labels: tuple[tuple[str, str], ...] = (),
    ) -> View | None:
        # A malformed answer is refused on its own, and the view still counts.
        answer = raw.get("answer") if isinstance(raw, dict) else None
        if isinstance(raw, dict) and "answer" in raw:
            raw = {key: value for key, value in raw.items() if key != "answer"}
        if not isinstance(raw, dict) or not validator("view").is_valid(raw):
            return None
        scene, point = raw["scene"], raw["point"]
        if scene:
            if scene["kind"] == "perimeter" and (
                not perimeter
                or scene["width"] + scene["height"] != scene["startWidth"] + scene["startHeight"]
            ):
                return None
            if scene["kind"] == "diagram":
                parts = [item["part"] for item in scene["items"]]
                if not diagrams or len(set(parts)) != len(parts):
                    return None
            if scene["kind"] == "garden" and (
                2 * (scene["width"] + scene["height"]) != scene["fence"]
                or scene["width"] > scene["height"]
            ):
                return None
            if any(n > d for n, d in scene.get("rows", [])):
                return None
            if "mark" in scene and not has_part(scene, scene["mark"]):
                return None
        if point and not has_part(scene, point):
            return None
        return cls(
            raw["revision"],
            scene,
            point,
            diagrams,
            labels,
            perimeter,
            exercise_options,
            counter_icons,
            method_visuals,
            maps,
            reviewing,
            answers,
            answer,
        )

    @property
    def note(self) -> str:
        return self.describe(explain=True)

    def describe(self, *, explain: bool) -> str:
        if self.scene is None:
            return (
                "Interactive board available. No progressive drawing is visible."
                + (" Drawing diagrams is supported." if self.diagrams else "")
                + (" Equal-perimeter comparisons are supported." if self.perimeter else "")
            )
        scene = self.scene
        if scene["kind"] == "perimeter":
            unit = scene["unit"]
            perimeter = 2 * (scene["startWidth"] + scene["startHeight"])
            return (
                f"Two rectangles with a fixed perimeter of {perimeter} {unit}. "
                f"Original dimensions {scene['startWidth']} × {scene['startHeight']} {unit}. "
                f"Current learner design {scene['width']} × {scene['height']} {unit}."
            )
        if scene["kind"] == "diagram":
            # Identifiers, shapes and coordinates are validated before reaching the prompt.
            # Only label text previously authored, moderated and acknowledged in this room
            # can return to the model. A client can otherwise report arbitrary text.
            items = ", ".join(
                f"{item['part']} {item['shape']} at {item['points']}" for item in scene["items"]
            )
            words = {
                item["part"]: item["label"]
                for item in scene["items"]
                if item["shape"] == "text"
                and (item["part"], item["label"]) in self.confirmed_labels
            }
            return (
                f"Visible diagram: {items or 'empty'}. Tutor mark: {scene.get('mark', 'none')}. "
                f"Learner selected: {self.point or 'none'}."
                + (
                    f" Confirmed diagram labels: {json.dumps(words, ensure_ascii=False)}."
                    if words
                    else ""
                )
            )
        if scene["kind"] == "garden":
            first_length = scene["fence"] // 2 - 2
            description = (
                f"Visible interactive school garden. Fence {scene['fence']} m. "
                f"First design 2 × {first_length} m. Current design "
                f"{scene['width']} × {scene['height']} m. "
                f"Learner prediction: {scene['prediction'] or 'pending'}. "
            )
            if not explain:
                return description
            return description + (
                "Use these measurements. Before prediction, ask which fits more planting space "
                "without giving the areas. The learner changes the slider."
            )
        if scene["kind"] == "rectangle":
            drawing = f"rectangle {scene['width']} cm wide by {scene['height']} cm high"
        else:
            rows = []
            for n, d in scene["rows"]:
                shown = f"{n}/{d}"
                value = str(Fraction(n, d))
                equivalent = f" (equals {value})" if explain and shown != value else ""
                rows.append(f"{shown} shaded{equivalent}")
            arrangement = (
                "circles from left to right"
                if scene["kind"] == "circles"
                else "bars from top to bottom"
            )
            drawing = f"fraction {arrangement}: {', '.join(rows)}"
        selected = self.point or "none"
        grounding = ""
        if self.point and scene["kind"] == "bars":
            row, cell = (int(n) for n in self.point[1:].split("c"))
            n, d = scene["rows"][row - 1]
            selected += f" (row {row}, cell {cell} of {d}, {'shaded' if cell <= n else 'unshaded'})"
            grounding = (
                f"They already pointed. Start your explanation with cell {cell} of row {row}. "
                f"The first {n} of its {d} equal cells are shaded. Use that to explain their cell."
            )
        if self.point and scene["kind"] == "circles":
            row, cell = (int(n) for n in self.point[1:].split("c"))
            n, d = scene["rows"][row - 1]
            selected += (
                f" (circle {row}, slice {cell} of {d}, {'shaded' if cell <= n else 'unshaded'})"
            )
        if self.point and scene["kind"] == "rectangle":
            side = "width" if self.point in ("top", "bottom") else "height"
            selected += f" side ({scene[side]} cm)"
            grounding = (
                f"They already pointed. Start your explanation with the {self.point} side. "
                f"It has the same length as the opposite {OPPOSITE[self.point]} side."
            )
        return (
            f"Visible board: {drawing}. Tutor mark: {scene.get('mark', 'none')}. "
            f"Learner selected: {selected}. {grounding if explain else ''}"
        ).rstrip()

    def fraction_reply(self, last_turn: str, said: str, language: str) -> str:
        if not self.scene or len(rows := self.scene.get("rows", [])) != 1:
            return ""
        question = asking.question(last_turn) or ""
        if not SHADED_SHARE.fullmatch(plain(question).strip("¿? ")):
            return ""
        n, d = rows[0]
        value = answers.brief_fraction(said, language)
        if value is None or value != Fraction(n, d) or value.denominator == d:
            return ""
        a, b = value.numerator, value.denominator
        if language == "en":
            return f"Yes. {n} out of {d} and {a} out of {b} are the same share of the whole."
        return f"Sí. {n} de {d} y {a} de {b} representan la misma parte del entero."

    def reference_reply(self, question: str, language: str, *, identify_only: bool) -> str:
        if not self.point or not self.scene or self.scene["kind"] == "diagram":
            return ""
        words = " ".join(re.findall(r"[a-z0-9]+", plain(question)))
        if not REFERENCE.fullmatch(words):
            return ""
        if self.scene["kind"] == "rectangle":
            other = OPPOSITE[self.point]
            length = self.scene["width" if self.point in ("top", "bottom") else "height"]
            if language == "en":
                line = f"You pointed to the {self.point} side."
                unit = "centimetre" if length == 1 else "centimetres"
                why = f"It measures {length} {unit}, the same as the opposite {other} side."
            else:
                line = f"Señalaste el lado {SIDES_ES[self.point]}."
                unit = "centímetro" if length == 1 else "centímetros"
                why = f"Mide {length} {unit}, igual que el lado opuesto, el {SIDES_ES[other]}."
        elif self.scene["kind"] == "circles":
            row, cell = (int(n) for n in self.point[1:].split("c"))
            _, d = self.scene["rows"][row - 1]
            if language == "en":
                line = f"You pointed to slice {cell} of circle {row}."
                why = f"It is one of {d} equal slices."
            else:
                line = f"Señalaste la porción {cell} del círculo {row}."
                why = f"Es una de sus {d} porciones iguales."
        else:
            row, cell = (int(n) for n in self.point[1:].split("c"))
            shaded = self.scene["rows"][row - 1][0]
            if language == "en":
                line = f"You pointed to part {cell} of bar {row}, counting from the left."
                where = "inside" if cell <= shaded else "outside"
                why = f"The shading ends at part {shaded}, so yours is {where} the shaded group."
                if not shaded:
                    why = "The entire bar is unshaded."
            else:
                line = f"Señalaste la parte {cell} de la barra {row}, contando desde la izquierda."
                where = "dentro" if cell <= shaded else "fuera"
                why = f"El sombreado llega hasta la parte {shaded} y la tuya queda {where}."
                if not shaded:
                    why = "La barra entera está sin pintar."
        return line if identify_only else f"{line} {why}"

    def advance(self, step: object, *, written: tuple[int, int, str] | None = None) -> dict:
        if not isinstance(step, dict) or not validator("step").is_valid(step):
            raise ValueError("Use an action with its required numbers or the visible part to mark.")
        action = step["action"]
        if action == "compare_rectangles":
            if not self.perimeter:
                raise ValueError("This screen cannot adjust rectangles. Use a static visual.")
            unit = step["unit"]
            width, height = ordered_sides(step["width"], step["height"], unit, written)
            if (
                self.scene
                and self.scene["kind"] == "perimeter"
                and (self.scene["startWidth"], self.scene["startHeight"], self.scene["unit"])
                == (width, height, unit)
            ):
                return self.scene
            return {
                "kind": "perimeter",
                "startWidth": width,
                "startHeight": height,
                "width": width,
                "height": height,
                "unit": unit,
            }
        if action in ("draw", "erase"):
            if not self.diagrams:
                raise ValueError("This screen cannot draw diagram items. Use an ordinary visual.")
            items = self.scene["items"] if self.scene and self.scene["kind"] == "diagram" else []
            parts = {item["part"]: item for item in items}
            if action == "erase":
                if parts.pop(step["part"], None) is None:
                    raise ValueError("That item is not on the diagram.")
            else:
                changed = step["items"]
                if len({item["part"] for item in changed}) != len(changed):
                    raise ValueError("Give each item in a step a distinct ID.")
                for item in changed:
                    shape, points = item["shape"], item["points"]
                    if shape != "text" and len(set(map(tuple, points))) < 2:
                        raise ValueError("Choose distinct points for a visible shape.")
                    if shape in ("box", "ellipse"):
                        a, b = points
                        if a[0] == b[0] or a[1] == b[1]:
                            raise ValueError("Choose opposite corners enclosing a visible area.")
                    if shape == "text" and not item["label"].strip():
                        raise ValueError("Choose a visible label.")
                    parts[item["part"]] = item
            diagram = {"kind": "diagram", "items": list(parts.values())}
            if self.scene and (mark := self.scene.get("mark")) and has_part(diagram, mark):
                diagram["mark"] = mark
            return diagram
        if action == "start_rectangle":
            return {"kind": "rectangle", "width": step["width"], "height": step["height"]}
        if action == "mark":
            if not has_part(self.scene, step["part"]):
                raise ValueError("That part is not on the visible board.")
            return {**self.scene, "mark": step["part"]}
        n, d = step["numerator"], step["denominator"]
        if n > d:
            raise ValueError("A bar needs between zero and one whole shaded.")
        if action == "start_bars":
            return {"kind": "bars", "rows": [[n, d]]}
        if not self.scene or self.scene["kind"] != "bars" or len(self.scene["rows"]) >= 4:
            raise ValueError("Add a bar to a visible set with room for another row.")
        return {**self.scene, "rows": [*self.scene["rows"], [n, d]]}

    def from_visual(self, visual: dict) -> dict | None:
        """Project a familiar show call onto the next single change the learner can see."""
        if visual.get("kind") == "rectangle" and visual.get("unit") == "cm":
            dimensions = (visual["width"], visual["height"])
            if not all(isinstance(n, int) and 1 <= n <= 50 for n in dimensions):
                return None
            if (
                self.scene
                and self.scene["kind"] == "rectangle"
                and dimensions == (self.scene["width"], self.scene["height"])
            ):
                return {}
            return {
                "action": "start_rectangle",
                "width": visual["width"],
                "height": visual["height"],
            }
        if visual.get("kind") != "fraction_bars":
            return None
        rows = [[f["numerator"], f["denominator"]] for f in visual["fractions"]]
        current = self.scene["rows"] if self.scene and self.scene["kind"] == "bars" else []
        if rows == current[: len(rows)]:
            return {}
        next_index = len(current) if current and rows[: len(current)] == current else 0
        n, d = rows[next_index]
        if not all(isinstance(k, int) for k in (n, d)) or n > d or d > 12:
            return None
        return {"action": "add_bar" if current else "start_bars", "numerator": n, "denominator": d}


def writes_its_fraction(visual: dict) -> bool:
    """Whether the bars of a show call have their fraction written beside them. The call
    hides it (``labelled: false``) when the fraction is what the student has to find."""
    return visual["kind"] == "fraction_bars" and all(
        fraction.get("labelled") is not False for fraction in visual["fractions"]
    )


# Drawings that are an exercise in writing, or its answers to choose, order or fill in:
# with another one asked aloud, the student reads one question and hears the next.
WRITTEN = frozenset(
    "exercise numeric_input expression matrix graded_group categorizer matcher orderer sorter "
    "column_operation long_division".split()
)
# What the tutor goes on working over: one number of theirs in the next exercise is enough.
_GROUND = frozenset({"number_line", "coordinate_plane", "clock"})
# The numbers a drawing says without words. Any other says where a thing is drawn.
_AMOUNTS = frozenset(
    "numerator denominator rows columns marks value values count dividend divisor width height "
    "hour minute from to side regular".split()
)
_NOT_READ = frozenset({"kind", "mark", "part", "respond", "icon", "fill", "style"})
# What a question about a figure brings of its own: twice, half, a percentage, a turn.
_OF_ANY_FIGURE = frozenset("2 60 90 100 180 360".split())
_RUN = re.compile(r"\d+")
# "12 500" is one number, as it is written on a board.
_GROUPED = re.compile(r"(?<=\d)[ \u00a0\u202f](?=\d{3}(?!\d))")
_FRACTION = re.compile(r"(\d+)\s*/\s*(\d+)")
_OPERATION = re.compile(r"\d\s*[-−+×x*·÷:^]\s*\d|\d\s+/\s+\d")
# «5, 10, 20, 40, …»
_IN_A_ROW = re.compile(r"(?<![\d.,/^])\d{1,9}(?:\s*[,;→]\s*(?:(?:y|and)\s+)?\d{1,9}){2,}(?![\d/^])")
_SIGNS = str.maketrans({"×": "*", "x": "*", "·": "*", "÷": "/", ":": "/", "−": "-", " ": None})
# An amount told without its number: "una docena" is the 12 of the exercise posed.
_AMOUNT_TOLD = re.compile(
    r"\b(?:docenas?|decenas?|centenas?|mitad|doble|triple|tercio|tercera|cuarta|par(?:es)?|"
    r"dozens?|tens|hundreds|half|halves|double|twice|triple|thirds?|quarters?|pairs?)\b"
)


def _said_by(drawing: object, key: str = "") -> Iterator[str]:
    """What a drawing says: its texts, and the numbers of what it draws."""
    if isinstance(drawing, str):
        yield drawing
    elif isinstance(drawing, int | float) and not isinstance(drawing, bool):
        if key in _AMOUNTS:
            yield str(drawing)
    elif isinstance(drawing, list | tuple):
        for item in drawing:
            yield from _said_by(item, key)
    elif isinstance(drawing, Mapping):
        for name, item in drawing.items():
            if name not in _NOT_READ:
                yield from _said_by(item, name)


def in_digits(text: str, language: str) -> str:
    """A text with its numbers in digits, each as one: "12 500" is 12500."""
    return _GROUPED.sub("", answers.in_digits(text, language)[0])


def numbers_in(text: str, language: str) -> set[str]:
    """The numbers of a text, in digits as they stand."""
    return set(_RUN.findall(in_digits(text, language)))


def texts_up(drawing: Mapping[str, Any], language: str) -> list[str]:
    """What a drawing says and draws, each in plain words and digits."""
    return [in_digits(plain(text), language) for text in _said_by(drawing)]


def numbers_up(drawing: Mapping[str, Any], language: str) -> set[str]:
    """The numbers a drawing says or draws."""
    return {number for text in _said_by(drawing) for number in numbers_in(text, language)}


def fractions_up(drawing: Mapping[str, Any], language: str) -> set[Fraction]:
    """The fractions a drawing writes or draws."""
    return _fractions(drawing, texts_up(drawing, language))


def _fractions(drawing: Mapping[str, Any], texts: Iterable[str]) -> set[Fraction]:
    pairs = [pair for text in texts for pair in _FRACTION.findall(text)]
    pairs += [(f["numerator"], f["denominator"]) for f in drawing.get("fractions", ())]
    if drawing.get("kind") in ("bars", "circles"):
        pairs += drawing["rows"]
    return {Fraction(int(top), int(bottom)) for top, bottom in pairs if int(bottom)}


def written_operations(drawing: Mapping[str, Any]) -> list[str]:
    """The computations a written exercise asks, each as it stands."""
    lines = [str(drawing.get("title", "")), *map(str, drawing.get("lines", ()))]
    if drawing.get("kind") == "column_operation":
        lines.append(f" {drawing['operator']} ".join(drawing["operands"]))
    elif drawing.get("kind") == "long_division":
        lines.append(f"{drawing['dividend']} ÷ {drawing['divisor']}")
    return [line for line in map(powers.written, lines) if _OPERATION.search(line)]


def rows_up(drawing: Mapping[str, Any], language: str) -> list[list[int]]:
    """The whole numbers that a drawing has one after another: those of a chart's bars, of a
    row or a column of a table, and of each list that it writes."""
    found = [
        re.findall(r"\d+", told)
        for text in texts_up(drawing, language)
        for told in _IN_A_ROW.findall(text)
    ]
    if (kind := drawing.get("kind")) in ("bar_chart", "plot"):
        found.append([bar.get("value") for bar in drawing.get("bars", ())])
        found.append(drawing.get("values", ()))
    elif kind == "table":
        cells = drawing.get("cells", ())
        found += [*cells, *zip(*cells, strict=False)]
    # A cell may have a name, or the term to find.
    rows = (
        [worth for each in row if (worth := answers.value(str(each))) is not None] for row in found
    )
    return [[*map(int, row)] for row in rows if all(worth.denominator == 1 for worth in row)]


def has_its_power(drawing: Mapping[str, Any], posed: str, language: str) -> bool:
    """Whether a drawing may be of ``posed``, as far as its powers tell. Those two numbers,
    «2⁸», are of no 2 rows of 8 nor of a bar of 8. 5 rows of 5 go with «5²», and so does what
    has the power written, its product or what it comes to, or the terms that grow by it."""
    found = powers.whole(answers.in_digits(posed, language)[0])
    kind = drawing.get("kind")
    if not found or kind in _GROUND or any("^" in text for text in texts_up(drawing, language)):
        return True
    parts = (posed, *(f"{base}^{exponent}" for base, exponent in found))
    if any(sequences.is_of(row, part) for row in rows_up(drawing, language) for part in parts):
        return True
    if kind in WRITTEN:
        asked = [line.split("=")[0] for line in written_operations(drawing)]
        worth = {answers.value(part) for part in parts}
        # A problem told in words may ask for it.
        return not asked or any(
            answers.value(line) in {None, *worth}
            or any({*_RUN.findall(line)} == {str(base)} for base, _ in found)
            for line in asked
        )
    if kind in ("dot_array", "counters"):
        groups = [group.get("count") for group in drawing.get("groups", ())]
        rows = [drawing.get("columns")] * drawing.get("rows", 0)
        return any(power == 2 and [base] * base in (groups, rows) for base, power in found)
    # A side of a figure has its square: 3² + 4², with the triangle of 3 and 4 up.
    up = numbers_up(drawing, language) if kind not in ("bar_chart", "plot", "table") else ()
    return any(power in (2, 3) and str(base) in up for base, power in found)


def gives_way(
    drawing: Mapping[str, Any],
    posed: str,
    language: str,
    *,
    at_hand: str = "",
) -> bool:
    """Whether the drawing up is of another exercise than the one just posed, so
    that left there the student would take it for this one's.

    An exercise in writing is, unless one has all the numbers of the other: it may
    tell in words what is posed, or be posed in part. With the same numbers, it is
    when both are computations and not the same. A figure can serve the next
    question too: it stays while that question has only its numbers and those said
    of it (``at_hand``), or one of the fractions it draws.

    Digits are compared as they stand, never what they mean. False when either has
    no number to go by."""
    texts = [answers.in_digits(text, language)[0] for text in _said_by(drawing)]
    up = numbers_up(drawing, language)
    now = answers.in_digits(posed, language)[0]
    new = numbers_in(posed, language)
    if not new:
        return False
    if up and not has_its_power(drawing, posed, language):
        return True
    if any(sequences.is_of(row, posed) for row in rows_up(drawing, language)):
        return False
    known = up | numbers_in(at_hand, language)
    if drawing.get("kind") in WRITTEN:
        if not up:
            return not _AMOUNT_TOLD.search(plain(" ".join(texts)))
        if not (up <= new or new <= up):
            return True
        result = answers.value(posed)
        asked = written_operations(drawing)
        return (
            result is not None
            and bool(asked)
            and all(
                answers.value(line) not in (None, result)
                and posed.translate(_SIGNS) not in line.translate(_SIGNS)
                for line in asked
            )
        )
    if not up or new - _OF_ANY_FIGURE <= known:
        return False
    if drawing.get("kind") in _GROUND and new & up:
        return False
    return not (
        _fractions(drawing, texts)
        & {Fraction(int(top), int(bottom)) for top, bottom in _FRACTION.findall(now) if int(bottom)}
    )


# How many times one drawing is sent while the student's taps move the board under it.
TRIES = 5


async def exchange(call: Exchange, message: dict) -> dict:
    """A missing/older screen, disconnection or lost acknowledgement leaves the voice usable."""
    try:
        raw = await call(message)
        if len(raw) <= 8192:
            response = json.loads(raw)
            if isinstance(response, dict):
                return response
    except Exception:
        # RPC errors can contain remote-provided text. Never log them or send them to the model.
        pass
    return {}
