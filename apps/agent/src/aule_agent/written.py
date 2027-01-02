"""What is written for a question of the exam that a session goes over: its
hints, one more like it, and a mistake for the student to correct.

The platform checks these texts and sends them with the question, and code
says them word for word (``review.Review.follows``): made up by the model as
it went, a hint held the missing number, and one more like it was only spoken
over the drawing of the question before. What code adds around them is here,
with how the student's answer to the mistake is read (``answer_to``).

In Spanish only, as the exam is. Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Literal

from . import answers, visuals

Drawing = Mapping[str, object] | None


@dataclass(frozen=True)
class Alike:
    """One more like the question, with its own answer, the other ways to say
    it, its drawing and its hint."""

    text: str
    right: str
    hint: str
    accepts: tuple[str, ...] = ()
    show: Drawing = None


@dataclass(frozen=True)
class Teach:
    """A mistake the tutor says once (``says``), the question that shows it is
    one (``asks``), what is right, and the value they may correct it with."""

    says: str
    asks: str
    truth: str
    right: str
    accepts: tuple[str, ...] = ()
    show: Drawing = None
    show_truth: Drawing = None


@dataclass(frozen=True)
class Written:
    # The hint for each wrong option that has one.
    hints: Mapping[str, str] = field(default_factory=dict)
    # The one for who does not know, or whose wrong answer is no option.
    hint: str = ""
    alike: Alike | None = None
    teach: Teach | None = None


def written_from(value: object) -> Written | None:
    """What the platform sent with a question; None when it sent nothing. A
    piece that cannot be read is left out, and so is a mistake with no
    question like it, after which it is said."""
    if not isinstance(value, dict):
        return None
    alike, teach = value.get("alike"), value.get("teach")
    given = value.get("hints")
    hints = [_texts(hint, "option", "says") for hint in given] if isinstance(given, list) else []
    hint = value.get("hint")
    one_more = None
    if (texts := _texts(alike, "text", "right", "hint")) and isinstance(alike, dict):
        one_more = Alike(*texts, _ways(alike.get("accepts")), _drawing(alike.get("show")))
    mistake = None
    if (
        one_more is not None
        and (texts := _texts(teach, "says", "asks", "truth", "right"))
        and isinstance(teach, dict)
    ):
        shows = (_drawing(teach.get(key)) for key in ("show", "show_truth"))
        mistake = Teach(*texts, _ways(teach.get("accepts")), *shows)
    return Written(
        hints={pair[0]: pair[1] for pair in hints if pair},
        hint=hint.strip() if isinstance(hint, str) else "",
        alike=one_more,
        teach=mistake,
    )


def _texts(value: object, *keys: str) -> tuple[str, ...]:
    """The texts under these keys: all of them, or none."""
    texts = [value.get(key) for key in keys] if isinstance(value, dict) else []
    found = tuple(text.strip() for text in texts if isinstance(text, str) and text.strip())
    return found if len(found) == len(keys) else ()


def _ways(value: object) -> tuple[str, ...]:
    ways = value if isinstance(value, list) else []
    return tuple(way for way in ways if isinstance(way, str) and way.strip())


def _drawing(value: object) -> Drawing:
    return value if isinstance(value, dict) and not visuals.problems(value) else None


# --- what code says around them ----------------------------------------------------

RIGHT = ("¡Eso es, está bien!", "¡Correcto!", "¡Sí, esa es la respuesta!")
# Before the one more like it, which would sound like a change of subject.
ANOTHER = ("Ahora una parecida.", "Vamos con una parecida.", "Probemos con otra parecida.")
TEACH_ME = ("Ahora enséñame tú.", "Ahora te toca enseñarme a mí.", "Ahora tú me enseñas.")
WHY = "¿Por qué?"
DOUBT = "Ahora lo dudo."
THANKS = ("¡Gracias, me ayudaste!", "¡Gracias por corregirme!", "¡Gracias, ahora lo veo!")
# To a student who did not see the mistake: it was the tutor's, not theirs.
MINE = "Ya lo vi: me equivoqué yo."
GO_ON = "¿Vamos con la pregunta {}?"
# The next one of the sheet: with its drawing up, or with nothing to look at.
LOOK = "Mira la pregunta {}."
NOW = "Vamos con la pregunta {}."
THOUGHT = "¿Cómo la pensaste?"
START = "¿Por dónde empezarías?"
CLEAR = "¿Quedó claro?"
# To the number of the answer with no sign, which the hearing may have lost.
SIGN = "¿{0} o menos {0}?"
# In place of a reply that gave the answer away twice, with no hint left: to look at the
# question again, and then to leave it, which no later session is known to take up.
IN_PARTS = "Vamos por partes: ¿qué te dice la pregunta, y qué te pide?"
LEAVE_IT = "¿Dejamos esta por ahora y vamos con {}?"
# Who said no to that is asked about the question in other ways, and offered it again later.
SMALLER = (
    "Cuéntamela con tus palabras: ¿qué hay que averiguar?",
    "Empecemos por algo más chico: ¿qué sabes ya de la pregunta?",
    "¿Cómo la dibujarías para explicársela a alguien?",
)
LEAVE_IT_NOW = "¿Y si pasamos a {} y dejamos esta por ahora?"
LEFT = "Dejemos esta por ahora."
# The question again, to who asks to hear it: never in the same words twice running.
AGAIN = ("La pregunta dice: {}", "Te la leo otra vez: {}")
# With it, all that its chart or its table gives, and what there is to choose from.
DATA = "Estos son los datos: {}."
OPTIONS = "Las opciones son: {}."


# --- how they answer the mistake ---------------------------------------------------

# They correct it, only say it is wrong, take it as right or do not know. ""
# when it is not plain, which leaves the turn to the model.
Answer = Literal["", "corrects", "denies", "agrees", "unknown"]

_UNSURE = re.compile(
    r"\bno (?:lo )?se(?: (?:que|como|si|cual|cuanto|cuantos|bien|profe|aule|todavia|aun)\b.*)?$"
    r"|\bno (?:estoy segur[oa]|me acuerdo|recuerdo|tengo idea|(?:lo |le )?(?:entiendo|entendi))\b"
    r"|\b(?:ni idea|tal vez|quizas?)\b"
)
# The same with more after it, which only its mark or a number tells from «no se
# suma»: «no sé, ¿3 soles es cada uno?».
_UNSURE_OF = re.compile(r"\bno (?:lo )?se (?:[^\w\s]|(?=\d|(?:creo|pues|eh|ah)\b))")
# A no that is about something else: the sound, or what they want.
_OTHER_NO = re.compile(
    r"\bno (?:(?:te|me|lo|la|le|se) )*"
    r"(?:escuch\w*|oig\w*|oy\w*|oi|entiend\w*|entend\w*|veo?|quiero|puedo|gracias|importa)\b"
)
_WRONG = re.compile(
    r"\b(?:no|nop|tampoco|incorrecto|falso|mentira|error|mal|te equivoca\w*|te has equivocado"
    r"|al reves)\b"
)
_AGREES = re.compile(
    r"(?:(?:mmm?|eh|ah|aule|pues|bueno|creo que|yo creo que|a mi me parece que) )*"
    r"(?:si|sip|aja|claro|correcto|exacto|ok|okay|ya|cierto|verdad|bien|muy bien|perfecto|asi es"
    r"|eso es|de acuerdo|tienes razon|esta (?:muy )?bien|es (?:verdad|cierto|correcto|asi))\b"
)
# The mistake taken as right after its reason: «2 más 3 da 5, entonces sí sale».
# Not «dime si está bien».
_HOLDS = re.compile(
    r"(?:^|[^\w\s] |\d |\b(?:y|pues|entonces|porque|que) )si (?:esta (?:muy )?bien|sale|da|cuadra"
    r"|tienes razon|es (?:verdad|cierto|correcto|asi))(?= [^\w\s]|$)"
)
_THEN_YES = re.compile(r"\b(?:porque|entonces) si(?= [^\w\s]|$)")
_BECAUSE = re.compile(r"\b(?:porque|ya que|es que|pues)(?: \w+){2,}")
# What a reason about the exercise is made of, when it opens with no «porque».
_REASONS = re.compile(
    r"\b(?:sum|rest|quit|multiplic|divid|repart|junt|cont|cuent|grup|mitad|doble|triple|vece"
    r"|mayor|menor|igual|part|falt|sobr)\w*"
)
# What a bare no, or a yes, may have beside it.
_SMALL = frozenset(
    "no nop si es son esta estan muy mal eso esto asi creo que me parece a mi yo te equivocas "
    "equivocaste has equivocado incorrecto correcto falso mentira error cierto verdad bien el la "
    "lo un una tampoco nada pero aule profe pues bueno ah eh mmm mm oh seria sale salen da dan "
    "tu tuyo y al reves".split()
)


_MARK = re.compile(r"\W")
_NO = frozenset("no ni tampoco nunca".split())
_IS = frozenset("es son era eran sea sean seria serian hay tiene tienen esta estan".split())
_JOIN = frozenset("sino porque pero y".split())
# What opens the claim, after what the mistake gives as data.
_CLAIMS = frozenset("digo creo pienso opino diria".split())
_ARTICLES = frozenset("el la los las un una".split())


def _key(token: str) -> str:
    """A word less its gender and number, so that «rojos» is "rojo"."""
    return answers.stem(token) if len(token) > 3 and token.isalpha() else token


def _keys(tokens: Sequence[str]) -> frozenset[str]:
    return frozenset(_key(t) for t in tokens if not _MARK.fullmatch(t) and t not in _ARTICLES)


_SMALL_KEYS = _keys(tuple(_SMALL))
_LINKS = _keys(("porque", "entonces"))
_GOES_ON = _LINKS | _keys(("o", "sea", "osea", "que", "esa", "ese"))
_ASKING = frozenset("que cual cuales cuanto cuantos cuantas como donde cuando quien por".split())
# And what a comparison may have besides.
_COMPARES = _SMALL_KEYS | _keys(("hay", "tiene", "tienen", "que", "de"))


def _numbers_of(keys: frozenset[str]) -> frozenset[str]:
    return frozenset(key for key in keys if key[0].isdecimal())


def _parts(tokens: Sequence[str]) -> list[list[str]]:
    """The turn in parts that say one thing each, so that what a no denies is
    told from what is affirmed: «no es azul | es rojo», «rojo | no azul»."""
    parts: list[list[str]] = [[]]
    for at, token in enumerate(tokens):
        before = parts[-1][-1] if parts[-1] else ""
        after = tokens[at + 1] if at + 1 < len(tokens) else "."
        if _MARK.fullmatch(token) or token in _JOIN:
            parts.append([])
            continue
        if (token in _IS and before not in _NO | {"lo", "que"}) or (
            token == "no" and after not in _IS and not _MARK.fullmatch(after)
        ):
            parts.append([])
        parts[-1].append(token)
    return [part for part in parts if part]


# What stands between a no and its verb, or nowhere: «no le alcanza», «sí se puede».
_CLITICS = frozenset("le les lo la los las se me te nos ya si a el un una".split())
# «No es cierto que no alcanza» denies a no.
_OF_A_CLAIM = re.compile(r"\b(?:cierto|verdad|creo|mentira|falso|dices|dijiste) que\b")


def _affirmed(tokens: Sequence[str], name: Sequence[str]) -> list[bool]:
    """Whether each time that ``tokens`` say a name they affirm it, or deny it."""
    said = [_key(token) for token in tokens if token not in _CLITICS]
    own = [_key(token) for token in name if token not in _CLITICS | _NO]
    return [
        not (at and said[at - 1] in _NO)
        for at in range(len(said) - len(own) + 1)
        if own and said[at : at + len(own)] == own
    ]


Affirms = Literal["", "right", "wrong", "neither", "unclear"]


@dataclass(frozen=True)
class Mistake:
    """A mistake as the student's words are read against it: all it says, what
    it claims, the ``value`` that is wrong in the claim, and the ways to say
    the right one, which it may have too: «hay 5 rojos y 2 azules: yo digo que
    el azul es el más común»."""

    words: frozenset[str]
    claim: frozenset[str]
    value: frozenset[str]
    rights: tuple[frozenset[str], ...]
    # The words of the right ones, whether each affirms, when all the mistake
    # does is to say the contrary: «no le alcanza» of «sí alcanza».
    contrary: tuple[tuple[tuple[str, ...], bool], ...] = ()
    # Those with a word that parts a turn in two: «una docena y 3».
    joined: tuple[tuple[str, ...], ...] = ()

    @classmethod
    def of(
        cls, says: Sequence[str], truth: Sequence[str], rights: Sequence[Sequence[str]]
    ) -> "Mistake":
        """From the tokens of its texts."""
        right = tuple(keys for keys in map(_keys, rights) if keys)
        # After «yo digo que», else its last sentence.
        opens = [at for at, token in enumerate(says) if token in _CLAIMS]
        ends = [at for at, token in enumerate(says) if token in {".", "!", ":", ";"}]
        for begins in (*(at + 1 for at in reversed(ends + opens)), 0):
            claim, data = _keys(says[begins:]), _keys(says[:begins])
            if own := claim - _SMALL_KEYS - frozenset().union(*right):
                break
        if any(map(_numbers_of, right)) and _numbers_of(own):
            value = _numbers_of(own)
        else:
            shared = own & data
            value = shared - _keys(truth) or shared or own - _keys(truth) or own
        ways = [(tuple(name), _NO.isdisjoint(name)) for name in rights]
        contrary = tuple(way for way in ways if {*_affirmed(says, way[0])} == {not way[1]})
        joined = tuple(tuple(name) for name in rights if not _JOIN.isdisjoint(name))
        return cls(_keys(says), claim, value, right, contrary, joined)

    def by_its_no(self, tokens: Sequence[str]) -> Answer:
        """How a turn answers one that only says the contrary of what is right,
        by the last time it says it: «sí, porque no alcanza» agrees."""
        said = [
            affirms == right
            for name, right in self.contrary
            for affirms in _affirmed(tokens, name)[-1:]
        ]
        if not said or _OF_A_CLAIM.search(" ".join(tokens)):
            return ""
        return "corrects" if all(said) else "agrees" if not any(said) else ""

    def says_again(self, tokens: Sequence[str]) -> bool:
        """Whether a turn only says the mistake back, with the no it has: «no
        sobra ninguna»."""
        keys = _keys(tokens)
        again = not self.value.isdisjoint(keys) and keys <= self.claim | _SMALL_KEYS
        return again and not _NO.isdisjoint(self.claim) and not _NO.isdisjoint(keys)

    def is_so(self, tokens: Sequence[str]) -> bool:
        """Whether a turn says of the mistake that it is so, in its words and
        with no other: «el promedio es eso», «entonces es el del medio»."""
        told = _keys(tokens) - _SMALL_KEYS - _GOES_ON
        opens = next((token for token in tokens if not _MARK.fullmatch(token)), "")
        says_it = not _IS.isdisjoint(tokens) and _NO.isdisjoint(tokens) and opens not in _ASKING
        return says_it and told <= self.words and not told.isdisjoint(self.claim)

    def affirms(self, tokens: Sequence[str]) -> Affirms:
        """Which value a turn that has the right one says it is: the first, when
        it compares the two in the claim's own words. "neither" when it only
        denies them, "unclear" when it does not make it plain, and "" for a turn
        without the right one."""
        said, no = [], False
        for part in _parts(tokens):
            keys = _keys(part)
            where = {
                "right": [at for at, t in enumerate(part) for r in self.rights
                          if r <= keys and _key(t) in r],
                "wrong": [at for at, t in enumerate(part) if _key(t) in self.value],
            }  # fmt: skip
            if not _NO.isdisjoint(part):
                no = no or bool(where["right"])
                continue
            said += sorted((name for name in where if where[name]), key=lambda name: where[name][0])
        if "right" not in said:
            return ("wrong" if said else "neither") if no else ""
        if any(right <= self.words for right in self.rights):
            # The mistake gives it too, so saying it back corrects nothing.
            every, rights = _keys(tokens), frozenset().union(*self.rights)
            frame = self.claim - _COMPARES - self.value - rights
            compares = every <= self.claim | _COMPARES | self.value | rights
            agrees = tokens[0] in ("si", "claro", "correcto", "aja")
            if "wrong" in said and not (compares and (not frame or frame & every)):
                return "unclear"
            if said[0] == "wrong":
                return "wrong"
            if agrees and not compares:
                return "unclear"
        return "right"


def by_its_order(tokens: Sequence[str], says: Sequence[str], right: Sequence[str]) -> Answer | None:
    """How a turn answers a mistake that has the numbers of the right one in
    another order: «5 a 3» of «3 a 5». None when it has not, or when the turn
    affirms neither."""
    own = _in_a_row(right)

    def orders(told: Sequence[str]) -> set[tuple[str, ...]]:
        row, many = _in_a_row(told), len(own)
        rows = (row[at : at + many] for at in range(len(row) - many + 1))
        return {one for one in rows if sorted(one) == sorted(own)}

    if len(own) < 2 or not orders(says) - {own}:
        return None
    kept = [token for part in _parts(tokens) if _NO.isdisjoint(part) for token in part]
    given = orders(kept)
    if own in given:
        return "corrects" if len(given) == 1 else ""
    return None if not given else "agrees" if _NO.isdisjoint(tokens) else "denies"


def _in_a_row(tokens: Sequence[str]) -> tuple[str, ...]:
    return tuple(token for token in tokens if token[0].isdecimal())


def answer_to(said: str, tokens: Sequence[str], mistake: Mistake) -> Answer:
    """How a turn answers the mistake. ``said`` is its words without accents or
    marks, and ``tokens`` the same with its marks, and its numbers in digits.
    A value that is neither the right one nor the mistake's only says that it
    is not that."""
    if read := mistake.by_its_no(tokens):
        return read
    if mistake.says_again(tokens):
        return "agrees"
    words = tuple(token for token in tokens if token not in _ARTICLES)
    if any(words[-len(name) :] == name for name in mistake.joined) and _NO.isdisjoint(words):
        return "corrects"
    affirms = mistake.affirms(tokens)
    if affirms == "right":
        return "corrects"
    marked = " ".join(tokens)
    holds = affirms != "unclear" and "pero" not in tokens and _HOLDS.search(marked)
    if affirms == "wrong" or holds:
        return "agrees"
    if affirms == "neither":
        # «No son 15» of a 15 that nobody had said is «no, son 15», and «no puede
        # llover» is the mistake in other words.
        if any(right <= mistake.words for right in mistake.rights):
            return "denies"
        return "corrects" if any(map(_numbers_of, mistake.rights)) else "agrees"
    if _UNSURE.search(said):
        return "unknown"
    if unsure := _UNSURE_OF.search(marked):
        rest = marked[unsure.end() :]
        if not (_WRONG.search(rest) or _BECAUSE.search(rest)):
            return "unknown"
    if _OTHER_NO.search(said):
        return ""
    keys = _keys(tokens)
    numbers = _numbers_of(keys)
    others = keys - numbers - _SMALL_KEYS - _LINKS - mistake.words
    if affirms == "unclear" and not _WRONG.search(said):
        return ""
    if _WRONG.search(said):
        if _BECAUSE.search(said) or (others and (_REASONS.search(said) or len(numbers) > 1)):
            return "corrects"
        return "" if others else "denies"
    if _AGREES.match(said) or _THEN_YES.search(marked):
        return "" if "pero" in tokens else "agrees"
    if numbers <= mistake.words and mistake.is_so(tokens):
        return "agrees"
    if others or not (numbers or keys & mistake.value):
        return ""
    # Only the mistake said again, or another value in its place.
    return "agrees" if numbers <= mistake.words else "denies"
