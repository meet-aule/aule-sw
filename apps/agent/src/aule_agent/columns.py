"""A step of an exercise worked out by columns, when the tutor asks for one: of 58 + 27, «8 más
7», what they write in the ones and what they carry, «5 más 2, más la que llevas». The same of
what is borrowed in a subtraction, and of a product by one digit.

What the tutor asked last decides what an answer is for: 8 is right there, and was judged against
the 85 of the whole exercise. A step that is not plain enough to work out is known to be one all
the same (``Step.right`` is then empty), and nobody is told that the answer to it is wrong.

Pure: no IO, and nothing here logs.
"""

import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from fractions import Fraction

from . import answers, claims
from .asking import asks
from .closing import SENTENCE, plain

# How many of the tutor's last lines are read, when the last ones name nothing.
LOOKS_BACK = 3

# «Decenas de huevos» are of no column, nor are "the ones I got wrong".
_OF_THINGS = r"(?! de (?!(?:l[oa]s|cada|ambos|est[eo]s?|es[eo]s?)\b)[a-z]{3,})"
_ENGLISH = r"(?:in|add|adding|with|subtract|subtracting|from|of) the"
_PLACES = (
    re.compile(
        rf"\b(?:las|sus|de) unidades\b{_OF_THINGS}|\bunidades (?:tiene|hay en) (?:el )?\d"
        r"|\b(?:ones|units?) (?:place|column|digits?)\b"
        rf"|\b{_ENGLISH} (?:ones|units)\b(?! [a-z])"
    ),
    re.compile(rf"\bdecenas?\b{_OF_THINGS}|\btens\b(?! of\b)"),
    re.compile(rf"\bcentenas?\b{_OF_THINGS}|\bhundreds\b(?! of\b)"),
)
_NAMED = ("ones", "tens", "hundreds")
_CARRIES = r"(?:llev(?:as|amos|abas|aste))"
_MOVES = r"(?:sub(?:es|imos|iste)|guard(?:as|amos|aste)|pas(?:as|amos|aste))"
_LENDS = r"(?:prest(?:as?|amos|aste|o|ado)|(?:pid(?:es|io)|ped(?:imos|iste))(?: prestad[oa]s?)?)"
# «La que llevas», «el 1 que prestaste», "the one you carry": one more number of the sum.
_WITH_IT = re.compile(
    r"\b(?:l[oa]s?|el|un[oa]?)(?: \d+| decenas?| centenas?| numero)? que (?:te |nos |le |ya )*"
    rf"(?:{_CARRIES}|{_MOVES}|{_LENDS})\b"
    r"|\b(?:la|lo|el) (?:llevad[oa]|prestad[oa]|acarreo)\b"
    r"|\bthe (?:\w+ )?(?:(?:that )?you (?:just )?(?:carry|carried|borrow(?:ed)?|lent)"
    r"|carry|carried (?:one|ten|1))\b"
)
# «¿Cuánto llevas?», «¿cuál es la que llevas?», "what do you carry?". Not how many they have
# so far, «¿cuántas llevas ya?».
_HOW_MUCH = r"(?:cuant[oa]s?|cual(?:es)?|que)(?: (?:numero|cifra|digito|decenas?|centenas?))?"
_THIS = rf"\b{_HOW_MUCH} (?:es (?:la|lo|el) que )?(?:te |nos |me |le )?"
_CARRIED = re.compile(
    rf"{_THIS}(?:{_CARRIES}\b(?! (?:ya|ahora|hasta|contad|leid|hech|junt))"
    rf"|{_MOVES} (?:a|en|para) las (?:decenas|centenas)\b)"
    r"|\b(?:how (?:much|many)|what|which)(?: (?:number|digit|tens?|hundreds?))?"
    r" (?:do|did|will|should) (?:you|we) (?:carry|regroup)\b"
)
_BORROWED = re.compile(
    rf"{_THIS}{_LENDS}\b"
    r"|\b(?:how (?:much|many)|what|which)(?: (?:number|digit|tens?|hundreds?))?"
    r" (?:do|did|will|should) (?:you|we) borrow\b"
)
# «¿Qué escribes en las unidades?», «¿qué número va abajo?», "what goes in the ones place?".
_WRITTEN = re.compile(
    rf"\b{_HOW_MUCH} (?:es (?:la|lo|el) que )?(?:te |nos |se |debes |tienes que |hay que )?"
    r"(?:escrib\w+|pon(?:es|emos|er|drias)|anot\w+|coloc\w+)\b"
    r"|\b(?:what|which)(?: (?:number|digit))? (?:do|did|will|should) (?:you|we) (?:write|put)\b"
)
_GOES = re.compile(
    rf"\b{_HOW_MUCH} va\b(?: (?:en|abajo|debajo|ahi))"
    r"|\b(?:what|which)(?: (?:number|digit))? goes\b"
)
_BELOW = re.compile(r"\b(?:abajo|debajo|below|underneath)\b")
_AMOUNT = re.compile(
    r"\b(?:cuant[oa]s?|que|cual|resultado|da|dan|sale|salen|how (?:much|many)|what|which)\b"
)
# The column alone is asked for: «suma las decenas. ¿Cuánto te da?».
_ADDS_IT = re.compile(
    r"\b(?:sum\w+|rest\w+|junt\w+|da|dan|sale|salen|son|hay en total en|add\w*|subtract\w*"
    r"|is it|do you get|makes?)\b"
)
# What asks for all of the exercise, and what only sends them back to it.
_THE_WHOLE = re.compile(
    r"\b(?:en total|tod[oa]s?|resultado final|la (?:suma|resta|respuesta) (?:completa|entera|final)"
    r"|altogether|in all|in total|whole|final (?:answer|result)|all together)\b"
)
_BACK_TO_IT = re.compile(
    r"\b(?:vuelve|volvamos|intenta\w*|de nuevo|try (?:it |that )?again|start (?:over|again))\b"
)
_PLAIN = re.compile(r"\s*(\d+)\s*([+\-−–x×*])\s*(\d+)((?:\s*\+\s*\d+)*)\s*(?:=\s*\??)?\s*")
_NUMBER = re.compile(r"\d+(?:[.,/]\d+)*")
_POINT = re.compile(r"(?<=\d)\.(?=\d)")


