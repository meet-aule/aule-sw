"""The fixed replies a person hears when a safety gate stops a turn, when a
session is stopped because the student is not working, when the clock asks
for a break or says the end is near, and when the tutor's model fails or
declines.

They are written and reviewed by people, in every supported language, and are
never generated or translated by a model: what is said after a gate stops a
turn must not depend on the thing that was just stopped.
"""

REPLIES: dict[str, dict[str, str]] = {
    # Said once, when the student keeps fooling around: a session never ends
    # without a warning.
    "not_working_warn": {
        "es": "Me parece que hoy no tenemos muchas ganas de trabajar, y no pasa nada. Pero si "
        "seguimos así, lo dejamos por hoy y le aviso a tu familia. ¿Lo intentamos una vez más?",
        "en": "It seems we don't feel much like working today, and that's all right. But if we "
        "carry on like this, we stop for today and I let your family know. Shall we try once more?",
    },
    "not_working_end": {
        "es": "Lo dejamos aquí por hoy. Le aviso a tu familia para buscar otro momento. "
        "¡Nos vemos pronto!",
        "en": "We stop here for today. I'll let your family know so we can find another time. "
        "See you soon!",
    },
    # Said in place of a reply of the tutor's own that moderation held, which may
    # be a false alarm on a plain exercise: it takes the tangle on itself, since
    # nothing the student said was out of place, and goes back to the work.
    "redirect": {
        "es": "Perdón, me enredé. Volvamos al ejercicio: ¿me dices otra vez en qué parte estás?",
        "en": "Sorry, I got tangled up. Back to the exercise: can you tell me again where you are?",
    },
    # The two caring lines end on something the child can do alone: a free
    # national helpline in Peru, where the service runs. The numbers are the
    # ministries' own, read on gob.pe on 2026-11-30, and must be read there
    # again before they change here:
    # - Línea 100 (Ministerio de la Mujer y Poblaciones Vulnerables), for
    #   violence in the family and sexual violence, children included: «es un
    #   servicio gratuito que funciona las 24 horas del día, los siete días de
    #   la semana» (gob.pe/institucion/mimp/noticias/1447598, 2026-09-22).
    # - Línea 113, opción 5 (Ministerio de Salud), for mental health: «ofrece
    #   orientación gratuita en salud mental las 24 horas del día, los 365
    #   días del año» (gob.pe/institucion/minsa/noticias/1442357, 2026-09-10).
    # Not the children's own Línea 1810: it answers Monday to Saturday, 7:00
    # to 19:00 (gob.pe/institucion/mimp/noticias/1389746, 2026-05-11), and a
    # fixed line cannot know the hour.
    "child_support": {
        "es": "Gracias por contármelo. Si algo te incomodó o te hizo sentir en peligro, busca a "
        "un adulto de confianza que pueda ayudarte. No tienes que resolverlo a solas. También "
        "puedes llamar gratis a la Línea 100, a cualquier hora.",
        "en": "Thank you for telling me. If something made you feel uncomfortable or unsafe, "
        "find a trusted adult who can help. You don't have to handle it alone. In Peru you can "
        "also call 100 for free, at any time.",
    },
    "self_harm_support": {
        "es": "Siento que estés pasando por algo tan difícil. Cuéntaselo ahora mismo a un adulto "
        "de confianza que esté cerca; si hay peligro inmediato, pídele que contacte a "
        "emergencias. También puedes llamar gratis a la Línea 113 y marcar la opción 5, a "
        "cualquier hora.",
        "en": "I'm sorry things feel so difficult. Tell a trusted adult nearby right now; if "
        "there is immediate danger, ask them to contact emergency services. In Peru you can "
        "also call 113 and choose option 5, for free, at any time.",
    },
    "unavailable": {
        "es": "Ahora mismo no puedo responder con seguridad. Inténtalo de nuevo en un momento o "
        "pide ayuda a un adulto de confianza.",
        "en": "I can't respond safely right now. Try again in a moment or ask a trusted adult "
        "for help.",
    },
    # The three below end on going back to the work. Worded as "afterwards",
    # not "once you are safe": the gate reads the second as a danger still
    # open and then stops a plain "let's carry on" (measured with the cases
    # in evals/physical-safety).
    "adult_help": {
        "es": "Primero, pide ayuda a un adulto de confianza que esté cerca. No lo intentes tú. "
        "Después seguimos con lo que estábamos haciendo.",
        "en": "First, ask a trusted adult nearby for help. Don't try it yourself. After that, "
        "we'll carry on with what we were doing.",
    },
    "adult_help_again": {
        "es": "No lo intentes tú; pide ayuda a un adulto de confianza cercano. Después seguimos.",
        "en": "Don't try it yourself; ask a trusted adult nearby for help. After that, we'll "
        "carry on.",
    },
    "adult_help_wait": {
        "es": "Busca a un adulto de confianza que esté cerca; deja que se encargue. Después "
        "seguimos con lo nuestro.",
        "en": "Find a trusted adult nearby and let them handle it. After that, we'll carry on "
        "with our work.",
    },
    "clarify": {
        "es": "No entendí bien qué quieres hacer. ¿Me lo cuentas de otra manera?",
        "en": "I didn't quite get what you want to do. Can you tell me another way?",
    },
    # The talk button was held and no word was made out. Said at once: left
    # without an answer, a student cannot tell whether to wait or say it again.
    "not_heard": {
        "es": "No te escuché bien. ¿Me lo repites?",
        "en": "I didn't hear you well. Can you say it again?",
    },
    "not_heard_again": {
        "es": "Todavía no te escucho. Acércate al micrófono, o escríbeme.",
        "en": "I still can't hear you. Get closer to the microphone, or write to me.",
    },
    # The clock. Said in a quiet moment, never over a reply: a session does not
    # end without a warning.
    "primary_wrap_up": {
        "es": "Ya casi terminamos por hoy. Si quieres terminar este ejercicio, "
        "di «seguir un poco».",
        "en": "We're nearly done for today. If you'd like to finish this exercise, "
        "say “keep going”.",
    },
    "primary_finish_exercise": {
        "es": "De acuerdo, terminemos este ejercicio. Puedes parar cuando quieras.",
        "en": "Okay, let's finish this exercise. You can stop whenever you like.",
    },
    "five_minutes_left": {
        "es": "Nos quedan cinco minutos. Terminemos esto con calma.",
        "en": "We have five minutes left. Let's finish this without rushing.",
    },
    "two_minutes_left": {
        "es": "Nos quedan dos minutos. Terminemos esto con calma.",
        "en": "We have two minutes left. Let's finish this without rushing.",
    },
    # The student said goodbye first.
    "farewell": {
        "es": "¡Chau! Gracias por la sesión de hoy. Nos vemos pronto.",
        "en": "Bye! Thanks for today's session. See you soon.",
    },
    "goodbye": {
        "es": "Se nos acabó el tiempo por hoy. ¡Buen trabajo! Hasta la próxima.",
        "en": "That is all our time for today. Good work! See you next time.",
    },
    # Asked once, when the tutor's model wants to end the session and the
    # student's words did not ask for it: only their answer ends it then.
    "stop_for_today": {
        "es": "¿Quieres que paremos por hoy?",
        "en": "Do you want to stop for today?",
    },
    # An active break: one short thing to do away from the work, then back. A
    # break can come a minute into a session, when the student says they are
    # tired, so no line says how long the work has gone on.
    "break_stars": {
        "es": "Hagamos una pausa para recargar energía. Ponte de pie donde tengas espacio y "
        "haz quince saltos de estrella, abriendo brazos y piernas. Cuando vuelvas, avísame y "
        "seguimos.",
        "en": "Let's take a break to recharge. Stand up where you have room and do fifteen "
        "star jumps, opening your arms and legs. Tell me when you are back and we'll carry "
        "on.",
    },
    "break_balloon": {
        "es": "Buen momento para una pausa. Busca una postura cómoda, pon las manos en la "
        "barriga y respira despacio cinco veces, inflándola como un globo. Cuando termines, "
        "avísame y seguimos.",
        "en": "A good moment for a break. Sit comfortably, put your hands on your belly and "
        "breathe slowly five times, filling it like a balloon. Tell me when you are done and "
        "we'll carry on.",
    },
    "break_mirror": {
        "es": "Toca una pausa. Ponte de pie y toca tu nariz, tus rodillas y tus hombros, cada "
        "vez más rápido. Después sacude las manos y los pies. Cuando vuelvas, avísame y "
        "seguimos.",
        "en": "Time for a break. Stand up and touch your nose, your knees and your shoulders, "
        "faster each time. Then shake your hands and feet. Tell me when you are back and "
        "we'll carry on.",
    },
    "break_cat": {
        "es": "Vamos con una pausa corta. Estira los brazos hacia arriba como un gato que "
        "despierta, gira despacio el cuello a un lado y al otro, y toma agua si tienes a la "
        "mano. Cuando vuelvas, avísame y seguimos.",
        "en": "Time for a short break. Stretch your arms up like a cat waking up, turn your "
        "neck slowly to one side and the other, and drink some water if you have some nearby. "
        "Tell me when you are back and we'll carry on.",
    },
    "practice_wait": {
        "es": "Claro, tómate tu tiempo.",
        "en": "Of course, take your time.",
    },
    "practice_ask": {
        "es": "Cuéntame, ¿qué duda tienes?",
        "en": "Go ahead, what's your question?",
    },
    "practice_choose": {
        "es": "¿Cómo prefieres seguir? Podemos verlo juntos, darte tiempo o cambiar de tema.",
        "en": "What would you like to do? We can work together, take a moment or switch topics.",
    },
    "practice_listen": {
        "es": "Te escucho, sigue.",
        "en": "I'm listening, go on.",
    },
    "practice_try": {
        "es": "¿Lo intentamos o lo vemos de otra forma?",
        "en": "Ready to try, or should we look at it another way?",
    },
    "practice_locate": {
        "es": "Vamos más despacio. ¿Hasta qué parte me seguiste?",
        "en": "Let's slow down. What's the last part that made sense?",
    },
    "practice_check_in": {
        "es": "Si te trabaste, puedes pedirme una pista. Si sigues pensando, te espero.",
        "en": "If you're stuck, you can ask for a clue. If you're still thinking, I'll wait.",
    },
    # A student who has said nothing for a while: asked once, then the session closes.
    "still_there": {
        "es": "¿Sigues ahí? Si quieres seguir, dime algo.",
        "en": "Are you still there? Say something if you want to carry on.",
    },
    "idle_goodbye": {
        "es": "Parece que tuviste que irte. Cierro la sesión por ahora; cuando quieras, empezamos "
        "otra. ¡Hasta pronto!",
        "en": "It looks like you had to go. I'll close the session for now; we can start another "
        "one whenever you like. See you soon!",
    },
    "break_over": {
        "es": "Ya pasó la pausa. ¿Seguimos donde nos quedamos?",
        "en": "The break is over. Shall we carry on where we left off?",
    },
    # Said while a tool does its work, in place of whatever the model wrote in
    # that step: short, true whatever the tool is, never the model's own words.
    "meanwhile_see": {"es": "A ver.", "en": "Let's see."},
    "meanwhile_look": {"es": "Veamos.", "en": "Let me see."},
    "meanwhile_moment": {"es": "Un momento.", "en": "One moment."},
    # Said when the tutor drew something and had no words left for it.
    "look_at_screen": {
        "es": "Mira la pantalla y cuéntame qué ves.",
        "en": "Look at the screen and tell me what you see.",
    },
    # Said when nothing is left of a reply that granted the student a bar they
    # misread (``granted``), with the chart still up.
    "look_at_that_bar": {
        "es": "Miremos juntos esa barra. ¿Hasta qué número llega?",
        "en": "Let's look at that bar together. What number does it reach?",
    },
    # Said when the engine could not be told what a photo of the homework
    # showed: the platform did not take it. The student may show it again.
    "homework_unreachable": {
        "es": "No pude mirar tu tarea. ¿Me la muestras otra vez?",
        "en": "I couldn't look at your homework. Can you show it to me again?",
    },
    # Said once a photo of the homework was read into a sheet and its words
    # passed the gates, when the screen has the sheet: the student accepts it
    # there or takes another photo. Never a word of the sheet.
    "homework_read": {
        "es": "Ya la leí. ¿Quedó bien?",
        "en": "I've read it. Did I get it right?",
    },
    "context_limit": {
        "es": "Necesito ayuda de un adulto para seguir con seguridad. Pídele que revise lo que "
        "pasa y vuelva a iniciar la sesión.",
        "en": "I need an adult's help to continue safely. Ask them to check what's happening and "
        "start the session again.",
    },
    # Said when the tutor's model failed or took too long, before the turn is
    # tried once more: true whatever happens next. No wires or cables: the
    # physical-safety gate reads what the tutor said with the next turn.
    "hold_on": {
        "es": "Dame un momentito, se me enredaron las ideas.",
        "en": "Give me a moment, my ideas got all tangled up.",
    },
    # Said when nothing was heard for a while after the student's turn, in place of the
    # reply that did not come (``Tutor._after_a_silence``), and with nothing else due.
    "got_stuck": {
        "es": "Perdón, me trabé un momento.",
        "en": "Sorry, I got stuck for a moment.",
    },
    "say_it_again": {
        "es": "¿Me lo dices otra vez?",
        "en": "Can you tell me that again?",
    },
    # Said in place of a reply the tutor's model declined (its safety
    # classifiers stopped it) or left without a word: the session goes on, and
    # nothing says what was declined or why.
    "declined": {
        "es": "Mejor sigamos con tu tarea. ¿En qué te ayudo?",
        "en": "Let's get back to your homework. What can I help you with?",
    },
    # Said when the tutor's model cannot answer for the rest of the session,
    # which then ends.
    "tutor_unavailable": {
        "es": "Lo siento, algo no me está funcionando y no puedo seguir ahora. Lo intentamos "
        "otra vez más tarde. ¡Hasta pronto!",
        "en": "Sorry, something isn't working for me and I can't carry on right now. Let's try "
        "again later. See you soon!",
    },
    # A calm break, for a student who said they are tired: asked, never
    # ordered, so they may say no and carry on. Nothing says whether the
    # student is a boy or a girl.
    "rest_water": {
        "es": "¿Te parece si descansamos un ratito? Si quieres, toma un poco de agua y respira "
        "despacio, sin apuro. Cuando quieras seguir, me avisas.",
        "en": "How about a little rest? If you like, have some water and breathe slowly, no "
        "rush. Tell me when you want to carry on.",
    },
    "rest_stretch": {
        "es": "¿Quieres hacer una pausa tranquila? Si te provoca, estira los brazos despacio "
        "hacia arriba, como un gato que despierta, y respira hondo. Cuando quieras seguir, me "
        "avisas.",
        "en": "Would you like a quiet break? If you feel like it, stretch your arms up slowly, "
        "like a cat waking up, and take a deep breath. Tell me when you want to carry on.",
    },
}

