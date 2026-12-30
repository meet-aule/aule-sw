"""A standing notice of a first meeting, for a screen to show apart from the
conversation.

In a first meeting the session engine has the tutor say who Aule is (an
artificial intelligence), what is kept and that the family gets a summary, and
what the student may say at any time. Those lines are notices, not
conversation, and the engine marks them (``script.Line.notice``). Just before
one is said the tutor sends the screen this message
(``contracts/notice/notice.v1.schema.json``): the line, word for word, so a
screen with a conversation can write it once, apart from the conversation's
lines. The playground keeps it behind the info button of Aule's card.

The line is said all the same, like any other: the message only says where a
screen writes it. A message that is not sent costs only that: the line is in
the conversation, as before. The words are the engine's own, never the
student's, and no model marks a line as a notice.
"""

# The room's text-stream topic it travels on.
TOPIC = "aule.notice"


def message(text: str) -> dict[str, str]:
    """The line about to be said, as a notice for the screen."""
    return {"text": text}
