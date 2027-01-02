"""Whether what is left of a reply stands by itself once sentences were taken out of it.

What the session does not back is left out (``backing``, ``closing``), and so is what the
tutor has just said (``said_again``). What was left could point at it: of a reply that named
two topics as it said goodbye, all that was heard was «dime cuál de estos temas quieres
retomar». One rule for all that takes sentences out: a sentence that is left and points at
one that went is not said alone.

By rule, and only where the words point: «estos temas», «cuál de ellos», «como te decía». Any
other sentence is taken to stand, and so is one whose topics are named in what is left.

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Sequence, Set

from .closing import SENTENCE, plain

_THESE = r"(?:est|es|aquell)[oa]s"
# What no screen shows. Not «estos números» nor «estas opciones», which may well be on it.
_TOPICS = re.compile(
    rf"\b(?:{_THESE} (?:\w+ )?(?:temas|cursos|materias)"
    r"|(?:these|those) (?:\w+ )?(?:topics|subjects))\b"
)
# One of some: «cuál de estos quieres». Of some with a name, only to choose what to do.
_ONE_OF_THEM = re.compile(
    rf"\b(?:(?:cual(?:es)?|algun[oa]|un[oa]|cualquiera) de"
    rf" (?:{_THESE}|ell[oa]s|l[oa]s (?:dos|tres))"
    r"|(?:which|any|either|one) (?:one )?of (?:these|those|them|the (?:two|three)))\b"
)
# Or none of them named at all: «¿cuál prefieres?».
_WHICH = re.compile(
    r"^\W*(?:(?:y|entonces|ahora|dime|so|and|now|tell me),? )*(?:¿ ?)?(?:(?:con|por) )?"
    r"(?:cual(?:es)?|which(?: one)?) (?:prefieres|quieres|te gustaria|retomamos|practicamos"
    r"|repasamos|(?:do|would) you (?:want|like|prefer)|shall we)(?: \w+){0,4}\W*$"
)
_TO_DO = re.compile(
    r"\b(?:quieres|quisieras|prefieres|gustaria|retom\w+|repas\w+|practi\w+|segui\w+|empez\w+"
    r"|want|like|prefer|review|start|work on|go on|go back)\b"
)
# What was said before.
_AS_I_SAID = re.compile(
    r"\b(?:como (?:te|les) (?:decia|dije|comentaba|contaba|conte|mencione)|como deciamos"
    r"|(?:as|like) i (?:said|was saying|mentioned|told you))\b"
)
# Two things or more, one after another: «las fracciones y los gráficos». Not «y ahora».
_SOME = re.compile(
    r"\w,? (?:[ouey]|or|and) (?!\d|(?:ahora|luego|despues|entonces|asi|me|te|se|nos|l[eo]|que|si|no"
    r"|ya|e?s|son|era|vamos|dime|seguimos|muy|now|then|so|i|we|you|it|that|is|are|let)\b)\w"
    r"|: ?[^\W\d]+(?: \w+){0,3}, \w"
)
_MANY = re.compile(r"\d+(?:[.,/]\d+)*")


def _has(sentence: str, things: bool) -> bool:
    """Whether the sentence names more than one: of what to do (``things``), or numbers."""
    return bool(_SOME.search(sentence)) if things else len(_MANY.findall(sentence)) > 1


def _points_at_what_went(said: Sequence[str], at: int, gone: Set[int]) -> bool:
    """Whether the sentence ``at`` of those ``said``, read without accents, points at one of
    those ``gone``: the nearest that names what it speaks of."""
    one, before = said[at], range(at - 1, -1, -1)
    if _AS_I_SAID.search(one):
        return any(i in gone for i in before)
    topics = _TOPICS.search(one)
    pointed = topics or _ONE_OF_THEM.search(one) or _WHICH.search(one)
    if pointed is None:
        return False
    to_do = bool(topics or _TO_DO.search(one))
    after = range(at + 1, len(said))
    if _has(one[pointed.end() :], to_do) or any(
        _has(said[i], to_do) for i in after if i not in gone
    ):
        return False
    named = next((i for i in (*before, *after) if _has(said[i], to_do)), None)
    return topics is not None if named is None else named in gone


def alone(reply: str, rest: str) -> str:
    """What is left of a reply (``rest``) once sentences were taken out of it, without those
    that point at one that went with them. ``rest`` itself when all of it stands."""
    whole, left = ([one.strip() for one in SENTENCE.findall(text)] for text in (reply, rest))
    if len(left) >= len(whole):
        return rest
    at = 0
    where: list[int | None] = []
    for one in left:
        # One written anew is in no place of the reply, and stands.
        place = next((i for i in range(at, len(whole)) if whole[i] == one), None)
        where.append(place)
        at = at if place is None else place + 1
    gone = set(range(len(whole))) - set(where)
    said = [" ".join(plain(one).replace("’", " ").replace("'", " ").split()) for one in whole]
    hangs = [i is not None and _points_at_what_went(said, i, gone) for i in where]
    if not any(hangs):
        return rest
    parts = zip(SENTENCE.findall(rest), hangs, strict=True)
    return "".join(one for one, off in parts if not off).strip()
