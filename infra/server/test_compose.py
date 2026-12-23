"""compose.yaml and the server's wrapper, aule-compose.sh.

The device bridge as the server's compose file runs it: on loopback only,
with none of the shared settings (it must hold no LiveKit key), a health check
and the same log limits as the other services. Read as text: the standard
library has no YAML reader, and these are lines the file must keep.

The platform and its worker started together, the images CI publishes run
instead of building them, and the tutor deployed by a swap of its two slots that
ends no session: what Compose makes of the file is asked of Compose itself where
it is installed (CI's machines), and the wrapper runs from a copy whose folders
are temporary ones, with a `docker` that only says what it got."""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# The apps CI builds and publishes, one image each (.github/workflows/ci.yml, job images).
CI_APPS = re.search(r"\n        app: \[([^\]]+)\]\n", (ROOT / ".github" / "workflows" / "ci.yml").read_text())
# What each service of compose.yaml runs: its app's image, the worker the platform's.
APP_OF = {
    "agent": "agent",
    "agent-b": "agent",
    "platform": "platform",
    "worker": "platform",
    "playground": "playground",
    "admin": "admin",
    "device-bridge": "device-bridge",
}
PINNED = {"postgres": "pgvector/pgvector:pg17@sha256:", "embeddings": "ollama/ollama:"}


def clean_env(**settings: str) -> dict[str, str]:
    """This process's environment without any Aule or Compose setting, plus the ones given."""
    env = {k: v for k, v in os.environ.items() if not k.startswith(("AULE_", "COMPOSE_"))}
    env.update(settings)
    return env


def service(name: str) -> str:
    """The lines of one service in compose.yaml, up to the next top-level key or service."""
    text = (ROOT / "compose.yaml").read_text()
    start = text.index(f"\n  {name}:\n")
    following = re.search(r"\n(?:  [a-z][\w-]*:\n|\S)", text[start + 1 :])
    return text[start : start + 1 + following.start()] if following else text[start:]


class DeviceBridgeComposeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.bridge = service("device-bridge")

    def test_it_listens_on_loopback_only_and_publishes_no_port(self) -> None:
        # Fixed here, over whatever its env file says: the tunnel's connector
        # reaches it on loopback, and the origin guard need not close its port.
        self.assertIn("      AULE_BRIDGE_ADDR: 127.0.0.1:8095\n", self.bridge)
        # The bridge reads its room server from its dedicated env file.
        self.assertNotIn("      LIVEKIT_URL:", self.bridge)
        self.assertIn("    <<: *service\n", self.bridge)
        self.assertNotIn("ports:", self.bridge)
        guard = (ROOT / "infra" / "server" / "aule-origin-guard.sh").read_text()
        self.assertNotIn("8095", guard)

    def test_it_reads_its_own_env_file_and_not_the_shared_one(self) -> None:
        self.assertIn(
            "    env_file:\n      - path: ${AULE_DEVICE_BRIDGE_ENV_FILE:-.env.device-bridge}\n"
            "        required: false\n",
            self.bridge,
        )
        self.assertNotIn("AULE_ENV_FILE", self.bridge)
        self.assertNotIn("LIVEKIT_API", self.bridge)
        wrapper = (ROOT / "infra" / "server" / "aule-compose.sh").read_text()
        self.assertIn(
            "if [ -r /etc/aule/device-bridge.env ]; then\n"
            "  export AULE_DEVICE_BRIDGE_ENV_FILE=/etc/aule/device-bridge.env\nfi\n",
            wrapper,
        )

    def test_it_has_a_health_check_that_its_image_can_run(self) -> None:
        self.assertIn("    healthcheck:\n", self.bridge)
        # The image has Python and neither wget nor curl.
        self.assertIn('urllib.request.urlopen("http://127.0.0.1:8095/healthz", timeout=4)', self.bridge)
        dockerfile = (ROOT / "apps" / "device-bridge" / "Dockerfile").read_text()
        self.assertIn("FROM python:", dockerfile)
        self.assertNotRegex(dockerfile, r"install[^\n]*\b(curl|wget)\b")

    def test_its_logs_are_limited_as_every_service_s_are(self) -> None:
        text = (ROOT / "compose.yaml").read_text()
        anchor = text[text.index("x-service: &service") : text.index("\nx-platform:")]
        self.assertIn('max-size: "10m"', anchor)
        self.assertIn('max-file: "3"', anchor)
        self.assertNotIn("logging:", self.bridge)  # the anchor's, not one of its own


