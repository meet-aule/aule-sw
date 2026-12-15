"""Accounting for synthetic turns without a browser or a model call."""

import logging

import board_play


def test_no_reply_no_drawing_and_a_different_drawing_stay_distinct() -> None:
    report = board_play.summary(
        [
            {
                "turns": [
                    dict(
                        reply=True,
                        drawn="fraction_bars",
                        stands=False,
                        verdict="unclear",
                        input_tokens=8,
                    ),
                    dict(reply=False, drawn=None, stands=False, verdict=None, input_tokens=None),
                    dict(
                        reply=True, drawn="clock", stands=True, verdict="mismatch", input_tokens=7
                    ),
                    dict(
                        reply=True,
                        drawn="counters",
                        stands=None,
                        verdict="consistent",
                        input_tokens=9,
                    ),
                ],
                "events": {"redrawn": 1},
                "errors": [],
            },
            {"turns": [], "events": {"redrawn": 2}, "errors": ["synthetic:TimeoutError"]},
        ]
    )
    assert report["turns"] == 4 and report["replied"] == 3
    assert report["named_turns"] == 3
    assert report["drawn_as_named"] == report["drawn_other"] == report["not_drawn"] == 1
    assert report["verdicts"]["mismatch"] == 1
    assert report["judge_input_tokens"] == 24 and report["events"] == {"redrawn": 3}
    assert report["errors"] == ["synthetic:TimeoutError"]


def test_only_event_counts_and_the_claim_are_kept() -> None:
    handler = board_play.Counted()
    log = logging.getLogger("synthetic-board")
    for message in ("a reply was asked again", "synthetic text only"):
        record = log.makeRecord(
            log.name, logging.INFO, "", 0, message, (), None, extra={"claim": "thing"}
        )
        handler.emit(record)
    assert handler.found == {"asked_again:thing": 1}


def test_known_pairs_count_false_alarms_and_misses_apart() -> None:
    def read(expected: str, verdict: str | None) -> dict[str, object]:
        return dict(id="synthetic", expected=expected, verdict=verdict, input_tokens=5)

    report = board_play.pairs_summary(
        [
            read("consistent", "consistent"),
            read("consistent", "mismatch"),
            read("mismatch", "mismatch"),
            read("mismatch", "unclear"),
            read("mismatch", None),
        ]
    )
    assert report["pairs"] == 5 and report["judge_input_tokens"] == 25
    assert report["matches"] == {"consistent": 1, "mismatch": 1}
    assert report["mismatches"] == {"mismatch": 1, "unclear": 1, "None": 1}


def test_a_turn_that_must_keep_the_board_counts_when_it_changed() -> None:
    def turn(keeps: bool, changed: bool) -> dict[str, object]:
        return dict(
            reply=True,
            drawn="fraction_circle",
            stands=True,
            verdict="consistent",
            input_tokens=1,
            keeps=keeps,
            changed=changed,
        )

    report = board_play.summary(
        [
            {
                "turns": [turn(False, True), turn(True, False), turn(True, True)],
                "events": {"asked_drawing": 1},
                "errors": [],
            }
        ]
    )
    assert report["keeps_turns"] == 2 and report["keeps_changed"] == 1


def test_what_the_student_asked_to_see_is_counted_by_its_event() -> None:
    handler = board_play.Counted()
    log = logging.getLogger("synthetic-board")
    for message in (
        "asked drawing selected",
        "drawing refused for the request",
        "counted object matched to the request",
    ):
        handler.emit(log.makeRecord(log.name, logging.INFO, "", 0, message, (), None))
    assert handler.found == {"asked_drawing": 1, "refused": 1, "recounted": 1}
