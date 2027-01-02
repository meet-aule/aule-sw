"""A learner's own arithmetic, verified exactly and without a model.

A child who brings a computation ("40 x 36 es 1440 y 7 x 36 es 152, entonces
47 x 36 = 1592") or answers one the tutor asked aloud ("1440 más 252") has no
exercise registered with the platform's checker: nothing there can judge it,
and a model that judges it alone gets sums wrong. So what they state is worked
out here, with exact rational arithmetic (``answers.value``):

- each result they give for an operation they wrote, right or wrong;
- a number on its own that is the exact result of an operation at hand: one
  they wrote in the last turns, or one the tutor asked and left open.

A number said in words counts as one in digits, since the recognizer writes
either ("cuarenta y seis", "siete octavos": ``answers.in_digits``), and so does
a sum or a difference the tutor asks with no sign ("Una mide 9 y la otra 11.
¿Cuánto suman?": ``_totals``). Facts are always told in digits and signs.

Everything else is left unjudged, never called wrong: a number that matches
no operation, a quotient given without its remainder, a rounded decimal, a
mixed number, an amount written with a separator for thousands, an operation
on an amount said in two parts ("4 con 20 por 5"), a number that goes on into
something else ("47 x 36 son 2 multiplicaciones"), but for one so near the
result that it can only be a slip ("40 menos 28 son 14 patas"), and one in
words that may be another or no result at all ("cuarenta... y seis", "dos
cuartos" for two rooms, "tengo ocho años").
A right sum of other numbers than the ones asked is told as just that
(``held``): asked for 8 and 6 in all, "10 más 6 son 16" is a true sum and a
wrong answer, and a model told only that the sum is right says so of both.
A fact holds only the numbers the child said, never a result they did not
give. A wrong one they change for the right one before the turn is over ("son
54, no, 56") is no mistake, and a right one they change is not told as right.

Pure: no IO, and nothing here logs.
"""

import re
from collections import Counter
from collections.abc import Mapping, Sequence, Set
from dataclasses import dataclass, replace
from fractions import Fraction
from itertools import combinations, islice, pairwise, takewhile

from . import answers, denials, equal_groups, powers, praise, sequences
from .answers import stem
from .closing import SENTENCE, plain
from .verb_first import with_its_sign

# How many facts one turn tells the model, and how many operations at hand a
# lone number is shown to be the result of.
MAX_FACTS = 6
MAX_MATCHES = 2
# The most groups that a student counts one by one.
MAX_SAID_COUNT = 100
# What the platform takes with a child's turn (``sessions.rs``): beyond these
# it refuses the whole report, so a fact that does not fit is left out here.
MAX_REPORTED = 8
MAX_REPORTED_EXPRESSION_CHARS = 120
MAX_REPORTED_SAID_CHARS = 40


@dataclass(frozen=True)
class Fact:
    """One operation and the result the learner gave for it: "47 × 36",
    "1692". ``said`` is theirs, as written, whether it is right or not."""

    expression: str
    said: str
    right: bool


@dataclass(frozen=True)
class Checked:
    """What a turn stated that was verified. ``whole`` says the facts are all
    the turn says in numbers: no result left unjudged, no number on its own
    that matched nothing, none said in words.

    A sum can be right and be no answer: asked what 25 % of 80 is, "25, porque
    20 más 5 son 25" is worked out well and wrong. Code knows what a result
    answers only when an operation was waiting for it before the turn:
    ``awaited`` are the facts that give one its result, and ``direct`` says
    the turn answers what was asked last, and offers no other number as the
    answer. With nothing else in numbers said before, what they wrote is all
    there is to answer.

    ``offered`` is the one number of a turn that answers a question which named
    none ("¿Cuántas fichas usó la torre?", read off a drawing): nothing
    at hand verifies it, and the reply that refuses it may (``_proved``).

    ``aside`` says, for the model, why its sums do not answer the question,
    when code is sure of it (``held``); "" when it is not.

    ``unsure`` are results that do not come out as they were heard, and may
    have been heard wrong: nobody calls them wrong, nor right (``slips``).

    ``last`` is the result the turn gives as its answer when it is none of
    those (``_unverified_answer``): the 4,30 of «3 más 1 son 4, entonces 4,30»."""

    facts: tuple[Fact, ...] = ()
    whole: bool = False
    direct: bool = False
    awaited: tuple[Fact, ...] = ()
    offered: str = ""
    aside: str = ""
    unsure: tuple[Fact, ...] = ()
    last: str = ""

    @property
    def right(self) -> bool:
        """Whether every number of the turn was verified, and all were right:
        nothing in it is left for anyone to call wrong."""
        return bool(self.facts) and self.whole and all(fact.right for fact in self.facts)


@dataclass(frozen=True)
class Asked:
    """The numbers a question of the tutor's is worked out from, and ``told``,
    the same for the model. ``worth`` is what it comes to, None when that is
    not plain, and ``also`` what they may take for it too: a total of some.
    ``others`` are numbers right beside them, of the other bars of the chart."""

    parts: tuple[Fraction, ...]
    told: str
    worth: Fraction | None = None
    also: frozenset[Fraction] = frozenset()
    others: frozenset[Fraction] = frozenset()


_NUMBER = r"(?:\d+\s*/\s*\d+|\d+(?:[.,]\d+)?)"
# The signs of an operation and the words that say them aloud, as the checker
# writes each (``answers``), with how it is shown and said.
_SIGNS = {
    "+": "+",
    **dict.fromkeys("-−–", "-"),
    **dict.fromkeys("*×·x", "*"),
    **dict.fromkeys(":÷", ":"),
    **dict.fromkeys(("mas", "plus"), "+"),
    **dict.fromkeys(("menos", "minus"), "-"),
    **dict.fromkeys(("por", "times"), "*"),
    **dict.fromkeys(("entre", "dividido entre", "dividido por", "divided by"), ":"),
    **dict.fromkeys(("dividido", "divided"), ":"),
}
_SHOWN = {"+": "+", "-": "−", "*": "×", ":": "÷"}
_SPOKEN = {
    "es": {"+": "más", "-": "menos", "*": "por", ":": "entre"},
    "en": {"+": "plus", "-": "minus", "*": "times", ":": "divided by"},
}
# "36 dividido 4" leaves the "entre" out, but in "36 dividido 4 veces" nothing is left out.
_WORD_SIGN = (
    r"m[aá]s|menos|por|entre|plus|minus|times|dividido\s+(?:entre|por)|divided\s+by|"
    r"(?:dividido|divided)(?!\s+[\d.,/]+\s+(?:veces|times)\b)"
)
# A colon divides with a space on each side or on none; "Reto 5: 40 x 36" divides nothing.
_OPERATOR = rf"(?:[+\-−–*×·÷x]|(?<!\s):(?!\s)|(?<=\s):(?=\s)|\b(?:{_WORD_SIGN})\b)"
# Each space has one way only to be taken, in this and in every pattern of the package: with
# two, «3 más 3 más 3…» took four times longer for each number, and the tutor stopped
# (``test_patterns_end``).
# A power, as ``powers`` has written each, is an operation alone and a number in another.
_POWER = r"\^\d+"
_TERM = rf"{_NUMBER}(?:{_POWER})?"
_OPERATION = (
    rf"(?:\(?\s*{_TERM}(?:(?:\s*\)(?:{_POWER})?)?\s*{_OPERATOR}\s*(?:\(\s*)?{_TERM})+"
    rf"(?:\s*\)(?:{_POWER})?|\s*)|{_NUMBER}{_POWER}|\(\s*{_NUMBER}\s*\){_POWER})"
)
# An operation or a number, neither stuck to a letter or to more digits:
# "2x + 3", "4to" and "P4" are not read.
_ITEM = re.compile(
    rf"(?<![\w.,/^])(?:(?P<operation>{_OPERATION})|(?P<number>{_NUMBER}))(?![\w/^]|[.,]\d)",
    re.IGNORECASE,
)
_PIECE = re.compile(rf"{_TERM}|{_WORD_SIGN}|\S", re.IGNORECASE)
# A sign right before an operation (``_cut``). Not ":", which also opens what is
# said next, nor one that starts a sentence.
_SIGN_BEFORE = re.compile(
    rf"(?<=[^\s,.;:!?…])[\s,]*(?:[+*×·÷]|\b(?:{_WORD_SIGN}))\s*$", re.IGNORECASE
)
_NUMBERS = re.compile(_NUMBER)
_NUMBER_ALONE = re.compile(r"-?(?:\d+/\d+|\d+(?:[.,]\d+)?)")
# What stands between an operation and the result given for it, and nothing
# else: "=", "es", "son", "me da", "me sale". A sentence between them ("Estoy
# haciendo 25 + 3 × 2. Me salió 56") is not this: that turn waits for its
# exercise to be posed (``Tutor._checked_after_a_pose``).
_GIVING = (
    r"(?:=|\b(?:(?:me|nos|te|le)\s+)?(?:es\s+igual\s+a|igual\s+a|es|son|da|dan|dio|sale|"
    r"sali[oó]|is|equals|makes|gives))"
)
# The same result told as what they got: «sumé 7+9+12+14 y me salió 34», "and got 34".
_GOT = (
    r"\s*(?:,\s*)?(?:(?:y|and)\s+)?(?:al\s+final\s+|en\s+total\s+)?"
    r"(?:(?:me|nos)\s+(?:sali[oó]|sale|dio|da|qued[oó])|obtuve|obtuvimos|saqu[eé]|"
    r"(?:i\s+|we\s+)?got|it\s+gave\s+me)\s++"
)
_GIVES = re.compile(rf"\s*{_GIVING}\s*|(?P<got>{_GOT})", re.IGNORECASE)
# What comes before an exercise they bring: «estoy haciendo 3/4 + 1/8 y me da 5»
# waits for it to be posed too.
_BRINGS = re.compile(
    r"\b(?:haciendo|resolviendo|hago|ejercicio|tarea|doing|solving|working\s+on|exercise|"
    r"homework)\b[^.!?;]*$",
    re.IGNORECASE,
)
# Numbers they say they added, with no sign between them: «sumé 7, 9, 12 y 14 y
# me salió 34». Not «le sumé 12 y 14», which goes on from another number.
_ADDED = re.compile(
    r"(?<!\ble\s)(?<!\bles\s)\b(?:sum[eé]|sumamos|sumando|junt[eé]|la\s+suma\s+de|added|adding|"
    r"the\s+sum\s+of)\s+(?P<list>\d+(?:[.,]\d+)?"
    r"(?:(?:\s*,\s+(?:(?:y|and)\s+)?|\s+(?:y|and)\s+|\s*\+\s*|\s+(?:m[aá]s|plus)\s+)"
    rf"\d+(?:[.,]\d+)?)+)(?=\s*{_GIVING}\s*\d|{_GOT}\d)",
    re.IGNORECASE,
)
# A sum said with «y»: «70 y 60 son 30». Not the last two of a list or of a longer
# operation, but after the result of another («son 4, 70 y 60»), nor «el promedio de 5 y 15».
_TOGETHER = re.compile(
    rf"(?<![\w.,/])(?P<one>\d+)(?P<joint>\s+(?:y|and)\s+)(?P<other>\d+)"
    rf"\s*{_GIVING}\s*(?P<said>\d+)(?![\w/]|[.,]\d)",
    re.IGNORECASE,
)
_OF_MORE = re.compile(
    rf"(?:(?P<gives>{_GIVING})\s*)?\b\d+(?:[.,]\d+)?(?:\s*[,+]|\s+(?:y|and))\s*$"
    rf"|(?:\b(?:de|of|between|{_WORD_SIGN})|[*×·÷])\s*$",
    re.IGNORECASE,
)
_CENTS = r"(?:c[eé]ntimos?|centavos?|cents?)"
_OF_CENTS = re.compile(rf"\s+{_CENTS}\b", re.IGNORECASE)
# That what a sum lacks was not forgotten: «llevo 1», «y un sol», «4 y 1 son 5».
_CARRIED = re.compile(
    r"\b(?:llev\w+|sub[oií]\w*|va|van|falta\w*|carr(?:y|ied|ying)|"
    r"(?:y|m[aá]s|and|plus|con)\s+(?:1|un[oa]?|one|a)|(?:1|un|one|a)\s+(?:sol|d[oó]lar|dollar))\b",
    re.IGNORECASE,
)
# What they say right after a result that it leaves for the next column: «5 y llevo 1»,
# «son 5, pongo 5 y me llevo una», «5 y 1 que llevo», "5, carry the 1"; or what they borrow.
_CARRIES = (
    r"(?:llev(?:o|a|amos|ando)|sub(?:o|imos)|van?|carry(?:ing)?|carried|pid(?:o|en|imos)|"
    r"prest(?:o|a|an|amos)|debo|borrow(?:ed|ing)?)"
)
# «llevo una hora aquí» carries nothing.
_OF_TIME_OR_WORK = (
    r"(?:horas?|minutos?|segundos?|rato|d[ií]as?|semanas?|a[ñn]os?|ejercicios?|preguntas?|"
    r"problemas?|hours?|minutes?|seconds?|days?|weeks?|years?|exercises?|questions?|problems?)"
)
_CARRY = re.compile(
    rf"(?:\s+{_CENTS}\b)?[\s,.;]*(?:(?:y|and)\s+)?"
    r"(?:(?:i\s+|yo\s+)?(?:pongo|escribo|anoto|dejo|write|put)\s+(?:down\s+)?(?:(?:el|the)\s+)?"
    r"(?P<put>\d+)[\s,.;]*(?:(?:y|and)\s+)?)?"
    rf"(?:(?:(?:me|nos|se|yo|i|we)\s+)*{_CARRIES}\s+(?:(?:el|la|the)\s+)?(?P<carried>\d+|un[oa]?|one)"
    r"|(?P<left>\d+|un[oa]?|one)\s+(?:que\s+(?:me\s+)?llevo|to\s+carry))\b"
    rf"(?!\s*/|[.,]\d|\s+{_OF_TIME_OR_WORK}\b)",
    re.IGNORECASE,
)
_BETWEEN_ADDED = re.compile(r"(?<=\d)(?:,\s|\s)[^\d]*(?=\d)")
# A line that starts with a number, after a mark of a list or not, says something
# of its own, but for a result under its "=" ("7 x 8 =", "54, creo", and not "2)
# 40 x 36" nor "2. Suma") and the second half of an operation cut in two.
_STARTS_WITH_A_NUMBER = re.compile(r"\s*(?:[-−–*·•]\s*)?\d")
_CUT_AT_RESULT = re.compile(rf"{_GIVING}$", re.IGNORECASE)
# Between two numbers that are of two things, and no count: «la primera 24, la segunda 27».
_OF_ANOTHER = re.compile(
    r"\b(?:primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa]|[uú]ltim[oa]|para|faltan?|"
    r"quedan?|first|second|third|fourth|fifth|last|for|need|left)\b",
    re.IGNORECASE,
)
# Right before a number they give as their result, whatever came before it: "son 25".
_GIVES_NEXT = re.compile(
    rf"(?:{_GIVING}|{_GOT}|\b(?:hay|there\s+are|it['’]?s|that['’]?s))\s*$", re.IGNORECASE
)
_RESULT_BELOW = re.compile(rf"\s*-?{_NUMBER}(?:\s*[.,;!?…]*\s*|,?\s+[^\W\d][^\d]*)")
_CUT_AT_SIGN = re.compile(rf"\d\s*(?:[+*×·÷x]|\b(?:{_WORD_SIGN}))$", re.IGNORECASE)
# These also close a title ("Reto 5:", "3 -"): the line below says its result.
_CUT_AT_MARK = re.compile(r"\d\s*[-−–:]$")
_HALF_BELOW = re.compile(rf"\s*{_NUMBER}\s*{_GIVING}", re.IGNORECASE)
# "1 y 1/2", "2 pizzas y 1/3": a whole number and a fraction are one amount.
_AND_A_FRACTION = re.compile(
    rf"(?:\s+[^\W\d_]+)?\s+(?:y|and)\s+\d+\s*/\s*\d+(?!\d|\s*{_OPERATOR})", re.IGNORECASE
)
# "1.692" and "1,440" are a thousand and something as often as a decimal.
_THOUSANDS = re.compile(r"(?<!\d)[1-9]\d{0,2}[.,]\d{3}(?!\d)")
# Words after a number that make it part of another amount: "5 de 8", "2 mil".
_GOES_ON = frozenset(
    "de sobre coma punto con mil millon millón millones por equis of out point thousand million "
    "percent".split()
)
# An amount said in two parts, "4 con 20", "4 soles 20", "2 mil 500", "1 y 1/2":
# the words up to its second part, and those after its first. Either part read
# alone is another number, and would call a right result wrong.
_UNIT = (
    r"(?:sol(?:es)?|d[oó]lar(?:es)?|euros?|pesos?|(?:kil[oó]|cent[ií])?metros?|"
    r"kilo(?:gramo)?s?|gramos?|litros?|horas?|minutos?|enteros?|mil|mill[oó]n(?:es)?|"
    r"dollars?|meters?|f(?:oo|ee)t|pounds?|hours?|thousand|millions?)"
)
_FIRST_PART = re.compile(
    rf"(?<!\w)(?P<number>\w+)(?P<unit>\s+{_UNIT})?"
    r"(?:\s+(?:(?P<joint>con|coma|punto|point)|(?P<also>y|and)))?\s*$",
    re.IGNORECASE,
)
_SECOND_PART = re.compile(
    rf"\s+(?:{_UNIT}(?:\s+(?:con|y|and))?|con|coma|punto|point)\s+\d", re.IGNORECASE
)
_FRACTION = re.compile(r"\d+\s*/")
_UNKNOWN = re.compile(r"\s+equis\b", re.IGNORECASE)
# What makes the first number of an operation another one: "el doble de 3 más 2",
# "2/3 de 9 más 1", "2 veces 4 más 1", "menos 3 más 5".
_CHANGED_BEFORE = re.compile(
    r"(?:(?:\b(?:doble|triple|cu[aá]druple|mitad|ciento|cuadrado|ra[ií]z|double|half|percent|"
    r"square|root)|%|/\s*\d+)\s+(?:de|of)|\b(?:veces|double|twice|half)|"
    r"(?:^|[,.;:!?¿¡…])\s*(?:menos|minus))\s+$",
    re.IGNORECASE,
)
_WORDS = re.compile(r"[^\W\d_]+")
_BREAK = re.compile(r"[\d.,;:!?¿¡()\n]")
# What may follow a result that is called wrong: the end of what they said, a
# mark, or a word that starts the next thing they say. A noun after it may be
# what the number counts, which is not always the operation's result (``_slip``).
_NEXT = frozenset(
    "y e o entonces pero pues creo verdad cierto no si sí asi así and or so then but "
    "right i".split()
)
# What stands between a number and the one a child puts in its place: words of
# a change of mind ("no", "digo", "me equivoqué"), and others that give a result
# or mean nothing here. Read word by word (``_change_of_mind``).
_MIND = frozenset(
    "perdón perdon digo espera mentira dicho equivoqué equivoque ups oops sorry wait actually "
    "mean".split()
)
_OH = frozenset("ay ah uy eh oh".split())
_AROUND = _OH | frozenset(
    "bueno mejor me nos creo que era eran es son da dan sale salen sería la respuesta "
    "i think it is was s that the answer".split()
)
_MARKS = frozenset(",.;:!…?¿¡-'’")
_BEFORE_ANOTHER = frozenset(",.;:!…")
_WORD_OR_MARK = re.compile(r"[^\W_]+|[^\w\s]")
# How far a noun and what goes with it may go before a change of mind: "14 patas
# de más, no, 12".
_NOUN_WORDS = 4
# A reply that says the answer is not right yet, and one that asks for a
# result again: the two ways a right answer was refused on 2026-11-30.
_DENIES = re.compile(
    r"\b(?:todav[ií]a no|a[uú]n no|no es correct[oa]|no est[aá] bien|incorrect[oa]|est[aá] mal|"
    r"not yet|not quite|incorrect|not right|not correct|is wrong)\b",
    re.IGNORECASE,
)
_ASKS_AGAIN = re.compile(
    r"\b(?:revisa|vuelve a|otra vez|de nuevo|int[eé]ntalo|cu[aá]nt[oa]s? (?:(?:te|les?) )?"
    r"(?:da|sale|es|dio|suman?|son|hacen|miden|faltan?)|qu[eé] te da|check|again|try|"
    r"how (?:much|many|long) (?:is|are|do|does|more)|what (?:is|are|do))\b",
    re.IGNORECASE,
)

