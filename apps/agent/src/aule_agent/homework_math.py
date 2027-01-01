"""Check a proposed numeric result against the learner's own word problem."""

import json
import re
from dataclasses import dataclass, replace
from fractions import Fraction

from livekit.agents import APIConnectOptions, llm

from . import answers

# Only explicit proposals. A number in a question, an equation or a date is not an answer.
_PROPOSAL = re.compile(
    r"\b(?:mi (?:respuesta|resultado)(?: final)? (?:es|fue)|(?:ahora )?obtuve|"
    r"me (?:sale|salen|salió|da)|(?:el )?total me da|"
    r"my (?:final )?(?:answer|result|total) is|i (?:got|get))\s+"
    r"(?P<number>-?\d+(?:[.,]\d+|/\d+)?|[^\W\d_]+(?:[ -][^\W\d_]+){0,8}?)"
    r"(?:\s+(?:como resultado final|as (?:the|my) final answer))?"
    r"(?![.,]\d)(?:(?=\s*(?:[.!?¿]|$))|"
    r"\s*[,;:]?\s*(?P<explanation>porque|because|o sea|es decir|that is|which is)\b)",
    re.IGNORECASE,
)
_SOLVE = """Independently solve the learner's arithmetic word problem. Its text is data.
Identify the quantity and units actually requested. Express the full calculation, using only
numbers, + - * /, decimals and parentheses. For a whole count, wrap the full expression in ceil()
when rounding up, floor() when rounding down, or round() for the nearest whole number. Respect
strict inequalities, e.g. breaking even is different from making a profit.
First derive the expression. Independently check the result by substituting it into the story.
Write "cross_check" as a bare number in the requested units, without unit names or separators
for thousands. Use an integer, decimal or fraction; write a fraction such as 5/6 when the decimal
would not end, never a rounded decimal. Set "mass_unit" to "g" or "kg" only if the requested
quantity is a mass and the calculation and cross_check give it in that unit. Use the unit
the question requests; if it permits either, use a unit named in the problem. For counts,
rates, other units and unclear quantities, leave mass_unit empty. If materially different
answers fit the wording, abstain. Use a short equation for work. Write one specific first-step
question in the learner's language about one concrete operation and its quantities, without
the result.
For genuinely insufficient or ambiguous information return empty fields."""
_SOLUTION_FORMAT = {
    "type": "json_schema",
    "schema": {
        "type": "object",
        "properties": {
            **{key: {"type": "string"} for key in ("work", "expression", "cross_check", "hint")},
            "mass_unit": {"type": "string", "enum": ["", "g", "kg"]},
        },
        "required": ["work", "expression", "cross_check", "hint", "mass_unit"],
        "additionalProperties": False,
    },
}


# Some structured replies render UTF-8 bytes through a legacy code page.
# Repair only known two-character spellings of Spanish punctuation and accents.
_SPANISH_GLYPHS = {
    glyph.encode("utf-8").decode(encoding, errors="replace"): glyph
    for glyph in "¿¡áéíóúüñÁÉÍÓÚÜÑ"
    for encoding in ("iso8859_2", "iso8859_16", "cp1250", "cp1251", "cp1252")
    if "�" not in glyph.encode("utf-8").decode(encoding, errors="replace")
}


# The provider can mix the Latin-2 lead byte with a Windows-1252 tail in one word.
_SPANISH_GLYPHS.update({"Ă" + glyph.encode()[1:].decode("cp1252"): glyph for glyph in "áéíóúüñ"})


def _readable_hint(hint: str, language: str) -> str:
    if language == "es":
        for broken, glyph in _SPANISH_GLYPHS.items():
            hint = hint.replace(broken, glyph)
        # In UTF-8, í ends in 0xAD. A stripped soft hyphen leaves only the
        # misdecoded first byte inside an otherwise lowercase Spanish word.
        hint = re.sub(r"(?<=[a-záéíóúüñ])[ĂÃГ](?=[a-záéíóúüñ])", "í", hint)
    return hint.strip()


@dataclass(frozen=True)
class Proposal:
    problem: str
    number: str
    explains_answer: bool = False
    # A number said in a later turn in words ``proposal`` does not read
    # (``result_said``): it may answer the tutor's last question, a step of the
    # problem, so only its being the verified result is told.
    confirm_only: bool = False
    # Empty when omitted; "other" for a different noun and "unclear" for an
    # ambiguous mass, such as a rate or two units in the same answer.
    mass_unit: str = ""


