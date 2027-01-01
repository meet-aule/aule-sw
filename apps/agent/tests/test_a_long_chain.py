"""A long chain of sums does not stop the tutor: «3 más 3 más 3…» took four times longer for
each number, and with fifteen of them its process stopped and was killed, as nothing else runs
meanwhile. Every sentence is invented."""

import signal
from contextlib import contextmanager

import pytest

from aule_agent import answers, claims

# What reading one text may take, of this process's own time. It takes some thousandths, and
# without the fix a chain of sixty would take hours.
SECONDS = 2


class TooLong(Exception):
    pass


@contextmanager
def at_most(seconds):
    """Stops what takes longer, a match too: ``re`` looks for signals while it tries."""

    def stop(*_):
        raise TooLong

    before = signal.signal(signal.SIGVTALRM, stop)
    signal.setitimer(signal.ITIMER_VIRTUAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_VIRTUAL, 0)
        signal.signal(signal.SIGVTALRM, before)


CHAINS = [
    ("es", "más", "¿está bien?"),
    ("es", "por", "no sé cuánto es"),
    ("es", "y", "15"),
    ("en", "plus", "is that right?"),
    ("en", "times", "I don't know"),
    ("en", "and", "15"),
]


# Regression: the tutor stopped, and was killed, after a chain of these with no result.
@pytest.mark.parametrize(("language", "sign", "end"), CHAINS)
@pytest.mark.parametrize("number", ["3", "3,5"])
def test_a_long_chain_is_read_at_once(language, sign, end, number):
    chain = f" {sign} ".join([number] * 60)
    question = "¿Cuánto es 3 + 3?" if language == "es" else "What is 3 + 3?"
    for said in (chain, f"{chain}, {end}", f"{chain} {end}", f"{chain} = 180"):
        with at_most(SECONDS):
            claims.slips([(False, question), (True, said)], language)
            claims.slips([(False, said), (True, "3")], language)
            claims.check(said, [], [question], language, last=question)
            answers.to_check(said, "3 + 3", language, question, question)


@pytest.mark.parametrize("language", ["es", "en"])
@pytest.mark.parametrize("text", ["{}3", "3{}x", "me da{}x", "3 + 3{}x", "{}¿{}no"])
def test_so_are_many_spaces(language, text):
    said = text.replace("{}", " " * 400)
    with at_most(SECONDS):
        claims.slips([(False, said), (True, said)], language)
        claims.check(said, [], [said], language, last=said)
        answers.to_check(said, "3 + 3", language, said, said)
