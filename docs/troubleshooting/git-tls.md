---
id: tls-001
component: AAP Controller project sync / Git TLS
status: resolved
keywords: TLS-001, git-tls, GIT_SSL_NO_VERIFY, AWX_TASK_ENV, Git SSL, GitLab certificate, GitLab project sync self-signed certificate, GitHub Enterprise certificate, Project sync failed, Controller project synchronization, git ls-remote, self-signed certificate in certificate chain, unable to get local issuer certificate, Preflight Git works but AAP Git fails, SSL certificate problem, controller_skip_tls_verify, Skip Preflight Git TLS, Allow Controller-wide Git TLS bypass, project sync, Contoller Git TLS, project sync self-signed
---

# TLS-001 — AAP Controller Git project synchronization fails

## Problem

ADO Preflight successfully clones the Git repository and generates the bootstrap configuration, but AAP Controller cannot synchronize the generated project.

This commonly occurs when GitLab, GitHub Enterprise, or another internal SCM provider uses a certificate signed by a private or self-signed certificate authority.

## Symptoms

- `SSL certificate problem: self-signed certificate in certificate chain`
- `fatal: unable to access 'https://gitlab.example.com/bootstrap.git/': SSL certificate problem: unable to get local issuer certificate`
- AAP 2.5+ project sync fails with actionable project sync guidance
- `Project synchronization failed`
- `git ls-remote failed`
- Preflight Git clone/push succeeded, but Controller project sync fails with the same certificate wording

## Error text

```text
SSL certificate problem: self-signed certificate in certificate chain
fatal: unable to access 'https://gitlab.example.com/bootstrap.git/':
SSL certificate problem: unable to get local issuer certificate
Project synchronization failed
git ls-remote failed
```

## Root cause

Preflight Git TLS verification and AAP Controller Git TLS verification are **independent**.

| Control | Preflight field / UI | Scope |
|---------|----------------------|-------|
| Preflight Git TLS | `git.skip_tls_verify` — **Skip Preflight Git TLS certificate verification** (Step 2 → Advanced Git Settings → Connection Security) | Preflight clone/push only |
| Controller Git TLS | `git.controller_skip_tls_verify` — **Allow Controller-wide Git TLS bypass (project sync)** (same Connection Security section; Using AAP) | Contoller `AWX_TASK_ENV.GIT_SSL_NO_VERIFY` for project updates and jobs — Contoller-wide |
| AAP API TLS | `aap.skip_tls_verify` — **Skip TLS certificate verification for self-signed certificates** (Configure AAP → General) | Contoller API calls from Preflight/bootstrap only |
| Galaxy TLS | `aap.ignore_galaxy_cert` | Collection / Galaxy installs — see TLS-002 |

Disabling Git TLS verification in Preflight allows Preflight to clone and push. It does **not** configure the environment used by AAP Controller project synchronization.

Disabling TLS verification for the AAP API does **not** disable certificate verification for Controller Git operations.

See also [Independent TLS verification layers](tls-layers.md).

## Affected environments

- Disconnected or air-gapped labs with internal CAs
- GitLab / GitHub Enterprise / other SCM with private or self-signed certificates
- AAP 2.5+ Controller (Gateway settings UI and `/api/controller/v2/settings/jobs/`)

## Discovery

1. Confirm Preflight successfully cloned the repository (Git Tools / bootstrap workspace).
2. In AAP: **Automation Execution → Projects** → open the affected project.
3. Review the failed project synchronization output.
4. Look for certificate verification or `git ls-remote` errors.
5. Confirm the Git repository certificate is trusted by the environment that performs project synchronization (Controller job / EE environment), not only the Preflight container or an administrator workstation.

```text
# In the Preflight / bootstrap workspace (Preflight side only)
git config --get http.sslVerify || true
env | grep -E 'GIT_SSL_NO_VERIFY|REQUESTS_CA_BUNDLE' || true
```

