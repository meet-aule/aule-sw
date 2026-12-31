"""A division with something left over, told by the tutor as a sharing out.

"31 entre 4 son 7 en cada bolsa, con 24 repartidas y 3 sobrantes": the model
had the quotient and the remainder right and what was shared out wrong, and the
student heard a sum that does not add up. Its own sums are said as written, so
this one kind, whose numbers say plainly what each of them is, is worked out
here (``told``) before it is said: what each one gets, times how many they are,
is what was shared out, and that and what is left over is all there was.

Only when one sentence gives the five numbers, each with one thing to be, and
nothing else in numbers. Any doubt about what one of them is leaves the
sentence as it was: a share said to go so far ("hasta ahora"), things of two
kinds, a decimal or a fraction, a number that fits two of them. And so does a
sentence that is not the tutor's to stand by: asked, denied, someone's answer
told back, or one with a mistake to find.

Pure: no IO, and nothing here logs.
"""

import re
from collections import defaultdict
from dataclasses import dataclass

from . import answers
from .answers import stem
from .closing import SENTENCE, plain


@dataclass(frozen=True)
class Shared:
    """What a sentence tells: ``everything`` among ``many``, ``each`` to each
    one, ``given`` out in all and ``left`` over."""

    everything: int
    many: int
    each: int
    given: int
    left: int

    @property
    def right(self) -> bool:
        return self.many * self.each == self.given and self.given + self.left == self.everything


