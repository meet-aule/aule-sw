"""What the tutor says to the student suits a girl and a boy alike, and nothing else of what
it says changes. Every sentence is invented."""

import pytest

from aule_agent.anybody import FEMININE, MASCULINE, of_themselves, suits

# What the model wrote, and what is said.
GUESSES = [
    # By themselves.
    ("¡Muy bien! Lo hiciste tú sola.", "¡Muy bien! Lo hiciste por tu cuenta."),
    ("Lo resolviste tú solito, ¿viste?", "Lo resolviste por tu cuenta, ¿viste?"),
    ("Ahora inténtalo tú solo.", "Ahora inténtalo por tu cuenta."),
    ("Ahora tú sola: ¿cuánto es 7 más 5?", "Ahora por tu cuenta: ¿cuánto es 7 más 5?"),
    ("Tú sola encontraste el error.", "Tú encontraste el error."),
    ("Creo que tú sola puedes con esta.", "Creo que tú puedes con esta."),
    (
        "¿Quieres hacerlo tú sola o con una pista?",
        "¿Quieres hacerlo por tu cuenta o con una pista?",
    ),
    ("¿Lo intentas solo o con una pista?", "¿Lo intentas por tu cuenta o con una pista?"),
    ("Lo hiciste todo sola, desde el inicio.", "Lo hiciste todo por tu cuenta, desde el inicio."),
    ("Llegaste solo a la respuesta.", "Llegaste por tu cuenta a la respuesta."),
    ("¿Puedes resolverlo sola?", "¿Puedes resolverlo por tu cuenta?"),
    ("Inténtalo sola y me cuentas.", "Inténtalo por tu cuenta y me cuentas."),
    ("Te diste cuenta sola. ¡Genial!", "Te diste cuenta sin ayuda. ¡Genial!"),
    (
        "Te diste cuenta sola de que faltaba una decena.",
        "Te diste cuenta de que faltaba una decena.",
    ),
    ("Te diste cuenta tú solo de que sobraba 1.", "Te diste cuenta de que sobraba 1."),
    ("Cuenta tú sola los puntos.", "Cuenta sin ayuda los puntos."),
    # Themselves, after what they did: as alone.
    ("Corregiste el total tú misma.", "Corregiste el total por tu cuenta."),
    (
        "Descubriste la regla tú mismo: siempre sumas 3.",
        "Descubriste la regla por tu cuenta: siempre sumas 3.",
    ),
    ("Encontraste tú misma las dos filas.", "Encontraste por tu cuenta las dos filas."),
    ("Has contado los 14 puntos tú mismo.", "Has contado los 14 puntos por tu cuenta."),
    ("Compruébalo tú misma con la barra.", "Compruébalo por tu cuenta con la barra."),
    ("¿Quieres dibujarla tú mismo?", "¿Quieres dibujarla por tu cuenta?"),
    ("¿Por qué no lo compruebas tú misma?", "¿Por qué no lo compruebas por tu cuenta?"),
    ("Lo armaste, paso a paso, tú misma.", "Lo armaste, paso a paso, por tu cuenta."),
    ("Hiciste la cuenta tú misma.", "Hiciste la cuenta sin ayuda."),
    (
        "Te diste cuenta tú mismo de que faltaba una fila.",
        "Te diste cuenta de que faltaba una fila.",
    ),
    ("Te diste cuenta tú misma del cambio.", "Te diste cuenta del cambio."),
    ("Te diste cuenta tú solo del cambio.", "Te diste cuenta del cambio."),
    ("Te diste cuenta por ti mismo de que sobraba 1.", "Te diste cuenta de que sobraba 1."),
    (
        "Te diste cuenta del error tú mismo, contando las filas.",
        "Te diste cuenta del error sin ayuda, contando las filas.",
    ),
    # Before it, or of what was said, seen or chosen, it is only «tú».
    ("¿Tú mismo lo dibujaste?", "¿Tú lo dibujaste?"),
    ("Y tú mismo viste que sobraban 2.", "Y tú viste que sobraban 2."),
    ("En la tabla tú misma pusiste 14.", "En la tabla tú pusiste 14."),
    ("Sumaste 9 y 5, y tú misma lo corregiste.", "Sumaste 9 y 5, y tú lo corregiste."),
    ("Cuando terminaste tú misma viste el 14.", "Cuando terminaste tú viste el 14."),
    ("Lo dijiste tú misma: son 14.", "Lo dijiste tú: son 14."),
    ("Ahora explícamelo tú mismo.", "Ahora explícamelo tú."),
    ("Me lo contaste tú misma.", "Me lo contaste tú."),
    ("¡Fuiste tú misma!", "¡Fuiste tú!"),
    ("¡Fuiste tú solo!", "¡Fuiste tú!"),
    ("¿Quién lo resolvió? ¡Tú misma!", "¿Quién lo resolvió? ¡Tú!"),
    ("Lo sacaste por ti misma.", "Lo sacaste por tu cuenta."),
    ("Confía en ti mismo.", "Confía en ti."),
    ("Fuiste tú la que vio el error.", "Fuiste tú quien vio el error."),
    ("Eres tú el que decide.", "Eres tú quien decide."),
    ("Tú eres la que decide.", "Tú eres quien decide."),
    ("Quiero que lo intentes sola.", "Quiero que lo intentes por tu cuenta."),
    # Ready.
    ("Hoy vemos fracciones. ¿Estás lista?", "Hoy vemos fracciones. ¿Empezamos?"),
    ("¿Estás listo, Beto?", "¿Empezamos, Beto?"),
    ("Lee esto: 12 más 5. ¿Estás lista?", "Lee esto: 12 más 5. ¿Empezamos?"),
    ("Ana, ¿estás lista para empezar?", "Ana, ¿empezamos?"),
    ("¿Estás lista para comenzar con las restas?", "¿Empezamos con las restas?"),
    ("¿Y estás listo para seguir?", "¿Y seguimos?"),
    ("¿Ya estás lista?", "¿Seguimos?"),
    ("¿Lista?", "¿Vamos?"),
    ("¿Lista para seguir?", "¿Seguimos?"),
    ("¿Estás preparado para intentarlo?", "¿Te animas a intentarlo?"),
    ("¿Estás lista para el siguiente?", "¿Vamos con el siguiente?"),
    ("¿Te sientes listo para otra más difícil?", "¿Vamos con otra más difícil?"),
    ("¿Estás lista o quieres un momento?", "¿Empezamos o quieres un momento?"),
    ("Dime si estás listo para seguir.", "Dime si seguimos."),
    ("Cuando estés lista, me dices.", "Cuando quieras, me dices."),
    ("Cuando estés listo para seguir, avísame.", "Cuando quieras seguir, avísame."),
    ("Si ya estás lista, vamos con la resta.", "Si quieres, vamos con la resta."),
    ("Ya estás lista para sumar fracciones.", "Ya puedes sumar fracciones."),
    ("Creo que ya estás listo para algo más difícil.", "Creo que ya puedes con algo más difícil."),
    # Sure.
    ("¿Estás segura? Mira las decenas.", "¿De verdad? Mira las decenas."),
    ("¿Estás seguro, Beto?", "¿De verdad, Beto?"),
    ("¿Estás segura de que son 12?", "¿De verdad son 12?"),
    ("¿Estás completamente seguro de que no falta nada?", "¿De verdad no falta nada?"),
    ("¿Estás segura de eso?", "¿De verdad?"),
    ("¿Estás segura de tu respuesta?", "¿Te convence tu respuesta?"),
    ("¿Estás seguro de tus cuentas?", "¿Te convencen tus cuentas?"),
    ("¿Estás seguro del 13?", "¿Te convence el 13?"),
    ("¿Estás segura o quieres revisar?", "¿Te convence o quieres revisar?"),
    ("¿Qué tan segura estás?", "¿Cuánto confías en tu respuesta?"),
    ("¿Qué tan seguro estás del 12?", "¿Cuánto confías en el 12?"),
    ("Si no estás segura, dibújalo.", "Si tienes dudas, dibújalo."),
    (
        "Si no estás muy seguro de cuánto sale, cuenta otra vez.",
        "Si tienes dudas de cuánto sale, cuenta otra vez.",
    ),
    ("Si estás segura, escríbelo.", "Si no tienes dudas, escríbelo."),
    ("Si ya estás segura de tu resta, sigamos.", "Si ya no tienes dudas de tu resta, sigamos."),
    ("Cuando te sientas segura, dime.", "Cuando no tengas dudas, dime."),
    ("Está bien no estar seguro.", "Está bien tener dudas."),
    ("¿Segura que son 12?", "¿De verdad son 12?"),
    ("¿Te sientes más segura con las restas?", "¿Te sientes con más confianza con las restas?"),
    # Welcome.
    ("¡Bienvenida, Ana!", "¡Te doy la bienvenida, Ana!"),
    ("¡Hola, Beto, bienvenido a la clase!", "¡Hola, Beto, te doy la bienvenida a la clase!"),
    ("¡Bienvenido de nuevo!", "¡Qué bueno tenerte de vuelta!"),
    # How they are.
    ("¿Estás cansada?", "¿Te cansaste?"),
    ("Si estás un poco cansado, paramos.", "Si te cansaste un poco, paramos."),
    ("Te noto cansada.", "Parece que te cansaste."),
    ("Cuando estés cansada, me avisas.", "Cuando te canses, me avisas."),
    ("¿Estás cansado o seguimos?", "¿Te cansaste o seguimos?"),
    ("¿Te sientes perdida?", "¿Te perdiste?"),
    ("¿Estás aburrido de las sumas?", "¿Te aburriste de las sumas?"),
    ("¿Estás confundida?", "¿Tienes dudas?"),
    ("Te veo un poco confundido.", "Parece que tienes algunas dudas."),
    ("Si te quedas atascada, pide una pista.", "Si te atascas, pide una pista."),
    ("No te sientas frustrado.", "No te frustres."),
    ("¿Estás muy nervioso?", "¿Tienes muchos nervios?"),
    ("Tranquila, a todos nos pasa.", "No te preocupes, a todos nos pasa."),
    ("Tranquilo, no te preocupes.", "Con calma, no te preocupes."),
    ("Puedes estar muy orgullosa de tu trabajo.", "Puedes sentir mucho orgullo de tu trabajo."),
    ("Siéntete orgulloso.", "Siente orgullo."),
    ("Estuviste muy atenta a los signos.", "Prestaste mucha atención a los signos."),
    ("Fuiste muy cuidadoso con las decenas.", "Tuviste mucho cuidado con las decenas."),
    # Praise.
    ("¡Eres muy lista!", "¡Eres muy inteligente!"),
    ("¡Qué listo eres!", "¡Qué inteligente eres!"),
    ("Eres una niña muy lista.", "Eres muy inteligente."),
    ("Eres muy buena con las sumas.", "Te va muy bien con las sumas."),
    ("¡Eres una campeona!", "¡Eres genial!"),
    ("Eres un genio de las tablas.", "Eres genial con las tablas."),
    ("Ya eres toda una experta en fracciones.", "Ya sabes un montón de fracciones."),
    ("¡Muy bien, campeona!", "¡Muy bien!"),
    ("Tú puedes, campeón.", "Tú puedes."),
    ("Muy bien, campeona, ahora la resta.", "Muy bien, ahora la resta."),
    ("Campeón, ahora te toca.", "Ahora te toca."),
    ("¡Campeona! Son 12.", "¡Genial! Son 12."),
    ("Te felicito, campeona: 47 más 36 es 83.", "Te felicito: 47 más 36 es 83."),
    ("Eres más lista de lo que crees.", "Eres más inteligente de lo que crees."),
    ("¡Hola, amiga! ¿Qué tal?", "¡Hola! ¿Qué tal?"),
    # Two in one reply.
    (
        "¡Muy bien, campeona! Lo hiciste tú sola. ¿Estás lista para otra?",
        "¡Muy bien! Lo hiciste por tu cuenta. ¿Vamos con otra?",
    ),
]

