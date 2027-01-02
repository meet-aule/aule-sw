"""Recognize a student's own goodbye or request to end the session.

Match the whole utterance. A goodbye in a story, an exercise they want to
finish or a break they want to take must stay with the tutor.
"""

import re
import unicodedata
from typing import Literal

from .closing import SENTENCE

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
    r"(?:(?:quiero|quisiera|puedo|podemos|puedes) (?:terminar|acabar|cerrar)"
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
# To ask whether they may leave is to ask for it. Not «¿me puedo ir al baño?», nor «¿me
# puedo ir a la siguiente?»: what comes after them is only when, where to sleep, or why.
_TAIL_ES = (
    r"(?: (?:ya|ahora|ahorita|hoy|por hoy|porfa(?:vor)?|nomas"
    r"|a (?:dormir|comer|cenar|almorzar|descansar|jugar|mi casa)))*"
    r"(?= (?:por favor|aule|profe|gracias|todavia|aun|porque|que|es que|pues|entonces|y|o)\b|$)"
)
_TAIL_EN = (
    r"(?: (?:now|home|yet|today|please|to (?:bed|sleep)))*"
    r"(?= (?:aule|thanks|thank|because|cause|and|or|then)\b|$)"
)
ASKS_TO_LEAVE = (
    r"(?:(?:(?:me|nos) (?:puedo|podemos|podria|podriamos|dejas|quiero|quisiera)"
    r" (?:ya )?(?:ir|retirar)"
    r"|(?:puedo|podemos|podria|podriamos|quiero|quisiera) (?:ya )?(?:ir|retirar)(?:me|nos)"
    r"|dejame ir(?:me)?)"
    rf"{_TAIL_ES}"
    r"|(?:(?:can|cant|may|could|couldnt) (?:i|we) (?:please |just )?|let me "
    r"|i (?:want to|wanna) )(?:go|leave)"
    rf"{_TAIL_EN})"
)
INTENT = rf"(?:{GOODBYE}|{SESSION_REQUEST_ES}|{SESSION_REQUEST_EN}|{ASKS_TO_LEAVE})"
# A student can give their final answer and then sign off in the same turn.
NUMERIC_ANSWER = r"(?:me salio|me dio|i got|my answer is) [0-9]+(?: [0-9]+)?"
TURN = re.compile(rf"(?:{NUMERIC_ANSWER} )?(?:{COURTESY} )*{INTENT}(?: (?:{COURTESY}|{INTENT}))*")


LEAVING = re.compile(rf"\b{INTENT}\b")
LEAVING_ASKED = re.compile(rf"\b{ASKS_TO_LEAVE}")
# What turns such words round when it comes just before them in the same
# clause: «todavía no me voy», "I don't want to end the session".
NEGATED = re.compile(r"\b(?:no|not|dont|doesnt|never|nunca|tampoco)(?: \w+){0,2} $")
CLAUSE = re.compile(r"[,.;:!?¡¿\n]+")
SAID = re.compile(r"(¿?)([^,.;:!?¡¿\n]+)([,.;:!?\n]*)")
# «¿No puedo irme ya?» asks for it. «No puedo irme todavía» does not.
_ASKS_WITH_A_NO = re.compile(r"\bno (?=(?:(?:me|nos) )?(?:puedo|podemos|podria|podriamos)\b)")


def _plain(text: str) -> str:
    return re.sub(r"(?<=\w)['’](?=\w)", "", text.casefold())


# «Paremos acá» and «paremos ahí» are «paremos aquí». An «ahí» is, only beside a word
# that stops: «la barra llega hasta ahí» is about a drawing.
_STOPS_THERE = re.compile(
    r"\b((?:paremos|paramos|parar|terminemos|terminamos|terminar|acabemos|acabamos|acabar"
    r"|dejemoslo|dejarlo|lo dejamos) )ahi\b|\b(hasta )ahi(?= nomas\b)"
)