_N = r"(?<![\d.,/:])(?P<n>\d+)(?![\d/%]|[.,:]\d)"
# A word of the same phrase: what is counted, how it is ("31 caramelos rojos").
_W = (
    r"(?: (?!(?:y|e|o|u|and|or|but|pero|con|with|que|entre|cada|each|every|sobran?|quedan?)\b)"
    r"[a-z]+)"
)
_MANY = (
    r"(?:(?:l[oa]s|the|sus|tus|mis|your|its) )?(?P<many>\d+)\b(?![/%]|[.,:]\d| (?:y|and|a|to) \d)"
)
_ALL = r"(?<![\d.,/:])(?P<all>\d+)(?![/%]|[.,:]\d)"
_DIVISIONS = tuple(
    re.compile(pattern)
    for pattern in (
        rf"{_ALL}{_W}{{0,3}}? (?:entre|among|between|divided by) {_MANY}",
        rf"{_ALL} ?÷ ?{_MANY}",
        # «Repartes 31 caramelos en 4 bolsas»: with no such verb, "31 en 4" is nothing.
        rf"\brepart\w+ {_ALL}{_W}{{0,3}}? en {_MANY}",
        rf"\b(?:shar|split|put|pack|divid)\w* {_ALL}{_W}{{0,3}}? (?:in|into) {_MANY}",
    )
)
# "31 entre 4 son 7": what each one gets, when nothing else says who gets it.
_COMES_TO = re.compile(
    rf"{_W}{{0,3}}?,? ?(?:son|es|da|dan|sale|salen|is|are|gives|makes|equals|=)"
    rf"(?: (?:igual a|equal to))? ?{_N}"
)
_FOR_EACH = r"(?:(?:en|para|a|por|in|for|to) )?(?:cada|each|every)\b"
_EACH, _GIVEN, _LEFT = "each", "given", "left"
_ROLES = tuple(
    (role, re.compile(pattern))
    for role, pattern in (
        (_EACH, rf"{_N}{_W}{{0,2}}? {_FOR_EACH}"),
        (_EACH, rf"{_N}{_W}{{0,2}}? (?:apiece\b|per [a-z]|por (?!repartir\b)[a-z])"),
        (_EACH, rf"\b(?:cada|each|every)(?: (?:un[oa]|one))?{_W}{{0,4}}? {_N}"),
        (_EACH, rf"\b(?:cociente|quotient|toca|tocan)(?: (?:a|de|es|of|is))? {_N}"),
        (
            _GIVEN,
            rf"{_N}{_W}{{0,2}}? (?:(?:repartid|entregad|usad|colocad|guardad)[oa]s?|shared"
            r"|given(?: out| away)|handed out|dealt|used|packed)\b",
        ),
        (
            _GIVEN,
            r"\b(?:repart(?:o|es|e|en|imos|iste|ieron|iendo)|us(?:o|as|a|an|amos|aste|ando)"
            r"|entreg(?:as|an|amos|aste|ando)|sharing(?: out)?|using|(?:you|we|they) (?:share|use))"
            rf"(?: (?:solo|only|just|out|en total))? {_N}(?!{_W}{{0,2}}? {_FOR_EACH})",
        ),
        (
            _LEFT,
            rf"{_N}{_W}{{0,2}}? (?:sobrantes?|sobrando|que (?:sobran?|quedan?)"
            r"|de (?:sobra|resto|residuo)|(?:sin|por) repartir|left(?:[ -]?over)?|remaining)\b",
        ),
        (
            _LEFT,
            r"\b(?:sobran?|sobraron|sobrando|quedan?|quedaron|quedando|resto|residuo|remainder"
            rf"|leaving|leaves)(?: (?:de|es|son|of|is|solo|only|just)){{0,2}} {_N}"
            rf"(?!{_W}{{0,2}}? {_FOR_EACH})",
        ),
    )
)
# What follows a number and counts nothing: how it was shared, or what goes on.
_NO_THING = re.compile(
    r"(?:entre|en|para|a|por|de|del|y|e|que|con|cada|sin|ya|mas|solo|among|between|divided|in|into"
    r"|for|to|of|per|and|with|each|every|apiece|is|are|was|were|have|has|been|son|es|left|leftover"
    r"|over|remaining|out|shared|split|given|handed|dealt|used|packed"
    r"|(?:sobr|repart|dividid|entregad|usad|colocad|guardad|qued)\w*)\Z"
)
# «No es exacta», «que no alcanzan para otra ronda»: true of any such division.
_WITH_A_REST = re.compile(
    r"\b(?:no (?:es|sale|da) (?:exact[oa]|just[oa])|(?:is not|isn['’]t|not) (?:exact|even)"
    r"|(?:que )?(?:ya )?no (?:alcanzan?|completan)\b[^,;:]*"
    r"|(?:which )?(?:is|are) not enough\b[^,;:]*)"
)
# Said not to be so, about so many, of a share not over yet, or only supposed.
_NOT_SO = re.compile(
    r"\b(?:(?:no|ni|nunca|jamas|tampoco|not|never|nor|\w+n['’]t|en vez de|instead of|rather than"
    r"|casi|unos|unas|aproximadamente|alrededor|cerca de|almost|nearly|roughly"
    r"|hasta ahora|por ahora|hasta aqui|llevas|llevamos|llevan|primero|todavia|aun|antes|falta"
    r"|faltan|rondas?|vueltas?|so far|already|yet|still|first|until now|for now|rounds?|turns?"
    r"|fuera|fueran|hubiera|hubieran|seria|serian|would|could|might|quiza|quizas|tal vez|maybe)\b"
    r"|(?:about|around) \d|van \d+ (?:\w+ )?(?:repart|us|coloc|entreg|guard)"
    r"|ya (?:repart|us|entreg|coloc|guard|van\b|hay\b))"
)
# Another's sum, told back; and the same, said in the sentence before.
_ANOTHERS = re.compile(
    r"\b(?:dij(?:e|iste|o|eron|imos)|dic(?:e|es|en)|pens(?:e|aste|o|aron)|cre(?:e|es|en|iste|yo)"
    r"|escrib(?:i|iste|io)|hi(?:ce|ciste|zo|cieron)|pus(?:e|iste|o)|pon(?:e|es)|calculaste"
    r"|respond(?:iste|io)|contest(?:aste|o)|resolv(?:iste|io)|obtuv(?:iste|o)|anot(?:aste|o)"
    r"|sali(?:o|eron)|segun|supongamos|veo|leo"
    r"|tus? (?:respuesta|cuenta|cuaderno|hoja|tarea|trabajo|resultado|division)s?"
    r"|said|say|says|thought|think|thinks|wrote|writes|did|got|answered|according to|i see"
    r"|your (?:answer|work|notebook|paper|homework|page|result|division)s?)\b"
)
_TOLD_BY = re.compile(
    r"\b(?:dij(?:e|iste|o|eron)|dic(?:e|en)|escrib(?:iste|io|ieron)|pens(?:o|aron)|cree[n]?"
    r"|respondio|contesto|resolvio|anoto|hizo|hicieron|said|says?|wrote|writes|thinks|thought"
    r"|answered)\b"
)
# A mistake to find, wrong on purpose; and a question whether it is right.
_A_FAULT = re.compile(
    r"\b(?:error|errores|equivoc\w*|confund\w*|mal|incorrect\w*|fals[oa]s?|mistakes?|wrong|false"
    r"|trampa|trick)\b"
    r"|\b(?:si|whether|if)(?: \w+){0,3} (?:correct[oa]?s?|right|true|bien|cierto|verdad)\b"
)
# The same, agreed on the turn before: «te digo una cuenta con un error».
_TO_FIND = re.compile(
    r"\b(?:encuentr\w*|encontrar\w*|busc\w*|busqu\w*|hall\w*|descubr\w*|hay|con|find|spot|catch"
    r"|there(?: is|['’]s)|with) (?:\w+ ){0,3}?(?:error|errores|mistakes?|trampa|trick)\b"
    r"|\ba proposito\b|\bon purpose\b"
)
_JUDGES = re.compile(
    r"\b(?:correct[oa]?s?|cierto|verdad\w*|bien|cuadran?|coinciden?|de acuerdo|te parece|right|true"
    r"|agree|add up|fits?|works?)\b"
)
_ASKED = re.compile(r"¿[^?]*\?|[^.!?¿]*\?")
# A question that only looks for a nod: «…, ¿verdad?», "…, right?".
_A_NOD = re.compile(
    r"(?:^|,|¿)\s*¿?\s*(?:verdad|no|si|ok|okay|ves|de acuerdo|cierto|right|yes|see|all right)\s*\?"
)


