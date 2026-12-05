#!/usr/bin/env bash
set -euo pipefail

# This public snapshot predates the move to aule-content. It supplies known
# exercise IDs and answers to the software tests without private credentials.
root=$(git rev-parse --show-toplevel)
revision=9de0168a2f6f4e72901109757078f5bac1929943
if ! git -C "$root" cat-file -e "$revision^{commit}" 2>/dev/null; then
    git -C "$root" fetch --no-tags --depth=1 https://github.com/meet-aule/aule-sw.git "$revision"
fi

staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
git -C "$root" archive "$revision" engine/crates/contenido/data curriculum |
    tar -xf - -C "$staging"

mkdir -p "$root/.test-content/fractions" "$root/.test-content/catalogs"
cp "$staging"/engine/crates/contenido/data/*.toml "$root/.test-content/fractions/"
cp "$staging"/curriculum/math-*.json "$root/.test-content/catalogs/"
printf '%s\n' '{"format":1,"version":"public-fixture"}' > "$root/.test-content/manifest.json"

if [[ "${1:-}" == "--guides" ]]; then
    git -C "$root" archive "$revision" apps/playground/public/{teaching-resources.js,i18n.js,words} |
        tar -xf - -C "$staging"
    guide="$staging/apps/playground/public/teaching-resources.js"
    printf '\nexport default resources;\n' >> "$guide"
    mkdir -p "$root/.test-content/public"
    node --input-type=module - "$guide" > "$root/.test-content/public/teaching-resources.json" <<'JS'
import { pathToFileURL } from "node:url";
const { default: guides } = await import(pathToFileURL(process.argv[2]).href);
process.stdout.write(JSON.stringify(guides, null, 2) + "\n");
JS
fi
