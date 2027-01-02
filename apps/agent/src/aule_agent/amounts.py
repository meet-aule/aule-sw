"""The numbers of an exercise asked aloud, against those of the drawing up, and whether
that drawing has anything left to find.

They were compared digit by digit, and the 3 of «S/ 3,40» was taken for the one of 1/3:
the card of two fractions stayed under a problem about money. So an amount with decimals,
a price and a fraction are each one number, told by what they are worth. On the drawing
their digits count too, for the whole numbers a step of it has: its sixths, or the 40
céntimos of its price.

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Iterator, Mapping, Set
from dataclasses import dataclass
from fractions import Fraction
from itertools import combinations
from math import lcm
from typing import Any, NamedTuple

from . import answers, board

# «1/3», «3 soles con 40», «3,40» and «S/ 3». «3,7,11» is a sequence, and «1,250» is
# left as it stands: it may be a thousand or a decimal.
_AMOUNT = re.compile(
    r"(?<![\d/.,])(?P<top>\d{1,6})/(?P<bottom>\d{1,6})(?![\d/])"
    r"|(?<![\d.,])(?P<coins>\d{1,6})\s+(?:sol(?:es)?|dollars?)\s+(?:con|y|and)\s+(?P<cents>\d{1,2})\b"
    r"|(?<![\d.,])(?P<decimal>\d{1,6}[.,]\d{1,2}|0[.,]\d{1,6})(?![.,]?\d)"
    r"|(?:\bs/|\$)\s*(?P<price>\d{1,6})(?![.,]?\d)"
)
_WHOLE = re.compile(r"\d+")


class _Amount(NamedTuple):
    worth: Fraction
    digits: frozenset[str]
    # Of a fraction, its denominator; 0 for any other.
    bottom: int


def _read(text: str) -> tuple[str, list[_Amount]]:
    """The text without its amounts, and what they are."""
    read = []
    for found in _AMOUNT.finditer(text):
        top, bottom, coins, cents, decimal, price = found.groups()
        if top:
            if not int(bottom):
                continue
            worth = Fraction(int(top), int(bottom))
        elif coins:
            worth = int(coins) + Fraction(int(cents), 100)
        else:
            worth = Fraction((decimal or price).replace(",", "."))
        read.append(_Amount(worth, frozenset(_WHOLE.findall(found.group())), int(bottom or 0)))
    return _AMOUNT.sub(" ; ", text), read


class Told(NamedTuple):
    """The numbers of a text: those of the drawing, or worked out of its fractions, and
    the others, each as it stands or, an amount, by what it is worth."""

    known: frozenset[str]
    new: frozenset[str]


@dataclass(frozen=True)
class Up:
    """The numbers of a drawing: every one digit by digit, those that are no part of a
    fraction it writes, what its amounts and numbers are worth, the soles and the
    céntimos of its amounts, and what a step with its fractions may have."""

    digits: frozenset[str]
    apart: frozenset[str]
    worth: frozenset[Fraction]
    parts: frozenset[Fraction]
    worked: frozenset[Fraction]
    bottoms: frozenset[int]

    def told(
        self, text: str, language: str, *, apart: bool = False, as_written: bool = False
    ) -> Told:
        """The numbers of ``text`` against these. ``apart``: it tells a problem of other
        things, where a whole number is none of a fraction's. ``as_written``: nor is one
        that only a step with these may have."""
        rest, amounts = _read(board.in_digits(text, language))
        digits, known, new = self.apart if apart or as_written else self.digits, set(), set()
        for number in _WHOLE.findall(rest):
            (known if number in digits else new).add(number)
        for amount in amounts:
            has = amount.worth in self.worth if as_written else self._has(amount)
            (known if has else new).add(f"={amount.worth}")
        return Told(frozenset(known), frozenset(new))

    def draws(self, terms: str, language: str) -> bool:
        """Whether most of these numbers are on the drawing, by what they are worth."""
        worth = list(_values(terms, language))
        return 2 * sum(each in self.worth for each in worth) > len(worth)

    def _has(self, amount: _Amount) -> bool:
        if amount.worth in self.worth:
            return True
        if not amount.bottom:
            return amount.worth in self.parts
        return (
            amount.worth in self.worked
            or amount.bottom in self.bottoms
            or str(amount.bottom) in self.digits
        )


def up(drawing: Mapping[str, Any], language: str) -> Up:
    """The numbers of the drawing up."""
    apart: set[str] = set()
    parts: set[Fraction] = set()
    worth, bottoms = set(board.fractions_up(drawing, language)), set()
    for text in board.texts_up(drawing, language):
        rest, amounts = _read(text)
        whole = _WHOLE.findall(rest)
        apart.update(whole)
        worth.update(Fraction(number) for number in whole if len(number) <= 6)
        for amount in amounts:
            worth.add(amount.worth)
            if amount.bottom:
                bottoms.add(amount.bottom)
            else:
                # «2,50 + 1,20» goes by its soles and by its céntimos.
                apart |= amount.digits
                parts |= {Fraction(int(amount.worth)), amount.worth % 1} - {0}
    worked: set[Fraction] = set()
    for one, two in combinations(sorted(worth)[:6], 2) if bottoms else ():
        worked |= {one + two, two - one, one * two}
    bottoms |= {lcm(one, two) for one, two in combinations(bottoms, 2)}
    bottoms |= {one * two for one, two in combinations(bottoms, 2)}
    return Up(
        frozenset(board.numbers_up(drawing, language)),
        frozenset(apart),
        frozenset(worth),
        frozenset(parts),
        frozenset(worked),
        frozenset(bottoms),
    )


# --- a card with nothing left to find ------------------------------------------------

# A question, or a gap in place of a number.
_TO_FIND = re.compile(r"[?¿_□▢☐…]|\.{3}")
_A_PRICE = re.compile(r"(?:\bs/|\$)\s*(?=\d)")
_OPERATION = re.compile(r"\d\s*[-−+×x*·÷:^]\s*\d|\d\s+/\s+\d")
_AT_THE_END = re.compile(r"\d[\d\s.,/()+×x*·÷:^−-]*$")
_AT_THE_START = re.compile(r"\s*(\d+(?:[.,/]\d+)?)(?![\d\s]*[-−+×x*·÷:/]\s*\d)")


def results(drawing: Mapping[str, Any], language: str) -> frozenset[Fraction]:
    """What the computations of a card come to, when each has its right result written
    («6 × 4 = 24»): there is nothing left to find on it. Empty while it asks for
    something else, in any of its lines."""
    if drawing.get("kind") != "exercise" or "respond" in drawing:
        return frozenset()
    texts = board.texts_up(drawing, language)
    asked = {
        answers.value(answers.asked_computation(text, language) or "")
        for text in texts
        if _TO_FIND.search(text)
    }
    lines = [_A_PRICE.sub("", text) for text in texts if not _TO_FIND.search(text)]
    found = {_result(line) for line in lines if _OPERATION.search(line)}
    # «¿Cuánto es 6 × 4?» over «6 × 4 = 24» is answered.
    return frozenset() if None in found or not asked <= found else frozenset(found)


def _result(line: str) -> Fraction | None:
    """What a computation written with its result comes to; None without it, or when it
    is not right."""
    asked, *steps = line.split("=")
    if not steps:
        return None
    first, last = _AT_THE_END.search(asked), _AT_THE_START.match(steps[-1])
    if not first or not last:
        return None
    worth = {answers.value(each) for each in (first.group(), *steps[:-1], last.group(1))}
    return worth.pop() if len(worth) == 1 else None


def _values(text: str, language: str) -> Iterator[Fraction]:
    rest, amounts = _read(board.in_digits(text, language))
    yield from (amount.worth for amount in amounts)
    yield from (Fraction(number) for number in _WHOLE.findall(rest) if len(number) <= 6)


def has_any(text: str, worth: Set[Fraction], language: str) -> bool:
    """Whether a text has one of these numbers, however it writes it."""
    return not worth.isdisjoint(_values(text, language))
