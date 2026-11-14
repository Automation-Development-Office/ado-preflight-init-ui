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

Git TLS is controlled only by `git.skip_tls_verify` (Advanced Git Settings → Skip TLS certificate verification). Contoller/AAP TLS is a separate flag (`aap.skip_tls_verify`). An imported preflight file that omitted `git.skip_tls_verify` still skips Git TLS until the operator unchecks the box and saves an explicit `false`.

## Resolution

1. Open wizard **Step 2 → Advanced Git Settings**.
2. For a lab Git host with a homemade certificate, leave **Skip TLS certificate verification** checked so clone/push use `http.sslVerify=false` / `GIT_SSL_NO_VERIFY=true`.
3. For production, uncheck Skip TLS, trust the Git CA on the pod/EE, regenerate, and re-run bootstrap.
4. Do not confuse this with Contoller API TLS or Keycloak TLS checkboxes.

## Simpler

Git certificate trust is one checkbox on Advanced Git Settings. Contoller and Keycloak have their own TLS switches.

## Discovery

```text
# In the preflight / bootstrap workspace, confirm effective Git TLS
git config --get http.sslVerify || true
env | grep -E 'GIT_SSL_NO_VERIFY|REQUESTS_CA_BUNDLE' || true
```

## Verification

With Skip TLS off and a trusted CA, clone/fetch succeeds without `GIT_SSL_NO_VERIFY`. With Skip TLS on (lab only), clone succeeds against the self-signed host and Git Diagnostics shows TLS skip on.

Status resolved: this is the documented procedure for Git TLS vs Contoller TLS in Preflight.
