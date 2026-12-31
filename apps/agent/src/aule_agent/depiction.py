"""The examples a drawing can stand for, in the learner's language.

The tutor can explain a fraction with either bars or circles. Choosing the
shape at draw time preserves the numbers. When only the reply names the
object, backing checks that reply against the confirmed drawing instead.

Counters can picture what is counted: an icon, or a title that names it.
Balls counted over a picture of apples are another drawing (AUL-52: the
student changed the apples for balls, and the board kept the apples).

What a student asks to see is read here too (``wanted``): one amount as they
said it, or one object to count, that the drawing up does not show. The tutor
then draws it before it speaks of it. Two questions are kept apart. Whether
the drawing already up shows an amount (``holds``): only a drawing of
fractions can, by its value. And whether a drawing made for the request shows
it (``shows``): one of fractions by its value, while a number line, a
rectangle or counters may show it their own way and are never refused.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from fractions import Fraction
from typing import Literal

from . import answers, board, colours, plot
from .closing import SENTENCE, plain

# Both a complete visual and the scene a screen acknowledges for it.
FIGURES = {
    "fraction_circle": "a circle cut in equal slices",
    "circles": "a circle cut in equal slices",
    "fraction_bars": "a bar cut in equal parts",
    "bars": "a bar cut in equal parts",
    "rectangle": "a rectangle",
    "clock": "a clock",
}


def _where(text: str, es: str, en: str, language: str | None) -> list[int]:
    """Where ``text``, read with ``plain``, says one of the words: in the
    session's language, or in either when None. In Spanish “pie” is a foot."""
    words = {"es": (es,), "en": (en,)}.get(language or "", (es, en))
    return sorted(
        found.start() for pattern in words for found in re.finditer(rf"\b(?:{pattern})\b", text)
    )


@dataclass(frozen=True)
class Thing:
    """One type of object, its names, and the drawings that can represent it."""

    name: str
    es: str
    en: str
    draw: Literal["fraction_circle", "fraction_bars", "clock"]
    scenes: frozenset[Literal["circles", "bars", "rectangle"]]

    def named_in(self, text: str, language: str | None) -> bool:
        return bool(_where(text, self.es, self.en, language))

    def fits(self, kind: str) -> bool:
        return kind == self.draw or kind in self.scenes


ROUND = Thing(
    name="a round example such as a pizza or a cake",
    es=r"pizzas?|tortas?|pastel(?:es)?|queques?|tartas?|circulos?",
    en=r"pizzas?|cakes?|pies?(?! charts?\b)|circles?",
    draw="fraction_circle",
    scenes=frozenset({"circles"}),
)
LONG = Thing(
    name="a strip such as a chocolate bar or a ribbon",
    # A bar chart or bar model is a different drawing. “Tira” can also be a verb.
    es=r"cintas?|liston(?:es)?|cuerdas?|tiras? de papel|(?:la|las|una|esta) tiras?"
    r"|(?<!\bgrafic[oa] de )(?<!\bgrafic[oa]s de )(?<!\bmodelo de )barras?"
    r"|chocolates?",
    en=r"ribbons?|ropes?|strips?|bars?(?! (?:chart|graph|model)s?\b)|chocolate",
    draw="fraction_bars",
    scenes=frozenset({"bars", "rectangle"}),
)
CLOCK = Thing(
    name="a clock",
    es=r"reloj(?:es)?",
    en=r"clocks?",
    draw="clock",
    scenes=frozenset(),
)
THINGS = (ROUND, LONG, CLOCK)


def named(words: str, language: str | None = None) -> tuple[Thing, ...]:
    # The flavour of a cake does not also name a chocolate bar.
    text = re.sub(r"\bchocolate (?=(?:cake|pie)s?\b)", "", plain(words))
    text = re.sub(r"\b(tortas?|pastel(?:es)?|queques?|tartas?) de chocolate\b", r"\1", text)
    return tuple(thing for thing in THINGS if thing.named_in(text, language))


