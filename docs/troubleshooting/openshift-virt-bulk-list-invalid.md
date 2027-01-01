---
id: openshift-virt-bulk-list-invalid
component: openshift_virt
status: source-fixed
keywords: bulk vm, duplicate vm name, overlapping ip, openshift virt bulk, generate vm list, quota
---

# Bulk VM list is refused before provisioning

## Problem

Bulk VM Provisioning stops in Preflight or in the bulk playbook because the reviewed VM list is empty or invalid.

## Symptoms

- Step 4 shows problems such as duplicate names, overlapping IPs, or an IP outside the range.
- The bulk job fails with `Bulk VM provisioning refused this run`.
- Bootstrap did not create `ADO | Provision OpenShift Virt VMs`.

## Error text

```text
Bulk VM provisioning refused this run: Duplicate VM name 'rhel-vm-01'.
```

## Root cause

The bulk playbook creates only the reviewed list in `openshift_virt_bulk.vms`. It refuses an empty list, duplicate names, invalid Kubernetes names, overlapping static IPs, and a missing StorageClass. Preflight also checks existing VM names and namespace VM quota when discovery could read them. Discovery cannot prove that a static IP is unused on the LAN outside OpenShift.

## Resolution

1. Open Step 4, Bulk VM Provisioning.
2. Set the name prefix, count, namespace, and IP range.
3. Click **Generate VM list** and fix any row the form marks.
4. Run Bootstrap again so the generated vars contain the reviewed list.
5. If the job template is missing, confirm **Bulk VM Provisioning** is checked, then Generate → Publish → Sync.

## Discovery

- Step 4 **Discover OpenShift resources** (read-only).
- In the generated repo: `group_vars/all/<env>/vars_openshift_virt.yml` keys `openshift_virt_selected_options` and `openshift_virt_bulk`.
- Job stdout for `ADO | Provision OpenShift Virt VMs`.

## Verification

- The reviewed list has unique names and, when static IPs are used, unique addresses inside the range.
- The bulk playbook recap shows one `ocp_virtualization` create per VM.
- An existing VirtualMachine with the same name is left unchanged by the role.

## Status

source-fixed
