"""What of a child's turn goes to the exercise checker, decided without a model.

The platform's exercise checker owns numeric interpretation. Send a request
for help, a standalone amount in soles, or a number offered as an answer: in
digits as it was written, in words only when it is plainly the answer, as the
number alone in digits (``_said_alone``). A child who works it out aloud and
ends on the exercise's own result ("300 más 48 es 348") has answered it, and
the result goes alone (``_worked_out``); one who ends on any other number is
left to the tutor, so that a doubtful turn never costs a try.
Pass amounts intact so a second count (the céntimos) stays with its unit.
A standalone amount with conflicting units needs clarification before any
attempt is counted. Leave questions, explanations and other uncertain turns
to the tutor in their original context.

``names_other_numbers`` reads the tutor's side: a reply that names numbers
other than the exercise's own, or the values of its steps, asks about another
computation (a worked example, a simpler one, a question of its own), and the
child's next turn answers that, not the exercise.

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass, replace
from fractions import Fraction
from itertools import pairwise
from math import gcd
from typing import Literal

from . import denials, powers

Kind = Literal["help", "answer", "unclear_amount", "left"]

# The longest text the platform takes as an answer.
MAX_SAID_CHARS = 500
# What a request for help is sent as. The platform reads both as "no sé".
HELP_SENT = {"es": "no sé", "en": "I don't know"}


@dataclass(frozen=True)
class Reading:
    """What goes to the checker for one turn: ``said`` is None when nothing
    does. ``restated`` tells whether the child wrote the exercise again."""

    said: str | None
    kind: Kind
    restated: bool


# Written without accents and in lower case, as the platform compares them, on
# whole words. Only what says plainly that the child does not know or does not
# understand, or asks for a hint: "ayuda", "help", "no puedo", "I can't", "no
# me sale" and "no te entiendo" are said of a fright, a sore tummy, a broken
# screen or the tutor's voice as often as of an exercise.
HELP_PHRASES = (
    "no lo se",
    "ni idea",
    "no tengo idea",
    "no tengo ni idea",
    "no entiendo",
    "no lo entiendo",
    "no le entiendo",
    "no comprendo",
    "no lo comprendo",
    "no puedo hacerlo",
    "una pista",
    "i don t know",
    "i dont know",
    "i do not know",
    "don t understand",
    "dont understand",
    "do not understand",
    "don t get it",
    "dont get it",
    "no idea",
    "i can t do it",
    "i cant do it",
    "i cannot do it",
    "a hint",
)
# The phrases as words, longest first.
_HELP = sorted((tuple(phrase.split()) for phrase in HELP_PHRASES), key=len, reverse=True)
# "no sé" counts where it says that: at the end of what is said, or before
# what is not known ("no sé cómo"). Before a verb it is another "se": "no se ve
# bien", "no se escucha", "no se suman los de abajo".
_NO_SE_THEN = frozenset(
    "que como cuanto cuanta cual hacer hacerlo resolverlo nada bien muy todavia aun".split()
)
# Thanks, a wish to do it alone, a question of why, or words about the tutor's
# voice: never a request for help with the exercise, whatever else is said.
_NOT_HELP = (
    "gracias",
    "thanks",
    "thank you",
    "sin ayuda",
    "without help",
    "por que",
    "why",
    "te entiendo",
    "understand you",
)
# What may be said with a request for help, besides it, without making it about
# something else: a few small words, the exercise and its parts, asking for it
# to be explained another way, and the things an explanation is made of. Any
# other word ("miedo", "pantalla", "mamá", "scared", "tummy") leaves the turn
# to the model.
_WITH_HELP = frozenset(
    (
        # Spanish: small words.
        "a al ah ay eh mm mmm uhm um oye profe pues bueno ya aun todavia el la lo los las le "
        "me mi este esta esto eso ese esa aqui de del en con y o pero que como cual cuanto si "
        "no nada bien muy mucho verdad creo porfa porfis por favor perdon otra otro vez un "
        "una algo es son asi se "
        # Spanish: the exercise and doing it.
        "ejercicio problema pregunta operacion cuenta calculo suma resta multiplicacion "
        "division fraccion fracciones paso pasos parte tema tarea hace hago hacer hacerlo "
        "resolver resolverlo empezar seguir "
        # Spanish: explain it another way.
        "explica explicas explicame explicamelo explicarme explicarmelo explicalo explicar "
        "puedes podrias dame das darme ayudas ayudame ayuda ayudar ayudarme muestrame "
        "ensename ensenarme dibuja dibujame dibujo ejemplo ejemplos pista pistas manera "
        "forma idea facil sencillo simple despacio nuevo repite repitelo mejor distinto "
        "diferente vida real cosas objetos pizza pizzas torta chocolate caramelos dulces "
        "figuritas plata dinero soles monedas frutas manzanas galletas "
        # English: small words.
        "i um uh hmm oh ah well so the this that it an at all really still yet sorry "
        "please pls plz and but or just think how what which to do anything here yes ok "
        "okay again me my about of with from in on is "
        # English: the exercise and doing it.
        "exercise problem question sum step steps part homework start "
        # English: explain it another way.
        "explain can could would you give have show draw picture drawing example examples "
        "hint hints another way easier simpler simple easy slowly slower different "
        "differently something idea by help real life like things objects pizza pizzas "
        "cake chocolate sweets candy candies money coins apples fruit cookies stickers"
    ).split()
)
# "más" only as in "más fácil": "no puedo hacerlo más" is not about the exercise.
_MORE_OF = frozenset("facil sencillo simple despacio lento claro".split())
# A question that only asks whether the answer before it is right.
_TAG = re.compile(
    r"[\s,.;:]*(?:¿\s*)?(?:esta bien|verdad|cierto|si|no|es asi|is that right|is it right|"
    r"right|correct|is that correct|ok|okay)\s*\?\s*$"
)
# What only explains an answer, as the platform's judge leaves it out
# (``Reason`` in math-check): from "porque" to the end of its sentence. A point
# inside a number ends none.
_REASON = re.compile(r"\b(?:porque|because|ya\s+que)\b(?:[^.!?…\n]|(?<=[0-9])\.(?=[0-9]))*+[.!…]*")
# A number denied is no answer: "No puede ser 56, porque 3 por 2 es 6". The
# judge would take some of these for one.
_DENIED = re.compile(
    r"\b(?:no\s+(?:(?:me|te|le|nos)\s+)?(?:es|son|eran?|sera|seran|serian?|fue|dan?|dio|salen?|salio|"
    r"quedan?|creo|pueden?|podrian?|deben?|deberian?)|(?:is|are|was|it.?s|that.?s)\s+not|"
    r"(?:isn|aren|wasn).?t|can(?:no|.?)t\s+be|don.?t\s+think)(?:\s+[^\W\d_]+){0,3}\s+$"
)
# What may be said with an answer in words, and nothing else (``_said_alone``):
# any other word may make the number one of something else.
_WITH_ANSWER = {
    "es": frozenset(
        "a ah ahora al bueno creo da dan diria digo dio eh el en entonces es final igual la "
        "listo me mi mm mmm nos oh ok pero pienso profe profesor profesora pues que queda quedan "
        "respuesta resultado sale salen salio seria serian si son total uhm um ver ya".split()
    ),
    "en": frozenset(
        "ah all altogether answer be equals get gives got hmm i in is it makes now oh ok okay "
        "s so teacher that the then think total uh um well would yes".split()
    ),
}
# What may follow an answer in digits and is no unit, besides those.
_AFTER_DIGITS = _WITH_ANSWER["es"].union(
    _WITH_ANSWER["en"],
    "y o no con por como mas sin fue exacto gracias verdad entero enteros and or like my was "
    "please thanks miss whole wholes esta aule maestra maestro senorita supongo seguro puede "
    "left maybe guess sure".split(),
)
# "No, son cuarenta y seis": a no to what was said before.
_NO_FIRST = re.compile(r"^no\s*[,.;]\s*(?=\S)")
# The word after a number, which may name the bottom of a fraction.
_WORD_AFTER = re.compile(r"\s+([^\W\d_]+)")
# A number in digits: a fraction of whole numbers, a decimal with a point or a
# comma, a whole number.
_NUMBER = re.compile(r"[0-9]+\s*/\s*[0-9]+|[0-9]+[.,][0-9]+|[0-9]+")
# One number that takes more than one of those, or a word: "2 y 1/4", "2
# enteros y 1/4", "2 y medio", "7 sobre 8", "12 500".
_LONGER = re.compile(
    r"(?P<whole>[0-9]+)(?:\s+(?:enteros?|wholes?))?(?:\s+(?:y|and))?"
    r"\s+(?P<part>[0-9]+\s*/\s*[0-9]+)"
    r"|(?P<halved>[0-9]+)(?:\s+(?P<thing>[^\W\d_]+))?\s+(?:y\s+medi[oa]|and\s+a\s+half)\b"
    r"|(?P<top>[0-9]+)\s+(?:sobre|over)\s+(?P<bottom>[0-9]+)(?![0-9]|[.,/][0-9])"
    r"|(?P<grouped>[1-9][0-9]{0,2}(?:\s[0-9]{3})+)(?![0-9]|\s*/|[.,][0-9])"
)
_ANSWER = re.compile(rf"(?<![0-9])(?<![0-9][.,/])(?:{_LONGER.pattern})|{_NUMBER.pattern}")
_THOUSANDS = re.compile(r"([1-9][0-9]{0,2})[.,]([0-9]{3})")
_SAID_OR_SIGN = re.compile(r"[^\W\d_]+|[^\w\s]")
# A word, or a mark that ends what is said or a part of it.
_SAID = re.compile(r"[^\W\d_]+|[.,;:!?¡¿…\n]")
_MARKS = frozenset(".,;:!?¡¿…\n")
_NEGATIVE = re.compile(r"(?:-|\bmenos|\bminus)\s*$")
# A number below zero as the judge reads it. "- 5" is 5 to it.
_BELOW_ZERO = re.compile(r"(?:(?<![^\s=])-|(?<!\bal )(?<!\bo )\b(?:menos|minus)\s+)$")
_CALLED_NEGATIVE = re.compile(r"\bnegativ(?:o|a|e)\b")
# A number that is not quite the one said: «casi 32», «32 y algo», «32 or so»,
# «32 y 4 más», «32 negativo» (``not_exactly``). The judge keeps the 32 of most.
_WRITTEN = r"[1-9][0-9]{0,2}(?:\s[0-9]{3})+(?![0-9])|[0-9]+(?:[.,/][0-9]+)*"
_NEAR_IT = re.compile(
    r"(?:\b(?:casi|almost|nearly)(?:\s+(?:son|es|da|dan|it.?s|is))?"
    r"|(?<![0-9]\s)\b(?:(?:mas|menos)\s+de|(?:more|less|fewer)\s+than|menos|minus|negative)"
    r"|\b(?:cerca|alrededor)\s+de|\b(?:unos|unas|aproximadamente|under|about|around|roughly|"
    rf"approximately|close\s+to))\s+(?P<number>{_WRITTEN})"
)
_AND_SOME = re.compile(
    rf"(?<![0-9])(?<![0-9][.,/])(?P<number>{_WRITTEN})(?:"
    r"(?:\s+[^\W\d_]+)?\s+(?:y\s+(?:algo|pico|piquito|tant[oa]s?|un\s+(?:poc|poq|pel)\w*)"
    r"|and\s+(?:some|something|a\s+(?:bit|little))|or\s+(?:so|more|less)"
    r"|o\s+(?:asi|mas|menos)|mas\s+o\s+menos"
    r"|(?:y|con|and|with)\s+(?:(?:me|nos)\s+)?(?:sobran?|resto|remainder)\s+(?:de\s+)?"
    r"(?:[1-9]|un[oa]?\b|one\b)"
    r"|and\s+(?:[1-9][0-9]*|one)\s+left(?:\s+over)?"
    # Only where the turn ends: «32 y 4 más son 36» goes on.
    r"|(?:y|and)\s+[1-9][0-9]*(?:\s+[^\W\d_]+)?\s+(?:mas|more)\W*$"
    r"|(?:o|or)\s+[0-9]+(?:\s+[^\W\d_]+)?\W*$)"
    r"|\s+(?:something|remainder\s+[1-9]|negativ[oae])|\s?-?ish)\b"
)
# The same after a pause, where it ends what they say: «32, y algo», «32... o 33».
# «32, y 4 más son 36» and «32, y algo no entiendo» go on.
_PAUSED = re.compile(
    r"\s*(?:[,;…]|\.{2,})\s*(?=(?:(?:y\s+(?:algo|pico|piquito|tant[oa]s?|medi[oa]|un\s+(?:poc|poq|pel)\w*)"
    r"|and\s+(?:some|something|a\s+(?:bit|little|half)))(?:\s+(?:mas|more))?"
    r"|(?:y|and)\s+(?:[0-9]+/[0-9]+|[1-9][0-9]*(?:\s+[^\W\d_]+)?\s+(?:mas|more))"
    r"|mas\s+o\s+menos|or\s+so|(?:o|or)\s+(?:asi|mas|menos|more|less|[0-9]+(?:\s+[^\W\d_]+)?))"
    r"\s*(?:[.,;:!?…]|$))"
)
_PERCENT = re.compile(r"\s*%|\s+(?:por\s+ciento|per\s?cent)\b")
_OF_PERCENTS = re.compile(r"%|\bpor\s+ciento\b|\bporcentaje|\bper\s?cent")

# What a number is of, when it is no answer (``_of_something_else``): the hour or
# a place on the page ("son las 7", "vamos a la 5"), a floor or a grade, an age.
_THE_BEFORE = re.compile(r"\blas?\s+$")
_AT_BEFORE = re.compile(r"\bat\s+$")
_HOUR_AFTER = re.compile(r"\s*(?:[ap]\.?\s?m\b|o\W?\s?clock\b|de\s+la\s+(?:mañana|tarde|noche)\b)")
_ON_THE_PAGE = re.compile(
    r"\b(?:ejercicio|pregunta|problema|pagina|paso|exercise|question|problem|page|step)\s+$"
)
_WHICH_BEFORE = re.compile(
    r"\b(piso|casa|grado|nivel|numero|floor|house|room|grade|level|number)\s+$"
)
_ORDINAL = re.compile(r"(?:[ºª]|er|r[oa]|d[oa]|t[oa]|m[oa]|v[oa]|st|nd|rd|th)\b")
_I_AM = re.compile(r"\bi(?:\W?m|\s+am)\s+$")
_MINE = re.compile(
    r"\b(?:tengo|tenemos|(?:me|nos)\s+faltan?|(?:i|we)\s+have|(?:i|we)\W?ve\s+got)\s+(?:solo\s+)?$"
)
_UNIT = re.compile(r"\s*([a-zñ]+)")
# The largest whole number and the most decimals the platform reads in an
# exercise: no answer to one goes beyond them.
_LARGEST = powers.LARGEST
_DECIMALS = 6

# What the platform's ``plain`` makes of a text before reading it.
_PLAIN = str.maketrans(
    {
        **dict.fromkeys("áàä", "a"),
        **dict.fromkeys("éèë", "e"),
        **dict.fromkeys("íìï", "i"),
        **dict.fromkeys("óòö", "o"),
        **dict.fromkeys("úùü", "u"),
        **dict.fromkeys("⁄∕", "/"),
        **dict.fromkeys("×·", "*"),
        "÷": ":",
        **dict.fromkeys("−–", "-"),
    }
)

# The words that say a number or a part of one. An article is one only when
# nothing goes with it: "es una".
_ARTICLES = frozenset({"un", "una", "a", "an"})
_SMALL = (
    "cero uno dos tres cuatro cinco seis siete ocho nueve diez zero one two three four five six "
    "seven eight nine ten"
).split()
_LARGE = (
    "once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno "
    "veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve "
    "treinta cuarenta cincuenta sesenta setenta ochenta noventa cien eleven twelve thirteen "
    "fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy "
    "eighty ninety hundred thousand mil doscientos trescientos cuatrocientos quinientos "
    "seiscientos setecientos ochocientos novecientos"
).split()
_CARDINALS = frozenset(_SMALL + _LARGE)
_PARTS = frozenset(
    (
        "medio media mitad mitades tercio tercera cuarto cuarta quinto quinta sexto sexta septimo "
        "septima octavo octava noveno novena decimo decima centesimo half halve third quarter "
        "fourth fifth sixth seventh eighth ninth tenth"
    ).split()
)
# "onceavos", "veinteavos": a number above ten with "avo".
_AVO_STEMS = frozenset(_LARGE)
# The words that point at the answer, and those that may stand between, as the
# platform's judge has them (``MARKERS`` and ``FILLERS`` in math-check's read.rs).
_MARKERS = frozenset(
    "= es son da dan dio dieron sale salen salio salieron queda quedan quedo quedaron igual "
    "resultado respuesta obtuve obtengo entonces creo is its equals makes got gives".split()
)
_FILLERS = frozenset(
    "a al un una el la los las que como de del me te le nos eh mmm um uh pues este it that the "
    "about like just , : ;".split()
)

# How the signs of an exercise may be written again: "3 x 4", "3×4", "3 * 4".
_SIGNS = {
    "+": r"\+",
    **dict.fromkeys("-−–", "[-−–]"),
    **dict.fromkeys("*x×·", "[*x×·]"),
    **dict.fromkeys(":÷", "[:÷]"),
    **dict.fromkeys("/⁄∕", "[/⁄∕]"),
    "(": r"\(",
    ")": r"\)",
    "^": r"\^",
}
_PIECE = re.compile(r"[0-9]+(?:[.,][0-9]+)?|\S")


# Match only a standalone answer. The platform interprets the units and value.
_SOLES = re.compile(
    r"(?:son |es |me salio |la respuesta es )?([a-z0-9 ]+?) (sol|soles)"
    r"(?: (?:(?:con|y) )?([a-z0-9 ]+?)(?: centimos?)?)?"
)
_MIXED_UNITS = re.compile(
    r"(?:son |es |me salio |la respuesta es )?([a-z0-9 ]+?) ([a-z]+) con ([a-z0-9 ]+) ([a-z]+)"
)


# «6 con 30» and «me dan 7 soles con 40», as prices are said, and nothing else. «6 con 3» may
# be 6,30 or 6,03.
_IN_TWO_PARTS = re.compile(
    r"((?:son|es|serian?|cuestan?|salen?|me (?:sale|dan?))? ?)([0-9]{1,3})(?: sol(?:es)?)?"
    r" con ([0-9]{2})(?: centimos)?"
)
_HAS_CENTS = re.compile(r"[0-9][.,][0-9]{2}(?![0-9])")


def _with_its_cents(said: str, expression: str) -> str:
    """``said`` with an amount that is all of it written as one number, «6 con 30» as 6,30,
    when the exercise has prices."""
    if not _HAS_CENTS.search(expression):
        return said
    found = _IN_TWO_PARTS.fullmatch(_plain(in_digits(said, "es")[0]).strip(" .!"))
    return f"{found[1]}{found[2]},{found[3]}" if found else said


def _amount_kind(text: str) -> Kind | None:
    def whole(part: str) -> bool:
        return part.isdecimal() or spoken_integer(part, "es") is not None

    plain = _TAG.sub("", _plain(text)).rstrip(".!").strip()
    if "sol" not in plain and "centimo" not in plain:
        return None
    amount = _SOLES.fullmatch(plain)
    if amount and whole(amount[1]) and (amount[3] is None or whole(amount[3])):
        return "answer"
    if amount and whole(amount[1]) and amount[3] in {"con", "y"}:
        return "unclear_amount"
    # A recognizer can substitute a different noun for "soles". Neither
    # number alone is the student's answer; ask for the amount again.
    mixed = _MIXED_UNITS.fullmatch(plain)
    if (
        mixed
        and (mixed[2] in {"sol", "soles"} or mixed[4] in {"centimo", "centimos"})
        and whole(mixed[1])
        and whole(mixed[3])
    ):
        return "unclear_amount"
    return None


def to_check(
    words: str, expression: str, language: str, asked: str | None = None, last: str = ""
) -> Reading:
    """What of ``words``, a turn that passed every input gate, goes to the
    checker while ``expression`` is the exercise open. ``asked`` is what the
    tutor said of that exercise, None when it is not at hand: a number with a
    unit that is not in it stays with the model. ``last`` is what the tutor
    said just before: a result it said itself is only repeated. A number that they
    deny is none: of «no es 20, es 25» only the 25 is sent, and of «es 25, no 20» too
    when it is right."""
    said = in_digits(words, language)[0]
    if "^" in said:
        # «2 a la octava son 256» is read as 2^8 is, and its 8 is no answer.
        words = said
    if (left := denials.left_without(said)) != said:
        if not _NUMBER.search(left):
            return Reading(None, "left", False)
        words = re.sub(r"[\s,;:.]*;[\s,;:.]*", ", ", left).strip(" ,")
    elif (kept := _kept_right(said, expression, language)) != said:
        words = kept
    reading = _offered(words, expression, language, asked)
    if reading.kind == "left":
        told = f"{asked or ''} {last}"
        if (result := _worked_out(words, expression, language, asked, told)) is not None:
            reading = replace(reading, said=result, kind="answer")
    if reading.kind == "answer":
        number, plain = value(expression), _plain(in_digits(words, language)[0])
        percent = not _OF_PERCENTS.search(_plain(f"{asked or ''} {expression}")) and any(
            _said_value(found)[0] == number and _PERCENT.match(plain, found.end())
            for found in _ANSWER.finditer(plain)
        )
        if percent or number in _not_quite(plain):
            # The judge would take «32 y algo» for 32.
            return replace(reading, said=None, kind="left")
    return reading


# «Es 5, no 12»: the number they take back, after the one they keep.
_NOT_THE_OTHER = re.compile(
    r"(?<=[0-9a-zñ]) ?[,;.]? (?:y )?no (?:los |las )?(?P<denied>[0-9]+(?:[.,/][0-9]+)*)"
    r"(?! ?(?:[-+*/:×÷=]|(?:x|por|m[aá]s|menos|entre)\b))(?: [a-zñ]+)?(?= ?(?:[.,;!]|$))",
    re.IGNORECASE,
)


def _kept_right(said: str, expression: str, language: str) -> str:
    """``said`` without the number that it takes back beside the right one. Any other turn
    as it is: «12, no, 5» is heard the same as «12, no 5», and ends in their answer."""
    if language != "es":
        return said
    said_plainly, exact = " ".join(said.split()), value(expression)
    found = list(_NOT_THE_OTHER.finditer(said_plainly))
    if len(found) != 1 or _value(found[0]["denied"]) == exact:
        return said
    kept = said_plainly[: found[0].start()] + said_plainly[found[0].end() :]
    return kept if exact in _values(kept, language) else said


def _not_quite(plain: str) -> set[Fraction]:
    """The numbers that ``plain`` says with a word that makes them another one."""
    numbers: set[Fraction] = set()
    plain = _PAUSED.sub(" ", plain)
    for pattern in (_NEAR_IT, _AND_SOME):
        for found in pattern.finditer(plain):
            written = re.sub(r"\s", "", found["number"])
            thousands = _THOUSANDS.fullmatch(written)
            numbers.add(value(written))
            numbers.add(Fraction(int(thousands[1] + thousands[2])) if thousands else None)
    return numbers - {None}


def not_exactly(words: str, language: str) -> set[Fraction]:
    """The numbers in ``words`` that are not what they say: 32 in «32 y algo» and
    «casi 32», and in «32 y medio» and «32 over 2», which are another number."""
    plain = _plain(in_digits(words, language)[0])
    said = _PAUSED.sub(" ", plain)
    longer = [found for found in _LONGER.finditer(said) if not found["grouped"]]
    longer = [found["whole"] or found["halved"] or found["top"] for found in longer]
    return _not_quite(plain) | {Fraction(int(whole)) for whole in longer}


def _offered(words: str, expression: str, language: str, asked: str | None) -> Reading:
    """What ``to_check`` sends of a turn that offers one number."""
    exercise = _exercise(expression)
    rest, restated = words, False
    if exercise is not None and (found := exercise.search(words)) is not None:
        rest, restated = f"{words[: found.start()]} {words[found.end() :]}", True
    rest = " ".join(rest.split())
    if language == "es" and exercise is not None and len(rest) <= MAX_SAID_CHARS:
        if kind := _amount_kind(rest):
            return Reading(rest if kind == "answer" else None, kind, restated)
        rest = _with_its_cents(rest, expression)
    if not _NUMBER.search(rest):
        if _asks_for_help(rest):
            return Reading(HELP_SENT[language], "help", restated)
        alone = _said_alone(rest, expression, language, asked) if exercise is not None else None
        return Reading(alone, "answer" if alone else "left", restated)
    if exercise is None:
        # Algebra, or anything else that is not plain arithmetic: its answers
        # are read another way, and the model passes them.
        return Reading(None, "left", restated)
    said = _last_chars(rest)
    # "Son 7 décimos, ¿no? Porque 10 entra en 2 y en 5": the answer is what
    # stands before its reason, whose numbers are none.
    core = _TAG.sub("", _REASON.sub(" ", _TAG.sub("", _plain(said))))
    if "?" in core or "¿" in core:
        return Reading(None, "left", restated)
    numbers = list(_ANSWER.finditer(core))
    if len(numbers) != 1 or _CALLED_NEGATIVE.search(core):
        return Reading(None, "left", restated)
    before, (given, end) = core[: numbers[0].start()], _said_value(numbers[0])
    if _NEGATIVE.search(before):
        # Only where the answer is below zero: elsewhere it is a sign of the
        # working, or "más o menos".
        exact = value(expression)
        if given is None or exact is None or exact >= 0 or not _BELOW_ZERO.search(before):
            return Reading(None, "left", restated)
        given = -given
    # "1.000" may be a thousand to the judge.
    thousands = _THOUSANDS.fullmatch(numbers[0].group())
    own = _own_numbers(expression)
    if (
        given is None
        or given in own
        or (thousands is not None and int(thousands[1] + thousands[2]) in own)
        or _DENIED.search(before)
        or _of_something_else(numbers[0], end, asked, restated)
        or not _is_the_answer(before, core[end:])
    ):
        return Reading(None, "left", restated)
    return Reading(said, "answer", restated)


# What gives a result, right before it, with what may come between: "son 348",
# "eso me da un total de 348", "that makes 348".
_GIVES = re.compile(
    r"(?:\b(?:es|son|seria|serian|sera|seran|dan?|dio|dieron|salen?|salio|salieron|quedan?|quedo"
    r"|quedaron|hacen?|igual|obtuve|obtengo|tengo|resultado|respuesta|entonces|total|is|are|be"
    r"|makes?|made|equals?|gives?|gave|gets?|got|have|answer|it.?s|that.?s)|=)"
    r"(?:[\s,:]+(?:a|al|de|en|igual|total|un|entonces|to|in|all|of|now|ahora))*[\s,:]*$"
)
# Somebody else's result, or one only supposed.
_NOT_THEIRS = re.compile(
    r"\b(?:dicen?|dices|dijo|dijeron|dijiste|decia|pone|says?|said|told|casi|almost|if)\b"
    r"|\bsi\s+(?:me\s+)?(?:es|son|da|dan|sale|salen|fuera)\b[^,.;]*$"
)
# After it, that it is taken back, worked on or doubted.
_TAKEN_BACK = re.compile(
    r"[+*/:=-]|\b(?:no|ni|o|or|not|mas|menos|por|entre|plus|minus|times|over|less|more|pero|but"
    r"|espera|mentira|wait)\b"
)
_SIGN_BETWEEN = re.compile(
    r"[0-9]\s*(?:[+*/:-]|\b(?:mas|menos|por|entre|y|con|plus|minus|times|and)\b)"
    r"\s*(?:los |las |the )?[0-9]"
)


def _worked_out(
    words: str, expression: str, language: str, asked: str | None, told: str
) -> str | None:
    """The exercise's own result, in digits, when it is the last number the
    child says and their words give it as one: "3 metros son 300 y con los 48
    son 348", "treinta y cuatro más doce son cuarenta y seis". Being right, it
    costs no try, and a turn that ends on any other number is None. So is one
    denied, asked, somebody else's or of something else, one the exercise or
    the tutor (``told``) had said, and one with other numbers that have nothing
    to do with the exercise."""
    exact = value(expression)
    if exact is None or exact in _own_numbers(expression):
        return None
    core = _TAG.sub("", _REASON.sub(" ", _TAG.sub("", _plain(_last_chars(words)))))
    if "?" in core or "¿" in core:
        return None
    said = in_digits(core, language)[0]
    numbers = list(_ANSWER.finditer(said))
    if not numbers:
        return None
    number = numbers[-1]
    before, (given, end) = said[: number.start()], _said_value(number)
    if (
        given != exact
        or _GIVES.search(before) is None
        or _DENIED.search(before)
        or _NOT_THEIRS.search(before)
        or _TAKEN_BACK.search(said[end:])
        or _of_something_else(number, end, asked, False)
        or exact in _values(told, language)
    ):
        return None
    others = {_said_value(other)[0] for other in numbers[:-1]}
    if others and others.isdisjoint(_own_numbers(expression)) and not _SIGN_BETWEEN.search(before):
        return None
    return said[number.start() : end]


def _values(text: str, language: str) -> set[Fraction | None]:
    """The numbers a text says, in digits or in words."""
    return {
        _said_value(number)[0] for number in _ANSWER.finditer(in_digits(_plain(text), language)[0])
    }


def _said_alone(text: str, expression: str, language: str, asked: str | None) -> str | None:
    """The answer that ``text``, which holds no digit, says in words, in
    digits: "Creo que son cuarenta y seis" is 46. The platform reads the words
    too; the number goes alone so that it judges the one read here. A wrong
    answer counts as a try, so only a number with nothing beside it but what
    goes with an answer (``_WITH_ANSWER``) and the unit ``asked`` for. None
    for a question, a number denied, two of them or one of the exercise's own;
    and for one that may be the beginning of the right one, cut by a pause that
    ended the turn: "cuarenta" and then "y seis", "siete" and "octavos"."""
    core = _TAG.sub("", _REASON.sub(" ", _TAG.sub("", _plain(text)))).strip()
    said = _NO_FIRST.sub("", in_digits(core, language)[0])
    numbers = list(_NUMBER.finditer(said))
    if len(numbers) != 1 or re.search(r"[?¿]|(?:…|\.\.|[^\w.!)])$", said):
        return None
    before, after = said[: numbers[0].start()], said[numbers[0].end() :]
    given, exact = _value(numbers[0].group()), value(expression)
    unit, whole = _UNIT.match(after), _ANSWER.match(said, numbers[0].start())
    complete = (
        unit is not None
        and _unit(unit[1]) in _units(asked)
        and whole is not None
        and whole.end() == numbers[0].end()
        and not _of_something_else(whole, whole.end(), asked, False)
    )
    if complete and unit is not None:
        # "Son trescientos cuarenta y ocho centímetros": nothing more to come.
        after = after[unit.end() :]
    if (
        given is None
        or exact is None
        or given in _own_numbers(expression)
        or re.search(r"\b(?:el|la|mi|en|al?|the|in)\s+$", before)
        or not _WITH_ANSWER[language].issuperset(_WORD.findall(f"{before} {after}"))
    ):
        return None
    begins = given in (exact.numerator, *(exact // scale for scale in (1, 100, 1000))) or any(
        given % scale == 0 and given < exact < given + scale for scale in (10, 100, 1000)
    )
    return None if given and given != exact and begins and not complete else numbers[0].group()


def _plain(text: str) -> str:
    return text.lower().translate(_PLAIN)


def _exercise(expression: str) -> re.Pattern[str] | None:
    """The exercise as a child may write it again: with any spacing, and its
    signs in any of their forms. None when it is not plain arithmetic."""
    # "6 × 4 = ?" is still 6 × 4, as the platform reads it.
    pieces = _PIECE.findall(re.sub(r"[\s=?]+$", "", powers.written(expression.lower())))
    parts = []
    for index, piece in enumerate(pieces):
        if _is_digits(piece):
            parts.append(re.sub(r"[.,]", "[.,]", piece))
            continue
        if piece not in _SIGNS:
            return None
        if piece == "x" and not (
            0 < index < len(pieces) - 1
            and (_is_digits(pieces[index - 1]) or pieces[index - 1] == ")")
            and (_is_digits(pieces[index + 1]) or pieces[index + 1] == "(")
        ):
            # An unknown, not a sign: "2x + 3 = 11".
            return None
        parts.append(_SIGNS[piece])
    if len(pieces) < 2 or not any(_is_digits(piece) for piece in pieces):
        return None
    body = r"\s*".join(parts)
    return re.compile(rf"(?<![0-9])(?<![0-9][.,]){body}(?![0-9]|[.,][0-9])", re.IGNORECASE)


def _is_digits(piece: str) -> bool:
    return piece[0] in "0123456789"


def _asks_for_help(text: str) -> bool:
    """Whether ``text``, which holds no digit, plainly asks for help with the
    exercise: it says a help phrase, and nothing it says besides goes beyond
    the words that may go with one."""
    said = _SAID.findall(_plain(text))
    words = [token for token in said if token not in _MARKS]
    if any(_is_number_word(word) and word not in _ARTICLES for word in words):
        # A number said in words, an answer perhaps: the model reads it.
        return False
    joined = f" {' '.join(words)} "
    if any(f" {phrase} " in joined for phrase in _NOT_HELP):
        return False
    asked, others, at = False, [], 0
    while at < len(said):
        length = _help_at(said, at)
        if length:
            asked, at = True, at + length
            continue
        token = said[at]
        at += 1
        if token == "mas" and at < len(said) and said[at] in _MORE_OF:
            continue
        if token not in _MARKS:
            others.append(token)
    return asked and all(word in _WITH_HELP for word in others)


def _help_at(said: list[str], at: int) -> int:
    """How many tokens of ``said`` from ``at`` make a help phrase; 0 for none."""
    for phrase in _HELP:
        if tuple(said[at : at + len(phrase)]) == phrase:
            return len(phrase)
    if said[at : at + 2] == ["no", "se"]:
        then = said[at + 2] if at + 2 < len(said) else "."
        if then in _MARKS or then in _NO_SE_THEN:
            return 2
    return 0


def _is_number_word(word: str) -> bool:
    if word in _ARTICLES or word in _CARDINALS or word in _PARTS:
        return True
    singular = word.removesuffix("s")
    if singular in _PARTS:
        return True
    stem = singular.removesuffix("avo")
    return stem != singular and (stem in _AVO_STEMS or f"{stem}e" in _AVO_STEMS)


def _last_chars(text: str) -> str:
    """The last characters the platform takes, from the start of a word."""
    if len(text) <= MAX_SAID_CHARS:
        return text
    cut = text[-MAX_SAID_CHARS:]
    if not text[-MAX_SAID_CHARS - 1].isspace():
        cut = cut.partition(" ")[2]
    return cut.strip()


def _value(written: str) -> Fraction | None:
    """The value of a number in digits, or None when the platform cannot read it."""
    if "/" in written:
        top, bottom = (int(part) for part in written.split("/"))
        if bottom == 0 or max(top, bottom) > _LARGEST:
            return None
        return Fraction(top, bottom)
    whole, _, decimals = written.replace(",", ".").partition(".")
    if int(whole) > _LARGEST or len(decimals) > _DECIMALS:
        return None
    return Fraction(f"{whole}.{decimals}" if decimals else whole)


def _said_value(number: re.Match[str]) -> tuple[Fraction | None, int]:
    """The value of a number that ``_ANSWER`` found in a text and where it ends,
    with the word after it when that names its bottom, in either language: "7
    décimos", as the recognizer writes a fraction said aloud, is 7/10 and not 7."""
    end = number.end()
    if whole := number["whole"] or number["halved"]:
        part = _value(number["part"] or "1/2")
        return (None if part is None else int(whole) + part), end
    if number["top"]:
        return _value(f"{number['top']}/{number['bottom']}"), end
    value = _value(re.sub(r"\s", "", number.group()))
    after = _WORD_AFTER.match(number.string, end)
    if value is None or after is None or not number.group().isdecimal():
        return value, end
    bottom = _part(after[1], "es") or _part(after[1], "en")
    return (value / bottom, after.end()) if bottom else (value, end)


