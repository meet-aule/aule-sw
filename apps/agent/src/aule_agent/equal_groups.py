"""The product a question of the tutor's asks, when it is plain which one it is: «¿cuánto es
5 × 12?», or so many groups of so many, «5 filas de 12, ¿cuántos hay?».

A story is read only when every word of it is known here: two numbers and no other, the
groups by a name of one, what each has, and a question of how many there are in all. With
anything else in it, as something taken away or a part that is asked, it may come to another
number, and nothing is read.

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Sequence

from . import answers
from .closing import plain

_GROUP = {
    "es": r"(?:filas?|columnas?|hileras?|cajas?|cajitas?|bolsas?|bolsitas?|grupos?|paquetes?|"
    r"platos?|bandejas?|canastas?|cestas?|estuches?|frascos?|jarras?|sobres?|montones|monton|"
    r"torres?|ramos?|racimos?|equipos?|mesas?|estantes?|repisas?|floreros?|macetas?|cartones|"
    r"carton)",
    "en": r"(?:rows?|columns?|boxes|box|bags?|groups?|packs?|packets?|plates?|trays?|baskets?|"
    r"jars?|envelopes?|piles?|stacks?|towers?|bunches|bunch|teams?|tables?|shelves|shelf|"
    r"vases?|cartons?)",
}
# What the groups have, two words at most: «lápices», «lápices rojos».
_THING = r"(?P<thing>[a-z]{3,}(?: (?!cada|each)[a-z]{3,})?)"
_HAS = {
    "es": r"(?:tiene|tienen|trae|traen|lleva|llevan|hay|con|de|caben|contiene)",
    "en": r"(?:has|holds|have|contains|with|of|there are)",
}
# Who has them, or where: «Luis tiene», «imagina», «en el salón hay». No number, and no word
# that takes any away or shares them out.
_LEAD = r"(?:(?!(?:cada|each)\b)[a-z]+,? ){0,6}?"
_WHERE = {
    "es": r"(?: en (?:el|la|un|una|su|mi|tu) [a-z]+)?",
    "en": r"(?: (?:in|on|at) (?:the|a|an|his|her|their|my|your) [a-z]+)?",
}
_BREAK = r"[ ,.;:]+"


def _told(language: str) -> tuple[re.Pattern[str], ...]:
    group, has, where = _GROUP[language], _HAS[language], _WHERE[language]
    many, size = rf"(?P<many>\d+) (?P<group>{group})", r"(?P<size>\d+)"
    if language == "en":
        each = rf"(?:each(?: one| {group})?|every {group})"
        ways = (
            rf"{_LEAD}{many} of {size}(?: {_THING})?{where}",
            rf"{_LEAD}{many} (?:with|have|has|of) {size} {_THING} (?:in )?each{where}",
            rf"{_LEAD}{many}{where}{_BREAK}(?:and )?{each} {has} {size}(?: {_THING})?",
            rf"{_LEAD}{many}{where}{_BREAK}(?:and )?there are {size} {_THING} in {each}",
            rf"{each} {has} {size} {_THING}{_BREAK}(?:and )?{_LEAD}{many}{where}",
        )
    else:
        each = rf"cada (?:una|uno|{group})"
        ways = (
            rf"{_LEAD}{many} de {size}(?: {_THING})?(?: cada (?:una|uno))?{where}",
            rf"{_LEAD}{many} con {size} {_THING} (?:en )?cada (?:una|uno){where}",
            rf"{_LEAD}{many}{where}{_BREAK}(?:y )?(?:en )?{each} {has} {size}(?: {_THING})?",
            rf"(?:en )?{each} {has} {size} {_THING}{_BREAK}(?:y )?{_LEAD}{many}{where}",
        )
    return tuple(re.compile(way) for way in ways)


_TOLD = {language: _told(language) for language in _GROUP}
# What announces one, and changes nothing in it: «Ahora otra», "Try another one".
_ANOTHER = re.compile(
    r"\b(?:va|vamos con|ahora|y|prueba|probemos|intenta|hagamos|now|try|here is|here's|let's do|"
    r"let's try) (?:otr[oa]|another)\b"
)
# The same alone before what it announces, or with a word for an exercise: «Otro: 5 filas de
# 12», «Otro rectángulo: …», "One more: …". Not «Otra fila: …» nor «Otro día: …», which add.
_EXERCISE = (
    r"(?:ejercicio|problema|reto|desafio|ejemplo|acertijo|rectangulo|dibujo|figura|exercise|"
    r"problem|challenge|example|puzzle|rectangle|drawing|picture|figure)"
)
_STARTS = r"(?:^|(?<=[.!?:;¡\n])) *"
_ANNOUNCES = re.compile(
    rf"{_STARTS}(?:otr[oa]|another|one more)(?: mas| one| {_EXERCISE})? *(?=[.:])"
)
# What begins one, whatever was said before it: that, «Siguiente: …», and back to the work
# after something else, «Volvamos a las sillas: …».
_BEGINS = re.compile(
    rf"{_ANNOUNCES.pattern}|{_ANOTHER.pattern}(?: mas| one| {_EXERCISE})? *(?=[.:])|"
    rf"{_STARTS}(?:(?:el|la|the) )?(?:siguiente|next)(?: one| {_EXERCISE})? *(?=[.:])|"
    rf"{_STARTS}(?:ahora |now )?(?:volvamos|volviendo|regresemos|sigamos|seguimos|back to|"
    r"let's (?:go|get) (?:back|on))(?: [a-z]+){0,4} *(?=:)"
)
# A group told before it, with no result: «Una bandeja tiene 10. Otra: 5 filas de 12».
_HOLDS = re.compile(
    r"\b(?:tienen?|traen?|llevan?|caben|contienen?|has|have|holds?|contains?|"
    r"\d+ [a-z]+ (?:de|con|of|with) \d+)\b"
)
_COMES_TO = re.compile(r"(?:=|\b(?:son|es|hay|hacen|dan|da|are|is|makes?|gives?)) \d")
# With one of these, what is asked may not be all of them.
_CHANGES = re.compile(
    r"\b(?:mas(?! \d)|menos|extra|agreg\w+|anad\w+|nuev[oa]s?|otr[oa]s?|ademas|excepto|salvo|casi|"
    r"si|falt\w+|sobr\w+|qued\w+|quit\w+|perd\w+|pierd\w+|romp\w+|rot[oa]s?|vaci[oa]s?|"
    r"repart\w+|divid\w+|entre|mitad|doble|triple|docenas?|pares|par|anos?|grados?|"
    r"more|less|fewer|new|other|another|except|almost|if|left|lost|los[et]s?|broke\w*|empty|"
    r"shar\w+|split\w*|between|among|half|double|dozens?|pairs?|years?|degrees?)\b"
)
_ASKS = {
    "es": re.compile(r"cuant[oa]s (?P<rest>[a-z ,]+)"),
    "en": re.compile(r"how many (?P<rest>[a-z ,]+)"),
}
# All that the question may say, besides what it counts and what was told of them.
_SAYS_NO_MORE = frozenset(
    "hay son es en total todo todas todos juntas juntos entonces ahora tiene tienen tenemos "
    "habra tendra seran el la las los ella esta estan "
    "are is there in all altogether total together do does have has now then he she they "
    "it we you the of".split()
)
# Asked for these it is not asked for the things, but for a step of the work or for one group.
_NOT_ALL = frozenset(
    "cada una uno each one every per veces pasos sumas numeros grupos times steps sums numbers "
    "additions".split()
)


def asked(text: str, language: str) -> tuple[int, int] | None:
    """The two numbers of the product that ``text``, what the tutor said since the
    student's last turn, asks last, None when that is not plain."""
    if language not in _GROUP:
        return None
    computation = answers.asked_computation(text, language)
    if computation is not None:
        product = re.fullmatch(r"(\d+) × (\d+)", computation)
        return (int(product[1]), int(product[2])) if product else None
    said = " ".join(answers.in_digits(plain(text), language)[0].split())
    said = _from_its_start(said[: said.rfind("?") + 1].replace("¿", ""), language)
    question = list(_ASKS[language].finditer(said))
    if not question or question[-1].end() + 1 != len(said):
        return None
    # Back to a question or an exclamation: «¡Muy bien! Ahora 5 filas de 12, …».
    told = re.split(r"[?!]", said[: question[-1].start()])[-1].strip(" ,.;:")
    if len(re.findall(r"\d+(?:[.,/]\d+)*", told)) != 2 or changes(said):
        return None
    if answers.mentions_quantity(re.sub(r"\d+", " ", said), language):
        return None
    for way in _TOLD[language]:
        # What announces it may come before: «Va otra: 5 filas de 12».
        for part in (told, *(told[at.end() :] for at in re.finditer(r"[.:] ", told))):
            found = way.fullmatch(part)
            if found is not None and _asks_for_all(question[-1]["rest"], part, found, language):
                return int(found["many"]), int(found["size"])
    return None


