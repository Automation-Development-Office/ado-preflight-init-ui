# Preflight Ansible runtime (P2)

Status: implemented in source. Not built, not deployed. The runtime checks that need a container are listed in section 8.

This document is about the Ansible that runs **inside the Preflight container** (Bootstrap, component runs, `ansible-galaxy`, `ansible-vault`). It is not the Ansible in an AAP execution environment. The two are independent (section 2).

## 1. What was wrong

The image ran `pip3 install ansible-core kubernetes jsonpatch requests-oauthlib` against the UBI9 system Python 3.9 with no version pins.

| Problem | Effect |
|---|---|
| Python 3.9 | ansible-core 2.16 and newer do not support a 3.9 control node. pip silently chose the newest release that still installed, which moves with every rebuild |
| No pins, no hashes | Two builds a week apart could differ. A bad upstream release reached the next image without any review |
| System Python | `dnf` and the node-gyp toolchain share it, so a pip upgrade could break the OS tooling |
| `requires_ansible >= 2.16` read as the target | Satisfying the floor of the oldest bundled collection says nothing about the newest one. `community.general` 13.1.0 requires `>=2.18.0` |

## 2. Two different Ansibles

| | Preflight container runtime | AAP execution environment |
|---|---|---|
| Runs | Bootstrap (`ansible-playbook` against AAP, Hub, OpenShift, Git), component playbooks, `ansible-galaxy collection install`, `ansible-vault` | Jobs launched from Controller |
| Defined by | `Containerfile`, `docker/ansible-runtime/` | The EE image (`vendor/ado-ee.docker.tar` is AAP 2.6 `ee-supported-rhel9`) |
| ansible-core | Pinned here: 2.21.7 | Chosen by the EE; not read or changed by Preflight |

Moving the Preflight runtime does not change any EE, and an EE upgrade does not change Preflight.

## 3. Compatibility matrix

### ansible-core branches (checked 7 December 2026)

| Branch | Maintained | Python (control node) | UBI9 Python that satisfies it | Decision |
|---|---|---|---|---|
| 2.16 | No (EOL) | 3.10-3.12 | 3.11, 3.12 | Rejected: unmaintained, below `community.general` 13.1.0 floor |
| 2.17 | No (EOL) | 3.10-3.12 | 3.11, 3.12 | Rejected: unmaintained, below `community.general` 13.1.0 floor |
| 2.18 | No (EOL May 2026) | 3.11-3.13 | 3.11, 3.12 | Rejected: unmaintained |
| 2.19 | No (EOL November 2026) | 3.11-3.13 | 3.11, 3.12 | Rejected: unmaintained; first branch with data tagging |
| 2.20 | Yes (to May 2027) | 3.12-3.14 | 3.12, 3.14 | Works; shorter remaining life |
| **2.21** | **Yes (security to May 2027, EOL November 2027)** | **3.12-3.14** | **3.12, 3.14** | **Selected** |
| 2.22 | Yes (EOL May 2028) | 3.13-3.15 | 3.14 | Rejected for now: needs 3.13+, so UBI9's 3.12 is out and only 3.14 remains; collection testing against it is the thinnest |

2.18 was not chosen "because it is the conservative one". Its support has ended.

### Python in the image

| Python | In UBI9 AppStream | Supported by 2.21 | Notes |
|---|---|---|---|
| 3.9 (system) | Yes | No | Left alone for `dnf` and the OS |
| 3.11 | Yes | No (2.21 needs 3.12+) | Rejected |
| **3.12** | **Yes** (`python3.12`, `python3.12-pip`) | **Yes** | **Selected**: oldest Python 2.21 supports, so the widest wheel availability and the longest security tail |
| 3.13 | No package | Yes | Not installable from UBI9 repositories |
| 3.14 | Yes | Yes | Newest; wheel coverage for compiled dependencies is thinner |

### Bundled collections against ansible-core 2.21.7

`requires_ansible` was read from every tarball in `collections/`. The highest floor is `community.general` 13.1.0 (`>=2.18.0`); every declaration is satisfied by 2.21.7 (`tests/ansible-runtime-source.test.mjs` re-reads the tarballs).

