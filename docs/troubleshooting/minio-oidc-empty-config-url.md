---
id: minio-oidc-empty-config-url
component: MinIO
status: source-fixed
keywords: MinIO, OIDC, CONFIG_URL, MINIO_IDENTITY_OPENID_CONFIG_URL, empty,
  unexpected scheme found, openid-configuration, discovery, Keycloak, Secret,
  minio-oidc, Console 503, Configure MinIO OIDC
---

# MinIO OIDC Secret has empty CONFIG_URL (unexpected scheme found)

## Problem

MinIO is installed and the Deployment/PVC look healthy, but the console Route
returns HTTP 503 and MinIO logs repeatedly show:

`Unable to initialize OpenID: unexpected scheme found`

Secret `minio/minio-oidc` (or `<namespace>/minio-oidc`) has
`MINIO_IDENTITY_OPENID_CONFIG_URL` set to an empty string. The Keycloak
discovery endpoint itself may return HTTP 200 when called directly.

## Symptoms

- `MINIO_IDENTITY_OPENID_CONFIG_URL=""` in Secret `minio-oidc`
- MinIO logs: `Unable to initialize OpenID: unexpected scheme found`
- MinIO Console Route HTTP 503 while Deployment is 1/1 Available and PVC Bound
- Expected discovery URL works, for example:
  `https://keycloak.<apps_domain>/realms/<realm>/.well-known/openid-configuration`

## Root cause

Role defaults set `minio_oidc_config_url: ""`. Ansible `| default(fallback)`
**without** the boolean `true` keeps a defined empty string, so the Secret was
written with a blank discovery URL even when `minio_oidc_issuer` or Keycloak
hostname/realm were present. Bootstrap also did not always emit
`minio_oidc_config_url` into `vars_minio.yml`.

## Resolution

1. Use a collection build that resolves discovery URL with empty-string treated
   as unset (prefer explicit `minio_oidc_config_url`, else issuer, else
   `https://<keycloak-host>/realms/<realm>/.well-known/openid-configuration`).
2. Confirm Preflight / `vars_minio.yml` has Keycloak hostname + realm (or an
   explicit discovery URL). Export should include `oidc_config_url` /
   `oidc_issuer` when OIDC is enabled.
3. Rebuild/replace the baked collection tarball used by Preflight, redeploy if
   needed, then rerun **only** Configure MinIO OIDC (or the MinIO OIDC JT).
4. Do **not** delete the MinIO PVC or reinstall MinIO for an empty CONFIG_URL.

Fix type: collection + Preflight Init source. Requires a new tarball before
runtime testing.

## Simpler

The OpenID discovery URL was left blank because an empty default overrode the
real Keycloak host/realm. Fixed builds derive
`…/realms/<realm>/.well-known/openid-configuration` and refuse to write an
empty Secret value. Rebuild the collection, then rerun Configure MinIO OIDC.

## Discovery

```text
# Secret (redact other keys if sharing):
oc -n minio get secret minio-oidc -o jsonpath='{.data.MINIO_IDENTITY_OPENID_CONFIG_URL}' | base64 -d; echo

# Bootstrap vars:
grep -nE 'minio_oidc_config_url|minio_oidc_issuer|minio_keycloak_' group_vars/all/*/*.yml
```

## Verification

```text
# After a fixed run, CONFIG_URL must be a full https discovery URL and MinIO
# OpenID init errors for "unexpected scheme" should stop.
```

## Status

`source-fixed` — unit-tested in role and overlay/preflight helpers. Mark
`resolved` after a lab rerun of Configure MinIO OIDC with the rebuilt tarball.
