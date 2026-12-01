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
# a chain that lets in this machine and drops the rest, or with --cloudflare to
# AULE_ORIGIN, which lets in Cloudflare's address ranges as well (the cf4 and
# cf6 ipsets). Both chains and both sets are this script's own, and nothing
# else makes or refreshes them: --cloudflare fills the sets itself every time,
# so it works on a machine that has just booted. It takes the ranges from the
# lists Cloudflare publishes, or from the list kept below when those cannot be
# fetched or do not read as networks. If it cannot fill the sets it changes no
# rule, says so and fails: a port is never pointed at a chain that lets in
# this machine alone while this says Cloudflare.
#
# ufw is read after the raw table and is not touched here. For Cloudflare to
# reach a port, ufw has to let its ranges in too (README.md, «What ufw has to
# let in»), so --cloudflare ends by saying, port by port, how many of the
# ranges ufw has a rule for.
#
# Changing from one to the other adds the new jump before it takes the old one
# away, and a packet has to pass both while both are there: a port is never
# open to more than it was or will be. It can run any number of times.
#
# Run as root: at boot before Docker (aule-origin-guard.service), and once by
# hand when installed. A failure exits non-zero.
set -euo pipefail

PORTS=(8090 7880 8092)
# Where Cloudflare publishes its ranges, one network a line (ips-v4, ips-v6),
# and what those lists held on the day written here, for when they cannot be
# had. Change the day with the lists.
PUBLISHED=https://www.cloudflare.com
KEPT_ON=2026-11-30
KEPT_4=(173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18 108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22)
KEPT_6=(2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32)
# No published network has been wider than these: a list with a wider one is
# not Cloudflare's, and would let in far more than Cloudflare.
WIDEST_4=12
WIDEST_6=29

case "${1:-}" in
  "") wanted=AULE_LOCAL other=AULE_ORIGIN ;;
  --cloudflare) wanted=AULE_ORIGIN other=AULE_LOCAL ;;
  *) echo "usage: $0 [--cloudflare]" >&2; exit 2 ;;
esac
if [ "$#" -gt 1 ]; then echo "usage: $0 [--cloudflare]" >&2; exit 2; fi

# The functions below that are asked "did it work?" say so with their status at
# every step: bash does not stop inside a function called that way.