def _words(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    words = re.sub(r"\baca\b", "aqui", " ".join(re.findall(r"[^\W_]+", plain)))
    return _STOPS_THERE.sub(r"\1\2aqui", words)


def _clauses(text: str) -> list[tuple[str, str, bool]]:
    """The words of each clause, its marks and whether it is asked, as in «¿me
    puedo ir, porfa?». The no that a question only begins with is left out."""
    found = [(opens, _words(said), marks) for opens, said, marks in SAID.findall(_plain(text))]
    read: list[tuple[str, str, bool]] = []
    follows = False
    for opens, words, marks in reversed(found):
        asked = bool(opens) or "?" in marks or (follows and "," in marks)
        follows = asked and (follows or "?" in marks) and not BESIDE.sub(" ", words).strip()
        read.append((_ASKS_WITH_A_NO.sub("", words) if asked else words, marks, asked))
    return read[::-1]


def said_goodbye(text: str) -> bool:
    text = _plain(text)
    if any(mark in text for mark in "\"'“”‘’«»"):
        return False
    return TURN.fullmatch(_words(text)) is not None


# «Otro y paramos», «el último y me voy», "one more and then stop": they want one more, and
# to stop after it. Not «otro día y…», nor «tengo otra clase y me voy».
_THIS_ONE = r"(?:est[aeo]|es[aeo]|this(?: one)?|that(?: one)?)"
_ONE_MORE = (
    r"(?:(?:otr[oa]|(?:un[oa]?|dos|tres|cinco|\d+)(?: \w+)? mas|(?:el|la|un|una) ultim[oa])"
    r"(?: mas)?(?: (?:ejercicio|pregunta|problema|suma|resta|parecid[oa]|igual|facil))?(?: mas)?"
    r"|(?:one|two|three|five|\d+) (?:more|last)(?: (?:question|exercise|problem|one))?"
    r"|(?:the )?last (?:question|exercise|problem|one)"
    r"|another(?: (?:question|exercise|problem|one))?"
    r"|(?:termino|acabo|hago|hacemos|hagamos|terminemos|acabemos|i(?:ll)? finish|let me finish)"
    rf" {_THIS_ONE})"
)
_STOPPING = (
    r"(?:(?:ya|nos|me|luego|despues|entonces|then|i|we|ill|well|lets|can|want|have|gotta|to|im"
    r"|am|are|quiero|puedo|podemos|tengo|que) )*"
    # «Y ya» alone, not «y ya sé».
    r"(?:ya(?: esta)?(?=\s*(?:[^\w\s]|$|por|gracias|aule|profe|no ?mas))|listo|nada mas|basta"
    r"|voy|vamos|vemos|par(?:o|amos|emos|ar)|termin(?:o|amos|emos|ar)|acab(?:o|amos|emos|ar)|dejamos"
    r"|descans(?:o|amos|ar)|sal(?:go|ir)|ir(?:me|nos)?|chau|chao|adios|hasta \w+"
    r"|stop(?:ping)?|finish|end|go(?:ing)?|leav(?:e|ing)|done|quit|rest|bye|goodbye"
    r"|thats (?:it|all|enough))"
)
_THEN_STOP = re.compile(
    rf"\b{_ONE_MORE}\b[\s,.;…]*\b(?:y|and|then|luego|despues)\b[\s,]+{_STOPPING}\b"
    # Said the other way round: «me voy después de una más».
    rf"|\b{_STOPPING}(?: a \w+)?[\s,]+(?:despues de|after)[\s,]+(?:{_ONE_MORE}|{_THIS_ONE})\b"
    r"(?! (?:clase|sesion|class|session|lesson)\b)"
)
# It was the last one already, «ya hice el último y me voy», or a number they got.
_ALREADY = re.compile(
    r"\b(?:hice|hicimos|termine|terminamos|acabe|acabamos|resolvi|complete|fue|era|salio|dio"
    r"|did|finished|solved|got|was)(?: \w+)? $"
)


def _besides_one_more(text: str) -> str:
    """The text without the words that ask to stop only after one more; the text
    itself, untouched, when it has none. A session closed on them would take from
    the student the one they asked for."""
    decomposed = unicodedata.normalize("NFKD", _plain(text))
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))

    def left(found: re.Match[str]) -> str:
        before = f"{_words(CLAUSE.split(plain[: found.start()])[-1])} "
        said = NEGATED.search(before) or _ALREADY.search(before)
        return found.group() if said else " "

    rest = _THEN_STOP.sub(left, plain)
    return text if rest == plain else rest


