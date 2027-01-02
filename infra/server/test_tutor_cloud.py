"""aule-tutor-cloud.sh with a `docker`, an `lk` and a `curl` that answer from a state the test
sets: no Docker, no network, no LiveKit. The commit it sends comes from a repository made here,
and the settings are read by the agent's own code, as in the slot."""

import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
AGENT = ROOT / "apps" / "agent"
SCRIPT = ROOT / "infra" / "server" / "aule-tutor-cloud.sh"
SLOT, SLOT_B = "aule-sw-agent-1", "aule-sw-agent-b-1"
ROOMS = {"LIVEKIT_URL": "wss://rooms.livekit.cloud", "LIVEKIT_API_KEY": "synthetic-id", "LIVEKIT_API_SECRET": "synthetic-room-secret"}
# What each slot runs with, invented. The last two stay on the server.
TUTOR = {
    **ROOMS,
    "ANTHROPIC_API_KEY": "synthetic-model-key",
    "TYPESAFE_API_KEY": "synthetic-gate-key",
    "AULE_MODERATION": "jev",
    "AULE_STT": "assemblyai",
    "AULE_TTS": "assemblyai",
    "AULE_SESSION_MAX_MINUTES": "30",
    "AULE_DISPATCH_KEY": "a" * 64,
    "AULE_SPEECH_BACKUP": "livekit",
    "AULE_KRISP_NOISE_CANCELLATION": "1",
    "ASSEMBLYAI_API_KEY": "synthetic-speech-key",
    "POSTHOG_API_KEY": "synthetic-analytics-key",
    "AULE_SMTP_URL": "synthetic-mail-key",
}
SEAL, WAY = "b" * 64, "c" * 64
FILE = f"# invented\nAULE_TUTOR_CLOUD_ID=CA_synthetic1\nAULE_AGENT_NAME=aule-tutor-cloud\nAULE_DISPATCH_KEY={SEAL}\nAULE_PLATFORM_KEY={WAY}\n"
SECRETS = [*(value for name, value in TUTOR.items() if name.endswith(("_KEY", "_SECRET", "_URL")) and "://" not in value), SEAL, WAY]

FAKES = {
    "docker": r"""
import json, os, sys
from pathlib import Path

root = Path(os.environ["TUTOR_TEST_ROOT"])
state = json.loads((root / "state.json").read_text())
args = sys.argv[1:]
with (root / "argv.jsonl").open("a") as kept:
    kept.write(json.dumps(["docker", *args]) + "\n")
if args[0] == "inspect":
    if args[3] not in state["containers"]:
        sys.exit(1)
    print(state["containers"][args[3]].get("started", ""))
elif args[0] == "exec":
    args, given = args[1:], {}
    while args[0].startswith("-"):
        if args[0] == "-e":
            given[args[1]] = os.environ[args[1]]
            args = args[1:]
        args = args[1:]
    if args[0] not in state["containers"]:
        sys.exit(1)
    env = {"PATH": os.environ["PATH"], **state["containers"][args[0]]["env"], **given}
    if args[1] == "printenv":
        if args[2] not in env:
            sys.exit(1)
        print(env[args[2]])
    elif args[1] == "python":
        os.execve(sys.executable, [sys.executable, *args[2:]], {**env, "PYTHONPATH": state["agent"], "PYTHONDONTWRITEBYTECODE": "1"})
    else:
        os.execve("/bin/sh", args[1:], env)
else:
    sys.exit(64)
""",
    # LiveKit's CLI: a deploy adds settings and changes them, as LiveKit's does, and takes none out.
    "lk": r"""
import json, os, sys
from pathlib import Path

root = Path(os.environ["TUTOR_TEST_ROOT"])
state = json.loads((root / "state.json").read_text())
args = sys.argv[1:]
with (root / "argv.jsonl").open("a") as kept:
    kept.write(json.dumps(["lk", *args]) + "\n")
try:
    os.stat("livekit.toml")
except FileNotFoundError:
    pass
except PermissionError as error:
    sys.exit(f"stat livekit.toml: {error.strerror}")
rooms = [os.environ.get(name) for name in ("LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_LEGACY_AUTH")]
if rooms != ["wss://rooms.livekit.cloud", "synthetic-id", "synthetic-room-secret", "1"] or args[2:4] != ["--id", "CA_synthetic1"]:
    sys.exit("no user is signed in")
cloud_file = root / "cloud.json"
cloud = json.loads(cloud_file.read_text())
if args[1] in state.get("lk_fails", []):
    print("synthetic failure of LiveKit", file=sys.stderr)
    sys.exit(1)
if args[1] in ("deploy", "update-secrets"):
    given = {}
    for line in sys.stdin.read().splitlines():
        name, value = line.split("=", 1)
        given[name] = value.removeprefix("'").removesuffix("'")
    if args[1] == "deploy":
        cloud["settings"] |= given
        cloud["commit"] = args[args.index("--attribute") + 1].removeprefix("commit=")
        folder = Path(args[-1])
        cloud["files"] = {str(path.relative_to(folder)): path.read_text() for path in sorted(folder.rglob("*")) if path.is_file()}
    else:
        cloud["settings"] = given
    cloud_file.write_text(json.dumps(cloud))
elif args[1] == "status":
    print(json.dumps({"agents": [{"agentDeployments": state.get("places", [{"status": "Running", "replicas": 1}])}]}))
elif args[1] == "versions":
    print(json.dumps({"versions": [{"current": False, "attributes": {"commit": "0" * 12}}, {"current": True, "attributes": {"commit": cloud["commit"]}}]}))
elif args[1] == "secrets":
    print(json.dumps({"secrets": [{"name": name} for name in cloud["settings"]]}))
else:
    sys.exit(64)
""",
    # The Worker, then the platform behind it, which refuses a request that names no session.
    "curl": r"""
import json, os, sys
from pathlib import Path

root = Path(os.environ["TUTOR_TEST_ROOT"])
state = json.loads((root / "state.json").read_text())
with (root / "argv.jsonl").open("a") as kept:
    kept.write(json.dumps(["curl", *sys.argv[1:]]) + "\n")
if sys.argv[-1] != "https://agent.meetaule.com/v1/agent/session":
    sys.exit(6)
passes = sys.stdin.read() == 'header = "X-Aule-Agent-Key: ' + state["way"] + '"\n'
print(json.dumps({"error": {"code": "unauthorized", "message": "missing or wrong credentials" if passes else "unauthorized"}}, separators=(",", ":")))
""",
}


class TutorCloudTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.etc, repo, bin_dir, content = (self.root / name for name in ("etc", "repo", "bin", "content"))
        for path in (self.etc, repo, bin_dir, content / "maps"):
            path.mkdir(parents=True)
        (content / "maps" / "maps.json").write_text('{"maps": "invented"}')
        for name, code in FAKES.items():
            (bin_dir / name).write_text(f"#!{sys.executable}\n{code}")
            (bin_dir / name).chmod(0o755)
        self.commit = self.commit_in(repo)
        self.script = self.root / "aule-tutor-cloud.sh"
        self.script.write_text(SCRIPT.read_text().replace("/etc/aule/", f"{self.etc}/").replace("/opt/aule-sw", str(repo)))
        self.env = {"PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}", "TUTOR_TEST_ROOT": str(self.root)}
        self.env |= {"AULE_LK": str(bin_dir / "lk"), "AULE_TUTOR_CLOUD_WAIT": "0", "HOME": str(self.root)}
        tutor = {**TUTOR, "AULE_CONTENT_DIR": str(content), "AULE_COMMIT": self.commit}
        self.state: dict = {
            "agent": str(AGENT / "src"),
            "way": WAY,
            "containers": {
                SLOT: {"started": "2026-12-23T08:00:00Z", "env": tutor},
                "aule-sw-platform-1": {"env": ROOMS},
                "aule-sw-worker-1": {"env": ROOMS},
            },
        }
        self.cloud = {"commit": "0" * 12, "settings": {}}
        self.off = self.etc / "tutor-cloud.env.off"
        self.off.write_text(FILE)

    def commit_in(self, repo: Path) -> str:
        """A repository with the files LiveKit builds the tutor from, and one it does not."""
        for name in ("contracts/events.json", "apps/agent/src/aule_agent/worker.py", "apps/agent/pyproject.toml", "apps/agent/uv.lock", "apps/agent/tests/test_worker.py"):
            (repo / name).parent.mkdir(parents=True, exist_ok=True)
            (repo / name).write_text(f"{name}\n")
        (repo / "apps/agent/Dockerfile").write_text((AGENT / "Dockerfile").read_text())
        git = ["git", "-C", str(repo), "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false"]
        for args in (["init", "-q"], ["add", "."], ["commit", "-q", "-m", "invented"]):
            subprocess.run([*git, *args], check=True, capture_output=True)
        return subprocess.run([*git, "rev-parse", "--short=12", "HEAD"], check=True, capture_output=True, text=True).stdout.strip()

    def in_use(self) -> None:
        """The file under the name the platform reads, by a platform and a worker started after."""
        self.off.rename(self.etc / "tutor-cloud.env")
        asked = {"AULE_AGENT_NAME": "aule-tutor-cloud", "AULE_DISPATCH_KEY": SEAL}
        for service in ("platform", "worker"):
            self.state["containers"][f"aule-sw-{service}-1"] = {"env": ROOMS | asked}

    def run_script(self, *args: str, closed: Path | None = None) -> subprocess.CompletedProcess[str]:
        """With `closed`, from that folder, which nobody may read by then."""
        (self.root / "state.json").write_text(json.dumps(self.state))
        (self.root / "cloud.json").write_text(json.dumps(self.cloud))
        command = ["bash", str(self.script), *args]
        if closed:
            command = ["bash", "-c", 'cd "$0" && chmod 0 . && exec "$@"', str(closed), *command]
        done = subprocess.run(command, env=self.env, capture_output=True, text=True, timeout=60)
        self.cloud = json.loads((self.root / "cloud.json").read_text())
        argv = (self.root / "argv.jsonl").read_text() if (self.root / "argv.jsonl").exists() else ""
        for value in SECRETS:
            self.assertNotIn(value, done.stdout + done.stderr + argv, "a setting's value was printed or given as an argument")
        return done

    def deployed(self) -> bool:
        return self.cloud["commit"] == self.commit

    def test_livekit_gets_the_slot_s_commit_its_settings_and_no_other(self) -> None:
        done = self.run_script("deploy")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn(f"aule-tutor-cloud serves on LiveKit, commit {self.commit} (out of use", done.stdout)
        settings = self.cloud["settings"]
        shared = {"ANTHROPIC_API_KEY", "TYPESAFE_API_KEY", "AULE_MODERATION", "AULE_STT", "AULE_TTS", "AULE_SESSION_MAX_MINUTES"}
        self.assertEqual({name: settings[name] for name in shared}, {name: TUTOR[name] for name in shared})
        own = {
            "AULE_PLATFORM_URL": "https://agent.meetaule.com",
            "AULE_PLATFORM_KEY": WAY,
            "AULE_DISPATCH_KEY": SEAL,
            # The slot asks Aule's own AssemblyAI account first, so its key goes too.
            "AULE_SPEECH_BACKUP": "livekit",
            "ASSEMBLYAI_API_KEY": TUTOR["ASSEMBLYAI_API_KEY"],
            "AULE_KRISP_NOISE_CANCELLATION": "voices",
            "AULE_IDLE_PROCESSES": "4",
        }
        self.assertEqual({name: settings[name] for name in own}, own)
        self.assertEqual(set(settings), shared | set(own))
        files = self.cloud["files"]
        # The commit's own files, the lock file at the top too, and the maps; the tests stay.
        self.assertEqual(files["uv.lock"], files["apps/agent/uv.lock"])
        self.assertEqual(files["maps.json"], '{"maps": "invented"}')
        self.assertIn("apps/agent/src/aule_agent/worker.py", files)
        self.assertNotIn("apps/agent/tests/test_worker.py", files)
        self.assertTrue(files["Dockerfile"].startswith((AGENT / "Dockerfile").read_text()))
        copied, read, last = files["Dockerfile"].splitlines()[-3:]
        # COPY gives the folders it makes the file's mode, and the tutor is not root: it has to be
        # let into them, and the build has to fail when it cannot read the maps.
        mode = re.fullmatch(r"COPY --chmod=(\d+) maps\.json /app/content/maps/maps\.json", copied)
        self.assertIsNotNone(mode, copied)
        self.assertEqual(int(mode[1], 8) & 0o055, 0o055)
        self.assertEqual(read, "RUN AULE_CONTENT_DIR=/app/content python -c 'from aule_agent import visuals; assert visuals.maps()'")
        for given in (f"AULE_COMMIT={self.commit}", "AULE_AGENT_NAME=aule-tutor-cloud", "AULE_CONTENT_DIR=/app/content"):
            self.assertIn(given, last)

    def test_with_any_other_speech_order_the_key_stays_on_the_server(self) -> None:
        slot = self.state["containers"][SLOT]["env"]
        for order in (None, "", "direct", "other"):
            with self.subTest(order=order):
                changed = {name: value for name, value in slot.items() if name != "AULE_SPEECH_BACKUP"}
                self.state["containers"][SLOT]["env"] = changed | ({} if order is None else {"AULE_SPEECH_BACKUP": order})
                # The key was there, from a slot that asked for the other order.
                self.cloud = {"commit": "0" * 12, "settings": {"ASSEMBLYAI_API_KEY": TUTOR["ASSEMBLYAI_API_KEY"]}}
                done = self.run_script("deploy")
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertEqual(self.cloud["settings"]["AULE_SPEECH_BACKUP"], "direct")
                self.assertEqual(self.cloud["settings"]["ASSEMBLYAI_API_KEY"], "stays-on-the-server")
                self.assertNotIn(TUTOR["ASSEMBLYAI_API_KEY"], self.cloud["settings"].values())

    def test_a_setting_the_slot_no_longer_has_is_taken_out_there(self) -> None:
        self.cloud["settings"] = {"AULE_EARLY_REPLY": "1"}
        done = self.run_script("deploy")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("no longer given: AULE_EARLY_REPLY\n", done.stdout)
        self.assertNotIn("AULE_EARLY_REPLY", self.cloud["settings"])
        self.assertEqual(self.cloud["settings"]["AULE_STT"], "assemblyai")
        self.assertNotIn("no longer given", self.run_script("deploy").stdout)

    def test_it_follows_the_slot_started_last(self) -> None:
        # The one before it drains its sessions, from another commit.
        old = self.state["containers"][SLOT]
        self.state["containers"][SLOT_B] = {**old, "started": "2026-12-23T09:00:00Z"}
        self.state["containers"][SLOT] = {**old, "env": {**old["env"], "AULE_COMMIT": "f" * 12}}
        self.assertEqual(self.run_script("deploy").returncode, 0)
        self.assertTrue(self.deployed())
        self.assertEqual(self.run_script("status", "--same").returncode, 0)

    def test_nothing_is_sent_that_the_agent_would_refuse(self) -> None:
        slot = self.state["containers"][SLOT]["env"]
        cases = (
            ({"AULE_STT": "deepgram"}, "the agent refuses its settings: DEEPGRAM_API_KEY is not set"),
            ({"AULE_MODERATION": "openai", "OPENAI_API_KEY": "synthetic"}, "OPENAI_API_KEY is not shared"),
            ({"AULE_LLM_MODEL": "it's"}, "a quote or a line break in AULE_LLM_MODEL"),
            ({"ASSEMBLYAI_API_KEY": ""}, "AULE_SPEECH_BACKUP needs ASSEMBLYAI_API_KEY"),
            ({"AULE_COMMIT": "unknown"}, "does not say its commit"),
            ({"AULE_AGENT_NAME": "aule-tutor-cloud"}, "the name of the server's tutor"),
        )
        for changed, said in cases:
            with self.subTest(changed=sorted(changed)):
                self.state["containers"][SLOT]["env"] = slot | changed
                done = self.run_script("deploy")
                self.assertEqual(done.returncode, 1)
                self.assertIn(said, done.stderr)
                self.assertFalse(self.cloud["settings"])

    def test_a_file_that_lacks_something_sends_nothing(self) -> None:
        for name in ("AULE_AGENT_NAME", "AULE_DISPATCH_KEY", "AULE_PLATFORM_KEY", "AULE_TUTOR_CLOUD_ID"):
            with self.subTest(name=name):
                self.off.write_text(re.sub(rf"(?m)^{name}=.*\n", "", FILE))
                done = self.run_script("deploy")
                self.assertEqual(done.returncode, 1)
                self.assertIn(name, done.stderr)
                self.assertFalse(self.cloud["settings"])
        self.off.unlink()
        self.assertIn("there is no", self.run_script("status").stderr)

    def test_a_version_livekit_does_not_take_or_does_not_run_fails_the_deploy(self) -> None:
        self.state["lk_fails"] = ["deploy"]
        done = self.run_script("deploy")
        self.assertEqual(done.returncode, 1)
        self.assertIn("synthetic failure of LiveKit", done.stderr)
        self.assertIn("the one before goes on", done.stderr)
        self.state = {**self.state, "lk_fails": [], "places": [{"status": "CrashLoop", "replicas": 1}]}
        done = self.run_script("deploy")
        self.assertEqual(done.returncode, 1)
        self.assertIn("does not serve yet: LiveKit says: CrashLoop", done.stderr)

    def test_status_says_what_is_wrong(self) -> None:
        self.cloud["commit"] = self.commit
        self.in_use()
        self.assertEqual(self.run_script("status").stdout, f"commit {self.commit}\n")
        fine = json.dumps(self.state)
        for change, said in (
            ({"lk_fails": ["status"]}, "LiveKit does not say how it is"),
            ({"places": []}, "LiveKit says: deployed nowhere"),
            ({"places": [{"status": "Running", "replicas": 0}]}, "LiveKit says: Running"),
            ({"way": "d" * 64}, "it does not reach the platform"),
        ):
            with self.subTest(change=change):
                self.state = json.loads(fine) | change
                done = self.run_script("status")
                self.assertEqual(done.returncode, 1)
                self.assertIn(said, done.stdout)

    def test_the_folder_it_is_run_from_does_not_matter(self) -> None:
        self.cloud["commit"] = self.commit
        closed = self.root / "closed"
        closed.mkdir()
        self.addCleanup(closed.chmod, 0o700)
        self.assertIn(f"commit {self.commit}", self.run_script("status", closed=closed).stdout)

    def test_a_platform_that_started_before_the_file_was_there_is_told(self) -> None:
        self.cloud["commit"] = self.commit
        self.in_use()
        # It would ask for the server's tutor, or seal a session with the other's key.
        for service, name in (("platform", "AULE_AGENT_NAME"), ("worker", "AULE_DISPATCH_KEY")):
            with self.subTest(service=service):
                env = self.state["containers"][f"aule-sw-{service}-1"]["env"]
                kept = env.pop(name)
                done = self.run_script("status")
                self.assertEqual(done.returncode, 1)
                self.assertIn(f"the {service} has another {name}", done.stdout)
                env[name] = kept
        self.assertEqual(self.run_script("status").returncode, 0)

    def test_another_commit_than_the_slot_s_is_told_only_when_asked(self) -> None:
        self.assertEqual(self.run_script("status").returncode, 0)
        done = self.run_script("status", "--same")
        self.assertEqual(done.returncode, 1)
        self.assertIn(f"it runs commit {'0' * 12} and the slot here {self.commit}", done.stdout)

    def test_every_setting_the_agent_reads_has_its_place(self) -> None:
        # A new one is given to the tutor on LiveKit, or said here to be the server's alone.
        code = "".join(path.read_text() for path in sorted((AGENT / "src" / "aule_agent").glob("*.py")))
        reads = set(re.findall(r'"((?:AULE|LIVEKIT|POSTHOG)_[A-Z0-9_]+|[A-Z]+_API_KEY)"', code))
        script = SCRIPT.read_text()
        shared = set(re.search(r"\nSHARED=\(\n(.*?)\n\)", script, re.S)[1].split())
        own = set(re.findall(r'^    "([A-Z_]+)": ', script, re.M))
        image = set(re.findall(r"\b(AULE_[A-Z_]+)=", script[script.index('echo "ENV ') :].splitlines()[0]))
        # LiveKit gives its own; the rest are other providers', the analytics' and this machine's.
        here = {"LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "AULE_LIVEKIT_PUBLIC_URL"}
        here |= {"OPENAI_API_KEY", "DEEPGRAM_API_KEY", "CARTESIA_API_KEY", "ELEVEN_API_KEY", "INWORLD_API_KEY"}
        here |= {"POSTHOG_API_KEY", "POSTHOG_HOST", "AULE_CONTRACTS_DIR", "AULE_HEALTH_PORT"}
        self.assertEqual(reads - shared - own - image, here)
        self.assertEqual((shared | own | image) - reads, set())
        self.assertFalse(shared & own)


class LiveKitCliTests(unittest.TestCase):
    def test_the_cli_is_pinned_by_version_and_digest(self) -> None:
        pin = (ROOT / "infra" / "server" / "lk.version").read_text()
        self.assertRegex(pin, r"(?m)^LK_VERSION=\d+\.\d+\.\d+$")
        self.assertRegex(pin, r"(?m)^LK_SHA256=[0-9a-f]{64}$")


if __name__ == "__main__":
    unittest.main()
