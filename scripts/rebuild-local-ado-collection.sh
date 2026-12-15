#!/usr/bin/env bash
# Authorized local rebuild of infra.automation_development_office into collections/,
# then sync pin digests so pin validation matches the new archive.
#
# ansible-galaxy collection build is not bit-reproducible (gzip / MANIFEST timestamps).
# This script always: build → copy → sync local pins → verify.
# It does NOT fetch published collections, restart pods, or mutate Git.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ADO_SRC="${ADO_SRC:-$ROOT/../ado}"
COLLECTIONS="$ROOT/collections"

if [[ ! -f "$ADO_SRC/galaxy.yml" ]]; then
  echo "ADO source not found at $ADO_SRC (set ADO_SRC)." >&2
  exit 1
fi

VERSION="$(python3 - "$ADO_SRC/galaxy.yml" <<'PY'
import re
import sys
from pathlib import Path

text = Path(sys.argv[1]).read_text()
match = re.search(r"(?m)^version:\s*[\"']?([^\"'\s]+)", text)
assert match, "version not found in galaxy.yml"
print(match.group(1))
PY
)"

FILENAME="infra-automation_development_office-${VERSION}.tar.gz"
OUT_DIR="$(mktemp -d /tmp/ado-local-rebuild.XXXXXX)"
trap 'rm -rf "$OUT_DIR"' EXIT

echo "Building ${FILENAME} from ${ADO_SRC}…"
(
  cd "$ADO_SRC"
  ansible-galaxy collection build --output-path "$OUT_DIR" --force
)

BUILT="$OUT_DIR/$FILENAME"
if [[ ! -f "$BUILT" ]]; then
  echo "Build did not produce $FILENAME" >&2
  ls -la "$OUT_DIR" >&2
  exit 1
fi

mkdir -p "$COLLECTIONS"
# Remove other versioned ADO archives so sort -V cannot pick a stale tarball.
shopt -s nullglob
for stale in "$COLLECTIONS"/infra-automation_development_office-*.tar.gz; do
  base="$(basename "$stale")"
  if [[ "$base" != "$FILENAME" ]]; then
    echo "Removing stale archive $base"
    rm -f "$stale"
  fi
done
shopt -u nullglob

cp -f "$BUILT" "$COLLECTIONS/$FILENAME"
DIGEST="$(sha256sum "$COLLECTIONS/$FILENAME" | awk '{print $1}')"
echo "Installed $COLLECTIONS/$FILENAME sha256=${DIGEST}"

echo "Syncing local_rebuild pins from on-disk artifact…"
node "$ROOT/scripts/sync-local-collection-pins.mjs" infra.automation_development_office

echo "Verifying dependency consistency…"
node "$ROOT/scripts/check-dependency-consistency.mjs"

echo "Local ADO collection rebuild complete. Pin validation is consistent with this artifact."
echo "Do not run fetch-pinned-collections.sh afterward unless you intend to replace local tarballs."
