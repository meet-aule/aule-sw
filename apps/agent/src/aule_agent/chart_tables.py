"""A table and the chart of bars up, taken one for the other.

A student was reading a chart bar by bar, and the tutor called it «la tabla». The reply
was held for a table that the screen did not show (``backing``), the model was told to
draw one, and a table of the same numbers took the chart's place: it gave away every bar
still to be read, and left none to hold the next answer to (``bars``).

So «la tabla», over a chart, is the chart (``is_the_chart``), and a table with nothing
but the chart's own numbers does not go up over it (``refusal``). The student may ask
for one, or take the tutor's offer (``wanted``); and one with a gap to fill, or with
anything that the chart does not have, is an exercise of its own. A doubt draws it.

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Mapping, Sequence
from fractions import Fraction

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


def _only_tells(table: Mapping[str, object], up: Mapping[str, object] | None) -> bool:
    """Whether every number of a table is of a bar of the chart, and in its place: two at
    least, with no gap. A total beside them changes nothing."""
    chart, headers, cells = bars.of(up), table.get("headers"), table.get("cells")
    if table.get("kind") != "table" or "respond" in table or not chart:
        return False
    if not isinstance(headers, list) or not isinstance(cells, list):
        return False
    title, given = str(table.get("title") or ""), set()
    names = {name for bar in chart for name in (bar.label, bar.series) if name}
    for row in cells:
        if not isinstance(row, list) or len(row) != len(headers):
            return False
        texts = [str(cell) for cell in row]
        if not all(re.search(r"\w", text) for text in texts):
            return False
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
                return False
    return len(given) > 1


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
