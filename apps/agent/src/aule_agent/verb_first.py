"""A sum told with what they do first: "Sumo 13 y 18 y me da 31", "le quito 5 a 12 y me
da 7", "I took 5 from 12 and got 7". It has no sign, so ``claims`` read none of it.

``with_its_sign`` writes it with its sign, in as many letters, so that it is read as any
other: "Sumo 13  +  18 y me da 31". The numbers in their order, as the words say it:
12 - 5 for both "le quito 5 a 12" and "I took 5 from 12".

Only what they finish: a plan has no result ("sumo 13 y 18"), nor has a question of what
to do. Not what they deny, nor two steps told together. One told in a way that may be of
something else ("13 manzanas y 18 peras", "13 con 18") is read only when it comes out
right: nobody is told wrong by a guess.

It goes once through the numbers of a turn, and each pattern reads only what stands
between two of them: no turn makes it slow, however long.

Pure: no IO, and nothing here logs.
"""

import operator
import re
from functools import reduce
from itertools import pairwise

from . import answers
from .answers import stem

# More numbers than these are no sum that a child tells in one go.
MAX_NUMBERS = 12
# How far before a number what they do may stand.
_NEAR = 80

_WORKED = {"+": operator.add, "-": operator.sub, "*": operator.mul, ":": operator.truediv}
_NUMBER = re.compile(r"(?<![\w.,/])(?:\d+/\d+|\d+(?:[.,]\d+)?)(?![\w/]|[.,]\d)")
_NO_ACCENTS = str.maketrans("áéíóúüÁÉÍÓÚÜ’", "aeiouuaeiouu'")

