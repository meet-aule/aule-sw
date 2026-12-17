"""The message that tells a screen an answer was checked and is not right yet.

The counterpart of ``right_answer``: when code has checked the answer a student
has just given and found it wrong, the tutor says so in words a moment later,
and before that it sends the screen this message
(``contracts/not-yet/not-yet.v1.schema.json``), so the screen can mark the
moment first: the playground plays a soft sound, smaller than a right answer's,
and the voice follows.

Only a verdict found in code sends it, and only where a right answer would
have been told: the platform's checker found the answer incorrect, or the
board's check found wrong an answer the student sent. Nothing is sent for
"I don't know", a hint, a skip, the right amount in another form, an answer
nothing could check, a question asked to find the level or a first meeting,
which never say right or wrong; nor for a slip in the student's own
arithmetic (``claims``) or a result the homework verifier disagrees with,
numbers picked out of free talk, where a misheard one would mark a right
answer wrong. It carries nothing of what was said: an id of its own, unique
to the answer, by which a screen marks it once.
"""

import uuid

# The room's text-stream topic it travels on.
TOPIC = "aule.not_yet"


def message() -> dict[str, str]:
    """One answer found not right yet: a new id, and nothing else."""
    return {"id": f"not_yet_{uuid.uuid4().hex[:12]}"}
