"""The days or months a student asks a chart for, and a chart short of them.

Asked for «un gráfico de barras dobles de lunes a viernes», the tutor once drew
a single pair, «Día 1», and stayed with it. What the model reads after a chart
goes up speaks of the next one (``depiction.one_pair``), and there was none. Or
it draws the first few and leaves out the rest. So a chart is held to the
request before it goes up, once a turn, as any drawing asked for is
(``Tutor._not_asked``).

Days and months are a closed list in a known order, so code can tell the ones a
range or a list names («de enero a abril», «lunes, martes y jueves»). Only a
request for a chart is read, and a doubt asks for nothing: a day named apart
from the rest, one or another, something denied, the total of them all, or a
week told of something else («tengo clases de lunes a viernes»).
"""

import re
from collections.abc import Mapping, Sequence

from .closing import plain

_CYCLES = (
    {
        "Monday": "lunes",
        "Tuesday": "martes",
        "Wednesday": "miércoles",
        "Thursday": "jueves",
        "Friday": "viernes",
        "Saturday": "sábado",
        "Sunday": "domingo",
    },
    {
        "January": "enero",
        "February": "febrero",
        "March": "marzo",
        "April": "abril",
        "May": "mayo",
        "June": "junio",
        "July": "julio",
        "August": "agosto",
        "September": "septiembre",
        "October": "octubre",
        "November": "noviembre",
        "December": "diciembre",
    },
)
# Each day and month in both languages, by its name in English; and the names as they are read.
_IN_SPANISH = {name: spanish for cycle in _CYCLES for name, spanish in cycle.items()}
_NAMES = {plain(word): name for name, spanish in _IN_SPANISH.items() for word in (name, spanish)}
_NAMES["setiembre"] = "September"
_NAME = re.compile(rf"\b({'|'.join(_NAMES)})s?\b")

_CHART = (
    r"\b(?:grafic[oa]s?|diagramas?|pictogramas?|barras|columnas"
    r"|charts?|graphs?|pictographs?|bars|columns)\b"
)
# How a chart is asked for. With its pronoun or opening its clause: «mi libro
# muestra un gráfico» asks for none.
_ASKS = re.compile(
    r"\b(?:haz|dibuja|muestra|ensena|pon|da|arma|crea|prepara|inventa)(?:me|nos)\b"
    r"|(?:^|[.!?…¿¡,;:]|\b(?:y|ahora|entonces|mejor|favor|porfa)\b)\s*"
    r"(?:haz|dibuja|muestra|pon|arma|crea|prepara|inventa)\b"
    r"|\b(?:me|nos) (?:haces|dibujas|muestras|ensenas|pones|das|armas|creas|preparas|inventas)\b"
    r"|\b(?:quiero|queremos|quisiera|necesito|me gustaria|puedes|podrias|podemos|vamos a|hagamos"
    r"|practiquemos|veamos)\b"
    r"|\b(?:make|draw|show|give|create|let's|(?:i|we)(?:'d| would)? (?:want|like|need)"
    r"|can (?:i|we))\b"
)
# Or it is named alone, as what to work on: «Un gráfico de barras, por favor».
_ALONE = re.compile(
    r"(?:^|[.!?…])[\s¿¡]*(?:(?:si|ya|bueno|ok|okay|con|yes|yeah|well|please|with)\b[\s,]*)*"
    rf"(?:(?:un|una|otro|otra|an?|another) (?:[^\W\d_]+ ){{0,3}}?)?(?={_CHART})"
)
_TOLD = re.compile(r"\b(?:tiene|es|son|esta|muestra|dice|hay|era|has|have|is|are|shows|says|was)\b")
_DENIED = re.compile(r"\b(?:no|nunca|tampoco|sin|not|never|without)\b|n't\b")
# Between a chart and the days, what makes them of something else, or one bar of them all.
_ELSE = re.compile(
    r"\b(?:porque|pero|cuando|si|tengo|voy|estudio|trabajo|because|but|when|if|i (?:have|go|study"
    r"|work)|total|suma|promedio|sum|average)\b"
)
_TOGETHER = re.compile(r"[\s,]*(?:(?:en|in) total|juntos|together)\b")
_ENDS = re.compile(r"[.!?…]")
# In a sentence after the one that asks, the days open it: «De lunes a viernes».
_OPENS = re.compile(
    r"[\s¿¡]*(?:(?:y|que sea|que vaya|con|para|de|del|desde|entre|el|los|and|for|from|with|between"
    r"|on)\s+)*"
)

_TO = re.compile(r"\s*(?:a|al|hasta|hasta el|to|through|thru|until|till|[-–])\s*")
_AND = re.compile(r"(?:[\s,&]|\b(?:y|e|and|el|los|on)\b)+")
_BETWEEN = re.compile(r"\b(?:entre|between)(?: el)?\s+$")


def asked(words: str) -> tuple[tuple[str, ...], ...]:
    """The days or months the student's words ask a chart for, by their names
    in English: each range or list whole («de lunes a miércoles» is three
    days), two at least. Nothing when they ask for no chart, or in doubt."""
    text = plain(words).replace("’", "'")
    asks = sorted((*_ASKS.finditer(text), *_ALONE.finditer(text)), key=lambda form: form.end())
    for form in asks:
        ends = _ENDS.search(text, form.end())
        sentence = text[form.end() : ends.start() if ends else None]
        before = re.split(r"[.!?…¿¡,;:]", text[: form.end()])[-1]
        if (
            re.search(_CHART, sentence)
            and not _DENIED.search(before)
            and not (form.re is _ALONE and _TOLD.search(sentence))
        ):
            return _named(text[form.end() :])
    return ()


