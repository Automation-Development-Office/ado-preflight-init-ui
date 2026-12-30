---
id: gitlab-gitaly-storage
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitaly storage, gitaly on nfs, gitaly storage unsupported, not supported for gitaly, existing gitaly volume, repo-data-gitlab-gitaly-0, gitlab_install_storage_class, gitlab nfs, allow nfs for gitaly, nfs for gitaly, allow_unsupported_nfs, gitlab_install_allow_unsupported_nfs
---

# Gitaly storage class is unsupported or conflicts with an existing volume

## Problem

Preflight warns about the Gitaly storage class, or the GitLab job stops before creating dependencies.

## Symptoms

- Preflight shows `Gitaly storage unsupported`, reports `Unsupported Gitaly storage`, or marks a class as not supported for Gitaly.
- The job fails with `GitLab does not support Gitaly on NFS.`
- With the override on, the job output reports `Using NFS StorageClass <name> (<provisioner>) for Gitaly because gitlab_install_allow_unsupported_nfs is enabled.`
- The job fails with `Existing Gitaly volume repo-data-gitlab-gitaly-0 uses StorageClass <name>`.

## Root cause

Gitaly stores Git repositories and needs block storage or another filesystem with reliable POSIX file locking. GitLab does not support Gitaly on NFS. ADO recognizes NFS by the StorageClass provisioner and refuses it by default. An existing Gitaly volume cannot change its StorageClass.

## Resolution

1. In **Gitaly storage class**, choose a block storage class. The ADO variable is `gitlab_install_storage_class`.
2. If the cluster offers only NFS, ask a cluster administrator to provide suitable storage. ADO does not provision storage for GitLab.
3. To keep PostgreSQL or Redis on another class, including NFS, set **PostgreSQL storage class** and **Redis storage class** under **Advanced Configuration**. Other components can still use NFS.
4. If a Gitaly volume already exists, keep its class or clear the field. Moving repository data is a manual migration outside ADO.
5. Supported alternatives to NFS are block-backed StorageClasses, such as OpenShift Data Foundation Ceph RBD, LVM Storage, or your cloud provider's block storage.
6. For non-critical testing only, select **Allow NFS for Gitaly** directly below **Gitaly storage class**. The **?** icon beside it explains the risk. It is off by default. In the preflight JSON this is `component_config.gitlab.allow_unsupported_nfs`, and the ADO variable is `gitlab_install_allow_unsupported_nfs: true`.

With the override on, NFS no longer holds up readiness and ADO continues with the selected class. Gitaly keeps a persistent `ReadWriteOnce` volume, and Using AAP and Without AAP behave the same. GitLab still does not support this configuration. Repository operations may be slow, file locking may be unreliable, and repository data may be damaged or lost. Other validation still applies. Keep the override on for reruns.

## Discovery

```bash
oc get storageclass
oc get pvc repo-data-gitlab-gitaly-0 -n gitlab-system
```

## Verification

The Gitaly storage warning clears in Preflight and the job passes the storage check. With the override on, the job output names `gitlab_install_allow_unsupported_nfs`. After installation, PVC `repo-data-gitlab-gitaly-0` shows the chosen class.

Source tests cover discovery, the form, Helm rendering of charts 9.x and 10.x, and a simulated cluster. Gitaly on NFS has not been verified on a live cluster. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/plugins/filter/gitlab_install.py`
- `ado/roles/gitlab_install/tasks/resolve-gitlab-install-contract.yml`
- `ado-preflight-redesign/src/gitlabGitalyStorage.mjs`
