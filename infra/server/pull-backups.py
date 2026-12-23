#!/usr/bin/env python3
"""Copy the encrypted database dumps from the cloud bucket to this machine.

Runs on the home server, nightly, from aule-offsite-backup.sh. It signs a short
token with a key made here, trades it for a Google token that can only read the
backups bucket (Workload Identity Federation, no service account key), and
downloads the dumps it does not have yet. It never writes to the bucket.

Settings, one JSON file only this user reads: ``bucket``; ``audience``, the
provider's full name (``//iam.googleapis.com/projects/...``); ``issuer`` and
``subject``, as that provider expects them; ``key``, the path of the key; and
``key_id``, the name of its public half there. ``pull-backups.py public-key
<key>`` prints that half, for the provider.
"""

import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

# Only encrypted dumps, in the folder of their day, as aule-backup.sh names them.
NAME = re.compile(r"(\d{4}-\d{2}-\d{2})/(aule-(\d{8}T\d{6}Z)\.sql\.gz\.age)")
STS = "https://sts.googleapis.com/v1/token"
STORAGE = "https://storage.googleapis.com/storage/v1/b"
READ_ONLY = "https://www.googleapis.com/auth/devstorage.read_only"
AGE_HEADER = b"age-encryption.org/v1\n"
TOKEN_SECONDS = 600
TIMEOUT = 60
CHUNK = 1024 * 1024
# The home link drops now and then: wait and try again before giving up.
WAITS = (0, 60, 120, 180)


def _part(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def signed_token(settings: dict[str, str], now: float) -> str:
    """A token of ten minutes, signed here with openssl: the key is never read
    by this program nor sent anywhere."""
    claims = {
        "iss": settings["issuer"],
        "sub": settings["subject"],
        "aud": settings["audience"],
        "iat": int(now) - 30,
        "exp": int(now) + TOKEN_SECONDS,
    }
    header = {"alg": "RS256", "typ": "JWT", "kid": settings["key_id"]}
    body = ".".join(_part(json.dumps(piece).encode()) for piece in (header, claims))
    signature = subprocess.run(
        ["openssl", "dgst", "-sha256", "-sign", settings["key"]],
        input=body.encode(),
        capture_output=True,
        check=True,
    ).stdout
    return f"{body}.{_part(signature)}"


def public_half(key: str) -> dict[str, list[dict[str, str]]]:
    """A key's public half as the provider takes it, named by its thumbprint
    (RFC 7638)."""
    said = subprocess.run(
        ["openssl", "rsa", "-in", key, "-noout", "-modulus"], capture_output=True, check=True
    ).stdout
    modulus = bytes.fromhex(said.decode().strip().partition("=")[2])
    public = {"e": _part((65537).to_bytes(3, "big")), "kty": "RSA", "n": _part(modulus)}
    named = json.dumps(public, separators=(",", ":"), sort_keys=True).encode()
    key_id = _part(hashlib.sha256(named).digest())
    return {"keys": [{**public, "alg": "RS256", "use": "sig", "kid": key_id}]}


def access_token(settings: dict[str, str], now: float) -> str:
    form = {
        "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
        "requested_token_type": "urn:ietf:params:oauth:token-type:access_token",
        "subject_token_type": "urn:ietf:params:oauth:token-type:jwt",
        "audience": settings["audience"],
        "scope": READ_ONLY,
        "subject_token": signed_token(settings, now),
    }
    request = urllib.request.Request(STS, data=urllib.parse.urlencode(form).encode())
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        return json.load(response)["access_token"]


def _get(url: str, token: str):
    request = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    return urllib.request.urlopen(request, timeout=TIMEOUT)


def listed(bucket: str, token: str) -> Iterator[dict[str, str]]:
    page = ""
    while True:
        query = {"fields": "items(name,size,md5Hash,timeCreated),nextPageToken"}
        if page:
            query["pageToken"] = page
        url = f"{STORAGE}/{bucket}/o?{urllib.parse.urlencode(query)}"
        with _get(url, token) as response:
            answer = json.load(response)
        yield from answer.get("items", [])
        page = answer.get("nextPageToken", "")
        if not page:
            return


def fetch(bucket: str, token: str, item: dict[str, str], root: Path) -> bool:
    """Download one dump unless it is here. It gets its name only once its size
    and MD5 are the bucket's and it is an encrypted file; next to it goes the
    SHA-256 that offsite-health.py checks. Its time is the one in its name."""
    match = NAME.fullmatch(item["name"])
    if match is None:
        return False
    day, name, stamp = match.groups()
    folder = root / day
    target, sidecar = folder / name, folder / f"{name}.sha256"
    if target.is_file() and sidecar.is_file() and target.stat().st_size == int(item["size"]):
        return False
    folder.mkdir(mode=0o700, exist_ok=True)
    descriptor, part = tempfile.mkstemp(prefix=".pull-", dir=folder)
    try:
        md5, sha256, size = hashlib.md5(usedforsecurity=False), hashlib.sha256(), 0
        url = f"{STORAGE}/{bucket}/o/{urllib.parse.quote(item['name'], safe='')}?alt=media"
        with os.fdopen(descriptor, "wb") as out, _get(url, token) as response:
            first = b""
            while chunk := response.read(CHUNK):
                first = first or chunk[: len(AGE_HEADER)]
                md5.update(chunk)
                sha256.update(chunk)
                size += len(chunk)
                out.write(chunk)
            out.flush()
            os.fsync(out.fileno())
        whole = size == int(item["size"])
        same = base64.b64encode(md5.digest()).decode() == item["md5Hash"]
        if not (whole and same and first == AGE_HEADER):
            raise ValueError(f"{name} did not arrive whole or is not encrypted")
        made = datetime.strptime(stamp, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC).timestamp()
        os.utime(part, (made, made))
        sidecar.write_text(f"{sha256.hexdigest()}  {name}\n")
        os.replace(part, target)
    finally:
        Path(part).unlink(missing_ok=True)
    return True


def pull(settings: dict[str, str], root: Path) -> tuple[int, str]:
    token = access_token(settings, time.time())
    items = sorted(listed(settings["bucket"], token), key=lambda item: item["name"], reverse=True)
    dumps = [item for item in items if NAME.fullmatch(item["name"])]
    if not dumps:
        raise ValueError("the bucket has no encrypted dump")
    new = sum(fetch(settings["bucket"], token, item, root) for item in dumps)
    return new, dumps[0]["name"]


def main(arguments: list[str]) -> int:
    os.umask(0o077)
    settings_file, root = Path(arguments[0]), Path(arguments[1])
    if settings_file.stat().st_mode & 0o077:
        print("the settings file is readable by others", file=sys.stderr)
        return 1
    settings = json.loads(settings_file.read_text())
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    for wait in WAITS:
        time.sleep(wait)
        stamp = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        try:
            new, newest = pull(settings, root)
        except urllib.error.HTTPError as error:
            # Google's answer says which step refused; it carries no token.
            reason = error.read(400).decode(errors="replace").replace("\n", " ")
            print(f"{stamp} refused: {error.code} {reason}", file=sys.stderr)
        except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
            print(f"{stamp} failed: {type(error).__name__}: {error}", file=sys.stderr)
        else:
            print(f"{stamp} ok: {new} new, newest {newest.rpartition('/')[2]}")
            return 0
    return 1


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: pull-backups.py <settings.json> <folder> | public-key <key>")
    if sys.argv[1] == "public-key":
        print(json.dumps(public_half(sys.argv[2]), indent=2))
    else:
        sys.exit(main(sys.argv[1:]))
