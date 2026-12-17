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

echo "Required files present. Checking pinned bundled collections…"
node scripts/verify-bundled-collections.mjs || fail "bundled collections do not match collections/pinned-versions.json (downloaded: ./scripts/fetch-pinned-collections.sh; local ADO rebuild: node scripts/sync-local-collection-pins.mjs)"

echo "Checking Preflight / Hub / EE dependency consistency…"
node scripts/check-dependency-consistency.mjs || fail "dependency consistency check failed (see collections/resolved-dependencies.json)"

echo "Checking Preflight / Hub / EE dependency consistency…"
node scripts/check-dependency-consistency.mjs || fail "dependency consistency check failed (see collections/resolved-dependencies.json)"

echo "Checking documentation and Assistant bundle…"
# Read-only. ADO README drift is a warning here; restart_pod.sh enforces it at deploy time.
node scripts/check-docs-fresh.mjs --drift=warn || fail "documentation is stale or has broken links (run: npm run docs:sync)"

echo "Checking retired security identifiers (S1 plaintext export / Pod Terminal)…"
node scripts/check-retired-identifiers.mjs || fail "retired identifier still referenced in src/"

# When the sibling ado collection is present, catch Jinja '#' regressions that
# unit/Playwright/npm build cannot see (shared bootstrap_generate_env_vars).
ADO_SIBLING="$(cd "$ROOT/../ado" 2>/dev/null && pwd || true)"
if [[ -n "${ADO_SIBLING}" && -f "${ADO_SIBLING}/scripts/check-jinja-folded-comments.py" ]]; then
  echo "Checking sibling ado Jinja folded-scalar comments (bootstrap generate)…"
  python3 "${ADO_SIBLING}/scripts/check-jinja-folded-comments.py" \
    || fail "ado Jinja # comment gate failed — bootstrap generation would crash at runtime"
fi

echo "Running npm run build…"
npm run build

# Production bundle must not embed the retired setter that crashed 8099 (defense in depth).
if rg -n --hidden -g '!node_modules' 'setIncludeSecrets' dist/ >/dev/null 2>&1; then
  fail "production bundle still contains setIncludeSecrets — UI would crash at runtime"
fi

echo "BUILDABLE CHECK OK"
echo "Reminder: run Playwright production-app-smoke against the real dist/ before replacing 8099:"
echo "  npx playwright test -c playwright.focused.config.mjs e2e/focused/production-app-smoke.spec.mjs"
