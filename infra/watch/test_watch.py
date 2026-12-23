"""Run both watches with fake commands: no network, mail, Docker or live state."""

import json
import os
import shlex
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

WATCHES = ("aule-watch.sh", "aule-watch-outside.sh")
FAKE_COMMAND = r"""
import base64
import datetime
from email import policy
from email.parser import BytesParser
import json
import os
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

root = Path(os.environ["WATCH_TEST_ROOT"])
settings = json.loads((root / "settings.json").read_text())
# As the connector runs on the server: its metrics on a loopback port, its token in a file.
TUNNEL_ARGS = ["tunnel", "--no-autoupdate", "--loglevel", "warn", "--metrics", "127.0.0.1:43145", "run", "--token-file", "/run/secrets/connector"]
# The connectors by their containers' names, and where a test sets each one's state.
CONNECTORS = {"aule-family-mobile-tunnel": "tunnel", "aule-tunnel-2": "spare"}
command = Path(sys.argv[0]).name
args = sys.argv[1:]
if command == "curl":
    if "--upload-file" in args:
        message = BytesParser(policy=policy.default).parsebytes(
            Path(args[args.index("--upload-file") + 1]).read_bytes())
        delivery = {"subject": str(message["Subject"]), "body": message.get_content()}
    elif "--data-binary" in args:
        message = json.loads(args[args.index("--data-binary") + 1])
        delivery = {"subject": message["subject"], "body": message["text"]}
    elif args[-1].endswith("/metrics"):
        # The tunnel connector's own metrics: how many connections it holds to
        # Cloudflare, one value for each time it is asked (the last one again after
        # that); None is a connector that does not answer.
        endpoint = args[-1]
        counts_file = root / "probes.json"
        counts = json.loads(counts_file.read_text()) if counts_file.exists() else {}
        counts[endpoint] = counts.get(endpoint, 0) + 1
        counts_file.write_text(json.dumps(counts))
        connector = "spare" if ":43146/" in endpoint else "tunnel"
        readings = (settings.get(connector) or {}).get("connections", [4])
        reading = readings[min(counts[endpoint], len(readings)) - 1]
        if reading is None:
            print("synthetic connector error must not enter mail", file=sys.stderr)
            sys.exit(7)
        print("# HELP cloudflared_tunnel_ha_connections Number of active ha connections")
        print("# TYPE cloudflared_tunnel_ha_connections gauge")
        if reading != "missing":
            print("cloudflared_tunnel_ha_connections " + str(reading))
        print("cloudflared_tunnel_request_errors 0")
        sys.exit(0)
    elif args[-1].endswith("8091/healthz") and "--write-out" not in args:
        # The platform's own answer, read for the commit production runs.
        if settings["failure"] == "session":
            sys.exit(7)
        print(json.dumps({"ok": True, "commit": settings.get("deploy", {}).get("running", "7b6e39922f99")}, separators=(",", ":")))
        sys.exit(0)
    else:
        endpoint = args[-1]
        failure = settings["failure"]
        unavailable = endpoint == settings.get("failed_endpoint") or (failure == "session" and ("8091/healthz" in endpoint or
                       endpoint.endswith("/session/healthz"))) or (
                       failure == "devices" and "device.meetaule.com" in endpoint) or (
                       failure == "shop" and "shop." in endpoint) or (
                       failure == "public" and "playground.meetaule.com" in endpoint)
        counts_file = root / "probes.json"
        counts = json.loads(counts_file.read_text()) if counts_file.exists() else {}
        counts[endpoint] = counts.get(endpoint, 0) + 1
        counts_file.write_text(json.dumps(counts))
        for port in ("8092", "8090", "8080"):
            if ":" + port + "/" in endpoint and "127.0.0.1" not in endpoint:
                # One of the server's own ports, from outside: closed unless a test opens it.
                sys.exit(0 if int(port) in settings.get("open_ports", []) else 7)
        if settings.get("blip") and counts[endpoint] > 1:
            unavailable = False
        if "--write-out" in args:
            print((settings.get("http_code", "503") if unavailable else "200") + " 0.125")
        if unavailable:
            print("synthetic private response must not enter mail", file=sys.stderr)
        sys.exit(settings.get("curl_code", 0) if unavailable else 0)
    with (root / "deliveries.jsonl").open("a") as out:
        out.write(json.dumps(delivery) + "\n")
    sys.exit(0 if settings["mail_ok"] else 22)
elif command == "date":
    if args == ["+%s"]:
        # The clock moves on once what a test says happened meanwhile has happened.
        later = root / "later"
        print(later.read_text() if later.exists() else settings["now"])
    else:
        stamp = int(args[args.index("-d") + 1][1:]) if "-d" in args else settings["now"]
        zone = ZoneInfo(os.environ.get("TZ", "UTC"))
        instant = datetime.datetime.fromtimestamp(stamp, zone)
        print(instant.strftime(args[-1][1:] if args[-1].startswith("+") else "%a, %d %b %Y %H:%M:%S %z"))
elif command == "docker":
    # The tutor's two slots: each running and healthy unless a test says otherwise.
    slot = (settings.get("tutor") or {}).get(args[-1]) if args[0] == "inspect" else None
    if "-c" in args and "python" in args:
        with (root / "model-asked.txt").open("a") as asked:
            asked.write(args[1] + "\n")
        print(settings.get("model", "ok"))
    elif slot is not None:
        if ".State.Running" in " ".join(args):
            print("true" if slot.get("running", True) else "false")
        elif slot.get("health"):
            print(slot["health"])
        else:
            # A container without a health check: Docker has no status to give.
            print("template parsing error: nil pointer evaluating *types.Health.Status", file=sys.stderr)
            sys.exit(1)
    elif "psql" in args:
        if settings.get("reports") == "unavailable":
            sys.exit(1)
        print(settings.get("reports", "0"))
    elif args[-1] in CONNECTORS:
        # A tunnel connector: the first always exists; the second only when a test starts one.
        connector = settings.get(CONNECTORS[args[-1]])
        if connector is None and args[-1] != "aule-family-mobile-tunnel":
            print("Error: No such object: " + args[-1], file=sys.stderr)
            sys.exit(1)
        connector = connector or {}
        if ".Args" in " ".join(args):
            # What it was started with, one argument a line.
            default = [a.replace("43145", "43146") if args[-1] != "aule-family-mobile-tunnel" else a for a in TUNNEL_ARGS]
            print("\n".join(connector.get("args", default)))
        elif "State.Running" in " ".join(args):
            print("true" if connector.get("running", True) else "false")
        else:
            print("[]")
    elif "{{.Image}}" in args:
        # The image a container runs: the platform and its worker share one unless a test says otherwise.
        print(settings.get("deploy", {}).get("images", {}).get(args[-1], "sha256:platform"))
    elif args[-1] == "aule-sw-device-bridge-1" and "Health.Status" in " ".join(args):
        # The device bridge's container, by the health its own check reports.
        print(settings.get("bridge", "healthy"))
    else:
        print("healthy" if "Health.Status" in " ".join(args) else "true")
elif command == "git":
    # The deploy checkout: whether production's commit is on main, how many
    # commits of main it lacks and when the oldest of them came in.
    deploy = settings.get("deploy", {})
    if "fetch" in args:
        sys.exit(0 if deploy.get("fetch", True) else 128)
    if "merge-base" in args:
        sys.exit(0 if deploy.get("on_main", True) else 1)
    if "rev-list" in args:
        print(deploy.get("behind", 0))
    elif "log" in args:
        print(deploy.get("first", settings["now"]))
elif command == "timeout":
    os.execvp(args[1], args[1:])
elif command == "df":
    print("Use%\n" + str(settings.get("disk", 15)) + "%")
elif command == "find":
    # The backup check, which runs just before the restore's and the fetch's. What a
    # test says ended while the watch ran ends here: its time is written as the job
    # writes it, and the clock moves on.
    meanwhile = settings.get("meanwhile")
    if meanwhile:
        (root / "state" / meanwhile["file"]).write_text(str(meanwhile["stamp"]) + "\n")
        (root / "later").write_text(str(meanwhile["now"]))
    print("/synthetic-backup.sql.gz")
elif command == "hostname":
    print("watch-test")
elif command == "base64":
    print(base64.b64encode(sys.stdin.buffer.read()).decode())
elif command == "python3":
    if args and args[0].endswith("/.local/lib/aule/offsite-health.py"):
        sys.exit(0 if settings.get("backup_ok", True) else 1)
    os.execv(sys.executable, [sys.executable, *args])
elif command != "sleep":
    raise RuntimeError("Unexpected command: " + command)
"""


