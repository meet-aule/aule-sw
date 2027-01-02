"""What is said after a reply that leaves the student nothing to do.

«Muy bien, Ana, 5/7.» is right and kind, and the student asks what comes now. The
model wrote some of these; others lost their question on the way: what the session
did not back was left out (``backing``), or the reply was said short (``brief``).
So a reply that asks nothing is said with one short line after it, which asks for
the step that comes next. The line is one of these, written by people: no second
call to the model is made for it.

Whether a reply asks for something is read more widely than where only a question
counts (``asking``): «prueba con 3» and «cuenta las partes» do. A request read where
there is none leaves the reply as the model wrote it, so in doubt there is one.

Nothing is added after a goodbye, to a reply that waits or comforts, nor when the
student asked for time, broke off, only said thanks, or is telling something of
their own. In doubt, nothing.

Pure: no IO, and nothing here logs.
"""

import itertools
import re
from fractions import Fraction
from typing import Literal

from . import answers, farewell
from .asking import asks
from .closing import SENTENCE, closes, plain
from .pace import says_tired
from .written import GO_ON

# Where the session is: a question or an exercise still to answer, one more like the
# question due, another question of the exam next, something that code knows is over
# with nothing after it, nothing that code knows of, or what they said they want to do.
At = Literal["open", "alike", "next", "over", "unsure", "theirs"]

# In turn: the first one that the tutor did not end on just before. None gives the
# question a number, but for the exam's own line: it was read as another exercise. Nor
# does any offer to stop: the model took that one up, and said it turn after turn.
LINES: dict[str, dict[At, tuple[str, ...]]] = {
    "es": {
        "open": ("¿Cómo seguirías?", "¿Qué harías ahora?"),
        "alike": ("¿Vamos con una parecida?",),
        "next": (GO_ON,),
        "over": ("¿Vamos con otro?", "¿Hacemos otro, o cambiamos de tema?"),
        "unsure": ("¿Seguimos con esto, o vamos con otro?", "¿Qué quieres hacer ahora?"),
        "theirs": (
            "Vamos con lo que quieres practicar. ¿Empezamos?",
            "¿Empezamos con lo que quieres practicar?",
        ),
    },
    "en": {
        # Not «What would you do next?», which after «it is 6 × 7» asks how much that
        # is, nor «Where would you go from here?», which offers to go to another one.
        "open": ("Can you take it from here?", "Can you go on from there?"),
        "alike": ("Shall we do one more like it?",),
        "next": ("Shall we go to question {}?",),
        "over": ("Ready for another?", "Another one, or a new topic?"),
        "unsure": ("Shall we go on with this, or try another?", "Shall we try something else?"),
        "theirs": (
            "Let's go with what you want to practice. Shall we start?",
            "Shall we start on the topic you want?",
        ),
    },
}

# The choice given to who is stuck when all that the model does is ask for the end, a turn
# after another: what they choose is done (``chooses``). Two ways, never the same running.
Choice = Literal["drawing", "other", "stay", ""]
WAYS_OUT = {
    "es": (
        "¿Te lo muestro con un dibujo, o vamos con otra cosa?",
        "¿Lo vemos en un dibujo, o prefieres hacer otra cosa?",
    ),
    "en": (
        "Shall I show you with a drawing, or shall we do something else?",
        "Would a drawing help, or would you rather do something else?",
    ),
}


def _bare(said: str) -> str:
    return plain(said).replace("’", " ").replace("'", " ").strip()


# --- what a reply asks for -------------------------------------------------------------

# What they are told to do. In Spanish many say it of someone too, «suma 12»: they
# count only where a clause begins, and not as a noun, «suma es lo que hiciste».
_DO_ES = (
    r"(?:acerca|agrega|agrupa|anota|arma|arrastra|busca|calcula|cambia|colorea|compara|comprueba"
    r"|completa|copia|corrige|corta|cubre|cuenta|deletrea|describe|di|dibuja|divide|elige|empieza"
    r"|encierra|encuentra"
    r"|escoge|escribe|escucha|estima|explica|haz|intenta|inventa|junta|lee|marca|mide|mira|mueve"
    r"|menciona|multiplica|muestra|nombra|observa|ordena|parte|piensa|pinta|pon|pronuncia|prueba"
    r"|quita|repasa|reparte|repite|resta|resuelve|responde|revisa|senala|separa|sigue|simplifica"
    r"|subraya|suma|tapa|termina|toca|traduce|traza|une|usa|vuelve)"
)
_THEM_TOO_ES = (
    r"(?:agrupemos|calculemos|comparemos|completemos|comprobemos|contemos|dibujemos|dividamos"
    r"|intentemos|juntemos|leamos|midamos|miremos|multipliquemos|observemos|ordenemos|partamos"
    r"|pensemos|repartamos|resolvamos|restemos|revisemos|simplifiquemos|sumemos)"
)
# With whom or what it is for, in one word: «cuéntalas», «fíjate», «imagínatela».
_WITH_ES = (
    r"(?:fijate|animate|imagina(?:te)?l[oa]s?|avisame|ayudame|dime\w*|dame\w*|ponle\w*"
    rf"|{_DO_ES}(?:me|te|le|nos)?(?:l[oa]s?|les?)?)"
)
_DO_EN = (
    r"(?:add|arrange|check|choose|circle|color|colour|compare|complete|copy|count|cover|cut|divide"
    r"|describe|drag|draw|explain|fill|find|finish|fix|give|go|group|guess|have a (?:go|look|try)"
    r"|keep|let ?s (?:add|check|compare|count|divide|draw|look|measure|multiply|read|split|subtract"
    r"|think|try|write)|look|make|mark|measure|move|multiply|name|order|pick|point|pronounce|put"
    r"|read|repeat|round|say|see (?:if|what|how)|share|show|simplify|solve|sort|spell|split|start"
    r"|subtract|take|tap|tell|think|touch|translate|try|use|work|write)"
)
# What a clause may begin with before it: «y ahora», «muy bien, Ana, ahora solo».
_LEADS = (
    r"(?:(?:y|pero|ahora|entonces|luego|despues|primero|mejor|solo|asi que|a ver|bien|si quieres"
    r"|si puedes|por favor|and|but|now|then|so|first|next|just|please|ok|okay|if you (?:like|want)"
    r"),? )*"
)
# What follows a colon is to be said or written: «repite: good morning». Not after any
# other: «mira: 5 × 3 son 15» only tells them so.
_SAY_THIS = (
    r"(?:(?:completa|copia|deletrea|di|escribe|lee|pronuncia|repite|traduce)(?:me|l[oa]s?)?"
    r"|complete|copy|pronounce|read|repeat|say|spell|translate|write)"
)
# «Mira, 4/5 es mayor» and «piensa que 4/5 es mayor» only tell them so, and «sigue
# así» is praise.
_NOT_ES = r"(?! (?:que|es|son|era|eran|fue|fueron|de|del|asi|siendo)\b)"
_NOT_EN = r"(?! (?:that(?! one\b)|is|are|was|were|of|you|it up|at you|your time)\b)"
# «Imagina una torta» is to do. «¡Imagínate!» and «imagina que tienes 3» are not yet.
_IMAGINE = (
    r"(?:(?:imagina(?:te)?|imagine|picture)(?= (?:\d|una?\b|un[oa]s\b|dos|tres|cuatro|cinco|seis"
    r"|siete|ocho|nueve|diez|el\b|l[ao]s?\b|tus?\b|otr[oa]|an?\b|the\b|your\b|two|three|four"
    r"|five|six|seven|eight|nine|ten)))"
)
_ORDERS = re.compile(
    rf"(?:^|[,;:.!?¡¿(—–-]) *{_LEADS}(?:{_IMAGINE}|{_SAY_THIS}(?= ?:)"
    rf"|(?:(?:{_WITH_ES}|{_THEM_TOO_ES}){_NOT_ES}|{_DO_EN}{_NOT_EN})(?= [\w¿\"“«]|[.!;]|$))"
)
# Said to be so of anyone: «siempre puedes partirlo», «con esto puedes saber cuánto falta».
_SO_ES = r"(?<!\bsiempre )(?<!\basi )(?<!\bcon est[oa] )(?<!\bcon es[oa] )(?<!\bpor eso )"
_SO_EN = r"(?<!\bthis )(?<!\bthat )(?<!\bway )"
# Asked for in other ways.
_ASKS_OF_THEM = re.compile(
    r"\b(?:(?:tienes|tendrias) que|debes|deberias|necesito que|quiero que|me gustaria que"
    r"|te invito a|te propongo|te reto|te pido|falta que|ahora tu|sigues tu|es tu turno|ayudame"
    # With them, no one else does it: «y súmales 2».
    r"|y (?:agrega|divide|junta|multiplica|pon|quita|reparte|resta|suma)(?:l[oa]s?|les?)"
    rf"|{_SO_ES}puedes (?!ver\b|notar\b|estar\b|sentir\w*)\w+(?:ar|er|ir)(?:l[oa]s?|le|te|me)?"
    rf"|you (?:have to|need to|should|could)|{_SO_EN}you can (?!always\b|see\b|tell\b|be\b)\w+"
    r"|i (?:want|need) you to"
    r"|i d like you to|over to you|your go|go ahead)\b"
)
# Left for them to finish: «entonces, tres cuartos es…», «6 × 7 =».
_TO_COMPLETE = re.compile(r"(?:…|\.\.\.|=|_{2,})[\"»”)\s]*$")


