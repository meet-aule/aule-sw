"""The product that a drawing of equal groups asks: «¿Cuántos puntos hay en total?» under 6
rows of 3 dots is 6 × 3.

The drawing has both numbers, and the tutor's words may say one of them or none. It is read
only when the question can be of nothing but all that is drawn: nothing covered, taken away or
coloured, no row alone, and no number in the words that is not where the drawing has it. With
any doubt there is none, for what is posed judges the student's answer.

Pure: no IO, and nothing here logs.
"""

import re
from collections import Counter
from collections.abc import Mapping, Sequence
from typing import Any

from . import answers, asking, depiction, equal_groups
from .closing import plain

# What dots and plain counters are called.
_NAMES = {
    "es": "puntos puntitos fichas circulos circulitos bolitas contadores",
    "en": "dots points counters circles chips",
}
# Where the question may say that they are.
_WHERE = frozenset(
    "dibujo pantalla imagen figura arreglo aqui ahi alli ves vemos puedes ver este esta "
    "drawing screen picture figure array here there see can this on".split()
)
# With one of these it may be of some of them only.
_OF_SOME = re.compile(
    r"\b(?:solo|sin|tap\w+|cubr\w+|cubiert\w+|escond\w+|ocult\w+|borr\w+|tach\w+|marc\w+|pint\w+|"
    r"encerr\w+|primer\w*|segund\w*|tercer\w*|ultim\w+|arriba|abajo|izquierda|derecha|medio|"
    r"roj\w+|azul\w*|verdes?|amarill\w+|blanc\w+|negr\w+|"
    r"only|without|cover\w*|hid\w*|cross\w*|circled|shaded|first|second|third|last|top|bottom|"
    r"left|right|middle|red|blue|green|yellow|white|black)\b"
)
# What each of them stands for: «cada punto es una silla», "each dot is a chair".
_STANDS_FOR = re.compile(
    r"\b(?:puntos?|fichas?|circulos?|dots?|counters?|circles?) "
    r"(?:es|son|representan?|is|are|stands? for) (?:(?:un|una|unos|unas|a|an) )?(?P<thing>[a-z]+)"
)
_ONE_OF_THEM = frozenset("cada por each every per".split())
_HOLDING = frozenset("de con of with".split())
_THE_DRAWING = re.compile(
    r"\b(?:(?:el|este|ese|del|al) dibujo|pantalla|imagen|figura|arreglo|"
    r"(?:the|this|my) drawing|screen|picture|figure|array)\b"
)
# What is in them, as the tutor tells it: «6 filas de sillas», «3 sillas en cada fila».
_IN_THEM = re.compile(
    r"\b(?:(?:filas|hileras|columnas|grupos|rows|columns|groups) (?:de|of)|\d+) "
    r"(?!(?:filas?|hileras?|columnas?|grupos?|rows?|columns?|groups?)\b)(?P<thing>[a-z]{4,})"
)
_COLUMNS = re.compile(r"(?:columnas?|columns?)")
_ROWS = re.compile(r"(?:filas?|hileras?|rows?)")
_NUMBERS = re.compile(r"\d+(?:[.,/]\d+)*")


def product(drawing: Mapping[str, object] | None) -> tuple[int, int] | None:
    """How many groups are drawn and how many are in each: the rows and the columns of an
    array of dots, or counters in groups all alike. None for any other drawing, and with a
    single group or one in each."""
    many: object = None
    size: object = None
    if drawing is not None and drawing.get("kind") == "dot_array":
        many, size = drawing.get("rows"), drawing.get("columns")
    elif (groups := _groups(drawing)) and len(set(groups)) == 1:
        many, size = len(groups), groups[0][0]
    if type(many) is not int or type(size) is not int or min(many, size) < 2:
        return None
    return many, size


def total(drawing: Mapping[str, object] | None) -> int | None:
    """How many dots or counters are drawn, None for any other drawing."""
    if drawing is not None and drawing.get("kind") == "dot_array":
        rows, columns = drawing.get("rows"), drawing.get("columns")
        return rows * columns if type(rows) is int and type(columns) is int else None
    groups = _groups(drawing)
    return sum(count for count, _ in groups) if groups else None


def has_them(drawn: tuple[int, int], told: tuple[int, int]) -> bool:
    """Whether a drawing of the groups ``drawn`` shows as many as those ``told``, however they
    are put: 2 groups of 12, for 4 boxes of 6."""
    return drawn[0] * drawn[1] == told[0] * told[1]


def has_part(drawn: tuple[int, int], told: tuple[int, int]) -> bool:
    """Whether the groups ``told`` may be some of those ``drawn``: 2 rows of 7, or 4 rows of 5,
    with 4 rows of 7 up."""
    common = Counter(drawn) & Counter(told)
    return common.total() == 1 and sum(told) < sum(drawn)


def put(told: equal_groups.Told, over: Mapping[str, object] | None) -> dict[str, Any] | None:
    """The drawing of the groups ``told`` in the place of ``over``, one of other groups, and as
    it has them: rows of dots, or counters apart. None over anything else."""
    if over is None or product(over) is None:
        return None
    many, size = told.many, told.size
    if _COLUMNS.fullmatch(told.group):
        return {"kind": "dot_array", "rows": size, "columns": many}
    if over.get("kind") == "counters" and not _ROWS.fullmatch(told.group):
        return {"kind": "counters", "groups": [{"count": size} for _ in range(many)]}
    return {"kind": "dot_array", "rows": many, "columns": size}


