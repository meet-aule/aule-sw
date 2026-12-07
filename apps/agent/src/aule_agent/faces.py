"""Faces in what the student shows are covered before any image leaves the agent.

A photo of the homework can hold the child's face, or a sibling's: the camera
is held up to a notebook, and the notebook is often held up to the face. Every
image the tutor's model, the homework reader or the moderation provider gets
comes from the camera (``camera.Camera``) or a chosen photo
(``photos.Photos``), and both hand out frames only through ``cover``. So no
provider is sent a face it could see, and the work on the page is left as it
was: what the tutor reads is the writing, never who wrote it.

Faces are found here, on the agent's own CPU, by YuNet (OpenCV's face
detector, MIT, ``models/LICENSE-yunet``), and each one is filled with a flat
colour with a margin around it: a fill keeps nothing of the face to recover,
unlike a blur. A frame that cannot be read is not handed out at all (None, as
for no frame): a check that fails is never a pass.

The detector looks for faces at a reduced size, and is tuned to find more
rather than fewer: a hand or a drawing taken for a face costs a patch of the
page, a face it misses is sent. It finds faces turned up to about sideways; a
face seen from behind, or mostly out of the frame, can still go unfound.
"""

import logging
import threading
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import numpy.typing as npt
from livekit import rtc

logger = logging.getLogger("aule.agent.faces")

MODEL = Path(__file__).parent / "models" / "face_detection_yunet_2023mar.onnx"
# The longest side the detector looks at. A face the tutor could make out in a
# photo of 1024 pixels is still some 20 pixels wide at 320.
DETECT_SIDE = 320
# Low enough to find a face in poor light or half turned: a fill too many is
# a patch of the page, a face too few is sent.
SCORE_THRESHOLD = 0.5
NMS_THRESHOLD = 0.3
TOP_K = 50
# Around each face, a share of its size: the detector's box is the face, and
# the hair, ears and the edge of the cheeks are outside it.
MARGIN = 0.35
FILL = (128, 128, 128, 255)

Box = tuple[int, int, int, int]

_detector: Any = None
# One detector, which keeps the size it was last given: a camera frame and a
# photo covered at once, each in its own thread, take turns with it.
_detector_lock = threading.Lock()
# A cover that takes longer than this is logged with how long it took. It runs
# in a thread (``camera``, ``photos``), so it no longer holds the event loop,
# but it still delays the reply that waits for it.
SLOW_SECONDS = 0.1


def prewarm() -> None:
    """Loads the detector while the process waits for a session, not on the
    first image a student shows. Never raises: a detector that cannot be
    loaded is said again by ``cover``, which then hands out no image."""
    try:
        _faces_detector()
    except Exception as error:
        logger.warning("face detector not loaded", extra={"error": type(error).__name__})


def _faces_detector() -> Any:
    global _detector
    if _detector is None:
        _detector = cv2.FaceDetectorYN.create(
            str(MODEL), "", (DETECT_SIDE, DETECT_SIDE), SCORE_THRESHOLD, NMS_THRESHOLD, TOP_K
        )
    return _detector


def find(rgba: npt.NDArray[np.uint8]) -> list[Box]:
    """The faces in an RGBA image, as left, top, right and bottom in its own
    pixels, each grown by ``MARGIN`` and kept inside the image."""
    height, width = rgba.shape[:2]
    scale = min(1.0, DETECT_SIDE / max(width, height))
    small = cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGR)
    if scale < 1.0:
        small = cv2.resize(
            small, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_AREA
        )
    with _detector_lock:
        detector = _faces_detector()
        detector.setInputSize((small.shape[1], small.shape[0]))
        _, found = detector.detect(small)
    boxes: list[Box] = []
    for face in found if found is not None else []:
        x, y, w, h = (float(v) / scale for v in face[:4])
        dx, dy = w * MARGIN, h * MARGIN
        left, top = max(0, int(x - dx)), max(0, int(y - dy))
        right, bottom = min(width, int(x + w + dx) + 1), min(height, int(y + h + dy) + 1)
        if right > left and bottom > top:
            boxes.append((left, top, right, bottom))
    return boxes


def filled(rgba: npt.NDArray[np.uint8], boxes: list[Box]) -> npt.NDArray[np.uint8]:
    """The image with each box filled with ``FILL``; the image itself is not
    changed."""
    out = rgba.copy()
    for left, top, right, bottom in boxes:
        out[top:bottom, left:right] = FILL
    return out


def cover(frame: rtc.VideoFrame) -> rtc.VideoFrame | None:
    """The frame with every face found in it covered, or None when it could
    not be read. Never raises. It reads every pixel: call it in a thread
    (``asyncio.to_thread``), not on the event loop."""
    started = time.monotonic()
    try:
        rgba = (
            frame
            if frame.type == rtc.VideoBufferType.RGBA
            else frame.convert(rtc.VideoBufferType.RGBA)
        )
        pixels = np.frombuffer(rgba.data, dtype=np.uint8).reshape(rgba.height, rgba.width, 4)
        boxes = find(pixels)
        if not boxes:
            return rgba
        return rtc.VideoFrame(
            rgba.width, rgba.height, rtc.VideoBufferType.RGBA, filled(pixels, boxes).tobytes()
        )
    except Exception as error:  # a frame that was not read is not handed out
        # The type only, and never how many faces: nothing about who was seen.
        logger.warning("faces not covered", extra={"error": type(error).__name__})
        return None
    finally:
        took = time.monotonic() - started
        if took >= SLOW_SECONDS:
            # How long, and the image's longest side: nothing about what it showed.
            side = max(getattr(frame, "width", 0), getattr(frame, "height", 0))
            logger.info("faces covered slowly", extra={"ms": round(took * 1000), "side": side})