@dataclass(frozen=True)
class Step:
    """What the tutor asked of the way to the exercise. ``shown`` is its operation when it is
    one, or what it is; ``right`` every value that answers it, none when code does not know;
    ``doubt`` those that may be half of it or another way to say it. ``sure``: any other is
    wrong."""

    shown: str = ""
    right: frozenset[int] = frozenset()
    doubt: frozenset[int] = frozenset()
    sure: bool = False
    # Whether ``shown`` is an operation, which can be told and said back as any other.
    operation: bool = False

    def judges(self, said: Fraction | None) -> bool | None:
        """Whether ``said`` answers it, None when nobody knows."""
        if said is None or not self.right:
            return None
        if said in self.right:
            return True
        return False if self.sure and said not in self.doubt else None


UNKNOWN = Step()


@dataclass(frozen=True)
class _Column:
    """One column: the ``digits`` it has, what they come to without (``alone``) and with
    (``total``) what comes from the column before (``brings``), and what it gives the next."""

    digits: tuple[int, ...]
    # As the exercise has them: the 2 of «12 menos 7».
    told: tuple[int, ...]
    alone: int
    brings: int
    total: int
    gives: int
    first: str
    whole: str
    last: bool = False

    @property
    def writes(self) -> frozenset[int]:
        ones = self.total % 10
        return frozenset({ones, self.total} if self.last else {ones})


