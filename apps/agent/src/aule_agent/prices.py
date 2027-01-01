"""What two prices that the tutor tells come to: «Un jugo cuesta S/ 4,70 y un pan, S/ 1,60.
¿Cuánto cuestan los dos?» is 4,70 + 1,60, and «Pagas con S/ 20 algo de S/ 12,60. ¿Cuánto te
dan de vuelto?» and «Tienes S/ 20 y compras un libro de S/ 12,60. ¿Cuánto te queda?» are
20 - 12,60. So is what they ask with no story, «¿Cuánto es S/ 4,70 más S/ 1,60?».

The student's answer is judged against it, so only the plainest: two prices and no other
number, one thing for each, and the question of both together, of the change or of what is
left. With three things, with «dos jugos» or with any doubt it is none, and the story stays
with the model.

Pure: no IO, and nothing here logs.
"""

import re
from collections import Counter
from collections.abc import Sequence
from typing import NamedTuple

from . import answers, equal_groups
from .closing import plain

_SOLES = r"sol(?:es)?"
_COINS = rf"(?:{_SOLES}|dolar(?:es)?|dollars?)"
_CENTS = r"(?:centimos?|centavos?|cents?)"
_PRICE = re.compile(
    r"(?<![\w.,/$])(?:"
    r"(?P<mark>s/\.?|us\$|\$) ?(?P<marked>\d{1,4}(?:[.,]\d\d?)?)"
    # «4,70 soles», «4 soles con 70 centimos», «4 soles con 70», "4 dollars and 30 cents".
    rf"|(?P<told>\d{{1,4}}(?:[.,]\d\d?)?) (?P<coins>{_COINS})"
    rf"(?: (?:(?:con |y |and )?(?P<cents>\d\d?) {_CENTS}|(?:con )?(?P<bare>\d\d)(?! {_COINS})))?"
    rf"|(?P<only>\d\d?) {_CENTS}"
    # «… y un pan, 1,60», beside another that has its coins.
    r"|(?P<plain>\d{1,3}[.,]\d\d)"
    r")(?![\w/]|[.,]\d)"
)
# What makes the price of a thing another one than the one told.
_ALTERS = re.compile(
    r"\b(?:descuentos?|ofertas?|promocion(?:es)?|rebaj\w+|propinas?|impuestos?|envio|gratis|"
    r"regal\w+|prest\w+|deb(?:es?|ia|ias)|ahorr\w+|sub(?:e|io|en)|baj(?:a|o|an)|"
    r"discounts?|sale|off|tips?|tax|free|gifts?|len[dt]\w*|owes?|sav(?:es?|ed|ings))\b"
)
# What may make several things of one, or an amount that is not exact.
_SEVERAL = re.compile(
    r"\b(?:cada|c/u|por unidad|unos|unas|los|las|varios|varias|muchos|muchas|algunos|algunas|"
    r"tambien|aprox\w*|estim\w+|redond\w+|each|every|per|some|many|several|few|also|too|about|"
    r"around|roughly|round\w*)\b"
)
_TWO_OF_THEM = re.compile(r"\b(?:los|las) dos\b")
# Told of one of them, it may not be paid: «ya pagaste el pan», «no llevas el pan».
_NOT_ALL = re.compile(r"\b(?:no|ni|ya|sin|nunca|solo|not|already|without|never|only)\b|n['’]t\b")
# «Si compras…», that only puts the case. Any other «si» may change it.
_SUPPOSES = re.compile(
    r"\b(?:si (?=(?:compras?|llevas?|pagas?|das?|entregas?|tienes?|l[oa] compras?)\b)"
    r"|if (?=(?:you|he|she|they) (?:buy|pay|give|have|has)))"
)
# What stands before the name of one thing. «A» is no article in Spanish.
_ONE = {"es": "(?:un|una|el|la)", "en": "(?:an?|the)"}
_A_THING = {
    "es": re.compile(rf"\b(?:{_ONE['es']}|uno|algo)\b"),
    "en": re.compile(rf"\b(?:{_ONE['en']}|something|it)\b"),
}
# Two things before one price: «un jugo y un pan cuestan S/ 4,70».
_THINGS = {
    language: re.compile(
        rf"\b{one} [a-z]+(?:(?: [a-z]+){{0,3}}?,? (?:y|and|con|with)|,) {one} [a-z]"
    )
    for language, one in _ONE.items()
}
_NAMED = {
    language: re.compile(rf"\b(?!(?:el|the) (?:total|precio|price|vuelto|change)){one} ([a-z]+)")
    for language, one in _ONE.items()
}
_ASKS = {
    "es": re.compile(r"\b(?:cuanto|cual)\b"),
    "en": re.compile(r"\b(?:how much|what)\b"),
}
_BOTH = re.compile(
    r"\b(?:(?:los|las) dos|ambos|ambas|juntos|juntas|en total|el total|todo|"
    r"both|together|altogether|in total|the total)\b"
)
# All that may stand between the last price and the question: nothing of another thing.
_LEADS_TO_IT = re.compile(
    r"(?: (?:bill|note))?[\s.,;:¿]*(?:entonces|ahora|then|so|now)?[\s.,;:¿]*"
    r"(?:(?:si (?:compras?|llevas?) (?:(?:los|las) dos|ambos|ambas)"
    r"|if (?:you|he|she|they) buys? (?:both|them both))[\s.,;:¿]*)?"
)
# What is left of the money someone has, when the same one buys: «Ana tiene S/ 20 y Luis
# compra…» is another story. By who has it: what they do, and how the question names them.
_KEEPS = {
    "es": (
        ("tienes|tenias", "compras|compraste", "gastas|gastaste", "tu", "te"),
        ("tiene|tenia", "compra|compro", "gasta|gasto", "el|ella", "le"),
    ),
    "en": (
        ("you have|you had", "buy|bought", "spend|spent", "you", "you"),
        ("has|had", "buys|bought", "spends|spent", "he|she", "he|she"),
    ),
}
_LEFT = {
    "es": r"cuanto (?:(?:dinero|plata) )?(?:{whose}) (?:queda|quedara|quedaria|sobra|sobrara)",
    "en": r"how much (?:money )?(?:(?:do|does|will|did) (?:{whose}) have left|is left|will be left)"
    r"(?: over)?",
}
_LEFT_AFTER = {
    "es": r"(?: (?:ahora|al final|despues de (?:la compra|comprarl[oa]|pagar(?:l[oa])?)))?",
    "en": r"(?: (?:now|at the end|after (?:buying|paying for) it))?",
}
_KEEPING = {
    language: [
        re.compile(
            rf"(?P<before>.*)\b(?:{has}) #[ .,;]*(?:"
            rf"(?:(?:y|and) )?(?:(?:{who}) )?(?:"
            rf"(?:[ts]e )?(?:{buys}) {_ONE[language]} [a-z]+(?: de [a-z]+)?"
            r" (?:de|a|por|en|for|at|that costs?|que (?:cuesta|vale)) #"
            rf"|(?:{spends}) #(?: (?:en|on) {_ONE[language]} [a-z]+)?)"
            rf"|(?:(?:y|and) )?{_ONE[language]} [a-z]+(?: de [a-z]+)? (?:cuesta|vale|costs?) #"
            rf"[ .,;]*(?:si l[oa] (?:{buys})|if (?:{who}) (?:{buys}) it)"
            r")[ .,;¿]*(?:(?:entonces|ahora|then|so|now)[ ,¿]*)?"
            rf"(?P<asks>{_LEFT[language].format(whose=whose)}){_LEFT_AFTER[language]} ?\?\s*"
        )
        for has, buys, spends, who, whose in _KEEPS[language]
    ]
    for language in _ONE
}
_OF_WHAT_IS_LEFT = re.compile(
    "|".join(rf"\b{_LEFT[language].format(whose='[a-z]+')}\b" for language in _LEFT)
)
_OF_CHANGE = re.compile(r"\b(?:vuelto|devuelven?|devolveran?|change)\b")
# All that each question may say, besides the things of its story.
_SAYS_OF_BOTH = frozenset(
    "cuanto cual cuesta cuestan costaran costarian vale valen es seria sera suman salen paga pagas "
    "pagan pagaras pagarias pagara pagaria gasta gastas gastan te me se el los las dos ambos ambas "
    "juntos juntas en total todo cosas por de precio costo entonces ahora y si comprar "
    "compras compra "
    "how much do does did they it both cost together in altogether total the price what is for of "
    "you we he she pay pays will would be to buy buys and if s things".split()
)
_SAYS_OF_CHANGE = frozenset(
    "cuanto cual de el tu su vuelto te le dan da daran dara van va a dar devuelve devuelven "
    "devolvera devolveran tienen que corresponde recibe recibes recibiras recibir es sera seria "
    "toca entonces ahora "
    "how much what is your his her their the change do does will should you he she they get gets "
    "back receive give gives be s".split()
)
# A part of the work, and not what it all comes to: «¿cuántos soles hay?», «suma solo los
# céntimos». «Revisa los céntimos» sends them back to the whole.
_SETS_A_PART = re.compile(
    r"\b(?:primero|solo|solamente|first|only)\b|\b(?:sum|junt|cuent|add|count)[a-z]*\b[^.!?]*"
    r"\b(?:soles|centimos?|enteros|dollars|cents)\b"
)
_A_PART = re.compile(
    r"\b(?:soles|centimos?|enter[oa]s?|decimal(?:es)?|primero|antes|solo|solamente|parte|falt\w+|"
    r"dollars?|cents?|whole|first|before|only|part|missing)\b"
)
# An operation of two prices with no story: «¿cuánto es S/ 4,70 más S/ 1,60?».
_ADDS = frozenset({"mas", "plus", "+"})
_LEADS = r"(?:(?:y|ahora|entonces|a ver|bien|listo|and|now|so|then|ok|okay|what about)[ ,:¿]+)*"
_OPERATES = "mas|menos|plus|minus|[-+−]"
_OUTRIGHT = {
    language: re.compile(
        rf"¿?{_LEADS}¿?(?:{amount} # (?P<sign>{_OPERATES}) #"
        rf"|# (?P<led>{_OPERATES}) #[ ,:¿]+{amount}) ?\?"
    )
    for language, amount in (
        ("es", r"(?:cuanto (?:es|son|da|dan|sera|seria|suman?|te (?:da|sale)))"),
        ("en", r"(?:how much (?:is|are|does it make|do you get)|what(?: is|['’]s))"),
    )
}
# The whole as an operation: «¿cuánto es S/ 20 menos S/ 12,60?».
_AS_AN_OPERATION = re.compile(r"(?:#|\b\d+) *(?:mas|plus|menos|minus|[-+−]) *(?:#|\d+\b)")
# All that may ask for the result again, whatever the exercise: «¿cuánto te sale ahora?».
_AGAIN = frozenset(
    "que cuanto cual te sale salio da dio ahora entonces otra vez de nuevo lo intentas intentamos "
    "pruebas es la tu respuesta resultado how much what do did you get now so try again is your "
    "the answer want to it can s".split()
)
_PAID = re.compile(
    r"\b(?:(?:con|with|das?|entregas?|gives?)(?: (?:un|una|an?))?(?: (?:billete|moneda) de)?"
    r"|billete de)$"
)


