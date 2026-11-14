---
id: minio-oidc-deployment-merge-patch
component: MinIO
status: source-fixed
keywords: MinIO, OIDC, Deployment, merge_type, merge, containers, invalid,
  spec.template, envFrom, minio-oidc, Configure MinIO OIDC,
  ado-minio-deploy-oidc, kubernetes.core.k8s
---

# MinIO OIDC Deployment patch invalidates the MinIO Deployment

## Problem

`ADO | Configure MinIO OIDC` (or the MinIO OIDC JT) fails while patching the
MinIO Deployment. Kubernetes rejects the object with a Deployment validation
error under `spec.template`. MinIO itself may already be installed and healthy.

## Symptoms

- Error text like:
  `Deployment.apps "minio" is invalid: spec.template...`
- Failing task near: `Patch MinIO Deployment with OIDC envFrom` (older
  collection) or `Apply MinIO Deployment OIDC patch`.
- Missing image, ports, volume mounts, probes, or resources on the patched
  container definition in the API error detail.
- PVC and MinIO data are usually still present; only the OIDC patch step fails.

## Root cause

Older `ocp_minio` used `kubernetes.core.k8s` with `merge_type: merge` and a
**partial** container (name + `envFrom` / `env` only). JSON merge patch
**replaces** the `containers` array instead of merging containers by name, so
Kubernetes can receive a MinIO container without its existing image, mounts,
probes, resources, or sibling containers.

## Resolution

1. Use a collection build that patches from the **live** Deployment (full object)
   and only adds `minio-oidc` to `envFrom`, updates
   `MINIO_BROWSER_REDIRECT_URL`, and sets annotation `ado.infra/minio-oidc`.
2. Rebuild/replace the baked `infra-ado-*.tar.gz` (or
   `infra-automation_development_office-*.tar.gz`) used by Preflight, then
   redeploy Preflight if needed.
3. Rerun **only** Configure MinIO OIDC / the MinIO OIDC JT.
4. Do **not** delete MinIO, recreate the PVC, or reinstall MinIO for this error.

Fix type: collection source. Requires a new tarball before runtime testing.

## Simpler

OIDC used an unsafe JSON merge that wiped the MinIO container definition.
Fixed collections patch the live Deployment safely. Rebuild the collection
tarball, then rerun Configure MinIO OIDC only — leave storage alone.

## Discovery

```text
# In the collection / role:
grep -n 'merge_type: merge' roles/ocp_minio/tasks/configure-minio-oidc.yml
# Fixed builds call files/minio_oidc_deployment_patch.py and apply a full definition.
```

## Verification

```text
# After a fixed collection run, the Deployment should still show the MinIO image
# and volume mounts, plus envFrom secretRef minio-oidc and annotation
# ado.infra/minio-oidc=enabled on the pod template.
```

## Status

`source-fixed` — unit-tested in
`tests/unit/roles/test_minio_oidc_deployment_patch.py`. Mark `resolved` after a
lab rerun of Configure MinIO OIDC succeeds with the rebuilt tarball.
