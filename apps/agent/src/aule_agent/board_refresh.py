"""«Actualizar pizarra»: whether the board shows what the tutor is asking.

The page's button asks the tutor (contracts/board/refresh.v1.schema.json), and the
tutor answers in code wherever it can (``Tutor.refresh_board``): its last drawing goes
up again when the screen does not have it, a computation it asked goes up written, and
only what code cannot draw is asked of the model, once in a while. Nothing here is a
turn of the student's.

What the tutor said is compared with its last drawing by their numbers and words
(``shows``). A board that is behind and is told to be right is the very thing the
student complains of, so what code cannot tell is "unsure", for the model to look at.

With no tap, each reply is read too: one that asks another exercise than the one up
takes that drawing off (``asks_another``), though the model neither posed nor drew it.
There what code cannot tell stays, as it may be a step of what the student is looking at.

Pure: no IO, and nothing here logs.
"""

import json
import re
from collections.abc import Mapping, Sequence, Set
from dataclasses import dataclass
from fractions import Fraction
from itertools import combinations, pairwise
from typing import Any, Literal

from . import (
    amounts,
    answers,
    asking,
    backing,
    board,
    claims,
    columns,
    denials,
    drawn_groups,
    equal_groups,
    powers,
    sequences,
    visuals,
)
from .closing import SENTENCE, plain

# The page's call when the student taps the button (worker.py).
RPC = "board_refresh"
# How long the words of a reply being made are waited for: the page waits 6 seconds in all.
WORDS_SECONDS = 2.5
# Taps within this time of one that asked the model do not ask it again.
MODEL_EVERY_SECONDS = 12.0

State = Literal["sent", "asked", "current", "unavailable"]
Shows = Literal["yes", "no", "unsure"]

NOTE = (
    "The student tapped «Refresh board»: they may not see what you asked last. They said "
    "nothing: judge no answer. With show, put exactly what you asked last on the board and "
    "nothing new. If the board already shows it, or it needs no drawing, leave the board. "
    "Then ask that same question again in one short sentence."
)
# What the model reads when it checks or poses something in that reply.
ONLY_THE_BOARD = "The student only refreshed the board: check and pose nothing. Use show."


@dataclass
class Sent:
    """The drawing the tutor put up last, though the screen may not have
    taken it: the change as the screen gets it, the drawing with its answer if
    it has one, the turn it was for, and the revision it went up with, None
    until the screen confirms it."""

    change: dict[str, Any]
    drawn: dict[str, Any]
    turn: object
    revision: str | None = None

    @property
    def up(self) -> dict[str, Any]:
        """What the student can see of it: the drawing without its answer."""
        return self.change.get("replace") or self.drawn


def held(payload: str) -> str | None:
    """The revision of the drawing the page has, "" with none; None when the
    payload is no request of the contract."""
    try:
        raw = json.loads(payload) if len(payload) <= 256 else None
    except ValueError:
        return None
    if not isinstance(raw, dict) or not board.validator("refresh").is_valid(raw):
        return None
    return raw.get("revision")


def reply(state: State) -> str:
    return json.dumps({"board": state})


def card(
    said: str, language: str, *, over: Mapping[str, Any] | None = None
) -> dict[str, Any] | None:
    """What the tutor asked, as code can draw it: a rectangle whose two sides it
    told, or a computation, written as an exercise. None for anything else: how to
    work out a story, or an area, is for the student to find. ``over`` is the
    drawing up: after a rectangle, «ahora uno de 8 por 2» is another, and so are
    other equal groups after some, or a figure of equal sides after a figure."""
    text = _exercise(said, language)[0]
    if figure := _rectangle(text, over) or _of_its_kind(said, text, language, over):
        return figure
    asked = answers.asked_computation(said, language)
    if not asked or _A_MEASURE.search(text):
        return None
    return {"kind": "exercise", "lines": [f"{powers.on_the_board(asked)} = ?"]}


_LENGTH = r"(\d+(?:[.,]\d+)?)\s*(?:(cm|m|km|centimetros?|metros?|centimeters?|meters?)\b\s*)?"
_SIDE = r"(?:(?:de\s+)?(largo|ancho|alto|altura|base|long|wide|high|tall)\b\s*)?"
_SIDES = re.compile(rf"{_LENGTH}{_SIDE}(por|x|×|by|y|and)\s+{_LENGTH}{_SIDE}")
_UPRIGHT = frozenset("alto altura high tall".split())
_ACROSS = frozenset("largo long base".split())
_UNITS = {"centimetro": "cm", "centimeter": "cm", "metro": "m", "meter": "m"}
_A_SQUARE = re.compile(r"\b(?:cuadrado|square)\b")
_A_MEASURE = re.compile(r"\b(?:area|perimetro|borde|contorno|superficie|perimeter|border)\b")


def _rectangle(text: str, over: Mapping[str, Any] | None) -> dict[str, Any] | None:
    """The rectangle told in ``text``, when its two sides are all the numbers it has."""
    another = over is not None and over.get("kind") == "rectangle" and _ANOTHER_OF_IT.search(text)
    sides = _SIDES.search(text)
    if not sides or not (another or "rectang" in text) or len(_AMOUNT.findall(text)) != 2:
        return None
    one, unit, name, joins, two, other_unit, other = sides.groups()
    if joins in ("y", "and") and not (name and other):
        return None
    units = {_UNITS.get(each.rstrip("s"), each) for each in (unit, other_unit) if each}
    if len(units) > 1:
        return None
    if name in _UPRIGHT or (name in ("ancho", "wide") and other in _ACROSS):
        one, two = two, one
    width, height = (float(side.replace(",", ".")) for side in (one, two))
    drawn = {
        "kind": "rectangle",
        "width": int(width) if width.is_integer() else width,
        "height": int(height) if height.is_integer() else height,
        **({"unit": units.pop()} if units else {}),
    }
    return None if visuals.problems(drawn) else drawn


