"""The tutor's own words, said so that they suit any student.

Nobody tells the tutor whether the student is a girl or a boy, and the model guessed it all
the same: «lo hiciste tú sola», «¿estás listo?», «¡muy bien, campeona!». Each of those has a
way to say it that changes with nobody: «por tu cuenta», «¿empezamos?», «¡muy bien!».

Only what is said to the student is put in other words: each pattern needs a verb or a name
that can be of nobody else («tú», «estás», «hiciste»). «Solo faltan 3», «una lista de
números» and «Ana está cansada» have none. What is quoted, a dialogue and the sentences of an
exercise about words stay, and so does any with no sure way to put it: a wrong guess now and then
is better than a broken sentence. Once the students say it of themselves («estoy cansada»),
that form is theirs (``of_themselves``).

Spanish only. Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Callable, Collection
from functools import partial
from itertools import chain, pairwise

from aule_agent.closing import plain

FEMININE, MASCULINE = "a", "o"

# --- what the students say of themselves ---------------------------------------------

_MUCH = r"(?:(?:muy|super|re|bien|un poco|un poquito|algo|medio|ya|tan|mas|casi|todavia) ){0,3}"
_BY_THEMSELVES = (
    r"(?:sola|solita|solito|misma|mismo|solo(?=\s*(?:[^\w\s]|$)| (?:y sin|sin|esta vez)\b))"
)
_OF_THEMSELVES = re.compile(
    rf"\b(?:estoy|toy|me siento|ando|me quede|soy) {_MUCH}"
    r"(?:cansad|list|segur|aburrid|perdid|confundid|preparad|tranquil|content|emocionad|nervios"
    r"|orgullos|enferm|ocupad|distraid|asustad|preocupad|atascad|trabad|enojad|molest|frustrad"
    r"|buen|mal|nuev|rapid|lent)(?P<one>[oa])\b"
    rf"|\byo (?P<two>{_BY_THEMSELVES})(?!\w)"
    r"|\b(?:hice|resolvi|saque|descubri|pense|logre|encontre|termine|puedo|hago|intento"
    r"|me di cuenta|(?:puedo|quiero|voy a|prefiero|quisiera) (?:hacer|intentar|resolver)l[oa]s?)"
    rf" (?:todo )?(?P<three>{_BY_THEMSELVES})(?!\w)"
    r"|(?<!\bno )\bsoy (?:un |una |la |el )?(?:nin|chic|alumn)(?P<four>[oa])\b"
)
# Someone else's words, or an exercise about words: none of it is of themselves.
_ANOTHERS = re.compile(
    r"[«»\"“”]|\b(?:dice|dicen|dijo|cuento|personaje|palabra|oracion|frase|escribi|adjetivo)\b"
)


def of_themselves(text: str) -> frozenset[str]:
    """The forms the student uses of themselves in ``text``: ``FEMININE`` in «estoy
    cansada», ``MASCULINE`` in «ya estoy listo». None in «yo solo quiero una», nor in
    what someone else says."""
    said = plain(text)
    if _ANOTHERS.search(said):
        return frozenset()
    return frozenset(
        next(one for one in found.groups() if one)[-1] for found in _OF_THEMSELVES.finditer(said)
    )


# --- what no one of these may be put in ----------------------------------------------

# In quotes, or what they are asked to say: «repite: estoy lista».
_QUOTED = re.compile(
    r"«[^«»]*»|“[^“”]*”|\"[^\"]*\""
    r"|\b(?:repite|lee|di|pronuncia|traduce|copia)(?: \w+)?:[^.!?\n]*[.!?]?",
    re.IGNORECASE,
)
# A dialogue: the whole reply stays.
_TOLD = re.compile(
    r"\b(?:pregunt[óo]|respondi[óo]|contest[óo]|exclam[óo]|grit[óo]|dijo|le (?:dice|pregunta)"
    r"|(?:dice|pregunta|responde):)(?!\w)",
    re.IGNORECASE,
)
# An exercise about words: its sentences stay (``_about_words``).
_OF_WORDS = re.compile(
    r"\b(?:(?<!\btus )(?<!\botras )palabras?|adjetivos?|sustantivos?|femenin[oa]|masculin[oa]"
    r"|g[ée]nero|sin[óo]nimos?|ant[óo]nimos?|oraci[óo]n|frase|s[íi]labas?|rima)(?!\w)",
    re.IGNORECASE,
)
_A_QUOTE = re.compile(r"[«»“”\"]")
# Where a sentence ends: «¿Estás lista?, decía el cartel» is one.
_ENDED = re.compile(r"(?<=[.!?…])[\"”»)]?\s|\n")
# «Estás cansada.» and no more: beside an exercise about words it is what the exercise is of.
_EXAMPLE = re.compile(
    r"[^\w¿¡]*(?:\w\) )?(?:tú )?(?:est[áa]s|te sientes|pareces)(?: \w+){1,3}\W*$", re.IGNORECASE
)
# «Lee esta oración.», «completa la siguiente frase:»: what comes next is the exercise.
_GIVES = re.compile(
    r"\b(?:lee|mira|copia|completa|cambia|pon|pasa|escucha|observa|analiza|corrige)\b[^:]{0,60}"
    r"\b(?:est[aeo]s?|siguientes?)(?: \w+){0,2}\W*$|:\s*$",
    re.IGNORECASE,
)
# «¿Estás segura?» may ask there whether they are safe.
_OF_DANGER = re.compile(
    r"\b(?:miedo|peligro|da[ñn]o|a salvo|polic[íi]a|casa|peg(?:a|an|[óo])|golpe\w*|auxilio"
    r"|emergencia|adult[oa]s?|confianza|llama a)\b",
    re.IGNORECASE,
)

# --- pieces of the patterns ----------------------------------------------------------

# ``g`` is, in every pattern, the word or the letter that guesses.
# «Bienvenido/a» is already for both.
_G = r"(?P<g>[oa])\b(?![/(@])"
_HOW = r"(?:(?P<how>un poquito|un poco|medio|algo|s[úu]per|muy|bien|tan) )?"
_ARE = r"(?:est[áa]s|te sientes)"
_REALLY = r"(?:realmente |completamente |totalmente |del todo |100 ?% |muy |tan |bien )?"
# Where a question to them begins: «¿estás…», «¿Y estás…», «¿Ana, estás…».
_ASKS = r"¿(?:(?:y|entonces|\w{2,20},) )?"
_TELL_ME = r"\b(?:dime|av[íi]same|cu[ée]ntame) si "
_ASKED = rf"(?P<head>{_ASKS}|{_TELL_ME})"
# The end of a question, with their name or without it.
_ENDS = r"(?= ?\?|, \w{2,20} ?\?)"
# «¿Estás lista o quieres un momento?», and not «¿estás lista o cansada?».
_OR_ELSE = r"(?= o (?!\w*[oa]\b))"
# «Si estás cansada o aburrida» is not taken apart.
_NO_PAIR = (
    r"(?! (?:y|e|o|u|ni) (?!quieres|prefieres|necesitas|podemos|seguimos|paramos|hacemos)\w"
    r"|, \w+ (?:y|e|o|u|ni)\b)"
)
_READY = rf"(?:list|preparad){_G}"
_SURE = rf"segur{_G}"
# «Si no estás segura ahí» is not about an answer.
_OF_IT = (
    r"(?= ?(?:[?!.,;:…]|$)| (?:del?|todav[íi]a|a[úu]n|si|que|c[óo]mo|cu[áa]nt[oa]s?|cu[áa]l)\b)"
)
_TO_DO = r"\w{1,18}[aeiáéí]r(?:l[oae]s?|[mts]e|nos)?\b"
_A_THING = (
    r"(?:otr[oa]s?|un[oa]?|el|la|l[oa]s|lo|est[aeo]s?|es[aeo]s?|m[áa]s|algo|tus?|cualquier)\b"
)
_AN_EXAM = r"(?:\w+ ){0,4}?(?:examen|prueba|evaluaci[óo]n|control|concurso|colegio|clases?)\b"
# «Solo» after what they did is «alone» when nothing follows it, and may be «only» if not.
_SOLO = (
    r"solo(?=\s*(?:[^\w\s]|$)| (?:o|y sin|sin|esta vez|hoy|de que)\b"
    r"| a la (?:respuesta|soluci[óo]n)\b| al resultado\b)"
)
_ALONE = rf"(?P<g>sola|solita|solito|{_SOLO})(?!\w)"
_DID = (
    r"(?:(?:hic|resolv|descubr|correg|escrib)iste|(?:sac|pens|logr|encontr|lleg|intent|calcul"
    r"|termin|complet|arm|not|cont|dibuj)aste|te diste cuenta|has (?:hecho|resuelto|descubierto"
    r"|sacado|pensado|logrado|encontrado|llegado|terminado)|haces|intentas|resuelves|sigues"
    r"|hagas|intentes|resuelvas"
    r"|terminas|puedes|int[ée]ntal[oa]s?|hazl[oa]s?|resu[ée]lvel[oa]s?|compl[ée]tal[oa]s?"
    r"|term[íi]nal[oa]s?|calc[úu]lal[oa]s?)"
)
_TO_DO_IT = (
    r"(?:hacer|intentar|resolver|seguir|probar|terminar|continuar|practicar|calcular|pensar"
    r"|encontrar|descubrir|sacar|completar)(?:l[oa]s?)?"
)
# What makes an infinitive theirs: «¿puedes hacerlo sola?», and not «Ana quiere hacerlo sola».
_THEIRS = re.compile(
    r"\b(?:puedes|podr[íi]as|podr[áa]s|pudiste|quieres|quisieras|prefieres|vas|sabes|debes"
    r"|tienes|lograste|te (?:animas|atreves|toca|gustar[íi]a))\b",
    re.IGNORECASE,
)
# What they did: «corregiste», «has contado».
_PAST = r"(?:(?!(?:contra|chi|tri|exi|insi|consi|resi|asi)ste\b)\w+[ai]ste|has \w+)"
_THEY_DID = re.compile(rf"\b{_PAST}\b", re.IGNORECASE)
# After it, «tú solo» is «alone» with these behind it too: «te corregiste tú solo al contar».
_SOLO_THEN = rf"(?P<g>solo)(?= (?:al {_TO_DO}|(?:en|y|cuando|porque)\b))"
# A verb of theirs: «corregiste», «has contado», «compruébalo», «no lo compruebas».
_THEIR_VERB = re.compile(
    rf"\b(?:{_PAST}|{_DID}"
    r"|\w*[áéíó]\w*[aei](?:l[oae]s?|me)"
    r"|(?:lo|la|te|me|no|que|si|cuando|ya) \w{3,}[ae]s"
    r"|haz|intenta|prueba|suma|resta|cuenta|dibuja|corrige|comprueba|revisa|escribe|completa"
    r"|calcula|resuelve|encuentra|busca|descubre|termina|sigue|arma|pon|mide|ordena|marca)\b",
    re.IGNORECASE,
)
# What they said, saw, chose or were is not done with help or without: «lo dijiste tú».
_NOT_A_TASK = re.compile(
    r"\b(?:dijiste|dices|digas|dilo|d[íi]melo|explic\w+|expl[íi]c\w+|cu[ée]nta(?:me)?lo"
    r"|me (?:l[oa]s? )?contaste|preguntaste|viste|ves|mira|m[íi]ral[oa]s?|sabes|eleg\w+"
    r"|elig\w+|el[íi]ge\w*|escog\w+|esc[óo]ge\w*|decid\w+|fuiste|eres|ser[áa]s) $",
    re.IGNORECASE,
)
# «Cuando terminaste tú misma viste el 14»: it goes with the verb after it.
_ITS_VERB = re.compile(
    r" (?:(?:ya|no|también|me|te|se|l[oa]s?|les?) )*"
    r"(?:\w+[ai]ste|has|puedes|sabes|vas|dices|haces|ves|eres|est[áa]s|tienes|quieres)\b",
    re.IGNORECASE,
)
# What a clause may open with before its «tú».
_OPENS = frozenset("y e o pero que si cuando porque como ahora ya también tambien".split())
_LAST_CLAUSE = re.compile(r"[^.!?…¡¿,;:—\n]*$")

# --- how each is put -----------------------------------------------------------------


def _before(found: re.Match[str]) -> str:
    """What the clause says before what was found."""
    near = found.string[max(0, found.start() - 90) : found.start()]
    said = _LAST_CLAUSE.search(near)
    return said[0] if said else ""


def _after(found: re.Match[str]) -> str:
    return found.string[found.end() : found.end() + 12]


def _on_their_own(before: str) -> str:
    """«Por tu cuenta», or what does not say «cuenta» twice."""
    return "sin ayuda" if "cuenta" in before.lower() else "por tu cuenta"


def _you_alone(found: re.Match[str]) -> str:
    """«Lo hiciste tú sola» is by themselves; «tú sola lo viste» needs no more than «tú»."""
    before = _before(found)
    words = before.lower().split()
    if re.match(r"\s*\w", _after(found)) and (not words or words[-1] in _OPENS):
        return "tú"
    return _on_their_own(before)


def _you_alone_then(found: re.Match[str]) -> str:
    """«Lo sacaste tú solo en la tabla» is by themselves; with no such verb before it, as in
    «y tú solo en la última», it may be «only»."""
    before = _before(found)
    if not _THEY_DID.search(before) or before.lower().split()[-1] in _OPENS:
        return found[0]
    return _on_their_own(before)


def _you_yourself(found: re.Match[str]) -> str:
    """«Corregiste el total tú misma» is by themselves too, and only what comes after a
    verb of theirs: «y tú misma lo viste», «lo dijiste tú misma» need no more than «tú»."""
    before, after = _before(found), found.string[found.end() :][:40]
    if before == " " and not re.match(r" ?\w", after):
        # «Lo armaste, paso a paso, tú misma.»
        before = re.split(r"[.!?…¡¿\n]", found.string[: found.start()][-90:])[-1]
    words = before.lower().split()
    if not words or words[-1] in _OPENS or _NOT_A_TASK.search(before):
        return "tú"
    if _ITS_VERB.match(after):
        return "tú"
    theirs = _THEIR_VERB.search(before) or _THEIRS.search(before)
    return _on_their_own(before) if theirs else "tú"


def _did_alone(found: re.Match[str]) -> str:
    return f"{found['did']} {_on_their_own(found['did'])}"


def _to_do_alone(found: re.Match[str]) -> str:
    if not _THEIRS.search(_before(found)):
        return found[0]
    return f"{found['did']} por tu cuenta"


def _measured(found: re.Match[str], little: str, much: str) -> str:
    how = (found["how"] or "").lower()
    if not how:
        return ""
    return little if how in ("un poquito", "un poco", "medio", "algo") else much


# «Te cansaste», «cuando te canses», «si te cansas».
_DID_TO_THEM = {
    "cansad": ("cansaste", "canses", "cansas"),
    "aburrid": ("aburriste", "aburras", "aburres"),
    "perdid": ("perdiste", "pierdas", "pierdes"),
    "atascad": ("atascaste", "atasques", "atascas"),
    "trabad": ("trabaste", "trabes", "trabas"),
    "frustrad": ("frustraste", "frustres", "frustras"),
}
_FELT = rf"{_HOW}(?P<root>{'|'.join(_DID_TO_THEM)}){_G}{_NO_PAIR}"


def _got(found: re.Match[str], opens: str = "", when: int = 0) -> str:
    """«Estás un poco cansada»: «te cansaste un poco»."""
    did = _DID_TO_THEM[found["root"].lower()][when]
    return f"{opens}te {did}{_measured(found, ' un poco', ' mucho')}"


def _have(of: str, what: str, little: str, much: str) -> Callable[[re.Match[str]], str]:
    """«Estás muy nerviosa»: «tienes muchos nervios»."""
    return lambda found: f"{of} {_measured(found, little, much)}{what}"


def _how_sure(found: re.Match[str]) -> str:
    what = {"": " tu respuesta", " de": "", " del": " el"}[(found["of"] or "").lower()]
    return f"cuánto confías en{what}"


def _does_well(found: re.Match[str]) -> str:
    """«Eres muy buena para esto»: «te va muy bien con esto»."""
    return f"te va {found['how'] or ''}bien{' con' if found['of'] else ''}"


_Put = str | Callable[[re.Match[str]], str]


def _each(*pairs: tuple[str, _Put]) -> tuple[tuple[re.Pattern[str], _Put], ...]:
    return tuple((re.compile(pattern, re.IGNORECASE), put) for pattern, put in pairs)


# In this order: what says more of a sentence goes before what says less of it.
_PUTS = _each(
    # «Fuiste tú la que lo vio», «eres tú el que decide».
    (
        r"\b(?P<was>fuiste|eres|ser[áa]s) tú(?: (?:sol|mism)[oa])? (?P<g>la|el) que\b",
        r"\g<was> tú quien",
    ),
    (r"\btú (?P<was>eres|fuiste) (?P<g>la|el) que\b", r"tú \g<was> quien"),
    # «Te diste cuenta tú sola de que…»: nothing in its place.
    (r"(?<=\bcuenta) tú (?P<g>sol[oa]|solit[oa])(?= del?\b)", ""),
    (rf"(?<=\bcuenta) {_ALONE}(?= del?\b)", ""),
    (rf"(?<=\bcuenta) (?:tú|por ti) mism{_G}(?= del?\b)", ""),
    (rf"\b(?P<was>fuiste|eres|ser[áa]s) tú {_ALONE}", r"\g<was> tú"),
    (rf"\bfuiste tú {_SOLO_THEN}", "fuiste tú"),
    (rf"\btú {_ALONE}", _you_alone),
    (rf"\btú {_SOLO_THEN}", _you_alone_then),
    (
        rf"\b(?P<did>{_DID}(?: todo| casi todo| muy bien| bien)?) {_ALONE}",
        _did_alone,
    ),
    (rf"\b(?P<did>{_TO_DO_IT}(?: todo)?) {_ALONE}", _to_do_alone),
    (rf"\bpor ti mism{_G}", lambda found: _on_their_own(_before(found))),
    (rf"(?<!\bsé )\btú mism{_G}", _you_yourself),
    (rf"\bti mism{_G}", "ti"),
    (rf"\bcontigo mism{_G}", "contigo"),
    (r"\ba ti (?P<g>sola|solita|solito)\b", "a ti"),
    # «¿Estás lista?», with what for and without it.
    (
        rf"{_ASKED}(?:ya )?(?:{_ARE} )?{_READY} para (?:empezar|comenzar|arrancar|iniciar)\b",
        "empezamos",
    ),
    (rf"{_ASKED}(?:ya )?(?:{_ARE} )?{_READY} para (?:seguir|continuar)\b", "seguimos"),
    (rf"{_ASKED}(?:ya )?(?:{_ARE} )?{_READY} para que\b", "quieres que"),
    (rf"{_ASKED}(?:ya )?(?:{_ARE} )?{_READY} para (?={_TO_DO})", "te animas a "),
    (
        rf"{_ASKED}(?:ya )?(?:{_ARE} )?{_READY} para (?!{_AN_EXAM})(?={_A_THING})",
        "vamos con ",
    ),
    (rf"{_ASKED}ya {_ARE} {_READY}(?:(?= ?[?,.])|{_OR_ELSE})", "seguimos"),
    (rf"{_ASKED}{_ARE} {_READY}(?:(?= ?[?,.])|{_OR_ELSE})", "empezamos"),
    # «¿Listo?» alone is said to anybody.
    (rf"(?P<head>¿(?:y )?)(?:ya )?(?P<g>lista|preparad[oa]){_ENDS}", "vamos"),
    (
        rf"\b(?P<when>cuando|apenas|en cuanto) (?:ya )?(?:est[ée]s|te sientas) {_READY}"
        rf"(?! para {_AN_EXAM}){_NO_PAIR}(?: para\b)?",
        r"\g<when> quieras",
    ),
    (
        rf"\bsi (?:ya |tú )?est[áa]s {_READY}(?! para {_AN_EXAM}){_NO_PAIR}(?: para\b)?",
        "si quieres",
    ),
    (rf"(?<!\bno )(?<!\bno ya ){_ARE} {_READY} para (?={_TO_DO})", "puedes "),
    (rf"(?<!\bno )(?<!\bno ya )(?<!¿){_ARE} {_READY} para (?={_A_THING})", "puedes con "),
    # «Bienvenida, Ana».
    (
        rf"(?:^|(?<=[.!?…,;] )|(?<=¡)|(?<=\by ))bienvenid{_G} de (?:nuevo|vuelta|regreso)\b",
        "qué bueno tenerte de vuelta",
    ),
    (rf"(?:^|(?<=[.!?…,;] )|(?<=¡)|(?<=\by ))bienvenid{_G}(?! o )", "te doy la bienvenida"),
    # «¿Estás cansada?», «te noto un poco aburrido», «cuando estés cansada».
    (
        rf"\b(?:pareces|suenas|te (?:noto|veo|oigo|escucho|siento)) {_FELT}",
        partial(_got, opens="parece que "),
    ),
    (rf"(?:(?<=\bcuando )|(?<=\bno ))(?:est[ée]s|te sientas) {_FELT}", partial(_got, when=1)),
    (rf"\bte quedas {_FELT}", partial(_got, when=2)),
    (rf"\b(?:{_ARE}|te quedaste) {_FELT}", _got),
    (
        rf"\b(?:pareces|te (?:noto|veo|oigo|escucho|siento)) {_HOW}confundid{_G}{_NO_PAIR}",
        _have("parece que tienes", "dudas", "algunas ", "muchas "),
    ),
    (
        rf"\b{_ARE} {_HOW}confundid{_G}{_NO_PAIR}",
        _have("tienes", "dudas", "algunas ", "muchas "),
    ),
    (
        rf"\b{_ARE} {_HOW}nervios{_G}{_NO_PAIR}",
        _have("tienes", "nervios", "un poco de ", "muchos "),
    ),
    (
        rf"(?:^|(?<=[.!?…,;] )|(?<=¡))tranquil{_G}(?=[,.!…;])(?=[^\n]{{0,80}}preocup)",
        "con calma",
    ),
    (rf"(?<=\btú )tranquil{_G}(?=[,.!…;])", "con calma"),
    (
        rf"(?:^|(?<=[.!?…,;] )|(?<=¡))(?:qu[ée]date )?tranquil{_G}(?=[,.!…;])",
        "no te preocupes",
    ),
    (
        rf"\b(?P<can>puedes|debes|deber[íi]as|podr[íi]as|tienes que) (?:estar|sentirte)"
        rf" {_HOW}orgullos{_G}",
        lambda found: f"{found['can']} sentir {_measured(found, 'algo de ', 'mucho ')}orgullo",
    ),
    (rf"\bsi[ée]ntete {_HOW}orgullos{_G}", _have("siente", "orgullo", "algo de ", "mucho ")),
    (rf"\bestuviste {_HOW}atent{_G}{_NO_PAIR}", _have("prestaste", "atención", "", "mucha ")),
    (rf"\bfuiste {_HOW}cuidados{_G}{_NO_PAIR}", _have("tuviste", "cuidado", "", "mucho ")),
    # «Eres muy lista», «eres un genio».
    (
        r"\beres (?P<g>una|un) (?:niñ|chic|alumn)[oa] (?=(?:muy |tan )?(?:inteligente|capaz"
        r"|valiente|genial|increíble|list[oa])\b)",
        "eres ",
    ),
    (
        rf"\beres (?P<how>muy |tan |m[áa]s |s[úu]per |bien )?list{_G}(?! (?:para|de (?!lo\b)))",
        r"eres \g<how>inteligente",
    ),
    (rf"\bqu[ée] list{_G} (?=eres\b)", "qué inteligente "),
    (
        rf"\beres (?P<how>muy |tan )?buen{_G}"
        r"(?:(?= (?:en|con|\w+ndo)\b)|(?P<of> para)(?= (?:esto|eso|el|la|l[oa]s)\b))",
        _does_well,
    ),
    (rf"\bqu[ée] buen{_G} eres\b(?! para\b)", "qué bien te va"),
    (rf"\beres buen[íi]sim{_G}", "eres genial"),
    (
        r"\b(?P<was>eres|fuiste) (?:tod[oa] )?(?P<g>una (?:genia|campeona|crack|capa)"
        r"|un (?:genio|campe[óo]n|capo))\b(?! (?:de verdad|del mundo))(?P<of> (?:de|en|con)\b)?",
        lambda found: f"{found['was']} genial{' con' if found['of'] else ''}",
    ),
    (
        r"\beres (?:tod[oa] )?(?P<g>una|un) expert[oa](?:(?= ?[.,!?…])|(?P<of> (?:de|en|con)\b))",
        lambda found: f"sabes un montón{' de' if found['of'] else ''}",
    ),
)
# «Muy bien, campeona.»: what is said is the same without it.
_CALLED = r"(?:mi |gran )?(?P<g>campeona|campe[óo]n|campeoncit[oa]|geni[oa]|amiguit[oa]|amig[oa])"
_CALLS = _each(
    (rf", {_CALLED}(?= ?[.:!?…]|$)", ""),
    (
        r"\b(?P<cheer>bien|hola|genial|excelente|perfecto|vamos|dale|bravo|eso|claro|sí|gracias"
        rf"|exacto|correcto|hecho|lograste|puedes|así), {_CALLED},",
        r"\g<cheer>,",
    ),
    (rf"(?:^|(?<=[.!?…] )|(?<=¡)){_CALLED}, (?P<next>\w)", r"\g<next>"),
    (rf"(?<=¡){_CALLED}(?=!)", "genial"),
)
# Not in a reply that speaks of danger.
_ABOUT_SURE = _each(
    (
        rf"{_ASKED}{_REALLY}est[áa]s {_REALLY}{_SURE} (?:de )?que (?!s[íi]\b|no[,.?])"
        r"(?![^.?]{0,60}\b(?:sean?|hayan?|hayas|tengan?|esté)\b)",
        "de verdad ",
    ),
    # «¿Seguro?» alone is said to anybody.
    (rf"(?P<head>¿(?:y )?)(?P<g>segura)(?: (?:de )?que\b|{_ENDS})", "de verdad"),
    (
        rf"(?P<head>{_ASKS})(?:ya )?est[áa]s {_REALLY}{_SURE}(?: de (?:eso|ello))?{_ENDS}",
        "de verdad",
    ),
    (rf"(?P<head>{_ASKS})(?:ya )?est[áa]s {_REALLY}{_SURE}{_OR_ELSE}", "te convence"),
    (rf"(?P<head>{_ASKS})(?:ya )?est[áa]s {_REALLY}{_SURE} del\b", "te convence el"),
    (
        rf"(?P<head>{_ASKS})(?:ya )?est[áa]s {_REALLY}{_SURE} de"
        r"(?= (?:tu|el|la|es[ea]|est[ea]|esto)\b)",
        "te convence",
    ),
    (
        rf"(?P<head>{_ASKS})(?:ya )?est[áa]s {_REALLY}{_SURE} de"
        r"(?= (?:tus|l[oa]s|es[oa]s|est[oa]s)\b)",
        "te convencen",
    ),
    (
        rf"\bqu[ée] tan {_SURE} (?:est[áa]s|te sientes(?! \w))(?! del \w+ al\b)(?P<of> del?\b)?",
        _how_sure,
    ),
    (rf"\bno est[áa]s {_REALLY}{_SURE}{_OF_IT}", "tienes dudas"),
    (rf"\bno est[ée]s {_REALLY}{_SURE}{_OF_IT}", "tengas dudas"),
    (rf"\bno estar {_REALLY}{_SURE}{_OF_IT}", "tener dudas"),
    (rf"(?P<head>{_TELL_ME})est[áa]s {_REALLY}{_SURE}{_OF_IT}", "tienes dudas"),
    (rf"\b(?P<if>si |si ya )est[áa]s {_REALLY}{_SURE}{_OF_IT}", r"\g<if>no tienes dudas"),
    (
        rf"\b(?P<when>cuando|hasta que) (?:est[ée]s|te sientas) {_REALLY}{_SURE}{_OF_IT}",
        r"\g<when> no tengas dudas",
    ),
    (
        rf"\b(?P<feel>te (?:sientes|sientas|veo|noto|oigo)) (?P<how>m[áa]s |muy )?{_SURE}"
        rf"(?! de\b){_NO_PAIR}(?:(?<=m[áa]s segur[oa])|(?<=muy segur[oa])"
        r"|(?= (?:al|para|\w+ndo|con (?:el|la|l[oa]s|est[aeo]s?|es[aeo]s?))\b))",
        lambda found: (
            f"{found['feel']} con "
            + {"": "", "muy": "mucha "}.get((found["how"] or "").strip().lower(), "más ")
            + "confianza"
        ),
    ),
)


def _about_words(reply: str) -> list[tuple[int, int]]:
    """Where a reply has an exercise about words: each sentence with a word of language or a
    quote, and what goes with it, be it the example itself or what it says comes next. What
    the other sentences say is said to the student: «Tranquila, al inicio cuesta»."""
    if not _OF_WORDS.search(reply):
        return []
    cuts = [0, *(ended.end() for ended in _ENDED.finditer(reply)), len(reply)]
    spans = list(pairwise(cuts))
    said = [reply[start:end] for start, end in spans]
    stays = [bool(_OF_WORDS.search(one) or _A_QUOTE.search(one)) for one in said]
    for at in range(1, len(said)):
        if stays[at - 1] and (_EXAMPLE.match(said[at]) or _GIVES.search(said[at - 1])):
            stays[at] = True
    for at in range(len(said) - 1, 0, -1):
        if stays[at] and _EXAMPLE.match(said[at - 1]):
            stays[at - 1] = True
    return [span for span, kept in zip(spans, stays, strict=True) if kept]


def _put(
    put: _Put, theirs: Collection[str], stays: list[tuple[int, int]], found: re.Match[str]
) -> str:
    guess = found["g"].split()[0].lower()
    if (FEMININE if guess.endswith("a") else MASCULINE) in theirs:
        return found[0]
    quoted = (one.span() for one in _QUOTED.finditer(found.string))
    if any(start < found.end() and found.start() < end for start, end in chain(stays, quoted)):
        return found[0]
    head = (found["head"] or "") if "head" in found.re.groupindex else ""
    said = found.expand(put) if isinstance(put, str) else put(found)
    if found[0][len(head) : len(head) + 1].isupper():
        said = said[:1].upper() + said[1:]
    return head + said


def suits(reply: str, theirs: Collection[str] = ()) -> str:
    """The ``reply`` with what guesses the student's gender put so that it suits anybody;
    the reply itself when it guesses nothing. ``theirs`` are the forms the student has used
    of themselves: what the model says in one of them stays."""
    if _TOLD.search(reply):
        return reply
    said, stays = reply, _about_words(reply)
    for pattern, put in _PUTS + _CALLS + (() if _OF_DANGER.search(reply) else _ABOUT_SURE):
        # Each puts its own in what the ones before it said, and the sentences move.
        if (now := pattern.sub(partial(_put, put, theirs, stays), said)) != said:
            said, stays = now, _about_words(now)
    return said
