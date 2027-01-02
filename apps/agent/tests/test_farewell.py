import pytest

from aule_agent.farewell import (
    answer_to_stopping,
    asks_to_leave,
    besides_leaving,
    keeps_them,
    mentions_leaving,
    offers_to_stop,
    said_goodbye,
    speaks_of_stopping,
    takes_the_offer_to_stop,
    without_offers,
)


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


# Regression: #976. «Otro y paramos» asks for one more, and to stop after it: read as
# words that ask to stop, it could close the session without the one they asked for.
@pytest.mark.parametrize(
    "said",
    [
        "otro y paramos",
        "uno más y ya",
        "Uno más, y ya, porfa.",
        "el último y me voy",
        "la última y chau",
        "Una más y me voy a dormir.",
        "Sí, una más y terminamos.",
        "No, uno más y ya me voy.",
        "dos más y paramos",
        "Termino esta y me voy.",
        "Me voy después de una más.",
        "¿Puedo hacer otra y me voy?",
        "one more and then stop",
        "One more, then I'm done.",
        "The last one and I have to go.",
        "Let me finish this one and then I go.",
    ],
)
def test_one_more_and_then_stop_closes_nothing_yet(said):
    assert not said_goodbye(said) and not mentions_leaving(said)
    assert not speaks_of_stopping(said) and asks_to_leave(said) == ""
    assert answer_to_stopping(said) == "no"
    for line in ("¿Seguimos con otro, o paramos aquí?", "Shall we do another, or stop here?"):
        assert not takes_the_offer_to_stop(line, said)


# But not when they want no other, have done it, or change their mind.
@pytest.mark.parametrize(
    "said",
    [
        "ya no quiero otro, paremos",
        "Ya no quiero otro y me voy.",
        "Ya hice el último y me voy.",
        "Ese era el último y me voy.",
        "Tengo otra clase y me voy.",
        "Son treinta y uno y me voy.",
        "Uno más y ya... no, mejor ya me voy.",
        "That was the last one and I'm leaving.",
        "I finished the last one and I have to go.",
    ],
)
def test_who_wants_no_other_may_still_leave(said):
    assert takes_the_offer_to_stop("¿Seguimos con otro, o paramos aquí?", said) or (
        mentions_leaving(said)
    )
    assert answer_to_stopping(said) == "yes"


# Regression: #954. A tired student who asked whether they could leave was told that the
# session went on: asked as a question, it was no goodbye.
@pytest.mark.parametrize(
    ("asks", "said"),
    [
        ("leave", "¿Ya puedo irme?"),
        ("leave", "ya puedo irme"),
        ("leave", "¿No puedo irme ya? porfa"),
        ("leave", "¿No puedo irme ya, porfa?"),
        ("leave", "¿Ya me puedo ir?"),
        ("leave", "Ya me cansé mucho, ¿ya puedo irme?"),
        ("leave", "¿Me puedo ir? Tengo sueño."),
        ("leave", "¿Me puedo ir a dormir?"),
        ("leave", "¿Ya me puedo retirar, profe?"),
        ("leave", "quiero irme ya, porfa"),
        ("leave", "Me quiero ir a mi casa."),
        ("leave", "Can I go now?"),
        ("leave", "I'm tired, can I leave please?"),
        ("leave", "Can't I go now?"),
        # With something else in it, or when, or why not: they are asked.
        ("stop", "Son 24, ¿ya puedo irme?"),
        ("stop", "¿Ya puedo irme o hago una más?"),
        ("stop", "¿Cuándo me puedo ir?"),
        ("stop", "¿Por qué no me puedo ir?"),
        ("stop", "Why can't I go?"),
        ("stop", "¿Puedo salir?"),
        ("stop", "¿Puedo parar?"),
        ("stop", "¿Ya puedo salir a jugar?"),
        ("stop", "¿Ya nos vamos?"),
        ("stop", "¿Podemos parar aquí? Mañana sigo con la 7."),
        ("stop", "¿Podemos parar acá? Mañana sigo con la 7."),
        ("stop", "¿Podemos dejarlo ahí?"),
        ("stop", "Can we stop here? I'll do number 7 tomorrow."),
        ("stop", "Ya porfa, estoy cansada."),
        ("stop", "Ya quiero descansar."),
        ("stop", "no puedo irme ya porfa"),
        # It may be of a story.
        ("stop", "Ella dice: ¿puedo irme?"),
        ("", "¿Cómo se escribe «¿puedo irme?»"),
        ("", "No puedo irme todavía."),
        ("", "Todavía no puedo irme, falta una."),
        ("", "Ya no puedo irme."),
        ("", "No me quiero ir."),
        ("", "I can't go yet."),
        ("", "¿Puedo salir a la pizarra?"),
        ("", "¿Me puedo ir al baño?"),
        ("", "¿Puedo irme a la siguiente?"),
        ("", "Can I go to the next one?"),
        ("", "Can I go first?"),
        ("", "¿Podemos parar un rato?"),
        ("", "¿Puedo terminar esta?"),
        ("", "Ya quiero descansar un rato."),
        ("", "Ya porfa, estoy cansada, dame otra."),
        ("", "¿Hacemos una más y paramos?"),
        ("", "Can we stop for a break?"),
        ("", "Estoy cansada de las fracciones."),
        ("", "Ya no quiero más."),
        ("", "24"),
    ],
)
def test_who_asks_whether_they_may_leave_asks_to(asks, said):
    assert asks_to_leave(said) == asks
    if asks:
        assert speaks_of_stopping(said)
    if asks == "leave":
        assert mentions_leaving(said) and answer_to_stopping(said) == "yes"