class _Price(NamedTuple):
    cents: int
    coins: str
    start: int
    end: int


def asked(reply: str, language: str) -> str | None:
    """The operation, "4,70 + 1,60" or "20 - 12,60", of the two prices that a ``reply`` of
    the tutor's ends by asking about. None for any other question, and with any doubt."""
    split = equal_groups.question_of(reply, language)
    if split is None:
        return None
    sentences, question, after = split
    outright = _asked_outright(question, after, language)
    if outright is not None:
        return outright
    for start in range(len(sentences), -1, -1):
        story = f"{''.join(sentences[start:])}{question}"
        prices = _prices(story)
        if len(prices) < 2:
            continue
        before = "".join(sentences[:start])
        if _told_otherwise(story, after, prices, language) or not _is_over(
            before, story, reply, language
        ):
            return None
        return _operation(story, len(story) - len(question), prices, language)
    return None


def _asked_outright(question: str, after: str, language: str) -> str | None:
    """The sum or the difference of two prices that a ``question`` asks with no story."""
    asks = _OUTRIGHT[language].fullmatch(" ".join(_PRICE.sub("#", question).split()))
    prices = _prices(question)
    if (
        asks is None
        or len(prices) != 2
        or len({price.coins for price in prices} - {""}) > 1
        or not all(price.cents for price in prices)
        or answers.mentions_quantity(after, language)
        or sets_a_part(after)
    ):
        return None
    first, second = prices
    adds = (asks["sign"] or asks["led"]) in _ADDS
    if not adds and first.cents <= second.cents:
        return None
    return f"{_written(first, language)} {'+' if adds else '-'} {_written(second, language)}"