_VERBS = {
    "+": r"sum(?:o|e|as|amos|ando|ar|aria)|junt(?:o|e|as|amos|ando|ar)|add(?:ed|ing)?",
    "-": r"(?:quit|rest)(?:o|e|as|amos|ando|ar|aria)|(?:take|took|taking)(?: away)?"
    r"|subtract(?:ed|ing)?",
    "*": r"multipli(?:co|que|cas|camos|cando|car)|multipl(?:y|ied|ying)",
    ":": r"divid(?:o|i|es|imos|iendo|ir|e|ed|ing)",
}
# What may stand right before a number: «los 13», «S/ 3,80».
_THE = r"(?:(?:el|los|las|la|the) )?(?:(?:s/|us\$|\$) ?)?"
_COUNT = r"(?:\d|dos|tres|cuatro|two|three|four)"
# «Sumo», «si sumo todo:», right before the first number.
_LIST = {
    sign: re.compile(
        rf"(?<!\w)(?<!\ble )(?<!\bles )(?<!\blo )(?<!\bla )(?:{verbs})"
        r"(?: (?:todos?|todas?|primero|entonces|together|up)){0,2}"
        # «los 2 números, 13 y 18»: how many they are is not one of them.
        rf"(?: (?:los|las|the) {_COUNT} (?P<them>[^\W\d_]+)(?=[:,]))?[:,]? {_THE}$"
    )
    for sign, verbs in _VERBS.items()
    if sign != "-"
}
# What makes a number part of another one, of another operation, or no number that they
# stand by: never what it counts.
_NO_NOUN = (
    "de|del|a|al|con|por|para|entre|sobre|coma|punto|mil|millon|millones|equis|of|out|point"
    "|thousand|million|percent|by|from|to|than|que|y|o|u|e|or|and|so|then|entonces|mas|menos|plus"
    "|minus|times|veces|vez|cada|every|each|doble|triple|mitad|tercios?|cuartos?|medi[oa]s?"
    "|docenas?|decenas?|centenas?|par|pares|dozens?|tens|hundreds|pairs?|double|twice|half|halves"
    "|thirds?|quarters?|luego|despues|otr[oa]s?|another|no|ni|nunca|tampoco|casi|como|not|never"
    "|about|almost|me|te|nos|le|les|i|we|you|it"
)
_NOUN = rf"(?: (?!(?:{_NO_NOUN})(?!\w))(?P<noun>[^\W\d_]+)(?!\w))?"
# What joins two of them, with the noun of the first: «13 y», «13 latas y», «13, ».
_JOINS = {
    "+": r"[,:] (?:(?:y|and|mas|plus) )?| (?:y|and|mas|plus|con) | ?\+ ?",
    "*": r" (?:por|times|by|y|and|x) | ?[x*×·] ?",
    ":": r" (?:entre|por|by) | ?[:÷] ?",
}
_ALL = re.compile(r"(?<!\w)(?:los|las|the) $")
_BETWEEN = {sign: re.compile(rf"{_NOUN}(?P<joint>{joins}){_THE}") for sign, joins in _JOINS.items()}
# «Le quito 5 a 12», "I took 5 from 12": the number it is done to comes last.
_TO_IT = {
    sign: re.compile(rf"(?<!\w)(?:les? )?(?:{verbs}) {_THE}$")
    for sign, verbs in _VERBS.items()
    if sign in "+-"
}
_IT_LAST = {
    "+": re.compile(rf"{_NOUN} (?:al?|to) {_THE}"),
    "-": re.compile(rf"{_NOUN} (?:al?|del?|from|away from) {_THE}"),
}
# «A 12 le quito 5», "from 12 I take 5": or first, where they begin to say it.
_OF_IT = re.compile(
    r"(?:^|[,.;:!?¿¡…]|(?<!\w)(?:y|yo|que|si|porque|entonces|luego|primero|pues|bueno|ya|and|so"
    rf"|then|think|if|because|first) ) ?(?:al?|del?|from|to) {_THE}$"
)
_IT_FIRST = {
    sign: re.compile(rf"{_NOUN},? (?:les? |i |yo )?(?:{verbs}) {_THE}")
    for sign, verbs in _VERBS.items()
    if sign in "+-"
}
# What gives the result: as what they got («y me da»), or as what it is («son»).
_GIVES = re.compile(
    rf"{_NOUN}(?: ?(?:[,:.]|…|\.\.\.))?(?: ?(?:(?P<and>y|and)|entonces|so|then|que)(?!\w))?"
    r" ?(?:al final |en total |todo )?(?:(?P<got>"
    r"(?:a mi )?(?:me|te|nos) (?:dan?|dio|daria|salen?|salio|saldria)"
    r"|(?:(?:me|te|nos) )?(?:quedan?|quedo|quedaron)|obtengo|obtuve"
    r"|(?:to |i |we |you )?get|(?:i |we )?got|it (?:gives|gave) me)"
    r"|(?:(?:el|mi) (?:total|resultado) |(?:la|mi) suma |(?:the|my) (?:total|sum)"
    r" )?(?:(?:es |da )?igual a|es|son|seria|dan?|dio|daria|salen?|salio|suman?|=|equals"
    r"|makes|gives|is|are)|(?:it|that|which)(?:'s| is| makes| gives| equals))"
    r"(?: :)? ?(?:(?:s/|us\$|\$) ?)?"
)
_DIVIDED = re.compile(r"\bdivided(?= (?:the )?$)", re.IGNORECASE)
# What they say that they do not do, or did in the place of something else.
_DENIED = re.compile(
    r"(?<!\w)(?:no|ni|nunca|tampoco|sin|antes de|en (?:vez|lugar) de|not|never|without|before"
    r"|instead of|don'?t|didn'?t|do not|did not)(?!\w)[^,.;:!?¿¡…]*$"
)
# What may be measured with another unit in the same sum: «4 soles y 50 céntimos».
_UNITS = frozenset(
    "sol soles centimo centimos dolar dolares centavo centavos euro euros peso pesos ano anos mes "
    "meses semana semanas dia dias hora horas minuto minutos segundo segundos m cm mm km metro "
    "metros centimetro centimetros milimetro milimetros kilometro kilometros kg g kilo kilos gramo "
    "gramos kilogramo kilogramos l ml litro litros mililitro mililitros dollar dollars cent cents "
    "year years month months week weeks day days hour hours minute minutes min h second seconds "
    "meter meters foot feet inch inches pound pounds ounce ounces gram grams liter liters".split()
)