def test_what_else_they_say_is_read_without_what_asks_to_leave():
    assert besides_leaving("Son 24. ¿Ya puedo irme? Tengo sueño.") == "Son 24. Tengo sueño."
    assert besides_leaving("It's 24, can I stop now?") == "It's 24,"


@pytest.mark.parametrize(
    ("said", "speaks"),
    [
        ("Ya porfa, estoy cansada.", True),
        ("Ya quiero descansar.", True),
        ("no puedo irme ya porfa", True),
        ("Ya quiero descansar un rato.", False),
        ("Ya porfa, estoy cansada, dame otra.", False),
        ("Ya, son 24.", False),
        ("No puedo irme todavía.", False),
    ],
)
def test_who_has_had_enough_brings_up_stopping(said, speaks):
    assert speaks_of_stopping(said) is speaks


@pytest.mark.parametrize(
    ("keeps", "leaving", "reply"),
    [
        (True, False, "Todavía no puedes irte."),
        (True, False, "You can't leave yet."),
        (True, True, "Lo siento, la sesión sigue un momento más."),
        (True, True, "The session isn't over."),
        # Of a problem, when nobody asked to leave.
        (False, False, "La clase sigue 20 minutos más. ¿A qué hora termina?"),
        (False, True, "Claro, descansa. ¿Quieres que paremos por hoy?"),
        (False, True, "¿Por qué no puedes salir?"),
        (False, False, "No puedes ir del 3 al 7 con un solo salto."),
    ],
)
def test_a_reply_that_keeps_who_wants_to_leave_is_told(keeps, leaving, reply):
    assert keeps_them(reply, leaving=leaving) is keeps