class PlatformAndWorkerTogetherTests(unittest.TestCase):
    """The worker runs the platform's image, so the wrapper starts both or neither."""

    def run_wrapper(self, *args: str) -> subprocess.CompletedProcess[str]:
        wrapper = ROOT / "infra" / "server" / "aule-compose.sh"
        return subprocess.run(["bash", str(wrapper), *args], capture_output=True, text=True, timeout=30)

    def test_it_refuses_to_start_the_platform_or_the_worker_alone(self) -> None:
        for args in (("up", "-d", "--build", "--no-deps", "platform"), ("up", "-d", "worker"), ("create", "platform")):
            result = self.run_wrapper(*args)
            self.assertEqual(result.returncode, 2, args)
            self.assertIn("share one image", result.stderr)

    def test_it_refuses_to_take_the_database_along(self) -> None:
        # Both depend on postgres, which Compose then recreates with whatever compose.yaml says now.
        refusal = "would also recreate postgres"
        for args in (("up", "-d", "platform", "worker"), ("up", "-d", "--build", "playground", "worker", "platform")):
            result = self.run_wrapper(*args)
            self.assertEqual(result.returncode, 2, args)
            self.assertIn(refusal, result.stderr)
        # Named, it is meant; `up` of every service starts it too, and `create` takes no --no-deps.
        for args in (("up", "-d", "--no-deps", "platform", "worker"), ("up", "-d", "postgres", "platform", "worker"), ("up", "-d"), ("create", "platform", "worker")):
            self.assertNotIn(refusal, self.run_wrapper(*args).stderr, args)

    def test_it_lets_both_together_every_service_and_other_commands_through(self) -> None:
        # Past the check the wrapper goes to /opt/aule-sw and docker, which a test
        # machine may lack: only the refusal is asserted absent.
        for args in (("up", "-d", "--no-deps", "platform", "worker"), ("up", "-d"), ("logs", "platform"), ("restart", "admin")):
            result = self.run_wrapper(*args)
            self.assertNotEqual(result.returncode, 2, args)
            self.assertNotIn("share one image", result.stderr)


