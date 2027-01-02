"""A power of a number in its one form, "2^8", however it is said or written: «2 elevado a
8», «2 a la octava», «2 al cuadrado», "2 cubed", "2 to the 8th", `2 ** 8`, `2⁸`.

Whatever reads an operation takes it from here: what the tutor asks, what the student says
and what the model writes as an exercise, which goes to the platform in this form too.

Only of a number in digits (``answers.in_digits`` has written those said in words) or of what
is in brackets: never of a letter (``expressions``) nor of a measure, «5 m²». «2 a la octava»
and «2 al cuadrado» may be a place as well, «pasa 2 al cuadrado»: with no «elevado» nor
«potencia» they count only where nothing beside them says so.

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Iterator
from fractions import Fraction
from typing import NamedTuple

# 2^62 is the last power of 2 that the platform holds: a larger exponent is not worked out,
# and «9 elevado a 999999» takes no time.
LARGEST_EXPONENT = 62
LARGEST = 2**63 - 1

_RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹"
_FROM_RAISED = str.maketrans(_RAISED, "0123456789")
_TO_RAISED = str.maketrans("0123456789", _RAISED)
_EXPONENTS = {
    **{"al cuadrado": 2, "squared": 2, "al cubo": 3, "cubed": 3, "uno": 1, "one": 1},
    **{"segunda": 2, "tercera": 3, "cuarta": 4, "quinta": 5, "sexta": 6, "septima": 7},
    **{"octava": 8, "novena": 9, "decima": 10, "second": 2, "third": 3, "fourth": 4},
    **{"fifth": 5, "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10},
}
_IN_WORDS = (
    r"uno|segunda|tercera|cuarta|quinta|sexta|s[eé]ptima|octava|novena|d[eé]cima|"
    r"one|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth"
)
_SAID = re.compile(
    r"(?:(?<![\w.,/^])\d+(?:[.,]\d+)?|\))(?P<power>\s+(?P<raised>elevad[oa]\s+|raised\s+)?"
    r"(?:(?P<named>al\s+cuadrado|al\s+cubo|squared|cubed)"
    r"|(?P<to>a\s+la|to\s+the|al?|to)\s+(?P<before>(?:potencia|power)\s+(?:(?:de|of)\s+)?)?"
    rf"(?P<exponent>\d{{1,9}}(?:st|nd|rd|th)?|{_IN_WORDS})(?P<after>\s+(?:potencia|power))?"
    r"))(?![\w^]|[.,/]\d)",
    re.IGNORECASE,
)
_SIGNED = re.compile(
    r"(?<=[\d)])(?:\s*(?:\*\*|\^)\s*"
    r"(?:(?P<plain>\d{1,9})|\{\s*(?P<braces>\d{1,9})\s*\}|\(\s*(?P<brackets>\d{1,9})\s*\))"
    rf"(?!\w|[.,]\d)|(?P<up>[{_RAISED}]{{1,9}}))"
)
# Something put, given or moved there: «pasa 2 al cuadrado», «le di 2 a la cuarta».
_PLACED = re.compile(
    r"\b(?:les?|di|dio|doy|d[aáeé](?:le|les|n)|da|pon\w*|agreg\w+|a[ñn]ad\w+|s[uú]m\w+|"
    r"junt\w+|arrastr\w+|mueve\w*|mov\w+|pas\w+|llev\w+|quit\w+|toc\w+|reparti\w*|reparte\w*|"
    r"regal\w+|vend\w+|dej\w+|g[ai]ve\w*|put\w*|add\w*|move\w*|drag\w*|take\w*|bring\w*|send\w*|"
    r"go|count\w*|jump\w*)\s+(?:(?:el|la|los|las|otr[oa]s|the|another)\s+)?$",
    re.IGNORECASE,
)
# «De la 2 a la 8», «son las 2 a la 1», "from 2 to the 8th".
_FROM_THERE = re.compile(
    r"\b(?:el|la|los|las|del|desde|from|the|between|(?<!\d\s)entre|(?<!valor\s)(?<!resultado\s)de|"
    r"preguntas?|ejercicios?|problemas?|questions?|exercises?|problems?)\s+$",
    re.IGNORECASE,
)
_IN_ORDER = re.compile(
    r"\b(?:a\s+la|al|to\s+the)\s+(?:primer[ao]?|segund[ao]|[uú]ltim[ao]|first|second|last)\b",
    re.IGNORECASE,
)
# What may come after one: nothing, a mark or what goes on with it. «2 a la cuarta caja» is none.
_GOES_ON = re.compile(
    r"\s*(?:$|[^\w\s]|(?:es|son|ser[ií]an?|da|dan|dar[ií]a|dio|igual|sale|salen|sali[oó]|me|nos|te|"
    r"m[aá]s|menos|por|entre|dividid[oa]|multiplicad[oa]|veces|x|y|o|entonces|creo|no|porque|"
    r"is|are|equals?|makes?|gives?|plus|minus|times|divided|multiplied|over|and|or|so|then|"
    r"because)\b)",
    re.IGNORECASE,
)
_WRITTEN = re.compile(r"(?<=[\d)])\^(\d+)(?![\d^]|[.,]\d)")
_WHOLE = re.compile(r"(?<![\w.,/^])(?P<base>\d{1,9})\^(?P<exponent>\d{1,9})(?![\w/^]|[.,]\d)")
_SPOKEN = {
    "es": {"2": " al cuadrado", "3": " al cubo", "": " elevado a {}"},
    "en": {"2": " squared", "3": " cubed", "": " to the power of {}"},
}


class Power(NamedTuple):
    """What is said after the number, from ``start`` to ``end`` of a text."""

    start: int
    end: int
    exponent: int


def found(text: str) -> Iterator[Power]:
    """Each power in ``text`` that is not in its one form yet, in order."""
    powers = [
        Power(*one.span(), int((one[one.lastgroup or 0]).translate(_FROM_RAISED)))
        for one in _SIGNED.finditer(text)
    ]
    in_order = _IN_ORDER.search(text) is not None
    for one in _SAID.finditer(text):
        exponent = " ".join((one["named"] or one["exponent"]).lower().replace("é", "e").split())
        sure = one["raised"] or one["before"] or one["after"] or exponent in ("squared", "cubed")
        if not sure:
            before = text[max(0, one.start() - 40) : one.start()]
            if _PLACED.search(before) or not _GOES_ON.match(text, one.end()):
                continue
            if not one["named"] and (
                # «De 2 a 8» is none, nor is «3 a la primera y 2 a la cuarta».
                " " not in one["to"].strip() or in_order or _FROM_THERE.search(before)
            ):
                continue
        number = _EXPONENTS.get(exponent)
        number = int(re.sub(r"\D", "", exponent)) if number is None else number
        powers.append(Power(*one.span("power"), number))
    return (
        power for power in sorted(powers) if text[power.start : power.end] != f"^{power.exponent}"
    )


def written(text: str) -> str:
    """``text`` with each of its powers as "2^8", and all the rest as it is."""
    at, pieces = 0, []
    for power in found(text):
        pieces += (text[at : power.start], f"^{power.exponent}")
        at = power.end
    return "".join((*pieces, text[at:]))


def worked_out(base: Fraction, exponent: str) -> Fraction | None:
    """The power, None when it is larger than the platform holds or is no number, 0^0."""
    power = int(exponent) if exponent.isdecimal() and len(exponent) < 4 else LARGEST_EXPONENT + 1
    if power > LARGEST_EXPONENT or not (base or power):
        return None
    value = base**power
    return value if max(abs(value.numerator), value.denominator) <= LARGEST else None


def whole(text: str) -> list[tuple[int, int]]:
    """The base and the exponent of each power of a whole number in ``text``, where each has its
    one form."""
    return [(int(one["base"]), int(one["exponent"])) for one in _WHOLE.finditer(text)]


def as_numbers(text: str) -> str:
    """``text``, with its powers in their one form, and each the number that it comes to: «2^3
    cajas» are 8, and never 3. One past all sizes stays as it is."""

    def number(one: re.Match[str]) -> str:
        worth = worked_out(Fraction(one["base"]), one["exponent"])
        return one.group() if worth is None else str(worth)

    return _WHOLE.sub(number, text)


def aloud(text: str, language: str) -> str:
    """``text`` with its powers in the words that say them: «2 elevado a 8»."""
    says = _SPOKEN[language]
    return _WRITTEN.sub(lambda one: says.get(one[1], says[""]).format(one[1]), text)


def on_the_board(text: str) -> str:
    """``text`` with its powers as they are written by hand: "5 × 2⁸"."""
    return _WRITTEN.sub(lambda one: one[1].translate(_TO_RAISED), text)
