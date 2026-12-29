---
id: gitlab-object-storage-required
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitlab, object storage, s3, minio, dedicated, external, bucket, chart 10, gitlab-artifacts, gitlab_install_object_storage_mode, needs object storage, dedicated or external
---

# GitLab install stopped because object storage was not chosen

## Problem

A new OpenShift GitLab install using chart 10 needs S3-compatible object storage. The run stopped before GitLab became ready, or Step 4 showed **Attention Needed**.

## Symptoms

- Step 4 → GitLab lists **Object storage** as missing.
- The job fails with a message that chart 10 needs `gitlab_install_object_storage_mode` set to `dedicated` or `external`.
- GitLab later reports missing buckets such as `gitlab-artifacts`, `git-lfs`, or `gitlab-uploads`.

## Root cause

Chart 10 does not include in-chart MinIO. ADO previously created ephemeral object storage and did not create the buckets GitLab requires. A new install now requires an explicit choice:

- **Deploy dedicated object storage** creates a persistent MinIO-compatible service in the GitLab namespace and creates the required buckets.
- **Use existing S3-compatible storage** uses the endpoint and keys you provide. An existing MinIO service is this option, not a third install mode. Bucket creation on existing storage happens only when **Create missing buckets** is selected.

## Resolution

1. Open Step 4 → GitLab → Install GitLab.
2. Choose object storage.
3. For existing S3, enter the endpoint, access key, and secret key. Use **Fill from selected MinIO component** only to copy values from a MinIO component already selected in this run.
4. Re-run bootstrap. Using AAP and Without AAP use the same `gitlab_install` role.

Existing GitLab installs keep their current object storage. ADO does not migrate object storage automatically.

## Discovery

```text
Chart 10.7.0 needs object storage.
Set gitlab_install_object_storage_mode to dedicated or external.
```

In Preflight, the compact GitLab form shows **Object storage** above Advanced Configuration.

## Verification

Source tests cover dedicated and external overlay mapping, generated chart values that require buckets, and bucket-helper behavior. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/roles/gitlab_install/tasks/provision-gitlab-object-storage.yml`
- `ado/roles/gitlab_install/tasks/ensure-gitlab-buckets.yml`
- `ado-preflight-redesign/src/App.jsx`