def example(words: str, previous: str, language: str) -> Thing | None:
    """The learner can change the example. Only a single shape is decisive."""
    things = named(words, language) or named(previous, language)
    return things[0] if len(things) == 1 else None


def compares_shapes(words: str, language: str | None, showing: str | None) -> bool:
    """A spoken comparison can name both shapes while only one is drawn."""
    return (
        showing is not None
        and (ROUND.fits(showing) or LONG.fits(showing))
        and named(words, language) == (ROUND, LONG)
    )


def unfit(words: str, language: str | None, showing: str | None) -> Thing | None:
    """A drawing of a specific shape can contradict the example. A diagram,
    plain text or a comparison that also names the drawing is inconclusive."""
    if showing is None or showing not in FIGURES:
        return None
    things = named(words, language)
    if not things or any(thing.fits(showing) for thing in things):
        return None
    return things[0]


def note(thing: Thing, showing: str, *, draws: bool) -> str:
    """Only the kind of drawing goes in the retry, never the learner's words."""
    told = f"Your reply names {thing.name}, while the screen shows {FIGURES[showing]}."
    if draws:
        return (
            f"{told} Draw it now with show(kind={thing.draw}) using the values discussed. "
            "Then speak about that drawing."
        )
    return f"{told} Describe what is already drawn, using its shape and values."


@dataclass(frozen=True)
class Counted:
    """An object counters can picture: its icon in the contract, how a note
    names it, and its plural in each language. Only the plural, so that
    «eres una estrella», "apple pie" or «torta de manzana» count nothing."""

    icon: str
    name: str
    es: str
    en: str

    @property
    def draw(self) -> str:
        """The kind of drawing that pictures it, as a Thing's ``draw``."""
        return "count_objects"

    def named_in(self, text: str, language: str | None) -> bool:
        return bool(self.at(text, language))

    def at(self, text: str, language: str | None) -> list[int]:
        """Where ``text``, read with ``plain``, names it."""
        return _where(text, self.es, self.en, language)


# One for each icon of the contract (``visuals.COUNTING_SUBJECTS``). Kept apart
# from THINGS: no shape is chosen for them, and no example is read from them.
COUNTED = (
    Counted("🦕", "dinosaurs", "dinosaurios", "dinosaurs"),
    Counted("⚽", "balls", "pelotas|balones", "balls"),
    Counted("✏️", "pencils", "lapices", "pencils"),
    Counted("⭐", "stars", "estrellas", "stars"),
    Counted("🃏", "cards", "cartas|naipes", "cards"),
    Counted("🍎", "apples", "manzanas", "apples"),
    Counted("🍬", "candies", "caramelos|dulces", "candies|sweets"),
    Counted("🎈", "balloons", "globos", "balloons"),
    Counted("🪙", "coins", "monedas", "coins"),
    Counted("🪁", "kites", "cometas", "kites"),
)


def counted(words: str, language: str | None = None) -> tuple[Counted, ...]:
    """The objects the words name in the plural: in the session's language,
    or in both when None."""
    text = plain(words)
    return tuple(each for each in COUNTED if each.named_in(text, language))


def pictured(
    showing: str | None, drawn: Mapping[str, object] | None, language: str | None
) -> Counted | None:
    """The object counters picture: their icon's, or else the one object
    their title and the labels of their groups name. None for plain
    counters, which stand for anything, and for any other drawing."""
    if showing != "counters" or drawn is None:
        return None
    icon = drawn.get("icon")
    for each in COUNTED:
        if each.icon == icon:
            return each
    groups = drawn.get("groups")
    texts = [drawn.get("title")]
    if isinstance(groups, list):
        texts += [group.get("label") for group in groups if isinstance(group, Mapping)]
    found = {each for text in texts if isinstance(text, str) for each in counted(text, language)}
    return found.pop() if len(found) == 1 else None