def asked_still(text: str, before: tuple[int, int] | None, language: str) -> tuple[int, int] | None:
    """The product that ``text`` asks, or the one asked ``before`` it when it only helps with
    that one: «Puedes sumar 12 cinco veces». A question of its own may ask anything else."""
    found = asked(text, language)
    if found is not None or before is None or language not in _GROUP:
        return found
    said = answers.in_digits(plain(text), language)[0]
    numbers = {int(number) for number in re.findall(r"\d+", said)}
    return before if "?" not in said and numbers <= {*before} and not changes(said) else None


def last_asked(
    said: Sequence[tuple[bool, str]], language: str
) -> tuple[str, tuple[int, int] | None]:
    """What the tutor told since the student's last turn in ``said``, whether the student said
    it and in order, and the product it asks (``asked_still``)."""
    text, product, lines = "", None, []
    for own, words in (*said, (True, "")):
        if not own:
            lines.append(words)
        elif lines:
            text, lines = "\n".join(lines), []
            product = asked_still(text, product, language)
    return text, product


def says(text: str, product: str, result: str) -> bool:
    """Whether ``text``, in digits, says that the groups of ``product`` come to ``result``:
    «5 filas de 12 son 72», "5 rows of 12 make 72"."""
    numbers = re.fullmatch(r"(\d+) × (\d+)", product)
    if numbers is None:
        return False
    many, size = numbers.groups()
    come_to = r"(?:son|es|hay|hacen|dan|da|are|is|make|makes|give|gives)"
    return (
        re.search(
            rf"\b{many} (?:{_GROUP['es']}|{_GROUP['en']}) (?:de|con|of|with) {size}\b"
            rf"(?: [a-z]+){{0,3}},? {come_to} {re.escape(result)}(?![\d.,/]*\d)",
            plain(text),
        )
        is not None
    )


