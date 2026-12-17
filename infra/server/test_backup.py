"""Run the backup script on synthetic folders, with stand-ins for the database's
dump, for gcloud and for curl: no server, no database and no bucket. age is the real one,
the release pinned in age.version, with keys made for each test and thrown away:
post-quantum, as its age-keygen makes them by default."""

import gzip
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("aule-backup.sh")
PRUNE = Path(__file__).with_name("aule-backup-prune.sh")
OFFSITE = Path(__file__).with_name("aule-offsite-backup.sh")
# What the stand-in prints for pg_dump: invented rows, random enough that the
# compressed dump passes the script's size check.
SYNTHETIC = "-- synthetic dump\n" + "".join(
    f"insert into fixture values ({n}, '{os.urandom(32).hex()}');\n" for n in range(400)
)
STAND_IN = r"""
import json
import os
import sys
from pathlib import Path

root = Path(os.environ["BACKUP_TEST_ROOT"])
name = Path(sys.argv[0]).name
settings = json.loads((root / "settings.json").read_text())
with (root / "calls.jsonl").open("a") as out:
    out.write(json.dumps([name, *sys.argv[1:]]) + "\n")
if name == "aule-compose.sh":
    dump = (root / "dump.sql").read_bytes()
    if settings.get("dump_fails"):
        sys.stdout.buffer.write(dump[: len(dump) // 2])
        sys.exit(1)
    sys.stdout.buffer.write(dump)
elif name == "gcloud":
    if settings.get("gcloud_status", 0) == 0:
        print("synthetic-token")
    sys.exit(settings.get("gcloud_status", 0))
else:
    # curl: what it would send, the header file read as curl reads it.
    for index, arg in enumerate(sys.argv[1:]):
        if arg == "--header" and sys.argv[index + 2].startswith("@"):
            with (root / "headers.txt").open("a") as headers:
                headers.write(Path(sys.argv[index + 2][1:]).read_text())
    if "--write-out" in sys.argv:
        print(settings.get("http_code", 200))
    sys.exit(settings.get("curl_status", 0))
"""
NAME = re.compile(r"aule-(\d{8}T\d{6}Z)\.sql\.gz(\.age)?\Z")


def relocated(root: Path) -> Path:
    """The script with its paths moved under root, and nothing else changed."""
    text = SCRIPT.read_text()
    for original, replacement in {
        "ROOT=/var/lib/aule/backups/aule-sw": "ROOT=" + shlex.quote(str(root / "backups")),
        "SETTINGS=/etc/aule/backup.env": "SETTINGS=" + shlex.quote(str(root / "backup.env")),
        "STATE_DIR=/home/aule-admin/.local/state/aule": "STATE_DIR=" + shlex.quote(str(root / "state")),
        "/etc/aule/aule-compose.sh exec": shlex.quote(str(root / "bin" / "aule-compose.sh"))
        + " exec",
        '/etc/aule/aule-backup-prune.sh "$ROOT"': "bash " + shlex.quote(str(PRUNE)) + ' "$ROOT"',
    }.items():
        if text.count(original) != 1:
            raise ValueError("Backup paths changed; update the test sandbox before running it")
        text = text.replace(original, replacement)
    script = root / SCRIPT.name
    script.write_text(text)
    return script


# CI installs age, and there the tests run or fail: they are never skipped.
HAS_AGE = bool(shutil.which("age") and shutil.which("age-keygen"))
REAL_AGE = shutil.which("age") or "age"


