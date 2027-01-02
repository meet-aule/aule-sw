"""The sentences with which a tutor closes a session, and a reply without them.

In a session the engine runs, the engine ends it: its last lines are its
goodbye, and a student's own goodbye is answered with a fixed line. The model
is only asked while the session goes on, yet it closed sessions by itself
(2026-11-26, by voice: «Por hoy cerramos aquí… ¡Hasta pronto!» at the
thirteenth turn of a session the engine was still teaching, and twelve such
replies in forty). A child who answers «nos vemos» to that ends the session,
and one who does not is told again and again that it is over.

So a sentence that says goodbye, says the session is over, puts the work off
to another day or sends the student away to rest is not said. By rule, as the
student's own goodbye is read (``farewell``): what is left out must not
depend on the model that wrote it.

Nor is a sentence that sums up the day («Hoy trabajaste las fracciones
equivalentes y la comparación… ¡Buen trabajo hoy!»). Told not to say goodbye,
the model summed the day up instead: thirteen such replies in one session by
voice (2026-11-26), most of them to a child stuck at a step, who was told what
had been done today when the step was still to do.
"""

import re
import unicodedata

# A sentence, with the space before it: up to its closing marks, or to the end.
SENTENCE = re.compile(r"[^.!?…]*[.!?…]+[\"'»”)\]]*|[^.!?…]+$")

# Read without accents and in lower case. Each is a way of closing, not a
# word: «la próxima vez» alone is advice («la próxima vez cuenta primero el
# total»), and "I see you counted five" is no goodbye.
_CLOSES = re.compile(
    "|".join(
        (
            # Spanish: goodbye.
            r"\bhasta (pronto|luego|manana|la proxima|la vista|otro dia|otra)\b",
            r"\bnos vemos\b",
            r"\b(chau|chao|chaito|adios)\b",
            r"\bcuidate\b",
            # Sent away to rest.
            r"\bque descanses\b",
            r"\bdescansa\b",
            r"\bte dejo descansar\b",
            r"\b(tomemos|toma|tomate|hagamos) un descanso\b",
            # The session is over.
            r"\bpor hoy\b",
            r"\bhoy (ya )?(cerramos|terminamos|acabamos)\b",
            r"\b(la sesion|la clase) "
            r"(termina|termino|acaba|acabo|se acaba|se acabo|ha terminado)\b",
            r"\b(terminamos|cerramos|acabamos|lo dejamos) (aqui|la sesion|la clase)\b",
            # Offered or asked: «¿quieres que cerremos la sesión?». Only the
            # fixed line asks it, once the model called end_session.
            r"\b(terminemos|cerremos|acabemos|dejemoslo|terminar|cerrar|acabar|parar|dejarlo) "
            r"(aqui|la sesion)\b",
            # Put off to another day.
            r"\bproxima (sesion|clase)\b",
            r"\b(para|hasta|en) la proxima vez\b",
            r"\bla proxima vez "
            r"(seguimos|continuamos|vemos|hacemos|practicamos|trabajamos|te traigo)\b",
            r"\b(seguiremos|continuaremos|practicaremos|veremos|seguimos|continuamos)\b"
            r"[^.!?]*\bla proxima vez\b",
            r"\b(seguimos|continuamos|lo vemos) (manana|otro dia)\b",
            r"\bcuando (quieras|vuelvas)\b[^.!?]*\b(seguimos|continuamos)\b",
            r"\b(seguimos|continuamos)\b[^.!?]*\bcuando (quieras|vuelvas)\b",
            # English: goodbye.
            r"\b(goodbye|good bye|bye|farewell)\b",
            r"\bsee you (soon|later|next|tomorrow|again|then)\b",
            r"\b(until|till) next time\b",
            r"\btake care\b",
            # Sent away to rest.
            r"\b(get some rest|have a rest|rest well|take a break|take a rest)\b",
            # The session is over.
            r"\bfor today\b(?!['’]s)",
            r"\b(we are|we're) (done|finished)\b",
            r"\b(the|our) (session|lesson|class) (is over|is finished|ends|has ended)\b",
            r"\b(stop|finish|end|leave it) here\b",
            r"\b(end|stop|finish|close) (the|our|this) (session|lesson)\b",
            # Put off to another day.
            r"\bnext (session|lesson|class)\b",
            r"\bnext time we\b",
            r"\b(continue|carry on|pick (it |this )?up|keep going)\b"
            r"[^.!?]*\b(next time|tomorrow|another (day|time))\b",
            r"\bwhen(ever)? you (are ready|come back|want)\b[^.!?]*\b(continue|carry on|go on)\b",
            r"\b(continue|carry on|go on)\b[^.!?]*\bwhen(ever)? you (are ready|come back|want)\b",
        )
    )
)