def one_more_first(text: str) -> bool:
    """Whether they ask for one more before they stop: «otro y paramos»."""
    return _besides_one_more(text) is not text


def mentions_leaving(text: str) -> bool:
    """Whether a goodbye or a request to end the session is anywhere in what
    the student said, and not only all of it: the tutor's model may then end
    the session at once (``Tutor._end_asked``), which after any other turn it
    cannot do without asking them first. Not when the words just before it,
    in its clause, say the opposite: a session is never closed on a "no". Nor
    when they want one more first."""
    for words, _, _ in _clauses(_besides_one_more(text)):
        for found in LEAVING.finditer(words):
            if NEGATED.search(words[: found.start()]) is None:
                return True
    return False


# --- the answer to whether to stop --------------------------------------------------

# They ask to stop, in more words than a goodbye. Not «quiero terminar esta», nor
# «¿podemos parar un rato?»: something else after them is another thing they want.
STOPS = re.compile(
    r"\b(?:(?:quiero|quisiera|puedo|podria|podemos|podriamos|prefiero|hay que|mejor)"
    r" (?:parar|terminar|acabar|dejarlo)"
    r"|(?:me |nos )?(?:puedo|podria|podemos|podriamos|dejas) salir(?:me|nos)?(?: a jugar)?"
    r"|nos vamos|vamonos"
    r"|ya (?:quiero|quisiera|necesito) (?:descansar|dormir)"
    r"|paremos|paramos|terminemos|terminamos|acabemos|acabamos|dejemoslo|basta|hasta aqui"
    r"|me quiero ir|ya no (?:quiero(?: (?:nada )?mas| seguir| continuar)?|sigamos)"
    r"|(?:sigamos|seguimos|continuamos|mejor) (?:manana|otro dia)"
    r"|(?:manana|otro dia) (?:sigamos|seguimos|continuamos)"
    r"|(?:lets|can we|could we|we can|(?:can|could|may) i|i want to|i wanna|id like to)"
    r" (?:stop|finish|end|quit)|stop"
    r"|i (?:dont|do not) want (?:to (?:continue|keep going|go on)|any ?more|more)"
    r"|i (?:want|wanna) (?:to )?(?:go|leave)|im done|thats enough)"
    r"(?= (?:ya|hoy|por|aqui|ahora|mas|nomas|todavia|aun|porque|pero|pues|entonces|gracias|aule"
    r"|profe|porfa|j[aeij]+|now|here|today|for|please|yet|any ?more|because|but|then|thanks|thank"
    r"|haha|lol)\b|$)"
)
# Or they do in words that a lost comma turns round: «no, quiero seguir». Not of one question
# alone: «no quiero seguir con esta pregunta».
NOT_NOW = r"\bno (?:me puedo ir|puedo irme) ya\b"
MAY_STOP = re.compile(
    r"\bno quiero (?:mas|seguir|continuar)\b(?! con (?:(?:esta|esa)(?: pregunta)?$|la pregunta\b"
    r"|(?:este|ese|el) (?:ejercicio|problema)\b))|\btengo que ir(?:me)?\b|\bhave to go$"
    rf"|{NOT_NOW}"
)
GOES_ON = re.compile(
    r"\b(?<!manana )(?<!otro dia )"
    r"(?:sigamos|seguimos|seguir|sigue|sigo|continuemos|continuamos|continuar"
    r"|keep going|go on|carry on|continue"
    r"|(?:un|una|uno|unos|unas|otr[oa]s?|dos|tres|cinco|diez|\d+)(?: \w+)? mas"
    r"|(?:one|two|three|five|ten|a few|a little|\d+) more|another(?: one)?"
    r"|(?:todavia|aun) no|no (?:todavia|aun)|not yet)\b(?! (?:manana|otro dia|tomorrow))"
)
# Or first to finish what they are at: «paramos después de esta».
FIRST = re.compile(
    r"\b(?:(?:despues de|al (?:terminar|acabar)|cuando (?:termine|acabe)(?:mos)?"
    r"|primero (?:termin|acab)\w+) es[ot]?[aeo]|(?:after|finish) (?:this|that))\b"
    r"(?! (?:clase|sesion|class|session|lesson))"
)
# Before such words, what makes them say the opposite. A no on its own does not:
# «no, sigamos» may come with no comma.
NOT_ON = re.compile(
    r"\b(?:ya no(?: \w+)?|mejor no|no (?:quiero|quisiera|puedo|podemos)|ni|dejar de"
    r"|dont(?: want to)?|do not(?: want to)?|cant|cannot|not) $"
)
# «No ya me voy», "no I have to go": the no answers the question, and not what follows.
LED_BY_NO = re.compile(
    r"^no+p?e? (?=(?:(?:gracias|thanks|thank you) )?"
    r"(?:ya|mejor|es que|chau|chao|adios|bye|i|im|lets)\b)"
)
NO = re.compile(
    r"(?:(?:creo|yo|mejor|ay|ah|eh|pues|que) )*(?:no+|nop+e?|nah|para nada"
    r"|i dont(?: think so| want to)?|not (?:really|now))"
    r"(?: (?:no+|quiero|gracias|thanks|thank you))*"
)
# «Ya dije que sí»: their answer is what they said.
SAID_SO = re.compile(r"^(?:(?:ya|yo|te) )*(?:dije|digo) que |^i (?:already )?(?:said|told you) ")
YES = re.compile(
    r"\b(?:creo que )?(?:si+|sip|aja|ya+|ok+(?:ay|i)?|bueno|dale+|claro|vale|esta bien"
    r"|de acuerdo|yes+|yeah+|yep|yup|sure|of course|all ?right|i do|i think so)\b"
)
# What goes with an answer and changes nothing of it.
BESIDE = re.compile(
    r"\b(?:aule|profe|(?:muchas )?gracias(?: por (?:todo|(?:la|tu) ayuda))?|por favor"
    r"|porf(?:a(?:vor)?|is)|pli+s|po|pe|pues|quiero|que|mejor|hoy|por hoy|nomas|entonces"
    r"|j[aeij]+|(?:js)+j?|x+d+|(?:ha)+|(?:h[aei]){2,}|lol|mm+|eh|ah|ay|uy|uf+|listo"
    r"|thanks(?: for (?:everything|(?:the|your) help))?|thank you(?: (?:so|very) much)?|please"
    r"|pl[sz]|well|um|uh|oh|now|today|for today|then)\b"
)
# Why they want to.
TIRED = re.compile(
    r"\b(?:cans(?:ad\w+|e|o)|agotad[oa]|no (?:puedo|doy) mas|sueno|hambre|aburri(?:d[oa])?|duele"
    r"|tarde|mama|papa|cenar|comer|almorzar|dormir|descansar"
    r"|tired|sleepy|exhausted|hungry|bored|hurts?|headache|late|mom|dad|dinner|lunch|sleep|bed)\b"
)
# And what they may ask for in the same breath, or only a pause.
ASKS_ELSE = re.compile(
    r"\b(?:otr[oa]s?(?! dia)|cambi\w+|jug\w+|juego|hagamos|hazme|dame|dime|explica\w*|ayudame"
    r"|un (?:rat|moment)\w+|another|else|play|(?:tell|give|show|help) me|explain"
    r"|for a (?:while|bit|minute|moment))\b"
)


