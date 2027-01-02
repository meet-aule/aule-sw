"""What a reply says again of the one before it. A model that reads its own last reply writes
its sentences again, and a student who was stuck heard «cuando quieras, retomamos la pregunta
con calma» for nine turns: «me dijiste lo mismo otra vez». The fixed lines are never said
twice running (``next_step.line``); this is for the model's own.

By rule, as what closes the session is left out (``closing``). A sentence that only tells
something is left out when the last reply had it. One that asks for something stays, as a
question still open is asked again, and so does what says how their answer went, which may
be the same for two answers. To who has to hear something new, a question said before is no
news either (``is_new``).

What they ask to hear again is read here too, for the model's replies and for the exam's
question, which code says itself (``what_to_hear``).

Pure: no IO, and nothing here logs.
"""

import re
from collections.abc import Iterable, Mapping
from typing import Literal

from . import answers, bars, claims
from .closing import SENTENCE, plain
from .next_step import agrees, asks_for_something, takes_the_offer

# «Me gusta cómo piensas»: too short to be noticed.
FEW_WORDS = 5
# What a question asks about: «4 cajas con 2 lápices». Not the name of one: «la pregunta 4».
_GIVES = re.compile(r"(?<!pregunta )(?<!question )(?<!ejercicio )(?<!exercise )(?<!\w)\d")
_WORD = re.compile(r"\d+(?:[.,/]\d+)*|[^\W\d_]+")
# Who complains of it, and does not want it again: «me dijiste lo mismo otra vez».
_THE_SAME = re.compile(
    r"\b(?:lo mismo|l[oa] misma|igual|ya (?:me |te )?(?:lo )?(?:dij\w+|repet\w+)|the same"
    r"|already (?:said|told)"
    r"|(?:no|don t|stop|deja de) (?:(?!escuch|oi|entend)\w+ )?(?:repi|repe)\w*)\b"
)
# What may ask for it too, in a turn that does not only ask that (``what_to_hear``).
_AGAIN = re.compile(
    r"\b(?:repi[dt]\w*|repet\w*|repeat|otra vez|de nuevo|again|once more|perdon|pardon|sorry"
    r"|mande|no (?:la )?(?:veo|leo)|can t (?:see|read) it)\b|^\W*como\W*$"
)


# «¿Me muestras otra vez esa pregunta?», «repíteme lo que me acabas de preguntar»: they
# ask for the question at hand again, and do not say that it was asked already. «No quiero
# ver…» and «¿por qué me muestras…?» do.
_SHOW_IT = r"(?:mostrar|ensenar|poner|repetir|leer|decir|explicar|ver|escuchar|oir)(?:me|nos)?"
_ASKS_FOR_IT = re.compile(
    r"(?<!no )(?<!por que )\b(?:"
    r"(?P<told>(?:me|nos) (?:la |lo )?(?:muestras|ensenas|pones|repites|lees|dices|explicas))"
    r"|(?:muestra|ensena|pon|repite|lee|di|explica)(?:me|nos)(?:la|lo)?|(?:repite|muestra)(?:la|lo)"
    r"|(?:puedes|podrias|puede|puedo|podemos|quiero|queremos|quisiera|necesito|dejame|me dejas)"
    rf" (?:volver a )?(?:me |nos )?{_SHOW_IT}(?:la|lo)?)"
    r"(?: (?:la|lo|el|esa|pregunta|ejercicio|problema|por favor|porfa))*"
    r" (?:(?:otra vez|de nuevo) (?:lo mismo|la misma|(?P<that>esa pregunta)|esa misma)"
    r"|que (?:ya )?(?:me |nos |la |lo )*(?:acabas de preguntar|preguntaste|hicimos|vimos))\b"
    r"|(?:\b(?:can|could|will|would) you (?:please )?(?:show|repeat|read|say|tell|explain|put)"
    r"|\b(?:can|could|may) (?:i|we) (?:please )?(?:see|hear|read)"
    r"|\b(?:i (?:want|need) to|i d like to|let (?:me|us)) (?:see|hear|read)"
    r"|(?:^|\bplease )(?:show|repeat|read|say|tell|explain|put))"
    r"(?: (?:me|us|to|it|the|that|this|exact|question|problem|one|what))*"
    r" (?:same (?:question|thing) again|you(?: have| ve)? (?:already|just) asked"
    r"|we(?: have| ve)? already (?:did|done|saw))\b"
)


