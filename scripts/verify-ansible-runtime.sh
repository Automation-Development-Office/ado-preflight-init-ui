#!/usr/bin/env bash
# Verify the Preflight Ansible runtime: one dedicated virtual environment, the pinned ansible-core,
# and every Ansible command resolving to it. Runs at image build time (Containerfile) and can be run
# on a host against any venv:
#
#   ANSIBLE_VENV=/path/to/venv scripts/verify-ansible-runtime.sh
#
# ANSIBLE_VERIFY_ALLOW_NEWER_SYSTEM_PYTHON=1 turns the localhost interpreter-discovery check into a
# warning. Use it only on a developer machine that has a newer system Python (for example 3.14) than
# the venv's: Ansible tries python3.14, python3.13, python3.12 ... in that order. The container image
# installs no Python newer than the venv's, so the check is strict there.
#
# It makes no network connection and changes nothing outside a temporary directory.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV="${ANSIBLE_VENV:-/opt/ansible-venv}"
LOCK="${ANSIBLE_RUNTIME_LOCK:-${ROOT}/docker/ansible-runtime/requirements.txt}"

fail() { echo "ANSIBLE RUNTIME CHECK FAILED: $*" >&2; exit 1; }
ok() { echo "ok    $*"; }

[[ -x "${VENV}/bin/python3" ]] || fail "no virtual environment at ${VENV} (set ANSIBLE_VENV)"
[[ -s "${LOCK}" ]] || fail "lock file not found: ${LOCK}"

# The commands the server runs must resolve to the venv through PATH, exactly as in the container.
export PATH="${VENV}/bin:${PATH}"
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
export ANSIBLE_HOME="${WORK}/ansible-home" ANSIBLE_CONFIG="${WORK}/ansible.cfg" ANSIBLE_NOCOLOR=1
export ANSIBLE_ASYNC_DIR="${WORK}/async" ANSIBLE_LOCAL_TEMP="${WORK}/tmp-local" ANSIBLE_REMOTE_TEMP="${WORK}/tmp-remote"
export ANSIBLE_LOCALHOST_WARNING=false ANSIBLE_INVENTORY_UNPARSED_WARNING=false
: > "${ANSIBLE_CONFIG}"

for cmd in ansible ansible-playbook ansible-galaxy ansible-vault ansible-doc python3; do
  found="$(command -v "${cmd}" || true)"
  [[ "${found}" == "${VENV}/bin/"* ]] || fail "'${cmd}' resolves to '${found:-nothing}', not ${VENV}/bin"
done
ok "ansible, ansible-playbook, ansible-galaxy, ansible-vault, ansible-doc and python3 resolve to ${VENV}/bin"

pinned="$(sed -n 's/^ansible-core==\([0-9][0-9.]*\).*/\1/p' "${LOCK}" | head -n 1)"
[[ -n "${pinned}" ]] || fail "ansible-core is not pinned with == in ${LOCK}"
installed="$(python3 -c 'import importlib.metadata as m; print(m.version("ansible-core"))')"
[[ "${installed}" == "${pinned}" ]] || fail "ansible-core ${installed} is installed, the lock pins ${pinned}"
ok "ansible-core ${installed} matches the lock"

python3 - <<'PY' || fail "Python version"
import sys
if sys.version_info[:2] < (3, 12):
    raise SystemExit(f"Python {sys.version.split()[0]}: ansible-core 2.20+ needs 3.12 or newer")
print(f"ok    control-node Python {sys.version.split()[0]}")
PY

python3 -c 'import yaml, jinja2, cryptography, requests, kubernetes, jsonpatch, requests_oauthlib' \
  || fail "a required Python module cannot be imported"
ok "yaml, jinja2, cryptography, requests, kubernetes, jsonpatch and requests_oauthlib import"

python3 -m pip check >/dev/null || fail "pip check reports broken requirements"
ok "pip check: no broken requirements"

# Ansible must start without printing warnings that would end up in every Bootstrap log.
version_output="$(ansible --version 2>&1)" || fail "ansible --version failed"
if grep -qiE 'warning|deprecat' <<<"${version_output}"; then
  fail "ansible --version prints warnings: $(grep -iE 'warning|deprecat' <<<"${version_output}" | head -n 1)"
fi
ok "ansible --version starts cleanly"

# The interpreter Ansible discovers for localhost (-c local, as Bootstrap runs) must be the venv's,
# otherwise kubernetes.core modules would not find the kubernetes client.
discovered="$(ANSIBLE_PYTHON_INTERPRETER=auto_silent ansible localhost -i localhost, -c local \
  -m ansible.builtin.setup -a gather_subset=min 2>/dev/null \
  | python3 -c 'import json,sys; t=sys.stdin.read(); print(json.loads(t[t.index("{"):])["ansible_facts"]["discovered_interpreter_python"])')" \
  || fail "could not discover the localhost Python interpreter"
case "${discovered}" in
  "${VENV}"/bin/*|"$(readlink -f "${VENV}")"/bin/*) ok "localhost interpreter discovery picks ${discovered}" ;;
  *)
    if [[ "${ANSIBLE_VERIFY_ALLOW_NEWER_SYSTEM_PYTHON:-0}" == "1" ]]; then
      echo "warn  localhost interpreter discovery picked ${discovered}, not the venv (allowed by ANSIBLE_VERIFY_ALLOW_NEWER_SYSTEM_PYTHON=1)"
    else
      fail "localhost interpreter discovery picked ${discovered}, not the venv (PATH order, or a newer system Python than the venv's is installed)"
    fi ;;
esac

# ansible-vault is how Preflight encrypts JSON and bootstrap vault files.
printf 'verify-only-not-a-secret\n' > "${WORK}/vault-pass"
printf 'payload\n' > "${WORK}/plain"
ansible-vault encrypt --vault-password-file "${WORK}/vault-pass" "${WORK}/plain" >/dev/null 2>&1 \
  || fail "ansible-vault encrypt failed"
[[ "$(ansible-vault view --vault-password-file "${WORK}/vault-pass" "${WORK}/plain" 2>/dev/null)" == "payload" ]] \
  || fail "ansible-vault round trip failed"
ok "ansible-vault encrypt and view round trip"

# A local playbook, run exactly the way Bootstrap invokes ansible-playbook.
cat > "${WORK}/smoke.yml" <<'YAML'
- hosts: localhost
  gather_facts: false
  tasks:
    - name: Conditional on a registered async result
      ansible.builtin.command: /bin/true
      async: 30
      poll: 0
      register: smoke_job
    - name: Collect it
      ansible.builtin.async_status:
        jid: "{{ smoke_job.ansible_job_id }}"
      register: smoke_result
      until: smoke_result.finished
      retries: 10
      delay: 1
YAML
printf 'localhost ansible_connection=local\n' > "${WORK}/inventory"
ansible-playbook -c local -i "${WORK}/inventory" "${WORK}/smoke.yml" >"${WORK}/smoke.log" 2>&1 \
  || { cat "${WORK}/smoke.log" >&2; fail "the local async smoke playbook failed"; }
ok "ansible-playbook -c local runs an async job and collects it with until: <integer finished>"

echo "ANSIBLE RUNTIME CHECK OK (${VENV}, ansible-core ${installed})"