def _own_numbers(expression: str) -> set[Fraction]:
    """The exercise's numbers and their whole parts, and the values of its
    steps: what an explanation of it repeats, or what a child answers to a
    smaller step they were asked ("¿cuánto es 3 por 2?"), so a lone one of
    them is never taken for the answer."""
    own: set[Fraction] = set()
    for written in _NUMBER.findall(powers.written(_plain(expression))):
        value = _value(written)
        if value is not None:
            own.add(value)
        own.update(Fraction(int(whole)) for whole in re.findall(r"[0-9]+", written))
    return own | _steps(expression)


# A value worked out, and its top and bottom when it is a whole number or a
# fraction of whole numbers as written in the exercise.
_Operand = tuple[Fraction, tuple[int, int] | None]


def value(expression: str) -> Fraction | None:
    """The exact value of plain arithmetic written as an exercise is ("47 x
    36", "3/4 - 1/8"), or None when it is anything else."""
    worked = _worked(expression)
    return worked[0] if worked is not None else None


def _steps(expression: str) -> set[Fraction]:
    """The values a child works out on the way to the exercise's answer, the
    answer itself left out: each operation's result (3 × 2 in 25 + 3 × 2); in a
    sum of fractions the product and the least common multiple of the bottoms,
    each top over them and the new top; each power; in a division by a fraction its
    reciprocal, and the product of the tops and of the bottoms. Empty when the
    exercise is not plain arithmetic."""
    worked = _worked(expression)
    return worked[1] if worked is not None else set()