def unfit_counted(
    words: str, language: str | None, showing: str | None, drawn: Mapping[str, object] | None
) -> Counted | None:
    """An object the words name that the counters up do not picture. None
    with nothing pictured, and when the words also name what is: a
    comparison, or the change from one to the other."""
    seen = pictured(showing, drawn, language)
    found = counted(words, language)
    if seen is None or not found or seen in found:
        return None
    return found[0]


def counted_note(other: Counted, seen: Counted, *, draws: bool) -> str:
    """Only the objects and the icon go in the retry, never the learner's words."""
    told = f"Your reply counts {other.name}, while the screen shows counters of {seen.name}."
    if draws:
        return (
            f"{told} Draw it now with show(kind={other.draw}, icon={other.icon}) with the count "
            "being discussed. Then speak about that drawing."
        )
    return f"{told} Describe what is already drawn, using its objects and numbers."


def bars(drawn: Mapping[str, object] | None) -> str:
    """How the student tells the bars of the chart up apart, for the tutor to
    name them so: two series by the colours the page paints them in
    (``colours``), one by the bars' own names; and where their numbers are
    read. "" for any other drawing. No bar has a pattern or a shade. A bar
    chart writes each number at its bar's end, over it or beside it when it
    lies down, and has no scale; a plot has one, and writes none on its bars."""
    kind = drawn.get("kind") if drawn else None
    if drawn is None or not (kind == "bar_chart" or (kind, drawn.get("chart")) == ("plot", "bar")):
        return ""
    if kind == "plot":
        step, _ = plot.scale(dict(drawn))
        numbers = (
            f"No bar has its number on it: the scale on the left has a line every "
            f"{float(step):.10g}."
        )
    else:
        numbers = "Each bar's number is written at its end; there is no scale or grid."
    if isinstance(series := drawn.get("series"), list):
        first, second = colours.of_series(drawn)
        return (
            f"The student sees {series[0]} in {first}, {series[1]} in {second}: name a bar by its "
            f"group and colour, never by a pattern or shade. {numbers}"
        )
    return (
        "The student sees each bar in one solid colour with its name by it: call it by its "
        f"name, never by a pattern or shade. {numbers}"
    )


def one_pair(drawn: Mapping[str, object]) -> str:
    """What a chart of two series with one name under its bars may have next: a
    student who practises comparing needs more than one pair. Only a
    possibility, as one day may be all their own problem gives. "" for any
    other drawing."""
    named = drawn.get("bars")
    if "series" not in drawn or not isinstance(named, list) or len(named) != 1:
        return ""
    return (
        "It has one pair of bars: if you invented the numbers, the next chart for practice can "
        "have 3 to 5 days or months."
    )


def rows(drawn: Mapping[str, object] | None) -> tuple[tuple[int, int], ...]:
    """The fractions a drawing shows, as drawn (2/6 stays 2 over 6): a
    visual's fractions or a board's rows. Nothing for any other drawing."""
    found: list[tuple[int, int]] = []
    fractions = drawn.get("fractions") if drawn else None
    scene = drawn.get("rows") if drawn else None
    for each in fractions if isinstance(fractions, list) else ():
        if isinstance(each, Mapping):
            top, bottom = each.get("numerator"), each.get("denominator")
            if type(top) is int and type(bottom) is int and bottom > 0:
                found.append((top, bottom))
    for row in scene if isinstance(scene, list) else ():
        if isinstance(row, list) and len(row) == 2 and all(type(n) is int for n in row):
            if row[1] > 0:
                found.append((row[0], row[1]))
    return tuple(found)