def asks_for_something(sentence: str) -> bool:
    """Whether a sentence of the tutor's asks the student for something, with a
    question mark or without one."""
    said = _bare(sentence)
    return bool(
        asks(sentence)
        or _ORDERS.search(said)
        or _ASKS_OF_THEM.search(said)
        or _TO_COMPLETE.search(said)
    )


# It gives them time.
_WAITS = re.compile(
    r"\b(?:te espero|aqui (?:estoy|estare|sigo)|tomate (?:tu|el|todo el) tiempo|sin (?:apuro|prisa)"
    r"|no hay (?:apuro|prisa)|(?:cuando|en cuanto) (?:quieras|estes|termines|acabes"
    r"|vuelvas|puedas|gustes)|me avisas|descansa\w*|i ll (?:wait|be here)|i m (?:here|listening)"
    r"|take your time|no (?:rush|hurry)|when(?:ever)? you (?:are|re|want|like|feel|finish|come)"
    r"|let me know|te escucho)\b"
)
# Or comfort.
_COMFORTS = re.compile(
    r"\b(?:lo siento|siento (?:mucho )?(?:que|lo)|lamento|que (?:pena|triste)|adulto de confianza"
    r"|no estas sol[oa]|gracias por (?:contar|confiar|decir)\w*|linea 1\d\d|(?:i m|so|very) sorry"
    r"|that sounds (?:hard|sad)|trusted adult|you are not alone|thank you for telling)\b"
)


# How a sum is done, told with no number and nothing new to do it with: «cuenta los grupos y
# multiplica». Not «ahora cuenta los grupos», nor «suma 5 y 6».
_HOW_IT_IS_DONE = re.compile(
    r"(?:agrupa|cuenta|divide|junta|multiplica|resta|suma|usa|add|count|divide|group|multiply"
    r"|subtract|use)\b"
)
_TO_DO_NOW = re.compile(
    r"\d|\b(?:ahora|otr[oa]s?|est[aeo]s?|siguiente|nuev[oa]s?|now|another|next|new|th(?:is|ese)"
    r"|dime|tell)\b"
)


def _only_says_how(sentence: str) -> bool:
    said = _bare(sentence)
    orders = [said[found.start() :].lstrip(" ,;:.!?¡¿(—–-") for found in _ORDERS.finditer(said)]
    return bool(
        orders
        and all(map(_HOW_IT_IS_DONE.match, orders))
        and not (_TO_DO_NOW.search(said) or asks(sentence))
        and not (_ASKS_OF_THEM.search(said) or _TO_COMPLETE.search(said))
    )


def leaves_something(reply: str, *, solved: bool = False) -> bool:
    """Whether the student has something to do, or to wait for, after ``reply``. Who has just
    ``solved`` it is asked for nothing by how it is done (``_only_says_how``)."""
    said = _bare(reply)
    sentences = SENTENCE.findall(reply)
    asked = (one for one in sentences if not (solved and _only_says_how(one)))
    return bool(
        any(map(asks_for_something, asked))
        or any(map(closes, sentences))
        or _WAITS.search(said)
        or _COMFORTS.search(said)
    )


# --- what the student said -----------------------------------------------------------

