"""What is written for a question of the exam that a session goes over: its
hints, one more like it, and a mistake for the student to correct.

The platform checks these texts and sends them with the question, and code
says them word for word (``review.Review.follows``): made up by the model as
it went, a hint held the missing number, and one more like it was only spoken
over the drawing of the question before. What code adds around them is here,
with how the student's answer to the mistake is read (``answer_to``).

In Spanish only, as the exam is. Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Mapping, Set
from dataclasses import dataclass, field
from typing import Literal

from . import visuals

Drawing = Mapping[str, object] | None


@dataclass(frozen=True)
class Alike:
    """One more like the question, with its own answer, drawing and hint."""

    text: str
    right: str
    hint: str
    # Other ways to say its answer.
    accepts: tuple[str, ...] = ()
    show: Drawing = None


@dataclass(frozen=True)
class Teach:
    """A mistake the tutor says once (``says``), the question that shows it is
    one (``asks``), what is right, and the value they may correct it with."""

    says: str
    asks: str
    truth: str
    right: str
    show: Drawing = None
    show_truth: Drawing = None


@dataclass(frozen=True)
class Written:
    # The hint for each wrong option that has one.
    hints: Mapping[str, str] = field(default_factory=dict)
    # The one for who does not know, or whose wrong answer is no option.
    hint: str = ""
    alike: Alike | None = None
    teach: Teach | None = None


def written_from(value: object) -> Written | None:
    """What the platform sent with a question; None when it sent nothing. A
    piece that cannot be read is left out, and so is a mistake with no
    question like it, after which it is said."""
    if not isinstance(value, dict):
        return None
    alike, teach = value.get("alike"), value.get("teach")
    given = value.get("hints")
    hints = [_texts(hint, "option", "says") for hint in given] if isinstance(given, list) else []
    hint = value.get("hint")
    one_more = None
    if (texts := _texts(alike, "text", "right", "hint")) and isinstance(alike, dict):
        accepts = alike.get("accepts") or []
        ways = accepts if isinstance(accepts, list) else []
        others = tuple(way for way in ways if isinstance(way, str) and way.strip())
        one_more = Alike(*texts, others, _drawing(alike.get("show")))
    mistake = None
    if (
        one_more is not None
        and (texts := _texts(teach, "says", "asks", "truth", "right"))
        and isinstance(teach, dict)
    ):
        mistake = Teach(*texts, _drawing(teach.get("show")), _drawing(teach.get("show_truth")))
    return Written(
        hints={pair[0]: pair[1] for pair in hints if pair},
        hint=hint.strip() if isinstance(hint, str) else "",
        alike=one_more,
        teach=mistake,
    )


def _texts(value: object, *keys: str) -> tuple[str, ...]:
    """The texts under these keys: all of them, or none."""
    texts = [value.get(key) for key in keys] if isinstance(value, dict) else []
    found = tuple(text.strip() for text in texts if isinstance(text, str) and text.strip())
    return found if len(found) == len(keys) else ()


def _drawing(value: object) -> Drawing:
    return value if isinstance(value, dict) and not visuals.problems(value) else None


# --- what code says around them ----------------------------------------------------

RIGHT = ("¡Eso es, está bien!", "¡Correcto!", "¡Sí, esa es la respuesta!")
TEACH_ME = ("Ahora enséñame tú.", "Ahora te toca enseñarme a mí.", "Ahora tú me enseñas.")
WHY = "¿Por qué?"
DOUBT = "Ahora lo dudo."
THANKS = ("¡Gracias, me ayudaste!", "¡Gracias por corregirme!", "¡Gracias, ahora lo veo!")
# To a student who did not see the mistake: it was the tutor's, not theirs.
MINE = "Ya lo vi: me equivoqué yo."
GO_ON = "¿Vamos con la pregunta {}?"
CLEAR = "¿Quedó claro?"
# In place of a reply that gave the answer away twice, with no hint left.
IN_PARTS = "Vamos por partes: ¿qué te dice la pregunta, y qué te pide?"


# --- how they answer the mistake ---------------------------------------------------

# They correct it, only say it is wrong, take it as right or do not know. ""
# when it is not plain, which leaves the turn to the model.
Answer = Literal["", "corrects", "denies", "agrees", "unknown"]

_UNSURE = re.compile(
    r"\bno (?:lo )?se(?: (?:que|como|si|cual|cuanto|cuantos|bien|profe|aule|todavia|aun)\b.*)?$"
    r"|\bno (?:estoy segur[oa]|me acuerdo|recuerdo|tengo idea|(?:lo |le )?(?:entiendo|entendi))\b"
    r"|\b(?:ni idea|tal vez|quizas?)\b"
)
# A no that is about something else: the sound, or what they want.
_OTHER_NO = re.compile(
    r"\bno (?:(?:te|me|lo|la|le|se) )*"
    r"(?:escuch\w*|oig\w*|oy\w*|oi|entiend\w*|entend\w*|veo?|quiero|puedo|gracias|importa)\b"
)
_WRONG = re.compile(
    r"\b(?:no|nop|tampoco|incorrecto|falso|mentira|error|mal|te equivoca\w*|te has equivocado"
    r"|al reves)\b"
)
_AGREES = re.compile(
    r"(?:(?:mmm?|eh|ah|aule|pues|bueno|creo que|yo creo que|a mi me parece que) )*"
    r"(?:si|sip|aja|claro|correcto|exacto|ok|okay|ya|cierto|verdad|bien|muy bien|perfecto|asi es"
    r"|eso es|de acuerdo|tienes razon|esta (?:muy )?bien|es (?:verdad|cierto|correcto|asi))\b"
)
_BECAUSE = re.compile(r"\b(?:porque|ya que|es que|pues)(?: \w+){2,}")
# What a reason about the exercise is made of, when it opens with no «porque».
_REASONS = re.compile(
    r"\b(?:sum|rest|quit|multiplic|divid|repart|junt|cont|cuent|grup|mitad|doble|triple|vece"
    r"|mayor|menor|igual|part|falt|sobr)\w*"
)
# What a bare no, or a yes, may have beside it.
_SMALL = frozenset(
    "no nop si es son esta estan muy mal eso esto asi creo que me parece a mi yo te equivocas "
    "equivocaste has equivocado incorrecto correcto falso mentira error cierto verdad bien el la "
    "lo un una tampoco nada pero aule profe pues bueno ah eh mmm mm oh seria sale salen da dan "
    "tu tuyo y al reves".split()
)


def answer_to(said: str, tokens: list[str], mistake: Set[str], right: Set[str]) -> Answer:
    """How a turn answers the mistake. ``said`` is its words without accents or
    marks, and ``tokens`` the same with its numbers in digits; ``mistake`` and
    ``right``, the words and numbers of the mistake and of the right value. A
    value that is neither only says that it is not the one of the mistake."""
    denies = _WRONG.search(said) is not None
    agrees = not denies and _AGREES.match(said) is not None
    words = {token for token in tokens if token[0].isalpha()}
    numbers = {token for token in tokens if token[0].isdigit()}
    corrected = bool(right) and right <= words | numbers
    if corrected and (denies or not right <= mistake):
        return "corrects"
    if _UNSURE.search(said):
        return "unknown"
    if _OTHER_NO.search(said):
        return ""
    others = words - _SMALL - mistake
    if denies:
        if _BECAUSE.search(said) or (others and (_REASONS.search(said) or len(numbers) > 1)):
            return "corrects"
        return "" if others else "denies"
    if agrees:
        return "" if "pero" in words else "agrees"
    if corrected:
        # The mistake has it too: said with the rest of it, it may be either.
        return "" if (words | numbers) & mistake - right - _SMALL else "corrects"
    if others or not numbers:
        return ""
    # Only the mistake said again, or another value in its place.
    return "agrees" if numbers <= mistake else "denies"
