#!/usr/bin/env bash
# Nondestructive host-source buildability gate for Preflight Init.
# Does NOT rebuild containers, restart pods, or touch port 8080.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

fail() { echo "BUILDABLE CHECK FAILED: $*" >&2; exit 1; }

required=(
  package.json
  package-lock.json
  index.html
  Containerfile
  server.js
  src/App.jsx
)

for f in "${required[@]}"; do
  [[ -s "$f" ]] || fail "missing or empty: $f"
done

node -e '
const pkg = require("./package.json");
if (!pkg.scripts || !pkg.scripts.build) process.exit(2);
if (!pkg.scripts.start) process.exit(3);
' || fail "package.json must define scripts.build and scripts.start"

echo "Required files present. Checking documentation and Assistant bundle…"
# Read-only. ADO README drift is a warning here; restart_pod.sh enforces it at deploy time.
node scripts/check-docs-fresh.mjs --drift=warn || fail "documentation is stale or has broken links (run: npm run docs:sync)"

echo "Running npm run build…"
npm run build
echo "BUILDABLE CHECK OK"