_FOR_A_WHILE_ES = r"(?:moment\w*|rat(?:o|it\w*)|segund(?:o|it)\w*|minut\w*|toque)"
_ASKS_FOR_TIME = re.compile(
    r"\b(?:espera(?:me|te|d)?|aguanta(?:me)?|dame (?:mas )?tiempo"
    rf"|(?:un|otro|unos) {_FOR_A_WHILE_ES}|dejame (?:pensar\w*|ver|terminar\w*|hacer\w*|contar\w*)"
    r"|(?:lo )?(?:estoy|sigo|toy) (?:pensando|haciendo|contando|calculando|escribiendo|en eso)\w*"
    r"|(?:ya|ahorita|ahora) (?:vuelvo|vengo|regreso)|voy (?:al bano|por|a (?:traer|buscar)) ?\w*"
    r"|wait(?: a \w+)?|hold on|hang on|(?:just )?(?:one|a) (?:sec\w*|minute|moment)"
    r"|give me (?:a|one) \w+|let me (?:think|see|finish|count|try)"
    r"|i m (?:still )?(?:thinking|counting|working on it)|(?:i ll )?be right back|brb)\b"
)
_BROKE_OFF = re.compile(
    r"(?:(?:…|\.\.\.)|\b(?:y|o|pero|porque|entonces|que|es que|como que|and|or|but|because|so|then"
    r"|like),?)$"
)
_THANKS = re.compile(
    r"(?:(?:ok(?:ay)?|ya|ah|oh|bueno|listo|si|yes|muy bien|great|cool)\W+)*"
    r"(?:(?:muchas |mil )?gracias|thanks|thank you)\b(?:\W+(?:aule|profe|por \w+(?: \w+)?|so much"
    r"|very much|a lot|for \w+(?: \w+)?))*\W*"
)
# Of the work, though it says no number.
_OF_THE_WORK = re.compile(
    r"\b(?:sum\w*|rest(?:a|o|as|ar|e|amos)|multiplic\w*|divid\w*|division\w*|fraccion\w*|decimal\w*"
    r"|numer\w*|denominador\w*|mitad\w*|medi[oa]s?|terci\w*|cuart[oa]s?|part(?:e|es|ir|i|imos)"
    r"|repart\w*|junt(?:e|o|ar|amos)|porcion\w*|pedaz\w*|tajad\w*|trozos?|barras?|grafic\w*|tablas?|dibuj\w*|figur\w*|lados?"
    r"|angul\w*|triangul\w*|cuadrad\w*|rectangul\w*|circul\w*|mayor|menor|iguales|equivalent\w*"
    r"|mas (?:grande|chic[oa]|pequen[oa]|que)|menos que|cuent[aeo]s?|cont(?:e|ar|ando)|calcul\w*"
    r"|respuesta|resultado|pregunta|ejercicio|problema|formula|promedio|area|perimetro|patron"
    r"|add\w*|subtract\w*|multipl\w*|divi\w*|fractions?|numbers?|half|halves|thirds?|quarters?"
    r"|shar(?:e|ed|ing)|parts?|pieces?|slices?|bars?|charts?|tables?|draw\w*|shapes?|sides?|angles?|bigger|smaller"
    r"|greater|less than|equal\w*|count\w*|answer|result|question|exercise|average|pattern"
    # Of how it goes: «¿y ahora qué sigue?», «ya entendí».
    r"|que sigue|y (?:ahora|entonces)|siguiente|otr[oa]|pistas?|ayuda(?:me)?"
    r"|sigamos|seguimos|ya (?:termine|acabe|esta|entendi)|entiendo|entendi|no (?:me sale|se)"
    r"|what(?: ?i?s)? next|now what|another|hints?|help me|i (?:get|got) it"
    r"|i don ?t (?:get|know))\b"
)
# Of their own: people and animals of theirs, how they feel, what they did.
_OF_THEIR_OWN = re.compile(
    r"\b(?:m(?:i|is) (?:ma(?:ma|dre)|pa(?:pa|dre)|papas|abuel\w*|herman\w*|prim[oa]s?|ti[oa]s?"
    r"|amig\w*|famili\w*|perr\w*|gat\w*|mascot\w*|cumple\w*|casa|colegio|profesor\w*)"
    r"|my (?:mom|mum|mother|dad|father|grand\w*|brother|sister|cousin|aunt|uncle|friends?|family"
    r"|dog|cat|pet|birthday|house|school|teacher)|murio|fallecio|died|passed away|peleamos|pelearon"
    r"|pelea|me peg\w*|me molest\w*|triste|feliz|content[oa]|asustad[oa]|miedo|nervios\w*|llor\w*"
    r"|sad|happy|scared|afraid|nervous|cry\w*|cried|recreo|recess|vacaciones|vacation|holidays?"
    r"|fin de semana|weekend|ayer|yesterday|fui (?:a|al)|fuimos|i went|we went)\b"
)
# More words than an answer has. With nothing of the work in them, they are telling something.
_LONG = 14


def _speaks_of_the_work(said: str, language: str) -> bool:
    if answers.mentions_quantity(said, language) or _OF_THE_WORK.search(said):
        return True
    return farewell.answer_to_stopping(said) in ("yes", "no")


def not_now(heard: str, language: str) -> bool:
    """Whether the student's turn is one after which nothing is asked of them: they
    ask for time, broke off, only said thanks, are not well or are telling something
    of their own."""
    said = _bare(heard)
    if _THANKS.fullmatch(said) or (_BROKE_OFF.search(said) and "?" not in said):
        return True
    if found := _ASKS_FOR_TIME.search(said):
        # «No, espera, son 24» is an answer.
        rest = f"{said[: found.start()]} {said[found.end() :]}"
        return not answers.mentions_quantity(rest, language)
    if says_tired(heard):
        return True
    of_the_work = answers.mentions_quantity(said, language) or _OF_THE_WORK.search(said)
    return not of_the_work and (_OF_THEIR_OWN.search(said) is not None or len(said.split()) > _LONG)


# «¿Está bien o está mal?», «pero dime si está bien», "was that right?": with nothing else
# beside it. Said with neither a question mark nor an «o», «está bien» agrees.
_IT_ES = r"(?:mi respuesta |la respuesta |lo que (?:dije|puse|hice) |es[oa] )?"
_IS_IT_ES = rf"{_IT_ES}(?:(?:esta|estaba|estuvo|es|era|lo hice|quedo|salio) )?"
_SO_OR_NOT_ES = r"(?:bien|mal|correct[oa]|incorrect[oa])"
_IS_IT_EN = r"(?:(?:is|was) (?:it|that|this|my answer) |am i |did i get (?:it|that) )?"
_SO_OR_NOT_EN = r"(?:right|wrong|correct|incorrect|ok(?:ay)?)"
_IF_RIGHT = re.compile(
    r"(?P<before>(?:(?:y|pero|entonces|ok(?:ay)?|ya|si|profe|aule|oye|and|but|so|yes|hey) )*"
    r"(?P<told>(?:no me (?:dijiste|has dicho|dices)|dime|me dices|quiero saber|tell me"
    r"|you didn t (?:say|tell me)) (?:si|if|whether) )?)"
    rf"(?:{_IS_IT_ES}{_SO_OR_NOT_ES}(?P<or>(?: o (?:no|{_IS_IT_ES}{_SO_OR_NOT_ES}))?)"
    rf"|{_IS_IT_EN}{_SO_OR_NOT_EN}(?P<or_en>(?: or (?:not|{_IS_IT_EN}{_SO_OR_NOT_EN}))?)"
    r"|(?:it|that|my answer) (?:is|was) (?:right|wrong|correct)(?P<or_it>(?: or not)?))"
    r"(?: (?:aule|profe|dime|por favor|porfa|please))*"
)


def asks_if_right(heard: str) -> bool:
    """Whether all that the student's turn does is ask whether their answer is right."""
    asked = _IF_RIGHT.fullmatch(" ".join(re.findall(r"\w+", _bare(heard))))
    if asked is None:
        return False
    return "?" in heard or any(asked[part] for part in ("told", "or", "or_en", "or_it"))