def _stands(found: re.Match[str] | None, words: str) -> bool:
    return found is not None and NEGATED.search(words[: found.start()]) is None


def speaks_of_stopping(text: str) -> bool:
    """Whether they bring up leaving or stopping in words of their own, clear
    or not: it is then in place to ask them whether they want to."""
    clauses = [LED_BY_NO.sub("", words) for words, _, _ in _clauses(_besides_one_more(text))]
    return _had_enough(clauses) or any(
        _stands(LEAVING.search(words), words)
        or _stands(STOPS.search(words), words)
        or MAY_STOP.search(words) is not None
        for words in clauses
    )


def _had_enough(clauses: list[str]) -> bool:
    """«Ya porfa, estoy cansada», and nothing else."""
    said = " ".join(clauses)
    begs = re.match(r"(?:ay |uy |uf+ )?ya+ (?:porfa(?:vor)?|por favor)\b", said) is not None
    return begs and TIRED.search(said) is not None and not any(map(_more_than_an_answer, clauses))


# Before it, they do not ask whether they may, but when, or why not.
_WHEN_OR_WHY = re.compile(r"\b(?:cuando|a que hora|por que|when|why)\b")
# What asks for it with no question mark, which a transcript may leave out.
_BEGS = re.compile(r"\bya (?:quiero|quisiera|necesito) (?:descansar|dormir)\b")
_A_BREAK = re.compile(r"\b(?:un (?:rat|moment)\w+|a (?:break|while|bit|minute|moment|rest))\b")


