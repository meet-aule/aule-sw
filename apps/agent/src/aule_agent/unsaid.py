"""What no student should hear of how the session checks their answers.

The model reads that code or the platform has verified an answer, and said so to a child:
«tu respuesta verificada es 28». To them it is right, or it is their answer; that something
verified it is ours. By rule, with no second call. What they check themselves stays:
«comprueba tu suma».

Pure: no IO, and nothing here logs.
"""

import re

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
