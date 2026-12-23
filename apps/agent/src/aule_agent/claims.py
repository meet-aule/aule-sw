"""A learner's own arithmetic, verified exactly and without a model.

A child who brings a computation ("40 x 36 es 1440 y 7 x 36 es 152, entonces
47 x 36 = 1592") or answers one the tutor asked aloud ("1440 más 252") has no
exercise registered with the platform's checker: nothing there can judge it,
and a model that judges it alone gets sums wrong. So what they state is worked
out here, with exact rational arithmetic (``answers.value``):

- each result they give for an operation they wrote, right or wrong;
- a number on its own that is the exact result of an operation at hand: one
  they wrote in the last turns, or one the tutor asked and left open.

Everything else is left unjudged, never called wrong: a number that matches
no operation, a quotient given without its remainder, a rounded decimal, a
mixed number, "6 octavos", an amount written with a separator for thousands,
an operation on an amount said in two parts ("4 con 20 por 5"), a number that
goes on into something else ("47 x 36 son 2 multiplicaciones"), but for one so
near the result that it can only be a slip ("40 menos 28 son 14 patas").
A fact holds only the numbers the child said, never a result they did not
give. A wrong one they change for the right one before the turn is over ("son
54, no, 56") is no mistake, and a right one they change is not told as right.

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from fractions import Fraction
from itertools import islice, pairwise

from . import answers

# How many facts one turn tells the model, and how many operations at hand a
# lone number is shown to be the result of.
MAX_FACTS = 6
MAX_MATCHES = 2
# What the platform takes with a child's turn (``sessions.rs``): beyond these
# it refuses the whole report, so a fact that does not fit is left out here.
MAX_REPORTED = 8
MAX_REPORTED_EXPRESSION_CHARS = 120
MAX_REPORTED_SAID_CHARS = 40


@dataclass(frozen=True)
class Fact:
    """One operation and the result the learner gave for it: "47 × 36",
    "1692". ``said`` is theirs, as written, whether it is right or not."""

    expression: str
    said: str
    right: bool


@dataclass(frozen=True)
class Checked:
    """What a turn stated that was verified. ``whole`` says the facts are all
    the turn says in numbers: no result left unjudged, no number on its own
    that matched nothing, none said in words.

    A sum can be right and be no answer: asked what 25 % of 80 is, "25, porque
    20 más 5 son 25" is worked out well and wrong. Code knows what a result
    answers only when an operation was waiting for it before the turn:
    ``awaited`` are the facts that give one its result, and ``direct`` says
    the turn answers what was asked last, and offers no other number as the
    answer. With nothing else in numbers said before, what they wrote is all
    there is to answer."""

    facts: tuple[Fact, ...] = ()
    whole: bool = False
    direct: bool = False
    awaited: tuple[Fact, ...] = ()

    @property
    def right(self) -> bool:
        """Whether every number of the turn was verified, and all were right:
        nothing in it is left for anyone to call wrong."""
        return bool(self.facts) and self.whole and all(fact.right for fact in self.facts)


_NUMBER = r"(?:\d+\s*/\s*\d+|\d+(?:[.,]\d+)?)"
# The signs of an operation and the words that say them aloud, as the checker
# writes each (``answers``), with how it is shown and said.
_SIGNS = {
    "+": "+",
    **dict.fromkeys("-−–", "-"),
    **dict.fromkeys("*×·x", "*"),
    **dict.fromkeys(":÷", ":"),
    **dict.fromkeys(("mas", "plus"), "+"),
    **dict.fromkeys(("menos", "minus"), "-"),
    **dict.fromkeys(("por", "times"), "*"),
    **dict.fromkeys(("entre", "dividido entre", "dividido por", "divided by"), ":"),
}
_SHOWN = {"+": "+", "-": "−", "*": "×", ":": "÷"}
_SPOKEN = {
    "es": {"+": "más", "-": "menos", "*": "por", ":": "entre"},
    "en": {"+": "plus", "-": "minus", "*": "times", ":": "divided by"},
}
_WORD_SIGN = r"m[aá]s|menos|por|entre|dividido\s+(?:entre|por)|plus|minus|times|divided\s+by"
_OPERATOR = rf"(?:[+\-−–*×·:÷x]|\b(?:{_WORD_SIGN})\b)"
_OPERATION = rf"\(?\s*{_NUMBER}\s*\)?(?:\s*{_OPERATOR}\s*\(?\s*{_NUMBER}\s*\)?)+"
# An operation or a number, neither stuck to a letter or to more digits:
# "2x + 3", "4to" and "P4" are not read.
_ITEM = re.compile(
    rf"(?<![\w.,/])(?:(?P<operation>{_OPERATION})|(?P<number>{_NUMBER}))(?![\w/]|[.,]\d)",
    re.IGNORECASE,
)
_PIECE = re.compile(rf"{_NUMBER}|{_WORD_SIGN}|\S", re.IGNORECASE)
# A sign right before an operation (``_cut``). Not ":", which also opens what is
# said next, nor one that starts a sentence.
_SIGN_BEFORE = re.compile(
    rf"(?<=[^\s,.;:!?…])[\s,]*(?:[+*×·÷]|\b(?:{_WORD_SIGN}))\s*$", re.IGNORECASE
)
_NUMBERS = re.compile(_NUMBER)
_NUMBER_ALONE = re.compile(r"-?(?:\d+/\d+|\d+(?:[.,]\d+)?)")
# What stands between an operation and the result given for it, and nothing
# else: "=", "es", "son", "me da", "me sale". A sentence between them ("Estoy
# haciendo 25 + 3 × 2. Me salió 56") is not this: that turn waits for its
# exercise to be posed (``Tutor._checked_after_a_pose``).
_GIVING = (
    r"(?:=|\b(?:(?:me|nos|te|le)\s+)?(?:es\s+igual\s+a|igual\s+a|es|son|da|dan|dio|sale|"
    r"sali[oó]|is|equals|makes|gives))"
)
_GIVES = re.compile(rf"\s*{_GIVING}\s*", re.IGNORECASE)
# A line that starts with a number, after a mark of a list or not, says something
# of its own, but for a result under its "=" ("7 x 8 =", "54, creo", and not "2)
# 40 x 36" nor "2. Suma") and the second half of an operation cut in two.
_STARTS_WITH_A_NUMBER = re.compile(r"\s*[-−–*·•]?\s*\d")
_CUT_AT_RESULT = re.compile(rf"{_GIVING}$", re.IGNORECASE)
_RESULT_BELOW = re.compile(rf"\s*-?{_NUMBER}(?:\s*[.,;!?…]*\s*|,?\s+[^\W\d][^\d]*)")
_CUT_AT_SIGN = re.compile(rf"\d\s*(?:[+*×·÷x]|\b(?:{_WORD_SIGN}))$", re.IGNORECASE)
# These also close a title ("Reto 5:", "3 -"): the line below says its result.
_CUT_AT_MARK = re.compile(r"\d\s*[-−–:]$")
_HALF_BELOW = re.compile(rf"\s*{_NUMBER}\s*{_GIVING}", re.IGNORECASE)
# "1.692" and "1,440" are a thousand and something as often as a decimal.
_THOUSANDS = re.compile(r"(?<!\d)[1-9]\d{0,2}[.,]\d{3}(?!\d)")
# Words after a number that make it part of another amount: "5 de 8", "2 mil".
_GOES_ON = frozenset(
    "de sobre coma punto con mil millon millón millones por of out point thousand million "
    "percent".split()
)
# An amount said in two parts, "4 con 20", "4 soles 20", "2 mil 500", "1 y 1/2":
# the words up to its second part, and those after its first. Either part read
# alone is another number, and would call a right result wrong.
_UNIT = (
    r"(?:sol(?:es)?|d[oó]lar(?:es)?|euros?|pesos?|(?:kil[oó]|cent[ií])?metros?|"
    r"kilo(?:gramo)?s?|gramos?|litros?|horas?|minutos?|enteros?|mil|mill[oó]n(?:es)?|"
    r"dollars?|meters?|f(?:oo|ee)t|pounds?|hours?|thousand|millions?)"
)
_FIRST_PART = re.compile(
    rf"(?<!\w)(?P<number>\w+)(?P<unit>\s+{_UNIT})?"
    r"(?:\s+(?:(?P<joint>con|coma|punto|point)|(?P<also>y|and)))?\s*$",
    re.IGNORECASE,
)
_SECOND_PART = re.compile(
    rf"\s+(?:{_UNIT}(?:\s+(?:con|y|and))?|con|coma|punto|point)\s+\d", re.IGNORECASE
)
_FRACTION = re.compile(r"\d+\s*/")
_WORDS = re.compile(r"[^\W\d_]+")
_BREAK = re.compile(r"[\d.,;:!?¿¡()\n]")
# What may follow a result that is called wrong: the end of what they said, a
# mark, or a word that starts the next thing they say. A noun after it may be
# what the number counts, which is not always the operation's result (``_slip``).
_NEXT = frozenset(
    "y e o entonces pero pues creo verdad cierto no si sí asi así and or so then but "
    "right i".split()
)
# What stands between a number and the one a child puts in its place: words of
# a change of mind ("no", "digo", "me equivoqué"), and others that give a result
# or mean nothing here. Read word by word (``_change_of_mind``).
_MIND = frozenset(
    "perdón perdon digo espera mentira dicho equivoqué equivoque ups oops sorry wait actually "
    "mean".split()
)
_OH = frozenset("ay ah uy eh oh".split())
_AROUND = _OH | frozenset(
    "bueno mejor me nos creo que era eran es son da dan sale salen sería la respuesta "
    "i think it is was s that the answer".split()
)
_MARKS = frozenset(",.;:!…?¿¡-'’")
_BEFORE_ANOTHER = frozenset(",.;:!…")
_WORD_OR_MARK = re.compile(r"[^\W_]+|[^\w\s]")
# How far a noun and what goes with it may go before a change of mind: "14 patas
# de más, no, 12".
_NOUN_WORDS = 4
# A reply that says the answer is not right yet, and one that asks for a
# result again: the two ways a right answer was refused on 2026-11-30.
_DENIES = re.compile(
    r"\b(?:todav[ií]a no|a[uú]n no|no es correct[oa]|no est[aá] bien|incorrect[oa]|est[aá] mal|"
    r"not yet|not quite|incorrect|not right|not correct|is wrong)\b",
    re.IGNORECASE,
)
_ASKS_AGAIN = re.compile(
    r"\b(?:revisa|vuelve a|otra vez|de nuevo|int[eé]ntalo|cu[aá]nto (?:(?:te|les?) )?"
    r"(?:da|sale|es|dio)|qu[eé] te da|check|again|try|how much is|what (?:is|do you get))\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class _Item:
    """An operation or a number as it stands in a text."""

    start: int
    end: int
    # As the checker writes it ("47*36") and as it is shown ("47 × 36").
    key: str
    shown: str
    value: Fraction | None
    operation: bool
    # The number an operation starts with, for a result written on into the
    # next step ("5 x 3 = 15 + 2 = 17").
    first: str = ""


@dataclass(frozen=True)
class _Read:
    """What a text states: the results given for operations, the operations
    left without one, and the numbers that stand on their own. ``instead``
    says where what was changed starts, and where what took its place does."""

    items: tuple[_Item, ...]
    given: tuple[tuple[_Item, _Item], ...]
    asked: tuple[_Item, ...]
    alone: tuple[_Item, ...]
    instead: dict[int, int]


def _item(found: re.Match[str]) -> _Item:
    written = found.group()
    key, shown, first = "", "", ""
    for piece in _PIECE.findall(written):
        sign = _SIGNS.get(" ".join(piece.lower().replace("á", "a").split()))
        if sign is not None:
            key, shown = key + sign, f"{shown} {_SHOWN[sign]} "
        elif piece in "()":
            key, shown = key + piece, shown + piece
        else:
            number = "".join(piece.split())
            first = first or (number if not key else "(")
            key, shown = key + number, shown + number
    value = None if _THOUSANDS.search(written) else answers.value(key)
    return _Item(
        found.start(),
        found.end(),
        key,
        shown.strip(),
        value,
        found["operation"] is not None,
        first.strip("("),
    )


def _joined_before(text: str, start: int, language: str) -> bool:
    """Whether what stands before is part of the amount: a whole number
    before a fraction, a group of thousands, a minus sign, the first part of
    an amount said in two ("4 con 20", "4 soles 20", "veinte 5")."""
    before = text[:start].rstrip()
    if before[-1:].isdigit() or before[-1:] in ("-", "−", "–"):
        return True
    part = _FIRST_PART.search(before)
    if part is None:
        return False
    number, joined = part["number"], part["unit"] or part["joint"]
    if not joined and not part["also"]:
        return answers.mentions_quantity(number, language)
    if not number.isdigit() and answers.spoken_integer(number, language) is None:
        return False
    # "28 y 3 por 2" says two things, and "1 y 1/2" one number.
    return joined is not None or _FRACTION.match(text, start) is not None


def _goes_on(text: str, end: int, language: str) -> bool:
    """Whether a number is only the start of an amount: "3 1/2", "6 octavos",
    "6 y medio", "5 de 8", "20 %", "2 mil", "4 soles 20"."""
    if _SECOND_PART.match(text, end):
        return True
    rest = text[end:]
    if rest.lstrip()[:1].isdigit() or rest.lstrip()[:1] == "%":
        return True
    words = _WORDS.findall(_BREAK.split(rest, maxsplit=1)[0])[:3]
    if not words:
        return False
    return words[0].lower() in _GOES_ON or answers.mentions_quantity(" ".join(words), language)


def _ends_there(text: str, end: int) -> bool:
    """Whether nothing that could change its meaning follows a number."""
    rest = text[end:].lstrip()
    word = _WORDS.match(rest)
    return not rest or (word.group().lower() in _NEXT if word else not rest[0].isalnum())


def _known(item: _Item, text: str, language: str) -> _Item:
    """``item`` as it stands, or with no value when it is an operation on part
    of an amount: "4 con 20 por 5" is no 20 × 5, nor "10 menos 4 con 20" 10 − 4."""
    if item.operation and (
        _joined_before(text, item.start, language) or _SECOND_PART.match(text, item.end)
    ):
        return replace(item, value=None)
    return item


def _lines_apart(text: str) -> str:
    """``text``, as long as it was, with no line's numbers going on into those
    of the next: not the "5" of "Reto 5" into the "40 x 36" under it."""
    apart, above = "", ""
    for line in text.split("\n"):
        own = _STARTS_WITH_A_NUMBER.match(line) and not (
            (_CUT_AT_RESULT.search(above) and _RESULT_BELOW.fullmatch(line))
            or (_CUT_AT_SIGN.search(above) and line.lstrip()[0].isdigit())
            or (_CUT_AT_MARK.search(above) and _HALF_BELOW.match(line))
        )
        apart += (";" if own else " ") + line
        above = line.rstrip() or above
    return apart[1:]


def _same(one: _Item, other: _Item) -> bool:
    """Whether two operations are one, with its numbers in any order."""
    return one.value == other.value and (
        sorted(_NUMBERS.findall(one.key)) == sorted(_NUMBERS.findall(other.key))
    )


def _change_of_mind(text: str, start: int) -> int | None:
    """Where the change of mind that follows a number ends: "no, espera, son "
    in "54, no, espera, son 56". None when there is none. A "no" is one before
    a mark or beside another word of it, and not when it goes on into what
    follows: "son 54, no 56" may well insist on the first."""
    changed, word = False, ""
    found = _WORD_OR_MARK.search(text, start)
    while found is not None:
        piece = found.group().lower()
        after = _WORD_OR_MARK.search(text, found.end())
        if piece in _MIND:
            changed = True
        elif piece == "no":
            then = after.group().lower() if after else ""
            if not (changed or word in _OH or then == "no" or then in _MIND | _BEFORE_ANOTHER):
                return None
            changed = True
        elif piece not in _AROUND and piece not in _MARKS:
            return found.start() if changed else None
        word = word if piece in _MARKS else piece
        found = after
    return None


def _read(text: str, language: str, at_hand: Sequence[_Item] = ()) -> _Read:
    text = _lines_apart(text)
    items = tuple(_known(_item(found), text, language) for found in _ITEM.finditer(text))
    # Two numbers that answer two operations are two answers: "56. Espera, 12".
    asked_for = {item.value for item in (*at_hand, *items) if item.operation}
    changes = {
        one.start: other
        for one, other in pairwise(items)
        if not one.operation
        and not other.operation
        and (one.value == other.value or not {one.value, other.value} <= asked_for)
        and _change_of_mind(text, one.end) == other.start
    }
    # "Espera, 12 cajas" is about something else.
    instead = {
        start: other.start for start, other in changes.items() if _ends_there(text, other.end)
    }
    given: list[tuple[_Item, _Item]] = []
    stated: set[int] = set()
    for left, right in pairwise(items):
        if not left.operation or not _GIVES.fullmatch(text, left.end, right.start):
            continue
        stated.update((left.start, right.start))
        if left.value is None:
            continue
        said = [right]
        while said[-1].start in changes:
            said.append(changes[said[-1].start])
        last = said[-1]
        if last.value is not None and (last.value == left.value or _unjudged(left, last)):
            stated.add(last.start)
            right = last
        elif last.start in instead.values() and left.value in [number.value for number in said]:
            # The right one, changed for another: neither is told.
            continue
        if right.value is not None and not _goes_on(text, right.end, language):
            if given and _same(given[-1][0], left):
                before, result = given[-1]
                if _change_of_mind(text, result.end) == left.start:
                    # The operation said again: "7 por 8 son 54. No, 7 por 8 son 56".
                    given.pop()
                    instead |= {before.start: right.start, result.start: right.start}
            given.append((left, right))
    asked = tuple(
        item
        for item in items
        if item.operation and item.start not in stated and item.value is not None
    )
    alone = tuple(
        item
        for item in items
        if not item.operation
        and item.start not in stated
        and item.start not in instead
        and item.value is not None
        and not _joined_before(text, item.start, language)
        and not _goes_on(text, item.end, language)
    )
    return _Read(items, tuple(given), asked, alone, instead)


def _unjudged(operation: _Item, result: _Item) -> bool:
    """A result that differs from the exact value and is still no mistake:
    the whole part of a division that leaves a remainder, or a decimal cut or
    rounded to the figures written."""
    exact, said = operation.value, result.value
    assert exact is not None and said is not None
    if result.operation:
        return False
    if exact.denominator != 1 and said == exact.numerator // exact.denominator:
        return ":" in operation.key or "/" in operation.key
    figures = len(re.split(r"[.,]", result.key)[1]) if re.search(r"[.,]", result.key) else 0
    return bool(figures) and abs(exact - said) < Fraction(1, 10**figures)


def _cut(text: str, operation: _Item, read: _Read) -> bool:
    """Whether an operation is only the end of a longer one, whose first number
    has its noun: "20 soles menos 8 más 5 son 17". A sign after the result of
    another joins two that are whole: "7 por 4 son 28, más 3 por 2 son 6"."""
    if _SIGN_BEFORE.search(text, 0, operation.start) is None:
        return False
    before = [item.start for item in read.items if item.start < operation.start]
    return not before or before[-1] not in {result.start for _, result in read.given}


def _slip(text: str, operation: _Item, result: _Item) -> bool:
    """Whether a wrong result with a word after it is the operation's all the
    same: "40 menos 28 son 14 patas". The word may name what the number counts,
    and that be something else: another unit ("50 más 50 son 1 sol"), the
    groups ("12 entre 4 son 4 grupos de 3"), as many as it takes ("25 entre 4
    son 7 autos"), a part of the result ("8 más 7 son 10 más otros 5"), or what
    a story comes to in the order it is told ("5 más 3 por 2 son 16 patas").
    So only a number near the exact one, more than half of it and less than
    double, that is none of these and that they do not change."""
    exact, said = operation.value, result.value
    assert exact is not None and said is not None
    signs = set(operation.key)
    after = _WORDS.match(text[result.end :].lstrip())
    noun = islice(_WORD_OR_MARK.finditer(text, result.end), _NOUN_WORDS)
    return not (
        result.operation
        or not exact / 2 < said < exact * 2
        or said in _numbers(operation.key)
        or (said.denominator == 1 and 0 < abs(exact - said) < 1)
        or (signs & set("+-") and signs & set("*:"))
        or (after is not None and after.group().lower().replace("á", "a") in _SIGNS)
        or any(
            _change_of_mind(text, at) is not None
            for at in (result.end, *(piece.end() for piece in noun))
        )
    )


def _changed_in_words(text: str, end: int, language: str) -> bool:
    """Whether a number is changed for one said in words, which is not read
    here: "54, no, cincuenta y seis"."""
    at = _change_of_mind(text, end)
    word = _WORDS.match(text, at) if at is not None else None
    return word is not None and answers.mentions_quantity(word.group(), language)


def _waiting(asked: Sequence[_Item], theirs: Sequence[_Read], read: _Read) -> set[Fraction]:
    """The results that operations named before a turn were waiting for: those
    the tutor ``asked`` and left open, and the learner's own. One they only
    write again now is no question: it may be the way they chose, and be the
    wrong one ("3 más 12" for 3 boxes of 12). Unless they had got it wrong:
    then its right result is what was missing."""
    again = {item.key for item in read.items if item.operation}
    slipped = {
        operation.key
        for line in theirs
        for operation, result in line.given
        if operation.value != result.value
    }
    own = [item for line in theirs for item in line.items if item.operation]
    named = [*asked, *(item for item in own if item.key not in again or item.key in slipped)]
    return {item.value for item in named if item.value is not None}


def check(
    words: str,
    theirs: Sequence[str],
    tutors: Sequence[str],
    language: str,
    *,
    leave: str | None = None,
    last: str = "",
) -> Checked:
    """What ``words``, a learner's turn, states that can be verified: in the
    order they said it. ``theirs`` are their lines before it and ``tutors``
    the tutor's (and what it put on the screen), which name the operations at
    hand; ``last`` is what the tutor said since their turn before this one.
    ``leave`` is an operation nothing is said about here, however it is
    written: the exercise the platform has open, whose answer it alone
    judges."""
    words = _lines_apart(words)
    asked_last = _read(last, language).asked
    asked = [*asked_last, *(item for line in tutors for item in _read(line, language).asked)]
    said_before = [_read(line, language) for line in theirs]
    # The operations a lone number may be the result of, the learner's own last.
    before = [*asked, *(item for line in said_before for item in line.items if item.operation)]
    read = _read(words, language, before)
    left_out = answers.value(leave) if leave else None
    found: list[tuple[int, Fact]] = []
    worked: list[tuple[Fact, Fraction]] = []
    # An operation written without a result states nothing to verify.
    verified = {item.start for item in read.asked}
    for operation, result in read.given:
        if operation.value == left_out:
            continue
        said, right = result.shown, operation.value == result.value
        if not right and result.operation and answers.value(result.first) == operation.value:
            # The result, written on into the next step: "5 x 3 = 15 + 2".
            said, right = result.first, True
        if right or (
            not _unjudged(operation, result)
            and not _cut(words, operation, read)
            and (_ends_there(words, result.end) or _slip(words, operation, result))
            and not _changed_in_words(words, result.end, language)
        ):
            fact = Fact(operation.shown, said, right)
            found.append((result.start, fact))
            verified.update((operation.start, result.start))
            if right and operation.value is not None:
                worked.append((fact, operation.value))
    seen = {(fact.expression, fact.said) for _, fact in found}
    waiting = _waiting(asked, said_before, read)
    results = [value for _, value in worked]
    # A problem worked out in parts, 40 × 36 and 7 × 36 for 47 × 36: together
    # they are its result. And with no other number said, nothing else was asked.
    if results and (
        sum(results) in waiting
        or not any(answers.mentions_quantity(line, language) for line in (*theirs, *tutors, last))
    ):
        waiting.update(results)
    awaited = [fact for fact, value in worked if value in waiting]
    # What a number on its own may be the answer to: the tutor's last question,
    # or an operation of this very turn that was waiting for its result.
    due = {item.value for item in asked_last} | waiting.intersection(results)
    lone: list[bool] = []
    at_hand = [*before, *(item for item in read.items if item.operation)]
    for number in read.alone:
        matches: dict[str, _Item] = {}
        for operation in at_hand:
            if operation.value == number.value and number.value != left_out:
                # Said again, an operation counts once, where it was said last.
                matches.pop(operation.key, None)
                matches[operation.key] = operation
        if matches:
            verified.add(number.start)
            lone.append(number.value in due)
        for operation in list(matches.values())[-MAX_MATCHES:]:
            if (operation.shown, number.shown) not in seen:
                seen.add((operation.shown, number.shown))
                fact = Fact(operation.shown, number.shown, True)
                found.append((number.start, fact))
                if number.value in waiting:
                    awaited.append(fact)
    # What they changed is no longer theirs once what took its place is verified.
    for start in sorted(read.instead, reverse=True):
        if read.instead[start] in verified:
            verified.add(start)
    whole = (
        len(found) <= MAX_FACTS
        and all(item.start in verified for item in read.items)
        and not answers.mentions_quantity(re.sub(r"\d+", " ", words), language)
    )
    facts = [fact for _, fact in sorted(found, key=lambda pair: pair[0])]
    direct = all(lone) and bool(lone or awaited)
    return Checked(tuple(facts[-MAX_FACTS:]), whole, direct, tuple(awaited))


def told(facts: Sequence[Fact]) -> str:
    """What the model reads about the turn: which of the learner's results
    are right and which are wrong, said plainly, and what to do with that."""
    right = "; ".join(f"{fact.expression} = {fact.said}" for fact in facts if fact.right)
    wrong = "; ".join(f"{fact.expression} = {fact.said}" for fact in facts if not fact.right)
    parts = ["Verified in code, exactly."]
    if right:
        parts.append(f"Right: {right}.")
    if wrong:
        parts.append(f"Wrong: {wrong}.")
        parts.append(
            "Point them at the first wrong one without saying its result; "
            "do not question the right ones."
        )
    else:
        parts.append(
            "If that is what they are answering, tell them now that it is right; "
            "do not ask them to work it out again."
        )
    return " ".join(parts)


def contradicts(reply: str, checked: Checked, language: str) -> bool:
    """Whether ``reply`` refuses what the learner got right. Only when every
    number of their turn was verified and right: a reply may still correct
    what code did not read.

    It does when it says "not yet" or asks again, and names an operation that
    comes to a result they just gave for one that was waiting for it
    (``Checked.awaited``: "revisa bien: 1440 más 252", after a right 1692 for
    47 × 36). A reply that names another operation moves on, and is no
    refusal. One that names none and says "not yet" is a refusal when their
    results answer what was asked last (``Checked.direct``). A number matched
    with an earlier operation, or a sum only they thought of, may be a wrong
    answer to what was asked, and the model may say so."""
    if not checked.right:
        return False
    denies = _DENIES.search(reply) is not None
    asked = _read(reply, language).asked
    if not asked:
        return denies and checked.direct
    given = {answers.value(fact.said) for fact in checked.awaited} - {None}
    return (denies or _ASKS_AGAIN.search(reply) is not None) and any(
        item.value in given for item in asked
    )


def confirmation(facts: Sequence[Fact], language: str) -> str:
    """The fixed line said in place of a reply that ``contradicts``: the last
    of ``facts``, the results that were waited for, said back to them."""

    def spoken(written: str) -> str:
        for sign, shown in _SHOWN.items():
            written = written.replace(f" {shown} ", f" {_SPOKEN[language][sign]} ")
        return written

    fact = facts[-1]
    if language == "en":
        return f"Yes, that is right: {spoken(fact.expression)} is {spoken(fact.said)}."
    return f"Sí, está bien: {spoken(fact.expression)} es {spoken(fact.said)}."


def reported(facts: Sequence[Fact]) -> list[dict[str, object]]:
    """The facts as the platform takes them with the learner's turn, for the
    review that writes the family's summary: an operation, the number they
    gave for it and whether it is right. One side of a chain of operations
    is no number, and is left out with anything too long."""
    return [
        {"expression": fact.expression, "said": fact.said, "right": fact.right}
        for fact in facts
        if _NUMBER_ALONE.fullmatch(fact.said)
        and len(fact.said) <= MAX_REPORTED_SAID_CHARS
        and 0 < len(fact.expression) <= MAX_REPORTED_EXPRESSION_CHARS
    ][:MAX_REPORTED]


def _numbers(text: str) -> set[Fraction]:
    values = (answers.value("".join(number.split())) for number in _NUMBERS.findall(text))
    return {value for value in values if value is not None}


def brought(expression: str, said: Sequence[tuple[bool, str]], language: str) -> bool:
    """Whether an operation the tutor is about to pose belongs to a problem
    the learner brought. ``said`` is the recent conversation in order: whether
    the learner said it, and what was said, posed or put on the screen.

    It does when the learner wrote it before the tutor did; when one line of
    theirs has all its numbers before one of the tutor's has (a story); when
    every number in it is one of their own arithmetic (the operations they
    wrote and the results they gave); or when it shares a number with an
    operation they wrote first: a step of their problem that the tutor asks.
    An exercise the tutor made up and they only said again is none of these.

    The platform says whether an answer to a brought problem is right, where
    the first exercises on a skill only find the level."""
    found = _ITEM.fullmatch(re.sub(r"[\s=?]+$", "", expression.strip()))
    if found is None or found["operation"] is None:
        return False
    posed = _item(found)
    numbers = _numbers(posed.key)
    first: dict[str, bool] = {}
    story: bool | None = None
    theirs_all: set[Fraction] = set()
    for theirs, words in said:
        operations = [item for item in _read(words, language).items if item.operation]
        for item in operations:
            first.setdefault(item.key, theirs)
        told = _numbers(words)
        if story is None and len(numbers) > 1 and numbers <= told:
            story = theirs
        # Their own arithmetic, not an exercise of the tutor's said again.
        if theirs and operations and all(first[item.key] for item in operations):
            theirs_all |= told
    problem = set().union(*(_numbers(key) for key, theirs in first.items() if theirs))
    step = bool(numbers & problem)
    if posed.key in first:
        return first[posed.key] or step
    return bool(story) or (bool(numbers) and numbers <= theirs_all) or step
