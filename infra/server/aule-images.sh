#!/bin/bash
# Verifies the five images CI published for a commit and pins them for aule-compose.sh
# (README.md, «Verifying CI's images»). As aule-admin, once the checkout is at the commit:
#
#   sudo -H -u aule-admin /etc/aule/aule-images.sh [<commit>]   # the checkout's when left out
#
# For each app it takes the digest the registry gives for the commit's tag (its first 12
# characters): the SHA-256 of the manifest as served, which gh and docker then check every
# byte against. GitHub's CLI must find for that digest a provenance attestation signed for
# this repository's CI workflow, on a push to main, from that very commit, on GitHub's own
# runners. Only when all five pass does it write their digests to /var/lib/aule/images/<tag>.env,
# from which aule-compose.sh runs <image>:<tag>@<digest>: a tag moved later changes nothing that
# runs. It pulls and starts nothing. Needs gh signed in and docker's buildx (README.md).
set -euo pipefail

apps=(admin agent device-bridge playground platform)
# Who may have built them.
repo=meet-aule/aule-sw
workflow=$repo/.github/workflows/ci.yml
ref=refs/heads/main
pins=/var/lib/aule/images

[ "$#" -le 1 ] || { echo 'usage: aule-images.sh [<commit>]' >&2; exit 2; }
# The whole commit: the attestation names it so.
if [[ ${1:-} =~ ^[0-9a-f]{40}$ ]]; then
  commit=$1
elif ! commit=$(git -c safe.directory=/opt/aule-sw -C /opt/aule-sw rev-parse --verify --quiet "${1:-HEAD}^{commit}"); then
  echo "aule-images: no commit ${1:-HEAD} in /opt/aule-sw" >&2
  exit 2
fi
tag=${commit:0:12}
registry=$(sed -n 's/^AULE_IMAGE_REGISTRY=//p' /etc/aule/images.env 2>/dev/null | tail -n 1 || true)
registry=${registry:-ghcr.io/meet-aule}
[ -d "$pins" ] && [ -w "$pins" ] || { echo "aule-images: $pins is not there or not writable (README.md, «Verifying CI's images»)" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf '# %s, verified by aule-images.sh %s\n' "$commit" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$work/pins"
for app in "${apps[@]}"; do
  image=$registry/aule-$app
  if ! docker buildx imagetools inspect --raw "$image:$tag" >"$work/manifest" || [ ! -s "$work/manifest" ]; then
    echo "aule-images: $image:$tag could not be read from the registry" >&2
    exit 1
  fi
  digest=sha256:$(sha256sum "$work/manifest" | cut -d ' ' -f 1)
  if ! gh attestation verify "oci://$image@$digest" --repo "$repo" --signer-workflow "$workflow" \
    --source-ref "$ref" --source-digest "$commit" --deny-self-hosted-runners >"$work/verify" 2>&1; then
    cat "$work/verify" >&2
    echo "aule-images: $image@$digest has no attestation from $workflow on main for $commit" >&2
    exit 1
  fi
  name=${app^^}
  echo "AULE_IMAGE_DIGEST_${name//-/_}=$digest" >>"$work/pins"
  echo "verified $image:$tag@$digest"
done
# Whole or not at all: written beside its name, then moved over it.
install -m 644 "$work/pins" "$pins/.$tag.env.part"
mv -f "$pins/.$tag.env.part" "$pins/$tag.env"
echo "pinned in $pins/$tag.env"
