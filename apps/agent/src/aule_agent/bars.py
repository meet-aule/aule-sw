"""What is said of the bars of a chart, read against the bars.

A bar is named by its label («abril», «el Salón A»), its series («las niñas»),
its colour in a chart of two series («la barra naranja», ``colours``) or several of these;
«la barra» alone may be any. A number is a reading of a bar only when the
sentence joins the two: «la barra naranja llega a 7», «el Salón A con 7
libros», «los 7 del Salón A», "Class A read 7". Everything else is left alone:
a number denied, asked, supposed or told as somebody else's («no llega a 7»,
«¿llega a 7?», «si llegara a 7», «dijiste 7»), one compared or worked with («2
más que», «quita 2», «casi 7»), and one that counts what the chart does not
(«el Salón A tiene 25 alumnos»). So is what each one in a group did, or one of
them («cada niño leyó 2 libros», «un niño leyó 2»): the bar is of them all.

A false alarm costs the student seconds, so a doubt is no reading: a name that
may be several bars is wrong only with a number none of them has, nor all of
them together. What follows the number tells them apart («llega a 7 el lunes»),
and «en total», «juntos» or «del lunes al martes» open it to what some of them
add up to.

What the student reads is held to the bars too (``heard``): the number they
give to a bar they name, or alone when the tutor just asked for one bar's.

The bars are only what is spoken of while nobody goes on from them
(``as_drawn``): «luego donó 2 libros, ¿cuántos conserva?» asks for an amount
that is on no bar. That is not read from a list of what may happen in a story,
which has no end: a question asks for a bar's value only when it says nothing
else, and an amount the bars do not explain leaves them in doubt until a
question names the bar again. A number told as one of the chart's own («el 9 es
del martes») is not left in doubt (``of_the_chart``). When it is plain what sum a
question asks from a bar, code works it out (``asked_computation``).
"""

import re
from collections.abc import Iterator, Mapping, Sequence, Set
from dataclasses import dataclass, field, replace
from fractions import Fraction
from itertools import combinations, dropwhile, pairwise

from . import answers, asking, colours, equal_groups
from .closing import SENTENCE, plain


@dataclass(frozen=True)
class Bar:
    """One bar of the chart up. ``series`` is "" in a chart of one."""

    label: str
    series: str
    value: Fraction
    # As the page draws its series; "" in a chart of one.
    colour: str = ""


@dataclass(frozen=True)
class Reading:
    """A number given to a bar, or to several it may be, and whether it is so."""

    bars: tuple[Bar, ...]
    said: str
    right: bool
    # Whether the number is told as one of those on the chart («el 9 es del
    # martes»): it is of the bars as drawn, whatever was said since of others.
    own: bool = field(default=False, compare=False)


def of(drawn: Mapping[str, object] | None) -> tuple[Bar, ...]:
    """The bars of a chart of bars as it was drawn; none for any other drawing
    nor for bars the student moves, whose values are not these for long."""
    if drawn is None or "respond" in drawn:
        return ()
    if (drawn.get("kind"), drawn.get("chart")) == ("plot", "bar"):
        labels, values = drawn.get("categories"), drawn.get("values")
        if not isinstance(labels, list) or not isinstance(values, list):
            return ()
        rows = [(label, [value]) for label, value in zip(labels, values, strict=False)]
        series, painted = [""], [""]
    elif drawn.get("kind") == "bar_chart" and isinstance(drawn.get("bars"), list):
        named = drawn.get("series")
        series = [str(name) for name in named] if isinstance(named, list) else [""]
        painted = list(colours.of_series(drawn)) if isinstance(named, list) else [""]
        rows = [
            (bar.get("label"), bar.get("values") if named else [bar.get("value")])
            for bar in drawn["bars"]  # type: ignore[attr-defined]
            if isinstance(bar, Mapping)
        ]
    else:
        return ()
    found = []
    for label, values in rows:
        if not isinstance(values, list) or len(values) != len(series):
            return ()
        for name, value, colour in zip(series, values, painted, strict=True):
            if isinstance(value, bool) or not isinstance(value, int | float):
                return ()
            found.append(Bar(str(label or ""), name, Fraction(repr(value)), colour))
    return tuple(found)


def told(bars: tuple[Bar, ...]) -> str:
    """The bars with their values, for the model: "Abril: Niñas (orange) 12,
    Niños (blue) 9", or "Lun 2, Mar 3" in a chart of one series."""
    if not all(bar.series for bar in bars):
        return ", ".join(f"{bar.label} {_written(bar.value)}" for bar in bars)
    rows: dict[str, list[Bar]] = {}
    for bar in bars:
        rows.setdefault(bar.label, []).append(bar)
    return "; ".join(
        f"{label}: "
        + ", ".join(f"{bar.series} ({bar.colour}) {_written(bar.value)}" for bar in row)
        for label, row in rows.items()
    )


def listed(bars: tuple[Bar, ...]) -> str:
    """What a chart gives, for the student to hear: «perros, 4; gatos, 7». Every bar in its
    order, so that none stands out, and with two groups both after the name they share."""
    rows: dict[str, list[str]] = {}
    for bar in bars:
        rows.setdefault(bar.label, []).append(f"{bar.series} {_written(bar.value)}".strip())
    return "; ".join(", ".join((label, *values)) for label, values in rows.items())


def _written(value: Fraction) -> str:
    return str(value.numerator) if value.denominator == 1 else str(float(value))


# --- the words -----------------------------------------------------------------


def _set(words: str) -> frozenset[str]:
    return frozenset(words.split())


_TOKEN = re.compile(r"\d+(?:[.,]\d+)*|[^\W\d_]+(?:['’][^\W\d_]+)*|[^\w\s]")
_BAR = _set("barra barras columna columnas bar bars column columns")
_LETTER_AFTER = _BAR | _set(
    "el la del al the salon seccion aula grupo equipo clase class group team section room"
)
_NO_NAME = _set("si no yes otro otra otros otras other others todos todas all total mas menos")
_CALENDAR = _set(
    "enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre "
    "diciembre january february march april may june july august september october november "
    "december lunes martes miercoles jueves viernes sabado domingo monday tuesday wednesday "
    "thursday friday saturday sunday lun mar mie jue vie sab dom mon tue wed thu fri sat sun"
)
# Between two names of one bar («la barra naranja del Salón A»), and of two.
_OF = _set("de del la el las los en of for in the color colour s")
_AND = _set("y e and o or , &")
_ON = _OF | _set("on at during durante")
_WHICH_IS = _set(", que es that which is")
# Between a name and its number: these as many times as they come, and one verb
# of what the chart counts («leyó», "sold", or one of its title's own words).
_HEIGHT = _set(
    "llega llegan llego llegaron alcanza alcanzan alcanzo mide miden midio reaches reach reached "
    "measures measure measured goes go went comes come came gets get"
)
# «Termina en 4», of a bar; asked, «¿con cuántas termina?» may be of a story.
_ENDS = _set("termina terminan acaba acaban ends end")
_SMALL = (
    _HEIGHT
    | _ENDS
    | _set(
        "a al hasta el en de to at up the : = ( → con with que that which se solo solamente only "
        "just tambien also ya one numero number vale valen marca marcan muestra muestran tiene "
        "tienen tuvo tuvieron hay es son fue fueron esta estan shows show has have had is are was"
    )
)
# Between a bar's number and the next one: «4 el lunes y 6 el martes».
_THEN = _AND | _SMALL | _set("juntos juntas together")
_COUNTS = _set(
    "lee leen leyo leyeron read reads vende venden vendio vendieron sold sells sell voto votaron "
    "votan voted vote eligio eligieron eligen chose choose chosen prefieren prefirieron prefer "
    "junto juntaron recogio recogieron recolecto recolectaron collected collect gathered anoto "
    "anotaron metio metieron marco marcaron scored score planto plantaron planted saco sacaron "
    "obtuvo obtuvieron consiguio consiguieron logro lograron hizo hicieron made comio comieron ate "
    "conto contaron counted picked got representa representan represents stands"
)
# After a number that is no reading: compared, worked with, or a count of the
# drawing's own parts.
# One of a group, or some: «un niño», «algunas niñas», «uno de los niños».
_SOME_OF = _set(
    "un una uno otro otra algun alguno alguna algunos algunas varios varias muchos muchas pocos "
    "pocas mitad mayoria a an one another some several many few half most"
)
_PEOPLE = _set(
    "nino nina chico chica alumno alumna estudiante hermano hermana hombre mujer boy girl student "
    "kid child man woman"
)
_FOR_EACH = _set("cada each every apiece promedio average")
# Another group than the one named, or both; and one that is only compared with.
_ANOTHER = re.compile(r"\b(?:otr[oa]s?|others?|ambos|ambas|both|rival|(?:los|las|the) 2)\b")
_AGAINST = _set("que than contra versus vs against frente")
# «Se comieron 3 uvas» tells a story, and of fewer than the chart counts.
_EATS = _set("comio comieron ate")
_SIGNS_AFTER = _set(
    "mas menos more less fewer veces times por entre between o or a to + - − – × x * / ÷ % °"
)
_NOT_THAT = _SIGNS_AFTER | _set(
    "barra barras columna columnas color colores grupo grupos serie series bar bars column "
    "columns colors colours group groups letra letras letters cuadrito cuadritos cuadros "
    "cuadrados squares raya rayas rayitas linea lineas line lines marca marcas mark marks saltos "
    "jumps espacios spaces parte partes parts pasos steps mes meses months dias days salones "
    "classes anos years minutos minutes horas hours mil thousand million millones"
)
# In the words after it, that it is what one has over another («3 libros más»).
_OVER = _set("mas menos more less fewer extra ventaja diferencia ahead behind")
# After one that is, when they count nothing.
_GOES_ON = _set(
    "y e en el durante de del pero porque asi entonces como que cuando mientras para con and in "
    "of but so then because while when for with on at that which aqui alli here there exactamente "
    "exactly justo tambien too also ya si no segun verdad right ok esta es is libre"
)
# A chart of what each one likes best counts these, and its title does not say so.
_VOTES = _set("voto votos vote votes")
_BEFORE_A_COUNT = _set(
    "pregunta paso ejercicio parte grado problema pagina question step exercise part grade problem "
    "page cada each every casi almost nearly about around unos unas mas menos than + - − – × x * / "
    "÷ = entre between"
)
_EQUALS = _set("son es is are = da")
_SIGNS = _set("mas menos plus minus and por times + - − – × x * ÷ /")
_JOINS = _set("de del en para of in for from")
# «El 9 es del martes», «las 9 páginas son del martes», «son 9 el martes».
_GOES_WITH = _set("corresponde pertenece va belongs goes corresponden pertenecen van belong go")
_IS_OF = _set("es era fue esta corresponde pertenece va is was belongs goes")
_ARE_OF = _set("son eran fueron estan corresponden pertenecen van are were belong go")
_ONLY = _set("solo solamente only just")
_THERE_ARE = _set("son eran fueron hay hubo habia are were")
_THE_NUMBER = _set("el los las the ese esos esas este estos estas that those this these")
_OPENS_IT = _set("no si y que and")
_THIS_NUMBER = _set("el the ese este that this")
_NOW = _set("ahora ya now")
_TOGETHER = re.compile(
    r"\b(?:total|junt(?:[oa]s|amos|ar|ando)|sum(?:an?|as|ar|amos|ando)|diferencia|ambos|ambas|together|altogether|sum"
    r"|difference|both|in all|primer[oa]s|ultim[oa]s|(?:first|last) \d+"
    r"|\d+ (?:dias|days|semanas|weeks|meses|months|anos|years))\b"
)
# From one label to another, or up to one: «del lunes al martes».
_TO = _set("a al hasta to through thru until till")
_UP_TO = _set("hasta through thru until till")
_WHY = _set("porque asi entonces que because so that then")
_COMES_TO = _set("entonces sea so")

# A yes, which goes on from what was just read.
_YES = _set("si exacto exactamente correcto claro bien perfecto yes right correct exactly")
# A bar's value asked for, and what asks for something else.
_ASKS_FOR_IT = re.compile(
    r"\b(?:cuant[oa]s?|que (?:numero|valor|altura|dice|marca)|hasta que|(?:hasta|a) donde|cual es"
    r"|how (?:many|much|high|tall|far)|(?:what|which) (?:number|value|height)|what does|where does"
    r"|what is)\b"
)
# Who counted, in a chart of what each one chose: «¿cuántos niños eligieron pera?».
_CHOSE = re.compile(
    r"\b(?:vot\w+|elig\w+|prefi\w+|gusta\w*|escog\w+|chose|choose|picked|pick|prefer\w*|likes?)\b"
)
# What a question that is told no «¿» begins with, after its comma.
_ASKS_WHAT = _set(
    "how what which where who cuanto cuanta cuantos cuantas cuánto cuánta cuántos cuántas"
)
_NOT_ITS_OWN = _OVER | _set(
    "falta faltan sobra sobran doble mitad triple veces times half double twice cada each every "
    "entre between"
)
# What a student says around a number they read.
_SAYS_NOTHING = (
    _SMALL
    | _YES
    | _VOTES
    | _COUNTS
    | _set(
        ". , ! ¡ … - y and la las los del creo yo digo pienso me parece veo leo eh este mm mmm um "
        "uh pues ahi aqui dice i think see it its there maybe seria"
    )
)

# --- how it is said --------------------------------------------------------------

_BREAKS = _set(". ; : ! ¡ ? ¿ … , pero but aunque although sino")
_DENIED = re.compile(r"\b(?:no|ni|nunca|tampoco|sin|not|never|nor|without|cannot)\b|n['’]t\b")
# What the student said, thinks or wrote; not «como dijiste», which takes it.
_TAKEN = re.compile(
    r"\bcomo (?:bien |ya )?(?:dijiste|dices|leiste|viste|contaste)\b"
    r"|\b(?:as|like) you (?:said|say|read|saw|counted)\b"
    r"|\b(?:leiste|viste|dijiste|contaste|respondiste) (?:muy )?bien\b"
)
_REPORTED = re.compile(
    r"\b(?:dijiste|dijo|dices|leiste|lees|crees|creiste|piensas|pensaste|escribiste|pusiste"
    r"|respondiste|contestaste|contaste|marcaste|sacaste|viste(?! que)|confund\w*|parece"
    r"|tu (?:respuesta|lectura|numero|\d+)|para ti"
    r"|you (?:just )?(?:said|say|read|think|thought|wrote|put|answered|counted|saw|got|told"
    r"|marked)|your (?:answer|reading|number|\d+)|did you|mistake|looks like|seems"
    r"|escuch\w*|oigo|oi|hear|heard)\b"
)
_SUPPOSED = re.compile(
    r"\b(?:imagin\w*|supon\w*|digamos|pongamos|finge|suppos\w*|pretend|let['’]?s say|what if"
    r"|y si|que pasa si|would|could|might|were"
    r"|(?:fuer|hubier|tuvier|llegar|midier|leyer|valier|subier|marcar)an?"
    r"|(?:fues|tuvies|llegas|hubies)en?|(?:llegue|tenga|mida|sea|suba)n?"
    r"|(?:ser|tendr|llegar|medir|leer|habr|valdr|subir|podr|deber)ian?)\b"
)
# Work on the drawing, and with a number of it («quita 2 del Salón A»).
_DRAWS = re.compile(
    r"\b(?:dibuj\w*|pint\w*|mueve\w*|arrastra\w*|estira\w*|completa\w*|haz|draw\w*|drag\w*"
    r"|move\w*|make|colou?r (?:in|the))\b"
)
_WORKS = re.compile(
    r"\b(?:sum\w*|rest\w*|quit\w*|agreg\w*|anad\w*|pon\w*|sub[ei]\w*|baj\w*|cuent\w*|falt\w*"
    r"|sobr\w*|multiplic\w*|divid\w*|add\w*|subtract\w*|take\w*|remov\w*|plus|minus|missing"
    r"|need\w*|count\w*|start\w*|empie\w*|cada|each|every)\b"
)
_CONDITION = _set("si if whether")
_OPENS_ONE = _set("¿ , : entonces ahora pues bueno so then now")
_WAS = _set("reached went was were had measured")
_ASKS = _set(
    "do does did is are was were can could what which who where when why how sure will would "
    "should have has"
)
# «¿Ves que la barra naranja llega a 7?» takes it for so.
_SHOWN_SO = re.compile(
    r"^(?:ya |entonces |y )*(?:ves|notas|viste|te fijas) (?:que|como)\b"
    r"|^(?:so |and )?(?:(?:do|can) you )?(?:see|notice)(?: that| how)\b"
)
# What is supposed, or told anew, and gone on from. Read with its accents: «sí,
# leyó 3 más» supposes nothing, and neither does «dime si leyó más».
_SUPPOSES = re.compile(
    r"\b(?:imag[ií]n\w*|sup[oó]n\w*|supuesto|digamos|pongamos|finge|suppos\w*|pretend"
    r"|let['’]?s say|what if|y si|qu[eé] pasa(?:r[ií]a)? si"
    r"|(?:si|if) (?=\w)[^.?!]*\b(?:\d+|un|una|one) (?:\w+ )?(?:m[aá]s|menos|more|less|fewer|extra)"
    r"|(?:otr[oa]|nuev[oa]|another|a new) (?:ejemplo|problema|gr[aá]fic[oa]|caso|example"
    r"|problem|chart|graph|case))\b"
)
# Other bars than those up, whoever says it: «y si divido entre 3» is not of them.
_ANOTHER_ONE = re.compile(
    r"\b(?:imag[ií]n\w*|sup[oó]n\w*|digamos que|pongamos que|finge|suppos\w*|pretend|let['’]?s say"
    r"|(?:inter)?c[aá]mbi\w*|swap\w*|switch\w*"
    r"|(?:otr[oa]|nuev[oa]|another|a new) (?:ejemplo|problema|gr[aá]fic[oa]|example|problem|chart"
    r"|graph))\b",
    re.IGNORECASE,
)
# What stands before «llega a 7» when no bar is named: «sí, y llega a 7».
_AGREES = _YES | _set(
    "muy eso es asi y entonces esa ese esta este ella good great so and then it that this one"
)


@dataclass(frozen=True)
class _Name:
    """Where a sentence names bars, and which they may be."""

    start: int
    end: int
    bars: frozenset[int]
    # Of the chart's drawing («barra», a colour) and not only of what it counts.
    drawn: bool
    kinds: frozenset[str]
    calendar: bool


