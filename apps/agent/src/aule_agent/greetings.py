"""How a session opens: a greeting and one question to break the ice.

Written and read by people, like the fixed replies: the first words a student
hears do not need a model, and saying them at once is two to three seconds
sooner than writing them. There are enough of them, taken in turn, that a
student who comes three times a week does not hear the same one for a month.
"""

import random

from . import written
from .script import Reviewed

_HELLO = {"es": ("¡Hola!", "¡Hola, {name}!"), "en": ("Hi!", "Hi, {name}!")}

# Every session says the tutor is AI (Peru D.S. 115-2025-PCM art. 25; ICO children's
# code standard 4; EdSAFE S.A.F.E. by Design), also when its first question changes.
_INTRODUCTION = {
    "es": "Mi nombre es {tutor}. Soy tu tutor de inteligencia artificial.",
    "en": "My name is {tutor}. I'm your artificial intelligence tutor.",
}
GREETINGS: dict[str, tuple[str, ...]] = {
    "es": (
        "Cuéntame, ¿cómo te fue hoy?",
        "¿Qué fue lo mejor de tu día?",
        "Antes de empezar, cuéntame: ¿cómo va tu semana?",
        "¿Qué hiciste hoy en el cole?",
        "¿Cómo te sientes hoy?",
        "Cuéntame algo bueno que te haya pasado hoy.",
        "¿Qué tal estuvo tu día, tranquilo o movido?",
        "¿Jugaste a algo hoy?",
        "Antes de trabajar, dime: ¿qué fue lo más divertido de hoy?",
        "¿Cómo te fue en el cole?",
    ),
    "en": (
        "Tell me, how did today go?",
        "What was the best part of your day?",
        "Before we start, tell me: how is your week going?",
        "What did you do at school today?",
        "How are you feeling today?",
        "Tell me one good thing that happened today.",
        "How was your day, quiet or busy?",
        "Did you play anything today?",
        "Before we work, tell me: what was the most fun today?",
        "How did school go?",
    ),
}

# A student's first session also says who sees it, in words a six-year-old follows
# (ICO children's code, standard 11). One short sentence: a greeting is heard, not
# read, and a first session's ran past sixty words.
_FIRST_SESSION = {
    "es": "Tu familia recibe un resumen de lo que hacemos.",
    "en": "Your family gets a summary of what we do.",
}

# On session zero nobody chose an activity: the tutor asks its first question. It
# does not say what the session is for, as no session announces its plan.
_SESSION_ZERO = {
    "es": "¿Qué te gusta hacer?",
    "en": "What do you like doing?",
}

# A session that goes over a question of the student's exam opens on it, with
# the question on the board: asked how their day went, they told of the exam.
_EXAM_REVIEW = {
    "es": ("Mira esta pregunta de tu examen.", written.THOUGHT, written.START),
    "en": (
        "Look at this question of your test.",
        "How did you work it out?",
        "Where would you start?",
    ),
}
# The same with the question not on the board yet: read aloud, or, with no words
# of it to read, for the tutor to put up next.
_EXAM_UNDRAWN = {
    "es": (
        "Vamos a ver una pregunta de tu examen.",
        "Vamos a ver unas preguntas de tu examen. ¿Empezamos?",
    ),
    "en": (
        "Let's look at a question of your test.",
        "Let's look at some questions of your test. Shall we start?",
    ),
}


def greeting(
    language: str,
    tutor: str,
    name: str | None = None,
    session_number: int | None = None,
    session_zero: bool = False,
    review: Reviewed | None = None,
    offer: bool = False,
) -> str:
    """The greeting for this session.

    With the number of the student's session they are taken in turn, so two
    sessions in a row never open the same way; without it, one at random. Every
    one says that the tutor is an AI; the first session (number 0) also says
    that the family gets a summary, and a session zero asks what they like. One
    that goes over a question of an exam (``review``) asks about it. Before the
    ``offer`` of a practice nothing is asked, as the offer is the question.
    """
    plain, named = _HELLO[language]
    hello = named.format(name=name) if name else plain
    introduction = _INTRODUCTION[language].format(tutor=tutor)
    if offer:
        first = _FIRST_SESSION[language] if session_zero or session_number == 0 else ""
        return " ".join(filter(None, (hello, introduction, first)))
    if review is not None:
        look, thought, start = _EXAM_REVIEW[language]
        first = _FIRST_SESSION[language] if session_number == 0 else ""
        ask = thought if review.answered else start
        if review.show is None:
            look, all_of_it = _EXAM_UNDRAWN[language]
            if not review.reads:
                look, ask = all_of_it, ""
        return " ".join(filter(None, (hello, introduction, first, look, review.reads, ask)))
    choices = GREETINGS[language]
    if session_zero or session_number == 0:
        question = _SESSION_ZERO[language] if session_zero else choices[0]
        return f"{hello} {introduction} {_FIRST_SESSION[language]} {question}"
    question = (
        random.choice(choices) if session_number is None else choices[session_number % len(choices)]
    )  # noqa: S311
    return f"{hello} {introduction} {question}"