| Collection | requires_ansible |
|---|---|
| amazon.aws 11.4.0 | >=2.17.0 |
| ansible.controller 4.6.19 | >=2.15.0 |
| ansible.eda 2.12.1 / 2.13.0 | >=2.15.0 / >=2.16.0 |
| ansible.hub 1.0.6 | >=2.15.0 |
| ansible.platform 2.7.20260630 | >=2.16.0 |
| ansible.posix 2.2.2, ansible.utils 6.1.0 | >=2.16.0 |
| awx.awx 24.6.1 | >=2.9.10 |
| community.crypto 3.2.2, community.hashi_vault 7.1.0 | >=2.17.0 |
| community.general 13.1.0 | >=2.18.0 |
| community.grafana 2.3.0 | >=2.15.0 |
| community.kubernetes 2.0.1 | >=2.9.17 |
| containers.podman 1.20.2 | >=2.8 |
| freeipa.ansible_freeipa 1.17.0 | >=2.14.0 |
| grafana.grafana 6.1.0 | >=2.12.0,<3.0.0 |
| infra.aap_configuration 4.9.0, infra.aap_utilities 4.0.0 | >=2.16.0 |
| infra.automation_development_office 2.1.4 | >=2.17.0 |
| infra.controller_configuration 3.1.2, infra.rhacs_configuration 2.0.1 | >=2.15.0 |
| kubernetes.core 6.6.0 | >=2.16.0 |
| redhat.openshift 3.0.1, redhat.rhel_idm 1.16.0 | >=2.14.0 |
| redhat.rhel_system_roles 1.120.5 | >=2.15.0 |
| redhat.satellite 5.11.0 | >=2.16.0 |

`requires_ansible` is a floor, not a test result. These were also exercised:

| Check | Result on 2.21.7 |
|---|---|
| Syntax check of 250 generated role playbooks | 247 pass. Three `infra.automation_development_office` IdM playbooks (`idm_dns`, `idm_client`, `idm_configure_replica`) fail on 2.18 and 2.21 alike: they call modules (`redhat.rhel_idm.dnsrecord`, `ipaclient`, `ipareplica`) that the bundled `redhat.rhel_idm` 1.16.0 does not provide. That is a content gap in the collection set, not a runtime regression, and is outside this change |
| `kubernetes.core.k8s_info` from the venv | Imports and fails only at the network connection, which proves `kubernetes`, `urllib3` and the TLS stack load |
| `infra.aap_configuration.gateway_authenticators` against a mock gateway, stock role | GET ping, GET lookup, POST create. Identical to 2.18 |
| The same role with the retained overlay | Same requests and result |
| `async` / `async_status` / `collect_async_status` locally | Pass |
| Output parsing (Step 6, recaps, failure summary) | Fixtures captured from real 2.18.20, 2.20.12 and 2.21.7 runs (secure logging on and off) |

Behaviour changes in 2.19 and later that matter here: failures print `[ERROR]: Task failed: ... Origin:` blocks, conditionals must be boolean, and templated values carry data tags. Roles in the bundled collections passed. A custom role or playbook written for older permissive behaviour (a string used as a condition, for example) can fail on 2.21 and should be fixed in that role.

## 4. Decision

| | |
|---|---|
| Python | 3.12, from the UBI9 `python3.12` package, in a dedicated venv at `/opt/ansible-venv` |
| ansible-core | 2.21.7 |
| Install method | `pip install --require-hashes --no-deps --only-binary=:all:` from a hash-locked requirements file |
| System Python | Unchanged (3.9). It stays first for `dnf` and for `npm install` (node-gyp). The venv is put at the front of `PATH` only after `npm install` |

Why 2.21 and not 2.20 or 2.22: 2.21 is the newest branch that runs on Python 3.12 (the Python UBI9 offers with the widest wheel coverage), it is inside its support window with the longest remaining life of those that do, and the bundled collections were verified against it. 2.22 would force Python 3.14.

The pin is a release decision. Revisit before **May 2027** (2.20 EOL, 2.21 security-only). A move to another branch is a lock refresh (`scripts/refresh-ansible-runtime-lock.sh`) plus the checks in section 7.

## 5. Dependency pins

`docker/ansible-runtime/requirements.in` lists the direct dependencies; `requirements.txt` is the resolved lock with a SHA-256 for every file (37 packages). Direct pins:

| Package | Why |
|---|---|
| `ansible-core==2.21.7` | The runtime |
| `kubernetes` (locked at 37.0.3) | `kubernetes.core` / `redhat.openshift` modules |
| `jsonpatch` | `kubernetes.core.k8s` patching |
| `requests-oauthlib` | `kubernetes.core` OAuth login |
| `cryptography<51` (locked at 50.0.2) | cryptography 51 prints a DSA `CryptographyDeprecationWarning` on every ansible command with core 2.20/2.21. Lift the cap when ansible-core stops importing those symbols |

`ansible-vault`, `ansible-galaxy` and `ansible-playbook` all come from this venv. `pip check` runs at build time.

## 6. Interpreter selection

For an explicit `localhost` host (the generated inventory is `localhost ansible_connection=local` with `ansible_python_interpreter=auto_silent`) Ansible does not use the interpreter that launched it. It walks `python3.14, python3.13, python3.12, python3.11, ... python3` on `PATH`. The image has no Python newer than 3.12, and the venv is first on `PATH`, so discovery lands on `/opt/ansible-venv/bin/python3.12`, where `kubernetes` lives.

