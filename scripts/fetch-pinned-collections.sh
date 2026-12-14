#!/usr/bin/env bash
# Obtain gitignored collection tarballs that match collections/pinned-versions.json.
# Connected: ansible-galaxy collection download.
# Disconnected: place the named archive (matching sha256) in collections/ yourself.
#
# Does not git add, commit, or rebuild images.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PIN="$ROOT/collections/pinned-versions.json"
DEST="$ROOT/collections"
mkdir -p "$DEST"

if [[ ! -f "$PIN" ]]; then
  echo "Missing $PIN" >&2
  exit 1
fi

python3 - <<'PY' "$PIN" "$DEST"
import hashlib, json, os, subprocess, sys
pin_path, dest = sys.argv[1], sys.argv[2]
data = json.load(open(pin_path))
for pin in data.get("collections") or []:
    expected = os.path.join(dest, pin["filename"])
    def sha256(path):
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1024 * 1024), b""):
                h.update(chunk)
        return h.hexdigest()
    if os.path.isfile(expected) and sha256(expected) == pin.get("sha256"):
        print(f"already present: {pin['filename']}")
        continue
    galaxy = pin.get("galaxy") or f"{pin['name']}:=={pin['version']}"
    print(f"fetching {galaxy} → {dest}")
    try:
        subprocess.check_call([
            "ansible-galaxy", "collection", "download", galaxy,
            "-p", dest, "--no-deps"
        ])
    except FileNotFoundError:
        print("ansible-galaxy not found. For disconnected installs, copy "
              f"{pin['filename']} into collections/ (sha256 {pin.get('sha256')}).", file=sys.stderr)
        sys.exit(2)
    except subprocess.CalledProcessError as err:
        print("Galaxy download failed. Disconnected: place the pinned tarball in collections/.", file=sys.stderr)
        sys.exit(err.returncode or 1)
    if not os.path.isfile(expected):
        print(f"download did not produce {pin['filename']}", file=sys.stderr)
        sys.exit(1)
    digest = sha256(expected)
    if pin.get("sha256") and digest != pin["sha256"]:
        print(f"sha256 mismatch for {pin['filename']}: {digest} != {pin['sha256']}", file=sys.stderr)
        sys.exit(1)
    prefix = pin["prefix"] + "-"
    for name in os.listdir(dest):
        if name.startswith(prefix) and name.endswith(".tar.gz") and name != pin["filename"]:
            stale = os.path.join(dest, name)
            print(f"removing stale {name}")
            os.remove(stale)
    print(f"ok {pin['filename']} sha256={digest}")
PY

node "$ROOT/scripts/verify-bundled-collections.mjs"
