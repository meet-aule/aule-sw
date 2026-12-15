"""compose.yaml and the server's wrapper, aule-compose.sh.

The device bridge as the server's compose file runs it: on loopback only,
with none of the shared settings (it must hold no LiveKit key), a health check
and the same log limits as the other services. Read as text: the standard
library has no YAML reader, and these are lines the file must keep.

The platform and its worker started together, and the images CI publishes run
instead of building them: what Compose makes of the file is asked of Compose
itself where it is installed (CI's machines), and the wrapper runs from a copy
whose folders are temporary ones, with a `docker` that only says what it got."""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# The apps CI builds and publishes, one image each (.github/workflows/ci.yml, job images).
CI_APPS = re.search(r"\n        app: \[([^\]]+)\]\n", (ROOT / ".github" / "workflows" / "ci.yml").read_text())
# What each service of compose.yaml runs: its app's image, the worker the platform's.
APP_OF = {
    "agent": "agent",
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

    def test_it_lets_both_together_every_service_and_other_commands_through(self) -> None:
        # Past the check the wrapper goes to /opt/aule-sw and docker, which a test
        # machine may lack: only the refusal is asserted absent.
        for args in (("up", "-d", "--no-deps", "platform", "worker"), ("up", "-d"), ("logs", "platform"), ("restart", "agent")):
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
        for name in ("agent", "playground", "admin", "device-bridge"):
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
        self.etc, checkout, bin_dir = root / "etc", root / "checkout", root / "bin"
        for path in (self.etc, checkout, bin_dir):
            path.mkdir()
        text = (ROOT / "infra" / "server" / "aule-compose.sh").read_text()
        self.assertIn("/etc/aule/images.env", text)
        self.wrapper = root / "aule-compose.sh"
        self.wrapper.write_text(text.replace("/etc/aule/", f"{self.etc}/").replace("/opt/aule-sw", str(checkout)))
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
        for args in (("up", "-d", "--build", "agent"), ("build", "agent"), ("up", "-d", "--no-deps", "admin")):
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
        result = self.run_wrapper("up", "-d", "--no-build", "agent")
        self.assertEqual(result.returncode, 0, result.stderr)
        # Empty: compose.yaml then names ghcr.io/meet-aule.
        self.assertTrue(result.stdout.startswith("tag=0123456789ab registry=: "), result.stdout)

    def test_a_tag_given_runs_that_one(self) -> None:
        # The way back for one command: the images of the commit before.
        self.switch_on()
        result = self.run_wrapper("up", "-d", "--no-build", "agent", AULE_IMAGE_TAG="fedcba987654")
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
            ("up", "-d", "--no-build", "platform", "worker"),
            ("up", "-d", "--no-deps", "--no-build", "admin"),
            ("restart", "agent"),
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


if __name__ == "__main__":
    unittest.main()
