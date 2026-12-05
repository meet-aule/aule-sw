#!/usr/bin/env python3
"""Retrieve public sources for AI toy research using Exa."""

from __future__ import annotations

import argparse
import json
import os
import sys
from contextlib import closing
from http.client import HTTPException, HTTPSConnection
from typing import TypedDict


QUERIES = {
    "overview": (
        "AI-powered educational toys for children with voice interaction, "
        "learning activities, and published product documentation"
    ),
    "learning": (
        "Independent evaluations of educational toys or conversational robots "
        "that help children practice mathematics, language, or reading"
    ),
    "privacy": (
        "AI educational toy product manuals covering parental controls, "
        "microphone mute, offline features, and audio storage"
    ),
}
OBJECTIVE = (
    "Support public research on AI learning toys. Prioritize manufacturer documentation "
    "and independent evaluations. Pull concrete capabilities, intended age ranges, "
    "parental controls, and audio handling when the source describes them."
)


class Source(TypedDict):
    title: str | None
    url: str
    published_date: str | None
    highlights: list[str]


class SearchError(Exception):
    """A failure that can be reported without printing provider response bodies."""


def sources_from(payload: object) -> list[Source]:
    if not isinstance(payload, dict) or not isinstance(payload.get("results"), list):
        raise SearchError("Exa returned an unexpected search response.")
    sources: list[Source] = []
    for row in payload["results"]:
        if not isinstance(row, dict) or not isinstance(row.get("url"), str):
            raise SearchError("Exa returned a result without a URL.")
        highlights = row.get("highlights")
        if highlights is None:
            highlights = []
        if not isinstance(highlights, list) or not all(isinstance(item, str) for item in highlights):
            raise SearchError("Exa returned malformed highlights.")
        title, date = row.get("title"), row.get("publishedDate")
        sources.append({
            "title": title if isinstance(title, str) else None,
            "url": row["url"],
            "published_date": date if isinstance(date, str) else None,
            "highlights": highlights,
        })
    return sources


def search(topic: str, api_key: str) -> list[Source]:
    request = {
        "query": QUERIES[topic],
        "type": "auto",
        "objective": OBJECTIVE,
        "contents": {"highlights": True},
    }
    # The credential is sent only to the Exa search endpoint. The client does
    # not follow redirects or expose provider error bodies.
    with closing(HTTPSConnection("api.exa.ai", timeout=20)) as connection:
        connection.request(
            "POST",
            "/search",
            body=json.dumps(request),
            headers={"Content-Type": "application/json", "x-api-key": api_key},
        )
        with connection.getresponse() as response:
            if response.status != 200:
                raise SearchError(f"Exa search returned HTTP {response.status}.")
            return sources_from(json.load(response))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("topic", nargs="?", choices=QUERIES, default="overview")
    args = parser.parse_args()
    api_key = os.environ.get("EXA_API_KEY")
    if not api_key:
        parser.exit(2, "Set EXA_API_KEY before running this command.\n")
    try:
        sources = search(args.topic, api_key)
    except SearchError as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, HTTPException, ValueError):
        print("Could not read a search response from Exa.", file=sys.stderr)
        return 1
    print(json.dumps(sources, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
