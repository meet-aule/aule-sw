#!/usr/bin/env bash
# Keeps the ports Cloudflare's Workers used to forward to away from everyone but
# this machine: the playground (8090), LiveKit's signalling (7880) and the
# team's console (8092). They are reached through the Cloudflare Tunnel, whose
# connector runs here and hands what it carries to the loopback address
# (infra/edge), so nothing from outside has a reason to arrive at them.
#
#   aule-origin-guard.sh               this machine only (what runs at boot)
#   aule-origin-guard.sh --cloudflare  the way back: Cloudflare's addresses too,
#                                      as before the tunnel; until the next run
#                                      without it, or the next boot
#
# Each port has one jump from raw PREROUTING, for IPv4 and IPv6: to AULE_LOCAL,
# a chain of this script's own that lets in this machine and drops the rest, or
# with --cloudflare to AULE_ORIGIN, the chain with Cloudflare's address ranges
# (the cf4 and cf6 ipsets) that the store's deploy/origin-firewall.sh makes and
# refreshes for its own port. That script touches neither these ports' jumps
# nor AULE_LOCAL, so its weekly run opens nothing here; this one never touches
# its ranges or its port. ufw's own rules for these ports are left as they are:
# the raw table is read first, so what is dropped here never reaches them.
#
# Changing from one to the other adds the new jump before it takes the old one
# away, and a packet has to pass both while both are there: a port is never
# open to more than it was or will be. It can run any number of times.
#
# Run as root: at boot before Docker (aule-origin-guard.service), and once by
# hand when installed. A failure exits non-zero.
set -euo pipefail

PORTS=(8090 7880 8092)

case "${1:-}" in
  "") wanted=AULE_LOCAL other=AULE_ORIGIN ;;
  --cloudflare) wanted=AULE_ORIGIN other=AULE_LOCAL ;;
  *) echo "usage: $0 [--cloudflare]" >&2; exit 2 ;;
esac
if [ "$#" -gt 1 ]; then echo "usage: $0 [--cloudflare]" >&2; exit 2; fi

local_only() { # iptables command, chain, this machine's addresses
  "$1" -t raw -N "$2"
  "$1" -t raw -A "$2" -s "$3" -j RETURN
  "$1" -t raw -A "$2" -j DROP
}

guard() { # iptables command, this machine's addresses
  local ipt="$1" loopback="$2" port
  # The chain to jump to. AULE_LOCAL is made here. AULE_ORIGIN is the store's:
  # if it is not there yet, one that lets in only this machine stands in for
  # it until the store's script runs and lets Cloudflare in.
  "$ipt" -t raw -S "$wanted" >/dev/null 2>&1 || local_only "$ipt" "$wanted" "$loopback"
  for port in "${PORTS[@]}"; do
    "$ipt" -t raw -C PREROUTING -p tcp --dport "$port" -j "$wanted" 2>/dev/null ||
      "$ipt" -t raw -I PREROUTING -p tcp --dport "$port" -j "$wanted"
    while "$ipt" -t raw -C PREROUTING -p tcp --dport "$port" -j "$other" 2>/dev/null; do
      "$ipt" -t raw -D PREROUTING -p tcp --dport "$port" -j "$other"
    done
  done
}

guard iptables 127.0.0.0/8
guard ip6tables ::1/128
if [ "$wanted" = AULE_LOCAL ]; then
  echo "origin guard: tcp ${PORTS[*]} answer this machine only, for IPv4 and IPv6"
else
  echo "origin guard: tcp ${PORTS[*]} answer this machine and Cloudflare (AULE_ORIGIN), for IPv4 and IPv6, until the next run without --cloudflare"
fi