class _Chart:
    """The names of a chart's bars, to find them in a sentence."""

    def __init__(self, bars: tuple[Bar, ...], title: str, language: str) -> None:
        self.bars, self.language = bars, language
        self.order = list(dict.fromkeys(bar.label for bar in bars))
        self.names: dict[tuple[str, ...], tuple[str, frozenset[int]]] = {}
        labels = {bar.label for bar in bars}
        series = list(dict.fromkeys(bar.series for bar in bars if bar.series))
        texts = [*labels, *series]
        # Bars named by a number («0, 1 y 2 hermanos») are not told from values,
        # and a sentence is cut at the point of «4.º grado».
        self.readable = bool(bars) and all(
            re.search(r"[^\W\d_]", text)
            and not re.search(r"\d(?:[.º°ª]|[^\W\d_])", text)
            and answers.in_digits(text, language)[0] == text
            for text in texts
        )
        self.title = {_one(word) for word in _words(title)}
        for kind, names in (("label", labels), ("series", series)):
            split = {name: tuple(_words(name)) for name in names}
            for name, words in split.items():
                of_it = frozenset(at for at, bar in enumerate(bars) if getattr(bar, kind) == name)
                shared = {word for other in split.values() if other != words for word in other}
                own = [word for word in words if word not in shared]
                self.names[words] = kind, of_it
                # «El B» for «Salón B», «Ana» for «Libros de Ana».
                if len(words) > 1 and len(own) == 1 and own[0] not in self.title:
                    self.names[(own[0],)] = kind, of_it
        # «Lun» is said «el lunes».
        for (word, *rest), of_it in list(self.names.items()):
            if not rest and len(word) == 3 and word in _CALENDAR:
                for day in _CALENDAR:
                    if day.startswith(word):
                        self.names.setdefault((day,), of_it)
        # The «Equipo Rojo» is «la roja» too, unless another has the colour.
        said = {text: colours.named(text) for text in (*texts, title)}
        for kind, names in (("label", labels), ("series", series)):
            for name in names:
                for colour in said[name]:
                    if any(colour in others for text, others in said.items() if text != name):
                        continue
                    of_it = frozenset(
                        at for at, bar in enumerate(bars) if getattr(bar, kind) == name
                    )
                    for word in colours.WORDS[colour]:
                        self.names.setdefault((word,), (kind, of_it))
        for name in [name for name in self.names if len(name) == 1 and name[0] in _NO_NAME]:
            del self.names[name]
        # Each name by its words without their plural, the first one of two alike.
        self.known: dict[tuple[str, ...], tuple[str, ...]] = {}
        for name in self.names:
            self.known.setdefault(tuple(map(_one, name)), name)
        self.longest = max(map(len, self.names), default=0)
        taken = {word for text in (*texts, title) for word in _words(text)}
        self.colours = {
            word: frozenset(at for at, bar in enumerate(bars) if bar.colour == colour)
            for colour in dict.fromkeys(bar.colour for bar in bars if bar.colour)
            if taken.isdisjoint(colours.WORDS[colour])
            for word in colours.WORDS[colour]
        }

    def find(self, words: list[str], written: list[str]) -> list[_Name]:
        """The names in a sentence, those of one bar joined in one."""
        found: list[_Name] = []
        at = 0
        while at < len(words):
            one = self.one_at(words, written, at)
            if one is None:
                at += 1
                continue
            at = one.end
            if found:
                last, between = found[-1], words[found[-1].end : one.start]
                joined = set(between) - _OF
                both = last.bars & one.bars
                # «En abril, la naranja» is one bar; «abril y mayo» are two.
                same = bool(both) and joined <= {","} and last.kinds.isdisjoint(one.kinds)
                # «La barra naranja, que es la del Salón A».
                same = same or (bool(both) and last.bars == one.bars and joined <= _WHICH_IS)
                # «Juntó 9 el martes y el Equipo Luna juntó 5»: a day and a group are no list.
                alike = not last.kinds or not one.kinds or (joined and last.kinds & one.kinds)
                if same or (joined <= _AND and alike):
                    found[-1] = _Name(
                        last.start,
                        one.end,
                        both if same or not joined else last.bars | one.bars,
                        last.drawn or one.drawn,
                        last.kinds | one.kinds,
                        one.calendar,
                    )
                    continue
            found.append(one)
        # «Abril: niñas 12, niños 9»: all of April, up to another label.
        under: frozenset[int] | None = None
        for n, one in enumerate(found):
            if "label" in one.kinds:
                under = one.bars if words[one.end : one.end + 1] == [":"] else None
            elif under and one.kinds and under & one.bars:
                found[n] = replace(one, bars=under & one.bars)
        return found

    def one_at(self, words: list[str], written: list[str], at: int) -> _Name | None:
        word = words[at]
        for length in range(self.longest, 0, -1):
            name = tuple(_one(each) for each in words[at : at + length])
            known = self.known.get(name)
            if known is None or len(name) < length:
                continue
            before = words[at - 1] if at else ""
            if length == 1 and len(word) < 3 and word.isdigit():
                # «La 2» is «Página 2», and a number is never «la»: but «a la 1».
                if before != "la" or words[max(0, at - 2) : at - 1] == ["a"]:
                    continue
            elif length == 1 and len(word) < 3:
                if not written[at][0].isupper() or before not in _LETTER_AFTER:
                    continue
            # "You may have read 7" is not of May.
            if name[0] in ("may", "march") and not written[at][0].isupper():
                continue
            kind, bars = self.names[known]
            calendar = _CALENDAR.issuperset(known)
            return _Name(at, at + length, bars, False, frozenset({kind}), calendar)
        if word in self.colours:
            return _Name(at, at + 1, self.colours[word], True, frozenset({"series"}), False)
        if word in _BAR:
            return _Name(at, at + 1, frozenset(range(len(self.bars))), True, frozenset(), False)
        return None


def _words(text: str) -> list[str]:
    """The words, numbers and marks of a text, without accents nor a final 's."""
    return [re.sub(r"['’]s$", "", plain(word)) for word in _TOKEN.findall(text)]


def _one(word: str) -> str:
    """The word without its plural: «niñas» is «niña», and never «niños»."""
    return word.removesuffix("s") if len(word) > 3 else word


def supposes(before: str, language: str | None) -> bool:
    """Whether what was said before leaves the bars for others it imagines:
    «imagina que el Salón A lee 3 más», "here is another example"."""
    return _SUPPOSES.search(answers.in_digits(before, language or "es")[0].lower()) is not None


def _chart_of(drawn: Mapping[str, object] | None, language: str | None) -> _Chart | None:
    """The chart up, when it has bars and their names can be read."""
    bars = of(drawn)
    if not bars or drawn is None:
        return None
    chart = _Chart(bars, str(drawn.get("title") or ""), language or "es")
    return chart if chart.readable else None


@dataclass(frozen=True)
class _Just:
    """The bars the tutor's question right before was of, its words, and the
    difference it asked for, if it was one."""

    bars: tuple[Bar, ...] = ()
    asked: str = ""
    apart: "Sought | None" = None


_NOTHING = _Just()


def as_drawn(
    said: Sequence[tuple[bool, str]],
    drawn: Mapping[str, object] | None,
    language: str | None,
    *,
    of_one: bool = True,
) -> bool:
    """Whether what is spoken of is still the bars of the chart up. ``said``
    is what was said since it was drawn, in order: whether the student said
    it, and the words. With ``of_one`` false, a question may ask for more than
    one bar's value: their total.

    It is not after an amount the bars do not explain («le quitaron 2»), nor
    after a question that asks for something else than a bar's value («¿cuántos
    conserva?»). The next question that names the bar as drawn («¿cuánto mide
    la barra azul?») goes back to them. A doubt is a no: a misreading left to
    the model costs less than a right answer called wrong."""
    chart = _chart_of(drawn, language)
    if chart is None:
        return True
    still, asks_it, _ = _followed(chart, said, language)
    return still and (asks_it or not of_one)


def _followed(
    chart: _Chart, said: Sequence[tuple[bool, str]], language: str | None
) -> tuple[bool, bool, _Just]:
    """Whether the bars are still those drawn after all that was ``said``, whether
    the last question asks for what they show, and what that one was of."""
    lines: list[tuple[bool, str]] = []
    for theirs, words in said:
        if lines and lines[-1][0] == theirs:
            lines[-1] = theirs, f"{lines[-1][1]} {words}"
        else:
            lines.append((theirs, words))
    still, asks_it, before, just = True, True, "", _NOTHING
    for theirs, words in lines:
        plainly, names_it = (None, False) if theirs else _asks_plainly(chart, words)
        if supposes(words, language) or (not theirs and _goes_on(chart, words, just=just)):
            still = False
        elif plainly and names_it:
            still = True
        if plainly is not None:
            asks_it = plainly
        if not theirs:
            asked, _ = _asked_for(chart, words, before)
            of_them = _sought(chart, words)
            if of_them is not None and of_them.compares:
                # «¿Por cuánto ganó el Equipo Sol el martes?» names one bar alone.
                just = _Just(of_them.bars, words, of_them)
            elif len(asked) == 1:
                just = _Just((chart.bars[min(asked)],), words)
            else:
                just = _Just(of_them.bars if of_them else (), words)
            before = words
    return still, asks_it, just


def of_the_chart(
    one: Reading,
    said: Sequence[tuple[bool, str]],
    drawn: Mapping[str, object] | None,
    language: str | None,
) -> bool:
    """Whether a number told as one of the chart's own (``Reading.own``) is of
    its bars as drawn though the talk may have left them (``as_drawn``): nothing
    ``said`` since imagines other bars, nor tells of that one an amount the bars
    do not explain («el martes leyó 2 más», or another problem of the same
    days). The next question that names a bar as drawn starts anew."""
    chart = _chart_of(drawn, language)
    if chart is None or not one.own:
        return False
    other = False
    for theirs, words in said:
        if not theirs and _asks_plainly(chart, words) == (True, True):
            other = supposes(words, language)
        elif _ANOTHER_ONE.search(words) or (not theirs and supposes(words, language)):
            other = True
        else:
            other = other or any(
                not _bars_named(chart, piece).isdisjoint(one.bars)
                and _goes_on(chart, piece, _own_numbers(chart, piece))
                for piece in _pieces(words)
            )
    return not other


def _bars_named(chart: _Chart, text: str) -> set[Bar]:
    written = _TOKEN.findall(answers.in_digits(text, chart.language)[0])
    names = chart.find(_words(" ".join(written)), written)
    return {chart.bars[at] for name in names for at in name.bars}


def _own_numbers(chart: _Chart, text: str) -> set[str]:
    """The numbers a text tells as the chart's own, right or misread."""
    written = _TOKEN.findall(answers.in_digits(text, chart.language)[0])
    return {one.said for one in _read(chart, written) if one.own}


def goes_on(told: str, drawn: Mapping[str, object] | None, language: str | None) -> bool:
    """Whether the tutor's own words, up to a number they give to a bar, make
    of the bars something else: «le regalan 2, así que ahora tiene 6»."""
    given = {reading.said for reading in readings(told, drawn, language)}
    chart = _chart_of(drawn, language)
    return chart is not None and _goes_on(chart, told, given)


# ``told`` is what was said right before the sentence, which may name the group
# it goes on with: «Mira el Equipo Sol. El lunes juntó 9».
def readings(
    sentence: str, drawn: Mapping[str, object] | None, language: str | None, *, told: str = ""
) -> list[Reading]:
    """The numbers a sentence gives to bars of the chart up."""
    chart = _chart_of(drawn, language)
    return [] if chart is None else _readings(chart, sentence, told)


def _readings(chart: _Chart, sentence: str, told: str = "") -> list[Reading]:
    written = _TOKEN.findall(answers.in_digits(sentence, chart.language)[0])
    return list(_read(chart, written, _group_of(chart, SENTENCE.findall(told)[-1:])))


def heard(
    words: str,
    asked: str,
    drawn: Mapping[str, object] | None,
    language: str | None,
    *,
    earlier: str = "",
    said: Sequence[tuple[bool, str]] | None = None,
    that: Bar | None = None,
) -> list[Reading]:
    """The numbers the student's ``words`` give to bars of the chart up, each
    right or wrong: to a bar they name, or alone («siete», «son 7 libros») to
    the one whose value the tutor just ``asked`` for. ``earlier`` is what the
    tutor said before that, which «¿y la azul?» goes on from, and ``said`` all
    that was said since the chart was drawn (``as_drawn``). A number that may
    be of several bars is only told when it is of none. Asked for a bar, their
    answer is read however they say it (``_answers``). ``that`` is the one the
    tutor asks for again (``asks_again``), as «esa barra». A bar told whole, by
    its day and its group, is read after any question about it (``_may_tell_it``);
    the group may be the one the tutor just named (``_spoken_of``)."""
    chart = _chart_of(drawn, language)
    if chart is None:
        return []
    over = said if said is not None else ((False, earlier), (True, ""), (False, asked))
    over = (*over, (True, words))
    still = as_drawn(over, drawn, language) and not supposes(f"{asked} {words}", language)
    bars = chart.bars
    of_it, noun = _asked_for(chart, asked, earlier)
    objection, words = words, _after_a_no(words)
    # «¿La naranja llega a 7?» is their reading too.
    written = _TOKEN.findall(answers.in_digits(re.sub("[¿?]", " ", words), chart.language)[0])
    marks = _words(" ".join(written))
    names = chart.find(marks, written)
    inside = {at for name in names for at in range(name.start, name.end)}
    numbers = [at for at, word in enumerate(marks) if word[0].isdigit() and at not in inside]
    if not numbers and words != objection:
        return _of_another(chart, asked, marks, names) if still else []
    # Whether they may only have said which bar it is, or how they know.
    whole = (
        not still
        and as_drawn(over, drawn, language, of_one=False)
        and not supposes(f"{asked} {words}", language)
        and _may_tell_it(chart, asked)
    )
    theirs = any("series" in name.kinds for name in names) or _ANOTHER.search(" ".join(marks))
    group = frozenset() if theirs or len(of_it) == 1 else _spoken_of(chart, asked)
    up = as_drawn(over[:-1], drawn, language) and not supposes(asked, language)
    if that in bars:
        of_it = frozenset({bars.index(that)})
        denied = _NOT_THAT_HIGH.findall(answers.in_digits(asked, chart.language)[0])
        up = _asks_plainly(chart, asked)[0] is True and not _goes_on(chart, asked, set(denied))
    # Each sentence by itself: what they misread is not lost in the sums, the
    # divisor or the count that come after it.
    told, before = [], group
    for sentence in _SAID.split(re.sub("[¿?]", " ", words)):
        told += _read(chart, _TOKEN.findall(answers.in_digits(sentence, chart.language)[0]), before)
        before = group or _group_of(chart, [sentence])
    read = [
        (one.bars, one.said)
        for one in told
        if still or (whole and len(one.bars) == 1) or of_the_chart(one, over, drawn, language)
    ]
    answer: list[tuple[frozenset[int], str]] = []
    both = any(name.kinds == {"label", "series"} for name in names)
    if (len(of_it) != 1 or whole) and (
        both or ((of_it or group or whole) and any(name.kinds for name in names))
    ):
        # «Cuatro, el jueves», of the group asked about, or with its group. A number
        # alone is of any bar, and one more that is of none leaves a doubt.
        about_it = (of_it & group or group) or of_it or frozenset(range(len(bars)))
        told_so = _answers(chart, words, about_it, noun)
        every = len(told_so) == len(numbers) and all(len(about) == 1 for about, _ in told_so)
        if (still or whole) and every:
            answer, of_it = told_so, about_it
    if not answer and up and of_it:
        answer = _answers(chart, words, of_it, noun)
    elif not answer and still and len(numbers) == 1:
        # Nothing was asked: the number and nothing else but the name of a bar.
        rest = {word for at, word in enumerate(marks) if at not in inside and at != numbers[0]}
        if all(_says_nothing(chart, word, noun) for word in rest):
            answer = _answers(chart, words, of_it, noun)
    if len(answer) > len(read):
        given = answer
    else:
        named = [(frozenset(bars.index(bar) for bar in whose), number) for whose, number in read]
        given = [(about & of_it or about, number) for about, number in named]
        if [number for _, number in answer] == [number for _, number in given]:
            pairs = zip(given, answer, strict=True)
            given = [(about & mine or about, number) for (about, number), (mine, _) in pairs]
    found = []
    for about, number in given:
        so = _so(chart, about, number, together=False)
        # Of several bars, or of what they add up to: not told apart. And none
        # left («los donó todos») is told by no number.
        if (len(about) == 1 or not so) and (so or number != "0"):
            found.append(Reading(tuple(bars[at] for at in sorted(about)), number, so))
    # With a number nothing is known of, the turn is not told to be right; but
    # the one asked for again is, whatever else they say.
    every = len(found) == len(numbers) or (that is not None and given is answer)
    return list(dict.fromkeys(one for one in found if every or not one.right))


# What asks for another amount than a bar's own, though it speaks of the bar.
_ANOTHER_AMOUNT = re.compile(
    r"\b(?:doble|triple|mitad|falta\w*|sobra\w*|queda\w*|conserva\w*|guarda\w*|necesita\w*"
    r"|diferencia|(?:cuant[oa]s?|how (?:many|much)) (?:\w+ )?(?:mas|menos|more|less|fewer)"
    r"|twice|double|half|times|left|remain\w*|keep\w*|need\w*)\b"
)
_HOW_MANY = re.compile(r"\b(?:cuant[oa]s?|how (?:many|much))\b")
_WHICH_ONE = re.compile(r"\b(?:cual(?:es)?|which)\b|\b(?:que|what) (?:otr[oa] |other )?(\w+)")
_ONE_OF_THEM = _BAR | _set("dia mes day month")


def _may_tell_it(chart: _Chart, asked: str) -> bool:
    """Whether a student may answer the tutor's last question by reading a bar,
    though it asks for more than its value (``_asks_plainly``): it speaks of the
    bar as drawn or asks which one it is («¿qué día es esa barra y cuánto
    marca?»), or asks how many of nothing («¿cómo lo sabes?»). Not when it asks
    for another amount, or how many with a word that may be one («¿cuántas
    conserva?»)."""
    last = " ".join(_words(" ".join(_last_asked(asked)[1:])))
    if _ANOTHER_AMOUNT.search(last) or _TOGETHER.search(last):
        return False
    kinds = _ONE_OF_THEM.union(*(name for name in chart.names if len(name) > 1))
    return (
        _HOW_MANY.search(last) is None
        or any(not one[1] or one[1] in kinds for one in _WHICH_ONE.finditer(last))
        or _asks_plainly(chart, asked)[1]
    )


