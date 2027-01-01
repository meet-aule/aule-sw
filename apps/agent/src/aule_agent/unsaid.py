"""What no student should hear of how the session checks their answers.

The model reads that code or the platform has verified an answer, and said so to a child:
«tu respuesta verificada es 28». To them it is right, or it is their answer; that something
verified it is ours. By rule, with no second call. What they check themselves stays:
«comprueba tu suma».

The model also wrote down, in the middle of a reply, what it made of our check, in English to
a child who speaks Spanish: «The check mentions 2 × 9, but your answer was about 5 filas
de 3». Such a sentence is not said, nor is one that explains the work in the language that is
not the session's (``without_our_notes``). The tutor teaches languages too: a word or an
example in the other one is said, and so is anything in doubt.

Pure: no IO, and nothing here logs.
"""

import re

from . import claims, praise
from .closing import SENTENCE, plain

_CHECKED = r"(?:verificad|comprobad)(?P<ends>[oa])|verified"
_IS = r"(?:est[aá]|qued[oó]|fue|ha\s+sido|is|was|has\s+been)(?:\s+(?:ya|already))?"
_RULES = tuple(
    (re.compile(pattern, re.IGNORECASE), instead)
    for pattern, instead in (
        # «Correcto y verificado», «está verificada y es correcta».
        (rf"\s+(?:y|and)\s+(?:{_IS}\s+)?(?:{_CHECKED})\b", ""),
        (rf"(?<!no )\b{_IS}\s+(?:{_CHECKED})\s+(?:y|and)\s+", ""),
        # «28, respuesta verificada.»
        (rf",\s*(?:tu\s+|la\s+)?respuesta\s+(?:{_CHECKED})(?=\s*(?:[.!?]|$))", ""),
        # «Tu respuesta verificada es 28», "your verified answer".
        (
            r"\b(?P<what>respuesta|resultado|answer|result)(?P<right>\s+correct[oa]?)?,?\s+"
            rf"(?:{_CHECKED})\b,?",
            r"\g<what>\g<right>",
        ),
        (r"\bverified\s+(?=(?:answer|result)\b)", ""),
    )
)
# «Verificado: son 28».
_OPENS = re.compile(
    rf"(?P<before>^\W*|[.!?…]\s+¡?)(?:ya\s+)?(?:{_IS}\s+)?(?:{_CHECKED})\s*[:,]\s*(?P<first>\w)",
    re.IGNORECASE,
)
# «Tu respuesta está verificada»: to them, it is right.
_IS_CHECKED = re.compile(rf"(?<!no )\b{_IS}\s+(?:{_CHECKED})\b", re.IGNORECASE)


def without_our_checks(said: str) -> str:
    """A reply without what it says of who verified their answer."""
    for pattern, instead in _RULES:
        said = pattern.sub(instead, said)
    said = _OPENS.sub(lambda opens: opens["before"] + opens["first"].upper(), said)
    return _IS_CHECKED.sub(
        lambda checked: f"es correct{checked['ends']}" if checked["ends"] else "is right", said
    )


_CHECK = r"(?:check|checker|verification|validation)"
_REVISION = r"(?:comprobacion|verificacion|revision|validacion)"
# What our check says, as a note on it does. Read without accents or quotes.
_OF_OUR_CHECK = re.compile(
    "|".join(
        (
            rf"\b(?:the|our) (?:internal )?{_CHECK} (?:only |also )?"
            r"(?:mentions?|mentioned|says|said|refers|referred|expects|expected|flags|flagged|"
            r"talks|(?:is|was) (?:about|for))\b",
            rf"\b(?:according to|based on) (?:the|our) (?:internal )?{_CHECK}\b",
            r"\binternal (?:check|note)\b",
            rf"\b(?:la|nuestra) {_REVISION}(?: interna| automatica| de (?:tu|la|su) respuesta)?"
            r"(?: solo| tambien)? (?:dice|dijo|menciona|menciono|indica|indico|senala|senalo|"
            r"marca|marco|habla|hablaba|espera|esperaba|se refiere)\b",
            # Not «según la comprobación que hiciste» nor «según la revisión del médico».
            rf"\b(?:segun|de acuerdo con) (?:la|nuestra) {_REVISION}\b"
            r"(?! (?:que|del|de (?!(?:tu|la|su) respuesta\b)|medica))",
            rf"\b(?:{_REVISION}|nota) interna\b",
        )
    )
)
# A check they learn to do, or one that is paid.
_ANOTHER_CHECK = re.compile(
    r"\b(?:divisor|dividendo?|cociente|quotient|resto|residuo|remainder|dollars?|bill|bank|paid|"
    r"restaurant|waiter)\b|\$"
)

