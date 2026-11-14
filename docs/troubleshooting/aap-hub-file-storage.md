---
component: install-aap-hub-file
keywords: automation hub pvc, hub file storage, hub rwx, nfs-csi hub, file_storage_storage_class, hub storage class inherit, hub override storage
status: resolved
---

# Automation Hub file storage (Install AAP)

**Component:** Install AAP → Automation Hub → Storage  
**Status:** resolved (documented procedure)  
**Applies to:** AAP Operator 2.5+ platform CR (`AnsibleAutomationPlatform`), ADO `install_aap` → `infra.aap_utilities.aap_ocp_install`

## Default behavior

When Automation Hub is selected for install, Preflight Init defaults to:

| Field | Default |
|-------|---------|
| Storage backend | File storage (PVC) |
| Override default Storage Class | unchecked |
| StorageClass | Inherited from General (same class as Controller defaults) |
| Hub PVC size | `20Gi` |
| S3/MinIO | Available, never auto-selected |

S3 is used only when the operator chooses it in the form or imports a saved configuration with `hub_storage_type: S3`. Discovering NFS or another likely-RWX class never overwrites an explicit S3 selection.

PostgreSQL StorageClass (`postgres_storage`) stays separate and optional.

## Operator mapping

| Preflight | Operator / role |
|-----------|-----------------|
| `hub_storage_type: file` | `aap_ocp_install_hub.storage_type` → file |
| Effective Hub class (General or Override) | `file_storage_storage_class` |
| `hub_storage_size` | Hub file PVC size |

## RWX checks (colors)

Hub file PVCs generally need **ReadWriteMany (RWX)**. Controller/General compatibility alone is not enough.

| Status | Color | Meaning |
|--------|-------|---------|
| `compatible` (verified RWX) | Green | Bound RWX PVC already exists on that StorageClass (read-only cluster evidence) |
| `likely` / `unknown` | Yellow | Name/provisioner suggests NFS/shared file, or cannot be established — verify before Bootstrap |
| `incompatible` | Red | Confirmed RWO/block-style class (for example iSCSI) — blocking; does **not** auto-switch to S3 |

Preflight never provisions a test PVC unless explicitly authorized. Refresh Storage Classes loads Bound RWX evidence when the OpenShift API allows listing PVCs.

## Symptoms

- Hub pods pending on PVC bind after Install AAP with file storage.
- Review shows Hub StorageClass inherited from General (for example `nfs-csi`) but Hub still fails.
- iSCSI / RWO class selected for Hub file → red blocker in Review.
- Yellow “likely” warning on NFS — operator expected green “verified”.

## Root cause

1. Hub content storage requires RWX; many block StorageClasses are RWO-only.
2. StorageClass APIs do not advertise access modes; heuristics are unverified until Bound RWX evidence exists.
3. Choosing S3 is intentional; Preflight will not silently migrate incompatible file storage to object storage.

## Resolution

1. Prefer a shared-file StorageClass under **General** (Hub inherits it) or enable Hub **Override** with an RWX class.
2. Refresh Storage Classes so Bound RWX PVC evidence can turn the check green when present.
3. Keep PVC size at least `20Gi` unless your platform docs say otherwise.
4. Use **S3/MinIO** only when you want object storage — configure the Secret per `aap-hub-minio-s3.md`.

## Verification

1. Install AAP → Automation Hub: File storage selected; Override unchecked; Inherited from General shows the expected class.
2. Review & Validate lists Hub backend `file`, inherited class, size `20Gi`, and Hub storage check status.
3. Imported JSON with `hub_storage_type: S3` still shows S3 after navigation/refresh.
4. iSCSI-only Hub file selection remains a red blocker without flipping to S3.