# One of Cloudflare's lists, as networks, one a line. Every line has to read as
# a network of its family, no wider than the widest above, or the whole list is
# refused: nothing of a wrong answer is used.
published() { # 4 or 6
  local family=$1 text line prefix octet count=0
  text=$(curl -fsS --proto '=https' --connect-timeout 5 --max-time 10 "$PUBLISHED/ips-v$family") || return 1
  while read -r line || [ -n "$line" ]; do
    [ -n "$line" ] || continue
    if [ "$family" = 4 ]; then
      [[ "$line" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})/([0-9]{1,2})$ ]] || return 1
      for octet in "${BASH_REMATCH[@]:1:4}"; do [ "$((10#$octet))" -le 255 ] || return 1; done
      prefix=$((10#${BASH_REMATCH[5]}))
      [ "$prefix" -ge "$WIDEST_4" ] && [ "$prefix" -le 32 ] || return 1
    else
      [[ "$line" =~ ^[0-9a-f]{1,4}(:[0-9a-f]{0,4}){1,7}/([0-9]{1,3})$ ]] || return 1
      prefix=$((10#${BASH_REMATCH[2]}))
      [ "$prefix" -ge "$WIDEST_6" ] && [ "$prefix" -le 128 ] || return 1
    fi
    count=$((count + 1))
    printf '%s\n' "$line"
  done <<<"$text"
  [ "$count" -ge 1 ] && [ "$count" -le 64 ]
}

# A set, filled beside and swapped in whole: one in use is never empty nor half
# filled. ipset refuses what is not a network of the family.
fill() { # set, family, networks
  local name=$1 family=$2 network
  shift 2
  ipset create "$name" hash:net family "$family" -exist || return 1
  ipset create "$name-next" hash:net family "$family" -exist || return 1
  ipset flush "$name-next" || return 1
  for network in "$@"; do ipset add "$name-next" "$network" || return 1; done
  ipset swap "$name-next" "$name" || return 1
  ipset destroy "$name-next" || return 1
}

# Both sets, from Cloudflare's lists if both can be had and used, or else from
# the list kept here. Sets "ranges4", "ranges6" and "taken".
cloudflare_ranges() {
  local list
  ranges4=() ranges6=()
  if list=$(published 4) && mapfile -t ranges4 <<<"$list" &&
    list=$(published 6) && mapfile -t ranges6 <<<"$list" &&
    fill cf4 inet "${ranges4[@]}" && fill cf6 inet6 "${ranges6[@]}"; then
    taken="from the network"
    return 0
  fi
  ranges4=("${KEPT_4[@]}") ranges6=("${KEPT_6[@]}")
  fill cf4 inet "${ranges4[@]}" && fill cf6 inet6 "${ranges6[@]}" || return 1
  taken="from the list kept in this script, of $KEPT_ON, since Cloudflare's own could not be fetched or used"
}

local_only() { # iptables command, chain, this machine's addresses
  "$1" -t raw -N "$2"
  "$1" -t raw -A "$2" -s "$3" -j RETURN
  "$1" -t raw -A "$2" -j DROP
}

# AULE_ORIGIN: this machine, the family's set, and nobody else. Whatever is
# there already (the chain as an earlier run left it, or one that never had the
# set), the drop goes in first and the two ways in above it, so the chain is
# never open to all while it is put right.
cloudflare_too() { # iptables command, this machine's addresses, the family's set
  local ipt="$1" loopback="$2" set="$3"
  "$ipt" -t raw -S AULE_ORIGIN >/dev/null 2>&1 || "$ipt" -t raw -N AULE_ORIGIN
  "$ipt" -t raw -C AULE_ORIGIN -j DROP 2>/dev/null || "$ipt" -t raw -A AULE_ORIGIN -j DROP
  "$ipt" -t raw -C AULE_ORIGIN -s "$loopback" -j RETURN 2>/dev/null ||
    "$ipt" -t raw -I AULE_ORIGIN -s "$loopback" -j RETURN
  "$ipt" -t raw -C AULE_ORIGIN -m set --match-set "$set" src -j RETURN 2>/dev/null ||
    "$ipt" -t raw -I AULE_ORIGIN -m set --match-set "$set" src -j RETURN
}

guard() { # iptables command, this machine's addresses, the family's set
  local ipt="$1" loopback="$2" set="$3" port
  # The chain to jump to, whole before any port points at it.
  if [ "$wanted" = AULE_LOCAL ]; then
    "$ipt" -t raw -S AULE_LOCAL >/dev/null 2>&1 || local_only "$ipt" AULE_LOCAL "$loopback"
  else
    cloudflare_too "$ipt" "$loopback" "$set"
  fi
  for port in "${PORTS[@]}"; do
    "$ipt" -t raw -C PREROUTING -p tcp --dport "$port" -j "$wanted" 2>/dev/null ||
      "$ipt" -t raw -I PREROUTING -p tcp --dport "$port" -j "$wanted"
    while "$ipt" -t raw -C PREROUTING -p tcp --dport "$port" -j "$other" 2>/dev/null; do
      "$ipt" -t raw -D PREROUTING -p tcp --dport "$port" -j "$other"
    done
  done
}

# How many of the ranges ufw has a rule to let in at a port, in its own chain
# of the filter table. Only read: "anyone" for a rule that names no source,
# "unknown" when ufw's chain is not there.
ufw_lets_in() { # iptables command, ufw's chain, port, ranges
  local ipt="$1" chain="$2" port="$3" range found=0
  shift 3
  "$ipt" -S "$chain" >/dev/null 2>&1 || { echo unknown; return; }
  if "$ipt" -C "$chain" -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then echo anyone; return; fi
  for range in "$@"; do
    if "$ipt" -C "$chain" -s "$range" -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then found=$((found + 1)); fi
  done
  echo "$found"
}

if [ "$wanted" = AULE_LOCAL ]; then
  guard iptables 127.0.0.0/8 cf4
  guard ip6tables ::1/128 cf6
  echo "origin guard: tunnel only: tcp ${PORTS[*]} answer this machine only, for IPv4 and IPv6"
  exit 0
fi

if ! cloudflare_ranges; then
  echo "origin guard: Cloudflare's ranges could not be loaded into the cf4 and cf6 sets (ipset): no rule was changed, and each port answers whom it answered before" >&2
  exit 1
fi
guard iptables 127.0.0.0/8 cf4
guard ip6tables ::1/128 cf6
total=$((${#ranges4[@]} + ${#ranges6[@]}))
echo "origin guard: Cloudflare's ranges: ${#ranges4[@]} IPv4 and ${#ranges6[@]} IPv6, $taken"
echo "origin guard: raw table: tcp ${PORTS[*]} let in this machine and those ranges, for IPv4 and IPv6, until the next run without --cloudflare or the next boot"
for port in "${PORTS[@]}"; do
  four=$(ufw_lets_in iptables ufw-user-input "$port" "${ranges4[@]}")
  six=$(ufw_lets_in ip6tables ufw6-user-input "$port" "${ranges6[@]}")
  if [ "$four" = unknown ] || [ "$six" = unknown ]; then
    echo "origin guard: $port: ufw's chains were not found, so what the filter table does with it was not checked"
  elif [ "$four" = anyone ] || [ "$six" = anyone ]; then
    echo "origin guard: $port: ufw lets anyone in, so only the raw table above keeps it to Cloudflare"
  elif [ "$((four + six))" = "$total" ]; then
    echo "origin guard: $port: ufw has a rule for $total of the $total ranges: open to Cloudflare"
  elif [ "$((four + six))" = 0 ]; then
    echo "origin guard: $port: ufw has a rule for 0 of the $total ranges: still closed to Cloudflare (README.md, «What ufw has to let in»)"
  else
    echo "origin guard: $port: ufw has a rule for $((four + six)) of the $total ranges: open to those only (README.md, «What ufw has to let in»)"
  fi
done
