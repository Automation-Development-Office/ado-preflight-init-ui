#!/usr/bin/env bash
# Re-resolve docker/ansible-runtime/requirements.txt (the hash-locked pins) from requirements.in and
# constraints.in. This is a deliberate release decision: it changes what the next image installs.
# Review the diff, run scripts/verify-ansible-runtime.sh against a venv built from the new lock, and
# the Ansible runtime tests, before committing. Needs network access and a Python 3.12.
#
#   scripts/refresh-ansible-runtime-lock.sh
#   ADO_LOCK_PYTHON=python3.12 ADO_LOCK_VENV=/tmp/ado-lock-tools scripts/refresh-ansible-runtime-lock.sh
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../docker/ansible-runtime"
PY="${ADO_LOCK_PYTHON:-python3.12}"
TOOLS="${ADO_LOCK_VENV:-/tmp/ado-ansible-lock-tools}"
export PYTHONUSERBASE="${PYTHONUSERBASE:-/tmp/ado-python-user}" XDG_CACHE_HOME="${XDG_CACHE_HOME:-/tmp/ado-xdg-cache}"

command -v "${PY}" >/dev/null || { echo "${PY} not found. The lock must be resolved on Python 3.12, the image's Python." >&2; exit 1; }
[[ -x "${TOOLS}/bin/pip-compile" ]] || { "${PY}" -m venv "${TOOLS}"; "${TOOLS}/bin/pip" install -q pip-tools; }

"${TOOLS}/bin/pip-compile" --quiet --generate-hashes --strip-extras --resolver=backtracking \
  -c constraints.in requirements.in -o requirements.txt
echo "Wrote docker/ansible-runtime/requirements.txt. Review: git diff docker/ansible-runtime/requirements.txt"
