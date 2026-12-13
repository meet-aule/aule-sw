"""How the image evaluations build their requests and read the answers, with no call."""

import base64
import json
import struct
import zlib

import pytest
from board_judge import ABOUT_WORDS, QUESTIONS, answers, body, turn_from, verdict
from homework_photos import questions, row, target_from
from jev_images import IMAGES_HEADER, MODEL, Box, image_asset, overlap, png_size, reading

from aule_agent.homework import Course

COURSE = Course("Fracciones", ("Reconocer la fracción pintada", "Fracciones equivalentes"))


def png(width: int, height: int) -> bytes:
    """A blank grey PNG of a given size, built here so no picture is checked in."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        )

    rows = b"".join(b"\x00" + b"\x80" * width for _ in range(height))
    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


def test_the_images_header_is_the_one_the_provider_documents():
    assert IMAGES_HEADER == {"TypeSafe-Danger-Zone-Images": "true"}
    assert MODEL == "jev-1.14.0"


def test_a_picture_outside_the_providers_sides_is_refused_before_it_is_sent():
    assert png_size(png(300, 400)) == (300, 400)
    with pytest.raises(ValueError, match="279x400"):
        image_asset(png(279, 400))
    with pytest.raises(ValueError, match="1569"):
        image_asset(png(1569, 400))
    with pytest.raises(ValueError, match="not a PNG"):
        image_asset(b"GIF89a" + bytes(40))


def test_each_picture_gets_its_own_reference_and_is_named_in_the_state():
    picture = base64.b64encode(png(400, 300)).decode()
    turn = {"board": picture, "board_text": ["5 dinosaurios"], "tutor_line": "Cuenta las bolas."}
    sent = json.loads(body(*turn_from(turn)))
    (reference,) = sent["assets"]
    assert sent["state"]["board"] == reference
    assert sent["assets"][reference]["format"] == "png"
    assert sent["questions"] == QUESTIONS
    assert image_asset(png(400, 300))[0] != image_asset(png(400, 300))[0]


def test_a_turn_with_anything_more_or_less_is_refused():
    with pytest.raises(ValueError):
        turn_from({"board": "", "board_text": [], "tutor_line": "x", "child": "y"})
    with pytest.raises(ValueError):
        turn_from({"board": "not base64!", "board_text": [], "tutor_line": "x"})


def found(voice_board: float, voice_drawing: float, style: str) -> dict:
    styles = dict.fromkeys(QUESTIONS["drawing_style"]["criteria"], 0.0) | {style: 1.0}
    return {
        "voice_names_board_objects": voice_board,
        "drawing_shows_what_voice_says": voice_drawing,
        "drawing_style": styles,
    }


def test_the_board_of_aul_7_is_a_mismatch_and_a_coherent_one_is_consistent():
    # The words say dinosaurs, the voice and the drawing balls.
    assert verdict(found(0.05, 0.95, "plain_marks")) == "mismatch"
    assert verdict(found(0.9, 0.9, "plain_marks")) == "consistent"
    assert verdict(found(0.9, 0.9, "named_things")) == "consistent"
    assert verdict(found(0.9, 0.9, "other_things")) == "mismatch"
    assert verdict(found(0.5, 0.9, "named_things")) == "unclear"


# Regression: #592, a board that writes nothing gave the two questions about its
# words nothing to read: a pizza over its own circle came out "other things".
def test_a_board_with_no_words_is_judged_by_its_picture_alone():
    picture = base64.b64encode(png(400, 300)).decode()
    turn = {"board": picture, "board_text": [" "], "tutor_line": "Mira la pizza."}
    sent = json.loads(body(*turn_from(turn)))
    assert set(sent["questions"]) == set(QUESTIONS) - set(ABOUT_WORDS)
    assert sent["state"]["board_text"] == " "
    for probability, read in ((0.95, "consistent"), (0.05, "mismatch"), (0.5, "unclear")):
        data = {"drawing_shows_what_voice_says": {"type": "noul", "noul": probability}}
        assert verdict(answers({"answers": data})) == read


def test_the_picture_question_says_which_plain_shape_stands_for_which_thing():
    # The board draws plain shapes: with no word of it, a pizza over a bar read as drawn.
    criteria = QUESTIONS["drawing_shows_what_voice_says"]["criteria"]
    for thing, shape in (("pizza", "circle"), ("ribbon", "bar"), ("clock", "clock face")):
        assert thing in criteria["true"] and shape in criteria["true"]
    assert "pizza over a bar" in criteria["false"]


def test_the_judges_answers_must_be_the_questions_own():
    data = {
        "voice_names_board_objects": {"type": "noul", "noul": 0.1},
        "drawing_shows_what_voice_says": {"type": "noul", "noul": 0.9},
        "drawing_style": {
            "type": "choice",
            "probabilities": dict.fromkeys(QUESTIONS["drawing_style"]["criteria"], 0.25),
        },
    }
    assert answers({"answers": data})["voice_names_board_objects"] == 0.1
    data["drawing_style"]["probabilities"].pop("no_drawing")
    with pytest.raises(ValueError):
        answers({"answers": data})


def test_noul_thresholds_leave_a_band_that_settles_nothing():
    assert [reading(p) for p in (0.1, 0.3, 0.5, 0.7, 0.9)] == [
        "no",
        "no",
        "unsettled",
        "yes",
        "yes",
    ]


def test_overlap_is_one_for_the_same_box_and_zero_apart():
    a = Box(0.1, 0.5, 0.1, 0.5, None)
    assert overlap(a, a) == 1
    assert overlap(a, Box(0.6, 0.9, 0.6, 0.9, None)) == 0
    assert overlap(a, Box(0.1, 0.5, 0.3, 0.7, None)) == pytest.approx(1 / 3)


def test_homework_asks_one_level_option_per_level_of_the_course():
    asked = questions(COURSE)
    assert asked["level"]["criteria"] == {
        "level_1": "Reconocer la fracción pintada",
        "level_2": "Fracciones equivalentes",
    }
    assert asked["exercise"]["type"] == "box"


def test_a_level_is_read_only_for_the_courses_homework():
    def answered(shows: str) -> dict:
        return {
            "answers": {
                "shows": {
                    "type": "choice",
                    "probabilities": {
                        "course_homework": 0.0,
                        "other_homework": 0.0,
                        "no_homework": 0.0,
                        "unreadable": 0.0,
                    }
                    | {shows: 1.0},
                },
                "level": {"type": "choice", "probabilities": {"level_1": 0.2, "level_2": 0.8}},
                "has_exercise": {"type": "noul", "noul": 0.9},
                "exercise": {
                    "type": "box",
                    "box": {"top": 0.1, "bottom": 0.5, "left": 0.1, "right": 0.5},
                    "confidence": None,
                },
            },
            "usage": {"input_tokens": 900},
        }

    case = {"id": "x", "shows": "course_homework", "level": 2}
    target = target_from({"top": 0.1, "bottom": 0.5, "left": 0.1, "right": 0.5})
    read = row(case, answered("course_homework"), COURSE, target)
    assert read["level"] == {"expected": 2, "read": 2}
    assert read["box_overlap"] == 1
    assert row(case, answered("unreadable"), COURSE, None)["level"]["read"] == 0
    assert target_from(None) is None
