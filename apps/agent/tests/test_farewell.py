import pytest

from aule_agent.farewell import said_goodbye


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
