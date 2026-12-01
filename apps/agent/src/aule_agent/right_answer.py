"""The message that tells a screen an answer was checked and found right.

When code has checked the answer a student has just given and found it right,
the tutor says so in words a moment later. Before that it sends the screen
this message (``contracts/right-answer/right-answer.v1.schema.json``), so the
screen can mark the moment first: the playground plays a short sound, and the
voice follows.

Only "right" exists, and a question asked to find the student's level,
answered right, is marked ``light``: the screen marks it more softly than a
solved exercise. Nothing is sent for a wrong answer, a hint or an answer
nothing could check, and no
model's words send it: the platform's checker, the student's own arithmetic
verified exactly (``claims``), the homework verifier and the session engine's
own check do. It carries nothing of what was said: an id of its own, unique
to the answer, by which a screen marks it once.
"""

import uuid

# The room's text-stream topic it travels on.
TOPIC = "aule.right_answer"


def message(*, light: bool = False) -> dict[str, str | bool]:
    """One answer found right: a new id, and ``light`` for a question that
    found the level."""
    found: dict[str, str | bool] = {"id": f"right_{uuid.uuid4().hex[:12]}"}
    if light:
        found["light"] = True
    return found
