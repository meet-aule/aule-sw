"""A table and the chart of bars up, taken one for the other.

A student was reading a chart bar by bar, and the tutor called it «la tabla». The reply
was held for a table that the screen did not show (``backing``), the model was told to
draw one, and a table of the same numbers took the chart's place: it gave away every bar
still to be read, and left none to hold the next answer to (``bars``).

So «la tabla», over a chart, is the chart (``is_the_chart``), and a table with nothing
but the chart's own numbers does not go up over it (``refusal``). The student may ask
for one, or take the tutor's offer (``wanted``); and one with a gap to fill, or with
anything that the chart does not have, is an exercise of its own. A doubt draws it.

A table made of the chart's bars (``comes_from``) may then be up while the tutor asks for
a bar that only the chart has, and the student has nowhere to read it: that chart is the
one to put back (``asks_past_it``).

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Mapping, Sequence
from fractions import Fraction
from itertools import takewhile
from typing import NamedTuple

from . import amounts, answers, asking, bars
from .closing import SENTENCE, plain

# Not the times tables: «la tabla del 7», "the table of 7".
_TABLE = re.compile(r"\b(?:tabl(?:it)?as?|tables?)\b(?! (?:de multiplicar|del? (?:la? )?\d|of \d))")
_THE = re.compile(r"\b(?:la|esta|the|this) $")
# --- «la tabla», said of the chart ----------------------------------------------------

# It tells of a table drawn now, or of what a chart has none of.
_A_REAL_ONE = re.compile(
    r"\b(?:aqui|aca|ahi|here(?:'s)?|nuev[oa]|new|hice|puse|arme|dibuj[eo]|muestro|made|drew|drawn"
    r"|filas?|celdas?|casillas?|rows?|cells?|(?:complet|llen|rellen)\w+|complete|fill)\b"
)
# What it is a table of: «la tabla de precios».
_OF_WHAT = re.compile(r"^ (?:de|del|of) (?:(?:la|las|los|el|the) )?([^\W\d_]+)")


def words_of(drawn: Mapping[str, object] | None) -> frozenset[str]:
    """What a chart of bars says in words, by their stems: its title, the names under
    its bars and its groups. Nothing for any other drawing."""
    up = bars.of(drawn)
    if drawn is None or not up:
        return frozenset()
    told = [str(drawn.get("title") or ""), *(f"{bar.label} {bar.series}" for bar in up)]
    return frozenset(answers.stem(word) for word in _words(" ".join(told)))


def is_the_chart(
    sentence: str, drawn: Mapping[str, object] | None, language: str, *, refused: bool = False
) -> bool:
    """Whether the table a sentence of the tutor's speaks of is the chart up: it is «la
    tabla» and no other, with no number nor subject that the chart does not have. Once
    a table of the chart's own numbers is ``refused``, so is any that it speaks of."""
    text = plain(sentence)
    named, own = list(_TABLE.finditer(text)), words_of(drawn)
    if drawn is None or not own or not named or (not refused and _A_REAL_ONE.search(text)):
        return False
    for table in named:
        what = _OF_WHAT.search(text[table.end() :])
        if what and answers.stem(what[1]) not in own:
            return False
        if not refused and not _THE.search(text[: table.start()]):
            return False
    return not amounts.up(drawn, language).told(text, language, as_written=True).new


def without_it(sentence: str) -> str:
    """A sentence, in plain words, without the table it names."""
    return _TABLE.sub(" ", plain(sentence))


# --- a table the student wants --------------------------------------------------------

_MAKES = re.compile(
    r"\b(?:haz|hag|hac|pon|pas[ae]|dibuj|muestr|mostr|ensen|arm[ae]|cambi|convi|escrib|orden"
    r"|organi|quier|quisier|prefier|necesit|dame|ver\b|usa|make|put|draw|show|give|turn|change"
    r"|write|use|want|like|need|prefer|see\b)"
)
_NOT_WANTED = re.compile(
    r"\b(?:no (?:quier|hag|pong|dibuj|necesit|me (?:hag|pong|d[ae]))|sin\b|don['’]?t|do not"
    r"|without)|\b(?:no|not|es|is|isn['’]?t)(?: (?:una|a))? $"
)
_READS_IT = re.compile(r"^ (?:dice|marca|tiene|muestra|pone|says|shows|has)\b")
_CLAUSE = re.compile(r"[.!?…¿¡,;:]")
_NO = re.compile(r"\W*(?:no|nop|nope|mejor no)\b")


