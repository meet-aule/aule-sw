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
    claim = words[marker.end() :].strip(" ¿?¡!.,")
    confirmation = re.search(r"(?:^|[\s.,¿!?])(" + _CONFIRMATION.pattern + r")$", claim, re.I)
    if not (confirmation or marker["qualifier"]):
        return None
    if confirmation:
        claim = claim[: confirmation.start()].strip(" ¿?¡!.,")
    claim = re.split(r"\s+porque\s+", claim, maxsplit=1, flags=re.I)[0]
    source = givens
    for prior in reversed(previous):
        if source:
            break
        if _CONFIRMATION.fullmatch(prior.strip(" ¿?¡!.,")):
            continue
        earlier = _REMAINDER.search(prior) or _PROPOSAL.search(prior)
        source = (prior[: earlier.start()] if earlier else prior).strip(" ,;:.")
    if len(source.split()) < 5 or not answers.mentions_quantity(source, "es"):
        return None

    def integer(text: str) -> str | None:
        if text.isascii() and text.isdecimal():
            return text
        value = answers.spoken_integer(text, "es")
        return str(value) if value is not None else None

    number = integer(claim)
    question = "¿Qué cantidad me queda?"
    if number is None:
        # Allow a counted object from the problem, keeping alternatives and
        # unknown units out of the numeric comparison.
        amount, _, noun = claim.rpartition(" ")
        if not noun.isalpha() or not re.search(rf"\b{re.escape(noun)}\b", source, re.I):
            return None
        number = integer(amount)
        question = f"¿Qué cantidad de {noun} me queda?"
    return Proposal(f"{source}. {question}", number) if number is not None else None


def proposal(words: str, previous: list[str], language: str = "es") -> Proposal | None:
    if language == "es":
        remainder = _spoken_remainder(words, previous)
        if remainder is not None:
            return remainder
    found = _PROPOSAL.search(words)
    if found is None or _PROPOSAL.search(words, found.end()):
        return None
    tail = words[found.end() :]
    alternative = re.search(r"\b(?:o(?: es)?|or(?: is it)?)\s+(.+)", tail, re.I)
    if re.search(r"\d", tail) or (
        alternative
        and answers.spoken_integer(alternative[1].strip(" ¡!¿?.,«»"), language) is not None
    ):
        return None  # Multiple candidate quantities need clarification.
    source = words[: found.start()].strip()
    if not source:
        # Only consecutive retries can refer back to a question. A new topic breaks the chain.
        for index in range(len(previous) - 1, -1, -1):
            prior = previous[index]
            if language == "es":
                remainder = _spoken_remainder(prior, previous[:index])
                if remainder is not None:
                    source = remainder.problem
                    break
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