# What they ask to work on.
_WORK = (
    r"(?:temas?|ejercicios?|problemas?|preguntas?|cuentas?|sum(?:as?|ar)|rest(?:as?|ar)|multiplic\w+"
    r"|divi(?:dir|sion\w*)|tablas?|fraccion\w*|decimal\w*|porcentaj\w*|geometria|figuras?|angulos?"
    r"|areas?|perimetros?|ecuacion\w*|algebra|potencias?|graficos?|estadistica|probabilidad"
    r"|matematicas?|mate|lectura|leer|comunicacion|ciencias?|historia|geografia|ingles"
    r"|exercises?|problems?|questions?|sums?|add(?:ing|ition)?|subtract\w*|multipl\w+"
    r"|divi(?:de|ding|sion)|times tables?|fractions?|decimals?|percent\w*|geometry|shapes?|angles?"
    r"|perimeters?|equations?|algebra|powers|graphs?|charts?|statistics|probability|math\w*"
    r"|reading|science|history|geography|english|spanish)"
)
_ANOTHER = (
    r"(?:otr[oa]s?(?! (?:vez|dia))|un[oa]s? (?:\w+ )?mas\b|mas(?= \w)|(?:el|la|lo)? ?siguiente"
    r"|another(?: one)?|(?:one|some|a few) more|more(?= \w)|(?:the )?next(?: one)?\b"
    r"|(?:a )?harder one|un[oa] parecid[oa]|something (?:else|new))"
)
_WANTS = (
    r"(?:podemos|podriamos|puedo|podria|quiero|quisiera|queremos|quisieramos|prefiero"
    r"|me gustaria|que tal(?: si)?|y si|mejor|vamos (?:a|con)|hacemos|dame|ponme|hazme|hagamos"
    r"|practiquemos|repasemos|veamos|probemos|pasemos a|sigamos con|(?:can|could|may) (?:we|i)"
    r"|i (?:want|wanna)|i (?:would|d) (?:like|rather|prefer)|let ?s|give me|how about|what about"
    r"|shall we|ready for)"
)
_STUDY = (
    r"(?:practicar|repasar|aprender|estudiar|cambiar de (?:tema|ejercicio|problema)"
    r"|practi[cs]e|learn|review|study|change (?:the )?(?:topic|exercise))"
)
# «Otro», «¿podemos hacer multiplicaciones?», "can we do some fractions?".
_MORE = re.compile(
    rf"\b{_WANTS}\b(?: \w+){{0,3}}? (?:{_ANOTHER}|(?:mas|more)$|{_WORK}\b|{_STUDY}\b)"
    rf"|^(?:(?:si|no|ya|ok(?:ay)?|bueno|dale|ahora|y|yes|now|and|aule|profe) )*{_ANOTHER}"
    rf"(?: {_WORK})?"
    r"(?: (?:mas|dificil|facil|igual|parecid[oa]|por favor|porfa|please|aule|profe))*$"
    r"|^(?:(?:si|no|ya|ok(?:ay)?|bueno|dale|yes|aule) )*(?:sigamos|seguimos|quiero seguir"
    r"|continuemos|keep going|(?:let ?s|shall we) (?:go on|keep going|continue))\b"
)
_NOT_MORE = re.compile(
    r"\b(?:no (?:quiero|quisiera|puedo|podemos|me)|ya no|tampoco|nunca|don ?t|do not|never|can ?t"
    r"|manana|otro dia|tomorrow|another day)\b"
)


# After a no, what they want in its place: «no, dame de dividir», "no, let's do shapes".
_BEFORE_IT = r"(?:(?:mejor|ahora|pero|y|entonces|aule|profe|but|now|then|maybe|please) )*"
_GIVE_ME = r"(?:dame|ponme|hazme|give me|let ?s (?:do|try|learn|practi[cs]e|study|work on|go with))"
_INSTEAD = re.compile(
    rf"{_BEFORE_IT}(?:otras? cosas?\b|(?:{_GIVE_ME}|hagamos|hacemos|practiquemos|repasemos"
    r"|probemos|veamos|aprendamos|vamos con"
    r"|(?:quiero|quisiera|prefiero|podemos) (?:hacer|practicar|aprender|estudiar)"
    r"|(?:can|could) we (?:do|try|learn|practi[cs]e|study)"
    r"|i (?:want|wanna|d like)(?: to)? (?:do|try|learn|practi[cs]e|study)) \w)"
)
# Or only its name, in answer to whether to go on: after «¿aquí se suma?», «no, de restar» is
# the answer.
_ONLY_NAMED = re.compile(
    rf"{_BEFORE_IT}(?:(?:de|con|sobre|about|some|las?|los|el|un[oa]s?) ){{0,2}}{_WORK}"
    rf"(?: (?:de|del|con|y|o|and|or|with|of) (?:\w+ )?\w+){{0,2}}"
    r"(?: (?:mas|dificil\w*|facil\w*|por favor|porfa(?:vor)?|porfis|please|aule|profe|ahora|now))*"
)
# In doubt they want no more: a rest, another day, something that is no work.
_NOT_WORK = re.compile(
    r"\b(?:descans\w*|pausa|tiempo|minut\w*|segund[oi]\w*|rato|ratito|agua|bano|pipi|comer|comida"
    r"|dormir|sueno|jug(?:ar|uemos)|jueg\w*|parar|paremos|termin\w*|acab\w*|salir|irme|irnos|casa"
    r"|manana|despues|luego|otro (?:dia|rato|momento)|nada|cans\w*|aburr\w*|flojera|permiso"
    r"|breaks?|rest|stop|leave|home|later|tomorrow|another (?:day|time)|nothing|tired|bored|time"
    r"|minutes?|moment|water|bathroom|bed|sleep|play|games?|eat)\b"
)


def _clauses(heard: str) -> list[str]:
    return [" ".join(re.findall(r"\w+", part)) for part in re.split(r"[,.;:!?¡¿]+", _bare(heard))]


def _asks_instead(heard: str, *, named: bool = False) -> bool:
    """Whether the student says no and asks for other work in its place. With ``named``,
    the name of that work alone asks for it."""
    # «No dame de dividir», heard without its comma.
    said = re.sub(rf"^(no+) (?={_GIVE_ME}\b)", r"\1, ", _bare(heard))
    first, *then = [clause for clause in _clauses(said) if clause] or [""]
    if not _NOTHING_MORE.match(first) or _NOT_WORK.search(said) or says_tired(heard):
        return False
    return any(
        _INSTEAD.match(clause) or (named and _ONLY_NAMED.fullmatch(clause)) for clause in then
    )


def wants_more(heard: str) -> bool:
    """Whether the student asks for more work, or for other work. Not whether they also
    speak of leaving, which is read elsewhere (``farewell``)."""
    return _asks_instead(heard) or any(
        _MORE.search(words) is not None and _NOT_MORE.search(words) is None
        for clause in _clauses(heard)
        # «¿Por qué no hacemos otro?» asks for it.
        for words in [re.sub(r"^(?:y )?(?:por que no|why don ?t we|why not) ?", "y si ", clause)]
    )


