---
id: gitlab-s3-replacement
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: replacing gitlab object storage, configure different object storage, s3 migration required, s3 replacement not authorized, replacement object storage, gitlab_install_object_storage_replacement, gitlab-minio, administrator must migrate the object storage
---

# Replacing GitLab object storage on an incomplete installation

## Problem

An installed GitLab points at the wrong or an unavailable S3 endpoint, and you want to use different object storage.

## Symptoms

- Preflight shows `S3 migration required` or `S3 replacement not authorized`.
- The job fails with `Replacing GitLab object storage is not allowed.`
- The job fails with `Replacement object storage was entered but not authorized.`
- The job fails with `An administrator must migrate the object storage outside ADO.`

## Root cause

Switching S3 storage on a GitLab that holds data would disconnect that data. A `Preparing` phase alone does not prove the installation is empty. ADO allows replacement only when GitLab is `Preparing`, has no recorded `status.version`, uses the in-namespace database created with it, and the namespace has no GitLab application workloads or repository volumes.

## Resolution

1. Open Step 4 → GitLab → **Object storage** and select **Configure different object storage**.
2. Enter the new S3 settings and select **Test Connection**.
3. If Preflight shows **Verified unused installation**, select **Authorize replacing the installed object storage** (`gitlab_install_object_storage_replacement: replace`) and rerun.
4. Otherwise, have an administrator migrate the storage outside ADO, or clear **Configure different object storage** to keep the installed storage.

## Discovery

```bash
oc get gitlab gitlab -n gitlab-system -o jsonpath='{.status}'
oc get deployments,statefulsets,jobs,pods,pvc -n gitlab-system
```

## Verification

After a replacement, the GitLab resource references new Secrets such as `gitlab-object-storage-<suffix>`. The previous Secrets and data remain.

Source tests cover the form and a simulated cluster. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/plugins/filter/gitlab_install.py`
- `ado/roles/gitlab_install/tasks/resolve-gitlab-object-storage.yml`
- `ado-preflight-redesign/src/gitlabExistingStorage.mjs`
