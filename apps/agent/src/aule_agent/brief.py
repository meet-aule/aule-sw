"""A long reply said short: its last request, and what leads to it.

The tutor's rules ask for two short sentences a turn, twenty-five words in
all, and the model writes more: in typed sessions with the real model
(2026-12-12) a third of its replies went over twenty-five words, and six
wordings of the rule changed nothing. A child who listens loses a long turn
before its question comes.

So a reply that breaks both limits is not said whole. What is said ends on
the last sentence that asks the student for something, which is what they
answer next, with the sentence before it: a question is about what was said
right before it (the exercise it asks about, the step it names, the reason
it follows from). When none is a question, what they are told to do is one too
(``next_step.asks_for_something``): «prueba ahora con 4/5» was the sentence left
out, and the student had nothing to do. More of what leads to it is said while it fits, and then
the reply's first sentence, which answers what the student said; it is always said
when they had something to be answered (``opening``: what they told of their
day). And the sentence that says whether they were right (``tells``) is said
wherever it stands and whatever else goes: a child who was right heard only
the next task. The rest is
not said, and is not kept in the conversation either: the model reads what
the student heard, and says the rest in a later turn if it still matters. By
rule, like the goodbyes (``closing``): what is left out must not depend on
the model that wrote it, and no second call is made for it, so nothing waits
longer.
"""

import re
from collections.abc import Callable

from .asking import asks
from .closing import SENTENCE, closes
from .next_step import asks_for_something

# The two limits the model is given ("at most two short sentences per turn,
# twenty-five words in all"). A reply within either is said whole. Of one
# over both, two sentences are always said, and more only within the words.
# A sentence is never cut.
MAX_SENTENCES = 2
MAX_WORDS = 25

# A point inside a number ("2.5", "1.000") ends no sentence, and ``SENTENCE``
# reads it as an end.
_POINT_IN_A_NUMBER = re.compile(r"\d\.\d")


def _words(text: str) -> int:
    return len(text.split())


# A first sentence of no more words («¡Qué bonito!») is said with the next one.
FEW_WORDS = 3


def short(
    reply: str,
    *,
    opening: bool = False,
    tells: Callable[[str], bool] = lambda sentence: False,
    requests: bool = True,
) -> str:
    """What is said of a reply the model wrote: itself, when it has at most
    two sentences or at most twenty-five words. Of a longer one, its last
    sentence that asks the student for something (``asking.asks``, or else
    ``next_step.asks_for_something``) and the one before it, the sentences
    before those while all fit in twenty-five words, and then its first
    sentence if it fits too; or its first two sentences when none asks. With
    ``opening``, how the reply begins is said whether it fits or not: its
    first sentence, and the second after one of very few words. So is
    the first sentence that ``tells`` them whether they were right, unless it
    comes after the request. Without ``requests``, only a question asks: one of
    the engine's comes after it.

    Said whole too: a reply that closes the session (``closing.closes``),
    which is the tutor's goodbye where one is allowed, and one with a point
    inside a number, which would be cut there.
    """
    sentences = SENTENCE.findall(reply)
    if len(sentences) <= MAX_SENTENCES or _words(reply) <= MAX_WORDS:
        return reply
    if _POINT_IN_A_NUMBER.search(reply) or any(map(closes, sentences)):
        return reply
    last = _last(sentences, asks)
    if last is None and requests:
        last = _last(sentences, asks_for_something)
    if last is None:
        said = {*range(MAX_SENTENCES), *_verdict(sentences, tells)}
        return "".join(sentences[at] for at in sorted(said)).strip()
    first, words = last, _words(sentences[last])
    while first > 0 and (
        last - first + 1 < MAX_SENTENCES or words + _words(sentences[first - 1]) <= MAX_WORDS
    ):
        first -= 1
        words += _words(sentences[first])
    begins = 0
    if opening:
        begins = 2 if _words(sentences[0]) <= FEW_WORDS else 1
    elif words + _words(sentences[0]) <= MAX_WORDS:
        begins = 1
    said = {
        *range(min(begins, first)),
        *_verdict(sentences[:first], tells),
        *range(first, last + 1),
    }
    return "".join(sentences[at] for at in sorted(said)).strip()


def _last(sentences: list[str], asked: Callable[[str], bool]) -> int | None:
    return next((at for at in reversed(range(len(sentences))) if asked(sentences[at])), None)


def _verdict(sentences: list[str], tells: Callable[[str], bool]) -> list[int]:
    """Where the first sentence that says whether they were right stands."""
    return [at for at, sentence in enumerate(sentences) if tells(sentence)][:1]
