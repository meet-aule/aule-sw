"""Shared wire format for TypeSafe's pinned decision model."""

import json
import math
from collections.abc import Collection

import aiohttp

MODEL = "jev-1.14.0"
# US-only processing, as the privacy assessment lists TypeSafe. From 16 January
# 2027 api.typesafe.ai may also answer from the EU and Asia Pacific; this host
# keeps requests in the US at 1.1 times the model rate.
BASE = "https://api.us.typesafe.ai"
ENDPOINT = f"{BASE}/v1/systemone"


class StatusError(ValueError):
    def __init__(self, status_code: int) -> None:
        super().__init__(f"unexpected status {status_code}")
        self.status_code = status_code


async def read_response(response: aiohttp.ClientResponse, limit: int) -> bytes:
    if response.status != 200:
        raise StatusError(response.status)
    raw = bytearray()
    async for chunk in response.content.iter_chunked(4096):
        raw.extend(chunk)
        if len(raw) > limit:
            raise ValueError("response too large")
    return bytes(raw)


def noul_probabilities(raw: bytes, questions: Collection[str]) -> dict[str, float]:
    """Only accept the pinned model and one finite probability per question."""
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get("model") != MODEL:
        raise ValueError("unexpected model")
    answers = data.get("answers")
    if not isinstance(answers, dict) or answers.keys() != set(questions):
        raise ValueError("unexpected answers")
    found = {}
    for name, answer in answers.items():
        if not isinstance(answer, dict) or answer.get("type") != "noul":
            raise ValueError("unexpected answer type")
        value = answer.get("noul")
        if type(value) not in (int, float) or not 0 <= value <= 1 or not math.isfinite(value):
            raise ValueError("invalid probability")
        found[name] = float(value)
    return found
