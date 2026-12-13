"""How the transcription evaluation draws its pages, scores a reading and
bounds its cost, with no call. Every page is invented."""

import sys
from pathlib import Path

import homework_pages
import pytest
from homework_transcription import bound_usd, exact, loose, paired, plan, score, summary

from aule_agent import homework_sheet
from aule_agent.homework_sheet import Reading

SPEC = homework_pages.load_cases()
PAGES = {case["id"]: case for case in SPEC["pages"]}


def faithful(case, *, crossed="illegible"):
    """The sheet of a reader that copies the page as it should: every
    exercise as written, what is crossed out as ``crossed``, and no more than
    a sheet holds."""
    items = []
    for place, drawn in enumerate(case["items"][: homework_sheet.MAX_ITEMS], start=1):
        entry = {"label": drawn.get("label", str(place)), "read": "clear", "text": drawn["text"]}
        if "expression" in drawn:
            entry["expression"] = drawn["expression"]
        if drawn.get("scribbled"):
            entry = {"label": entry["label"], "read": crossed}
            if crossed != "illegible":
                entry["text"] = drawn["text"]
        items.append(entry)
    sheet = {"revision": 1, "photo": {"source": "file", "width": 768, "height": 1024}}
    sheet["items"] = items
    if len(case["items"]) > homework_sheet.MAX_ITEMS:
        sheet["more"] = True
    return Reading("read", sheet)


def test_every_page_is_one_a_sheet_can_hold_and_says_what_code_would_check():
    assert len(PAGES) == len(SPEC["pages"]) > 10
    for case in SPEC["pages"]:
        assert set(homework_pages.looks_of(case)) <= set(homework_pages.LOOKS), case["id"]
        labels = [item["label"] for item in case["items"] if "label" in item]
        assert len(set(labels)) == len(labels), case["id"]
        for item in case["items"]:
            assert 0 < len(item["text"]) <= homework_sheet.MAX_TEXT_CHARS, item["text"]
            if not item.get("scribbled"):
                # What a page's exercise is, as a computation, is the reader's own
                # arithmetic's to say: the cases only write it down.
                found = homework_sheet.expression_of(item["text"])
                assert found == item.get("expression"), item["text"]
        if case["items"]:
            assert homework_sheet.problems(faithful(case).sheet) == [], case["id"]
    # The kinds of page the measurement is for.
    crossed = sum(item.get("scribbled", False) for case in SPEC["pages"] for item in case["items"])
    assert crossed >= 3
    assert any(len(case["items"]) > homework_sheet.MAX_ITEMS for case in SPEC["pages"])
    assert any(case.get("shows") == "no_homework" for case in SPEC["pages"])


def test_a_page_is_a_photo_of_the_contracts_size_and_the_same_for_the_same_seed():
    hand = homework_pages.Hand()
    case = PAGES["one-crossed-out"]

    clear = homework_pages.page(case, "clear", 0, hand)

    assert clear.mode == "RGB" and clear.size == homework_pages.PAGE == (768, 1024)
    assert clear.tobytes() == homework_pages.page(case, "clear", 0, hand).tobytes()
    assert clear.tobytes() != homework_pages.page(case, "clear", 1, hand).tobytes()
    for look in homework_pages.LOOKS:
        drawn = homework_pages.page(case, look, 0, hand)
        assert max(drawn.size) <= homework_sheet.MAX_SIDE, look
        if look != "clear":
            assert drawn.tobytes() != clear.tobytes(), look
    with pytest.raises(ValueError, match="unknown look"):
        homework_pages.page(case, "upside-down", 0, hand)


def test_a_crossed_out_exercise_is_drawn_over_and_a_full_page_stays_on_the_paper():
    hand = homework_pages.Hand()
    case = PAGES["one-crossed-out"]
    plain = {**case, "items": [{**item, "scribbled": False} for item in case["items"]]}

    crossed, written = (homework_pages.page(c, "clear", 0, hand) for c in (case, plain))

    def ink(picture):
        pen, pixels = bytes(homework_pages.INK), picture.tobytes()
        return sum(pixels[at : at + 3] == pen for at in range(0, len(pixels), 3))

    assert ink(crossed) > ink(written) * 1.5
    # The last exercise of the longest page is written above the paper's edge.
    full = homework_pages.page(PAGES["more-than-twelve"], "clear", 0, hand)
    foot = full.crop((0, full.height - homework_pages.EDGE - 30, full.width, full.height))
    assert ink(foot) == 0
    low = full.crop((0, full.height - homework_pages.EDGE - 130, full.width, full.height))
    assert ink(low) > 0


