"""Regression tests for fixes to compose.yaml and to the backup tests run by hand.

compose.yaml is read as data, with its ${VAR:-default} settings filled in as Compose
fills them. backup-tests.sh runs against a stand-in ssh that answers as the server
would: no server, no Docker and no backup is touched."""

import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKUP_TESTS = Path(__file__).with_name("backup-tests.sh")
BACKUP = "/var/lib/aule/backups/aule-sw/2026-11-01/aule-20261101T002500Z.sql.gz"
PINNED_AGE = re.search(
    r"^AGE_VERSION=(\S+)$", Path(__file__).with_name("age.version").read_text(), re.MULTILINE
).group(1)


def composed(environment: dict[str, str]) -> str:
    """compose.yaml with ${VAR:-default} and ${VAR-default} filled in as Compose does."""

    def value(match: re.Match[str]) -> str:
        name, colon, default = match.group(1), match.group(2), match.group(3)
        given = environment.get(name)
        if given is None or (colon and given == ""):
            return default
        return given

    return re.sub(r"\$\{(\w+)(:?)-([^}]*)\}", value, (ROOT / "compose.yaml").read_text())


def block(text: str, key: str, indent: str) -> str:
    """The lines of one key of compose.yaml at that indent, up to its next sibling."""
    start = text.index(f"\n{indent}{key}:")
    following = re.search(rf"\n(?:{indent}[a-z][\w-]*:|\S)", text[start + 1 :])
    return text[start : start + 1 + following.start()] if following else text[start:]


class ComposeSettingsTests(unittest.TestCase):
    # Regression: #13, loopback ports another service already holds can be moved
    def test_the_database_and_embedding_ports_follow_the_shell_and_default_as_before(self) -> None:
        moved = composed({"AULE_DB_PORT": "6543", "AULE_EMBEDDINGS_PORT": "12000"})
        self.assertIn('"127.0.0.1:6543:5432"', block(moved, "postgres", "  "))
        self.assertIn('"127.0.0.1:12000:11434"', block(moved, "embeddings", "  "))
        unset = composed({})
        self.assertIn('"127.0.0.1:5433:5432"', block(unset, "postgres", "  "))
        self.assertIn('"127.0.0.1:11435:11434"', block(unset, "embeddings", "  "))

    # Regression: #13, the platform and its worker get the push key mounted, as a user that can read it
    def test_the_platform_and_worker_mount_the_push_key_as_the_given_user(self) -> None:
        text = composed({"AULE_FCM_KEY_FILE": "/srv/keys/fcm.json", "AULE_UID": "1000", "AULE_GID": "1001"})
        shared = block(text, "x-platform", "")
        self.assertIn("- /srv/keys/fcm.json:/run/secrets/firebase.json:ro", shared)
        self.assertIn('user: "1000:1001"', shared)
        for name in ("platform", "worker"):
            self.assertIn("<<: [*platform, *service]", block(text, name, "  "), name)
        # Without a key, nothing of this machine's is mounted there.
        self.assertIn("- /dev/null:/run/secrets/firebase.json:ro", block(composed({}), "x-platform", ""))
        # The server names a key only while it keeps one: with AULE_FCM_PROJECT it keeps none.
        self.assertIn(
            "if [ -r /etc/aule/firebase.json ]; then\n"
            "  export AULE_FCM_KEY_FILE=/etc/aule/firebase.json\nfi\n",
            (ROOT / "infra" / "server" / "aule-compose.sh").read_text(),
        )

    # Regression: #44, the server sets the agent's memory limit. Both of the tutor's
    # slots take it from the one definition they share.
    def test_the_agents_memory_limit_follows_the_shell_and_defaults_to_2g(self) -> None:
        self.assertIn("  mem_limit: 6g\n", block(composed({"AULE_AGENT_MEMORY": "6g"}), "x-agent", ""))
        self.assertIn("  mem_limit: 2g\n", block(composed({}), "x-agent", ""))
        for slot in ("agent", "agent-b"):
            self.assertIn("    <<: *agent\n", block(composed({}), slot, "  "), slot)