def _last_asked(asked: str) -> tuple[str, str]:
    """The sentence before the tutor's last question, and that question."""
    sentences = ["", *SENTENCE.findall(asked)]
    last = next((n for n in range(len(sentences) - 1, 0, -1) if asking.asks(sentences[n])), 0)
    return (sentences[last - 1], sentences[last]) if last else ("", "")


def _spoken_of(chart: _Chart, asked: str) -> frozenset[int]:
    """The bars of the only group that the tutor's last question names or, when it asks
    of «esa barra» with no name, the sentence before it: «Lee la barra naranja del Grupo
    Sol. ¿Qué número ves al final de esa barra?»."""
    before, last = _last_asked(asked)
    if _names_one(chart, last):
        return _group_of(chart, [last])
    return _group_of(chart, [before] if _THIS_ONE.search(plain(last)) else [])


def _names_one(chart: _Chart, text: str) -> bool:
    """Whether a text names a bar by what it is of, or the other group."""
    written = _TOKEN.findall(answers.in_digits(text, chart.language)[0])
    words = _words(" ".join(written))
    return _ANOTHER.search(" ".join(words)) is not None or any(
        name.kinds for name in chart.find(words, written)
    )


_THIS_ONE = re.compile(
    r"\b(?:es[ae]|est[ae]|that|this) (?:misma |same )?(?:barra|columna|bar|column)\b"
)
# «Esa barra», of which the tutor asks with no name.
_THAT_BAR = re.compile(
    r"\b(?:es[ae]|est[ae]|la|el|that|this|the) (?:misma |same )?(?:barra|columna|bar|column)\b"
)


# «Esa barra no llega a 9», of the number they misread: no amount of a story.
_NOT_THAT_HIGH = re.compile(
    r"\b(?:no (?:es|son|llega|mide|alcanza|tiene|marca)|(?:is|does|do|has)(?: not|n['’]t)(?: reach"
    r"| have| go)?)(?: (?:a|al|el|hasta|las|los|to|the|up))* (\d+)\b",
    re.IGNORECASE,
)


def asks_again(
    asked: str, that: Sequence[Bar], drawn: Mapping[str, object] | None, language: str | None
) -> Bar | None:
    """The bar of ``that``, those they misread the turn before, when it is the
    only one and the tutor's last question asks what it reaches: by its name, or
    as «esa barra» with no name at all. None for any other question."""
    chart = _chart_of(drawn, language)
    if chart is None or len(set(that)) != 1 or that[0] not in chart.bars:
        return None
    if supposes(asked, language):
        return None
    at = chart.bars.index(that[0])
    return that[0] if _asked_for(chart, asked, that=frozenset({at}))[0] == {at} else None


def asks_for(
    asked: str,
    read: Sequence[Reading],
    drawn: Mapping[str, object] | None,
    language: str | None,
    *,
    earlier: str = "",
) -> bool:
    """Whether the numbers ``read`` are those that the tutor's last question
    asked for, and of no other bar."""
    chart = _chart_of(drawn, language)
    if chart is None or not read:
        return False
    of_it = {chart.bars[at] for at in _asked_for(chart, asked, earlier)[0]}
    return all(of_it.issuperset(one.bars) for one in read)


# What parts the number they answer with from what they say after it, with its
# marks or as it may be heard, with none: «7 oye y los caracoles duermen».
_WHAT_FOLLOWS = re.compile(
    r"((?:[;:!?¿¡…]|[.,](?!\d))+|\s(?=(?:oye|mira|profe\w*|aule|teacher|miss|hey|pero|porque|entonces"
    r"|but|because|so|(?:what|how) about|(?:y|e|and)(?!\s+\d))\b))",
    re.IGNORECASE,
)
_AROUND = _set(
    "pero but ah aah ay oh uy eh ehh mmmm hm hmm hmmm bueno ok okay ya te dije es que entonces "
    "sigue siendo "
    "todavia barra bar columna column esa ese eso esta that this one oye mira aule profe verdad "
    "profesor profesora teacher miss hey well so on still again said says it's that's lol xd"
)
_AGAIN = re.compile(r"\b(?:otra vez|de nuevo)\b", re.IGNORECASE)
_IS_IT_NOT = re.compile(r"\bno\s*$", re.IGNORECASE)
_LAUGHS = re.compile(r"(?:j+[aeiou]+)+j*|(?:h+[aeiou]+){2,}h*")
# What takes the number back, or makes it another or no exact one: «9, no, espera»,
# «9, jaja mentira», «7 y medio», «6, un poco más», «4, más 3».
_TAKES_BACK = re.compile(
    r"no(?=\s+\d|$)|(?:digo|mentira|broma|era broma|espera|perdon|sorry|wait|oops|ups|i mean"
    r"|(?:just )?kidding|o|u|or)\b"
    r"|(?:y |and )?(?:un |a )?(?:poco|poquito|little|bit)(?: (?:mas|menos|more|less|over))?$"
    r"|(?:y|and) (?:a )?(?:medi[oa]|pico|algo|half|something)\b"
    r"|(?:mas|menos|plus|minus|por|entre|times|[+*/×÷-]) \d"
)
_OH = _set("ah aah ay oh uy eh ehh")


def _answers(
    chart: _Chart, words: str, of_it: frozenset[int], noun: str
) -> list[tuple[frozenset[int], str]]:
    """The numbers a turn answers with, each with the bars it may be of: those
    asked for, or those it names with it («el miércoles 7», «7 los rojos»). A
    name after the number, in a sentence or a question of its own, opens the next
    one: «7. ¿y el miércoles?» says nothing of Wednesday's. A number is said with
    nothing else but how it is said («ah, 7», «llega al 7 jaja»). None is told
    when one is in doubt or taken back, nor two of the same bars."""
    pieces = _WHAT_FOLLOWS.split(answers.in_digits(words, chart.language)[0])
    found: list[tuple[frozenset[int], str]] = []
    before, joint = "", ""
    # The bar just named, whose number may come next: «el lunes, 4».
    waits: frozenset[int] = frozenset()
    # Whether they spoke of another bar: then a group alone is not of those asked.
    elsewhere = False
    # Whether the piece before told a number with its name.
    beside = False
    for at, (piece, mark) in enumerate(zip(pieces[::2], [*pieces[1::2], ""], strict=True)):
        # «9, ¿no?» and «¿9 no?» ask whether it is, and take nothing back.
        piece = _AGAIN.sub(" ", _IS_IT_NOT.sub(" ", piece) if "?" in mark else piece)
        written = _TOKEN.findall(piece)
        marks = _words(" ".join(written))
        # «La 2» is «Página 2», and «la barra» is any of them.
        names = chart.find(marks, written)
        inside = {at for name in names for at in range(name.start, name.end)}
        names = [name for name in names if name.kinds or len(name.bars) < len(chart.bars)]
        marks = [word for at, word in enumerate(marks) if at not in inside]
        numbers = [word for word in marks if word[0].isdigit()]
        text = " ".join(marks)
        only = all(_only_around(chart, word) or word == noun for word in marks)
        before, joined, joint = f"{before} {piece}", joint, mark
        after = dropwhile(lambda word: word in _OH or _LAUGHS.fullmatch(word), marks)
        if found and _TAKES_BACK.match(" ".join(after)):
            return []
        named = frozenset.intersection(*(name.bars for name in names)) if names else frozenset()
        if names and not named:
            if numbers:
                return []
            continue
        if len(numbers) == 1 and only:
            if supposes(before, chart.language) or f" las {numbers[0]}" in f" {text}":
                # «A las 7» is a time.
                return []
            about = named & waits or named or waits
            if about:
                if not elsewhere and about.isdisjoint(of_it):
                    # Of the reds on Tuesday, «los azules 9» is of the same day.
                    about, elsewhere = _alike(chart, about, of_it) or about, True
                elif not elsewhere:
                    about = about & of_it
            elif elsewhere:
                return []
            else:
                about = of_it
            if any(about == other and numbers[0] != number for other, number in found):
                return []
            if about:
                found.append((about, numbers[0]))
            waits = frozenset()
        elif numbers:
            if _DENIED.search(text):
                return []
            waits = frozenset()
        elif named and only:
            opens = _OPENS_THE_NEXT.match(text) or re.search(r"[.;:!?¿¡…]", joined) or "?" in mark
            both = beside and "?" not in mark and not re.search(r"[.;:!?¿¡…]", joined)
            if found and (both or not opens):
                its_own = found[-1][0] & named
                later = "".join(pieces[2 * at + 1 :])
                alone = re.search(r"\d", later) is None and not _bars_named(chart, later)
                if its_own and not both and len(found) == 1 and alone:
                    # «4, el jueves», of a bar of Thursday's: it says which one.
                    found[-1] = its_own, found[-1][1]
                    continue
                # «7, el miércoles» may be of either, and «7 el martes y el miércoles»
                # is of both.
                return []
            if "?" in mark:
                # What a question asks is not told by it, nor by what comes after it.
                return found
            waits = named
        beside = bool(named and numbers)
    return found


def _alike(chart: _Chart, named: frozenset[int], of_it: frozenset[int]) -> frozenset[int]:
    """Those named that share the label or the group of the only bar asked for."""
    if len(of_it) != 1:
        return frozenset()
    (one,) = (chart.bars[at] for at in of_it)
    return frozenset(
        at
        for at in named
        if one.series
        and (chart.bars[at].label == one.label) != (chart.bars[at].series == one.series)
    )


_OPENS_THE_NEXT = re.compile(r"(?:y|e|and|pero|but|what about|how about)\b")


def _only_around(chart: _Chart, word: str) -> bool:
    return word in _AROUND or _LAUGHS.fullmatch(word) is not None or _says_nothing(chart, word)


def _says_nothing(chart: _Chart, word: str, noun: str = "") -> bool:
    return word[0].isdigit() or word in _SAYS_NOTHING or word == noun or _one(word) in chart.title


def says_more(
    words: str,
    read: Sequence[Reading],
    drawn: Mapping[str, object] | None,
    language: str | None,
) -> bool:
    """Whether the student's ``words`` have more numbers than those they ``read``
    off the bars: a sum, or an answer to something else."""
    chart = _chart_of(drawn, language)
    if chart is None:
        return False
    written = _TOKEN.findall(answers.in_digits(words, chart.language)[0])
    marks = _words(" ".join(written))
    inside = {at for one in chart.find(marks, written) for at in range(one.start, one.end)}
    return sum(word[0].isdigit() for at, word in enumerate(marks) if at not in inside) > len(read)


# Where a sentence of theirs ends, and not at the point of «2.5».
_SAID = re.compile(r"[.!…;]+(?!\d)")
# Whom they answer: «no aule el 9 es del martes».
_CALLED = r"(?:(?:aule|profe\w*|miss|teacher|oye|mira|pues|creo que|es que)\W+)*"


def _after_a_no(words: str) -> str:
    """What the student says after the «no» that answers the tutor: «no, el 9 es
    del martes». The comma may not be heard: «no el martes tiene 9» can only be
    told, and «no llega a 9» denies it."""
    said = re.sub(rf"^\W*(?:no\s*[,.;:!]+\s*{_CALLED})+", "", words, flags=re.IGNORECASE)
    opening = re.match(rf"\W*(?:no\s+)+{_CALLED}(?=(?:el|la|los|las|the)\s)", words, re.IGNORECASE)
    if said != words or opening is None:
        return said
    rest = words[opening.end() :]
    told = set(_words(re.split(r"[.,;:!?]", rest)[0]))
    if told.isdisjoint(_IS_OF | _ARE_OF | _HEIGHT | _COUNTS | _set("tiene tuvo hay has had")):
        return words
    return rest if told.isdisjoint(_set("no ni not sino pero but o or")) else words


def _of_another(chart: _Chart, asked: str, marks: list[str], names: list[_Name]) -> list[Reading]:
    """The reading of a student who only says that the number the tutor just read
    is of another bar: «el 9 es del miércoles», «no, es del martes». None unless
    that number was all the tutor told, right, and nothing was asked."""
    inside = {at for name in names for at in range(name.start, name.end)}
    rest = {word for at, word in enumerate(marks) if at not in inside}
    said = _TOKEN.findall(answers.in_digits(asked, chart.language)[0])
    read = list(_read(chart, said))
    if (
        len(names) != 1
        or not (_IS_OF | _OF | _BREAKS | {"it"}).issuperset(rest)
        or "?" in asked
        or sum(word[0].isdigit() for word in said) != 1
        or [(one.right, len(one.bars)) for one in read] != [(True, 1)]
    ):
        return []
    (theirs,), number = read[0].bars, read[0].said
    named = [chart.bars[at] for at in sorted(names[0].bars)]
    alike = [bar for bar in named if (bar.label == theirs.label) != (bar.series == theirs.series)]
    about = tuple(alike if theirs.series else named)
    if not about or theirs in named or any(_written(bar.value) == number for bar in about):
        return []
    return [Reading(about, number, False)]


def verdict(read: list[Reading], *, more: bool = False) -> str:
    """What the model reads of the numbers the student gave to bars; ``more``,
    when their turn has others (``says_more``), which nothing here checked."""
    parts = ["Checked against the chart on the screen."]
    parts += [f"Right: {told(one.bars)}." for one in read if one.right]
    parts += [
        f"Wrong: they read {one.said}, and it is {told(one.bars)}." for one in read if not one.right
    ]
    if all(one.right for one in read):
        parts.append("Tell them it is right.")
    else:
        parts.append("Do not confirm the wrong one: have them look at that bar again.")
    if more:
        parts.append("The other numbers of their turn are not checked here.")
    return " ".join(parts)


def about(
    text: str,
    drawn: Mapping[str, object] | None,
    language: str | None,
    *,
    beside: Set[str] = frozenset(),
) -> tuple[Bar, ...] | None:
    """The bars that a text names, () when it names none, and None when it speaks
    of something else than the chart up: it has a word that is of none of it, nor
    one of ``beside``, nor who is spoken to («tienes razón, Ana»)."""
    chart = _chart_of(drawn, language)
    if chart is None:
        return None
    written = _TOKEN.findall(answers.in_digits(text, chart.language)[0])
    words = _words(" ".join(written))
    names = chart.find(words, written)
    inside = {at for name in names for at in range(name.start, name.end)}
    known = _SMALL | _COUNTS | _VOTES | _ON | _AND | _BAR | _GRAPH | _IS_OF | _ARE_OF | beside
    for at, word in enumerate(words):
        if at in inside or not word[0].isalpha() or word in known or _one(word) in chart.title:
            continue
        if any(_one(word) == _one(part) for name in chart.names for part in name):
            continue
        near = [*words[max(0, at - 1) : at], *words[at + 1 : at + 2]]
        if not written[at][0].isupper() or any(other[0].isalnum() for other in near):
            return None
    return tuple(chart.bars[at] for at in sorted(frozenset().union(*(n.bars for n in names))))


# What the bars of a question are not all named by: «desde el lunes», «los demás».
_BEYOND = _set(
    "desde antes despues partir excepto salvo demas resto sin since before after except rest "
    "without onwards"
)
_BIGGER, _SMALLER = (
    _set("mas mayor more taller higher bigger larger longer greater"),
    _set("menos menor less fewer shorter smaller lower"),
)
# «Más baja» is less, and «más alta» no more than «más».
_LOW = _set("baja bajo corta corto chica chico pequena pequeno")
_TALL = _set("alta alto larga largo grande")
_THAN = _set("que than")
_MORE_THAN = re.compile(
    rf"\b(?:{'|'.join(sorted(_BIGGER | _SMALLER))})\b.*\b(?:que|than)\b"
    r"|\b(?:diferencia|difference)\b"
)
_ASKS_THE_DIFFERENCE = re.compile(r"\b(?:cual|que|cuanta|what)\b.* (?:diferencia|difference)\b")
_DIFFERENCE = _set("diferencia difference")
# «La diferencia entre los dos equipos».
_BETWEEN_THEM = re.compile(r"\b(?:entre|between) (?:(?:los|las|the) )?2\b")
# What a question that compares two bars may ask that is not their difference:
# «¿cuántas más necesita para tener el doble?».
_NOT_THE_DIFFERENCE = _set(
    "falta faltan sobra sobran doble mitad triple veces times half double twice cada each every "
    "promedio media average mean para si if to need needs necesita necesitan"
)


_ASKS_THE_TOTAL = re.compile(
    r"\bwhat (?:do|does)\b.*\badd up to\b"
    r"|\b(?:cual|what) (?:es|fue|is|was) (?:el|la|the) (?:total|suma|sum)\b"
)
# What a question asks of several bars that is not what they come to.
_NO_TOTAL = _set(
    "promedio media average mean sube suben subio subieron baja bajan bajo bajaron crece crecio "
    "crecieron aumento aumentaron disminuyo disminuyeron cambia cambio cambiaron vario variaron "
    "rise rises rose fall falls fell grow grows grew increase increased decrease decreased drop "
    "dropped change changes changed "
    # What one has over the other, or lacks.
    "le les separa separan supera superan supero necesita necesitan igualar alcanzar need "
    "needs beat beats apart van vas vamos llevas llevamos tambien ademas also too"
)
_BY_HOW_MANY = re.compile(r"\b(?:(?:por|en) cuant[oa]s?|by how|se llevan|difer\w+|differ\w*)\b")
# «¿Por cuánto le ganó al Equipo B?», "by how many did Team A beat Team B?".
_WINS = _set(
    "gano gana ganaron ganan supero supera superaron superan vencio vence beat beats win wins won"
)
_LOSES = _set("perdio pierde perdieron pierden lose loses lost")
_WON_BY = re.compile(
    rf"\b(?:por cuant[oa]s?|by how (?:many|much))\b.*\b(?:{'|'.join(sorted(_WINS | _LOSES))})\b"
)
_NOT_A_WIN = _set("no not mas more menos less hubiera habria would could podria beaten").union(
    # «Did Team B lose to Team A?»
    _NOT_THE_DIFFERENCE - {"to"}
)
# What stands before the one that was beaten, or that beat it.
_FACING = _set("al a contra ante beat beats against to over")
# «Las tres primeras»: some of them, and not told which.
_SOME_OF_THEM = re.compile(
    r"\b(?:los|las|the|\d+)(?: \d+)? (?:primer[oa]s|ultim[oa]s|first|last)\b"
    r"|\b(?:primer[oa]s|ultim[oa]s|first|last) \d+\b"
)
# «¿Hasta qué número llegan las barras del jueves?»: each of them.
_EACH_HEIGHT = re.compile(
    r"\b(?:lleg\w+|mid\w+|alcanz\w+|valen|marcan|reach\w*|measur\w*|how (?:high|tall))\b"
)
# «Ahora junta el viernes»: with what they had added before.
_AND_THEN = _set("ahora luego despues ya mas tambien ademas now then more also too")
# «Suma las barras naranjas», and what the tutor does with them itself.
_ADDS = re.compile(r"\b(?:suma|sumas|sumar|sumemos|sumamos|junta|juntas|juntar|juntemos|add)\b")
_SAYS_ALL = _set("son es da dan hay is are")
_A_GROUP = _set("grupo group equipo team")
_ALL_OF_THEM = _SAYS_ALL | _set(
    "se suma suman sumas sumar total todo toda todos todas junta juntan juntas juntos juntar dos "
    "semana dia dias grupos equipos do did does was were add up sum all altogether together "
    "combined two both ambos ambas week day days groups teams they that what it me dime dices "
    "crees llevan llevaron"
)
# What adds the groups up, in the question itself: «sumando los dos grupos».
_ADDING = _set(
    "suma sumas sumar sumamos sumando junta juntas juntar juntamos juntando cuentas contar "
    "contamos contando unes unir unimos uniendo add adding count counting put putting join "
    "joining combine combining"
)
_IF_THEY = _set("if you we")
_BOTH_ADDED = re.compile(rf"\b((?:{'|'.join(sorted(_ADDING))}) (?:a |up )?)(?:ambos|ambas|both)\b")
_THE = _set("el la los las the")
_THOSE = _set("los las estos estas esos esas sus the these those its their all")
_AMONG, _FROM = _set("entre between"), _set("de del desde from")