# Or said to be closed, over or sent already, while it goes on. Not what is still to come:
# «el resumen se envía al final».
_OURS = r"(?:la|esta|nuestra|tu|el|este|nuestro|the|this|our|your|today s)"
_SESSION = r"(?:sesion|clase|session|lesson|class)"
_ITS_DAY = rf"(?: (?:(?:de|of|for|from) )?(?:hoy|today|{_OURS} {_SESSION}))"
_FOR_THEM = r"(?: (?:para|a|for|to) (?:tu familia|your family))"
_SENT = r"(?:cerrad[oa]|enviad[oa]|mandad[oa]|closed|sent)"
_ENDED = r"(?:termin|acab|finaliz)ad[oa]|over|finished|ended|done"
# Not of a class: «la clase está completa», with all who are in it.
_COMPLETE = rf"{_ENDED}|complet(?:ad)?[oa]|completed?"
_BY_NOW = r"(?: (?:ya|hoy|now|already|today|just))"


def _said_of(what: str, done: str, did: str, we_did: str) -> str:
    """Of ``what``, that it is ``done`` or that it or we ``did`` it, in either order."""
    being = (
        r"(?:se ha|ha(?: ya)?(?: sido| quedado)?|esta|quedo|fue|is|was"
        r"|has(?: already| now| just)?(?: been)?|s)"
    )
    return (
        rf"(?:{_OURS} {what}{_BY_NOW}{{0,2}} (?:{being}{_BY_NOW}? {done}|{did})"
        rf"|(?:(?:{being}{_BY_NOW}? {done}|{did})"
        rf"|(?:(?:he|hemos|(?:we|i)(?: ve| have)?){_BY_NOW}? {done}|{we_did})) {_OURS} {what})"
    )


