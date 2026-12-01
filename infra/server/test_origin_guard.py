"""aule-origin-guard.sh against a fake iptables, ip6tables, ipset and curl that
keep their rules, sets and answers in files: no firewall and no network is touched."""

import ipaddress
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

GUARD = Path(__file__).with_name("aule-origin-guard.sh")
PORTS = ["8090", "7880", "8092"]
SOURCE = GUARD.read_text()


def kept(name: str) -> list[str]:
    """One of the lists the guard keeps for when Cloudflare's cannot be had."""
    return re.search(rf"^{name}=\((.*)\)$", SOURCE, re.MULTILINE).group(1).split()


KEPT_4, KEPT_6 = kept("KEPT_4"), kept("KEPT_6")
# What Cloudflare's lists answer in a test: not the kept ones, so each is told apart,
# and without a last line break, as Cloudflare sends them.
PUBLISHED_4 = ["192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24"]
PUBLISHED_6 = ["2001:db8::/32", "2001:db8:1000::/36"]

# The fakes are shell scripts: the guard asks its firewall some two hundred things in
# a run, and starting an interpreter for each made the tests slow.
#
# A table's chains are files of rules, one a line, in a folder named after the
# command and the table (the filter table when none is named); every call is
# logged. "-C" exits 1 when the rule is not there, as iptables does. Only the raw
# table can be changed: the guard just reads what ufw keeps in the other.
# FAKE_FAIL makes every call fail, as without root.
FAKE_IPTABLES = r"""#!/bin/sh
name=${0##*/}
echo "$name $*" >> "$FAKE_STATE/calls.log"
if [ -n "${FAKE_FAIL:-}" ]; then echo "Permission denied (you must be root)" >&2; exit 4; fi
table=filter
if [ "$1" = -t ]; then table=$2; shift 2; fi
op=$1 file=$FAKE_STATE/$name.$table/$2
shift 2
rule=$*
case "$op" in
  -S) [ -f "$file" ]; exit ;;
  -C) [ -f "$file" ] && grep -Fxq -e "$rule" "$file"; exit ;;
esac
[ "$table" = raw ] || exit 2
case "$op" in
  -N) [ ! -f "$file" ] && : > "$file" ;;
  -A) [ -f "$file" ] && echo "$rule" >> "$file" ;;
  -I) [ -f "$file" ] && { echo "$rule"; cat "$file"; } > "$file.new" && mv "$file.new" "$file" ;;
  -D) [ -f "$file" ] && grep -Fxq -e "$rule" "$file" &&
        awk -v rule="$rule" '!done && $0 == rule { done = 1; next } { print }' "$file" > "$file.new" && mv "$file.new" "$file" ;;
  *) exit 2 ;;
esac
"""

# The sets are files: the family on the first line, then the networks. It refuses
# what is not a network of the set's family, as ipset does. FAKE_FAIL or
# FAKE_NO_IPSET makes every call fail, as without root or without sets in the
# kernel; FAKE_ADDS_NOTHING lets a set be made and takes no network.
FAKE_IPSET = r"""#!/bin/sh
echo "ipset $*" >> "$FAKE_STATE/calls.log"
if [ -n "${FAKE_FAIL:-}${FAKE_NO_IPSET:-}" ]; then echo "ipset: Kernel error received: Operation not permitted" >&2; exit 1; fi
op=$1 file=$FAKE_STATE/ipset/$2
case "$op" in
  create)
    [ "$3 $4 $6" = "hash:net family -exist" ] || exit 2
    if [ -f "$file" ]; then [ "$(head -n 1 "$file")" = "$5" ]; else echo "$5" > "$file"; fi ;;
  flush) [ -f "$file" ] && head -n 1 "$file" > "$file.new" && mv "$file.new" "$file" ;;
  add)
    [ -f "$file" ] && [ -z "${FAKE_ADDS_NOTHING:-}" ] || exit 1
    case "$(head -n 1 "$file"):$3" in
      inet:*[!0-9./]*|inet:*/*/*|inet6:*[!0-9a-f:/]*|inet6:*::*::*|inet6:*/*/*) echo "ipset: Syntax error: cannot parse $3" >&2; exit 1 ;;
      inet:*.*.*.*/*|inet6:*:*/*) echo "$3" >> "$file" ;;
      *) echo "ipset: Syntax error: cannot parse $3" >&2; exit 1 ;;
    esac ;;
  swap)
    other=$FAKE_STATE/ipset/$3
    [ -f "$file" ] && [ -f "$other" ] && [ "$(head -n 1 "$file")" = "$(head -n 1 "$other")" ] &&
      mv "$file" "$FAKE_STATE/swapping" && mv "$other" "$file" && mv "$FAKE_STATE/swapping" "$other" ;;
  destroy) [ -f "$file" ] && rm "$file" ;;
  *) exit 2 ;;
esac
"""