def _worked(expression: str) -> tuple[Fraction, set[Fraction]] | None:
    """The answer of plain arithmetic and the values of its steps (``_steps``)."""
    pieces = _PIECE.findall(re.sub(r"[\s=?]+$", "", powers.written(_plain(expression))))
    steps: set[Fraction] = set()
    at = 0

    def next_is(*signs: str) -> bool:
        return at < len(pieces) and pieces[at] in signs

    def take() -> str:
        nonlocal at
        at += 1
        return pieces[at - 1]

    def operand() -> _Operand:
        base, parts = number()
        if not next_is("^"):
            return base, parts
        take()
        # Of 3/2^2 and 2^3^2 it may be either number.
        value = None if parts and parts[1] != 1 else powers.worked_out(base, take())
        if value is None or next_is("^"):
            raise ValueError("no power")
        steps.add(value)
        return value, (value.numerator, 1) if value.denominator == 1 else None

    def number() -> _Operand:
        nonlocal at
        piece = take()
        if piece == "(":
            value = total()[0]
            if take() != ")":
                raise ValueError("unclosed")
            return value, None
        value = _value(piece) if _is_digits(piece) else None
        if value is None:
            raise ValueError("not a number")
        if not piece.isdigit():
            return value, None
        if pieces[at : at + 1] == ["/"] and pieces[at + 1 : at + 2] and pieces[at + 1].isdigit():
            top, bottom = int(piece), int(pieces[at + 1])
            at += 2
            return Fraction(top, bottom), (top, bottom)
        return value, (int(piece), 1)

    def product() -> _Operand:
        left = operand()
        while next_is("*", "x", ":", "/"):
            sign = take()
            right = operand()
            if sign in ("*", "x"):
                value = left[0] * right[0]
            else:
                value = left[0] / right[0]
                steps.update(_division_steps(left[1], right[1]))
            steps.add(value)
            left = (value, None)
        return left

    def total() -> _Operand:
        left = product()
        while next_is("+", "-"):
            sign = take()
            right = product()
            value = left[0] + right[0] if sign == "+" else left[0] - right[0]
            if left[1] is not None and right[1] is not None:
                steps.update(_fraction_steps(left[1], right[1], sign))
            steps.add(value)
            left = (value, None)
        return left

    try:
        answer = total()[0]
    except (ValueError, IndexError, ZeroDivisionError, RecursionError):
        return None
    if at != len(pieces):
        return None
    return answer, steps - {answer}