def asks_to_leave(text: str) -> Literal["", "leave", "stop"]:
    """Whether they ask, as one asks for permission, to leave: a student who did
    was told that the session went on (#954), so code answers it, ahead of the
    exam and the model. "leave" when it is plain and all they say, but for why,
    and "stop" when something else is with it, or they ask to stop, to rest or
    to go out: they are then asked. "" for any other turn, and in quotes."""
    if any(mark in text for mark in '"“”«»'):
        return ""
    clauses = _clauses(_besides_one_more(text))
    stops = _had_enough([words for words, _, _ in clauses])
    leaves = more = False
    for words, _, asked in clauses:
        found = LEAVING_ASKED.search(words)
        if found is not None and _stands(found, words):
            leaves = True
            words = f"{words[: found.start()]} {words[found.end() :]}"
            more = more or _WHEN_OR_WHY.search(words) is not None
        elif asked or _BEGS.search(words):
            stops = stops or _stands(STOPS.search(words), words)
        elif re.search(NOT_NOW, words):
            stops = True
        more = more or GOES_ON.search(words) is not None or _more_than_an_answer(words)
    if leaves and not more:
        return "leave"
    # «¿Hacemos una más y paramos?» is for the tutor to answer.
    stops = stops and answer_to_stopping(text) != "no" and _A_BREAK.search(_words(text)) is None
    return "stop" if leaves or stops else ""


def besides_leaving(text: str) -> str:
    """What else is in a turn that asks to leave: «son 24, ¿ya puedo irme?»."""
    clauses = [(said.group(), _words(_plain(said.group()))) for said in SAID.finditer(text)]
    asks = (LEAVING_ASKED, STOPS)
    rest = [said for said, words in clauses if not any(ask.search(words) for ask in asks)]
    return " ".join("".join(rest).split())


# What the tutor never says to one who wants to leave, and what only then says so.
_KEEPS = re.compile(
    r"\bno (?:te puedes|podemos|puedes) ir(?:te|nos)?(?= (?:todavia|aun|ahora|ya|hasta)\b|$)"
    r"|\byou (?:cant|cannot|can not) (?:go|leave)(?= (?:yet|now|until)\b|$)"
)
_STILL_ON = re.compile(
    r"\b(?:sesion|clase) (?:sigue|continua|todavia|aun|no (?:ha )?(?:se )?(?:termin|acab)\w+)\b"
    r"|\bno (?:puedes|podemos) (?:salir|parar|terminar)\b"
    r"|\b(?:session|class|lesson) (?:goes on|continues|keeps going|is(?:nt| not) over)\b"
    r"|\byou (?:cant|cannot|can not) stop\b"
)


def keeps_them(reply: str, *, leaving: bool) -> bool:
    """Whether a reply of the tutor's tells the student that they cannot leave.
    ``leaving``: they had just brought it up, and that the session goes on says
    it too."""
    return any(
        _KEEPS.search(words) or (leaving and _STILL_ON.search(words))
        for words, _, asked in _clauses(reply)
        if not asked
    )