# After what they did, «tú solo» is «alone» with more words behind it too.
ALONE = [
    (
        "Te corregiste tú solo al contar las columnas, buen trabajo.",
        "Te corregiste por tu cuenta al contar las columnas, buen trabajo.",
    ),
    ("Lo sacaste tú solo en la tabla.", "Lo sacaste por tu cuenta en la tabla."),
    ("Sumaste las filas tú solo y muy rápido.", "Sumaste las filas por tu cuenta y muy rápido."),
    ("Lo viste tú solo cuando dibujaste.", "Lo viste por tu cuenta cuando dibujaste."),
    ("Lo lograste tú solo porque contaste.", "Lo lograste por tu cuenta porque contaste."),
    ("Ya has contado tú solo en la barra.", "Ya has contado por tu cuenta en la barra."),
    ("Te diste cuenta tú solo al restar.", "Te diste cuenta sin ayuda al restar."),
    ("Fuiste tú solo en la última fila.", "Fuiste tú en la última fila."),
]

# Only the sentence about words stays, with what goes with it.
BESIDE_WORDS = [
    (
        'Tranquila, al inicio cuesta. El color del sol es "yellow". '
        "¿Cuál de las dos palabras te suena más?",
        'No te preocupes, al inicio cuesta. El color del sol es "yellow". '
        "¿Cuál de las dos palabras te suena más?",
    ),
    (
        "¡Muy bien, campeona! Esa palabra rima con gato. ¿Estás lista para otra?",
        "¡Muy bien! Esa palabra rima con gato. ¿Vamos con otra?",
    ),
    (
        "¿Estás listo? Vamos a leer una oración.",
        "¿Empezamos? Vamos a leer una oración.",
    ),
    (
        "Lo hiciste tú sola.\nAhora busca otra palabra.",
        "Lo hiciste por tu cuenta.\nAhora busca otra palabra.",
    ),
    (
        "Tranquilo. No te preocupes por las sílabas.",
        "Con calma. No te preocupes por las sílabas.",
    ),
    (
        "¿Estás cansada? Lee esta oración. Estás cansada. ¿Cuál es el adjetivo?",
        "¿Te cansaste? Lee esta oración. Estás cansada. ¿Cuál es el adjetivo?",
    ),
]