def _fraction_steps(left: tuple[int, int], right: tuple[int, int], sign: str) -> set[Fraction]:
    """What a child writes adding or taking away two fractions: the bottoms'
    product and least common multiple, each top over them, and the new top."""
    (a, b), (c, d) = left, right
    if b == d == 1:
        return set()
    steps: set[Fraction] = set()
    for bottom in {b * d, b * d // gcd(b, d)}:
        top_a, top_c = a * (bottom // b), c * (bottom // d)
        steps.update({Fraction(bottom), Fraction(top_a), Fraction(top_c)})
        steps.add(Fraction(top_a + top_c if sign == "+" else top_a - top_c))
    return steps


def _division_steps(left: tuple[int, int] | None, right: tuple[int, int] | None) -> set[Fraction]:
    """What a child writes dividing by a fraction: its reciprocal, and the
    tops and bottoms multiplied across."""
    if right is None or not right[0]:
        return set()
    (c, d) = right
    steps = {Fraction(d, c)}
    if left is not None:
        (a, b) = left
        steps.update({Fraction(a * d), Fraction(b * c)})
    return steps


def _is_the_answer(before: str, after: str) -> bool:
    """Whether the platform's judge takes for the answer the number in digits
    that stands between ``before`` and ``after``, and not one said in words: the
    last one that a word points at ("me salió 46"), or the only one there is.
    In "46 y me dio uno" it is the 1. A number nothing points at is left out
    when an article comes earlier: "tengo una hermana de 9"."""
    words = [_SAID_OR_SIGN.findall(re.sub("['\u2019]", "", part)) for part in (before, after)]
    at_digits = len(words[0])
    said = [*words[0], "0", *words[1], "."]

    def is_number(at: int) -> bool:
        if said[at] in _ARTICLES:
            then = said[at + 1]
            return _is_number_word(then) or (said[at] in ("un", "una") and not then.isalnum())
        return at == at_digits or _is_number_word(said[at])

    pointed = None
    for at, word in enumerate(said):
        if word not in _MARKERS:
            continue
        while said[at] in _MARKERS or (said[at] in _FILLERS and not is_number(at)):
            at += 1
        if is_number(at):
            pointed = at
    if pointed is not None:
        return pointed == at_digits
    return _ARTICLES.isdisjoint(said[: max(at_digits - 1, 0)]) and (
        sum(map(is_number, range(len(said) - 1))) == 1
    )


def stem(word: str) -> str:
    """What "canica" and "canicas", or "niños" and "niñas", have in common."""
    return re.sub(r"(?:[aeo]?s|[aeo])$", "", word.lower())


_AGE = frozenset(map(stem, ("años", "years")))
_TIME = frozenset(map(stem, ("horas", "hours", "times")))
# Units that a child says of something else far more often than in an answer.
_SELDOM_AN_ANSWER = _AGE.union(
    _TIME,
    map(
        stem,
        "meses semanas dias minutos segundos veces grado piso tareas months weeks days minutes "
        "seconds grade floor homework".split(),
    ),
)


# "What is 3 times 4?" asks for no time.
_TIMES_A_SIGN = re.compile(r"(?<!\bmany )\btimes\b")
# How the stem of a measure begins, in either language, and its short form.
_MEASURES = {"centim": "cm", "kilom": "km", "kil": "kg", "met": "m", "gram": "g", "lit": "l"}


def _unit(word: str) -> str:
    """The unit ``word`` names, the same one for "canica" and "canicas" and for
    "centímetros" and "cm"."""
    unit = stem(word)
    return next((short for start, short in _MEASURES.items() if unit.startswith(start)), unit)


def _units(asked: str | None) -> set[str]:
    """What the tutor's words name, as units."""
    return {_unit(word) for word in _WORD.findall(_TIMES_A_SIGN.sub(" ", _plain(asked or "")))}


def _of_something_else(number: re.Match[str], end: int, asked: str | None, restated: bool) -> bool:
    """Whether a ``number`` in a turn, up to ``end``, is of something other than
    the exercise: "tengo 8 años", "espera 5 minutos", "vivo en el piso 3", "me
    faltan 3 tareas", "son las 7". Not when ``asked`` names that same unit: "8
    años" answers "¿cuántos años tiene Ana?". Without ``asked`` only what is
    seldom an answer counts, so "son 46 manzanas" is one."""
    before, written = number.string[: number.start()], number.group()
    after = (number["thing"] or "") + number.string[end:]
    named = _units(asked)
    if _ON_THE_PAGE.search(before) or _I_AM.search(before) or _ORDINAL.match(after):
        return True
    # "The point is at 3/4" is no hour.
    at_an_hour = _AT_BEFORE.search(before) and written.isdecimal() and int(written) <= 24
    if at_an_hour or _THE_BEFORE.search(before) or _HOUR_AFTER.match(after):
        return named.isdisjoint(_TIME)
    which = _WHICH_BEFORE.search(before)
    if which is not None and _unit(which[1]) not in named:
        return True
    found = _UNIT.match(after)
    if found is None or found[1] in _AFTER_DIGITS:
        return False
    unit, mine = _unit(found[1]), _MINE.search(before) is not None
    if unit in named:
        # The tutor may ask of Ana's age, and the child tell their own.
        return mine and unit in _AGE
    # The exercise said again tells what the number is of.
    return mine or unit in _SELDOM_AN_ANSWER or (asked is not None and not restated)


# What the tutor said last -----------------------------------------------------


# How many of a smaller unit one of these is: 3 metros are 300 centímetros.
_HOLDS = {
    **dict.fromkeys(("m", "km", "kg", "g", "l", "cm"), (10, 100, 1000)),
    **{
        stem(word): (many,)
        for words, many in (
            ("horas hours hour minutos minutes minute", 60),
            ("dias days", 24),
            ("semanas weeks", 7),
            ("años docenas years dozens dozen feet foot", 12),
            ("decenas tens ten", 10),
            ("centenas soles sol hundreds dolares dollars", 100),
        )
        for word in words.split()
    },
}


def _in_another_unit(text: str, own: set[Fraction], language: str) -> set[Fraction]:
    """The numbers ``text`` says of a unit that are the exercise's own in
    another: the 3 of "3 metros y 48 centímetros", posed as 300 + 48."""
    found = set()
    said = in_digits(text, language)[0]
    for number in _NUMBER.finditer(said):
        unit, value = _UNIT.match(said, number.end()), _value(number.group())
        # The stem of "más" is no metre.
        known = unit is not None and (unit[1] in _HOLDS or len(stem(unit[1])) > 1)
        for many in _HOLDS.get(_unit(unit[1]), ()) if unit is not None and known else ():
            if value is not None and not own.isdisjoint({value * many, value / many}):
                found.add(value)
    return found


def names_other_numbers(said: str, expression: str, language: str) -> bool:
    """Whether ``said``, what the tutor said and showed since the child's
    last turn, names a number that is neither one of ``expression``'s own
    numbers nor the value of one of its steps. Then it asks about another
    computation (a worked example with other numbers, a simpler one, a
    question of its own), and the child's reply answers that: sent to the
    checker, a number would count as a wrong try at the exercise.

    Numbers in digits count, and so do numbers said in words in the
    session's language, as the tutor says them aloud ("cuarenta y cinco",
    "un cuarto"), a fraction by its bottom number. "Un", "una", "uno" and
    "one" alone do not, nor "los dos" or "las dos": in a tutor's line they
    are an article, "cada uno", "uno parecido" or "both" far more often than
    a number. Nor does one of the exercise's own in another unit: "3 metros y
    48 centímetros" asks for 300 + 48."""
    own = _own_numbers(expression)
    plain = _plain(said)
    own |= _in_another_unit(plain, own, language)
    for written in _NUMBER.findall(plain):
        value = _value(written)
        if value is None or value not in own:
            return True
    words = _WORD.findall(plain)
    return any(Fraction(value) not in own for value in _said_in_words(words, language))


_NOT_SO_MANY = re.compile(
    r"(?P<before>[^.;:!?¿¡\n]*)\b(?:no|not)\s+(?P<number>\d+(?![\d.,/]*\d)|[^\W\d_]+)"
)


def without_the_denied(said: str, expression: str, language: str) -> str:
    """What the tutor said without a number that it only says is not so, next to one of
    ``expression``'s own: the 4 of «son 3 filas, no 4» is what the student had told, and
    asks for nothing else (``names_other_numbers``)."""
    own = _own_numbers(expression)

    def kept(found: re.Match[str]) -> str:
        denies = _values(found["before"], language) & own and _values(found["number"], language)
        return found["before"] if denies else found[0]

    return _NOT_SO_MANY.sub(kept, _plain(said))


def _counted(words: str, first: int, step: int = 1) -> dict[str, int]:
    return {word: first + step * index for index, word in enumerate(words.split())}


_WORD = re.compile(r"[^\W\d_]+")
# Numbers said in words, in each language: the words for 0 to 9, the other
# numbers said in one word below 30 (20 in English), the tens, the hundreds
# (Spanish says each in one word, English says "hundred" after the number),
# and "thousand".
_UNITS = {
    "es": {
        **_counted("cero uno dos tres cuatro cinco seis siete ocho nueve", 0),
        "un": 1,
        "una": 1,
    },
    "en": _counted("zero one two three four five six seven eight nine", 0),
}
_TEENS = {
    "es": {
        **_counted(
            "diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve "
            "veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis "
            "veintisiete veintiocho veintinueve",
            10,
        ),
        "veintiun": 21,
        "veintiuna": 21,
    },
    "en": _counted(
        "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen", 10
    ),
}
_TENS = {
    "es": _counted("treinta cuarenta cincuenta sesenta setenta ochenta noventa", 30, 10),
    "en": _counted("twenty thirty forty fifty sixty seventy eighty ninety", 20, 10),
}
_HUNDREDS = {
    "cien": 100,
    "ciento": 100,
    **{
        f"{stem}{ending}": value
        for stem, value in _counted(
            "doscient trescient cuatrocient quinient seiscient setecient ochocient novecient",
            200,
            100,
        ).items()
        for ending in ("os", "as")
    },
}
_THOUSAND = {"es": "mil", "en": "thousand"}
# The bottom number a fraction's name says: "cuartos" 4, "a third" 3.
_PART_WORDS = {
    "es": {
        **dict.fromkeys(("medio", "media", "mitad"), 2),
        **dict.fromkeys(("tercio", "tercera"), 3),
        **dict.fromkeys(("cuarto", "cuarta"), 4),
        **dict.fromkeys(("quinto", "quinta"), 5),
        **dict.fromkeys(("sexto", "sexta"), 6),
        **dict.fromkeys(("septimo", "septima"), 7),
        **dict.fromkeys(("octavo", "octava"), 8),
        **dict.fromkeys(("noveno", "novena"), 9),
        **dict.fromkeys(("decimo", "decima"), 10),
        "centesimo": 100,
    },
    "en": {
        **dict.fromkeys(("half", "halve"), 2),
        "third": 3,
        **dict.fromkeys(("quarter", "fourth"), 4),
        **_counted("fifth sixth seventh eighth ninth tenth", 5),
    },
}
_NOT_ALONE = {"es": frozenset({"un", "una", "uno"}), "en": frozenset({"one"})}
_BOTH = frozenset({"los", "las"})


def brief_fraction(said: str, language: str) -> Fraction | None:
    """Only a standalone fraction. Leave reasoning, questions and corrections to the tutor."""
    text = _plain(said.strip()).removesuffix(".").strip()
    if re.fullmatch(r"[0-9]{1,3} */ *[0-9]{1,3}", text):
        return _value(text)
    if not (words := re.fullmatch(r"([a-z]+)(?: +|-)([a-z]+)", text)):
        return None
    first, part = words.groups()
    top = 1 if language == "en" and first == "a" else _UNITS[language].get(first)
    bottom = _part(part, language)
    return Fraction(top, bottom) if top is not None and bottom else None


@dataclass(frozen=True)
class Said:
    """A fraction as a text says it: its numbers as said («dos cuartos» is 2
    over 4, not a half), and where it is in the text."""

    top: int
    bottom: int
    start: int
    end: int


def fractions_said(text: str) -> list[Said]:
    """The fractions a text names, in digits ("3/4") or in words in Spanish
    or English ("tres cuartos", "un medio", "la mitad", "two thirds", "a
    half"), in the order said. A part's name alone ("el cuarto", "y media")
    is none. The offsets are into ``text``: ``_plain`` keeps one character
    for each of a text in Spanish or English."""
    plain = _plain(text)
    found = [
        Said(int(digits[1]), int(digits[2]), digits.start(), digits.end())
        for digits in re.finditer(r"\b(\d{1,3}) */ *(\d{1,3})\b", plain)
        if int(digits[2])
    ]
    words = list(_WORD.finditer(plain))
    for at, word in enumerate(words[1:], start=1):
        before = words[at - 1]
        for language in ("es", "en"):
            bottom = _part(word[0], language)
            top = _UNITS[language].get(before[0]) or _TEENS[language].get(before[0])
            if bottom and (
                (before[0] in ("a", "an") and language == "en")
                or (word[0], before[0]) == ("mitad", "la")
            ):
                top = 1
            if bottom and bottom != 100 and top:
                found.append(Said(top, bottom, before.start(), word.end()))
    return sorted(found, key=lambda said: said.start)


def fractions_named(text: str) -> set[Fraction]:
    """The values of the fractions a text names (``fractions_said``): «dos
    cuartos» is a half."""
    return {Fraction(said.top, said.bottom) for said in fractions_said(text)}


def mentions_quantity(text: str, language: str) -> bool:
    if re.search(r"\d", text):
        return True
    return next(_said_in_words(_WORD.findall(_plain(text)), language), None) is not None


def quantities(text: str, language: str) -> int:
    """How many numbers ``text`` says, in digits or in words, as
    ``mentions_quantity`` finds them: "tres cuartos" counts its two words."""
    plain = _plain(text)
    return len(_NUMBER.findall(plain)) + sum(
        1 for _ in _said_in_words(_WORD.findall(plain), language)
    )


def spoken_integer(text: str, language: str) -> int | None:
    """A whole numeric phrase, consuming every word so a unit or equation stays ungraded."""
    words = _plain(text).replace("-", " ").split()
    if not words:
        return None
    number = _number_at(words, 0, language)
    return number[0] if number and number[1] == len(words) else None


# A word, digits, or a mark; a hyphen between letters is a space ("forty-six").
_SPOKEN = re.compile(r"[^\W\d_]+|\d+|[^\w\s]|[\n_]")
_HYPHEN = re.compile(r"(?<=[^\W\d_])-(?=[^\W\d_])")
# What a child may leave between the two halves of a number: "cuarenta... y
# seis", "cuarenta y, este, seis". A dash only before an "y": alone it takes away.
_PAUSES = frozenset(".,;…") | frozenset("este eh ah em mm mmm um uh hmm".split())
_ALSO = frozenset({"y", "and"})
_ONES = frozenset({"uno", "one"})
_SCALES = frozenset({"mil", "hundred", "thousand"})
_OPERATES = frozenset("mas menos por entre plus minus times + - * x".split())
# What stands before a "uno" that is an answer and no pronoun: "es uno", "it's one".
_BEFORE_ONE = frozenset(
    "= es son da dan dio sale salio queda igual resultado is s equals makes gives".split()
)
# "Los dos" are both, "las tres" an hour, and "un veinte" a mark at school.
_BEFORE_NO_NUMBER = frozenset("los las un una".split())
_HALF_ALONE = frozenset({("la", "mitad"), ("es", "la", "mitad"), ("half",)})


@dataclass(frozen=True)
class _Phrase:
    """A number as said, from token ``first`` to ``last``: how it is written
    in digits, "" when it stays as it is, and its value when it is whole."""

    first: int
    last: int
    digits: str
    whole: int | None


def in_digits(text: str, language: str) -> tuple[str, frozenset[int]]:
    """``text`` with the numbers it says in words written in digits, whole
    ones and simple fractions ("cuarenta y seis" 46, "siete octavos" and "7
    octavos" 7/8), and where each of those starts in it. Every other word stays
    as it is, and so does a number that may be another one, or none:

    - "un", "una", "uno" and "one", but for an operand ("uno más dos") and an
      answer alone ("Es uno."); "los dos", "las tres", "un veinte";
    - "por ciento", and a number right beside another: "2 mil", "veinte 5",
      "cuatro veinte";
    - one that may go on after an "y" or a pause ("veinte y cinco",
      "cuarenta... y seis"), or is said again whole ("cuarenta, cuarenta y seis");
    - one of several words over a part, which may be a whole number and a
      fraction ("treinta y dos tercios"), and an ordinal ("twenty fifth").

    "La mitad" is a half only when nothing else is said. A power has its one form here,
    "2^8" for "dos a la octava" (``powers``)."""
    plain = _HYPHEN.sub(" ", _plain(text))
    if len(plain) != len(text):
        return powers.written(text), frozenset()
    tokens = list(_SPOKEN.finditer(plain))
    words = [token.group() for token in tokens]
    numbers: list[_Phrase] = []
    at = 0
    while at < len(words):
        phrase = _phrase(words, at, language)
        if phrase is None:
            at += 1
            continue
        start, end = tokens[phrase.first].start(), tokens[phrase.last].end()
        if re.search(r"\w[.,/]?\Z", plain[max(0, start - 2) : start]) or re.match(
            r"[.,/]?\w", plain[end : end + 2]
        ):
            # Stuck to something else: "4to", "3,5 octavos".
            phrase = replace(phrase, digits="")
        numbers.append(phrase)
        at = phrase.last + 1
    if tuple(word for word in words if word.isalpha()) in _HALF_ALONE:
        first = next(at for at, word in enumerate(words) if word in ("la", "half"))
        numbers = [_Phrase(first, first + (words[first] == "la"), "1/2", None)]
    held = _held(words, numbers, language)
    written: list[str] = []
    starts: list[int] = []
    at = length = 0
    for index, phrase in enumerate(numbers):
        if not phrase.digits or index in held:
            continue
        start = tokens[phrase.first].start()
        length += start - at
        starts.append(length)
        length += len(phrase.digits)
        written += (text[at:start], phrase.digits)
        at = tokens[phrase.last].end()
    said = "".join((*written, text[at:]))
    for power in reversed([*powers.found(said)]):
        said = f"{said[: power.start]}^{power.exponent}{said[power.end :]}"
        gone = power.end - power.start - len(f"^{power.exponent}")
        starts = [
            start if start < power.start else start - gone
            for start in starts
            if not power.start <= start < power.end
        ]
    return said, frozenset(starts)


def _phrase(words: list[str], at: int, language: str) -> _Phrase | None:
    """The number said from ``words[at]``, in digits already or not."""
    word, before = words[at], words[at - 1] if at else ""
    article = language == "en" and word in ("a", "an") and at + 1 < len(words)
    found: tuple[int, int] | None
    if word.isdecimal():
        found = (int(word), 1) if len(word) <= 18 else None
    elif article and words[at + 1] in ("hundred", "thousand"):
        # "A hundred and five": the article is part of it.
        value, used = _number_at(words, at + 1, language) or (0, 0)
        found = value, used + 1
    elif article:
        found = (1, 1) if _part(words[at + 1], language) else None
    else:
        found = _number_at(words, at, language)
    if found is None:
        return None
    value, used = found
    last = at + used - 1
    after = words[last + 1] if last + 1 < len(words) else ""
    beside_digits = before.isdecimal() or (after.isdecimal() and not word.isdecimal())
    apart = beside_digits or before in _BEFORE_NO_NUMBER
    if part := _part(after, language):
        ordinal = language == "en" and value != 1 and not after.endswith("s")
        sure = used == 1 and value < 1000 and not (apart or ordinal)
        return _Phrase(at, last + 1, f"{value}/{part}" if sure else "", None)
    if word.isdecimal():
        return _Phrase(at, last, "", value)
    if used == 1 and (word in _ARTICLES or word in _ONES):
        apart = apart or not _is_one(words, at, language)
    percent = used == 1 and word == "ciento" and before == "por"
    return _Phrase(at, last, "" if apart or percent else str(value), value)


def _is_one(words: list[str], at: int, language: str) -> bool:
    """Whether the "uno" or "one" at ``at`` is a number and no pronoun: an
    operand, or an answer with nothing after it. "Uno por uno" is a way to go
    through things."""

    def number(side: int) -> bool:
        return 0 <= side < len(words) and (
            words[side].isdecimal()
            or (words[side] not in _ARTICLES and _number_at(words, side, language) is not None)
        )

    if words[at] not in _ONES:
        return False
    before = words[at - 1] if at else ""
    after = words[at + 1] if at + 1 < len(words) else ""
    for sign, other in ((before, at - 2), (after, at + 2)):
        if sign in _OPERATES and number(other):
            return not (sign == "por" and words[other] in _ONES)
    return not after[:1].isalnum() and (not before[:1].isalnum() or before in _BEFORE_ONE)


def _held(words: list[str], numbers: list[_Phrase], language: str) -> set[int]:
    """Which of ``numbers`` may be only a part of what was meant: with the one
    beside them ("cuarenta... y seis", "veinte y cinco", "cuarenta, cuarenta
    y seis"), with a part ("siete... octavos") or cut short ("cuarenta y")."""
    held: set[int] = set()
    for index, number in enumerate(numbers):
        at = number.last + 1
        while at < len(words) and words[at] in _PAUSES:
            at += 1
        rest, then = [*words[at : at + 2], "", ""][:2]
        cut = rest in _ALSO and (not then[:1].isalnum() or then in _PAUSES)
        if number.whole and (_part(rest, language) or (cut and number.whole % 10 == 0)):
            held.add(index)
    for index, (one, other) in enumerate(pairwise(numbers)):
        between = set(words[one.last + 1 : other.first])
        if not between <= _PAUSES | _ALSO | ({"-"} if between & _ALSO else set()):
            continue
        if not between and one.digits:
            # "Cuatro veinte" is an amount, and "ocho cuarenta" the end of one
            # number and the start of another: nothing tells which.
            held |= {index, index + 1}
        said, again = words[one.first : one.last + 1], words[other.first : other.last + 1]
        if len(said) < len(again) and said == again[: len(said)]:
            held.add(index)
        if not one.whole or not other.whole:
            continue
        if again[0] in _ARTICLES and not between & _ALSO:
            # "Son veinte, una más que antes": only "veinte y una" may be 21.
            continue
        # "Mil" may multiply what comes before it, or only its first word:
        # "treinta y siete... mil cien", "cuarenta y... cuatro mil".
        begins = other.whole // 1000 or other.whole
        if again[0] in _SCALES or any(
            one.whole % scale == 0 and begins < scale for scale in (10, 100, 1000)
        ):
            held |= {index, index + 1}
    return held


def number_words(language: str, largest: int) -> list[str]:
    """The numbers up to ``largest`` that are said in one word, as the reader
    above keeps them: without accents, the units before the rest. The
    articles are left out: "un" and "una" are in most sentences."""
    tables = (_UNITS, _TEENS, _TENS)
    return [
        word
        for table in tables
        for word, value in table.get(language, {}).items()
        if value <= largest and word not in _ARTICLES
    ]


def _said_in_words(words: list[str], language: str) -> Iterator[int]:
    """The numbers said in ``words``, plain and one word each, in ``language``."""
    at = 0
    while at < len(words):
        found = _number_at(words, at, language)
        if found is None:
            part = _part(words[at], language)
            if part is not None:
                yield part
            at += 1
            continue
        value, used = found
        alone = used == 1 and words[at] in _NOT_ALONE.get(language, ())
        both = used == 1 and words[at] == "dos" and at > 0 and words[at - 1] in _BOTH
        if not alone and not both:
            yield value
        at += used


def _number_at(words: list[str], at: int, language: str) -> tuple[int, int] | None:
    """The whole number said from ``words[at]``, and how many words it took."""
    found = _below_a_thousand(words, at, language)
    taken = found[1] if found is not None else 0
    if words[at + taken : at + taken + 1] != [_THOUSAND.get(language)]:
        return found
    # "dos mil quinientos", "mil", "three thousand".
    rest = _below_a_thousand(words, at + taken + 1, language)
    value = (found[0] if found is not None else 1) * 1000 + (rest[0] if rest else 0)
    return value, taken + 1 + (rest[1] if rest else 0)


def _below_a_thousand(words: list[str], at: int, language: str) -> tuple[int, int] | None:
    if at >= len(words):
        return None
    if language == "es" and words[at] in _HUNDREDS:
        rest = _below_a_hundred(words, at + 1, language)
        return _HUNDREDS[words[at]] + (rest[0] if rest else 0), 1 + (rest[1] if rest else 0)
    found = _below_a_hundred(words, at, language)
    taken = found[1] if found is not None else 0
    if language != "en" or words[at + taken : at + taken + 1] != ["hundred"]:
        return found
    # "two hundred and five", "a hundred" (the article is no number).
    hundreds = (found[0] if found is not None else 1) * 100
    after = at + taken + 1
    rest_at = after + 1 if words[after : after + 1] == ["and"] else after
    rest = _below_a_hundred(words, rest_at, language)
    if rest is None:
        return hundreds, after - at
    return hundreds + rest[0], rest_at + rest[1] - at


def _below_a_hundred(words: list[str], at: int, language: str) -> tuple[int, int] | None:
    if at >= len(words):
        return None
    word, units = words[at], _UNITS.get(language, {})
    tens = _TENS.get(language, {})
    if word in tens:
        # "cuarenta y cinco"; "forty five", or "forty-five" split at its hyphen.
        unit = at + 2 if language == "es" else at + 1
        joined = language != "es" or words[at + 1 : at + 2] == ["y"]
        if joined and unit < len(words) and units.get(words[unit], 0) > 0:
            return tens[word] + units[words[unit]], unit + 1 - at
        return tens[word], 1
    for table in (_TEENS.get(language, {}), units):
        if word in table:
            return table[word], 1
    return None


def _part(word: str, language: str) -> int | None:
    """The bottom number of a fraction named by ``word``: "cuartos" 4,
    "mitades" 2, "doceavos" 12."""
    parts = _PART_WORDS.get(language, {})
    for singular in (word, word.removesuffix("s"), word.removesuffix("es")):
        if singular in parts:
            return parts[singular]
    stem = word.removesuffix("s").removesuffix("avo")
    if language != "es" or stem == word.removesuffix("s"):
        return None
    value = _TEENS["es"].get(stem) or _TEENS["es"].get(f"{stem}e")
    return value if value is not None and value > 10 else None


# What the tutor asks ----------------------------------------------------------

# The operations a question names, in words or signs, as a board writes them.
_ASKED_SIGNS = {
    "es": {
        "mas": "+",
        "menos": "-",
        "por": "×",
        "multiplicado": "×",
        "veces": "×",
        "entre": "÷",
        "dividido": "÷",
    },
    "en": {"plus": "+", "minus": "-", "times": "×", "multiplied": "×", "divided": "÷"},
}
# "Por favor", "por ejemplo", "por cuál empiezas": no operation.
_AFTER_ANOTHER_POR = frozenset(
    "ahora cierto cual donde ejemplo eso favor fin lo que quien supuesto".split()
)
_ASKED_SYMBOLS = {"+": "+", "-": "-", "*": "×", "x": "×", ":": "÷"}
_SIGNS_READ = frozenset("+-×÷")
# "La mitad de 12", "three quarters of 8": a part of a number multiplies it.
_OF = frozenset({"de", "of"})
# A colon divides between two numbers, with a space on each side or on none
# ("18 : 2", "18:2"). Before two figures it is a time ("3:30 más 45"), and with a
# space only after it, it leads to something ("Paso 2: ¿280 más 12?").
_ASKED_PIECE = re.compile(
    r"[0-9]+\^[0-9]+|[0-9]+\s*/\s*[0-9]+|[0-9]+|[+\-*()%^]|(?<=[0-9)]):(?=[0-9(])(?![0-9]{2}(?![0-9]))|"
    r"(?<=[0-9)]\s):(?=\s[0-9(])|[^\W\d_]+"
)
# "¿Qué número va en 15 + ? = 20 + 4?": what is on one side is not what is asked.
_IS_AN_EQUALITY = re.compile(r"^\s*=|=\s*[^\s?¿_…]")
_LEADS_TO_A_QUESTION = re.compile(r".*(?:¿|(?<=\S):\s)", re.DOTALL)
_POINT_WITHIN = re.compile(r"(?<=[0-9])\.(?=[0-9])")
_DOTS_BEFORE_THE_MARK = re.compile(r"\.{2,}(?=\s*\?)")
# What makes a number another one, or groups them: the computation read in that
# sentence is not the one asked ("el doble de 7 más 3", "(3 + 5) × 2"). So does a power
# that is not read.
_CHANGES_A_NUMBER = frozenset(
    "( ) % ^ ² ³ cuadrado cubo elevado doble triple raiz squared cubed double root percent".split()
)
# What stands between the two parts of one amount: "4 con 20", "2 y medio",
# "3 coma 5", "2 metros 50".
_WITHIN_AN_AMOUNT = frozenset(
    "con y coma punto with and point sol soles dolar dolares euro euros peso pesos metro metros "
    "centimetro centimetros kilometro kilometros kilo kilos gramo gramos litro litros hora horas "
    "minuto minutos entero enteros dollar dollars meter meters foot feet pound pounds hour "
    "hours".split()
)
# Possessive (``*+``): neither run ever gives a character back, which finds
# the same questions, since the second run takes all the first one could give
# up. Backtracking, a sentence of 600 characters that is no question took
# 0.3 s of the event loop, growing with the cube of its length.
_ASKED_QUESTION = re.compile(r"[^.!?¿¡]*+¿?[^.!?¿]*+\?++")
_SENTENCES_BEFORE = re.compile(r"[^.!?¡¿:]+")
# The words of a question that asks for an amount, and those that only do in the
# question itself: before it, "da" gives a result.
_ASKS = frozenset("cuanto cuanta cuantos cuantas cual what whats how".split())
_ASKS_AN_AMOUNT = _ASKS | {"da", "makes"}
_RESULT = frozenset("resultado respuesta result answer".split())
_UNKNOWN = _ASKS | frozenset("que un una algo otro otra some a x equis n".split())
_HOW_MANY = frozenset("cuantos cuantas many".split())
_ASIDE = frozenset("si if cuando when usando using contando counting sabiendo knowing".split())
_ON_ITS_RESULT = frozenset("eso esto lo le resultado it that this result".split())
_MORE = frozenset("+ - more less fewer".split())
# «¿Cuánto es 2^3 × 2^4 como una sola potencia?» is 2^7, and no number.
_AS_A_POWER = re.compile(
    r"\b(?:(?:como|en|de|una|sola|misma|a|single|one|same)\s+(?:potencias?|powers?)|exponentes?"
    r"|exponents?)\b",
    re.IGNORECASE,
)
# «¿Cuántas veces se multiplica el 2 en 2^8?» asks for its 8, and «hay 2^3 cajas con 5 lápices
# cada una, ¿cuántos hay?» for what it is only a part of.
_OF_A_POWER = re.compile(
    r"\b(?:cu[aá]nt[oa]s|many|bases?|factor(?:es|s)?|cifras?|d[ií]gitos?|digits?|signific\w+|"
    r"quiere|means?|lee|escrib\w+|repite|writ\w+|read|repeated)\b",
    re.IGNORECASE,
)
# "Un rectángulo de 8 por 2, ¿su perímetro?": that "por" tells the sides.
_AROUND = frozenset("perimetro borde contorno perimeter border".split())
# "Dividido entre", "multiplied by": the second word adds nothing.
_SECOND_WORD = frozenset({"entre", "por", "by"})


def asked_computation(reply: str, language: str) -> str | None:
    """The computation the last question of a tutor's reply asks the student,
    written as on a board ("7 × 6", "1/2 × 12"), when it names one plainly:
    numbers, in digits or in words, with an operation between each two
    ("¿Cuánto es siete por seis?", "What is half of 12?"), in the question, in
    what leads to it ("Siete por seis, ¿cuánto es?") or in the sentence just
    before it ("Next: 18 divided by 2. How many groups?"). It asks for an
    amount ("cuánto", "what", "how") or is the computation alone ("¿Y 7 por
    6?"): "¿Empezamos con 23 por 14?" proposes one and asks nothing yet.
    None for anything else, a story's "how many" among them, when the reply
    goes on to give its result, when what was read is only part of what it
    asks ("4,20 por 5", "-3 + 5"), when it asks an operation of its own on
    what was said before ("¿Y eso por 2?", "¿Cuántos más?"), and when it asks for
    something else of a power than what it comes to (``_OF_A_POWER``)."""
    if "^" in (said := in_digits(reply, language)[0]):
        if _AS_A_POWER.search(said):
            return None
        reply = said
    # Neither "4.20" nor "siete, catorce...?" ends a sentence at its point.
    reply = _DOTS_BEFORE_THE_MARK.sub("…", _POINT_WITHIN.sub(",", reply))
    found = list(_ASKED_QUESTION.finditer(reply))
    if not found:
        return None
    question = found[-1]
    sentence = question.group()
    leads = _LEADS_TO_A_QUESTION.match(sentence)
    lead = leads.group() if leads else ""
    if _IS_AN_EQUALITY.search(sentence[len(lead) :]):
        return None
    led = _asked_pieces(lead, language)
    asks = _asked_pieces(sentence[len(lead) :], language)
    # Every word of the question counts, before a colon too: "¿Probamos con
    # esta: 7 por 8?" proposes it.
    plain = [
        piece
        for piece in _asked_pieces(sentence[sentence.rfind("¿") + 1 :], language)
        if isinstance(piece, str) and piece not in _SIGNS_READ
    ]
    # "¿Resultado?" asks for it, and "¿Su resultado es razonable?" does not.
    amount = not _ASKS_AN_AMOUNT.isdisjoint(plain) or (len(plain) == 1 and plain[0] in _RESULT)
    # "What is 7 times 8: do you know?", and not "Un medio más un cuarto da dos
    # sextos, ¿no?".
    led_to = amount or not _ASKS.isdisjoint(led)
    before = _SENTENCES_BEFORE.findall(reply[: question.start()])
    after = [n for n in _asked_pieces(reply[question.end() :], language) if isinstance(n, Fraction)]
    earlier = _asked_pieces(before[-1], language) if before else []
    for pieces, all_said, asked in (
        (asks, led + asks, amount or len(plain) <= 1),
        (led, led + asks, led_to),
        (earlier, earlier, led_to),
    ):
        named = _named(pieces) if asked else None
        if named is not None:
            expression, operands = named
            # Its result said in the same sentence or after it ("14 más 14 daría
            # 28"): the tutor worked it, and asks something else.
            said = [n for n in all_said if isinstance(n, Fraction)]
            for operand in operands:
                said.remove(operand)
            if "×" in expression and not _AROUND.isdisjoint((*earlier, *led, *asks)):
                return None
            if "^" in expression and _OF_A_POWER.search(sentence):
                return None
            return None if value(expression) in (*said, *after) else expression
        if _operates(pieces) or (pieces is asks and _compares(asks)):
            return None
    return None


def _computations(pieces: list[Fraction | str]) -> Iterator[tuple[int, int]]:
    """Where each computation written out in ``pieces`` (a number, then a sign
    and a number, once or more, or a power alone) starts and ends."""
    at = 0
    while at < len(pieces):
        end = at + 1
        if isinstance(pieces[at], Fraction):
            while pieces[end : end + 1] and pieces[end] in _SIGNS_READ:
                if not any(isinstance(number, Fraction) for number in pieces[end + 1 : end + 2]):
                    break
                end += 2
            if end > at + 1 or isinstance(pieces[at], _Power):
                yield at, end
        at = end


def _written(pieces: list[Fraction | str]) -> str:
    return " ".join(_board(one) if isinstance(one, Fraction) else one for one in pieces)


def _named(pieces: list[Fraction | str]) -> tuple[str, list[Fraction]] | None:
    """The computation in ``pieces`` that is plain arithmetic, and its numbers.
    With another operation around it, none is plain ("¿7 por 8 o 6 por 9?", "25
    más 17 es igual a 17 más cuánto"), but for one that comes after it to the
    same result ("7 por 8, o sea, 8 por 7") or with its own ("7 por 6 si 7 por
    5 es 35")."""
    found = list(_computations(pieces))
    if not found:
        return None
    (start, end), others = found[0], found[1:]
    expression = _written(pieces[start:end])
    if value(expression) is None or _part_of_more(pieces, start, end):
        return None
    rest = pieces[end:]
    for first, last in reversed(others):
        if value(_written(pieces[first:last])) in (value(expression), *pieces[last:]):
            del rest[first - end : last - end]
    # "Si primero haces 25 más 10" is a way to work it out, and "si eso lo
    # multiplicas por 2" is one more step.
    aside = next((at for at, piece in enumerate(rest) if piece in _ASIDE), len(rest))
    if _ON_ITS_RESULT.isdisjoint(rest[aside:]):
        del rest[aside:]
    if _operates(pieces[:start]) or _operates_on(rest):
        return None
    return expression, [one for one in pieces[start:end] if isinstance(one, Fraction)]


def _operates(pieces: list[Fraction | str]) -> bool:
    """Whether a sign stands beside a number: "por 2", "7 más 8", and not "por
    qué" nor "más o menos". A power is an operation alone."""
    return any(isinstance(piece, _Power) for piece in pieces) or any(
        (one in _SIGNS_READ and isinstance(other, Fraction))
        or (other in _SIGNS_READ and isinstance(one, Fraction))
        for one, other in pairwise(pieces)
    )


def _operates_on(pieces: list[Fraction | str]) -> bool:
    """Whether what follows a computation holds another operation: "por 2", "17
    más cuánto". Not "si a 49 le sumas 7 más", a way to work out that one."""
    return any(isinstance(piece, _Power) for piece in pieces) or any(
        sign in _SIGNS_READ and (isinstance(other, Fraction) or other in _UNKNOWN)
        for sign, other in pairwise(pieces)
    )


def _compares(asks: list[Fraction | str]) -> bool:
    """Whether a question asks for more or less than something: "¿cuántos
    más?", "¿cuántas unidades más mide?", "¿da más o menos que 3?". Not
    "¿cuánto es, más o menos?"."""
    return (
        any(
            one in _HOW_MANY and not _MORE.isdisjoint(asks[at + 1 : at + 3])
            for at, one in enumerate(asks)
        )
        or any(
            one in ("cuanto", "cuanta", "much") and more in _MORE for one, more in pairwise(asks)
        )
        or (any(isinstance(one, Fraction) for one in asks) and not _MORE.isdisjoint(asks))
    )


def _part_of_more(pieces: list[Fraction | str], start: int, end: int) -> bool:
    """Whether the computation in ``pieces[start:end]`` is only part of the
    one named: a number of its own goes on beyond it ("4 con 20 por 5", "10
    menos 2,5"), or the operation does ("-3 + 5", "3 más 5, todo por 2")."""

    def up_to_a_number(side: list[Fraction | str]) -> set[str] | None:
        for i, piece in enumerate(side):
            if isinstance(piece, Fraction):
                return set(side[:i])
        return None

    before, after = up_to_a_number(pieces[:start][::-1]), up_to_a_number(pieces[end:])
    return (
        any(piece in _CHANGES_A_NUMBER for piece in pieces if isinstance(piece, str))
        or (start > 0 and pieces[start - 1] in _SIGNS_READ)
        or any(gap is not None and gap <= _WITHIN_AN_AMOUNT for gap in (before, after))
        or bool(after and after & _SIGNS_READ)
    )


class _Power(Fraction):
    """A power worked out, and how it is ``written``: 256 and "2^8"."""

    written: str


def _board(number: Fraction) -> str:
    if isinstance(number, _Power):
        return number.written
    return str(number.numerator) if number.denominator == 1 else str(number)


def _asked_pieces(question: str, language: str) -> list[Fraction | str]:
    """A question as numbers and signs; any other word stays a word, so an
    operation needs a number on each side."""
    words = _ASKED_PIECE.findall(_plain(question))
    pieces: list[Fraction | str] = []
    at = 0
    while at < len(words):
        word = words[at]
        after = words[at + 1] if at + 1 < len(words) else ""
        if word == "por" and after == "ciento":
            pieces.append("%")
            at += 2
            continue
        if word == "por" and after in _AFTER_ANOTHER_POR:
            pieces.append(f"{word} {after}")
            at += 2
            continue
        if "^" in word and word != "^":
            base, _, exponent = word.partition("^")
            worked = powers.worked_out(Fraction(base), exponent)
            power = _Power(worked or 0)
            power.written = word
            # One too large to be worked out is none that is read.
            pieces.append("^" if worked is None else power)
            at += 1
            continue
        if word[0] in "0123456789":
            pieces.append(_value(word.replace(" ", "")) or Fraction(0))
            at += 1
            continue
        if word in _ASKED_SYMBOLS:
            pieces.append(_ASKED_SYMBOLS[word])
            at += 1
            continue
        part = _part(word, language)
        if part:
            # "la mitad", "a quarter": one part of the whole.
            pieces.append(Fraction(1, part))
            at += 1
            continue
        alone = word in _ARTICLES and not _part(after, language)
        number = None if alone else _number_at(words, at, language)
        if number is not None:
            whole, used = number
            below = words[at + used] if at + used < len(words) else ""
            part = _part(below, language)
            if part and whole < part:
                pieces.append(Fraction(whole, part))
                used += 1
            else:
                pieces.append(Fraction(whole))
            at += used
            continue
        previous = pieces[-1] if pieces else None
        if word in _SECOND_WORD and words[at - 1] in (
            "dividido",
            "multiplicado",
            "divided",
            "multiplied",
        ):
            at += 1
            continue
        if word in _OF and isinstance(previous, Fraction) and previous.denominator > 1:
            pieces.append("×")
        else:
            pieces.append(_ASKED_SIGNS.get(language, {}).get(word, word))
        at += 1
    return pieces