def is_theirs(reply: str, said: Sequence[str], language: str) -> bool:
    """Whether the student, who ``said`` these lines in order, told the two prices of
    ``reply`` before, in one of them or in two together."""
    wanted = Counter(price.cents for price in _prices(_read(reply, language))[-2:])
    return any(
        not wanted - Counter(price.cents for price in _prices(_read(two, language)))
        for two in (" . ".join(said[at : at + 2]) for at in range(len(said)))
    )


def asks_a_part(said: str, language: str) -> bool:
    """Whether what the tutor ``said`` last, with the two prices still to add or the change to
    find, asks for something else: «Junta los soles. ¿Cuántos hay?». Its answer, right or
    wrong, is none to the whole."""
    if asked(said, language) is not None:
        return False
    told, question, after = last_question(_PRICE.sub(" # ", _read(said, language)))
    if sets_a_part(after):
        return True
    if not question:
        return False
    if _A_PART.search(question):
        return True
    words = set(re.findall(r"[a-z]+", _AS_AN_OPERATION.sub(" ", question, count=1)))
    if _OF_WHAT_IS_LEFT.match(question.strip()):
        return False
    whole = _BOTH.search(question) or _OF_CHANGE.search(question)
    known = _SAYS_OF_BOTH | _SAYS_OF_CHANGE | {*re.findall(r"[a-z]+", told), "la"}
    return not (words <= _AGAIN or (whole and words <= known))


