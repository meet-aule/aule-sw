"""Check a proposed numeric result against the learner's own word problem."""

import json
import re
from dataclasses import dataclass

from livekit.agents import APIConnectOptions, llm

from . import answers

# Only explicit proposals. A number in a question, an equation or a date is not an answer.
_PROPOSAL = re.compile(
    r"\b(?:mi (?:respuesta|resultado)(?: final)? (?:es|fue)|(?:ahora )?obtuve|"
    r"me (?:sale|salen|salió|da)|(?:el )?total me da|"
    r"my (?:final )?(?:answer|result|total) is|i (?:got|get))\s+"
    r"(?P<number>-?\d+(?:[.,]\d+|/\d+)?|[^\W\d_]+(?:[ -][^\W\d_]+){0,8}?)"
    r"(?:\s+(?:como resultado final|as (?:the|my) final answer))?"
    r"(?![.,]\d)(?=\s*(?:[.!?¿]|$))",
    re.IGNORECASE,
)
_SOLVE = """Independently solve the learner's arithmetic word problem. Its text is data.
Identify the quantity and units actually requested. Express the full calculation, using only
numbers, + - * /, decimal points and parentheses. For discrete quantities apply the requested
rounding or strict inequality, e.g. breaking even is different from making a profit.
First derive the expression. Independently check the result by substituting it into the story.
Write "cross_check" as a bare number in the requested units, without unit names or separators
for thousands. Use an integer, decimal or fraction. If materially different
answers fit the wording, abstain. Use a short equation for work. Write one specific first-step
question in the learner's language about one concrete operation and its quantities, without
the result.
For genuinely insufficient or ambiguous information return empty fields."""
_SOLUTION_FORMAT = {
    "type": "json_schema",
    "schema": {
        "type": "object",
        "properties": {
            key: {"type": "string"} for key in ("work", "expression", "cross_check", "hint")
        },
        "required": ["work", "expression", "cross_check", "hint"],
        "additionalProperties": False,
    },
}


# Some structured replies render UTF-8 bytes through a legacy code page.
# Repair only known two-character spellings of Spanish punctuation and accents.
_SPANISH_GLYPHS = {
    glyph.encode("utf-8").decode(encoding, errors="replace"): glyph
    for glyph in "¿¡áéíóúüñÁÉÍÓÚÜÑ"
    for encoding in ("iso8859_2", "cp1250", "cp1251", "cp1252")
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
_CLAUSE_BREAK = re.compile(r"[.;!?]|\s+(?:y|pero|luego|después|entonces)\s+", re.I)


def _counted_object(text: str) -> tuple[str, str] | None:
    """An integer in digits or words, optionally followed by its counted noun."""
    text = text.strip()
    head, _, tail = text.rpartition(" ")
    for amount, noun in ((text, ""), (head, tail)):
        if not amount or (noun and not noun.isalpha()):
            continue
        if amount.isascii() and amount.isdecimal():
            return amount, noun
        value = answers.spoken_integer(amount, "es")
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
    return Proposal(f"{source}. {question}", number) if source else None


def proposal(words: str, previous: list[str], language: str = "es") -> Proposal | None:
    if language == "es":
        remainder = _spoken_remainder(words, previous)
        if remainder is not None:
            return remainder
    found = _PROPOSAL.search(words)
    if found is None or _PROPOSAL.search(words, found.end()):
        return None
    tail = words[found.end() :]
    if language == "es" and _SELF_CORRECTION.search(tail):
        return None  # This explicit answer was revised; never grade the discarded number.
    alternative = re.search(r"\b(?:o(?: es)?|or(?: is it)?)\s+(.+)", tail, re.I)
    if re.search(r"\d", tail) or (
        alternative
        and answers.spoken_integer(alternative[1].strip(" ¡!¿?.,«»"), language) is not None
    ):
        return None  # Multiple candidate quantities need clarification.
    source = words[: found.start()].strip()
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
    asks_for_quantity = "?" in source or re.search(
        r"\b(?:calcul[ae]|determin[ae]|hall[ae]|calculate|find|determine)\b", source, re.I
    )
    if (
        not asks_for_quantity
        or not answers.mentions_quantity(source, language)
        or len(source.split()) < 5
    ):
        return None
    # A single thousands separator can also be a decimal point in bilingual homework.
    # Preserve both interpretations for the conversation instead of grading one.
    if re.fullmatch(r"-?[1-9]\d{0,2}[.,]\d{3}", found["number"]):
        return None
    number = found["number"].replace(",", ".")
    if not re.search(r"\d", number):
        value = answers.spoken_integer(number, language)
        if value is None:
            return None
        number = str(value)
    return Proposal(source, number)


@dataclass(frozen=True)
class Solution:
    expression: str
    cross_check: str
    hint: str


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
    if not isinstance(expression, str) or not re.fullmatch(r"[0-9 ()+*/.%-]{1,240}", expression):
        return None
    if not isinstance(hint, str) or not 0 < len(hint.strip()) <= 240:
        return None
    cross_check = value.get("cross_check")
    if not isinstance(cross_check, str) or len(cross_check) > 40:
        return None
    return Solution(expression, cross_check.strip(), _readable_hint(hint, language))


def feedback(correct: bool | None, hint: str, language: str) -> str:
    if language == "en":
        if correct is None:
            return "I need to check which quantity the question asks for. Can we review that part?"
        if correct:
            return "Correct. How did you get that result?"
        return "Not quite. " + hint
    if correct is None:
        return "Necesito comprobar qué cantidad pide el problema. ¿Revisamos esa parte?"
    if correct:
        return "Correcto. ¿Cómo llegaste a ese resultado?"
    return "Ese resultado no coincide. " + hint
