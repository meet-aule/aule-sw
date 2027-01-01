"""The tutor's own words, said so that they suit any student: for now, as they come."""

from collections.abc import Collection

FEMININE, MASCULINE = "a", "o"


def of_themselves(text: str) -> frozenset[str]:
    return frozenset()


def suits(reply: str, theirs: Collection[str] = ()) -> str:
    return reply
