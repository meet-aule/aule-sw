"""The examples a drawing can stand for, in the learner's language.

The tutor can explain a fraction with either bars or circles. Choosing the
shape at draw time preserves the numbers. When only the reply names the
object, backing checks that reply against the confirmed drawing instead.

Counters can picture what is counted: an icon, or a title that names it.
Balls counted over a picture of apples are another drawing (AUL-52: the
student changed the apples for balls, and the board kept the apples).
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

from .closing import plain

# Both a complete visual and the scene a screen acknowledges for it.
FIGURES = {
    "fraction_circle": "a circle cut in equal slices",
    "circles": "a circle cut in equal slices",
    "fraction_bars": "a bar cut in equal parts",
    "bars": "a bar cut in equal parts",
    "rectangle": "a rectangle",
    "clock": "a clock",
}


def _named_in(text: str, es: str, en: str, language: str | None) -> bool:
    """Whether ``text``, read with ``plain``, says one of the words: in the
    session's language, or in either when None. In Spanish “pie” is a foot."""
    words = {"es": (es,), "en": (en,)}.get(language or "", (es, en))
    return any(re.search(rf"\b(?:{pattern})\b", text) for pattern in words)


@dataclass(frozen=True)
class Thing:
    """One type of object, its names, and the drawings that can represent it."""

    name: str
    es: str
    en: str
    draw: Literal["fraction_circle", "fraction_bars", "clock"]
    scenes: frozenset[Literal["circles", "bars", "rectangle"]]

    def named_in(self, text: str, language: str | None) -> bool:
        return _named_in(text, self.es, self.en, language)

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
        return _named_in(text, self.es, self.en, language)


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


def rows(drawn: Mapping[str, object] | None) -> tuple[tuple[int, int], ...]:
    """The fractions a drawing shows, as drawn (2/6 stays 2 over 6): a
    visual's fractions or a board's rows. None for any other drawing."""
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