# After a fraction, a number it is a part of («la mitad de 10», "a third of
# nine") or an hour («un cuarto de hora», «un cuarto para las tres», "a quarter
# past four"): no amount to draw.
_NUMBER = (
    r"(?:\d|(?:"
    + "|".join(answers.number_words("es", 99) + answers.number_words("en", 99))
    + r")\b)"
)
_OF_A_NUMBER = re.compile(
    rf"\s*(?:(?:de|of)\s+(?:(?:los|las|the)\s+)?{_NUMBER}|(?:past|to|after)\s+{_NUMBER}"
    rf"|para las? (?:una\b|{_NUMBER})|de hora\b)"
)
# Before one, the hour it is taken from: «las tres menos un cuarto».
_TO_THE_HOUR = re.compile(r"\bmenos\s+$")


def amounts(text: str) -> tuple[tuple[int, int], ...]:
    """The fractions the text names as amounts to see, as said («dos cuartos»
    is 2 over 4), of twelve parts at most: not a part of a number nor of an hour."""
    return tuple(
        (said.top, said.bottom)
        for said in answers.fractions_said(text)
        if 0 < said.top <= said.bottom <= 12
        and not _OF_A_NUMBER.match(plain(text[said.end :]))
        and not _TO_THE_HOUR.search(plain(text[: said.start]))
    )


@dataclass(frozen=True)
class Wanted:
    """What the student asks to see that the drawing up does not show: one
    amount as they said it, or one object to count."""

    amount: tuple[int, int] | None = None
    counted: Counted | None = None
    # Whether their words name a drawing of their own for the amount (a number
    # line, a rectangle, a clock): a note then names no kind in its place.
    own_drawing: bool = False


# The drawings whose amount code reads: a visual's fractions or a board's rows.
FRACTIONS = frozenset({"fraction_circle", "fraction_bars", "circles", "bars"})
# A drawing a request names that is none of them: a shape a child asks for by
# name (``board.SHAPES``; a circle is the round example's own), a clock,
# counters, a table or a chart.
_OWN_DRAWING = re.compile(
    rf"\b(?!circ){board.SHAPES}(?:s|es)?\b|\b(?:{CLOCK.es}|{CLOCK.en})\b"
    r"|\b(?:linea numerica|fichas|counters|tablas?|tables?|charts?)\b"
)
# A request about a part as such, what it is or how it looks: one part of a
# row cut in as many answers it («¿qué es un quinto?» over three fifths).
# «¿Y si nos comemos solo un cuarto?» over three fourths asks for another amount.
_WHAT_IT_IS = re.compile(
    r"\bque (?:es|son)\b|\bcomo se ve(?:n|ria|rian)?\b|\bcomo serian?\b"
    r"|\bwhat(?: is|'s| are)\b|\blooks? like\b"
)


def _in_rows(drawn: Mapping[str, object] | None, amount: tuple[int, int]) -> bool:
    """Whether a drawing of fractions has a row of the amount's value cut in
    a multiple of its parts (three sixths show «la mitad»; a half does not
    show «dos cuartos»): never what a row leaves unshaded."""
    top, bottom = amount
    value = Fraction(top, bottom)
    return any(Fraction(n, d) == value and d % bottom == 0 for n, d in rows(drawn))


def holds(showing: str | None, drawn: Mapping[str, object] | None, amount: tuple[int, int]) -> bool:
    """Whether the drawing already up shows an amount, before anything is
    drawn for it: only a drawing of fractions can, by a row of its value.
    Counters, a number line or an exercise that were up for something else
    show nothing of it, and neither does an empty screen. A diagram may show
    anything."""
    return showing == "diagram" or (showing in FRACTIONS and _in_rows(drawn, amount))


def shows(
    showing: str | None,
    drawn: Mapping[str, object] | None,
    wanted: Wanted,
    language: str | None,
) -> bool:
    """Whether a drawing made for what is wanted shows it, as far as code
    reads it. A diagram may show anything. An amount is read only in a
    drawing of fractions, by a row of its value. Any other drawing may show
    it its own way (a number line, a clock, a rectangle, counters) and is
    never refused for it; nothing drawn shows nothing. An object is shown by
    counters that picture it, or by plain counters, which stand for anything."""
    if showing == "diagram":
        return True
    if wanted.amount is not None:
        if showing not in FRACTIONS:
            return showing is not None
        return _in_rows(drawn, wanted.amount)
    if wanted.counted is not None:
        return showing == "counters" and pictured(showing, drawn, language) in (
            None,
            wanted.counted,
        )
    return True