# Cloudflare's two lists, as a test says they answer; with nothing said there is no
# network, as curl finds it.
FAKE_CURL = r"""#!/bin/sh
echo "curl $*" >> "$FAKE_STATE/calls.log"
for address; do :; done
case "$address" in
  https://www.cloudflare.com/ips-v[46]) [ -f "$FAKE_STATE/published/${address##*/}" ] && exec cat "$FAKE_STATE/published/${address##*/}" ;;
esac
echo "curl: (6) Could not resolve host" >&2
exit 6
"""


class OriginGuardTests(unittest.TestCase):
    FAMILIES = (
        ("iptables", "127.0.0.0/8", "cf4", "ufw-user-input", KEPT_4),
        ("ip6tables", "::1/128", "cf6", "ufw6-user-input", KEPT_6),
    )

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)
        bin_dir = self.state / "bin"
        bin_dir.mkdir()
        for name, fake in (("iptables", FAKE_IPTABLES), ("ip6tables", FAKE_IPTABLES), ("ipset", FAKE_IPSET), ("curl", FAKE_CURL)):
            (bin_dir / name).write_text(fake)
            (bin_dir / name).chmod(0o755)
        self.env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}", "FAKE_STATE": str(self.state)}
        self.as_after_a_reboot()

    def as_after_a_reboot(self) -> None:
        """Nothing in the raw table, no set, no ufw and no network, and nothing asked yet."""
        for folder in ("iptables.raw", "ip6tables.raw", "iptables.filter", "ip6tables.filter", "ipset", "published"):
            for stale in (self.state / folder).glob("*"):
                stale.unlink()
            (self.state / folder).mkdir(exist_ok=True)
        for command, *_ in self.FAMILIES:
            self.write_chains(command, "raw", {"PREROUTING": []})
        (self.state / "calls.log").unlink(missing_ok=True)

    def write_chains(self, command: str, table: str, chains: dict[str, list[list[str]]]) -> None:
        for chain, rules in chains.items():
            (self.state / f"{command}.{table}" / chain).write_text("".join(" ".join(rule) + "\n" for rule in rules))

    def write_set(self, name: str, family: str, networks: list[str]) -> None:
        (self.state / "ipset" / name).write_text("".join(line + "\n" for line in (family, *networks)))

    def run_guard(self, *args: str, **env: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(["bash", str(GUARD), *args], env={**self.env, **env}, capture_output=True, text=True, check=False)

    def chains(self, command: str, table: str = "raw") -> dict[str, list[list[str]]]:
        folder = self.state / f"{command}.{table}"
        return {chain.name: [line.split() for line in chain.read_text().splitlines()] for chain in sorted(folder.iterdir())}

    def sets(self) -> dict[str, list[str]]:
        return {one.name: one.read_text().splitlines()[1:] for one in sorted((self.state / "ipset").iterdir())}

    def calls(self) -> list[str]:
        path = self.state / "calls.log"
        return path.read_text().splitlines() if path.exists() else []

    def jumps(self, command: str, chain: str) -> list[str]:
        return sorted(rule[3] for rule in self.chains(command)["PREROUTING"] if rule[-1] == chain)

    def cloudflare_publishes(self, four: str | None, six: str | None) -> None:
        for name, text in (("ips-v4", four), ("ips-v6", six)):
            if text is None:
                (self.state / "published" / name).unlink(missing_ok=True)
            else:
                (self.state / "published" / name).write_text(text)

    def origin_chain(self, loopback: str, cloudflare: str) -> list[list[str]]:
        """This machine, the family's set, and nobody else."""
        return [["-s", loopback, "-j", "RETURN"], ["-m", "set", "--match-set", cloudflare, "src", "-j", "RETURN"], ["-j", "DROP"]]

    def as_on_the_server_now(self) -> None:
        """The server as read on 2026-11-30: the three ports jump to the guard's own chain; the
        chain with Cloudflare's ranges is there with nothing jumping to it, and its sets hold
        the ranges; ufw lets those ranges reach 8090 and 7880 and has no rule for 8092; no
        rule anywhere names the store's port (8080)."""
        for command, loopback, cloudflare, ufw, ranges in self.FAMILIES:
            self.write_chains(
                command,
                "raw",
                {
                    "PREROUTING": [["-p", "tcp", "--dport", port, "-j", "AULE_LOCAL"] for port in reversed(PORTS)],
                    "AULE_LOCAL": [["-s", loopback, "-j", "RETURN"], ["-j", "DROP"]],
                    "AULE_ORIGIN": self.origin_chain(loopback, cloudflare),
                },
            )
            self.write_set(cloudflare, "inet" if command == "iptables" else "inet6", ranges)
            self.ufw_lets_in(command, ufw, {"8090": ranges, "7880": ranges})

    def ufw_lets_in(self, command: str, chain: str, ports: dict[str, list[str]], anyone: tuple[str, ...] = ()) -> None:
        """ufw's own chain of the filter table: a port's rules, a range each, and LiveKit's
        media over TCP, which anyone may reach."""
        rules = [["-s", network, "-p", "tcp", "--dport", port, "-j", "ACCEPT"] for port, ranges in ports.items() for network in ranges]
        rules += [["-p", "tcp", "--dport", port, "-j", "ACCEPT"] for port in ("7881", *anyone)]
        self.write_chains(command, "filter", {chain: rules})

    def test_the_three_ports_answer_this_machine_only_however_often_it_runs(self) -> None:
        self.as_on_the_server_now()
        before = {command: self.chains(command) for command, *_ in self.FAMILIES}
        for _ in range(3):
            run = self.run_guard()
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertEqual(run.stdout, "origin guard: tunnel only: tcp 8090 7880 8092 answer this machine only, for IPv4 and IPv6\n")
        for command, loopback, *_ in self.FAMILIES:
            # A chain of the guard's own: this machine, and nobody else.
            self.assertEqual(self.chains(command)["AULE_LOCAL"], [["-s", loopback, "-j", "RETURN"], ["-j", "DROP"]], command)
            self.assertEqual(self.jumps(command, "AULE_LOCAL"), sorted(PORTS), command)
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), [], command)
            self.assertEqual(self.chains(command), before[command], command)
        calls = "\n".join(self.calls())
        # As the server is now there is nothing to change: no rule is added or taken away,
        # and closing asks nothing of the sets, of the network or of ufw.
        for change in (" -I ", " -A ", " -D ", " -N ", "ipset", "curl", "ufw", "8080"):
            self.assertNotIn(change, calls)

    def test_at_boot_with_no_chain_yet_the_ports_are_closed_before_anything_listens(self) -> None:
        run = self.run_guard()
        self.assertEqual(run.returncode, 0, run.stderr)
        for command, loopback, *_ in self.FAMILIES:
            chains = self.chains(command)
            self.assertEqual(chains["AULE_LOCAL"], [["-s", loopback, "-j", "RETURN"], ["-j", "DROP"]])
            self.assertEqual(self.jumps(command, "AULE_LOCAL"), sorted(PORTS))
            # Cloudflare's chain is made only when the way back is asked for.
            self.assertNotIn("AULE_ORIGIN", chains)
            # The store's port has no rule here: ufw closes it.
            self.assertEqual(len(chains["PREROUTING"]), len(PORTS))
            self.assertNotIn("8080", str(chains))
        # Boot needs neither the network nor ipset.
        self.assertFalse([call for call in self.calls() if call.startswith(("curl", "ipset"))])

    def test_on_a_machine_that_has_just_booted_the_way_back_fills_the_sets_itself(self) -> None:
        # After a reboot there is no set and no chain for Cloudflare, and nothing else makes them.
        self.assertEqual(self.run_guard().returncode, 0)
        self.cloudflare_publishes("\n".join(PUBLISHED_4), "\n".join(PUBLISHED_6))
        back = self.run_guard("--cloudflare")
        self.assertEqual(back.returncode, 0, back.stderr)
        self.assertEqual(self.sets(), {"cf4": PUBLISHED_4, "cf6": PUBLISHED_6})
        for command, loopback, cloudflare, *_ in self.FAMILIES:
            chain = self.chains(command)["AULE_ORIGIN"]
            self.assertCountEqual(chain, self.origin_chain(loopback, cloudflare), command)
            self.assertEqual(chain[-1], ["-j", "DROP"], command)
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), sorted(PORTS), command)
            self.assertEqual(self.jumps(command, "AULE_LOCAL"), [], command)
        self.assertIn("origin guard: Cloudflare's ranges: 3 IPv4 and 2 IPv6, from the network\n", back.stdout)
        self.assertIn("raw table: tcp 8090 7880 8092 let in this machine and those ranges, for IPv4 and IPv6", back.stdout)
        # Asked of Cloudflare over https, and of nobody else.
        fetched = [call.split()[-1] for call in self.calls() if call.startswith("curl")]
        self.assertEqual(fetched, ["https://www.cloudflare.com/ips-v4", "https://www.cloudflare.com/ips-v6"])
        self.assertTrue(all("--proto =https" in call for call in self.calls() if call.startswith("curl")))

    def test_without_the_network_the_way_back_uses_the_list_kept_in_the_script(self) -> None:
        self.assertEqual(self.run_guard().returncode, 0)
        for four, six in ((None, None), ("\n".join(PUBLISHED_4), None), (None, "\n".join(PUBLISHED_6))):
            with self.subTest(four=four, six=six):
                self.cloudflare_publishes(four, six)
                back = self.run_guard("--cloudflare")
                self.assertEqual(back.returncode, 0, back.stderr)
                # Both lists or neither: the two sets are of one day.
                self.assertEqual(self.sets(), {"cf4": KEPT_4, "cf6": KEPT_6})
                self.assertIn(
                    "origin guard: Cloudflare's ranges: 15 IPv4 and 7 IPv6, from the list kept in this script, of 2026-11-30,"
                    " since Cloudflare's own could not be fetched or used\n",
                    back.stdout,
                )
                for command, *_ in self.FAMILIES:
                    self.assertEqual(self.jumps(command, "AULE_ORIGIN"), sorted(PORTS), command)

    def test_a_published_list_that_does_not_read_as_networks_is_not_used(self) -> None:
        good_4, good_6 = "\n".join(PUBLISHED_4), "\n".join(PUBLISHED_6)
        rubbish = (
            ("<html><body>Just a moment...</body></html>", good_6),
            ("", good_6),
            ("\n\n", good_6),
            ("0.0.0.0/0", good_6),  # everyone
            ("10.0.0.0/8", good_6),  # wider than Cloudflare has ever published
            (good_4 + "\n256.0.2.0/24", good_6),
            (good_4 + "\n198.51.100.0/33", good_6),
            (good_4 + "\n198.51.100.7", good_6),
            ("192.0.2.0/24 203.0.113.0/24", good_6),
            ("192.0.2.0/24; reboot", good_6),
            ("192.0.2.0/24\r\n198.51.100.0/24\r\n", good_6),
            ("\n".join(f"198.51.{n}.0/24" for n in range(65)), good_6),  # far more than Cloudflare's
            (good_6, good_6),  # the other family's
            (good_4, "::/0"),
            (good_4, "2001:db8::/16"),
            (good_4, "2001:db8::/129"),
            (good_4, "2001:db8::g/32"),
            (good_4, "2001:DB8::/32"),
            (good_4, good_4),
        )
        # Told by what ipset is handed: a set is made and takes no network, so the first
        # network of each list the guard would use is all that is asked of it.
        for four, six in ((good_4, good_6), *rubbish):
            with self.subTest(four=four[:40], six=six[:40]):
                self.as_after_a_reboot()
                self.cloudflare_publishes(four, six)
                back = self.run_guard("--cloudflare", FAKE_ADDS_NOTHING="1")
                self.assertEqual(back.returncode, 1)
                self.assertEqual(back.stdout, "")
                handed = [call.split()[-1] for call in self.calls() if call.startswith("ipset add")]
                if (four, six) == (good_4, good_6):
                    # Lists that read well are used first, and the kept one after they fail.
                    self.assertEqual(handed, [PUBLISHED_4[0], KEPT_4[0]])
                else:
                    # Nothing of the answer reaches ipset, not even its lines that read well.
                    self.assertEqual(handed, [KEPT_4[0]])
                for command, *_ in self.FAMILIES:
                    self.assertEqual(self.chains(command), {"PREROUTING": []}, command)

    def test_a_line_shaped_like_a_network_that_ipset_refuses_leaves_the_kept_list(self) -> None:
        self.cloudflare_publishes("\n".join(PUBLISHED_4), "2001:db8::/32\n2001:db8::1::/32")
        back = self.run_guard("--cloudflare")
        self.assertEqual(back.returncode, 0, back.stderr)
        # The first set had taken Cloudflare's own list by then: both are of the kept one, of one day.
        self.assertEqual(self.sets(), {"cf4": KEPT_4, "cf6": KEPT_6})
        self.assertIn("from the list kept in this script", back.stdout)
        self.assertNotIn("from the network", back.stdout)
        for command, *_ in self.FAMILIES:
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), sorted(PORTS), command)

    def test_when_the_sets_cannot_be_filled_nothing_changes_and_it_does_not_say_cloudflare(self) -> None:
        for start in ("boot", "now"):
            with self.subTest(start=start):
                self.as_after_a_reboot()
                if start == "now":
                    self.as_on_the_server_now()
                else:
                    self.assertEqual(self.run_guard().returncode, 0)
                self.cloudflare_publishes("\n".join(PUBLISHED_4), "\n".join(PUBLISHED_6))
                before = {command: self.chains(command) for command, *_ in self.FAMILIES}
                back = self.run_guard("--cloudflare", FAKE_NO_IPSET="1")
                self.assertEqual(back.returncode, 1)
                self.assertEqual(back.stdout, "")
                self.assertIn("could not be loaded", back.stderr)
                self.assertIn("no rule was changed, and each port answers whom it answered before", back.stderr)
                for command, *_ in self.FAMILIES:
                    # Tunnel only, as it was: no chain that lets in this machine alone under Cloudflare's name.
                    self.assertEqual(self.chains(command), before[command], command)
                    self.assertEqual(self.jumps(command, "AULE_LOCAL"), sorted(PORTS), command)
                self.assertFalse([call for call in self.calls() if "iptables" in call and "AULE_ORIGIN" in call and " -C " not in call and " -S " not in call])

    def test_the_sets_and_the_chain_are_whole_before_any_port_points_at_them(self) -> None:
        self.assertEqual(self.run_guard().returncode, 0)
        (self.state / "calls.log").write_text("")
        self.assertEqual(self.run_guard("--cloudflare").returncode, 0)
        calls = self.calls()
        last_set = max(index for index, call in enumerate(calls) if call.startswith(("ipset", "curl")))
        first_jump = min(index for index, call in enumerate(calls) if " -I PREROUTING" in call)
        self.assertLess(last_set, first_jump)
        for command, loopback, cloudflare, *_ in self.FAMILIES:
            whole = max(index for index, call in enumerate(calls) if call.startswith(command + " ") and " AULE_ORIGIN " in call and " PREROUTING " not in call)
            jump = min(index for index, call in enumerate(calls) if call.startswith(command + " ") and " -I PREROUTING" in call)
            self.assertLess(whole, jump, command)
            # The drop is the first rule the new chain gets, and the last it holds.
            made = [call for call in calls if call.startswith(command + " -t raw -A AULE_ORIGIN") or call.startswith(command + " -t raw -I AULE_ORIGIN")]
            self.assertEqual(made[0], f"{command} -t raw -A AULE_ORIGIN -j DROP")
            self.assertEqual(self.chains(command)["AULE_ORIGIN"][-1], ["-j", "DROP"])

    def test_a_chain_that_let_in_only_this_machine_is_given_cloudflares_ranges(self) -> None:
        # What an earlier guard left when asked for the way back after a reboot: a chain of
        # that name with this machine alone, and the ports pointed at it.
        for command, loopback, *_ in self.FAMILIES:
            self.write_chains(
                command,
                "raw",
                {
                    "PREROUTING": [["-p", "tcp", "--dport", port, "-j", "AULE_ORIGIN"] for port in reversed(PORTS)],
                    "AULE_ORIGIN": [["-s", loopback, "-j", "RETURN"], ["-j", "DROP"]],
                },
            )
        back = self.run_guard("--cloudflare")
        self.assertEqual(back.returncode, 0, back.stderr)
        self.assertEqual(self.sets(), {"cf4": KEPT_4, "cf6": KEPT_6})
        for command, loopback, cloudflare, *_ in self.FAMILIES:
            chain = self.chains(command)["AULE_ORIGIN"]
            self.assertCountEqual(chain, self.origin_chain(loopback, cloudflare), command)
            self.assertEqual(chain[-1], ["-j", "DROP"], command)
        # Put right in place: the chain is in use, and is never emptied or left without its drop.
        self.assertFalse([call for call in self.calls() if " -F " in call or " -D AULE_ORIGIN" in call or " -X " in call])

    def test_a_set_in_use_is_swapped_whole_and_never_emptied(self) -> None:
        self.as_on_the_server_now()
        # A range Cloudflare no longer publishes, left in the set by its last filling.
        self.write_set("cf4", "inet", [*KEPT_4, "192.0.2.0/24"])
        self.assertEqual(self.run_guard("--cloudflare").returncode, 0)
        self.cloudflare_publishes("\n".join(PUBLISHED_4), "\n".join(PUBLISHED_6))
        self.assertEqual(self.sets(), {"cf4": KEPT_4, "cf6": KEPT_6})
        # Again while the ports point at it, with the network back: Cloudflare's own lists now.
        again = self.run_guard("--cloudflare")
        self.assertEqual(again.returncode, 0, again.stderr)
        self.assertEqual(self.sets(), {"cf4": PUBLISHED_4, "cf6": PUBLISHED_6})
        self.assertIn("from the network", again.stdout)
        sets_calls = [call for call in self.calls() if call.startswith("ipset")]
        for name in ("cf4", "cf6"):
            self.assertNotIn(f"ipset flush {name}", sets_calls)
            self.assertNotIn(f"ipset destroy {name}", sets_calls)
            self.assertEqual(sets_calls.count(f"ipset swap {name}-next {name}"), 2)
        for command, loopback, cloudflare, *_ in self.FAMILIES:
            # The chain was right already: nothing of it is touched.
            self.assertEqual(self.chains(command)["AULE_ORIGIN"], self.origin_chain(loopback, cloudflare), command)
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), sorted(PORTS), command)

    def test_the_way_back_lets_cloudflare_in_again_and_the_next_run_closes_them(self) -> None:
        self.as_on_the_server_now()
        back = self.run_guard("--cloudflare")
        self.assertEqual(back.returncode, 0, back.stderr)
        for command, loopback, cloudflare, *_ in self.FAMILIES:
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), sorted(PORTS), command)
            self.assertEqual(self.jumps(command, "AULE_LOCAL"), [], command)
            self.assertEqual(self.chains(command)["AULE_ORIGIN"], self.origin_chain(loopback, cloudflare), command)
        # Twice changes nothing more, and without the argument they are closed again.
        self.assertEqual(self.run_guard("--cloudflare").returncode, 0)
        for command, *_ in self.FAMILIES:
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), sorted(PORTS), command)
        closed = self.run_guard()
        self.assertEqual(closed.returncode, 0)
        self.assertIn("tunnel only", closed.stdout)
        self.assertNotIn("Cloudflare", closed.stdout)
        for command, loopback, cloudflare, *_ in self.FAMILIES:
            self.assertEqual(self.jumps(command, "AULE_LOCAL"), sorted(PORTS), command)
            self.assertEqual(self.jumps(command, "AULE_ORIGIN"), [], command)
            self.assertEqual(self.chains(command)["AULE_ORIGIN"], self.origin_chain(loopback, cloudflare), command)

    def test_a_port_is_never_left_without_a_rule_while_it_changes(self) -> None:
        self.as_on_the_server_now()
        for args, wanted, other in ((("--cloudflare",), "AULE_ORIGIN", "AULE_LOCAL"), ((), "AULE_LOCAL", "AULE_ORIGIN")):
            (self.state / "calls.log").write_text("")
            self.assertEqual(self.run_guard(*args).returncode, 0)
            calls = self.calls()
            for command, *_ in self.FAMILIES:
                for port in PORTS:
                    added = calls.index(f"{command} -t raw -I PREROUTING -p tcp --dport {port} -j {wanted}")
                    taken = calls.index(f"{command} -t raw -D PREROUTING -p tcp --dport {port} -j {other}")
                    # With both jumps a packet has to pass both chains, so the new one goes in first.
                    self.assertLess(added, taken, f"{command} {port} {wanted}")

    def test_it_says_port_by_port_what_ufw_lets_in_and_changes_nothing_of_ufws(self) -> None:
        self.as_on_the_server_now()
        filter_before = {command: self.chains(command, "filter") for command, *_ in self.FAMILIES}
        back = self.run_guard("--cloudflare")
        self.assertEqual(back.returncode, 0, back.stderr)
        # As the server is: the page and LiveKit are let in by both tables, and the console by the raw table alone.
        self.assertIn("origin guard: 8090: ufw has a rule for 22 of the 22 ranges: open to Cloudflare\n", back.stdout)
        self.assertIn("origin guard: 7880: ufw has a rule for 22 of the 22 ranges: open to Cloudflare\n", back.stdout)
        self.assertIn("origin guard: 8092: ufw has a rule for 0 of the 22 ranges: still closed to Cloudflare (README.md, «What ufw has to let in»)\n", back.stdout)
        self.assertNotIn("8092: ufw has a rule for 22", back.stdout)
        # Read through iptables, never asked of ufw, and nothing in the filter table is changed.
        self.assertEqual({command: self.chains(command, "filter") for command, *_ in self.FAMILIES}, filter_before)
        self.assertFalse([call for call in self.calls() if call.startswith("ufw")])
        self.assertFalse([call for call in self.calls() if " -t raw " not in call and "iptables" in call and " -C " not in call and " -S " not in call])

        # With ufw's rules for the console too, all three are open to Cloudflare.
        for command, _, _, ufw, ranges in self.FAMILIES:
            self.ufw_lets_in(command, ufw, {port: ranges for port in PORTS})
        self.assertIn("8092: ufw has a rule for 22 of the 22 ranges: open to Cloudflare\n", self.run_guard("--cloudflare").stdout)

        # A range ufw has no rule for is counted out, in either family.
        self.ufw_lets_in("ip6tables", "ufw6-user-input", {"8090": KEPT_6, "7880": KEPT_6[1:], "8092": KEPT_6})
        self.assertIn("7880: ufw has a rule for 21 of the 22 ranges: open to those only", self.run_guard("--cloudflare").stdout)

        # A rule that names no source is said as what it is.
        self.ufw_lets_in("iptables", "ufw-user-input", {port: KEPT_4 for port in PORTS}, anyone=("8092",))
        self.assertIn("8092: ufw lets anyone in, so only the raw table above keeps it to Cloudflare", self.run_guard("--cloudflare").stdout)

        # Without ufw's chains nothing is claimed about the filter table.
        for command, _, _, ufw, _ in self.FAMILIES:
            (self.state / f"{command}.filter" / ufw).unlink()
        said = self.run_guard("--cloudflare").stdout
        for port in PORTS:
            self.assertIn(f"{port}: ufw's chains were not found, so what the filter table does with it was not checked", said)
        self.assertNotIn("open to Cloudflare", said)

    def test_the_stores_port_is_never_the_guards(self) -> None:
        # 8080 has no rule in the raw table: ufw, with none for it either, is what closes it.
        # Whichever way the guard is run, it gives that port no rule and asks ufw nothing.
        self.as_on_the_server_now()
        for args in ((), ("--cloudflare",), ()):
            self.assertEqual(self.run_guard(*args).returncode, 0)
            for command, *_ in self.FAMILIES:
                self.assertEqual(len(self.chains(command)["PREROUTING"]), len(PORTS), command)
                self.assertNotIn("8080", str(self.chains(command)), command)
        self.assertFalse([call for call in self.calls() if "8080" in call or call.startswith("ufw")])
        self.assertNotIn("8080", SOURCE)
        # It reads ufw's chains and never runs ufw.
        self.assertFalse(re.search(r"^\s*(sudo\s+)?ufw\s", SOURCE, re.MULTILINE))

    def test_the_list_kept_in_the_script_reads_as_cloudflares_ranges(self) -> None:
        self.assertEqual((len(KEPT_4), len(KEPT_6)), (15, 7))
        widest = {4: int(re.search(r"^WIDEST_4=(\d+)$", SOURCE, re.MULTILINE).group(1)), 6: int(re.search(r"^WIDEST_6=(\d+)$", SOURCE, re.MULTILINE).group(1))}
        for version, ranges in ((4, KEPT_4), (6, KEPT_6)):
            for text in ranges:
                network = ipaddress.ip_network(text)  # strict: no bit set beyond the prefix
                self.assertEqual(network.version, version, text)
                self.assertTrue(network.is_global, text)
                self.assertGreaterEqual(network.prefixlen, widest[version], text)
            self.assertEqual(len(set(ranges)), len(ranges))
        # Its day is written beside it, and said when it is used.
        self.assertIn("KEPT_ON=2026-11-30\n", SOURCE)

    def test_anything_else_asked_of_it_changes_nothing(self) -> None:
        for args in (("--open",), ("--cloudflare", "--cloudflare"), ("local",)):
            run = self.run_guard(*args)
            self.assertEqual(run.returncode, 2, args)
            self.assertIn("usage:", run.stderr)
        self.assertFalse((self.state / "calls.log").exists(), "no firewall command was run, and nothing was fetched")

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