def _of_its_kind(
    said: str, text: str, language: str, over: Mapping[str, Any] | None
) -> dict[str, Any] | None:
    """What goes in the place of ``over``, equal groups or a figure, for other numbers of the
    same: the groups told, or the figure whose perimeter is asked."""
    told = _told_groups(said, text, language)
    if over is None or told is None:
        return None
    if isinstance(told, equal_groups.Told):
        # «3 bolsas de 5 kilos»: nothing that a dot stands for.
        drawn = drawn_groups.put(told, over) if not told.thing or _things(told.thing) else None
    elif over.get("kind") in ("rectangle", "polygon") and (told[0] != 4 or _A_SQUARE.search(text)):
        unit = {"unit": told.unit} if told.unit else {}
        sides = {"regular": told[0], "side": told[1]}
        square = {"kind": "rectangle", "width": told[1], "height": told[1]}
        drawn = {**(square if told[0] == 4 else {"kind": "polygon", **sides}), **unit}
    else:
        drawn = None
    return None if drawn is None or visuals.problems(drawn) else drawn


def _told_groups(
    said: str, text: str, language: str
) -> equal_groups.Told | equal_groups.Sides | None:
    """The equal groups that the reply ``said`` tells in the exercise ``text``, or the sides
    of the figure whose perimeter it asks."""
    asked = equal_groups.asked(said, language)
    return asked if isinstance(asked, equal_groups.Sides) else equal_groups.told_in(text, language)


# --- an exercise asked aloud, neither posed nor drawn --------------------------------