def agrees(heard: str) -> bool:
    """Whether what they answer to an offer to go on is a yes, and no more: «sí, vamos»."""
    return farewell.answer_to_stopping(re.sub(r"(?i)\bvamos\b", " ", heard)) == "yes"


def takes_the_offer(heard: str, line: str) -> bool:
    """Whether they say yes to what the tutor's ``line`` has just offered to do with them
    before it goes on, or name it: «sí», to «¿Quieres que veamos un ejemplo?». Not to an
    offer to go on, alone or beside that: to «¿un ejemplo, o pasamos a la siguiente?» only
    «un ejemplo» is."""
    asked = _BEFORE_THAT.sub("", _bare(_asked_last(line)).rstrip("?! "))
    said, offer = _bare(heard), "?" in _asked_last(line) and _OFFERS.search(asked)
    if not offer or _OF_THEM.search(asked) or _wants_nothing_more(heard) or _REFUSES.match(said):
        return False
    ways = [
        _TO_SEE.search(way) is not None and _TO_THE_NEXT.search(way) is None
        for way in re.split(r"\b(?:o|or)\b", asked)
        if way.strip(" ,;:")
    ]
    if any(ways) and _TO_SEE.search(said):
        return re.search(_NOT_THAT + _TO_SEE.pattern, said) is None
    yes = agrees(heard) or _A_YES.search(said) or _SHOW_ME.search(said)
    return all(ways) and bool(yes) and _TO_THE_NEXT.search(said) is None


def answer_to_another(heard: str, before: str) -> Literal["yes", "no", ""]:
    """What they answer to the tutor's line ``before``, when it asks whether to go on, or
    whether there is anything more, in these lines or in the model's own words: «¿Vamos con
    otro?». A no with what they want in its place is a yes. "" for any other line, or when
    it is neither."""
    if farewell.offers_to_stop(before):
        return ""
    if _asks_to_go_on(before) and _wants_nothing_more(heard):
        return "yes" if wants_more(heard) or _asks_instead(heard, named=True) else "no"
    offered = any(map(wants_more, SENTENCE.findall(before.strip())[-1:]))
    return "yes" if offered and agrees(heard) else ""


# What the tutor offers to do for them: a no to it is none to going on.
_HELP_ES = r"(?:pistas?|ayuda|ejemplos?|vez|forma|manera)\b"
_HELP_EN = r"(?:hints?|clues?|help|examples?|time|way)\b"
_MORE_ES = rf"(?:otr[oa]s?|mas|siguiente)\b(?! {_HELP_ES})"
_MORE_EN = rf"(?:another|more|next)\b(?! {_HELP_EN})"
# A question of the tutor's on whether to go on, or whether there is anything more, and not
# about the work: «¿quieres seguir?», «¿hacemos otra?», «¿algo más?».
_ANYTHING_MORE = re.compile(
    r"\b(?:algo mas"
    r"|seguimos|sigamos|continuamos|continuemos|lo intentamos|(?:podemos|animas a|para) (?:seguir"
    r"|continuar)|te parece si"
    # Not «¿quieres que te explique?», nor «¿quieres cambiar tu respuesta?».
    r"|(?<!\bsi )(?:quieres|quisieras|te gustaria|te animas)(?! (?:que (?:te|yo|l[oa]s?)\b|decir"
    rf"|cambiar (?:tu|la|esa) respuesta|(?:un[oa]?|otr[oa]|mas|alguna?) (?:\w+ )?{_HELP_ES}"
    rf"|{_HELP_ES}))"
    r"|(?:quieres|vamos|hacemos|hagamos|probamos|practicamos|pasamos|leemos|resolvemos"
    rf"|list[oa]s?)(?: \w+){{0,4}}? {_MORE_ES}"
    r"|anything else|shall we|keep going"
    r"|(?:should|can|could) we (?:keep|go on|continue|do|try|move)"
    r"|(?:you (?:want|wanna)|would you like)(?! (?:me to|to (?:say|change)\b|(?:an?|another|some"
    rf"|any|more) (?:\w+ )?{_HELP_EN}|{_HELP_EN}))"
    rf"|(?:want|wanna|ready|how about)(?: \w+){{0,5}}? {_MORE_EN}"
    r"|ready to (?:go on|continue|move on))\b"
)
# Or on whether they have a doubt: who has none may well go on.
_ANY_DOUBT = re.compile(
    r"\b(?:(?:alguna|otra|mas) (?:otra )?(?:dudas?|preguntas?)|te (?:puedo )?ayud\w+"
    r"|(?:any|more) (?:other |more )?questions?|can i help)\b"
)
# Who says no to a break goes on.
_A_BREAK = re.compile(r"\b(?:pausas?|descans\w+|breaks?|(?:a|to) rest)\b")
# And what says no: «no, gracias», «mejor no». «No sé» is an answer.
_BEFORE_A_NO = (
    r"(?:(?:mejor|ya|yo|pues|(?:creo )?que|la verdad|por ahora|ahor(?:a|ita)|todavia|aun|hoy"
    r"|a[yh]|[eou]h|uy|mm+|ok|bueno|aule|profe|well|um|i think),? )*"
)
_THANK_YOU = r"(?:(?:muchas )?gracias|thanks|thank you)"
_NOTHING_MORE = re.compile(
    rf"{_BEFORE_A_NO}"
    r"(?:no+p?e?|nah|nada|para nada|ningun[oa]?|ya (?:esta|termine|acabe)|(?:eso )?es todo"
    r"|nothing|none|not (?:really|now|today)|i don ?t(?: really)? (?:want|feel|think so)"
    rf"|i d rather not|that s (?:all|it)|i m (?:good|done|fine)|{_THANK_YOU})\b"
    r"(?! (?:lo )?(?:se|entiendo|entendi)\b| (?:idea|me acuerdo|recuerdo)\b)"
)
# A yes after the thanks: «gracias, sí». Not «gracias, ya» nor «gracias, está bien», which
# may well be a no.
_THANKS_AND_YES = re.compile(
    rf"{_BEFORE_A_NO}{_THANK_YOU}\W+(?:si+p?|claro|dale|por supuesto|yes|yeah|yep|sure|of course)\b"
)
# They will not do what they were told to: «no quiero», «no quiero leer», "I don't want to
# read it". Not «no quiero ir a dormir», which may be what someone in the story says.
_REFUSES = re.compile(
    r"(?:(?:mejor|pero|es que|la verdad|ahor(?:a|ita)|hoy|yo|ya|a[yh]|uy|mm+|no+|aule|profe"
    r"|well|um|but),? )*"
    r"(?:no (?:l[oa]s? )?(?:quiero|quisiera)|no (?:tengo|me dan?) (?:la )?ganas?|no me provoca"
    r"|i (?:really )?(?:don ?t|do not) (?:really )?(?:want|wanna|feel like)"
    r"|i (?:won ?t|d rather not))\b"
    r"(?: (?:to|de|it|that|this|eso|esto|es[ea]|est[ea]|nada|ahor(?:a|ita)|hoy|now|today|aule"
    r"|profe|por favor|porfa|gracias|thanks|please))*"
    r"(?: *(?:[,.;:!?]|$)| (?:porque|because|(?:leer|escrib|repet|dec|hac|respond|contest|intent"
    r"|practic|habl|pens|resolv|copi|traduc|dibuj|calcul|estudi|trabaj|empez|termin|pronunci"
    r"|read|writ|repeat|answer|practi[cs]|speak|talk|think|solv|copy|translat|draw|study|spell"
    r"|finish)\w*|do|doing|say|saying|try|trying)\b)"
)
# Who does not know how is owed help, and not asked whether to stop.
_LOST = re.compile(r"\b(?:no (?:lo )?(?:se|entiendo|entendi)|don ?t (?:know|understand|get))\b")
# What the tutor would do for them: a no to it refuses no work.
_OFFERS_HELP = re.compile(
    r"\b(?:quieres|quisieras|te gustaria|necesitas|want|would you like|need)\b(?: \w+){0,2}?"
    rf" (?:{_HELP_ES}|{_HELP_EN}|que (?:te|yo|l[oa]s?)\b|me to\b)"
)
# What the tutor offers to do with them before it goes on: «¿Quieres que veamos un ejemplo?»,
# «¿te lo explico otra vez?», «¿hacemos uno de multiplicar?».
_OFFERS = re.compile(
    r"\b(?:quieres|quisieras|te gustaria|te parece|que tal|prefieres|necesitas|vemos|veamos"
    r"|vamos (?:a|con)|hacemos|hagamos|probamos|practicamos|practiquemos|repasamos|repasemos"
    r"|empezamos|seguimos con|puedo|podemos"
    r"|te (?:l[oa]s? )?(?:explico|muestro|enseno|dibujo|cuento|doy|pongo|hago|repito)"
    r"|te ayudo(?= con\b|$)"
    r"|(?:you )?(?:want|need)|would you like|(?:shall|should|can|could|may) (?:we|i)|let s"
    r"|(?:how|what) about)\b"
)
_TO_SEE = re.compile(
    r"\b(?:ejemplos?|dibuj\w+|grafic\w+|tablas?|imagen|pistas?|ayud\w+|expli\w+|m(?:ue|o)str\w+"
    r"|ensen\w+|repas\w+|practi\w+|repit\w+|paso a paso|otra (?:vez|forma|manera)|de nuevo"
    r"|(?:unos?|ejercicios?|problemas?) (?:\w+ )?(?:de|con|sobre) \w+"
    r"|examples?|draw\w*|tables?|pictures?|hints?|clues?|help|expla\w+|show|review|again"
    r"|step by step|another (?:way|time))\b"
)
# That is to go on, and not to stay: «¿quieres ver la siguiente?».
_TO_THE_NEXT = re.compile(
    rf"\b(?:preguntas?|siguiente|proxim[oa]|que sigue|la \d+|otr[oa]s?\b(?! {_HELP_ES}| dibujo)"
    rf"|questions?|next|number \d+|another\b(?! {_HELP_EN}| drawing))\b"
)
_BEFORE_THAT = re.compile(r"\b(?:antes de|before)\b.*")
# Nor what asks it of them: «¿cuántos ves en el dibujo?», «¿puedes explicarme cómo?».
_OF_THEM = re.compile(
    r"\b(?:cuant[oa]s?|cual(?:es)?|how (?:many|much)|which|\w+[aei]rme|me \w+as"
    r"|(?:show|tell|explain)(?: (?:it|that))?(?: to)? me)\b"
)
_A_YES = re.compile(
    r"^(?:si+p?|claro|obvio|dale|yes|yeah|yep|sure)\b|\b(?:me gustaria|i d (?:like|love))\b"
)


