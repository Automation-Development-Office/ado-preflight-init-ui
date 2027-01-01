---
title: OpenShift Virt VM
component: openshift_virt
keywords: openshift virt vm, openshift_virt, ocp_virtualization, provisioning
---

# OpenShift Virt VM
<!-- help-id: component.openshift_virt -->

Provisions virtual machines on OpenShift Virtualization from a cluster DataSource, with optional bridge networking and cloud-init. Phase 1 offers **Single VM** (the existing form) and **Bulk VM Provisioning** (a reviewed list that loops the same role).

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** OpenShift Virt VM (`openshift_virt`)
- **Type:** Catalog component · Step 4 category **Provisioning**
- **Offered under:** Provisioning
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **OpenShift Virtualization VM** (under Provisioning) to create a VM from a cluster DataSource such as the built-in `rhel9` image. Check **Single VM**, **Bulk VM Provisioning**, or both. Discovery is shared: one **Discover OpenShift resources** run supplies namespaces, boot images, storage, network attachments, quotas and existing VM names to both tabs. Discovery cannot prove that a static IP is unused outside OpenShift. The `ocp_virtualization` role builds the VirtualMachine spec (DataSource volume template, optional Multus network, cloud-init, instance type and preference) and applies it only when the VM is not already in the namespace. An existing NetworkAttachmentDefinition is reused; one is created only when missing.

**Two templates, one playbook.** The form configures two Controller job templates that run the same playbook and role. **ADO | Provision OpenShift Virt VM** is the Advanced template and keeps every option on this form. **ADO | Create VM — Self Service** is for application teams: they choose a project, VM name, approved image, approved size (Small, Medium, Large) and whether to start the VM. In **Self Service template**, choose the approved images, a profile for each size and the projects people may use. Storage class, network, root disk, login user and SSH key come from this form (no passwords), and the job refuses any value outside that policy and checks the project's ResourceQuota (read-only) first. The template is created by Bootstrap only when the policy is enabled and complete. Use AAP permissions to decide who may launch each one. Not offered, because the role does not support them: PVC/DataVolume/ISO boot, extra disks, node placement, start/stop of an existing VM, and Windows. Self Service guests use DHCP.

Press **Detect** on the form to read the cluster (read-only) and get choices for Namespace, Storage class, Network attachment, Guest operating system and its version, and instance-type profiles. You can still type any value. A list the token cannot read stays a typed field, and a typed value that is not on the cluster gets a note. Guest operating system lists RHEL and other Linux images only, because the role does Linux cloud-init. Compute resources is either a Red Hat provided profile (series and size) or custom CPU and memory. The Controller job template survey accepts only the boot images, preferences and instance types it ships with, so the launch panel warns when a detected choice is outside that list.

Step-by-step: [OpenShift Virtualization RHEL 9 provisioning](../preflight-user-guide/provision-openshift-virt-rhel9.md).

## Prerequisites

- OpenShift Virtualization installed ([ocp_virtualization](ocp_virtualization.md)).
- OpenShift API URL and token (Step 3 OpenShift tab).
- A usable DataSource, preferably a provided golden image such as `rhel9`.
- For static addressing: IP address, gateway, and DNS servers.

<!-- generated:begin required-fields -->
## Required fields

