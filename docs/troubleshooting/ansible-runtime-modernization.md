---
id: ansible-runtime-modernization
component: ado-preflight-redesign Ansible runtime (Containerfile)
status: source-fixed
keywords: ansible-core, ansible --version, python 3.9, python3.12, ansible-venv, venv, requires_ansible, ansible-core 2.21, unmaintained ansible, pip install ansible-core, hash mismatch, wheelhouse, vendor/ansible-wheels, ANSIBLE_PIP_OFFLINE, PIP_INDEX_URL, interpreter discovery, ModuleNotFoundError kubernetes, ANSIBLE RUNTIME CHECK FAILED, CryptographyDeprecationWarning, Task failed Origin
---

# Preflight runs an unpinned ansible-core on Python 3.9

## Problem

The Preflight image installed `ansible-core` with an unpinned `pip3 install` on the UBI9 system Python 3.9. The ansible-core release in a given image depended on the day it was built, collections that require a newer core were not checked, and the branch pip landed on could be one that is no longer maintained.

## Symptoms

- `ansible --version` in the container shows Python 3.9 or an ansible-core that differs between rebuilds.
- A collection fails with a message that it requires a newer ansible-core.
- After the runtime change, output uses the ansible-core 2.19+ format (`[ERROR]: Task failed: ... Origin: file:line:col`) instead of `fatal: [host]: FAILED! => {...}`.

## Error text

```text
ANSIBLE RUNTIME CHECK FAILED: localhost interpreter discovery picked /usr/bin/python3.14, not the venv
THESE PACKAGES DO NOT MATCH THE HASHES FROM THE REQUIREMENTS FILE
Could not find a version that satisfies the requirement ansible-core==2.21.7
ModuleNotFoundError: No module named 'kubernetes'
```

## Root cause

No pinned, reviewed runtime. This is separate from AAP execution environments, which have their own ansible-core.

## Resolution

Fixed in `ado-preflight-redesign` (source): `Containerfile`, `docker/ansible-runtime/`, `scripts/verify-ansible-runtime.sh`, `scripts/prepare-ansible-wheelhouse.sh`, `scripts/refresh-ansible-runtime-lock.sh`, `restart_pod.sh`.

1. Python 3.12 (UBI9 `python3.12`) in a dedicated venv at `/opt/ansible-venv`; the system Python 3.9 is left for `dnf`.
2. `ansible-core==2.21.7` (maintained, supports Python 3.12) and its Python modules are installed from a SHA-256 locked file, wheels only. `ansible`, `ansible-playbook`, `ansible-galaxy` and `ansible-vault` all resolve to the venv.
3. The build runs `scripts/verify-ansible-runtime.sh` and fails if anything is off.
4. Disconnected builds: `scripts/prepare-ansible-wheelhouse.sh`, then `ADO_ANSIBLE_PIP_OFFLINE=true ./restart_pod.sh`. An internal mirror uses `ADO_PIP_INDEX_URL` and `ADO_PIP_TRUSTED_HOST`.
5. The gateway authenticator async overlays, collection paths and TLS settings are unchanged.

Step 6 and the failure summary read the 2.19+ output format; fixtures from ansible-core 2.18, 2.20 and 2.21 are tested.

See `docs/design/ansible-runtime.md` for the compatibility matrix and `docker/ansible-runtime/README.md` for the lock refresh.

## Discovery

```bash
# Which Ansible does the running container use? (read only)
podman exec ado-preflight-init ansible --version

# Which Python and core does the lock pin?
grep -E '^(ansible-core)==' docker/ansible-runtime/requirements.txt

# What does each bundled collection require?
for f in collections/*.tar.gz; do echo "$f: $(tar -xzOf "$f" meta/runtime.yml | grep requires_ansible)"; done
```

## Verification

Run `node --test tests/ansible-runtime-source.test.mjs tests/ansible-runtime-output.test.mjs`. After a rebuild the build log ends the Ansible stage with `ANSIBLE RUNTIME CHECK OK`, and `ansible --version` reports ansible-core 2.21.7 on Python 3.12.

## Status

`source-fixed`. Not yet built or verified in a container.
