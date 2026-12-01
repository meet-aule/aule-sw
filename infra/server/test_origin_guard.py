"""aule-origin-guard.sh against a fake iptables and ip6tables that keep their
rules in a file: no firewall is touched."""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

GUARD = Path(__file__).with_name("aule-origin-guard.sh")
PORTS = ["8090", "7880", "8092"]

# Keeps the raw table's chains as lists of rules, in a JSON file named after
# the command, and logs every call. "-C" exits 1 when the rule is not there,
# as iptables does; FAIL makes every call fail, as without root.
FAKE = """#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
state = Path(os.environ["FAKE_STATE"]) / (Path(sys.argv[0]).name + ".json")
log = Path(os.environ["FAKE_STATE"]) / "calls.log"
with log.open("a") as out:
    out.write(Path(sys.argv[0]).name + " " + " ".join(sys.argv[1:]) + "\\n")
if os.environ.get("FAKE_FAIL"):
    print("Permission denied (you must be root)", file=sys.stderr)
    sys.exit(4)
args = sys.argv[1:]
assert args[:2] == ["-t", "raw"], args
op, chain, rule = args[2], args[3], args[4:]
chains = json.loads(state.read_text()) if state.exists() else {"PREROUTING": []}
if op == "-S":
    sys.exit(0 if chain in chains else 1)
if op == "-N":
    if chain in chains:
        sys.exit(1)
    chains[chain] = []
elif op == "-A":
    chains[chain].append(rule)
elif op == "-I":
    chains[chain].insert(0, rule)
elif op == "-D":
    if rule not in chains.get(chain, []):
        sys.exit(1)
    chains[chain].remove(rule)
elif op == "-C":
    sys.exit(0 if rule in chains.get(chain, []) else 1)
else:
    sys.exit(2)
state.write_text(json.dumps(chains))
"""


class OriginGuardTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)
        bin_dir = self.state / "bin"
        bin_dir.mkdir()
        for name in ("iptables", "ip6tables"):
            fake = bin_dir / name
            fake.write_text(FAKE)
            fake.chmod(0o755)
        self.env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}", "FAKE_STATE": str(self.state)}

    def run_guard(self, *args: str, **env: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(["bash", str(GUARD), *args], env={**self.env, **env}, capture_output=True, text=True, check=False)

    def chains(self, command: str) -> dict[str, list[list[str]]]:
        return json.loads((self.state / f"{command}.json").read_text())

    def as_on_the_server_now(self, command: str, loopback: str, cloudflare: str) -> None:
        """The raw table as the server has it since 2026-11-30: the three ports jump to the
        guard's own chain, and no rule names the store's port (8080), which ufw closes. The
        chain with Cloudflare's ranges is still there as the store's script last filled it,
        with no jump to it; that script and its weekly timer are gone."""
        (self.state / f"{command}.json").write_text(
            json.dumps(
                {
                    "PREROUTING": [["-p", "tcp", "--dport", port, "-j", "AULE_LOCAL"] for port in reversed(PORTS)],
                    "AULE_LOCAL": [["-s", loopback, "-j", "RETURN"], ["-j", "DROP"]],
                    "AULE_ORIGIN": [
                        ["-s", loopback, "-j", "RETURN"],
                        ["-m", "set", "--match-set", cloudflare, "src", "-j", "RETURN"],
                        ["-j", "DROP"],
                    ],
                }
            )
        )

    def jumps(self, command: str, chain: str) -> list[str]:
        return sorted(rule[3] for rule in self.chains(command)["PREROUTING"] if rule[-1] == chain)

    FAMILIES = (("iptables", "127.0.0.0/8", "cf4"), ("ip6tables", "::1/128", "cf6"))

    def test_the_three_ports_answer_this_machine_only_however_often_it_runs(self) -> None:
        for command, loopback, cloudflare in self.FAMILIES:
            self.as_on_the_server_now(command, loopback, cloudflare)
        before = {command: self.chains(command) for command, _, _ in self.FAMILIES}
        for _ in range(3):
            run = self.run_guard()
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertIn("answer this machine only", run.stdout)
        for command, loopback, _ in self.FAMILIES:
            # A chain of the guard's own: this machine, and nobody else.
            self.assertEqual(self.chains(command)["AULE_LOCAL"], [["-s", loopback, "-j", "RETURN"], ["-j", "DROP"]], command)
            self.assertEqual(self.jumps(command, "AULE_LOCAL"), sorted(PORTS), command)
            # Nothing jumps to Cloudflare's chain, and what the store's script left in it stays.
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), [], command)
            self.assertEqual(self.chains(command), before[command], command)
        calls = (self.state / "calls.log").read_text()
        self.assertNotIn("ipset", calls)
        self.assertNotIn("ufw", calls)
        # As the server is now there is nothing to change: no rule is added or taken away.
        for change in (" -I ", " -A ", " -D ", " -N "):
            self.assertNotIn(change, calls)
        self.assertNotIn("--dport 8080", calls)

    def test_at_boot_with_no_chain_yet_the_ports_are_closed_before_anything_listens(self) -> None:
        run = self.run_guard()
        self.assertEqual(run.returncode, 0, run.stderr)
        for command, loopback, _ in self.FAMILIES:
            chains = self.chains(command)
            self.assertEqual(chains["AULE_LOCAL"], [["-s", loopback, "-j", "RETURN"], ["-j", "DROP"]])
            self.assertEqual(self.jumps(command, "AULE_LOCAL"), sorted(PORTS))
            # Cloudflare's chain is not made at boot, and nothing else makes it any more.
            self.assertNotIn("AULE_ORIGIN", chains)
            # The store's port has no rule here: ufw closes it.
            self.assertEqual(len(chains["PREROUTING"]), len(PORTS))
            self.assertNotIn("8080", json.dumps(chains))

    def test_the_way_back_lets_cloudflare_in_again_and_the_next_run_closes_them(self) -> None:
        for command, loopback, cloudflare in self.FAMILIES:
            self.as_on_the_server_now(command, loopback, cloudflare)
        left = {command: self.chains(command)["AULE_ORIGIN"] for command, _, _ in self.FAMILIES}
        back = self.run_guard("--cloudflare")
        self.assertEqual(back.returncode, 0, back.stderr)
        self.assertIn("this machine and Cloudflare", back.stdout)
        for command, loopback, cloudflare in self.FAMILIES:
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), sorted(PORTS), command)
            self.assertEqual(self.jumps(command, "AULE_LOCAL"), [], command)
            # Cloudflare's ranges are what the store's script left there: the guard fills nothing in.
            self.assertIn(["-m", "set", "--match-set", cloudflare, "src", "-j", "RETURN"], left[command])
            self.assertEqual(self.chains(command)["AULE_ORIGIN"], left[command], command)
        # Twice changes nothing more, and without the argument they are closed again.
        self.assertEqual(self.run_guard("--cloudflare").returncode, 0)
        for command, _, _ in self.FAMILIES:
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), sorted(PORTS), command)
        self.assertEqual(self.run_guard().returncode, 0)
        for command, _, _ in self.FAMILIES:
            self.assertEqual(self.jumps(command, "AULE_LOCAL"), sorted(PORTS), command)
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), [], command)
            self.assertEqual(self.chains(command)["AULE_ORIGIN"], left[command], command)

    def test_a_port_is_never_left_without_a_rule_while_it_changes(self) -> None:
        for command, loopback, cloudflare in self.FAMILIES:
            self.as_on_the_server_now(command, loopback, cloudflare)
        for args, wanted, other in ((("--cloudflare",), "AULE_ORIGIN", "AULE_LOCAL"), ((), "AULE_LOCAL", "AULE_ORIGIN")):
            (self.state / "calls.log").write_text("")
            self.assertEqual(self.run_guard(*args).returncode, 0)
            calls = (self.state / "calls.log").read_text().splitlines()
            for command, _, _ in self.FAMILIES:
                for port in PORTS:
                    added = calls.index(f"{command} -t raw -I PREROUTING -p tcp --dport {port} -j {wanted}")
                    taken = calls.index(f"{command} -t raw -D PREROUTING -p tcp --dport {port} -j {other}")
                    # With both jumps a packet has to pass both chains, so the new one goes in first.
                    self.assertLess(added, taken, f"{command} {port} {wanted}")

    def test_after_a_reboot_the_way_back_lets_in_only_this_machine(self) -> None:
        # A reboot empties the raw table, and nothing fills Cloudflare's chain any more: the
        # guard makes one of that name that lets in this machine alone. It opens nothing, and
        # it is not a way back until Cloudflare's ranges are put in it.
        run = self.run_guard("--cloudflare")
        self.assertEqual(run.returncode, 0, run.stderr)
        for command, loopback, _ in self.FAMILIES:
            self.assertEqual(self.chains(command)["AULE_ORIGIN"], [["-s", loopback, "-j", "RETURN"], ["-j", "DROP"]])
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), sorted(PORTS))
            self.assertNotIn("match-set", json.dumps(self.chains(command)))

    def test_the_stores_port_is_never_the_guards(self) -> None:
        # 8080 has no rule in the raw table: ufw, with none for it either, is what closes it.
        # Whichever way the guard is run, it gives that port no rule and asks ufw nothing.
        for command, loopback, cloudflare in self.FAMILIES:
            self.as_on_the_server_now(command, loopback, cloudflare)
        for args in ((), ("--cloudflare",), ()):
            self.assertEqual(self.run_guard(*args).returncode, 0)
            for command, _, _ in self.FAMILIES:
                self.assertEqual(len(self.chains(command)["PREROUTING"]), len(PORTS), command)
                self.assertNotIn("8080", json.dumps(self.chains(command)), command)
        calls = (self.state / "calls.log").read_text()
        for word in ("8080", "ipset", "ufw"):
            self.assertNotIn(word, calls)
        # And the guard's own source names no port of the store's, nor Cloudflare's ranges.
        source = GUARD.read_text()
        self.assertNotIn("8080", source)
        self.assertNotIn("ipset ", source)
        self.assertNotIn("ufw ", source.replace("ufw's own rules", ""))

    def test_anything_else_asked_of_it_changes_nothing(self) -> None:
        for args in (("--open",), ("--cloudflare", "--cloudflare"), ("local",)):
            run = self.run_guard(*args)
            self.assertEqual(run.returncode, 2, args)
            self.assertIn("usage:", run.stderr)
        self.assertFalse((self.state / "calls.log").exists(), "no firewall command was run")

    def test_a_firewall_that_refuses_is_a_failure(self) -> None:
        for args in ((), ("--cloudflare",)):
            run = self.run_guard(*args, FAKE_FAIL="1")
            self.assertNotEqual(run.returncode, 0)
            self.assertNotIn("origin guard:", run.stdout)

    def test_the_unit_runs_it_before_docker_starts_and_closes_the_ports(self) -> None:
        unit = GUARD.with_name("aule-origin-guard.service").read_text()
        self.assertIn("Before=docker.service", unit)
        # With no argument: this machine only. The way back is asked for by hand.
        self.assertIn("ExecStart=/etc/aule/aule-origin-guard.sh\n", unit)
        self.assertIn("WantedBy=multi-user.target docker.service", unit)


if __name__ == "__main__":
    unittest.main()