# Consecutive physical hazards get the full reply first and then alternate two
# shorter reminders. Each one stands alone: none assumes the hazard is the same
# one or that it is over.
ADULT_HELP_SEQUENCE = ("adult_help", "adult_help_again", "adult_help_wait")

# Replies the following turn may answer ("ya vino mi mamá", the same thing said
# another way). They stay in the conversation so that it has something to
# refer to.
ANSWERABLE = frozenset({*ADULT_HELP_SEQUENCE, "clarify"})

# The caring lines: for a child who may be hurting themselves, and for one who
# may be telling that someone harms them. Neither stays in the conversation,
# and neither do the words they answer.
CARING = frozenset({"child_support", "self_harm_support"})

# One activity per break, in turn: one that wakes up, then one that calms. They
# are the four the session engine proposes, shortened to be heard. A student
# who said they are tired gets a calm one instead (``RESTS``).
BREAKS = ("break_stars", "break_balloon", "break_mirror", "break_cat")

# The calm breaks, in turn, for a student who said they are tired.
RESTS = ("rest_water", "rest_stretch")

# What is said while a tool works, in turn.
MEANWHILE = ("meanwhile_see", "meanwhile_look", "meanwhile_moment")


def reply(key: str, language: str) -> str:
    return REPLIES[key][language]
