---
id: gitlab-gitaly-storage
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitaly storage, gitaly on nfs, gitaly storage unsupported, not supported for gitaly, existing gitaly volume, repo-data-gitlab-gitaly-0, gitlab_install_storage_class, gitlab nfs
---

# Gitaly storage class is unsupported or conflicts with an existing volume

## Problem

Preflight warns about the Gitaly storage class, or the GitLab job stops before creating dependencies.

## Symptoms

- Preflight shows `Gitaly storage unsupported`, reports `Unsupported Gitaly storage`, or marks a class as not supported for Gitaly.
- The job fails with `GitLab does not support Gitaly on NFS.`
- The job fails with `Existing Gitaly volume repo-data-gitlab-gitaly-0 uses StorageClass <name>`.

## Root cause

Gitaly stores Git repositories and needs block storage or another filesystem with reliable POSIX file locking. GitLab does not support Gitaly on NFS. ADO recognizes NFS by the StorageClass provisioner. An existing Gitaly volume cannot change its StorageClass.

## Resolution

1. In **Gitaly storage class**, choose a block storage class. The ADO variable is `gitlab_install_storage_class`.
2. If the cluster offers only NFS, ask a cluster administrator to provide suitable storage. ADO does not provision storage for GitLab.
3. To keep PostgreSQL or Redis on another class, including NFS, set **PostgreSQL storage class** and **Redis storage class** under **Advanced Configuration**. Other components can still use NFS.
4. If a Gitaly volume already exists, keep its class or clear the field. Moving repository data is a manual migration outside ADO.

## Discovery

```bash
oc get storageclass
oc get pvc repo-data-gitlab-gitaly-0 -n gitlab-system
```

## Verification

The Gitaly storage warning clears in Preflight and the job passes the storage check. After installation, PVC `repo-data-gitlab-gitaly-0` shows the chosen class.

Source tests cover discovery, the form, and a simulated cluster. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/plugins/filter/gitlab_install.py`
- `ado/roles/gitlab_install/tasks/resolve-gitlab-install-contract.yml`
- `ado-preflight-redesign/src/gitlabGitalyStorage.mjs`
