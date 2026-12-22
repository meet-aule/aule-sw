"""What the family told: how it reaches the tutor, and what never does."""

import json

import pytest

from aule_agent.family import Family, care_notes, checked, family_of, notes


def test_the_words_come_from_the_dispatch_and_nothing_else_is_taken():
    told = {"family_about": " Es curiosa. ", "family_care": "Su abuelo murió.", "family_hopes": 3}
    assert family_of(json.dumps(told)) == Family("Es curiosa.", None, "Su abuelo murió.")
    assert family_of("") == family_of(json.dumps({"family_care": "  "})) == Family()


def test_with_nothing_told_the_prompt_stays_as_it_is():
    assert notes(Family()) == care_notes(Family()) == ""


def test_what_to_be_careful_with_is_quoted_and_never_to_be_brought_up():
    family = Family(about='Dice "no puedo"', care="Su papá no vive con ella.")
    said = notes(family)
    assert json.dumps(family.about, ensure_ascii=False) in said
    assert care_notes(family) in said
    assert "Never mention it, ask about it" in said
    # A first meeting is told this part alone.
    assert "no puedo" not in care_notes(family)


@pytest.mark.parametrize("care", ["Su abuelo murió.", None])
async def test_a_subject_a_gate_stops_still_asks_for_care(care):
    async def nothing(_words: str) -> bool:
        return False

    kept = await checked(Family(about="Es curiosa.", care=care), nothing)
    assert (kept.about, kept.care, kept.care_unread) == (None, None, care is not None)
    assert ("were not told" in care_notes(kept)) is (care is not None)
    assert "murió" not in notes(kept)