# The tutor's own question whether to go on or stop: «¿seguimos o paramos aquí?».
OFFERS = re.compile(
    r"\b(?:paramos|paremos|parar|terminamos|terminemos|terminar|acabamos|acabar|lo dejamos"
    r"|dejarlo|stop|finish|end here|call it a day)\b"
    r"(?= (?:o|aqui|hoy|por hoy|por ahora|ya|ahora|aule|or|here|now|today|for (?:now|today))\b|$)"
)
# One that asks nothing else, «¿quieres que paremos por hoy, Ana?»: a yes takes it.
_WHEN = r"(?:aqui|hoy|por hoy|por ahora|ya|ahora|here|now|today|for (?:now|today))"
ONLY_STOPS = re.compile(
    r"(?:(?:entonces|bueno|ok(?:ay)?|y|so|well) )*"
    r"(?:(?:quieres|prefieres|te parece)(?: que| si)? "
    r"|(?:do you want|would you like) to |shall we )?"
    r"(?:paramos|paremos|parar|terminamos|terminemos|terminar|acabamos|acabemos|acabar"
    rf"|lo dejamos|dejarlo|stop|finish)(?: {_WHEN})*"
    r"(?: (?:y|and) (?:seguimos|continuamos|continue) (?:manana|otro dia|tomorrow))?"
)
_TO_SOMEONE = re.compile(r", *\w+ *\?$")
# What answers it, besides the words that ask to stop after any other line.
STOP_IT = re.compile(
    r"\b(?:parar|terminar|acabar|dejarlo|lo dejamos)"
    r"(?= (?:aqui|hoy|por hoy|ya|ahora|nomas|por favor|porfa|gracias|aule|profe)\b|$)"
)


def takes_the_offer_to_stop(line: str, text: str) -> bool:
    """Whether the tutor's last ``line`` asked in its own words if they go on
    or stop, and ``text`` answers with words that ask to stop. A bare yes does
    not say which of the two, unless stopping was all it asked."""
    asked = re.findall(r"[^.!?\n]*\?", _plain(line))
    if not asked or OFFERS.search(_words(asked[-1])) is None:
        return False
    alone = _words(_TO_SOMEONE.sub("?", asked[-1]))
    if ONLY_STOPS.fullmatch(alone) and answer_to_stopping(text) == "yes":
        return True
    clauses = [LED_BY_NO.sub("", _words(clause)) for clause in CLAUSE.split(_plain(text))]
    asks = any(_stands(stop.search(words), words) for words in clauses for stop in (STOPS, STOP_IT))
    return asks and answer_to_stopping(text) != "no"


# --- the tutor's own offers to stop --------------------------------------------------