def asks_again(question: str) -> bool:
    """Whether a question only asks for the result again, whatever the exercise."""
    return _AGAIN.issuperset(re.findall(r"[a-z]+", question))


def sets_a_part(said: str) -> bool:
    """Whether what the tutor says with no question, or after it, sets a part of the work."""
    return _SETS_A_PART.search(said) is not None


def last_question(text: str) -> tuple[str, str, str]:
    """What comes before the last question of a ``text``, the question, and what comes after
    it: all of the text when it asks none."""
    at = text.rfind("?")
    if at < 0:
        return "", "", text
    start = max(text.rfind(mark, 0, at) for mark in "¿.!?:") + 1
    return text[:start], text[start:at], text[at + 1 :]


def _read(said: str, language: str) -> str:
    return answers.in_digits(" ".join(plain(said).split()), language)[0]


def _prices(said: str) -> list[_Price]:
    """The prices in what was ``said``, in ``plain`` letters and with its numbers in digits."""
    found = []
    for price in _PRICE.finditer(said):
        whole = price["marked"] or price["told"] or price["plain"] or "0"
        soles, _, part = whole.replace(",", ".").partition(".")
        cents = price["cents"] or price["bare"] or price["only"]
        if part and cents:
            continue
        coins = price["mark"] or price["coins"] or ""
        found.append(
            _Price(
                int(soles) * 100 + int(cents or part.ljust(2, "0")),
                coins and ("s" if coins.startswith("s") else "$"),
                *price.span(),
            )
        )
    return found


