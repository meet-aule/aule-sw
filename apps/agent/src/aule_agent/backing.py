"""What a reply says that the session must back, and what is done when it does not.

The tutor's model can say what the session does not hold. In a pilot session on
7 Dec 2026 it asked a child to look at a clock's hands while their screen showed
nothing, and a few minutes into a long session it summed up the day and said
goodbye to a child who had just answered, and the family left. Both are one
mistake: a sentence that asks or claims something the session's state does not
back.

``CLAIMS`` is a table of such sentences: what says each claim, by pattern in
Spanish and English read without accents, and the state that must hold for it.
A reply's unbacked claims are resolved one way for all (``resolve``): when the
reply stands without their sentences and still asks the student something,
those sentences are left out; otherwise the reply is asked again once, with the
claim's note (and its tool chosen), for the model to make the state true; and
what is written after that is said without them. Never twice in a turn, so
never in a loop, and nothing is asked again when leaving a sentence out does.

The same table can take, with no new machinery, a reply that says the student
chose something (a choice was recorded), that an answer is right (the checker
verified it, beyond the screen's own mark, ``right_answer``) or that something
is being shown (``show`` was called this turn).
"""

import re
from collections.abc import Callable
from dataclasses import dataclass

from .asking import asks
from .closing import SENTENCE, closes, plain


@dataclass(frozen=True)
class State:
    """What the session holds when a reply is read."""

    # The kind of drawing on the student's screen (a visual's kind or a board's
    # scene), None for none; and whether they look at it: there is a screen, and
    # they show nothing of their own.
    showing: str | None = None
    screen: bool = False
    # Whether the session may close now: the student says goodbye or asks to
    # stop, or the clock said the end is near. Otherwise only they close it,
    # and fixed lines say goodbye.
    closing: bool = False
    # The tools the model can be made to call now, to make a claim true.
    tools: frozenset[str] = frozenset()


@dataclass(frozen=True)
class Claim:
    """One thing a reply may ask or claim that the session must back."""

    name: str
    # Whether a sentence, as written, says it.
    says: Callable[[str], bool]
    # Whether the state backs the sentences that say it.
    backed: Callable[[tuple[str, ...], State], bool]
    # What the model reads when the reply is asked again.
    note: Callable[[tuple[str, ...], State], str]
    # The tool the model must call when the reply is asked again, if any.
    tool: str | None = None
    # Whether a reply stands without these sentences: a goodbye is an addition,
    # while what follows a look is about what is looked at.
    apart: bool = False


@dataclass(frozen=True)
class Again:
    """A reply to ask again: the claim it failed, its note and the tool to call."""

    claim: str
    note: str
    tool: str | None


# Ways of asking the student to look, observe or point.
_LOOKS = re.compile(
    "|".join(
        (
            # «mira el reloj», «vamos a mirar las agujas», «observa la recta»;
            # not «Mira, ...», «mira que...», «mira a ver si...» nor «mira bien:».
            r"\b(?:mir|observ)(?:a|e|en|emos|amos|ar|ando)\s+"
            r"(?!que\b|a ver\b|bien\s*[,:;.!?])\w",
            # «fíjate en las agujas»; not «fíjate bien» nor «fíjate en que...».
            r"\b(?:fij[ae](?:te|se|nse)|fijemonos)\s+en\b(?!\s+que\b)",
            # «¿qué ves?», «¿ves algún número…?», «¿puedes ver…?»; not «¿ves?» alone.
            r"\bque (?:ves|ven|observas)\b|\b(?:puedes|alcanzas a|podemos) ver\b",
            r"\bves (?:algun|alguna|alguno|algo|el|la|los|las|un|una|unos|unas|cuant\w*|donde)\b",
            r"\bsenal(?:a|e|en|alo|ala|ame|ar)\b",
            r"\b(?:en|a) (?:la|el|esta|este|tu) (?:pizarra|pizarron|pantalla)\b",
            r"\ben (?:el|este) (?:dibujo|grafico)\b|\ben (?:la|esta) (?:imagen|figura)\b",
            # English.
            r"\blook(?:s|ing)? (?:at|closely|carefully|again|here|how|where)\b",
            r"\b(?:take|have) a (?:close |closer )?look\b",
            r"\bwhat (?:do |can )?you see\b",
            r"\b(?:do|can|could) you see (?:the|a|an|any|how many|where|which)\b",
            r"\b(?:notice|observe) (?:the|where|which|any)\b|\bwatch (?:the|how)\b",
            r"(?<!\bthe )\bpoint (?:to|at)\b|\btap (?:on )?(?:the|a|each)\b",
            r"\b(?:on|in) (?:the|this) (?:board|whiteboard|screen|picture|drawing|diagram)\b",
            r"\bon your (?:board|whiteboard|screen)\b",
        )
    )
)
# A look at what is the student's own or around them, at what they said or did,
# or at something imagined: no drawing on the screen answers it.
_ELSEWHERE = re.compile(
    "|".join(
        (
            r"\btus? (?:cuadernos?|hojas?|tareas?|trabajo|fotos?|libros?|manos?|dedos?|casa|cuarto"
            r"|camara|respuestas?|relojes|reloj|mesa|ventana|papel|lapiz|regla)\b",
            r"\b(?:a )?tu alrededor\b|\ben (?:tu |la )?casa\b",
            r"\blo que (?:dijiste|escribiste|hiciste|contaste|pensaste|respondiste|calculaste)\b",
            r"\bque (?:hiciste|dibujaste|escribiste)\b",
            r"\b(?:imagina|imaginate|imaginemos|imagine|piensa en|think of)\b",
            r"\byour (?:notebook|paper|homework|work|photo|book|hands?|fingers?|house|home|room"
            r"|answer|desk|watch|clock|camera|window|pencil|ruler)\b",
            r"\baround you\b|\bat home\b|\bwhat you (?:said|wrote|did|drew|got)\b",
        )
    )
)
# What a look may name that a screen draws, how the note names it, and the
# drawings that show it: visuals' kinds and a board's own scenes. In this order.
_SUBJECTS = tuple(
    (kind, re.compile(rf"\b(?:{words})\b"), name, shown_by)
    for kind, words, name, shown_by in (
        (
            "clock",
            r"reloj(?:es)?|manecillas?|minutero|clocks?|(?:hour|minute) hands?",
            "a clock",
            {"clock"},
        ),
        (
            "number_line",
            r"(?:recta|linea) numerica|number lines?",
            "a number line",
            {"number_line"},
        ),
        ("bar_chart", r"graficos?|graficas?|charts?|graphs?", "a bar chart", {"bar_chart"}),
        (
            "fraction_bars",
            r"barras?|tiras?|bars?|strips?",
            "fraction bars",
            {"fraction_bars", "bars", "bar_chart"},
        ),
        (
            "fraction_circle",
            r"circulos?|pizzas?|tortas?|circles?",
            "fraction circles",
            {"fraction_circle", "circles", "counters", "dot_array"},
        ),
        (
            "rectangle",
            r"rectangulos?|rectangles?",
            "a rectangle",
            {"rectangle", "perimeter", "garden", "polygon"},
        ),
        (
            "polygon",
            r"triangulos?|(?<!\bal )cuadrados?|pentagonos?|hexagonos?|poligonos?|rombos?"
            r"|triangles?|squares?|pentagons?|hexagons?|polygons?",
            "the shape",
            {"polygon", "rectangle", "perimeter", "garden"},
        ),
        ("table", r"tablas?|tables?", "a table", {"table"}),
        ("counters", r"fichas|counters", "counters", {"counters", "dot_array"}),
    )
)


