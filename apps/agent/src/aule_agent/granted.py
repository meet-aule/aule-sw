"""A bar the student read wrong, told back to them as right.

Over a chart where the 9 is Wednesday's, the tutor read it well, the student
answered «no, el 9 es del martes», and the tutor gave in: «Tienes razón, me
equivoqué: el martes son 9». A child who hears that learns to doubt the bar
they see. So while the turn answered is a misreading (``misread``), a sentence
that grants it (``grants``) is not said: «tienes razón», «me equivoqué», «es
verdad», "my mistake", or a bare «¡Exacto!».

In doubt nothing is held: a turn with a right reading too, one that says they
do not see all of the chart, and one that may have been heard wrong («sesenta»
for «setenta», «junio» for «julio»); a «tienes razón» about something else, or
that a «pero» takes back; and a reply that says what the bar does have.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher
from fractions import Fraction

from . import answers, bars, claims
from .closing import SENTENCE, plain


@dataclass(frozen=True)
class Misread:
    """The bars a turn of the student gave a number they do not have; whether
    the turn said nothing else that a «tienes razón» may be about, as the steps
    of their work; and whether it is all that the turn corrects, so that «me
    equivoqué» is of nothing else."""

    readings: tuple[bars.Reading, ...]
    alone: bool
    corrects: bool

    @property
    def whose(self) -> tuple[bars.Bar, ...]:
        """The bars they gave those numbers to."""
        return tuple(bar for one in self.readings for bar in one.bars)


# Read without accents: they do not see the chart, or not all of it.
_UNSEEN = re.compile(
    r"\bno (?:(?:la|las|lo|los|se|me|te|puedo|logro|alcanzo a) )*(?:veo|ve|ven|ver|sale|salen"
    r"|aparece|aparecen|carga|distingo)\b|\b(?:solo|solamente) (?:se |me )?(?:veo|ve|ven|sale|salen"
    r"|aparece|aparecen)\b|\b(?:cortad|borros|tapad|incomplet)[oa]s?\b"
    r"|\b(?:can['’]?t|can ?not|don['’]?t|do not) (?:really )?see\b|\bonly (?:see|shows)\b"
    r"|\b(?:cut off|blurry|covered|hidden)\b"
)
# What goes with a reading in the student's turn, and says nothing more.
_WITH_IT = frozenset(
    "no si yes yeah nope pero but porque because mira mire look profe profesor profesora teacher "
    "miss aule creo digo dije pienso me parece seguro segura think sure yo veo vi lei estoy i see "
    "saw read ahi alli aqui there here mal bien wrong equivocaste equivocas equivocado equivocada "
    "te you not it lo la le oye eh mmm este pues bueno well um uh pantalla screen "
    "pizarra board grafico chart graph verdad right".split()
)
# What corrects the tutor.
_CORRECTS = re.compile(
    r"\b(?:no|not|equivoc\w*|confund\w*|mal|wrong|mistake)\b|n['’]t\b", re.IGNORECASE
)


def misread(
    words: str,
    read: Sequence[bars.Reading],
    drawn: Mapping[str, object] | None,
    language: str | None,
    told: str = "",
    *,
    asked: bool = False,
) -> Misread | None:
    """What the student's ``words`` misread of the chart up, by their readings
    of it (``bars.heard``). None on any doubt that it is a misreading, and when
    what the tutor had just ``told`` misread the chart in another way: it was
    wrong too, and may say so. With ``asked``, the tutor had asked for that
    number and nothing else (``bars.asks_again``): a bare «¡Exacto!» is of it,
    whatever else they say with no other number."""
    if not read or any(one.right for one in read) or _UNSEEN.search(plain(words)):
        return None
    if any(_heard_wrong(one, drawn, language) for one in read):
        return None
    theirs = {(one.said, one.bars) for one in read}
    for sentence in SENTENCE.findall(told):
        for one in bars.readings(sentence, drawn, language):
            if not one.right and (one.said, one.bars) not in theirs:
                return None
    # «No, el 9 es del martes, y ya es tarde»: two things to be right about.
    said = re.sub(r"^\W*(?:no\b\W*)+", "", words, flags=re.IGNORECASE)
    parts = re.split(r"[.,;:!?¿¡]+|\s(?:y|and)\s", said)
    others = [one for one in parts if bars.about(one, drawn, language, beside=_WITH_IT) is None]
    numbers = _values(answers.in_digits(words, language or "es")[0])
    alone = not others or (asked and numbers <= {answers.value(one.said) for one in read})
    return Misread(tuple(read), alone, not any(map(_CORRECTS.search, others)))


def _heard_wrong(
    one: bars.Reading, drawn: Mapping[str, object] | None, language: str | None
) -> bool:
    """Whether the number sounds like the bar's own, or the name like that of a
    bar that has the number."""
    said = answers.value(one.said)
    if said is None or any(_sound_alike(said, bar.value, language) for bar in one.bars):
        return True
    names = {name for bar in one.bars for name in (bar.label, bar.series) if name}
    others = {
        name
        for bar in bars.of(drawn)
        if bar.value == said
        for name in (bar.label, bar.series)
        if name and name not in names
    }
    return any(_named_alike(name, other) for name in names for other in others)


def _named_alike(name: str, other: str) -> bool:
    """«Junio» and «julio», "Tuesday" and "Thursday": by the words that they do
    not share, so that «Salón A» is not «Salón B»."""
    one, two = plain(name).split(), plain(other).split()
    own = " ".join(word for word in one if word not in two)
    its_own = " ".join(word for word in two if word not in one)
    return SequenceMatcher(None, own, its_own).ratio() >= 0.8


def _sound_alike(one: Fraction, other: Fraction, language: str | None) -> bool:
    """«Dos» and «doce», «sesenta» and «setenta»; "thirteen" and "thirty"."""
    low, high = sorted((one, other))
    if low == high or low.denominator != 1 or high.denominator != 1:
        return False
    if language == "en":
        return 13 <= low <= 19 and high == (low - 10) * 10
    return (low, high) in ((2, 12), (3, 13)) or (60 <= low < 70 and high == low + 10)


# What says that they are right, or that the tutor was wrong.
_RIGHT = (
    r"tien(?:es|e)\s+(?:toda\s+|mucha\s+)?(?:la\s+)?raz[oó]n|est[aá]s\s+en\s+lo\s+(?:cierto|correcto)"
    r"|(?:eso\s+)?es\s+(?:verdad|cierto|correcto)|as[ií]\s+es|bien\s+visto|buen\s+ojo"
    r"|you(?:['’]re|\s+are|\s+were)\s+(?:absolutely\s+|totally\s+|quite\s+|so\s+)?(?:right|correct)"
    r"|that(?:['’]s|\s+is)\s+(?:right|true|correct)|good\s+catch|well\s+spotted"
)
_MINE = (
    r"me\s+(?:he\s+)?(?:equivoqu[eé]|equivocado|confund[ií](?:do)?)|(?:fue\s+|es\s+)?(?:un\s+)?"
    r"(?:mi\s+error|error\s+m[ií]o)|(?:l[oa]\s+)?(?:le[ií]|dije|mir[eé])\s+mal"
    r"|i\s+was\s+wrong|i(?:['’]ve)?\s+(?:made|make)\s+a\s+mistake|my\s+(?:mistake|bad)"
    r"|i\s+(?:misread|got\s+(?:it|that)\s+wrong|mixed\s+(?:it|them|that)\s+up)"
)
_GRANTS = re.compile(rf"\b(?:{_RIGHT}|{_MINE})\b", re.IGNORECASE)
_ITS_OWN = re.compile(_MINE, re.IGNORECASE)
# Before it, what makes it no grant; «sí tienes razón» is one.
_NOT_SO = re.compile(
    r"\b(?:no|not|nunca|never|casi|almost|si|if|cuando|when|aunque|quiz[aá]s?|maybe|perhaps|partly"
    r"|en\s+parte|crees\s+que|you\s+think)\b[^,;:]*$|n['’]t\b[^,;:]*$",
    re.IGNORECASE,
)
_BUT = re.compile(
    r"\b(?:pero|aunque|sin\s+embargo|but|though|although|however|except|salvo)\b", re.IGNORECASE
)
# What may go with it, beside the chart: «gracias por avisarme, lo leí mal».
_BESIDE = frozenset(
    "si no yes yeah no ay oh uy ups oops ah claro muy bien ok okay bueno perdon perdona disculpa "
    "disculpame lo siento sorry pues entonces asi ahora so now then well gracias por thanks thank "
    "you for corregirme avisarme decirme decirmelo ayudarme fijarte notarlo correcting telling "
    "noticing helping leer leyendo lectura lei leia mire mal error yo me te mi i my it that this "
    "one eso esa ese esto reading read misread wrong day dia dias numero number valor value sino "
    "instead not verdad cierto true right realmente really actually".split()
)
_ENDS_TOLD = re.compile(
    r"¿|(?:^|[,;:])\s*(?:(?:and|so|now)\s+)*(?:what|how|which|where|who|why|can|could|do|does|did"
    r"|is|are|shall|would|will)\b",
    re.IGNORECASE,
)


def grants(
    sentence: str,
    reply: str,
    theirs: Misread,
    drawn: Mapping[str, object] | None,
    language: str | None,
) -> bool:
    """Whether a sentence of the ``reply`` tells the student that what they
    misread is so. Not one that asks, denies or takes it back, that is about
    something else, nor any of a reply that says what the bar has."""
    told = sentence
    if "?" in sentence:
        asks = _ENDS_TOLD.search(sentence)
        told = sentence[: asks.start()] if asks else ""
    found = [one for one in _GRANTS.finditer(told) if not _NOT_SO.search(told[: one.start()])]
    if not found and not claims.only_says_yes(told, reply):
        return False
    after = reply.partition(sentence)[2]
    if _BUT.search(told[found[0].end() :] if found else "") or _BUT.match(after.lstrip(" ¡¿")):
        return False
    if _says_what_it_has(reply, theirs, drawn, language):
        return False
    rest = _GRANTS.sub(" ", told) if found else ""
    named = bars.about(rest, drawn, language, beside=_BESIDE)
    if named is None:
        return False
    numbers = _values(answers.in_digits(rest, language or "es")[0])
    if not named and not numbers:
        # «Tienes razón» may be of the rest of what they said, and «me equivoqué»
        # only of what they correct.
        mine = any(_ITS_OWN.fullmatch(one[0]) for one in found)
        return theirs.alone or (mine and theirs.corrects)
    about = set(theirs.whose)
    given = {answers.value(one.said) for one in theirs.readings}
    return bool((not named or about & set(named)) and (not numbers or numbers & given))


def _says_what_it_has(
    reply: str, theirs: Misread, drawn: Mapping[str, object] | None, language: str | None
) -> bool:
    """Whether the reply reads right a bar they misread, says whose the number
    they gave is, or that it is not of that bar."""
    about = set(theirs.whose)
    given = {one.said for one in theirs.readings}
    for sentence in SENTENCE.findall(reply):
        read = bars.readings(sentence, drawn, language)
        if any(one.right and (one.said in given or about & set(one.bars)) for one in read):
            return True
        for part in _PARTS.split(answers.in_digits(sentence, language or "es")[0]):
            denied = _DENIED.search(part) is not None
            # «¡Tienes razón! Son 7.», and not «son 9, no 7» nor «4 + 7 + 9».
            worth = _values(part)
            if not read and not denied and len(worth) == 1 and worth & {one.value for one in about}:
                if bars.about(part, drawn, language, beside=_BESIDE) is not None:
                    return True
            named = bars.about(part, drawn, language, beside=_BESIDE) if denied else None
            if named and about.issuperset(named):
                return True
    return False


_PARTS = re.compile(r"[;:!?¿¡]|[.,](?!\d)|\b(?:sino|but)\b", re.IGNORECASE)
_DENIED = re.compile(r"\b(?:no|not|tampoco)\b|n['’]t\b", re.IGNORECASE)


def _values(text: str) -> set[Fraction]:
    """The numbers written in a text, in digits."""
    found = (answers.value(one) for one in re.findall(r"\d+(?:[.,]\d+)?", text))
    return {one for one in found if one is not None}


def note(theirs: Misread) -> str:
    """What the model reads when it grants a misreading: what the chart has
    there, and to look at it together. Never to tell them a plain no."""
    read = "; ".join(
        f"they read {one.said}, and it is {bars.told(one.bars)}" for one in theirs.readings
    )
    return (
        f"Your reply grants the student what the chart on the screen does not have: {read}. Do not "
        "say that they are right, nor that you were wrong. Do not answer with a plain no either: "
        "kindly, look at that bar together, and have them tell you what it reaches."
        + ("" if theirs.alone else " The rest of what they said may be right: say so only of that.")
    )
