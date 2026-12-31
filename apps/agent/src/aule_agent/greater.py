"""Which of the options a student who reasons aloud says is the greater one, or
the lesser: «a 3/4 le falta 1/4 y a 2/5 le falta 3/5, así que 3/4 es mayor».

Such a turn names both options and has numbers of its own, so no reading of all
of it at once finds the answer (``review.says``). Here it is read in clauses,
each with every option written as its place, "@0". One that says that an option
wins, and nothing else, is the answer: at the start, after the reasons or
between them. Nothing is read of a turn that says so of two, that takes it back
or doubts it later, or that supposes it. A clause of anything else («así que
1/4 es más chico», «los cuartos son más grandes») says nothing for or against.

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, replace
from itertools import pairwise

from .answers import stem

# What the one that wins a comparison is, by what the question asks for: «¿cuál es
# mayor?», «3/5 es más grande».
IS_MORE = frozenset(
    "mas mayor mayores grande grandes alto alta largo larga ancho ancha pesado pesada caro cara "
    "gana gano more most bigger biggest larger largest greater greatest higher highest longer "
    "longest taller tallest heavier heaviest wins won".split()
)
IS_LESS = frozenset(
    "menos menor menores chico chica chicos chicas pequeno pequena bajo baja corto corta liviano "
    "liviana ligero ligera barato barata less least fewer fewest smaller smallest lower lowest "
    "shorter shortest lighter lightest cheaper cheapest".split()
)
_HOW_MUCH = {"mas": "+", "more": "+", "most": "+", "menos": "-", "less": "-", "least": "-"}
_WINS = frozenset("gana gano wins won".split())
# «Pesa más», for the heavier one.
_ITS_VERB = (
    (("pesad", "livian", "liger", "heav", "light"), "pesa pesan weighs"),
    (("caro", "cara", "barat", "cheap"), "cuesta cuestan vale valen costs"),
    (("larg", "cort", "alt", "baj", "anch", "long", "short", "tall"), "mide miden"),
)
_HAVE = frozenset(map(stem, "hay tiene tienen has have there".split()))

_IS = frozenset("es son seria serian sera is are s be would".split())
_HOLD = frozenset("creo pienso opino digo parece respuesta correcta think guess answer".split())
# What may go with the one that wins. Any other word makes a clause of something else.
_GOES_WITH_IT = (
    _IS
    | _HOLD
    | frozenset(
        "que yo me mi le les para pues ah eh oh ay mmm mm hmm um uh bueno ya ahora aule profe ver "
        "en de del lo al mucho bastante poco claro obvio realidad verdad final fraccion "
        "fracciones numero numeros opcion cantidad valor resultado i it that this in of to for "
        "by far my well yes ok okay much way lot bit little clearly really still t fraction "
        "fractions number numbers option value".split()
    )
)
# Words of a question that do not say more of what: «¿cuál de estas representa más?».
_OF_NOTHING = frozenset(
    "elige escoge marca senala indica encierra compara dime choose pick mark circle select "
    "estos estas esta este dos siguientes entre representa crees piensas dirias cual cuales quien "
    "which what who whom these those two following between do does you represents".split()
)
_PART_OF = frozenset("de del en con of in from with".split())
_NOT = frozenset("no not nunca tampoco ni nor never isn aren doesn don dont isnt arent".split())
_OTHERS = frozenset("otra otro otras otros demas resto todas todos other others rest all".split())
_EVEN = frozenset("iguales igual mismo misma empatan empate same equal tie tied".split())
_NEITHER = frozenset("ninguno ninguna ningun neither none".split())
# An option that is none of what is compared: «son iguales», «no se sabe».
OF_NO_ONE = _EVEN | _NEITHER | _NOT | {"ambos", "ambas", "both"}

_SO = (
    r"asi que|entonces|por (?:eso|(?:lo )?tanto)|en conclusion|so|then|therefore"
    r"|(?:(?:eso|lo que) )?(?:quiere decir|significa) que|(?:which|that) means(?: that)?"
)
_CUT = re.compile(
    rf"(?<!\S)(?:(?P<so>{_SO})|o ?sea|porque|pues|because|pero|but|[.,;:?!]"
    # «3/4 y 2/5 son…» is of the two.
    r"|(?<!@\d )(?:y|and)|(?:y|and)(?! @\d))(?!\S)"
)
# «La mayor de las dos».
_OF_THEM = re.compile(r"(?<!\S)(?:(?:de|of|entre|between) )?(?:2|ambos|ambas|both)(?!\S)")
# «Es mayor a 2/5»
_GREATER_TO = re.compile(r"(@\d.* (?:mayor|menor)(?:es)?)(?: al)?(?= @)")
_ASKS_BACK = re.compile(r"(?:(?:^| )o)? (?:no|verdad|cierto|right)$")
_QUOTES = re.compile(r"\b(?:dice\w*|dij\w+|pregunta|says|said|asks)\b")
# What comes after one of these in a sentence is not held.
_IF = re.compile(
    r"(?<!\S)(?:si|if|whether|no (?:lo )?se|no estoy segur[oa]|not sure|don t know)(?!\S)"
)
# «La otra es mayor», «la primera».
_BY_PLACE = re.compile(
    r"\b(?:otr[oa]|other|primer[oa]?|segund[oa]|tercer[oa]?|ultim[oa]|first|second|third|last)\b"
    r"(?: 1\b)?"
)
# «Pero no sé si eso sirve»: the doubt is of the reason, and not of the answer.
_OF_THE_REASON = (
    r"(?: (?:muy )?bien)? (?:porque|por que|como|explicar\w*"
    r"|si (?:(?:eso|esto|asi) )?(?:sirve|vale|cuenta|ayuda|se (?:hace|dice|explica|puede)"
    r"|(?:(?:esta|lo|me) )*(?:bien )?(?:expli[cq]|dich|hech|hice|dije)\w*))"
)
_NOT_KNOWN = re.compile(r"(?:(?:pero|y|but|and) )?(?:no (?:lo )?se|not sure|i don t know)\b")
# What takes back, or doubts, what they said before it.
TAKES_IT_BACK = re.compile(
    r"\b(?:mentira|perdon|espera\w*|(?:me|estoy) (?:equivo|confund)\w+|al reves|mejor|mas bien"
    r"|digo(?! que)|quise decir|corrijo|pensandolo|falso|(?:esta\w*|es) mal"
    rf"|eso (?:pens|cre|puse|marque)\w*|no (?:lo )?se(?!{_OF_THE_REASON})"
    r"|no estoy segur[oa]|tal vez|quizas?|puede ser|creo que no|wait|sorry|oops|actually"
    r"|i mean(?:t)?|other way|wrong|mistake|instead|never ?mind|not sure"
    r"|don t (?:know(?! (?:why|how))|think)|maybe|might be)\b"
    r"|\b(?:cambi|chang|switch)\w*(?: [^\W\d]+){0,3} (?:@|respuesta|answer)"
)
# What a clause with another option may begin with to put it in doubt: «¿o es 2/5?».
_OR = frozenset("o u or si if aunque although era was".split())
_NO_FIRST = re.compile(r"(?:[^\W\d]+ )*?no(?: [^\W\d]+)* @")
_SPEAKS_OF_IT = re.compile(r"(?<!@)\d|\bfalta")
_EACH = frozenset("valen vale dan da tienen lo dos fracciones they re".split())
_ONE = re.compile(r"@\d")
_THING = re.compile(r"@\d|\d\S*")


@dataclass(frozen=True)
class Asked:
    """What a question asks which one is: the greater of how many, or the
    lesser, and of what («¿a quién le queda más torta?»)."""

    less: bool
    many: int
    of: frozenset[str] = frozenset()
    beside: frozenset[str] = frozenset()


def asked(words: Sequence[str], *, less: bool, many: int) -> Asked | None:
    """What the words of a question ask. None when they deny: «¿cuál no es…?»."""
    if not _NOT.isdisjoint(words):
        return None
    # «¿Qué caja pesa más?» is of a weight, and not of boxes.
    kinds = {after for one, after in pairwise(words) if one in ("que", "cual", "which", "what")}
    own = {word for word in words if word.isalpha() and len(word) > 2}
    own -= IS_MORE | IS_LESS | _OF_NOTHING | _GOES_WITH_IT
    of = {stem(word) for word in own - kinds}
    said_of = [word for word in words if word in IS_MORE | IS_LESS]
    verbs = (said for some, said in _ITS_VERB if any(word.startswith(some) for word in said_of))
    beside = {stem(word) for word in (*kinds, *" ".join(verbs).split())}
    beside |= _PART_OF.intersection(words)
    of |= _HAVE if of & _HAVE else set()
    return Asked(less, many, frozenset(of), frozenset(beside - of))


@dataclass(frozen=True)
class _Clause:
    text: str
    start: int
    end: int
    # What it begins after, and the mark that ends it.
    after: str = ""
    mark: str = ""
    concludes: bool = False
    # After an if, or as what somebody says: «mi hermano dice: 2/5 es mayor».
    supposed: bool = False
    quoted: bool = False


@dataclass(frozen=True)
class _Says:
    """What a clause says of an option, and nothing else: that it wins or not,
    over all the others, one of them or another thing ("?"), or only its name."""

    one: str
    wins: bool | None = None
    over: str = ""


def _clauses(turn: str) -> list[_Clause]:
    found: list[_Clause] = []
    begins, after, so, supposed, quoted = 0, "", False, False, False
    for cut in (*_CUT.finditer(turn), None):
        ends = cut.start() if cut else len(turn)
        text = turn[begins:ends].strip()
        mark = cut.group() if cut else ""
        if text:
            supposed = supposed or _IF.search(text) is not None
            told = _ASKS_BACK.sub("", text) if mark == "?" and "@" in text else text
            found.append(_Clause(told, begins, ends, after, mark, so, supposed, quoted))
            quoted = mark in (",", ":") and _QUOTES.search(text) is not None
        if cut:
            supposed = supposed and mark not in (".", "?", "!", ";")
            begins, after, so = cut.end(), mark, cut["so"] is not None or (so and not text)
    return found


def _ways(words: list[str], less: bool) -> list[str]:
    """The words of a clause with what says more as "+" and what says less as
    "-": «menos grande» is less."""
    read: list[str] = []
    for word in words:
        way = "+" if word in IS_MORE else "-" if word in IS_LESS else ""
        if word == "1" and read and read[-1] in ("+", "-"):
            # "The greater one"
            continue
        # «Gana 2/5», when they ask for the lesser one, may say either.
        if not way or (less and word in _WINS):
            read.append(word)
        elif read and read[-1] in ("mas", "more"):
            read[-1] = way
        elif read and read[-1] in ("menos", "less"):
            read[-1] = "-" if way == "+" else "+"
        else:
            read.append(word if word in _HOW_MUCH else way)
    return read


def _reads(text: str, question: Asked) -> _Says | None:
    text = _GREATER_TO.sub(r"\1 que", _OF_THEM.sub("", text))
    words = [word for word in _ways(text.split(), question.less) if word not in _NOT]
    at = next((i for i, word in enumerate(words) if word in "+-" or word in _HOW_MUCH), None)
    over = ""
    if at is not None:
        thans = (i for i in range(at + 1, len(words)) if words[i] in ("que", "than"))
        than = next((i for i in thans if words[i - 1] not in _HOLD), None)
        if than is not None:
            after = [word for word in words[than + 1 :] if word[0] == "@"]
            others = len(after) == question.many - 1 or not _OTHERS.isdisjoint(words[than + 1 :])
            over = after[0] if len(after) == 1 else "" if others else "?"
            words = words[:than]
    ways = {_HOW_MUCH.get(word, word) for word in words if word in _HOW_MUCH or word in "+-"}
    ones = [word for word in words if word[0] == "@"]
    # «Los de 2/5 son más grandes» is of its pieces.
    parts = {one for one, after in pairwise(words) if after[0] == "@"} & _PART_OF
    left = {word for word in words if word[0] != "@" and word not in _HOW_MUCH and word not in "+-"}
    said = {stem(word) for word in left - _GOES_WITH_IT}
    if len(ones) != 1 or len(ways) > 1 or (said | parts) - question.of - question.beside:
        return None
    if not ways:
        return _Says(*ones)
    # Of what they ask, and with a verb if all it has is a «más».
    lone = "+" not in words and "-" not in words
    of_that = said & question.of or not _WINS.isdisjoint(text.split())
    if (question.of and not of_that) or (lone and not said | left & _IS):
        return None
    return _Says(*ones, wins=("-" in ways) == question.less, over=over)


def _words(text: str) -> frozenset[str]:
    return frozenset(text.split())


def _adds(clause: _Clause) -> bool:
    """Whether it has more than a «ya», a «¿no?» or the like."""
    return not _words(clause.text) <= _GOES_WITH_IT | _NOT


def _held(clause: _Clause) -> bool:
    return not _words(clause.text).isdisjoint(_IS | _HOLD)


def _denied(clause: _Clause) -> bool:
    return not _words(clause.text).isdisjoint(_NOT)


class Turn:
    """What a turn, with every option of a question written as its place, says
    of which one is asked for."""

    def __init__(self, words: Sequence[str], question: Asked) -> None:
        self._line = " ".join(words)
        self._question = question
        self._clauses = _clauses(self._line)
        self._read = [_reads(clause.text, question) for clause in self._clauses]
        self._told = self._claims()

    def _claims(self) -> dict[int, tuple[str, bool]]:
        """The option that each clause says is the one asked for, and whether as
        what they conclude: «es 3/4», first of all, may answer something else
        the tutor asked."""
        line, clauses, told = self._line, self._clauses, dict[int, tuple[str, bool]]()
        compared = len({*_ONE.findall(line)}) > 1 or not _words(line).isdisjoint(IS_MORE | IS_LESS)
        for at, (clause, says) in enumerate(zip(clauses, self._read, strict=True)):
            if says is None or clause.supposed or clause.quoted or _denied(clause):
                continue
            if says.wins:
                if not says.over or (says.over != "?" and self._question.many == 2):
                    told[at] = says.one, True
            elif says.wins is None and clause.concludes:
                # «Son 3 de 4, entonces 3/4» compares nothing.
                if compared and (_held(clause) or not any(map(_adds, clauses[at + 1 :]))):
                    told[at] = says.one, True
            elif says.wins is None and _held(clause) and not any(map(_adds, clauses[:at])):
                told[at] = says.one, False
        return told

    def wins(self) -> tuple[str, bool] | None:
        """The one that it says is asked for, and whether as what it concludes.
        None when that is not plain."""
        ones = {one for one, _ in self._told.values()}
        if len(ones) != 1:
            return None
        one, last = ones.pop(), max(self._told)
        if self._goes_against(one, since=last, whole=True):
            return None
        return one, any(concludes for _, concludes in self._told.values())

    def leaves(self, one: str) -> bool:
        """Whether it does not end on another one, nor takes ``one`` back after
        the last it says for it."""
        last = max(self._told, default=-1)
        since = max((at for at, (told, _) in self._told.items() if told == one), default=-1)
        if since < 0 and any(says and says.one == one and says.over for says in self._read):
            # «3/4 es mayor que 1/2» is not of the other option.
            return False
        named = max(
            (at for at, clause in enumerate(self._clauses) if one in clause.text), default=-1
        )
        if last > since:
            # «2/5 es mayor… no, 3/4»
            if named <= last:
                return False
            since = named
        elif since < 0 <= named and self._taken_back(named):
            # «Si divido en partes iguales, 3/4 es mayor. Pero ya no sé»
            return False
        return not self._goes_against(one, since=since, whole=False)

    def _taken_back(self, since: int) -> bool:
        """Whether it is, after a clause or in it: «3/4, pero no sé si es 3/4»."""
        clause = self._clauses[since]
        after = clause.start if _NOT_KNOWN.match(clause.text) else clause.end
        return TAKES_IT_BACK.search(self._line[after:]) is not None

    def _goes_against(self, one: str, *, since: int, whole: bool) -> bool:
        """Whether a clause after ``since``, or any of the ``whole`` turn, says that
        another option wins, or that ``one`` does not."""
        clauses = self._clauses
        if since >= 0 and self._taken_back(since):
            return True
        for at, clause in enumerate(clauses):
            later = at > since >= 0
            if at == since or not (later or whole or since < 0):
                continue
            if at in self._told and self._told[at][0] == one:
                continue
            if (clause.supposed or clause.quoted) and whole and not later:
                continue
            follows = clauses[at + 1].text if at + 1 < len(clauses) else ""
            if says := self._read[at]:
                against = _is_against(one, says, clause, follows, later=later)
            else:
                before = self._line[: clause.start]
                against = _hints_against(one, clause, before, self._question, later=later)
            if against:
                return True
        return False


def _is_against(one: str, says: _Says, clause: _Clause, follows: str, *, later: bool) -> bool:
    """Whether a clause says that another option wins, or that ``one`` does not.
    ``later``: after they said that it does."""
    denied = _denied(clause)
    # «No es 2/5» may be «no, es 2/5», but not «y no es 2/5».
    unclear = denied and clause.after not in ("y", "and") and _NO_FIRST.match(clause.text)
    if says.wins is None:
        if says.one == one:
            return denied
        # «2/5: le falta 3/5» only begins to speak of it.
        begins = clause.mark in (",", ":") and _SPEAKS_OF_IT.search(follows)
        return (later and bool(unclear)) if denied else _held(clause) or (later and not begins)
    if says.over == "?" or (says.over not in ("", one) and says.one != one):
        return False
    won = says.wins != denied
    return not won if says.one == one else won or bool(unclear)


def _ends(words: list[str], question: Asked) -> Iterator[_Says]:
    """What the end of a clause says, whatever it begins with: «¿y si es 2/5?»,
    «aunque 2/5 es mayor», but not «los pedazos de 2/5 son más grandes»."""
    for at in range(1, len(words)):
        if words[at - 1] in _PART_OF or not (says := _reads(" ".join(words[at:]), question)):
            continue
        if says.wins is not None or words[at] in _IS or words[at - 1] in _OR:
            yield says


def _hints_against(one: str, clause: _Clause, before: str, question: Asked, *, later: bool) -> bool:
    """The same of a clause that is not read, or that has no name: «son
    iguales», «la otra es mayor», «¿o es 2/5?», «no»."""
    words, denied = _words(clause.text), _denied(clause)
    # Even of something else than what they ask: «la otra es mayor».
    question = replace(question, of=frozenset(), beside=question.of | question.beside)
    bare = words - _GOES_WITH_IT - _NOT - _OR
    if bare & _EVEN and all(word in _EVEN | _EACH or word[0] == "@" for word in bare):
        return not denied
    if not _NEITHER.isdisjoint(words):
        return later and not (IS_MORE | IS_LESS).isdisjoint(words)
    if "@" in clause.text:
        return later and any(
            says.one != one and says.over in ("", one) and says.wins is not False
            for says in _ends(clause.text.split(), question)
        )
    by_place = _BY_PLACE.search(clause.text)
    if not bare and not by_place:
        # A «no» that only asks whether it is right has its mark.
        return later and denied and clause.mark != "?"
    says = _reads(f"@ {_BY_PLACE.sub('', clause.text)}", question)
    if says is None:
        return False
    if says.wins is None:
        return later and by_place is not None
    if says.over not in ("", one):
        return False
    won = says.wins != denied
    if by_place:
        # «La primera» may be any of them.
        return won or by_place[0].split()[0] not in _OTHERS
    if (IS_MORE | IS_LESS).isdisjoint(words - _HOW_MUCH.keys()):
        return False
    # «Le falta menos, así que es mayor»: of the last thing named.
    spoken = (_ONE if clause.concludes else _THING).findall(before)
    return bool(spoken) and spoken[-1][0] == "@" and (spoken[-1] == one) != won