# What is said as the model wrote it.
STAYS = [
    # «Solo» that is only.
    "Solo faltan 3.",
    "Tú solo dime cuántas hay.",
    "Ahora tú solo suma las decenas.",
    "Hiciste solo dos pasos.",
    "¿Puedes hacerlo solo con sumas?",
    "Inténtalo solo con las unidades.",
    "Llegaste solo a 12.",
    "Sumaste solo en la primera fila.",
    "Contaste bien y tú solo en la última fila fallaste.",
    "Hazlo tú solo cuando termine la música.",
    "Lo hiciste tú solo al final.",
    # Of things, and of others.
    "Haz una lista de números.",
    "¿Lista de números o tabla?",
    "¿Listo?",
    "Listo, ahora la resta.",
    "Es la misma cantidad en el mismo lado.",
    "Tu misma respuesta sirve aquí.",
    "Dejaste la equis sola en un lado.",
    "Pusiste una ficha sola.",
    "Ana está cansada y se fue sola.",
    "Ana quiere hacerlo sola.",
    "Beto está listo para la carrera.",
    "La cuerda está segura.",
    "El equipo campeón ganó 3 partidos.",
    "Rosa, campeona de ajedrez, ganó 3 partidas.",
    "La campeona ganó 4 medallas.",
    "Te doy la bienvenida.",
    "Un día tranquilo tiene 24 horas.",
    "Estas perdidas suman 12 soles.",
    "Estoy lista para ayudarte.",
    "Ana tiene una amiga, Rosa.",
    # Quoted, told and of words.
    "El cartel dice «¿estás lista?» en letras rojas.",
    'Lee esto: "lo hiciste tú sola".',
    "¿Estás lista?, preguntó Ana.",
    "Repite conmigo: ¿estás lista?",
    "Traduce: estás cansada.",
    "Rosa le dice a Luis: ¿estás seguro?",
    "En «estás cansada», ¿cuál es el adjetivo?",
    "¿Cuál palabra va aquí: estás cansada o estás cansado?",
    # What goes with a sentence about words: before it, after it, and given by it.
    "Estás cansada. ¿Cuál es el adjetivo?",
    "Ponlo en femenino. Estás cansado.",
    "¿Cuál oración va bien? a) Estás cansada. b) Estás cansado.",
    "¿Cuál oración va bien?\n- Estás cansada\n- Estás cansado",
    "Lee esta oración. ¿Estás lista?",
    "Completa la siguiente frase:\n¿Estás lista?",
    'Estás cansada es "you are tired". ¿Cuál de las dos palabras es nueva?',
    # No sure way to put them.
    "Si estás cansada o aburrida, dime.",
    "¿Estás lista o cansada?",
    "No estás lista para eso.",
    "No estás sola, yo te ayudo.",
    "Si no estás segura ahí, sal y avisa.",
    "¡Bienvenido/a!",
    "¿Estás segura de haber sumado todo?",
    "¿Estás lista para tu examen?",
    "Sé tú misma.",
    "Si tienes miedo en casa, cuéntame: ¿estás segura?",
    # They suit anybody.
    "Lo hiciste por tu cuenta. ¿Empezamos?",
    "¿De verdad son 12?",
    "",
]