@unittest.skipUnless(
    shutil.which("docker") and subprocess.run(["docker", "compose", "version"], capture_output=True).returncode == 0,
    "needs Docker Compose",
)
class ComposeImagesTests(unittest.TestCase):
    """Which image each service runs, as Compose reads compose.yaml."""

    def images(self, **settings: str) -> dict[str, str]:
        # Neither the shell's settings nor a .env beside the file: only those given here.
        result = subprocess.run(
            ["docker", "compose", "--project-name", "aule-sw", "--env-file", os.devnull]
            + ["--file", str(ROOT / "compose.yaml"), "config", "--format", "json"],
            capture_output=True,
            text=True,
            timeout=60,
            env=clean_env(AULE_ENV_FILE=os.devnull, **settings),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        services = json.loads(result.stdout)["services"]
        return {name: service.get("image", "") for name, service in services.items()}

    def assert_pinned(self, images: dict[str, str]) -> None:
        for name, prefix in PINNED.items():
            self.assertTrue(images[name].startswith(prefix), images[name])

    def test_left_out_every_image_is_built_here_under_its_name_of_before(self) -> None:
        images = self.images()
        # The platform and its worker share aule-platform; the others name none, and Compose
        # names what it builds <project>-<service> (aule-sw-agent on the server), as before.
        self.assertEqual(images["platform"], "aule-platform")
        self.assertEqual(images["worker"], "aule-platform")
        for name in ("agent", "agent-b", "playground", "admin", "device-bridge"):
            self.assertIn(images[name], ("", f"aule-sw-{name}"), name)
        self.assert_pinned(images)

    def test_with_a_tag_every_service_runs_ci_s_image_of_it(self) -> None:
        images = self.images(AULE_IMAGE_TAG="0123456789ab")
        for name, app in APP_OF.items():
            self.assertEqual(images[name], f"ghcr.io/meet-aule/aule-{app}:0123456789ab", name)
        self.assert_pinned(images)
        # Each is an image CI publishes, and CI publishes nothing compose.yaml does not run.
        published = {app.strip() for app in CI_APPS.group(1).split(",")} if CI_APPS else set()
        self.assertEqual(set(APP_OF.values()), published)

    def test_the_registry_can_be_another(self) -> None:
        images = self.images(AULE_IMAGE_TAG="main", AULE_IMAGE_REGISTRY="registry.example/aule")
        for name, app in APP_OF.items():
            self.assertEqual(images[name], f"registry.example/aule/aule-{app}:main", name)


class PublishedImagesWrapperTests(unittest.TestCase):
    """The wrapper with and without CI's images. It runs from a copy whose /etc/aule and
    /opt/aule-sw are temporary folders, with a `docker` that says what it was given."""

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.etc, checkout, bin_dir, pins = root / "etc", root / "checkout", root / "bin", root / "pins"
        for path in (self.etc, checkout, bin_dir, pins):
            path.mkdir()
        text = (ROOT / "infra" / "server" / "aule-compose.sh").read_text()
        self.assertIn("/etc/aule/images.env", text)
        self.wrapper = root / "aule-compose.sh"
        self.wrapper.write_text(
            text.replace("/etc/aule/", f"{self.etc}/")
            .replace("/opt/aule-sw", str(checkout))
            .replace("/var/lib/aule/images", str(pins))
        )
        # Both tags these tests run, verified as aule-images.sh leaves them (test_images.py).
        apps = ("ADMIN", "AGENT", "DEVICE_BRIDGE", "PLAYGROUND", "PLATFORM")
        for tag in ("0123456789ab", "fedcba987654"):
            (pins / f"{tag}.env").write_text("".join(f"AULE_IMAGE_DIGEST_{app}=sha256:{'0' * 64}\n" for app in apps))
        docker = bin_dir / "docker"
        docker.write_text(
            "#!/bin/sh\n"
            "printf 'tag=%s registry=%s: %s\\n' \"${AULE_IMAGE_TAG-unset}\" \"${AULE_IMAGE_REGISTRY-unset}\" \"$*\"\n"
        )
        docker.chmod(0o755)
        self.path = f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"

    def run_wrapper(self, *args: str, **settings: str) -> subprocess.CompletedProcess[str]:
        # The checkout's commit, as git would give it.
        env = clean_env(PATH=self.path, AULE_COMMIT="0123456789abcdef", **settings)
        return subprocess.run(["bash", str(self.wrapper), *args], capture_output=True, text=True, timeout=30, env=env)

    def switch_on(self, text: str = "AULE_IMAGE_REGISTRY=registry.example/aule\n") -> None:
        (self.etc / "images.env").write_text(text)

    def test_without_the_file_or_a_tag_everything_is_as_before(self) -> None:
        for args in (("up", "-d", "--build", "playground"), ("build", "agent"), ("up", "-d", "--no-deps", "admin")):
            result = self.run_wrapper(*args)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout, f"tag=unset registry=unset: compose -p aule-sw {' '.join(args)}\n")

    def test_the_file_runs_the_images_of_the_checkout_s_commit(self) -> None:
        self.switch_on()
        result = self.run_wrapper("pull", "platform", "worker")
        self.assertEqual(result.returncode, 0, result.stderr)
        # The first 12 characters, the tag CI gives the images of that commit.
        self.assertEqual(result.stdout, "tag=0123456789ab registry=registry.example/aule: compose -p aule-sw pull platform worker\n")

    def test_without_a_registry_in_the_file_compose_s_default_holds(self) -> None:
        self.switch_on("# CI's images\n")
        result = self.run_wrapper("up", "-d", "--no-build", "admin")
        self.assertEqual(result.returncode, 0, result.stderr)
        # Empty: compose.yaml then names ghcr.io/meet-aule.
        self.assertTrue(result.stdout.startswith("tag=0123456789ab registry=: "), result.stdout)

    def test_a_tag_given_runs_that_one(self) -> None:
        # The way back for one command: the images of the commit before.
        self.switch_on()
        result = self.run_wrapper("up", "-d", "--no-build", "playground", AULE_IMAGE_TAG="fedcba987654")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.startswith("tag=fedcba987654 registry=registry.example/aule: "), result.stdout)
        # Without the file too: a command given a tag runs CI's images, from compose.yaml's registry.
        (self.etc / "images.env").unlink()
        result = self.run_wrapper("pull", AULE_IMAGE_TAG="fedcba987654")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.startswith("tag=fedcba987654 registry=unset: "), result.stdout)

    def test_with_ci_s_images_nothing_is_built_here(self) -> None:
        refused = (
            ("up", "-d", "--build", "platform", "worker"),
            ("build", "agent"),
            # Without --no-build, Compose builds what it could not pull.
            ("up", "-d", "agent"),
            ("create", "admin"),
        )
        allowed = (
            ("pull", "platform", "worker"),
            ("up", "-d", "--no-deps", "--no-build", "platform", "worker"),
            ("up", "-d", "--no-deps", "--no-build", "admin"),
            ("restart", "admin"),
            ("logs", "agent"),
        )
        for settings in ({"AULE_IMAGE_TAG": "fedcba987654"}, {}):
            if not settings:
                self.switch_on()
            for args in refused:
                result = self.run_wrapper(*args, **settings)
                self.assertEqual(result.returncode, 2, (args, settings))
                self.assertIn("up -d --no-build", result.stderr)
                self.assertEqual(result.stdout, "")
            for args in allowed:
                result = self.run_wrapper(*args, **settings)
                self.assertEqual(result.returncode, 0, (args, settings, result.stderr))

    def test_the_platform_and_its_worker_still_start_together(self) -> None:
        self.switch_on()
        result = self.run_wrapper("up", "-d", "--no-build", "platform")
        self.assertEqual(result.returncode, 2)
        self.assertIn("share one image", result.stderr)



