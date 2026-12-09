"""How a session opens: a greeting and one question to break the ice.

Written and read by people, like the fixed replies: the first words a student
hears do not need a model, and saying them at once is two to three seconds
sooner than writing them. There are enough of them, taken in turn, that a
student who comes three times a week does not hear the same one for a month.
"""

import random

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
# (ICO children's code, standard 11).
_FIRST_SESSION = {
    "es": "Te ayudo a pensar tus tareas, y al final tu familia recibe un resumen "
    "de lo que hicimos.",
    "en": "I help you think through your homework, and afterwards your family gets a summary "
    "of what we did.",
}

# On session zero nobody chose an activity, so the tutor introduces the guided session.
_SESSION_ZERO = {
    "es": "Hoy quiero conocerte: qué te gusta y cómo te va en el cole, y luego hacemos unos retos "
    "para ver cómo vas. Para empezar, cuéntame: ¿qué es lo que más te gusta hacer?",
    "en": "Today I want to get to know you: what you like and how school is going, "
    "and then we'll try a few challenges to see how you're doing. "
    "To start, tell me: what do you like doing most?",
}


def greeting(
    language: str,
    tutor: str,
    name: str | None = None,
    session_number: int | None = None,
    session_zero: bool = False,
) -> str:
    """The greeting for this session.

    With the number of the student's session they are taken in turn, so two
    sessions in a row never open the same way; without it, one at random. Every
    one says that the tutor is an AI; the first session (number 0) also says
    that the family gets a summary, and a session zero what it is for.
    """
    plain, named = _HELLO[language]
    hello = named.format(name=name) if name else plain
    introduction = _INTRODUCTION[language].format(tutor=tutor)
    choices = GREETINGS[language]
    if session_zero or session_number == 0:
        question = _SESSION_ZERO[language] if session_zero else choices[0]
        return f"{hello} {introduction} {_FIRST_SESSION[language]} {question}"
    question = (
        random.choice(choices) if session_number is None else choices[session_number % len(choices)]
    )  # noqa: S311
    return f"{hello} {introduction} {question}"
