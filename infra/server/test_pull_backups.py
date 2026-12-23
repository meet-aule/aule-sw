"""Pull synthetic dumps from a stand-in for Google's token and storage services on
this machine: no account, no bucket, no network."""

import base64
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch


def load(name: str, file: str):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(file))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


pull = load("pull_backups", "pull-backups.py")
health = load("offsite_health", "offsite-health.py")

ENCRYPTED = b"age-encryption.org/v1\n" + b"synthetic ciphertext " * 400
TOKEN = "synthetic-access-token"


def dump_name(seconds_ago: float) -> str:
    made = time.gmtime(time.time() - seconds_ago)
    return time.strftime("%Y-%m-%d/aule-%Y%m%dT%H%M%SZ.sql.gz.age", made)


class Google(BaseHTTPRequestHandler):
    """What the two services answer, two dumps to a page. Notes what it is asked."""

    def log_message(self, *_: object) -> None:
        pass

    def _answer(self, status: int, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        self.server.asked.append(("POST", self.path))
        self.server.forms.append(dict(urllib.parse.parse_qsl(body)))
        if self.server.refuse:
            self._answer(400, b'{"error": "invalid_grant"}')
        else:
            self._answer(200, json.dumps({"access_token": TOKEN}).encode())

    def do_GET(self) -> None:
        url = urllib.parse.urlsplit(self.path)
        query = dict(urllib.parse.parse_qsl(url.query))
        self.server.asked.append(("GET", url.path))
        if self.headers["Authorization"] != f"Bearer {TOKEN}":
            return self._answer(401, b"{}")
        objects = self.server.objects
        if url.path != "/b/dumps/o":
            name = urllib.parse.unquote(url.path.removeprefix("/b/dumps/o/"))
            return self._answer(200, objects[name][0])
        start = int(query.get("pageToken", 0))
        names = list(objects)
        items = [
            {
                "name": name,
                "size": str(len(objects[name][1])),
                "md5Hash": base64.b64encode(hashlib.md5(objects[name][1]).digest()).decode(),
            }
            for name in names[start : start + 2]
        ]
        page = {"items": items}
        if start + 2 < len(names):
            page["nextPageToken"] = str(start + 2)
        self._answer(200, json.dumps(page).encode())


class PullTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.copies = self.home / "copies"
        self.key = self.home / "pull.key"
        rsa = ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"]
        subprocess.run(["openssl", "genpkey", "-quiet", *rsa, "-out", self.key], check=True)
        self.settings = self.home / "settings.json"
        self.settings.write_text(
            json.dumps(
                {
                    "bucket": "dumps",
                    "audience": "//iam.googleapis.com/synthetic",
                    "issuer": "https://home.example",
                    "subject": "pull",
                    "key": str(self.key),
                    "key_id": "synthetic",
                }
            )
        )
        self.settings.chmod(0o600)
        self.google = ThreadingHTTPServer(("127.0.0.1", 0), Google)
        self.google.asked, self.google.forms, self.google.refuse = [], [], False
        # Each object: what is sent, and what the listing says it is.
        self.google.objects = {}
        threading.Thread(target=self.google.serve_forever, daemon=True).start()
        self.addCleanup(self.google.server_close)
        self.addCleanup(self.google.shutdown)
        base = f"http://127.0.0.1:{self.google.server_port}"
        for name, value in (("STS", f"{base}/token"), ("STORAGE", f"{base}/b"), ("WAITS", (0,))):
            patcher = patch.object(pull, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def put(self, name: str, sent: bytes = ENCRYPTED, listed: bytes | None = None) -> str:
        self.google.objects[name] = (sent, sent if listed is None else listed)
        return name

    def run_pull(self) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        before = os.umask(0o022)
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                status = pull.main([str(self.settings), str(self.copies)])
        finally:
            os.umask(before)
        return status, out.getvalue(), err.getvalue()

    def files(self) -> list[str]:
        return sorted(
            str(path.relative_to(self.copies)) for path in self.copies.rglob("*") if path.is_file()
        )

    def test_new_dumps_arrive_as_the_health_check_wants_them(self) -> None:
        names = [self.put(dump_name(hours * 3600 + 60)) for hours in (30, 1, 0)]
        status, out, _ = self.run_pull()
        self.assertEqual(status, 0)
        self.assertIn(f"ok: 3 new, newest {names[-1].split('/')[1]}", out)
        self.assertEqual(self.files(), sorted([*names, *(f"{name}.sha256" for name in names)]))
        for path in self.copies.rglob("*"):
            self.assertEqual(path.stat().st_mode & 0o077, 0, path)
        made = health.verify(self.copies, time.time())
        self.assertAlmostEqual(made, time.time() - 60, delta=5)

    def test_a_dump_already_here_is_not_downloaded_again(self) -> None:
        self.put(dump_name(3600))
        self.run_pull()
        self.google.asked.clear()
        self.put(dump_name(60))
        status, out, _ = self.run_pull()
        self.assertEqual(status, 0)
        self.assertIn("ok: 1 new", out)
        downloads = [path for method, path in self.google.asked if path.startswith("/b/dumps/o/")]
        self.assertEqual(len(downloads), 1)

    def test_a_cut_off_changed_or_plain_dump_is_refused_and_leaves_nothing(self) -> None:
        other = ENCRYPTED[:-1] + b"X"
        plain = b"\x1f\x8b" + ENCRYPTED
        for sent, listed in ((ENCRYPTED[:-1], ENCRYPTED), (other, ENCRYPTED), (plain, plain)):
            with self.subTest(sent=sent[-3:]):
                self.google.objects.clear()
                self.put(dump_name(60), sent, listed)
                status, _, err = self.run_pull()
                self.assertEqual(status, 1)
                self.assertIn("did not arrive whole or is not encrypted", err)
                self.assertEqual(self.files(), [])

    def test_only_encrypted_dumps_by_their_name_are_taken(self) -> None:
        good = self.put(dump_name(60))
        for name in (
            good.removesuffix(".age"),
            f"../{good}",
            f"{good}/../../escaped",
            "notes.txt",
        ):
            self.put(name)
        self.assertEqual(self.run_pull()[0], 0)
        self.assertEqual(self.files(), [good, f"{good}.sha256"])

    def test_the_token_is_short_signed_here_and_asks_only_to_read(self) -> None:
        self.put(dump_name(60))
        self.run_pull()
        [form] = self.google.forms
        self.assertEqual(form["scope"], "https://www.googleapis.com/auth/devstorage.read_only")
        head, claims, signature = form["subject_token"].split(".")

        def decoded(part: str) -> bytes:
            return base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))

        self.assertEqual(json.loads(decoded(head))["kid"], "synthetic")
        said = json.loads(decoded(claims))
        self.assertEqual((said["iss"], said["sub"]), ("https://home.example", "pull"))
        self.assertEqual(said["aud"], form["audience"])
        self.assertLessEqual(said["exp"] - said["iat"], 900)
        public, signed = self.home / "public.pem", self.home / "signature"
        subprocess.run(["openssl", "pkey", "-in", self.key, "-pubout", "-out", public], check=True)
        signed.write_bytes(decoded(signature))
        subprocess.run(
            ["openssl", "dgst", "-sha256", "-verify", public, "-signature", signed],
            input=f"{head}.{claims}".encode(),
            capture_output=True,
            check=True,
        )
        self.assertEqual(
            {asked for asked in self.google.asked if asked[0] != "GET"}, {("POST", "/token")}
        )

    def test_the_public_half_is_the_keys_and_carries_nothing_private(self) -> None:
        [half] = pull.public_half(str(self.key))["keys"]
        self.assertEqual(set(half), {"kty", "alg", "use", "kid", "n", "e"})
        self.assertEqual(half, pull.public_half(str(self.key))["keys"][0])
        text = subprocess.run(
            ["openssl", "rsa", "-in", self.key, "-noout", "-modulus"],
            capture_output=True,
            check=True,
        ).stdout.decode()
        modulus = base64.urlsafe_b64decode(half["n"] + "=" * (-len(half["n"]) % 4))
        self.assertEqual(modulus.hex().upper(), text.strip().removeprefix("Modulus="))

    def test_a_refusal_is_told_without_the_token_and_fails_the_night(self) -> None:
        self.put(dump_name(60))
        self.google.refuse = True
        with patch.object(pull, "WAITS", (0, 0)):
            status, _, err = self.run_pull()
        self.assertEqual(status, 1)
        self.assertEqual(err.count("refused: 400"), 2)
        for form in self.google.forms:
            self.assertNotIn(form["subject_token"].split(".")[2], err)
        self.assertEqual(self.files(), [])

    def test_an_empty_bucket_is_a_failure(self) -> None:
        status, _, err = self.run_pull()
        self.assertEqual(status, 1)
        self.assertIn("no encrypted dump", err)

    def test_settings_that_others_can_read_are_refused(self) -> None:
        self.settings.chmod(0o640)
        status, _, err = self.run_pull()
        self.assertEqual((status, self.google.asked), (1, []))
        self.assertIn("readable by others", err)


if __name__ == "__main__":
    unittest.main()