class WatchHarness:
    def __init__(self, root: Path, watch: str) -> None:
        self.root = root
        self.state_dir = root / "state"
        self.state_dir.mkdir()
        (self.state_dir / "restore.ok").write_text("1800000000\n")
        # The home server's last fetch, as the backup key's command notes it.
        self.fetched = self.state_dir / "backup-fetch.ok"
        self.fetched.write_text("1800000000\n")
        prefix = "watch-outside" if "outside" in watch else "watch"
        self.state = self.state_dir / (prefix + ".failing")
        self.last_mail = self.state_dir / (prefix + ".last-mail")
        self.settings = {"now": 1_800_000_000, "failure": "", "mail_ok": True}
        fake_bin = root / "bin"
        fake_bin.mkdir()
        fake = fake_bin / "fake-command"
        fake.write_text("#!" + sys.executable + "\n" + FAKE_COMMAND)
        fake.chmod(0o755)
        for command in (
            "curl",
            "date",
            "docker",
            "df",
            "find",
            "git",
            "timeout",
            "hostname",
            "base64",
            "sleep",
            "python3",
        ):
            (fake_bin / command).symlink_to(fake.name)
        self.environ = {
            **os.environ,
            "WATCH_TEST_ROOT": str(root),
            "PATH": str(fake_bin) + os.pathsep + os.environ["PATH"],
            # The LiveKit project's HTTPS origin, as both cron jobs give it; invented.
            "AULE_LIVEKIT_PROBE_URL": "https://rooms.example.invalid/",
        }
        # Relocate only constants; run the real delivery and state-transition code.
        text = (Path(__file__).parent / watch).read_text()
        if "outside" in watch:
            replacements = {
                'STATE_DIR="$HOME/.local/state/aule"': "STATE_DIR="
                + shlex.quote(str(self.state_dir)),
                'KEY_FILE="$HOME/.config/aule/resend-key"': "KEY_FILE="
                + shlex.quote(str(root / "mail-key")),
                'ORIGIN_FILE="$HOME/.config/aule/origin-host"': "ORIGIN_FILE="
                + shlex.quote(str(root / "origin-host")),
            }
        else:
            replacements = {
                "STATE_DIR=/home/aule-admin/.local/state/aule": "STATE_DIR="
                + shlex.quote(str(self.state_dir)),
                "ENV=/etc/aule/aule.env": "ENV=" + shlex.quote(str(root / "mail.env")),
                "BACKUP_SETTINGS=/etc/aule/backup.env": "BACKUP_SETTINGS="
                + shlex.quote(str(root / "backup.env")),
                "TUTOR_CLOUD=/etc/aule/tutor-cloud.env": "TUTOR_CLOUD="
                + shlex.quote(str(root / "tutor-cloud.env")),
                "TUTOR_CLOUD_SCRIPT=/etc/aule/aule-tutor-cloud.sh": "TUTOR_CLOUD_SCRIPT="
                + shlex.quote(str(root / "aule-tutor-cloud.sh")),
            }
        for original, replacement in replacements.items():
            if text.count(original) != 1:
                raise ValueError(
                    "Watch paths changed; update the test sandbox before running it"
                )
            text = text.replace(original, replacement)
        (root / "mail.env").write_text(
            "AULE_SMTP_URL=smtp://example.invalid\nAULE_MAIL_FROM=watch@example.invalid\n"
        )
        (root / "mail-key").write_text("synthetic-key\n")
        self.script = root / watch
        self.script.write_text(text)
        common = Path(__file__).parent / "aule-watch-common.sh"
        (root / common.name).write_text(common.read_text())

    def run(self, *args: str) -> subprocess.CompletedProcess[str]:
        (self.root / "settings.json").write_text(json.dumps(self.settings))
        return subprocess.run(
            ["bash", self.script.name, *args],
            cwd=self.root,
            env=self.environ,
            text=True,
            capture_output=True,
            timeout=10,
            check=False,
        )

    def snapshot(self) -> tuple[bytes | None, bytes | None]:
        return tuple(
            p.read_bytes() if p.exists() else None for p in (self.state, self.last_mail)
        )

    def deliveries(self) -> list[dict]:
        path = self.root / "deliveries.jsonl"
        return (
            [json.loads(line) for line in path.read_text().splitlines()]
            if path.exists()
            else []
        )