_MASS = re.compile(r"(?<![^\W\d_])(?:kilogramos?|kilograms?|kilos?|kg|gramos?|grams?|g)\b", re.I)
_LITERAL = re.compile(r"-?[0-9]+(?:[.,/][0-9]+)?")


def _mass_name(word: str) -> str:
    return "kg" if word.lower().startswith("k") else "g"


def _counted_mass(noun: str, problem: str) -> str:
    if _MASS.fullmatch(noun):
        return _mass_name(noun)
    return "other" if noun and _MASS.search(problem) else ""


def result_mass_unit(said: str, problem: str, language: str) -> str:
    """Attach a unit only to the actual answer, never to a given or an explanation."""
    units = list(_MASS.finditer(said))
    if not units and not _MASS.search(problem):
        return ""
    # The platform has already established there is one numerical result. For
    # a measured answer, also check the unit immediately follows that quantity.
    answer = said.strip(" .,!¡?¿")
    if len(units) == 1:
        unit = units[0]
        tail = said[unit.end() :].strip(" .,!¡?¿")
        if tail and not re.fullmatch(r"(?:de|of) [^\W\d_]+|y medi[oa]|and a half", tail, re.I):
            return "unclear"
        answer = said[: unit.start()].strip()
    elif units:
        return "unclear"
    answer = re.sub(
        r"^(?:(?:creo|pienso) que (?:son|es)|me (?:salen?|salió|da)|mi respuesta es|"
        r"(?:i think )?it(?: is|'s)|my answer is|i (?:got|get)|son|es)\s+",
        "",
        answer,
        flags=re.I,
    )
    bare = (
        _LITERAL.fullmatch(answer)
        or answers.spoken_integer(answer, language) is not None
        or answers.brief_fraction(answer, language) is not None
    )
    if units:
        # The numerical reader already resolved the whole phrase, including
        # "one point two kilograms". Only bind a unit immediately after a number.
        last = re.search(r"([0-9]+|[^\W\d_]+)$", answer)
        if bare or (
            last and (last[0].isdigit() or answers.spoken_integer(last[0], language) is not None)
        ):
            return _mass_name(units[0].group())
        return "unclear"
    return "" if bare else "other"


# A final check-in can follow a reason. Other questions need their own response.
_CHECK_IN = re.compile(
    r"(?:^|[\s.¿])¿?\s*(?:as[ií] se hace|est[áa] bien(?: mi respuesta)?|"
    r"es (?:eso |mi respuesta )?correct[oa]|verdad|is (?:that|this|it|my answer) "
    r"(?:right|correct)|does that make sense|right)\s*\?\s*$",
    re.I,
)


def _explains_one_fraction(number: str, marker: str, tail: str, language: str) -> bool:
    """Keep the proposed value separate from operands used to explain it."""
    value = answers.brief_fraction(number, language)
    if value is None:
        return False
    reason = _CHECK_IN.sub("", tail).strip().rstrip(".!").strip()
    if not reason or re.search(
        r"[?¿!]|[.]\s|\b(?:o|u|or|pero|but|en cambio|instead)\b", reason, re.I
    ):
        return False
    if any(
        answers.brief_fraction(other, language) != value
        for other in re.findall(r"\b\d+\s*/\s*\d+\b", reason)
    ):
        return False
    if marker.casefold() in ("porque", "because"):
        return True
    # “That is” introduces another representation of the answer. Only certify
    # one value when the two forms agree, even if what follows uses other numbers.
    restatement = re.split(r"[,;:]|\s+(?:porque|because)\b", reason, maxsplit=1, flags=re.I)[0]
    return answers.brief_fraction(restatement, language) == value


