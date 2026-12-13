import pytest

from aule_agent.farewell import mentions_leaving, said_goodbye


@pytest.mark.parametrize(
    "said",
    [
        "Chau",
        "¡Adiós, Aule!",
        "ya, chaito",
        "bueno, hasta mañana",
        "nos vemos",
        "ya me voy",
        "Me tengo que ir.",
        "me voy a dormir",
        "bye bye",
        "OK, see you tomorrow",
        "I have to go",
        "¡Chau, nos vemos!",
        "Quiero terminar la sesión.",
        "Aule, ¿podemos cerrar esta tutoría por hoy, por favor?",
        "Ya no quiero seguir hoy.",
        "Quisiera terminar la clase.",
        "¿Podemos dejarlo aquí por hoy?",
        "I want to end the session.",
        "I'd like to finish this lesson now, please.",
        "Can you stop the session?",
        "I don’t want to keep going today.",
        "Okay, let’s stop here.",
        "I’m leaving.",
        "I got 3/4. Bye!",
        "Me salió 31, chau Aule",
        "Cierra la sesión, por favor.",
        "Close the session, please.",
    ],
)
def test_a_clear_goodbye_is_one(said):
    assert said_goodbye(said)


@pytest.mark.parametrize(
    "said",
    [
        "",
        "me voy a equivocar",
        "¿cuánto es tres cuartos más un cuarto?",
        "no me quiero ir",
        "ya terminé el ejercicio",
        "mi abuela dice adiós a todos los que pasan por la calle cuando sale a comprar pan",
        "chaucha",
        "No quiero terminar la sesión.",
        "Todavía no me voy.",
        "Si digo chau, ¿se acaba la clase?",
        "Mi abuela dice adiós.",
        "¿Cómo se dice «quiero terminar la sesión»?",
        "«Quiero terminar la sesión»",
        "Quiero terminar este ejercicio.",
        "Ya no quiero seguir hoy con fracciones.",
        "¿Podemos parar un rato?",
        "I don’t want to end the session.",
        "If we end the lesson, what happens?",
        "She said goodbye.",
        '"Bye"',
        "I want to finish the exercise.",
        "Can we stop for a break?",
        "I have to go over this problem again.",
        "No quiero seguir viviendo.",
        "I don't want to keep living.",
        "Thanks, Aule.",
    ],
)
def test_anything_else_is_not(said):
    assert not said_goodbye(said)


# Regression: #577, a student who asked to end the session in a longer sentence
# was told they were understood, and the session stayed open. Such a turn goes
# to the model, and what it says of leaving lets the model's end_session close
# the session at once; after any other turn the student is asked first.
@pytest.mark.parametrize(
    ("said", "leaving"),
    [
        ("Ya llegó mi papá y me tengo que ir, cierra la sesión.", True),
        ("Bueno profe, ya me voy a almorzar, chau.", True),
        ("My dad is here and I have to go, please close the session.", True),
        ("That was fun but I need to go now, see you tomorrow!", True),
        ("No, ya me tengo que ir.", True),
        ("Ya no quiero seguir hoy, tengo sueño.", True),
        ("Estoy cansada de las fracciones.", False),
        ("Ya no quiero hacer este ejercicio.", False),
        ("I'm tired of fractions.", False),
        ("Can we do something else?", False),
        # Regression: #580, said the other way round, the words of a goodbye are
        # never the key that closes a session.
        ("No quiero terminar la sesión todavía, falta un ejercicio.", False),
        ("Todavía no me voy, espera que busco mi cuaderno.", False),
        ("I don't want to end the session, I want another problem.", False),
        ("I do not want to stop the lesson yet.", False),
    ],
)
def test_a_goodbye_inside_a_longer_turn_is_read_as_leaving(said, leaving):
    assert mentions_leaving(said) is leaving
    # None of them is a goodbye on its own: the model answers the turn.
    assert not said_goodbye(said)
