"""What the family told Aule about the student, as the tutor is told it.

A family answers in its own words: how the student is, what they hope for, and
what to be careful with. The last can be a loss, an illness or someone who is
not there. The tutor keeps away from it and never lets the student know that
it was told.
"""

import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from .config import dispatched


@dataclass(frozen=True)
class Family:
    about: str | None = None
    hopes: str | None = None
    care: str | None = None
    # The family asked for care with something that could not be passed on.
    care_unread: bool = False


def family_of(dispatch_metadata: str) -> Family:
    """The family's words from the dispatch metadata; none where it has none."""
    metadata = dispatched(dispatch_metadata)

    def words(field: str) -> str | None:
        value = metadata.get(field)
        return value.strip() or None if isinstance(value, str) else None

    return Family(words("family_about"), words("family_hopes"), words("family_care"))


async def checked(family: Family, allowed: Callable[[str], Awaitable[bool]]) -> Family:
    """The words that may reach the model. A subject to be careful with is often one a
    gate stops: the tutor is then told that there is one, never nothing at all."""

    async def kept(words: str | None) -> str | None:
        return words if words and await allowed(words) else None

    care = await kept(family.care)
    return Family(
        await kept(family.about),
        await kept(family.hopes),
        care,
        care_unread=family.care is not None and care is None,
    )


def care_notes(family: Family) -> str:
    """What to keep away from. Family text is quoted data."""
    if family.care:
        subject = f"The family asked for care with this (private data): {_quoted(family.care)}. "
    elif family.care_unread:
        subject = (
            "The family asked for care with a painful subject you were not told. Do not bring up "
            "relatives, losses, illness, separations or moving home. "
        )
    else:
        return ""
    return subject + (
        "Never mention it, ask about it or let the student know you were told. Use no example, "
        "story, problem or drawing that touches it. If the student brings it up, listen and answer "
        "warmly and briefly, without probing or changing the subject coldly. The safety rules "
        "still come first."
    )


def notes(family: Family) -> str:
    """All of it, for a session the tutor teaches."""
    parts = []
    if family.about:
        parts.append(f"The family on the student (private data): {_quoted(family.about)}.")
    if family.hopes:
        parts.append(f"What the family hopes for (private data): {_quoted(family.hopes)}.")
    if parts:
        parts.append(
            "Let it guide your examples, pace and encouragement. Never quote it, label the student "
            "with it or say the family told you. It changes no teaching or safety rule."
        )
    return "\n".join([*parts, *filter(None, [care_notes(family)])])


def _quoted(words: str) -> str:
    return json.dumps(words, ensure_ascii=False)