_AT_THIS = (
    r"(?:por hoy|por ahora|hasta aqui|aqui|hoy|ahora|ya|manana|otro dia"
    r"|(?:la|esta) (?:sesion|clase)|para (?:manana|otro dia|otro momento)|here|now"
    r"|for (?:now|today)|today|(?:until )?tomorrow|(?:the|this|our) (?:session|lesson|class))"
)
_TO_ASK_IT = (
    r"(?:entonces|bueno|ok(?:ay)?|y|so|well|mejor|prefieres|preferirias|quieres|quisieras"
    r"|te gustaria|te parece|que|si|nos|tal vez|quizas|shall|should|would|do|you|we|i|like|want"
    r"|rather|prefer|to|just|maybe|better|lets|time|is|it)"
)
_TO_STOP = (
    r"(?:par(?:amos|emos|ar)|(?:lo )?dej(?:amos|emos)|dej(?:arlo|emoslo)|descans(?:amos|emos|ar)"
    r"|termin(?:amos|emos|ar)|acab(?:amos|emos|ar)|cerr(?:amos|ar)|cerremos|despedirnos|stop"
    r"|finish|end|rest|leave it|wrap up|call it a day"
    r"|(?:la|esta|nuestra) (?:sesion|clase) (?:se )?(?:termin[ae]|acab[ae]|cierr[ae])"
    r"|(?:the|this|our) (?:session|lesson|class) (?:to )?(?:end|finish|stop|close)s?)"
)
_STOP_NOW = rf"{_TO_STOP}(?: {_AT_THIS})*"
_THE_REST_LATER = (
    r"(?: (?:y|and) (?:lo )?(?:seguimos|continuamos|continue|carry on|go on|pick it up)"
    rf" {_AT_THIS})?"
)
# The whole of a question, or of its last choice: «¿quieres que paremos por hoy?», «o paramos
# aquí». Not «¿o ya terminamos?», which may ask of the exercise.
_OFFERED = re.compile(
    rf"(?!(?:{_TO_ASK_IT} )*ya \w+$)(?:(?:{_TO_ASK_IT}|ya|aqui|por hoy) )*{_STOP_NOW}"
    rf"{_THE_REST_LATER}"
    r"|(?:(?:ya|es|esta|eso|todo|bien|suficiente|bastante|is|that|its|thats|it|enough|all|good) )*"
    r"(?:(?:hasta aqui )?por hoy|for today)"
)
_STOP_OR = re.compile(
    rf"(?:{_TO_ASK_IT} )*{_STOP_NOW} (?:o|or) (?:\w+ ){{0,3}}"
    r"(?:segu\w+|sig\w+|contin\w+|hac\w+|hag\w+|vamos|otr[oa]|un[oa] mas|cambi\w+|keep|go on"
    r"|carry|another|one more|do|try|practi[cs]\w+|prob[ae]mos|pas[ae]mos|repas[ae]mos)\b"
)
_ONE_AND_STOP = re.compile(
    r"\b(?:otr[oa]|un[oa]? (?:\w+ )?mas|(?:el|la|un|una) ultim[oa]|one (?:more|last)(?: one)?"
    r"|last one|another(?: one)?)(?: (?:ejercicio|pregunta|problema|exercise|question|problem))?"
    rf" (?:y|and) (?:(?:ya|luego|nos|then|we|can) )*{_STOP_NOW}$"
)
# Or left up to them, with no question: «si quieres, paramos aquí», «podemos parar cuando quieras».
_UP_TO_THEM = re.compile(
    r"\b(?:si|cuando) (?:(?:ya|tu|lo) )?(?:quieres|quieras|prefieres|prefieras|gustes"
    rf"|estas cansad[oa]|te cansaste|te canses) (?:(?:que|ya|mejor|nos|podemos) )*{_STOP_NOW}"
    r"(?= (?:me|dime|avisame|solo|esta|tambien|no|podemos)\b|$)"
    r"|\b(?:if|when(?:ever)?) (?:you|youd) (?:(?:want|like|prefer|need|are|tired|to|we|can) )*"
    rf"{_STOP_NOW}(?= (?:just|tell|say|let|that|thats|its|we)\b|$)"
    rf"|\b(?:podemos|puedes|we can|we could|you can) (?:\w+ )?{_TO_STOP}"
    rf"(?: {_AT_THIS})*(?: (?:cuando|si|if|when(?:ever)?) (?:tu |lo )?(?:quieras|quieres|gustes"
    rf"|prefieres|you (?:want|like|need|prefer))|(?<= por hoy)|(?<= aqui)|(?<= for today))$"
    rf"|\b(?:dime|avisame|tell me|let me know) (?:si|if) (?:\w+ ){{0,5}}?{_STOP_NOW}$"
)
# Where the question of a sentence begins: «Muy bien, son 20, ¿seguimos o paramos?».
_ITS_QUESTION = re.compile(
    r"¿(?=[^¿]*$)|(?<=[,;:]) (?=(?:so )?(?:shall|should|do|would|want) )", re.IGNORECASE
)
_A_CHOICE = re.compile(r"(?:^|[\s,;¿]+)(?:o|or)\s", re.IGNORECASE)
_WHICH = re.compile(r"\b(?:qué|cuál|what|which)\b", re.IGNORECASE)


def _spoken(text: str) -> str:
    return _words(_plain(_TO_SOMEONE.sub("?", text)))