_PROBLEM = (
    r"(?:problema|ejercicio|reto|desafio|acertijo|situacion|historia|secuencia|sucesion|serie|"
    r"patron|igualdad|ecuacion|problem|exercise|challenge|puzzle|story|sequence|pattern|equation)"
)
_FIGURE = r"(?:rectangulo|cuadrado|triangulo|terreno|jardin|rectangle|square|triangle|garden)"
_A_FIGURE = re.compile(rf"\b{_FIGURE}s?\b")
_AT_FIRST = {
    "es": r"(?:(?:^|[.!?¡¿:;,])\s*(?:y\s+)?|\b(?:ahora|con|va|imagina|prueba|hagamos|resuelve)\s+)",
    "en": r"(?:(?:^|[.!?:;,])\s*(?:and\s+)?|\b(?:now|with|try|imagine|do|solve)\s+)",
}
# «Ahora uno de 8 por 2», «otro:», «una más, parecida»: one like the one before.
_ONE_MORE = {
    "es": rf"{_AT_FIRST['es']}(?:(?:un[oa]|otr[oa])\s+(?:(?:de|con)\s+\d|parecid[oa]\b|"
    r"mas\b(?=\s*(?:[:.,!]|antes|como|con|para)))|(?:otr[oa]|(?:el|la) siguiente)\s*[:.,!])",
    "en": rf"{_AT_FIRST['en']}(?:one\s+(?:of|with|that is)\s+\d|another one\b|another\s*[:.,!]|"
    r"one more\b(?=\s*(?:[:.,!]|before|like|with))|the next one\b)",
}
_ANOTHER_OF_IT = re.compile("|".join(_ONE_MORE.values()))
# «Ahora un gráfico nuevo: …», told with numbers and not drawn: neither the one up nor a part
# of it. «El gráfico nuevo» may be the one just put there, and nothing is told of it yet in
# «¿armas otra figura?» or «otro gráfico. ¿Lo quieres de 3 barras?».
_DRAWING = r"(?:grafic[oa]|pictograma|dibujo|figura|tabla|imagen)"
_EN_DRAWING = r"(?:chart|graph|pictograph|drawing|figure|picture)"
_AS_THEY_WANT = {
    "es": r"\b(?:(?<!si )quieres|prefieres|te gustaria|l[oa] (?:hago|hacemos|pongo|ponemos))\b",
    "en": r"\b(?:do you (?:want|prefer)|would you (?:like|prefer)|(?:shall|should) (?:i|we))\b",
}
_ANOTHER_DRAWING = {
    "es": rf"(?<!\best[ae] )\b(?:(?:otr[oa]|un[oa]?\s+nuev[oa])\s+{_DRAWING}\b"
    rf"|un[oa]?\s+{_DRAWING}\s+(?:de\s+\w+\s+)?(?:nuev[oa]|distint[oa]|diferente)\b"
    rf"|(?:el|la)\s+siguiente\s+{_DRAWING}\s*:)(?=(?:(?!{_AS_THEY_WANT['es']})[^?])*\d)",
    "en": rf"\b(?:(?:another|a\s+(?:new|different))\s+(?:\w+\s+)?{_EN_DRAWING}\b"
    rf"|the\s+next\s+(?:\w+\s+)?{_EN_DRAWING}\s*:)(?=(?:(?!{_AS_THEY_WANT['en']})[^?])*\d)",
}
# The words that begin another exercise, and those that tell of another figure.
_BEGINS = {
    "es": re.compile(
        rf"\b(?:otr[oa]|un[oa]?|nuev[oa]|siguiente|proxim[oa])\s+(?:\w+\s+)?{_PROBLEM}\b"
        rf"|\best[ae]\s+{_PROBLEM}\s*:|\bahora\s+est[ae]\s*:|\botra cosa\b|{_ONE_MORE['es']}"
        rf"|{_ANOTHER_DRAWING['es']}"
    ),
    "en": re.compile(
        rf"\b(?:another|an?|the next|one more)\s+(?:\w+\s+)?{_PROBLEM}\b"
        rf"|\bthis\s+{_PROBLEM}\s*:|\bnow\s+this(?:\s+one)?\s*:|\bsomething else\b"
        rf"|{_ONE_MORE['en']}|{_ANOTHER_DRAWING['en']}"
    ),
}
_NEW_FIGURE = {
    "es": re.compile(
        rf"\botr[oa]\s+{_FIGURE}\s*:|\b(?:otr[oa]?|una?)\s+{_FIGURE}\s+(?:\w+\s+){{0,3}}?"
        rf"(?:de|con|tiene|mide)\s+(?:\w+\s+){{0,2}}?\d"
    ),
    "en": re.compile(
        rf"\banother\s+{_FIGURE}\s*:"
        rf"|\b(?:another|an?)\s+(?:\w+\s+)?{_FIGURE}\s+(?:\w+\s+){{0,4}}?\d"
    ),
}
# Something done to what is up: «le quitas 2», «dentro hay un cuadrado de 2 por 2».
_DONE_TO_IT = (
    r"\b(?:(?:quit|agreg|sac|borr|tach)(?:as?|an|amos|al[eo]s?)|(?:cort|separ)as|divides|"
    r"(?:anad|pon)(?:es?|en|emos|imos|el[eo]s?|l[eo]s?)|l[eo]s?\s+(?:suma|resta|junta|dobla)s?|"
    r"dentro|adentro|encima|takes?|adds?|removes?|puts?|inside)\b"
)
_ON_IT = re.compile(_DONE_TO_IT)
# The first number told is one of those, or of «esas cajas», or an amount more: there was
# one before.
_STARTS_FROM_IT = re.compile(
    rf"^[^\d]*(?:(?:{_DONE_TO_IT}|\b(?:es[ae]|es[ao]s|those)\s+[a-z]{{3,}})[^\d]*\d|\d+\s+(?:[a-z]+\s+)?(?:mas|menos|more|fewer|less)\b(?!\s*\d))"
)
# Tells whether they were right, and with which number: no given of what comes next.
_TELLS_IT = re.compile(r"^\W*(?:no|si|casi|son|es|da|dan|yes|it is|that is)\b")
_NOW = re.compile(r"\b(?:ahora|now)\b")
_LABEL = re.compile(
    r"\b(?:pregunta|ejercicio|problema|paso|question|exercise|problem|step)\s+(?:numero\s+)?\d+\b"
)
# The board itself, and the parts of a figure.
_THE_BOARD = re.compile(
    r"\b(?:el|la|del|est[ea]|the|this)\s+(?:mism[oa]\s+|same\s+)?(?:figura|dibujo|grafico|tabla|"
    r"imagen|pizarra|figure|drawing|picture|chart|graph|table|board)\b"
)
_ITS_PARTS = re.compile(
    r"\b(?:figura|dibujo|barras?|grafico|tabla|recta|eje|lados?|filas?|columnas?|cuadradit[oa]s?|"
    r"cuadrit[oa]s?|bordes?|saltos?|salta[sr]?|figure|drawing|bars?|chart|graph|axis|sides?|rows?|"
    r"columns?|edges?|jumps?)\b"
)
# Those that a problem has too, when it tells its own groups or figure: «3 filas de 9».
_PARTS_TOLD = frozenset(
    "fila filas columna columnas lado lados row rows column columns side sides".split()
)
# «Ahora hay 2 filas de 7»: no longer some of those that were drawn.
_NOW_THERE = re.compile(r"\b(?:ahora|now)[ ,:]+(?:hay|tenemos|imagina|there are|imagine|we have)\b")
# What draws amounts, and nothing of any other subject than mathematics.
_OF_AMOUNTS = frozenset(
    "bar_chart plot dot_array counters rectangle polygon number_line fraction_bars "
    "fraction_circle bar_model column_operation long_division".split()
)
# What has things of its own, each with its number.
_CHARTS = frozenset({"bar_chart", "plot"})
# «Vamos con Comunicación», and not «ahora en inglés», nor «después vamos con Ciencias».
_ANOTHER_SUBJECT = re.compile(
    r"^(?!.*\b(?:despues|luego|manana|later|after|tomorrow)\b).*?\b(?:(?:vamos|sigamos|seguimos|"
    r"continuemos|empecemos) con|pas(?:emos|amos) a|toca|ahora|hagamos|let's (?:do|try|start|"
    r"go on to|move on to)|moving on to|time for|now)[ ,:]+(?:(?:el|la|las|un poco de|some|a bit "
    r"of) )?(?:comunicacion|ciencias?|personal social|ingles|geografia|gramatica|ortografia|"
    r"language arts|grammar|spelling|science|social studies|english|geography)\b"
)
_OF_LANGUAGE = re.compile(
    r"\b(?:sinonimos?|antonimos?|adjetivos?|sustantivos?|pronombres?|adverbios?|verbos?|predicado|"
    r"silabas?|moraleja|synonyms?|antonyms?|adjectives?|nouns?|pronouns?|adverbs?|verbs?|"
    r"predicate|syllables?)\b"
)
# «48 canicas», «3 kilos»: what a problem counts, and not «6 veces» or «3 octavos».
_COUNTED = re.compile(r"\d\s+(?:de\s+|of\s+)?([a-z]{4,})")
# So does a price, but in a step told in signs or words: «S/ 6,00 más S/ 0,60».
_A_PRICE = re.compile(r"(?:\bs/|\$)\s*\d")
_WORKS_IT = re.compile(
    r"\d\s*(?:[-−+×x*·÷]|mas|menos|por|entre|plus|minus|times|divided by)\s*(?:s/|\$)?\s*\d"
)
# What is cut into parts may be cut in those of a fraction: «una torta en 6 tajadas».
_IN_PARTS = re.compile(
    r"\b(?:partes?|part[eio]\w*|pedazos?|trozos?|tajadas?|porci\w+|rebanadas?|tortas?|pizzas?|"
    r"pastel\w*|queques?|barras?|chocolates?|cort\w+|divid\w+|fracci\w+|mitad\w*|medi[oa]s?|"
    r"tercios?|cuart[oa]s?|sextos?|octavos?|denominador\w*|numerador\w*|multiplos?|"
    r"pieces?|slices?|cakes?|pies?|bars?|cuts?|split|fractions?|hal(?:f|ves)|thirds?|quarters?|"
    r"sixths?|eighths?|denominators?|numerators?|multiples?)\b"
)
_NOT_THINGS = frozenset(
    "cada entre menos mas veces vez partes lugares pasos unidades decenas centenas iguales igual "
    "cuando desde hasta para como sobre medios tercios cuartos quintos sextos septimos octavos "
    "novenos decimos times minus plus more less from each with into than then equals divided "
    "multiplied places parts steps units tens ones hundreds halves thirds quarters fourths fifths "
    "sixths sevenths eighths ninths tenths".split()
)
# «Un tren sale a las 9», «3, 7, 11», «12 + 8 = ? + 5»: a problem of its own too.
_ITS_OWN = re.compile(
    r"(?:^|[.!?¡¿:]\s*)(?:un|una|unos|unas|an?)\s+[a-z]{3,}|\d\s*,\s*\d+\s*(?:,|y|and)\s*\d|"
    r"\d\s*=|=\s*\d"
)
# Words of any exercise: with them alone, nothing of a drawing is named.
_NAMES_NOTHING = frozenset(
    "las los una uno unos unas del con por que son hay mas fue sus tus mis hoy asi muy sin "
    "ese esa eso les nos dan das van ver era ser han has tienes tenia ahora total suma sumas "
    "resta restas calcula resuelve observa completa encuentra escribe numero numeros "
    "resultado respuesta operacion problema ejercicio reto secuencia igualdad sigue falta "
    "faltan queda quedan luego tambien primero despues antes otro otra otros otras parecida "
    "parecido junta juntas juntos area perimetro largo ancho cuesta cuestan pesa pesan mide "
    "miden compra compras vende venden gana ganas pierde pierdes reparte repartes regala "
    "regalas come comen toca tocan paga pagas lleva llevan trae traen hace hacen metro metros "
    "centimetro centimetros kilometros kilo kilos gramos litro litros soles centimos hora "
    "horas minuto minutos dia dias semana semanas mes meses ano anos vez veces parte partes "
    "the and for had how are was were per its get gets got all more than number numbers sum "
    "answer result problem exercise sequence next missing left first then after before "
    "another cost costs weigh weighs pay pays buy buys share shares perimeter long wide meter "
    "meters metre metres centimeters kilometers grams liters hour hours minute minutes day "
    "days week weeks month months year years time times part parts one two".split()
)
# Three numbers or more in a row, asked for the next one or for a term, and the words that
# any of them has.
_SEQUENCE = re.compile(
    r"(?<![\d.,/])\d+(?:/\d+)?"
    r"(?:(?:\s*,\s*(?:(?:y|and)\s+)?|\s+(?:y|and)\s+)\d+(?:/\d+)?){2,}"
)
_A_SEQUENCE = re.compile(r"\b(?:secuencia|sucesion|serie|patron|sequence|pattern|series)\b")
_ASKS_A_TERM = re.compile(
    r"\b(?:siguen?|siguientes?|terminos?|viene|faltan?|posicion|lugar|next|terms?|missing|comes|"
    r"follows|position|place)\b"
)
_OF_A_SEQUENCE = frozenset(
    "termino terminos posicion posiciones lugar lugares valor valores sucesion sucesiones serie "
    "term terms position positions place places value values sequences".split()
)
_OF_A_FIGURE = frozenset(
    "rectangulo rectangulos cuadrado cuadrados triangulo triangulos lado lados alto altura base "
    "rectangle rectangles square squares triangle triangles side sides high tall height".split()
)
_AMOUNT = re.compile(r"\d+(?:[.,]\d+)?")