@dataclass(frozen=True)
class Sought:
    """The bars the tutor's last question is about, and what else it may be
    worked out from: their totals and the numbers it says. ``worth`` is their
    total or their difference, None when it is not plain which it asks.
    ``worked`` is how it is worked out, «5 + 3 + 9» or «9 - 2»: several when it
    is not plain which bars it adds up. ``compares`` is "more" or "fewer", as
    the question says it, "either" for «la diferencia», and "" for a total."""

    bars: tuple[Bar, ...]
    numbers: frozenset[Fraction]
    worth: Fraction | None
    worked: tuple[str, ...] = ()
    compares: str = ""


def sought(
    said: Sequence[tuple[bool, str]], drawn: Mapping[str, object] | None, language: str | None
) -> Sought | None:
    """What the tutor's last question asks of the bars it names: «¿Cuántas
    juntó el Equipo Sol entre el lunes y el martes?». The group may be named
    right before («Mira el Equipo Sol.»), and so may all of it, with a number
    for each bar («juntó 9 el lunes y 5 el martes. ¿Cuántas en total?»): one
    that the bar does not have is the tutor's misreading, and no story.
    ``said`` is all that was said since the chart was drawn, up to that
    question (``as_drawn``). None on any doubt of which bars they are."""
    chart, line = _chart_of(drawn, language), last_line(said)
    asked = " ".join(words for _, words in line)
    if chart is None or not asked:
        return None
    still, _, just = _followed(chart, said[: len(said) - len(line)], language)
    if not still or supposes(asked, language):
        return None
    for one in SENTENCE.findall(asked):
        if _goes_on(chart, one, {each.said for each in _readings(chart, one)}, just=just):
            return None
    return _sought(chart, asked)


def _sought(chart: _Chart, asked: str) -> Sought | None:
    """What the last question of ``asked`` asks of the bars as drawn (``sought``)."""
    bars, pieces = chart.bars, _pieces(asked)
    last = next((n for n in range(len(pieces) - 1, -1, -1) if asking.asks(pieces[n])), None)
    if last is None:
        return None
    before, asks = pieces[last - 1] if last else "", _NOW_TELL.sub("", pieces[last])
    lead, colon, rest = asks.partition(": ")
    if rest and _goes_on_to(chart, lead + colon, _said_of(chart, lead, "label")):
        # "Now Wednesday: how many caps did they collect in all?" opens with no «¿».
        before, asks = lead + colon, rest
    near, goes_on_from = _said_of(chart, before, "label"), re.match(r"\W*(?:y|and)\b", asks, re.I)
    in_digits = plain(answers.in_digits(before, chart.language)[0])
    if re.search(r"\d", re.sub(r"\b(?:los|las|the) \d+ ", "", in_digits)):
        # The amounts of its bars, and not «las 5 barras».
        near = set()
    elif _goes_on_to(chart, before, near) and not _said_of(chart, asks, "label"):
        before, asks, near = "", f"{min(near)}: {asks}", set()
    elif _goes_with(chart, before, asks):
        before, asks, near = "", f"{before} {asks}", set()
    written = _TOKEN.findall(answers.in_digits(asks, chart.language)[0])
    words = _words(" ".join(written))
    names = chart.find(words, written)
    inside = {at for name in names for at in range(name.start, name.end)}
    for at in range(1, len(words)):
        # «Las cinco» is left as said, as it may be the hour.
        if at not in inside and words[at - 1] in _THOSE and words[at] not in ("one", "una"):
            words[at] = answers.in_digits(words[at], chart.language)[0]
    question = _BOTH_ADDED.sub(r"\1los 2", " ".join(words))
    span = _from_end_to_end(chart, words, names)
    if (
        not any(
            asks_it.search(question)
            for asks_it in (_ASKS_FOR_IT, _ASKS_THE_TOTAL, _ASKS_THE_DIFFERENCE)
        )
        # «Los dos equipos», «las dos barras del jueves» are the ones it names.
        or _ANOTHER.search(re.sub(r"\b(?:los|las|the) 2\b", "", question))
        or _SOME_OF_THEM.search(question)
        or not _BEYOND.isdisjoint([*words[: span[0]], *words[span[1] :]] if span else words)
    ):
        return None
    numbers, counts = set(), []
    for at, word in enumerate(words):
        if at in inside or not re.fullmatch(r"\d+(?:[.,]\d+)?", word):
            continue
        if word.isdigit() and at and words[at - 1] in _THOSE:
            counts.append((int(word), _counted(chart, words[at + 1 :])))
        else:
            numbers.add(Fraction(word.replace(",", ".")))
    if both := _BOTH_ADDED.search(" ".join(words)):
        counts.append((2, _counted(chart, _words(both.string[both.end() :]))))
    # «Sumando los dos grupos» leaves none of them out.
    in_each = any(_every_group(chart, *count) for count in counts)
    labels, groups = (_said_of(chart, asks, kind) for kind in ("label", "series"))
    if goes_on_from:
        # «¿Y cuántas juntó el Equipo Luna?» may be of the day asked before.
        whole = labels or _IN_ALL.search(question)
        if not whole or not (groups or in_each or len({bar.series for bar in bars}) == 1):
            return None
    compared = _compared(chart, before, words, names, labels, groups)
    if compared is not None and not numbers and {"o", "or"}.isdisjoint(words):
        return _difference(compared, words)
    if labels or groups:
        if not groups and not in_each:
            groups = _said_of(chart, before, "series")
        ways = _ways(chart, words, names, labels, plainly=span is not None)
        if not ways:
            return None
        sums = [_those(chart, way, groups) for way in ways]
        about = sums[0]
        if near and not labels and (len(near) > 1 or not _IN_ALL.search(question)):
            # «Mira el lunes y el martes. ¿Cuántas juntó el Equipo Sol?»
            sums = []
    elif any(noun in _BAR for _, noun in counts) or (in_each and len(near) == 1):
        # «Mira el jueves. ¿Cuánto suman las dos barras?»
        about = _those(chart, near, _said_of(chart, before, "series"))
        if not all(_so_many(about, *count) for count in counts):
            return None
        sums = [about]
    else:
        read = _readings(chart, before)
        if len(near_it := _said_of(chart, before, "label")) == 1:
            # «Perro tiene 6 del Grupo 1 y 9 del Grupo 2»: both are of Perro.
            read = [
                replace(one, bars=tuple(bar for bar in one.bars if bar.label in near_it))
                for one in read
            ]
        about = tuple(bar for bar in bars if any((bar,) == one.bars for one in read))
        if len(about) < 2 or len(about) != len(read):
            return None
        # «… ¿Cuánto le sacó?» names none, and may ask anything of them.
        all_of_them = _TOGETHER.search(question) or _ADDS.search(question)
        sums = [about] if all_of_them or not _SAYS_ALL.isdisjoint(words) else []
    sums = [way for way in sums if all(_so_many(way, *count) for count in counts)]
    worth, worked = None, ()
    if not numbers and {"o", "or"}.isdisjoint(words):
        if (
            _MORE_THAN.search(question) is None
            and _asks_the_total(words, question)
            and _named_together(words, names)
            and (groups or _of_every_group(chart, words, names))
        ):
            worked = tuple(
                " + ".join(_written(bar.value) for bar in way) for way in sums if len(way) > 1
            )
            if len(sums) == 1 and worked:
                worth = sum((bar.value for bar in sums[0]), Fraction(0))
    return Sought(about, frozenset({*numbers, *_part_by_part(about)}), worth, worked)


def _part_by_part(about: Sequence[Bar]) -> set[Fraction]:
    """What the bars of each label, and of each group, come to."""
    return {
        sum((bar.value for bar in about if getattr(bar, kind) == name), Fraction(0))
        for kind in ("label", "series")
        for name in {getattr(bar, kind) for bar in about}
    }


def _compared(
    chart: _Chart,
    before: str,
    words: list[str],
    names: list[_Name],
    labels: set[str],
    groups: set[str],
) -> tuple[Bar, Bar, str] | None:
    """The two bars whose difference a question asks for, the one it is of
    first, and how it says it: «¿cuántas más juntó el Equipo Sol que el Equipo
    Luna?». The day, or the group, may be named right before. None when it asks
    anything else of them, or when it is not plain which two they are."""
    question = " ".join(words)
    won = _WON_BY.search(question) is not None
    if not (won or _MORE_THAN.search(question)):
        return None
    if not (_NOT_A_WIN if won else _NOT_THE_DIFFERENCE).isdisjoint(words):
        return None
    if won and _IN_ALL.search(question):
        return None
    if _spans(words, names) or not _asks_how_many(words):
        return None
    labels = labels or _said_of(chart, before, "label")
    groups = groups or _said_of(chart, before, "series")
    if won and len(groups) == 1 and len(labels) == 1:
        # «¿Por cuánto ganó el Equipo A el miércoles?», where there are two.
        groups = {bar.series for bar in chart.bars}
    pair = _those(chart, labels, groups)
    if len(pair) != 2 or not labels:
        return None
    one, other = pair
    if won:
        of_it = _of_a_win(chart, words, names, pair)
        return of_it and (of_it, other if of_it == one else one, _won(words)[0])
    if not _DIFFERENCE.isdisjoint(words):
        # Not «la diferencia con el martes», which leaves the other one unsaid.
        both = 2 in (len(labels), len(groups)) or _BETWEEN_THEM.search(" ".join(words))
        return (one, other, "either") if both else None
    says, at = _more_or_fewer(words)
    than = next((n for n in range(at + 1, len(words)) if words[n] in _THAN), None)
    beside = than and _which(chart, names, pair, than, len(words))
    if says not in ("more", "fewer") or not beside:
        return None
    return (one if beside == other else other), beside, says


def _difference(compared: tuple[Bar, Bar, str], words: list[str]) -> Sought:
    """What a question of the difference between two bars comes to. When it says
    that the lower one has more, what it asks is in doubt."""
    of_it, other, says = compared
    about, lower = (of_it, other), min(of_it.value, other.value)
    higher = max(of_it.value, other.value)
    also = frozenset(_part_by_part(about))
    if higher == lower or (says != "either" and (of_it.value == higher) != (says == "more")):
        return Sought(about, also, None)
    worked = f"{_written(higher)} - {_written(lower)}"
    return Sought(about, also, higher - lower, (worked,), says)


def _won(words: Sequence[str]) -> tuple[str, int]:
    """Whether it says that one won, "more", or lost, "fewer", and where."""
    at = next((n for n, word in enumerate(words) if word in _WINS | _LOSES), len(words))
    return ("", at) if at == len(words) else ("more" if words[at] in _WINS else "fewer", at)


def _of_a_win(
    chart: _Chart, words: Sequence[str], names: Sequence[_Name], pair: Sequence[Bar]
) -> Bar | None:
    """The one of two bars that «ganó» or «perdió» is said of: the Team A of «le
    ganó al Equipo B el Equipo A». None when it is not named, or in doubt."""
    inside = {at for name in names for at in range(name.start, name.end)}
    facing, of_it = 0, []
    for name in names:
        told = [bar for bar in pair if chart.bars.index(bar) in name.bars]
        start = name.start
        while start and words[start - 1] in _THE:
            start -= 1
        if len(told) == 1 and start and words[start - 1] in _FACING:
            facing += 1
        elif len(told) == 1:
            of_it.append(told[0])
    # Not «al Equipo C», which the chart does not have.
    faces = sum(word in _FACING and at not in inside for at, word in enumerate(words))
    return of_it[0] if len(of_it) == 1 and faces == facing <= 1 else None


def _asks_how_many(words: list[str]) -> bool:
    """Whether it asks for an amount of what the chart counts, and not in how
    many days one of them had more."""
    counted = re.search(r"\b(?:cuant[oa]s|how many) ([^\W\d_]+)", " ".join(words))
    return counted is None or counted[1] in _BIGGER | _SMALLER or counted[1] not in _NOT_THAT


def _more_or_fewer(words: Sequence[str]) -> tuple[str, int]:
    """Whether it says «más» or «menos», and where: «más baja» is "fewer". ""
    when it says neither, and "both" for «más o menos»."""
    said = []
    for at, word in enumerate(words):
        if word in _BIGGER | _SMALLER:
            low = word in _BIGGER and words[at + 1 : at + 2] and words[at + 1] in _LOW
            said.append(("fewer" if low or word in _SMALLER else "more", at))
    if len({way for way, _ in said}) > 1:
        return "both", said[0][1]
    return said[0] if said else ("", len(words))


def _which(
    chart: _Chart, names: Sequence[_Name], pair: Sequence[Bar], start: int, end: int
) -> Bar | None:
    """The one of two bars that the first name from ``start`` to ``end`` tells
    from the other: of «el Equipo Sol el jueves», the group and not the day."""
    for name in names:
        told = [bar for bar in pair if chart.bars.index(bar) in name.bars]
        if start <= name.start < end and len(told) == 1:
            return told[0]
    return None


def _goes_with(chart: _Chart, before: str, asks: str) -> bool:
    """Whether what is said before a question names its bars for it: «De lunes
    a jueves, ¿cuántas juntó el Equipo Sol?», «Suma las barras naranjas.
    ¿Cuánto te da?»."""
    named, too = (
        {kind: _said_of(chart, text, kind) for kind in ("label", "series")}
        for text in (before, asks)
    )
    if not any(named.values()) or any(named[kind] and too[kind] for kind in named):
        return False
    adds = _ADDS.search(plain(before)) is not None
    if adds and not _AND_THEN.isdisjoint(_words(before)):
        return False
    if before.rstrip().endswith(","):
        return not too["label"]
    return not any(too.values()) and adds


_ON_TO = _set(
    "ahora y a vamos va con por para toca le veamos pasemos sigamos seguimos sigue el la now next "
    "let us let's go to on for and is"
)
_MOVES = _set("ahora vamos toca veamos pasemos sigamos seguimos sigue now next let let's")


def _goes_on_to(chart: _Chart, before: str, labels: Set[str]) -> bool:
    """Whether what is said before a question only goes on to one day: «Ahora el
    miércoles:», «Vamos con el miércoles.». Not «Mira el miércoles.», which may leave
    the question open to the whole week."""
    said = [word for word in _named(chart, before)[1] if word[0].isalnum()]
    ends = before.rstrip()[-1:]
    return (
        len(labels) == 1
        and _ON_TO.issuperset(said)
        and (ends == ":" or (ends == "." and not _MOVES.isdisjoint(said)))
    )


def _from_end_to_end(chart: _Chart, words: list[str], names: list[_Name]) -> tuple[int, int] | None:
    """Where a question says «desde el lunes hasta el jueves», in the order of
    the chart: both ends and all between. Not «entre el lunes y el jueves»."""
    ends = [name for name in names if "label" in name.kinds]
    if len(ends) != 2:
        return None
    first, last = ends
    at = [{chart.order.index(chart.bars[bar].label) for bar in name.bars} for name in ends]
    gap = set(words[first.end : last.start])
    if max(map(len, at)) > 1 or max(at[0]) >= min(at[1]):
        return None
    if gap.isdisjoint(_TO) or not gap <= _TO | _THE:
        return None
    start = first.start
    while start and words[start - 1] in _THE:
        start -= 1
    if start and words[start - 1] in _AMONG:
        return None
    if start and words[start - 1] in ("desde", "from"):
        start -= 1
    return start, last.end


def _ways(
    chart: _Chart, words: list[str], names: list[_Name], labels: set[str], *, plainly: bool
) -> list[Set[str]]:
    """The labels a question may mean by those it names. One way when it is
    plain: those it names, all from one end to the other, and all there are,
    for «entre» the first and the last. Else without the ends too, or the ends
    alone. None at all when it cannot be told."""
    spans, among = _spans(words, names), False
    for name in names:
        at = name.start
        while at and words[at - 1] in _THE:
            at -= 1
        # Not «entre los dos equipos», which is what they have together.
        among |= "label" in name.kinds and at > 0 and words[at - 1] in _AMONG
    if not labels or not (spans or among):
        return [labels]
    ends = sorted(chart.order.index(label) for label in labels)
    every = chart.order[ends[0] : ends[-1] + 1]
    if len(ends) < 2:
        return []
    if plainly or len(every) == len(ends) or (not spans and len(every) == len(chart.order)):
        return [set(every)]
    if len(ends) > 2:
        return []
    return [set(every), set(every[1:-1]), labels]


def _those(chart: _Chart, labels: Set[str], groups: Set[str]) -> tuple[Bar, ...]:
    """The bars of those labels and groups: of all of them when none is named."""
    return tuple(
        bar
        for bar in chart.bars
        if (not labels or bar.label in labels) and (not groups or bar.series in groups)
    )


def _so_many(about: Sequence[Bar], count: int, noun: str) -> bool:
    """Whether the bars are as many as a question says: «las cinco barras»,
    «los dos equipos», «los cinco días»."""
    if noun in _BAR:
        return count == len(about)
    return count in (
        len(about),
        len({bar.label for bar in about}),
        len({bar.series for bar in about}),
    )


def _every_group(chart: _Chart, count: int, noun: str) -> bool:
    """Whether a question counts all the groups of the chart: «los dos equipos»."""
    groups = list(dict.fromkeys(bar.series for bar in chart.bars))
    shared = set.intersection(*(set(_words(group)) for group in groups))
    return count == len(groups) > 1 and (_one(noun) in _A_GROUP or _one(noun) in shared)