# What a reply that refuses a number nothing verified says (``_proved``): that it
# is not right, or to do it again; or only to go over it, which a reply that
# takes the number, and says it, may also do.
_REFUSES = re.compile(
    r"\b(?:casi(?:\s+casi)?(?=\s*[^\w\s]|\s*$|\s+(?:l[oa]\s+tienes|aciertas|correct[oa]|bien|"
    r"perfect[oa]|exact[oa])\b)(?:\s+\w+)?|(?:buen|good|nice)\s+(?:intento|try|effort)|"
    r"revis(?:a|ar|emos|[eé]moslo)|repas(?:a|ar|emos)|vuelve\s+a|volvamos\s+a|otra\s+vez|"
    r"de\s+nuevo|int[eé]ntal[oa]|f[ií]jate\s+bien|mira\s+bien|"
    r"(?<!we['’]re\s)almost(?=\s*[^\w\s]|\s*$|\s+(?:there|got|right|correct|had)\b)(?:\s+\w+)?|"
    r"(?:so\s+)?close(?=\s*[!.,])|check|again|try\s+(?:it|that|to)|look\s+closely)\b",
    re.IGNORECASE,
)
_GOES_OVER = re.compile(
    r"\b(?:con\s+calma|despacio|(?:a\s+ver|veamos)\W+(?:sumemos|juntemos|contemos|miremos|"
    r"vamos\s+a\s+(?:sumar|juntar|contar|mirar))|let['’]?s\s+(?:see|look)\W+let['’]?s\s+"
    r"(?:add|count|look)|let['’]?s\s+(?:go\s+over|look\s+at)|slowly|carefully|calmly)\b",
    re.IGNORECASE,
)
# Not «very good question», which is not about the answer.
_VERY_GOOD = r"very\s+good(?!\s+(?:try|attempt|idea|question|thinking|start|point|guess)\b)"
# One that takes the answer; one that goes on to something new; and one that
# asks a step, whose result is no answer even when it is their number.
_TAKES_IT = re.compile(
    r"\bs[ií]\s*[,.!:]|(?:^|[.!?¡¿:,])\s*(?:bien|good|ok|okay|listo|vale)\b(?!\s+tr)|"
    r"\b(?:muy\s+bien|qu[eé]\s+(?:bien|r[aá]pid[oa])|bien\s+hecho|vas\s+bien|est[aá]\s+bien|"
    r"eso\s+es|as[ií]\s+(?:es|me\s+gusta)|ya\s+l[oa]\s+tienes|exact(?:o|a|amente)|perfect[oa]?|"
    r"genial|excelente|s[uú]per|incre[ií]ble|fant[aá]stic[oa]|correct[oa]?|cierto|acertaste|"
    r"lograste|bravo|buen\s+trabajo|tienes\s+raz[oó]n|eso\s+mismo|eso(?=\s*!)|aj[aá]|buen[ií]sim[oa]|"
    r"bien\s+pensado|spot\s+on|that['’]s\s+it|yes|yep|right|exactly|great|got\s+it|well\s+done|"
    rf"good\s+(?:job|work)|nice|excellent|awesome|amazing|wow|{_VERY_GOOD})\b",
    re.IGNORECASE,
)
_MOVES_ON = re.compile(
    r"\b(?:ahora|siguiente|pr[oó]xim[oa]s?|[uú]ltim[oa]s?|(?<!de\s)nuev[oa]s?|sigamos|seguimos|"
    r"pasemos|vamos\s+con(?!\s+calma)|probemos|jug\w+|(?<!la\s)(?<!el\s)otr[oa]s?(?!\s+vez)|"
    r"now|next|new|last|another|moving\s+on|play)\b",
    re.IGNORECASE,
)
_A_STEP = re.compile(
    r"\b(?:(?<!el\s)(?<!la\s)primer[oa]?s?|luego|despu[eé]s|empie(?:za|zas|ces)|empecemos|"
    r"comienza|comencemos|(?:te|nos)\s+falt[oóa]n?|faltan?\s+(?:l[ao]s?|el|una?|contar|sumar)|"
    r"olvid\w+|tambi[eé]n|adem[aá]s|s[oó]lo|solamente|parte|paso|(?<!the\s)first|then|start|"
    r"begin|missing|forgot|also|only|part|step|left\s+out)\b",
    re.IGNORECASE,
)
# What is still to be done with the result, said after the operation.
_MORE_TO_DO = re.compile(
    r"\b(?:s[uú]ma(?:le|les|lo|los)|agr[eé]g\w+|a[ñn][aá]d\w+|qu[ií]ta\w*|r[eé]sta\w*|"
    r"multiplica\w*|div[ií]de\w*|add(?!\s+up)|take|subtract|multiply|divide|m[aá]s|menos|"
    r"plus|minus)\b",
    re.IGNORECASE,
)
# "The two bars" says how many the operation joins, not one more number.
_THE_TWO = re.compile(
    r"\b(the|these|those|l[ao]s|est[ao]s|es[ao]s)\s+(?:two|dos)"
    r"(?=\s+(?!(?:y|and|m[aá]s|menos|por|plus|minus|times)\b)[^\W\d])",
    re.IGNORECASE,
)
# A question that a number answers, and one about the student, whose answer no
# reply can prove: "¿Cuántos años tienes?".
_ASKS_A_NUMBER = re.compile(
    r"\b(?:cu[aá]nt[oa]s?|total|suma|resultado|qu[eé]\s+n[uú]mero|how\s+(?:many|much|long|tall|far)|"
    r"sum|result|what\s+number)\b",
    re.IGNORECASE,
)
# One of their own result, which they may give for any sum: «¿Cuánto te salió?».
_THEIR_RESULT = re.compile(
    r"\b(?:(?:te|les?)\s+(?:da|dio|sale|sali[oó]|qued[oó])|resultado|did\s+you\s+get|result|answer)\b",
    re.IGNORECASE,
)
# A question of a total that says nothing else, after what it is the total of
# (``asked_in_all``): «¿Cuántas latas tiene en total?», "How many is that in all?".
_HOW_MANY = re.compile(r"\b(?:cu[aá]nt[oa]s?|how\s+(?:many|much))\b", re.IGNORECASE)
_A_TOTAL = re.compile(
    r"\b(?:total|junt[oa]s|suman|sumad[oa]s|in\s+all|altogether|together)\b", re.IGNORECASE
)
_SAYS_NO_MORE = frozenset(
    "en total juntos juntas entre los las dos ambos ambas todos todas y ahora entonces hay son es "
    "tiene tienen tenía tenían tuvo tuvieron suman hacen sumados sumadas in all altogether "
    "together the total both of is that are there does do did it they he she have has now then "
    "had so get got make makes".split()
)
# With one of these a number that nobody said may be the right one: «2 docenas»,
# «cada caja», the sides of a figure.
_WORKED_OUT_FIRST = frozenset(
    "cada por veces doble triple cuádruple mitad tercio cuarto docena docenas decena decenas "
    "centena centenas par pares ciento cuadrado rectángulo triángulo lado lados perímetro área "
    "each every times double twice triple half third quarter dozen dozens tens hundreds pair "
    "pairs percent square rectangle triangle side sides perimeter area per".split()
)
_MEASURES = re.compile(rf"\d\s+({_UNIT})\b", re.IGNORECASE)
_ABOUT_THEM = re.compile(
    r"\b(?:a[ñn]os?|tienes|herman[oa]s?|cumples?|years?|do\s+you\s+have|are\s+you|brothers?|sisters?|"
    r"siblings|birthday)\b",
    re.IGNORECASE,
)

# A number of a turn said in words answers something only as a short answer
# does. It may go on into these words, or into what the lines at hand count.
_AFTER_AN_ANSWER = _NEXT | frozenset(
    "porque because ya también tambien juntos juntas together altogether profe profesor "
    "profesora teacher miss gracias thanks".split()
)
_IN_ALL = re.compile(r"\s*(?:en\s+total|in\s+(?:total|all))\b", re.IGNORECASE)
_O_CLOCK = re.compile(r"\s*o\s?['’]?\s?clock\b", re.IGNORECASE)
# Words a line has whatever it counts: "veinte más", "ocho para mí".
_COUNTS_NOTHING = frozenset(
    "más mas menos que por con para como cada cuando sobre desde entre antes después the and "
    "more less than times plus minus with from when over".split()
)
# "El ejercicio dos", "casi veinte", "no son veinte": no answer.
_NO_ANSWER_BEFORE = re.compile(
    r"(?:\b(?:n[uú]mero|ejercicio|paso|p[aá]gina|pregunta|problema|reto|parte|casi|como|unos|unas|"
    r"de|menos|number|exercise|step|page|question|problem|part|almost|about|nearly|than|under|"
    r"over|minus|of|(?:m[aá]s|menos|mayor|menor)\s+que)|"
    r"(?:\bno(?!\s+s[eé]\b)|\bnot|n['’]t)(?:\s+[^\W\d_]+){0,3})\s+$",
    re.IGNORECASE,
)

