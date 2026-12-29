---
id: gitlab-object-storage-required
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitlab, object storage, s3, minio, bucket, chart 10, chart 9, stopped before creating gitlab dependencies, gitlab-artifacts, gitlab_install_object_storage_mode, gitlab_install_object_storage_endpoint, needs object storage, dedicated or external, does not replace s3, gitlab object storage bucket check failed, storage class
---

# GitLab install needs existing S3-compatible object storage

## Problem

A new OpenShift GitLab install needs object storage from an existing S3-compatible service. The run stopped before GitLab was installed, or Step 4 showed **Attention Needed**.

## Symptoms

- Step 4 → GitLab lists **S3 endpoint URL**, **S3 access key**, or **S3 secret key** as missing.
- The job fails with `GitLab chart 10.x needs object storage from an existing S3-compatible service.`
- The job fails with `ADO stopped before creating GitLab dependencies.`
- The job fails with `GitLab object storage bucket check failed`.
- Older releases failed with `Set gitlab_install_object_storage_mode to dedicated or external.`

## Root cause

Chart 10.x does not include object storage. Upstream chart 9.x supports bundled MinIO. ADO supports only external S3 storage for new installs and disables the bundled MinIO because its images are no longer published. A persistent volume StorageClass, such as NFS or block storage, does not replace S3. The GitLab component only consumes object storage. It no longer deploys a dedicated MinIO service.

## Resolution

1. Make sure an S3-compatible service is running and reachable from the cluster. GitLab only consumes object storage and does not deploy a service.
2. Open Step 4 → GitLab → **Object storage**. If the chart is unresolved, expand **Enter S3 settings now**.
3. Enter the S3 endpoint URL, region, access key, and secret key.
4. Open **Buckets and connection options** to rename buckets or change TLS verification and path-style addressing.
5. Select **Test Connection**. This check is read-only.
6. Create any missing buckets, or select **Allow ADO to create missing buckets**.
7. Re-run bootstrap. Using AAP and Without AAP run the same `gitlab_install` role. The operator installed by the failed run is kept.

For a GitLab that is already installed, select **Keep the object storage of an already installed GitLab**. ADO keeps its endpoint, credentials, buckets, and data. MinIO resources created by older GitLab installs are left running. Changing the endpoint or bucket names of an installed GitLab requires a manual migration.

Turning off TLS verification affects only Test Connection, the bucket check, and backups. GitLab and its registry always verify S3 certificates at runtime, so a passing test with verification off does not prove GitLab can connect.

## Discovery

```bash
oc logs job/gitlab-bucket-ensure -n gitlab-system
```

## Verification

**Test Connection** reports that all buckets are accessible, and the GitLab job reports the S3 endpoint it will use.

Source tests cover generation, validation, and the read-only connection test. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/plugins/filter/gitlab_install.py`
- `ado/roles/gitlab_install/tasks/resolve-gitlab-object-storage.yml`
- `ado/roles/gitlab_install/tasks/configure-gitlab-object-storage.yml`
- `ado/roles/gitlab_install/tasks/ensure-gitlab-buckets.yml`
- `ado-preflight-redesign/src/gitlabS3ConnectionTest.mjs`
