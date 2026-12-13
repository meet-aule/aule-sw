"""The examples a drawing can stand for, in the learner's language.

The tutor can explain a fraction with either bars or circles. Choosing the
shape at draw time preserves the numbers. When only the reply names the
object, backing checks that reply against the confirmed drawing instead.
"""

import re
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


@dataclass(frozen=True)
class Thing:
    """One type of object, its names, and the drawings that can represent it."""

    name: str
    es: str
    en: str
    draw: Literal["fraction_circle", "fraction_bars", "clock"]
    scenes: frozenset[Literal["circles", "bars", "rectangle"]]

    def named_in(self, text: str, language: str | None) -> bool:
        # In Spanish “pie” is a foot.
        words = {"es": (self.es,), "en": (self.en,)}.get(language or "", (self.es, self.en))
        return any(re.search(rf"\b(?:{pattern})\b", text) for pattern in words)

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