The UI has no required-field validator for this component, so it cannot tell you which fields are required.
Use the **Field reference** below and the collection role README listed under **What runs**.
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| OpenShift API Host | `component_config.openshift_virt.api_host` | — | No | — |
| VM name | `component_config.openshift_virt.vm_name` | — | No | — |
| Guest hostname | `component_config.openshift_virt.hostname` | — | No | Defaults to the VM name when blank. |
| CPU cores | `component_config.openshift_virt.cpu_cores` | `2` | No | Number of virtual CPUs. |
| Memory | `component_config.openshift_virt.memory` | `4Gi` | No | Example: 4Gi |
| Root disk size | `component_config.openshift_virt.root_disk_size` | `40Gi` | No | — |
| Cloud user | `component_config.openshift_virt.cloud_user` | `cloud-user` | No | Default cloud-init user (cloud-user). |
| DataSource name | `component_config.openshift_virt.source_name` | `rhel9` | No | — |
| DataSource namespace | `component_config.openshift_virt.source_namespace` | `openshift-virtualization-os-images` | No | Usually openshift-virtualization-os-images. |
| Preference | `component_config.openshift_virt.preference` | `rhel.9` | No | Example: rhel.9 |
| Interface name inside guest | `component_config.openshift_virt.interface_name` | `eth0` | No | Usually eth0 for static cloud-init addressing. |
| Pod network name | `component_config.openshift_virt.network_name` | `lan` | No | Template network name for masquerade mode (often default or lan). |
| Static IP address | `component_config.openshift_virt.static_ip` | — | No | Example: 192.0.2.90 |
| Prefix length | `component_config.openshift_virt.prefix_length` | `24` | No | Example: 24 |
| Gateway | `component_config.openshift_virt.gateway` | — | No | Example: 192.0.2.1 |
| DNS servers | `component_config.openshift_virt.dns_servers` | — | No | Comma-separated DNS servers for the guest. |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.openshift_virt.api_token` | — (secret; never shown) |
| `component_config.openshift_virt.skip_tls_verify` | `true` |
| `component_config.openshift_virt.ssh_public_key` | — (secret; never shown) |
| `component_config.openshift_virt.namespace` | `ado-built-vm` |
| `component_config.openshift_virt.source_kind` | `DataSource` |
| `component_config.openshift_virt.instance_type` | `custom` |
| `component_config.openshift_virt.storage_class` | — |
| `component_config.openshift_virt.network_mode` | `bridge` |
| `component_config.openshift_virt.multus_network_name` | `ado-built-vm/br-ex-network` |
| `component_config.openshift_virt.use_static_ip` | `true` |
| `component_config.openshift_virt.enable_root_ssh` | `false` |
| `component_config.openshift_virt.start` | `true` |
| `component_config.openshift_virt.wait_timeout` | `3600` |
| `component_config.openshift_virt.app_label` | — |
| `component_config.openshift_virt.bulk.name_prefix` | `rhel-vm` |
| `component_config.openshift_virt.bulk.count` | `3` |
| `component_config.openshift_virt.bulk.start_index` | `1` |
| `component_config.openshift_virt.bulk.index_width` | `2` |
| `component_config.openshift_virt.bulk.namespace` | — |
| `component_config.openshift_virt.bulk.dns_domain` | — |
| `component_config.openshift_virt.bulk.start_ip` | — |
| `component_config.openshift_virt.bulk.end_ip` | — |
| `component_config.openshift_virt.bulk.use_static_ip` | `true` |
| `component_config.openshift_virt.bulk.vms` | — |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `openshift_virt` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

The collection defines no defaults for this key.
<!-- generated:end collection-defaults -->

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
| ADO \| Provision OpenShift Virt VM | `playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml` | `ocp_virt_self_service_guard`, `ocp_virt_quota_shortfalls`, `ocp_virtualization` |
| ADO \| Create VM — Self Service | `playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml` | `ocp_virt_self_service_guard`, `ocp_virt_quota_shortfalls`, `ocp_virtualization` |

Roles used (collection 2.1.4): `ocp_virtualization`. Each role's README is in the bundle: search the role name in **Documentation**.

Called but not shipped in this collection (no README is bundled for them): `ocp_virt_quota_shortfalls`, `ocp_virt_self_service_guard`. The playbook seed calls them, but this collection's `roles/` folder does not contain them, so the Controller job needs them from the execution environment or another collection.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the **Provision OpenShift Virt VM** job template when Single VM is selected (`ado-provision-openshift-virt-vm-bootstrap.yml`) and **Provision OpenShift Virt VMs** when Bulk VM Provisioning is selected (`ado-provision-openshift-virt-vms-bootstrap.yml`). The VMs are created when those jobs run. Without AAP, the same playbooks run locally.

## Verify

- Step 4 badge reads **Ready** or **Not validated**; see the status below.
- After the job runs: the VirtualMachine is Running and reachable at its address.

## Troubleshooting

- VM exists but changes are not applied — the role does not modify an existing VirtualMachine.
- Bulk list refused — [Bulk VM list is refused before provisioning](../troubleshooting/openshift-virt-bulk-list-invalid.md).
- Pruned or missing DataSource — [Preflight OpenShift Virt pruned](../troubleshooting/preflight-openshift-virt-pruned.md).
- [OpenShift Virtualization RHEL 9 provisioning](../preflight-user-guide/provision-openshift-virt-rhel9.md).

<!-- generated:begin status -->
## Implementation status

**Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
<!-- generated:end status -->