def wanted(said: Sequence[tuple[bool, str]], words: str) -> bool:
    """Whether the student wants a table: they asked for one since the chart went up, or
    did not say no to the one the tutor has just offered. ``said`` is what was said since
    then, in order, whether the student said it and the words; ``words``, their turn."""
    if any(_asks_for_one(line) for line in (words, *(line for own, line in said if own))):
        return True
    lines = list(said)
    while lines and lines[-1][0]:
        lines.pop()
    offered = False
    while lines and not lines[-1][0]:
        offered = offered or _offers_one(lines.pop()[1])
    return offered and not _NO.match(plain(words))


def brings_one(line: str, language: str) -> bool:
    """Whether the student's words are of a problem that has a table: they name it and give
    its numbers, three at least. Not «quiero practicar tablas y gráficos»."""
    text = plain(line)
    given = set(_NUMBER.findall(answers.in_digits(text, language)[0]))
    return _TABLE.search(text) is not None and len(given) > 2


def _asks_for_one(line: str) -> bool:
    """Whether the student's words ask for a table: «ponlo en una tabla», «¿y la tabla?».
    Not «en la tabla dice 4», said of what is up."""
    for clause in _CLAUSE.split(plain(line)):
        for table in _TABLE.finditer(clause):
            before, after = clause[: table.start()], clause[table.end() :]
            if _NOT_WANTED.search(before):
                continue
            alone = len(clause.split()) < 5 and not re.search(r"\b(?:en|in|de|of) \w+ $", before)
            if (
                _THE.search(before) is None
                or _MAKES.search(before)
                or (alone and not _READS_IT.search(after))
            ):
                return True
    return False


def _offers_one(line: str) -> bool:
    return any(
        asking.asks(sentence)
        and any(
            _THE.search(plain(sentence)[: table.start()]) is None
            for table in _TABLE.finditer(plain(sentence))
        )
        for sentence in SENTENCE.findall(line)
    )


# --- a table of the chart's own numbers -----------------------------------------------

_NUMBER = re.compile(r"\d+(?:[.,]\d+)?")
# Worked out of the bars, they give away no less than the bars do.
_WORKED_OUT = re.compile(
    r"\b(?:total(?:es)?|sumas?|diferencias?|juntos|ambos|sum|difference|both)\b"
)
_REFUSED = (
    "Not drawn: this table only has the numbers of the chart that the student is looking at, and "
    "it would take the chart's place and tell them every bar. Go on with the chart, and call it a "
    "chart. If the student asked for a table, send it again as it is; if the idea is yours, offer "
    "it first."
)


def refusal(drawn: Mapping[str, object], up: Mapping[str, object] | None) -> str:
    """The tool's answer to a table that would take the place of the chart ``up`` and has
    nothing that the chart does not. "" to draw it."""
    return _REFUSED if _only_tells(drawn, up) else ""


class _Told(NamedTuple):
    """What a table tells of a chart: the bars it gives the number of, how many of its
    numbers are of none, and whether it has a cell to fill."""

    given: frozenset[bars.Bar]
    others: int
    gaps: bool


def _only_tells(table: Mapping[str, object], up: Mapping[str, object] | None) -> bool:
    """Whether every number of a table is of a bar of the chart, and in its place: two at
    least, with no gap. A total beside them changes nothing."""
    told = None if "respond" in table else _told(table, up)
    return told is not None and len(told.given) > 1 and not (told.others or told.gaps)


def _told(table: Mapping[str, object], up: Mapping[str, object] | None) -> _Told | None:
    """What a table tells of the chart ``up``; None when either is something else."""
    chart, headers, cells = bars.of(up), table.get("headers"), table.get("cells")
    if table.get("kind") != "table" or not chart:
        return None
    if not isinstance(headers, list) or not isinstance(cells, list):
        return None
    title, given, others, gaps = str(table.get("title") or ""), set(), 0, False
    names = {name for bar in chart for name in (bar.label, bar.series) if name}
    for row in cells:
        if not isinstance(row, list) or len(row) != len(headers):
            return None
        texts = [str(cell) for cell in row]
        gaps = gaps or not all(re.search(r"\w", text) for text in texts)
        values = {
            at: number
            for at, text in enumerate(texts)
            if text not in names and (number := _value(text)) is not None
        }
        beside = [text for at, text in enumerate(texts) if at not in values]
        for at, number in values.items():
            told = [*beside, str(headers[at])]
            of_it = _bars_told(chart, told, title)
            if any(bar.value == number for bar in of_it):
                given.update(bar for bar in of_it if bar.value == number)
            elif of_it or not _WORKED_OUT.search(plain(" ".join(told))):
                others += 1
    return _Told(frozenset(given), others, gaps)


