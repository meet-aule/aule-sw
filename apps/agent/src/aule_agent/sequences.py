"""The term that the tutor asks for of a sequence it tells: «5, 10, 20, 40… ¿qué número va en
el lugar 9?» is 5 × 2^8, and «3, 7, 11. ¿Qué número va en el lugar 20?» is 3 + (20 - 1) × 4.

The student's answer is judged against it, so only the plainest: one list of three whole
numbers at least, from the first one on, with the same added each time or the same times,
and no other number but the place asked and that rule. Three that only double, «5, 10, 20»,
may add one step more each time as well, «5, 10, 20, 35», so they are none unless the rule is
told. With any doubt it is none, and the question stays with the model.

Pure: no IO, and nothing here logs.
"""

import re
from collections import Counter
from collections.abc import Sequence
from fractions import Fraction
from typing import NamedTuple

from . import answers, equal_groups, powers, prices
from .closing import plain

_LIST = re.compile(
    # «…, 20, 40, 80» is not from the first one on.
    r"(?<![\w.,/^+*×÷=…-])(?<![.,/^+*×÷=…-] )\d{1,6}"
    r"(?:(?:, (?:(?:y|e|and) )?| (?:y|e|and) )\d{1,6}){2,11}"
    r"(?![\w/^]|[.,]\d|,? \d| ?[-+*×÷:=]| (?:por|mas|menos|entre|times|plus|minus)\b)"
)
_NUMBER = re.compile(r"\d+(?:[.,/]\d+)*")
# From the last mark before it.
_QUESTION = re.compile(r"(?:[^¿.!:;…\n?]|\.(?=\S))*\?\W*$")
_ORDINALS = {
    **{"cuart": 4, "quint": 5, "sext": 6, "septim": 7, "octav": 8, "noven": 9, "decim": 10},
    **{"fourth": 4, "fifth": 5, "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10},
}
_PLACE = r"(?:lugar|puesto|posicion|casilla|termino|place|position|spot|term)"
_ASKED_PLACE = re.compile(
    rf"\b{_PLACE} (?:(?:numero|number) )?(?P<number>\d{{1,3}})(?![\w/]|[.,]\d)"
    rf"|(?:\b(?P<ordinal>{'|'.join(_ORDINALS)})[oa]?|(?<![\w.,/])(?P<digits>\d{{1,3}})"
    rf" ?\.?(?:[ºª°]|[dtmvnr][oa]|st|nd|rd|th)) (?:{_PLACE}|numero|number)\b"
)
_ASKED_NEXT = re.compile(r"\b(?:sigue|seguiria|siguiente|viene|next)\b")
_ASKS = {"es": re.compile(r"\b(?:que|cual|cuanto)\b"), "en": re.compile(r"\b(?:what|which)\b")}
# All that the question may say, besides the words of what was told.
_SAYS = frozenset(
    "que cual cuanto numero valor termino va vale esta estara estaria es sera seria ocupa ocupara "
    "queda quedara quedaria ira iria aparece tiene tendra habra hay en el la de del lugar puesto "
    "posicion casilla sucesion secuencia serie patron lista esta esa y entonces ahora sigue "
    "seguiria siguiente viene despues si asi "
    "what which number value term goes comes is will be would in at the place position spot of "
    "this that sequence pattern series list next then now and s if it on".split()
)
# What may make it another sequence, or the place another one.
_DOUBT = re.compile(
    r"\b(?:no|ni|sin|nunca|salvo|excepto|menos|repit\w*|repet\w*|altern\w*|invert\w*|reves|atras|"
    r"faltan?|borr\w*|desord\w*|ultim[oa]s?|pares|impares|primos|"
    r"not|without|never|except|repeat\w*|backwards?|missing|last|odd|even|prime)\b|n['’]t\b"
)
# The rule, when it is told: «cada uno es el doble», "it triples each time".
_RULES = {
    Fraction(2): re.compile(r"\b(?:doble|dobla|duplica|doubles?|doubled|doubling|twice)\b"),
    Fraction(3): re.compile(r"\b(?:triple|triplica|triples?|tripled|tripling)\b"),
    Fraction(1, 2): re.compile(r"\b(?:la mitad|half|halves|halved)\b"),
}
_TIMES_IT = re.compile(r"(?:\b(?:por|times|by)|[×x*]) (?P<step>\d+)\b")
# The term as ``asked`` writes it, and a power as the model does, alone or times a number.
_ADDED = re.compile(r"(?P<first>\d+) (?P<sign>[-+]) \((?P<place>\d+) - 1\) × (?P<step>\d+)")
_MULTIPLIED = re.compile(
    r"(?:(?P<first>\d+)\s*(?P<times>[×*x·÷:/])\s*)?(?P<ratio>\d+)\^(?P<power>\d+)"
)
# As many of an arithmetic one as anybody would say in order.
_TOLD_IN_ORDER = 40


class _Rule(NamedTuple):
    """What is added each time, or what each one is multiplied by."""

    adds: bool
    step: Fraction


def asked(reply: str, language: str) -> str | None:
    """The operation, "5 × 2^8" or "3 + (20 - 1) × 4", of the term that a ``reply`` of the
    tutor's ends by asking for, and "11 + 4" for the next one. None for any other question,
    and with any doubt."""
    split = equal_groups.question_of(reply, language)
    if split is None:
        return None
    sentences, last, after = split
    for start in range(len(sentences), -1, -1):
        story = f"{''.join(sentences[start:])}{last}"
        found = _LIST.search(story)
        if found is None:
            continue
        before = "".join(sentences[:start])
        told = f"{story[: found.start()]} # {story[found.end() :]}"
        question = _QUESTION.search(told)
        if (
            question is None
            or not _asks_for_it(question.group(), told[: question.start()], language)
            or _DOUBT.search(told)
            or prices.sets_a_part(after)
            or not equal_groups.is_over(before, story, reply, language)
        ):
            return None
        terms = [int(number) for number in _NUMBER.findall(found.group())]
        rule, place = _rule_of(terms), _place(question.group())
        if (
            rule is None
            or place is None
            or 0 < place <= len(terms)
            or not _tells_only(f"{told} {after}", terms, rule, language)
        ):
            return None
        written = _written(terms, rule, place)
        worth = answers.value(written)
        whole = worth is not None and worth >= 0 and worth.denominator == 1
        return written if whole else None
    return None


def _asks_for_it(question: str, told: str, language: str) -> bool:
    """Whether a ``question`` is for a number of the sequence, in words that say nothing
    else but what was ``told``."""
    known = _SAYS | {*re.findall(r"[a-z]+", told)}
    rest = _ASKED_PLACE.sub(" ", question)
    return _ASKS[language].search(question) is not None and known.issuperset(
        re.findall(r"[a-z]+", rest)
    )


def _place(question: str) -> int | None:
    """The place that a ``question`` names, 0 for the next one, None for none or several."""
    places = list(_ASKED_PLACE.finditer(question))
    following = _ASKED_NEXT.search(question) is not None
    if len(places) + following != 1:
        return None
    if following:
        return 0
    said = places[0]
    return _ORDINALS[said["ordinal"]] if said["ordinal"] else int(said["number"] or said["digits"])


def _tells_only(said: str, terms: Sequence[int], rule: _Rule, language: str) -> bool:
    """Whether all that is ``said`` beside the ``terms`` and the place asked is of them: the
    rule, when it is told, where they begin and how many they are."""
    rest = _ASKED_PLACE.sub(" ", said)
    told = {step for step, says in _RULES.items() if says.search(rest)}
    told |= {Fraction(times["step"]) for times in _TIMES_IT.finditer(rest)}
    for says in _RULES.values():
        rest = says.sub(" ", rest)
    its_own = {abs(rule.step), 1 / abs(rule.step), Fraction(terms[0]), Fraction(len(terms))}
    doubles = rule == _Rule(False, Fraction(2)) and len(terms) == 3
    return (
        told <= (set() if rule.adds else {rule.step})
        and bool(told or not doubles)
        and its_own.issuperset(answers.value(number) for number in _NUMBER.findall(rest))
        and not answers.mentions_quantity(re.sub(r"\d+", " ", rest), language)
    )


def _rule_of(terms: Sequence[int]) -> _Rule | None:
    """What takes each of the ``terms`` to the next one. None when nothing does, or all."""
    steps = {other - one for one, other in zip(terms, terms[1:], strict=False)}
    if len(steps) == 1:
        step = Fraction(steps.pop())
        return _Rule(True, step) if step else None
    if 0 in terms:
        return None
    ratios = {Fraction(other, one) for one, other in zip(terms, terms[1:], strict=False)}
    ratio = ratios.pop()
    whole = ratio.denominator == 1 or ratio.numerator == 1
    return _Rule(False, ratio) if not ratios and whole else None


def _written(terms: Sequence[int], rule: _Rule, place: int) -> str:
    """The term as the platform works it out."""
    step = abs(rule.step)
    if rule.adds:
        sign = "+" if rule.step > 0 else "-"
        return (
            f"{terms[0]} {sign} ({place} - 1) × {step}" if place else f"{terms[-1]} {sign} {step}"
        )
    sign, step = ("×", step) if step > 1 else ("÷", 1 / step)
    return f"{terms[0]} {sign} {step}^{place - 1}" if place else f"{terms[-1]} {sign} {step}"


def on_the_way(expression: str) -> tuple[Fraction, ...]:
    """The numbers that a student says while they look for what an ``expression`` comes to,
    when it is the term of a sequence or a power: «2, 4, 8, 16», «5, 10, 20». None for any
    other."""
    if added := _ADDED.fullmatch(expression):
        step = Fraction(added["step"])
        times = range(min(int(added["place"]), _TOLD_IN_ORDER))
        first = Fraction(added["first"])
        sign = 1 if added["sign"] == "+" else -1
        return (*(first + sign * step * n for n in times), *(step * n for n in times))
    expression = powers.written(expression.strip())
    multiplied = _MULTIPLIED.fullmatch(expression)
    if multiplied is None or answers.value(expression) is None:
        return ()
    ratio, first = Fraction(multiplied["ratio"]), Fraction(multiplied["first"] or 1)
    raised = [ratio**n for n in range(int(multiplied["power"]) + 1)]
    divides = (multiplied["times"] or "") in {"÷", ":", "/"}
    terms = [first / one if divides and one else first * one for one in raised]
    return (*raised, *terms)


def is_of(row: Sequence[int], expression: str) -> bool:
    """Whether the numbers of ``row``, one after another, are the sequence that an
    ``expression`` has a later term of, or the power that it grows by: «5, 10, 20, 40» is of
    5 × 2^8, of 40 × 2 and of 2^8."""
    rule = _rule_of(row) if len(row) > 2 else None
    worth = answers.value(expression)
    if rule is None or worth is None:
        return False
    step = abs(rule.step)
    step = step if rule.adds or step > 1 else 1 / step
    expression = powers.written(expression.strip())
    alone = _MULTIPLIED.fullmatch(expression)
    if alone is not None and alone["first"] is None:
        return not rule.adds and step == int(alone["ratio"])
    numbers = {answers.value(number) for number in _NUMBER.findall(expression)}
    if step not in numbers or numbers.isdisjoint({Fraction(row[0]), Fraction(row[-1])}):
        return False
    if rule.adds:
        further = (worth - row[-1]) / rule.step
        return further > 0 and further.denominator == 1
    later = (row[-1] * rule.step**n for n in range(1, powers.LARGEST_EXPONENT + 1))
    return worth in later


def asks_a_part(said: str, expression: str, language: str) -> bool:
    """Whether what the tutor ``said`` last, with the term of ``expression`` still to find,
    asks for something else: «¿por cuánto se multiplica?», «¿y en el lugar 5?». Its answer,
    right or wrong, is none to the whole."""
    text = answers.in_digits(" ".join(plain(said).split()), language)[0]
    _, question, after = prices.last_question(text)
    if prices.sets_a_part(after):
        return True
    if not question or prices.asks_again(question):
        return False
    rest = _ASKED_PLACE.sub(" ", question)
    if not _SAYS.issuperset(re.findall(r"[a-z]+", rest)) or _NUMBER.search(rest):
        return True
    added, multiplied = _ADDED.fullmatch(expression), _MULTIPLIED.fullmatch(expression)
    place = int(added["place"]) if added else int(multiplied["power"]) + 1 if multiplied else 0
    return _place(question) != place


def asks_for_it(said: str, expression: str, language: str) -> bool:
    """Whether what the tutor ``said`` last asks for the term that an ``expression`` is, the
    model's or ours, and the numbers it names are only of that sequence."""
    if (again := asked(said, language)) is not None:
        return answers.value(again) == answers.value(expression)
    its_own = on_the_way(expression)
    if not its_own or asks_a_part(said, expression, language):
        return False
    rest = _ASKED_PLACE.sub(" ", answers.in_digits(" ".join(plain(said).split()), language)[0])
    return all(answers.value(number) in its_own for number in _NUMBER.findall(rest))


def is_theirs(reply: str, said: Sequence[str], language: str) -> bool:
    """Whether the student, who ``said`` these lines, told the sequence of ``reply`` before."""
    wanted = _told(reply, language)[-1:]
    return any(
        not wanted[0] - theirs for line in said for theirs in _told(line, language) if wanted
    )


def _told(said: str, language: str) -> list[Counter[str]]:
    """The numbers of each list in what was ``said``."""
    text = answers.in_digits(" ".join(plain(said).split()), language)[0]
    return [Counter(_NUMBER.findall(told.group())) for told in _LIST.finditer(text)]
