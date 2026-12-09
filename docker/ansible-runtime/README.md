# Preflight Ansible runtime lock

The Preflight container installs ansible-core and its Python modules into `/opt/ansible-venv`
(Python 3.12) from `requirements.txt`. Why these versions: `docs/design/ansible-runtime.md`.

| File | Purpose |
|---|---|
| `requirements.in` | Direct dependencies. `ansible-core` is pinned exactly; the rest float inside the lock |
| `constraints.in` | Upper bounds that avoid a known problem (currently `cryptography<51`) |
| `requirements.txt` | The resolved lock. Every package is pinned with a SHA-256 for each file. This is what the image installs |

`requirements.txt` is generated. Do not edit it by hand.

## Refresh the lock (release decision)

Changing the lock changes what the next image runs. Do it deliberately, for example to move to a newer
ansible-core release or pick up a security fix.

1. Edit `requirements.in` (for example `ansible-core==2.21.8`).
2. On a host with network access and Python 3.12: `scripts/refresh-ansible-runtime-lock.sh`.
3. Review `git diff docker/ansible-runtime/requirements.txt`.
4. Build a venv from the new lock and run `ANSIBLE_VENV=<venv> scripts/verify-ansible-runtime.sh`.
5. Run `node --test tests/ansible-runtime-source.test.mjs tests/ansible-runtime-output.test.mjs`. They read the
   bundled collections' `requires_ansible` and the captured ansible-core output fixtures.
6. If the disconnected build is used, run `scripts/prepare-ansible-wheelhouse.sh` again.

The lock must be resolved on Python 3.12, the image's Python, so that environment markers match.

## Disconnected builds

```bash
# On a host that can reach PyPI or an internal mirror:
ADO_WHEELHOUSE_ARCH=x86_64 scripts/prepare-ansible-wheelhouse.sh      # or aarch64
# Copy vendor/ansible-wheels/ to the build host, then:
ADO_ANSIBLE_PIP_OFFLINE=true ./restart_pod.sh
```

The wheelhouse is checked against the lock's hashes (about 23 MB). The offline build uses `--no-index` and
fails if a wheel is missing; it never falls back to the network. An internal mirror needs
`ADO_PIP_INDEX_URL` (and `ADO_PIP_TRUSTED_HOST` for plain HTTP or a private CA). The mirror must serve wheels,
because the build never compiles a source distribution (`--only-binary=:all:`).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `THESE PACKAGES DO NOT MATCH THE HASHES` | A mirror served a different file than PyPI, or the lock is stale. Refresh the lock or fix the mirror |
| `Could not find a version that satisfies the requirement` (offline) | `vendor/ansible-wheels` is empty or for another architecture or Python. Run `scripts/prepare-ansible-wheelhouse.sh` for the build host's architecture |
| `ANSIBLE RUNTIME CHECK FAILED: localhost interpreter discovery picked ...` | A newer Python is on `PATH` ahead of the venv, so localhost tasks would not see `kubernetes`. Do not add Pythons to the image |
| `ModuleNotFoundError: kubernetes` in a localhost task on a laptop | The laptop has a newer system Python than the venv. Run with the venv first on `PATH` or set `ansible_interpreter_python_fallback` for that inventory |
| Deprecation warning from `cryptography` on every command | The `cryptography<51` cap was removed too early |