def _bars_told(chart: Sequence[bars.Bar], told: Sequence[str], title: str) -> list[bars.Bar]:
    """The bars that the names beside a number, and over it, may be of. The group may be
    in the title alone."""
    found = [bar for bar in chart if any(_names(text, bar.label) for text in told)]
    for texts in (told, [title]):
        of_group = [bar for bar in found if any(_names(text, bar.series) for text in texts)]
        if of_group:
            return of_group
    return [bar for bar in found if not bar.series]


def _names(text: str, name: str) -> bool:
    """Whether a text of the table is that name of the chart, or has it: «Lun» for
    «Lunes», «Sol» for «Grupo Sol», «Tapas del Grupo Sol»."""
    said, its = _words(text), _words(name)
    if not said or not its:
        return False
    short = len(said) == 1 and len(said[0]) > 2 and any(one.startswith(said[0]) for one in its)
    return short or set(its) <= set(said)


def _value(text: str) -> Fraction | None:
    """The one number of a cell, «4», «cuatro» or «4 tapas»; None for any other text."""
    read = answers.in_digits(plain(text), "es")[0]
    found = _NUMBER.findall(re.sub(r"(?<=\d)[\s\u00a0](?=\d{3}\b)", "", read))
    return Fraction(found[0].replace(",", ".")) if len(found) == 1 else None


def _words(text: str) -> list[str]:
    return re.findall(r"[^\W_]+", plain(text))


# --- a bar asked that the table does not have -----------------------------------------


def comes_from(table: Mapping[str, object], chart: Mapping[str, object] | None) -> bool:
    """Whether a table is made of the bars of a chart, with cells to fill or none: most of
    its numbers are theirs, or, with no number yet, it names what the chart is of."""
    told = _told(table, chart)
    if told is None or chart is None:
        return False
    if told.given or told.others:
        return len(told.given) > told.others
    of_it = {str(chart.get("title") or ""), *(bar.series for bar in bars.of(chart))} - {""}
    return any(_names(text, name) for text in _texts(table) for name in of_it)


_CHART = re.compile(r"\b(?:grafic[oa]s?|barras?|charts?|graphs?|bars?)\b")
# What is asked for is a cell of the table, or one more row of it.
_FILLS = re.compile(
    r"\b(?:(?:agreg|anad|complet|(?:re)?llen)(?:[ae]s?|[aei]r|[ae]l[oa]s?|[ae]mos|ue(?:s|mos)?)"
    r"|pon(?! atencion)(?:es|er|gas?|gamos|drias?|l[aeo]s?)?|van? en"
    r"|(?:en|a|de|con) (?:tu|la|esta|esa) (?:tabla|fila|casilla|celda)"
    r"|(?:una|otra|la) fila|(?:continu|sig|segu)\w* (?:la|tu|esta) tabla"
    r"|fill|complete|put(?! together)|goes in|(?:a|another|the) row"
    r"|(?:in|to|into|on|with|continue) (?:your|the|this) (?:table|row|cell))\b"
)
# «¿Cuántos días hay entre el lunes y el miércoles?»
_COUNTS_NAMES = re.compile(
    r"\b(?:cuant[oa]s|how many) (?:dias|meses|semanas|anos|grupos|equipos|days|months|weeks"
    r"|years|groups|teams)\b"
)
_LOOK_AT = re.compile(r"\b(?:mir(?:a|e|emos)|observ(?:a|e|emos)|fij(?:ate|emonos) en|look at)\b")
_SMALL = frozenset(
    "y e o a al el la los las en de del que cual quien ahora fue es mas menos dia mes barra barras "
    "and or on in of for the at what which who they about now was is did more less fewer day month "
    "bar bars".split()
)