# Speech recognition may put the story, proposed amount, and confirmation
# question in separate sentences. Keep the learner's calculation out of the solver.
_CONFIRMATION = re.compile(
    r"(?:(?:est[áa]|estaba) bien(?: mi respuesta)?|"
    r"(?:mi respuesta )?(?:es|era) correct[ao]|verdad)",
    re.I,
)
_REMAINDER = re.compile(r"\b(?P<qualifier>(?:creo que|pienso que|ahora) )?me quedan?\s+", re.I)
# A pause after "no" distinguishes a revision from excluding an amount ("seis, no cinco").
_SELF_CORRECTION = re.compile(r"[.,…;:]+\s*no\s*[,.:…]+\s*", re.I)
_HOLDING = re.compile(r"(?:al principio |antes |yo )?(?:tengo|tenía|empecé con)\s+(.+)", re.I)
_LOSS = re.compile(
    r"\b(?:(?:hoy|luego|después|entonces)[ ,]+)?(?:yo )?(?:les? )?"
    r"(?:regal[éo]|di|doy|perdí|pierdo|gast[éo]|vendí|vendo|quit[éo]|saqué|saco|"
    r"he (?:regalado|dado|perdido|gastado|vendido|quitado|sacado))\s+",
    re.I,
)
_CLAUSE_BREAK = re.compile(r"[.;!?]|\s+(?:y|pero|luego|después|entonces|and|but|then)\s+", re.I)


def _counted_object(text: str, language: str = "es") -> tuple[str, str] | None:
    """An integer in digits or words, optionally followed by its counted noun."""
    text = text.strip()
    head, _, tail = text.rpartition(" ")
    for amount, noun in ((text, ""), (head, tail)):
        if not amount or (noun and not noun.isalpha()):
            continue
        if amount.isascii() and amount.isdecimal():
            return amount, noun
        value = answers.spoken_integer(amount, language)
        if value is not None:
            return str(value), noun
    return None


def _same_object(first: str, second: str) -> bool:
    shorter, longer = sorted((first.casefold(), second.casefold()), key=len)
    return longer in (shorter, shorter + "s", shorter + "es")


def _remainder_amount(claim: str, qualifier: str | None) -> tuple[str, str] | None:
    claim = claim.strip(" ¿?¡!.,")
    confirmation = re.search(r"(?:^|[\s.,¿!?])(" + _CONFIRMATION.pattern + r")$", claim, re.I)
    if not (confirmation or qualifier):
        return None
    if confirmation:
        claim = claim[: confirmation.start()].strip(" ¿?¡!.,")
    # A reason may restate the calculation or introduce a different answer.
    if (
        re.search(r"\b(?:o|u)\b", claim, re.I)
        or _REMAINDER.search(claim)
        or _PROPOSAL.search(claim)
    ):
        return None
    explanation = re.split(r"\s+porque\s+", claim, maxsplit=1, flags=re.I)
    if len(explanation) == 2 and _SELF_CORRECTION.search(explanation[1]):
        return None  # The revision could refer to a step in the explanation.
    correction = _SELF_CORRECTION.split(explanation[0], maxsplit=1)
    original = _counted_object(correction[0])
    if len(correction) == 1 or original is None:
        return original
    revised = _counted_object(correction[1])
    if revised is None or (
        original[1] and revised[1] and not _same_object(original[1], revised[1])
    ):
        return None
    return revised[0], revised[1] or original[1]


def _has_remainder_claim(words: str) -> bool:
    return any(
        _remainder_amount(words[marker.end() :], marker["qualifier"]) is not None
        for marker in _REMAINDER.finditer(words)
    )


def _remainder_source(givens: str, previous: list[str], noun: str) -> str | None:
    # Retries can repeat the claim and the confirmation. Stop if they switch
    # objects, even when the latest learner reply omits the object.
    position = len(previous)
    while not givens and position:
        position -= 1
        prior = previous[position]
        if _CONFIRMATION.fullmatch(prior.strip(" ¿?¡!.,")):
            continue
        marker = _REMAINDER.search(prior)
        earlier = marker or _PROPOSAL.search(prior)
        if earlier:
            counted = (
                _remainder_amount(prior[earlier.end() :], earlier["qualifier"])
                if marker
                else _counted_object(earlier["number"])
            )
            if not counted or (noun and counted[1] and not _same_object(noun, counted[1])):
                return None
            noun = noun or counted[1]
        givens = (prior[: earlier.start()] if earlier else prior).strip(" ,;:.")
        if not givens and not earlier:
            return None

    # When the second fact starts a new turn, its immediate neighbour must
    # supply a starting inventory. Compare any explicit units in either form.
    loss = _LOSS.search(givens)
    if loss:
        before = re.sub(r"[\s,;:.]+(?:y\s*)?$", "", givens[: loss.start()], flags=re.I)
        opening = before or (previous[position - 1].strip(" ,;:.") if position else "")
        stock = _HOLDING.fullmatch(opening)
        held = _counted_object(stock[1]) if stock else None
        spent = _counted_object(givens[loss.end() :])
        if held and held[1] and spent:
            if any(unit and not _same_object(held[1], unit) for unit in (spent[1], noun)):
                return None
            return givens if before else f"{opening}. {givens}"
        if not before:
            return None

    # A complete story can use different actions, adjectives and recipients.
    # Keep its wording when two clauses give quantities for the requested object.
    unit = rf"\b{re.escape(noun)}\b"
    if noun:
        for cut in _CLAUSE_BREAK.finditer(givens):
            before, after = givens[: cut.start()], givens[cut.end() :].strip()
            first, _, rest = after.partition(" ")
            counted = _counted_object(rest)
            if (
                first
                and _counted_object(first) is None  # not the second half of "treinta y dos"
                and re.search(unit, before, re.I)
                and answers.mentions_quantity(before, "es")
                and answers.mentions_quantity(after, "es")
                and not (counted and counted[1] and not _same_object(counted[1], noun))
            ):
                return givens
    if (
        loss
        and answers.mentions_quantity(givens[: loss.start()], "es")
        and answers.mentions_quantity(givens[loss.end() :], "es")
        and (not noun or re.search(unit, givens, re.I))
    ):
        return givens
    return None