def _asks_to_look(sentence: str) -> bool:
    read = plain(sentence)
    return _LOOKS.search(read) is not None and _ELSEWHERE.search(read) is None


def _unseen(sentences: tuple[str, ...], showing: str | None) -> tuple[str, str] | None:
    """What the looks ask for that the screen does not show: the kind of drawing
    and its name ("" and "something" when they name none), or None when it
    shows it. A diagram drawn by parts may show anything."""
    if showing == "diagram":
        return None
    read = [plain(sentence) for sentence in sentences]
    for kind, words, name, shown_by in _SUBJECTS:
        if any(words.search(sentence) for sentence in read):
            return None if showing in shown_by else (kind, name)
    return None if showing else ("", "something")


def _draw_first(sentences: tuple[str, ...], state: State) -> str:
    kind, name = _unseen(sentences, state.showing) or ("", "something")
    call = f"show(kind={kind})" if kind else "show"
    return (
        f"Your reply asked the student to look at {name}, which their screen does not show. "
        f"Draw it now with {call}, with the values being discussed (a clock at the time being "
        "read); then say your reply about it."
    )


STILL_OPEN = (
    "Your reply closed the session, which only the student or the clock does. Do not say "
    "goodbye or sum up the day: keep going. Go further into their topic, practise what was "
    "hard, or ask what else they are learning in class."
)

CLAIMS = (
    # A look at the screen: what it asks for is drawn there.
    Claim(
        name="look",
        says=_asks_to_look,
        backed=lambda said, state: not state.screen or _unseen(said, state.showing) is None,
        note=_draw_first,
        tool="show",
    ),
    # A goodbye, the day summed up or the session said to be over (``closing``):
    # the session is closing.
    Claim(
        name="close",
        says=closes,
        backed=lambda said, state: state.closing,
        note=lambda said, state: STILL_OPEN,
        apart=True,
    ),
)


def unbacked(reply: str, state: State) -> list[tuple[Claim, tuple[str, ...]]]:
    """The claims of the reply that the state does not back, each with the
    sentences that make it, in the table's order."""
    sentences = SENTENCE.findall(reply)
    found = []
    for claim in CLAIMS:
        said = tuple(sentence for sentence in sentences if claim.says(sentence))
        if said and not claim.backed(said, state):
            found.append((claim, said))
    return found


def resolve(reply: str, state: State, *, asked_again: bool) -> str | Again:
    """What is said of the reply: itself when the state backs all it says, or
    without the sentences of its unbacked claims ("" when it was nothing else);
    or ``Again``, to ask it again, once a turn, for the model to back them."""
    found = unbacked(reply, state)
    if not found:
        return reply
    left_out = {sentence for _, said in found for sentence in said}
    rest = "".join(s for s in SENTENCE.findall(reply) if s not in left_out).strip()
    stands = all(claim.apart for claim, _ in found) and any(map(asks, SENTENCE.findall(rest)))
    claim, said = found[0]
    if stands or asked_again or (claim.tool is not None and claim.tool not in state.tools):
        return rest
    return Again(claim.name, claim.note(said, state), claim.tool)