def _counted(chart: _Chart, after: Sequence[str]) -> str:
    """What a number counts, by the words after it: the bars, in «5 barras
    naranjas» and in "5 orange bars"."""
    known = (one for one in after if one not in chart.colours and (one,) not in chart.names)
    return next(known, "")


def _asks_the_total(words: list[str], question: str) -> bool:
    """Whether a question of several bars asks what they come to, and not how
    much they rose or how many days there are."""
    counted = re.search(r"\b(?:cuant[oa]s|how many) ([^\W\d_]+)", question)
    return (
        (_NOT_ITS_OWN | _NO_TOTAL).isdisjoint(set(words) - _AMONG)
        and _BY_HOW_MANY.search(question) is None
        and (_EACH_HEIGHT.search(question) is None or _TOGETHER.search(question) is not None)
        and (counted is None or counted[1] not in _NOT_THAT)
    )


def _of_every_group(chart: _Chart, words: list[str], names: list[_Name]) -> bool:
    """Whether a question that names no group is of them all, as «¿cuántas
    juntaron el jueves?». With any other word, «el ganador», «el equipo que
    juntó más», it may ask for one."""
    inside = {at for name in names for at in range(name.start, name.end)}
    one = set.intersection(*(set(_words(bar.series)) for bar in chart.bars))
    return all(
        word in _ASKING | _TO | _FROM | _AMONG | _THOSE | _ALL_OF_THEM | _ADDING
        or word[0].isdigit()
        # "If you add both groups", and not "if you vote".
        or (word in _IF_THEY and not _ADDING.isdisjoint(words[at + 1 : at + 3]))
        or _one(word) in chart.title
        or (word not in one and _one(word) in one)
        or (word not in one and _counts(chart, word))
        for at, word in enumerate(words)
        if at not in inside
    )


def _named_together(words: list[str], names: list[_Name]) -> bool:
    """Whether a question names its groups, and its days, one and another: «el
    Equipo Sol y el Equipo Luna». With two sides it compares them, whatever its
    verb: «¿cuánto supera el Equipo Sol al Equipo Luna?», "taller than the
    blue one". A range of days has its own reading (``_ways``)."""
    for kind in ("series",) if _spans(words, names) else ("series", "label"):
        for one, other in pairwise(name for name in names if kind in name.kinds):
            gap = set(words[one.end : other.start])
            if one.bars == other.bars:
                continue
            # «La naranja y la barra azul»: the «y» may be in the first name.
            joined = gap or set(words[one.start : one.end])
            if joined.isdisjoint(_AND) or not gap <= _AND | _ON | _BAR:
                return False
    return True


def said_of_them(
    words: str, about: Sequence[Bar], drawn: Mapping[str, object] | None, language: str | None
) -> str | None:
    """What the student says of those bars, without their names: «el Equipo Sol
    juntó 20» is «juntó 20». None when it names another group, or one day of
    the several."""
    chart = _chart_of(drawn, language)
    if chart is None:
        return None
    labels, groups = (_said_of(chart, words, kind) for kind in ("label", "series"))
    order = list(dict.fromkeys(bar.label for bar in about))
    if groups and groups != {bar.series for bar in about}:
        return None
    if labels and not {order[0], order[-1]} <= labels <= set(order):
        return None
    if not labels and not groups:
        return words
    written = _TOKEN.findall(answers.in_digits(words, chart.language)[0])
    said = _words(" ".join(written))
    apart = set()
    for name in chart.find(said, written):
        start = name.start
        while start and said[start - 1] in _THE | _TO | _FROM:
            start -= 1
        apart |= set(range(start, name.end))
    return " ".join(word for at, word in enumerate(written) if at not in apart)


# «En total juntaron 13», «los dos juntaron 13»: what the question already says.
_SAID_OF_ALL = re.compile(
    r"\b(?:en total|in (?:all|total)|altogether|together|juntos|juntas|they)\b", re.IGNORECASE
)
# «Los dos juntaron 13», «entre los tres grupos».
_ALL_OF_THEM_SAID = re.compile(
    r"\b(?:(?:entre|between) )?(?:los|las|the) (\w+)\b(?: (?:grupos|equipos|groups|teams)\b)?",
    re.IGNORECASE,
)
_HOW_MANY_OF = re.compile(r"\b(?:cuant[oa]s|how many)(?: mas| menos| more| fewer)? (\w+)")


def comes_to(
    words: str, asked: str, of_it: Sought, drawn: Mapping[str, object] | None, language: str | None
) -> tuple[str, str]:
    """What a turn may answer to a question of several bars, without the names
    of those bars nor the «más» of «siete latas más»: as they say it, and the
    number alone, when nothing else is said but how it is said and what comes
    after it («32. ¿y el otro equipo?»), as with one bar (``_answers``). Both
    empty when it is of other bars, or says that the other one has more."""
    chart = _chart_of(drawn, language)
    if chart is None:
        return "", ""
    pieces = _WHAT_FOLLOWS.split(answers.in_digits(words, chart.language)[0])
    at = next((n for n, one in enumerate(pieces, 1) if re.search(r"\d", one)), 0)
    # Up to the number, and what they go on to say.
    upto, after = "".join(pieces[:at]), "".join(pieces[at:])
    goes_on = " ".join(word for word in _words(after) if word[0].isalnum())
    if _TAKES_BACK.match(goes_on) and not re.match(r"\W*no\W*\?", after):
        # «7 y medio», «32, digo 30», and not «32, ¿no?».
        return "", ""
    if of_it.compares:
        if _only_names(chart, after):
            # «Por siete, el Equipo A.»
            upto, after = f"{upto.rstrip(' ,')} {after.strip(' .!')}", ""
        if _says_another(chart, upto, after, of_it):
            return "", ""
        head = _how_many_more(chart, upto, of_it)
        words = f"{head} {after}".strip()
        named = any(_said_of(chart, after, kind) for kind in ("label", "series"))
        said = "" if named else words
    else:
        head = said_of_them(upto, of_it.bars, drawn, language)
        said = said_of_them(words, of_it.bars, drawn, language) or ""
        words = _SAID_OF_ALL.sub(" ", words)
        for side in _ALL_OF_THEM_SAID.finditer(words):
            count = answers.in_digits(side[1], chart.language)[0]
            if count.isdigit() and _so_many(of_it.bars, int(count), ""):
                words = words.replace(side[0], " ")
    if not head:
        return "", ""
    written = _TOKEN.findall(answers.in_digits(words, chart.language)[0])
    marks = _words(" ".join(written))
    inside = {at for one in chart.find(marks, written) for at in range(one.start, one.end)}
    if sum(word[0].isdigit() for at, word in enumerate(marks) if at not in inside) != 1:
        return said, ""
    about = frozenset(chart.bars.index(bar) for bar in of_it.bars)
    noun = _HOW_MANY_OF.search(plain(asked))
    found = _answers(chart, words, about, noun[1] if noun else "")
    return said, found[0][1] if len(found) == 1 and found[0][0] == about else ""


# What gives a number as the one they got: «me salió 30», «sumé todo y me da 30».
_THEY_GOT = re.compile(
    r"\b(?:(?:sum|cont|junt)[eé](?: tod[oa]s?)?,? y )?"
    r"(?:(?:a m[ií] )?(?:(?:me|nos) )?(?:da|dio|salen?|sali[oó])|saqu[eé]|obtuve|i get|i got"
    r"|(?:la respuesta|el total|el resultado|la diferencia) (?:es|ser[ií]a)"
    r"|the (?:answer|total|difference) is)\b",
    re.IGNORECASE,
)
# What the two bars of a difference come to, said for what it is, «el total es 11», «hay 11»,
# and not as how many more, «hay 11 más»; and as a step before it, «11 y ahora resto».
_IS_THE_TOTAL = re.compile(
    r"\btotal\b|\b(?:hay|habia|tienen|have|there (?:are|were|is)|\w+[ai]e?ron)\b"
    r"(?!.*\b(?:mas|more)\b)"
)
_A_STEP = re.compile(
    r"\b(?:primero|first)\b|\d.*\b(?:ahora|luego|despues|now|next|then|rest[aeo]\w*|quit[aeo]\w*"
    r"|subtract\w*|take away)\b"
)


def gives_another(
    words: str, asked: str, of_it: Sought, drawn: Mapping[str, object] | None, language: str
) -> str:
    """The one number that a turn gives plainly as its answer to ``of_it`` and is not what
    the bars come to. "" when it is not plain which that is, or that they answer it, and for
    a number that may be a step: one of those bars, or any other when a total is asked. What
    the two of a difference come to is given by who adds them in place of comparing, unless
    they say that it is the total or go on from it."""
    if of_it.worth is None or len(of_it.worked) != 1:
        return ""
    _, given = comes_to(_THEY_GOT.sub(" ", words), asked, of_it, drawn, language)
    if not given or not equal_groups.plainly_given(words, given, language):
        return ""
    other = {of_it.worth, *(bar.value for bar in (of_it.bars if of_it.compares else of(drawn)))}
    said = plain(answers.in_digits(words, language)[0])
    if not of_it.compares or _IS_THE_TOTAL.search(said) or _A_STEP.search(said):
        other |= of_it.numbers
    return "" if answers.value(given) in other else given


# What may stand before «juntó 7 más», or after «la» in «la diferencia es 7», and is nobody.
_NOBODY_ELSE = _set(
    "le les se lo que who which did diferencia difference respuesta answer resta resultado result "
    "dos two cuenta"
)
_NOBODY = _set("nadie ninguno ninguna nobody none neither")
_BY_A_NUMBER = re.compile(r"\b(?:por|by) \d")


def _only_names(chart: _Chart, text: str) -> bool:
    """Whether a text says one name of the chart and nothing else: «, el Equipo A.»."""
    named, words = _named(chart, text)
    return bool(named) and all(word in _THE | _set(", . !") for word in words)


def _says_another(chart: _Chart, upto: str, after: str, of_it: Sought) -> bool:
    """Whether what goes with the number of a difference is not so, or may not be: it is
    denied («no juntó 7 más»), of somebody the chart does not have («el Equipo C», «Pedro»),
    or the other one won («7 y ganó el Equipo B»). What they ask next is not looked at."""
    before = re.split(r"[.,;:!?¿¡…](?!\d)", upto)
    later = [one for one in re.findall(r"[^.,;:!?¿¡…]+\??", after) if not one.endswith("?")]
    for clause in before:
        written = _TOKEN.findall(clause)
        words = _words(" ".join(written))
        names = chart.find(words, written)
        inside = {at for name in names for at in range(name.start, name.end)}
        number = next((at for at, word in enumerate(words) if word[0].isdigit()), None)
        said = words[:number]
        if (names or number is not None) and _DENIED.search(" ".join(said)):
            return True
        for at, word in enumerate(said):
            # «Pedro juntó 7», «el Verde ganó por 7».
            does = at + 1 < len(words) and (
                words[at + 1] in _WINS | _LOSES | {"tiene", "has"} or _counts(chart, words[at + 1])
            )
            who = does or (at > 0 and said[at - 1] in _THE)
            known = at in inside or word in _NOBODY_ELSE or _only_around(chart, word)
            if word in _NOBODY or (who and word.isalpha() and not known):
                return True
    return any(_of_no_group(chart, one) for one in (*before, *later)) or any(
        _has_it_wrong(chart, one, of_it.bars) for one in later
    )


def _of_no_group(chart: _Chart, text: str) -> bool:
    """Whether a text speaks of a team that is none of the chart's: «el Equipo C», «el
    otro equipo», and not «los dos equipos»."""
    written = _TOKEN.findall(text)
    words = _words(" ".join(written))
    inside = {at for name in chart.find(words, written) for at in range(name.start, name.end)}
    # «El Salón C», where they are all a «Salón».
    shared = set.intersection(*(set(_words(bar.series)) for bar in chart.bars))
    return any(
        _one(word) in _A_GROUP | shared
        and at not in inside
        and not (at and words[at - 1] in ("2", "dos", "two", "ambos", "both"))
        for at, word in enumerate(words)
    )


def _has_it_wrong(chart: _Chart, text: str, pair: Sequence[Bar]) -> bool:
    """Whether a text says that the lower one of two bars won, or has more."""
    written = _TOKEN.findall(text)
    words = _words(" ".join(written))
    names = [name for name in chart.find(words, written) if name.kinds]
    if any("label" in name.kinds for name in names):
        # Of another day, maybe.
        return False
    (won, _), (says, at) = _won(words), _more_or_fewer(words)
    than = next((n for n in range(at, len(words)) if words[n] in _THAN), len(words))
    one = _of_a_win(chart, words, names, pair) if won else _which(chart, names, pair, 0, than)
    if one is None or not (won or says):
        return False
    so = ((won or says) == "more") == (one == max(pair, key=lambda bar: bar.value))
    return so == (_DENIED.search(" ".join(words)) is not None)


def _how_many_more(chart: _Chart, words: str, of_it: Sought) -> str:
    """What a turn says of a difference up to its number, without «más» nor the
    names it is between: «el Equipo Sol juntó 7 más» is «juntó 7». Empty when it
    is wrong of those bars («el Equipo Luna juntó 7 más»), or of one of them."""
    written = _TOKEN.findall(words)
    said = _words(" ".join(written))
    names = [name for name in chart.find(said, written) if name.kinds]
    pair = of_it.bars
    if any(not any(chart.bars.index(bar) in name.bars for bar in pair) for name in names):
        return ""
    says, where = _more_or_fewer(said)
    follows = next((word for word in said[where + 1 :] if word not in _THAN | _OF), "")
    if says == "both" or follows[:1].isdigit():
        # «Más o menos 7», «más de 7», «más 7».
        return ""
    than = next((n for n in range(where, len(said)) if said[n] in _THAN), len(said))
    one = _which(chart, names, pair, 0, than)
    other = _which(chart, names, pair, than, len(said))
    higher = max(pair, key=lambda bar: bar.value)
    won, at = _won(said)
    if won and not says:
        # «El Equipo A le ganó por 7 al Equipo B».
        if not {"no", "not"}.isdisjoint(said[max(at - 2, 0) : at]):
            return ""
        of_them = _of_a_win(chart, said, names, pair)
        if (one or other) and (of_them is None or (won == "more") != (of_them == higher)):
            return ""
        if not (one or other) and of_it.compares not in ("either", won):
            return ""
    elif one and not says and _BY_A_NUMBER.search(" ".join(said)):
        # «El Equipo A, por 7» is of the one that was asked about.
        if one != (higher if of_it.compares == "either" else pair[0]):
            return ""
    elif one or other:
        first = one or next(bar for bar in pair if bar != other)
        if one == other or (says == "more") != (first == higher) or not says:
            return ""
    elif says and of_it.compares not in ("either", says):
        return ""
    apart = set()
    if says:
        apart = {where, *(n for n in (where + 1,) if said[n : n + 1] and said[n] in _LOW | _TALL)}
        apart |= {than} & set(range(len(said)))
    elif won:
        apart = {at}
    # «Por 7».
    apart |= {n for n in range(len(said) - 1) if said[n] in ("por", "by") and said[n + 1].isdigit()}
    if said[-2:] in (["de", "diferencia"], ["of", "difference"]):
        apart |= {len(said) - 2, len(said) - 1}
    for name in names:
        start = name.start
        while start and said[start - 1] in _THE | _ON | (_FACING if won else frozenset()):
            start -= 1
        apart |= set(range(start, name.end))
    return " ".join(word for n, word in enumerate(written) if n not in apart)


def last_line(said: Sequence[tuple[bool, str]]) -> Sequence[tuple[bool, str]]:
    """What the tutor said since the student last spoke."""
    start = max((n + 1 for n, (theirs, _) in enumerate(said) if theirs), default=0)
    return said[start:]


def _said_of(chart: _Chart, text: str, kind: str) -> set[str]:
    """The labels, or the groups, that a text names, each by itself: in «Ana
    el lunes y el martes» both days are of Ana."""
    written = _TOKEN.findall(answers.in_digits(text, chart.language)[0])
    words = _words(" ".join(written))
    found, at = set(), 0
    while at < len(words):
        one = chart.one_at(words, written, at)
        if one is not None and kind in one.kinds:
            found |= {getattr(chart.bars[bar], kind) for bar in one.bars}
        at = one.end if one is not None else at + 1
    return found


_HELPS = _set("do does did is are was were has have had")


def _asked_for(
    chart: _Chart, asked: str, earlier: str = "", *, that: frozenset[int] = frozenset()
) -> tuple[frozenset[int], str]:
    """The bars whose value the tutor's last question asks for, and the noun
    it counts, if any. No bar when it asks something else: which is taller,
    how many more, how many in all. ``that`` are those of «esa barra»."""
    nothing: tuple[frozenset[int], str] = frozenset(), ""
    sentences = SENTENCE.findall(asked)
    last = next((n for n in range(len(sentences) - 1, -1, -1) if asking.asks(sentences[n])), None)
    if last is None:
        return nothing
    named, words = _named(chart, sentences[last])
    if named and _OF.union(_BREAKS, _set("y and what about")).issuperset(words):
        # «¿Y la azul?», of the month the question before it was about.
        before, noun = _asked_for(chart, earlier)
        if len(before) != 1:
            return nothing
        return (_alike(chart, named, before) if chart.bars[min(before)].series else named), noun
    question = " ".join(_words(sentences[last]))
    counted = re.search(r"\b(?:cuant[oa]s|how many) ([^\W\d_]+)", question)
    # "How many did the Sun Group get?" counts with no noun.
    noun = counted[1] if counted and counted[1] not in _HELPS else ""
    if (
        _ASKS_FOR_IT.search(question) is None
        or _TOGETHER.search(question)
        or not _NOT_ITS_OWN.isdisjoint(question.split())
        or noun in _NOT_THAT
        or (noun and _CHOSE.search(question) is None and _of_something_else(chart, noun))
    ):
        return nothing
    # «Mira la barra naranja. ¿Hasta qué número llega?»
    near = " ".join(sentences[max(0, last - 1) : last + 1])
    named = named or _named(chart, near)[0]
    if that and _THAT_BAR.search(" ".join(_words(near))):
        written = _TOKEN.findall(answers.in_digits(near, chart.language)[0])
        # «Barra» alone is any of them.
        if not any(one.kinds for one in chart.find(_words(" ".join(written)), written)):
            named = that
    return named, noun


def _named(chart: _Chart, text: str) -> tuple[frozenset[int], list[str]]:
    """The bars that all the names in the text may be, and its other words."""
    written = _TOKEN.findall(answers.in_digits(text, chart.language)[0])
    words = _words(" ".join(written))
    names = chart.find(words, written)
    inside = {at for name in names for at in range(name.start, name.end)}
    bars = frozenset.intersection(*(name.bars for name in names)) if names else frozenset()
    return bars, [word for at, word in enumerate(words) if at not in inside]


