"""What a student says they did to come to the answer they have just given: «14, sumé el 8
de la A con el 6 de la B».

After a «porque» nobody takes those numbers for another answer, but few children say it.
So the same words with none are their working when they say so themselves, by what was done
or by what each number is, and the numbers come to that answer. In any doubt they are not:
a sum that comes to something else may be a second thought.

Pure: no IO, and nothing here logs.
"""

import math
import re
from collections.abc import Callable, Sequence
from fractions import Fraction
from itertools import pairwise

# What is done with the numbers, by every word that says it, with no accents.
_SAYS_IT = {
    "+": "sume sumo suma sumas sumando sumamos sumado junte junto juntando juntamos agregue "
    "agregando anadi uni conte contando mas plus added adding counted counting",
    "-": "reste resto resta restando restamos quite quito quitando quitamos saque sacando "
    "descontando menos minus subtracted subtracting took taking",
    "*": "multiplique multiplico multiplicando multiplicamos multiplicacion por x times "
    "multiplied multiplying",
    "/": "dividi divido dividiendo dividimos division reparti repartiendo entre divided dividing",
}
_DONE = {word: done for done, words in _SAYS_IT.items() for word in words.split()}
# What only joins two numbers, and with none says nothing: «16, y más».
_JOINS = frozenset("mas plus menos minus por x times entre".split())
_COMES_TO: dict[str, Callable[[Sequence[Fraction]], Fraction | None]] = {
    "+": sum,
    "-": lambda numbers: 2 * max(numbers) - sum(numbers),
    "*": math.prod,
    "/": lambda numbers: max(numbers) ** 2 / math.prod(numbers) if all(numbers) else None,
}
# The small words beside them, and what an exercise calls its numbers.
SMALL = frozenset(_DONE) | frozenset(
    "el la los las un una uno de del con y a al le les lo me que es son da dio sale salio porque "
    "pues yo solo nomas primero luego despues hice use cada otro otra todo todos toda todas ambos "
    "ambas juntos juntas tiene tienen hay cuesta cuestan vale valen barra barras numero numeros "
    "cantidad cantidades precio precios sol soles "
    "the of with to from and then i we it is has have all both each bar bars number numbers "
    "price prices cost costs because".split()
)
_GIVES = frozenset("es son da dio sale salio is".split())
_ALL_OF_THEM = frozenset("los las the".split())
# That there was more than one of what they name: «sumé la A y la B», «conté todos los panes».
_MORE_THAN_ONE = frozenset(
    "y con mas todo todos toda todas ambos ambas juntos juntas and with plus all both".split()
)
# Where it begins when the hearing writes no comma: «14 sumé el 8 con el 6».
BEGINS = (
    r"(?:(?:es que|porque|pues|yo|because|i|we|le|les|l[oa]s?) )*"
    r"(?:(?:sum|junt|agregu|cont|rest|quit|saqu|multipliqu)[eé]|añad[ií]|un[ií]|divid[ií]"
    r"|repart[ií]|(?:sum|junt|agreg|cont|rest|quit|multiplic)ando|dividiendo"
    r"|added|counted|subtracted|multiplied|divided)\b"
)
# After a «pero», that it went wrong: «creo que 14, pero sumé el 8 dos veces». Not «conté dos
# veces», which checks it, nor what was wrong in the exam or before.
_WENT_WRONG = re.compile(
    r"\b(?:pero|but)\b(?P<how>[^.!?]*\b(?:"
    r"(?:sume|junte|agregue|conte|reste|quite|multiplique|dividi|hice|puse) (?:\w+ ){0,2}mal"
    r"|(?:sume|junte|conte|reste|quite|puse) (?:el|la|los|las|\d+) (?:\w+ ){0,5}(?:dos|2) veces"
    r"|(?:me (?:olvide|salte|comi)|olvide)(?! de (?:poner|escribir|decir)\b)"
    r"|me falto|me equivoque|forgot|missed|skipped"
    r"|(?:added|counted) (?:\w+ ){1,5}twice|(?:did|added|counted) (?:\w+ ){0,2}wrong"
    r")\b[^.!?]*)"
)
_ONCE = re.compile(
    r"\b(?:examen|prueba|antes|ayer|primero|principio|exam|test|before|first|yesterday)\b"
)
_SIGNS = (
    (re.compile(r"\+"), " más "),
    (re.compile(r"(?<=\d)\s*[-–−]\s*(?=\d)"), " menos "),
    (re.compile(r"(?<=\d)\s*[x×*·]\s*(?=\d)", re.IGNORECASE), " por "),
    (re.compile(r"÷"), " entre "),
    (re.compile(r"="), " es "),
)


def went_wrong(said: str) -> str:
    """What a turn says, with no accents, of how its own working went wrong after its
    answer. "" when it says nothing of it."""
    found = _WENT_WRONG.search(said)
    return "" if found is None or _ONCE.search(found["how"]) else found["how"]


def in_words(text: str) -> str:
    """A text with its signs as they are said."""
    for sign, said in _SIGNS:
        text = sign.sub(said, text)
    return text


# A word of a text, with what it is worth when it is a number.
Word = tuple[str, Fraction | None]


def numbers_of(said: Sequence[Word]) -> list[Fraction]:
    """The numbers of a text, without one that only counts the others: «los dos juntos»."""
    numbers = [(at, worth) for at, (_, worth) in enumerate(said) if worth is not None]
    return [
        worth
        for at, worth in numbers
        if not (at and said[at - 1][0] in _ALL_OF_THEM and worth == len(numbers) - 1)
    ]


def comes_to(
    said: Sequence[Word],
    answer: Fraction,
    given: Sequence[Sequence[Fraction]],
    *,
    names_them: bool,
) -> bool:
    """Whether ``said`` is how to come to ``answer`` from the numbers that the question
    gives, in its text or in its drawing: with all of them when it has none, «sumé las dos
    barras», and does not name only one, «sumé la A». ``names_them``: it says what the
    numbers are of, which tells «14, la A tiene 8 y la B tiene 6» from three answers."""
    done = {_DONE[word] for word, worth in said if worth is None and word in _DONE}
    if len(done) > 1 or not (done or names_them):
        return False
    last = said[-2:]
    if len(last) == 2 and last[0][0] in _GIVES and last[1][1] == answer:
        # «8 más 6 son 14»
        said = said[:-2]
    numbers = [worth for _, worth in said if worth is not None]
    counts = [[*all_of_it] for all_of_it in given if len(all_of_it) > 1]
    all_of_them = [
        ones
        for ones in counts
        for before, (_, worth) in pairwise([("", None), *said])
        if worth == len(ones) and before[0] in _ALL_OF_THEM and numbers == [worth]
    ]
    if not numbers:
        all_of_them = counts
    theirs = {number for all_of_it in given for number in all_of_it}
    ways = [_COMES_TO[way] for way in done or _COMES_TO]
    if len(numbers) > 1 and theirs.issuperset(numbers):
        return any(way(numbers) == answer for way in ways)
    words = {word for word, worth in said if worth is None}
    only_one = names_them and not numbers and words.isdisjoint(_MORE_THAN_ONE)
    if only_one or not words & (_DONE.keys() - _JOINS):
        return False
    return any(way(ones) == answer for way in ways for ones in all_of_them)