def _named(text: str) -> tuple[tuple[str, ...], ...]:
    """The ranges and lists in what follows a request, or nothing in doubt."""
    found = list(_NAME.finditer(text))
    if not found:
        return ()
    before = text[: found[0].start()]
    *asking, last = _ENDS.split(before)
    if (
        _DENIED.search(before)
        or _ELSE.search(before)
        or _TOGETHER.match(text, found[-1].end())
        or (asking and not _OPENS.fullmatch(last))
    ):
        return ()
    runs: list[list[str]] = []
    for at, one in enumerate(found):
        name = _NAMES[one[1]]
        cycle = next(list(names) for names in _CYCLES if name in names)
        since = found[at - 1] if at else None
        between = text[since.end() : one.start()] if since else ""
        if since is None or _NAMES[since[1]] not in cycle:
            runs.append([name])
        elif _TO.fullmatch(between) or (
            _AND.fullmatch(between) and _BETWEEN.search(text[: since.start()])
        ):
            first, to = cycle.index(runs[-1][-1]), cycle.index(name)
            steps = (to - first) % len(cycle)
            runs[-1] += [cycle[(first + step) % len(cycle)] for step in range(1, steps + 1)]
        elif _AND.fullmatch(between):
            runs[-1].append(name)
        else:
            runs.append([name])
    named = tuple(tuple(dict.fromkeys(run)) for run in runs)
    return named if all(len(run) > 1 for run in named) else ()


def refusal(asked_for: Sequence[Sequence[str]], drawn: Mapping[str, object], language: str) -> str:
    """The tool's answer to a chart short of what was asked for: with a single
    name under it when several were, or with some of the days and not the rest
    (``_left_out``). "" to draw it: one with all of them, or that tells two of
    them apart as its groups or in its one name («Lunes a viernes»)."""
    labels = _labels(drawn)
    series = drawn.get("series")
    groups = series if isinstance(series, list) else []
    # What the contract lets a chart have (contracts/visuals).
    most = 5 if groups else 8
    if len(labels) > 1:
        run, left_out = _left_out(asked_for, labels, most)
        lacks = f"leaves out {_listed(left_out, language)}"
    else:
        run = _alone(asked_for, labels, groups)
        lacks = "has a single name under it"
    if not run:
        return ""
    at_most = f", {most} at most" if len(run) > most else ""
    return (
        f"Not drawn: the student's turn names {_listed(run, language)}, and this "
        f"chart {lacks}. If they asked for a chart of those, draw it with one "
        f"for each{at_most}; otherwise send it again as it is."
    )


def _alone(
    asked_for: Sequence[Sequence[str]], labels: Sequence[object], groups: Sequence[object]
) -> Sequence[str]:
    """What was asked for that the one name under a chart does not cover; none
    when it does, or there is no chart."""
    if not labels:
        return ()
    # «Lun» under a bar is Monday too. A group has the whole name: the «Sun team» is no Sunday.
    under = [word for word in _words(labels) if len(word) > 2]
    as_groups = {_NAMES.get(word) for word in _words(groups)}

    def shows(name: str) -> bool:
        return name in as_groups or any(_begins(name, start) for start in under)

    return next((run for run in asked_for if sum(map(shows, run)) < 2), ())


def _left_out(
    asked_for: Sequence[Sequence[str]], labels: Sequence[object], most: int
) -> tuple[Sequence[str], Sequence[str]]:
    """The range or list a chart of several names has only a part of, and what
    it leaves out: «de lunes a viernes» drawn from Monday to Wednesday. None in
    doubt: a chart with none of them is of something else, one with as many
    names tells them its own way, and so does a name for two of them («Lunes a
    miércoles»). Nor when a chart cannot hold them all, or when the turn names
    some of them again, as it may be to leave them out («sin el martes y el
    jueves») or for another chart."""
    for run in asked_for:
        again = {name for other in asked_for if other != run for name in other}
        if not len(labels) < len(run) <= most or again.intersection(run):
            continue
        shown = [[name for name in run if _is_under(name, label)] for label in labels]
        there = {name for names in shown for name in names}
        if there and all(len(names) < 2 for names in shown):
            return run, [name for name in run if name not in there]
    return (), ()


def _is_under(name: str, label: object) -> bool:
    """Whether a label names the day or month: whole among other words, or cut
    short when it is all the label says («Mar» may be Tuesday, «Equipo Mar» not)."""
    words = _words([label])
    return name in map(_NAMES.get, words) or (
        len(words) == 1 and len(words[0]) > 2 and _begins(name, words[0])
    )


def _begins(name: str, start: str) -> bool:
    return any(word.startswith(start) for word, one in _NAMES.items() if one == name)


def _listed(names: Sequence[str], language: str) -> str:
    """The names in the student's language, as they go under the bars."""
    told = [_IN_SPANISH[name] if language == "es" else name for name in names]
    return " and ".join(filter(None, (", ".join(told[:-1]), *told[-1:])))


def _labels(drawn: Mapping[str, object]) -> list[object]:
    """The names under a chart; none for any other drawing."""
    if drawn.get("kind") == "plot":
        categories = drawn.get("categories")
        return categories if isinstance(categories, list) else []
    bars = drawn.get("bars") if drawn.get("kind") == "bar_chart" else None
    if not isinstance(bars, list):
        return []
    return [bar.get("label") for bar in bars if isinstance(bar, Mapping)]


def _words(names: Sequence[object]) -> list[str]:
    return re.findall(r"[^\W\d_]+", plain(" ".join(map(str, names))))