Begins = Literal["", "another", "figure"]


def _things(text: str, *, but: Set[str] = frozenset()) -> frozenset[str]:
    """What a text names, a chart's shortest labels too («Sol»)."""
    words = set(re.findall(r"[a-z]{3,}", plain(text))) - _NAMES_NOTHING - but
    return frozenset(map(answers.stem, words)) - _OF_ANY_QUESTION


def _exercise(said: str, language: str) -> tuple[str, Begins]:
    """The exercise a reply asks, in plain words and digits: its last question with
    what is told for it, and whether it says that this is another one, or tells of
    another figure. "" when it asks nothing."""
    text = answers.in_digits(plain(said), language)[0]
    text = _LABEL.sub(" ", text)
    sentences = SENTENCE.findall(text)
    asking_at = [at for at, sentence in enumerate(sentences) if asking.asks(sentence)]
    if not asking_at:
        return "", ""
    begun: list[tuple[int, Begins]] = [
        *((found.start(), "another") for found in _BEGINS[language].finditer(text)),
        *((found.start(), "figure") for found in _NEW_FIGURE[language].finditer(text)),
    ]
    for start, begins in sorted(begun, reverse=True):
        # «Le quitas un cuadrado de 2 por 2», «en la misma figura, otro»: not another one.
        lead = re.split(r"[.!?]", text[:start])[-1]
        if not (_ON_IT.search(lead) or _THE_BOARD.search(lead)):
            return text[start:], begins
    first = asking_at[-1]
    while first and first - 1 in asking_at:
        first -= 1
    while first and first - 1 not in asking_at:
        before = sentences[first - 1]
        if _TELLS_IT.search(before) or claims.tells(before, "", language):
            # «Muy bien, son 15, ahora 5 cajas con 7 lápices.»
            _, *rest = _NOW.split(before, maxsplit=1)
            return "".join((*rest, *sentences[first:])).strip(), ""
        first -= 1
    return "".join(sentences[first:]).strip(), ""