# They are bored, and not someone in a story: «aburrido» may be the answer.
_BORED = re.compile(
    r"\b(?:me (?:aburr\w+|estoy aburriendo)|(?:estoy|toy|ando) (?:\w+ )?aburrid[oa]"
    r"|que aburrid[oa]|i (?:m|am) (?:\w+ )?bored|(?:this|it) ?i?s (?:\w+ )?boring)\b"
)


def _wants_nothing_more(heard: str) -> bool:
    """Whether they say no to going on, or that there is nothing more. Thanks are a no,
    but for a plain yes after them."""
    said = _bare(heard)
    if _THANKS_AND_YES.match(said) and agrees(heard):
        return False
    return _NOTHING_MORE.match(said) is not None


def _asked_last(line: str) -> str:
    """What the tutor's line asks of them: its last question, or its last request."""
    asked = [sentence for sentence in SENTENCE.findall(line) if asks_for_something(sentence)]
    return next((one for one in reversed(asked) if "?" in one), asked[-1] if asked else "")


def _asks_to_go_on(line: str) -> bool:
    """Whether the tutor's line asks whether to go on, or whether there is anything more."""
    last = _asked_last(line)
    if _A_BREAK.search(_bare(last)):
        return False
    return _ANYTHING_MORE.search(_bare(last)) is not None or wants_more(last)


# One more of the same, and not of other things: «otro», «una parecida», "one more".
_ONE_MORE = re.compile(
    r"\b(?:otr[oa](?! (?:\w+ )?(?:vez|dia|forma|manera|cosa|tema|curso|pista|ejemplo|momento)\b)"
    r"|un[oa] (?:(?:ejercicio|problema|pregunta) )?(?:mas|parecid[oa]|similar|igual)\b"
    r"|another(?! (?:\w+ )?(?:time|way|topic|subject|day|hint|clue|example|thing)\b)"
    r"|one more(?! (?:time|hint|clue|example|thing)\b)|one like (?:it|this|that))\b"
)
# A choice, or the exercise itself: «ahora otra: ¿cuánto es 7 por 6?».
_MORE_THAN_THAT = re.compile(
    r"\d|\b(?:o|or|cuant[oa]s?|cual(?:es)?|how (?:many|much)|which|what)\b"
)
# A question on what to work on: «¿qué tema quieres ver?», «dime cuál de estos quieres retomar».
_WANTED = (
    r"(?:quieres|quisieras|prefieres|te gustaria|eliges|escoges|retom\w+|repas\w+|practi\w+|vemos"
    r"|seguimos|empezamos|cambiamos|want|would you like|prefer|choose|pick|shall we|should we"
    r"|practi[cs]e|review|work on)"
)
_A_TOPIC = (
    r"(?:temas?|topics?|subjects?|(?:cual(?:es)?|algun[oa]) de (?:est|es)[oa]s"
    r"|(?:which|any|one) of (?:these|those))"
)
_WHAT_TO_DO = re.compile(
    rf"\b(?:{_A_TOPIC}\b.*\b{_WANTED}|{_WANTED}\b.*\b{_A_TOPIC}"
    r"|que (?:mas |otra cosa )?(?:quieres|quisieras|prefieres|te gustaria)"
    r" (?:hacer|practicar|ver|repasar|trabajar|aprender|estudiar)"
    r"|what (?:else )?(?:do you want|would you like) to (?:do|practi[cs]e|work on|review|learn"
    r"|study|see))\b(?! (?:primero|first|con|with)\b)"
)


