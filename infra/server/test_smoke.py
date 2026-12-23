"""Run the smoke test with fake commands: no Docker, no network, no provider."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SMOKE = Path(__file__).resolve().parent / "aule-smoke.sh"
# The tutor's two slots (compose.yaml).
AGENT, AGENT_B = "aule-sw-agent-1", "aule-sw-agent-b-1"
# The LiveKit project's HTTPS origin, invented.
ROOMS = "https://rooms.example.invalid/"
FINE = [
    "readers: Jev and the platform's model",
    "the name to keep: kept",
    "the name to refuse: refused",
]
# What docker and curl answer, from settings.json; what was asked of the
# platform's container is kept in asked.jsonl.
FAKE_COMMAND = r"""
import json
import os
from pathlib import Path
import sys

root = Path(os.environ["SMOKE_TEST_ROOT"])
settings = json.loads((root / "settings.json").read_text())
command, args = Path(sys.argv[0]).name, sys.argv[1:]
if command == "curl":
    url = args[-1]
    if "-w" in args:
        # A probe that reads the status alone: one value for each time it is
        # asked, the last one again after that.
        statuses = settings.get("status", {}).get(url, [200])
        counts_file = root / "probes.json"
        counts = json.loads(counts_file.read_text()) if counts_file.exists() else {}
        counts[url] = counts.get(url, 0) + 1
        counts_file.write_text(json.dumps(counts))
        print(statuses[min(counts[url], len(statuses)) - 1], end="")
        sys.exit(0)
    healthz = {"ok": True, "supervisor": True, "livekit": True, "embeddings": True}
    healthz.update(settings.get("healthz", {}), commit="d214578bfd4a")
    print(json.dumps(healthz, separators=(",", ":")))
    sys.exit(0)
if command == "docker" and settings.get("docker") == "silent":
    # Docker does not answer: no daemon, no such container, or no right to ask.
    sys.exit(1)
if command == "docker" and args[0] == "inspect":
    form, name = args[2], args[3]
    if "Health" in form:
        # One value for each time it is asked, the last one again after that; None is a
        # container without a health check.
        health = settings.get("health", {}).get(name, "healthy")
        if isinstance(health, list):
            counts_file = root / "health.json"
            counts = json.loads(counts_file.read_text()) if counts_file.exists() else {}
            counts[name] = counts.get(name, 0) + 1
            counts_file.write_text(json.dumps(counts))
            health = health[min(counts[name], len(health)) - 1]
        if health is None:
            sys.exit(1)
        print(health)
    elif "Image" in form:
        print(settings.get("image", {}).get(name, "sha256:one"))
    else:
        print(settings.get("state", {}).get(name, "true false"))
    sys.exit(0)
if command == "docker" and args[0] == "exec":
    with (root / "asked.jsonl").open("a") as asked:
        asked.write(json.dumps(args) + "\n")
    read = settings.get("names", {})
    # A log line of the platform's, which is not one of the smoke test's.
    print('{"level":"INFO","fields":{"message":"model call"}}')
    print("\n".join(read.get("lines", [])))
    sys.exit(read.get("code", 0))
