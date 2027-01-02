"""Plain praise in front of a correction: «Muy bien, Sara: 32 menos 9 es 23, no 21».

What comes after it is right, and the praise is the first thing a child hears. When the
result they just gave is known to be wrong, a reply that opens with nothing but praise is
said without it, if the rest corrects them; no model is asked for it, and a reply is known
whole before any of it is voiced, so nothing waits. When praise is all that such a reply
has, ``claims.approves`` holds it. So it is with a yes: «Sí, Sara, 2/3 es igual a 8/12, no
6/12» tells who said 6/12 that they were right.

Praise with something of its own to praise stays: «Muy bien pensado lo de restar primero»,
«Tu primer paso está muy bien», «Muy bien, separaste las decenas, pero…».

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Sequence
from typing import NamedTuple

# What says that they did it well, and what may also cheer some news of theirs.
JUDGES = (
    r"(?:(?:muy|s[uú]per) bien(?: hecho)?|bien hecho|correct[ií]simo|(?:es |eso es )?correcto|"
    # «Eso es correcto» is one, and never two: a row of them had too many ways to be read.
    r"exacto|exactamente|perfecto|excelente|buen trabajo|as[ií] es|eso es(?! correcto\b)|"
    r"acertaste|lo lograste|"
    r"very good|(?:good|great|nice|excellent|amazing) (?:job|work)|well done|"
    r"(?:that['’]s |you['’]re |that is |you are )?(?:correct|exactly right)|"
    r"(?:that['’]s|you['’]re|that is|you are) right|exactly|perfect|excellent|you got it)"
)
# «Very good question» is not about the answer.
OF_A_TRY = r"(?:try|attempt|idea|question|thinking|start|point|guess)\b"
# What cheers them on, and says nothing of a number unless it is said beside it.
CHEERS = (
    r"(?:qu[eé] bien|genial|fant[aá]stico|estupendo|incre[ií]ble|buen[ií]simo|bravo|so good|great|"
    r"awesome|amazing|fantastic|wonderful|brilliant|way to go)"
)
_PLAIN = rf"(?:{JUDGES}|{CHEERS})"
# Of these only an exclamation praises: «Bien, sigamos» goes on.
_CHEERED = r"(?:bien|eso|good|nice)(?=(?:,? +[^\W\d_]+)? *!)"
_YES = r"(?:(?:s[ií]|yes|yep|ok|okay)[\s,.!¡]+)"
_BUT = r"(?:pero|aunque|but|although|though)\b"
_NAME = r"[A-ZÁÉÍÓÚÑ][^\W\d_]+"
_SAID = rf"(?:{_PLAIN}|{_CHEERED})"
_OPENS = re.compile(
    rf"[\s¡¿\"'“«]*(?:(?P<first>{_NAME}), *(?=[^\W\d_]))?"
    rf"(?i:{_YES}?{_SAID}(?:[\s,]+{_SAID})*)(?![\w'’])"
    # Said to them by their name.
    rf"(?:,? +(?P<name>{_NAME})(?:, *(?i:{_PLAIN}))?)?"
    rf"(?:(?P<ends> *(?:[.!…]+[\"'”»]*\s*|$))|(?P<goes_on>(?: *[,:;—–]| -)\s*|\s+(?=(?i:{_BUT}))))"
)
# A yes and no more, before what it says yes to: «Sí, Sara, 32 menos 9 es 23».
_AGREES = re.compile(
    rf"[\s¡¿\"'“«]*(?i:s[ií]|yes|yep)(?:,? +(?P<name>{_NAME})(?= *[.,:;!…—–]))?"
    r"(?:(?P<ends> *[.!…]+\s*)|(?P<goes_on>(?: *[,:;—–]| -)\s*))(?=\S)"
)
_ITS_BUT = re.compile(rf"\W*{_BUT}[\s,]*", re.IGNORECASE)


class Opening(NamedTuple):
    """How a reply that opens with nothing but praise goes on, with the ``name`` it says
    in that same sentence, and whether that sentence goes on (``joined``)."""

    name: str
    rest: str
    joined: bool


def opening(reply: str) -> Opening | None:
    """The plain praise that ``reply`` opens with, None when it opens with none."""
    name, rest, found = "", reply, False
    while (opens := _OPENS.match(rest)) and opens.end():
        name, rest = opens["name"] or opens["first"] or "", rest[opens.end() :]
        found = True
        if opens["goes_on"] is not None:
            return Opening(name, rest, True)
        if not rest:
            break
    return Opening(name, rest, False) if found else None


def agreeing(reply: str) -> Opening | None:
    """The yes that ``reply`` opens with, and nothing else before what follows it. None
    when it opens with none, or with praise (``opening``)."""
    opens = _AGREES.match(reply)
    if opens is None or opening(reply) is not None:
        return None
    return Opening(opens["name"] or "", reply[opens.end() :], opens["goes_on"] is not None)


def is_all(sentence: str) -> bool:
    """Whether a sentence says that they did it well and nothing else: «¡Muy bien, Sara!».
    Not «¡Genial!», which may be about something they told."""
    opens = opening(sentence)
    judges = re.search(rf"\b{JUDGES}", sentence, re.IGNORECASE)
    return opens is not None and judges is not None and not opens.rest.strip()


def without(opens: Opening) -> str:
    """The reply without the praise it opens with."""
    rest = _ITS_BUT.sub("", opens.rest, count=1) if starts_with_but(opens.rest) else opens.rest
    if opens.joined and opens.name:
        return f"{opens.name}, {rest}"
    at = re.search(r"[^\W_]", rest)
    return rest if at is None else rest[: at.start()] + at.group().upper() + rest[at.end() :]


def clauses(text: str) -> Sequence[str]:
    """The parts of the first sentence of ``text``, in order."""
    first = re.split(r"(?<=[.!?…])\s", text.strip(), maxsplit=1)[0]
    parts = re.split(rf"[,:;—–](?!\d)|\s+(?={_BUT})", first, flags=re.IGNORECASE)
    return [part for part in parts if part.strip()]


def starts_with_but(text: str) -> bool:
    return _ITS_BUT.match(text) is not None
