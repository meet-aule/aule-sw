"""The colour the student sees each bar in, by the bars' names.

The page paints bars to tell them apart (web/src/visuals/bar-colours.ts), and
the tutor has to name the colour that is seen. Both work it out the same way,
and the tests of both hold them to one table (contracts/visuals/bar-colours.json).

Colours went by place alone, so the «Equipo Azul» of a chart was orange and its
«Equipo Verde» blue. A bar named after a colour is painted in it, and no bar in
one that another is named after.
"""

import json
import re
from collections import Counter
from collections.abc import Mapping, Sequence

from .closing import plain
from .events import contracts_dir

_TABLE = json.loads((contracts_dir() / "visuals" / "bar-colours.json").read_text("utf-8"))
# The four given in order. The others are only for a bar named after them.
PAGE: tuple[str, ...] = tuple(_TABLE["page"])
# The words of each colour, those included: «roja» is of the «Equipo Rojo».
WORDS: Mapping[str, frozenset[str]] = {
    colour: frozenset(words) for colour, words in _TABLE["words"].items()
}
# For the bars none of the four is left for. The ink, which the page paints in
# copper, goes last: it is near the red and the brown.
_PLAIN = ("grey", "ink")


def named(name: str) -> tuple[str, ...]:
    """The colours a name says, in its order: "blue" for «Equipo Azul»."""
    said = (
        colour
        for word in re.findall(r"[a-z]+", plain(name))
        for colour, words in WORDS.items()
        if word in words
    )
    return tuple(dict.fromkeys(said))


def of(names: Sequence[str], beside: Sequence[str] = ()) -> tuple[str, ...]:
    """The colour of each bar, or of each series, by its name. ``beside`` are
    the labels under a chart of two series: «la barra naranja» over «Naranja»
    could be either, so their colours are left out while two others remain."""
    asked = [named(name) for name in names]
    times = Counter(colour for one in asked for colour in one)
    own = [next((colour for colour in one if times[colour] == 1), None) for one in asked]
    free = [colour for colour in PAGE if colour not in times]
    labels = {colour for name in beside for colour in named(name)}
    # Two that are not told apart by their names need two colours.
    rest = [colour for colour in free if colour not in labels]
    if len(rest) < min(2, own.count(None)):
        rest += [colour for colour in free if colour in labels]
    if len(rest) < 2:
        rest = [*rest, *(colour for colour in _PLAIN if colour not in times)][:2]
    left = (rest[at % len(rest)] for at in range(own.count(None)))
    return tuple(colour or next(left) for colour in own)


def of_series(drawn: Mapping[str, object]) -> tuple[str, ...]:
    """The colours of the two series of a chart as it was drawn."""
    series, bars = drawn.get("series"), drawn.get("bars")
    labels = [
        str(bar.get("label") or "")
        for bar in (bars if isinstance(bars, list) else ())
        if isinstance(bar, Mapping)
    ]
    return of([str(name) for name in series] if isinstance(series, list) else [], labels)