_SESSION_OVER = _said_of(
    f"{_SESSION}{_ITS_DAY}?",
    f"(?:{_SENT}|{_ENDED})",
    r"(?:se )?(?:cerro|termino|acabo|finalizo|ended|finished|closed)",
    r"(?:cerramos|terminamos|acabamos|finalizamos)",
)
# A summary of theirs, of a story, may well be finished: of ours, only the day's.
_SUMMARY_OVER = _said_of(
    f"(?:resumen|summary){_ITS_DAY}?{_FOR_THEM}?",
    _SENT,
    r"(?:se )?(?:cerro|envio|mando)",
    r"(?:cerramos|enviamos|mandamos|cerre|envie|mande|(?:te|le) (?:envie|mande))",
)
_ITS_SUMMARY_OVER = _said_of(
    f"(?:resumen|summary){_ITS_DAY}",
    f"(?:{_COMPLETE})",
    r"(?:se )?(?:termino|acabo|completo|finalizo)",
    r"(?:terminamos|acabamos|completamos)",
)
_REVIEW_OVER = _said_of(
    f"(?:repaso|review)(?:{_ITS_DAY}| (?:de|of) {_OURS} (?:prueba|examen|test|exam)| del examen)?",
    f"(?:{_SENT}|{_COMPLETE})",
    r"(?:se )?(?:cerro|termino|acabo|completo|finalizo|ended|finished|closed)",
    r"(?:cerramos|terminamos|acabamos|completamos|finalizamos)",
)
# With nothing after it that makes it something else: «la clase terminó la maqueta».
_AND_NO_MORE = (
    rf"(?:{_FOR_THEM}|{_BY_NOW}| (?:aqui|here|por hoy|for today))*"
    r"(?= *(?:[,.;:!?…)»\"]|$)| (?:y|pero|asi|and|but|so)\b)"
)
# Or that it ends now: «la sesión se cierra aquí», "this session ends here".
_ENDS = (
    r"(?:(?:se )?(?:cierra|termina|acaba|finaliza)|(?:is )?(?:ending|closing|ends|closes|stops"
    r"|finishes))"
)
_HERE = r"(?:aqui|ahora|ya|por ahora|por hoy|here|now|for now|for today)"
_SESSION_ENDS = (
    rf"(?:{_OURS} {_SESSION}{_ITS_DAY}? {_ENDS}"
    rf"|{_HERE} {_ENDS} {_OURS} {_SESSION}{_ITS_DAY}?)(?: {_HERE})*"
)
_ALREADY_OVER = re.compile(
    rf"\b(?:{_SESSION_OVER}|{_SUMMARY_OVER}|{_ITS_SUMMARY_OVER}|{_SESSION_ENDS}){_AND_NO_MORE}"
)
_REVIEW_ALREADY_OVER = re.compile(rf"\b{_REVIEW_OVER}{_AND_NO_MORE}")
# «La sesión no se cerró», «cuando la sesión ya terminó».
_NOT_SO = re.compile(
    r"(?:\b(?:no|not|ni|nunca|never|aun|cuando|si|hasta|vez|despues de|apenas|when|once|if|until"
    r"|after|before|whether)|n t)(?: (?:que|ya|se|have|has|we|i|it))* $"
)

# The work left where it is, or put off to another day: «las fracciones las retomamos otro
# día». Not «dejamos el 3 aquí y sumamos el 4», nor what somebody else did another day.
_ANOTHER_DAY = (
    r"(?:otr[oa] (?:dia|momento|sesion|clase)|manana|another (?:day|time|session|lesson)|tomorrow"
    r"|some other (?:day|time))"
)
_TAKEN_UP = (
    r"(?:retom(?:amos|aremos|emos)|volvemos a|volveremos a|seguimos|seguiremos|continuamos"
    r"|continuaremos|(?:we (?:can |will |ll )?|let s )(?:come back to|return to|get back to"
    r"|pick up|go on with|continue))"
)
_PUTS_OFF = re.compile(
    rf"\b(?:{_TAKEN_UP}\b[^.!?,;:]*\b{_ANOTHER_DAY}|{_ANOTHER_DAY},? (?:las? |los? )?{_TAKEN_UP})\b"
    r"|\b(?:dejamos|we (?:can |will |ll )?leave)\b(?: (?!y\b|and\b)[^\W\d]+){0,4}? (?:aqui|here)"
    r"(?= *(?:[.;!…]|$)| (?:por|for) )"
)
# Or to later, which may be in this session: not «primero la suma, y después volvemos a la
# resta», nor «esa la retomamos luego; ahora, la 5».
_LATER = re.compile(
    r"\bretom(?:amos|aremos|emos)\b[^.!?,;:]*\b(?:luego|despues|mas (?:tarde|adelante))\b(?! de)"
    r"|\b(?:seguimos|seguiremos|continuamos|continuaremos) (?:luego|despues|mas tarde)"
    r"(?= *(?:[.,;!…]|$))"
    r"|\b(?:we (?:can |will |ll )?|let s )(?:come back to|return to|get back to|pick up|continue)\b"
    r"[^.!?,;:]*\blater\b(?! in\b)"
)
# «Las fracciones quedan para otro día». Of a story it tells how many: «come dos y las demás
# quedan para mañana».
_SET_ASIDE = re.compile(
    rf"(?<!que )\b(?:qued(?:a|an|ara|aran)|dej(?:amos|emos))\b(?: [^\W\d]+){{0,4}}? para"
    rf" {_ANOTHER_DAY}\b"
)
_TELLS_HOW_MANY = re.compile(
    r"\d|\b(?:un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce"
    r"|quince|dieci\w+|veint\w+|(?:tre|cuare|cincue|sese|sete|oche|nove)i?nta|cien\w*|mil"
    r"|mitad|docenas?)\b"
)
_NOT_OVER_YET = re.compile(
    r"\b(?:primero|antes|mientras|first|before|meanwhile)\b|(?<!por )\bahora\b|(?<!for )\bnow\b"
)