# «No escuché lo que me acabas de preguntar», «¿qué me acabas de preguntar?»: it did not
# reach them, and they do not say that it was asked already either.
_DID_NOT_REACH = re.compile(
    r"\bno (?:(?:te|lo|la|se|me) )*(?:(?:alcance|llegue) a |pude |puedo )?"
    r"(?:(?P<heard>escuch\w+|oi\w*|oye\w*)|entend\w+|entiendo|vi|veo|ver|leer|acuerdo|recuerdo)"
    r"(?: (?:bien|nada|de|la|lo|el|esa|pregunta|perdon|aule|profe))*"
    r" (?:que me (?:acabas de preguntar|preguntaste)"
    r"|(?(heard)(?:otra vez|de nuevo) (?:lo mismo|la misma|esa pregunta|esa misma)|(?!)))\b"
    r"|^(?:(?:perdon|como|a ver|y|aule|profe) )*que (?:es lo que )?me acabas de preguntar\b"
    r"|\b(?:(?:did ?n ?t|did not|could ?n ?t|could not|can ?t|cannot|don ?t|do not) (?:quite )?"
    r"(?:hear|catch|understand|get|see|read|remember)|missed|forgot)"
    r"(?: (?:it|the|that|question|what|sorry))* you just asked\b"
)


# What they ask to hear again: what the tutor has just said, the question, or the question with
# what its chart gives, which they ask for or cannot see.
Hears = Literal["", "it", "question", "data"]
_A_QUESTION = r"(?:pregunta|ejercicio|problema|question|problem|exercise)"
_A_BOARD = (
    r"(?:pizarra|pantalla|grafic[oa]|tabla|dibujo|imagen|figura|barras|board|screen|chart"
    r"|graph|table|picture)"
)
_THE_DATA = r"(?:numeros|datos|cantidades|valores|numbers|data|amounts|values)"
_PRONOUNS = r"(?:(?:te|me|la|lo|los|las|nos) )*"
# «Repíteme», «¿me lees…?», «¿puedo ver…?».
_SAYS = (
    rf"(?<!se )\b{_PRONOUNS}(?:repit[ea]\w*|repetir\w*|lee\w*|lea\w*|te (?:l[ao]s? )?(?:repito|leo)"
    r"|di(?:me|nos|ces|ga)?|decir\w*|dict\w+|dame|das|muestr\w+|mostrar\w*|ensen\w+"
    r"|pon(?:me|er\w*|es)?"
    r"|(?:quiero|puedo|dejame) (?:ver|oir|escuchar|leer)"
    r"|repeat|read|say|tell|show|give|(?:can|could|may) (?:i|we) (?:please )?(?:see|hear))"
)
# «No la pude oír», «no me acuerdo», "I didn't catch".
_COULD = r"(?:(?:pude|puedo|pudo|alcance a|llegue a|alcanzo a) )?"
_NOT_HEARD = (
    rf"\b(?:no {_PRONOUNS}(?:se )?{_COULD}(?:escuch\w*|oi\w*|oigo|oye|acuerdo|recuerdo)"
    r"|(?:did ?n ?t|could ?n ?t|can ?t|cannot|don ?t) (?:quite |really )?(?:hear|catch))"
)
_NOT_SEEN = (
    rf"\b(?:no {_PRONOUNS}(?:se )?{_COULD}(?:veo|ven?|ver|vi|leo|leer|lei|aparecen?|cargan?)"
    r"|(?:did ?n ?t|could ?n ?t|can ?t|cannot|don ?t) (?:quite |really )?(?:see|read))"
)
_NOT_TOLD = rf"\bno {_PRONOUNS}(?:dijiste|diste|leiste|has (?:dicho|leido|dado))"
_FORGOT = r"\b(?:me olvide|(?:se )?me olvido)"
# What goes between one of those and what they ask for.
_OF_IT = (
    r"(?: (?:me|us|bien|nada|casi|en|de|la|el|los|las|mi|tu|esa|ese|toda|todo|todos|otra vez"
    r"|de nuevo|por favor|porfa|cual(?:es)?|que|es|era|son|eran|dice|decia|hay|habia"
    r"|the|that|my|whole|full|again|what|is|was|are|were|on|please))*"
)
_ASKS_FOR_THE_DATA = re.compile(
    rf"(?:{_SAYS}|{_NOT_HEARD}|{_NOT_SEEN}|{_FORGOT}"
    rf"|{_NOT_TOLD}|\bno dice|\bme faltan"
    r"|\b(?:did ?n ?t|have ?n ?t) (?:tell|say|give|read|said|told|given)"
    rf"|\bcuales (?:son|eran)|\bwhat (?:are|were)){_OF_IT} {_THE_DATA}\b"
    rf"|\bque {_THE_DATA} (?:son|eran|hay|habia|dice|tiene)\b"
    rf"|{_NOT_SEEN}{_OF_IT} (?:{_A_BOARD}|{_A_QUESTION})\b"
    # «No la veo», «no leo bien», and not «no veo la diferencia».
    r"|\bno (?:l[ao]s? (?:veo|leo)|(?:veo|leo)(?= (?:bien|nada)\b|$))(?: (?:bien|nada))*"
    rf"|{_SAYS}(?: (?:el|la|the))? {_A_BOARD} (?:otra vez|de nuevo|again)\b"
    rf"|{_SAYS} (?:otra vez|de nuevo) (?:el|la) {_A_BOARD}\b"
    rf"|\b{_A_BOARD} (?:no (?:(?:se|me) )?(?:ven?|veo|cargan?|aparecen?|salen?|funciona)"
    r"|(?:esta|se ve) (?:en blanco|vaci[oa]|borros[oa])|se borro)\b"
    rf"|\bno (?:me |nos )?(?:sale|aparece|carga) (?:la|el) {_A_BOARD}\b"
    # The whole question is with its numbers too.
    rf"|(?:{_SAYS}|{_NOT_HEARD}){_OF_IT} (?:{_A_QUESTION} (?:complet|enter)[oa]"
    rf"|(?:toda la|todo el|whole|full) {_A_QUESTION})\b"
)
_ASKS_FOR_THE_QUESTION = re.compile(
    rf"(?:{_SAYS}|{_NOT_HEARD}|{_NOT_TOLD}|{_FORGOT}){_OF_IT} {_A_QUESTION}\b"
    r"(?! (?:anterior|pasada|before)\b)"
    r"|(?:\bno (?:me )?(?:se|acuerdo|recuerdo)(?: de)? )?"
    r"\b(?:cual|como|que|what) (?:es|era|fue|dice|decia|is|was|s) (?:la|el|mi|esa|the)"
    rf" {_A_QUESTION}\b"
    r"|\bque (?:era lo que )?(?:me )?pregunta(?:ste|bas)\b(?! (?:eso|lo|antes|hace))"
)
_ASKS_FOR_IT_AGAIN = re.compile(
    rf"(?<!se )\b{_PRONOUNS}(?:repit(?:[ea]s?|e(?:me|nos)?(?:l[ao])?)|repetir(?:me)?(?:l[ao])?"
    r"|te (?:l[ao]s? )?repito|repeat(?: (?:that|it))?|say (?:that|it) again)\b"
    r"(?! (?:el|los|las|un|una|dos|\d))"
    rf"|{_NOT_HEARD}\b(?<!acuerdo)(?<!recuerdo)"
    r"|\b(?:que|como) (?:me )?(?:dijiste|dices)\b|\bwhat did you say\b"
    r"|\b(?:di(?:me)?lo|lee(?:me)?l[ao]|me l[ao] lees|read it)\b"
    r"|^(?:otra vez|de nuevo|again|once more) (?:por favor|porfa|please)$"
    # «¿Cómo?» alone may be how to do it.
    r"|^(?:(?:perdon|ah|eh|ay|sorry) )*(?:que|mande|what|perdon(?: como)?|pardon|sorry|eh|ah)$"
)
# They do not want it, or complain of it, or ask for more than to hear it.
_NOT_TO_HEAR = re.compile(
    r"\b(?:por que|why|no (?:quiero|quisiera|necesito|hace falta|es necesario)"
    r"|don ?t (?:want|need)|explic\w+|explain)\b"
)
# Beside one of those it is that they did not hear: «no te entendí, ¿me lo repites?».
_NOT_GOT = re.compile(
    r"\bno (?:(?:lo|la|me|se) )*(?:te entiendo|(?:te )?entendi)"
    rf"(?: (?:muy|bien|nada|lo que dijiste|(?:la|el) {_A_QUESTION}))*\b"
)
# «¿Quieres que te repita la pregunta?», and not «¿me la repites?» nor «¿… o seguimos?».
_I_DO_IT = re.compile(r"^(?!.*\b(?:me|o)\b).*\bte\b")


