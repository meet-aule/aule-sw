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
from itertools import combinations
from typing import Any, Literal

from . import answers, asking, backing, board, claims, visuals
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
    drawing up: after a rectangle, «ahora uno de 8 por 2» is another."""
    text = _exercise(said, language)[0]
    if figure := _rectangle(text, over):
        return figure
    asked = answers.asked_computation(said, language)
    if not asked or _A_MEASURE.search(text):
        return None
    return {"kind": "exercise", "lines": [f"{asked} = ?"]}


_LENGTH = r"(\d+(?:[.,]\d+)?)\s*(?:(cm|m|km|centimetros?|metros?|centimeters?|meters?)\b\s*)?"
_SIDE = r"(?:(?:de\s+)?(largo|ancho|alto|altura|base|long|wide|high|tall)\b\s*)?"
_SIDES = re.compile(rf"{_LENGTH}{_SIDE}(por|x|×|by|y|and)\s+{_LENGTH}{_SIDE}")
_UPRIGHT = frozenset("alto altura high tall".split())
_ACROSS = frozenset("largo long base".split())
_UNITS = {"centimetro": "cm", "centimeter": "cm", "metro": "m", "meter": "m"}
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


# --- an exercise asked aloud, neither posed nor drawn --------------------------------

_PROBLEM = (
    r"(?:problema|ejercicio|reto|desafio|acertijo|situacion|historia|secuencia|sucesion|serie|"
    r"patron|igualdad|ecuacion|problem|exercise|challenge|puzzle|story|sequence|pattern|equation)"
)
_FIGURE = r"(?:rectangulo|cuadrado|triangulo|terreno|jardin|rectangle|square|triangle|garden)"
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
# The words that begin another exercise, whatever numbers it has.
_BEGINS = {
    "es": re.compile(
        rf"\b(?:otr[oa]|un[oa]?|nuev[oa]|siguiente|proxim[oa])\s+(?:\w+\s+)?{_PROBLEM}\b"
        rf"|\best[ae]\s+{_PROBLEM}\s*:|\bahora\s+est[ae]\s*:"
        rf"|\botr[oa]\s+{_FIGURE}\s*:|\botra cosa\b"
        rf"|\b(?:otr[oa]?|una?)\s+{_FIGURE}\s+(?:\w+\s+){{0,3}}?(?:de|con|tiene|mide)\s+"
        rf"(?:\w+\s+){{0,2}}?\d|{_ONE_MORE['es']}"
    ),
    "en": re.compile(
        rf"\b(?:another|an?|the next|one more)\s+(?:\w+\s+)?{_PROBLEM}\b"
        rf"|\bthis\s+{_PROBLEM}\s*:|\bnow\s+this(?:\s+one)?\s*:"
        rf"|\banother\s+{_FIGURE}\s*:|\bsomething else\b"
        rf"|\b(?:another|an?)\s+(?:\w+\s+)?{_FIGURE}\s+(?:\w+\s+){{0,4}}?\d|{_ONE_MORE['en']}"
    ),
}
# Tells whether they were right, and with which number: no given of what comes next.
_TELLS_IT = re.compile(r"^\W*(?:no|si|casi|son|es|da|dan|yes|it is|that is)\b")
_NOW = re.compile(r"\b(?:ahora|now)\b")
_LABEL = re.compile(
    r"\b(?:pregunta|ejercicio|problema|paso|question|exercise|problem|step)\s+(?:numero\s+)?\d+\b"
)
# What is pointed at on the board itself.
_ON_THE_FIGURE = re.compile(
    r"\b(?:figura|dibujo|barras?|grafico|tabla|recta|eje|lados?|filas?|columnas?|cuadradit[oa]s?|"
    r"cuadrit[oa]s?|bordes?|saltos?|salta[sr]?|pizarra|figure|drawing|bars?|chart|graph|table|axis|"
    r"sides?|rows?|columns?|edges?|jumps?|board)\b"
)
# «48 canicas», «3 kilos»: what a problem counts, and not «6 veces» or «3 octavos».
_COUNTED = re.compile(r"\d\s+(?:de\s+|of\s+)?([a-z]{4,})")
_NOT_THINGS = frozenset(
    "cada entre menos mas veces vez partes lugares pasos unidades decenas centenas iguales igual "
    "cuando desde hasta para como sobre medios tercios cuartos quintos sextos septimos octavos "
    "novenos decimos times minus plus more less from each with into than then equals divided "
    "multiplied places parts steps units tens ones hundreds halves thirds quarters fourths fifths "
    "sixths sevenths eighths ninths tenths".split()
)
_AMOUNT = re.compile(r"\d+(?:[.,]\d+)?")


def _counts_things(text: str) -> bool:
    return not _NOT_THINGS.issuperset(_COUNTED.findall(text))


def _exercise(said: str, language: str) -> tuple[str, bool]:
    """The exercise a reply asks, in plain words and digits: its last question with
    what is told for it, and whether it says that this is another one. "" when it
    asks nothing."""
    text = answers.in_digits(plain(said), language)[0]
    text = _LABEL.sub(" ", text)
    sentences = SENTENCE.findall(text)
    asking_at = [at for at, sentence in enumerate(sentences) if asking.asks(sentence)]
    if not asking_at:
        return "", False
    if begun := list(_BEGINS[language].finditer(text)):
        return text[begun[-1].start() :], True
    first = asking_at[-1]
    while first and first - 1 in asking_at:
        first -= 1
    while first and first - 1 not in asking_at:
        before = sentences[first - 1]
        if _TELLS_IT.search(before) or claims.tells(before, "", language):
            # «Muy bien, son 15, ahora 5 cajas con 7 lápices.»
            _, *rest = _NOW.split(before, maxsplit=1)
            return "".join((*rest, *sentences[first:])), False
        first -= 1
    return "".join(sentences[first:]), False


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


def asks_another(
    drawing: Mapping[str, Any], said: str, language: str, *, since: Sequence[str] = ()
) -> bool:
    """Whether the reply ``said`` asks another exercise than the one of ``drawing``,
    so that left there the student would look at one and hear the other. ``since`` is
    what was said over the drawing.

    It is another when it says so and has a number of its own, or when a problem is
    told whole with numbers that are not of the drawing. A smaller step, a question
    about the drawing, one with no number, and any doubt leave the drawing up."""
    text, begins = _exercise(said, language)
    computation = answers.asked_computation(said, language)
    told = _numbers(f"{text} ; {computation or ''}", language)
    up = board.numbers_up(drawing, language)
    if not told or told <= up or (len(up) > 1 and up <= told):
        return False
    if begins:
        return True
    of_it = up | _numbers(" ; ".join(since), language)
    known = of_it | _worked_out(up)
    figure = drawing.get("kind") not in board.WRITTEN
    if computation and (up or not figure):
        if told <= known:
            return False
        at_hand = " ; ".join(of_it)
        return board.gives_way(drawing, computation, language, at_hand=at_hand, a_step=True)
    if figure and _ON_THE_FIGURE.search(text):
        return False
    if computation:
        return told.isdisjoint(of_it)
    if len(told) < 2:
        return False
    now, shown = _words(text), _words(visuals.text_of(dict(drawing)))
    if _counts_things(text) and now.isdisjoint(shown | _words(" ".join(since))):
        # About other things altogether: a digit in common is there by chance.
        return not any(len(number) > 1 for number in told & of_it)
    if not up:
        return now.isdisjoint(shown)
    return told.isdisjoint(of_it if figure else known)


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
    written = [line for line in visuals.lines_of(dict(drawn)) if _OPERATION.search(line)]
    asked = answers.value(computation)
    return bool(written) and all(answers.value(line) not in (None, asked) for line in written)


# An operation as a drawing writes it. A fraction is none: "3/4".
_OPERATION = re.compile(r"\d\s*[-−+×x*·÷:]\s*\d|\d\s+/\s+\d")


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
