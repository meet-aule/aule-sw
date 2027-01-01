"""What the mean that the tutor asks for comes to: «¿Cuál es el promedio de 5, 9 y 10?» is
(5 + 9 + 10) ÷ 3.

The student's answer is judged against it, so only the plainest: the whole numbers of one
list and no other, all of them in it, and a mean that comes out exact. With any doubt it is
none, and the question stays with the model.

Pure: no IO, and nothing here logs.
"""

import re
from collections import Counter
from collections.abc import Sequence
from fractions import Fraction

from . import answers, equal_groups, prices
from .closing import plain

_MEAN = re.compile(r"\b(?:promedio|media aritmetica|average|mean)\b")
# «What does the average of them mean?» asks for no number.
_ASKS = {
    "es": re.compile(r"\b(?:cual|cuant[oa]s?)\b"),
    "en": re.compile(r"\bwhat(?: is| was|['’]?s)\b|\bhow (?:much|many)\b"),
}
_LIST = re.compile(r"(?<![\w.,/])\d{1,4}(?:, \d{1,4})*,? (?:y|e|and) \d{1,4}(?![\w/]|[.,]\d)")
_THEIR_LIST = re.compile(r"\d+(?:(?:,? (?:y|e|and) |, ?)\d+)+")
_NUMBER = re.compile(r"\d+(?:[.,/]\d+)*")
# One is left out, or it is not exact.
_NOT_ALL = re.compile(
    r"\b(?:no|ni|ya|sin|nunca|solo|tambien|aprox\w*|estim\w+|redond\w+|"
    r"not|without|never|only|already|also|about|around|roughly|round\w*)\b|n['’]t\b"
)
# What it takes first, set with no question: «suma los números».
_ADDS = re.compile(r"\b(?:suma|sumen|junta|cuenta|add|count)\b")
# All that the question may say, besides the words of what was told.
_SAYS = frozenset(
    "cual cuanto cuantos cuantas es son fue era seria sera el la los las tu su mi de del en por "
    "dia esos estos numeros promedio media aritmetica entonces ahora y e "
    "what how much many is was are would be the your his her their my of these those numbers "
    "average mean on per day a and did do does s".split()
)


def asked(reply: str, language: str) -> str | None:
    """The operation, "(5 + 9 + 10) ÷ 3", of the mean that a ``reply`` of the tutor's ends by
    asking for. None for any other question, and with any doubt."""
    split = equal_groups.question_of(reply, language)
    if split is None:
        return None
    sentences, question, after = split
    if not _MEAN.search(question) or not _ASKS[language].search(question):
        return None
    for start in range(len(sentences), -1, -1):
        told = "".join(sentences[start:])
        found = _LIST.search(f"{told}{question}")
        if found is None:
            continue
        story = f"{told}{question}"
        numbers = _NUMBER.findall(found.group())
        # «La media» is no half here.
        rest = _MEAN.sub(" ", f"{story[: found.start()]} # {story[found.end() :]} {after}")
        known = _SAYS | set(re.findall(r"[a-z]+", told))
        mean = sum(Fraction(number) for number in numbers) / len(numbers)
        if (
            # «En tres días»: as many as there are.
            _NUMBER.findall(rest) not in ([], [str(len(numbers))])
            or answers.mentions_quantity(re.sub(r"\d+", " ", rest), language)
            or equal_groups.changes(rest)
            or _NOT_ALL.search(rest)
            or not known.issuperset(re.findall(r"[a-z]+", question))
            or not equal_groups.is_over("".join(sentences[:start]), story, reply, language)
            or 100 % mean.denominator
        ):
            return None
        return f"({' + '.join(numbers)}) ÷ {len(numbers)}"
    return None


def asks_a_part(said: str, language: str) -> bool:
    """Whether what the tutor ``said`` last, with a mean still to find, asks for something
    else: «¿cuánto suman?». Its answer, right or wrong, is none to the whole."""
    if asked(said, language) is not None:
        return False
    text = answers.in_digits(" ".join(plain(said).split()), language)[0]
    told, question, after = prices.last_question(text)
    if prices.sets_a_part(after) or _ADDS.search(after):
        return True
    if not question or prices.asks_again(question):
        return False
    known = _SAYS | set(re.findall(r"[a-z]+", told))
    return not (_MEAN.search(question) and known.issuperset(re.findall(r"[a-z]+", question)))


def is_theirs(reply: str, said: Sequence[str], language: str) -> bool:
    """Whether the student, who ``said`` these lines, listed the numbers of ``reply`` before.
    «5 más 9 más 10 son 24» is no list: they added what the tutor had told."""
    wanted = Counter(_NUMBER.findall((asked(reply, language) or "").partition(")")[0]))
    return any(
        not wanted - Counter(_NUMBER.findall(told.group()))
        for line in said
        for told in _THEIR_LIST.finditer(answers.in_digits(plain(line), language)[0])
    )
