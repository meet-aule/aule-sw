"""The product a question of the tutor's asks, when it is plain which one it is: «¿cuánto es
5 × 12?», or so many groups of so many, «5 filas de 12, ¿cuántos hay?».

A story is read only when every word of it is known here: two numbers and no other, the
groups by a name of one, what each has, and a question of how many there are in all. With
anything else in it, as something taken away or a part that is asked, it may come to another
number, and nothing is read.

Pure: no IO, and nothing here logs.
"""

import re
from collections import Counter
from collections.abc import Sequence, Set
from typing import NamedTuple

from . import answers, praise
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
# As many letters tell one name from another: «mesa» and «mesas», "shelf" and "shelves".
_STEM = 4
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
# «En cada una de 4 cajas hay 7 lápices», "each of the 4 boxes has 7 pencils".
_OF_THE = {"es": r"(?:(?:l[ao]s|est[ao]s|tus|mis) )?", "en": r"(?:(?:the|these|your|my) )?"}


def _told(language: str) -> tuple[re.Pattern[str], ...]:
    group, has, where = _GROUP[language], _HAS[language], _WHERE[language]
    many, size = rf"(?P<many>\d+) (?P<group>{group})", r"(?P<size>\d+)"
    of_many = rf"of {_OF_THE['en']}{many}" if language == "en" else rf"de {_OF_THE['es']}{many}"
    if language == "en":
        each = rf"(?:each(?: one)?|(?:each|every) (?P<one>{group}))"
        ways = (
            rf"{_LEAD}{many} of {size}(?: {_THING})?{where}",
            rf"{_LEAD}{many} (?:with|have|has|of) {size} {_THING} (?:in |on )?{each}{where}",
            rf"{_LEAD}{many}{where}{_BREAK}(?:and )?{each} {has} {size}(?: {_THING})?",
            rf"{_LEAD}{many}{where}{_BREAK}(?:and )?there are {size} {_THING} in {each}",
            rf"{each} {has} {size} {_THING}{_BREAK}(?:and )?{_LEAD}{many}{where}",
            rf"(?:(?:in|on) )?each {of_many} (?:has|holds|contains|there are) {size} {_THING}",
            rf"there are {size} {_THING} (?:in|on) each {of_many}",
        )
    else:
        each = rf"cada (?:una|uno|(?P<one>{group}))"
        ways = (
            rf"{_LEAD}{many} de {size}(?: {_THING})?(?: cada (?:una|uno))?{where}",
            rf"{_LEAD}{many} con {size} {_THING} (?:en )?{each}{where}",
            rf"{_LEAD}{many}{where}{_BREAK}(?:y )?(?:en )?{each} {has} {size}(?: {_THING})?",
            rf"(?:en )?{each} {has} {size} {_THING}{_BREAK}(?:y )?{_LEAD}{many}{where}",
            rf"(?:en )?cada un[ao] {of_many} (?:hay|tiene|trae|lleva|caben) {size} {_THING}",
            rf"hay {size} {_THING} en cada un[ao] {of_many}",
        )
    return tuple(re.compile(way) for way in ways)


