"""How a session opens: a greeting and one question to break the ice.

Written and read by people, like the fixed replies: the first words a student
hears do not need a model, and saying them at once is two to three seconds
sooner than writing them. There are enough of them, taken in turn, that a
student who comes three times a week does not hear the same one for a month.
"""

import random

# "{hello}" becomes the greeting with the student's name when it is known, and
# "{tutor}" the name the family chose for the tutor.
GREETINGS: dict[str, tuple[str, ...]] = {
    "es": (
        "{hello} Soy {tutor}, tu tutor de inteligencia artificial. Cuéntame, ¿cómo te fue hoy?",
        "{hello} Aquí {tutor}, tu tutor de inteligencia artificial. ¿Qué fue lo mejor de tu día?",
        "{hello} Soy {tutor}, tu tutor de inteligencia artificial. Antes de empezar, cuéntame: "
        "¿cómo va tu semana?",
        "{hello} Qué bueno que llegaste. Soy {tutor}, tu tutor de inteligencia artificial. "
        "¿Qué hiciste hoy en el cole?",
        "{hello} Soy {tutor}, tu tutor de inteligencia artificial. ¿Cómo te sientes hoy?",
        "{hello} Aquí estoy, soy {tutor}, tu tutor de inteligencia artificial. "
        "Cuéntame algo bueno que te haya pasado hoy.",
        "{hello} Soy {tutor}, tu tutor de inteligencia artificial. "
        "¿Qué tal estuvo tu día, tranquilo o movido?",
        "{hello} Soy {tutor}, tu tutor de inteligencia artificial. ¿Jugaste a algo hoy?",
        "{hello} Soy {tutor}, tu tutor de inteligencia artificial. "
        "Antes de trabajar, dime: ¿qué fue lo más divertido de hoy?",
        "{hello} Soy {tutor}, tu tutor de inteligencia artificial. ¿Cómo te fue en el cole?",
    ),
    "en": (
        "{hello} I'm {tutor}, your artificial intelligence tutor. Tell me, how did today go?",
        "{hello} {tutor} here, your artificial intelligence tutor. "
        "What was the best part of your day?",
        "{hello} I'm {tutor}, your artificial intelligence tutor. "
        "Before we start, tell me: how is your week going?",
        "{hello} Glad you made it. I'm {tutor}, your artificial intelligence tutor. "
        "What did you do at school today?",
        "{hello} I'm {tutor}, your artificial intelligence tutor. How are you feeling today?",
        "{hello} Here I am, I'm {tutor}, your artificial intelligence tutor. "
        "Tell me one good thing that happened today.",
        "{hello} I'm {tutor}, your artificial intelligence tutor. How was your day, quiet or busy?",
        "{hello} I'm {tutor}, your artificial intelligence tutor. Did you play anything today?",
        "{hello} I'm {tutor}, your artificial intelligence tutor. "
        "Before we work, tell me: what was the most fun today?",
        "{hello} I'm {tutor}, your artificial intelligence tutor. How did school go?",
    ),
}

_HELLO = {"es": ("¡Hola!", "¡Hola, {name}!"), "en": ("Hi!", "Hi, {name}!")}

# Every session opens saying that the tutor is an AI (Peru's AI regulation,
# D.S. 115-2025-PCM art. 25; the ICO children's code, standard 4; EdSAFE's
# S.A.F.E. by Design asks for it at the start of every session, not once). A
# student's first session also says who sees it, in words a six-year-old
# follows: their grown-up gets a summary (standard 11).
FIRST_GREETINGS: dict[str, str] = {
    "es": "{hello} Soy {tutor}, un tutor hecho con inteligencia artificial. "
    "Te ayudo a pensar tus tareas, y al final tu familia recibe un resumen de lo que hicimos. "
    "Cuéntame, ¿cómo te fue hoy?",
    "en": "{hello} I'm {tutor}, a tutor made with artificial intelligence. "
    "I help you think through your homework, and afterwards your family gets a summary "
    "of what we did. Tell me, how did today go?",
}

# Session zero (AUL-11): a first session nobody chose an activity for. The
# tutor leads it, so it opens saying what today is for, getting to know the
# student and then seeing how they are doing, and asks the first question of
# getting to know them. Its instructions come from the platform.
SESSION_ZERO_GREETINGS: dict[str, str] = {
    "es": "{hello} Soy {tutor}, un tutor hecho con inteligencia artificial. "
    "Te ayudo a pensar tus tareas, y al final tu familia recibe un resumen de lo que hicimos. "
    "Hoy quiero conocerte: qué te gusta y cómo te va en el cole, y luego hacemos unos retos "
    "para ver cómo vas. Para empezar, cuéntame: ¿qué es lo que más te gusta hacer?",
    "en": "{hello} I'm {tutor}, a tutor made with artificial intelligence. "
    "I help you think through your homework, and afterwards your family gets a summary "
    "of what we did. Today I want to get to know you: what you like and how school is going, "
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
    if session_zero:
        return SESSION_ZERO_GREETINGS[language].format(hello=hello, tutor=tutor)
    if session_number == 0:
        return FIRST_GREETINGS[language].format(hello=hello, tutor=tutor)
    choices = GREETINGS[language]
    index = session_number % len(choices) if session_number is not None else None
    chosen = choices[index] if index is not None else random.choice(choices)  # noqa: S311
    return chosen.format(hello=hello, tutor=tutor)