# Regression: #910. Asked whether they wanted to stop, a student said «no, sigamos»
# and the session closed: any answer to that question backed the model's end.
@pytest.mark.parametrize(
    ("answer", "said"),
    [
        ("no", "No."),
        ("no", "nop"),
        ("no", "¿No?"),
        ("no", "Todavía no."),
        ("no", "no porfa, sigamos"),
        ("no", "no sigamos"),
        ("no", "¿Sigamos?"),
        ("no", "Quiero seguir."),
        ("no", "Una más, ¿sí?"),
        ("no", "No, una más y me voy."),
        ("no", "Sí, sigamos."),
        ("no", "No quiero parar todavía."),
        ("no", "Todavía no me voy."),
        ("no", "No, son 24."),
        ("no", "Not yet."),
        ("no", "No, let's keep going."),
        ("no", "One more, please?"),
        ("no", "I don't want to stop."),
        ("yes", "Sí."),
        ("yes", "ya"),
        ("yes", "Ok, paremos."),
        ("yes", "Sí, ya me voy."),
        ("yes", "No, ya me voy."),
        ("yes", "no ya me voy"),
        ("yes", "No, mejor paremos."),
        ("yes", "Sí, estoy cansada."),
        ("yes", "Ya no quiero más."),
        ("yes", "Sigamos mañana."),
        ("yes", "Yes, please."),
        ("yes", "No, I have to go."),
        ("yes", "Okay, let's stop."),
        ("", "mmm"),
        ("", "24"),
        ("", "5 por 4 son 20."),
        ("maybe", "Sí, son 24."),
        ("maybe", "¿Ya?"),
        ("", "No sé."),
        ("maybe", "Sí, pero primero dime si está bien."),
        ("maybe", "Sí, me gustó lo de hoy."),
        ("maybe", "Yes, that was fun."),
        # A yes and words that ask to stop, whatever else they say.
        ("yes", "siii ya acabé jeje. entonces paramos??"),
        ("yes", "siii paramos!! gracias aule, ya aprendí a restar"),
        ("yes", "ya dije que sí, paramos"),
        ("yes", "ya jeje, paramos!! me gustó lo de hoy"),
        ("yes", "yesss let's stop!! that was fun"),
        ("yes", "I already said yes, let's stop. I learned to subtract"),
        ("yes", "Te dije que sí."),
        # Regression: #950. A yes with why they want to was asked about again.
        ("yes", "Ya porfa, estoy cansado jaja."),
        ("yes", "sí, ya me cansé"),
        ("yes", "ya po, tengo sueño xd"),
        ("yes", "Sí, me duele la cabeza."),
        ("yes", "sí, muchas gracias por todo jeje"),
        ("yes", "Sí, mañana seguimos."),
        ("yes", "Yes, thank you so much, hehe."),
        ("yes", "yes pls, my head hurts"),
        # But not one that asks for something else, in the same breath too.
        ("maybe", "sí, estoy cansado hagamos otra cosa"),
        ("maybe", "ya, tengo sueño dime si está bien"),
        ("maybe", "Sí, quiero descansar un rato."),
        ("maybe", "yes I'm tired tell me the answer"),
        # But a wish to go on.
        ("no", "sí, pero otra más"),
        ("no", "sí quiero seguir"),
        ("no", "paramos después de una más"),
        ("no", "Sí, paramos después de una más."),
        ("no", "Yes, but one more."),
        ("no", "Let's stop after one more."),
        ("no", "Sí, cuando termine esta paramos."),
        ("no", "Yes, let's stop after this one."),
        ("no", "Sí, pero no paremos."),
        ("no", "Ya dije que no."),
        # A lost comma may turn it round: it closes nothing.
        ("", "no quiero seguir"),
        ("", "I don't get it."),
        ("", ""),
    ],
)
def test_what_they_answer_to_whether_to_stop(answer, said):
    assert answer_to_stopping(said) == answer


# Regression: #910. The tutor asked in its own words whether to go on or stop, they
# said to stop, and the fixed question was asked on top of it.
@pytest.mark.parametrize(
    ("line", "said", "stops"),
    [
        ("¡Muy bien! ¿Seguimos o paramos aquí?", "bueno paramos aquí, gracias", True),
        # «Acá» was not «aquí», and who said it with a headache was asked to jump.
        ("¿Quieres seguir con más, o paramos aquí?", "sí, paremos acá. me duele la cabeza", True),
        ("¿Quieres seguir con más, o paramos aquí?", "paremos ahí nomás", True),
        ("¿Quieres seguir con más, o paramos aquí?", "hasta ahí nomás, ya me cansé", True),
        ("¿Quieres seguir con más, o paramos aquí?", "la barra llega hasta ahí", False),
        ("¿Quieres seguir con más, o paramos aquí?", "no paremos acá", False),
        ("¿Seguimos o paramos aquí?", "parar porfa", True),
        ("¿Paramos aquí o hacemos una más?", "Sí, paramos.", True),
        ("¿Quieres seguir, o lo dejamos por hoy? Tú decides.", "¿Paramos?", True),
        ("Shall we keep going or stop here?", "Let's stop here, thanks.", True),
        ("Do you want to stop for now, or go on?", "okay, stop", True),
        # Regression: #950. That was all it asked, and a yes is one to that.
        ("Claro. ¿Quieres que paremos por hoy?", "ya porfa, estoy cansado jaja", True),
        ("¿Quieres que paremos por hoy, Ana?", "Sí.", True),
        ("¿Paramos aquí y seguimos mañana?", "dale", True),
        ("Do you want to stop for today?", "Yes, I'm tired.", True),
        ("¿Quieres parar?", "Sí, pero dime si está bien.", False),
        ("¿Quieres una más antes de parar?", "Sí.", False),
        ("¿Hacemos una más y paramos?", "Sí.", False),
        ("¿No quieres parar?", "Sí.", False),
        ("Can you finish now?", "Yes.", False),
        # A yes does not say which, nor does what they say to another question.
        ("¿Seguimos o paramos aquí?", "Sí.", False),
        ("¿Seguimos o paramos aquí?", "No paramos.", False),
        ("¿Seguimos o paramos aquí?", "Paramos después de una más.", False),
        ("¿Seguimos o paramos aquí?", "no quiero seguir", False),
        ("Shall we keep going or stop here?", "Yes.", False),
        ("Shall we keep going or stop here?", "I don't want to stop.", False),
        ("¿Quieres terminar este ejercicio?", "Paramos.", False),
        ("Paramos cuando quieras. ¿Cuántas quedan?", "Paramos.", False),
        ("Can you finish this one?", "Let's stop.", False),
        ("", "Paramos.", False),
    ],
)
def test_words_that_ask_to_stop_take_the_tutors_own_offer(line, said, stops):
    assert takes_the_offer_to_stop(line, said) is stops