@unittest.skipUnless(
    (sys.platform == "linux" and HAS_AGE) or os.environ.get("CI"),
    "needs Linux and age, as on the server",
)
class BackupTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.backups = self.root / "backups"
        self.backups.mkdir(mode=0o700)
        self.backups.chmod(0o700)
        (self.root / "dump.sql").write_text(SYNTHETIC)
        bin_dir = self.root / "bin"
        bin_dir.mkdir()
        for name in ("aule-compose.sh", "gcloud", "curl"):
            stand_in = bin_dir / name
            stand_in.write_text("#!" + sys.executable + "\n" + STAND_IN)
            stand_in.chmod(0o755)
        self.script = relocated(self.root)
        self.settings = self.root / "backup.env"
        self.uploaded = self.root / "state" / "backup-upload.ok"
        # The founders' offline key and the restore-test key: only their public
        # halves go in the recipients file, as on the server.
        self.identities: dict[str, Path] = {}
        public = []
        for key in ("founders", "restore-test"):
            identity = self.root / f"{key}.key"
            subprocess.run(["age-keygen", "-o", str(identity)], check=True, capture_output=True)
            self.identities[key] = identity
            recipient = subprocess.run(
                ["age-keygen", "-y", str(identity)], check=True, capture_output=True, text=True
            ).stdout.strip()
            public.append(f"# {key}\n{recipient}\n")
        self.recipients = self.root / "recipients.txt"
        self.recipients.write_text("".join(public))

    def configure(self, **values: str) -> None:
        self.settings.write_text("".join(f"{name}={value}\n" for name, value in values.items()))

    def run_backup(self, **behaviour: object) -> subprocess.CompletedProcess[str]:
        (self.root / "settings.json").write_text(json.dumps(behaviour))
        (self.root / "calls.jsonl").write_text("")
        environ = {
            **os.environ,
            "BACKUP_TEST_ROOT": str(self.root),
            "PATH": str(self.root / "bin") + os.pathsep + os.environ["PATH"],
        }
        environ.pop("BACKUP_KEEP_COUNT", None)
        return subprocess.run(
            ["bash", str(self.script)],
            env=environ,
            stdin=subprocess.DEVNULL,
            text=True,
            capture_output=True,
            timeout=60,
            check=False,
        )

    def calls(self, name: str) -> list[list[str]]:
        lines = (self.root / "calls.jsonl").read_text().splitlines()
        return [call[1:] for call in map(json.loads, lines) if call[0] == name]

    def files(self) -> list[Path]:
        return sorted(path for path in self.backups.rglob("*") if path.is_file())

    def dumps(self) -> list[Path]:
        return [path for path in self.files() if NAME.fullmatch(path.name)]

    def old_dumps(self, count: int) -> list[Path]:
        """count dumps with their checksums, one an hour from 2026-01-01, oldest
        first; the first half plain, as before the encryption, the rest encrypted."""
        made = []
        for n in range(count):
            day, hour = divmod(n, 24)
            stamp = f"202601{1 + day:02d}T{hour:02d}2500Z"
            folder = self.backups / f"{stamp[:4]}-{stamp[4:6]}-{stamp[6:8]}"
            folder.mkdir(mode=0o700, exist_ok=True)
            path = folder / (f"aule-{stamp}.sql.gz" + (".age" if n >= count // 2 else ""))
            path.write_bytes(b"synthetic dump")
            path.with_name(path.name + ".sha256").write_text("0" * 64 + "  " + path.name + "\n")
            made.append(path)
        return made

    def assert_checksum(self, dump: Path) -> None:
        sidecar = dump.with_name(dump.name + ".sha256").read_text()
        digest = hashlib.sha256(dump.read_bytes()).hexdigest()
        self.assertEqual(sidecar, digest + "  " + dump.name + "\n")

    def decrypt(self, dump: Path, key: str) -> str:
        plain = subprocess.run(
            ["age", "--decrypt", "--identity", str(self.identities[key]), str(dump)],
            check=True,
            capture_output=True,
        ).stdout
        return gzip.decompress(plain).decode()

    def test_without_recipients_the_dump_is_plain_as_before_with_one_warning(self) -> None:
        # No settings file, and one that names no recipients file: the same.
        for settings in (None, {"AULE_BACKUP_BUCKET": ""}):
            with self.subTest(settings=settings):
                for path in self.files():
                    path.unlink()
                if settings is None:
                    self.settings.unlink(missing_ok=True)
                else:
                    self.configure(**settings)
                result = self.run_backup()
                self.assertEqual(result.returncode, 0, result.stderr)
                [dump] = self.dumps()
                self.assertRegex(dump.name, r"\Aaule-\d{8}T\d{6}Z\.sql\.gz\Z")
                self.assertEqual(gzip.decompress(dump.read_bytes()).decode(), SYNTHETIC)
                self.assert_checksum(dump)
                self.assertEqual(dump.stat().st_mode & 0o777, 0o600)
                warnings = result.stderr.splitlines()
                self.assertEqual(len(warnings), 1, result.stderr)
                self.assertIn("warning", warnings[0])
                self.assertIn("not encrypted", warnings[0])
                self.assertEqual(self.calls("gcloud"), [])
                self.assertEqual(self.calls("curl"), [])

    def test_with_recipients_the_dump_is_encrypted_to_both_and_never_plain_on_disk(self) -> None:
        self.configure(AULE_BACKUP_RECIPIENTS=str(self.recipients))
        result = self.run_backup()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, "")
        [dump] = self.dumps()
        self.assertRegex(dump.name, r"\Aaule-\d{8}T\d{6}Z\.sql\.gz\.age\Z")
        # The dump and its checksum, and nothing else: no .part, no plain copy.
        self.assertEqual([path.name for path in self.files()], [dump.name, dump.name + ".sha256"])
        raw = dump.read_bytes()
        self.assertTrue(raw.startswith(b"age-encryption.org/v1\n"))
        self.assertNotIn(b"synthetic dump", raw)
        self.assertEqual(dump.stat().st_mode & 0o777, 0o600)
        self.assert_checksum(dump)
        # Either key opens it: the founders' offline one and the restore check's.
        for key in ("founders", "restore-test"):
            self.assertEqual(self.decrypt(dump, key), SYNTHETIC)

    def test_a_recipients_file_that_cannot_be_used_stops_the_backup_before_the_dump(self) -> None:
        one_key = self.root / "one-key.txt"
        one_key.write_text(self.recipients.read_text().split("# restore-test")[0])
        empty = self.root / "empty.txt"
        empty.write_text("")
        comments = self.root / "comments.txt"
        comments.write_text("# no key here\n\n   \n")
        unreadable = self.root / "unreadable.txt"
        unreadable.write_text(self.recipients.read_text())
        unreadable.chmod(0)
        self.addCleanup(unreadable.chmod, 0o600)
        cases = {
            "missing": self.root / "missing.txt",
            "empty": empty,
            "comments only": comments,
            "one key": one_key,
        }
        if os.geteuid() != 0:  # root reads it all the same
            cases["unreadable"] = unreadable
        for case, path in cases.items():
            with self.subTest(case=case):
                self.configure(AULE_BACKUP_RECIPIENTS=str(path))
                result = self.run_backup()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("backup refused", result.stderr)
                self.assertEqual(self.calls("aule-compose.sh"), [], "the database is not even read")
                self.assertEqual(self.files(), [])

    def test_a_settings_file_that_cannot_be_read_stops_the_backup(self) -> None:
        if os.geteuid() == 0:
            self.skipTest("root reads it all the same")
        self.configure(AULE_BACKUP_RECIPIENTS=str(self.recipients))
        self.settings.chmod(0)
        self.addCleanup(self.settings.chmod, 0o600)
        result = self.run_backup()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("backup refused", result.stderr)
        self.assertEqual(self.calls("aule-compose.sh"), [])
        self.assertEqual(self.files(), [])

    def test_a_key_age_rejects_or_a_dump_cut_off_leaves_nothing(self) -> None:
        bad = self.root / "bad-keys.txt"
        bad.write_text("not-a-key\nnor-this\n")
        for case, recipients, behaviour in (
            ("bad keys", bad, {}),
            ("dump cut off", self.recipients, {"dump_fails": True}),
        ):
            with self.subTest(case=case):
                self.configure(AULE_BACKUP_RECIPIENTS=str(recipients))
                result = self.run_backup(**behaviour)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.files(), [], "no dump, no checksum and no .part")

    def test_an_encrypted_dump_is_copied_to_the_bucket_once_and_never_over_another(self) -> None:
        self.configure(
            AULE_BACKUP_RECIPIENTS=str(self.recipients), AULE_BACKUP_BUCKET="gs://synthetic-bucket/"
        )
        result = self.run_backup()
        self.assertEqual(result.returncode, 0, result.stderr)
        [dump] = self.dumps()
        self.assertEqual(self.calls("gcloud"), [["--quiet", "auth", "print-access-token"]])
        [call] = self.calls("curl")
        url = call[-1]
        self.assertEqual(
            url,
            "https://storage.googleapis.com/upload/storage/v1/b/synthetic-bucket/o"
            f"?uploadType=media&ifGenerationMatch=0&name={dump.parent.name}%2F{dump.name}",
        )
        self.assertIn("--fail", call)
        self.assertEqual(call[call.index("--data-binary") + 1], f"@{dump}")
        # The token travels in a header file, never on curl's command line.
        self.assertNotIn("synthetic-token", " ".join(call))
        self.assertIn("Authorization: Bearer synthetic-token", (self.root / "headers.txt").read_text())
        self.assertIn(f"uploaded: {dump.name}", result.stdout)
        self.assertRegex(self.uploaded.read_text(), r"^[0-9]{10}\n$")
        self.assertEqual(self.uploaded.stat().st_mode & 0o777, 0o600)

    def test_a_bucket_with_a_folder_keeps_it_in_the_object_name(self) -> None:
        self.configure(
            AULE_BACKUP_RECIPIENTS=str(self.recipients),
            AULE_BACKUP_BUCKET="gs://synthetic-bucket/db/",
        )
        result = self.run_backup()
        self.assertEqual(result.returncode, 0, result.stderr)
        [dump] = self.dumps()
        [call] = self.calls("curl")
        self.assertTrue(
            call[-1].endswith(f"/b/synthetic-bucket/o?uploadType=media&ifGenerationMatch=0"
                              f"&name=db%2F{dump.parent.name}%2F{dump.name}")
        )

    def test_a_refused_create_is_a_failed_upload(self) -> None:
        # 412 from ifGenerationMatch=0, or any other refusal: curl --fail exits 22.
        self.configure(
            AULE_BACKUP_RECIPIENTS=str(self.recipients), AULE_BACKUP_BUCKET="gs://synthetic-bucket"
        )
        result = self.run_backup(curl_status=22)
        self.assertEqual(result.returncode, 1)
        self.assertIn("upload FAILED", result.stderr)
        self.assertEqual(len(self.dumps()), 1)
        self.assertFalse(self.uploaded.exists())

    def test_a_redirect_does_not_renew_the_last_upload_time(self) -> None:
        self.configure(
            AULE_BACKUP_RECIPIENTS=str(self.recipients), AULE_BACKUP_BUCKET="gs://synthetic-bucket"
        )
        self.uploaded.parent.mkdir()
        self.uploaded.write_text("1800000000\n")
        result = self.run_backup(http_code=302)
        self.assertEqual(result.returncode, 1)
        self.assertIn("upload FAILED", result.stderr)
        self.assertEqual(self.uploaded.read_text(), "1800000000\n")

    def test_a_stamp_write_failure_still_runs_retention(self) -> None:
        old = self.old_dumps(168)
        self.configure(
            AULE_BACKUP_RECIPIENTS=str(self.recipients), AULE_BACKUP_BUCKET="gs://synthetic-bucket"
        )
        self.uploaded.parent.touch()
        self.assertEqual(self.run_backup().returncode, 1)
        self.assertFalse(old[0].exists())
        self.assertEqual(len(self.dumps()), 168)

    def test_a_failed_upload_is_loud_and_keeps_and_prunes_the_dump_here(self) -> None:
        old = self.old_dumps(168)
        self.configure(
            AULE_BACKUP_RECIPIENTS=str(self.recipients), AULE_BACKUP_BUCKET="gs://synthetic-bucket"
        )
        result = self.run_backup(gcloud_status=1)
        self.assertFalse(self.uploaded.exists())
        self.assertEqual(result.returncode, 1)
        self.assertIn("upload FAILED", result.stderr)
        new = [path for path in self.dumps() if path not in old]
        self.assertEqual(len(new), 1)
        self.assert_checksum(new[0])
        self.assertEqual(self.decrypt(new[0], "founders"), SYNTHETIC)
        # Pruned all the same: the oldest went, and 168 are left.
        self.assertEqual(len(self.dumps()), 168)
        self.assertFalse(old[0].exists())

    def test_a_plain_dump_never_leaves_the_server(self) -> None:
        for bucket in ("gs://synthetic-bucket", "synthetic-bucket"):
            with self.subTest(bucket=bucket):
                for path in self.files():
                    path.unlink()
                # No recipients: plain, so not copied. A bucket that is not gs://: not copied.
                if bucket.startswith("gs://"):
                    self.configure(AULE_BACKUP_BUCKET=bucket)
                else:
                    self.configure(
                        AULE_BACKUP_RECIPIENTS=str(self.recipients), AULE_BACKUP_BUCKET=bucket
                    )
                result = self.run_backup()
                self.assertEqual(result.returncode, 1)
                self.assertIn("upload refused", result.stderr)
                self.assertEqual(self.calls("gcloud"), [])
                self.assertEqual(self.calls("curl"), [])
                [dump] = self.dumps()
                self.assert_checksum(dump)

    def test_seven_days_of_hourly_dumps_are_kept_by_default(self) -> None:
        old = self.old_dumps(170)
        self.configure(AULE_BACKUP_RECIPIENTS=str(self.recipients))
        result = self.run_backup()
        self.assertEqual(result.returncode, 0, result.stderr)
        kept = self.dumps()
        self.assertEqual(len(kept), 168)
        # The three oldest, plain ones, went with their checksums; the new one stays.
        for path in old[:3]:
            self.assertFalse(path.exists())
            self.assertFalse(path.with_name(path.name + ".sha256").exists())
        self.assertTrue(all(path.exists() for path in old[3:]))
        self.assertIn("removed 3 older", result.stdout)

    def recipient_lines(self, path: Path) -> list[str]:
        return [line for line in path.read_text().splitlines() if line and not line.startswith("#")]

    def stanzas(self, dump: Path) -> list[bytes]:
        """The recipient types in the age header, one for each key the dump is encrypted to."""
        header = dump.read_bytes().split(b"\n---", 1)[0]
        return re.findall(rb"^-> (\S+)", header, re.MULTILINE)

    def test_two_post_quantum_keys_encrypt_and_both_identities_decrypt(self) -> None:
        # The keys setUp made with the pinned age-keygen's default.
        recipients = self.recipient_lines(self.recipients)
        self.assertEqual(len(recipients), 2)
        for recipient in recipients:
            self.assertTrue(recipient.startswith("age1pq1"), recipient[:12])
        for identity in self.identities.values():
            self.assertIn("\nAGE-SECRET-KEY-PQ-1", identity.read_text())
        self.configure(AULE_BACKUP_RECIPIENTS=str(self.recipients))
        result = self.run_backup()
        self.assertEqual(result.returncode, 0, result.stderr)
        # age warns on a classic key; none here.
        self.assertEqual(result.stderr, "")
        [dump] = self.dumps()
        self.assertEqual(self.stanzas(dump), [b"mlkem768x25519", b"mlkem768x25519"])
        for key in ("founders", "restore-test"):
            self.assertEqual(self.decrypt(dump, key), SYNTHETIC)

    def test_a_post_quantum_key_mixed_with_a_classic_one_stops_the_backup(self) -> None:
        classic = self.root / "classic.key"
        subprocess.run(
            ["age-keygen", "-pq=false", "-o", str(classic)], check=True, capture_output=True
        )
        public = subprocess.run(
            ["age-keygen", "-y", str(classic)], check=True, capture_output=True, text=True
        ).stdout.strip()
        self.assertFalse(public.startswith("age1pq1"))
        mixed = self.root / "mixed.txt"
        mixed.write_text(
            f"# founders\n{self.recipient_lines(self.recipients)[0]}\n# old\n{public}\n"
        )
        self.configure(AULE_BACKUP_RECIPIENTS=str(mixed))
        result = self.run_backup()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("backup refused", result.stderr)
        self.assertIn("mixes post-quantum keys", result.stderr)
        self.assertIn("classic", result.stderr)
        self.assertEqual(self.calls("aule-compose.sh"), [], "the database is not even read")
        self.assertEqual(self.files(), [], "no dump, no checksum and no .part")

    def test_post_quantum_keys_with_an_age_older_than_1_3_stop_the_backup(self) -> None:
        # An age that answers --version as given, and otherwise is the real one.
        fake = self.root / "bin" / "age"
        self.configure(AULE_BACKUP_RECIPIENTS=str(self.recipients))
        for version, accepted in (
            ("v1.2.1", False),
            ("1.2.1", False),
            ("(devel)", False),  # a version it cannot read
            ("", False),  # an age that does not answer
            ("v1.3.0", True),
        ):
            with self.subTest(version=version):
                for path in self.files():
                    path.unlink()
                answer = f"echo {shlex.quote(version)}" if version else "exit 127"
                fake.write_text(
                    "#!/bin/sh\n"
                    f'if [ "$1" = --version ]; then {answer}; exit; fi\n'
                    f'exec {shlex.quote(REAL_AGE)} "$@"\n'
                )
                fake.chmod(0o755)
                result = self.run_backup()
                if accepted:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    [dump] = self.dumps()
                    self.assertEqual(self.decrypt(dump, "restore-test"), SYNTHETIC)
                    continue
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("backup refused", result.stderr)
                self.assertIn("need age 1.3 or newer", result.stderr)
                self.assertIn("install-age.sh", result.stderr)
                self.assertEqual(self.calls("aule-compose.sh"), [], "the database is not even read")
                self.assertEqual(self.files(), [])

    def test_the_home_copy_keeps_as_many_dumps_as_the_server(self) -> None:
        self.assertIn('KEEP_COUNT="${BACKUP_KEEP_COUNT:-168}"', SCRIPT.read_text())
        self.assertIn(
            '"$HOME/.local/lib/aule/aule-backup-prune.sh" "$HOME/respaldos/aule-sw" 168',
            OFFSITE.read_text(),
        )


if __name__ == "__main__":
    unittest.main()