# Regression: #1046. It called «campeona», or asked «¿estás listo?», someone it knew nothing of.
@pytest.mark.parametrize(("written", "said"), GUESSES)
def test_what_guesses_is_put_so_that_it_suits_anybody(written, said):
    assert suits(written) == said


# Regression: #1059. «Te corregiste tú solo al contar» was taken for «only».
@pytest.mark.parametrize(("written", "said"), ALONE)
def test_alone_after_what_they_did_is_put_with_more_words_behind_it(written, said):
    assert suits(written) == said


# Regression: #1059. One «palabras» left «Tranquila, …», two sentences before, as written.
@pytest.mark.parametrize(("written", "said"), BESIDE_WORDS)
def test_what_is_said_to_them_beside_an_exercise_about_words_is_put(written, said):
    assert suits(written) == said


@pytest.mark.parametrize(("written", "said"), GUESSES + ALONE + BESIDE_WORDS)
def test_what_was_put_once_stays(written, said):
    assert suits(said) == said


@pytest.mark.parametrize("written", STAYS)
def test_what_is_not_of_the_student_stays_as_written(written):
    assert suits(written) == written


@pytest.mark.parametrize(
    ("said", "theirs"),
    [
        ("estoy cansada", {FEMININE}),
        ("Ya estoy listo", {MASCULINE}),
        ("no estoy segura", {FEMININE}),
        ("estoy un poco confundido", {MASCULINE}),
        ("lo hice yo sola", {FEMININE}),
        ("lo hice solito", {MASCULINE}),
        ("lo hice solo", {MASCULINE}),
        ("¿puedo hacerlo sola?", {FEMININE}),
        ("quiero hacerlo sola", {FEMININE}),
        ("soy buena en mate", {FEMININE}),
        ("soy un niño", {MASCULINE}),
        ("estoy cansado pero ya estoy lista", {FEMININE, MASCULINE}),
        # Nothing of themselves.
        ("yo solo quiero una", set()),
        ("lo hice solo con sumas", set()),
        ("listo", set()),
        ("la lista está lista", set()),
        ("mi hermana está cansada", set()),
        ("mi hermana dice estoy cansada", set()),
        ("«estoy cansada»", set()),
        ("no soy niña", set()),
        ("son doce", set()),
        ("", set()),
    ],
)
def test_the_form_the_student_uses_of_themselves(said, theirs):
    assert of_themselves(said) == theirs


def test_the_form_they_use_of_themselves_is_theirs():
    reply = "Lo hiciste tú sola. ¿Estás lista?"

    assert suits(reply, of_themselves("ya estoy lista")) == reply
    assert suits(reply, of_themselves("ya estoy listo")) == suits(reply)
    assert (
        suits("Lo hiciste tú solo. ¿Estás lista?", {MASCULINE}) == "Lo hiciste tú solo. ¿Empezamos?"
    )