def _from_its_start(said: str, language: str) -> str:
    """What the tutor ``said`` from where the exercise begins (``_BEGINS``): what comes before,
    as the answer to something the student asked, is another matter. All of it with no such
    start, for a story may tell more («Tiene una caja de 12. Compra 5 cajas de 12»), or when
    a group of the same things was told before."""
    starts = list(_BEGINS.finditer(said))
    if not starts:
        return said
    before, rest = said[: starts[-1].start()], said[starts[-1].start() :]
    its_own = {answers.stem(word) for word in re.findall(r"[a-z]{4,}", rest)}
    for sentence in re.split(r"[.!?]", before):
        words = {answers.stem(word) for word in re.findall(r"[a-z]{4,}", sentence)}
        if (
            words & its_own
            and answers.mentions_quantity(sentence, language)
            and _HOLDS.search(sentence)
            and not _COMES_TO.search(sentence)
        ):
            return said
    return rest.strip()


def changes(said: str) -> bool:
    """Whether what the tutor said, in ``plain`` letters, may change how many there are."""
    return _CHANGES.search(_ANNOUNCES.sub(" ", _ANOTHER.sub(" ", said))) is not None


# What the student may say beside their sums that makes them of another number of things:
# «si pongo una fila más», «me sobra una», "one is left over".
_OF_OTHERS = re.compile(
    r"\b(?:(?<!se )si|sin|menos|extra|doble|mitad|repet\w+|fuer\w+|hubier\w+|inclu\w+|contando|"
    r"quit\w+|agreg\w+|anad\w+|aument\w+|nuev[oa]s?|falt(?:a|an|o|aba\w*|aron)|"
    r"sobr(?:a|an|o|aba\w*|aron)|qued(?:a|an|o|aba\w*|aron)|un[oa]? (?:[a-z]+ )?mas|de mas|"
    r"mas (?:filas|columnas|cajas|bolsas|grupos)|"
    r"(?<!dame )(?<!ahora )(?<!quiero )otr[oa]s?(?! (?:cosa|pregunta|duda|vez))|"
    r"if|without|minus|less|half|double|twice|repeat\w+|including|counting|added|adding|took|"
    r"left|missing|new|one (?:[a-z]+ )?more|more (?:rows|columns|boxes|bags|groups)|"
    r"(?<!me )(?<!now )(?:an)?other(?! (?:thing|question|time)))\b"
)
# That the last result is not their answer: «me pasé», «ah no», "wait".
_TAKES_BACK = re.compile(
    r"\b(?:(?:pero|aunque)(?! (?:por que|como|que)\b)|espera|mentira|perdon|digo|ups|oops|mal|"
    r"(?:me|nos) pas\w+|equivo\w+|o (?:es|son|era|eran|sera|seran|sea)|creo que no|"
    r"but(?! (?:why|how|what)\b)|though|wait|sorry|i mean|actually|wrong|mistakes?|past|too many|"
    r"nope|or (?:is|are|was|were|maybe)|"
    r"no(?= *(?:[,.;:!?…]|$|(?:es|son|era|eran|espera|mentira|creo|it|that|i)\b)))"
)
_ASKS_IF_SO = re.compile(r"¿? *\b(?:no|verdad|cierto|right|si) *\?")