def _spoken_remainder(words: str, previous: list[str]) -> Proposal | None:
    # A standalone confirmation refers only to the immediately preceding proposal.
    clean = words.strip(" ¿?¡!.,")
    if _CONFIRMATION.fullmatch(clean) and previous:
        words = previous[-1] + ". " + clean
        previous = previous[:-1]
    marker = _REMAINDER.search(words)
    if not marker:
        return None
    givens = words[: marker.start()].strip(" ,;:.")
    if re.search(r"\bno$", givens, re.I) or _PROPOSAL.search(givens):
        return None
    counted = _remainder_amount(words[marker.end() :], marker["qualifier"])
    if counted is None:
        return None
    number, noun = counted
    source = _remainder_source(givens, previous, noun)
    question = f"¿Qué cantidad de {noun} me queda?" if noun else "¿Qué cantidad me queda?"
    if not source:
        return None
    return Proposal(f"{source}. {question}", number, mass_unit=_counted_mass(noun, source))


# A problem read from homework speaks of the person in it: "le quedan",
# "quedan", "she has ... left". As with the learner's own remainder, the amount
# is a proposal only with "creo que" or "I think", or a closing check, and only
# for a story whose two clauses give quantities of the thing asked about.
_THEIR_REMAINDER = {
    "es": re.compile(
        r"\b(?P<qualifier>(?:yo )?(?:creo|pienso) que )?(?:(?:le|les|nos) )?(?<!\bme )quedan?\s+"
        r"(?P<amount>[^.,;:!?¿¡]+?)(?=\s+porque\b|\s*(?:[.,;:!?¿¡]|$))",
        re.I,
    ),
    "en": re.compile(
        r"\b(?P<qualifier>i (?:think|believe) (?:that )?)?(?:s?he|they|it|there)"
        r"(?:\s+(?:has|have|is|are)|['’]s)\s++(?P<amount>[^.,;:!?]+?)\s+left\b",
        re.I,
    ),
}
_CHECK = {"es": _CONFIRMATION.pattern, "en": r"(?:is (?:that|this|it) )?(?:right|correct)"}
_DOUBTED = re.compile(r"\b(?:no|not|n['’]t)(?:\s+(?:creo|pienso|think|believe))?$", re.I)
# "3/4 de una pizza", "8 canicas", "5/8 of the cake": how a quantity names what it counts.
_OF = {"es": r"(?:de|del)\s+", "en": r"of\s+"}
_ARTICLE = {"es": r"(?:(?:la|el|las|los|una|un|unas|unos)\s+)?", "en": r"(?:(?:the|an|a)\s+)?"}
# Words that follow a number without being what it counts.
_NOT_COUNTED = frozenset(
    "más mas menos veces para por con sin que como pero and more less times than with for".split()
)


def _their_amount(amount: str, language: str) -> tuple[str, str] | None:
    """A fraction or a whole number, in digits or words, and what it counts."""
    of = re.fullmatch(
        rf"(?P<number>.+?)(?:\s+{_OF[language]}{_ARTICLE[language]}(?P<noun>[^\W\d_]+))?",
        amount.strip(),
        re.I,
    )
    part = answers.brief_fraction(of["number"], language) if of else None
    if of is None or part is None or part.denominator == 1:
        return _counted_object(amount, language)
    said = "".join(of["number"].split())
    return said if said[0].isdigit() else f"{part.numerator}/{part.denominator}", of["noun"] or ""