def takes_another(heard: str, before: str) -> bool:
    """Whether they say yes to one more, which the tutor's line ``before`` has just offered
    them: «dale», or «otro», to «¿Vamos con otro?». Or «otro», to «¿Qué quieres practicar
    ahora?». Not to a choice, «¿hacemos otro, o cambiamos de tema?», nor to other things."""
    asked, said = _bare(_asked_last(before)), _bare(heard)
    if "?" not in asked or farewell.offers_to_stop(before):
        return False
    names_it = len(said.split()) <= 4 and _ONE_MORE.search(said) is not None and wants_more(heard)
    if names_it and _WHAT_NOW.search(asked):
        return True
    if not _ONE_MORE.search(asked) or _MORE_THAN_THAT.search(asked):
        return False
    return (agrees(heard) or names_it) and _asks_to_go_on(before)


def asks_what_to_do(reply: str) -> bool:
    """Whether the last that the reply asks of them is what to work on, with no exercise in
    it: «¿Qué tema quieres ver?»."""
    asked = _bare(_asked_last(reply))
    return _WHAT_TO_DO.search(asked) is not None and re.search(r"\d", asked) is None


# What they are told to say, as it is: in quotes, or after a colon. «Say goodbye!» may be a
# goodbye, and «¿cómo se dice "adiós"?» asks for another word.
_TO_SAY = re.compile(
    rf"(?:(?:^|[.,;:!?¡¿\n]) *{_LEADS}|\b(?:y|and|puedes|podrias|(?:can|could) you|now you) )"
    r"(?:(?:repite|lee|di|pronuncia)(?:l[oa]s?)?|repetir|leer|decir|pronunciar"
    r"|repeat|read|say|pronounce)\b[^.!?:«“\"\n]{0,60}?(?:: *)?(?P<opens>[«“\"]|(?<=: )|(?<=:))"
)
_CLOSING = {"«": "»", "“": "”", '"': '"'}
# «Goodbye significa adiós» tells what a word means: the tutor's own goodbye does not.
_ON_A_WORD = re.compile(r"\b(?:significan?|quieren? decir|se dicen?|means?|(?:you|we|they) say)\b")
# «Di "bye" si quieres parar»: what to say when they mean it.
_WHEN_THEY_WANT = re.compile(
    r"\b(?:si|cuando|if|when(?:ever)?) (?:ya )?"
    r"(?:quier|dese|necesit|prefier|tengas|tienes|estes|estas|te |you |we )"
)
# A longer line is not read for them: every request in it is tried with every sentence.
_LINE_READ = 600


def _letters(text: str) -> str:
    return "".join(re.findall(r"\w", plain(text)))


def says_back(heard: str, line: str) -> bool:
    """Whether all that the student says is the very words that the tutor's ``line`` has
    just asked them to repeat, read or say, once or more: «goodbye», after «repite:
    goodbye». They are not theirs: no goodbye, nor how they are. In doubt they are, as
    when the tutor says goodbye too, or «di "bye" si quieres parar»."""
    if len(line) > _LINE_READ or farewell.offers_to_stop(line):
        return False
    said, line = _letters(heard), plain(line)
    for asked in _TO_SAY.finditer(line):
        ends = [asked.end() + one.end() for one in SENTENCE.finditer(line[asked.end() :])]
        if asked["opens"]:
            ends = [line.find(_CLOSING[asked["opens"]], asked.end())]
        for end in ends:
            words = _letters(line[asked.end() : end]) if end > 0 else ""
            if words and said and not said.replace(words, ""):
                rest = SENTENCE.findall(f"{line[: asked.start()]}. {line[end:]}")
                return not any(
                    _WHEN_THEY_WANT.search(one)
                    or (closes(one) or farewell.speaks_of_stopping(one))
                    and not _ON_A_WORD.search(one)
                    for one in rest
                )
    return False


def answers_it(heard: str, line: str) -> bool:
    """Whether the student's turn answers what the tutor's ``line`` just before asked of
    them, a question or something to read, repeat or write: «red», «ok», what they read
    aloud. Whether it is right is not known here. Not after an offer to stop or a goodbye,
    nor when they are tired or bored, want nothing more or will not do it."""
    if says_back(heard, line):
        return True
    said, last = _bare(heard), _asked_last(line)
    if not last or not re.search(r"\w", said) or any(map(closes, SENTENCE.findall(line))):
        return False
    if farewell.offers_to_stop(line) or says_tired(heard) or _BORED.search(said):
        return False
    if answer_to_another(heard, line) == "no":
        return False
    if _REFUSES.match(said) and not (_LOST.search(said) or _OFFERS_HELP.search(_bare(last))):
        return False
    wanted = _ANY_DOUBT.search(_bare(last)) or _A_BREAK.search(_bare(last))
    return not (wanted and _wants_nothing_more(heard))


_OR = re.compile(r"\b(?:o|or|no|not|ni)\b")


def counts_up_to(heard: str, language: str) -> Fraction | None:
    """The number that a turn which only counts by equal steps ends on: 20, of «5, 10,
    15, 20, son 20». None for any other, as one with a doubt: «15 o 20»."""
    said = _bare(answers.in_digits(heard, language)[0])
    if _OR.search(said) or re.search(r"\d *[.,/]\d|\d *[+×x*÷:=−–-]", said):
        return None
    numbers = [int(number) for number in re.findall(r"\d+", said)]
    if len(numbers) > 1 and numbers[-1] == numbers[-2]:
        numbers.pop()
    steps = {after - one for one, after in itertools.pairwise(numbers)}
    if len(numbers) < 3 or len(steps) != 1 or not steps <= {1, numbers[0]}:
        return None
    return Fraction(numbers[-1])


# --- the line ------------------------------------------------------------------------


_A_DRAWING = r"(?:dibuj\w*|grafico|imagen|drawings?|draw|picture)\b"
_OTHER_WORK = (
    r"(?:otr[ao]s?\b(?! (?:vez|forma|manera|dibujo|ejemplo))|(?:lo|la|el) segund[ao]\b"
    r"|something else\b|(?:the )?(?:second|other)\b|another\b(?! (?:time|way|drawing|example)))"
)
_NOT_THAT = r"\b(?:no|sin|ni|not|don t|without)\b(?: \w+){0,2}? "
_SHOW_ME = re.compile(
    r"\b(?:m(?:ue|o)str\w+|ensen\w+|(?:a )?ver(?:lo)?|primer[ao]?|show|see|first)\b"
)