# What asks for a sum or a difference of two numbers with no sign (``_totals``).
_ASKS_TOTAL = re.compile(
    r"\b(?:cu[aá]nto\s+(?:(?:te|les?|nos)\s+)?(?:suman?|hacen|son|es|dan?|ser[ií]an?)"
    r"|(?:how\s+much|what)(?:\s+(?:is|(?P<plural>are|do|does))|['’]s)"
    r"|(?P<order>suma(?:r|s|mos)?|sumemos|junta(?:r|s|mos)?|juntemos|la\s+suma\s+de|add|adding|the\s+sum\s+of))"
    r"\s+(?:(?:los|las|el|la|the)\s+)?(?=\d)",
    re.IGNORECASE,
)
_TWO_NUMBERS = re.compile(
    rf"(?P<one>{_NUMBER})(?P<first>(?:\s+(?!(?:y|and|a|to)\b)[^\W\d_]+){{0,2}})"
    r"\s+(?P<joint>y|and|a|to)\s+(?:(?:los|las|el|la|the)\s+)?"
    rf"(?P<other>{_NUMBER})(?P<rest>[^.!?;:¿\d]*)",
    re.IGNORECASE,
)
# All that may stand around the two: how a question of their sum ends, and how
# an order to add them asks for the result.
_IN_TOTAL = frozenset(
    "juntos juntas en total sumados sumadas together altogether in all make makes add up to "
    "come equal combined".split()
)
_TELL_ME = frozenset(
    "y dime cuánto cuanto te da sale es con calma otra vez de nuevo and tell me what do you get "
    "how much is it again".split()
)
_NO_ORDER_BEFORE = re.compile(
    r"(?:\b(?:no|sin|antes\s+de|en\s+(?:vez|lugar)\s+de|not|without|before|instead\s+of)|n['’]t)"
    r"(?:\s+[^\W\d_]+){0,2}\s+$",
    re.IGNORECASE,
)
# A question of the sum of what was just told: "¿Cuánto suman?", "¿Cuánto miden
# las dos juntas?", "How long are they together?". Never "¿cuánto tardan juntos?".
_ASKS_THEIR_SUM = re.compile(
    r"\b(?:cu[aá]nto\s+(?:suman|es\s+la\s+suma|(?:es|son|hacen|dan|miden|pesan|cuestan|valen|"
    r"tienen)(?=[^?]*\bjunt[oa]s\b))|cu[aá]l\s+es\s+la\s+suma"
    r"|what(?:\s+is|['’]s)\s+(?:the|their)\s+sum|(?:what|how\s+much)\s+do\s+(?:they|both)"
    r"(?=\s+add\s+up\s+to\b)|how\s+(?:much|long|heavy|tall)\s+(?:is|are|do)\s+(?:that|they|both)"
    r"(?=[^?]*\b(?:al)?together\b))(?P<rest>[^.!?¿;:\n]*)\?",
    re.IGNORECASE,
)
_OF_BOTH = _IN_TOTAL | frozenset(
    "las los dos 2 ambos ambas entonces they both have weigh cost measure".split()
)
_OTHER = frozenset("y and otro otra otros otras other segundo segunda second".split())
# With one of these, the two numbers told are not all there is to add: "9 y la
# otra 4 más", "3 cajas y en cada una 5".
_NOT_JUST_TWO = frozenset(
    "cada por veces más mas menos doble triple cuádruple mitad entre docena docenas decena "
    "decenas centena centenas par pares todos todas regala quita presta pierde gasta come vende "
    "diferencia each every times more less fewer than double twice triple half dozen dozens tens "
    "hundreds pair pairs gives takes loses lends sells eats spends luego después quítale resta "
    "réstale multiplica divide then subtract take multiply".split()
)
_SENTENCE = re.compile(r"[.!?¿¡;:…\n]")
_COUNTED = re.compile(r"\s+([^\W\d_]+)")
# "¿Cuánto le falta a 9 para llegar a 20?", "How much more is it from 9 to 20?".
_ASKS_DIFFERENCE = re.compile(
    r"\b(?:cu[aá]nt[oa]s?\s+(?:(?:le|te|me|nos)\s+)?faltan?\s+(?:a|para\s+(?:llegar|ir)\s+de|de)"
    r"|cu[aá]nto\s+(?:le\s+sumas|hay\s+que\s+sumar(?:le)?|tienes\s+que\s+sumar(?:le)?)\s+a"
    r"|how\s+(?:much|many)\s+more\s+(?:does|(?:is\s+it\s+|do\s+you\s+need\s+)?(?:to\s+get\s+)?from)"
    r"|what\s+do\s+you\s+(?:need\s+to\s+)?add\s+to)\s+"
    rf"(?P<one>{_NUMBER})\s+"
    r"(?:para\s+(?:llegar\s+a|ser|hacer|completar|tener)|a|hasta|"
    r"need\s+to\s+(?:get\s+to|reach|make|be)|to(?:\s+(?:get(?:\s+to)?|make|reach))?)\s+"
    rf"(?P<other>{_NUMBER})(?=\s*\?)",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class _Item:
    """An operation or a number as it stands in a text."""

    start: int
    end: int
    # As the checker writes it ("47*36") and as it is shown ("47 × 36").
    key: str
    shown: str
    value: Fraction | None
    operation: bool
    # The number an operation starts with, for a result written on into the
    # next step ("5 x 3 = 15 + 2 = 17").
    first: str = ""


@dataclass(frozen=True)
class _Read:
    """What a text states: the results given for operations, the operations
    left without one, and the numbers that stand on their own. ``instead``
    says where what was changed starts, and where what took its place does.
    ``text`` is what was read, its numbers in digits, and ``spelled`` where
    those said in words start in it."""

    text: str
    spelled: frozenset[int]
    items: tuple[_Item, ...]
    given: tuple[tuple[_Item, _Item], ...]
    asked: tuple[_Item, ...]
    alone: tuple[_Item, ...]
    instead: dict[int, int]


def _item(found: re.Match[str]) -> _Item:
    written = found.group()
    key, shown, first = "", "", ""
    for piece in _PIECE.findall(written):
        sign = _SIGNS.get(" ".join(piece.lower().replace("á", "a").split()))
        if sign is not None:
            key, shown = key + sign, f"{shown} {_SHOWN[sign]} "
        elif piece in "()":
            key, shown = key + piece, shown + piece
        else:
            number = "".join(piece.split())
            first = first or (number if not key else "(")
            key, shown = key + number, shown + number
    value = None if _THOUSANDS.search(written) else answers.value(key)
    return _Item(
        found.start(),
        found.end(),
        key,
        shown.strip(),
        value,
        found["operation"] is not None,
        first.strip("("),
    )


def _joined_before(text: str, start: int, language: str) -> bool:
    """Whether what stands before is part of the amount: a whole number
    before a fraction, a group of thousands, a minus sign, the first part of
    an amount said in two ("4 con 20", "4 soles 20", "veinte 5")."""
    before = text[:start].rstrip()
    if before[-1:].isdigit() or before[-1:] in ("-", "−", "–"):
        return True
    part = _FIRST_PART.search(before)
    if part is None:
        return False
    number, joined = part["number"], part["unit"] or part["joint"]
    if not joined and not part["also"]:
        return answers.mentions_quantity(number, language)
    if not number.isdigit() and answers.spoken_integer(number, language) is None:
        return False
    # "28 y 3 por 2" says two things, and "1 y 1/2" one number.
    return joined is not None or _FRACTION.match(text, start) is not None


def _goes_on(text: str, number: _Item, language: str) -> bool:
    """Whether a number is only the start of an amount: "3 1/2", "3 y 1/2",
    "6 y medio", "5 de 8", "20 %", "2 mil", "4 soles 20"."""
    if _SECOND_PART.match(text, number.end):
        return True
    if number.key.isdecimal() and _AND_A_FRACTION.match(text, number.end):
        return True
    rest = text[number.end :]
    if rest.lstrip()[:1].isdigit() or rest.lstrip()[:1] == "%":
        return True
    words = _WORDS.findall(_BREAK.split(rest, maxsplit=1)[0])[:3]
    if not words:
        return False
    return words[0].lower() in _GOES_ON or answers.mentions_quantity(" ".join(words), language)


def _ends_there(text: str, end: int) -> bool:
    """Whether nothing that could change its meaning follows a number."""
    rest = text[end:].lstrip()
    word = _WORDS.match(rest)
    return not rest or (word.group().lower() in _NEXT if word else not rest[0].isalnum())


def _known(item: _Item, text: str, language: str) -> _Item:
    """``item`` as it stands, or with no value when it is an operation on part
    of an amount: "4 con 20 por 5" is no 20 × 5, nor "10 menos 4 con 20" 10 − 4,
    nor "20 menos 3 equis" 20 − 3, nor "el doble de 3 más 2" 3 + 2."""
    if item.operation and (
        _joined_before(text, item.start, language)
        or _SECOND_PART.match(text, item.end)
        or _UNKNOWN.match(text, item.end)
        or _CHANGED_BEFORE.search(text, max(0, item.start - 30), item.start)
    ):
        return replace(item, value=None)
    return item


def _lines_apart(text: str) -> str:
    """``text``, as long as it was, with no line's numbers going on into those
    of the next: not the "5" of "Reto 5" into the "40 x 36" under it."""
    apart, above = "", ""
    for line in text.split("\n"):
        own = _STARTS_WITH_A_NUMBER.match(line) and not (
            (_CUT_AT_RESULT.search(above) and _RESULT_BELOW.fullmatch(line))
            or (_CUT_AT_SIGN.search(above) and line.lstrip()[0].isdigit())
            or (_CUT_AT_MARK.search(above) and _HALF_BELOW.match(line))
        )
        apart += (";" if own else " ") + line
        above = line.rstrip() or above
    return apart[1:]


def _leaves_out(text: str, end: int, added: Sequence[int], said: int, lacks: Set[int]) -> bool:
    """Whether ``said``, which ends at ``end``, is a sum without what was to be carried, one of
    ``lacks``: 30 for 70 + 60. Not when they say that they carry it (``_CARRIED``)."""
    return sum(added) - said in lacks and _CARRIED.search(text, end) is None


def _with_signs(text: str) -> str:
    """``text``, as long as it was, with a sign between the numbers they say
    they added (``_ADDED``), and between two said with «y» whose sum was told without
    what was to be carried. Any other two may be no sum: «3 y 5 son 2 números»."""

    def signed(added: re.Match[str]) -> str:
        start = added.start("list") - added.start()
        numbers = _BETWEEN_ADDED.sub(lambda gap: "+".ljust(len(gap[0])), added[0][start:])
        return added[0][:start] + numbers

    def joined(two: re.Match[str]) -> str:
        one, other, said = (int(two[name]) for name in ("one", "other", "said"))
        before = _OF_MORE.search(two.string, 0, two.start())
        if (before is not None and not before["gives"]) or (
            _CARRY.match(two.string, two.end()) is None
            and (
                # «12 y 5 son 7», what is between them; «10 y 3 son 3».
                said in (abs(one - other), one, other)
                or not _leaves_out(two.string, two.end(), (one, other), said, {10, 100})
            )
        ):
            return two[0]
        at, to = two.start("joint") - two.start(), two.end("joint") - two.start()
        return two[0][:at] + "+".center(to - at) + two[0][to:]

    return _TOGETHER.sub(joined, _ADDED.sub(signed, text))


def _same(one: _Item, other: _Item) -> bool:
    """Whether two operations are one, with its numbers in any order."""
    return one.value == other.value and (
        sorted(_NUMBERS.findall(one.key)) == sorted(_NUMBERS.findall(other.key))
    )


# "24 / 8", and no fraction: "1/2 + 1/4" divides nothing.
_DIVIDED = re.compile(r"\s+/\s+")


def same_operation(one: str, other: str) -> bool:
    """Whether two operations as written are one, its numbers in any order: 3 × 8 is
    8 × 3, and is not 12 × 2. "24 / 8" is 24 ÷ 8 too."""
    ways = [
        [_item(way) for way in map(_ITEM.fullmatch, (written, _DIVIDED.sub(" ÷ ", written))) if way]
        for written in (one.strip(), other.strip())
    ]
    return any(a.value is not None and _same(a, b) for a in ways[0] for b in ways[1])


def _change_of_mind(text: str, start: int) -> int | None:
    """Where the change of mind that follows a number ends: "no, espera, son "
    in "54, no, espera, son 56". None when there is none. A "no" is one before
    a mark or beside another word of it, and not when it goes on into what
    follows: "son 54, no 56" may well insist on the first."""
    changed, word = False, ""
    found = _WORD_OR_MARK.search(text, start)
    while found is not None:
        piece = found.group().lower()
        after = _WORD_OR_MARK.search(text, found.end())
        if piece in _MIND:
            changed = True
        elif piece == "no":
            then = after.group().lower() if after else ""
            if not (changed or word in _OH or then == "no" or then in _MIND | _BEFORE_ANOTHER):
                return None
            changed = True
        elif piece not in _AROUND and piece not in _MARKS:
            return found.start() if changed else None
        word = word if piece in _MARKS else piece
        found = after
    return None


def _words_in(text: str) -> list[str]:
    return [word.lower() for word in _WORDS.findall(text)]


def _totals(text: str, items: Sequence[_Item], language: str) -> list[_Item]:
    """The sums and differences of two numbers that ``text`` asks for with no
    sign: "¿Cuánto suman 26 y 20?", "Suma 26 y 20", "Una mide 9 y la otra 11.
    ¿Cuánto suman?", "¿Cuánto le falta a 9 para llegar a 20?". Only when the
    two are all there is to it: neither part of an amount, both of the same
    thing, and no word near them that asks for more, or for something else.
    One whose result the text goes on to say was not left open."""
    numbers = {
        item.start: item
        for item in items
        if not item.operation and item.value is not None and not _goes_on(text, item, language)
    }
    found: list[_Item] = []

    def left_open(start: int, sign: str, one: _Item | None, other: _Item | None) -> None:
        if one is None or other is None:
            return
        key = f"{one.key}{sign}{other.key}"
        value = answers.value(key)
        end = max(one.end, other.end)
        if value is not None and value >= 0 and not _joined_before(text, one.start, language):
            if all(item.value != value for item in items if item.start > end):
                shown = f"{one.shown} {_SHOWN[sign]} {other.shown}"
                found.append(_Item(start, end, key, shown, value, True))

    for asks in _ASKS_TOTAL.finditer(text):
        two = _TWO_NUMBERS.match(text, asks.end())
        if two is not None and _only_the_two(text, asks, two):
            one, other = numbers.get(two.start("one")), numbers.get(two.start("other"))
            left_open(asks.start(), "+", one, other)
    for asks in _ASKS_THEIR_SUM.finditer(text):
        before = [item for item in items if item.end <= asks.start()]
        if len(before) > 1 and _just_told(text, asks, before):
            one, other = (numbers.get(item.start) for item in before[-2:])
            left_open(asks.start(), "+", one, other)
    for asks in _ASKS_DIFFERENCE.finditer(text):
        one, other = numbers.get(asks.start("one")), numbers.get(asks.start("other"))
        if one is not None and not _joined_before(text, one.start, language):
            left_open(asks.start(), "-", other, one)
    return found


def _only_the_two(text: str, asks: re.Match[str], two: re.Match[str]) -> bool:
    """Whether a question or an order (``_ASKS_TOTAL``) is about the sum of
    ``two`` and nothing else."""
    order = asks["order"] is not None
    ends = _IN_TOTAL | _TELL_ME if order else _IN_TOTAL
    first, rest = _words_in(two["first"]), _words_in(two["rest"])
    counted = list(takewhile(lambda word: word not in ends, rest[:2]))
    tail = rest[len(counted) :]
    if (
        (first and counted and [*map(stem, first)] != [*map(stem, counted)])
        or not _NOT_JUST_TWO.isdisjoint((*first, *counted))
        or not ends.issuperset(tail)
        or (asks["plural"] and not tail)
    ):
        return False
    after = text[two.end() :]
    if not order:
        return two["joint"].lower() in ("y", "and") and not after[:1].isdigit()
    return not (
        _NO_ORDER_BEFORE.search(text, max(0, asks.start() - 60), asks.start())
        or re.search(r"\d", after)
        or not _NOT_JUST_TWO.isdisjoint(_words_in(after))
    )


def _just_told(text: str, asks: re.Match[str], before: Sequence[_Item]) -> bool:
    """Whether a question of a sum that names no numbers (``_ASKS_THEIR_SUM``)
    asks for that of the last two said ``before`` it, told side by side and
    alone: "Una mide 9 y la otra 11"."""
    one, other = before[-2:]
    lead = max((end.end() for end in _SENTENCE.finditer(text, 0, one.start)), default=0)
    between, after = text[one.end : other.start], text[other.end : asks.start()]
    told, joined = _words_in(text[lead : one.start]), _words_in(between)
    last, rest = _words_in(after), _words_in(asks["rest"])
    things = [_COUNTED.match(part) for part in (between, after)]
    nouns = {stem(thing[1]) for thing in things if thing and thing[1].lower() not in _OTHER}
    known = {stem(word) for word in (*told, *joined, *last)}
    breaks = len(_SENTENCE.findall(between))
    return (
        not (len(before) > 2 and before[-3].end > lead)
        and _NOT_JUST_TWO.isdisjoint((*told, *joined, *last, *rest))
        and not _OTHER.isdisjoint(joined)
        and (not breaks or (breaks == 1 and not (_OTHER - {"y", "and"}).isdisjoint(joined)))
        and "?" not in between + after
        and len(joined) <= 8
        and len(last) <= 4
        and len(nouns) <= 1
        and all(word in _OF_BOTH or stem(word) in known for word in rest)
    )


def _read(
    text: str, language: str, at_hand: Sequence[_Item] = (), *, their_turn: bool = False
) -> _Read:
    """What a text states. Of ``their_turn``, the one to verify, a number that it
    says it is not («no es 20») is left out: it is no result."""
    text, spelled = answers.in_digits(text, language)
    if their_turn:
        text = denials.left_without(text)
    text = _with_signs(_lines_apart(text))
    text = with_its_sign(text)
    items = tuple(_known(_item(found), text, language) for found in _ITEM.finditer(text))
    # Two numbers that answer two operations are two answers: "56. Espera, 12".
    asked_for = {item.value for item in (*at_hand, *items) if item.operation}
    changes = {
        one.start: other
        for one, other in pairwise(items)
        if not one.operation
        and not other.operation
        and (one.value == other.value or not {one.value, other.value} <= asked_for)
        and _change_of_mind(text, one.end) == other.start
    }
    # "Espera, 12 cajas" is about something else.
    instead = {
        start: other.start for start, other in changes.items() if _ends_there(text, other.end)
    }
    given: list[tuple[_Item, _Item]] = []
    stated: set[int] = set()
    for left, right in pairwise(items):
        gives = _GIVES.fullmatch(text, left.end, right.start) if left.operation else None
        if gives is None or (gives["got"] and _BRINGS.search(text[: left.start])):
            continue
        stated.update((left.start, right.start))
        if left.value is None:
            continue
        said = [right]
        while said[-1].start in changes:
            said.append(changes[said[-1].start])
        last = said[-1]
        if last.value is not None and (last.value == left.value or _unjudged(left, last)):
            stated.add(last.start)
            right = last
        elif last.start in instead.values() and left.value in [number.value for number in said]:
            # The right one, changed for another: neither is told.
            continue
        if right.value is not None and not _goes_on(text, right, language):
            if given and _same(given[-1][0], left):
                before, result = given[-1]
                if _change_of_mind(text, result.end) == left.start:
                    # The operation said again: "7 por 8 son 54. No, 7 por 8 son 56".
                    given.pop()
                    instead |= {before.start: right.start, result.start: right.start}
            given.append((left, right))
    asked = tuple(
        item
        for item in items
        if item.operation and item.start not in stated and item.value is not None
    )
    alone = tuple(
        item
        for item in items
        if not item.operation
        and item.start not in stated
        and item.start not in instead
        and item.value is not None
        and not _joined_before(text, item.start, language)
        and not _goes_on(text, item, language)
    )
    asked += tuple(_totals(text, items, language))
    return _Read(text, spelled, items, tuple(given), asked, alone, instead)


def _unjudged(operation: _Item, result: _Item) -> bool:
    """A result that differs from the exact value and is still no mistake:
    the whole part of a division that leaves a remainder, or a decimal cut or
    rounded to the figures written. So is «2 más 3 al cuadrado son 25», all of it squared."""
    exact, said = operation.value, result.value
    assert exact is not None and said is not None
    if result.operation:
        return False
    if exact.denominator != 1 and said == exact.numerator // exact.denominator:
        return ":" in operation.key or "/" in operation.key
    whole, _, exponent = operation.key.rpartition("^")
    if whole and answers.value(f"({whole})^{exponent}") == said:
        return True
    figures = len(re.split(r"[.,]", result.key)[1]) if re.search(r"[.,]", result.key) else 0
    return bool(figures) and abs(exact - said) < Fraction(1, 10**figures)


def _cut(text: str, operation: _Item, read: _Read) -> bool:
    """Whether an operation is only the end of a longer one, whose first number
    has its noun: "20 soles menos 8 más 5 son 17". A sign after the result of
    another joins two that are whole: "7 por 4 son 28, más 3 por 2 son 6"."""
    if _SIGN_BEFORE.search(text, 0, operation.start) is None:
        return False
    before = [item.start for item in read.items if item.start < operation.start]
    return not before or before[-1] not in {result.start for _, result in read.given}


def _slip(text: str, operation: _Item, result: _Item) -> bool:
    """Whether a wrong result with a word after it is the operation's all the
    same: "40 menos 28 son 14 patas". The word may name what the number counts,
    and that be something else: another unit ("50 más 50 son 1 sol"), the
    groups ("12 entre 4 son 4 grupos de 3"), as many as it takes ("25 entre 4
    son 7 autos"), a part of the result ("8 más 7 son 10 más otros 5"), or what
    a story comes to in the order it is told ("5 más 3 por 2 son 16 patas").
    So only a number near the exact one, more than half of it and less than
    double, that is none of these and that they do not change."""
    exact, said = operation.value, result.value
    assert exact is not None and said is not None
    signs = set(operation.key)
    after = _WORDS.match(text[result.end :].lstrip())
    noun = islice(_WORD_OR_MARK.finditer(text, result.end), _NOUN_WORDS)
    return not (
        result.operation
        or not exact / 2 < said < exact * 2
        or said in _numbers(operation.key)
        or (said.denominator == 1 and 0 < abs(exact - said) < 1)
        or (signs & set("+-") and signs & set("*:"))
        or (after is not None and after.group().lower().replace("á", "a") in _SIGNS)
        or any(
            _change_of_mind(text, at) is not None
            for at in (result.end, *(piece.end() for piece in noun))
        )
    )


def _forgets_the_sol(text: str, operation: _Item, result: _Item) -> bool:
    """Whether a sum of céntimos was told without the sol that they make: «70 más 60 es 30
    céntimos»."""
    cents = _OF_CENTS.match(text, result.end)
    added = re.fullmatch(r"([1-9]\d)\+([1-9]\d)", operation.key)
    return (
        cents is not None
        and added is not None
        and result.key.isdecimal()
        and _ends_there(text, cents.end())
        and _leaves_out(text, cents.end(), [*map(int, added.groups())], int(result.key), {100})
    )


def _makes_it(operation: _Item, result: _Item, carry: re.Match[str]) -> bool:
    """Whether a result and what they carry (``_CARRY``) are what a sum comes to: 5 and a ten
    for 7 + 8, 30 and a hundred for 70 + 60. Of a subtraction, what they borrowed."""
    exact, said = operation.value, result.value
    signs = set(re.findall(r"[-+*:/]", operation.key))
    if exact is None or said is None or len(signs) != 1 or not signs <= {"+", "-"}:
        return False
    number = carry["carried"] or carry["left"]
    carried = int(number) if number.isdigit() else 1
    lacks = exact - said if signs == {"+"} else said - exact
    return (carry["put"] is None or int(carry["put"]) == said) and (
        lacks == carried >= 10
        or any(lacks == carried * column > 0 and said < column for column in (10, 100, 1000))
    )


def _carries_on(read: _Read, operation: _Item, result: _Item, totals: Set[Fraction | None]) -> bool:
    """Whether what a sum lacks is in that of the next column, though they did not say that
    they carry it: the last 1 of «7 más 8 son 5, 2 más 1 más 1 son 4, 45» for 27 + 18. Only
    when the last number they say is one of ``totals`` and has both columns in it."""

    def adds(item: _Item) -> bool:
        return set(re.findall(r"[-+*:/]", item.key)) == {"+"}

    exact, said = operation.value, result.value
    total = answers.value(_NUMBERS.findall(read.text)[-1])
    if exact is None or said is None or total is None:
        return False
    if total not in totals or not adds(operation):
        return False
    after = [
        ([answers.value(number) for number in _NUMBERS.findall(item.key)], item.value)
        for item in read.items
        if item.start > result.start and adds(item) and item.value is not None
    ]
    # «2 más 1 son 3 y 1 son 4».
    for two in _TOGETHER.finditer(read.text, result.end):
        one, other, both = (Fraction(two[name]) for name in ("one", "other", "said"))
        if one + other == both:
            after.append(([one, other], both))
    for power in range(0 if total.denominator == 1 else -2, 4):
        written = total // Fraction(10) ** power
        for column in (10, 100):
            if written % column != said:
                continue
            for added, comes in after:
                over = written // column - comes
                if (exact - said) / column in added and over >= 0 and over % 10 == 0:
                    return True
    return False


def _another_perhaps(read: _Read, operation: _Item, result: _Item) -> bool:
    """Whether a result that differs may be no mistake for how it was said in
    words: "es uno, y 4 más 4 es otro"; "son cuarenta...", which goes on; or a
    fraction beside a whole number, that may be a noun ("dos cuartos más tres
    son cinco": rooms)."""
    if result.start in read.spelled and (
        result.key == "1"
        or (result.key.endswith("0") and re.match(r"\s*(?:…|\.\.)", read.text[result.end :]))
    ):
        return True
    numbers = list(_NUMBERS.finditer(read.text, operation.start, result.end))
    parts = [number for number in numbers if "/" in number.group()]
    return len(parts) < len(numbers) and any(part.start() in read.spelled for part in parts)


def _runs_on(read: _Read, operation: _Item, result: _Item) -> str:
    """The result of an operation said on into the next step with no pause,
    when it is not the operation's: 34 in "7 más 9 es 34 entre 2 es 17". "" for
    any other: "40 menos 28 es 10 más 2"."""
    first = answers.value(result.first) if result.operation else None
    if (
        first is None
        or first == operation.value
        or result.start not in {step.start for step, _ in read.given}
        or _unjudged(operation, replace(result, key=result.first, value=first, operation=False))
    ):
        return ""
    return result.first


def _goes_on_from_another(read: _Read, operation: _Item, result: _Item) -> bool:
    """Whether a result that differs is a sum's that goes on from what they had:
    "7 más 9 es 16, sumé 12 y 14 y me salió 42"."""
    assert operation.value is not None and result.value is not None
    before = [item.value for item in read.items if item.start < operation.start]
    return set(re.findall(r"[-+*:/]", operation.key)) == {"+"} and (
        result.value - operation.value in before
    )


def _heard_wrong(operation: _Item, said: Fraction, told: set[Fraction]) -> bool:
    """Whether the result would be right with one of its numbers changed for one
    the tutor ``told``: "7 más 19 son 16" over 7, 9 and 12."""
    return any(
        answers.value(operation.key[: number.start()] + str(other) + operation.key[number.end() :])
        == said
        for number in _NUMBERS.finditer(operation.key)
        if answers.value(number.group()) not in told
        for other in told
        if other.denominator == 1
    )


def _may_answer(text: str, number: _Item, counted: set[str]) -> bool:
    """Whether a number said in words, on its own in a turn, may answer what
    was asked: "Es cuarenta y seis", "veinte, creo", or with what the lines at
    hand count (``counted``, their words). Not "tengo ocho años", "dame dos
    minutos", "el ejercicio dos" nor "no son veinte"."""
    if _NO_ANSWER_BEFORE.search(text, max(0, number.start - 60), number.start):
        return False
    if _O_CLOCK.match(text, number.end):
        return False
    after = _WORDS.match(text[number.end :].lstrip())
    if after is None or _IN_ALL.match(text, number.end):
        return True
    word = after.group().lower()
    if word in _AFTER_AN_ANSWER:
        return True
    return word not in _COUNTS_NOTHING and len(stem(word)) > 2 and stem(word) in counted


def _last_question(text: str) -> str:
    """The last sentence of ``text`` that asks, "" when none does."""
    asks = text[: text.rfind("?") + 1]
    ends = [end.end() for end in re.finditer(r"[!?…\n]|\.(?!\d)", asks[:-1])]
    return asks[max(ends, default=0) :]


def _changed_in_words(text: str, end: int, language: str) -> bool:
    """Whether a number is changed for one said in words that is not read
    here: "54, no, cincuenta... y seis"."""
    at = _change_of_mind(text, end)
    word = _WORDS.match(text, at) if at is not None else None
    return word is not None and answers.mentions_quantity(word.group(), language)


def _waiting(asked: Sequence[_Item], theirs: Sequence[_Read], read: _Read) -> set[Fraction]:
    """The results that operations named before a turn were waiting for: those
    the tutor ``asked`` and left open, and the learner's own. One they only
    write again now is no question: it may be the way they chose, and be the
    wrong one ("3 más 12" for 3 boxes of 12). Unless they had got it wrong:
    then its right result is what was missing."""
    again = {item.key for item in read.items if item.operation}
    slipped = {
        operation.key
        for line in theirs
        for operation, result in line.given
        if operation.value != result.value
    }
    own = [item for line in theirs for item in line.items if item.operation]
    named = [*asked, *(item for item in own if item.key not in again or item.key in slipped)]
    return {item.value for item in named if item.value is not None}


def check(
    words: str,
    theirs: Sequence[str],
    tutors: Sequence[str],
    language: str,
    *,
    leave: str | None = None,
    last: str = "",
    asked: str | None = None,
    since: "Since | None" = None,
) -> Checked:
    """What ``words``, a learner's turn, states that can be verified: in the
    order they said it. ``theirs`` are their lines before it and ``tutors``
    the tutor's (and what it put on the screen), which name the operations at
    hand; ``last`` is what the tutor said since their turn before this one.
    ``leave`` is an operation nothing is said about here, however it is
    written: the exercise the platform has open, whose answer it alone
    judges. ``asked`` is what the tutor said aloud last, whose last question
    they answer; None when their turn may answer something else, an open
    exercise included. ``since`` is the product asked last and which of those
    lines are from before it (``asked_since``)."""
    lines = [_read(line, language) for line in (last, *tutors)]
    said_before = [_read(line, language) for line in theirs]
    if since is not None:
        lines, said_before = _without_the_settled(lines, said_before, since)
    asked_last = lines[0].asked
    left_open = [item for line in lines for item in line.asked]
    # The operations a lone number may be the result of, the learner's own last.
    before = [*left_open, *(item for line in said_before for item in line.items if item.operation)]
    read = _read(words, language, before, their_turn=True)
    denies = len(_NUMBERS.findall(read.text)) < len(
        _NUMBERS.findall(answers.in_digits(words, language)[0])
    )
    words = read.text
    left_out = answers.value(leave) if leave else None
    found: list[tuple[int, Fact]] = []
    worked: list[tuple[Fact, Fraction]] = []
    unsure: list[Fact] = []
    # The numbers the tutor told, and what its lines come to: a result that is
    # one of these answers it, however the operation was heard.
    named = {number for line in lines for number in _numbers(line.text)}
    comes_to = {left_out, *(item.value for line in lines for item in line.items if item.operation)}
    for line in lines:
        numbers = [answers.value(number) for number in _NUMBERS.findall(line.text)]
        if len(numbers) > 1:
            comes_to.add(sum(filter(None, numbers), Fraction(0)))
    # And what those of their own do.
    totals = comes_to | {item.value for item in (*before, *read.items) if item.operation}
    # An operation written without a result states nothing to verify.
    verified = {item.start for item in read.asked}
    # «Son 18. es 5 x 3»: that is the product it is the result of, and of no other. Unless it
    # answers what was asked, as the product may be the one that is wrong.
    as_said, beside = read, _beside_its_product(words, read, "\n".join((last, *tutors)), language)
    if beside and beside[1].value != beside[0].value:
        worth = since.product[0] * since.product[1] if since and since.still else None
        if beside[1].value in {*comes_to, worth}:
            beside = None
        else:
            read = replace(read, given=(*read.given, beside))
    # What they wrote in steps, and each of those they did not finish.
    steps, unfinished = _in_steps(read), []
    either = _none_chosen(read)
    for operation, result in read.given:
        if operation.value == left_out or result.start in either:
            continue
        if operation.start in steps:
            if steps[operation.start]:
                verified.add(operation.start)
            else:
                unfinished.append(operation)
            continue
        if any(steps.values()) and (step := _step_after(operation, result)):
            operation = step
        said, right = result.shown, operation.value == result.value
        if not right and result.operation and answers.value(result.first) == operation.value:
            # The result, written on into the next step: "5 x 3 = 15 + 2".
            said, right = result.first, True
        carry = None if right or result.operation else _CARRY.match(words, result.end)
        if carry is not None:
            makes_it = _makes_it(operation, result, carry)
        else:
            unsaid = not right and not result.operation
            makes_it = unsaid and _carries_on(read, operation, result, totals)
        if makes_it:
            # «7 más 8 son 5 y llevo 1» says 15. What they borrowed («2 menos 7 son 5 y pido
            # 1») makes no result to tell, and is not wrong.
            told = range(operation.start, carry.end() if carry is not None else result.end)
            verified.update(item.start for item in read.items if item.start in told)
            if operation.value is not None and operation.value > 0:
                fact = Fact(operation.shown, str(operation.value), True)
                found.append((result.start, fact))
                worked.append((fact, operation.value))
            continue
        if not right and (
            result.value in comes_to or _goes_on_from_another(read, operation, result)
        ):
            continue
        if right or (
            not _unjudged(operation, result)
            and not _cut(words, operation, read)
            and (
                _ends_there(words, result.end)
                or _slip(words, operation, result)
                or _forgets_the_sol(words, operation, result)
                or carry is not None
            )
        ):
            fact = Fact(operation.shown, said, right)
            if not right and (
                _another_perhaps(read, operation, result)
                or _changed_in_words(words, result.end, language)
                or _heard_wrong(operation, result.value, named)
            ):
                unsure.append(fact)
                continue
            found.append((result.start, fact))
            verified.update((operation.start, result.start))
            if right and operation.value is not None:
                worked.append((fact, operation.value))
        elif first := _runs_on(read, operation, result):
            unsure.append(Fact(operation.shown, first, False))
    seen = {(fact.expression, fact.said) for _, fact in found}
    waiting = _waiting(left_open, said_before, read)
    results = [value for _, value in worked]
    ends = _last_question(last)
    # A problem worked out in parts, 40 × 36 and 7 × 36 for 47 × 36: together
    # they are its result. And with no other number said, nothing else was
    # asked, but for a question of how many there are in what they look at.
    if results and (
        sum(results) in waiting
        or not (
            (_ASKS_A_NUMBER.search(ends) and not _THEIR_RESULT.search(ends))
            or any(answers.mentions_quantity(line, language) for line in (*theirs, *tutors, last))
        )
    ):
        waiting.update(results)
    awaited = [fact for fact, value in worked if value in waiting]
    # What a number on its own may be the answer to: the tutor's last question,
    # or an operation of this very turn that was waiting for its result.
    due = {item.value for item in asked_last} | waiting.intersection(results)
    lone: list[bool] = []
    at_hand = [*before, *(item for item in read.items if item.operation)]
    counted = {stem(word) for line in (*theirs, *tutors, last) for word in _words_in(line)}
    passed = _passed_over(as_said, at_hand)
    for number in read.alone:
        if number.start in passed:
            continue
        if (
            number.start in read.spelled
            and number.value not in results
            and not _may_answer(words, number, counted)
        ):
            continue
        matches: dict[str, _Item] = {}
        for operation in at_hand:
            if number.start in either:
                continue
            if operation.value == number.value and number.value != left_out:
                # Said again, an operation counts once, where it was said last.
                matches.pop(operation.key, None)
                matches[operation.key] = operation
        if beside and number.value == beside[1].value:
            matches = {key: one for key, one in matches.items() if key == beside[0].key}
        if matches:
            verified.add(number.start)
            lone.append(number.value in due)
        for operation in list(matches.values())[-MAX_MATCHES:]:
            if (operation.shown, number.shown) not in seen:
                seen.add((operation.shown, number.shown))
                fact = Fact(operation.shown, number.shown, True)
                found.append((number.start, fact))
                if number.value in waiting:
                    awaited.append(fact)
    # What they changed is no longer theirs once what took its place is verified.
    for start in sorted(read.instead, reverse=True):
        if read.instead[start] in verified:
            verified.add(start)
    whole = (
        len(found) <= MAX_FACTS
        and not denies
        and all(item.start in verified for item in read.items)
        and not answers.mentions_quantity(re.sub(r"\d+", " ", words), language)
    )
    facts = [fact for _, fact in sorted(found, key=lambda pair: pair[0])]
    unverified = ""
    if facts and leave is None:
        # The answer to the exercise open is the platform's to judge.
        unverified = _unverified_answer(words, [*facts, *unsure], tutors, last, language)
    direct = all(lone) and bool(lone or awaited)
    offered = ""
    question = _last_question(asked or "")
    if (
        not direct
        and len(read.items) == 1
        and read.alone == read.items
        and not answers.mentions_quantity(re.sub(r"\d+", " ", words), language)
        and _ASKS_A_NUMBER.search(question)
        and not answers.mentions_quantity(_THE_TWO.sub(r"\1", question), language)
        and not (_ABOUT_THEM.search(question) or _ABOUT_THEM.search(words))
        and _may_answer(words, read.alone[0], counted)
    ):
        # What the tutor told before asking: a number of it may only be said
        # back, and an operation whose result is there was not left open.
        just_told = _numbers(_read(f"{asked}\n{last}", language).text)
        if read.alone[0].value not in just_told and all(
            item.value in just_told for item in asked_last
        ):
            offered = read.alone[0].shown
    aside = ""
    if unfinished:
        direct, awaited = False, []
    if unfinished and worked and all(fact.right for fact in facts):
        aside = (
            f"{worked[-1][0].said} is not what {unfinished[-1].shown} comes to, and a part of it "
            "may still be to do"
        )
    return Checked(
        tuple(facts[-MAX_FACTS:]),
        # «4:40» is no division left open.
        whole and not unverified,
        direct,
        tuple(awaited),
        offered,
        aside=aside,
        unsure=tuple(unsure),
        last=unverified,
    )


@dataclass(frozen=True)
class Since:
    """The product that the tutor asked last, and which lines at hand are from before it."""

    product: tuple[int, int]
    # How many of the learner's, and of the tutor's: with the ones that ask it, and without.
    theirs: int
    tutors: int
    before: int
    # Whether the tutor asked it in its last words, whether it is still what they answer, and
    # whether it was asked as an operation: «¿cuánto es 5 × 3?», and not 5 rows of 3.
    just_now: bool = True
    still: bool = True
    as_operation: bool = False


def asked_since(said: Sequence[tuple[bool | None, str]], language: str) -> Since | None:
    """The product the tutor asked last in ``said``, the conversation in order: whether the
    learner said it, None for what was put on the screen. Asked again, in the same words or
    not, it is the same question. None when it asked none."""
    product: tuple[int, int] | None = None
    found: Since | None = None
    aloud: list[str] = []
    theirs = tutors = before = 0
    for own, words in (*said, (True, "")):
        if not own:
            tutors += 1
            if own is not None:
                aloud.append(words)
            continue
        if aloud:
            text, aloud = "\n".join(aloud), []
            product = equal_groups.asked_still(text, product, language)
            if product and (found is None or sorted(product) != sorted(found.product)):
                found = Since(product, theirs, tutors, before)
                if answers.asked_computation(text, language) is not None:
                    found = replace(found, as_operation=True)
            elif found is not None:
                found = replace(found, just_now=False, still=product is not None)
        theirs, before = theirs + 1, tutors
    return found


def _without_the_settled(
    lines: Sequence[_Read], theirs: Sequence[_Read], since: Since
) -> tuple[list[_Read], list[_Read]]:
    """``lines``, the tutor's last words and its lines in order, and ``theirs``, without the
    operations from before the product asked last that a number said now is not the result
    of: 2 × 9, once 5 rows of 3 are asked. Those with that product in them are kept. So is
    one whose result nobody has said, as the product may be a part of it: once something else
    is asked («¿y en total?»), or from the start if it was asked as an operation with a
    number of it, 7 × 36 for 47 × 36."""
    old = [*lines[1 : since.tutors + 1], *theirs[: since.theirs]]
    told = {number for line in old for number in _numbers(line.text)}
    numbers = [*map(Fraction, since.product)]
    worth = numbers[0] * numbers[1]

    def waits(item: _Item) -> bool:
        if not item.operation:
            return True
        own = [*map(answers.value, _NUMBERS.findall(item.key))]
        if not Counter(numbers) - Counter(own) or (
            item.value == worth and _adds_groups(item, {*numbers})
        ):
            return True
        part = not since.still or (since.as_operation and not {*numbers}.isdisjoint(own))
        return part and item.value not in told

    def left(line: _Read, *, asking: bool) -> _Read:
        def kept(item: _Item) -> bool:
            # Asked beside it, in the same words of the tutor's, it is asked now.
            return waits(item) or (asking and _ASKS_IT.match(line.text, item.end) is not None)

        return replace(
            line,
            items=tuple(filter(kept, line.items)),
            given=tuple(pair for pair in line.given if kept(pair[0])),
            asked=tuple(filter(kept, line.asked)),
        )

    first = left(lines[0], asking=True) if since.just_now else lines[0]
    return (
        [
            first,
            *(left(line, asking=False) for line in lines[1 : since.before + 1]),
            *(left(line, asking=True) for line in lines[since.before + 1 : since.tutors + 1]),
            *lines[since.tutors + 1 :],
        ],
        [*(left(line, asking=False) for line in theirs[: since.theirs]), *theirs[since.theirs :]],
    )


# The rest of a sentence that asks.
_ASKS_IT = re.compile(r"[^?!.…\n]*\?")
# «2) 5 x 3» and «2. 5 x 3» number an exercise.
_NUMBERS_IT = re.compile(r"(?:^|\n)\s*\d+\s*[).:\-]+\s*$")


def _beside_its_product(
    words: str, read: _Read, told: str, language: str
) -> tuple[_Item, _Item] | None:
    """The product that is the one operation of a turn, with no result after it, and the
    number that they surely give as its result elsewhere (``result_beside_its_working``)."""
    own = {item.key: item for item in read.asked}
    product = next(iter(own.values()), None)
    if (
        product is None
        or len(own) != 1
        or not re.fullmatch(r"\d+\*\d+", product.key)
        or _NUMBERS_IT.search(read.text[: product.start])
    ):
        return None
    said = result_beside_its_working(words, product.shown, told, language)
    number = next((item for item in reversed(read.alone) if item.shown == said), None)
    return (product, number) if number is not None else None


def _passed_over(read: _Read, at_hand: Sequence[_Item]) -> set[int]:
    """Where the numbers start that a count goes through, right or wrong: the 27 of
    «9, 18, 27, 36. son 36, es 3 x 9» comes to 3 × 9 and is not their answer. The one it
    ends in is, unless they give another right after: «9, 18, 27. son 25». Numbers that
    answer an operation each are no count: «24, 27, 30» for 3 × 8, 3 × 9 and 3 × 10."""
    said = [item for item in read.items if not item.operation and item.value is not None]
    worth = {operation.value for operation in at_hand}
    # A result given for an operation of its own is not one of the count.
    theirs = {result.start for _, result in read.given}
    passed: set[int] = set()
    for start in range(len(said)):
        for after in said[start + 1 : start + 3]:
            count = _count_from(read.text, said, start, after, theirs)
            if len(count) < 3 or worth.issuperset(item.value for item in count):
                continue
            passed.update(item.start for item in count[:-1])
            last = count[-1]
            then = next((item for item in said if item.start > last.start), None)
            own = {
                number
                for operation in at_hand
                if operation.value == last.value
                for number in (last.value, *_numbers(operation.key))
            }
            if (
                then is not None
                and then.start not in theirs
                and then.value not in own
                and _GIVES_NEXT.search(read.text, last.end, then.start)
            ):
                passed.add(last.start)
    return passed


def _count_from(
    text: str, said: Sequence[_Item], start: int, after: _Item, theirs: Set[int]
) -> list[_Item]:
    """The numbers that go up or down in equal steps from one to ``after`` and on, with the
    step said between them or not: «9, 18, 27», «9 y 9 son 18 y 9 son 27». One of
    ``theirs`` goes on from none («27. y 4 x 9 es 36»), nor does one of something
    else («son 15, y para 20 me faltan 5»)."""
    count = [said[start]]
    assert after.value is not None and count[0].value is not None
    step = after.value - count[0].value
    following, ahead = after.value, list(said[start + 1 :])
    while step and ahead:
        if ahead[0].value != following and ahead[0].value == step == count[0].value:
            ahead.pop(0)
        if (
            not ahead
            or ahead[0].value != following
            or ahead[0].start in theirs
            or _OF_ANOTHER.search(text, count[-1].end, ahead[0].start)
        ):
            break
        count.append(ahead.pop(0))
        following += step
    return count


def _in_steps(read: _Read) -> dict[int, bool]:
    """Where the operations start that are written out in steps with a loose
    equals sign, "6 x 13 = 6 x 10 = 60 y 6 x 3 = 18, 60 + 18 = 78", and whether
    each came to its result in the end. "6 x 13 = 6 x 10" is no claim there that
    they are the same: it is how a child goes on to the first step. With no
    result after it, or with another operation, it is a claim like any other:
    "3 + 4 = 8 + 1"."""
    worked = {operation.start for operation, _ in read.given}
    steps: dict[int, bool] = {}
    for whole, step in read.given:
        if not step.operation or step.start not in worked or whole.value == step.value:
            continue
        # Not where they go on from it: "5 x 12 = ... = 60, 60 + 12 = 72".
        ends = any(
            item.start > step.start and not item.operation and item.value == whole.value
            for item in read.items
        ) and not any(
            item.start > step.start and item.operation and answers.value(item.first) == whole.value
            for item in read.items
        )
        if _starts_it(whole, step) or (ends and _starts_near(whole, step)):
            steps[whole.start] = ends
    return steps


# Between two results of which they choose none: "27 o tal vez 36". In «36 o mejor 27» they do.
_OR_ELSE = re.compile(
    r"(?:\s+[^\W\d_]+){0,2}[\s,?¿]*\b(?:o|or)\b"
    r"(?!\s+(?:sea|mejor|m[aá]s\s+bien|rather|better|i\s+mean|no|not)\b)"
    r"(?:\s+[^\W\d_]+(?:['’][^\W\d_]+)?){0,3}\s*",
    re.IGNORECASE,
)


def _none_chosen(read: _Read) -> set[int]:
    """Where the numbers start that are two results with none chosen, «27 o 36» or «25, 26
    o 27»: no answer, though one is right. What they say again after it, «27 o 36,
    creo que 27», is. Each with its own operation is another thing: «14 por 2 es 28 o
    son 16 sumando 14 + 2» is right in both."""
    worth = {item.value for item in read.items if item.operation}
    said = [item for item in read.items if not item.operation and item.value is not None]
    given = {result.start for _, result in read.given}
    either: set[int] = set()
    for at in range(1, len(said)):
        one, other = said[at - 1], said[at]
        between = read.text[one.end : other.start]
        if (
            one.value == other.value
            or worth.issuperset((one.value, other.value))
            or _OR_ELSE.fullmatch(between) is None
        ):
            continue
        either.update((one.start, other.start))
        while at > 1 and said[at - 1].start not in given:
            at -= 1
            if read.text[said[at - 1].end : said[at].start].strip() != ",":
                break
            either.add(said[at - 1].start)
    return either


def _step_after(operation: _Item, result: _Item) -> _Item | None:
    """The step of ``operation`` that ``result`` is of, when it is written on
    from the one before: 6 × 3 in "= 60 + 6 x 3 = 18"."""
    first = re.match(rf"{_NUMBER}[-+](?=.*[-+*:])", operation.key)
    if first is None or operation.value == result.value:
        return None
    key = operation.key[first.end() :]
    if answers.value(key) != result.value:
        return None
    shown = re.split(r" [−+] ", operation.shown, maxsplit=1)[1]
    return replace(operation, key=key, shown=shown, value=result.value)


def _terms(operation: _Item, sign: str) -> list[Fraction]:
    """The numbers of an operation of one sign, none when any is not read."""
    numbers = [answers.value(number) for number in operation.key.split(sign)]
    return [] if None in numbers else [number for number in numbers if number is not None]


def _starts_it(whole: _Item, step: _Item) -> bool:
    """Whether ``step`` is a part of ``whole``: one of its numbers split (6 × 10
    for 6 × 13, 52 − 10 for 52 − 17), some of them left for later (15 + 8 for
    15 + 8 + 7), or, in a sum, each one split (30 + 20 for 38 + 25). Of a
    product, so is one of its numbers added up: 12 + 12 for 5 × 12."""
    sign = _kind(whole.shown)
    if sign == "*" and _kind(step.shown) == "+":
        added = set(_terms(step, "+"))
        return len(added) == 1 and added <= set(_terms(whole, "*")) and step.value < whole.value
    if not sign or _kind(step.shown) != sign:
        return False
    all_of_it, part = _terms(whole, sign), _terms(step, sign)
    if not part or min(all_of_it + part, default=0) <= 0 or len(part) > len(all_of_it):
        return False
    if sign == "+":
        pairs = zip(sorted(all_of_it, reverse=True), sorted(part, reverse=True), strict=False)
        return all(one >= other for one, other in pairs)
    left, new = _changed(all_of_it, part, sign)
    return not new or (len(left) == len(new) == 1 and new[0] < left[0])


def _starts_near(whole: _Item, step: _Item) -> bool:
    """Whether ``step`` has one number of ``whole`` rounded up, to take off later
    what it is over: 40 + 25 for 38 + 25."""
    sign = _kind(whole.shown)
    if not sign or _kind(step.shown) != sign:
        return False
    left, new = _changed(_terms(whole, sign), _terms(step, sign), sign)
    return len(left) == len(new) == 1


def _changed(
    whole: Sequence[Fraction], step: Sequence[Fraction], sign: str
) -> tuple[list[Fraction], list[Fraction]]:
    """The numbers of ``whole`` that ``step`` has not, and those it has instead:
    in any order where that changes nothing."""
    if sign in "-:":
        differ = [pair for pair in zip(whole, step, strict=False) if pair[0] != pair[1]]
        left = [one for one, _ in differ] + list(whole[len(step) :])
        return left, [other for _, other in differ]
    left, new = list(whole), []
    for number in step:
        if number in left:
            left.remove(number)
        else:
            new.append(number)
    return left, new


def asked_in_all(asked: str, language: str) -> Asked | None:
    """The numbers of the total the tutor has just asked for, when it told them
    right before and asks nothing else: "Juntó 8 latas el lunes y 6 el martes.
    ¿Cuántas tiene en total?" is about 8 and 6. None on any doubt: another
    number may then be the right one."""
    text = answers.in_digits(asked, language)[0]
    text = text[: text.rfind("?") + 1]
    how_many = list(_HOW_MANY.finditer(text))
    if not how_many:
        return None
    question, before = text[how_many[-1].end() :], text[: how_many[-1].start()]
    # What is told goes back to a question or an exclamation, and starts after
    # the words that announce it: «Ahora una de dos pasos: ...».
    lead = re.split(r"[?!\n]", before)[-1]
    lead = next((part for part in reversed(lead.split(":")) if re.search(r"\d", part)), "")
    read = _read(lead, language)
    known = {stem(word) for word in _words_in(lead)}
    # The first word after it is what it counts: «cuántas frutas».
    rest = _words_in(question)
    measures = {stem(unit) for unit in _MEASURES.findall(read.text)}
    if (
        not _A_TOTAL.search(question)
        or re.search(r"\d", question)
        or not all(word in _SAYS_NO_MORE or stem(word) in known for word in rest[1:])
        or not 1 < len(read.items) < 5
        or read.alone != read.items
        or answers.mentions_quantity(re.sub(r"\d+", " ", read.text), language)
        or not _WORKED_OUT_FIRST.isdisjoint(_words_in(lead))
        or len(measures) > 1
    ):
        return None
    parts = tuple(item.value for item in read.items if item.value is not None)
    return Asked(parts, _listed([item.shown for item in read.items]))


# As ``means`` writes one: (5 + 9 + 10) ÷ 3.
_A_MEAN = re.compile(r"\((?P<added>\d+(?: \+ \d+)+)\) ÷ \d+")
_MOST_ADDED = 8


def beside(words: str, expression: str, said: str, language: str) -> Checked:
    """The right sums of a turn that gives no answer to the exercise open,
    ``expression``, when they take other numbers in the place of its own
    (``held``). Nothing for any other turn, nor when the tutor ``said`` one of
    those numbers of it: "parte el 47 en 40 y 7" asks for 40 × 36."""
    numbers = list(dict.fromkeys("".join(one.split()) for one in _NUMBERS.findall(expression)))
    worth = answers.value(expression)
    if worth is None or not numbers:
        return Checked()
    parts = (*_numbers(powers.written(expression)), *sequences.on_the_way(expression))
    if mean := _A_MEAN.fullmatch(expression):
        # «14 más 10» goes on from 5 + 9, and «24 entre 2» divides what they all add up to
        # by another number.
        added = [Fraction(number) for number in mean["added"].split(" + ")][:_MOST_ADDED]
        parts += tuple(
            sum(some) for n in range(2, len(added) + 1) for some in combinations(added, n)
        )
    asked = Asked(parts, _listed(numbers), worth)
    known = numbers_said([said], language)
    checked = held(check(words, [], [], language, leave=expression), asked, known=known)
    return checked if checked.aside else Checked()


# What the model reads after a right result of a turn put right (``misheard``).
HEARD_WRONG = " One number of their sum may have been heard wrong: say nothing of it."


def misheard(words: str, asked: Sequence[str], last: str, language: str) -> str | None:
    """A turn with a sum whose result is the answer, put right where one of its numbers
    may have been heard wrong: 13 + 18, for «sumo 3 y 18 y me da 31». The others are of what
    was asked, and with one of those in its place it comes to the result they gave.
    ``asked`` are the operations that answer the question, or the text of one that the turn
    is known to answer right; ``last`` is what the tutor said since their turn before, which
    may ask for others, or for none that is read. None for any other turn, and when they
    tell more sums than one: which of them is off is not plain then."""
    read = _read(words, language)
    if len(read.given) != 1:
        return None
    [(told, result)] = read.given
    if told.value == result.value or result.value is None or result.operation:
        return None
    posed = [one for one in asked if answers.value(one) is not None]
    over = [one for one in asked if one not in posed]
    posed += [item.key for item in _read(last, language).asked]
    over += [one for one in posed if answers.value(one) == result.value]
    if not (posed or over) and _last_question(last):
        over = [last]
    over = [answers.in_digits(one, language)[0] for one in over]
    numbers = list(_NUMBERS.finditer(told.key))
    for question in over:
        its = {answers.value(number): number for number in _NUMBERS.findall(question)}
        off = [number for number in numbers if answers.value(number[0]) not in its]
        if len(off) != 1:
            continue
        before, after = told.key[: off[0].start()], told.key[off[0].end() :]
        for value, number in its.items():
            if value is not None and answers.value(f"{before}{number}{after}") == result.value:
                return f"{read.text[: told.start]}{before}{number}{after}{read.text[told.end :]}"
    return None


def _listed(numbers: Sequence[str]) -> str:
    *first, last = numbers
    return f"{', '.join(first)} and {last}" if first else last


def held(
    checked: Checked, *questions: Asked | None, known: frozenset[Fraction] = frozenset()
) -> Checked:
    """``checked`` against what the tutor asked, as each way to read it tells:
    by its words, by the bars it names. A right sum answers when it comes to
    what one of them is worth. It does not when, by every one, it takes a
    number that is no part of the question in the place of one that is.
    Anything else is left for the model to tell, as it was. ``known`` are the
    numbers said before the question, which a sum may go on from."""
    asked = [one for one in questions if one is not None]
    if not asked or not checked.facts or not all(fact.right for fact in checked.facts):
        return checked
    results = [value for fact in checked.facts if (value := answers.value(fact.said)) is not None]
    taken = {number for fact in checked.facts for number in _numbers(fact.expression)}
    # What one sum came to, the next may start from: "8 + 6 = 14, 14 + 5 = 19".
    first = taken - set(results[:-1])
    for one in asked:
        if one.worth == results[-1] and first <= {*one.parts, *one.also}:
            return replace(checked, direct=True, awaited=checked.facts[-1:])
    strays = [_strays(one, taken, first - known, results) for one in asked]
    if not all(strays):
        return checked
    stray = _listed([str(number) for number in sorted(strays[0])])
    aside = (
        f"your question is about {asked[0].told}, not about {stray}. It is a right sum of other "
        "numbers"
    )
    return replace(checked, direct=False, awaited=(), aside=aside)


# All that they may say among their sums for the last result to be the answer they give.
_ONLY_ADDS_UP = frozenset(
    "x y e mas por son es seria serian igual a da dan me sale salen entonces luego despues en "
    "total hay la respuesta eso asi pues eh ah uy ya mmm jaja verdad cierto and plus times is are "
    "would be equal equals makes make gives get got i so then that s it the answer there in all "
    "altogether right oh ok um haha".split()
)
_TELLS_THEM_ALL = r"(?:total|respuesta|hay|answer|in all|altogether|there are|that's)"


@dataclass(frozen=True)
class _Sums:
    """The right sums of a turn that take only the numbers of a product and what the
    ones before came to: how many, what the last one came to as they said it, and
    whether they say that these are all."""

    count: int
    last: str
    all_of_them: bool


def of_a_product(
    checked: Checked, words: str, asked: str, product: tuple[int, int] | None, language: str
) -> Checked:
    """``checked`` against the ``product`` that the tutor ``asked``
    (``equal_groups.asked``), whose right sums may stop short of it or go past:
    "12+12=24, ... 48+12=60, 60+12=72" for 5 rows of 12. Each sum is right and
    the last result is not the answer, which is told aside when it is certain
    (``_another_result``). When it is what the product comes to it answers."""
    if product is None or not checked.facts or not all(fact.right for fact in checked.facts):
        return checked
    worth = product[0] * product[1]
    if another := _another_result(checked, words, asked, product, language):
        shown = f"{product[0]} × {product[1]}"
        aside = f"each sum is right, and their last result, {another}, is not what {shown} is"
        return replace(checked, direct=False, awaited=(), aside=aside)
    answer = replace(checked, direct=True, awaited=checked.facts[-1:], aside="")
    sums = _sums_of(checked, words, asked, product, language)
    if sums is not None and answers.value(sums.last) == worth:
        # The question said again before them is no number left to verify.
        return replace(answer, whole=True)
    results = [answers.value(fact.said) for fact in checked.facts]
    taken = {number for fact in checked.facts for number in _numbers(fact.expression)}
    if (
        results[-1] == worth
        and _ends_in(words, worth, language)
        and (
            taken - set(results[:-1]) <= set(product)
            # The product itself, worked out in parts.
            or says_again(words, f"{product[0]} × {product[1]}", language)
        )
    ):
        return answer
    return checked


# Beside a number, that it is surely the total they give. Without any, one that they pass on
# the way may be where their count is.
_GIVES_A_TOTAL = re.compile(
    r"\b(?:son|es|hay|dan?|dio|sal\w+|total|tod[oa]s?|respuesta|resultado|s|are|is|got|makes?|"
    r"all|altogether|answer|perimetro|perimeter|mide|measures|suman)\b"
)
# «La 3» is a question of the page, «de 12 en 12» how they count, and −7 another number.
_NO_TOTAL_AFTER = re.compile(r"(?:\b(?:el|la|los|las|de|en|al?|the|of|in|by|to)|[-−])\s*$")


# The two parts told before their total: «hay 3 filas y 4 fichas en cada una: …».
_THE_PARTS = {
    language: re.compile(
        rf"\W*(?:(?:{has}) )?(?P<one>\d+)(?P<its>(?: (?!{both}\b)[^\W\d_]+){{0,3}}),? {both}"
        rf"(?: (?:{has}))?(?: [^\W\d_]+)? (?P<other>\d+)(?P<others>(?: [^\W\d_]+){{0,5}})"
        r"\s*[,.:;]\s*",
        re.IGNORECASE,
    )
    for language, has, both in (
        ("es", "son|hay|tiene|tienen|veo", "(?:y|con|de)"),
        ("en", "there are|there['’]s|it['’]s|i see|they have", "(?:and|with|of)"),
    )
}


def total_of_groups(words: str, product: tuple[int, int], asked: str, language: str) -> Checked:
    """The number that a turn gives as the total of the ``product`` the tutor ``asked``
    (``equal_groups``), with no operation in it: «son 25», «5, 10, 15, 20, 25. son 25».
    Right or wrong when it is plainly their total, and only named (``last``) when they ask
    it, doubt it or count past it with no more, and for one below the total said alone, which
    may be where their count is. Nothing for what is no total: a step, how many groups there
    are, one of another number of things, or one beside a word that is not known here."""
    said = plain(_BECAUSE.sub(";", answers.in_digits(_IS_IT_SO.sub(".", words), language)[0]))
    said = re.sub(r"(?<=\d)(?=[cdkm]?m\b)", " ", said)
    doubts = equal_groups.in_doubt(said)
    read = _read(equal_groups.without_doubts(re.sub(r"[¿?]", ";", said)), language)
    if (
        not read.items
        or read.items[-1].operation
        or not all(re.fullmatch(r"[1-9]\d*(?:\+[1-9]\d*)*", item.key) for item in read.items)
    ):
        return Checked()
    worth, number, text = product[0] * product[1], read.items[-1], read.text
    numbers = [int(one) for item in read.items for one in item.key.split("+")]
    last = numbers[-1]
    again = len(numbers) > 1 and last == numbers[-2]
    way = numbers[: -2 if again else -1]
    steps = {after - one for one, after in pairwise((*way, last))}
    counts = steps <= {1, *product} and len(steps) == 1 and last % min(steps) == 0
    # «10 y 10 son 20».
    adds = last == worth == sum(way) and any(
        all(one % step == 0 for one in way) for step in product
    )
    counted = {stem(word) for word in re.findall(r"[a-z]+", plain(asked))}
    also = frozenset({"mi", "my"})
    if isinstance(product, equal_groups.Sides):
        counted, also = equal_groups.names_of_unit(product), also | equal_groups.SAYS_OF_SIDES
        if re.match(r"\s*(?:lados?|sides?)\b", text[number.end :]):
            return Checked()
    goes_on = bool(way) and not counts and _goes_on_adding(numbers, product)
    if (
        last in product
        or (way and not counts and not adds and not goes_on)
        # «3 y 3 son 6, y 6 y 3 son 9» is where their sums are yet.
        or (goes_on and not again and last < worth)
        or _NO_TOTAL_AFTER.search(text[: number.start])
        or number.value in _denied(text) | answers.not_exactly(words, language)
        or equal_groups.still_counting(text)
        or equal_groups.of_others(text)
        or equal_groups.takes_back(text[number.end :])
        or equal_groups.counts_the_groups(text, number.shown, language)
        or not _given_as_it_is(text, number, read.items, counted, language, also)
    ):
        return Checked()
    found = answered(number.shown, f"{product[0]} × {product[1]}")
    beside = (_PART_ENDS.split(text[: number.start])[-1], _PART_ENDS.split(text[number.end :])[0])
    gives = _GIVES_A_TOTAL.search(" ; ".join(beside)) is not None
    asks = re.match(r"[^.,;:!?¿]*\?", said[number.end :]) is not None
    if found.right or ((gives or (last > worth and not way)) and not asks and not doubts):
        return found
    # A count that stops before the total is not over.
    return Checked() if way and not again and last < worth else Checked(last=number.shown)


def _goes_on_adding(numbers: Sequence[int], product: tuple[int, int]) -> bool:
    """Whether ``numbers`` are sums that go on each from what the one before came to, and end
    in the last: 3, 3, 6, 6, 3, 9, 9, of «3 y 3 son 6, y 6 y 3 son 9. son 9». They begin with
    one of the equal groups of ``product`` and add some more. What each came to need not be
    said again: «y 3 son 9»."""
    so_far, at, added = numbers[0], 1, [numbers[0]]
    while True:
        again = len(added) > 1 and numbers[at : at + 1] == [so_far]
        for start in (at + 1, at) if again else (at,):
            more = numbers[start : start + 2]
            if len(more) == 2 and so_far + more[0] == more[1]:
                so_far, at = more[1], start + 2
                added.append(more[0])
                break
        else:
            break
    groups = added[0] in product and any(all(one % step == 0 for one in added) for step in product)
    return len(added) > 1 and groups and list(numbers[at:]) in ([], [so_far])


@dataclass(frozen=True)
class Written:
    """What a turn writes of the product asked (``equal_groups``) with no result to verify,
    or beside it: one of its numbers added again and again, «5 + 5 + 5» for 3 × 5, or the
    multiplication itself, «14 × 2» for 2 rows of 14 (``times``). ``comes_to`` is what it is."""

    shown: str
    product: tuple[int, int]
    comes_to: int
    times: bool = False

    @property
    def worth(self) -> int:
        return self.product[0] * self.product[1]

    @property
    def right(self) -> bool:
        return self.comes_to == self.worth


# What asks for a reason, or leaves the sum half said: «5 + 5 + 5 y así», «5 más 5 más».
_NOT_ALL_OF_IT = re.compile(
    r"\b(?:por que|why|how|como|y asi|and so|etc\w*)\b|\b(?:mas|plus|por|times)\W*$"
)


def written(
    words: str, product: tuple[int, int], asked: str, language: str, *, times: bool
) -> Written | None:
    """What a turn writes of the ``product`` that the tutor ``asked``: with ``times``, asked for
    it, the multiplication, in either order; if not, a sum of one of its two numbers. None for
    anything else, with any doubt, and when the result they give is not that of what they
    write, which is verified as any other (``check``)."""
    found = _writes_only(words, asked, language)
    if found is None or found[0].value is None:
        return None
    operation, results = found
    numbers = re.findall(r"\d+", operation.key)
    sign = "*" if times else "+"
    if (
        {*re.findall(r"\D", operation.key)} != {sign}
        or any(result.value != operation.value for result in results)
        or (sorted(map(int, numbers)) != sorted(product) if times else len({*numbers}) != 1)
        or int(numbers[0]) not in product
    ):
        return None
    return Written(operation.shown, tuple(product), int(operation.value), times)


def _writes_only(words: str, asked: str, language: str) -> tuple[_Item, list[_Item]] | None:
    """The one operation that a turn writes and the result it gives, when it says nothing
    else, doubts it no more than «creo que» does, and does not leave it half written."""
    said = answers.in_digits(words, language)[0]
    read = _read(equal_groups.without_doubts(plain(said)), language)
    operations = [item for item in read.items if item.operation]
    text = read.text
    if len(operations) != 1 or read.items[0] is not operations[0]:
        return None
    ends = said[len(said.rstrip(" .…,;!¡?¿+*×\n")) :]
    known = {stem(word) for word in re.findall(r"[a-z]+", plain(asked))}
    beside = _outside(text, read.items)
    if (
        ".." in ends
        or not {*"…+*×"}.isdisjoint(ends)
        or re.search(r"[+*×/−-]", beside)
        or _NOT_ALL_OF_IT.search(beside)
        or equal_groups.of_others(beside)
        or equal_groups.takes_back(beside)
        or equal_groups.still_counting(beside)
        or not all(
            word in _WRITES_IT or stem(word) in known for word in re.findall(r"[a-z]+", beside)
        )
    ):
        return None
    return operations[0], [item for item in read.items if not item.operation]


def told_written(what: Written) -> str:
    """What the model reads of what the turn writes: never what it comes to, which they
    have not said."""
    product = f"{what.product[0]} × {what.product[1]}"
    if what.times:
        return (
            f"Verified in code, exactly. Right: {what.shown} is a right multiplication for what "
            "you asked, in either order. Tell them now that it is right: there is nothing to "
            "correct in it."
        )
    if what.right:
        return (
            f"Verified in code, exactly. Right: {what.shown} comes to what you asked, {product}. "
            "Tell them now that it is the right sum. They have not said its result: do not say it."
        )
    short = what.comes_to < what.worth
    return (
        f"Verified in code, exactly. {'Not all of it yet' if short else 'Wrong'}: {what.shown} "
        f"does not come to what you asked, {product}. Never say that it does. Have them look at "
        "how many times they have to add it, without saying the result."
    )


def as_written(checked: Checked, what: Written) -> Checked:
    """The right sums of a turn, ``checked``, when they are only what it writes of the product
    asked and its result: they answer it, or come to more than it does."""
    if not checked.right or what.comes_to < what.worth or (checked.direct and what.right):
        return checked
    if what.right:
        return replace(checked, direct=True, awaited=checked.facts[-1:], aside="")
    shown = f"{what.product[0]} × {what.product[1]}"
    aside = f"the sum is right, and its result, {what.comes_to}, is not what {shown} is"
    return replace(checked, direct=False, awaited=(), aside=checked.aside or aside)


def leaves_the_total(checked: Checked) -> bool:
    """Whether what ``checked`` a turn leaves the total of some groups to be read in it: it
    found nothing, or only right sums and then another number given for the answer."""
    right = all(fact.right for fact in checked.facts)
    return not checked.unsure and right and (not checked.facts or bool(checked.last))


def total_after_all(words: str, product: tuple[int, int], asked: str, language: str) -> Checked:
    """The right total of the ``product`` in a turn, when the tutor ``asked`` for the two parts
    of it (``equal_groups.sent_back``): «4, 8, 12, son 12», «3 filas y 4 fichas: 4, 8, 12, son
    12». Nothing for any other number, which may be their answer to one of the parts, nor when
    the parts are told the other way round, or it is not plain which is which."""
    text = answers.in_digits(words, language)[0]
    parts = _THE_PARTS[language].match(text)
    if parts and sorted((int(parts["one"]), int(parts["other"]))) == sorted(product):
        told = ((int(parts["one"]), parts["its"]), (int(parts["other"]), parts["others"]))
        groups = [
            number
            for number, beside in told
            if beside and equal_groups.names_groups(beside.split()[0], language)
        ]
        if groups != [product[0]]:
            return Checked()
        text = text[parts.end() :]
    found = total_of_groups(text, product, asked, language)
    return found if found.right else Checked()


def _another_result(
    checked: Checked, words: str, asked: str, product: tuple[int, int], language: str
) -> str:
    """The last result of right sums (``_sums_of``) when it is surely given for the
    answer to ``product`` and is not: it is past it, the two numbers were added, or
    they say that these are all. "" on any doubt, as with what may be half done."""
    sums = _sums_of(checked, words, asked, product, language)
    last = answers.value(sums.last) if sums is not None else None
    worth = product[0] * product[1]
    if sums is None or last is None or last == worth:
        return ""
    added = sums.count == 1 and product[0] != product[1] and last == sum(product)
    return sums.last if last > worth or added or sums.all_of_them else ""


def _sums_of(
    checked: Checked, words: str, asked: str, product: tuple[int, int], language: str
) -> _Sums | None:
    """The sums of a turn that surely answers ``product``, None on any doubt. Before
    them they may say the question again, and after them anything that is not about how
    many there are («y por qué se hace así??»): see ``equal_groups.may_change``. Among
    them, only the words known here."""
    read = _read(words, language)
    loose = _in_steps(read)
    steps = [pair for pair in read.given if pair[0].start not in loose]
    if checked.unsure or not steps or steps[-1][1].operation:
        return None
    begins, ends = min(pair[0].start for pair in read.given), steps[-1][1].end
    said = {item.start for pair in read.given for item in pair}
    if any(begins <= item.start < ends and item.start not in said for item in read.items):
        return None
    known = {stem(word) for word in re.findall(r"[a-z]+", plain(asked))}
    known |= equal_groups.names_of_unit(product)
    among = read.text[begins:ends]
    if equal_groups.of_others(among) or not all(
        word in _ONLY_ADDS_UP or stem(word) in known for word in re.findall(r"[a-z]+", plain(among))
    ):
        return None
    reached = set(map(Fraction, product))
    for operation, result in steps:
        came_to = answers.value(result.first) if result.operation else result.value
        if (
            operation.value is None
            or came_to != operation.value
            or not set(re.findall(r"[-+*:/]", operation.key)) <= {"+", "*"}
            or not _numbers(operation.key) <= reached
        ):
            return None
        reached.add(operation.value)
    last = steps[-1][1].shown
    before, after = read.text[:begins], read.text[ends:]
    if equal_groups.may_change(before, product, language) or equal_groups.may_change(
        after, product, language, last=last
    ):
        return None
    ending = plain(read.text[steps[-1][0].start :])
    number = rf"\b{re.escape(last)}\b(?![.,/]\d)"
    all_of_them = re.search(
        rf"\b{_TELLS_THEM_ALL}\W+(?:[a-z]+\W+){{0,2}}{number}"
        rf"|{number}(?: [a-z]+)? (?:en total|in all|in total|altogether)\b",
        ending,
    )
    return _Sums(len(steps), last, all_of_them is not None)


def _ends_in(words: str, worth: int, language: str) -> bool:
    """Whether the last sum of a turn comes to ``worth`` and no other number follows,
    as in "60 + 12 = 72 con otra fila", nor do they take it back."""
    read = _read(words, language)
    results = [result for _, result in read.given if not result.operation]
    if not results or results[-1].value != worth:
        return bool(read.alone) and read.alone[-1].value == worth
    after = read.text[results[-1].end :]
    return _numbers(after) <= {Fraction(worth)} and not equal_groups.takes_back(after)


def _strays(
    asked: Asked, taken: set[Fraction], first: set[Fraction], results: Sequence[Fraction]
) -> set[Fraction]:
    """The numbers of right sums that are no part of what was asked, none when
    the sums leave out no part of it, or may answer it all the same: they come
    to what it does by another way ("8 + 2 = 10, 10 + 4 = 14" for 8 + 6), or
    find it as what is missing ("5 + 7 = 12" for 12 − 5)."""
    comes_to = {asked.worth, sum(asked.parts, Fraction(0))}
    if asked.worth is None:
        for one, other in combinations(asked.parts, 2):
            comes_to |= {one + other, abs(one - other), one * other}
            comes_to |= {a / b for a, b in ((one, other), (other, one)) if b}
    if not comes_to.isdisjoint({*results, sum(results, Fraction(0))}) or asked.worth in taken:
        return set()
    strays = first - {*asked.parts, *asked.also}
    # With no number of it at all they may be on something else, unless they
    # took them all from the bars beside.
    theirs = not taken.isdisjoint(asked.parts) or strays <= asked.others
    return strays if theirs and not taken.issuperset(asked.parts) else set()


def told(facts: Sequence[Fact], *, direct: bool = True, aside: str = "", last: str = "") -> str:
    """What the model reads about the turn: which of the learner's results
    are right and which are wrong, said plainly, and what to do with that. A
    right sum that is not known to be the answer (``direct``) is told as a
    sum, and so is one known not to be (``aside``). The answer they give that
    is none of them (``last``) is named: told only of a right step, the model
    said that the answer was right too."""
    right = "; ".join(f"{fact.expression} = {fact.said}" for fact in facts if fact.right)
    wrong = "; ".join(f"{fact.expression} = {fact.said}" for fact in facts if not fact.right)
    parts = ["Verified in code, exactly."]
    if right:
        parts.append(f"Right: {right}.")
    if wrong:
        parts.append(f"Wrong: {wrong}.")
        parts.append(
            "Point them at the first wrong one without saying its result; "
            "do not question the right ones."
        )
    elif aside:
        parts.append(
            f"But it does not answer you: {aside}. Tell them that the sum is right and that it "
            "is not what you asked, never that the answer is right. Have them look at the numbers "
            "again, or go on if it is a step."
        )
    elif not direct:
        parts.append(
            "Only the sum was checked, not whether it answers you. If those are the numbers and "
            "the operation you asked for, or a sum of their own, tell them now that it is right; "
            "do not ask them to work it out again. If not, say that the sum is right, never that "
            "the answer is."
        )
    else:
        parts.append(
            "If that is what they are answering, tell them now that it is right; "
            "do not ask them to work it out again."
        )
    return " ".join(parts) + not_checked(last)


def not_checked(last: str) -> str:
    """What the note of a turn ends with when they give an answer, ``last``, that is none
    of what was verified in it (``Checked.last``)."""
    if not last:
        return ""
    return f" Their answer, {last}, was not checked: work it out before you say right or wrong."


def _proved(reply: str, offered: str, language: str) -> Fact | None:
    """The operation whose exact result the learner ``offered``, when ``reply``
    refuses that number and asks for the operation: "Casi, mira las dos
    filas. Una tiene 7 y la otra 15. ¿Cuánto suman?", after "Veintidós". Asked
    for that sum, the reply says itself that they were right.

    Their number may also be the result by chance, or of a step. So not when
    the reply takes the number, goes on to something new, asks a first step,
    names any other number or operation, or asks anything after it."""
    value = answers.value(offered)
    read = _read(_THE_TWO.sub(r"\1", reply), language)
    if value is None or not read.asked:
        return None
    operation = read.asked[-1]
    operands = _numbers(operation.key)
    named = list(_NUMBERS.finditer(read.text))
    said = _numbers(read.text)
    before, after = read.text[: named[0].start()], read.text[named[-1].end() :]
    refuses = (
        _DENIES.search(reply)
        or _REFUSES.search(reply)
        or re.search(rf"\b(?:no\s+(?:es|son)|not|isn['’]t)\s+{re.escape(offered)}\b", read.text)
    )
    if (
        operation.value != value
        or not all(_same(operation, other) for other in read.asked)
        or read.given
        or value in operands
        or not said <= operands | {value}
        or answers.mentions_quantity(re.sub(r"\d+", " ", read.text), language)
        or not (refuses or (_GOES_OVER.search(reply) and value not in said))
        or _TAKES_IT.search(_REFUSES.sub(" ", _DENIES.sub(" ", reply)))
        # What stands between the two numbers tells them: "7 y la otra 15".
        or _MOVES_ON.search(before)
        or _MOVES_ON.search(after)
        or _MORE_TO_DO.search(after)
        or _A_STEP.search(reply)
        or read.text.count("?", operation.end) > 1
    ):
        return None
    return Fact(operation.shown, offered, True)


def contradicts(reply: str, checked: Checked, language: str) -> tuple[Fact, ...]:
    """The results the learner got right that ``reply`` refuses, none when it
    refuses none. Only when every number of their turn was verified and right,
    or the reply itself proves it was (``_proved``): it may still correct what
    code did not read.

    It refuses them when it says "not yet" or asks again, and names an operation that
    comes to a result they just gave for one that was waiting for it
    (``Checked.awaited``: "revisa bien: 1440 más 252", after a right 1692 for
    47 × 36). A reply that names another operation moves on, and is no
    refusal. One that names none and says "not yet" is a refusal when their
    results answer what was asked last (``Checked.direct``). A number matched
    with an earlier operation, or a sum only they thought of, may be a wrong
    answer to what was asked, and the model may say so."""
    if checked.offered and (fact := _proved(reply, checked.offered, language)):
        return (fact,)
    if not checked.right:
        return ()
    denies = _DENIES.search(reply) is not None
    asked = _read(reply, language).asked
    if not asked:
        return checked.awaited if denies and checked.direct else ()
    given = {answers.value(fact.said) for fact in checked.awaited} - {None}
    refuses = denies or any(
        pattern.search(reply) for pattern in (_ASKS_AGAIN, _REFUSES, _GOES_OVER)
    )
    return checked.awaited if refuses and any(item.value in given for item in asked) else ()


# Words of ``_TAKES_IT`` that say nothing of an answer, and what is no statement:
# a question with no mark of where it begins, and what is only supposed.
_ONLY_GOES_ON = re.compile(
    r"\b(?:ok|okay|listo|vale|all\s+right|right\s+(?:now|away|here|there|side|bar|column)|"
    r"(?:on|to|at|from)\s+the\s+right)\b",
    re.IGNORECASE,
)
# Praise of how they did it, which does not say that what they got is right: «tu conteo fue
# muy bien pensado», «eso es muy buena estrategia», "a great way to count".
_A_WAY = (
    r"(?:conteos?|estrategias?|ideas?|formas?|maneras?|m[eé]todos?|caminos?|t[eé]cnicas?|trucos?|"
    r"counting|strateg(?:y|ies)|ways?|methods?|approach|thinking|technique|trick|track|path)"
)
_HOW_GOOD = (
    r"(?:buen[oa]?|gran|genial|excelente|s[uú]per|incre[ií]ble|fant[aá]stic[oa]|perfect[oa]?|"
    r"correct[oa]?|buen[ií]sim[oa]|good|great|nice|right|excellent|awesome|amazing|smart|clever)"
)
_OF_THE_WAY = re.compile(
    r"\b(?:(?:(?:muy|s[uú]per)\s+)?bien\s+pensad[oa]s?|"
    r"(?:muy\s+)?bien(?=\s+de\s+\w+\s+en\s)|"
    rf"(?:eso\s+es\s+)?(?:una?\s+)?(?:muy\s+|very\s+)?{_HOW_GOOD}\s+{_A_WAY}|"
    rf"{_A_WAY}\s+(?:es\s+|fue\s+)?(?:muy\s+)?{_HOW_GOOD})\b",
    re.IGNORECASE,
)
_ALMOST = re.compile(
    r"^\W*no\s*,|\b(?:casi|almost|so\s+close|(?:no|not)\s+(?:(?:es|est[aá]|son|fue|del|todo|tan)\s+)*"
    r"(?:exact|correct|perfect|right|really|bien)\w*)\b",
    re.IGNORECASE,
)
_BEGINS_TO_ASK = re.compile(
    r"(?:^|[,;:])\s*(?:(?:and|so|now|but|then)\s+)*(?:what|how|which|where|who|why|can|could|do|"
    r"does|did|is|are|shall|would|will)\b",
    re.IGNORECASE,
)
_SUPPOSED = re.compile(
    r"^\W*(?:y\s+|and\s+)?(?:si|if|cuando|when|imagin\w*|sup[oó]n\w*|suppose)\b", re.I
)


# What says that a result is right, and not only that they did well to try.
_SOUND = re.compile(
    r"\b(?:est[aá]n?\s+(?:muy\s+|s[uú]per\s+)?bien|correct(?:[oa]s?|amente|ly)?|"
    r"exact(?:[oa]s?|amente|ly)|as[ií]\s+es|eso\s+es|(?:es|son)\s+ciert[oa]s?|tienes\s+raz[oó]n|"
    r"acertaste|perfect(?:[oa]s?|ly)?|muy\s+bien|bien\s+(?:hech|sumad|calculad)[oa]s?|"
    r"(?:sum|rest|multiplic|calcul)aste\s+(?:muy\s+)?bien|dividiste\s+(?:muy\s+)?bien|"
    r"lo\s+tienes|right|spot\s+on|that['’]s\s+it|well\s+done|good\s+(?:job|work)|"
    rf"{_VERY_GOOD})\b",
    re.IGNORECASE,
)
# A sentence with nothing else in it: «¡Exacto!», «Sí, está bien.», "Yes, that's right!".
_ONLY_A_YES = re.compile(
    r"\W*(?:(?:(?:s[ií]|yes|yep)\W+)?(?:muy\s+bien\W+)?(?:exacto|exactamente|(?:es\s+)?correcto|"
    r"perfecto|as[ií]\s+es|eso\s+es|es\s+cierto|tienes\s+(?:toda\s+la\s+)?raz[oó]n|acertaste|"
    r"(?:that['’]s|you['’]re|it['’]s)\s+(?:exactly\s+)?right|"
    r"(?:(?:that['’]s|you['’]re|it['’]s)\s+)?correct|exactly|perfect|"
    r"spot\s+on|that['’]s\s+it)|(?:s[ií]|yes|yep)\W+(?:(?:todo\s+)?est[aá]\s+(?:muy\s+)?bien|"
    r"muy\s+bien|(?:it\s+is|that\s+is|you\s+are)\s+(?:right|correct)))"
    # Said to them by their name.
    r"(?:\W+(?-i:[A-ZÁÉÍÓÚÑ])\w+)?\W*",
    re.IGNORECASE,
)
# A yes and their number, with nothing else but what it counts: «Sí, son 72 sillas.».
_A_YES_AND_IT = re.compile(
    r"\W*(?:s[ií]|yes|yep)\W+(?:(?:son|hay|es|da|they\s+are|it\s+is|it['’]s|there\s+are)\s+)?"
    r"(?P<number>\d+(?:[.,/]\d+)?)(?:\s+(?!no\b|not\b)[^\W\d]+)?"
    r"(?:\s+(?:en\s+total|in\s+(?:all|total)|altogether))?\W*",
    re.IGNORECASE,
)
_JOINT = re.compile(
    r"(?P<but>;|,?\s+(?:pero|aunque|but|though)\b)|,?\s+(?:y|e|and|so|entonces)\b(?!\s*\d)|"
    r"(?P<mark>[:,](?!\s*\d))",
    re.IGNORECASE,
)
# Denied or only supposed; told back as theirs; and the plan, not its result.
_NOT_SAID_SO = re.compile(
    r"\b(?:no|not|nunca|never|tampoco|sin|si|if|whether|cuando|when|until|hasta|ser[ií]an?|"
    r"estar[ií]an?|would|could|might|cre[eo]s?|think|revis\w+|repas\w+|comprob\w+|check\w*)\b"
    r"|n['’]t\b",
    re.IGNORECASE,
)
_TOLD_BACK = re.compile(
    r"\b(?:t[uú]s?|te|\w+(?:aste|iste)|seg[uú]n|your?|dij\w+|dices?|said|says?)\b", re.IGNORECASE
)
_ITS_WAY = re.compile(
    r"\b(?:idea|plan(?:tead[oa]|teo)?|pensad[oa]|elegid[oa]|elegiste|camino|manera|forma|m[eé]todo|"
    r"pasos?|operaci[oó]n(?:es)?|(?:n[uú]meros|barras)\s+correct[oa]s|"
    r"(?:right|correct)\s+(?:numbers|bars)|way|method|steps?|choice|chose|operations?|set\s+up|intento|try)\b",
    re.IGNORECASE,
)
# What asks them to do or to tell something, after a word of cheer: «muy bien,
# ahora explícame la suma».
_A_REQUEST = re.compile(
    r"\b(?:dime|cu[eé]nta(?:me|nos)|expl[ií]ca\w*|mira(?!\s*,)|m[ií]ral[oa]s?|f[ií]jate|"
    r"ens[eé][ñn]a\w*|piensa|busca|tell|show|look|explain|think|find)\b",
    re.IGNORECASE,
)
# The name of an operation's result, by its sign: not «sumar» nor «ahora suma»,
# which say what to do and may be right with a wrong sum.
_THE = r"(?:tus?|las?|el|es[ae]|est[ae]|your|the|that|this)\s+(?:\w+\s+)?"
_WELL = r"\b[^,;:]*\b(?:bien|correct\w*|perfect\w*|right|well)"
_ITS_NAME = {
    sign: re.compile(
        rf"\b(?:{_THE}(?:{nouns})|(?<!c[oó]mo\s)(?<!how\s)(?:{verbs}){_WELL})\b", re.IGNORECASE
    )
    for sign, nouns, verbs in (
        ("+", r"sumas?|total|sum|addition", r"sumaste|you\s+added"),
        ("-", r"restas?|diferencia|subtraction|difference", r"restaste|you\s+subtracted"),
        (
            "*",
            r"multiplicaci[oó]n(?:es)?|producto|multiplication|product",
            r"multiplicaste|you\s+multiplied",
        ),
        (":", r"divisi[oó]n(?:es)?|cociente|division|quotient", r"dividiste|you\s+divided"),
    )
}
# Any word of an operation: a sentence with one of another is not of this.
_ITS_WORDS = {
    "+": re.compile(r"\b(?:sum(?:a|as|ar|aste|ando)?|add\w*)\b", re.IGNORECASE),
    "-": re.compile(r"\b(?:rest(?:a|as|ar|aste|ando)|subtract\w*)\b", re.IGNORECASE),
    "*": re.compile(r"\b(?:multipli\w+)\b", re.IGNORECASE),
    ":": re.compile(r"\b(?:divid\w+|divisi[oó]n\w*|repart\w+|shar(?:e|ing))\b", re.IGNORECASE),
}
_ALL_OF_IT = re.compile(
    r"\b(?:(?:tus?|las|todas\s+las)\s+(?:cuentas?|c[aá]lculos?|n[uú]meros)|"
    r"(?:your|the|all\s+your)\s+(?:math|numbers|calculations?))\b",
    re.IGNORECASE,
)


def before_it_asks(sentence: str) -> str:
    """What a sentence tells before the question it ends in; all of it when it asks none."""
    if "?" not in sentence:
        return sentence
    asks = re.search("¿", sentence) or _BEGINS_TO_ASK.search(sentence)
    return sentence[: asks.start()] if asks else ""


def takes(reply: str, said: str, language: str) -> bool:
    """Whether ``reply`` tells the learner that what they ``said`` is right: in
    words («¡Eso es!», «ya te dije que está bien»), or by opening with it as
    so («Ocho latas. Ahora mira la otra barra.»). Nothing it asks tells it,
    nor praise of how they did it (``_OF_THE_WAY``), nor a sentence that denies
    it or says that they almost have it."""
    given = _numbers(answers.in_digits(said, language)[0])
    for at, sentence in enumerate(SENTENCE.findall(reply)):
        told = before_it_asks(sentence)
        if _DENIES.search(told) or _ALMOST.search(told):
            continue
        if _TAKES_IT.search(_OF_THE_WAY.sub(" ", _ONLY_GOES_ON.sub(" ", told))):
            return True
        if at == 0 and given and not _SUPPOSED.search(told):
            if given <= _numbers(answers.in_digits(told, language)[0]):
                return True
    return False


def praises_the_way(reply: str) -> bool:
    """Whether ``reply`` says that how they did it is good."""
    return _OF_THE_WAY.search(reply) is not None


# «Casi» as what is said of an answer: not «ya casi terminamos» nor «casi todos».
_ALMOST_IT = re.compile(
    r"(?:^|[.!?…])[\s¡¿]*(?:(?:pero|but|uy|ay|oh|ah|m+|hm+)\b\W*)?"
    r"(?:casi(?:\W+casi)?|almost|(?:so\s+)?close|not\s+quite)"
    r"(?=\s*(?:[,.:;!…]|$)|\s+(?:l[oa]\s+tienes|aciertas|correct[oa]?|bien|perfect[oa]?|"
    r"exact[oa]?|got|right|had)\b)",
    re.IGNORECASE,
)
# What a right answer may still leave: more of the problem, or what the number is of.
_LEFT_OF_IT = re.compile(
    r"\b(?:faltan?|quedan?|pasos?|partes?|unidad(?:es)?|left|missing|still|steps?|parts?|units?|"
    r"\d+\s+(?:qu[eé]|(?:of\s+)?what))\b",
    re.IGNORECASE,
)
_GOES_ON_WITH_IT = re.compile(
    r"\b(?:ahora|luego|despu[eé]s|siguiente|now|then|next)\b", re.IGNORECASE
)
_ONCE_MORE = re.compile(
    r"\b(?:otra\s+vez|de\s+nuevo|vuelve\s+a|revis\w+|repas\w+|again|check|recount)\b",
    re.IGNORECASE,
)


def almost(reply: str, said: str, words: str, language: str) -> bool:
    """Whether ``reply`` says «casi» of what they ``said`` in ``words``, which is right, beside
    the praise of it or not: «¡Muy bien contado! Casi: mira otra vez las filas.». Not when it
    may be so: more of the problem is left, or the number is of something else than they say."""
    found = _ALMOST_IT.search(reply)
    if found is None:
        return False
    after = reply[found.start() :]
    goes_on = _GOES_ON_WITH_IT.search(after) and not _ONCE_MORE.search(after)
    if _LEFT_OF_IT.search(after) or goes_on:
        return False
    number = re.search(r"\d+(?:[.,/]\d+)*", answers.in_digits(said, language)[0])
    if number is None:
        return True
    beside = re.compile(rf"(?<![\d.,/]){re.escape(number[0])} ([^\W\d_]{{3,}})")
    theirs, ours = (
        {answers.stem(word) for word in beside.findall(answers.in_digits(text, language)[0])}
        for text in (words, after)
    )
    return not theirs or not ours or not theirs.isdisjoint(ours)


def refuses(reply: str) -> bool:
    """Whether ``reply`` says that the answer is not right, or almost is."""
    return any(pattern.search(reply) for pattern in (_DENIES, _ALMOST))


@dataclass(frozen=True)
class Slip:
    """A result the learner told that is not what its operation comes to, while
    that work is at hand: no reply may say that it is right (``approves``)."""

    expression: str
    said: str
    # Whether they surely said so: heard wrong perhaps, it is not called wrong.
    sure: bool = True
    # Whether the turn answered told it, and whether what was said before did.
    now: bool = True
    known: bool = False
    # Whether no right result of theirs is of the same operation: «tu suma» can
    # only be this one.
    only: bool = True
    # Whether it is a sum that they gave as the answer with no result: «tu suma» is it.
    adds: bool = False

    @property
    def numbers(self) -> set[Fraction]:
        """Its numbers, what they say it comes to and what it does."""
        worth = answers.value(self.expression)
        found = _numbers(self.expression) | _numbers(self.said)
        return found if worth is None else {*found, worth}


def slips(
    said: Sequence[tuple[bool | None, str]], language: str, *, exam: bool = False
) -> tuple[Slip, ...]:
    """The wrong results at hand in ``said``, the last of the conversation in
    order: whether the learner said it, None for what was posed or drawn.

    One is at hand until they tell the right one, the same number is right by
    another operation of theirs, or the tutor asks about other numbers. So is
    the last result of right sums that is not the product the tutor asked
    (``of_a_product``), and another number told as the total of its groups
    (``total_of_groups``), but for a question of their ``exam``."""
    held: list[Slip] = []
    product: tuple[int, int] | None = None
    groups: tuple[int, int] | None = None
    asked, just_asked = "", list[str]()
    theirs: list[str] = []
    tutors: list[str] = []
    for at, (own, words) in enumerate(said):
        numbers = _numbers(answers.in_digits(words, language)[0])
        if not own:
            if len(numbers) > 1 and ("?" in words or _ITEM.fullmatch(words.strip())):
                held = [one for one in held if not numbers.isdisjoint(one.numbers)]
            tutors.append(words)
            just_asked.append(words)
            continue
        if just_asked:
            asked, just_asked = "\n".join(just_asked), []
            product = equal_groups.asked_still(asked, product, language)
            groups = equal_groups.asked_still(asked, groups, language)
            groups = product or groups or equal_groups.as_of_each(asked, language)
        held = [replace(one, now=_says_it_again(one, words, asked, language)) for one in held]
        checked = Checked()
        if numbers:
            since = asked_since(said[:at], language)
            checked = check(words, theirs, tutors, language, since=since)
        if not (checked.facts or checked.unsure):
            checked = replace(checked, facts=_beside_its_result(words, language))
        if product is not None and leaves_the_total(checked) and not exam:
            total = total_of_groups(words, product, asked, language)
            checked = total if total.facts or not checked.facts else checked
        elif not (product or checked.facts or checked.unsure or exam):
            if back := equal_groups.sent_back(said[:at], language):
                checked = total_after_all(words, back[1], back[0], language)
        right = [fact for fact in checked.facts if fact.right]
        results = {answers.value(fact.said) for fact in right}
        kinds = {_kind(fact.expression) for fact in right}
        adds = None
        if groups is not None and numbers and not exam:
            adds = written(words, groups, asked, language, times=False)
        if adds is not None and adds.right:
            results.add(Fraction(adds.worth))
        known = numbers_said(tutors, language)
        for fact in (*checked.facts, *checked.unsure):
            if not fact.right:
                # "16 + 2" is a result written on into the next step.
                number = _NUMBERS.search(fact.said)
                result = "".join(number.group().split()) if number else fact.said
                held = [one for one in held if one.expression != fact.expression]
                held.append(
                    Slip(
                        fact.expression,
                        result,
                        sure=fact not in checked.unsure,
                        known=answers.value(result) in known,
                    )
                )
        held = [
            replace(one, only=one.only and _kind(one.expression) not in kinds)
            for one in held
            if results.isdisjoint({answers.value(one.said), answers.value(one.expression)})
        ]
        if product is not None:
            another = _another_result(checked, words, asked, product, language)
            if another:
                shown = f"{product[0]} × {product[1]}"
                held.append(Slip(shown, another, known=answers.value(another) in known))
        # «12 más 12 son 24» is a right step of 3 boxes of 12.
        step = adds is not None and bool(checked.facts) and adds.comes_to < adds.worth
        if adds is not None and not (adds.right or step) and groups is not None:
            shown, came_to = f"{groups[0]} × {groups[1]}", str(adds.comes_to)
            held = [one for one in held if (one.expression, one.said) != (shown, came_to)]
            told = Fraction(adds.comes_to) in known
            held.append(Slip(shown, came_to, known=told, adds=not checked.facts))
        theirs.append(words)
    return tuple(held)


def _says_it_again(slip: Slip, words: str, asked: str, language: str) -> bool:
    """Whether a later turn gives that wrong number again, and no other: «son 25», after
    being sent back to it. Not one that denies it, asks about it or gives it its sign, nor
    when what the tutor ``asked`` last has other numbers: it may be right for those."""
    read = _read(words, language)
    return (
        len(read.items) == 1
        and read.items[0].value == answers.value(slip.said)
        and not _below_zero(read.text, read.items[0])
        and "?" not in _IS_IT_SO.sub(" ", words)
        and not _they_deny(read.text)
        and _numbers(answers.in_digits(asked, language)[0])
        <= _numbers(f"{slip.expression} ; {slip.said}")
    )


_BESIDE_IT = re.compile(
    r"\W*+(?:(?:primero|luego|despu[eé]s|entonces|ahora|y|hice|first|then|next|now|so|and|i\s+did)"
    rf"\W++)*(?P<operation>{_OPERATION})\s*[,:;.…]+\s+(?P<number>{_NUMBER})"
    # What it is a number of, never a word that takes it back or goes on.
    r"(?:\s+(?!(?:no|not|mal|wrong|o|or|y|e|and|m[aá]s|menos|por|entre|plus|minus|times|veces|"
    r"divided|dividido)\b)[^\W\d_]+)?\W*",
    re.IGNORECASE,
)


def _beside_its_result(words: str, language: str) -> tuple[Fact, ...]:
    """The operation and the number that are all of a turn: «32 menos 9, 21», «primero 25
    entre 5, 4 cajas»."""
    text = answers.in_digits(words, language)[0].strip()
    both = _BESIDE_IT.fullmatch(text)
    asked = both and _ITEM.fullmatch(both["operation"])
    return answered(both["number"], both["operation"]).facts if both and asked else ()


def _kind(expression: str) -> str:
    """The sign of an operation that has only one, "" for any other."""
    signs = {sign for sign, shown in _SHOWN.items() if f" {shown} " in expression}
    return signs.pop() if len(signs) == 1 else ""


def approves(sentence: str, reply: str, slips: Sequence[Slip], language: str) -> Slip | None:
    """The wrong result that a sentence of ``reply`` tells the learner is
    right: by its number («tu suma de 34 está bien», «sí, 34»,
    «5 filas de 12 son 72»), as the only
    one of its kind («tu suma está bien»), said back as so («7 más 9 son 14»),
    or with nothing but a yes to the turn that told it («¡Exacto!»). None when
    it asks, denies or supposes, or is about another step, as the division of
    a wrong sum may well be right."""
    told = sentence
    if "?" in sentence:
        asks = re.search("¿", sentence) or _BEGINS_TO_ASK.search(sentence)
        told = sentence[: asks.start()] if asks else ""
    told = _ONLY_GOES_ON.sub(" ", told)
    for one in slips:
        if one.now and _cheers_for(told, sentence, reply, one, language):
            return one
    if not _WORDS.search(told):
        return None
    for one in slips:
        if one.now and only_says_yes(told, reply):
            return one
        if one.now and praise.is_all(told) and not _corrects(reply, [one], "", language):
            return one
        said = _A_YES_AND_IT.fullmatch(answers.in_digits(told, language)[0]) if one.now else None
        if said is not None and answers.value(said["number"]) == answers.value(one.said):
            return one
        if any(_approved_in(part, one, language) for part in _parts(told)):
            return one
        # «Tu suma es correcta: 4 más 5 son 9, no 8»: of that sum, whatever comes after.
        praised, colon, after = told.partition(":")
        if colon and _approved_in(praised, one, language):
            worth = answers.value(one.expression)
            if all(item.value == worth for item in _read(after, language).items if item.operation):
                return one
    return None


# Praise, or a yes, that beside their number is of it: «¡genial, son 25!», «25, perfecto».
_WELL_DONE = (
    rf"(?:{praise.JUDGES}|{praise.CHEERS}|s[ií]|yes|yep|yup|yeah|eso|eso mismo|aj[aá]|"
    r"claro(?: que s[ií])?|por supuesto|(?:qu[eé] )?r[aá]pid[oa]|s[uú]per|(?:ya )?l[oa] tienes|"
    r"tienes (?:toda la )?raz[oó]n|"
    r"(?:est[aá] )?(?:muy )?bien (?:contad|calculad|sumad|pensad)[oa]s?|"
    r"buen[oa]? (?:cuenta|c[aá]lculo)|(?:good|great|nice) (?:counting|math|adding)|"
    r"nailed it|spot on|that['’]s it|bingo|yay|wow|hurra)"
)
# Of these only an exclamation does; without it they may only go on.
_ONLY_CHEERED = r"(?:bien|bueno|good|nice|cool)"
_BY_NAME = r"(?-i:[A-ZÁÉÍÓÚÑ])[^\W\d_]+"
# Nothing of whether it is right.
_BESIDE_IT_ALL = (
    r"(?:ah|oh|uy|y|entonces|pues|as[ií] que|mira|and|so|then|now|ahora|"
    r"(?:muy )?buen (?:intento|esfuerzo)|(?:good|nice|great) (?:try|effort|thinking|idea))"
)
_PRAISE_ALONE = re.compile(rf"{_WELL_DONE}(?: {_BY_NAME})?", re.IGNORECASE)
_CHEER_ALONE = re.compile(rf"{_ONLY_CHEERED}(?: {_BY_NAME})?", re.IGNORECASE)
_ASIDE_ALONE = re.compile(rf"{_BESIDE_IT_ALL}|{_BY_NAME}", re.IGNORECASE)
_NUMBER_TOLD = re.compile(
    # «Si son 25» only supposes it.
    rf"(?:(?:(?!si )(?P<praised>{_WELL_DONE})|(?P<cheered>{_ONLY_CHEERED})|{_BESIDE_IT_ALL}) )?"
    # As the result; as how many there are, which may begin something else; and told back.
    r"(?:(?:(?P<says>(?:en total )?(?:son|es|da|dan|salen?)|"
    r"(?:la respuesta|el (?:total|resultado)) es|(?:el|su) per[ií]metro (?:es|mide)(?: de)?|"
    r"(?:it|they|that)(?: is| are|['’](?:s|re))|(?:that |it )?makes|"
    r"(?:the|its) (?:answer|total|perimeter) is)"
    r"|(?:en total )?hay|there (?:are|is)|there['’]s|ten[eé]mos|tienes|we have|you have"
    r"|te (?:sali[oó]|salieron|sale|dio|dieron|da)|llegaste a|you got|you made) )?"
    r"(?:us\$ ?|s/\.? ?|\$ ?)?(?P<number>\d+(?:[.,/]\d+)?)"
    rf"(?: (?!(?:{_WELL_DONE}|{_ONLY_CHEERED}|no|not|m[aá]s|menos|more|less|por|entre|plus|"
    r"minus|times|veces|bajo|below|negativ[oa]|negative|y|o|and|or|casi|almost)\b)"
    r"(?P<counted>[^\W\d_]+))?"
    r"(?: (?:en total|in all|in total|total|altogether))?"
    r"(?P<named> (?:es|is) (?:el|la|su|the|its) (?:per[ií]metro|perimeter|total|respuesta|answer))?"
    rf"(?: (?P<after>{_WELL_DONE}|{_ONLY_CHEERED}))?",
    re.IGNORECASE,
)
# A count told back, up to its last number: «5, 10, 15, 20, 25».
_COUNTED_UP = re.compile(r"(?:\b\d+, (?=\d+\b))+")
_CLAUSE_ENDS = re.compile(r"[,.](?!\d)|[;:!¡…—–()\"“”«»]|\s-\s")
# What leaves their number to be seen yet.
_TO_BE_SEEN = re.compile(
    r"\b(?:segur[oa]s?|veamos|a ver|vamos a ver|cu[eé]nta(?:me|lo)|expl[ií]ca\w*|comprob\w+|"
    r"comprueb\w+|revis\w+|sure|let['’]?s see|check|tell me|show me)\b",
    re.IGNORECASE,
)


def _clauses(said: str) -> list[str]:
    parts = (" ".join(part.split()) for part in _CLAUSE_ENDS.split(said))
    return [part for part in parts if part]


def _only_praises(sentence: str) -> bool:
    """Whether a sentence is praise and nothing else, as one said before their number."""
    cheered, parts = "!" in sentence, _clauses(sentence)
    well = [
        _PRAISE_ALONE.fullmatch(part) or (cheered and _CHEER_ALONE.fullmatch(part))
        for part in parts
    ]
    return any(well) and all(
        one or _ASIDE_ALONE.fullmatch(part) for one, part in zip(well, parts, strict=True)
    )


def _cheers_for(told: str, sentence: str, reply: str, slip: Slip, language: str) -> bool:
    """Whether what a sentence has ``told`` is their number with praise beside it, in it or
    in the next one: «¡genial, son 25!», «25, perfecto», «¡Muy bien! 25 sillas.». Or with no
    praise, when it is told as the result or exclaimed («son 25.», «¡25!») at the start of a
    reply that leaves nothing to be seen. Not «buen intento, pero no son 25», nor praise of
    another number."""
    cheered, praised = "!" in sentence, False
    parts = _clauses(_COUNTED_UP.sub("", answers.in_digits(told, language)[0]))
    found, after = None, 0
    for at, part in enumerate(parts):
        found, after = _NUMBER_TOLD.fullmatch(part), at + 1
        if found is not None:
            break
        if _PRAISE_ALONE.fullmatch(part) or (cheered and _CHEER_ALONE.fullmatch(part)):
            praised = True
        elif not (_ASIDE_ALONE.fullmatch(part) or _CHEER_ALONE.fullmatch(part)):
            return False
    rest = parts[after:]
    if (
        found is None
        or answers.value(found["number"]) != answers.value(slip.said)
        or any(re.match(r"\d", part) for part in rest[:1])
        or any(_ALMOST.search(part) or _DENIES.search(part) for part in rest)
    ):
        return False
    said = [part.strip() for part in SENTENCE.findall(reply)]
    here = said.index(sentence.strip()) if sentence.strip() in said else 0
    beside = [*said[max(here - 1, 0) : here], *(said[here + 1 : here + 2] if not rest else [])]
    if (
        praised
        or found["praised"]
        or (found["after"] and (cheered or _PRAISE_ALONE.fullmatch(found["after"])))
        or (cheered and found["cheered"])
        or (rest and _PRAISE_ALONE.fullmatch(rest[0]))
        or any(map(_only_praises, beside))
    ):
        return True
    return (
        (found["says"] or found["named"] or (cheered and " " not in parts[after - 1]))
        # «Son 3 filas, no 4»: of what was told, and not their result.
        and not (slip.known and found["counted"])
        and not any(_NOT_THAT.search(part) for part in rest)
        and all(_ASIDE_ALONE.fullmatch(part) for one in said[:here] for part in _clauses(one))
        and not _TO_BE_SEEN.search(reply)
        and not _corrects(reply, [slip], "", language)
    )


def only_says_yes(told: str, reply: str) -> bool:
    """Whether a sentence is nothing but a yes («¡Exacto!», "Yes, that's right!"),
    in a reply that does not send them back to what they did."""
    return _ONLY_A_YES.fullmatch(told) is not None and not _goes_back(reply)


# What has them tell how they got there: «¿cómo lo hiciste?».
_ASKS_HOW = re.compile(
    r"\b(?:c[oó]mo\s+(?:l[oa]\s+|te\s+)?(?:hiciste|sacaste|llegaste|sali[oó]|calculaste|restaste|"
    r"sumaste)|de\s+d[oó]nde\s+(?:sale|sali[oó])|how\s+(?:did\s+you|you\s+got)|where\s+does)\b",
    re.IGNORECASE,
)
# The learner says that a number is wrong; not «no sé, 21» nor «21, ¿no?».
_CALLS_IT_WRONG = re.compile(r"\b(?:mal|wrong|incorrect[oa]?|tampoco)\b", re.IGNORECASE)
_THEY_DENY = re.compile(
    r"(?:\b(?:no|not)\b|n['’]t\b)(?!\s+(?:s[eé]|estoy|know|sure)\b)[^\d,.;:?!¿¡]*"
    r"(\d+(?:[.,/]\d+)?)",
    re.IGNORECASE,
)
# What they did, told to them: «separaste las decenas», "you started with the tens".
_WHAT_THEY_DID = re.compile(r"\W*(?:\w+(?:aste|iste)|you)\b", re.IGNORECASE)


def without_praise(
    reply: str, slips: Sequence[Slip], words: str, language: str, *, misread: bool = False
) -> str:
    """``reply`` without the plain praise it opens with, when it goes on to correct the
    result that the learner just gave in ``words``: «Muy bien, Sara: 32 menos 9 es 23, no 21»
    is said as «Sara, 32 menos 9 es 23, no 21». The reply itself when nothing tells that the
    result is wrong, when praise is all it has (``approves``), or when it praises something of
    its own, as a result of theirs that is right. ``misread``: code found that the number
    they gave to a bar is not its own.

    A yes is left out in the same way, when what it goes on to say is that correction: not
    when it may answer something else they asked."""
    opens, agrees = praise.opening(reply), praise.agreeing(reply)
    if agrees is not None and not _ASKS_SOMETHING.search(_IS_IT_SO.sub(" ", words)):
        opens = agrees
    if opens is None or not opens.rest.strip():
        return reply
    turn = answers.in_digits(words, language)[0]
    given = _numbers(turn)
    wrong = [one for one in slips if one.now]
    if wrong or misread:
        corrected = _corrects(opens.rest, wrong, turn, language, sent_back=opens is not agrees)
    else:
        # With nothing found, a number they deny is not theirs: «está mal, no es 21».
        corrected = _says_which(opens.rest, turn, language, but=_they_deny(turn))
    if not corrected:
        return reply
    first = SENTENCE.findall(opens.rest)[0]
    not_so = {answers.value(one.said) for one in wrong}
    if any(
        result.value not in not_so and _gave(turn, operation)
        for operation, result in _true_of(first, language)
    ):
        return reply
    numbers = _numbers(answers.in_digits(first, language)[0])
    theirs = given.difference(*(one.numbers for one in wrong))
    if wrong and numbers and numbers <= theirs and not _goes_back(first):
        return reply
    if (opens.joined or opens is agrees) and not praise.starts_with_but(opens.rest):
        clause = next(iter(praise.clauses(opens.rest)), "")
        text = answers.in_digits(clause, language)[0]
        new = (
            _numbers(text) - given
            # 8/12 is new to who said «2/3 es igual a 6/12», though it comes to 2/3.
            or set(_NUMBERS.findall(text)) - set(_NUMBERS.findall(turn))
            or _denied(text) & given
            or any(not _gave(turn, operation) for operation, _ in _true_of(clause, language))
        )
        if _WHAT_THEY_DID.match(clause) or not (
            new or _goes_back(clause) or _ASKS_HOW.search(clause)
        ):
            return reply
    return praise.without(opens)


# Said without its mark too: «puedo usar fichas».
_ASKS_SOMETHING = re.compile(
    r"[?¿]|\b(?:puedo|podemos|me\s+ayudas|(?:can|may|should|could|do)\s+(?:i|we)|can\s+you)\b",
    re.IGNORECASE,
)


def _corrects(
    rest: str, wrong: Sequence[Slip], turn: str, language: str, *, sent_back: bool = True
) -> bool:
    """Whether what a reply says corrects the ``wrong`` results they just gave in ``turn``,
    in digits: it denies the number or tells the right one or, with ``sent_back``, it sends
    them back or asks how they got there."""
    if sent_back and (_goes_back(rest) or _ASKS_HOW.search(rest)):
        return True
    text = answers.in_digits(rest, language)[0]
    denied = _denied(text)
    if not denied.isdisjoint(_numbers(turn)):
        return True
    told = {answers.value(number) for number in _COMES_TO.findall(text)}
    return any(
        answers.value(one.said) in denied or answers.value(one.expression) in told for one in wrong
    )


_COMES_TO = re.compile(
    r"(?:=|\b(?:es|son|da|dan|hay|is|are|makes?|gives?))\s+(\d+(?:[.,/]\d+)?)", re.IGNORECASE
)
_NOT_THAT = re.compile(
    r"\b(?:no|not|isn['’]t|aren['’]t)\s+(?:(?:a|al|el|es|son|da|dan|is|are|the)\s+)*"
    r"(\d+(?:[.,/]\d+)?)",
    re.IGNORECASE,
)


def _they_deny(words: str) -> set[Fraction]:
    """The numbers that the learner says are wrong: all of them in «21 está mal»."""
    if _CALLS_IT_WRONG.search(words):
        return _numbers(words)
    return {answers.value(number) for number in _THEY_DENY.findall(words)} - {None}


def _denied(text: str) -> set[Fraction]:
    """The numbers that ``text``, in digits, says it is not: «es 23, no 21»."""
    return {answers.value(number) for number in _NOT_THAT.findall(text)} - {None}


def _says_which(rest: str, turn: str, language: str, *, but: Set[Fraction]) -> bool:
    """Whether a reply tells by itself that a number of ``turn``, in digits, is wrong: it
    says that it is not that one, and works an operation out to a result that they did not
    give or tells beside it a number that they did not («es igual a 8/12, no 6/12»).
    ``but``: the numbers that they said were wrong themselves."""
    text, theirs = answers.in_digits(rest, language)[0], _numbers(turn) - but
    if _denied(text).isdisjoint(theirs):
        return False
    return any(not _gave(turn, operation) for operation, _ in _true_of(rest, language)) or any(
        _told_instead(sentence, turn, theirs) for sentence in SENTENCE.findall(text)
    )


def _told_instead(sentence: str, turn: str, theirs: Set[Fraction]) -> bool:
    """Whether a sentence, in digits, says that one of ``theirs`` is not the number and,
    right beside it, another one that they did not say, as it is written."""
    numbers = list(_NUMBERS.finditer(sentence))
    for denied in _NOT_THAT.finditer(sentence):
        if answers.value(denied[1]) not in theirs:
            continue
        before = [one.group() for one in numbers if one.end() <= denied.start()]
        after = [one.group() for one in numbers if one.start() >= denied.end()]
        if (told := [*before[-1:], *after[:1]]) and told[0] not in _NUMBERS.findall(turn):
            return True
    return False


def _true_of(text: str, language: str) -> list[tuple[_Item, _Item]]:
    """The operations that ``text`` tells with what they do come to."""
    return [
        (operation, result)
        for operation, result in _read(text, language).given
        if operation.value == result.value
    ]


def _gave(turn: str, operation: _Item) -> bool:
    """Whether ``turn``, in digits, gives what ``operation`` comes to as a result, and not
    only as one of its numbers: the 5 of «25 entre 5, 4 cajas» is what it is shared by."""
    parts = [answers.value(number) for number in _NUMBERS.findall(operation.shown)]
    said = [
        answers.value("".join(found["number"].split()))
        for found in _ITEM.finditer(turn)
        # «25/5» is the operation written.
        if found["number"] and [*map(answers.value, found["number"].split("/"))] != parts
    ]
    # Told another way, as «reparto 25 en 5», its numbers stand alone.
    if all(said.count(part) >= parts.count(part) for part in parts):
        for part in parts:
            said.remove(part)
    return operation.value in said


def _goes_back(reply: str) -> bool:
    """Whether a reply sends them back to what they did, or says it is not so."""
    return refuses(reply) or any(goes.search(reply) for goes in (_REFUSES, _GOES_OVER))


def _parts(told: str) -> list[str]:
    """What a sentence tells, each with its own verdict: «tu suma de 34 está
    bien» and «dividir entre 2 es correcto», but «tu 34 y tu 17 están bien»."""
    parts, start = [], 0
    for joint in _JOINT.finditer(told):
        before = told[start : joint.start()]
        names = re.search(r"\d", before) or any(one.search(before) for one in _ITS_NAME.values())
        if joint["but"] or (names if joint["mark"] else _SOUND.search(before)):
            parts.append(before)
            start = joint.end()
    return [*parts, told[start:]]


# A number told with its sign, in words: «es menos 6», «6 grados bajo cero».
_A_MINUS = re.compile(r"(?<!\bal )(?<!\bo )\b(?:menos|minus|negativ[oae])\s+$", re.IGNORECASE)
_BELOW_ZERO = re.compile(
    r"\s*(?:(?:grados?|degrees?)\s+)?(?:(?:bajo|below)\s+(?:0|cero|zero)|negativ[oae])\b",
    re.IGNORECASE,
)


def _below_zero(text: str, number: _Item) -> bool:
    return bool(_A_MINUS.search(text[: number.start]) or _BELOW_ZERO.match(text, number.end))


# «Esa suma repetida sí llega al total», "that does get you to the total".
_REACHES_IT = re.compile(
    r"\b(?:lleg(?:a|an|as|aste)|alcanza|da)\s+(?:exactamente\s+|justo\s+)?(?:al|el)\s+total\b|"
    r"\b(?:comes?|adds?\s+up|gets?(?:\s+(?:you|us))?|got|reach(?:es|ed)?)\s+(?:exactly\s+)?"
    r"(?:to\s+)?the\s+total\b",
    re.IGNORECASE,
)
_IF_IT_DOES = re.compile(
    r"\b(?:no|not|nunca|tampoco|si|if|cuando|when|hasta|until|para|que|cu[aá]nt[oa]s?|how|whether|"
    r"ver|see|check)\b|n['’]t\b|\bto\s+(?:get|reach|come|add)\b",
    re.IGNORECASE,
)
_A_SUM = re.compile(r"\b(?:sumas?|sumaste|sums?|addition|added)\b", re.IGNORECASE)


def _approved_in(part: str, slip: Slip, language: str) -> bool:
    if _NOT_SAID_SO.search(part) or _ALMOST.search(part) or _DENIES.search(part):
        return False
    read = _read(part, language)
    wrong, worth = answers.value(slip.said), answers.value(slip.expression)
    sound = _SOUND.search(part) is not None
    for operation, result in read.given:
        if operation.value == worth and result.value == wrong:
            return sound or _TOLD_BACK.search(part) is None
    if equal_groups.says(read.text, slip.expression, slip.said):
        return True
    if slip.now and _REACHES_IT.search(part) and not _IF_IT_DOES.search(part):
        return not any(item.operation and item.value == worth for item in read.items)
    if slip.now and slip.adds and sound and _A_SUM.search(part) and not read.items:
        return not (_A_REQUEST.search(part) or _goes_back(part))
    kind = _kind(slip.expression)
    others = [other for sign, other in _ITS_WORDS.items() if sign != kind] if kind else []
    if (
        not sound
        or any(item.operation for item in read.items)
        or any(other.search(part) for other in others)
        or _ITS_WAY.search(part)
        or _A_REQUEST.search(part)
        or _goes_back(part)
    ):
        return False
    named = bool(kind) and _ITS_NAME[kind].search(part) is not None
    if read.items:
        # Asked «¿6 o menos 6?» they said the sign (``review``): that one is not the 6.
        alone = [item.value for item in read.alone if slip.now or not _below_zero(read.text, item)]
        return wrong in alone and (named or not slip.known)
    return (named and slip.only) or _ALL_OF_IT.search(part) is not None


def tells(sentence: str, said: str, language: str) -> bool:
    """Whether a sentence says if what the learner ``said`` is right or not."""
    return takes(sentence, said, language) or refuses(sentence)


def answered(said: str, expression: str) -> Checked:
    """The one number of ``said``, an answer to ``expression``, which is what
    code worked out that the tutor asked. Nothing with no number or several."""
    numbers, asked = _NUMBERS.findall(said), _ITEM.fullmatch(expression)
    if len(numbers) != 1 or asked is None:
        return Checked()
    operation, given = _item(asked), "".join(numbers[0].split())
    fact = Fact(operation.shown, given, answers.value(given) == operation.value)
    return Checked((fact,), whole=True, direct=True, awaited=(fact,) if fact.right else ())


def slip_of(said: str, expression: str, language: str) -> Slip | None:
    """The wrong result that ``said`` gives to the exercise ``expression``, None when it is
    not one number, or the exercise is no operation. ``known``, as nobody looked whether
    that number is one of the problem's too."""
    facts = answered(answers.in_digits(said, language)[0], expression).facts
    if not facts or facts[0].right:
        return None
    return Slip(facts[0].expression, facts[0].said, known=True)


def confirmation(facts: Sequence[Fact], language: str) -> str:
    """The fixed line said in place of a reply that ``contradicts``: the last
    of ``facts``, the results it refused, said back to them."""

    def spoken(written: str) -> str:
        for sign, shown in _SHOWN.items():
            written = written.replace(f" {shown} ", f" {_SPOKEN[language][sign]} ")
        return powers.aloud(written, language)

    fact = facts[-1]
    if language == "en":
        return f"Yes, that is right: {spoken(fact.expression)} is {spoken(fact.said)}."
    return f"Sí, está bien: {spoken(fact.expression)} es {spoken(fact.said)}."


def answer_to(expression: str, checked: Checked) -> str | None:
    """The result the learner's turn already gave for ``expression``, an
    exercise the tutor poses in its reply to that same turn; None when it gave
    none. Only one that code verified: the turn answers what was asked last,
    with no other number in it left unread, and the operation it answers is
    this one, its numbers in any order. A number that only comes to the same
    may answer something else."""
    found = _ITEM.fullmatch(re.sub(r"[\s=?]+$", "", expression.strip()))
    if found is None or not (checked.right and checked.direct):
        return None
    posed = _item(found)
    for fact in reversed(checked.awaited):
        given = _ITEM.fullmatch(fact.expression)
        if posed.value is not None and given is not None and _same(posed, _item(given)):
            return fact.said
    return None


# What may stand beside the result they give, in its own part of the sentence, besides what
# it counts: «entonces son 24 fichas en total». With any other word it may be of something
# else, or no result: «casi 24», «24 y algo», «mi hermano tiene 24».
_BESIDE_A_RESULT = frozenset(
    "son es hay da dan dio salen sale salio seria serian igual total respuesta resultado y e me "
    "nos en la el los las de pues entonces luego ya asi creo que eh ah mmm si todo todos todas "
    "is are makes make gives equals answer got and so then the i think that it s there in all "
    "altogether um ok "
    # «24 fichas y la multiplicación es 3 x 8».
    "multiplicacion operacion cuenta suma resta division multiplication operation".split()
)
# What they may say beside what they write: that it is so, and that they wrote it.
_WRITES_IT = (
    _ONLY_ADDS_UP
    | _BESIDE_A_RESULT
    | frozenset("lo la una escribo escribi escribiria puse pondria hice sume con veces".split())
    | frozenset("i d write wrote would be with as added did".split())
)
# Those that give it, and those that go on after it: «son 9 y luego…».
_GIVES_A_RESULT = frozenset(
    "son es hay da dan dio salen sale salio seria serian igual total respuesta resultado "
    "is are makes make gives equals answer got s".split()
)
_GOES_ON_AFTER = frozenset("y e entonces luego and so then".split())
_IS_IT_SO = re.compile(
    r"[\s,.;]*(?:¿\s*)?\b(?:(?:est[aá]\s+)?bien|no|verdad|cierto|s[ií]|correcto|right|correct|"
    r"is\s+(?:that|it)\s+(?:right|correct))\s*\?",
    re.IGNORECASE,
)
_NOT_IT = re.compile(
    r"\b(?:no|not|ni|nor|nunca|tampoco|mas|menos|casi|more|less|almost|si|if|dicen?|dijo|dijiste|"
    r"says?|said|told)\b"
)
_PART_ENDS = re.compile(r"[,.;:!¡…()\n=]")
# How a turn starts that takes back the one before it: «ah perdón, 3 filas», «ay, me
# equivoqué. son 24», "oops, sorry". Not one that is of what it names, «me equivoqué en el
# 24», nor the denial after it, «perdón, no son 24».
_SORRY = r"(?:perdon\w*|disculp\w+|lo siento|ups|oops|huy|espera|sorry|wait)\b"
_I_WAS_WRONG = (
    r"(?:(?:ya )?me (?:equivoque|confundi)|(?:fue )?mi error|my (?:mistake|bad)|i was wrong|"
    r"i made a mistake)\b"
)
_THEN_IT_IS = r"(?:son|es|hay|it|there)\b"
_FIRST_AN_OH = rf"(?:ay|ah|uy|oh|eh)\b|no\b(?=\s*[,.;:!…]|\s+{_SORRY})"
_FIRST_A_SORRY = (
    rf"{_SORRY}(?=\s*[,.;:!…]|\s+(?:\d|{_THEN_IT_IS}|{_SORRY}|{_I_WAS_WRONG}))"
    rf"|{_I_WAS_WRONG}(?=\s*[,.;:!…]|\s+{_THEN_IT_IS})"
)
_TAKES_BACK_THE_LAST = re.compile(
    rf"[\s¡]*(?:(?:{_FIRST_AN_OH})[\s,.;:!¡…]*)*"
    rf"(?:{_FIRST_A_SORRY})[\s,.;:!¡…]*(?:(?:{_FIRST_AN_OH}|{_FIRST_A_SORRY})[\s,.;:!¡…]*)*"
)


def result_beside_its_working(words: str, expression: str, told: str, language: str) -> str | None:
    """The one result, right or wrong, that a turn gives to ``expression``, the exercise
    open, when it says the exercise again and any other number is the working of it:
    «8 y 8 y 8, 24 fichas. es 3 x 8» is 24, and «9, 18, 27, 36. son 36, es 3 x 9» is 36.
    The working is the exercise's own numbers and, of a product, the count of one of them
    up to that result.

    It is for the platform to judge. Passed over on the way to 36, the 27 is right and is
    not their answer: a number that only comes to the same (``check``) is none here. None on
    any doubt: two results, a count that ends in another number, one they ask, deny, suppose
    or change, or one beside a word that is not known here. A «perdón» before all of it is
    of the turn before. ``told`` is what the tutor said
    of the exercise, for what the result may count.

    A count of it and the result after it need not say it again: «3, 6, 9, 12, 15, 18, 21,
    son 21» is 21 for 6 × 3 (``_counted_to``)."""
    found = _ITEM.fullmatch(re.sub(r"[\s=?]+$", "", expression.strip()))
    if found is None:
        return None
    read = _read(_IS_IT_SO.sub(".", words), language)
    posed, text = _item(found), plain(read.text)
    if sorry := _TAKES_BACK_THE_LAST.match(text):
        text = " " * sorry.end() + text[sorry.end() :]
    operations = [item for item in read.items if item.operation]
    numbers = [item for item in read.items if not item.operation]
    beside = _outside(text, read.items)
    own = _numbers(posed.key)
    steps = own if set(re.findall(r"[-+*:/]", posed.key)) == {"*"} else set()
    said_again = any(_same(posed, item) for item in operations)
    counted = not operations and bool(steps) and _counted_to([n.value for n in numbers], steps)
    if (
        posed.value is None
        or not (said_again or counted)
        or "?" in text
        or "¿" in text
        or read.instead
        or _NOT_IT.search(beside)
        or denials.left_without(read.text) != read.text
        or equal_groups.of_others(beside)
        or equal_groups.takes_back(beside)
        or answers.mentions_quantity(beside, language)
        or any(item.value is None or _joined_before(text, item.start, language) for item in numbers)
    ):
        return None
    if not all(
        _same(posed, item) or (item.value is not None and _adds_groups(item, steps))
        for item in operations
    ):
        return None
    others = [item for item in numbers if item.value not in own]
    if counted:
        # What they say after the count, and not where they stop: «…, 18, 21».
        others = [item for item in numbers[1:] if item.value == numbers[-1].value][1:]
    if not others:
        return None
    result = others[-1]
    worth = result.value
    assert worth is not None
    way = [item.value for item in others if item.value != worth]
    counts = [step for step in steps if _counts_up(way, worth, step, own)]
    known = {stem(word) for word in re.findall(r"[a-z]+", plain(told))}
    if (way and not counts) or not all(
        _given_as_it_is(text, item, read.items, known, language)
        for item in others
        if item.value == worth
    ):
        return None
    if counted and not _says_it_is(text, result, known):
        return None
    before = [item for item in read.items if item.end <= result.start]
    if worth != posed.value and before:
        # A wrong answer costs a try, and a sum or a count may have been left half done:
        # «8 + 8 = 16», «8, 16». Said again after it, «son 16», it is their answer.
        last = before[-1]
        if last.operation:
            return result.shown if last.value == posed.value else None
        if any(last.value == worth - step for step in steps):
            return None
    return result.shown


def _says_it_is(text: str, result: _Item, things: Set[str]) -> bool:
    """Whether the number after a count is given as what it came to, «son 21», «21 puntos»,
    and the turn ends there. Said again alone, «3, 6, 9… 9…», they may be thinking."""
    before = _WORDS.findall(_PART_ENDS.split(text[: result.start])[-1])
    after = _WORDS.findall(text[result.end :])
    return (
        bool(_GIVES_A_RESULT.intersection(before)) or (bool(after) and stem(after[0]) in things)
    ) and all(
        word not in _GOES_ON_AFTER and (word in _BESIDE_A_RESULT or stem(word) in things)
        for word in after
    )


def _counted_to(said: Sequence[Fraction | None], steps: Set[Fraction]) -> bool:
    """Whether the numbers ``said`` are a count, by one of the ``steps`` or one by one, and
    then the number it comes to again: 3, 6, 9, 12 and 12."""
    first = said.index(said[-1]) if said else 0
    return (
        2 <= first < MAX_SAID_COUNT
        and set(said[first:]) == {said[-1]}
        and len(said) > first + 1
        and any(
            list(said[: first + 1]) == [step * times for times in range(1, first + 2)]
            for step in (*steps, Fraction(1))
        )
    )


def result_of_theirs(facts: Sequence[Fact], expression: str) -> Fact | None:
    """What a turn's facts give as the result of ``expression``, a problem the student
    brought: the last one told for it, or for an operation that comes to the same, as the
    sum its parts end in. Not a sum they went on from: in «8 + 8 = 16, 16 + 8 = 24,
    24 + 8 = 32. es 3 x 8» the 24 is a step on the way to 32."""
    worth, posed = answers.value(expression), _ITEM.fullmatch(expression.strip())
    if worth is None:
        return None
    for index in range(len(facts) - 1, -1, -1):
        fact = facts[index]
        given, of_it = answers.value(fact.said), _ITEM.fullmatch(fact.expression)
        if given is None or answers.value(fact.expression) != worth:
            continue
        itself = posed is not None and of_it is not None and _same(_item(posed), _item(of_it))
        if itself or not any(
            _kind(later.expression) == _kind(fact.expression) != ""
            and given in _numbers(later.expression)
            for later in facts[index + 1 :]
        ):
            return fact
    return None


def _outside(text: str, items: Sequence[_Item]) -> str:
    """``text`` without its operations and its numbers."""
    ends = [0, *(item.end for item in items)]
    starts = [*(item.start for item in items), len(text)]
    return " ; ".join(text[end:start] for end, start in zip(ends, starts, strict=True))


def _adds_groups(operation: _Item, steps: Set[Fraction]) -> bool:
    """Whether a sum adds up groups of a product: «8 + 8 + 8», «16 + 8»."""
    numbers = _numbers(operation.key)
    return set(re.findall(r"[-+*:/]", operation.key)) == {"+"} and any(
        step in numbers and all(number % step == 0 for number in numbers) for step in steps if step
    )


def _counts_up(
    way: Sequence[Fraction | None], worth: Fraction, step: Fraction, own: Set[Fraction]
) -> bool:
    """Whether ``way`` is what a count by ``step`` says before it comes to ``worth``, but for
    the exercise's ``own`` numbers."""
    if step <= 1 or worth % step or worth / step > MAX_SAID_COUNT:
        return False
    passed = [step * times for times in range(2, int(worth / step))]
    return list(way) == [number for number in passed if number not in own]


def _given_as_it_is(
    text: str,
    number: _Item,
    items: Sequence[_Item],
    counted: Set[str],
    language: str,
    also: Set[str] = frozenset(),
) -> bool:
    """Whether a number stands in its own part of the sentence alone, or with what it counts
    and what gives a result, or the words that may too (``also``)."""
    start = max((item.end for item in items if item.end <= number.start), default=0)
    then = next((item for item in items if item.start >= number.end), None)
    rest = text[number.end : then.start if then else len(text)]
    if _goes_on(text, number, language) or (
        then is not None and not then.operation and _PART_ENDS.search(rest) is None
    ):
        return False
    before, after = (
        _WORDS.findall(part)
        for part in (_PART_ENDS.split(text[start : number.start])[-1], _PART_ENDS.split(rest)[0])
    )
    while after and after[0] not in _BESIDE_A_RESULT and stem(after[0]) in counted:
        after.pop(0)
    return all(word in _BESIDE_A_RESULT or word in also for word in (*before, *after))


# An amount said in two parts is one number: «4 soles con 30», «4 con 30», "4 dollars and 30
# cents", «1 y 3/4». Not «4 soles y 30 figuritas».
_COINS = r"(?:sol(?:es)?|d[oó]lar(?:es)?|dollars?|euros?|pesos?)"
_PRICE = re.compile(
    rf"(?<![\w.,/])(?P<coins>\d+|un|one)\s+(?:con|{_COINS}(?:\s+con|\s+(?:y|and)"
    rf"(?=\s+\d\d\s+{_CENTS}\b))?)\s+(?P<cents>\d\d)(?![\w/]|[.,]\d)(?:\s+{_CENTS}\b)?",
    re.IGNORECASE,
)
_MIXED = re.compile(
    r"(?<![\w.,/])(?P<whole>\d+|uno?|one)\s+(?:(?:y|and)\s+)?(?P<over>\d+)/(?P<under>[1-9]\d*)"
    r"(?![\w/])",
    re.IGNORECASE,
)
# What makes a question one of prices, where «cuatro cuarenta» and 4:40 are 4,40. Not «el
# Equipo Sol».
_OF_PRICES = re.compile(
    rf"\bs/|\$|\d\s+(?:{_COINS}|{_CENTS})\b|\b(?:cuestan?|costs?|vuelto|precios?|prices?)\b",
    re.IGNORECASE,
)
_OF_HOURS = re.compile(r"\b(?:horas?|time|o['’]?clock)\b", re.IGNORECASE)
_WITH_A_COLON = re.compile(r"(?<![\w.,/:])(\d{1,3}):(\d\d)(?![\w/:]|[.,]\d)")
_PIECES = re.compile(r"\d+|[^\W\d_]+")
_SIGNS_BESIDE = re.compile(rf"\s*(?:{_OPERATOR}|[/.,]\d|\d)", re.IGNORECASE)
_BECAUSE = re.compile(r"\b(?:porque|because)\b", re.IGNORECASE)
_THEY_GOT = re.compile(rf"{_GOT}(?=\d)", re.IGNORECASE)
# What gives a number as the answer, and does not only stand before it as in «y 8».
_GIVES_IT = frozenset(
    "son es hay da dan dio sale salen salio seria serian igual total respuesta resultado entonces "
    "luego creo is s are re makes make gives equals answer got so then think".split()
)
# «la 3» is a question of the page, or the time.
_ARTICLES = frozenset("el la los las the de".split())
_OF_THEM_ALL = frozenset("they re both ambos ambas junto juntos junta juntas".split())
_UNITS = " soles dolares dollars euros metros centimetros meters kilos gramos litros horas minutos"


def _as_prices(text: str, language: str) -> str:
    """``text``, an answer about prices, with those said in two numbers as one: «cuatro
    cuarenta», «4 40» and 4:40 are 4,40. Not two that go on in a sum or in a list."""
    point = "," if language == "es" else "."
    text = _WITH_A_COLON.sub(rf"\1{point}\2", text)
    pieces = list(_PIECES.finditer(text))

    def number(at: int) -> tuple[int, int] | None:
        """The one that starts at a piece, in digits or in words, and the piece after it."""
        for end in range(min(at + 3, len(pieces)), at, -1):
            said = text[pieces[at].start() : pieces[end - 1].end()]
            value = int(said) if said.isdecimal() else answers.spoken_integer(said, language)
            if value is not None:
                return value, end
        return None

    at, written, kept = 0, "", 0
    while at < len(pieces):
        coins = number(at)
        cents = number(coins[1]) if coins and coins[1] < len(pieces) else None
        if coins is None or cents is None:
            at = coins[1] if coins else at + 1
            continue
        between = text[pieces[coins[1] - 1].end() : pieces[coins[1]].start()]
        end = pieces[cents[1] - 1].end()
        if between.isspace() and 9 < cents[0] < 100 and not _SIGNS_BESIDE.match(text, end):
            written += f"{text[kept : pieces[at].start()]}{coins[0]}{point}{cents[0]}"
            at, kept = cents[1], end
        else:
            at = coins[1]
    return written + text[kept:]


def _unverified_answer(
    words: str, facts: Sequence[Fact], tutors: Sequence[str], last: str, language: str
) -> str:
    """The result that a turn gives as its answer and is none of its ``facts``: the last one
    after its operations, or the one it starts with, before them. "" when there is none, and
    for a number that only goes with the rest («y llevo 1») or that they do not stand by.
    ``tutors`` are the tutor's lines and ``last`` what it said since their turn before, for
    what the result may count and for the words of its question, which may give it: «los dos
    cuestan 4,30»."""
    point = "," if language == "es" else "."
    in_two: dict[str, str] = {}

    def price(said: re.Match[str]) -> str:
        coins = said["coins"] if said["coins"].isdigit() else "1"
        return f"{coins}{point}{said['cents']}"

    def mixed(said: re.Match[str]) -> str:
        whole = int(said["whole"]) if said["whole"].isdigit() else 1
        under = int(said["under"])
        written = f"{whole * under + int(said['over'])}/{under}"
        in_two[written] = said[0]
        return written

    text = _THE_TWO.sub(r"\1", answers.in_digits(words, language)[0])
    told = "\n".join((*tutors, last))
    question, of_it = _last_question(told), answers.in_digits(last, language)[0]
    if not re.search(r"\d", of_it):
        # «¿Y cuánto es en total?», of what was told before.
        of_it = answers.in_digits(told, language)[0]
    if _OF_PRICES.search(of_it) and not _OF_HOURS.search(question):
        text = _as_prices(text, language)
    because = _BECAUSE.search(text) is not None
    text = _BECAUSE.sub(";", _IS_IT_SO.sub(".", re.sub(r"\b([Ss]/)(?=\d)", r"\1 ", text)))
    read = _read(_MIXED.sub(mixed, _PRICE.sub(price, text)), language)
    operations = [item for item in read.items if item.operation]
    if not operations:
        return ""
    # «sumo todo y me da 42»: what they got, whatever they say that they did.
    text = _THEY_GOT.sub(lambda got: ";" + "da ".rjust(len(got[0]) - 1), plain(read.text))
    # What they give for an operation, even for one that is not read whole.
    results = {
        number.start: number.value
        for operation, number in pairwise(read.items)
        if operation.operation and _GIVES.fullmatch(read.text, operation.end, number.start)
    }
    # «80 y 50 son 130»: a step too.
    together = {two.start("said") for two in _TOGETHER.finditer(read.text)}
    results |= {number.start: number.value for number in read.items if number.start in together}
    # «7 más 5 son 12, entonces 5»: the sum says that one too.
    known = {answers.value(fact.said) for fact in facts} | {*results.values()}
    known |= {operation.value for operation in operations}
    known.update(*(_numbers(operation.key) for operation in operations))
    counted = {stem(word) for word in _words_in(plain(told + _UNITS))}
    # By how they start, as «cuesta» asks for what «cuestan» gives.
    asks = {word[:4] for word in _words_in(plain(question)) if len(word) > 3}
    asked = {word for word in _words_in(text) if word[:4] in asks | {"cues", "cost"}}

    numbers = [item for item in read.items if not item.operation and item.start not in results]

    def given(number: _Item, alone: bool) -> bool:
        """``alone`` is whether it may be their answer with no word that gives it."""
        start = max((item.end for item in read.items if item.end <= number.start), default=0)
        before = _WORDS.findall(_PART_ENDS.split(text[start : number.start])[-1])
        return (
            (not (_GIVES_IT | asked).isdisjoint(before) or (alone and not before))
            and _ARTICLES.isdisjoint(before[-1:])
            and number.start not in read.instead
            and not equal_groups.takes_back(text[number.end :])
            and _given_as_it_is(text, number, read.items, counted, language, asked | _OF_THEM_ALL)
        )

    after = [number for number in numbers if number.start > operations[-1].start]
    # A count may go on: «8, 16».
    counts = len(after) > 1 and text[after[-2].end : after[-1].start].strip() == ","
    for number in reversed(after):
        if given(number, alone=not counts):
            return "" if number.value in known else in_two.get(number.key, number.shown)
    # «Son 35, porque 7 más 8 son 15». Not «3 cajas: 3 por 12 son 36».
    if numbers[:1] == list(read.items[:1]) and given(numbers[0], alone=because):
        number = numbers[0]
        if number.value not in known | numbers_said([told], language):
            return in_two.get(number.key, number.shown)
    return ""


def says_again(words: str, expression: str, language: str) -> bool:
    """Whether the learner's turn gives a result, right or wrong, for this very
    operation: «24 entre 8 es 3» is about 24 ÷ 8, whatever was asked since.
    Another one with its numbers, or that comes to the same, is not."""
    # "24 / 8" is a division, and in "1/2 + 1/4" none is.
    ways = (expression.strip(), re.sub(r"\s*/\s*", " ÷ ", expression.strip()))
    asked = [_item(way) for way in map(_ITEM.fullmatch, ways) if way is not None]
    checked = check(words, [], [], language)
    told = [_ITEM.fullmatch(fact.expression) for fact in (*checked.facts, *checked.unsure)]
    given = [_item(one) for one in told if one is not None]
    # Written out in steps it is in no fact (``_in_steps``).
    given += [operation for operation, _ in _read(words, language).given]
    return any(_same(one, other) for one in asked for other in given)


def reported(facts: Sequence[Fact]) -> list[dict[str, object]]:
    """The facts as the platform takes them with the learner's turn, for the
    review that writes the family's summary: an operation, the number they
    gave for it and whether it is right. One side of a chain of operations
    is no number, and is left out with anything too long."""
    return [
        {"expression": fact.expression, "said": fact.said, "right": fact.right}
        for fact in facts
        if _NUMBER_ALONE.fullmatch(fact.said)
        and len(fact.said) <= MAX_REPORTED_SAID_CHARS
        and 0 < len(fact.expression) <= MAX_REPORTED_EXPRESSION_CHARS
    ][:MAX_REPORTED]


def numbers_in(drawn: object) -> str:
    """The numbers a drawing has beside its texts: "8 ; 6", the values of bars."""
    if isinstance(drawn, bool) or drawn is None:
        return ""
    if isinstance(drawn, (int, float)):
        return str(drawn)
    if isinstance(drawn, Mapping):
        drawn = list(drawn.values())
    if not isinstance(drawn, (list, tuple)):
        return ""
    return " ; ".join(filter(None, map(numbers_in, drawn)))


def numbers_said(lines: Sequence[str], language: str) -> frozenset[Fraction]:
    """The numbers that ``lines`` say, in digits or in words."""
    return frozenset(
        number for line in lines for number in _numbers(answers.in_digits(line, language)[0])
    )


def _numbers(text: str) -> set[Fraction]:
    values = (answers.value("".join(number.split())) for number in _NUMBERS.findall(text))
    return {value for value in values if value is not None}


def brought(expression: str, said: Sequence[tuple[bool, str]], language: str) -> bool:
    """Whether an operation the tutor is about to pose belongs to a problem
    the learner brought. ``said`` is the recent conversation in order: whether
    the learner said it, and what was said, posed or put on the screen.

    It does when the learner wrote it before the tutor did; when one line of
    theirs has all its numbers before one of the tutor's has (a story); when
    every number in it is one of their own arithmetic (the operations they
    wrote and the results they gave); or when it shares a number with an
    operation they wrote first: a step of their problem that the tutor asks.
    An exercise the tutor made up and they only said again is none of these.

    The platform says whether an answer to a brought problem is right, where
    the first exercises on a skill only find the level."""
    found = _ITEM.fullmatch(re.sub(r"[\s=?]+$", "", expression.strip()))
    if found is None or found["operation"] is None:
        return False
    posed = _item(found)
    numbers = _numbers(posed.key)
    first: dict[str, bool] = {}
    story: bool | None = None
    theirs_all: set[Fraction] = set()
    for theirs, words in said:
        read = _read(words, language)
        operations = [item for item in read.items if item.operation]
        for item in operations:
            first.setdefault(item.key, theirs)
        told = _numbers(read.text)
        if story is None and len(numbers) > 1 and numbers <= told:
            story = theirs
        # Their own arithmetic, not an exercise of the tutor's said again.
        if theirs and operations and all(first[item.key] for item in operations):
            theirs_all |= told
    problem = set().union(*(_numbers(key) for key, theirs in first.items() if theirs))
    step = bool(numbers & problem)
    if posed.key in first:
        return first[posed.key] or step
    return bool(story) or (bool(numbers) and numbers <= theirs_all) or step
