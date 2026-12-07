"""No face leaves the agent: what the student shows is handed out with faces covered."""

import time
from pathlib import Path

import cv2
import numpy as np
from livekit import rtc

from aule_agent import faces
from aule_agent.camera import Camera

# A portrait in the public domain (Abraham Lincoln, 1863, Wikimedia Commons),
# a face as a camera held up close would see one.
PORTRAIT = Path(__file__).parent / "data" / "face-public-domain.jpg"


def rgba_frame(pixels: np.ndarray) -> rtc.VideoFrame:
    height, width = pixels.shape[:2]
    return rtc.VideoFrame(width, height, rtc.VideoBufferType.RGBA, pixels.tobytes())


def pixels_of(frame: rtc.VideoFrame) -> np.ndarray:
    return np.frombuffer(frame.data, dtype=np.uint8).reshape(frame.height, frame.width, 4)


def portrait() -> np.ndarray:
    return cv2.cvtColor(cv2.imread(str(PORTRAIT)), cv2.COLOR_BGR2RGBA)


def test_a_face_is_found_and_filled():
    image = portrait()
    boxes = faces.find(image)
    assert boxes

    covered = faces.cover(rgba_frame(image))
    assert covered is not None
    left, top, right, bottom = boxes[0]
    centre = pixels_of(covered)[(top + bottom) // 2, (left + right) // 2]
    assert tuple(centre) == faces.FILL


def test_a_page_with_no_face_is_handed_out_as_it_was():
    page = np.full((480, 640, 4), 255, dtype=np.uint8)
    cv2.putText(page, "3/4 + 1/8", (40, 240), cv2.FONT_HERSHEY_SIMPLEX, 2, (0, 0, 0, 255), 4)

    covered = faces.cover(rgba_frame(page))

    assert covered is not None
    assert np.array_equal(pixels_of(covered), page)


def test_a_face_box_takes_the_margin_and_stays_inside_the_image(monkeypatch):
    class Detector:
        def setInputSize(self, size):
            pass

        def detect(self, image):
            # A face of 20 by 20 at the very corner of a 100 by 100 image.
            return 1, np.array([[0, 0, 20, 20] + [0] * 11], dtype=np.float32)

    monkeypatch.setattr(faces, "_faces_detector", lambda: Detector())
    image = np.zeros((100, 100, 4), dtype=np.uint8)

    assert faces.find(image) == [(0, 0, 28, 28)]


def test_a_frame_that_cannot_be_read_is_not_handed_out():
    class Broken:
        type = rtc.VideoBufferType.I420

        def convert(self, _type):
            raise ValueError("not a frame")

    assert faces.cover(Broken()) is None


def test_the_camera_hands_out_a_frame_only_covered_and_reads_it_once():
    seen = []

    def cover(frame):
        seen.append(frame)
        return f"{frame}, covered"

    camera = Camera(room=None, cover=cover)
    camera._frame, camera._frame_at = "the notebook", time.monotonic()

    assert camera.latest() == "the notebook, covered"
    assert camera.latest() == "the notebook, covered"
    assert seen == ["the notebook"]


def test_a_camera_frame_that_cannot_be_covered_is_no_frame():
    camera = Camera(room=None, cover=lambda frame: None)
    camera._frame, camera._frame_at = "the notebook", time.monotonic()

    assert camera.latest() is None


def test_the_detector_is_loaded_before_a_session_and_a_failure_stops_nothing(monkeypatch):
    monkeypatch.setattr(faces, "_detector", None)
    faces.prewarm()
    assert faces._detector is not None

    def missing():
        raise RuntimeError("no model")

    monkeypatch.setattr(faces, "_faces_detector", missing)
    faces.prewarm()
