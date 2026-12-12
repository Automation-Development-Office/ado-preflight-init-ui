# Proposal — NFS CSI custom chart path mapping (collection)

**Status:** awaiting operator approval  
**Repo to change:** `ado` / `infra.automation_development_office` (not applied)  
**Preflight today:** Custom chart upload validates `Chart.yaml` only. It does **not** clear the disconnected readiness blocker.

## Trace (current)

| Layer | Field / behavior |
|-------|------------------|
| UI upload | Stages archive under `/tmp/ado-preflight-nfs-charts/…`; sets `openshift.nfs_chart_path` |
| Preflight JSON | `openshift.nfs_driver_version`, optional `openshift.nfs_chart_path` |
| Overlay (`overlay_preflight_component_values.py`) | Writes `ocp_nfs_storage_driver_version` from `nfs_driver_version`. **Does not** write `ocp_nfs_storage_chart_path` |
| Role `ocp_nfs_storage` | Uses `ocp_nfs_storage_chart_path` when non-empty; else bundled `files/charts/csi-driver-nfs-{{ version }}.tgz` |

## Required collection change (proposed)

In `roles/bootstrap_generate_env_vars/files/overlay_preflight_component_values.py`, inside the NFS CSI option block (alongside `ocp_nfs_storage_driver_version`):

```python
chart_path = first_present(
    openshift.get("nfs_chart_path"),
    openshift.get("ocp_nfs_storage_chart_path"),
    "",
)
if str(chart_path or "").strip():
    vars_data["ocp_nfs_storage_chart_path"] = str(chart_path).strip()
    # Keep bundled lookup off when an explicit path is provided.
    vars_data["ocp_nfs_storage_use_bundled_chart"] = False
else:
    vars_data.pop("ocp_nfs_storage_chart_path", None)
```

Also ensure Bootstrap copies or mounts the staged chart into a path the playbook can read (pod workspace), or document that `nfs_chart_path` must already be absolute inside the execution environment.

## Acceptance after approval

1. Upload custom `csi-driver-nfs-X.Y.Z.tgz` matching selected version.
2. Review & Validate / Bootstrap no longer red-block when custom is consumable.
3. Generated `group_vars` contain `ocp_nfs_storage_chart_path`.
4. Role installs from that path (no GitHub helm repo fallback).
5. Bundled `4.11.0` continues to work when `nfs_chart_path` is empty.

## Out of scope for this Preflight change

- Modifying the `ado` repository
- Clearing the readiness blocker based on upload alone
