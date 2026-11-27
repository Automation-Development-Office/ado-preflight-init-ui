#!/usr/bin/env bash
# Regenerate documentation and the offline Assistant bundle, then verify them.
#
# Runs on every Preflight Init build (restart_pod.sh calls it before the image build),
# so the docs and Assistant reflect the UI source and the collection tarball being shipped.
# It does not rebuild the collection tarball and does not touch git.
#
#   scripts/docs-sync.sh              regenerate, then fail if anything is stale or broken
#   npm run docs:sync                 same
set -euo pipefail

cd "$(dirname "$0")/.."
export PYTHONUSERBASE="${PYTHONUSERBASE:-/tmp/ado-python-user}"
export XDG_CACHE_HOME="${XDG_CACHE_HOME:-/tmp/ado-xdg-cache}"

echo "==> Component pages: refresh generated blocks"
node scripts/generate-component-docs.mjs

echo "==> Assistant bundle: rebuild from README, guides, component pages, and the collection tarball"
"${PYTHON:-python3}" scripts/build-assistant-knowledge.py

echo "==> Verify docs, links, bundle hashes, and collection README drift"
node scripts/check-docs-fresh.mjs "$@"
