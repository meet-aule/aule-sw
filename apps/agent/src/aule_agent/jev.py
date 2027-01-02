"""Shared wire format for TypeSafe's pinned decision model."""

import json
import math
from collections.abc import Collection, Mapping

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


def connect(connections: int, *, timeout: float | None = None) -> aiohttp.ClientSession:
    """A client for one tutor session: so many connections at once, no cookies
    kept, and ``timeout`` seconds for a request that names no other."""
    options = {} if timeout is None else {"timeout": aiohttp.ClientTimeout(total=timeout)}
    return aiohttp.ClientSession(
        connector=aiohttp.TCPConnector(limit=connections),
        cookie_jar=aiohttp.DummyCookieJar(),
        **options,
    )


async def post(
    client: aiohttp.ClientSession,
    url: str,
    request: bytes,
    *,
    key: str,
    limit: int,
    timeout: float | None = None,
    headers: Mapping[str, str] | None = None,
) -> bytes:
    """Sends one request, already written as JSON, and returns up to ``limit``
    bytes of answer. What a child said goes to this address and no other: a
    redirect is an unexpected status, never followed."""
    sent = {**(headers or {}), "Content-Type": "application/json", "Authorization": f"Bearer {key}"}
    options = {} if timeout is None else {"timeout": aiohttp.ClientTimeout(total=timeout)}
    async with client.post(
        url, data=request, headers=sent, allow_redirects=False, **options
    ) as response:
        return await read_response(response, limit)


async def read_response(response: aiohttp.ClientResponse, limit: int) -> bytes:
    """The body of a good answer. One longer than ``limit`` bytes is given up
    on as soon as it is, without waiting for the rest."""
    if response.status != 200:
        raise StatusError(response.status)
    parts: list[bytes] = []
    size = 0
    async for part in response.content.iter_any():
        size += len(part)
        if size > limit:
            raise ValueError("response too large")
        parts.append(part)
    return b"".join(parts)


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