def _bare(text: str) -> str:
    return " ".join(_WORD.findall(plain(text)))


def _told(lines: Iterable[str]) -> set[str]:
    return {_bare(sentence) for line in lines for sentence in SENTENCE.findall(line)}


def without_asking_for_it(said: str, *, asking: bool) -> str:
    """What they ``said``, with no accents or marks, less what asks for the question at hand
    again or says that it did not reach them. ``asking``: it had a question mark."""

    def left(found: re.Match[str]) -> str:
        complains = found["told"] and not (asking or found["that"])
        return found[0] if complains else " ; "

    return _DID_NOT_REACH.sub(" ; ", _ASKS_FOR_IT.sub(left, said))


def what_to_hear(heard: str, line: str = "") -> tuple[Hears, str]:
    """What the student asks to hear again, in words of theirs or with a yes to the tutor's
    ``line`` that offers it, and the rest of what they say."""
    # «No, ¿me la repites?» is no «no me la repitas».
    said = _bare(re.sub(r"^\W*no\s*[,.;]", "", heard.lower()).replace("’", " ").replace("'", " "))
    said = said.replace("una vez mas", "otra vez")
    rest = without_asking_for_it(said, asking="?" in heard)
    hears: Hears = "question" if rest != said else ""
    if _NOT_TO_HEAR.search(said) or _THE_SAME.search(rest):
        return "", said
    forms: tuple[tuple[Hears, re.Pattern[str]], ...] = (
        ("data", _ASKS_FOR_THE_DATA),
        ("question", _ASKS_FOR_THE_QUESTION),
        ("it", _ASKS_FOR_IT_AGAIN),
    )
    for what, form in forms:
        less = form.sub(" ; ", rest)
        if less != rest and (not hears or what == "data"):
            hears = what
        rest = less
    if hears:
        return hears, " ".join(_NOT_GOT.sub(" ; ", rest).split())
    offers = [one for one in SENTENCE.findall(line) if "?" in one][-1:]
    for offer in offers:
        if takes_the_offer(heard, line) or (_I_DO_IT.search(_bare(offer)) and agrees(heard)):
            return what_to_hear(offer)[0], ""
    return "", said