def _group_of(chart: _Chart, told: list[str]) -> frozenset[int]:
    """The bars of the only group that the sentence before names."""
    written = _TOKEN.findall(answers.in_digits(" ".join(told), chart.language)[0])
    words = _words(" ".join(written))
    return _of_one_series(chart, words, chart.find(words, written))


def _read(
    chart: _Chart, written: list[str], before_it: frozenset[int] = frozenset()
) -> Iterator[Reading]:
    """The readings of a sentence. ``before_it`` are the bars of the group the
    sentence before was about, when this one names none."""
    written = written[_opening(_words(" ".join(written))) :]
    # «Sí» and «si» are told apart by the accent, before it is taken off.
    raw = [word.lower() for word in written]
    words = [re.sub(r"['’]s$", "", plain(word)) for word in written]
    names = chart.find(words, written)
    inside = {at for name in names for at in range(name.start, name.end)}
    numbers = [at for at, word in enumerate(words) if word[0].isdigit() and at not in inside]
    span = _spans(words, names)
    alone = _of_one_series(chart, words, names)
    if before_it and not any("series" in name.kinds for name in names):
        alone = frozenset() if _ANOTHER.search(" ".join(words)) else before_it
    # The bars the number before this one was given to, before what follows it
    # told them apart, and where that ends: «leyó 4 el lunes y 6 el martes».
    last: tuple[frozenset[int], int] | None = None
    # And those it was given to in the end.
    prior = frozenset[int]()
    for n, at in enumerate(numbers):
        before = next((name for name in reversed(names) if name.end <= at), None)
        after = next((name for name in names if name.start > at), None)
        found = []
        if not _FOR_EACH.isdisjoint(_in_its_clause(words, at)):
            last = None
            continue
        if before is not None and _is_some(chart, words, before):
            before = None
        same_day = before and last and _of_that_day(chart, words, before, at, last[1], prior)
        if before is not None and (how := _leads_to(chart, words, before, at)):
            if not _unsaid(raw, words, before.start, at, at, relative=how == "with"):
                found.append(same_day or before)
        elif before is not None and _listed(words, before, at, last):
            if _counts_it(chart, words, at, True) and not _unsaid(raw, words, at, at, at):
                found.append(before)
        elif before is not None and same_day and words[before.end : at] == [","]:
            # A comma stands for the verb: «juntó 9 latas y el Equipo Luna, 5».
            if _counts_it(chart, words, at, True) and not _unsaid(raw, words, at, at, at):
                found.append(same_day)
        if after is not None and (how := _belongs_to(chart, words, at, after)):
            if not _unsaid(raw, words, at, at, after.start, relative=how == "the"):
                found.append(after)
        if not found and _agreed(words, at) and not _unsaid(raw, words, at, at, at):
            found.append(_Name(at, at, frozenset(range(len(chart.bars))), True, frozenset(), False))
        narrows = after is not None and _narrows(chart, words, at, after)
        if not found and narrows and last and _THEN.issuperset(words[last[1] : at]):
            if _counts_it(chart, words, at, False) and not _unsaid(raw, words, at, at, at):
                found.append(_Name(at, at, last[0], False, frozenset({"series"}), False))
        if not found and narrows and alone and _counts(chart, words[at - 1]):
            # «¿Cuántas juntó el Equipo Sol, si juntó 9 el lunes?»
            if _counts_it(chart, words, at, False) and not _unsaid(raw, words, at, at, at):
                found.append(_Name(at, at, alone, False, frozenset({"series"}), False))
        if not found:
            last = None
            continue
        named, end = found[0].bars, at + 1
        if after is not None and (narrows or len(found) == 2):
            # «La naranja llega a 12 en mayo»: the orange one of May.
            both = named & after.bars
            if both and found[0].kinds.isdisjoint(after.kinds):
                named, end, found = both, after.end, found[:1]
        last, prior = (found[0].bars, end), named
        of_all = Fraction(0)
        if alone and all("series" not in name.kinds for name in found):
            # «El jueves hubo 17», said after a group, is of them all.
            of_all = sum((chart.bars[one].value for one in named), of_all)
            named = named & alone or named
            found = [replace(name, bars=name.bars & alone or name.bars) for name in found]
        if span:
            # «Del lunes al martes»: some of the bars of that series.
            series = {chart.bars[one].series for one in named}
            named = frozenset(one for one, bar in enumerate(chart.bars) if bar.series in series)
        start, stop = _part(raw, at)
        near = words[
            max(start, numbers[n - 1] + 1 if n else 0) : min(
                stop, numbers[n + 1] if n + 1 < len(numbers) else stop
            )
        ]
        together = span or any(
            _TOGETHER.search(" ".join(part)) is not None
            for part in ((words[start:stop], near) if len(named) > 1 else (near,))
        )
        right = any(
            _so(chart, bars, words[at], together=together)
            for bars in (named, *(name.bars for name in found[1:]))
        ) or (of_all > 0 and words[at] == _written(of_all))
        own = _is_of_the_chart(chart, words, at, found[0])
        yield Reading(tuple(chart.bars[one] for one in sorted(named)), words[at], right, own)


def _is_of_the_chart(chart: _Chart, words: list[str], at: int, name: _Name) -> bool:
    """Whether a number is spoken of as one of those the chart has, and a bar
    does have it: «el 9 es del martes», «y el 7 del miércoles», «la página 3 es el
    7». Not how high a bar gets («llega hasta el 7»), nor «ahora el 9 es…»."""
    if not at or words[at - 1] not in _THIS_NUMBER:
        return False
    if words[at] not in {_written(bar.value) for bar in chart.bars}:
        return False
    if not _NOW.isdisjoint(words[_clause(words, at) : at]):
        return False
    before = words[at - 2] if at > 1 else ""
    if name.start > at:
        return before not in _HEIGHT | _set("a al hasta to up at")
    # «El miércoles es el 7» may be a date.
    return not name.calendar and before in _set("es era is was")


def _in_its_clause(words: list[str], at: int) -> list[str]:
    """The words of the clause that ``at`` is in, up to the next one."""
    end = next((n for n in range(at, len(words)) if words[n] in _BREAKS), len(words))
    return words[_clause(words, at) : end]


def _is_some(chart: _Chart, words: list[str], name: _Name) -> bool:
    """Whether a group is named for one or some of it: «un niño», «2 niñas»,
    «uno de los niños», or «el niño» where the bar is of «Niños»."""
    if name.drawn:
        return False
    said = words[name.start]
    before = words[max(0, name.start - 3) : name.start]
    if before[-1:] and (before[-1] in _SOME_OF or before[-1][0].isdigit()):
        return True
    if before[-2:-1] and before[-2] in ("de", "of") and len(before) == 3:
        if before[0] in _SOME_OF or before[0][0].isdigit():
            return True
    return said in _PEOPLE and (said,) not in chart.names


def _part(raw: list[str], at: int) -> tuple[int, int]:
    """Where the part of a sentence that ``at`` is in begins and ends: what is
    told or supposed, apart from the question it goes with and from what it
    comes to. «Juntó 9 el lunes y 5 el martes, ¿cuántas en total?» asks for a
    total, and tells none."""
    starts = {0, *(n for n, word in enumerate(raw) if word == "¿")}
    asks = [n for n, word in enumerate(raw) if word in _ASKS_WHAT]
    # «¿Cuántas en total, si juntó 9 el lunes?»
    starts |= {n for n, word in enumerate(raw) if asks and n > asks[0] and word in _CONDITION}
    # «Juntó 9 el lunes y 5 el martes, o sea 14 en total.»
    starts |= {n for n, word in enumerate(raw) if n and word in _COMES_TO}
    if "?" in raw and "¿" not in raw:
        starts |= {max((c for c in range(n) if raw[c] == ","), default=0) for n in asks}
    ends = [*sorted(starts)[1:], len(raw)]
    return next((start, end) for start, end in zip(sorted(starts), ends, strict=True) if at < end)


def _of_one_series(chart: _Chart, words: list[str], names: list[_Name]) -> frozenset[int]:
    """The bars of the only series a sentence names, said once for all its
    numbers: «el Equipo Sol juntó 9 el lunes y el martes juntó 5». None when it
    names another, or says «el otro», «los dos» or «más que el Equipo Sol»."""
    of_it = [name for name in names if "series" in name.kinds]
    series = {chart.bars[at].series for name in of_it for at in name.bars}
    if len(series) != 1 or _ANOTHER.search(" ".join(words)):
        return frozenset()
    if any(not _AGAINST.isdisjoint(words[max(0, one.start - 2) : one.start]) for one in of_it):
        return frozenset()
    return frozenset(at for at, bar in enumerate(chart.bars) if bar.series in series)


def _of_that_day(
    chart: _Chart, words: list[str], name: _Name, at: int, end: int, prior: frozenset[int]
) -> _Name | None:
    """A group whose number comes right after another one, as the bar of the same day: «el
    martes el Equipo Sol juntó 9 latas y el Equipo Luna juntó 5». The number before was told
    of the bars ``prior``, and up to ``end``. None when it is not plain which day that was."""
    between, after = words[end : name.start], words[at + 1 :]
    for part in (between, after):
        if part and (_one(part[0]) in chart.title or part[0] in _VOTES):
            del part[0]
    # «9 el lunes, 5 el martes»: of the day after it.
    ends = not after or after[0] in _BREAKS | {"y", "and"}
    if not ends or not (_AND | _ON | _set("; : pero but mientras while que")).issuperset(between):
        return None
    if "label" in name.kinds:
        return name
    days = {chart.bars[one].label for one in prior}
    theirs = frozenset(one for one in name.bars if chart.bars[one].label in days)
    return replace(name, bars=theirs) if name.kinds and len(days) == 1 and theirs else None


def _listed(
    words: list[str], name: _Name, at: int, last: tuple[frozenset[int], int] | None
) -> bool:
    """Whether a number right after a label is its own in a list, and no date:
    «el lunes juntó 9 y el martes 5», «Equipo Sol: lunes 9, martes 5»."""
    if name.end != at or name.kinds != {"label"} or words[at + 1 : at + 2] == ["de"]:
        return False
    start = name.start
    while start and words[start - 1] in _ON:
        start -= 1
    if words[max(0, start - 1) : start] == [":"]:
        return True
    return last is not None and (_AND | _ON).issuperset(words[last[1] : name.start])


def _spans(words: list[str], names: list[_Name]) -> bool:
    """Whether the sentence goes over several labels: «del lunes al martes»,
    «hasta el martes»."""
    labels = [name for name in names if "label" in name.kinds]
    return any(
        not _UP_TO.isdisjoint(words[max(0, name.start - 2) : name.start])
        or any(
            words[name.end : name.end + 1] and words[name.end] in _TO
            for other in labels
            if 0 < other.start - name.end < 4
        )
        for name in labels
    )


def _narrows(chart: _Chart, words: list[str], at: int, after: _Name) -> bool:
    """Whether the name after a number says which bar it is of, with nothing
    between but what is counted: «llega a 7 el lunes», «7 libros en mayo»."""
    gap = words[at + 1 : after.start]
    if gap and (_one(gap[0]) in chart.title or gap[0] in _VOTES):
        gap = gap[1:]
    return _ON.issuperset(gap)


