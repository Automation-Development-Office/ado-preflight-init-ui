---
title: Storage class
component: storage_class
keywords: storage class, storage_class, ocp_iscsi_storage, ocp_nfs_storage, openshift
---

# Storage class
<!-- help-id: component.storage_class -->

Installs the NFS CSI driver and an NFS StorageClass, and optionally Synology iSCSI CSI storage.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Storage class (`storage_class`)
- **Type:** OpenShift configuration option · Step 4 category **OpenShift configuration**
- **Offered under:** OpenShift
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **Storage class** to create cluster storage that other components can use. The NFS option installs the `csi-driver-nfs` Helm chart (bundled with the collection, so no chart download) and creates an NFS-backed StorageClass through the `ocp_nfs_storage` role. The iSCSI option uses the `ocp_iscsi_storage` role for Synology iSCSI CSI.

Other component forms (for example Grafana or GitLab persistent volumes) only look up a StorageClass that already exists. Install the driver first.

## CSI chart version

Field help for **CSI chart version** (`openshift.nfs_driver_version`) lives in the
[Configure OpenShift](../preflight-user-guide/configure-openshift.md) guide — component
pages may carry only their own `component.*` help marker.

### What is it?
The Helm chart version for `csi-driver-nfs` (no leading `v`). Preflight JSON path: `openshift.nfs_driver_version`. Default: **`4.11.0`**.

### What should I set?
**Leave the default unless you know which chart to use or have a matching chart archive to provide.** The ADO collection ships a specific chart file (today `csi-driver-nfs-4.11.0.tgz`). A wrong value fails bootstrap looking for a chart that is not bundled (for example `3.1.0` when only `4.11.0` is present).

This field is **not** the NFS protocol version (v3 / v4) on the same form. Only change the chart version when an engineer has confirmed a site-specific chart.

### How do I confirm the bundled version?
List charts in the collection role or the Preflight tarball — the filename is the version:

```bash
ls roles/ocp_nfs_storage/files/charts/
# or
tar -tzf collections/infra-automation_development_office-*.tar.gz | grep csi-driver-nfs
```

## Prerequisites

- OpenShift API URL and token (Step 3 OpenShift tab). The role documentation expects cluster-admin credentials.
- A reachable NFS server and export path (**NFS server**, **NFS share**).
- Helm available in the execution environment or Preflight pod. The CSI container images still come from the registries the chart references unless you mirror them.

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- NFS server
- NFS share
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

No labelled text inputs for this component were found in the form source.

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `openshift.storage_class_nfs` | `true` |
| `openshift.storage_class_iscsi` | `false` |
| `openshift.install_nfs_during_bootstrap` | `true` |
| `openshift.nfs_server` | — |
| `openshift.nfs_share` | — |
| `openshift.nfs_storage_class_name` | — |
| `openshift.nfs_driver_version` | `4.11.0` |
| `openshift.nfs_version` | `4.1` |
| `openshift.nfs_create_test_namespace` | `true` |
| `openshift.nfs_create_test_pvc` | `false` |
| `openshift.install_iscsi_during_bootstrap` | `true` |
| `openshift.iscsi_dsm_host` | — |
| `openshift.iscsi_dsm_port` | `5000` |
| `openshift.iscsi_dsm_https` | `false` |
| `openshift.iscsi_dsm_username` | — |
| `openshift.iscsi_dsm_password` | — (secret; never shown) |
| `openshift.iscsi_storage_class_name` | — |
| `openshift.iscsi_location` | `/volume1` |
| `openshift.iscsi_is_default` | `true` |
| `openshift.iscsi_install_snapshotter` | `true` |
<!-- generated:end field-reference -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

No operator subscription is recorded for this component in the collection defaults. Check the role README for any image, package, or content sources it needs.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Install NFS CSI Storage | `playbooks/openshift/ado-install-nfs-csi-bootstrap.yml` | `ocp_nfs_storage` |
| ADO \| Install Synology iSCSI CSI Storage | `playbooks/openshift/ado-install-iscsi-csi-bootstrap.yml` | `ocp_iscsi_storage` |

Roles used (collection 2.1.4): `ocp_iscsi_storage`, `ocp_nfs_storage`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

Enabling a driver adds `nfs_csi` and/or `iscsi_csi` to the selected options. **Run Bootstrap** generates the **Install NFS CSI Storage** and/or **Install Synology iSCSI CSI Storage** job templates. The StorageClass is created when that job (or `playbooks/openshift/ado-install-nfs-csi-bootstrap.yml`) runs.

## Verify

- Step 4 badge reads **Ready** (NFS server and share present when NFS is on).
- After the job runs: the StorageClass exists and a test PVC bound to it reaches **Bound**.

## Troubleshooting

- **Attention Needed: NFS server / NFS share** — fill both when the NFS driver is enabled.
- PVC stays Pending — check the NFS server is reachable from the nodes and the export path is correct.
- [Configure OpenShift](../preflight-user-guide/configure-openshift.md#storage-class-nfs-csi) and [Troubleshooting](../preflight-user-guide/troubleshooting.md).

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
