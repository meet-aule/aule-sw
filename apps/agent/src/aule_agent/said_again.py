"""What a reply says again of the one before it. A model that reads its own last reply writes
its sentences again, and a student who was stuck heard «cuando quieras, retomamos la pregunta
con calma» for nine turns: «me dijiste lo mismo otra vez». The fixed lines are never said
twice running (``next_step.line``); this is for the model's own.

By rule, as what closes the session is left out (``closing``). A sentence that only tells
something is left out when the last reply had it. One that asks for something stays, as a
question still open is asked again, and so does what says how their answer went, which may
be the same for two answers. To who has to hear something new, a question said before is no
news either (``is_new``).

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Iterable

from . import answers, claims
from .closing import SENTENCE, plain
from .next_step import asks_for_something, takes_the_offer

# «Me gusta cómo piensas»: too short to be noticed.
FEW_WORDS = 5
# What a question asks about: «4 cajas con 2 lápices». Not the name of one: «la pregunta 4».
_GIVES = re.compile(r"(?<!pregunta )(?<!question )(?<!ejercicio )(?<!exercise )(?<!\w)\d")
_WORD = re.compile(r"\d+(?:[.,/]\d+)*|[^\W\d_]+")
# They want it again: «¿me lo repites?», «no te escuché», "say that again". Not who complains
# of it: «me dijiste lo mismo otra vez».
_THE_SAME = re.compile(
    r"\b(?:lo mismo|l[oa] misma|igual|ya (?:me |te )?(?:lo )?(?:dij\w+|repet\w+)|the same"
    r"|already (?:said|told)|(?:no|don t|stop|deja de) (?:\w+ )?(?:repi|repe)\w*)\b"
)
_AGAIN = re.compile(
    r"\b(?:repi[dt]\w*|repet\w*|repeat|otra vez|de nuevo|again|once more|como dijiste"
    r"|que (?:dijiste|dices)|what did you say|(?:no|didn t) (?:te |lo )?(?:escuch|oi|oy|hear)\w*"
    r"|perdon|pardon|sorry|mande"
    # Or the question itself, which they may not have in sight.
    r"|(?:cual|que) (?:es|era|dice|decia) (?:la|mi|esa) pregunta|no (?:la )?(?:veo|leo)|leem\w+"
    r"|what (?:is|was|s) the question|read it|can t (?:see|read) (?:it|the question))\b"
    r"|^\W*(?:que|como|what|eh|ah)\W*$"
)


def _bare(text: str) -> str:
    return " ".join(_WORD.findall(plain(text)))


def _told(lines: Iterable[str]) -> set[str]:
    return {_bare(sentence) for line in lines for sentence in SENTENCE.findall(line)}


def asks_to_hear_it(heard: str, line: str = "") -> bool:
    """Whether the student wants to hear the same again, or says yes to the tutor's ``line``
    that offers it: «¿Te lo repito?»."""
    said = plain(heard).replace("’", " ").replace("'", " ")
    if _AGAIN.search(said) is not None and _THE_SAME.search(said) is None:
        return True
    offers = [one for one in SENTENCE.findall(line) if "?" in one][-1:]
    return any(_AGAIN.search(plain(one)) for one in offers) and takes_the_offer(heard, line)


def _gives(sentence: str, language: str) -> bool:
    """Whether it has the numbers of what is asked after it, in digits or in words."""
    return _GIVES.search(_bare(answers.in_digits(sentence, language)[0])) is not None


def without(reply: str, before: Iterable[str], language: str) -> str:
    """The reply without the sentences that one of the texts ``before`` it has word for word,
    but those that ask for something, give the numbers of what is asked after them, or say
    how an answer went."""
    told, sentences = _told(before), SENTENCE.findall(reply)
    last = max((at for at, one in enumerate(sentences) if asks_for_something(one)), default=-1)

    def stays(at: int, sentence: str) -> bool:
        said = _bare(sentence)
        return (
            said not in told
            or len(said.split()) <= FEW_WORDS
            or asks_for_something(sentence)
            or (at < last and _gives(sentence, language))
            or claims.tells(sentence, "", language)
        )

    kept = [sentence for at, sentence in enumerate(sentences) if stays(at, sentence)]
    return reply if len(kept) == len(sentences) else "".join(kept).strip()


def only_repeats(reply: str, before: Iterable[str]) -> bool:
    """Whether all that the reply has is in the texts ``before`` it."""
    told = _told(before)
    return all(_bare(sentence) in told for sentence in SENTENCE.findall(reply))


def is_new(reply: str, before: Iterable[str], language: str) -> bool:
    """Whether the reply takes on who is stuck: it says or asks something that none of the
    texts ``before`` it has, or that they are right. No other «todavía no» does."""
    told = _told(before)
    return any(
        len(_bare(one).split()) > FEW_WORDS
        or asks_for_something(one)
        or claims.takes(one, "", language)
        for one in SENTENCE.findall(reply)
        if _bare(one) not in told
    )
