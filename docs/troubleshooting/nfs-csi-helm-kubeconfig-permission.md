---
id: nfs-csi-helm-kubeconfig-permission
component: infra.automation_development_office.ocp_nfs_storage
status: source-fixed
keywords: nfs, helm, kubeconfig, permission denied, csi-driver-nfs, KUBECONFIG, HELM_KUBEAPISERVER
---

# NFS CSI Helm fails on `/tmp/kube/config` permission denied

## Component

`infra.automation_development_office.ocp_nfs_storage` (Configure OpenShift → NFS CSI)

## Symptoms

- Console banner / htpasswd steps succeed.
- NFS CSI fails on `Install csi-driver-nfs with Helm`.
- Error includes:
  `open /tmp/kube/config: permission denied`
- Helm command shown is `helm list ... --filter csi-driver-nfs`.

## Root cause

`kubernetes.core.k8s` uses OpenShift `host` + `token` from vault / preflight JSON.

`kubernetes.core.helm` shells out to the `helm` CLI. It maps host/token to
`HELM_KUBEAPISERVER` / `HELM_KUBETOKEN` but does **not** clear ambient
`KUBECONFIG`. Preflight `restart_pod.sh` used to export
`KUBECONFIG=/tmp/kube/config` from a host bind-mount that is often unreadable
under rootless Podman. Helm opens that path first and fails before using the
API token.

## Resolution

1. Collection: `ocp_nfs_storage` materializes a temporary kubeconfig from
   host + token and forces `KUBECONFIG` for Helm tasks
   (`roles/ocp_nfs_storage/tasks/prepare_kubeconfig.yml`).
2. Preflight Init: `restart_pod.sh` still mounts `~/.kube/config` at
   `/tmp/kube/config` for tools that pass an explicit path, but no longer
   exports `KUBECONFIG` into the container environment.

Rebuild the ADO collection tarball into Preflight `collections/`, then
restart Preflight Init (8099) and re-run Configure OpenShift.

## Discovery

```bash
# In the Configure OpenShift / NFS CSI log:
rg 'permission denied|/tmp/kube/config|helm list' ~/Downloads/ado-preflight-*.log
```

## Verification

Re-run NFS CSI after redeploy. Helm should not reference `/tmp/kube/config`.
Driver install / StorageClass steps should proceed with the OpenShift API
credentials from the form.

## Status

source-fixed
