"""Cards arranged on the board: ``respond`` ``{"mode": "arrange"}`` on a
sorter, an orderer, a categorizer or a matcher, scored as Khan Academy's
Perseus scores them (perseus-score's ``score-sorter``, ``score-orderer``,
``score-categorizer`` and ``score-matcher``): all of it right or nothing, by
the cards' text, so two cards that read the same are the same card.

The answer and the student's state hold the cards' own words, which the model
writes more surely than their indexes and the student says aloud («el tres va
primero»). They are the tutor's words, which passed the gate on what it says
before they were drawn, so the model may read them back; a state with a card
the drawing does not have is refused, so nothing the page sends reaches the
model but those.

Where Perseus would score an answer "invalid", not wrong (an empty row, a
card in no box), ``right`` is None. One difference, said where it is: a
matcher without orderMatters is scored by its pairs, so two equal cards on
top may swap their partners.
"""

from __future__ import annotations

from collections import Counter
from typing import Any

from .. import arrange
from .family import Family, Refused, Scored


def _listed(cards: list[str]) -> str:
    return ", ".join(cards)


def _same(a: list[str], b: list[str]) -> bool:
    """The same cards, in any order."""
    return Counter(a) == Counter(b)


# --- sorter --------------------------------------------------------------------


def _sorter_problems(visual: dict[str, Any]) -> list[str]:
    answer = visual["answer"]["cards"]
    if not _same(answer, visual["cards"]):
        return ["answer.cards: give every card of cards once, in the right order."]
    if answer == visual["cards"]:
        return ["answer.cards: cards already shows this order; list cards mixed."]
    return []


def _sorter_score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    placed = state["cards"]
    if not _same(placed, visual["cards"]):
        raise Refused("malformed")
    # Perseus's sorter compares the whole order (approximateDeepEqual on the
    # cards' text). It takes no order before the student has moved a card;
    # here the screen sends none until then (widgets/arrange.ts).
    right = placed == visual["answer"]["cards"]
    return Scored(right, f"put the cards in this order: {_listed(placed)}")


# --- orderer -------------------------------------------------------------------


def _orderer_most(visual: dict[str, Any]) -> int:
    return arrange.MOST_UPRIGHT if visual.get("layout") == "vertical" else arrange.MOST


def _orderer_problems(visual: dict[str, Any]) -> list[str]:
    answer, bank = visual["answer"]["cards"], visual["cards"]
    for index, card in enumerate(answer):
        if card not in bank:
            return [f"answer.cards[{index}]: not one of cards; build the row from them."]
    if len(answer) > 1 and answer == bank[: len(answer)]:
        return ["answer.cards: cards already starts in this order; list cards mixed."]
    return []


def _orderer_score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    row = state["cards"]
    if len(row) > _orderer_most(visual) or any(card not in visual["cards"] for card in row):
        raise Refused("malformed")
    if not row:
        # Perseus's orderer takes no answer from an empty row.
        return Scored(None, "has not put any card in the row")
    # As Perseus's orderer: the row is right when it is the answer, card by card.
    right = row == visual["answer"]["cards"]
    return Scored(right, f"built the row {_listed(row)}")


# --- categorizer -----------------------------------------------------------------


def _categorizer_problems(visual: dict[str, Any]) -> list[str]:
    answer, names = visual["answer"]["bins"], visual["bins"]
    if len(answer) != len(names):
        return [f"answer.bins: one list for each of the {len(names)} bins, in their order."]
    if not _same([card for box in answer for card in box], visual["cards"]):
        return ["answer.bins: put each card of cards in exactly one bin."]
    holds = arrange.bin_holds(len(names))
    for index, box in enumerate(answer):
        if len(box) > holds:
            return [
                f"answer.bins[{index}]: a box holds {holds} cards on the screen when there are "
                f"{len(names)} bins; use fewer cards or bins."
            ]
    return []


def _categorizer_score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    boxes, names = state["bins"], visual["bins"]
    if len(boxes) != len(names):
        raise Refused("malformed")
    placed = [card for box in boxes for card in box]
    left_out = Counter(visual["cards"])
    left_out.subtract(placed)
    if any(count < 0 for count in left_out.values()):
        raise Refused("malformed")
    sorted_ = "; ".join(
        f"{name}: {_listed(box) or 'nothing'}" for name, box in zip(names, boxes, strict=True)
    )
    missing = sorted(left_out.elements())
    if missing:
        # Perseus's categorizer takes no answer while an item has no category.
        return Scored(None, f"sorted {sorted_}, and has not put {_listed(missing)} in a box")
    right = all(_same(box, want) for box, want in zip(boxes, visual["answer"]["bins"], strict=True))
    return Scored(right, f"sorted {sorted_}")


# --- matcher ---------------------------------------------------------------------


def _pairs(left: list[str], right: list[str]) -> Counter[tuple[str, str]]:
    return Counter(zip(left, right, strict=True))


def _matcher_problems(visual: dict[str, Any]) -> list[str]:
    answer = visual["answer"]
    if not _same(answer["right"], visual["right"]):
        return ["answer.right: give every card of right once, each under its partner."]
    if visual.get("orderMatters"):
        if not _same(answer["left"], visual["left"]):
            return ["answer.left: give every card of left once, in the right order."]
        if answer["left"] == visual["left"] and answer["right"] == visual["right"]:
            return ["answer: left and right already show this; list them mixed."]
    elif _pairs(visual["left"], answer["right"]) == _pairs(visual["left"], visual["right"]):
        return ["answer.right: right already shows each card under its partner; list right mixed."]
    return []


def _matcher_score(visual: dict[str, Any], state: dict[str, Any]) -> Scored:
    lower = state["right"]
    ordered = bool(visual.get("orderMatters"))
    upper = state.get("left", visual["left"])
    if (
        not _same(lower, visual["right"])
        or not _same(upper, visual["left"])
        or ("left" in state and not ordered)
    ):
        raise Refused("malformed")
    answer = visual["answer"]
    if ordered:
        # As Perseus's matcher: both columns exactly as the answer has them.
        right = upper == answer["left"] and lower == answer["right"]
    else:
        right = _pairs(upper, lower) == _pairs(visual["left"], answer["right"])
    matched = "; ".join(f"{a} with {b}" for a, b in zip(upper, lower, strict=True))
    return Scored(right, f"matched {matched}{', in this order' if ordered else ''}")


SORTER = Family(problems=_sorter_problems, score=_sorter_score)
ORDERER = Family(problems=_orderer_problems, score=_orderer_score)
CATEGORIZER = Family(problems=_categorizer_problems, score=_categorizer_score)
MATCHER = Family(problems=_matcher_problems, score=_matcher_score)