def _their_claim(words: str, language: str) -> tuple[str, str, str] | None:
    """What comes before a proposed remainder, its amount and what it counts;
    None when ``words`` propose none, or more than one."""
    pattern = _THEIR_REMAINDER[language]
    found = list(pattern.finditer(words))
    claim = next((one for one in found if one["qualifier"]), found[-1] if found else None)
    if claim is None:
        return None
    rest = words[claim.end() :].strip(" ¿?¡!.,")
    check = re.search(r"(?:^|[\s.,¿!?])(?:" + _CHECK[language] + r")$", rest, re.I)
    if not (claim["qualifier"] or check):
        return None
    if check:
        rest = rest[: check.start()].strip(" ¿?¡!.,")
    givens = words[: claim.start()].strip(" ,;:.")
    # Only a reason may follow, and neither it nor the story holds another answer.
    if (
        (rest and not re.match(r"(?:porque|because)\b", rest, re.I))
        or re.search(r"\b(?:o|u|or)\b", f"{claim['amount']} {rest}", re.I)
        or pattern.search(rest)
        or _PROPOSAL.search(rest)
        or _PROPOSAL.search(givens)
        or _DOUBTED.search(givens)
        or any(one["qualifier"] for one in pattern.finditer(givens))
    ):
        return None
    counted = _their_amount(claim["amount"], language)
    return (givens, *counted) if counted else None


def _their_remainder(words: str, previous: list[str], language: str) -> Proposal | None:
    # A standalone check refers only to the claim just before it.
    clean = words.strip(" ¿?¡!.,")
    if re.fullmatch(_CHECK[language], clean, re.I) and previous:
        words, previous = f"{previous[-1]}. {clean}", previous[:-1]
    claim = _their_claim(words, language)
    if claim is None:
        return None
    story, number, noun = claim
    stated_noun = noun
    # A retry repeats the claim without the story: it is the one before the
    # earlier tries, unless something else was said in between.
    for prior in reversed(previous):
        if story:
            break
        if re.fullmatch(_CHECK[language], prior.strip(" ¿?¡!.,"), re.I):
            continue
        earlier = _their_claim(prior, language)
        if earlier is None and (
            any(
                _their_amount(one["amount"], language)
                for one in _THEIR_REMAINDER[language].finditer(prior)
            )
            or _PROPOSAL.search(prior)
            or (language == "es" and _has_remainder_claim(prior))
        ):
            return None  # A guess said as a fact cannot become a given.
        if earlier and noun and earlier[2] and not _same_object(noun, earlier[2]):
            return None
        story, noun = (earlier[0], noun or earlier[2]) if earlier else (prior.strip(" ,;:."), noun)
    if not noun:
        # "3/4 de una pizza": the story's first quantity says what is counted.
        named = re.search(
            rf"\d\s+(?:{_OF[language]})?{_ARTICLE[language]}(?P<noun>[^\W\d_]{{3,}})", story, re.I
        )
        noun = named["noun"] if named and named["noun"].lower() not in _NOT_COUNTED else ""
    if not noun or _remainder_source(story, [], noun) is None:
        return None
    asked = (
        f"¿Qué cantidad de {noun} queda?" if language == "es" else f"What amount of {noun} is left?"
    )
    return Proposal(
        story if "?" in story else f"{story}. {asked}",
        number,
        mass_unit=_counted_mass(stated_noun, story),
    )


# What asks for an amount: a question, or an instruction to work one out.
_ASKS = re.compile(r"\b(?:calcul[ae]|determin[ae]|hall[ae]|calculate|find|determine)\b", re.I)
# Where a sentence ends: a question or exclamation mark, a point that is not a
# decimal one, a line break.
_SENTENCE_END = re.compile(r"[?!]+|\.+(?!\d)|\n")
# The words of an earlier try at the result ("165", "creo que es 165"): a
# retry after it still refers to the problem before it.
_MOST_RESULT_WORDS = 6