def _columns(expression: str) -> tuple[str, list[_Column]] | None:
    """The sign of an exercise and its columns, the ones first; None for one not worked so."""
    found = _PLAIN.fullmatch(expression.replace("\xa0", " "))
    if found is None:
        return None
    sign = {"+": "+", "x": "*", "×": "*", "*": "*"}.get(found[2], "-")
    numbers = [int(found[1]), int(found[3]), *map(int, re.findall(r"\d+", found[4]))]
    if max(numbers) < 10 or (sign != "+" and len(numbers) > 2):
        return None
    if sign == "*" and min(numbers) > 9:
        return None
    if sign == "-" and numbers[0] < numbers[1]:
        return None
    if sign == "*":
        numbers.sort(reverse=True)
    width, brings, columns = len(str(max(numbers))), 0, []
    for at in range(width):
        last = at == width - 1
        here = told = tuple(n // 10**at % 10 for n in numbers if n >= 10**at or at == 0)
        if sign == "+":
            alone, first = sum(here), " + ".join(map(str, here))
            total = alone + brings
            whole, gives = f"{first} + {brings}", total // 10
        elif sign == "*":
            here = told = (here[0], numbers[1])
            alone, first = here[0] * here[1], f"{here[0]} × {here[1]}"
            total = alone + brings
            whole, gives = f"{first} + {brings}", total // 10
        else:
            top, bottom = here[0], here[1] if len(here) > 1 else 0
            gives = int(top - brings < bottom)
            top += 10 * gives
            here = (top, bottom)
            alone, first = top - bottom, f"{top} - {bottom}"
            total, whole = alone - brings, f"{first} - {brings}"
        columns.append(_Column(here, told, alone, brings, total, gives, first, whole, last))
        brings = gives
    return sign, columns


def _numbers(text: str) -> list[int] | None:
    """The whole numbers of a text in order; None when one of them is no whole number."""
    found = _NUMBER.findall(text)
    return [int(one) for one in found] if all(one.isdigit() for one in found) else None


def _less_zeros(numbers: Iterable[int]) -> Counter[int]:
    return Counter(number for number in numbers if number)


def _times(one: _Column, scale: int) -> _Column:
    """The column by what its digits are worth: «50 más 20, más 10» for the tens."""
    if scale == 1:
        return one
    numbers = re.compile(r"\d+")
    first, whole = (
        numbers.sub(lambda digits: str(int(digits[0]) * scale), text)
        for text in (one.first, one.whole)
    )
    return replace(
        one,
        digits=tuple(digit * scale for digit in one.digits),
        alone=one.alone * scale,
        brings=one.brings * scale,
        total=one.total * scale,
        first=first,
        whole=whole,
    )


def _by_worth(columns: Sequence[_Column]) -> list[_Column]:
    """Each column by its digits and by what they are worth; of a product, by its digits."""
    tens = [(one, 10**at) for at, one in enumerate(columns) if at and "×" not in one.first]
    return [*columns, *(_times(one, scale) for one, scale in tens)]


def _with_what_comes(numbers: Sequence[int], columns: Sequence[_Column]) -> Step | None:
    """The sum of a column with what it is brought, from the ``numbers`` told of it: its
    digits, or what they come to, and maybe what it is brought too. None when they are of no
    column, or of two that do not come to the same."""
    told, steps = _less_zeros(numbers), set()
    for one in _by_worth(columns):
        digits, worth = _less_zeros(one.digits), Counter([one.alone])
        ways = [digits, worth, digits + worth]
        brought = Counter([one.brings])
        if one.brings and (told in ways or told in [way + brought for way in ways]):
            steps.add((one.total, one.whole))
    if len({total for total, _ in steps}) != 1:
        return None
    total, shown = min(steps)
    return Step(shown, frozenset({total}), sure=True, operation=True)


def _of(numbers: Sequence[int], columns: Sequence[_Column]) -> int | None:
    """The one column that ``numbers`` were told of: its digits, or what it comes to."""
    told = _less_zeros(numbers)
    found = [at for at, one in enumerate(columns) if told and told in _ways(one)]
    return found[0] if len(found) == 1 else None


def _ways(one: _Column) -> list[Counter[int]]:
    """Every way to tell a column: «8 más 7», «15», «8 más 7 son 15»."""
    brought = Counter([one.brings]) if one.brings else Counter()
    ways = [_less_zeros(digits) for digits in {one.digits, one.told}]
    ways += [way + brought for way in ways]
    return [
        *ways,
        *(way + Counter([worth]) for way in ways for worth in {one.alone, one.total}),
        Counter([one.total]),
        Counter([one.alone]),
    ]


def asked(lines: Sequence[str], expression: str, language: str) -> Step | None:
    """The step of ``expression`` that the tutor asked last, in its ``lines``, the last one
    first. None when it asked none, or for the exercise itself. One that names nothing («¿cuánto
    te da?») goes on with the one before it, unless it says that they had it."""
    unknown = False
    for at, line in enumerate(lines[:LOOKS_BACK]):
        said = _POINT.sub(",", answers.in_digits(line, language)[0])
        text = plain(said)
        step, names = _asked_in(text, expression, language), _NUMBER.search(text) is not None
        if step is not None and (step.right or names):
            # After another line what they answer may be something else.
            return step if at == 0 else replace(step, sure=False)
        unknown = unknown or step is not None
        if names or goes_back(line) or claims.takes(line, "", language):
            break
    return UNKNOWN if unknown else None


def goes_back(line: str) -> bool:
    """Whether a line of the tutor's asks for the whole exercise, or sends them back to it."""
    text = plain(line)
    return (_THE_WHOLE.search(text) or _BACK_TO_IT.search(text)) is not None


def _asked_in(text: str, expression: str, language: str) -> Step | None:
    sentences = [one.strip() for one in SENTENCE.findall(text) if one.strip()]
    last = next((at for at in reversed(range(len(sentences))) if asks(sentences[at])), None)
    if last is None:
        return None
    question, before = sentences[last], sentences[:last][::-1]
    if _THE_WHOLE.search(question):
        return None
    places, named = _places_in(question), _numbers(question)
    operands = Counter(_numbers(expression) or ())
    sign, columns = _columns(expression) or ("", [])
    # The exercise itself, by its numbers or told as a story just before.
    story = named or next((told for told in map(_numbers, before) if told), None)
    its_own = bool(operands) and not operands - Counter(story or ())
    if its_own and (named or not places or any(_of_things(one, operands) for one in before)):
        return None
    adds, just_before = _WITH_IT.search(question), before[0] if before else ""
    gives = _CARRIED.search(question) or (sign != "+" and _BORROWED.search(question))
    if gives and not (named and adds):
        if not places and story and any(number in operands for number in story if number > 9):
            # «Luego consigues 13 más. ¿Cuántas llevas?»: how many they have.
            return None
        return _of_a_place(True, sign, places, named, before, columns)
    goes = _GOES.search(question) and (places or _BELOW.search(question))
    if goes or _WRITTEN.search(question):
        found = _of_a_place(False, sign, places, None if goes else named, before, columns)
        # «¿Qué número va en el cuadro?» may ask for all of it.
        return found if found.right or places else None
    if adds or (not named and _WITH_IT.search(just_before)):
        found = UNKNOWN
        if named or _AMOUNT.search(_WITH_IT.sub(" ", question)):
            found = _summed(question, before, columns)
        if not found.right and not named:
            found = _in_a_place(question, places, before, columns) or found
        return found
    computed = answers.asked_computation(text, language)
    if computed is not None:
        return _computed(computed, columns)
    if not named:
        return _in_a_place(question, places, before, columns)
    return UNKNOWN if places else None


def _places_in(text: str) -> list[int]:
    return [at for at, place in enumerate(_PLACES) if place.search(text)]


def _of_things(sentence: str, operands: Counter[int]) -> bool:
    """Whether the sentence tells the exercise of units of something: «58 unidades de pan»."""
    numbers = _numbers(sentence)
    return bool(numbers and _places_in(sentence)) and not operands - Counter(numbers)


def _summed(question: str, before: Sequence[str], columns: Sequence[_Column]) -> Step:
    """What a question that adds what they carry comes to, with the numbers told in it or in
    the sentences just before."""
    told: list[int] = []
    for sentence in (question, *before[:2]):
        numbers = _numbers(sentence)
        if numbers is None:
            break
        told = [*numbers, *told]
        if found := _with_what_comes(told, columns) if told else None:
            return found
    return UNKNOWN


def _computed(expression: str, columns: Sequence[_Column]) -> Step | None:
    """A sum of a column, with what it is brought or with nothing said of it, which may be
    meant. None for any other operation, which is read by what it comes to."""
    numbers, worth = _less_zeros(_numbers(expression) or ()), answers.value(expression)
    for one in _by_worth(columns):
        digits = _less_zeros(one.digits)
        if worth == one.total and numbers == digits + _less_zeros([one.brings]):
            shown = one.whole if one.brings else one.first
            return Step(shown, frozenset({one.total}), one.writes, sure=True, operation=True)
        if worth == one.alone and numbers == digits:
            doubt = frozenset({one.total, *one.writes})
            return Step(one.first, frozenset({one.alone}), doubt, sure=True, operation=True)
    return None


def _of_a_place(
    given: bool,
    sign: str,
    places: Sequence[int],
    named: Sequence[int] | None,
    before: Sequence[str],
    columns: Sequence[_Column],
) -> Step:
    """What they write in a column, or what it gives the next one (``given``)."""
    at = places[0] if len(places) == 1 else None
    if given and at is not None:
        # «¿Cuánto llevas a las decenas?» is what the ones give.
        at -= 1
    if at is None:
        for told in (named, *map(_numbers, before)):
            if told:
                at = _of(told, columns)
                break
    if given and at is None:
        # Only one column gives anything: that one, unless they mean another.
        giving = [n for n, one in enumerate(columns[:-1]) if one.gives]
        if len(giving) != 1:
            return UNKNOWN
        one = columns[giving[0]]
        return Step(_given(one, sign), frozenset({one.gives}))
    if at is None or not 0 <= at < len(columns) - given:
        return UNKNOWN
    one = columns[at]
    if given:
        doubt = frozenset({10 * one.gives, 10 ** (at + 1) * one.gives, one.total})
        return Step(_given(one, sign), frozenset({one.gives}), doubt, sure=True)
    place = _NAMED[at] if at < len(_NAMED) else f"column {at + 1}"
    return Step(f"what goes in the {place}", one.writes, frozenset({one.total}), sure=True)


def _given(one: _Column, sign: str) -> str:
    if sign == "-":
        return f"what {' - '.join(map(str, one.told))} borrows"
    return f"what {one.first} carries"


def _in_a_place(
    question: str, places: Sequence[int], before: Sequence[str], columns: Sequence[_Column]
) -> Step | None:
    """What a column comes to, asked for by its name: «suma las decenas. ¿Cuánto te da?»."""
    told = question
    if not places and before and not _NUMBER.search(before[0]):
        told = f"{before[0]} {question}"
        places = _places_in(before[0])
    if not places:
        return None
    if len(places) > 1 or places[0] >= len(columns) or not _ADDS_IT.search(told):
        return UNKNOWN
    if _THE_WHOLE.search(told):
        return UNKNOWN
    at, one = places[0], columns[places[0]]
    half = {one.alone, one.total % 10}
    doubt = half | {worth * 10**at for worth in (*half, one.total)}
    shown = one.whole if one.brings else one.first
    return Step(shown, frozenset({one.total}), frozenset(doubt), sure=True, operation=True)