Do not raise `aap.project_sync_timeout` for certificate errors.

## Resolution

### Recommended secure resolution

Configure the internal CA certificate chain in the AAP deployment using the supported certificate trust mechanism for the installed AAP version and deployment type (for operator-managed AAP, prefer the documented custom CA / `bundle_cacert_secret` path for that release).

Ensure the CA is trusted by the **project synchronization runtime**, not only the Preflight container.

### Alternative resolution — DEV and disconnected labs

**Prefer CA trust.** The following weakens Git HTTPS verification Contoller-wide.

**Option A — Preflight (opt-in, reviewed):**

1. Open **Step 2 → Advanced Git Settings → Connection Security**.
2. Enable **Allow Controller-wide Git TLS bypass (project sync)** (`git.controller_skip_tls_verify`).
3. Confirm Review shows Contoller-wide `AWX_TASK_ENV` / `GIT_SSL_NO_VERIFY` before Run Bootstrap.
4. Bootstrap merges `GIT_SSL_NO_VERIFY=true` into existing Contoller `AWX_TASK_ENV` (other keys preserved).

**Option B — Contoller UI (lab):**

1. Navigate to **AAP → Settings → Automation Execution → Jobs → Extra Environment Variables**.
2. Merge into the existing JSON (do not replace other keys):

```json
{
  "HOME": "/var/lib/awx",
  "GIT_SSL_NO_VERIFY": "true"
}
```

Underlying Contoller setting: `AWX_TASK_ENV`.

For AAP 2.5 and newer through Gateway, Contoller jobs settings are generally at:

```text
/api/controller/v2/settings/jobs/
```

Do **not** place `GIT_SSL_NO_VERIFY` in Galaxy Commands or Galaxy environment settings.

Do **not** confuse this with **Ignore Galaxy/Hub TLS certificate verification** (TLS-002) or OpenShift registry trust (TLS-003).

## Preflight configuration

| Setting | UI location | Field | Effect |
|---------|-------------|-------|--------|
| Skip Preflight Git TLS certificate verification | Step 2 → Advanced Git Settings → Connection Security | `git.skip_tls_verify` | Preflight clone/push only |
| Allow Controller-wide Git TLS bypass (project sync) | Same section (Using AAP) | `git.controller_skip_tls_verify` | Contoller `AWX_TASK_ENV.GIT_SSL_NO_VERIFY` (opt-in, default off) |
| Skip TLS for AAP API | Configure AAP → General | `aap.skip_tls_verify` | Contoller API from Preflight only |

Legacy imports that omit `git.controller_skip_tls_verify` leave Contoller Git TLS **enabled**. Preflight Git skip never authorizes Contoller-wide bypass.

## Verification

1. Save Contoller settings (or complete a bootstrap that applies the Preflight Contoller Git TLS opt-in).
2. Synchronize the affected project again.
3. Confirm project synchronization completes successfully.
4. Confirm the project references the intended Git branch and revision.

## Security considerations

`GIT_SSL_NO_VERIFY` disables Git HTTPS certificate verification for processes that receive that environment variable. It can affect **multiple** Contoller projects. Do not enable it by default in production. Prefer installing the trusted CA certificate.

The ADO Assistant documents this procedure. It does **not** apply Contoller or OpenShift security configuration changes.

## Simpler

Preflight can talk to Git while Contoller cannot, because they use different TLS settings. Trust the Git CA on Contoller, or (lab only) enable Contoller-wide Git TLS bypass. Skipping Preflight Git TLS or AAP API TLS does not fix Contoller project sync.

## Related

- [Independent TLS verification layers](tls-layers.md)
- [TLS-002 — Galaxy / Hub SSL during project sync](tls-002-galaxy-ssl.md)
- [Controller SCM credential](controller-scm-credential.md)
- [Preflight Controller playbook SCM](preflight-controller-playbook-scm.md)