def told(
    sentence: str, language: str | None, *, before: str = "", after: str = "", talk: str = ""
) -> Shared | None:
    """The division a sentence of the tutor's tells whole, right or wrong.
    ``before`` and ``after`` are the reply's own words around it, and ``talk``
    what was said just before the reply: they may say that it is somebody's, or
    wrong on purpose. None on any doubt."""
    text = " ".join(plain(answers.in_digits(sentence, language or "es")[0]).split())
    earlier, later = plain(before), _A_NOD.sub("", plain(after).strip())
    reply = f"{earlier} {_A_NOD.sub('', text)} {later}"
    # Up to a question that goes on from it: «…, ¿cuántas hay en cada bolsa?».
    text = _WITH_A_REST.sub("", _A_NOD.sub("", text).split("¿")[0])
    if (
        "?" in text
        or _NOT_SO.search(text)
        or _ANOTHERS.search(text)
        or _TOLD_BY.search("".join(SENTENCE.findall(earlier)[-1:]))
        or _A_FAULT.search(reply)
        or _TO_FIND.search(plain(talk))
        or any(_JUDGES.search(question) for question in _ASKED.findall(reply))
    ):
        return None
    divisions = [found for pattern in _DIVISIONS for found in pattern.finditer(text)]
    if len({found.start("all") for found in divisions}) != 1:
        return None
    division = divisions[0]
    everything, many = int(division["all"]), int(division["many"])
    numbers = {found.start("n"): int(found["n"]) for found in re.finditer(_N, text)}
    if len(numbers) != len(re.findall(r"\d+", text)):
        return None
    counted = {division.start("all")}
    for at in (division.start("all"), division.start("many")):
        numbers.pop(at, None)
    roles: defaultdict[int, set[str]] = defaultdict(set)
    for role, pattern in _ROLES:
        for found in pattern.finditer(text):
            if found.start("n") in numbers:
                roles[found.start("n")].add(role)
    if not any(_EACH in one for one in roles.values()):
        comes_to = _COMES_TO.match(text, division.end())
        if comes_to is not None and not roles[comes_to.start("n")]:
            roles[comes_to.start("n")].add(_EACH)
    values: defaultdict[str, set[int]] = defaultdict(set)
    for at, said in roles.items():
        if len(said) > 1:
            return None
        for role in said:
            values[role].add(numbers[at])
            counted.add(at)
    if any(len(values[role]) != 1 for role in (_EACH, _GIVEN, _LEFT)):
        return None
    (each,), (given,), (left,) = values[_EACH], values[_GIVEN], values[_LEFT]
    # Said again, as in «4 por 7» or «las 4 bolsas», it is still that number.
    if any(numbers[at] not in (everything, many, each) for at in numbers.keys() - counted):
        return None
    things = {stem(thing) for at in counted if (thing := _thing(text, at))}
    if len(things) > 1 or stem(_thing(text, division.start("many")) or "-") in things:
        return None
    # «Usas 4 bolsas», «repartes 31»: how many there are, not what was shared.
    if given in (everything, many, each) and many * each != given:
        return None
    return Shared(everything, many, each, given, left)


def _thing(text: str, at: int) -> str:
    """What the number there counts, "" when it does not say."""
    word = re.match(r"\d+ ([a-z]+)", text[at:])
    return word[1] if word is not None and not _NO_THING.match(word[1]) else ""


def note(one: Shared) -> str:
    """What the model reads when its division does not add up."""
    wrong = []
    if one.many * one.each != one.given:
        wrong.append(f"{one.many} × {one.each} is {one.many * one.each}, not {one.given}")
    if one.given + one.left != one.everything:
        total = one.given + one.left
        wrong.append(f"{one.given} + {one.left} is {total}, not {one.everything}")
    said = f"Your reply tells a division whose numbers do not fit: {'; '.join(wrong)}."
    if not one.many:
        return said
    each, left = divmod(one.everything, one.many)
    return (
        f"{said} {one.everything} ÷ {one.many} is {each} for each, {one.everything - left} shared "
        f"out and {left} left over. Say it with numbers that fit, or ask for one the student has "
        "yet to find."
    )