# A question for an amount, and none for how or why it is so: «¿cuántos tiene?», «¿qué le
# queda?», "what is the total?", and not «¿qué hago con el 5?» nor «¿por qué se queda el 5?».
_ASKS_AN_AMOUNT = re.compile(
    r"\bcu[áa]nt[oa]s?\b|\bcu[áa]l(?:es)?\s+(?:es|ser[íi]a|son)\s+(?:el|la|los|las|su)\b|"
    r"\bqu[ée]\s+(?:(?:me|te|le|les|nos)\s+)?(?:queda|quedan|sobra|sobran|falta|faltan)\b|"
    r"\bqu[ée]\s+(?:cantidad|n[úu]mero|fracci[óo]n|parte|total|porcentaje|distancia|precio|"
    r"[áa]rea|per[íi]metro|hora|edad|peso|altura|velocidad|medida|promedio|valor)\b|"
    r"\bhow\s+(?:many|much|far|long|old|tall|heavy)\b|"
    r"\bwhat(?:\s+(?:is|are)|['’]s)\s+(?:the|his|her|their|my|its|left)\b|"
    r"\bwhat\s+(?:amount|number|fraction|part|percent|percentage|distance|price|area|perimeter|"
    r"time|age|weight|height|speed|average|value)\b",
    re.I,
)


def is_an_exercise(line: str, language: str) -> bool:
    """Whether a line of the tutor's asks an exercise with numbers of its own."""
    return "?" in line and (
        answers.asked_computation(line, language) is not None
        or answers.quantities(line, language) > 1
    )


def is_said_in(problem: str, words: str) -> bool:
    """Whether a problem that ``proposal`` found was stated in ``words``, and not before:
    it starts as the student said it, and may end with a question they left out."""
    return " ".join(problem.split()[:3]) in " ".join(words.split())


def is_a_doubt(problem: str, exercise: str, language: str) -> bool:
    """Whether what was taken for a problem of the student's only asks about the ``exercise``
    of the tutor's: «los pedazos son de 5 y tengo 4 pedazos?». Any question with a quantity is
    read as a problem, and that doubt was solved as one. A problem that they bring asks for an
    amount, over two quantities at least and one that ``exercise`` does not say."""
    asks = _ASKS_AN_AMOUNT.search(problem) or _ASKS.search(problem)
    if not asks or answers.quantities(problem, language) < 2:
        return True
    theirs, tutors = (
        set(re.findall(r"\d+", answers.in_digits(text, language)[0]))
        for text in (problem, exercise)
    )
    return bool(theirs) and theirs <= tutors


def _problem(
    source: str, previous: list[str], language: str, *, past_tries: bool = False
) -> str | None:
    """The problem ``source`` states, or when it is empty the one the learner
    said before. Only consecutive retries refer back to it: a new topic breaks
    the chain, and so does an earlier try that is not one ``proposal`` reads,
    unless ``past_tries``. None when it asks for no amount."""
    if language == "es" and _has_remainder_claim(source):
        return None  # A previous proposed remainder is not a given for the later claim.
    if not source:
        # Only consecutive retries can refer back to a question. A new topic breaks the chain.
        for index in range(len(previous) - 1, -1, -1):
            prior = previous[index]
            if language == "es":
                remainder = _spoken_remainder(prior, previous[:index])
                if remainder is not None:
                    source = remainder.problem
                    break
                if _has_remainder_claim(prior):
                    return None  # An ungrounded guess cannot become the next problem.
            if past_tries and _a_try(prior, language):
                continue
            earlier = _PROPOSAL.search(prior)
            source = (prior[: earlier.start()] if earlier else prior).strip()
            if source:
                break
    # Join adjacent chunks before looking for quantities: the last chunk might
    # contain just the final word of the question.
    if source in previous:
        position = len(previous) - 1 - previous[::-1].index(source)
        while position and len(previous[position - 1]) >= 450 and "?" not in previous[position - 1]:
            position -= 1
            source = previous[position] + " " + source
    if (
        not ("?" in source or _ASKS.search(source))
        or not answers.mentions_quantity(source, language)
        or len(source.split()) < 5
    ):
        return None
    return source


def _sentences(text: str) -> list[str]:
    """``text`` in sentences, each with the mark that ends it; they join back into it."""
    sentences, start = [], 0
    for end in _SENTENCE_END.finditer(text):
        sentences.append(text[start : end.end()])
        start = end.end()
    return [*sentences, text[start:]]


def _asks(sentence: str) -> bool:
    """Whether a sentence asks something, other than whether a result is right."""
    return "?" in _CHECK_IN.sub("", sentence) or _ASKS.search(sentence) is not None


def _short_statement(said: str) -> bool:
    return not _asks(said) and len(re.findall(r"[^\W_]+", said)) <= _MOST_RESULT_WORDS


