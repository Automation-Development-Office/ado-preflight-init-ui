---
id: minio-oidc-keycloak-client
component: MinIO / RHBK
status: resolved
keywords: MinIO, OIDC, Keycloak, RHBK, rhbk_client, Create or update Keycloak client,
  no_log, censored, rhbk_no_log, minio_keycloak_realm, rhbk_realm, issuer, realm 404,
  ado-install-minio, Deploy MinIO OIDC, exit code 2
---

# MinIO OIDC fails creating Keycloak client

## Problem

MinIO install can succeed, then Bootstrap fails while creating or updating the
Keycloak / RHBK client used for MinIO OIDC. Ansible often exits with code `2`
and the failing task output may be censored by `no_log`.

## Symptoms

- Failed playbook often named like `ADO | Deploy MinIO OIDC` or MinIO OIDC install.
- Failed role/task: `rhbk_client` / `Create or update Keycloak client`.
- Log shows `censored` / hidden output due to `no_log=true`.
- Exit code `2`.
- Recovered MinIO Service endpoint retries in the same log are usually unrelated noise.
- Wrong realm name or case commonly yields HTTP 404 from the Keycloak Admin API.

## Root cause

`rhbk_client` calls the Keycloak Admin API for the realm named in generated vars
(for example `minio_keycloak_realm` / `rhbk_realm`). If that realm does not exist
(exact case), client create/update fails. Sensitive task output stays hidden because:

```yaml
no_log: "{{ rhbk_no_log | default(true) }}"
```

`-e no_log=false` does **not** override that task-level setting.

## Resolution

1. Prefer read-only checks: confirm Keycloak hostname, realm existence and case,
   client id, generated `minio_keycloak_realm`, `rhbk_realm`, and MinIO OIDC issuer
   under bootstrap `group_vars/all/<env>/` (`vars_minio.yml`, `vars_rhbk.yml`,
   `infra_config_vars.yml`).
2. For self-signed or privately issued Keycloak certificates, use Preflight Init
   **MinIO → Keycloak / OIDC → Skip Keycloak TLS certificate verification**
   (default on for new configs). Checked stores `keycloak_verify_ssl: false` and
   generates `rhbk_verify_ssl: false` in `vars_minio.yml` for the MinIO OIDC
   playbook only — not a global TLS disable.
3. Fix realm / hostname / issuer in Preflight or generated vars, then rerun the
   failed MinIO OIDC playbook. Rerun is generally idempotent for client create/update.
4. For a controlled lab diagnostic only, reveal the task error with the
   **source-backed** override:

```text
ansible-playbook <playbook>.yml ... -e rhbk_no_log=false
```

Do **not** use a generic `no_log` extra var. Do **not** delete MinIO, its PVC, or
reinstall Keycloak for a client-create failure.

Security: `rhbk_no_log=false` can expose passwords, tokens, and client secrets.
Do not recommend casually for shared or production Controllers. Never paste
unredacted debug output.

Fix type: wrong realm/hostname is configuration-only. A collection bug needs a
collection rebuild; UI-only labels need a UI rebuild.

## Simpler

MinIO OIDC creates a Keycloak client in the realm your vars name. If the realm is
wrong (for example vars say `myrealm` but Keycloak has `Dev`), the create fails and
`no_log` hides the detail. Check realm and issuer first. Only for a lab debug run,
use `-e rhbk_no_log=false` — never a plain `no_log` extra var.

## Discovery

```text
grep -nE 'minio_keycloak_realm|rhbk_realm|issuer|keycloak' group_vars/all/*/*.yml
```

Confirm the realm string exists on Keycloak with the same case. Confirm the
failing task is `Create or update Keycloak client` under `rhbk_client`, not a
MinIO Service recovery message.

## Verification

After correcting realm/issuer (or after a single lab run with
`rhbk_no_log=false` to read the HTTP error), rerun only the failed MinIO OIDC
playbook. Client create/update should succeed without deleting MinIO or Keycloak.

Status resolved: this entry is the documented procedure (including the existing
`rhbk_no_log` override). Cluster confirmation of a specific lab fix is separate.

## Sources

- infra.automation_development_office/roles/rhbk_client
- docs/troubleshooting/ansible-no-log-overrides.md