def has_compose() -> bool:
    return bool(shutil.which("docker")) and subprocess.run(["docker", "compose", "version"], capture_output=True).returncode == 0


class TutorSlotsTests(unittest.TestCase):
    """The tutor's two slots, which the wrapper never starts or restarts in place."""

    def run_wrapper(self, *args: str) -> subprocess.CompletedProcess[str]:
        wrapper = ROOT / "infra" / "server" / "aule-compose.sh"
        return subprocess.run(["bash", str(wrapper), *args], capture_output=True, text=True, timeout=30, env=clean_env())

    def test_neither_slot_is_started_or_restarted_in_place(self) -> None:
        # Stopping the slot that runs would leave no tutor until its sessions end.
        for args in (
            ("up", "-d", "agent"),
            ("up", "-d", "--no-deps", "--build", "platform", "worker", "agent", "playground"),
            ("up", "-d", "--no-build", "agent-b"),
            ("create", "agent"),
            ("restart", "agent-b"),
        ):
            result = self.run_wrapper(*args)
            self.assertEqual(result.returncode, 2, args)
            self.assertIn("agent-swap", result.stderr)

    def test_other_commands_on_a_slot_go_through(self) -> None:
        # Stopping a slot drains it; `up` of every service starts both slots at once.
        for args in (("stop", "agent"), ("logs", "agent-b"), ("up", "-d"), ("restart", "playground"), ("build", "agent")):
            result = self.run_wrapper(*args)
            self.assertNotEqual(result.returncode, 2, args)
            self.assertNotIn("agent-swap", result.stderr)

    def test_both_slots_are_one_definition(self) -> None:
        # One definition for both, which only the port of the second's health check changes.
        self.assertIn("\n  agent:\n    <<: *agent\n\n", (ROOT / "compose.yaml").read_text())
        self.assertIn(
            "    <<: *agent\n    environment:\n      <<: *agent-environment\n"
            '      AULE_HEALTH_PORT: "8082"\n',
            service("agent-b"),
        )