def wanted(
    words: str,
    language: str,
    showing: str | None,
    drawn: Mapping[str, object] | None,
    *,
    pictures: bool = False,
) -> Wanted | None:
    """What the student's words ask to see that the drawing up does not
    show (``holds``), when that is one thing: an amount as said, read only in
    the clauses a request governs (``board.asked``), or an object other than
    the one the counters picture, read only in the bare noun phrase a request
    names it in for them (``board.asked_to_count``): never someone's own
    («mis estrellas»), nor one that something else is said of («las estrellas
    del cielo»). A part asked about as such is shown by a row cut in as many.
    An object only on a screen that pictures objects (``pictures``). Nothing
    while a clock is up."""
    if showing == "clock":
        return None
    seen = pictured(showing, drawn, language) if pictures else None
    own = _OWN_DRAWING.search(plain(words)) is not None
    found: dict[Wanted, None] = {}
    for sentence in SENTENCE.findall(words):
        for clause in board.asked(sentence):
            for top, bottom in amounts(clause):
                a_part = (
                    top == 1
                    and _WHAT_IT_IS.search(clause) is not None
                    and any(cut == bottom for _, cut in rows(drawn))
                )
                if not a_part and not holds(showing, drawn, (top, bottom)):
                    found[Wanted(amount=(top, bottom), own_drawing=own)] = None
        for phrase in board.asked_to_count(sentence) if seen is not None else ():
            for other in COUNTED:
                if other != seen and other.named_in(phrase, language):
                    found[Wanted(counted=other)] = None
    return next(iter(found)) if len(found) == 1 else None


def replaces(wanted: Wanted | None, showing: str | None) -> bool:
    """Whether what is wanted takes the place of the drawing up: an amount
    over a drawing of fractions, an object over counters."""
    if wanted is None:
        return False
    if wanted.amount is not None:
        return showing in FRACTIONS
    return wanted.counted is not None and showing == "counters"


def drawn_as(wanted: Wanted, example: Thing | None, showing: str | None) -> str:
    """The kind of drawing that shows what is wanted: counters of the object,
    or the amount in the shape of the example, else of the drawing up, else
    a circle."""
    if wanted.counted is not None:
        return wanted.counted.draw
    if example is not None and example is not CLOCK:
        return example.draw
    return LONG.draw if showing is not None and LONG.fits(showing) else ROUND.draw


def _asked(wanted: Wanted, kind: str) -> tuple[str, str]:
    """What is wanted, as a note names it, and the call that draws it: only
    numbers, kinds and icons, never the student's words. No kind for an
    amount they asked to see in a drawing of their own."""
    if wanted.counted is not None:
        return wanted.counted.name, f"show(kind={kind}, icon={wanted.counted.icon})"
    assert wanted.amount is not None
    top, bottom = wanted.amount
    call = "show, in the drawing they named," if wanted.own_drawing else f"show(kind={kind})"
    return f"{top}/{bottom}", f"{call} with that value"


def refusal(wanted: Wanted, kind: str) -> str:
    """The tool's answer to a drawing that does not show what is wanted."""
    what, call = _asked(wanted, kind)
    return (
        f"Not drawn: the student's turn asks to see {what}, and this drawing does not show "
        f"it. If they asked to see it, draw it with {call}; otherwise go on without it."
    )


def asked_note(wanted: Wanted, kind: str) -> str:
    """The note of a reply asked again because it speaks of what is wanted."""
    what, call = _asked(wanted, kind)
    return (
        f"Your reply speaks of {what}, which the student asked to see and their screen does "
        f"not show. Draw it now with {call}; then say your reply about it."
    )