# The day summed up, in the past: «hoy vamos a trabajar fracciones» opens a
# session and «la pizza de hoy» only names it. A question is never one.
_DID = (
    r"(trabajaste|practicaste|aprendiste|dominaste|descubriste|lograste|repasaste|avanzaste"
    r"|hiciste|viste"
    r"|trabajamos|practicamos|aprendimos|descubrimos|repasamos|avanzamos|hicimos|vimos)"
)
_SUMS_UP = re.compile(
    "|".join(
        (
            # Spanish.
            rf"(?<!\bde )\bhoy (ya )?(lo |la |los |las )?{_DID}\b",
            r"(?<!\bde )\bhoy te costo\b",
            rf"\blo que (hoy {_DID}|{_DID} hoy)\b",
            r"\b(lo principal|lo importante|lo mas importante|la idea|el resumen)\b"
            r"[^.!?]*\bde hoy\b",
            r"\b(nos llevamos|te llevas) hoy\b",
            r"\b(trabajo|esfuerzo|trabajado|hecho) (de )?hoy\b",
            r"\bsigue practicando\b",
            # English.
            r"\btoday (you|we) "
            r"(worked|practi[cs]ed|learned|learnt|mastered|discovered|saw|did|covered)\b",
            r"\bwhat (you|we) (worked on|practi[cs]ed|learned|learnt|did|saw|covered) today\b",
            r"\b(work|job|effort) today\b",
            r"\bkeep practi[cs]ing\b",
        )
    )
)


def plain(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.lower())
    return "".join(letter for letter in decomposed if unicodedata.category(letter) != "Mn")


def _says_it_is(over: re.Pattern[str], sentence: str) -> bool:
    """Whether the sentence says so, and does not ask it: «¿ya terminó tu clase?»."""
    if "?" in sentence:
        # Only what comes before the question.
        before, *asked = re.split(r"¿|[,;:](?=[^,;:]*$)", sentence)
        sentence = before if asked else ""
    read = " ".join(plain(sentence).replace("’", " ").replace("'", " ").split())
    starts = (found.start() for found in over.finditer(read))
    return any(_NOT_SO.search(read[max(0, at - 40) : at]) is None for at in starts)


def closes(sentence: str) -> bool:
    """Whether the sentence closes the session: a goodbye, the session or its
    summary said to be over, the work put off to another day, the student sent
    to rest, or the day summed up."""
    read = plain(sentence)
    if _CLOSES.search(read) is not None or _says_it_is(_ALREADY_OVER, sentence):
        return True
    words = " ".join(read.replace("’", " ").replace("'", " ").split())
    if _PUTS_OFF.search(words) is not None:
        return True
    if "?" in sentence:
        return False
    if _NOT_OVER_YET.search(words) is None:
        if _LATER.search(words) is not None:
            return True
        if _SET_ASIDE.search(words) and _TELLS_HOW_MANY.search(words) is None:
            return True
    return _SUMS_UP.search(read) is not None


def without_the_review_over(reply: str) -> str:
    """The reply without the sentences that say that the review of their exam is over;
    the reply itself, untouched, when it has none. For one that still goes on."""
    sentences = SENTENCE.findall(reply)
    kept = [one for one in sentences if not _says_it_is(_REVIEW_ALREADY_OVER, one)]
    return reply if kept == sentences else "".join(kept).strip()


def without(reply: str) -> str:
    """The reply without the sentences that close the session; the reply
    itself, untouched, when it has none. Empty when it was nothing else."""
    sentences = SENTENCE.findall(reply)
    kept = [sentence for sentence in sentences if not closes(sentence)]
    if len(kept) == len(sentences):
        return reply
    return "".join(kept).strip()