@unittest.skipUnless(has_compose(), "needs Docker Compose")
class TutorSlotsComposeTests(unittest.TestCase):
    """The two slots as Compose reads compose.yaml."""

    def test_they_differ_in_the_port_of_their_health_check_alone(self) -> None:
        result = subprocess.run(
            ["docker", "compose", "--project-name", "aule-sw", "--env-file", os.devnull]
            + ["--file", str(ROOT / "compose.yaml"), "config", "--format", "json"],
            capture_output=True,
            text=True,
            timeout=60,
            env=clean_env(AULE_ENV_FILE=os.devnull, AULE_IMAGE_TAG="0123456789ab"),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        services = json.loads(result.stdout)["services"]
        agent, agent_b = services["agent"], services["agent-b"]
        self.assertNotIn("AULE_HEALTH_PORT", agent.get("environment") or {})
        self.assertEqual(agent_b["environment"]["AULE_HEALTH_PORT"], "8082")
        for slot in (agent, agent_b):
            self.assertIn("healthcheck", slot)
            self.assertTrue(slot.get("stop_grace_period"))
            slot.pop("name", None)
            (slot.get("environment") or {}).pop("AULE_HEALTH_PORT", None)
            if not slot.get("environment"):
                slot.pop("environment", None)
        self.assertEqual(agent, agent_b)

    def test_the_file_of_the_tutor_on_livekit_changes_who_is_asked_for_and_no_slot(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            files = {}
            for name, text in (
                ("AULE_ENV_FILE", "AULE_AGENT_NAME=aule-tutor\nAULE_MAX_OPEN_SESSIONS=100\n"),
                ("AULE_DISPATCH_ENV_FILE", "AULE_DISPATCH_KEY=the-slots\n"),
                ("AULE_TUTOR_CLOUD_ENV_FILE", "AULE_AGENT_NAME=aule-tutor-cloud\nAULE_DISPATCH_KEY=its-own\nAULE_MAX_OPEN_SESSIONS=50\n"),
            ):
                files[name] = str(Path(folder) / name)
                Path(files[name]).write_text(text)
            for hosted in (True, False):
                given = files if hosted else {name: path for name, path in files.items() if "CLOUD" not in name}
                result = subprocess.run(
                    ["docker", "compose", "--project-name", "aule-sw", "--env-file", os.devnull]
                    + ["--file", str(ROOT / "compose.yaml"), "config", "--format", "json"],
                    capture_output=True,
                    text=True,
                    timeout=60,
                    env=clean_env(AULE_IMAGE_TAG="0123456789ab", **given),
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                services = json.loads(result.stdout)["services"]
                own, slots = ("aule-tutor-cloud", "its-own", "50"), ("aule-tutor", "the-slots", "100")
                for name in ("platform", "worker", "agent", "agent-b"):
                    env = services[name]["environment"]
                    seen = tuple(env[key] for key in ("AULE_AGENT_NAME", "AULE_DISPATCH_KEY", "AULE_MAX_OPEN_SESSIONS"))
                    self.assertEqual(seen, own if hosted and "agent" not in name else slots, (name, hosted))


# What `docker` answers the wrapper's swap, from state.json; every call is kept in calls.jsonl.
# With SWAP_REAL_DOCKER set, `compose config` is Compose's own.
SWAP_DOCKER = r"""
import json
import os
from pathlib import Path
import sys

root = Path(os.environ["SWAP_TEST_ROOT"])
state = json.loads((root / "state.json").read_text())
running_file = root / "running.json"
running = json.loads(running_file.read_text()) if running_file.exists() else state.get("running", [])
args = sys.argv[1:]
with (root / "calls.jsonl").open("a") as calls:
    calls.write(json.dumps({"args": args, "tag": os.environ.get("AULE_IMAGE_TAG", "")}) + "\n")
if args[0] == "inspect":
    form, slot = args[2], args[3].removeprefix("aule-sw-").removesuffix("-1")
    if "Running" in form:
        print("true" if slot in running else "false")
    elif "StopTimeout" in form:
        print(state.get("stop_timeout", "8160"))
    sys.exit(0)
if args[0] == "compose" and "config" in args:
    if os.environ.get("SWAP_REAL_DOCKER"):
        os.execv(os.environ["SWAP_REAL_DOCKER"], ["docker", *args])
    slot = args[-1]
    print("name: aule-sw\nservices:\n  " + slot + ":\n    environment:")
    if slot == "agent-b":
        print('      AULE_HEALTH_PORT: "8082"')
    print("      AULE_AGENT_NAME: aule-tutor\n" + state.get("config", {}).get(slot, "") + "    image: aule-sw-" + slot)
    sys.exit(0)
if args[0] == "compose":
    for verb in ("run", "up", "pull", "build", "stop"):
        if verb in args:
            if verb == "up" and state.get("up_starts", True):
                running_file.write_text(json.dumps(running + [args[-1]]))
            sys.exit(state.get(verb, 0))
sys.exit(64)
"""


class SwapHarness(unittest.TestCase):
    """The wrapper from a copy whose folders are temporary ones, with a `docker` that answers
    from a state the test sets, and the drain's two commands as on the server."""

    checkout: Path | None = None

    def setUp(self) -> None:
        # A drain can still be writing its line here when the test ends.
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.etc, bin_dir = self.root / "etc", self.root / "bin"
        checkout = self.checkout or self.root / "checkout"
        for path in (self.etc, bin_dir, checkout):
            path.mkdir(exist_ok=True)
        (self.etc / "aule.env").write_text("# synthetic\nAULE_AGENT_NAME=aule-tutor\n")
        text = (ROOT / "infra" / "server" / "aule-compose.sh").read_text()
        self.wrapper = self.root / "aule-compose.sh"
        self.pins = self.root / "pins"
        self.pins.mkdir()
        self.wrapper.write_text(
            text.replace("/etc/aule/", f"{self.etc}/")
            .replace("/opt/aule-sw", str(checkout))
            .replace("/var/lib/aule/images", str(self.pins))
        )
        fakes = {
            "docker": f"#!{sys.executable}\n{SWAP_DOCKER}",
            # The drain runs in the background as on the server, in this test's session.
            "setsid": '#!/bin/sh\nexec "$@"\n',
            "logger": '#!/bin/sh\ncat >> "$SWAP_TEST_ROOT/syslog"\n',
        }
        for name, script in fakes.items():
            (bin_dir / name).write_text(script)
            (bin_dir / name).chmod(0o755)
        self.path = f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"
        self.state: dict = {}

    def swap(self, *options: str, **settings: str) -> subprocess.CompletedProcess[str]:
        (self.root / "state.json").write_text(json.dumps(self.state))
        env = clean_env(PATH=self.path, AULE_COMMIT="0123456789abcdef", SWAP_TEST_ROOT=str(self.root), **settings)
        return subprocess.run(
            ["bash", str(self.wrapper), *options, "agent-swap"], capture_output=True, text=True, timeout=30, env=env
        )

    def calls(self, stops: int = 0) -> list[list[str]]:
        """Compose's commands, without the project's options, once as many drains were asked:
        each runs in the background."""
        path = self.root / "calls.jsonl"
        for _ in range(100):
            lines = path.read_text().splitlines() if path.exists() else []
            calls = [json.loads(line)["args"] for line in lines]
            if sum("stop" in call for call in calls) >= stops:
                break
            time.sleep(0.1)
        return [call[call.index("aule-sw") + 1 :] for call in calls if call[0] == "compose"]


class AgentSwapTests(SwapHarness):
    """`agent-swap`: the other slot started, checked and registered before the one that runs
    is stopped, which then drains on its own."""

    def test_the_other_slot_serves_before_the_one_that_runs_stops(self) -> None:
        for live, new in (("agent", "agent-b"), ("agent-b", "agent")):
            with self.subTest(live=live):
                for name in ("calls.jsonl", "running.json"):
                    (self.root / name).unlink(missing_ok=True)
                self.state = {"running": [live]}
                files = ("-f", "compose.yaml", "-f", "/etc/aule/compose.extra.yaml")
                result = self.swap(*files)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(
                    self.calls(stops=1),
                    [
                        [*files, "config", "agent"],
                        [*files, "config", "agent-b"],
                        [*files, "build", new],
                        [*files, "run", "--rm", "--no-deps", new, "python", "-m", "aule_agent.worker", "check"],
                        [*files, "up", "-d", "--no-deps", "--no-build", "--wait", "--wait-timeout", "180", new],
                        # As long as compose.yaml gives the slot just started, which a slot
                        # started before it said so does not have.
                        [*files, "stop", "--timeout", "8160", live],
                    ],
                )
                self.assertIn(f"{new} takes new sessions", result.stdout)
                self.assertIn(f"{live} takes no new session and stops once its last one has ended, in 136 minutes at most", result.stdout)

    def test_with_neither_running_the_first_starts_and_nothing_stops(self) -> None:
        result = self.swap()
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls()
        self.assertEqual(calls[-1], ["up", "-d", "--no-deps", "--no-build", "--wait", "--wait-timeout", "180", "agent"])
        self.assertFalse([call for call in calls if "stop" in call])

    def test_with_ci_s_images_it_pulls_and_builds_nothing(self) -> None:
        (self.etc / "images.env").write_text("")
        self.state = {"running": ["agent"]}
        # Not before aule-images.sh has verified the commit's images, as for `pull` and `up`.
        result = self.swap()
        self.assertEqual(result.returncode, 2)
        self.assertIn("aule-images.sh", result.stderr)
        self.assertFalse((self.root / "calls.jsonl").exists())
        apps = ("ADMIN", "AGENT", "DEVICE_BRIDGE", "PLAYGROUND", "PLATFORM")
        (self.pins / "0123456789ab.env").write_text("".join(f"AULE_IMAGE_DIGEST_{app}=sha256:{'a' * 64}\n" for app in apps))
        result = self.swap()
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls(stops=1)
        self.assertIn(["pull", "agent-b"], calls)
        self.assertFalse([call for call in calls if "build" in call or "--build" in call])
        # The checkout's commit, as for every command.
        tags = {json.loads(line)["tag"] for line in (self.root / "calls.jsonl").read_text().splitlines()}
        self.assertEqual(tags, {"0123456789ab"})

    def test_while_one_drains_nothing_starts(self) -> None:
        self.state = {"running": ["agent", "agent-b"]}
        result = self.swap()
        self.assertEqual(result.returncode, 2)
        self.assertIn("still draining", result.stderr)
        self.assertEqual(self.calls(), [])

    def test_slots_that_would_not_run_alike_are_refused(self) -> None:
        # A file given with -f that gives the first slot a setting and not the second.
        self.state = {"running": ["agent"], "config": {"agent": "      AULE_KRISP_NOISE_CANCELLATION: '1'\n"}}
        result = self.swap()
        self.assertEqual(result.returncode, 2)
        self.assertIn("would not run alike", result.stderr)
        self.assertEqual([call[0] for call in self.calls()], ["config", "config"])

    def test_a_slot_whose_check_fails_never_starts(self) -> None:
        self.state = {"running": ["agent"], "run": 1}
        result = self.swap()
        self.assertEqual(result.returncode, 1)
        self.assertIn("agent-b's check failed: nothing was changed; agent goes on serving", result.stderr)
        self.assertFalse([call for call in self.calls() if "up" in call or "stop" in call])

    def test_a_slot_that_is_not_healthy_in_time_stops_and_the_other_serves_on(self) -> None:
        self.state = {"running": ["agent"], "up": 1}
        result = self.swap()
        self.assertEqual(result.returncode, 1)
        self.assertIn("agent-b was not healthy in time", result.stderr)
        stops = [call for call in self.calls(stops=1) if "stop" in call]
        self.assertEqual(stops, [["stop", "--timeout", "8160", "agent-b"]])

    def test_a_drain_time_that_cannot_be_read_stops_nothing(self) -> None:
        self.state = {"running": ["agent"], "stop_timeout": "<nil>"}
        result = self.swap()
        self.assertEqual(result.returncode, 1)
        self.assertIn("agent was not stopped", result.stderr)
        time.sleep(0.5)
        self.assertFalse([call for call in self.calls() if "stop" in call])

    def test_the_tutor_on_livekit_follows_the_slot_while_the_sessions_go_to_it(self) -> None:
        script = self.etc / "aule-tutor-cloud.sh"
        script.write_text('#!/bin/sh\necho "$* with $AULE_TUTOR_CLOUD_ENV_FILE" >> "$SWAP_TEST_ROOT/hosted"\nexit "${HOSTED_CODE:-0}"\n')
        script.chmod(0o755)
        asked = self.root / "hosted"
        self.state = {"running": ["agent"]}
        # Out of use, it is deployed by hand when someone wants it.
        (self.etc / "tutor-cloud.env.off").write_text("")
        self.assertEqual(self.swap().returncode, 0)
        self.assertFalse(asked.exists())
        (self.etc / "tutor-cloud.env.off").rename(self.etc / "tutor-cloud.env")
        for code in (0, 1):
            (self.root / "running.json").unlink()
            asked.unlink(missing_ok=True)
            result = self.swap(HOSTED_CODE=str(code))
            # A version LiveKit does not take fails the swap, and the slot before it still stops.
            self.assertEqual(result.returncode, code, result.stderr)
            self.assertIn("agent takes no new session", result.stdout)
            self.assertEqual(asked.read_text(), f"deploy with {self.etc}/tutor-cloud.env\n")
        # A slot that does not start leaves the one on LiveKit as it is.
        asked.unlink()
        (self.root / "running.json").unlink()
        self.state["up"] = 1
        self.assertEqual(self.swap().returncode, 1)
        self.assertFalse(asked.exists())

    def test_it_takes_no_argument_after_it(self) -> None:
        (self.root / "state.json").write_text("{}")
        env = clean_env(PATH=self.path, AULE_COMMIT="0123456789abcdef", SWAP_TEST_ROOT=str(self.root))
        result = subprocess.run(["bash", str(self.wrapper), "agent-swap", "agent"], capture_output=True, text=True, env=env)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(self.calls(), [])


@unittest.skipUnless(has_compose(), "needs Docker Compose")
class AgentSwapComposeTests(SwapHarness):
    """The swap's comparison of the two slots, with Compose's own `config` of this compose.yaml."""

    checkout = ROOT

    def swap(self, *options: str, **settings: str) -> subprocess.CompletedProcess[str]:
        real = str(shutil.which("docker"))
        return super().swap(*options, SWAP_REAL_DOCKER=real, AULE_CONTENT_PACKAGE=os.devnull, **settings)

    def test_slots_that_would_not_run_alike_are_refused(self) -> None:
        self.state = {"running": ["agent"], "up_starts": False}
        # The server's own files given with -f, invented: one gives the first slot alone a
        # setting; one gives both the same, with a YAML anchor.
        alone = self.root / "alone.yaml"
        alone.write_text('services:\n  agent:\n    environment:\n      AULE_KRISP_NOISE_CANCELLATION: "1"\n')
        both = self.root / "both.yaml"
        both.write_text(
            'services:\n  agent: &tutor\n    environment:\n      AULE_KRISP_NOISE_CANCELLATION: "1"\n  agent-b: *tutor\n'
        )
        result = self.swap("-f", "compose.yaml", "-f", str(alone))
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("would not run alike", result.stderr)
        result = self.swap("-f", "compose.yaml", "-f", str(both))
        self.assertEqual(result.returncode, 0, result.stderr)
        result = self.swap("-f", "compose.yaml")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len([call for call in self.calls(stops=2) if "stop" in call]), 2)


if __name__ == "__main__":
    unittest.main()