@pytest.mark.parametrize(
    ("said", "speaks"),
    [
        ("Ya no quiero más.", True),
        ("Quiero parar.", True),
        ("no quiero seguir", True),
        ("Me tengo que ir.", True),
        ("Can we stop?", True),
        ("Estoy cansada de las fracciones.", False),
        ("Quiero terminar esta pregunta.", False),
        ("¿Podemos parar un rato?", False),
        ("No, sigamos.", False),
        ("Son 24.", False),
        ("I'm tired of fractions.", False),
    ],
)
def test_whether_they_bring_up_stopping(said, speaks):
    assert speaks_of_stopping(said) is speaks


# Regression: #976. Who kept asking for more was offered to stop turn after turn. Only the
# offer goes: what the sentence praises or asks to work out is still said.
@pytest.mark.parametrize(
    ("reply", "left"),
    [
        ("Muy bien. ¿Seguimos con otro, o paramos aquí?", "Muy bien. ¿Seguimos con otro?"),
        ("Muy bien, son 20, ¿seguimos o paramos?", "Muy bien, son 20, ¿seguimos?"),
        ("¿Probamos con 7 × 8, o paramos aquí?", "¿Probamos con 7 × 8?"),
        ("Ahora prueba con 7 × 8, ¿o paramos aquí?", "Ahora prueba con 7 × 8."),
        ("Son 20, ¿quieres que paremos por hoy?", "Son 20."),
        ("¿Quieres otro o prefieres parar, Ana?", "¿Quieres otro?"),
        ("¿Hacemos uno más, o lo dejamos por hoy?", "¿Hacemos uno más?"),
        ("¿Otro, o ya es suficiente por hoy?", "¿Otro?"),
        ("Bien. ¿Quieres parar o seguir?", "Bien."),
        ("Bien. ¿Qué prefieres, seguir o parar?", "Bien."),
        ("Bien. ¿Hacemos uno más y paramos?", "Bien."),
        ("Bien. Si quieres, paramos aquí.", "Bien."),
        # Regression: #1039. Said of the session, and not of the two of them.
        ("Bien. ¿Quieres que la sesión termine aquí, o seguimos con ángulos?", "Bien."),
        ("Bien. ¿Hacemos otro, o que la clase termine aquí?", "Bien. ¿Hacemos otro?"),
        ("Good. Do you want the session to end here, or shall we try shapes?", "Good."),
        ("Podemos parar cuando quieras.", ""),
        ("¿Paramos aquí y seguimos mañana?", ""),
        ("Great, 20, shall we do another or stop here?", "Great, 20, shall we do another?"),
        ("Would you like another one, or would you rather stop?", "Would you like another one?"),
        ("Good. Do you want to stop for today?", "Good."),
        ("If you want to stop, just tell me.", ""),
    ],
)
def test_an_offer_to_stop_is_taken_out_of_a_reply(reply, left):
    assert without_offers(reply) == left
    assert offers_to_stop(reply) and not offers_to_stop(left)


@pytest.mark.parametrize(
    "reply",
    [
        "Salta de 5 en 5. ¿En qué número hay que parar?",
        "¿Qué te falta para terminar?",
        "Solo te falta sumar 3 para terminar.",
        "¿Queda algo por sumar, o ya terminamos?",
        "¿Terminamos esta suma?",
        "Cuenta de 5 en 5 y paramos en 20.",
        "¿Por qué paramos aquí?",
        "¿La clase termina a las 3 o a las 4?",
        "¿La barra llega hasta acá, o hasta aquí?",
        "¿Hacemos otro, o cambiamos de tema?",
        "¿Sumamos o restamos?",
        "Puedes parar cuando llegues a 20.",
        "Paremos un momento y mira el 5.",
        "Which number do you stop at?",
        "Is there anything left to add, or are we done?",
        "Is that enough?",
        "Count to 20 and stop.",
    ],
)
def test_what_only_has_the_words_of_an_offer_is_said_whole(reply):
    assert without_offers(reply) is reply and not offers_to_stop(reply)