def with_its_sign(text: str) -> str:
    """``text``, its numbers in digits, as long as it was, with its sign between the
    numbers of each sum they tell by what they do and finish."""
    spoken = re.sub(r"\s", " ", text.translate(_NO_ACCENTS).lower())
    numbers = list(_NUMBER.finditer(spoken))
    if len(numbers) < 3 or len(spoken) != len(text):
        return text
    gaps = [spoken[one.end() : other.start()] for one, other in pairwise(numbers)]
    said = [number[0] for number in numbers]
    first = 0
    while first < len(numbers) - 2:
        before = spoken[max(0, numbers[first].start() - _NEAR) : numbers[first].start()]
        to = first + MAX_NUMBERS
        told = _told(before, gaps[first:to], said[first : to + 1])
        if told is None:
            first += 1
            continue
        sign, order, got = told
        last = first + len(order)
        own = [text[number.start() : number.end()] for number in numbers[first:last]]
        signed = own[order[0]]
        for place, gap in zip(order[1:], gaps[first:], strict=False):
            signed += sign.center(len(gap)) + own[place]
        gives = gaps[last - 1]
        gives = got.rjust(len(gives)) if got and len(gives) > len(got) else "=".center(len(gives))
        opens = text[: numbers[first].start()]
        if sign == ":":
            # "I divided 12 by 4" goes on from no other number, as "36 divided" does.
            opens = _DIVIDED.sub(lambda verb: verb[0][:-1] + " ", opens)
        text = opens + signed + gives + text[numbers[last].start() :]
        first = last
    return text


def _told(before: str, gaps: list[str], said: list[str]) -> tuple[str, list[int], str] | None:
    """The sign of the operation that the first of ``said`` is in, by what stands ``before``
    it and in the ``gaps`` after each; the places of its numbers, as it takes them; and how
    ``claims`` reads what they got, "" when they only say what it is. None when they tell no
    such thing."""
    for sign, opens in _LIST.items():
        begins = opens.search(before)
        if begins is not None and not _DENIED.search(before, 0, begins.start()):
            joined = []
            for gap in gaps:
                if (joins := _BETWEEN[sign].fullmatch(gap)) is None:
                    break
                joined.append(joins)
            gives = _GIVES.fullmatch(gaps[len(joined)]) if len(joined) < len(gaps) else None
            if joined and gives is not None and (sign != ":" or len(joined) == 1):
                if said[0] == str(len(joined)) and _ALL.search(before):
                    # «Los 2, 13 y 18»: they are the next ones.
                    return None
                joints = [joins["joint"].strip() for joins in joined]
                # «9, 5 y 3»; «13 y 18, 3 y 4» may be two steps, and «13 con 18» a price.
                plain = len({*joints}) == 1 or {*joints[:-1]} == {","}
                plain = plain and {"con", ":"}.isdisjoint(joints)
                plain = plain and begins.groupdict()["them"] in (None, "numeros", "numbers")
                order = list(range(len(joined) + 1))
                return _finished(sign, order, joined, gives, said, plain)
    for sign in ("-", "+"):
        for opens, then, order in (
            (_TO_IT[sign], _IT_LAST[sign], [1, 0]),
            (_OF_IT, _IT_FIRST[sign], [0, 1]),
        ):
            begins, joins = opens.search(before), then.fullmatch(gaps[0])
            gives = _GIVES.fullmatch(gaps[1]) if begins and joins and len(gaps) > 1 else None
            if gives is not None and not _DENIED.search(before):
                return _finished(sign, order, [joins], gives, said, True)
    return None


def _finished(
    sign: str,
    order: list[int],
    joined: list[re.Match[str]],
    gives: re.Match[str],
    said: list[str],
    plain: bool,
) -> tuple[str, list[int], str] | None:
    """What ``_told`` tells of a sum with its result. None when it comes out wrong and is not
    ``plain``."""
    nouns = [found["noun"] for found in joined if found["noun"]]
    nouns += [gives["noun"]] if gives["noun"] else []
    values = [answers.value(said[place]) for place in (*order, len(order))]
    kinds = {stem(noun) for noun in nouns}
    measured = not _UNITS.isdisjoint(nouns)
    if (
        None in values
        or (sign == ":" and 0 in values[1:-1])
        or (measured and sign in "+-" and (len(kinds) > 1 or len(nouns) < len(order)))
    ):
        return None
    if reduce(_WORKED[sign], values[:-1]) == values[-1]:
        return sign, order, _as_told(gives)
    listed = [part for number in said[: len(order)] for part in number.split(",")]
    if (
        not plain
        or len(kinds) > 1
        # «1 y 1/2» is one number, and «4,5 y 6» may be three.
        or len({"/" in number for number in said[: len(order)]}) > 1
        or sum(filter(None, map(answers.value, listed))) == values[-1]
    ):
        return None
    return sign, order, _as_told(gives)


def _as_told(gives: re.Match[str]) -> str:
    """How ``claims`` reads what they got: "" when they only say what it is."""
    return ("y me da " if gives["and"] else "me da ") if gives["got"] else ""