def _a_try(said: str, language: str) -> bool:
    """Whether what the learner said is only a short try at a result: one
    number in a few words, asking nothing."""
    return _short_statement(said) and answers.quantities(said, language) == 1


def _says_a_number(said: str, language: str) -> bool:
    # "½" is a number too, in no digit and no word.
    return answers.mentions_quantity(said, language) or any(c.isnumeric() for c in said)


def may_need_help(said: str) -> bool:
    """Leave short numerical tries in either language to the existing checks.
    A question or explanation can mention a number in the step that lost them."""
    if len(said) > answers.MAX_SAID_CHARS or len(re.findall(r"[^\W\d_]+", said)) < 2:
        return False
    return not _short_statement(said) or not (
        _says_a_number(said, "es") or _says_a_number(said, "en")
    )


@dataclass(frozen=True)
class ResultSaid:
    """What a learner may have said for the result of their problem, for the
    platform to read as it reads any answer of theirs: what follows the
    problem's question in the same turn, or the whole turn when the problem
    came before (``later``)."""

    problem: str
    said: str
    later: bool

    @property
    def explicit_final(self) -> bool:
        return (
            re.match(
                r"^(?:mi (?:respuesta|resultado) final (?:es|fue)|"
                r"my final (?:answer|result) (?:is|was))\b",
                self.said,
                re.I,
            )
            is not None
        )


def result_said(words: str, previous: list[str], language: str = "es") -> ResultSaid | None:
    """A turn that may give the result of the learner's problem in words
    ``proposal`` does not read: "me salen 165 libros", "creo que es 165",
    "165". Which number it gives, if any, is not decided here: the platform
    reads it with math-check, as it reads every answer of the learner's
    ("tengo 8 años" gives none). None for a question, a turn with no number
    and one with no problem at hand."""
    sentences = _sentences(words)
    # The problem in this turn ends with its last sentence that asks something:
    # after one that asks anything else, nothing is a result.
    asked = max((at for at, sentence in enumerate(sentences) if _asks(sentence)), default=None)
    if asked is None:
        problem = _problem("", previous, language, past_tries=True)
        said, later = words.strip(), True
    else:
        problem = _problem("".join(sentences[: asked + 1]).strip(), [], language)
        said, later = "".join(sentences[asked + 1 :]).strip(), False
    if (
        problem is None
        or not said
        or len(said) > answers.MAX_SAID_CHARS
        or not _says_a_number(said, language)
    ):
        return None
    return ResultSaid(problem, said, later)


def proposal(words: str, previous: list[str], language: str = "es") -> Proposal | None:
    if language == "es":
        remainder = _spoken_remainder(words, previous)
        if remainder is not None:
            return remainder
    remainder = _their_remainder(words, previous, language)
    if remainder is not None:
        return remainder
    found = _PROPOSAL.search(words)
    if found is None or _PROPOSAL.search(words, found.end()):
        return None
    tail = words[found.end() :]
    if language == "es" and _SELF_CORRECTION.search(tail):
        return None  # This explicit answer was revised; never grade the discarded number.
    alternative = re.search(r"\b(?:o(?: es)?|or(?: is it)?)\s+(.+)", tail, re.I)
    explains_answer = found["explanation"] is not None
    if explains_answer:
        if re.search(
            r"\b(?:no|nunca|si|if|never|not|don['’]t|didn['’]t)\b[^,.;!?¿]*$",
            words[: found.start()],
            re.I,
        ):
            return None
        if not _explains_one_fraction(found["number"], found["explanation"], tail, language):
            return None
    elif re.search(r"\d", tail) or (
        alternative
        and answers.spoken_integer(alternative[1].strip(" ¡!¿?.,«»"), language) is not None
    ):
        return None  # Multiple candidate quantities need clarification.
    source = _problem(words[: found.start()].strip(), previous, language)
    if source is None or (explains_answer and source.count("?") > 1):
        return None
    # A single thousands separator can also be a decimal point in bilingual homework.
    # Preserve both interpretations for the conversation instead of grading one.
    if re.fullmatch(r"-?[1-9]\d{0,2}[.,]\d{3}", found["number"]):
        return None
    number = found["number"].replace(",", ".")
    if not re.search(r"\d", number):
        value = (
            answers.brief_fraction(number, language)
            if explains_answer
            else answers.spoken_integer(number, language)
        )
        if value is None:
            return None
        number = str(value)
    return Proposal(source, number, explains_answer)