def _not_offered(sentence: str) -> str:
    """A sentence of the tutor's without its offer to stop; itself when it has none."""
    if "?" not in sentence:
        said = _words(_plain(sentence))
        return "" if _UP_TO_THEM.search(said) or _ONE_AND_STOP.search(said) else sentence
    begins = _ITS_QUESTION.search(sentence)
    told, asked = (
        (sentence[: begins.start()], sentence[begins.start() :]) if begins else ("", sentence)
    )
    for choice in reversed(list(_A_CHOICE.finditer(asked))):
        if _OFFERED.fullmatch(_spoken(asked[choice.end() :])):
            left = asked[: choice.start()].rstrip(" ,;")
            # Of «¿qué prefieres, seguir o parar?» nothing is left to ask.
            if re.search(r"\w", left) and (re.search(r"\d", left) or not _WHICH.search(left)):
                return f"{told}{left}?"
            break
    else:
        said = _spoken(asked)
        if not (_OFFERED.fullmatch(said) or _STOP_OR.match(said) or _ONE_AND_STOP.search(said)):
            return sentence
    told = told.rstrip(" ,;:")
    return f"{told}." if re.search(r"\w", told) else ""


def without_offers(reply: str) -> str:
    """The reply without the tutor's offers to stop, and with all else it says: of
    «¿Probamos con 7 × 8, o paramos aquí?» the first half is still asked. The reply
    itself, untouched, when it has none. "" when it was nothing else."""
    sentences = SENTENCE.findall(reply)
    kept = [_not_offered(sentence) for sentence in sentences]
    return reply if kept == sentences else "".join(kept).strip()


def offers_to_stop(line: str) -> bool:
    """Whether a line of the tutor's ends on an offer to stop."""
    return any(_not_offered(last) != last for last in SENTENCE.findall(line.strip())[-1:])


def answer_to_stopping(text: str) -> Literal["yes", "no", "maybe", ""]:
    """What they answer to «¿Quieres que paremos por hoy?»: "maybe" is a yes with
    a doubt or something else beside it, and "" no answer that is plain. A
    session closed on a «no, sigamos» (#910): the model called its end_session,
    and any answer to that question backed it. So a wish to go on beats any
    other word beside it, a question mark too. A yes is one with nothing else in
    it, or with words that ask to stop, whatever else is beside them, or words
    that ask to leave."""
    if (rest := _besides_one_more(text)) is not text:
        return "yes" if speaks_of_stopping(rest) else "no"
    asks = leaves = stays = refuses = agrees = unclear = False
    for clause, marks, _ in _clauses(text):
        words = SAID_SO.sub("", clause)
        if FIRST.search(words) or any(
            NOT_ON.search(words[: on.start()]) is None for on in GOES_ON.finditer(words)
        ):
            return "no"
        words = LED_BY_NO.sub("", words)
        agreed = YES.match(words) or YES.match(BESIDE.sub(" ", words).strip())
        stops = STOPS.search(words)
        if (left := LEAVING.search(words)) or stops:
            if not _stands(left or stops, words):
                # «No paremos», and not a «no quiero más» that lost its comma.
                stays = stays or MAY_STOP.search(words) is None
            elif left:
                leaves = True
            else:
                asks, agrees = True, agrees or agreed is not None
                unclear = unclear or _more_than_an_answer(STOPS.sub(" ", words))
        elif NO.fullmatch(BESIDE.sub(" ", words).strip()) or NO.fullmatch(words):
            refuses = True
        elif agreed:
            agrees = True
            unclear = unclear or "?" in marks or _more_than_an_answer(words)
        else:
            unclear = unclear or _more_than_an_answer(words)
    if leaves or (asks and (agrees or not unclear)):
        return "yes"
    if stays:
        return "no"
    if not (agrees or asks):
        return "no" if refuses else ""
    return "maybe" if refuses or unclear else "yes"


def _more_than_an_answer(words: str) -> bool:
    """Whether a clause says something else than yes, or why they want to stop."""
    rest = BESIDE.sub(" ", YES.sub(" ", words)).split()
    tired = TIRED.search(words) is not None and ASKS_ELSE.search(words) is None
    return bool(rest) and (not tired or any(w[0].isdigit() for w in rest))