def _so(chart: _Chart, named: frozenset[int], number: str, *, together: bool) -> bool:
    """Whether a bar a name may be has that number, or all of them add up to
    it; ``together``, also what the chart gives by adding some of them, or by
    comparing two bars or two totals."""
    values = [chart.bars[at].value for at in named]
    allowed = {*values, sum(values, Fraction(0))}
    if together:
        some = {Fraction(0)}
        for value in values:
            some |= {one + value for one in some}
        allowed |= some - {Fraction(0)}
        groups = [
            [
                [bar.value for bar in chart.bars if getattr(bar, kind) == name]
                for name in dict.fromkeys(getattr(bar, kind) for bar in chart.bars)
            ]
            for kind in ("label", "series")
        ]
        for alike in groups:
            pairs = [pair for group in alike for pair in combinations(group, 2)]
            totals = [sum(group, Fraction(0)) for group in alike]
            allowed |= {one + other for one, other in pairs} | {*totals, sum(totals, Fraction(0))}
            allowed |= {abs(one - other) for one, other in (*pairs, *combinations(totals, 2))}
    # A sentence is cut at the point of its number: «llega a 2.» of 2.5 or 2.000.
    allowed |= {Fraction(value // 1) for value in allowed} | {
        Fraction(value // 1000) for value in allowed if value >= 1000
    }
    said = {Fraction(number.replace(",", "."))} if number.count(".") + number.count(",") < 2 else ()
    whole = Fraction(re.sub(r"\D", "", number))
    return not allowed.isdisjoint({*said, whole})


def _counts_it(chart: _Chart, words: list[str], at: int, drawn: bool) -> bool:
    """Whether the number at ``at`` counts what the chart does: with the word
    after it, which may be of something else («25 alumnos»)."""
    after = words[at + 1] if at + 1 < len(words) else ""
    if after in _NOT_THAT or after[:1].isdigit():
        return False
    for word in words[at + 1 : at + 6]:
        if word in _OVER:
            return False
        if word in _BREAKS or word in _AND or word in _WHY:
            break
    if after in ("y", "and") and words[at + 2 : at + 3] in (["medio"], ["media"], ["1"]):
        return False
    if after[:1].isalpha() and (_one(after) in chart.title or after in _VOTES):
        return True
    if after == "de" and not (_NOT_THAT | {"cada"}).isdisjoint(words[at + 2 : at + 3]):
        return False
    if after[:1].isalpha() and after not in _GOES_ON:
        return drawn or not chart.title
    # «El Salón A tiene 25 alumnos y el B, 22»: of what the one before counts.
    return drawn or not any(
        words[n][0].isdigit() and _of_something_else(chart, words[n + 1]) for n in range(at)
    )


def _of_something_else(chart: _Chart, word: str) -> bool:
    known = _GOES_ON | _SIGNS_AFTER | _AND | _VOTES | _COUNTS | _SMALL | _JOINS
    return (
        (bool(chart.title) or word in _NOT_THAT)
        and word[0].isalpha()
        and word not in known
        and _one(word) not in chart.title
        and not any(_one(word) == _one(part) for name in chart.names for part in name)
    )


def _counts(chart: _Chart, word: str) -> bool:
    """Whether a verb is of what the chart counts: «leyó», or «compró» under
    «Panes comprados»."""
    return word in _COUNTS or _titled(chart, word)


def _titled(chart: _Chart, verb: str) -> bool:
    return len(verb) > 3 and any(verb[:4] == word[:4] for word in chart.title if len(word) > 3)


def _leads_to(chart: _Chart, words: list[str], name: _Name, at: int) -> str:
    """How a name leads to the number after it: "with" when it only tells the
    bar apart («el Salón A con 7»), "is" when it says it, "" when it does not."""
    gap = words[name.end : at]
    # «La manzana, con 8», «la del Salón A, la naranja, llega a 4».
    apart = gap[1:2] and (gap[1] in ("con", "with") or "," in words[name.start : name.end])
    if gap[:1] == [","] and apart:
        gap = gap[1:]
    # «4 del A más 2 del B son 6».
    if _EQUALS.issuperset(gap) and gap and not _SIGNS.isdisjoint(words[: name.start]):
        return ""
    if name.drawn and gap[:1] == ["mas"] and len(gap) > 1:
        # «La barra más alta»: any of them.
        gap = gap[2:]
    if len(gap) > 7 or (not gap and name.calendar):
        return ""
    # "On Monday it got 9."
    others = [word for word in gap if word not in _SMALL and word not in ("it", "they")]
    if len(others) > 1 or not all(_counts(chart, word) for word in others):
        return ""
    # «La barra 2» is the second one.
    if words[name.end - 1] in _BAR and _set("numero number").issuperset(gap):
        return ""
    if not _counts_it(chart, words, at, name.drawn or not _HEIGHT.isdisjoint(gap)):
        return ""
    # «Ana tiene 8 canicas», over a chart that does not say what it counts, may
    # be a problem about somebody else.
    noun = "".join(words[at + 1 : at + 2])
    theirs = {_one(part) for of_it in chart.names for part in of_it}
    if (
        not chart.title
        and name.kinds == {"label"}
        and name.end - name.start == 1
        and noun.isalpha()
        and noun not in _GOES_ON | _VOTES
        and _one(noun) not in theirs
    ):
        return ""
    # «El Salón A leyó el 7 de abril» is a date.
    if words[at - 1] == "el" and words[at + 1 : at + 2] == ["de"]:
        return ""
    return "with" if gap[:1] and gap[0] in ("con", "with", "que", "that", "which") else "is"


def _belongs_to(chart: _Chart, words: list[str], at: int, name: _Name) -> str:
    """How a number belongs to the name after it: "the" when it is told as the
    bar's own («los 7 del Salón A»), "some" when it may be a part, "" when it does not."""
    before, gap = words[max(0, at - 1) : at], words[at + 1 : name.start]
    if not gap and name.kinds == {"label", "series"}:
        # «12 niñas en abril».
        return "" if not _BEFORE_A_COUNT.isdisjoint(before) else "some"
    if not gap and name.kinds == {"label"}:
        # «Se vendieron 14 uvas», and not «tienes 3 uvas».
        verb, ends = "".join(before), words[name.end : name.end + 1]
        told = _titled(chart, verb) or (
            words[max(0, at - 2) : at - 1] == ["se"] and verb in _COUNTS - _EATS
        )
        whole = not ends or ends[0] in _BREAKS | _AND
        return "some" if told and whole and _counts_it(chart, words, at, True) else ""
    if _is_the_one_of(chart, words, at, name):
        return "some"
    if not _BEFORE_A_COUNT.isdisjoint(before) or words[max(0, at - 2) : at] in (
        ["a", "las"],
        ["mas", "de"],
        ["menos", "de"],
        ["more", "than"],
        ["less", "than"],
    ):
        return ""
    counted = bool(gap) and gap[0] not in _JOINS | _HEIGHT | _set("que that which es tiene")
    if not _counts_it(chart, words, at, name.drawn if counted else True):
        return ""
    rest = gap[1:] if counted else gap
    while rest and rest[-1] in _OF - _JOINS:
        rest = rest[:-1]
    the = before in (["los"], ["las"], ["the"], ["esos"], ["esas"], ["those"])
    if len(rest) == 1 and rest[0] in _JOINS:
        if not counted and rest[0] == "de" and name.calendar:
            return ""
        # «2 libros del Salón A son de cuentos»: some of them.
        if words[name.end : name.end + 1] and words[name.end] in _set("son eran are were se"):
            return ""
        return "the" if the else "some"
    if len(rest) == 1 and rest[0] in _HEIGHT | {"tiene"}:
        # «A 7 llega la barra naranja».
        return "the"
    if len(rest) == 2 and rest[0] in ("que", "that", "which") and _counts(chart, rest[1]):
        # «Los 7 que leyó el Salón A».
        return "the"
    return ""


def _is_the_one_of(chart: _Chart, words: list[str], at: int, name: _Name) -> bool:
    """Whether a number is told to be of the bar after it, or there to be so many
    in it: «el 9 es del martes», "the 9 is Tuesday's", «son 9 el martes». Not «el
    9 es martes», which may be a date, nor «2 son del Salón A», some of them."""
    before, gap = words[_clause(words, at) : at], words[at + 1 : name.start]
    if not _counts_it(chart, words, at, True) or _is_some(chart, words, name):
        return False
    noun = bool(gap) and (_one(gap[0]) in chart.title or gap[0] in _VOTES)
    if before and before[-1] in _THERE_ARE and (_YES | {"there"}).issuperset(before[:-1]):
        return "label" in name.kinds and bool(gap[noun:]) and _ON.issuperset(gap[noun:])
    if before and before[-1] not in _THE_NUMBER | _OPENS_IT:
        return False
    verb, rest = gap[noun : noun + 1], gap[noun + 1 :]
    while rest and rest[0] in _ONLY:
        rest = rest[1:]
    if rest and verb[0] in _GOES_WITH and rest[0] in ("a", "al", "to", "with"):
        rest = rest[1:] or ["del"]
    if not _ON.issuperset(rest) or (not rest and name.calendar and chart.language != "en"):
        return False
    the = bool(before) and before[-1] in _THE_NUMBER
    if verb and verb[0] in _IS_OF:
        return not noun and (the or words[at] != "1")
    return bool(verb) and verb[0] in _ARE_OF and the


def _agreed(words: list[str], at: int) -> bool:
    """Whether the number is how high something goes, with nothing named but a
    yes before it: «Sí, llega a 7», "Right, it goes up to 7"."""
    said = [word for word in words[:at] if word not in _BREAKS]
    height = next((n for n, word in enumerate(said) if word in _HEIGHT), None)
    if height is None or not _AGREES.issuperset(said[:height]) or _YES.isdisjoint(said[:height]):
        return False
    rest = said[height + 1 :]
    return bool(rest) and rest[-1] in _set("a hasta to el") and _SMALL.issuperset(rest)


def _clause(words: list[str], at: int) -> int:
    """Where the clause that ``at`` is in begins."""
    return next((n + 1 for n in range(at - 1, -1, -1) if words[n] in _BREAKS), 0)


def _unsaid(
    raw: list[str], words: list[str], start: int, number: int, end: int, *, relative: bool = False
) -> bool:
    """Whether what joins the name and the number, from ``start`` to ``end``,
    does not say it is so. ``relative`` when it takes it for so even in a
    question: «¿cuántos más que el Salón A, con 7?»."""
    first = _clause(words, start)
    until = max(number, end)
    clause = " ".join(words[first:until])
    if _DENIED.search(" ".join(raw[first:until])):
        return True
    if _REPORTED.search(_TAKEN.sub(" ", clause)) or _SUPPOSED.search(" ".join(words[:until])):
        return True
    if _DRAWS.search(clause) or (end > number and not relative and _WORKS.search(clause)):
        return True
    premise = False
    for at in range(first, until):
        if raw[at] in _CONDITION:
            opens = at == 0 or words[at - 1] in _OPENS_ONE
            if not opens or (raw[at] == "if" and not _WAS.isdisjoint(words[at:until])):
                return True
            premise = True
    asked = _question(words, number)
    if asked is None or premise or relative:
        return False
    return _SHOWN_SO.search(" ".join(words[asked:number])) is None


def _question(words: list[str], at: int) -> int | None:
    """Where the question that ``at`` is asked in begins, None when it is told:
    in «el Salón A leyó 7, ¿cuántos más leyó?» and "Class A read 7, right?"."""
    for n in range(at - 1, -1, -1):
        if words[n] == "?":
            break
        if words[n] == "¿":
            return n + 1
    if "¿" in words or "?" not in words[at:]:
        return None
    end = words.index("?", at)
    comma = max((n for n in range(end) if words[n] == ","), default=-1)
    first = next((n for n in range(end) if words[n][:1].isalpha()), 0)
    if at > comma:
        return comma + 1
    return first if words[first] in _ASKS else None


# --- whether the bars are still what is spoken of ----------------------------------

_GRAPH = _set("grafico grafica graficos graficas barras chart graph")
# All that a question of a bar's value says, beside the names of the chart, its
# title and what it counts. Any other word may ask for something else.
_ASKING = (
    _BAR
    | _GRAPH
    | _OF
    | _AND
    | _HEIGHT
    | _SMALL
    | _COUNTS
    | _VOTES
    | _YES
    | _set("on they cuentame")
    | _set(
        "cuanto cuanta cuantos cuantas donde cual cuales numero numeros valor altura cantidad dice "
        "dicen marca marcan vale valen representa indica indican hubo habia aqui ahi alla esa "
        "ese esta este esto eso entonces a ver dime decir decirme puedes podrias me te lo le nos "
        "sabes crees ves lees leer mira miras observas segun tu usted alta alto baja bajo larga "
        "corta grande mayor menor color colores raya linea eje arriba abajo una un su sus sube "
        "mas menos que quien total junto juntos juntas suma diferencia falta faltan alcanzar para "
        "how many much high tall far long what which where who does do did is are was were the "
        "value height amount number can could you tell me say see think look read according to "
        "there it its this that so then up reach show shows stand stands for more less fewer than "
        "total both together difference taller shorter highest lowest bar color colour please "
        "por favor ? ¿ , . ! ¡ : ; … ( ) ' \" - 's s"
    )
) - _ENDS
# What a number of the drawing itself is of, and one that only orders the talk.
_OF_THE_SCALE = re.compile(
    r"\b(?:ray\w*|cuadr\w*|line\w*|marc\w*|escala\w*|ejes?|axis|scale\w*|grid|marks?|squares?"
    r"|de \d+ en \d+|by \d+s|(?:in|by) (?:steps|jumps))\b"
)
_PARTS = (
    _GRAPH
    | _BAR
    | _set(
        "color colores colour colours colors grupo grupos series groups partes parts "
        "numeros numbers minuto minutos segundos minutes seconds pregunta preguntas ejercicios "
        "questions exercises dia dias mes meses day days month months"
    )
)
_IN_ORDER = _set(
    "pregunta paso ejercicio parte grado problema pagina question step exercise part grade problem "
    "page"
)
# Amounts said with no number: «uno más», «el doble», «otro libro».
_UNTOLD = re.compile(
    r"\b(?:un|una|uno|otr[oa]s?|algun[oa]s?|vari[oa]s|un[oa]s|one|another|some|a few|several)"
    r" (?!(?:poc|poquit|vez|veces|pregunt|barra|ejercici|cosa|grafic|paso|minut|moment|question"
    r"|bar|time|thing|step|look)\w*\b)(?:\w+ ){0,2}?(?:mas|menos|more|less|fewer)\b"
    r"(?! (?:que|than)\b)"
    r"|(?<!barra )(?<!barras )(?<!grafico )(?<!grafica )"
    r"\b(?:doble|triple|mitad|half|twice|double)\b(?! (?:que|than|as|bar|chart)\b)"
)
# «¡Una más!», «Vamos con otra más»: of the talk, and of no bar.
_ONE_MORE = re.compile(
    r"\W*(?:(?:y|and|ahora|vamos|probemos|hagamos|veamos|let|us|s|do|con|a|por|now)\W+)*"
    r"(?:una|otra|one) (?:mas|more)\W*"
)
_BY_NOW = re.compile(
    r"\b(?:ahora|ya|now) (?:\w+ ){0,3}?(?:tiene|tienen|hay|lleva|llevan|queda|quedan|has|have)\b"
    r"(?! (?:que|to)\b)"
)


# How the tutor announces what it asks next, which tells of no bar: «ahora una un
# poco más difícil», «un reto de dos pasos», "now a slightly harder one".
_NEW_ONE = _set(
    "dificil dificiles facil faciles largo larga corto corta retador retadora complicado "
    "complicada interesante divertido divertida reto desafio problema pregunta ejercicio paso "
    "pasos suma sumas resta restas operacion operaciones hard harder easy easier difficult tricky "
    "trickier challenging long longer short shorter fun challenge problem question exercise step "
    "steps sum sums"
)
_ANNOUNCING = _NEW_ONE | _set(
    "ahora y a ver vamos va aqui viene sigue siguiente toca te nos con por para de del el la un "
    "una otro otra poco poquito algo mas menos muy bien nuevo nueva ultimo ultima probemos hagamos "
    "veamos intentemos pasemos sigamos listo lista dia dias mes meses excelente perfecto genial "
    "now here is comes next let us s try a an one another bit little slightly more less new last "
    "with for of and the this time ready ok okay good great day days month months , . ! ¡ … -"
)


def _announces(words: list[str]) -> bool:
    """Whether these words only say what comes next, and how hard it is."""
    said = [word for word in words if word != "-"]
    return not _NEW_ONE.isdisjoint(said) and all(
        word in _ANNOUNCING
        if not word[0].isdigit()
        else said[at + 1 : at + 2] and said[at + 1] in _PARTS | _NEW_ONE
        for at, word in enumerate(said)
    )


def _opening(words: list[str]) -> int:
    """Where what a sentence tells begins, after what only announces it."""
    end = words.index(":") if ":" in words else 0
    return end + 1 if end and _announces(words[:end]) else 0


def _pieces(text: str) -> list[str]:
    """The sentences of a text, each question apart from what it supposes."""
    pieces = (piece for one in SENTENCE.findall(text) for piece in re.split("(?=¿)", one))
    return [piece for piece in pieces if piece.strip()]


def _goes_on(
    chart: _Chart,
    text: str,
    given: Set[str] = frozenset(),
    *,
    just: _Just = _NOTHING,
) -> bool:
    """Whether the tutor's words tell of an amount that the bars do not
    explain, whatever happened to it: «donó 2», «le quitaron el doble». Not one
    given to a bar, one of the scale or of the drawing, a comparison («2 más
    que el Salón B») nor a sum worked out («4 más 2 son 6»). ``given`` are the
    numbers being read now, which may have been said alone before, and ``just``
    what was asked right before: «se ve que juntó siete» says it again."""
    has = _written(just.bars[0].value) if len(just.bars) == 1 else ""
    days = {bar.label for bar in just.bars}
    for piece in _pieces(text):
        written = _TOKEN.findall(answers.in_digits(piece, chart.language)[0])
        words = _words(" ".join(written))
        if _announces(words):
            continue
        opening = _opening(words)
        written, words = written[opening:], words[opening:]
        names = chart.find(words, written)
        inside = {at for name in names for at in range(name.start, name.end)}
        plain_text = " ".join(words)
        if just.apart and _tells_by_how_many(chart, " ".join(written), just, just.apart):
            continue
        if _BY_NOW.search(plain_text) or (
            "?" not in piece
            and _ONE_MORE.fullmatch(plain_text) is None
            and _UNTOLD.search(plain_text)
        ):
            return True
        # A value the bar does not have is no reading of it: «juntó 2 más tarde».
        read = list(_read(chart, written))
        days = _said_of(chart, piece, "label") or days
        # «5 el martes, y el miércoles 5»: once right, and once not.
        explained = {one.said for one in read if one.right} - {
            one.said for one in read if not one.right or _is_of_another_day(one, days)
        } | given
        if len(read) > 1 and all(one.said.isdigit() for one in read):
            # Nor is what the numbers given come to: «9 y 5, 14 en total».
            explained.add(str(sum(int(one.said) for one in read)))
        explained |= _of_all_of_it(chart, words, inside)
        if has and all(_says_it_again(chart, word, just.asked) for word in words):
            explained.add(has)
        if _tells_them(chart, piece, words, names, just, read):
            continue
        numbers = [
            at
            for at, word in enumerate(words)
            if word[0].isdigit() and at not in inside and word not in explained
        ]
        more = not _MORE_OR_LESS.isdisjoint(words)
        if not numbers or (_OF_THE_SCALE.search(plain_text) and not more):
            continue
        if _only_works_out(chart, words):
            continue
        for at in numbers:
            after = words[at + 1 : at + 5]
            compared = any(
                after[n] in _MORE_OR_LESS and after[n + 1] in ("que", "than")
                for n in range(len(after) - 1)
            )
            ordered = words[at - 1 : at] and words[at - 1] in _IN_ORDER
            if not compared and not ordered and _counted(chart, after) not in _PARTS:
                return True
    return False


def _is_of_another_day(one: Reading, days: Set[str]) -> bool:
    """Whether a number told of a group with no day is of another one than the only day
    spoken of, in ``days``: of Tuesday, «el Equipo Luna juntó 7», which it has on Thursday."""
    its_own = {_written(bar.value) for bar in one.bars if bar.label in days}
    others = {_written(bar.value) for bar in one.bars if bar.label not in days}
    return len(days) == len(its_own) == 1 and one.said in others - its_own


_SAYS_AGAIN = (
    (_SMALL - _set("tambien also ya to up"))
    | _GRAPH
    | _BAR
    | _YES
    | _set("asi eso esa ese it they that this we you i see sees ve ves ven vemos veo dice says muy")
    | _set("la los las un una very right ! ¡ . , : ;")
)


def _says_it_again(chart: _Chart, word: str, asked: str) -> bool:
    """Whether a word may be of a sentence that only says again what a bar has, which
    was ``asked`` so: «vendió siete» is another story over what they collected."""
    return (
        word[0].isdigit()
        or word in _SAYS_AGAIN
        or _titled(chart, word)
        or (word in _COUNTS and word in _words(asked))
        or _one(word) in chart.title
    )


# What a sentence says that tells bars with their numbers, beside the verb of what the
# chart counts. No other word: «perdió», «les regalaron», «luego» tell a story.
_TELLS = (
    _SAYS_AGAIN
    | _ON
    | _AND - _set("o or")
    | _AMONG
    | _set("porque asi que entonces because so decir igual sumaste hecho they great good")
    | _set("genial total suman suma sumas sumamos sumando sumar add adds sum all altogether")
    | _set("juntos juntas ambos ambas both together")
)
# «Ocho tapas más 5 dan 13», «llega a 8»: not «juntaron 5 más», «el Grupo Sol da 5 al
# Grupo Mar» nor «llegaron 5».
_GOES = _set("llega llegan llego llegaron goes go went comes come came gets get a al hasta up to")
_MAKES = r"(?:da|dan|hace|hacen|makes?|equals)"
_WORKED_OUT = re.compile(
    rf"(?<=\d)( [^\W\d_]+)? (?:(?:mas|plus|\+) (?=\d)|(?:te )?{_MAKES}\b)"
    rf"|\b(?:eso|that|suma|sum|total) {_MAKES}\b|\bo sea\b"
    r"|\b(?:llega[nr]?|llego|llegaron|go(?:es)?|went|comes?|came|gets?|adds? up)"
    r" (?:a|al|hasta|up|to)\b"
)


def _tells_them(
    chart: _Chart,
    text: str,
    words: list[str],
    names: list[_Name],
    just: _Just,
    read: Sequence[Reading],
) -> bool:
    """Whether a sentence only tells the bars it names, or those just asked for, with
    the numbers they have and what they come to: «el martes también suman 13, porque 8
    más 5 da 13», «¡sí! 13 en total». Not with a number that is none of theirs, nor with
    a word of anything else."""
    labels, groups = (_said_of(chart, text, kind) for kind in ("label", "series"))
    about, span = just.bars, _spans(words, names)
    if not labels and not groups:
        if len(about) < 2:
            return False
    elif not (span and labels <= {bar.label for bar in about}):
        about = _those(chart, labels or {bar.label for bar in about}, groups)
    for one in read:
        # «Los dos grupos juntaron 13», of the day just asked for.
        theirs = [bar.value for bar in one.bars if bar in about]
        if not one.right and one.said != _written(sum(theirs, Fraction(0))):
            return False
    inside = {at for name in names for at in range(name.start, name.end)}
    sides = {str(len({bar.series for bar in of_them})) for of_them in (chart.bars, about)}
    # «Los dos suman 13», «los dos grupos», and not «las dos tapas».
    inside |= {
        at
        for at in range(1, len(words))
        if words[at - 1] in _THOSE
        and answers.in_digits(words[at], chart.language)[0] in sides
        and _one("".join(words[at + 1 : at + 2])) not in chart.title
    }
    rest = " ".join(word for at, word in enumerate(words) if at not in inside)
    known = _A_GROUP.union(*(_words(bar.series) for bar in chart.bars))
    return all(
        # «De lunes a viernes».
        (word not in _GOES or (span and word in _TO))
        and (
            word in _TELLS | _TO
            or _says_it_again(chart, word, just.asked)
            or _one(word) in known
            # «También juntaron 13» may be 13 more.
            or (word in ("tambien", "also", "too") and bool(labels or groups))
        )
        for word in _WORKED_OUT.sub(r" \1 ", rest).split()
    ) and _are_theirs(chart, words, names, about, inside)


def _are_theirs(
    chart: _Chart,
    words: list[str],
    names: list[_Name],
    about: tuple[Bar, ...],
    inside: Set[int],
) -> bool:
    """Whether the numbers of a sentence, but for those ``inside`` a name, are what
    the bars come to, or all of theirs with it: «13, porque 8 más 5 son 13». Not «5 de
    las 13», nor one that is not of the bar named right before it."""
    in_all = sum((bar.value for bar in about), Fraction(0))
    parts = {*(bar.value for bar in about), *_part_by_part(about)} - {in_all}
    by_label = {
        sum((bar.value for bar in about if bar.label == label), Fraction(0))
        for label in {bar.label for bar in about}
    }
    told = [at for at, word in enumerate(words) if word[0].isdigit() and at not in inside]
    if len(told) == 1:
        # «El miércoles suman 11, igual que el jueves.»
        alike = by_label if len(by_label) == 1 else set()
        return words[told[0]] in {_written(number) for number in {in_all, *alike}}
    so_far, added = Fraction(0), 0
    for at in told:
        number = next((one for one in {in_all, so_far, *parts} if _written(one) == words[at]), None)
        name = next((one for one in reversed(names) if one.kinds and one.end <= at), None)
        if name is not None and (_SMALL | {","}).issuperset(words[name.end : at]):
            theirs = [bar.value for bar in about if chart.bars.index(bar) in name.bars]
            if number not in {*theirs, sum(theirs, Fraction(0))}:
                return False
        if number in parts and not (added > 1 and number == so_far):
            so_far, added = so_far + number, added + 1
        elif number != in_all and not (added > 1 and number == so_far):
            return False
    return so_far in (0, in_all)


# What a sentence says that tells a difference again, beside the verb it was asked with.
# No other word, as with ``_TELLS``: «luego», «también», «y juntó 3 más» tell a story.
_TELLS_APART = (
    (_SAYS_AGAIN - _set("con with they we you i"))
    | (_ON | _THAN | _AMONG | _DIFFERENCE | _WINS | _LOSES)
    | (_TALL | _LOW)
    | _set("mas menos more less fewer por by le there a , great good genial")
)
_BOTH = _set("dos two ambos ambas both")
_SO = re.compile(r"[:;]|\b(?:as[ií] que|entonces|o sea|porque|because|so)\b", re.IGNORECASE)


def _tells_by_how_many(chart: _Chart, text: str, just: _Just, of_it: Sought) -> bool:
    """Whether a sentence only says again the difference just asked for, ``of_it``, and how
    it is worked out: «3 tapas más, porque 8 menos 5 es 3», «la diferencia es 3», «ganó por
    3». Not with another number, nor of other bars, nor when the lower one has more."""
    if of_it.worth is None:
        return False
    low, high = sorted(bar.value for bar in of_it.bars)
    both, apart = sorted([_written(low), _written(high)]), _written(of_it.worth)
    noun = r"(?: [^\W\d_]+)?"
    a, b = (re.escape(_written(one)) + noun for one in (low, high))
    text, worked = re.subn(
        rf"\b(?:{b} (?:menos|minus|[-−–]) {a} (?:son|es|is|are|=|{_MAKES}) {re.escape(apart)}"
        rf"|de[l]? {a} al? {b} (?:hay|van) {re.escape(apart)}"
        rf"|from {a} to {b} (?:is|there are) {re.escape(apart)})\b",
        " ",
        re.sub(r"(?<=\bthe )2\b", "two", text),
        flags=re.IGNORECASE,
    )
    if apart == "1":
        # «Una tapa más.»
        text = re.sub(rf"(?i)\b(?:una?|one)(?={noun} (?:más|mas|menos|more|fewer)\b)", "1", text)
    for part in _SO.split(text):
        written = _TOKEN.findall(part)
        words = _words(" ".join(written))
        names = chart.find(words, written)
        inside = {at for name in names for at in range(name.start, name.end)}
        numbers = [word for at, word in enumerate(words) if word[0].isdigit() and at not in inside]
        rest = [word for at, word in enumerate(words) if at not in inside]
        if numbers == [apart]:
            if not _is_by_how_many(chart, part, rest, names, just, of_it):
                return False
            worked += 1
        elif sorted(numbers) == both:
            # «El Equipo Sol juntó 8 y el Equipo Luna 5, así que juntó 3 más.»
            if not _tells_them(chart, part, words, names, just, list(_read(chart, written))):
                return False
        elif numbers or not all(
            word in _YES | _BREAKS | _MORE_OR_LESS or _one(word) in chart.title for word in words
        ):
            return False
    return worked > 0


def _is_by_how_many(
    chart: _Chart, text: str, rest: list[str], names: list[_Name], just: _Just, of_it: Sought
) -> bool:
    """Whether the only number of a text is told as that difference, and of those bars.
    ``rest`` are its words but for the ``names``."""
    pair = {chart.bars.index(bar) for bar in of_it.bars}
    known = _A_GROUP.union(*(_words(bar.series) for bar in chart.bars))
    between, said = not _DIFFERENCE.isdisjoint(rest), _words(just.asked)
    if (
        any(name.bars.isdisjoint(pair) for name in names)
        or _says_another(chart, text, "", of_it)
        or not all(
            word in _TELLS_APART
            or _says_it_again(chart, word, just.asked)
            or _one(word) in known
            or (between and word in _AND | _BOTH)
            for word in rest
        )
        # «Juntaron 3 más», when what one of them did was asked.
        or any(word[-1] == "n" and _counts(chart, word) and word not in said for word in rest)
    ):
        return False
    won, says = _won(rest)[0], _more_or_fewer(rest)[0]
    if between and not won:
        return not says
    # «Ganó por 3», and not «perdió 3» nor «perdió por 3 más».
    by = _BY_A_NUMBER.search(" ".join(rest)) is not None
    told = by and says in ("", won) if won else by or bool(says)
    return told and bool(_how_many_more(chart, text, of_it))


_SO_MANY = _THERE_ARE | _set("los las estos estas esos esas the these those all")


def _of_all_of_it(chart: _Chart, words: list[str], inside: Set[int]) -> set[str]:
    """The numbers of a sentence that are of the whole chart: its values one by
    one («4 + 7 + 9»), their total («en total son 20») and how many bars it has
    («son 3 páginas»)."""
    values = [_written(bar.value) for bar in chart.bars]
    of_one = [
        sorted(_written(bar.value) for bar in chart.bars if bar.series == series)
        for series in {bar.series for bar in chart.bars}
    ]
    total = _written(sum((bar.value for bar in chart.bars), Fraction(0)))
    said = [word for at, word in enumerate(words) if word[0].isdigit() and at not in inside]
    found = set()
    if len(values) > 2 and sorted(word for word in said if word != total) == sorted(values):
        found |= {*values, total}
    elif len(said) > 2 and sorted(said) in of_one:
        # Those of one group: «el Equipo Sol juntó 4, 7 y 9».
        found |= set(said)
    elif _TOGETHER.search(" ".join(words)):
        found.add(total)
    for kind in ("label", "series"):
        names = {tuple(_words(getattr(bar, kind))) for bar in chart.bars}
        shared = set.intersection(*map(set, names))
        many = {f"{noun}{ending}" for noun in shared for ending in ("s", "es")}
        count = str(len(names))
        # Told as how many there are, and never as what was done: «donó 1 libro».
        if len(names) > 1 and any(
            before in _SO_MANY and word == count and after in many
            for before, word, after in zip(words, words[1:], words[2:], strict=False)
        ):
            found.add(count)
    return found


_MORE, _LESS = _set("mas more extra"), _set("menos less fewer")
_MORE_OR_LESS = _MORE | _LESS


def _only_works_out(chart: _Chart, words: list[str]) -> bool:
    """Whether a sentence is a sum with its result, or a number said back:
    «¡Sí! 4 más 2 son 6 libros», «¡Eso, 4!»."""
    said = {word for word in words if word.isalpha() and _one(word) not in chart.title}
    numbers = [word for word in words if word[0].isdigit()]
    if _MORE_OR_LESS.isdisjoint(said):
        return said <= _YES | _EQUALS | _set("eso muy y and entonces so libros that")
    return (
        len(numbers) > 2
        and not _EQUALS.isdisjoint(words)
        and said <= _YES | _EQUALS | _SIGNS | _set("eso muy entonces so that igual a")
    )


# What leads to a question with no «¿»: "Look at the table: how many…?", «Mira el jueves:
# dime cuántas…».
_LEADS_TO_IT = re.compile(
    r"(?<=:)(?=\s+(?:(?:how|what|which|where|who)\b[^?]*\?|(?:dime|cu[eé]ntame|tell me)\b))",
    re.IGNORECASE,
)
# «Mira el jueves y dime cuántas juntó ese día»: the one it names.
_THAT_DAY = re.compile(r"\b(?:en )?(?:ese|este|that|this) (?:mismo |same )?(?:dia|mes|day|month)\b")
# The «ahora» of «ahora dime cuántas juntó» is of the talk, and not of the bars.
_NOW_TELL = re.compile(
    r"\b(?:ahora|now)\W+(?=(?:dime|cu[eé]ntame|mira|tell me|look)\b)", re.IGNORECASE
)


def _asks_plainly(chart: _Chart, text: str) -> tuple[bool | None, bool]:
    """Whether the last question of a text asks for what the chart shows and
    says nothing else, None when it asks for no amount; and whether it, or
    what was said right before it, names a bar as it is drawn: «la barra»,
    its colour, the chart."""
    pieces = [part for piece in _pieces(text) for part in _LEADS_TO_IT.split(piece)]
    asked = next((n for n in range(len(pieces) - 1, -1, -1) if asking.asks(pieces[n])), None)
    if asked is None:
        return None, False
    if _ASKS_FOR_IT.search(" ".join(_words(pieces[asked]))) is None:
        # «¿Y la azul?» goes on from the question before it.
        return (None if re.match(r"\W*(?:y|and)\b", pieces[asked], re.I) else True), False
    _, words = _named(chart, _NOW_TELL.sub("", pieces[asked]))
    question = _THAT_DAY.sub(" ", " ".join(words))
    # «¿Cuántos niños eligieron pera?»: whoever chose is who the chart counts.
    who = re.search(r"\b(?:cuant[oa]s|how many) ([^\W\d_]+)", question)
    chose = {who[1]} if who and _CHOSE.search(question) else set()
    plainly = all(
        word in _ASKING | chose
        or _one(word) in chart.title
        or _counts(chart, word)
        or _CHOSE.search(word) is not None
        or any(_one(word) == _one(part) for name in chart.names for part in name)
        for word in question.split()
        if not word[0].isdigit()
    )
    near = set(_words(" ".join(pieces[max(0, asked - 1) : asked + 1])))
    drawn = not near.isdisjoint(_BAR | _GRAPH | chart.colours.keys())
    # Nobody asks for the value they have just told: «sacó 4, ¿cuántos tiene?».
    of_it = _named(chart, pieces[asked])[0] or _named(chart, " ".join(pieces[: asked + 1]))[0]
    for piece in pieces[:asked]:
        for one in _read(chart, _TOKEN.findall(answers.in_digits(piece, chart.language)[0])):
            if of_it and {chart.bars[at] for at in of_it} <= set(one.bars):
                plainly = False
    # «¿A cuánto baja la barra?» may be after what happened to it.
    return plainly, drawn and set(words).isdisjoint(("sube", "baja", "bajo", "sales"))


# --- the sum a question asks from a bar -----------------------------------------------

_ASKS_HOW_MANY = r"cu[aá]nt[oa]s?|how\s+(?:many|much)"
# Where a question begins: at its mark, or after the comma that closes what is
# supposed; and one that says first what it asks: «¿cuántos leería si…?».
_BEGINS = re.compile(
    rf"(?=¿)|(?<=,)\s+(?=(?:(?:y|a|entonces|then|so)\s+)?(?:{_ASKS_HOW_MANY})\b)", re.I
)
_ASKED_FIRST = re.compile(rf"(.*\b(?:{_ASKS_HOW_MANY})\b.*?)\s((?:si|if)\s.*)", re.I | re.S)
_IMAGINED = re.compile(
    r"\b(?:imag[ií]n\w*|sup[oó]n\w*|digamos|pongamos|suppose|pretend|let['’]?s say|what if|y si"
    r"|qu[eé] pasa(?:r[ií]a)? si)\b"
)
# What would be: «leería», «tendrá». Read with its accents.
_WOULD = re.compile(r"\b(?:\w{2,}r[ií]an?|\w{2,}r(?:á|án)|would|will)\b")
# A total that may be of every bar, and what makes it so.
_IN_ALL = re.compile(r"\b(?:total|in all|altogether)\b")
_OF_MANY = re.compile(r"\b(?:\w{2,}(?:an|en)|son|es|seria|sera|be|is|are|they|we)\b")
_OF_ALL = _set(
    "juntos juntas todos todas ambos ambas both together entre between habria habra hay haya "
    "there suman sumarian sumados combined cada each every apiece promedio average"
)


@dataclass(frozen=True)
class Asked:
    """What a question asks to work out from a bar: "4 + 2". ``alike`` is what
    it comes to when it is taken to ask for more bars than that one."""

    expression: str
    alike: frozenset[Fraction]


@dataclass(frozen=True)
class _Story:
    """A change told of a bar and the question that comes after it. ``sign``
    is "" when what the change makes of the amount is not plain."""

    bars: frozenset[int]
    amount: str
    sign: str
    change: str
    question: str
    # What was said between them, before them and after them.
    between: str
    before: str
    after: str


def _told_first(text: str) -> list[str]:
    """The sentences of a text, each question apart from what it supposes, and
    after it: «¿cuántos leería si leyera 2 más?»."""
    found: list[str] = []
    for sentence in SENTENCE.findall(text):
        for piece in filter(str.strip, _BEGINS.split(sentence)):
            asked = _ASKED_FIRST.fullmatch(piece)
            found += [asked[2].rstrip("? "), f"{asked[1]}?"] if asked else [piece]
    return found


def _story(chart: _Chart, text: str) -> _Story | None:
    """The last question of an amount in the text, when a change of a bar was
    told before it and it may be of that bar: «luego el Salón A leyó 2 más.
    ¿Cuántos lleva?». Not «leyó 2 más que el B», which changes nothing, nor a
    question of another bar."""
    pieces = _told_first(text)
    asked = [n for n, one in enumerate(pieces) if _ASKS_FOR_IT.search(" ".join(_words(one)))]
    if not asked:
        return None
    last = asked[-1]
    question = _named(chart, pieces[last])[0]
    for n in range(last, -1, -1):
        change = _change(chart, pieces[n])
        if change is None:
            continue
        told = (_named(chart, pieces[at])[0] for at in range(n, -1, -1))
        of_it = next(filter(None, told), frozenset())
        if not of_it and {"si", "if"} & {word.lower() for word in _TOKEN.findall(pieces[n])}:
            # «¿Cuántos leería el Salón A si leyera 2 más?»
            of_it = question
        if not of_it or (question and of_it.isdisjoint(question)):
            return None
        return _Story(
            of_it,
            *change,
            pieces[n],
            pieces[last],
            " ".join(pieces[n + 1 : last]),
            " ".join(pieces[:n]),
            " ".join(pieces[last + 1 :]),
        )
    return None


def _change(chart: _Chart, piece: str) -> tuple[str, str] | None:
    """The number a piece of a story changes an amount by, and its sign."""
    written = _TOKEN.findall(answers.in_digits(piece, chart.language)[0])
    words = _words(" ".join(written))
    names = chart.find(words, written)
    inside = {at for name in names for at in range(name.start, name.end)}
    numbers = [at for at, word in enumerate(words) if word[0].isdigit() and at not in inside]
    for at in numbers:
        rest = words[at + 1 : at + 6]
        how = next((n for n, word in enumerate(rest[:4]) if word in _MORE_OR_LESS), None)
        if how is None or not all(word.isalpha() for word in rest[:how]):
            continue
        if rest[how + 1 : how + 2] in (["que"], ["than"]):
            continue
        plain_one = len(numbers) == 1 and _NOT_THAT.isdisjoint(rest[:how])
        return words[at], ("+" if rest[how] in _MORE else "-") if plain_one else ""
    return None


def asked_computation(
    asked: str, drawn: Mapping[str, object] | None, language: str | None
) -> Asked | None:
    """What the tutor's last question asks to work out from one bar of the
    chart up, supposed to have more or less: «si el Salón A leyera 2 libros
    más, ¿cuántos leería en total?», over its 4, is "4 + 2".

    None on any doubt: a change told as so may only compare («el A leyó 2
    más»), and a total may be of every bar («¿cuántos habría en total?»)."""
    chart = _chart_of(drawn, language)
    story = _story(chart, asked) if chart is not None else None
    if chart is None or story is None or not story.sign or story.between.strip():
        return None
    if asking.asks(story.after) or _goes_on(chart, story.before):
        return None
    text = f"{story.change} {story.question}"
    bars, words = _named(chart, text)
    if not bars:
        # «El Salón A leyó 4. Si leyera 2 más, ¿cuántos leería?»
        before = _told_first(story.before)[-1:]
        bars, others = _named(chart, " ".join(before))
        value = {_written(chart.bars[at].value) for at in bars}
        if not {word for word in others if word[0].isdigit()} <= value:
            return None
    if len(bars) != 1 or [word for word in words if word[0].isdigit()] != [story.amount]:
        return None
    question = " ".join(_words(story.question))
    supposed = _IMAGINED.search(text.lower()) or (
        {"si", "if"} & {word.lower() for word in _TOKEN.findall(story.change)}
        and _WOULD.search(story.question.lower())
    )
    if (
        not supposed
        or not _OF_ALL.isdisjoint(words)
        or not (_NOT_ITS_OWN - _MORE_OR_LESS).isdisjoint(words)
        or len([word for word in words if word in _MORE_OR_LESS]) != 1
        or _DENIED.search(text.lower())
        or _WORKS.search(question)
        or (_IN_ALL.search(question) and _OF_MANY.search(question))
        or not _same_count(chart, story)
        or not re.fullmatch(r"\d{1,4}", story.amount)
    ):
        return None
    (at,) = bars
    one, by = chart.bars[at], int(story.amount) * (1 if story.sign == "+" else -1)
    if one.value.denominator != 1 or one.value + by < 0:
        return None
    groups = (
        [bar.value for bar in chart.bars if bar.label == one.label],
        [bar.value for bar in chart.bars if bar.series == one.series],
        [bar.value for bar in chart.bars],
    )
    alike = frozenset(sum(group, Fraction(0)) + by for group in groups) - {one.value + by}
    return Asked(f"{one.value} {story.sign} {story.amount}", alike)


def _same_count(chart: _Chart, story: _Story) -> bool:
    """Whether the change and the question count what the chart does, or say
    nothing of it: «2 libros más», «¿cuántos libros?», and not «2 niños más»."""
    more = "|".join(sorted(_MORE_OR_LESS))
    change, question = " ".join(_words(story.change)), " ".join(_words(story.question))
    nouns = re.findall(rf"\b\d+ (?!(?:{more})\b)([^\W\d_]+)", _digits_in(chart, change))
    nouns += re.findall(r"\b(?:cuant[oa]s|how many) ([^\W\d_]+)", question)
    counted = [
        noun for noun in nouns if not _WOULD.fullmatch(noun) and noun not in _SMALL | _COUNTS
    ]
    # A label that every bar has is what they count: «Libros».
    apart = [name for name, (_, of_it) in chart.names.items() if len(of_it) < len(chart.bars)]
    named = {_one(part) for name in apart for part in name}
    return len({_one(noun) for noun in counted}) < 2 and not any(
        _one(noun) in named or _of_something_else(chart, noun) for noun in counted
    )


def _digits_in(chart: _Chart, text: str) -> str:
    return answers.in_digits(text, chart.language)[0]
