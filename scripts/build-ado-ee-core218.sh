#!/usr/bin/env bash
# Build localhost/ado-ee:core218-dev from the shared resolved dependency manifest.
# Preserves vendor/ado-ee.docker.tar and existing backups. Exports a sibling archive.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

TAG="${ADO_EE_CORE218_TAG:-localhost/ado-ee:core218-dev}"
BASE_IMAGE="${ADO_EE_CORE218_BASE:-localhost/ado-ee:local-dev}"
OUT_TAR="${ADO_EE_CORE218_OUT:-$ROOT/ado-ee-core218-dev.docker.tar}"
BUILD_DIR="${ADO_EE_CORE218_CONTEXT:-/tmp/ado-ee-core218-build}"
COLLECTIONS_DIR="$ROOT/collections"
RESOLVED="$COLLECTIONS_DIR/resolved-dependencies.json"

if [[ ! -f "$RESOLVED" ]]; then
  echo "ERROR: missing $RESOLVED" >&2
  exit 1
fi

if ! podman image exists "$BASE_IMAGE"; then
  echo "ERROR: base image $BASE_IMAGE not found." >&2
  echo "Load it first, for example:" >&2
  echo "  podman load -i vendor/ado-ee-local-dev.docker.tar" >&2
  exit 1
fi

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/artifacts"
cp -f "$ROOT/ee/core218/Containerfile" "$BUILD_DIR/Containerfile"

python3 - <<PY
import json, shutil
from pathlib import Path
resolved = json.loads(Path("$RESOLVED").read_text())
src = Path("$COLLECTIONS_DIR")
dest = Path("$BUILD_DIR/artifacts")
# Install ADO + ado_required deps (+ keycloak/common already in ado_required)
needed = []
for row in resolved["collections"]:
    if row.get("ado_required") or row["name"] in (
        "middleware_automation.keycloak",
        "middleware_automation.common",
        "infra.automation_development_office",
    ):
        needed.append(row)
# Deduplicate by filename
seen=set()
for row in needed:
    fn = row["filename"]
    if fn in seen:
        continue
    seen.add(fn)
    shutil.copy2(src / fn, dest / fn)
    print(f"staged {fn}")
print(f"staged {len(seen)} archives")
PY

echo "==> Building $TAG from $BASE_IMAGE"
podman build \
  --build-arg "BASE_IMAGE=$BASE_IMAGE" \
  -t "$TAG" \
  -f "$BUILD_DIR/Containerfile" \
  "$BUILD_DIR"

echo "==> Exporting $OUT_TAR (does not overwrite vendor/ado-ee.docker.tar)"
rm -f "$OUT_TAR"
podman save -o "$OUT_TAR" "$TAG"
sha256sum "$OUT_TAR" | tee "${OUT_TAR}.sha256"
IMAGE_ID="$(podman image inspect --format '{{.Id}}' "$TAG")"
SIZE="$(du -h "$OUT_TAR" | awk '{print $1}')"
echo "IMAGE_ID=$IMAGE_ID"
echo "ARCHIVE=$OUT_TAR"
echo "SIZE=$SIZE"
echo "TAG=$TAG"
