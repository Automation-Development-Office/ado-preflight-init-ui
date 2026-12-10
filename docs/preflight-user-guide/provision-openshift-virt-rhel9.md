---
keywords: openshift virtualization, ocp virt, rhel9, provision vm, ado-built-vm, multus, phase a
---

# OpenShift Virtualization — RHEL 9 VM provisioning
<!-- help-id: components.openshift_virt.provision_rhel9 -->

> **Status:** Phase A draft — lab discovery verified; **AAP execution Not Tested**; standalone execution Not Tested.
> Do not treat Simulation or generation as Passed. Tracker: [lifecycle-test-matrix.md](../coverage/lifecycle-test-matrix.md).
> Execution plan (approval gate): [phase-a-execution-plan.md](../coverage/phase-a-execution-plan.md).

## What is it?

Provision a RHEL 9 guest as an OpenShift Virtualization `VirtualMachine` using the existing
`infra.automation_development_office.ocp_virtualization` role and Controller job template
**ADO | Provision OpenShift Virt VM**.

## Prerequisites

| Requirement | Lab verification |
|-------------|------------------|
| OpenShift API | `https://api.cluster.example.com:6443` |
| OpenShift Virtualization | HCO ready (4.22.x) |
| DataSource `rhel9` | Ready in `openshift-virtualization-os-images` |
| Target namespace | `ado-built-vm` (Multus NAD `br-ex-network` present) |
| StorageClass | `example-nfs-csi` (default; reclaimPolicy Delete) |
| Network | Bridge Multus `ado-built-vm/br-ex-network` onto lab LAN `203.0.113.0/24` |
| Gateway / DNS | `203.0.113.1` / `203.0.113.60` (IdM) |
| Controller JT | `ADO \| Provision OpenShift Virt VM` (must be created by Preflight bootstrap — Chad Controller had none as of 2026-11-10) |
| Auth | OpenShift token + vault; SSH **public** key for `cloud-user` |
| Next lifecycle step | [AAP host onboarding](aap-host-onboarding.md) into `EXAMPLE-RHEL-Inventory` |

Provision the **client** only in `ado-built-vm`. Satellite uses the existing
`virt-vms/satellite.example.com` guest (do not create another). Leave
`satellite-server-preflight` untouched. See
[lab-test-satellite-rhel-client.md](../coverage/lab-test-satellite-rhel-client.md).

## Recommended Phase A guest

| Setting | Value |
|---------|-------|
| VM name | `ado-rhel9-client` |
| Hostname | `ado-rhel9-client.example.com` |
| Namespace | `ado-built-vm` |
| DataSource | `rhel9` / preference `rhel.9` |
| Instance type | `custom` (**not** `u1.medium` — that is 1 vCPU) |
| CPU / memory | 2 cores / `4Gi` |
| Root disk | `40Gi` on `example-nfs-csi` |
| Network mode | `bridge` |
| Multus | `ado-built-vm/br-ex-network` |
| Static IP | `203.0.113.90/24` (proposed; re-check before launch) |
| Gateway / DNS | `203.0.113.1` / `203.0.113.60` |

## Preflight settings

1. Step 1 — select **Provisioning** (and **Using AAP** for the primary path).
2. Step 3 — OpenShift / AAP connection fields as usual.
3. Step 4 — select `openshift_virt`; fill OpenShift API host/token and an SSH **public** key.
4. Bootstrap so Controller receives the Provision JT (shared org/inventory/project/EE unchanged if present).

VM name, IP, sizing, and Multus are primarily Controller **survey / extra vars** on launch — Preflight’s form currently stores API auth + SSH key for this component, not the full survey.

## Controller launch variables (survey / `-e`)

```yaml
state: present
env: <your env>
provision_openshift_virt_namespace: ado-built-vm
provision_openshift_virt_vm_name: ado-rhel9-client
provision_openshift_virt_hostname: ado-rhel9-client.example.com
provision_openshift_virt_source_name: rhel9
provision_openshift_virt_source_namespace: openshift-virtualization-os-images
provision_openshift_virt_preference: rhel.9
provision_openshift_virt_instance_type: custom
provision_openshift_virt_cpu_cores: 2
provision_openshift_virt_memory: 4Gi
provision_openshift_virt_root_disk_size: 40Gi
provision_openshift_virt_storage_class: example-nfs-csi
provision_openshift_virt_network_mode: bridge
provision_openshift_virt_multus_network_name: ado-built-vm/br-ex-network
provision_openshift_virt_network_name: lan
provision_openshift_virt_static_ip: 203.0.113.90
provision_openshift_virt_prefix_length: 24
provision_openshift_virt_gateway: 203.0.113.1
provision_openshift_virt_dns_servers: 203.0.113.60
provision_openshift_virt_cloud_user: cloud-user
provision_openshift_virt_start: true
```

**Critical:** the seed playbook defaults `network_mode` to `masquerade`. Without
`provision_openshift_virt_network_mode: bridge`, the guest will not get the LAN IP.

## AAP vs standalone

| Mode | Entrypoint | Intended use for Phase A |
|------|------------|--------------------------|
| **AAP (primary)** | Controller JT **ADO \| Provision OpenShift Virt VM** → `playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml` on `DEV-inventory` | Create the real guest |
| **Standalone** | Same playbook from the **generated bootstrap directory** (not `run-ado-scaffolding.yml` as a substitute for the provision playbook) | Generation + `--syntax-check` / Validated only until a disposable guest or approved cleanup — **do not** create a duplicate VM |

| Mode | Generation | Execution |
|------|------------|-----------|
| AAP | Not Tested | Not Tested (Ready for approved launch) |
| Standalone | Not Tested | Not Tested |

**Critical defaults in the seed playbook:** `network_mode` defaults to `masquerade`; Multus defaults to `virt-vms/br-ex-network`. Always pass bridge + `ado-built-vm/br-ex-network` as extra vars (not on the JT survey today).

## Verification checklist (after approved provision)

1. `oc get vm,vmi ado-rhel9-client -n ado-built-vm` → Running / Ready  
2. VMI IP = `203.0.113.90`  
3. SSH as `cloud-user` to the guest  
4. `hostnamectl` → `ado-rhel9-client.example.com`  
5. DNS resolve (optional IdM A record — separate change; not part of provision JT)  
6. Confirm no objects created outside `ado-built-vm`

## Rollback / cleanup (this VM only)

```bash
# Controller: re-launch JT with state=absent and the same namespace/vm_name
# or:
oc delete vm ado-rhel9-client -n ado-built-vm
oc delete pvc -n ado-built-vm -l app=ado-rhel9-client   # if labeled; else delete rootdisk PVC by name
```

Do not delete unrelated VMs/PVCs in `ado-built-vm` or anything in `virt-vms`.

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| ErrorUnschedulable / Insufficient memory | Use `custom` 4Gi (or free worker memory); avoid oversized instance types |
| Guest has no LAN IP | `network_mode` left as masquerade — set bridge + Multus |
| DV clone slow | First boot clones DataSource; wait up to survey timeout |
| Auth failures to API | Token / skip TLS on OpenShift connection |

## Recovery

If provision fails mid-clone: delete the incomplete VM + its DataVolume/PVC in `ado-built-vm` only, then re-launch with `state=present`.