# To go on with the same: «quiero seguir con esto», «sigamos con las fracciones», and «con
# esto», all they say. Not «no quiero seguir con esto», nor «sigamos con la siguiente».
_STAYS = re.compile(
    r"(?<!\bno )(?<!\bno quiero )(?<!\bnot )(?<!\bdon t )(?<!\bdon t want to )\b(?:"
    r"(?:sig(?:amos|ue|o)|segu(?:imos|ir(?:le)?)|continu(?:emos|amos|ar|a)|quedemonos|me quedo"
    r"|quedar(?:me|nos))\b(?: \w+)?? (?:con|en)"
    r"|(?:keep (?:going|at|on|doing)|go(?:ing)? on|carry on|continue|stay|stick)\b"
    r"(?: (?:with|on|to))?)"
    r" (?!(?:(?:la|el|lo|the) )?(?:otr|algo|siguiente|proxim|next|other|another|something))\w"
    r"|^(?:(?:si|ok|mejor|pues|yo|quiero|prefiero|primero|yes|i want|i d rather) )*"
    r"(?:(?:con|with) )?(?:est[aoe]s?|lo mismo|la misma|el mismo|this(?: one)?|the same(?: one)?)"
    r"(?: (?:por favor|porfa|mismo|primero|please|first|no entiendo|j[aeij]+))*$"
    r"|^con (?:las?|los|el) (?!otr|siguiente|proxim)\w+$"
)
# What the fixed line «¿qué quieres hacer ahora?» asks, in any words.
_WHAT_NOW = re.compile(
    r"\bque (?:quieres|prefieres|te gustaria) (?:hacer|practicar|ver) ahora\b"
    r"|\bwhat (?:do you want|would you like) to (?:do|practi[cs]e|work on) (?:now|next)\b"
)
_ASKS_WHAT = re.compile(
    r"\b(?:cuant[oa]s?|cual(?:es)?|que|como|donde|quien(?:es)?|cuando|how|what|which|where|who|why)\b"
)
# What they want to do, or whether to begin it.
_ASKS_WHAT_THEY_WANT = re.compile(
    r"\b(?:quier\w+|prefier\w+|gust\w+|parece|tema|ayud\w+|necesit\w+|vamos|empe\w+|segui(?:mos|r)"
    r"|want|like|prefer|topic|help|need|start|shall)\b"
)
# A choice in the model's own words, with what they were on in it: «¿Seguimos con esto, o
# vamos con otro?». Not «¿hacemos otro, o cambiamos de tema?», once it is done.
_A_CHOICE = (
    r"\b(?:o|or)\b",
    r"\b(?:segu\w+|sig(?:amos|ue)|continu\w+|est[aoe]|mism[ao]|dibuj\w+|keep|go on|stay|this|same"
    r"|draw\w*)\b",
    rf"\b(?:{_OTHER_WORK}|cambi\w+)",
)


def stays_with_it(heard: str) -> bool:
    """Whether they want to go on with what they are on."""
    clauses = re.split(r"[,.;:!?¿¡…]+", _bare(heard))
    return any(_STAYS.search(" ".join(clause.split())) for clause in clauses)


def chooses(heard: str, before: str, language: str, *, way_out: bool = False) -> Choice:
    """What they choose when the tutor's line ``before`` gave them a choice: one of these
    lines (``WAYS_OUT``, "unsure" of ``LINES``), one in the model's own words, or any given
    as such (``way_out``). A yes takes the first, and so does who does not know, when it is a
    drawing. "" when it is neither, as another answer to the work, or nothing was given to
    choose."""
    asked = _bare(_asked_last(before))
    parts = [re.search(part, asked) for part in _A_CHOICE]
    in_order = parts[1] and parts[2] and parts[1].start() < parts[2].start()
    fixed = (*WAYS_OUT[language], *LINES[language]["unsure"])
    ours = way_out or any(before.rstrip().endswith(way) for way in fixed)
    if not (ours or all(parts) or _WHAT_NOW.search(asked)):
        return ""
    if farewell.speaks_of_stopping(heard) or farewell.mentions_leaving(heard):
        return ""
    said, known = _bare(heard), answers.mentions_quantity(heard, language)

    def wants(what: str) -> tuple[bool, bool]:
        refused = re.search(_NOT_THAT + what, said) is not None
        return refused, not refused and re.search(rf"\b{what}", said) is not None

    (no_drawing, a_drawing), (no_other, other) = wants(_A_DRAWING), wants(_OTHER_WORK)
    draws = re.search(rf"\b{_A_DRAWING}", asked) is not None
    if stays_with_it(heard) and not (a_drawing or other):
        return "" if known else "stay"
    if draws and (no_other or a_drawing):
        return "drawing"
    if other or (draws and no_drawing):
        return "other"
    if known:
        return ""
    if not draws:
        return "stay" if all(parts) and in_order and agrees(heard) else ""
    lost = answers.to_check(heard, "", language).kind == "help"
    return "drawing" if lost or agrees(heard) or _SHOW_ME.search(said) else ""


def asks_what_now(line: str) -> bool:
    """Whether the tutor's line asks what they want to do now, in words that are not of a
    fixed line said in the middle of something (``LINES``)."""
    ours = any(line.rstrip().endswith(way) for lines in LINES.values() for way in lines["unsure"])
    return not ours and _WHAT_NOW.search(_bare(_asked_last(line))) is not None


def gives_work(line: str) -> bool:
    """Whether the tutor's line asks something of what they are at: «¿cuántas hay en cada
    una?», and not what they want to do, nor whether to begin."""
    asked = _bare(_asked_last(line))
    return bool(_ASKS_WHAT.search(asked) and not _ASKS_WHAT_THEY_WANT.search(asked))


def leaves_nothing(reply: str, heard: str, language: str, *, solved: bool = False) -> bool:
    """Whether ``reply``, to the turn ``heard``, leaves them nothing to do, and they may be
    asked for something now."""
    return not (leaves_something(reply, solved=solved) or not_now(heard, language))


def line(
    reply: str,
    heard: str,
    at: At,
    language: str,
    *,
    before: str = "",
    number: int = 0,
    solved: bool = False,
) -> str:
    """What is said after ``reply``, the tutor's, to the student's turn ``heard``. ""
    when it already leaves something to do, or nothing is to be asked now.

    ``reply`` is "" when all it did was offer to stop. ``before`` is the tutor's line
    before this one: the same words never end two running. ``number`` is that of the
    exam's next question. ``solved``: they have just given the right answer."""
    if not leaves_nothing(reply, heard, language, solved=solved):
        return ""
    if at == "unsure" and not _speaks_of_the_work(_bare(heard), language):
        return ""
    for way in LINES[language][at]:
        if not before.rstrip().endswith(said := way.format(number)):
            return said
    return ""
