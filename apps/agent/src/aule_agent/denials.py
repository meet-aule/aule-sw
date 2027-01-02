"""A number that the student says it is not: «no es 20», «20 no es», "I don't think it's 20".

It is no result of theirs, right or wrong. Read as one, «no es 20» to «¿cuánto es 4 por 5?»
was marked right. With another one after it, «no es 20, es 25», that one is their answer.

A «no» to what was said before, or to knowing it, denies no number («no, son 20», «no sé,
20»), and a question does not either («¿no es 20?», «son 20, ¿no?»).

Pure: no IO, and nothing here logs.
"""

import re

from .closing import plain

# An amount said in two parts is one: «2 soles con 50 céntimos», "4 dollars and 30 cents".
_IN_TWO = (
    r"\d+(?:\s+[a-z]+)?\s+(?:con|with)\s+\d+(?:\s+(?!es\b|son\b|it\b)[a-z]+)?"
    r"|\d+\s+(?:sol(?:es)?|dollars?|dolar(?:es)?|euros?|pesos?)\s+(?:y|and)\s+\d+"
    r"\s+(?:centimos?|centavos?|cents?)"
)
_NUMBER = rf"(?:{_IN_TWO}|\d+(?:[.,/]\d+)*(?:\s*%|\s+(?:por\s+ciento|percent|mil)\b)?)"
# Not the first number of an operation, nor of an amount that goes on, nor the 4 of «4n».
_ALONE = (
    r"(?![\d.,/]*\d|[a-z]|\s*[-+*/:×÷=−·%]|\s*x\s*\d|\s+(?:\d|de\s+\d|por|mas|menos|entre|dividido|sobre|y\s+medi[oa]"
    r"|plus|minus|times|divided|over|and\s+a\s+half)\b)"
)
# One of its numbers: 3/4 is an operation already, and with one reading alone a long chain of
# them ends soon (``test_patterns_end``).
_OPERAND = _NUMBER.replace("[.,/]", "[.,]")
_AN_OPERATION = (
    rf"(?:{_OPERAND}(?:\s*(?:[-+*/:×÷−·]|por|mas|menos|entre|dividido|plus|minus|times|divided|by))+"
    rf"\s*)+{_OPERAND}\s+"
)
# What is denied, in each language, and what may stand between it and the number.
_IT_IS_NOT = (
    r"(?:no|nunca|tampoco|jamas)\s+(?:(?:me|te|le|nos)\s+)?(?:es|son|eran?|sean?|sera|seran"
    r"|serian?|fue|hay|dan?|dio|salen?|salio|quedan?|puede|pueden|podria|podrian|debe|deben)\s+"
    r"(?:(?:igual|a|al|un|total|de|el|la|ser|dar|resultado|respuesta|exactamente)\s+){0,4}",
    rf"(?:no|tampoco)\s+(?:creo|pienso)\s+(?:que\s+)?(?:{_AN_OPERATION})?"
    r"(?:(?:me|es|son|sean?|serian?|da|den?|de|sale|salga|salgan|igual|a|la|respuesta)\s+){0,4}",
    r"(?:(?:it|that|they)\s*['’]?\s*(?:s|re)|is|are|was)\s+(?:not|never)\s+"
    r"(?:(?:equal|to|a|total|of|the|answer)\s+){0,4}",
    r"(?:(?:is|are|was|does|do|did|ca|could|wo|would)n?\s*['’]?\s*t|cannot|can\s+not|does\s+not"
    r"|do\s+not|could\s+not)\s+(?:(?:be|make|makes|give|equal|equals|to|a|total|of|the|answer)"
    r"\s+){0,4}",
    rf"(?:don\s*['’]?\s*t|do\s+not)\s+(?:think|believe)\s+(?:that\s+)?(?:{_AN_OPERATION})?"
    r"(?:(?:it|that|they|is|are|s|re|be|makes?|gives?|equals?|the|answer)\s*['’]?\s*){0,4}",
    r"(?<!why )(?<!or )not\s+",
)
# The things counted, and another number denied with it: «no es 20 ni 25».
_THINGS = r"(?:\s+(?!es\b|son\b|it\b|sino\b|but\b|pero\b)[a-z]+){0,2}(?=\s*(?:[.,;:!\n]|$))"
_AND_ANOTHER = (
    rf"(?:\s*(?:,\s*)?(?:ni|nor|o|or)\s+(?:(?:es|son|it\s*['’]?\s*s)\s+)?{_NUMBER}{_ALONE})*"
)
_BEFORE_IT = re.compile(
    rf"\b(?:(?:i|it|that|they|eso|creo\s+que)\s+)?(?:{'|'.join(_IT_IS_NOT)}){_NUMBER}{_ALONE}{_AND_ANOTHER}(?:{_THINGS})?"
    r"(?:\s*,?\s*(?:sino|but)\b(?:\s+que\b)?)?"
)
_AFTER_IT = re.compile(
    rf"(?<![\d.,/])(?:(?:es|son|creo\s+que|it\s*['’]?\s*s)\s+)?{_NUMBER}(?:\s+[a-z]+)??"
    r"(?:\s*,?\s+(?:no\s+(?:es|son|da|sale|creo|(?:puede|pueden|podria|podrian)\s+ser)"
    r"|tampoco(?:\s+(?:es|son))?|esta\s+mal|is\s+wrong|is\s*n\s*['’]?\s*t|is\s+not|can\s*['’]?\s*t\s+be|cannot\s+be)"
    r"(?:\s+(?:el|la|resultado|respuesta|correct[oa]|it|right|correct|the|answer)){0,3}"
    r"(?=\s*(?:[.,;:!\n]|$))"
    # «25 no, 20».
    r"|\s+(?:no|not)(?=\s*[.,;:]\s*[^?¿\n]*\d))"
)
# A number said right before the denial, and what makes it doubtful too (``_in_doubt``).
_RIGHT_BEFORE = re.compile(
    rf"(?<![\d.,/])(?:(?:es|son|it\s*['’]?\s*s)\s+)?{_NUMBER}(?![a-z])"
    r"(?:[\s.,;:…-]+(?:no|ah|ay|oh|eh|uy|perdon|espera|digo|wait|sorry|y|pero|and|but))*[\s.,;:…-]*$"
)
_MAY_CORRECT = re.compile(r"no\s+(?:(?:me|te|le|nos)\s+)?(?:es|son|sera|seran|dan?|salen?)\b")
# What the result of an operation comes after: «4 por 5 es 20, no es 25».
_WORKED_OUT = re.compile(r"\d\s*(?:=|es|son|dan?|hacen|is|are|makes?|gives?|equals?)?\s*$")
_DIGITS = re.compile(r"\d+(?:[.,/]\d+)*")
# A number that stands after one of these is the last of an operation: «4 por 5 no es».
_OF_AN_OPERATION = re.compile(
    r"(?:[-+*/:×÷−·]|\b(?:x|por|mas|menos|entre|plus|minus|times|by|over))\s*$"
)
# Where a part of a sentence ends, and how a question starts.
_MARK = re.compile(r"[.,;:!?¡¿\n…]")


