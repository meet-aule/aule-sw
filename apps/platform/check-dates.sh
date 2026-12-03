#!/usr/bin/env bash
# Every date and instant the platform writes to or reads from JSON goes through
# src/when.rs or aule_core::fecha, in chrono's exact text (#431). SeaORM's
# `with-json` turns on `time`'s own serde, whose text is different, so the
# compiler alone does not see a date that skips them: it would reach the
# playground, the console or a stored row in another form. This builds the
# platform against copies of `time` and SeaORM without serde for `Date` and
# `OffsetDateTime`; a date that reaches serde any other way fails to compile.
set -euo pipefail
cd "$(dirname "$0")"

work=$(mktemp -d)
cp Cargo.lock "$work/Cargo.lock"
trap 'cp "$work/Cargo.lock" Cargo.lock; rm -rf "$work"' EXIT

# The source of a crate as this lockfile resolves it.
source_of() {
  cargo metadata --format-version 1 --locked |
    python3 -c 'import json, os, sys
name = sys.argv[1]
for package in json.load(sys.stdin)["packages"]:
    if package["name"] == name and package["source"]:
        print(os.path.dirname(package["manifest_path"]))
        break' "$1"
}

cp -R "$(source_of time)" "$work/time"
cp -R "$(source_of sea-orm)" "$work/sea-orm"
chmod -R u+w "$work"

python3 - "$work" <<'EOF'
import re
import sys
from pathlib import Path

work = Path(sys.argv[1])
serde = work / "time" / "src" / "serde" / "mod.rs"
text, count = re.subn(
    r"^(impl(?:<'a>)? (?:Serialize|Deserialize<'a>) for (?:Date|OffsetDateTime) \{)",
    r"#[cfg(any())]\n\1",
    serde.read_text(),
    flags=re.M,
)
assert count == 4, f"expected time's 4 serde impls for Date and OffsetDateTime, found {count}"
serde.write_text(text)
# SeaORM's own JSON rows serialize time's types; the platform does not use them.
json = work / "sea-orm" / "src" / "query" / "json.rs"
text, count = re.subn(r'#\[cfg\(feature = "with-time"\)\]', "#[cfg(any())]", json.read_text())
assert count > 0, "SeaORM's JSON rows no longer name with-time: read src/query/json.rs again"
json.write_text(text)
EOF

cargo check --all-targets \
  --config "patch.crates-io.time.path=\"$work/time\"" \
  --config "patch.crates-io.sea-orm.path=\"$work/sea-orm\""
echo "Every date reaches JSON through when.rs or aule_core::fecha."