# Words of one language and not of the other: no name, and none that both have («no», «me»,
# «has», «once», «son»).
_WORDS = {
    "en": frozenset(
        "the is are was were am isn't aren't wasn't don't doesn't didn't can't it it's its that "
        "that's this these those there there's here your you you're you've yours my our we we'll "
        "we're i'm i'll i'd they their what what's which how why who where when because then than "
        "with from of to for and but or if so not at on by about have had did does would should "
        "could must need let let's look again now just only still each every many much more right "
        "wrong correct answer answers question count counted counting check great good".split()
    ),
    "es": frozenset(
        "el la los las un una unos unas de del que es esta este esto estan estas estos eso esa ese "
        "en con por para pero porque como cuanto cuanta cuantos cuantas cual donde cuando hay "
        "si tu tus su sus lo le les se te ya mas muy al ahora entonces tambien otra otro vez "
        "cada solo sigue vamos mira mal bien cuenta cuentas contaste dime lee escribe escucha "
        "repite completa traduce conmigo significa respuesta pregunta correcta correcto "
        "incorrecta incorrecto".split()
    ),
}
_WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)?")
# The little words inside a name: «Plaza de la Luna».
_IN_A_NAME = re.compile(
    r"\b([A-ZÁÉÍÓÚÑ]\w*) (?:(?:del?|las?|los|el|of|the|and) ){1,3}(?=[A-ZÁÉÍÓÚÑ])"
)
# What an explanation of the work speaks of, and an example in a language lesson seldom does.
_WORK = re.compile(
    r"\b(?:answers?|counted|counting|(?:your|the|this) count|count again|(?:in)?correct|"
    r"(?:not|is|was|are|were) (?:right|wrong)|mistake|results?|totals?|exercise|problem|drawing|"
    r"picture|board|chart|rows?|groups?|step|hint|numbers?|multipl\w*|divid\w*|subtract\w*|"
    r"student|check|"
    r"respuestas?|contaste|cuentas?|(?:in)?correct[oa]|resultados?|ejercicio|problema|dibujo|"
    r"pizarra|grafico|filas?|grupos?|paso|pista|numeros?|sum[ae]\w*|rest[ae]\w*|estudiante|"
    r"alumn[oa])\b|\d *[+×x*÷/=−-] *\d|\bnot? \d"
)
_QUOTED = re.compile(
    "«[^»]{0,300}»|“[^”]{0,300}”|\"[^\"]{0,300}\"|(?<!\\w)['‘][^'’]{0,300}['’](?!\\w)"
)
# A lesson of the other language, and a sentence that goes before an example of its own.
_LESSON = re.compile(
    r"\b(?:ingles|english|espanol|castellano|spanish|idiomas?|languages?|traduc\w+|translat\w+|"
    r"pronunci\w+|pronounc\w+|vocabulari\w+|vocabulary|se dice|how do you say|oracion(?:es)?|"
    r"frases?|dialogo|repite conmigo|repeat after me)\b"
)
_EXAMPLE = re.compile(r"\b(?:ejemplos?|examples?|lee|leamos|escucha|repite|read|listen|repeat)\b")


def _whose(text: str, language: str) -> list[bool]:
    """For each word of ``text`` that only one of the languages has, whether it is the one
    that is not the session's. Names do not count: a capital that begins no sentence."""
    found = []
    for at, word in enumerate(_WORD.finditer(_IN_A_NAME.sub(r"\1 ", text))):
        if at and word[0][0].isupper():
            continue
        read = plain(word[0]).replace("’", "'")
        for spoken, words in _WORDS.items():
            if read in words:
                found.append(spoken != language)
    return found


def _in_the_other(sentence: str, language: str, least: int) -> bool:
    """Whether a sentence is in the language that is not the session's, and not only a part
    of it: it begins in it, also before its colon, and has ``least`` words of it at least and
    more than twice those of the session's."""
    begins, whole = _whose(sentence.partition(":")[0], language), _whose(sentence, language)
    other = sum(whole)
    return bool(begins) and begins[0] and other >= least and other > 2 * (len(whole) - other)


def _may_teach_it(said: str, words: str, before: str, language: str) -> bool:
    """Whether the other language may be what they talk about, or the one the student uses."""
    return (
        any(_whose(words, language))
        or sum(_whose(before, language)) > 2
        or _LESSON.search(plain(before)) is not None
        or any(
            _LESSON.search(plain(one)) and not _in_the_other(one, language, 1)
            for one in SENTENCE.findall(said)
        )
    )


def without_our_notes(said: str, language: str, *, words: str = "", before: str = "") -> str:
    """A reply without the sentences that tell what our check says, in any language, nor those
    that explain the work in the one that is not the session's (``language``); the reply itself
    when it has none. "" when what is left is no use: a word or two, or the praise of an answer
    that what was left out called wrong. ``words`` are the student's of the turn, and
    ``before`` what was said last, theirs included."""
    unquoted = _QUOTED.sub(lambda quoted: " " * len(quoted[0]), said)
    spans = [(found.start(), found.end()) for found in SENTENCE.finditer(said)]
    sentences = [unquoted[start:end] for start, end in spans]
    another = _ANOTHER_CHECK.search(plain(f"{before} {said}")) is not None
    ours = [not another and _OF_OUR_CHECK.search(plain(one)) is not None for one in sentences]
    theirs = [False] * len(sentences)
    if not _may_teach_it(unquoted, words, before, language):
        example = False
        for at, one in enumerate(sentences):
            if _in_the_other(one, language, 1):
                theirs[at] = not example
            else:
                example = _EXAMPLE.search(plain(one)) is not None
        if not any(
            other and _in_the_other(one, language, 3) and _WORK.search(plain(one))
            for other, one in zip(theirs, sentences, strict=True)
        ):
            theirs = [False] * len(sentences)
    kept: list[str] = []
    out: list[str] = []
    goes = False
    for (start, end), *left in zip(spans, ours, theirs, strict=True):
        # The rest of a decimal, or a mark on its own, goes with what it closes.
        goes = any(left) or (goes and _WORD.search(said[start:end]) is None)
        (out if goes else kept).append(said[start:end])
    if not out:
        return said
    rest = "".join(kept).strip()
    praised = praise.opening(rest) or praise.agreeing(rest)
    if praised and claims.refuses("".join(out)) and not claims.refuses(rest):
        return ""
    return rest if "?" in rest or len(_WORD.findall(rest)) > 2 else ""
