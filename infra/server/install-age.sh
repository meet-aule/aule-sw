#!/usr/bin/env bash
# Installs the age release pinned in age.version, beside this script: age,
# age-keygen and age-inspect for Linux amd64, into DEST (/usr/local/bin unless
# given). A download whose sha256 is not the pinned one installs nothing.
# Debian's age (1.2.1 in Debian 13) cannot encrypt to post-quantum keys
# (age1pq1...), which the backups use; CI installs age with this script too.
#
#   bash install-age.sh [DEST]     as root for /usr/local/bin
set -euo pipefail
pin="$(dirname "$0")/age.version"
version=$(sed -n 's/^AGE_VERSION=//p' "$pin")
sha256=$(sed -n 's/^AGE_SHA256=//p' "$pin")
if ! [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $sha256 =~ ^[0-9a-f]{64}$ ]]; then
  echo "install-age: $pin has no AGE_VERSION or AGE_SHA256 line" >&2
  exit 1
fi
dest=${1:-/usr/local/bin}
archive="age-v$version-linux-amd64.tar.gz"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl --fail --silent --show-error --location --proto '=https' --output "$work/$archive" \
  "https://github.com/FiloSottile/age/releases/download/v$version/$archive"
if ! echo "$sha256  $work/$archive" | sha256sum --check --quiet --strict; then
  echo "install-age: $archive is not the pinned file (sha256 $sha256 in $pin); nothing installed" >&2
  exit 1
fi
tar -xzf "$work/$archive" -C "$work" age/age age/age-keygen age/age-inspect
install -m 755 "$work/age/age" "$work/age/age-keygen" "$work/age/age-inspect" "$dest/"
installed=$("$dest/age" --version)
if [ "$installed" != "v$version" ]; then
  echo "install-age: $dest/age says $installed, not v$version" >&2
  exit 1
fi
echo "install-age: age $installed in $dest"
