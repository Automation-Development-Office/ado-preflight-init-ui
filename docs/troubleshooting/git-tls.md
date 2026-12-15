---
id: git-tls
component: infra.automation_development_office.bootstrap_generate_playbook_repo
status: resolved
keywords: git tls, git.skip_tls_verify, sslVerify, GIT_SSL_NO_VERIFY, certificate, self-signed, clone, fetch, push, skip tls verification
---

# Git TLS verification for bootstrap clone and push

## Problem

Bootstrap Git clone, fetch, or push fails against a Git host that uses a self-signed or privately signed certificate, or TLS verification was turned off accidentally for a production host.

## Symptoms

- `SSL certificate problem` / `unable to get local issuer certificate` during clone or push
- `GIT_SSL_NO_VERIFY` unexpectedly set in the pod
- Contoller still verifies its own API TLS while Git fails (or the reverse)

## Root cause

Four TLS controls are independent:

| Control | Field | Scope |
|---------|-------|-------|
| Preflight Git TLS | `git.skip_tls_verify` | Preflight clone/push only (lab default: on) |
| Controller Git TLS | `git.controller_skip_tls_verify` | Contoller `AWX_TASK_ENV.GIT_SSL_NO_VERIFY` (default: off; opt-in) |
| AAP API TLS | `aap.skip_tls_verify` | Contoller API calls from Preflight/bootstrap |
| Galaxy TLS | `aap.ignore_galaxy_cert` | Collection retrieval |

Preflight Git skip TLS never authorizes Controller-wide bypass. An imported file that omitted `git.skip_tls_verify` still skips Preflight Git TLS until the operator saves an explicit `false`. Legacy imports always leave `git.controller_skip_tls_verify` false.

## Resolution

1. Open wizard **Step 2 → Advanced Git Settings → Connection Security**.
2. For Preflight clone/push against a lab Git host with a homemade certificate, leave **Skip Preflight Git TLS** checked.
3. If Contoller project sync fails with `SSL certificate problem: self-signed certificate in certificate chain` while Preflight clone succeeded: prefer trusting the Git CA on Contoller (`bundle_cacert_secret`). Lab-only: enable **Allow Controller-wide Git TLS bypass** (review shows Contoller-wide `AWX_TASK_ENV`), then re-run.
4. Do not raise `aap.project_sync_timeout` for certificate errors.
5. Do not confuse these with Contoller API TLS or Keycloak TLS checkboxes.

## Simpler

Preflight Git TLS and Contoller project-sync Git TLS are separate checkboxes. Contoller bypass is opt-in, Contoller-wide, and defaults off.

## Discovery

```text
# In the preflight / bootstrap workspace, confirm effective Git TLS
git config --get http.sslVerify || true
env | grep -E 'GIT_SSL_NO_VERIFY|REQUESTS_CA_BUNDLE' || true
```

## Verification

With Skip TLS off and a trusted CA, clone/fetch succeeds without `GIT_SSL_NO_VERIFY`. With Skip TLS on (lab only), clone succeeds against the self-signed host and Git Diagnostics shows TLS skip on.

Status resolved: this is the documented procedure for Git TLS vs Contoller TLS in Preflight.