# What leaves a number for a part of a count, or in doubt: «30 y sigo contando», «no sé, 30».
_NOT_YET = re.compile(
    r"\b(?:sigo|seguimos|voy|vamos|van|llev\w+|falta\w*|(?:todavia|aun) no|por ahora|hasta|so far"
    r"|up to|yet|still \w+ing|keep|left|no (?:lo )?se|no estoy segur[oa]|quizas?|tal vez|maybe"
    r"|perhaps|not sure|don ?['’]?t know)\b"
)


def takes_back(said: str) -> bool:
    """Whether the student says that what they told is not so, after telling it."""
    return _TAKES_BACK.search(_ASKS_IF_SO.sub(" ", _aloud(said))) is not None


def plainly_given(words: str, number: str, language: str) -> bool:
    """Whether ``number``, one that a turn says, is given as the answer in it: not a part of
    a count («llevo 17»), in doubt («no sé, 30»), or taken back after it («30, me equivoqué»)."""
    after = answers.in_digits(words, language)[0].rpartition(number)[2]
    return not _NOT_YET.search(plain(words)) and not takes_back(after)


def of_others(said: str) -> bool:
    """Whether what a student says makes their sums of another number of things."""
    return _OF_OTHERS.search(_aloud(said)) is not None


def may_change(said: str, product: tuple[int, int], language: str, *, last: str = "") -> bool:
    """Whether what a student says beside their sums, with its numbers in digits, may be of
    another number of things than ``product``, or takes back the ``last`` result they told.
    The question said again is neither («5 filas de 12: …»), nor is anything that is not about
    how many there are: a laugh, «¿y por qué se hace así?», something else that they ask."""
    many, size = product
    rest = _ASKS_IF_SO.sub(" ", _aloud(said))
    of = rf"(?:{_GROUP['es']}|{_GROUP['en']}) (?:de|con|of|with)|[x×*]|por|times"
    rest = re.sub(rf"\b{many} (?:{of}) {size}\b", " ", rest)
    if last:
        rest = re.sub(rf"\b{re.escape(last)}\b(?![.,/]\d)", " ", rest)
    return (
        answers.mentions_quantity(rest, language)
        or of_others(rest)
        or (bool(last) and _TAKES_BACK.search(rest) is not None)
    )


def _aloud(said: str) -> str:
    """``said`` in ``plain`` letters, where «sí» would be «si»."""
    return " ".join(plain(re.sub(r"\bsí\b", " ", said, flags=re.IGNORECASE)).split())


def _asks_for_all(rest: str, told: str, found: re.Match[str], language: str) -> bool:
    """Whether the question is of how many there are in all the groups: not of how many
    groups, nor of those in one."""
    words = re.findall(r"[a-z]+", rest)
    if any(word in _NOT_ALL or re.fullmatch(_GROUP[language], word) for word in words):
        return False
    known = {answers.stem(word) for word in re.findall(r"[a-z]+", told)}
    counted, *others = words
    if counted not in _SAYS_NO_MORE and found["thing"]:
        # When nobody told what they are it may be any: «5 filas de 12, ¿cuántas sillas hay?».
        if answers.stem(counted) not in map(answers.stem, found["thing"].split()):
            return False
    return all(word in _SAYS_NO_MORE or answers.stem(word) in known for word in others)