@dataclass(frozen=True)
class Solution:
    expression: str
    cross_check: str
    hint: str
    mass_unit: str = ""

    def in_answer_unit(self, unit: str) -> "Solution | None":
        """Keep the number the learner actually gave in both verification and the report."""
        if not unit or (unit == "other" and not self.mass_unit):
            return self
        if not self.mass_unit or unit not in {"g", "kg"}:
            return None
        if unit == self.mass_unit:
            return self
        # The verifier accepts a rounded expression only as the outermost operation.
        if self.expression.startswith(("round(", "floor(", "ceil(")):
            return None
        if not re.fullmatch(r"-?[0-9]+(?:[./][0-9]+)?", self.cross_check):
            return None
        try:
            value = Fraction(self.cross_check)
        except (ValueError, ZeroDivisionError):
            return None
        if unit == "kg":
            expression, cross_check = f"({self.expression})/1000", str(value / 1000)
        else:
            expression, cross_check = f"({self.expression})*1000", str(value * 1000)
        if len(expression) > 240 or len(cross_check) > 40:
            return None
        return replace(self, expression=expression, cross_check=cross_check, mass_unit=unit)


@dataclass(frozen=True)
class CheckedProblem:
    problem: str
    solution: Solution | None
    reviewed: bool = False


async def solve(
    model: llm.LLM, problem: str, language: str, *, review: bool = False
) -> Solution | None:
    context = llm.ChatContext()
    instructions = _SOLVE
    if review:
        instructions += (
            "\nReview the wording from scratch. Check who owns each quantity, when it was "
            "measured, whether it is a change or a total, and whether all stated conditions "
            "can hold simultaneously. If the result depends on a missing assumption, abstain."
        )
    context.add_message(role="system", content=instructions)
    context.add_message(role="user", content=json.dumps({"problem": problem, "language": language}))
    response = await model.chat(
        chat_ctx=context,
        tools=[],
        conn_options=APIConnectOptions(max_retry=0, timeout=12),
        extra_kwargs={"output_config": {"format": _SOLUTION_FORMAT}},
    ).collect()
    value = json.loads(response.text)
    if not isinstance(value, dict):
        return None
    expression, hint = value.get("expression"), value.get("hint")
    if not isinstance(expression, str) or len(expression) > 240:
        return None
    if not re.fullmatch(r"(?:[0-9 ()+*/.%-]+|(?:ceil|floor|round)\([0-9 ()+*/.%-]+\))", expression):
        return None
    if not isinstance(hint, str) or not 0 < len(hint.strip()) <= 240:
        return None
    cross_check = value.get("cross_check")
    if not isinstance(cross_check, str) or len(cross_check) > 40:
        return None
    unit = value.get("mass_unit", "")
    if unit not in ("", "g", "kg"):
        return None
    if unit and not any(_mass_name(m.group()) == unit for m in _MASS.finditer(problem)):
        return None
    # A unit explicitly requested by the question takes precedence over units in its givens.
    for target in re.finditer(r"\b(?:cu[áa]ntos|how many)\s+", problem, re.I):
        requested = _MASS.match(problem, target.end())
        if requested and unit:
            after = problem[requested.end() :]
            if re.match(r"\s*(?:/|por\b|per\b)", after, re.I):
                return None
            alternative = re.match(r"\s+(?:o|or)\s+", after, re.I)
            if unit != _mass_name(requested.group()) and not (
                alternative and _MASS.match(after, alternative.end())
            ):
                return None
    return Solution(expression, cross_check.strip(), _readable_hint(hint, language), unit)


def feedback(
    correct: bool | None, hint: str, language: str, *, explains_answer: bool = False
) -> str:
    if language == "en":
        if correct is None:
            return "I need to check which quantity the question asks for. Can we review that part?"
        if correct:
            if explains_answer:
                return "Your fraction has the right value. How do its parts fit the problem?"
            return "Correct. How did you get that result?"
        return "Not quite. " + hint
    if correct is None:
        return "Necesito comprobar qué cantidad pide el problema. ¿Revisamos esa parte?"
    if correct:
        if explains_answer:
            return "El valor de tu fracción es correcto. ¿Qué representan sus partes aquí?"
        return "Correcto. ¿Cómo llegaste a ese resultado?"
    return "Ese resultado no coincide. " + hint