def _groups(drawing: Mapping[str, object] | None) -> list[tuple[int, str]]:
    """The counters of each group and how they are filled."""
    groups = drawing.get("groups") if drawing is not None else None
    if drawing is None or drawing.get("kind") != "counters" or not isinstance(groups, list):
        return []
    found = [each for each in groups if isinstance(each, Mapping)]
    return [
        (count, str(each.get("fill", "solid")))
        for each in found
        if type(count := each.get("count")) is int
    ]


def asked(reply: str, drawing: Mapping[str, object] | None, language: str) -> str | None:
    """The product, "6 × 3", of all that is drawn, when that is what a ``reply`` of the
    tutor's ends by asking. What was said before is another matter when it is the end of the
    exercise before (``equal_groups.is_over``)."""
    drawn, split = product(drawing), equal_groups.question_of(reply, language)
    if drawn is None or drawing is None or split is None:
        return None
    sentences, question, after = split
    counts = equal_groups.asked_of(question, language)
    if counts is None:
        return None
    lead, words = counts
    own = Counter(map(str, drawn))
    start = len(sentences)
    while start and not Counter(_NUMBERS.findall(sentences[start - 1])) - own:
        start -= 1
    before, told = "".join(sentences[:start]), "".join(sentences[start:])
    said = f"{told} {question} {after}"
    if (
        Counter(_NUMBERS.findall(said)) - own
        or answers.mentions_quantity(re.sub(r"\d+", " ", said), language)
        or not equal_groups.is_plain(said)
        or equal_groups.tells_wrong(told)
        or _OF_SOME.search(said)
        or any(map(asking.asks, sentences[start:]))
        or not _as_drawn(said, drawn, language)
        or not _all_of_them(words, f"{told} {lead}", drawing, language)
        or not equal_groups.is_over(before, f"{told}{question}", reply, language)
    ):
        return None
    return f"{drawn[0]} × {drawn[1]}"


def _as_drawn(said: str, drawn: tuple[int, int], language: str) -> bool:
    """Whether the groups that the words name are the drawn ones, each number with its own,
    and never one of them alone: with 6 rows of 3 drawn, neither «3 filas» nor «una fila»,
    nor «cada fila tiene 6 puntos», nor a number that is of no group, «van 3»."""
    for sentence in re.split(r"[.!?\n]", said):
        words = re.findall(r"[a-z]+|\d+", sentence)
        groups = [at for at, word in enumerate(words) if equal_groups.is_group(word, language)]
        for at in groups:
            before = words[at - 1] if at else ""
            if not (before.isdigit() or words[at].endswith("s") or before in _ONE_OF_THEM):
                return False
        for at, word in enumerate(words):
            if not word.isdigit():
                continue
            if of_groups := at + 1 in groups:
                group = words[at + 1]
            elif groups and (_ONE_OF_THEM & set(words) or words[at - 1] in _HOLDING):
                group = words[max((g for g in groups if g < at), default=groups[0])]
            else:
                return False
            if int(word) != drawn[1 if (_COLUMNS.fullmatch(group) is None) != of_groups else 0]:
                return False
    return True


def _all_of_them(
    words: Sequence[str], told: str, drawing: Mapping[str, object], language: str
) -> bool:
    """Whether the ``words`` of the question, from what it counts on, are of all that is
    drawn: by its name, by that of what its title or the tutor says it is, or by none when
    the tutor speaks of it or of the drawing. Not by none beside a group: «mira las filas de
    puntos. ¿cuántas hay?» is of the rows."""
    counted, *others = words
    if not all(equal_groups.says_no_more(word) or word in _WHERE for word in others):
        return False
    pictured = depiction.pictured(str(drawing.get("kind")), drawing, language)
    if pictured is None:
        names = _NAMES[language].split()
    else:
        names = (pictured.es if language == "es" else pictured.en).split("|")
    names += re.findall(r"[a-z]{4,}", plain(str(drawing.get("title", ""))))[:1]
    names += [found["thing"] for found in _STANDS_FOR.finditer(told)]
    names += [found["thing"] for found in _IN_THEM.finditer(told)]
    drawn = {answers.stem(name) for name in names}
    if equal_groups.says_no_more(counted) or counted in _WHERE:
        spoken = f"{told} {' '.join(words)}"
        said = re.findall(r"[a-z]+", spoken)
        return not any(equal_groups.is_group(word, language) for word in said) and (
            _THE_DRAWING.search(spoken) is not None
            or any(answers.stem(word) in drawn for word in said)
        )
    return answers.stem(counted) in drawn


def is_theirs(drawing: Mapping[str, object] | None, said: Sequence[str], language: str) -> bool:
    """Whether the student, who ``said`` these lines before the ``drawing``, told what it
    draws: its two numbers, and of a group."""
    drawn = product(drawing)
    return drawn is not None and equal_groups.told_together(
        Counter(map(str, drawn)), said, language
    )