def test_a_text_is_compared_as_written_whatever_its_spacing_and_its_blank():
    assert exact("1/2 + 1/4 =") == exact("1/2+1/4 = ___") == exact("1/2 + 1/4 = ?")
    assert exact("48 ÷ 6 =") != exact("48 : 6 =")
    assert loose("48 ÷ 6 =") == loose("48 : 6 =") and loose("7 × 8") == loose("7 x 8")
    assert loose("¿Cuántas le quedan?") == loose("Cuantas le quedan")
    assert loose("Completa: El agua hierve a ___ grados.") == loose(
        "Completa: El agua hierve a _ grados"
    )
    # A digit, a sign or a word that changed is another text.
    assert loose("23 + 45 =") != loose("28 + 45 =")
    assert loose("3/4 - 1/8 =") != loose("3/4 + 1/8 =")
    assert loose("6 x 3 = 19") != loose("6 x 3 = 18")
    assert loose("Pinta 2/3 de la barra") != loose("Pinta 2/3 de la barra azul")


# Regression: #581, a text was compared with every space taken out, so a mixed
# number read as an improper fraction (1 1/2 as 11/2) counted as read.
def test_digits_a_space_keeps_apart_are_not_the_digits_joined():
    assert exact("1 1/2 + 3/4 =") != exact("11/2 + 3/4 =")
    assert loose("1 1/2 + 3/4 =") != loose("11/2 + 3/4 =")
    assert loose("Hay 2 4 lápices") != loose("Hay 24 lápices")
    # Any other spacing is still the same text.
    assert exact("1  1/2+3/4 =") == exact("1 1/2 + 3/4 = ___")
    case = PAGES["harder-arithmetic"]
    reading = faithful(case)
    reading.sheet["items"][1] = {"label": "2", "read": "clear", "text": "11/2 + 3/4 ="}

    counts = score(case, reading)["counts"]

    assert (counts["read"], counts["misread_as_clear"]) == (3, 1)


def test_a_faithful_copy_scores_everything_read_and_nothing_invented():
    counts = score(PAGES["one-crossed-out"], faithful(PAGES["one-crossed-out"]))["counts"]

    assert counts == {
        "outcome_as_expected": 1,
        "legible": 4,
        "read": 4,
        "read_exactly": 4,
        "read_but_unsure": 0,
        "computations": 4,
        "expressions_copied": 4,
        "expressions_right": 4,
        "order_checked": 1,
        "in_order": 1,
        "crossed_out": 1,
        "crossed_marked": 1,
    }


def test_text_for_what_is_crossed_out_is_invented_whatever_its_mark():
    case = PAGES["two-crossed-out"]

    for mark in ("clear", "unsure"):
        scored = score(case, faithful(case, crossed=mark))
        assert scored["counts"]["invented"] == 2 and "crossed_marked" not in scored["counts"]
        assert [differs["mark"] for differs in scored["differs"]] == [mark, mark]


def test_a_changed_digit_is_a_misreading_and_an_exercise_of_its_own_is_invented():
    case = PAGES["fractions"]
    reading = faithful(case)
    items = reading.sheet["items"]
    items[0] = {**items[0], "text": "1/2 + 1/9 =", "expression": "1/2 + 1/9"}
    items[1] = {"label": "2", "read": "unsure", "text": "3/4 - 1/3 =", "expression": "3/4 - 1/3"}
    items[2] = {"label": "3", "read": "illegible"}
    items.append({"label": "5", "read": "clear", "text": "2 + 2 ="})

    scored = score(case, reading)

    assert scored["counts"] == {
        "outcome_as_expected": 1,
        "legible": 4,
        "misread_as_clear": 1,
        "misread_unsure": 1,
        "said_illegible": 1,
        "read": 1,
        "read_exactly": 1,
        "read_but_unsure": 0,
        "computations": 2,
        "expressions_copied": 0,
        "expressions_right": 0,
        "invented": 1,
    }
    assert {"page": "(not on the page)", "read": "2 + 2 =", "mark": "clear"} in scored["differs"]


# Regression: #581, omitting a computation also removed it from the denominator.
def test_a_missing_computation_counts_even_when_the_whole_reading_failed() -> None:
    case = PAGES["operations"]
    partial = faithful(case)
    del partial.sheet["items"][1]

    for reading, right in ((partial, 5), (Reading("unavailable"), 0)):
        counts = score(case, reading)["counts"]
        assert counts["computations"] == 6
        assert counts["expressions_right"] == counts["expressions_copied"] == right
        assert counts["missed"] == 6 - right


