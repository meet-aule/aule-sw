#!/usr/bin/env bash
# Installs the release of LiveKit's CLI pinned in lk.version, beside this script, for Linux
# amd64, into DEST (/usr/local/bin unless given). A download whose sha256 is not the pinned one
# installs nothing. aule-tutor-cloud.sh uses it.
#
#   bash install-lk.sh [DEST]     as root for /usr/local/bin
set -euo pipefail
pin="$(dirname "$0")/lk.version"
version=$(sed -n 's/^LK_VERSION=//p' "$pin")
sha256=$(sed -n 's/^LK_SHA256=//p' "$pin")
if ! [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $sha256 =~ ^[0-9a-f]{64}$ ]]; then
  echo "install-lk: $pin has no LK_VERSION or LK_SHA256 line" >&2
  exit 1
fi
dest=${1:-/usr/local/bin}
archive="lk_${version}_linux_amd64.tar.gz"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl --fail --silent --show-error --location --proto '=https' --output "$work/$archive" \
  "https://github.com/livekit/livekit-cli/releases/download/v$version/$archive"
if ! echo "$sha256  $work/$archive" | sha256sum --check --quiet --strict; then
  echo "install-lk: $archive is not the pinned file (sha256 $sha256 in $pin); nothing installed" >&2
  exit 1
fi
tar -xzf "$work/$archive" -C "$work" lk
install -m 755 "$work/lk" "$dest/"
echo "install-lk: $("$dest/lk" --version) in $dest"
