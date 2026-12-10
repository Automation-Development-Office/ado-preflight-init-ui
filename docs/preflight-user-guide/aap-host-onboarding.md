---
keywords: aap host onboarding, rhel inventory, machine credential, patching hosts, controller hosts, limit
---

# AAP host onboarding
<!-- help-id: components.aap_host_onboarding -->

> **Status:** Step 0 Controller verify — inventory + machine credential **Validated** on Chad; `rhel_servers` / managed host **Not Tested** (hosts empty until Step 2). Register/Patch JTs **Failed** to apply in the same bootstrap (see matrix).  
> This is **managed-host inventory onboarding**, not sidebar **Onboard to AAP** (Keycloak tenants). See [onboarding.md](onboarding.md) for tenant IdM/OIDC onboarding.

## What is it?

Add a provisioned RHEL guest to the Controller managed-host inventory so Register / Patch / system-role JTs can target it with a Machine credential and an explicit Limit.

## Existing automation (reuse — do not invent)

| Layer | Mechanism |
|-------|-----------|
| Preflight | `component_config.rhel.hosts` and/or `component_config.patching.hosts` (one FQDN per line) |
| Env gen | `aap_config_vars.yml.j2` → `bootstrap_controller_controller_hosts` + group `rhel_servers` on `<org>-RHEL-Inventory` |
| Controller apply | `bootstrap_controller` → `ensure_controller_host.yml` / `controller_hosts` |
| Credential | `aap.machine_credential` → `<org>-machine` vault + Controller Machine credential |
| Job targeting | JTs use `inventory: <org>-RHEL-Inventory`, `ask_limit_on_launch: true`, `hosts: all` in playbooks |

## Prerequisites

1. Guest provisioned and SSH-reachable (Phase A.1).
2. Controller org/project/EE/vault already present (shared primitives — do not PATCH existing org).
3. Machine credential private key matches the SSH public key injected at VM provision.
4. Hostname resolves **or** Controller host variable `ansible_host` is set to the guest IP.

## Preflight settings

1. Select Patching and/or RHEL (enough to create RHEL inventory).
2. Set hosts to:

```text
ado-rhel9-client.example.com
```

3. Ensure Machine credential fields are populated (name defaults to `<org>-machine`).
4. Run Bootstrap (AAP mode) so Controller apply creates/updates the host.

Optional: `component_config.patching.inventory_mode: existing` + `inventory_name` to attach to an inventory that already exists (skips static host create — only use when hosts are already in AAP).

## AAP path

1. Bootstrap / Controller apply with the host list above.
2. Controller → Inventories → `EXAMPLE-RHEL-Inventory` → confirm host present.
3. Confirm `DEV-machine` (or org-prefixed name) exists and is referenced by Register/Patch JTs.
4. Launch a safe connectivity check (or Register later) with **Limit** = `ado-rhel9-client.example.com`.

### Standalone path (still uses AAP API)

From the Preflight environment / generated bootstrap repo, run the same scaffolding Controller apply (`run-ado-scaffolding.yml` with the preflight JSON). This is **not** “manage the host without AAP.”

## Verification (required for Passed)

| Check | Expected |
|-------|----------|
| Controller host | `ado-rhel9-client.example.com` in `EXAMPLE-RHEL-Inventory` |
| Group | Listed under `rhel_servers` when static hosts were generated |
| Machine cred | Job can authenticate as `cloud-user` |
| Limit | Job with Limit set touches only this host |
| SSH | Successful fact gather or ping against the guest |

## Test status (see matrix)

| Mode | Generation | Execution |
|------|------------|-----------|
| AAP | Generated + inventory/machine Applied (Step 0) | Not Tested (no host until Step 2) |
| Standalone (Controller apply from Preflight) | Generated with Step 0 workspace | Not Tested |

Tracker: [lifecycle-test-matrix.md](../coverage/lifecycle-test-matrix.md)

## Step 0 Controller evidence (2026-11-10, live API)

Verified on `https://aap.apps.cluster.example.com` after Preflight `:8099` bootstrap (`auto_push=false`). Bootstrap HTTP start ≠ object success — each row was read back from Controller.

| Object | Name | ID | Verify result |
|--------|------|----|---------------|
| Inventory | `EXAMPLE-RHEL-Inventory` | 13 | **Present** (org DEV) |
| Hosts | — | — | **None** (intentional for Step 0) |
| Group `rhel_servers` | — | — | **Absent** — collection omits empty groups when `hosts: []` (intentional; do not invent hosts) |
| Machine credential | `DEV-machine` | 60 | **Present** — Machine type, `cloud-user`, ssh key field set |
| Project | `DEV-project` | 451 | **Present** — sync successful; SCM playbooks do not yet include register/patch/virt |
| Register / Patch JTs | — | — | **Absent** on Controller (workspace generated seeds only) |

Full Step 0 object matrix: [lifecycle-test-matrix.md](../coverage/lifecycle-test-matrix.md#step-0-live-controller-object-verification-2026-11-10).

## Known limitations

- Generated host `variables: {}` — FQDN DNS or manual `ansible_host` required before SSH jobs.
- With `auto_push=false`, Controller cannot create JTs whose playbooks exist only in the Preflight workspace and not on the synced SCM revision.
- Sidebar Onboard to AAP does **not** add managed hosts.

## Rollback

Remove the Controller host from `EXAMPLE-RHEL-Inventory` only. Do not delete shared inventory/org/project/EE.
