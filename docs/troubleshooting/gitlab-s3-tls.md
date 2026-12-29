---
id: gitlab-s3-tls
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: s3 certificate, s3 ca certificate, self-signed s3, trusted s3 ca certificate, skip certificate verification, rails and workhorse, gitlab-s3-ca, gitlab_install_object_storage_ca_cert, gitlab_install_object_storage_tls_verify, customcas, skipverify
---

# GitLab S3 certificate verification and private CA certificates

## Problem

The S3 service for GitLab uses a private or self-signed certificate, or GitLab cannot reach S3 after certificate verification was skipped.

## Symptoms

- Preflight shows `GitLab object storage (Rails and Workhorse) cannot skip certificate verification and still checks the S3 certificate.`
- The job reports `GitLab object storage (Rails and Workhorse) has no supported way to skip certificate verification and still verifies the S3 certificate.`
- **Test Connection** cannot reach an HTTPS S3 endpoint and suggests adding a CA under **Trusted S3 CA certificate**.

## Root cause

Charts 9.x and 10.x can skip S3 certificate verification for the registry (`skipverify`) and backups (`check_ssl_certificate`). GitLab object storage in Rails and Workhorse has no supported skip option. The supported approach is to trust the issuing CA through `global.certificates.customCAs`.

## Resolution

1. Open Step 4 → GitLab → **Object storage** and clear **Skip TLS certificate verification**.
2. Under **Trusted S3 CA certificate**, paste or upload the public PEM certificate of the CA that issued the S3 certificate. The ADO variable is `gitlab_install_object_storage_ca_cert`.
3. Select **Test Connection**, then rerun. ADO stores the certificate in ConfigMap `gitlab-s3-ca` and GitLab trusts it for outbound connections.

Skipping verification (`gitlab_install_object_storage_tls_verify: false`) keeps HTTPS and applies to Test Connection, the bucket check, the registry, and backups. For an installed GitLab it applies only to the connection checks, because ADO does not rewrite installed connection Secrets. Neither setting changes OpenShift API or GitLab Route TLS. Users who download directly from S3 must also trust the CA.

## Discovery

```bash
oc get configmap gitlab-s3-ca -n gitlab-system
```

## Verification

**Test Connection** succeeds with verification enabled. After the job, the GitLab resource lists `gitlab-s3-ca` under `global.certificates.customCAs`.

Source tests cover the connection checks, generated configuration, and chart rendering. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/plugins/filter/gitlab_install.py`
- `ado/roles/gitlab_install/files/ensure_gitlab_buckets.py`
- `ado/roles/gitlab_install/tasks/configure-gitlab-object-storage.yml`
- `ado-preflight-redesign/src/gitlabS3ConnectionTest.mjs`