def _worked_out(up: Set[str]) -> set[str]:
    """What a step of a drawing's numbers may have, though nobody said it yet: the
    tens and the ones of each, its double, and what two of them come to."""
    whole = sorted(int(number) for number in up)[:6] if len(up) > 1 else []
    parts = {int(d) * 10**at for n in whole if n > 9 for at, d in enumerate(reversed(str(n)))}
    parts |= {2, *(2 * number for number in whole)} if whole else set()
    for one, two in combinations(whole, 2):
        parts |= {one + two, two - one, one * two, 2 * (one + two)}
        parts |= {two // one} if one and two % one == 0 else set()
    return {str(number) for number in parts}


def _leaves_the_subject(drawing: Mapping[str, Any], said: str) -> bool:
    """Whether the reply ``said`` goes on to another subject with a drawing of amounts up: it
    says so, or asks for a word of language, and from there on names nothing of the drawing
    nor of the board. A subject that it only offers is none."""
    if drawing.get("kind") not in _OF_AMOUNTS:
        return False
    sentences = SENTENCE.findall(plain(said))
    asked = [at for at, sentence in enumerate(sentences) if asking.asks(sentence)]
    for at, sentence in enumerate(sentences):
        # What is asked may come after it: «Ahora ciencias: ¿qué necesita una planta?».
        told = sentence.rpartition(":")[0] if at in asked else sentence
        if _ANOTHER_SUBJECT.search(told.strip()) or (
            at in asked[-1:] and _OF_LANGUAGE.search(sentence) and not _NO_EXERCISE.search(sentence)
        ):
            rest = "".join(sentences[at:])
            shown = _things(visuals.text_of(dict(drawing)))
            return shown.isdisjoint(_things(rest)) and not (
                _THE_BOARD.search(rest) or _ITS_PARTS.search(rest)
            )
    return False


def _sides_up(drawing: Mapping[str, Any]) -> tuple[int, float | None] | None:
    """How many sides the figure drawn has and how long each is, None when that is not
    written. With sides that differ it is no figure of equal ones: 0 of them."""
    if drawing.get("kind") == "rectangle":
        width = drawing.get("width")
        return (4, width) if width == drawing.get("height") else (0, None)
    if drawing.get("kind") != "polygon" or "points" in drawing:
        return None
    if sides := drawing.get("sides"):
        return (3, sides[0]) if len({*sides}) == 1 else (0, None)
    return drawing.get("regular", 0), drawing.get("side")


def _are_others(
    drawing: Mapping[str, Any],
    told: equal_groups.Told | equal_groups.Sides,
    said: Sequence[str],
    language: str,
    *,
    new: bool,
) -> bool | None:
    """Whether the groups or the figure ``told`` are others than those of ``drawing``, None
    when this does not tell. As many put in another way are not, for they help with it. Some
    of those drawn may be a step, unless they are told as ``new`` ones or how many are drawn
    was already ``said``: nothing is left to find there."""
    many, size = told[0], told[1]
    if isinstance(told, equal_groups.Sides) and (up := _sides_up(drawing)) is not None:
        if not new and str(size) in board.numbers_up(drawing, language) and up[0] != many:
            # «Un cuadrado de lado 3», with one of 5 by 3 up, may be a part of it.
            return None
        return up[0] != many or up[1] not in (None, size)
    drawn = drawn_groups.product(drawing)
    if drawn is None:
        return None
    if drawn_groups.has_them(drawn, (many, size)):
        return False
    if isinstance(told, equal_groups.Sides) or not drawn_groups.has_part(drawn, (many, size)):
        return True
    total = str(drawn[0] * drawn[1])
    return new or any(total in _numbers(plain(line), language) for line in said) or None


def _draws_the_terms(
    drawing: Mapping[str, Any], terms: str, sought: str | None, text: str, language: str
) -> bool:
    """Whether ``drawing`` is of the sequence of these ``terms``, asked for in the exercise
    ``text``, ``sought`` being the one that code reads in it. A number in common with rows of
    dots, a figure, a chart or another computation is there by chance. What counts the rows
    drawn is a step of them: «5, 10, 15, ¿cuál sigue?», with 4 rows of 5."""
    numbers = [Fraction(number) for number in re.findall(r"\d+(?:/\d+)?", terms)]
    worth = answers.value(sought) if sought else None
    kind = drawing.get("kind")
    if kind in ("number_line", "rectangle", "polygon"):
        return kind == "number_line"
    if (drawn := drawn_groups.product(drawing)) is not None:
        many, size = drawn
        by_rows = {numbers[0], *(two - one for one, two in pairwise(numbers))} == {size}
        last = numbers[-1] + size if worth is None else worth
        return by_rows and last <= many * size and not _A_SEQUENCE.search(text)
    rows = board.rows_up(drawing, language)
    if kind in _CHARTS:
        return any(row[: len(numbers)] == numbers[: len(row)] for row in rows if len(row) > 2)
    most = amounts.up(drawing, language).draws(terms, language)
    if any(2 * len({*row} & {*numbers}) > len(numbers) for row in rows if len(row) > 2):
        return True
    worked = {answers.value(line.split("=")[0]) for line in board.written_operations(drawing)}
    if not worked - {None}:
        return most
    return worth in worked - {None} or (most and not worked.isdisjoint(numbers))


def said_of(
    drawing: Mapping[str, Any], over: Sequence[tuple[bool, str]], language: str
) -> list[str]:
    """What was said of a drawing, in what was said over it (whether the student did, and
    the words): from another exercise the tutor asked on, it is of that one, until the
    tutor comes back to the drawing's. The reply it went up with is its own, whatever
    numbers it has."""
    own: list[str] = []
    away, first = False, True
    for theirs, words in over:
        if away:
            away = theirs or not comes_back_to(drawing, words, language)
        elif not theirs:
            away = not first and asks_another(drawing, words, language, since=own)
            first = False
        if not away:
            own.append(words)
    return own


def asks_another(
    drawing: Mapping[str, Any], said: str, language: str, *, since: Sequence[str] = ()
) -> bool:
    """Whether the reply ``said`` asks another exercise than the one of ``drawing``,
    so that left there the student would look at one and hear the other. ``since`` is
    what was said of the drawing (``said_of``).

    Only an exercise whole in itself is: a computation, a sequence that is not drawn, or
    a problem told with its own numbers that names none of the drawing's things, unless
    it is announced as another one and has no number of the drawing. A smaller step, a
    story that starts from the drawing and any doubt leave it up: a board that goes blank
    under a question it did help with is worse than an old drawing left for a turn. Equal
    groups told over some others are compared with those (``_are_others``), and a chart is of
    none that are not of its things. Another subject is another exercise too. Over
    a card already solved, with nothing left to find, any of them is another exercise but
    one that goes on from its result or checks it."""
    if _leaves_the_subject(drawing, said):
        return True
    text, begins = _exercise(said, language)
    computation = answers.asked_computation(said, language)
    asked = f"{text} ; {computation or ''}"
    numbers, up = _numbers(asked, language), amounts.up(drawing, language)
    told = up.told(asked, language)
    if not numbers or _STARTS_FROM_IT.search(text):
        return False
    # «2^3 cajas con 5 lápices» are 8 of them, and none of the 3 that were drawn.
    groups = _told_groups(said, powers.as_numbers(text), language)
    if groups is not None:
        new = begins != "" or _NOW_THERE.search(text) is not None
        apart = _are_others(drawing, groups, (*since, said), language, new=new)
        if apart is not None:
            return apart
    if _THE_BOARD.search(text):
        return False
    sought = sequences.asked(said, language)
    terms = _SEQUENCE.search(text) if sought or _ASKS_A_TERM.search(text) else None
    but = _OF_A_FIGURE if begins == "figure" else _OF_A_SEQUENCE if terms else frozenset()
    shown = _things(visuals.text_of(dict(drawing)), but=but)
    announced = begins == "another" and len(numbers) > 1 and not told.known
    others = announced or shown.isdisjoint(_things(text, but=but))
    if groups is not None and drawing.get("kind") in _CHARTS and shown and others:
        # A number in common with a chart of other things is there by chance.
        if isinstance(groups, equal_groups.Sides) or _things(groups.thing):
            return True
    if "^" in asked and others and up.digits:
        # «2⁸ y 2 × 8» names what is drawn too.
        by_chance = computation or not up.told(powers.as_numbers(text), language).known
        if by_chance and not board.has_its_power(drawing, computation or text, language):
            return True
    results = amounts.results(drawing, language)
    if computation and results:
        again = answers.value(computation) in results and (
            told.known or told.new <= _worked_out(up.digits)
        )
        asking_it = "".join(filter(asking.asks, SENTENCE.findall(text)))
        return others and not (
            again or amounts.has_any(f"{asking_it} ; {computation}", results, language)
        )
    if terms and others:
        if not _draws_the_terms(drawing, terms[0], sought, text, language):
            return True
    if not told.new or (len(up.digits) > 1 and up.digits <= numbers) or not others:
        return False
    if begins:
        return begins == "figure" or computation is not None or len(numbers) > 1
    figure = drawing.get("kind") not in board.WRITTEN
    parts = set(_ITS_PARTS.findall(text))
    if up.digits and (groups or equal_groups.told_in(text, language, alone=False)):
        parts -= _PARTS_TOLD
    if figure and parts:
        return False
    talked = told.new & up.told(" ; ".join(since), language).new
    if computation:
        if told.known or talked or told.new <= _worked_out(up.digits):
            return False
        return (figure and not up.digits) or board.gives_way(drawing, computation, language)
    counted = not _NOT_THINGS.issuperset(_COUNTED.findall(text))
    priced = _A_PRICE.search(text) and not _WORKS_IT.search(text)
    if len(numbers) < 2 or not (counted or priced or _ITS_OWN.search(text)):
        return False
    if results:
        # One number in common with what is solved is there by chance.
        return len(told.known) < 2 and not amounts.has_any(text, results, language)
    if (counted or priced) and not (figure or _IN_PARTS.search(text)):
        told = up.told(asked, language, apart=True)
    # A digit of the talk is there by chance; one of the drawing may not be.
    return not told.known and not any(len(number) > 1 for number in talked)


# How many of the last lines are read for the exercise asked last.
LOOKS_BACK = 24
# «¡Eso! Ahora el tuyo», «volvamos a la de antes», and not «vuelve a sumar».
_BACK_TO_IT = re.compile(
    r"\b(?:(?:el|la) (?:tuy[oa]|anterior|de antes|que dejamos)|retom\w+"
    r"|(?:volv\w+|vuelv\w+|regres\w+) (?:al|a (?:el|la|lo|tu|nuestr[oa]|es[ea])|con)"
    r"|yours|your own|(?:go|going|get|getting) back to|back to (?:the|your|our|that)"
    r"|the (?:one before|previous one|earlier one))\b"
)


# «El 6.º», "the 6th": which one it is, and no number of an exercise.
_WHICH_ONE = re.compile(r"\d+(?:\s?\.?[ºª°]|(?:er|r[oa]|d[oa]|t[oa]|m[oa]|v[oa]|st|nd|rd|th)\b)")
_BUT = re.compile(r"\b(?:pero|but)\b")
# «¿Y cuánto da?», and nothing else: the result of what was asked already.
_ONLY_ITS_RESULT = re.compile(
    r"^\W*(?:(?:y|entonces|ahora|a ver|and|so|then|now)\W+)*(?:(?:cuanto|que)(?: te| les| nos)?"
    r" (?:da|dio|dara|sale|salio|es|era|son|queda|quedo)|(?:how much|what) (?:is|was) (?:it|that)"
    r"|(?:how much|what) (?:do|did) you get)(?: (?:todo|en total|al final|entonces|ahora|eso"
    r"|now|then|in all|in total))*\W*$"
)


def solved(
    expression: str, said: Sequence[tuple[bool, str]], language: str, *, posed: str = ""
) -> bool:
    """Whether the tutor told the result of ``expression``, still open, as right, and has
    asked something else since. ``said`` is what was said after the reply that posed
    it, as for ``left_behind``: without that reply, they may be of an exercise before it
    until one asks for it. Not while nothing else is asked, and no more once the tutor asks
    it again or comes back to it. In doubt it is not."""
    worth = answers.value(expression)
    if worth is None:
        return False
    asked, told, over = bool(posed), False, False
    theirs = ""
    for own, line in said[-LOOKS_BACK:]:
        if own:
            theirs = line
            continue
        if not asked:
            asked = _asks_for(line, expression, language)
            continue
        rest = _after_its_result(line, theirs, expression, language)
        told, rest = told or rest is not None, line if rest is None else rest
        if told and _asks_it_again(rest, expression, language):
            told = over = False
        elif told and any(map(asking.asks, SENTENCE.findall(rest))):
            over = True
    return over


def _after_its_result(line: str, theirs: str, expression: str, language: str) -> str | None:
    """What the tutor's ``line`` says after it tells that the result of ``expression`` is
    right, with its number or only praising ``theirs``, which gave it. None when it does
    not."""
    if answers.value(expression) not in claims.numbers_said([line, theirs], language):
        return None
    sentences = SENTENCE.findall(line)
    for at in reversed(range(len(sentences))):
        told = claims.before_it_asks(sentences[at])
        if _tells_it_is_right(told, theirs, expression, language, first=at == 0):
            return sentences[at][len(told) :] + "".join(sentences[at + 1 :])
    return None


def _tells_it_is_right(
    told: str, theirs: str, expression: str, language: str, *, first: bool
) -> bool:
    worth = answers.value(expression)
    if _states_it(told, expression, language):
        return True
    gave_it = "?" not in theirs and worth in _not_denied(theirs, language)
    if not claims.takes(told, str(worth) if first and gave_it else "", language):
        return False
    if worth in claims.numbers_said([expression], language):
        # «¡Muy bien, quitas 3!» is not the result of 6 − 3.
        return False
    if claims.numbers_said([told], language):
        return worth in _not_denied(told, language)
    return gave_it and _BUT.search(plain(told)) is None


def _not_denied(text: str, language: str) -> frozenset[Fraction]:
    """The numbers that ``text`` says, without those it says that it is not."""
    return claims.numbers_said(
        [denials.left_without(answers.in_digits(text, language)[0])], language
    )


def _states_it(sentence: str, expression: str, language: str) -> bool:
    """Whether a sentence says the operation with its result: «9 menos 4 es 5»."""
    if answers.value(expression) not in claims.numbers_said([sentence], language):
        return False
    return any(
        fact.right and claims.same_operation(fact.expression, expression)
        for fact in claims.check(sentence, [], [], language).facts
    )


def _asks_for(line: str, expression: str, language: str) -> bool:
    """Whether the tutor's ``line`` asks for ``expression``, by its operation or with its
    numbers. Not by saying what it comes to."""
    if computation := answers.asked_computation(line, language):
        return answers.value(computation) == answers.value(expression)
    up = claims.numbers_said([expression], language)
    told = _numbers_asked(line, expression, language)
    return told == up or (len(up) > 1 and up <= told)


def _numbers_asked(line: str, expression: str, language: str) -> frozenset[Fraction]:
    kept = (one for one in SENTENCE.findall(line) if not _states_it(one, expression, language))
    return claims.numbers_said([_WHICH_ONE.sub(" ", one) for one in kept], language)


def _asks_it_again(rest: str, expression: str, language: str) -> bool:
    """Whether what the tutor says next asks for ``expression`` again, or comes back to it
    with no number: «volvamos a la de antes», «¿y cuánto da?»."""
    if _asks_for(rest, expression, language):
        return True
    if _numbers_asked(rest, expression, language):
        return False
    last = next(filter(asking.asks, reversed(SENTENCE.findall(rest))), "")
    return bool(_BACK_TO_IT.search(plain(rest)) or _ONLY_ITS_RESULT.search(plain(last)))


def left_behind(
    expression: str,
    said: Sequence[tuple[bool, str]],
    language: str,
    *,
    posed: str = "",
    elsewhere: bool = False,
) -> bool:
    """Whether the tutor asks another exercise than ``expression``, still open: what
    the student answers now is no answer to it. ``said`` is what was said after the
    reply that ``posed`` it, in order, the student's lines marked.

    The last line of the tutor's that tells counts: one that asks another exercise
    (``asks_another``), or comes back to this one, by its numbers or in words.
    «¿Cuántos lados tiene?» tells neither, and goes on with the one before it. A step,
    a hint and any doubt are of the exercise open. ``elsewhere``: the tutor was known to
    be off it already, and other numbers are then enough.

    As in ``said_of``, what is said of the other one is not said of this one; but it is
    back too when the tutor only says so («volvamos a la de antes»).

    It is left too once its result was told right and something else is asked, whatever
    numbers that has (``solved``)."""
    if solved(expression, said, language, posed=posed):
        return True
    drawing = {"kind": "exercise", "lines": [f"{expression} = ?"]}
    up, worth = board.numbers_up(drawing, language), answers.value(expression)
    start, away = max(0, len(said) - LOOKS_BACK), False
    of_it = [posed, *(words for _, words in said[:start])]
    for at, (own, line) in enumerate(said[start:], start):
        if own:
            if not away:
                of_it.append(line)
            continue
        text, begins = _exercise(line, language)
        told = _numbers(text or line, language)
        if told and (told == up or (len(up) > 1 and up <= told)):
            away = False
        elif not told and _BACK_TO_IT.search(plain(line)):
            away = False
        elif elsewhere and told - up:
            away = True
        elif not away:
            since = of_it
            if at > start and said[at - 1][0] and _asked_for(said[at - 1][1], line, up, language):
                since = of_it[:-1]
            computation = answers.asked_computation(line, language)
            if computation and answers.value(computation) == worth:
                # The step that finishes it: 1440 + 252, for 47 × 36.
                pass
            elif (step := columns.asked([line], expression, language)) and step.right:
                # The sum of one of its columns: «5 más 2, más la que llevas», for 58 + 27.
                pass
            elif asks_another(drawing, line, language, since=since) or (
                # «Un cuadrado de lado 6» with 24 ÷ 6 open: a number of it by chance.
                begins == "figure" and told and not _A_FIGURE.search(plain(" ".join(since)))
            ):
                away, of_it = True, since
        if not away:
            of_it.append(line)
    return away


# An operation as a student says it, and no fraction: «47 x 36», «7 por 6».
_SAID_OPERATION = re.compile(
    r"\d\s*(?:[x×*+÷−-]|\s/\s|\b(?:por|mas|menos|entre|times|plus|minus|divided by)\b)\s*\d"
)


def _asked_for(theirs: str, line: str, up: Set[str], language: str) -> bool:
    """Whether the tutor's ``line`` takes up an operation that the student brought and is
    not worked out from the numbers of the exercise ``up``: «mi tarea es 47 x 36» with
    3/4 + 1/8 open, and not «40 por 36 es 1440» with 47 × 36."""
    brought = _numbers(theirs, language)
    return (
        _SAID_OPERATION.search(board.in_digits(plain(theirs), language)) is not None
        and brought.isdisjoint(up | _parts_of(up))
        and not answers.names_other_numbers(line, theirs, language)
    )


def _parts_of(up: Set[str]) -> set[str]:
    """The tens and the ones of each number, and what it is rounded to."""
    parts: set[int] = set()
    for number in (int(each) for each in up if each.isdigit() and 1 < len(each) <= 6):
        digits = str(number)
        parts |= {int(d) * 10**at for at, d in enumerate(reversed(digits))}
        parts |= {round(number, -at) for at in range(1, len(digits) + 1)}
    return {str(part) for part in parts - {0}}


# Words of any comparison or fraction, and of what the tutor says of itself: with them
# alone, a reply is not on a drawing that has them too.
_NO_STORY = frozenset(
    map(
        answers.stem,
        "fraccion fracciones mayor menor mayores menores grande pequeno decimal decimales unidad "
        "unidades decenas centenas bien aule fraction fractions bigger smaller greater larger "
        "less decimals tens ones hundreds right".split(),
    )
)
# «¿Vamos con la 5?», «¿hacemos 3 más?», «¿por qué pusiste 3?»: with one number, no exercise.
_NO_EXERCISE = re.compile(
    r"\b(?:quieres|vamos|seguimos|pasamos|hacemos|probamos|intentamos|list[oa]|por que"
    r"|want to|shall we|should we|ready|why)\b"
)


def heads(
    drawing: Mapping[str, Any], said: str, language: str, *, on_it: bool = False
) -> Literal["away", "on it", ""]:
    """Where the reply ``said`` goes from ``drawing``, one of the exam's whose step is
    over: "away" to something else, or still "on it". "" when it asks nothing with a
    number or a thing of its own, as «¿quieres seguir?», nor of another subject.

    Nothing is left to find there, so what ``asks_another`` keeps in doubt goes: a
    number in common is there by chance, and so is one of its things in a problem with
    its own numbers. ``on_it``: the student did not get it, and is taken through it in
    smaller steps, which may have any number that comes of its own. A problem of other
    things, or one announced as another, is no step."""
    if _leaves_the_subject(drawing, said):
        return "away"
    text, begins = _exercise(said, language)
    if not text:
        text = _LABEL.sub(" ", answers.in_digits(plain(said), language)[0])
        if not _THE_BOARD.search(text):
            return ""
    # «Un lápiz» and «2 lápices» are the same thing.
    own, shown = (
        {thing.replace("z", "c") for thing in _things(each) - _NO_STORY}
        for each in (text, visuals.text_of(dict(drawing)))
    )
    its = own & shown
    counted = not _NOT_THINGS.issuperset(_COUNTED.findall(text))
    of_others = counted and len(_numbers(text, language)) > 1
    if not its and (begins == "another" or of_others):
        on_it = False
    up = amounts.up(drawing, language)
    told = up.told(text, language, as_written=not on_it)
    others = told.new - _worked_out(up.digits) if on_it else told.new
    if not others:
        return "on it" if its or told.known or told.new else ""
    few = bool(told.known) or len(others) == 1
    if on_it:
        return "on it" if few or its else "away"
    if len(others) == 1 and not (told.known or its):
        if _NO_EXERCISE.search(asking.question(text) or ""):
            return ""
    # One with no numbers is gone over with some of the tutor's: «el rojo hizo 9 puntos».
    same_story = few or (not up.digits and len(its) > 1)
    if (its and same_story) or (few and _STARTS_FROM_IT.search(text)):
        return "on it"
    return "away"


def comes_back_to(drawing: Mapping[str, Any], said: str, language: str) -> bool:
    """Whether the reply asks again about the exercise of ``drawing``, which another
    one took off the board: by its own numbers, and in its words."""
    text = _exercise(said, language)[0]
    told = _numbers(text, language)
    if len(told) < 2 or not told <= board.numbers_up(drawing, language):
        return False
    shown = _words(visuals.text_of(dict(drawing)))
    return not shown or not shown.isdisjoint(_words(text))


def shows(
    drawn: Mapping[str, Any] | None,
    said: str,
    language: str,
    *,
    exercise: str = "",
    fresh: bool = False,
) -> Shows:
    """Whether ``drawn``, the tutor's last drawing, shows what it asked last
    in ``said``. ``exercise`` is the one open, for a question that names no
    number of its own («¿Cuánto te sale?»), and ``fresh`` that the drawing went
    up with that same reply. "yes" too when nothing is asked."""
    if _tells_of_another(drawn, said, language):
        return "no"
    computation = answers.asked_computation(said, language)
    question = computation or asking.question(said) or said
    named = _numbers(question, language)
    numbers = named or _numbers(exercise, language)
    if not numbers and not asking.asks(question):
        return "yes"
    if drawn is None:
        return "no" if numbers else "unsure"
    if fresh and computation is None:
        return "yes"
    text = visuals.text_of(dict(drawn))
    up = _numbers(f"{json.dumps(drawn)} ; {text}", language)
    if not named and len(told := _numbers(said, language)) > 1 and told <= up:
        # What leads to the question gives the drawing's own numbers.
        return "yes"
    if not numbers <= up:
        return "no" if computation or (up and numbers.isdisjoint(up)) else "unsure"
    if computation and _writes_another(drawn, computation):
        return "no"
    if numbers and (computation or not named):
        return "yes"
    # The numbers of another problem may all be in a chart: its words are not.
    words = _words(text)
    if words & _words(question) or (numbers and not words):
        return "yes"
    return "unsure"


def _tells_of_another(drawn: Mapping[str, Any] | None, said: str, language: str) -> bool:
    """Whether the tutor told of a drawing that is not the one up: a bar with
    other parts, another time on the clock, or a look at an empty board. Read as
    every reply is before it is said (``backing``)."""
    state = backing.State(
        showing=None if drawn is None else str(drawn["kind"]),
        drawn=drawn,
        screen=True,
        language=language,
        drew=True,
    )
    return any(claim.name in ("look", "drawing") for claim, _ in backing.unbacked(said, state))


def _writes_another(drawn: Mapping[str, Any], computation: str) -> bool:
    """Whether the drawing has computations written and none is the one asked,
    though they have its numbers: 7 × 6 is not 7 + 6."""
    lines = map(powers.written, visuals.lines_of(dict(drawn)))
    written = [line for line in lines if _OPERATION.search(line)]
    asked = answers.value(computation)
    return bool(written) and all(answers.value(line) not in (None, asked) for line in written)


# An operation as a drawing writes it. A fraction is none: "3/4".
_OPERATION = re.compile(r"\d\s*[-−+×x*·÷:^]\s*\d|\d\s+/\s+\d")


def _numbers(text: str, language: str) -> frozenset[str]:
    return frozenset(board.numbers_in(text, language))


# Long words any question may have, whatever it is about.
_OF_ANY_QUESTION = frozenset(
    map(
        answers.stem,
        "cuanto cuantos cuanta cuantas cual cuales como donde cuando quien porque para entre "
        "tiene tienen este esta estos estas esto cada unos unas todo todos toda todas sera seria "
        "puedes crees dime mira ahora aqui pizarra "
        "what which much many does have this that these those there where when with from they "
        "your each every would could think tell look here board".split(),
    )
)


def _words(text: str) -> frozenset[str]:
    """What a text is about: its words of four letters or more, by their stem."""
    stems = {answers.stem(word) for word in re.findall(r"[a-z]{4,}", plain(text))}
    return frozenset(stems - _OF_ANY_QUESTION)