Do **not** set a global `ANSIBLE_PYTHON_INTERPRETER`: it would also apply to SSH targets, which have their own Python. The supported override is the inventory variable `ansible_interpreter_python_fallback`.

On a developer laptop with a newer system Python (for example 3.14), discovery picks that Python and a bundled-collection module may fail to import `kubernetes`. That is a property of the laptop, not the image. `scripts/verify-ansible-runtime.sh` reports it and `ANSIBLE_VERIFY_ALLOW_NEWER_SYSTEM_PYTHON=1` downgrades it to a warning.

## 7. Connected and disconnected builds

| Build | Command | Needs |
|---|---|---|
| Connected | `./restart_pod.sh` | Reach to PyPI during `podman build` (as the build already needs `dnf` and `npm` mirrors) |
| Internal PyPI | `ADO_PIP_INDEX_URL=https://mirror/simple ADO_PIP_TRUSTED_HOST=mirror ./restart_pod.sh` | A mirror that serves the locked versions as wheels |
| Disconnected | `scripts/prepare-ansible-wheelhouse.sh` on a connected host, copy `vendor/ansible-wheels/` to the build host, then `ADO_ANSIBLE_PIP_OFFLINE=true ./restart_pod.sh` | About 23 MB of wheels, hash-verified against the lock, for one architecture (`ADO_WHEELHOUSE_ARCH=x86_64` or `aarch64`) and Python 3.12 |

`vendor/ansible-wheels/` is git-ignored except for its `.gitkeep`. The wheelhouse must be prepared again whenever the lock changes. The disconnected build uses `--no-index`, so a missing wheel fails the build; it never falls back to the network.

The base image and `dnf` repositories (which must provide `python3.12`) are separate disconnected requirements and are unchanged by this work.

## 8. What was retained

| Item | Why |
|---|---|
| `docker/gateway_authenticators_main.yml`, `docker/gateway_authenticator_maps_main.yml` overlays | The bundled `ansible.platform` 2.7.20260630 declares async support again (its changelog says async/poll 0 was restored) and the stock `gateway_authenticators` role ran through a mock gateway on 2.18 and 2.21 without the overlay. That is evidence the overlay may no longer be needed, but a mock is not AAP 2.7. They stay until a live Bootstrap against AAP shows the stock role working; removal is a separate change |
| Collection paths, `ANSIBLE_*` environment, TLS and certificate handling in `server.js` | Unchanged. Tests assert it |
| `COLLECTION` tarballs and `galaxy.yml` versions | Tarballs stay gitignored. `infra.aap_utilities` is pinned to **4.0.0** in `collections/pinned-versions.json` (sha256). Clean checkout: `./scripts/fetch-pinned-collections.sh` (Galaxy) or copy the named archive with matching sha256 (disconnected). `scripts/check-source-buildable.sh`, `restart_pod.sh`, and the Containerfile `ADO_COLLECTIONS_DIR` verify step fail if 4.0.0 is missing or 3.5.0 remains. Do not git-add `*.tar.gz`. This redesign tree has no in-repo GHCR workflow; any GHCR/CI image that builds this Containerfile inherits that verify. |

## 9. Verification at build time

The final `RUN` in the Containerfile runs `scripts/verify-ansible-runtime.sh`. The build fails unless: every ansible command resolves into the venv; ansible-core and every package match the lock; Python is 3.12 or newer; the Python modules import; `pip check` is clean; `ansible --version` prints without warnings; localhost interpreter discovery lands in the venv; an `ansible-vault` round trip works; and a local async smoke playbook passes. It makes no network connection.

## 10. Checks that need a container build

None of these can be proven from source. After the next rebuild:

1. `podman build` succeeds and prints `ANSIBLE RUNTIME CHECK OK` (connected; and with `ADO_ANSIBLE_PIP_OFFLINE=true` once a wheelhouse exists).
2. `podman exec ado-preflight-init ansible --version` shows ansible-core 2.21.7 and Python 3.12.
3. `dnf` still works in the image (system Python untouched) and `npm install` still builds native modules.
4. A Bootstrap and a component run complete; Step 6 recap and failure cards parse real 2.21 output.
5. `kubernetes.core` tasks work from the container (OpenShift login, `k8s_info`).
6. The gateway authenticator tasks succeed against the real AAP, with the overlay present. Then decide whether to retire the overlays.
7. Host `history` directory permissions and the redacted `result.json` from a real failed run.

## 11. Related

- `docker/ansible-runtime/README.md` (lock refresh, wheelhouse, troubleshooting)
- `docs/troubleshooting/ansible-runtime-modernization.md`
- `tests/ansible-runtime-source.test.mjs`, `tests/ansible-runtime-output.test.mjs`
