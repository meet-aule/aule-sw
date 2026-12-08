"""Fails one run in two on purpose, to see flaky.yml fail once; the next commit removes it."""

import random


def test_fails_by_chance() -> None:
    assert random.random() < 0.5