def _told_otherwise(story: str, after: str, prices: Sequence[_Price], language: str) -> bool:
    """Whether a story has more than its two prices, in the same coins and one of each thing."""
    coins = {price.coins for price in prices} - {""}
    if len(prices) != 2 or len(coins) != 1 or not all(price.cents for price in prices):
        return True
    rest = _TWO_OF_THEM.sub(" ", _SUPPOSES.sub(" ", f"{_PRICE.sub(' # ', story)} {after}"))
    rest = _OF_WHAT_IS_LEFT.sub(" ", rest, count=1)
    return (
        answers.mentions_quantity(rest, language)
        or equal_groups.changes(rest)
        or _SEVERAL.search(rest) is not None
        or _NOT_ALL.search(story) is not None
        or _ALTERS.search(rest) is not None
    )


def _is_over(before: str, story: str, reply: str, language: str) -> bool:
    """Whether what the tutor said ``before`` a story is no part of it: nothing of its things,
    and no number but what the exercise before came to (``equal_groups.is_over``)."""
    told = {answers.stem(word) for word in re.findall(r"[a-z]+", before)}
    return (
        _ALTERS.search(before) is None
        and told.isdisjoint(answers.stem(name) for name in _NAMED[language].findall(story))
        and equal_groups.is_over(_PRICE.sub("6", before), story, reply, language)
    )


def _operation(story: str, asks_at: int, prices: Sequence[_Price], language: str) -> str | None:
    """The sum of the two, or what is left of the one they pay with, as the question of the
    ``story``, whose sentence starts at ``asks_at``, asks it."""
    first, second = prices
    told = " ".join(_PRICE.sub("#", story).split())
    if any(keeps.fullmatch(told) for keeps in _KEEPING[language]):
        kept = first.cents > second.cents
        return f"{_written(first, language)} - {_written(second, language)}" if kept else None
    asks = _ASKS[language].search(story, max(asks_at, story.rfind("¿")))
    if asks is None:
        return None
    between = story[first.end : second.start]
    after = story[second.end : asks.start()] if asks.start() > second.end else story[second.end :]
    if not _LEADS_TO_IT.fullmatch(after.rstrip("? ")) or re.search(r"[.;:]", between.lstrip(" .;")):
        return None
    told, question = (
        _PRICE.sub(" # ", said) for said in (story[: asks.start()], story[asks.start() :])
    )
    of_change = _OF_CHANGE.search(question) is not None
    names = _NAMED[language].findall(question)
    known = {"un", "una", "la", "a", "an", *names, *re.findall(r"[a-z]+", told)}
    known |= _SAYS_OF_CHANGE if of_change else _SAYS_OF_BOTH
    if not known.issuperset(re.findall(r"[a-z]+", question)):
        return None
    paid = []
    for price, said in ((first, story[: first.start].rstrip()), (second, between.rstrip())):
        pays = _PAID.search(said) or re.match(r" (?:bill|note)\b", story[price.end :])
        paid.append(pays is not None)
        if not pays and (not _A_THING[language].search(said) or _THINGS[language].search(said)):
            return None
    if of_change:
        if paid[1]:
            first, second = second, first
        if sum(paid) != 1 or first.cents <= second.cents:
            return None
        return f"{_written(first, language)} - {_written(second, language)}"
    # «¿Cuánto cuestan un jugo y un pan?», and not «¿cuánto cuesta en total el jugo?».
    priced = _NAMED[language].findall(story[: second.end])
    both = len(set(names)) == 2 and set(names) <= set(priced)
    if any(paid) or not (both or (not names and _BOTH.search(f"{after} {question}"))):
        return None
    return f"{_written(first, language)} + {_written(second, language)}"


def _written(price: _Price, language: str) -> str:
    """As the platform reads it in the session's language: "4,70", "4.70", "20"."""
    whole, cents = divmod(price.cents, 100)
    return f"{whole}{',' if language == 'es' else '.'}{cents:02d}" if cents else str(whole)
