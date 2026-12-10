"""The device bridge as the server's compose file runs it: on loopback only,
with none of the shared settings (it must hold no LiveKit key), a health check
and the same log limits as the other services. Read as text: the standard
library has no YAML reader, and these are lines the file must keep."""

import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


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


if __name__ == "__main__":
    unittest.main()