class WatchTests(unittest.TestCase):
    def test_a_tunnel_connector_that_is_stopped_or_holds_no_connection_alerts_and_recovers(self) -> None:
        cases = (
            ({"running": False}, "Docker: contenedor detenido o no disponible"),
            ({"connections": [0]}, "cloudflared: 0 conexiones con Cloudflare"),
            ({"connections": [None]}, "cloudflared: no respondió con sus métricas"),
            ({"connections": ["missing"]}, "cloudflared: no respondió con sus métricas"),
            ({"connections": ["4 # not a count"]}, "cloudflared: 4 conexiones con Cloudflare"),
            ({"args": ["tunnel", "run", "--token-file", "/run/secrets/connector"]}, "no dicen dónde publica sus métricas"),
            ({"args": ["tunnel", "--metrics", "not-an-address", "run"]}, "no dicen dónde publica sus métricas"),
        )
        for tunnel, words in cases:
            with self.subTest(tunnel=tunnel), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), "aule-watch.sh")
                harness.settings["tunnel"] = tunnel
                self.assertEqual(harness.run().returncode, 0)
                if "not a count" in str(tunnel):
                    # A count with something after it is still its first field: four connections, no alert.
                    self.assertEqual(harness.deliveries(), [])
                    continue
                self.assertEqual(harness.state.read_text().strip(), "túnel de Cloudflare (entrada pública)")
                [alert] = harness.deliveries()
                self.assertEqual(alert["subject"], "Aule [ALERTA] [watch-test]: túnel de Cloudflare (entrada pública)")
                self.assertIn("- túnel de Cloudflare (entrada pública): ", alert["body"])
                self.assertIn(words, alert["body"])
                # What it is the way in for, and how to look at it without changing anything.
                self.assertIn("la única entrada de las páginas, la consola del equipo y los dispositivos", alert["body"])
                self.assertIn("docker ps --all --filter name=tunnel", alert["body"])
                self.assertIn("docker logs --since 15m --tail 80 aule-family-mobile-tunnel", alert["body"])
                self.assertNotIn("synthetic", alert["body"])
                self.assertNotIn("restart", alert["body"])
                if tunnel != cases[0][0]:
                    continue
                # Running again with its connections back, it is said once that it recovered.
                harness.settings["tunnel"] = {}
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), "")
                recovery = harness.deliveries()[1]
                self.assertEqual(recovery["subject"], "Aule [RECUPERADO] [watch-test]")
                self.assertIn("- túnel de Cloudflare (entrada pública)", recovery["body"])
                self.assertEqual(len(harness.deliveries()), 2)

    def test_a_second_tunnel_connector_is_checked_once_it_exists_and_named_apart(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            # Not started yet: nothing is asked of it, and nothing alerts.
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.deliveries(), [])
            probes = json.loads((harness.root / "probes.json").read_text())
            self.assertNotIn("http://127.0.0.1:43146/metrics", probes)
            # Running beside the first, at a metrics port of its own.
            harness.settings["spare"] = {}
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.deliveries(), [])
            probes = json.loads((harness.root / "probes.json").read_text())
            self.assertEqual(probes["http://127.0.0.1:43146/metrics"], 1)
            # Stopped, while the first still serves: said as the second, with what is still up.
            harness.settings["spare"] = {"running": False}
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), "túnel de Cloudflare (segundo conector)")
            [alert] = harness.deliveries()
            self.assertEqual(alert["subject"], "Aule [ALERTA] [watch-test]: túnel de Cloudflare (segundo conector)")
            self.assertIn("21/22", alert["body"])
            self.assertIn("Con un conector caído el otro sigue atendiendo", alert["body"])
            self.assertIn("docker logs --since 15m --tail 80 aule-tunnel-2", alert["body"])
            # Both without a connection: both named, and nothing comes in.
            harness.settings.update(tunnel={"connections": [0]}, spare={"connections": [0]}, now=1_800_000_300)
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(
                harness.state.read_text().split("\n")[:2],
                ["túnel de Cloudflare (entrada pública)", "túnel de Cloudflare (segundo conector)"],
            )
            self.assertIn("(+1)", harness.deliveries()[1]["subject"])

    def test_a_tunnel_connector_that_is_reconnecting_is_read_once_more_before_it_alerts(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            # No connection at the first look, four at the second: it reconnected by itself.
            harness.settings["tunnel"] = {"connections": [0, 4]}
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.deliveries(), [])
            probes = json.loads((harness.root / "probes.json").read_text())
            self.assertEqual(probes["http://127.0.0.1:43145/metrics"], 2)
            # Healthy at the first look, it is asked once; and one connection is a tunnel that works.
            (harness.root / "probes.json").unlink()
            harness.settings["tunnel"] = {"connections": [1]}
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.deliveries(), [])
            probes = json.loads((harness.root / "probes.json").read_text())
            self.assertEqual(probes["http://127.0.0.1:43145/metrics"], 1)

    def test_the_tunnel_metrics_port_is_read_from_the_connector_and_nothing_else_of_its_arguments_is_kept(self) -> None:
        token = "eyJhIjoic3ludGhldGljLXRva2VuIn0"
        for arguments, asked in (
            (["tunnel", "--metrics", "127.0.0.1:50001", "run", "--token", token], "http://127.0.0.1:50001/metrics"),
            # Written with "=", and listening on every address: still asked on this machine's own.
            (["tunnel", "--no-autoupdate", "--metrics=0.0.0.0:50002", "run", "--token", token], "http://127.0.0.1:50002/metrics"),
        ):
            with self.subTest(arguments=arguments), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), "aule-watch.sh")
                harness.settings["tunnel"] = {"args": arguments, "connections": [0]}
                self.assertEqual(harness.run().returncode, 0)
                probes = json.loads((harness.root / "probes.json").read_text())
                self.assertEqual([endpoint for endpoint in probes if endpoint.endswith("/metrics")], [asked])
                [alert] = harness.deliveries()
                kept = alert["subject"] + alert["body"] + "".join(
                    path.read_text() for path in harness.state_dir.iterdir() if path.is_file()
                )
                self.assertNotIn(token, kept)
                self.assertNotIn("--token", kept)
                self.assertNotIn("5000", kept)
        # The port is in the connector's arguments only: the watch names none.
        script = (Path(__file__).parent / "aule-watch.sh").read_text()
        self.assertNotIn("43145", script)
        self.assertEqual(script.count("TUNNEL=aule-family-mobile-tunnel"), 1)

    def test_the_device_bridge_and_the_devices_public_way_in_alert_apart_and_recover(self) -> None:
        for settings, failing, words in (
            ({"bridge": "unhealthy"}, "puente de dispositivos", "Docker: unhealthy"),
            ({"bridge": "missing"}, "puente de dispositivos", "Docker: estado de salud no disponible"),
            ({"failure": "devices"}, "dispositivos públicos (device.meetaule.com)", "HTTP 503"),
        ):
            with self.subTest(settings=settings), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), "aule-watch.sh")
                harness.settings.update(settings)
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), failing)
                [alert] = harness.deliveries()
                self.assertEqual(alert["subject"], f"Aule [ALERTA] [watch-test]: {failing}")
                self.assertIn(words, alert["body"])
                # What it is for, and how to look at it without changing anything.
                self.assertIn("Ningún dispositivo puede empezar una sesión mientras dure", alert["body"])
                self.assertIn("docker logs --since 15m --tail 80 aule-sw-device-bridge-1", alert["body"])
                self.assertIn("curl -sS --max-time 5 http://127.0.0.1:8095/healthz", alert["body"])
                self.assertNotIn("synthetic", alert["body"])
                self.assertNotIn("restart", alert["body"])
                harness.settings.update(bridge="healthy", failure="", now=1_800_000_300)
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), "")
                self.assertEqual(harness.deliveries()[1]["subject"], "Aule [RECUPERADO] [watch-test]")

    def test_report_backlog_and_database_errors_alert_and_recover(self) -> None:
        for reports in ("1", "9", "", "invalid", "unavailable"):
            with (
                self.subTest(reports=reports),
                tempfile.TemporaryDirectory() as directory,
            ):
                harness = WatchHarness(Path(directory), "aule-watch.sh")
                harness.settings["reports"] = reports
                self.assertEqual(harness.run().returncode, 0)
                self.assertIn("informes", harness.state.read_text())
                self.assertEqual(len(harness.deliveries()), 1)
                harness.settings["reports"] = "0"
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), "")
                self.assertEqual(len(harness.deliveries()), 2)

    def test_the_tutor_model_out_of_credit_or_key_alerts_and_recovers(self) -> None:
        for outcome, words in (("credit", "sin crédito"), ("key", "rechazó la clave"), ("error", "no respondió")):
            with (
                self.subTest(outcome=outcome),
                tempfile.TemporaryDirectory() as directory,
            ):
                harness = WatchHarness(Path(directory), "aule-watch.sh")
                harness.settings["model"] = outcome
                self.assertEqual(harness.run().returncode, 0)
                self.assertIn("modelo del tutor", harness.state.read_text())
                [mail] = harness.deliveries()
                self.assertIn(words, mail["body"])
                harness.settings["model"] = "ok"
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), "")
                self.assertEqual(len(harness.deliveries()), 2)

    def test_the_tutor_is_watched_in_whichever_slot_runs(self) -> None:
        name = "tutor (agente de voz)"
        stopped = {"running": False}
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            asked = Path(directory) / "model-asked.txt"
            # After a swap, the second slot alone; while one drains, both; the first
            # slot from before it had a health check, draining beside the second.
            for tutor in (
                {"aule-sw-agent-1": stopped},
                {"aule-sw-agent-b-1": stopped},
                {},
                {"aule-sw-agent-1": {"health": ""}},
            ):
                with self.subTest(tutor=tutor):
                    harness.settings["tutor"] = tutor
                    self.assertEqual(harness.run().returncode, 0)
                    # Nothing failed, so nothing was mailed or recorded.
                    self.assertFalse(harness.state.exists())
            self.assertEqual(harness.deliveries(), [])
            # The model is asked from a slot that is running and healthy.
            self.assertEqual(
                asked.read_text().splitlines(),
                ["aule-sw-agent-b-1", "aule-sw-agent-1", "aule-sw-agent-b-1", "aule-sw-agent-b-1"],
            )
            # Neither slot runs: no tutor takes a session.
            harness.settings["tutor"] = {"aule-sw-agent-1": stopped, "aule-sw-agent-b-1": stopped}
            self.assertEqual(harness.run().returncode, 0)
            self.assertIn(name, harness.state.read_text())
            [alert] = harness.deliveries()
            self.assertIn(f"- {name}: Docker: ningún tutor en marcha y sano", alert["body"])
            # One fails its health check while the other serves.
            harness.settings["tutor"] = {"aule-sw-agent-1": {"health": "unhealthy"}}
            self.assertEqual(harness.run().returncode, 0)
            self.assertIn(f"- {name}: Docker: aule-sw-agent-1 unhealthy", harness.deliveries()[1]["body"])
            harness.settings["tutor"] = {}
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), "")
            self.assertIn("[RECUPERADO]", harness.deliveries()[-1]["subject"])

    def test_the_tutor_on_livekit_is_watched_while_the_sessions_go_to_it(self) -> None:
        name = "tutor en LiveKit (atiende las clases)"
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            script = harness.root / "aule-tutor-cloud.sh"
            asked = harness.root / "hosted-asked"
            answers = harness.root / "hosted-says"
            # One line for each time it is asked: the exit code, then what it says.
            script.write_text(
                f'#!/bin/sh\necho "$*" >> {shlex.quote(str(asked))}\n'
                f'line=$(sed -n "$(wc -l < {shlex.quote(str(asked))} | tr -d " ")p" {shlex.quote(str(answers))})\n'
                'echo "${line#* }"\nexit "${line%% *}"\n'
            )
            script.chmod(0o755)
            answers.write_text("1 LiveKit says: CrashLoop\n" * 2)
            # Out of use, nothing is asked of it.
            (harness.root / "tutor-cloud.env.off").write_text("")
            self.assertEqual(harness.run().returncode, 0)
            self.assertFalse(asked.exists())
            self.assertFalse(harness.state.exists())
            # In use and failing twice, it alerts, with the way back to the server's tutor.
            (harness.root / "tutor-cloud.env.off").rename(harness.root / "tutor-cloud.env")
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(asked.read_text(), "status\nstatus\n")
            self.assertEqual(harness.state.read_text().strip(), name)
            [alert] = harness.deliveries()
            self.assertEqual(alert["subject"], f"Aule [ALERTA] [watch-test]: {name}")
            self.assertIn(f"- {name}: aule-tutor-cloud.sh status: LiveKit says: CrashLoop", alert["body"])
            self.assertIn("tutor-cloud.env.off", alert["body"])
            self.assertIn("up -d --no-deps --no-build platform worker", alert["body"])
            # One failure and then an answer is no failure, and here the end of this one.
            asked.unlink()
            answers.write_text("1 LiveKit does not say how it is\n0 commit d214578bfd4a\n")
            harness.settings["now"] = 1_800_000_300
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), "")
            self.assertEqual(harness.deliveries()[1]["subject"], "Aule [RECUPERADO] [watch-test]")

    def test_restore_failure_staleness_and_recovery(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            stamp = harness.state_dir / "restore.ok"
            for value in ("", "garbled", "1800000001", "1799308800"):
                stamp.write_text(value)
                self.assertEqual(harness.run().returncode, 0)
                self.assertIn("restauración", harness.state.read_text())
            stamp.write_text("1800000000")
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), "")
            self.assertEqual(len(harness.deliveries()), 2)

    def test_a_bucket_needs_a_recent_upload_even_if_the_home_server_fetched(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            config = harness.root / "backup.env"
            config.write_text("AULE_BACKUP_BUCKET=gs://synthetic-bucket\n")
            stamp = harness.state_dir / "backup-upload.ok"
            now = harness.settings["now"]
            for value in (None, "bad", now + 1, now - 7 * 3600):
                if value is not None:
                    stamp.write_text(str(value))
                self.assertEqual(harness.run().returncode, 0)
                self.assertIn("subida al bucket", harness.state.read_text())
            harness.fetched.unlink()
            stamp.write_text(str(now - 7 * 3600 + 1))
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), "")
            alert, recovery = harness.deliveries()
            self.assertIn("backup-upload.ok", alert["body"])
            self.assertNotIn("synthetic-bucket", alert["body"])
            self.assertIn("[RECUPERADO]", recovery["subject"])
            config.write_text(config.read_text() + "AULE_BACKUP_BUCKET=\n")
            self.assertEqual(harness.run().returncode, 0)
            self.assertIn("servidor de casa", harness.state.read_text())

    def test_the_home_server_not_fetching_the_backups_alerts_and_recovers(self) -> None:
        name = "servidor de casa (no descargó los respaldos en 26 h)"
        now, hour = 1_800_000_000, 3600
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            # Last night's fetch, and one a second short of 26 hours old: nothing to say.
            for age in (0, 3 * hour, 26 * hour - 1):
                harness.fetched.write_text(f"{now - age}\n")
                self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.deliveries(), [])
            # 26 hours without one: the night's fetch did not come.
            harness.fetched.write_text(f"{now - 26 * hour}\n")
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), name)
            [alert] = harness.deliveries()
            self.assertEqual(alert["subject"], "Aule [ALERTA] [watch-test]: " + name)
            self.assertIn("Comprobaciones correctas ahora: 20/21", alert["body"])
            self.assertIn(
                f"- {name}: última descarga completa: 2027-01-14 01:00:00 Lima / 2027-01-14 06:00:00 UTC, hace 26 h; umbral: 26 h",
                alert["body"],
            )
            # In plain words: what is probably wrong, what stops while it lasts, and where to look.
            self.assertIn("Lo más probable es que esté apagado o sin conexión", alert["body"])
            self.assertIn("el vigía externo no vigila Aule desde fuera", alert["body"])
            self.assertIn("la copia de los respaldos fuera de este servidor no se actualiza", alert["body"])
            self.assertIn("que el servidor de casa esté encendido y con internet", alert["body"])
            self.assertIn("/etc/aule/aule-backup-fetch.sh", alert["body"])
            self.assertNotIn("restart", alert["body"])
            # Still off six hours later: said again, with the hours it has been.
            harness.settings["now"] = now + 6 * hour
            self.assertEqual(harness.run().returncode, 0)
            reminder = harness.deliveries()[1]
            self.assertIn("[RECORDATORIO]", reminder["subject"])
            self.assertIn("hace 32 h", reminder["body"])
            # The home server is back and fetches: said once.
            harness.fetched.write_text(f"{now + 6 * hour}\n")
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), "")
            recovery = harness.deliveries()[2]
            self.assertEqual(recovery["subject"], "Aule [RECUPERADO] [watch-test]")
            self.assertIn("- " + name, recovery["body"])
            self.assertNotIn("apagado", recovery["body"])
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(len(harness.deliveries()), 3)

    def test_production_behind_main_for_a_day_or_a_worker_on_another_image_alerts_and_recovers(self) -> None:
        name = "despliegue (main sin desplegar 24 h, o worker con otra imagen)"
        now, hour = 1_800_000_000, 3600
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            # Up to date, or behind by commits merged less than a day ago, or a fetch
            # that fails: nothing to say.
            for deploy in ({}, {"behind": 3, "first": now - 23 * hour}, {"fetch": False}):
                harness.settings["deploy"] = deploy
                self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.deliveries(), [])
            # Main has had commits for 25 hours that production lacks.
            harness.settings["deploy"] = {"behind": 4, "first": now - 25 * hour}
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), name)
            [alert] = harness.deliveries()
            self.assertIn(f"- {name}: 4 commits de main sin desplegar; el más antiguo entró hace 25 h; umbral: 24 h", alert["body"])
            self.assertIn("up -d --build --no-deps platform worker playground", alert["body"])
            self.assertIn("compose.anthropic.yaml agent-swap", alert["body"])
            # Deployed: said once.
            harness.settings["deploy"] = {}
            self.assertEqual(harness.run().returncode, 0)
            self.assertIn("[RECUPERADO]", harness.deliveries()[1]["subject"])
            # The platform deployed alone: the worker kept the old image.
            harness.settings["deploy"] = {"images": {"aule-sw-worker-1": "sha256:yesterday"}}
            self.assertEqual(harness.run().returncode, 0)
            self.assertIn(f"- {name}: el worker no corre la misma imagen que la plataforma", harness.deliveries()[2]["body"])
            # A build from a branch, not from main.
            harness.settings["deploy"] = {"on_main": False}
            harness.settings["now"] = now + 7 * hour
            self.assertEqual(harness.run().returncode, 0)
            self.assertIn("el commit en producción (7b6e39922f99) no está en main", harness.deliveries()[-1]["body"])

    def test_a_platform_that_does_not_answer_is_not_also_called_a_late_deploy(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            harness.settings["failure"] = "session"
            self.assertEqual(harness.run().returncode, 0)
            self.assertNotIn("despliegue", harness.state.read_text())

    # Regression: #513. Where Docker did not answer, the worker passed for being on the
    # platform's image: neither image could be read, and two empty answers are equal.
    def test_images_the_watch_cannot_read_are_not_taken_for_the_same_image(self) -> None:
        name = "despliegue (main sin desplegar 24 h, o worker con otra imagen)"
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            harness.settings["deploy"] = {"images": {"aule-sw-worker-1": "", "aule-sw-platform-1": ""}}
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), name)
            [alert] = harness.deliveries()
            self.assertIn(f"- {name}: no se pudo leer la imagen del worker o la de la plataforma", alert["body"])

    def test_a_job_that_ends_while_the_watch_runs_is_not_taken_for_a_time_to_come(self) -> None:
        now = 1_800_000_000
        # The weekly restore test and the nightly fetch each start on the same minute as
        # the watch. Seven seconds after the watch began the job ends and writes its
        # time; nine seconds in, the watch reads it.
        for file, name in (("restore.ok", "restauración"), ("backup-fetch.ok", "servidor de casa")):
            with self.subTest(file=file), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), "aule-watch.sh")
                # Until then the file holds last week's time, or last night's.
                (harness.state_dir / file).write_text(f"{now - 3600}\n")
                harness.settings["meanwhile"] = {"file": file, "stamp": now + 7, "now": now + 9}
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual((harness.state_dir / file).read_text(), f"{now + 7}\n")
                self.assertEqual(harness.deliveries(), [], name)
                self.assertFalse(harness.state.exists())

    def test_a_missing_or_unreadable_fetch_time_alerts(self) -> None:
        name = "servidor de casa (no descargó los respaldos en 26 h)"
        # Never noted (the key's command not installed), emptied, garbled, or from the future.
        for value, words in (
            (None, "no hay registro de ninguna descarga"),
            ("", "el registro de la última descarga no es una hora válida"),
            ("garbled", "el registro de la última descarga no es una hora válida"),
            ("1800000001", "el registro de la última descarga no es una hora válida"),
        ):
            with self.subTest(value=value), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), "aule-watch.sh")
                if value is None:
                    harness.fetched.unlink()
                else:
                    harness.fetched.write_text(value)
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), name)
                [alert] = harness.deliveries()
                self.assertIn(f"- {name}: {words}", alert["body"])
                self.assertIn("Lo más probable es que esté apagado o sin conexión", alert["body"])
                self.assertNotIn("garbled", alert["body"])

    def test_livekit_is_probed_at_the_origin_the_cron_job_gives(self) -> None:
        cloud_url = "https://project.example.invalid/"
        for watch, name in (("aule-watch.sh", "LiveKit (audio)"), ("aule-watch-outside.sh", "audio (project.example.invalid)")):
            with self.subTest(watch=watch), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), watch)
                harness.environ["AULE_LIVEKIT_PROBE_URL"] = cloud_url
                harness.settings["failed_endpoint"] = cloud_url
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), name)
                [alert] = harness.deliveries()
                self.assertIn(f"- {name}: HTTP 503", alert["body"])
                if "outside" in watch:
                    # The outside watch's subject names the origin, and its help asks it from another connection.
                    self.assertIn(name, alert["subject"])
                    self.assertIn(f"curl -I --max-time 15 {cloud_url}", alert["body"])

    def test_without_an_origin_to_probe_livekit_alerts_and_nothing_stands_in(self) -> None:
        # LiveKit does not run on the server: no address of its own, nor the edge's old one, is probed instead.
        for watch, name in (("aule-watch.sh", "LiveKit (audio)"), ("aule-watch-outside.sh", "audio (LiveKit)")):
            with self.subTest(watch=watch), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), watch)
                harness.environ.pop("AULE_LIVEKIT_PROBE_URL")
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), name)
                [alert] = harness.deliveries()
                self.assertIn(f"- {name}: AULE_LIVEKIT_PROBE_URL no está configurada", alert["body"])
                probes = json.loads((harness.root / "probes.json").read_text())
                self.assertFalse([endpoint for endpoint in probes if "livekit" in endpoint or ":7880" in endpoint])

    def test_offsite_backup_failure_alerts_and_recovers(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch-outside.sh")
            harness.settings["backup_ok"] = False
            self.assertEqual(harness.run().returncode, 0)
            self.assertIn("respaldo externo", harness.state.read_text())
            self.assertEqual(len(harness.deliveries()), 1)
            harness.settings["backup_ok"] = True
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.state.read_text().strip(), "")
            self.assertEqual(len(harness.deliveries()), 2)

    def test_a_port_of_the_server_that_answers_from_outside_alerts(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch-outside.sh")
            # Without the server's address on this machine, its ports are not probed.
            self.assertEqual(harness.run().returncode, 0)
            probes = json.loads((harness.root / "probes.json").read_text())
            self.assertFalse([endpoint for endpoint in probes if "203.0.113.5" in endpoint])
            (harness.root / "origin-host").write_text("203.0.113.5\n")
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(harness.deliveries(), [], "closed, as they should be")
            # The console, the session page, and the shop and the landing come in through the tunnel alone.
            probes = json.loads((harness.root / "probes.json").read_text())
            self.assertEqual(
                sorted(endpoint for endpoint in probes if "203.0.113.5" in endpoint),
                ["http://203.0.113.5:8080/", "http://203.0.113.5:8090/session/healthz", "http://203.0.113.5:8092/healthz"],
            )
            for port, name in ((8092, "consola cerrada fuera de Cloudflare (puerto 8092)"), (8090, "página de sesión cerrada desde fuera (puerto 8090)"), (8080, "tienda y portada cerradas desde fuera (puerto 8080)")):
                sent = len(harness.deliveries())
                harness.settings["open_ports"] = [port]
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), name)
                alert = harness.deliveries()[sent]
                self.assertIn(f"el puerto {port} del servidor responde desde fuera", alert["body"])
                self.assertIn("aule-origin-guard", alert["body"])
                # What closes each: the origin guard's rule, and for the shop's port ufw, which has none for it.
                closed_by = "ufw lo deja pasar" if port == 8080 else "falta la regla del cortafuegos de origen"
                self.assertIn(f"el puerto {port} del servidor responde desde fuera: {closed_by}", alert["body"])
                self.assertIn("sudo ufw status | grep 8080", alert["body"])
                self.assertNotIn("203.0.113.5", alert["subject"] + alert["body"])
                harness.settings["open_ports"] = []
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.state.read_text().strip(), "")
                self.assertEqual(len(harness.deliveries()), sent + 2)

    def test_failed_recovery_is_retried_at_next_check(self) -> None:
        for watch in WATCHES:
            with self.subTest(watch=watch), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), watch)
                harness.settings["failure"] = "session"
                self.assertEqual(harness.run().returncode, 0)
                notified = harness.snapshot()
                harness.settings.update(failure="", mail_ok=False, now=1_800_000_300)
                self.assertNotEqual(harness.run().returncode, 0)
                self.assertEqual(harness.snapshot(), notified)
                harness.settings.update(mail_ok=True, now=1_800_000_600)
                self.assertEqual(harness.run().returncode, 0)
                deliveries = harness.deliveries()
                self.assertEqual(len(deliveries), 3)
                self.assertEqual(deliveries[1]["subject"], deliveries[2]["subject"])
                self.assertIn("[RECUPERADO]", deliveries[2]["subject"])
                self.assertIn("Duración del incidente: 5 min", deliveries[2]["body"])
                self.assertNotIn("docker logs", deliveries[2]["body"])
                self.assertNotIn("Desplegar", deliveries[2]["body"])
                for check in notified[0].decode().splitlines():
                    self.assertIn(check, deliveries[2]["body"])
                self.assertEqual(harness.state.read_text().strip(), "")
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(len(harness.deliveries()), 3)

    def test_changed_failure_retries_without_waiting_for_reminder(self) -> None:
        for watch in WATCHES:
            with self.subTest(watch=watch), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), watch)
                harness.settings["failure"] = "session"
                self.assertEqual(harness.run().returncode, 0)
                notified = harness.snapshot()
                harness.settings.update(
                    failure="shop", mail_ok=False, now=1_800_000_300
                )
                self.assertNotEqual(harness.run().returncode, 0)
                self.assertEqual(harness.snapshot(), notified)
                harness.settings.update(mail_ok=True, now=1_800_000_600)
                self.assertEqual(harness.run().returncode, 0)
                deliveries = harness.deliveries()
                self.assertEqual(len(deliveries), 3)
                self.assertEqual(deliveries[1]["subject"], deliveries[2]["subject"])
                self.assertIn("tienda", harness.state.read_text())
                self.assertEqual(
                    int(harness.last_mail.read_text()), harness.settings["now"]
                )

    def test_healthy_checks_and_reminders_do_not_duplicate_mail(self) -> None:
        for watch in WATCHES:
            with self.subTest(watch=watch), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), watch)
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.deliveries(), [])
                harness.settings["failure"] = "session"
                self.assertEqual(harness.run().returncode, 0)
                harness.settings["now"] += 6 * 3600 - 1
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(len(harness.deliveries()), 1)
                harness.settings["now"] += 1
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(len(harness.deliveries()), 2)
                self.assertIn("[RECORDATORIO]", harness.deliveries()[1]["subject"])
                self.assertIn(
                    "Duración del incidente: 360 min", harness.deliveries()[1]["body"]
                )
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(len(harness.deliveries()), 2)

    def test_transient_http_failure_does_not_send_mail(self) -> None:
        for watch in WATCHES:
            with self.subTest(watch=watch), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), watch)
                harness.settings.update(failure="public", blip=True)
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(harness.deliveries(), [])
                counts = json.loads((harness.root / "probes.json").read_text())
                public_counts = [n for url, n in counts.items() if "playground." in url]
                self.assertEqual(public_counts, [2])

    def test_alert_explains_http_error_and_local_time_without_response_data(
        self,
    ) -> None:
        for watch in WATCHES:
            with self.subTest(watch=watch), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), watch)
                harness.settings["failure"] = "public"
                self.assertEqual(harness.run().returncode, 0)
                message = harness.deliveries()[0]
                self.assertIn("[ALERTA]", message["subject"])
                self.assertIn("HTTP 503; curl 0", message["body"])
                self.assertIn("0.125 s; intento 2/2", message["body"])
                self.assertIn(
                    "2027-01-15 03:00:00 Lima / 2027-01-15 08:00:00 UTC",
                    message["body"],
                )
                self.assertNotIn("synthetic private response", message["body"])
                self.assertNotIn("synthetic-key", message["body"])
                if watch == "aule-watch.sh":
                    self.assertIn("La página local respondió", message["body"])
                    self.assertIn("20/21", message["body"])
                else:
                    self.assertIn("3/4", message["body"])
                # A different diagnostic does not restart the incident or spam mail.
                harness.settings.update(http_code="502", now=1_800_000_300)
                self.assertEqual(harness.run().returncode, 0)
                self.assertEqual(len(harness.deliveries()), 1)

    def test_network_errors_are_classified_without_copying_stderr(self) -> None:
        for code, reason in ((6, "DNS"), (28, "tiempo de espera"), (60, "TLS")):
            with self.subTest(code=code), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), "aule-watch-outside.sh")
                harness.settings.update(
                    failure="public", http_code="000", curl_code=code
                )
                self.assertEqual(harness.run().returncode, 0)
                body = harness.deliveries()[0]["body"]
                self.assertIn(f"HTTP 000; curl {code}", body)
                self.assertIn(reason, body)
                self.assertNotIn("synthetic private response", body)

    def test_unsent_alert_keeps_start_time_when_delivery_recovers(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch-outside.sh")
            harness.settings.update(failure="public", mail_ok=False)
            self.assertNotEqual(harness.run().returncode, 0)
            self.assertEqual(harness.snapshot(), (None, None))
            harness.settings.update(mail_ok=True, now=1_800_000_600)
            self.assertEqual(harness.run().returncode, 0)
            self.assertIn(
                "Duración del incidente: 10 min", harness.deliveries()[1]["body"]
            )

    def test_unsent_alert_that_recovers_does_not_send_spurious_recovery(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch-outside.sh")
            harness.settings.update(failure="public", mail_ok=False)
            self.assertNotEqual(harness.run().returncode, 0)
            harness.settings.update(failure="", mail_ok=True, now=1_800_000_300)
            self.assertEqual(harness.run().returncode, 0)
            self.assertEqual(len(harness.deliveries()), 1)

    def test_upgrade_and_invalid_timestamps_do_not_invent_a_start_time(self) -> None:
        for stamp in (None, "garbled", "0899999999", "1999999999"):
            with self.subTest(stamp=stamp), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), "aule-watch-outside.sh")
                harness.state.write_text("old incident\n")
                if stamp is not None:
                    Path(str(harness.state) + ".since").write_text(stamp)
                    harness.last_mail.write_text(stamp)
                self.assertEqual(harness.run().returncode, 0)
                message = harness.deliveries()[0]
                self.assertIn("[RECUPERADO]", message["subject"])
                self.assertIn("Inicio observado: no registrado", message["body"])
                self.assertIn("Duración del incidente: no registrada", message["body"])

    def test_disk_threshold_and_queue_count_are_actionable(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            harness = WatchHarness(Path(directory), "aule-watch.sh")
            harness.settings.update(disk=85, reports="9")
            self.assertEqual(harness.run().returncode, 0)
            message = harness.deliveries()[0]
            self.assertIn("(+1)", message["subject"])
            self.assertIn("85 % usado; umbral: 85 %", message["body"])
            self.assertIn("9 trabajos atrasados o sin reintentos", message["body"])

    def test_test_mail_does_not_acknowledge_an_incident(self) -> None:
        for watch in WATCHES:
            with self.subTest(watch=watch), tempfile.TemporaryDirectory() as directory:
                harness = WatchHarness(Path(directory), watch)
                harness.settings["failure"] = "session"
                self.assertEqual(harness.run().returncode, 0)
                notified = harness.snapshot()
                self.assertEqual(harness.run("--test").returncode, 0)
                self.assertEqual(harness.snapshot(), notified)
                self.assertEqual(len(harness.deliveries()), 2)


if __name__ == "__main__":
    unittest.main()