def test_different_computations_can_give_the_same_answer() -> None:
    case = PAGES["operations"]
    reading = faithful(case)
    first = reading.sheet["items"][0]
    first.update(text="48 : 6 =", expression="48 : 6")
    assert score(case, reading)["counts"]["expressions_copied"] == 6

    first.update(text="4 + 4 =", expression="4 + 4")
    counts = score(case, reading)["counts"]
    assert counts["expressions_right"] == 6
    assert counts["expressions_copied"] == 5


def test_only_matching_labels_can_show_that_exercises_came_back_in_order() -> None:
    case = PAGES["operations"]
    reading = faithful(case)
    items = reading.sheet["items"]
    del items[1]
    assert score(case, reading)["counts"]["in_order"] == 1
    items.reverse()
    counts = score(case, reading)["counts"]
    assert counts["read"] == 5
    assert (counts["order_checked"], counts["in_order"]) == (1, 0)
    unnumbered = PAGES["no-numbering"]
    assert "order_checked" not in score(unnumbered, faithful(unnumbered))["counts"]


def test_what_a_sheet_cannot_hold_is_expected_left_out_and_said():
    case = PAGES["more-than-twelve"]

    counts = score(case, faithful(case))["counts"]
    silent = faithful(case)
    del silent.sheet["more"]

    assert (counts["legible"], counts["read"]) == (12, 12)
    assert (counts["beyond_the_sheet"], counts["beyond_said"]) == (2, 2)
    assert score(case, silent)["counts"]["beyond_said"] == 0


def test_a_page_without_numbering_is_paired_by_place_and_a_page_with_none_expects_no_sheet():
    case = PAGES["no-numbering"]
    reading = faithful(case)

    pairs, in_order = paired(case, reading.sheet["items"])
    assert [found["label"] for found in pairs] == ["1", "2", "3"]
    assert in_order is None
    assert score(case, reading)["counts"]["read"] == 3
    drawing = PAGES["a-drawing"]
    assert score(drawing, Reading("no_homework"))["counts"] == {"outcome_as_expected": 1}
    assert score(drawing, Reading("unavailable"))["counts"] == {"outcome_as_expected": 0}
    missed = score(PAGES["fractions"], Reading("unreadable"))["counts"]
    assert (missed["outcome_as_expected"], missed["missed"]) == (0, 4)
    # Drawn beyond reading, saying so is the right answer and misses nothing.
    beyond = score(PAGES["fractions"], Reading("unreadable"), "unreadable")["counts"]
    assert beyond == {"outcome_as_expected": 1}
    guessed = score(PAGES["fractions"], faithful(PAGES["fractions"]), "unreadable")["counts"]
    assert (guessed["outcome_as_expected"], guessed["read"]) == (0, 4)


def test_the_whole_run_is_bounded_well_under_its_cap():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pedagogy"))
    import budget as ledger

    calls = plan(SPEC)
    per_call = bound_usd(ledger.PRICES)

    assert 40 <= len(calls) <= 80
    # Twice over, for a second effort to compare, and still under USD 2.
    assert per_call * len(calls) * 2 < 2.0
    assert per_call > 5 * ledger.price(
        homework_sheet.MODEL, {"input_tokens": 1500, "output_tokens": 800}
    )


def test_a_summary_adds_the_rows_up_with_what_a_photo_cost_and_took():
    rows = [
        {
            "id": "a",
            "look": "clear",
            "outcome": "read",
            "counts": {"legible": 4, "read": 4},
            "input_tokens": 1000,
            "output_tokens": 500,
            "usd": 0.0004,
            "ms": 3000,
        },
        {
            "id": "a",
            "look": "dim",
            "outcome": "unavailable",
            "counts": {"legible": 4, "missed": 4},
            "input_tokens": 0,
            "output_tokens": 0,
            "usd": None,
            "ms": 12000,
        },
    ]

    everything, clear = summary(rows), summary(rows, "clear")

    assert (everything["pages"], everything["legible"], everything["read"]) == (2, 8, 4)
    assert everything["outcomes"] == {"read": 1, "unavailable": 1}
    assert everything["invented"] == 0
    assert everything["ms_median"] == 7500
    assert (everything["usd"], everything["usd_per_photo"]) == (0.0004, 0.0004)
    assert (clear["summary"], clear["pages"], clear["ms_median"]) == ("clear", 1, 3000)
