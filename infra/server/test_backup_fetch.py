"""Run the backup key's command with a stand-in for rrsync, and with the real one
where it is installed: synthetic files only, no server and no network."""

import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("aule-backup-fetch.sh")
# What rsync asks of the server for a fetch, a dry run and a push, as sshd hands it over.
FETCH = "rsync --server --sender -logDtpre.iLsfxCIvu . /"
DRY_RUN = "rsync --server --sender -nlogDtpre.iLsfxCIvu . /"
PUSH = "rsync --server -logDtpre.iLsfxCIvu . /"
STAND_IN = r"""
import json
import os
from pathlib import Path
import sys

root = Path(os.environ["FETCH_TEST_ROOT"])
settings = json.loads((root / "settings.json").read_text())
with (root / "calls.jsonl").open("a") as out:
    out.write(json.dumps(sys.argv[1:]) + "\n")
# The transfer goes through untouched, both ways.
(root / "received").write_bytes(sys.stdin.buffer.read())
sys.stdout.buffer.write(settings["answer"].encode())
sys.exit(settings["status"])
"""


def relocated(root: Path, rrsync: str) -> Path:
    """The script with its three paths moved under root, and nothing else changed."""
    text = SCRIPT.read_text()
    for original, replacement in {
        "ROOT=/var/lib/aule/backups/aule-sw": "ROOT=" + shlex.quote(str(root / "backups")),
        "RRSYNC=/usr/bin/rrsync": "RRSYNC=" + shlex.quote(rrsync),
        "MARKER=/home/aule-admin/.local/state/aule/backup-fetch.ok": "MARKER="
        + shlex.quote(str(root / "state" / "backup-fetch.ok")),
    }.items():
        if text.count(original) != 1:
            raise ValueError("Fetch paths changed; update the test sandbox before running it")
        text = text.replace(original, replacement)
    script = root / SCRIPT.name
    script.write_text(text)
    return script


class FetchHarness:
    def __init__(self, root: Path) -> None:
        self.root = root
        (root / "backups").mkdir()
        self.state_dir = root / "state"
        self.state_dir.mkdir()
        self.marker = self.state_dir / "backup-fetch.ok"
        stand_in = root / "rrsync"
        stand_in.write_text("#!" + sys.executable + "\n" + STAND_IN)
        stand_in.chmod(0o755)
        self.script = relocated(root, str(stand_in))
        self.settings = {"status": 0, "answer": "synthetic transfer\n"}

    def run(self, request: str | None, *args: str) -> subprocess.CompletedProcess[str]:
        (self.root / "settings.json").write_text(json.dumps(self.settings))
        environ = {**os.environ, "FETCH_TEST_ROOT": str(self.root)}
        environ.pop("SSH_ORIGINAL_COMMAND", None)
        if request is not None:
            environ["SSH_ORIGINAL_COMMAND"] = request
        return subprocess.run(
            ["bash", str(self.script), *args],
            env=environ,
            input="from the client\n",
            text=True,
            capture_output=True,
            timeout=10,
            check=False,
        )

    def calls(self) -> list[list[str]]:
        return [json.loads(line) for line in (self.root / "calls.jsonl").read_text().splitlines()]


class BackupFetchTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.harness = FetchHarness(Path(self.temp.name))

    def test_a_fetch_that_finished_is_recorded_as_a_time_and_nothing_else(self) -> None:
        harness = self.harness
        before = int(time.time())
        result = harness.run(FETCH)
        self.assertEqual(result.returncode, 0)
        # The transfer is rrsync's, untouched: what the client sent, and what it got.
        self.assertEqual((harness.root / "received").read_text(), "from the client\n")
        self.assertEqual(result.stdout, "synthetic transfer\n")
        self.assertEqual(result.stderr, "")
        text = harness.marker.read_text()
        self.assertRegex(text, r"\A[1-9][0-9]{9}\n\Z")
        self.assertTrue(before <= int(text) <= int(time.time()))
        self.assertEqual(harness.marker.stat().st_mode & 0o777, 0o600)
        self.assertEqual([path.name for path in harness.state_dir.iterdir()], ["backup-fetch.ok"])

    def test_the_key_stays_read_only_and_inside_the_backup_folder(self) -> None:
        harness = self.harness
        # Whatever the client asks for, and whatever the script is handed, rrsync is
        # started the one way: read-only, on the backup folder.
        for request in (FETCH, PUSH, "rsync --server --sender -logDtpre.iLsfxCIvu . /../../etc", "sh -c id", None):
            harness.run(request, "-wo", "/")
        expected = ["-ro", str(harness.root / "backups")]
        self.assertEqual(harness.calls(), [expected] * 5)

    def test_a_failed_or_refused_fetch_is_not_recorded(self) -> None:
        harness = self.harness
        # 1 is rrsync refusing; the rest are rsync's own: a broken stream, an
        # interruption, files it could not send, a timeout; 255 is ssh's.
        for status in (1, 12, 20, 23, 24, 30, 255):
            with self.subTest(status=status):
                harness.settings["status"] = status
                result = harness.run(FETCH)
                self.assertEqual(result.returncode, status)
                self.assertFalse(harness.marker.exists())
        # And the time of the last one that did finish stays as it was.
        harness.marker.write_text("1800000000\n")
        self.assertEqual(harness.run(FETCH).returncode, 255)
        self.assertEqual(harness.marker.read_text(), "1800000000\n")

    def test_what_is_not_a_fetch_is_not_recorded_though_it_ends_well(self) -> None:
        harness = self.harness
        for request in (
            "true",  # a connection test, which rrsync answers with success
            None,  # run by hand, not through sshd
            "",
            PUSH,
            DRY_RUN,
            # A dry run as a client that sends each option as its own word asks for it.
            "rsync --server --sender -g -l -n -o -p -D -r -t --dirs . /",
            "rsync --server --sender",
            "sh -c 'rsync --server --sender -logDtpre.iLsfxCIvu . /'",
        ):
            with self.subTest(request=request):
                result = harness.run(request)
                self.assertEqual(result.returncode, 0)
                self.assertEqual(result.stdout, "synthetic transfer\n")
                self.assertFalse(harness.marker.exists())

    def test_a_fetch_is_told_from_a_dry_run_by_its_options_alone(self) -> None:
        harness = self.harness
        for request in (
            FETCH,
            "rsync --server --sender -g -l -o -p -D -r -t --dirs . /",
            # "n" after "e" is what the client can do, and after "." a name: neither is the dry run.
            "rsync --server --sender -logDtpre.iLsfxCIvun . /",
            "rsync --server --sender -logDtpre.iLsfxCIvu --numeric-ids . /-n",
        ):
            with self.subTest(request=request):
                harness.marker.unlink(missing_ok=True)
                self.assertEqual(harness.run(request).returncode, 0)
                self.assertTrue(harness.marker.exists())

    def test_the_fetch_works_when_its_time_cannot_be_written(self) -> None:
        harness = self.harness
        harness.state_dir.rmdir()
        result = harness.run(FETCH)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "synthetic transfer\n")
        self.assertEqual(result.stderr, "", "nothing about the note reaches the client")
        self.assertFalse(harness.state_dir.exists())
        if os.geteuid() == 0:
            return  # root writes where it pleases
        harness.state_dir.mkdir(mode=0o500)
        self.addCleanup(harness.state_dir.chmod, 0o700)
        result = harness.run(FETCH)
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, "synthetic transfer\n", ""))
        self.assertEqual(list(harness.state_dir.iterdir()), [])


@unittest.skipUnless(shutil.which("rrsync") and shutil.which("rsync"), "needs rsync and its rrsync")
class RealFetchTests(unittest.TestCase):
    """A real rsync, through the script and the real rrsync, as the home server's fetch goes."""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        day = self.root / "backups" / "2026-11-30"
        day.mkdir(parents=True)
        (day / "aule-20261130T122500Z.sql.gz").write_bytes(os.urandom(300_000))
        (day / "aule-20261130T122500Z.sql.gz.sha256").write_text("synthetic\n")
        # An encrypted dump goes the same way, byte for byte.
        (day / "aule-20261130T132500Z.sql.gz.age").write_bytes(os.urandom(300_000))
        (day / "aule-20261130T132500Z.sql.gz.age.sha256").write_text("synthetic\n")
        (self.root / "state").mkdir()
        (self.root / "outside").mkdir()
        (self.root / "outside" / "private").write_text("not a backup\n")
        self.marker = self.root / "state" / "backup-fetch.ok"
        script = relocated(self.root, shutil.which("rrsync") or "")
        # What sshd does with a key tied to a command: the client's own command goes
        # in SSH_ORIGINAL_COMMAND, and the command of the key is what runs.
        self.ssh = self.root / "ssh-stand-in"
        self.ssh.write_text(
            '#!/bin/sh\nshift\nSSH_ORIGINAL_COMMAND="$*" exec bash ' + shlex.quote(str(script)) + "\n"
        )
        self.ssh.chmod(0o755)

    def rsync(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["rsync", "-a", "-e", str(self.ssh), *args],
            cwd=self.root,
            text=True,
            capture_output=True,
            timeout=60,
            check=False,
        )

    def tree(self, top: Path) -> dict[str, bytes]:
        return {str(path.relative_to(top)): path.read_bytes() for path in sorted(top.rglob("*")) if path.is_file()}

    def test_a_real_fetch_arrives_whole_and_is_recorded(self) -> None:
        result = self.rsync("home:/", "copy/")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.tree(self.root / "copy"), self.tree(self.root / "backups"))
        self.assertRegex(self.marker.read_text(), r"\A[1-9][0-9]{9}\n\Z")

    def test_a_dry_run_a_push_and_a_path_outside_are_not_fetches(self) -> None:
        kept = self.tree(self.root / "backups")
        self.assertEqual(self.rsync("--dry-run", "home:/", "copy/").returncode, 0)
        self.assertFalse((self.root / "copy").exists())
        self.assertFalse(self.marker.exists())
        # The key still cannot write: rrsync refuses, as it did before the script.
        (self.root / "pushed").write_text("not wanted\n")
        self.assertNotEqual(self.rsync("pushed", "home:/").returncode, 0)
        self.assertEqual(self.tree(self.root / "backups"), kept)
        self.assertFalse(self.marker.exists())
        # Nor read beside the backup folder.
        self.assertNotEqual(self.rsync("home:../outside/private", "copy/").returncode, 0)
        self.assertFalse((self.root / "copy" / "private").exists())
        self.assertFalse(self.marker.exists())


if __name__ == "__main__":
    unittest.main()