# Answers as the server and the offsite machine would. age answers with the version
# given; sha256sum in the server's language, Spanish, unless the command fixes it;
# the throwaway database never becomes ready, so a run stops at step 3 and cleans up
# after itself.
FAKE_SSH = r"""
import json
import os
import sys

args = sys.argv[1:]
while args and args[0] == "-o":
    args = args[2:]
host, command = args[0], " ".join(args[1:])
with open(os.environ["BACKUP_TEST_CALLS"], "a") as out:
    out.write(json.dumps({"host": host, "command": command}) + "\n")
backup = os.environ["BACKUP_TEST_FILE"]
if "age --version" in command:
    print(os.environ["BACKUP_TEST_AGE"])
elif "sha256sum -c" in command:
    english = "LC_ALL=C sha256sum -c" in command
    print(os.path.basename(backup) + (": OK" if english else ": La suma coincide"))
elif "ls -1t" in command:
    print(backup)
elif "stat -c %s" in command:
    print(200000)
elif "--format '{{.Image}}'" in command:
    print("sha256:synthetic")
elif "pg_isready" in command:
    sys.exit(1)
"""


class BackupTestsScriptTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        fake_bin = self.root / "bin"
        fake_bin.mkdir()
        for name, source in (("ssh", FAKE_SSH), ("sleep", "")):
            fake = fake_bin / name
            fake.write_text("#!" + sys.executable + "\n" + source)
            fake.chmod(0o755)
        self.calls_file = self.root / "calls.jsonl"
        self.environ = {
            **os.environ,
            "PATH": str(fake_bin) + os.pathsep + os.environ["PATH"],
            "HOME": str(self.root),
            "BACKUP_TEST_CALLS": str(self.calls_file),
            "BACKUP_TEST_FILE": BACKUP,
            "BACKUP_TEST_AGE": "v" + PINNED_AGE,
        }

    def run_script(self) -> tuple[subprocess.CompletedProcess[str], list[str]]:
        self.calls_file.write_text("")
        result = subprocess.run(
            ["bash", str(BACKUP_TESTS)],
            env=self.environ,
            stdin=subprocess.DEVNULL,
            text=True,
            capture_output=True,
            timeout=60,
            check=False,
        )
        calls = [json.loads(line) for line in self.calls_file.read_text().splitlines()]
        return result, [call["command"] for call in calls if call["host"] == "aule-prod"]

    def test_a_server_whose_age_is_not_the_pinned_one_fails_before_any_restore(self) -> None:
        self.environ["BACKUP_TEST_AGE"] = "v1.2.1"
        result, commands = self.run_script()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(
            f"FAIL  age on the server is v1.2.1, not v{PINNED_AGE} from age.version", result.stdout
        )
        # Only the cleanup's look for a migration left running: nothing made, nothing restored.
        self.assertFalse([c for c in commands if "create" in c or "psql" in c], commands)

    def test_the_pinned_age_on_the_server_passes(self) -> None:
        result, _ = self.run_script()
        self.assertIn(
            f"PASS  age v{PINNED_AGE} on the server, as age.version pins it", result.stdout
        )

    # Regression: #183, a server that answers in Spanish still passes its checksums
    def test_checksums_pass_on_a_server_whose_language_is_not_english(self) -> None:
        result, _ = self.run_script()
        self.assertIn(f"PASS  checksum {Path(BACKUP).name}\n", result.stdout)
        self.assertNotIn("FAIL  checksum", result.stdout)

    # Regression: #179, each run has its own throwaway database and network, removed even when it fails
    def test_a_failed_run_removes_only_its_own_throwaway_database_and_network(self) -> None:
        names: list[str] = []
        for _ in range(2):
            result, commands = self.run_script()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("FAIL  throwaway database did not become ready", result.stdout)
            created = [c for c in commands if "docker network create" in c]
            self.assertEqual(len(created), 1, commands)
            network = re.search(r"--internal '(aule-restore-net-[^']+)'", created[0]).group(1)
            container = network.replace("aule-restore-net-", "aule-restore-test-")
            first = commands.index(created[0])
            removals = [i for i, c in enumerate(commands) if "docker rm" in c or "network rm" in c]
            # Nothing is removed before this run has made its own; then exactly its own go.
            self.assertTrue(removals and min(removals) > first, commands)
            self.assertIn(f"docker rm -f '{container}' >/dev/null", commands[first:])
            self.assertIn(f"docker network rm '{network}' >/dev/null", commands[first:])
            names.append(network)
        self.assertNotEqual(names[0], names[1])


if __name__ == "__main__":
    unittest.main()