def asks_past_it(
    said: str,
    table: Mapping[str, object],
    chart: Mapping[str, object],
    language: str,
    *,
    over: Sequence[tuple[bool, str]] = (),
    before: str = "",
) -> bool:
    """Whether a reply asks for a bar of the ``chart`` that the ``table`` made of it does
    not have: it names one («ahora mira el miércoles»), and asks for its value, asks of it
    what it had asked of another (``before``, the tutor's last line), or sends the student
    to look at it. ``over`` is what was said since the table went up, as ``bars.sought``
    takes it. Not a story of the same day, nor a row to add to the table, unless they are
    to read it on the chart. A doubt leaves the table."""
    up = bars.of(chart)
    off, lacks = _lacks(table, chart)
    names = [words for one in lacks if len("".join(words := _words(one))) > 1]

    def named(words: Sequence[str]) -> bool:
        return any(set(name) <= set(words) for name in names)

    sentences = SENTENCE.findall(said)
    first = next((at for at, one in enumerate(sentences) if named(_words(one))), None)
    if first is None:
        return False
    near = sentences[first:]
    text = plain(" ".join(near))
    if (_FILLS.search(text) and not _CHART.search(text)) or _COUNTS_NAMES.search(text):
        return False
    # A problem that tells the numbers of those days itself is worked out without the chart.
    told = [
        bar for one in near for read in bars.readings(one, chart, language) for bar in read.bars
    ]
    given = [_words(name) for bar in told for name in (bar.label, bar.series)]
    names = [name for name in names if name not in given]
    if not named(_words(text)):
        return False
    lines = [*over, (False, said)]
    if (asked := bars.sought(lines, chart, language)) is not None:
        return not set(asked.bars).isdisjoint(off)
    if not bars.as_drawn(lines, chart, language, of_one=False):
        return False
    known = _SMALL.union(*(_words(f"{bar.label} {bar.series}") for bar in up))
    for sentence in near:
        read = plain(sentence)
        for look in _LOOK_AT.finditer(read):
            if named(list(takewhile(known.__contains__, _words(read[look.end() :])))):
                return True
    question = next((_words(one) for one in reversed(near) if asking.asks(one)), [])
    counted = words_of(chart)
    return named(question) and all(
        word in known or word in _words(before) or answers.stem(word) in counted
        for word in question
    )


# «Mira el gráfico y dime cuántas…», "Look at the chart: how many…?".
_SENT_TO_IT = re.compile(
    r"\b(?:(?:mira|observa|fíjate en) (?:el gráfico|la gráfica)|look at the (?:chart|graph))"
    r"(?: (?:y|and) |: ?)(\W*\w)",
    re.IGNORECASE,
)


def asked_without_it(
    said: str,
    table: Mapping[str, object],
    chart: Mapping[str, object],
    language: str,
    over: Sequence[tuple[bool, str]] = (),
) -> str:
    """A reply that sends the student to the ``chart`` to fill a cell of the ``table`` up,
    without sending them there: «dime cuántas juntó el martes». "" for any other, as one
    whose question the table does not have."""
    found = _SENT_TO_IT.search(said)
    asked = bars.sought([*over, (False, said)], chart, language) if found else None
    if found is None or asked is None:
        return ""
    if not set(asked.bars).isdisjoint(_lacks(table, chart)[0]):
        return ""
    first = found[1].upper() if found.group()[0].isupper() else found[1]
    return said[: found.start()] + first + said[found.end() :]


def _lacks(
    table: Mapping[str, object], chart: Mapping[str, object]
) -> tuple[frozenset[bars.Bar], set[str]]:
    """The bars of a chart that a table made of it does not have, and the names of theirs
    that it does not say."""
    up, texts = bars.of(chart), _texts(table)

    def there(name: str) -> bool:
        return any(_names(text, name) for text in texts)

    groups = {bar.series for bar in up if bar.series}
    # A table of one group may not say which.
    others = {one for one in groups if not there(one)} if any(map(there, groups)) else set()
    off = frozenset(bar for bar in up if not there(bar.label) or bar.series in others)
    return off, {bar.label for bar in off if not there(bar.label)} | others


def _texts(table: Mapping[str, object]) -> list[str]:
    """What a table says, each text apart: its title, its headers and its cells."""
    headers, cells = table.get("headers"), table.get("cells")
    rows = [headers, *(cells if isinstance(cells, list) else [])]
    told = [str(one) for row in rows if isinstance(row, list) for one in row]
    return [str(table.get("title") or ""), *told]