_TOLD = {language: _told(language) for language in _GROUP}
# «3 filas, 9 en cada una», "3 rows, 9 in each": plain enough for a drawing of them.
_SHORTLY = {
    "es": re.compile(
        rf"(?P<many>\d+) (?P<group>{_GROUP['es']})[ ,;:]+(?:(?:y|con|de) )?(?P<size>\d+)"
        rf"(?: {_THING})? en cada (?:una|uno|(?P<one>{_GROUP['es']}))\b"
    ),
    "en": re.compile(
        rf"(?P<many>\d+) (?P<group>{_GROUP['en']})[ ,;:]+(?:(?:and|with|of) )?(?P<size>\d+)"
        rf"(?: {_THING})? (?:in|on) (?:each|every)(?: (?P<one>{_GROUP['en']}))?\b"
    ),
}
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
# «Una más:» does too, and "Here's one more like it:", before a story and not its question:
# «3 cajas de 5. Una más: ¿cuántos hay?» adds one.
_ONE_MORE = (
    r"(?:(?:va|ahi va|vamos con|ahora|here is|here's|now|let's do|let's try|"
    r"(?:(?:ahora|y|now) )?(?:prueba|probemos|intenta|hagamos|try)(?: con)?) )?"
    rf"(?:un[oa] (?:{_EXERCISE} )?mas|one more(?: {_EXERCISE})?)"
    r"(?: (?:muy )?parecid[oa]| como es[ao]| like (?:it|that|this))? *(?=: *(?!¿|cuant|how\b)\S)"
)
_ANNOUNCES = re.compile(
    rf"{_STARTS}(?:(?:otr[oa]|another|one more)(?: mas| one| {_EXERCISE})? *(?=[.:])|{_ONE_MORE})"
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


class Sides(tuple[int, int]):
    """The product of a figure whose sides are all equal, how many and how long: (6, 3) for a
    regular hexagon of 3 cm. ``unit`` is what they are measured in, "" when it was not said."""

    unit: str = ""


_FIGURES = {
    **dict.fromkeys(("triangulo", "triangle"), 3),
    **dict.fromkeys(("cuadrado", "rombo", "square", "rhombus"), 4),
    **dict.fromkeys(("pentagono", "pentagon"), 5),
    **dict.fromkeys(("hexagono", "hexagon"), 6),
    **dict.fromkeys(("heptagono", "heptagon"), 7),
    **dict.fromkeys(("octagono", "octogono", "octagon"), 8),
    **dict.fromkeys(("eneagono", "nonagono", "nonagon"), 9),
    **dict.fromkeys(("decagono", "decagon"), 10),
}
_FIGURE = re.compile(rf"\b(?:{'|'.join(_FIGURES)})\b")
# The sides of these are equal with nobody saying so.
_ALWAYS_EQUAL = frozenset("cuadrado rombo square rhombus".split())
_ALL_EQUAL = re.compile(
    r"\b(?:regular|equilatero|equilateral|lados(?: son)?(?: todos)? iguales|equal sides|"
    r"sides(?: are)?(?: all)? (?:equal|the same)|cada (?:lado|uno)|"
    r"todos (?:sus|los) lados (?:miden|son)|(?:each|every)(?: of its)? (?:sides?|one)|"
    r"all (?:its|the) sides are)\b"
)
_UNIT = (
    r"(?:[ -]?(?P<unit>[cdkm]?m|[a-z]*met(?:ros?|ers?|res?)|pulgadas?|inch(?:es)?|unidades|units))?"
)
# The same unit by its other names, which are written one way and said another.
_SAME_UNIT = {
    "cm": "cm centimetro centimeter centimetre",
    "mm": "mm milimetro millimeter millimetre",
    "dm": "dm decimetro decimeter decimetre",
    "km": "km kilometro kilometer kilometre",
    "m": "m metro meter metre",
    "in": "pulgada inch",
}
# How long a side is: «lados de 3 cm», «cada lado mide 3», «3 cm de lado», "5 cm sides".
_SIDE = re.compile(
    r"\b(?:lados?(?: de(?:l| un| este| cada)? [a-z]+(?: regular| equilatero)?)?(?: iguales)?,?"
    r"(?: que)?(?: miden?| es| son| tienen?)?(?: todos)?(?: de)?"
    r"|cada uno(?: de (?:sus|los) lados)?(?: mide| es)?(?: de)?|each one(?: is| measures)?"
    r"|(?:equal )?sides?(?: of (?:a|an|the|this) (?:regular |equilateral )?[a-z]+)?"
    r"(?: that)?(?: are| is| measures?)?(?: all)?(?: of)?)"
    rf" (?P<one>\d+){_UNIT}(?![\w.,/]*\d)"
    rf"|(?<![\d.,/])\b(?P<other>\d+){_UNIT.replace('unit', 'its')}"
    r"(?: long)?(?: (?:de|por|en|on|per|for|in))?(?: (?:each|every|a|cada))?[ -](?:equal )?"
    r"(?:lado|sides?)\b"
)
_ASKS_AROUND = re.compile(
    r"\b(?:(?:cual (?:es|seria|sera)|cuanto (?:mide|es|da|sera|seria)|"
    r"(?:puedes|podrias|quieres) (?:calcular|hallar|encontrar|decirme)|"
    r"cuantos [a-z]+ (?:mide|tiene|son|hay en)) (?:entonces )?(?:el|su) perimetro"
    r"|(?:que|cuanto) (?:perimetro tiene|mide de perimetro|tiene de perimetro)"
    r"|cuanto (?:suman|miden|dan|hacen)(?: en total)?(?: todos)? (?:los|sus)(?: \d+)? lados"
    r"(?: juntos)?"
    r"|(?:what(?: is|['’]s| would be)|can you (?:find|work out|calculate|tell me)|"
    r"how (?:long|much|big|many [a-z]+) is) (?:its|the) perimeter"
    r"|what do (?:all )?(?:of )?(?:its|the)(?: \d+)? sides (?:add up|come) to"
    r"|how (?:much|long) (?:are|do) (?:all )?(?:of )?(?:its|the)(?: \d+)? sides"
    r"(?: together| add up to| come to| measure| make)?)"
    r"(?P<of>(?:,? [a-z0-9]+)*)$"
)
# A figure whose sides may not be all that is asked, or not all the same.
_NOT_ITS_SIDES = re.compile(
    r"\b(?:irregular|distint\w+|diferent\w+|different|unequal|isosceles|escaleno|scalene|bases?|"
    r"altura|height|rectang\w+|trapeci\w+|trapez\w+|areas?|superficie|surface|sin|without|dentro|"
    r"inside|dos|two|solo|only|algun\w*|some|part[es]*|cubo|cube|cuadrados|squares|[a-z]+gon[os]*s|"
    r"triangul?[eo]s|rombos|perimetro(?: es| mide)?(?: de)? \d+|perimeter(?: is)?(?: of)? \d+)\b"
)
# «…, si cada lado mide 3 cm» tells how long they are, and changes nothing.
_IF_ITS_SIDES = re.compile(
    r"\b(?:si|if) (?=(?:cada|sus|los|el|each|every|its|the|all)(?: of its)? (?:lados?|sides?)\b)"
)
# That they left some out, and to add again: it changes nothing in the figure.
_COUNT_THEM_AGAIN = re.compile(
    r"\b(?:(?:te|nos) )?falt\w+(?: (?:contar|sumar))?(?: (?:algun|algunos|un|unos|mas))? lados?\b"
    r"|\b(?:otra vez|una vez mas|once more|one more time)\b"
)


def _around(text: str, language: str) -> Sides | None:
    """The sides of the figure whose perimeter ``text`` asks last, when it tells them all
    the same and how long: «Un hexágono regular tiene lados de 3 cm. ¿Cuál es su perímetro?».
    None on any doubt: sides that differ, another number, the area, a side asked."""
    said = _ANNOUNCES.sub(" ", _from_its_start(_asked_in(text, language), language))
    asks = _ASKS_AROUND.search(said)
    if asks is None:
        return None
    told = re.split(r"[?!]", said[: asks.start()])[-1]
    about = _IF_ITS_SIDES.sub("", f"{told} . {asks['of']}")
    figures = _FIGURE.findall(about)
    if len(set(figures)) != 1 or _NOT_ITS_SIDES.search(about):
        return None
    many = _FIGURES[figures[0]]
    about = re.sub(rf"\b{many} (?=(?:equal )?(?:lados|sides)\b)", "", about)
    numbers, side = re.findall(r"\d+(?:[.,/]\d+)*", about), _SIDE.search(about)
    after = answers.in_digits(_aloud(text), language)[0].rpartition("?")[2]
    if (
        side is None
        or re.search(r"\b(?:lados?|sides?)\b", about) is None
        or changes(after)
        or not {*re.findall(r"\d+", after)} <= {str(many), *numbers}
        # «¿Cuál es su perímetro en milímetros?», of 5 cm.
        or len(_units(f"{told} {asks[0]}")) > 1
        or numbers != [side["one"] or side["other"]]
        or not (figures[0] in _ALWAYS_EQUAL or _ALL_EQUAL.search(about))
        or not is_plain(about)
    ):
        return None
    found = Sides((many, int(numbers[0])))
    found.unit = side["unit"] or side["its"] or ""
    return found


def _units(said: str) -> set[str]:
    """The units of length that ``said`` names, each by its short form."""
    words = {answers.stem(word) for word in re.findall(r"[a-z]+", said)}
    return {
        unit
        for unit, same in _SAME_UNIT.items()
        if not words.isdisjoint(map(answers.stem, same.split()))
    }


def _asked_in(text: str, language: str) -> str:
    """What ``text`` says up to its last question, in digits and with no mark of its end."""
    said = " ".join(answers.in_digits(_aloud(text), language)[0].split())
    return said[: max(said.rfind("?"), 0)].replace("¿", "").strip()


def _around_still(text: str, before: Sides, language: str) -> bool:
    """Whether ``text`` only asks again for the perimeter of the figure of ``before``, or
    helps with it."""
    said = answers.in_digits(_aloud(text), language)[0]
    rest = _COUNT_THEM_AGAIN.sub(" ", _NOT_THAT_ONE.sub(" ", said))
    return (
        ("?" not in said or _ASKS_AROUND.search(_asked_in(text, language)) is not None)
        and {*map(_FIGURES.get, _FIGURE.findall(rest))} <= {before[0]}
        and {*re.findall(r"\d+(?:[.,/]\d+)*", rest)} <= {*map(str, before)}
        and not changes(rest)
        and not _NOT_ITS_SIDES.search(rest)
    )


def names_of_unit(product: tuple[int, int]) -> frozenset[str]:
    """What the sides of ``product`` are measured in, by each of its names: «cm» is said
    «centímetros». None for groups, nor when the unit was not told."""
    unit = answers.stem(product.unit) if isinstance(product, Sides) else ""
    names = ({*map(answers.stem, same.split())} for same in _SAME_UNIT.values())
    return frozenset(next((same for same in names if unit in same), {unit} - {""}))


# What they may say of the total of the sides beside it: «el perímetro del hexágono es 18».
SAYS_OF_SIDES = frozenset(
    "perimetro perimeter mide measures suman lados sides del su its regular".split()
) | {*_FIGURES}


def asked(text: str, language: str) -> tuple[int, int] | None:
    """The two numbers of the product that ``text``, what the tutor said since the
    student's last turn, asks last, None when that is not plain. The perimeter of a figure
    of equal sides is one too (``Sides``). What the one before came to may be said first:
    «Sí, son 24 lápices. Hay 3 cajas con 5 lápices cada una, …» (``is_over``)."""
    found = _asked_in_all(text, language)
    if found is not None or (split := question_of(text, language)) is None:
        return found
    sentences, question, _ = split
    for start in range(1, len(sentences) + 1):
        story = f"{''.join(sentences[start:])}{question}".strip()
        found = _asked_in_all(story, language)
        if found is not None:
            # «También hay 4 mesas con 3 vasos…» adds them to what was told before.
            over = is_plain(story) and is_over("".join(sentences[:start]), story, text, language)
            return found if over else None
    return None


def _asked_in_all(text: str, language: str) -> tuple[int, int] | None:
    """The product that ``text`` asks when all that it says is of it."""
    if language not in _GROUP:
        return None
    computation = answers.asked_computation(text, language)
    if computation is not None:
        product = re.fullmatch(r"(\d+) × (\d+)", computation)
        return (int(product[1]), int(product[2])) if product else None
    if (sides := _around(text, language)) is not None:
        return sides
    said = " ".join(answers.in_digits(_aloud(text), language)[0].split())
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
            if (
                found is not None
                and _of_one_kind(found)
                and _asks_for_all(question[-1]["rest"], part, found, language)
            ):
                return int(found["many"]), int(found["size"])
    return None


# With one of these a story may ask for something else than how many there are: what they
# cost, what is left of what there was, about how many, how many with those of before, or
# how many kinds, which may be the same in every group.
_NOT_PLAIN = re.compile(
    r"\b(?:sol|soles|pesos?|dolar(?:es)?|euros?|centimos?|centavos?|monedas?|billetes?|plata|"
    r"dinero|cuestan?|costo|costaron|precios?|pagan?|pago|valen?|habia|hubo|tenian?|eran?|"
    r"dollars?|cents?|coins?|bills?|money|costs?|prices?|pays?|paid|worth|was|were|had|"
    r"estim\w+|aproxim\w+|approx\w*|adivin\w+|guess|about|roughly|no hay \d+|"
    r"tambien|luego|despues|also|then|too|"
    r"colou?r(?:es|s)?|tipos?|clases?|sabor(?:es)?|kinds?|types?|flavou?rs?)\b"
)
# What the tutor may still say after the question, when it asks for nothing more.
_ASKS_MORE = re.compile(
    r"\b(?:cuant\w+|que|cual\w*|como|dime|di|cuentame|primero|antes|how|what|which|tell|say|first|"
    r"before)\b"
)


# That the last one came out wrong: the tutor may still be at it.
_TELLS_WRONG = re.compile(
    r"\b(?:no|not|ni|casi|almost|close|cerca|todavia|aun|yet|equivoc\w+|confund\w+|mal|incorrect\w*|"
    r"wrong|mistake|error|revis\w+|check|pas(?:aste|amos|ado)|falt\w+|sobr\w+|cuidado|ojo|pero|but|"
    r"again|de nuevo|otra vez|too (?:many|few|much))\b|n['’]t\b"
)
# What the one before came to, after praise for it: «son 30 vasos», "that's 30 glasses".
# "There are 5 rooms" may begin a story instead.
_CAME_TO = re.compile(
    r"(?:=|\b(?:son|es|hacen|dan|da|(?<!there )(?<!here )(?:are|is)|makes?|gives?)"
    r"|\b(?:that|it)['’]?s) \d+(?![\d.,/]*\d)"
    # «24 cm es el perímetro».
    r"|(?<![\d.,/])\b\d+(?: [a-z]+)? (?:es|son|is|are) (?:el|la|su|the|its) "
    r"(?:perimetro|perimeter|total|respuesta|resultado|answer)\b"
)
# Where the groups of a story may be: «Son 5 salones. Hay 4 mesas con 3 platos…».
_PLACES = re.compile(
    r"\b(?:sala|salon|aula|piso|casa|patio|tienda|room|classroom|floor|house|shop|store)(?:e?s)?\b"
)
# Praise and the result alone: «¡exacto, 30!».
_RESULT_ALONE = re.compile(r"\W*(?:[a-z]+[ ,]+){0,3}\d+(?: [a-z]+)?\W*")
_SENTENCE = re.compile(r"[^.!?\n]*(?:[.!?](?!\s|$)[^.!?\n]*)*(?:[.!?]+|\n|$)")


def told_alone(reply: str, language: str) -> str | None:
    """The product, "4 × 3", of the story of equal groups that a ``reply`` of the tutor's
    ends by asking, from the sentence where it starts: its two numbers once and no other,
    groups of one kind, nothing of money nor of the past, and the question of how many
    there are at the end. None with any doubt: what is posed for it judges the student's
    answer. What was said before is another matter only when it is the end of the one
    before (``_is_over``)."""
    found = _story(reply, language)
    return None if found is None else found[0]


def _story(reply: str, language: str) -> tuple[str, str] | None:
    """The product of ``told_alone`` and the sentences that tell it."""
    split = question_of(reply, language)
    if split is None:
        return None
    sentences, question, after = split
    for start in range(len(sentences), -1, -1):
        story = f"{''.join(sentences[start:])}{question}".strip()
        product = asked(story, language)
        # What is posed has its two numbers told: a figure may tell one by its name.
        if product is None or isinstance(product, Sides):
            continue
        said = f"{story} {after}"
        if (
            min(product) < 2
            or sorted(re.findall(r"\d+(?:[.,/]\d+)*", said)) != sorted(map(str, product))
            or answers.mentions_quantity(re.sub(r"\d+", " ", said), language)
            or not is_plain(said)
            or not is_over("".join(sentences[:start]), story, reply, language)
        ):
            return None
        return f"{product[0]} × {product[1]}", story
    return None


def question_of(reply: str, language: str) -> tuple[list[str], str, str] | None:
    """What a ``reply`` of the tutor's says, in ``plain`` letters and with its numbers in
    digits: the sentences before its question, the question, and what comes after. None when
    it asks nothing, twice, or a computation, and when it asks something more after it."""
    if language not in _GROUP or answers.asked_computation(reply, language) is not None:
        return None
    said = answers.in_digits(_aloud(reply), language)[0]
    told = [sentence for sentence in _SENTENCE.findall(said) if sentence.strip()]
    asks = [at for at, sentence in enumerate(told) if "?" in sentence]
    if len(asks) != 1:
        return None
    after = "".join(told[asks[0] + 1 :])
    return None if _ASKS_MORE.search(after) else (told[: asks[0]], told[asks[0]], after)


def is_plain(said: str) -> bool:
    """Whether nothing in ``said`` may change how many there are, or ask another thing of
    them: money, the past, an estimate, how many kinds."""
    return not changes(said) and _NOT_PLAIN.search(said) is None


def tells_wrong(said: str) -> bool:
    """Whether the tutor tells them that something was not right."""
    return _TELLS_WRONG.search(said) is not None


def is_over(before: str, story: str, reply: str, language: str) -> bool:
    """Whether what the tutor said ``before`` a ``story``, each in its own sentence of the
    ``reply``, is the end of another exercise, and no part of this one: it has no number, or
    only what that one came to in a reply that says yes to it, or the story is announced as
    a new one («ahora otra»). Never what tells them that it was wrong."""
    if tells_wrong(before):
        return False
    numbered = [
        sentence
        for sentence in _SENTENCE.findall(before)
        if answers.mentions_quantity(sentence, language)
    ]
    if numbered and _from_its_start(f"{before} {story}", language) in story:
        return True
    praised = praise.opening(reply) or praise.agreeing(reply)
    if (numbered and not praised) or changes(before):
        return False
    for sentence in numbered:
        came_to = _CAME_TO.search(sentence)
        if came_to is None and (
            _RESULT_ALONE.fullmatch(sentence) is None
            or not (praise.opening(sentence) or praise.agreeing(sentence))
        ):
            return False
        # What it came to may hold the groups told now: «Son 5 cajas. Hay 4 bolsas con 3…».
        things = sentence if came_to is None else sentence[came_to.end() :]
        if _named(things, language)[0] or _PLACES.search(things):
            return False
    return True


def is_theirs(reply: str, said: Sequence[str], language: str) -> bool:
    """Whether the student, who ``said`` these lines in order, told the story of ``reply``
    (``told_alone``) before: its groups by their name and its two numbers."""
    found = _story(reply, language)
    if found is None:
        return False
    groups, numbers = _named(found[1], language)
    return told_together(numbers, said, language, groups)


def told_together(
    numbers: Counter[str], said: Sequence[str], language: str, groups: Set[str] | None = None
) -> bool:
    """Whether the lines ``said`` have these numbers and the name of one of these ``groups``,
    or of any, in one of them or in two together. Not in any of them: a long class has every
    small number in it."""
    for at in range(len(said)):
        theirs, told = _named(" . ".join(said[at : at + 2]), language)
        if (theirs if groups is None else groups & theirs) and not numbers - told:
            return True
    return False


def asked_of(question: str, language: str) -> tuple[str, list[str]] | None:
    """What a ``question`` of how many there are says before it, and the words of it from
    what it counts on. None when it is another, or is of a group or of a step of the work."""
    said = question.replace("¿", "").strip()
    found = list(_ASKS[language].finditer(said))
    if not found or found[-1].end() + 1 != len(said):
        return None
    words = re.findall(r"[a-z]+", found[-1]["rest"])
    if not words or any(word in _NOT_ALL or is_group(word, language) for word in words):
        return None
    return said[: found[-1].start()], words


def is_group(word: str, language: str) -> bool:
    return re.fullmatch(_GROUP[language], word) is not None


def says_no_more(word: str) -> bool:
    """Whether a word of the question only asks how many there are in all."""
    return word in _SAYS_NO_MORE


def _named(text: str, language: str) -> tuple[set[str], Counter[str]]:
    """The names of groups that ``text`` says, by how they start, and its numbers."""
    said = answers.in_digits(plain(text), language)[0]
    words = (word for word in re.findall(r"[a-z]+", said) if re.fullmatch(_GROUP[language], word))
    return {word[:_STEM] for word in words}, Counter(re.findall(r"\d+", said))


def asked_still(text: str, before: tuple[int, int] | None, language: str) -> tuple[int, int] | None:
    """The product that ``text`` asks, or the one asked ``before`` it when it only helps with
    that one: «Puedes sumar 12 cinco veces». A question of its own may ask anything else."""
    found = asked(text, language)
    if found is not None or before is None or language not in _GROUP:
        return found
    if isinstance(before, Sides) and _around_still(text, before, language):
        return before
    said = answers.in_digits(plain(text), language)[0]
    numbers = {int(number) for number in re.findall(r"\d+", said)}
    return before if "?" not in said and numbers <= {*before} and not changes(said) else None


def last_asked(
    said: Sequence[tuple[bool, str]], language: str, *, each: bool = False
) -> tuple[str, tuple[int, int] | None]:
    """What the tutor told since the student's last turn in ``said``, whether the student said
    it and in order, and the product it asks (``asked_still``); with ``each``, also when it does
    not say that the groups have as many each (``as_of_each``)."""
    text, product, lines = "", None, []
    for own, words in (*said, (True, "")):
        if not own:
            lines.append(words)
        elif lines:
            text, lines = "\n".join(lines), []
            product = asked_still(text, product, language)
            if product is None and each:
                product = as_of_each(text, language)
    return text, product


# How many groups there are, and how many in each, asked one after the other.
_HOW_MANY = re.compile(r"\b(?:cuant[oa]s|how many)\b")
_IN_EACH = {
    "es": rf"(?:cada|por {_GROUP['es']})",
    "en": r"(?:each|every|per)",
}
# What those two questions say beside the words of the story.
_ASKS_WHAT_IS_THERE = frozenset(
    "hay son ves ve tiene tienen trae traen lleva llevan en y de por cada una uno la las el los "
    "are is there do does you see have has in and of per each every one the".split()
)
# That their number was not it, and to look again: «casi», «no son 16», «mira otra vez».
_NOT_THAT_ONE = re.compile(
    r"\b(?:casi|almost|not quite)\b(?= *[.,:;!])"
    r"|\b(?:otra vez|una vez mas|once more|one more time)\b"
    r"|\b(?:no (?:son|es|hay)|dijiste|contaste|te (?:dio|da|salio|sale)|not|"
    r"you (?:said|got|counted)) \d+\b"
)


# «5 filas con 3 sillas», which may be 3 in all until the tutor asks how many in each.
_NOT_SAID_OF_EACH = {
    language: (
        re.compile(
            rf"(\b\d+ {_GROUP[language]} {has} \d+ [a-z]{{3,}}"
            r"(?: (?!cada|each)[a-z]{3,})?)(?= ?[,.;:])"
        ),
        each,
    )
    for language, has, each in (("es", "con", "cada una"), ("en", "with", "each"))
}
# «Si tienes 2 cajas con 6 lápices, ¿cuántos hay?»: where a story begins it only tells it.
_IF_THERE_ARE = re.compile(rf"{_STARTS}(?:(?:y|and) )?(?:si|if) (?=(?:[a-z]+ ){{1,3}}\d)")


def as_of_each(text: str, language: str) -> tuple[int, int] | None:
    """The product that ``text`` asks when what it tells of the groups is of each of them:
    «5 filas con 3 sillas, ¿cuántas hay?». The 3 may be in the 5 rows together: only for who
    has another way to know that, or tells them only what is right."""
    if language not in _GROUP:
        return None
    alone, each = _NOT_SAID_OF_EACH[language]
    told = _IF_THERE_ARE.sub("", answers.in_digits(_aloud(text), language)[0])
    return asked(alone.sub(rf"\1 {each}", told), language)


# «¿Cómo lo escribirías con una multiplicación?», "What multiplication is that?".
_TO_WRITE = re.compile(
    r"\b(?:escrib\w+|represent\w+|expres\w+|anot\w+|dirias?)(?: [a-z0-9+]+){0,9} "
    r"(?:con|como|en|usando)(?: una| la)? multiplicacion(?: [a-z]+){0,4}$"
    r"|\b(?:que|cual) multiplicacion (?:l[oa] )?(?:es|seria|escrib\w+|pued\w+|podri\w+|"
    r"represent\w+|muestra|describe|corresponde|usarias|harias)(?: [a-z0-9]+){0,8}$"
    r"|\bcual (?:es|seria) la multiplicacion(?: [a-z0-9]+){0,8}$"
    r"|\b(?:write|express|show|say)(?: [a-z0-9+]+){0,9} (?:as|with|using) (?:a )?"
    r"multiplication(?: [a-z]+){0,4}$"
    r"|\b(?:what|which) multiplication (?:is|would|could|can|shows?|describes?|matches|goes)"
    r"(?: [a-z0-9]+){0,8}$"
)
_SUM_AGAIN = re.compile(
    r"(?<![\d.,/+])\b(\d+)((?: ?(?:\+|\bmas\b|\bplus\b) ?\1\b)+)(?! ?[+/]|[.,]\d)"
)


def to_write(
    said: Sequence[tuple[bool, str]], drawn: tuple[int, int] | None, language: str
) -> tuple[str, tuple[int, int]] | None:
    """What the tutor told since the product that it asks last in ``said``, the conversation
    in order, to be written as a multiplication, and that product: of the groups it told, of a
    number that it added again and again, or of the groups ``drawn`` on the screen. None when
    it asks anything else, or when it is not plain which product it is."""
    texts: list[str] = [""]
    for own, words in said:
        if own:
            texts.append("")
        else:
            texts[-1] = f"{texts[-1]}\n{words}".strip()
    last = answers.in_digits(_aloud(texts[-1]), language)[0]
    asks = _asked_in(texts[-1], language) if "?" in last else last.strip(" .!¡")
    if language not in _GROUP or not _asks_to_write(asks) or changes(last):
        return None
    since: list[str] = []
    product = None
    for text in filter(None, reversed(texts)):
        since.append(text)
        product = _told_to_write(text, language)
        # Only what was asked just before is at hand, and what was before each time that
        # it asked for the same.
        again = _asks_to_write(_asked_in(text, language))
        if product is not None or (not again and len(since) > 2):
            break
    if product is None:
        since, product = since[:1], drawn
    elif drawn is not None and sorted(drawn) != sorted(product):
        return None
    if product is None or min(product) < 2:
        return None
    told = "\n".join(reversed(since))
    numbers = re.findall(r"\d+(?:[.,/]\d+)*", answers.in_digits(_aloud(told), language)[0])
    own = {str(product[0]), str(product[1]), str(product[0] * product[1])}
    return (told, product) if own.issuperset(numbers) else None


def _asks_to_write(question: str) -> bool:
    found = _TO_WRITE.search(question)
    clause = re.split(r"[.,:;!?]", question[: found.start()])[-1] if found else ""
    return found is not None and re.search(r"\b(?:por que|why)\b", clause) is None


def _told_to_write(text: str, language: str) -> tuple[int, int] | None:
    """The product of the groups that ``text`` tells, or of the one number it adds."""
    found = asked(text, language) or as_of_each(text, language)
    if found is not None:
        return found
    said = answers.in_digits(_aloud(text), language)[0]
    groups = {
        (int(many), int(size))
        for many, size in re.findall(
            rf"(?<![\d.,/])\b(\d+) {_GROUP[language]} (?:de|con|of|with) (\d+)\b(?![.,/]\d)", said
        )
    }
    sums = {
        (len(re.findall(r"\d+", again)) + 1, int(number))
        for number, again in _SUM_AGAIN.findall(said)
    }
    told = groups | sums
    return told.pop() if len(told) == 1 and not changes(said) else None


def sent_back(
    said: Sequence[tuple[bool | None, str]], language: str
) -> tuple[str, tuple[int, int]] | None:
    """What the tutor told of the groups and their product, when its last question in ``said``,
    the conversation in order, sends the student back to the two parts of it: «¿cuántas filas
    hay y cuántas fichas en cada una?». The total may be their answer to that too. None for
    any other question, and when the groups may be others since they were told."""
    story, product, back, lines = "", None, False, []
    for own, words in (*said, (True, "")):
        if not own:
            lines.append(words)
        elif lines:
            text, lines = "\n".join(lines), []
            back = product is not None and _asks_both_parts(text, story, product, language)
            if back:
                story = f"{story}\n{text}"
                continue
            story, product = text, asked_still(text, product, language)
            if product is None:
                product = as_of_each(text, language)
    return (story, product) if back and product is not None else None


def _asks_both_parts(text: str, story: str, product: tuple[int, int], language: str) -> bool:
    """Whether ``text`` asks how many of the groups of ``story`` there are and how many in
    each, and nothing else, with no number that is not theirs."""
    said = " ".join(answers.in_digits(_aloud(text), language)[0].split())
    said = _NOT_THAT_ONE.sub(" ", said)
    asks = [at.end() for at in _HOW_MANY.finditer(said)]
    end = said.rfind("?")
    if len(asks) != 2 or end < asks[1] or re.search(r"\w", said[end:]) or changes(said):
        return False
    numbers = {int(number) for number in re.findall(r"\d+", said)}
    parts = said[asks[0] : asks[1]], said[asks[1] : end]
    if "?" in parts[1]:
        return False
    named = {answers.stem(word) for word in re.findall(r"[a-z]+", _aloud(story))}
    words = {*re.findall(r"[a-z]+", " ".join(parts))} - _ASKS_WHAT_IS_THERE
    if not {answers.stem(word) for word in words - {"cuantas", "cuantos", "how", "many"}} <= named:
        return False
    groups = re.compile(rf" ({_GROUP[language]})\b")
    each = re.compile(rf"\b{_IN_EACH[language]}\b")
    return numbers <= {*product} and any(
        (found := groups.match(many)) is not None
        and answers.stem(found[1]) in named
        and each.search(size) is not None
        for many, size in (parts, parts[::-1])
    )


def names_groups(word: str, language: str) -> bool:
    """Whether ``word`` is one for groups: «filas», "boxes"."""
    return re.fullmatch(_GROUP[language], plain(word)) is not None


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
            rf"\b{many} (?:{_GROUP['es']}|{_GROUP['en']}|lados|sides) (?:de|con|of|with) {size}\b"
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


class Told(NamedTuple):
    """The equal groups that the tutor tells: how many, how many in each, what they are and
    what they have, "" when it was not said."""

    many: int
    size: int
    group: str
    thing: str


_TIMES = r"(?:[x×*·]|por|times)"
# What changes nothing in the groups told after it: «¡eso, 28!», «si hay 3 filas de 9», «te
# pongo otro: …».
_BEFORE_THEM = re.compile(
    r"^\W*(?:[a-z]+[ ,]+){0,3}\d+(?: [a-z]+)? *!|^\W*si(?= *[,.!])"
    r"|\b(?:si|if) (?=(?:hay|there are)\b)|\b(?:otr[oa]|another)(?: mas| one)? *(?=:)"
)


def told_in(text: str, language: str, *, alone: bool = True) -> Told | None:
    """The equal groups that ``text``, an exercise in ``plain`` letters and digits, tells,
    whatever is asked of them: it says what to draw, never what is right. ``alone``: each of
    its numbers once, but in their product («¿cuánto es 3 por 9?»), and with nothing of money
    or that changes how many there are."""
    said = " ".join(_BEFORE_THEM.sub(" ", text).split())
    for way in (*_TOLD[language], _SHORTLY[language]):
        found = way.search(said)
        if found is None or not _of_one_kind(found):
            continue
        told = Told(int(found["many"]), int(found["size"]), found["group"], found["thing"] or "")
        both = rf"(?:{told.many}\s*{_TIMES}\s*{told.size}|{told.size}\s*{_TIMES}\s*{told.many})"
        rest = re.sub(rf"(?<![\d.,/]){both}(?![\d.,/]*\d)", " ", said)
        numbers = Counter(re.findall(r"\d+(?:[.,/]\d+)*", rest))
        if alone and (
            numbers != Counter(map(str, told[:2])) or changes(said) or not is_plain(said)
        ):
            return None
        return told
    return None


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


# What leaves a number for where a count is, and not its end: «llevo 15», "15 so far".
_STILL_COUNTING = re.compile(
    r"\b(?:sigo|seguimos|voy|vamos|van|llev\w+|falta\w*|(?:todavia|aun) no|por ahora|hasta|so far|"
    r"up to|yet|still \w+ing|keep|left)\b"
)
_IN_DOUBT = re.compile(
    r"\b(?:no (?:lo )?se|no estoy segur[oa]|quizas?|tal vez|maybe|perhaps|not sure|"
    r"don ?['’]?t know)\b"
)


def still_counting(said: str) -> bool:
    """Whether the number that the student says may be a part of what they count."""
    return _STILL_COUNTING.search(plain(said)) is not None


def in_doubt(said: str) -> bool:
    """Whether the student says that they do not know, or are not sure."""
    return _IN_DOUBT.search(plain(said)) is not None


def without_doubts(said: str) -> str:
    """What the student says, in ``plain`` letters and as long as it was, with no more of
    their doubt than a pause."""
    return _IN_DOUBT.sub(lambda doubt: ";".ljust(len(doubt[0])), said)


def counts_the_groups(said: str, number: str, language: str) -> bool:
    """Whether ``number``, in what the student says, is how many groups there are or how many
    are in one: «6 filas», «cada fila tiene 6», "6 in each row"."""
    it, one = rf"\b{re.escape(number)}\b(?![.,/]\d)", r"\b(?:cada|each|every|per)\b"
    said = answers.in_digits(plain(said), language)[0]
    return (
        re.search(rf"{it} {_GROUP[language]}\b|{it}[^.,;:!?\d]*{one}|{one}[^.,;:!?\d]*{it}", said)
        is not None
    )


def takes_back(said: str) -> bool:
    """Whether the student says that what they told is not so, after telling it."""
    return _TAKES_BACK.search(_ASKS_IF_SO.sub(" ", _aloud(said))) is not None


def plainly_given(words: str, number: str, language: str) -> bool:
    """Whether ``number``, one that a turn says, is given as the answer in it: not a part of
    a count («llevo 17»), in doubt («no sé, 30»), or taken back after it («30, me equivoqué»)."""
    after = answers.in_digits(words, language)[0].rpartition(number)[2]
    return not (still_counting(words) or in_doubt(words) or takes_back(after))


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


def _of_one_kind(found: re.Match[str]) -> bool:
    """Whether the groups it counts are those it tells of: not «4 mesas. Cada caja tiene 3»."""
    one = found.groupdict().get("one")
    return one is None or one[:_STEM] == found["group"][:_STEM] or found["group"].startswith(one)


def _asks_for_all(rest: str, told: str, found: re.Match[str], language: str) -> bool:
    """Whether the question is of how many there are in all the groups: not of how many
    groups, nor of those in one."""
    words = re.findall(r"[a-z]+", rest)
    # «4 mesas con 3 platos en cada una»: here the plates are what is counted.
    things = {answers.stem(word) for word in (found["thing"] or "").split()}
    things.discard(answers.stem(found["group"]))
    if any(
        word in _NOT_ALL
        or (re.fullmatch(_GROUP[language], word) and answers.stem(word) not in things)
        for word in words
    ):
        return False
    known = {answers.stem(word) for word in re.findall(r"[a-z]+", told)}
    counted, *others = words
    if counted not in _SAYS_NO_MORE and found["thing"]:
        # When nobody told what they are it may be any: «5 filas de 12, ¿cuántas sillas hay?».
        if answers.stem(counted) not in map(answers.stem, found["thing"].split()):
            return False
    return all(word in _SAYS_NO_MORE or answers.stem(word) in known for word in others)
