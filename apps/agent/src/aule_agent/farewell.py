"""Recognize a student's own goodbye or request to end the session.

Match the whole utterance. A goodbye in a story, an exercise they want to
finish or a break they want to take must stay with the tutor.
"""

import re
import unicodedata

# A courtesy alone leaves the session open.
COURTESY = (
    r"(?:aule|ok(?:ay)?|bueno|listo|ya|gracias(?: por (?:todo|la ayuda))?|por favor"
    r"|thanks|thank you|please|well)"
)
GOODBYE = (
    r"chau|chao|chaito|chaucito|adios|bye(?: for now)?|bai|goodbye|byebye"
    r"|hasta (?:luego|manana|la proxima|pronto)|nos vemos(?: luego| manana)?"
    r"|see (?:you|ya)(?: later| tomorrow| soon| next time)?"
    r"|me voy(?: a (?:dormir|comer|cenar|almorzar))?|me tengo que ir|tengo que irme|quiero irme"
    r"|i (?:have|need) to go|i gotta go|(?:im|i am) (?:leaving|going now)"
)
SESSION_REQUEST_ES = (
    r"(?:(?:quiero|quisiera|podemos|puedes) (?:terminar|acabar|cerrar)"
    r"|terminemos|termina|cerremos|cierra)"
    r" (?:la|esta) (?:sesion|clase|tutoria)(?: ahora| por hoy)?"
    r"|(?:no quiero (?:seguir|continuar)|quiero (?:terminar|parar)|paremos|terminemos)"
    r" (?:hoy|por hoy|aqui)"
    r"|no quiero (?:seguir|continuar) (?:con |en )?(?:la|esta) (?:sesion|clase|tutoria)"
    r"|(?:podemos dejarlo|dejemoslo) (?:aqui(?: por hoy)?|por hoy)"
)
SESSION_REQUEST_EN = (
    r"(?:i want to |id like to |i would like to |can we |can you |lets )?"
    r"(?:end|stop|finish|close)"
    r" (?:the|this|my) (?:session|lesson|class)(?: now| for today)?"
    r"|(?:i want to stop|can we stop|lets stop"
    r"|i (?:dont|do not) want to (?:continue|keep going))"
    r" (?:here|today|for today)"
)
INTENT = rf"(?:{GOODBYE}|{SESSION_REQUEST_ES}|{SESSION_REQUEST_EN})"
# A student can give their final answer and then sign off in the same turn.
NUMERIC_ANSWER = r"(?:me salio|me dio|i got|my answer is) [0-9]+(?: [0-9]+)?"
TURN = re.compile(rf"(?:{NUMERIC_ANSWER} )?(?:{COURTESY} )*{INTENT}(?: (?:{COURTESY}|{INTENT}))*")


LEAVING = re.compile(rf"\b{INTENT}\b")
# What turns such words round when it comes just before them in the same
# clause: «todavía no me voy», "I don't want to end the session".
NEGATED = re.compile(r"\b(?:no|not|dont|doesnt|never|nunca|tampoco)(?: \w+){0,2} $")
CLAUSE = re.compile(r"[,.;:!?¡¿\n]+")


def _plain(text: str) -> str:
    return re.sub(r"(?<=\w)['’](?=\w)", "", text.casefold())


def _words(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(re.findall(r"[^\W_]+", plain))


def said_goodbye(text: str) -> bool:
    text = _plain(text)
    if any(mark in text for mark in "\"'“”‘’«»"):
        return False
    return TURN.fullmatch(_words(text)) is not None


def mentions_leaving(text: str) -> bool:
    """Whether a goodbye or a request to end the session is anywhere in what
    the student said, and not only all of it: the tutor's model may then end
    the session at once (``Tutor._end_asked``), which after any other turn it
    cannot do without asking them first. Not when the words just before it,
    in its clause, say the opposite: a session is never closed on a "no"."""
    for clause in CLAUSE.split(_plain(text)):
        words = _words(clause)
        for found in LEAVING.finditer(words):
            if NEGATED.search(words[: found.start()]) is None:
                return True
    return False