def left_without(text: str) -> str:
    """``text``, in digits, with each number that it denies blanked out with the words that
    deny it and the number left in doubt by them, as long as it was: a mark stands in their
    place."""
    said = plain(text)
    if len(said) != len(text):
        return text
    for pattern in (_BEFORE_IT, _AFTER_IT):
        for found in pattern.finditer(said):
            start = found.start()
            if _asked(said, found) or _OF_AN_OPERATION.search(said[:start]):
                continue
            before = _RIGHT_BEFORE.search(said[:start])
            if before is not None and _in_doubt(said, before, found[0]):
                start = before.start()
            text = f"{text[:start]}{';'.ljust(found.end() - start)}{text[found.end() :]}"
        said = plain(text)
    return text


def _in_doubt(said: str, before: re.Match[str], denial: str) -> bool:
    """Whether the number said right before a denial is no clear answer either: «24, ah no
    es 18» may be «ah no, es 18», «13/4 no es 2/3» compares the two and «20, no creo que sea
    20» takes it back. Not the result of an operation that they worked out."""
    first = said[: before.start()]
    if _OF_AN_OPERATION.search(first) or _WORKED_OUT.search(first):
        return False
    return (
        _MAY_CORRECT.match(denial) is not None
        or _MARK.search(_DIGITS.sub("", before[0])) is None
        or not {*_DIGITS.findall(before[0])}.isdisjoint(_DIGITS.findall(denial))
    )


def _asked(said: str, found: re.Match[str]) -> bool:
    """Whether a denial is in a question: «¿no es 20?», "20, isn't it?". Not when only what
    follows it asks: «no es 20, ¿verdad?»."""
    opened = [mark.group() for mark in _MARK.finditer(said, 0, found.start())]
    closes = _MARK.search(said, found.end())
    return (
        bool(opened and opened[-1] == "¿")
        or "¿" in found[0]
        or (closes is not None and closes.group() == "?")
    )