def without_the_request(heard: str) -> str:
    """The turn less each part of it that only asks to hear something again."""
    parts = re.split(r"((?:\s*(?:[;!?¿¡…]|[,.:](?!\d)))+)", heard)
    kept = []
    for text, mark in zip(parts[::2], [*parts[1::2], ""], strict=True):
        hears, rest = what_to_hear(text)
        if not hears or answers.mentions_quantity(rest, "es"):
            kept.append(text + mark)
    return "".join(kept).strip(" ¿¡")


def names_the_question(heard: str) -> bool:
    return re.search(rf"\b{_A_QUESTION}\b", plain(heard)) is not None


def data_of(show: Mapping[str, object] | None) -> str | None:
    """All that the drawing of a question gives, in the order of its chart or its table:
    «perros, 4; gatos, 7». "" for one with no more than words, and None when it has more than
    code can say."""
    if show is None or show.get("kind") in ("exercise", "expression"):
        return ""
    if found := bars.of(show):
        return bars.listed(found)
    cells, headers = show.get("cells"), show.get("headers")
    if show.get("kind") != "table" or "respond" in show or not isinstance(cells, list):
        return None
    rows = [list(map(str, row)) for row in cells if isinstance(row, list)]
    if not all(any(map(str.isalnum, cell)) for row in rows for cell in row):
        # One of them is for the student to find.
        return None
    if isinstance(headers, list):
        rows.insert(0, list(map(str, headers)))
    return "; ".join(map(", ".join, rows))


def asks_to_hear_it(heard: str, line: str = "") -> bool:
    """Whether the student wants to hear the same again, or says yes to the tutor's ``line``
    that offers it: «¿Te lo repito?»."""
    if what_to_hear(heard)[0]:
        return True
    said = plain(heard).replace("’", " ").replace("'", " ")
    if _AGAIN.search(said) is not None and _THE_SAME.search(said) is None:
        return True
    offers = [one for one in SENTENCE.findall(line) if "?" in one][-1:]
    return any(_AGAIN.search(plain(one)) for one in offers) and takes_the_offer(heard, line)


def _gives(sentence: str, language: str) -> bool:
    """Whether it has the numbers of what is asked after it, in digits or in words."""
    return _GIVES.search(_bare(answers.in_digits(sentence, language)[0])) is not None


def without(reply: str, before: Iterable[str], language: str) -> str:
    """The reply without the sentences that one of the texts ``before`` it has word for word,
    but those that ask for something, give the numbers of what is asked after them, or say
    how an answer went."""
    told, sentences = _told(before), SENTENCE.findall(reply)
    last = max((at for at, one in enumerate(sentences) if asks_for_something(one)), default=-1)

    def stays(at: int, sentence: str) -> bool:
        said = _bare(sentence)
        return (
            said not in told
            or len(said.split()) <= FEW_WORDS
            or asks_for_something(sentence)
            or (at < last and _gives(sentence, language))
            or claims.tells(sentence, "", language)
        )

    kept = [sentence for at, sentence in enumerate(sentences) if stays(at, sentence)]
    return reply if len(kept) == len(sentences) else "".join(kept).strip()


def only_repeats(reply: str, before: Iterable[str]) -> bool:
    """Whether all that the reply has is in the texts ``before`` it."""
    told = _told(before)
    return all(_bare(sentence) in told for sentence in SENTENCE.findall(reply))


def is_new(reply: str, before: Iterable[str], language: str) -> bool:
    """Whether the reply takes on who is stuck: it says or asks something that none of the
    texts ``before`` it has, or that they are right. No other «todavía no» does."""
    told = _told(before)
    return any(
        len(_bare(one).split()) > FEW_WORDS
        or asks_for_something(one)
        or claims.takes(one, "", language)
        for one in SENTENCE.findall(reply)
        if _bare(one) not in told
    )