sys.exit(64)
"""


class SmokeTests(unittest.TestCase):
    def smoke(self, settings: dict | None = None, *names: str, wait: int = 0, livekit_url: str = ROOMS, hosted: str = ""):
        """The exit code, the lines printed and what the platform's container was asked. `hosted` is
        what aule-tutor-cloud.sh does, on a server whose sessions go to the tutor on LiveKit."""
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            read = {"names": {"lines": FINE[: 2 + len(names)], "code": 0}}
            (root / "settings.json").write_text(json.dumps({**read, **(settings or {})}))
            fakes = root / "bin"
            fakes.mkdir()
            for command in ("docker", "curl"):
                fake = fakes / command
                fake.write_text(f"#!{sys.executable}\n{FAKE_COMMAND}")
                fake.chmod(0o755)
            etc = root / "etc"
            etc.mkdir()
            if hosted:
                (etc / "tutor-cloud.env").write_text("")
                (etc / "aule-tutor-cloud.sh").write_text(f"#!/bin/sh\n{hosted}\n")
                (etc / "aule-tutor-cloud.sh").chmod(0o755)
            done = subprocess.run(
                ["bash", str(SMOKE), *names],
                env={
                    "PATH": f"{fakes}:{os.environ['PATH']}",
                    "SMOKE_TEST_ROOT": folder,
                    "AULE_SMOKE_ETC": str(etc),
                    "AULE_SMOKE_WAIT": str(wait),
                    "AULE_LIVEKIT_PROBE_URL": livekit_url,
                },
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
            asked_file = root / "asked.jsonl"
            asked = [json.loads(line) for line in asked_file.read_text().splitlines()] if asked_file.exists() else []
            return done.returncode, done.stdout.splitlines(), asked

    def test_a_deploy_that_is_fine_passes_and_reads_both_names(self) -> None:
        code, lines, asked = self.smoke(None, "Nombremalo")
        self.assertEqual(code, 0, lines)
        self.assertEqual(len(lines), 11)
        self.assertTrue(all(line.startswith("ok    ") for line in lines), lines)
        self.assertEqual(lines[0], "ok    platform (API, its model, LiveKit, embeddings): commit d214578bfd4a")
        self.assertEqual(lines[-1], "ok    a child's name, read by the platform: " + "; ".join(FINE))
        self.assertEqual(asked, [["exec", "aule-sw-platform-1", "aule-platform", "check-names", "Mati", "Nombremalo"]])

    def test_the_tutor_on_livekit_is_asked_about_once_the_sessions_go_to_it(self) -> None:
        code, lines, _ = self.smoke(hosted='echo "$*: commit d214578bfd4a"')
        self.assertEqual(code, 0, lines)
        self.assertIn("ok    tutor on LiveKit: status --same: commit d214578bfd4a", lines)
        code, lines, _ = self.smoke(hosted='echo "LiveKit says: CrashLoop"; exit 1')
        self.assertEqual(code, 1)
        self.assertIn("FAIL  tutor on LiveKit: LiveKit says: CrashLoop", lines)

    def test_it_probes_the_selected_room_server(self) -> None:
        cloud = "https://example.livekit.cloud/"
        code, lines, _ = self.smoke({"status": {cloud: [503]}}, livekit_url=cloud)
        self.assertEqual(code, 1)
        self.assertIn("FAIL  LiveKit: HTTP 503", lines)

    def test_without_a_room_server_to_probe_it_fails_and_says_what_is_missing(self) -> None:
        # No address of its own is probed in its place: LiveKit does not run on the server.
        code, lines, _ = self.smoke(None, "Nombremalo", livekit_url="")
        self.assertEqual(code, 1)
        self.assertEqual(
            [line for line in lines if not line.startswith("ok    ")],
            ["FAIL  LiveKit: AULE_LIVEKIT_PROBE_URL is not set: give it the HTTPS origin of the LiveKit project the platform uses"],
        )

    def test_without_a_name_to_refuse_it_reads_one_and_says_so(self) -> None:
        code, lines, asked = self.smoke()
        self.assertEqual(code, 0, lines)
        self.assertEqual(asked, [["exec", "aule-sw-platform-1", "aule-platform", "check-names", "Mati"]])
        self.assertEqual(lines[-2], "ok    a child's name, read by the platform: " + "; ".join(FINE[:2]))
        self.assertTrue(lines[-1].startswith("note  no name that must be refused was given"), lines)

    def test_it_never_prints_the_names_it_is_given(self) -> None:
        _, lines, _ = self.smoke(None, "Nombremalo")
        self.assertNotIn("Nombremalo", "\n".join(lines))
        self.assertNotIn("Mati", "\n".join(lines))

    def test_a_platform_without_its_model_fails(self) -> None:
        code, lines, _ = self.smoke({"healthz": {"supervisor": False}}, "Nombremalo")
        self.assertEqual(code, 1)
        self.assertEqual(lines[0], "FAIL  platform (API, its model, LiveKit, embeddings): supervisor is not true")
        self.assertTrue(all(line.startswith("ok    ") for line in lines[1:]), lines)

    def test_a_worker_on_another_image_fails(self) -> None:
        code, lines, _ = self.smoke({"image": {"aule-sw-worker-1": "sha256:two"}}, "Nombremalo")
        self.assertEqual(code, 1)
        self.assertIn("FAIL  worker on the platform's image: the worker runs another image than the platform", lines)

    def test_a_service_that_is_down_fails_with_what_it_answered(self) -> None:
        down = {
            "health": {AGENT: "unhealthy", "aule-sw-device-bridge-1": "unhealthy"},
            "state": {"aule-sw-worker-1": "true true"},
        }
        code, lines, _ = self.smoke(down, "Nombremalo")
        self.assertEqual(code, 1)
        self.assertIn("FAIL  tutor (voice agent): agent is unhealthy", lines)
        self.assertIn("FAIL  device bridge: unhealthy", lines)
        self.assertIn("FAIL  worker: not running", lines)
        self.assertIn("ok    database", lines)

    # Regression: #495. Where Docker did not answer, the worker passed for being on the
    # platform's image: neither image could be read, and two empty answers are equal.
    def test_docker_that_does_not_answer_fails_every_check_that_needs_it(self) -> None:
        code, lines, _ = self.smoke({"docker": "silent"}, "Nombremalo")
        self.assertEqual(code, 1)
        self.assertEqual(
            [line for line in lines if line.startswith("FAIL  ")],
            [
                "FAIL  worker: not running",
                "FAIL  worker on the platform's image: their images could not be read",
                "FAIL  tutor (voice agent): no slot is running and healthy",
                "FAIL  device bridge: no answer from its health check",
                "FAIL  database: no answer from its health check",
                "FAIL  a child's name, read by the platform: nothing was read in the platform's container",
            ],
        )

    def test_the_tutor_passes_in_whichever_slot_runs(self) -> None:
        stopped = "false false"
        for settings, serving in (
            # Before the first swap, the first slot alone; after one, the second; while
            # one drains, both; the first slot from before it had a health check, draining.
            ({"state": {AGENT_B: stopped}}, "agent"),
            ({"state": {AGENT: stopped}}, "agent-b"),
            ({}, "agent agent-b"),
            ({"health": {AGENT: None}}, "agent-b"),
        ):
            with self.subTest(settings=settings):
                code, lines, _ = self.smoke(settings, "Nombremalo")
                self.assertEqual(code, 0, lines)
                self.assertIn(f"ok    tutor (voice agent): {serving}", lines)

    def test_a_tutor_in_neither_slot_fails(self) -> None:
        neither = (
            {"state": {AGENT: "false false", AGENT_B: "false false"}},
            # Running, and LiveKit has neither yet.
            {"health": {AGENT: None, AGENT_B: "starting"}},
        )
        for settings in neither:
            with self.subTest(settings=settings):
                code, lines, _ = self.smoke(settings, "Nombremalo")
                self.assertEqual(code, 1)
                self.assertIn("FAIL  tutor (voice agent): no slot is running and healthy", lines)

    def test_a_name_read_the_wrong_way_fails_and_says_how_it_was_read(self) -> None:
        wrong = {"names": {"lines": [FINE[0], FINE[1], "the name to refuse: kept"], "code": 1}}
        code, lines, _ = self.smoke(wrong, "Nombremalo")
        self.assertEqual(code, 1)
        self.assertEqual(
            lines[-1],
            "FAIL  a child's name, read by the platform: readers: Jev and the platform's model; "
            "the name to keep: kept; the name to refuse: kept",
        )

    def test_a_reader_that_does_not_answer_fails(self) -> None:
        silent = {"names": {"lines": [FINE[0], "the name to keep: not read"], "code": 1}}
        code, lines, _ = self.smoke(silent)
        self.assertEqual(code, 1)
        self.assertIn("the name to keep: not read", lines[-2])

    def test_a_service_that_has_just_started_is_given_time(self) -> None:
        started = {"state": {AGENT_B: "false false"}, "health": {AGENT: ["starting", "healthy"]}}
        code, lines, _ = self.smoke(started, "Nombremalo", wait=30)
        self.assertEqual(code, 0, lines)
        self.assertIn("ok    tutor (voice agent): agent", lines)


if __name__ == "__main__":
    unittest.main()
