"""Expressions such as "4n + 2", "4 × 6" or "−6", and which one a turn gives.

One reader for the key of a question, its options and what is said: typed
("4n+2"), as the hearing writes it («cuatro ene más dos», "4 n plus 2") or with
its terms the other way round ("2 + 4n"). Two are the same when they have the
same terms and factors, in any order (``form``). One that only comes to the
same, such as "2(2n + 1)", is told by its ``worth`` and is neither right nor
wrong here: the question may be about how it is written. A plain number is read
here only beside one with a sign, which the hearing says in many ways.

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Collection, Sequence, Set
from dataclasses import dataclass, replace
from fractions import Fraction
from functools import lru_cache
from itertools import pairwise
from typing import Literal

from . import answers
from .closing import plain

# How it is made, whatever its order: ("letter", "n"), ("number", 4), or
# ("sum", ...) and ("product", ...) of others.
Form = tuple[object, ...]
# A sign and the factors it goes with.
Term = tuple[int, tuple[Form, ...]]
Worth = tuple[Fraction, ...]

# --- the text, with its signs as signs ---------------------------------------------

# How the letters are said. Only one that the question uses is read.
NAMES = {
    **{"ene": "n", "enes": "n", "equis": "x", "ex": "x", "ye": "y", "zeta": "z"},
    **{"ka": "k", "eme": "m", "pe": "p", "be": "b", "ce": "c", "pi": "π"},
}
# Of a text that ``plain`` has read: «²» and «º» are no letters.
_WORD = re.compile(r"[a-zπ]+")
_NUMBER = r"\d+(?:[.,]\d+)?(?: */ *\d+)?"
_SIGNS = tuple(
    (re.compile(pattern), sign)
    for pattern, sign in (
        # Soles, the time and a function's name have no letter that is a number.
        (r"\bs/\.? ?(?=[-−–]? ?\d)|(?<=\d) ?[ap]\. ?m\b\.?|\b[fghp] ?\( ?[a-z] ?\) ?(?==)", " "),
        # «Más o menos 4n» takes nothing away, and «¿por qué?» multiplies nothing.
        (r"\bni mas ni menos\b", " , "),
        (r"\bmas (?:o )?menos\b|(?<![\d)])(?<![\d)] )(?<!\b[a-z] )\+ ?/? ?[-−–](?= ?\d)", " ± "),
        (r"\bpor que\b", " why "),
        (r"\bpor (?=(?:lo|eso|favor|fin|ejemplo)\b)", " "),
        (r"\bi griega\b", " y "),
        # «Entre −3 y 5», and not «12 entre 3».
        (r"(?<!\d )(?<!\b[a-z] )\bentre (?=\S+ y )", " "),
        (r"\b(?:dividid[oa] (?:entre|por|para)|divided by|entre)\b|÷", " ÷ "),
        (r"\b(?:sobre|over)\b", " / "),
        (r"\b(?:multiplicad[oa] por|multiplied by|veces|por|times)\b|[×*·]", " × "),
        (r"\b(?:mas|plus)\b", " + "),
        (r"\b(?:menos|minus)\b", " − "),
        (r"\b(?:elevad[oa] )?al cuadrado\b|\b(?:cuadrad[oa]|squared)\b", " ² "),
        (r"\b(?:elevad[oa] )?al cubo\b|\bcubed\b", " ³ "),
        (r"\b(?:es |is )?(?:mayor o igual (?:que|a)|greater than or equal to)\b|>=", " ≥ "),
        (r"\b(?:es |is )?(?:menor o igual (?:que|a)|less than or equal to)\b|<=", " ≤ "),
        (r"\b(?:es |is )?(?:mayor que|greater than)\b", " > "),
        (r"\b(?:es |is )?(?:menor que|less than)\b", " < "),
        (r"\b(?:es |is )?(?:igual(?: a)?|equals?(?: to)?)\b", " = "),
        # «3/4 de n»
        (r"(?<=/\d) (?:de|of) (?=[a-z]\b)", " "),
        (r"\babr[eo] (?:el )?parentesis\b", " ( "),
        (r"\bcierr[ao] (?:el )?parentesis\b", " ) "),
        # The names of a sign, and two numbers said at once: «más menos 12».
        (
            rf"([-−–] *)?\b({_NUMBER})( [a-z]+)? "
            r"(?:negativ[oa]|(?:bajo|below) (?:0|cero|zero))\b",
            r" −\2\3",
        ),
        (r"\b(?:negativ[oa]|negative|bajo (?:0|cero)) (?=\d)", " −"),
        (rf"\b({_NUMBER}) positiv[oae]\b|\bpositive (?=\d)", r"\1 "),
        (
            rf"(^|[.,;:¿¡(]|\b(?:es|son|is)) *\+ *(?={_NUMBER}(?! *(?:[-+−×÷/^²³(]|[a-zπ]\b|\d)))",
            r"\1 ",
        ),
        (rf"± *({_NUMBER})(?!\d| *(?:[+−×÷/^²³(]|[a-zπ]\b))", r"\1 y −\1"),
        ("±", " , "),
    )
)
_ONE = re.compile(
    r"\b((?:mas|menos|por|entre|plus|minus|times) )(?:uno|one)\b"
    r"|\b(?:uno|one)( (?:mas|menos|plus|minus)\b)"
)
_POINT = re.compile(r"\b(\d+) (?:coma|punto|point) (\d+)\b")
_AND_A_HALF = re.compile(r"\b(\d+) (?:y medi[oa]|and a half)\b")
_BRACKET = re.compile(r"\b(?:el )?parentesis\b|[().,;:?!]|$")
_TOKEN = re.compile(r"\d+(?:[.,]\d+)?|[a-zπ]+|[^\sa-zπ\d]")
# What stands for a number to find: «5 x □» is no "5x".
_BLANKS = frozenset("□▢☐◻_")

_ADDS = frozenset("+−")
_DIVIDES = frozenset("÷/")
_TAKES_ANOTHER = _ADDS | _DIVIDES | {"×"}
_RELATIONS = frozenset("=<>≤≥")
_POWERS = {"²": 2, "³": 3}
# What a letter has beside it, and no word: after it, and before it.
_AFTER = _TAKES_ANOTHER | _RELATIONS | frozenset("^²³)")
_BEFORE = _TAKES_ANOTHER | _RELATIONS | {"("}
# Letters that are words too: numbers only beside a sign, or stuck to a number.
_WORDS_TOO = frozenset("ay")
_DASHES = frozenset("-–—−")


@dataclass(frozen=True)
class _Token:
    text: str
    start: int
    end: int


def with_letters(text: str, letters: Set[str]) -> str:
    """A ``plain`` text with the names of its letters as letters: «4 ene» is
    "4 n"."""

    def letter(word: re.Match[str]) -> str:
        named = NAMES.get(word.group(), "")
        return named if named in letters else word.group()

    return _WORD.sub(letter, text) if letters else text


def _prepared(text: str, letters: Set[str], language: str) -> str:
    # «Más uno» is one, which alone may be a pronoun.
    line = _ONE.sub(lambda one: f"{one[1] or ''}1{one[2] or ''}", plain(text))
    line = _AND_A_HALF.sub(r"\1.5", answers.in_digits(line, language)[0])
    line = with_letters(_POINT.sub(r"\1.\2", line), letters)
    for pattern, sign in _SIGNS:
        line = pattern.sub(sign, line)
    if "parentesis" not in line:
        return line
    # «4 por paréntesis n más 2»: it closes where it is said again, or at a mark.
    written, at, still = "", 0, False
    for found in _BRACKET.finditer(line):
        mark = found.group()
        written += line[at : found.start()]
        at = found.end()
        if mark.endswith("parentesis"):
            written += " ) " if still else " ( "
            still = not still
        else:
            written += f" ) {mark}" if still and mark != ")" else mark
            still = False
    return written


def _tokens(text: str, letters: Set[str]) -> list[_Token]:
    """Its numbers, signs and letters. Whatever else it has is a token too,
    which no expression goes through."""
    tokens: list[_Token] = []
    for found in _TOKEN.finditer(text):
        word, start = found.group(), found.start()
        stuck = start > 0 and text[start - 1].isdecimal()
        if len(word) > 1 and letters.issuperset(word) and (stuck or len({*word}) == len(word)):
            tokens += (_Token(one, start + at, start + at + 1) for at, one in enumerate(word))
        else:
            tokens.append(_Token(word, start, found.end()))
    return [replace(token, text=_meant(tokens, at, letters)) for at, token in enumerate(tokens)]


def _meant(tokens: Sequence[_Token], at: int, letters: Set[str]) -> str:
    """What a token is, by those beside it: an "x" may be a sign, «y» and «a»
    are words, and a dash may only part two of them."""
    token = tokens[at]
    word = token.text
    if word != "x" and word not in _WORDS_TOO and word not in "-–—":
        return word
    before = tokens[at - 1] if at else None
    after = tokens[at + 1] if at + 1 < len(tokens) else None
    last, following = before.text if before else "", after.text if after else ""
    ends = last[:1].isdecimal() or last in letters or last in _POWERS or last == ")"
    begins = following[:1].isdecimal() or following in letters or following == "("
    apart_before = before is None or before.end < token.start
    apart_after = after is None or after.start > token.end
    if word == "x":
        digits = last[:1].isdecimal() and following[:1].isdecimal()
        times = digits or (ends and begins and apart_before and apart_after)
        times = times or following in _BLANKS or last in _BLANKS
        return "×" if times or "x" not in letters else word
    if word in _WORDS_TOO:
        other = tokens[at + 2] if at + 2 < len(tokens) else None
        if following in _DASHES and apart_before and apart_after and after and other:
            if after.end == other.start:
                # «3 y −8» are two numbers.
                return "?"
        beside = following in _AFTER or (last in _BEFORE and not begins)
        stuck = (ends and not apart_before) or (begins and not apart_after)
        return word if word not in letters or beside or stuck else "?"
    # «La B - 4n + 2» takes nothing away, and «es - 6» is below zero.
    signs = last in _BEFORE or (last in ("", "es", "son", "is") and following[:1].isdecimal())
    return "−" if ends or signs or not apart_after else "?"


# --- reading one ------------------------------------------------------------------

# What a letter is given, to tell whether two come to the same.
_POINTS = 2
_MAX_DEPTH = 5
_MAX_POWER = 6
_MAX_DIGITS = 9


def _given_to(letter: str) -> Worth:
    code = ord(letter)
    return Fraction(code * 3 + 1, 7), Fraction(code * code + 2, 11)


# With a letter, with a sum to do or a number as it is: one, or two at once.
Kind = Literal["", "expression", "operation", "number", "numbers"]


@dataclass(frozen=True)
class Expression:
    """One as read: how it is made, what it comes to (nothing for an equation,
    whose two ``sides`` do) and where it is in the text."""

    form: Form
    worth: Worth = ()
    letters: frozenset[str] = frozenset()
    sides: tuple["Expression", ...] = ()
    start: int = 0
    end: int = 0
    # More of it was said, in words that are not read: «canicas más 4n».
    cut: bool = False
    # Those of "−21 y 21", as they were said.
    in_order: tuple[Form, ...] = ()

    @property
    def kind(self) -> "Kind":
        """What it may answer. Nothing, a letter alone or what it is worth, as
        in «probé con n = 3»."""
        if self.form[0] in ("number", "fraction"):
            return "number"
        if self.form[0] == "both":
            return "numbers"
        if self.form[0] == "=" and all(side.kind in ("", "number") for side in self.sides):
            return ""
        if not self.letters:
            return "operation"
        return "" if self.form[0] == "letter" else "expression"

    def part_of(self, other: "Expression") -> bool:
        """Whether it is a step of the other: a side of it, some of its terms
        or a factor."""
        if other.sides:
            return any(self.form == side.form or self.part_of(side) for side in other.sides)
        if other.form[0] in ("product", "both"):
            return self.form in other.form
        mine = set(self.form[1:]) if self.form[0] == "sum" else {_as_term(self.form)}
        return other.form[0] == "sum" and mine < set(other.form[1:])

    def comes_to(self, other: "Expression") -> bool:
        return bool(self.worth) and self.worth == other.worth


def _as_term(form: Form) -> Term:
    if form[0] == "product":
        _, sign, *factors = form
        return sign, tuple(factors)
    return 1, (form,)


def _made_of(terms: Sequence[Term]) -> Form:
    """The one way to write a sum, whatever the order of its terms."""
    flat: list[Term] = []
    for sign, factors in terms:
        inner = factors[0] if len(factors) == 1 else ()
        flat += inner[1:] if sign > 0 and inner[:1] == ("sum",) else ((sign, factors),)
    if len(flat) > 1:
        return ("sum", *sorted(flat, key=repr))
    sign, factors = flat[0]
    return factors[0] if sign > 0 and len(factors) == 1 else ("product", sign, *factors)


@dataclass(frozen=True)
class _Piece:
    """What was read from a token up to ``end``, the one after it."""

    terms: tuple[Term, ...]
    worth: Worth
    end: int


class _Reader:
    """The longest expression from a token on."""

    def __init__(self, tokens: Sequence[_Token], letters: Set[str]) -> None:
        self._tokens = [token.text for token in tokens]
        # «Sección A (12)» and "8 (10 − 2)" multiply nothing, and "4 (n + 2)" does.
        self._aside = {
            at
            for at, (one, other) in enumerate(pairwise(tokens), 1)
            if other.text == "(" and one.end < other.start and (one.text in letters or not letters)
        }
        self._letters = letters

    def at(self, at: int) -> str:
        return self._tokens[at] if 0 <= at < len(self._tokens) else ""

    def sum(self, at: int, depth: int = 0) -> _Piece | None:
        terms: list[Term] = []
        worth: Worth = (Fraction(0),) * _POINTS
        sign, end = (-1, at + 1) if self.at(at) == "−" else (1, at)
        while (read := self._product(end, depth)) is not None:
            ((own, factors),) = read.terms
            terms.append((sign * own, factors))
            worth = tuple(a + sign * b for a, b in zip(worth, read.worth, strict=True))
            at = read.end
            if self.at(at) not in _ADDS:
                break
            sign, end = 1 if self.at(at) == "+" else -1, at + 1
        return _Piece(tuple(terms), worth, at) if terms else None

    def _product(self, at: int, depth: int) -> _Piece | None:
        first = self._factor(at, depth)
        if first is None:
            return None
        ((sign, factors),), worth, at = first.terms, first.worth, first.end
        while True:
            written = self.at(at)
            beside = (written == "(" and at not in self._aside) or written in self._letters
            if not beside and written != "×" and written not in _DIVIDES:
                break
            read = self._factor(at if beside else at + 1, depth)
            if read is None or (written in _DIVIDES and 0 in read.worth):
                break
            ((own, more),), others = read.terms, read.worth
            if written in _DIVIDES:
                more, others = tuple(map(_under, more)), tuple(1 / other for other in others)
            sign, factors, at = sign * own, factors + more, read.end
            worth = tuple(a * b for a, b in zip(worth, others, strict=True))
        kept = [factor for factor in factors if factor != ("number", Fraction(1))]
        in_order = tuple(sorted(kept, key=repr)) or factors[:1]
        return _Piece(((sign, in_order),), worth, at)

    def _factor(self, at: int, depth: int) -> _Piece | None:
        token = self.at(at)
        if token[:1].isdecimal() and len(token) <= _MAX_DIGITS:
            number = Fraction(token.replace(",", "."))
            read = _Piece(((1, (("number", number),)),), (number,) * _POINTS, at + 1)
        elif token in self._letters:
            read = _Piece(((1, (("letter", token),)),), _given_to(token), at + 1)
        elif token == "(" and depth < _MAX_DEPTH:
            inside = self.sum(at + 1, depth + 1)
            if inside is None or self.at(inside.end) != ")":
                return None
            term = _as_term(_made_of(inside.terms))
            read = _Piece((term,), inside.worth, inside.end + 1)
        else:
            return None
        power, end = _POWERS.get(self.at(read.end), 0), read.end + 1
        if self.at(read.end) == "^" and self.at(end).isdecimal() and len(self.at(end)) == 1:
            power, end = int(self.at(end)), end + 1
        if not 1 < power <= _MAX_POWER:
            return read
        raised: Form = ("power", _made_of(read.terms), power)
        return _Piece(((1, (raised,)),), tuple(one**power for one in read.worth), end)


def _under(factor: Form) -> Form:
    """A factor that divides: n/2 is half of n."""
    if factor[0] == "number" and isinstance(factor[1], Fraction):
        return "number", 1 / factor[1]
    return "under", factor


@dataclass(frozen=True)
class Said:
    """A text with its signs as signs, and the expressions it has, in order."""

    text: str
    found: tuple[Expression, ...]


_ONE_NUMBER = re.compile(rf"[-−–]? *{_NUMBER}")


def read(text: str, letters: Set[str], language: str) -> Said:
    """Every expression of a text with those ``letters``, plain numbers too."""
    line = _prepared(text, letters, language)
    tokens = _tokens(line, letters)
    reader = _Reader(tokens, letters)
    found: list[Expression] = []

    def one(at: int) -> tuple[Expression, int] | None:
        piece = reader.sum(at)
        if piece is None:
            return None
        used = {reader.at(i) for i in range(at, piece.end)} & set(letters)
        form = _made_of(piece.terms)
        begin, end = tokens[at].start, tokens[piece.end - 1].end
        if _ONE_NUMBER.fullmatch(line, begin, end):
            # "−6,0" is "−6", and "6/8" is not "3/4".
            alone = "/" not in line[begin:end]
            form = ("number", piece.worth[0]) if alone else ("fraction", form)
        return Expression(form, piece.worth, frozenset(used), start=begin, end=end), piece.end

    at = 0
    while at < len(tokens):
        first = one(at)
        if first is None:
            at += 1
            continue
        expression, end = first
        sign = reader.at(end)
        if sign in _RELATIONS and (second := one(end + 1)) is not None:
            other, end = second
            expression = _related(expression, sign, other)
        # «4 n 2» lost its sign, and «canicas más 4n» has more before it.
        following = reader.at(end)
        dropped = following[:1].isdecimal() and reader.at(end - 1) in letters
        chained = bool(expression.sides) and following in _RELATIONS
        cut = {reader.at(at - 1), following} & _TAKES_ANOTHER or dropped or chained
        found.append(replace(expression, cut=bool(cut)))
        at = end
    return Said(line, tuple(found))


def _related(one: Expression, sign: str, other: Expression) -> Expression:
    """An equation, whichever side is said first, or an inequality."""
    if sign in ">≥":
        form: Form = ("<" if sign == ">" else "≤", other.form, one.form)
    else:
        forms = one.form, other.form
        form = (sign, *(sorted(forms, key=repr) if sign == "=" else forms))
    letters = one.letters | other.letters
    return Expression(form, (), letters, (one, other), one.start, other.end)


# --- the key of a question ----------------------------------------------------------

_UNITS = frozenset("mglshct")
# Two letters that are no product of them, as "ab" is.
_NO_PAIR = frozenset("cm mm dm hm km kg mg gr ml cl dl hr am pm la ya al by my".split())
# «3 y 8», and nothing else.
_PAIR = re.compile(rf"{_NUMBER}(?:(?: ?[,;]| y| and) {_NUMBER})+")
# «De 10-12 años» takes nothing away.
_RANGE = re.compile(r"\bde \d+[-–]\d+\b|\b\d+[-–]\d+ [a-z]{3,}")
# Names of letters that are no other word, or that a number tells from it.
_NAMED = re.compile(r"\b(?:enes?|equis|zeta)\b|(?<=\d )(?:ye|ka|eme|pe|be|ce)\b")
# «e», «o» and «u» join words, and "i" is one.
_NEVER = frozenset("eiou")


@lru_cache(maxsize=256)
def key(text: str, asked: str = "", *, signed: bool = False) -> Expression | None:
    """The expression that a key or an option is, or None when it is something
    else: a number, a name, a measure («5 m») or what a letter is worth ("x = 5").
    ``asked``, the question, tells a letter from a unit: «hay m bolsas». A
    number is one with a sign, or when it is ``signed`` beside others."""
    line = _NAMED.sub(lambda name: NAMES[name.group()], plain(text))
    letters = {
        letter
        for word in _WORD.findall(line)
        if len(word) == 1
        or (
            len(word) == 2
            and word not in _NO_PAIR
            and re.search(rf"\d{word}\b|\b{word} ?[+^²]", line)
        )
        for letter in {*word} - _NEVER
    }
    if letters:
        said = read(line, letters, "es")
        found = [one for whole in said.found for one in _sides(whole) if one.kind == "expression"]
        if len(found) == 1 and not found[0].cut and not _is_measure(found[0], plain(asked)):
            return found[0]
    if _RANGE.search(line):
        return None
    numbers = read(line, frozenset(), "es").found
    return _of_numbers(numbers, signed, pair=_PAIR.fullmatch(line) is not None)


def _of_numbers(found: Sequence[Expression], signed: bool, *, pair: bool) -> Expression | None:
    """The sum to do that a key is, or its number or numbers with a sign."""
    if len(found) == 1 and found[0].kind == "operation" and not found[0].sides:
        return None if found[0].cut else found[0]
    numbers = [side for one in found for side in one.sides or (one,)]
    if any(one.kind != "number" or one.cut for one in numbers):
        return None
    below = any(one.worth[0] < 0 for one in numbers)
    if len(numbers) == 1 and (below or signed):
        return numbers[0]
    two = len({one.form for one in numbers}) > 1
    return _both(numbers) if two and (below or (signed and pair)) else None


def _both(numbers: Sequence[Expression]) -> Expression:
    said = tuple(dict.fromkeys(one.form for one in numbers))
    form = ("both", *sorted(said, key=repr))
    return Expression(form, start=numbers[0].start, end=numbers[-1].end, in_order=said)


def _sides(one: Expression) -> tuple[Expression, ...]:
    """One in words such as «T = 4n + 2», which says no more than its side."""
    named = [side for side in one.sides if side.form[0] == "letter"]
    if one.form[0] == "=" and named and one.kind:
        return tuple(replace(side, cut=one.cut) for side in one.sides if side not in named)
    return (one,)


def _is_measure(one: Expression, asked: str) -> bool:
    """Whether its letters are units: "4m + 2" is none, with a number alone."""
    terms = one.form[1:] if one.form[0] == "sum" else (_as_term(one.form),)
    return (
        not one.sides
        and one.letters <= _UNITS
        and all(len({factor[0] == "number" for factor in factors}) == 2 for _, factors in terms)
        and not any(
            # «Hay m bolsas», and not «¿cuántos m mide?».
            re.search(rf"(?<!\d )(?<!cuantos )\b{letter} (?:=|[a-z]{{3,}}s\b)", asked)
            for letter in one.letters
        )
    )


# --- which one a turn gives --------------------------------------------------------


def forms(said: Said) -> frozenset[Form]:
    """How every one in it is made, and each side of an equation."""
    return frozenset(one.form for whole in said.found for one in (whole, *whole.sides))


def has(said: Said, whole: Expression) -> bool:
    """Whether it is among them, as an answer or not."""
    parts = whole.form[1:] if whole.kind == "numbers" else (whole.form,)
    return forms(said).issuperset(parts)


def comes_to(said: Said, whole: Expression) -> bool:
    """Whether it has one that comes to the same, however it is written."""
    return any(one.comes_to(whole) for read in said.found for one in (read, *read.sides))


_MARK = re.compile(r"[.,;:?!¿¡()…\n]")
# What turns a clause: the no before it is of another one. "Es" does it too, but
# not that of the no itself: «no es la B, es…», and not «no sé si es…».
_TURNS = re.compile(r"\b(?:sino|entonces|pero|but|so|then|asi que|o ?sea|mejor)\b")
_IT_IS = re.compile(r"^(?!.*\b(?:si|que|if|that|whether)\b).*\w.*\b(?:es|son|is)\b")
# Before one that is not theirs to give: denied, asked about or left behind.
_NOT_THIS = re.compile(
    r"\b(?:no|ni|nunca|tampoco|not|nor|never|(?:is|do|does|was)n['’ ]?t|"
    r"cuant[oa]s?|cual(?:es)?|como|what|how|why|which|dime si|"
    r"antes|primero|al principio|habia|before|first|used to|had|"
    r"me equivoque (?:con|en|al|por)|(?:error|mistake)(?: \w+)?(?: \w+)? (?:fue|era|was|is))\b"
    r"|^\W*(?:y )?que (?:es|significa)\b"
)
# And after one: «el 6n fue error mío», «6n no era».
_WAS_WRONG = re.compile(
    r"\b(?:error|mal|equivo\w+|incorrect\w*|falso|wrong|mistake|"
    r"no (?:lo |la )?(?:es|era|fue|sale|salio|da|puede|va|cuadra|se)|"
    r"(?:is|was|does)(?: no|n['’ ]?)t)\b"
)
_ERROR_IS_NEXT = re.compile(r"\b(?:error|mistake)(?: \w+)? (?:fue|era|was|is)(?: \w+)?\s*$")
_FILLS = r"(?: (?:el|la|lo|los|de|del|the|a|ya|creo que|seria|es|is|it|that|= ?))*\s*$"
_ENDS_ON = re.compile(
    r"\b(?:entonces|asi que|o ?sea|pero|mejor|mas bien|al final|ahora|digo|perdon|no|"
    r"so|then|but|actually|i mean|now|sorry)\b[\s.,;:¿¡]*" + _FILLS
)
_SO_IT_IS = re.compile(
    r"\b(?:es|son|era|seria|sale|salio|da|dio|queda|quedaria|respuesta|total|is|gives|answer)\b"
    + _FILLS
)
_OR = re.compile(r"\b(?:o|or)\b(?! ?sea\b)" + _FILLS)
_REASON = re.compile(r"\b(?:porque|ya que|pues|because|since)\b")


def given(said: Said, whole: Expression, not_theirs: Collection[Form] = ()) -> Expression | None:
    """The expression that a turn gives as the answer: the only one it has, or
    the one it ends on («primero 4n, o sea 4n + 2»). Not one it denies, asks
    about or calls a mistake, nor one of ``not_theirs``, which the question
    gives, nor any of the reason that comes after it: «7, porque −2x + 9x = 7x».
    None when it has two and nothing tells which is theirs. ``whole`` is the key
    or an option: an equation is read as one only beside another."""
    found = [
        replace(one, start=read.start, end=read.end)
        for read in said.found
        for one in ((read,) if whole.sides else read.sides or (read,))
    ]
    text = said.text
    kind = "number" if whole.kind == "numbers" else whole.kind
    theirs: list[Expression] = []
    why: list[Expression] = []
    answer: Expression | None = None
    sure, end = True, 0
    for at, one in enumerate(found):
        if one.kind != kind or one.form in not_theirs:
            continue
        before = text[found[at - 1].end if at else 0 : one.start]
        following = next((other for other in found[at + 1 :] if other.start >= one.end), None)
        after = text[one.end : following.start if following else len(text)]
        if _is_out(before, after, followed=following is not None):
            continue
        between, was = text[end : one.start], answer
        reason = _REASON.search(between) if was is not None else None
        if reason is not None and not _ENDS_ON.search(between, reason.end()):
            why.append(one)
            continue
        theirs.append(one)
        end = one.end
        if was is None or (was.form == one.form and not was.cut):
            answer = one
            continue
        either = _OR.search(between) is not None
        ends = _ENDS_ON.search(between) or _SO_IT_IS.search(between) or was.part_of(one)
        answer, sure = one, bool(ends) and not either
    if whole.kind == "numbers":
        # «21, porque al cuadrado es 441, y también −21»
        both = theirs if len({one.form for one in theirs}) > 1 else theirs + why
        if len({one.form for one in both}) > 1:
            return _both(both)
    return answer if answer is not None and sure and not answer.cut else None


def beside(said: Said, one: Expression) -> str:
    """What else the clause of one says, up to its reason."""
    before = _MARK.split(said.text[: one.start])[-1]
    after = _MARK.split(said.text[one.end :])[0]
    return f"{_TURNS.split(before)[-1]} {_REASON.split(after)[0]}"


def _is_out(before: str, after: str, *, followed: bool) -> bool:
    """Whether the words beside one, in its clause, say that it is not it."""
    clause = _MARK.split(before)[-1]
    if denied := _NOT_THIS.search(clause):
        rest = clause[denied.end() :]
        if not (_TURNS.search(rest) or _IT_IS.search(rest)):
            return True
    rest = _MARK.split(after)[0]
    if followed and rest == after and _ERROR_IS_NEXT.search(rest):
        return False
    return _WAS_WRONG.search(rest) is not None
