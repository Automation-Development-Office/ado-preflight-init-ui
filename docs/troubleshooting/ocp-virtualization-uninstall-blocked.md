---
id: ocp-virtualization-uninstall-blocked
component: ocp_virtualization
status: source-fixed
keywords: openshift virtualization uninstall, kubevirt absent, HyperConverged not removed, remaining finalizers, virtual machines exist, ocp_virtualization_install state=absent, operator name
---

# OpenShift Virtualization uninstall stopped or left HyperConverged in place

## Problem

Deploy OpenShift Virtualization with `state=absent` stopped because VMs or persistent data exist, or failed because HyperConverged was still present after the wait. Earlier releases matched a hardcoded operator name and could miss a supported install under another package or CSV name.

## Symptoms

- The job fails and lists virtual machines, disks, snapshots, or other persistent data, and says ADO removed nothing.
- The job fails with `HyperConverged ... was not removed` and `Remaining finalizers`.
- HyperConverged or the operator Subscription is still present after `state=absent`.
- The installed operator used a package name other than `kubevirt-hyperconverged`.

## Error text

```text
OpenShift Virtualization cannot be uninstalled while these resources exist:
VirtualMachine apps/web
ADO removed nothing. It does not delete virtual machines, VM disks, snapshots, or other persistent data.

HyperConverged kubevirt-hyperconverged in namespace openshift-cnv was not removed after 900 seconds.
Remaining finalizers: kubevirt.io/hyperconverged
ADO did not remove finalizers.
```

## Root cause

OpenShift Virtualization uninstall must delete HyperConverged first and wait for KubeVirt, CDI, SSP, and the other components. The operator identity comes from the Subscription and CSV that own the HyperConverged CRD. A hardcoded name can miss that install. Deleting the namespace first is not a substitute for that sequence, and uninstall must not delete VMs, VM disks, or other persistent data. Default boot images created by the SSP operator are not treated as user data.

## Resolution

1. If the job lists VMs, disks, snapshots, or user DataVolumes, back up what you need, delete those resources, then rerun `state=absent`.
2. If HyperConverged is still present, read the remaining finalizers and related KubeVirt, CDI, or SSP resources in the job log. Confirm the hco-operator pods are running.
3. Rerun `state=absent`. Resources that are already gone are skipped. A second successful uninstall makes no further changes.
4. Do not clear finalizers, and do not delete the namespace, to force the uninstall through.
5. After HyperConverged and the operator are gone, rerun `state=present` if you want OpenShift Virtualization installed again.

## Discovery

```bash
oc get hyperconverged -A
oc get subscriptions.operators.coreos.com,clusterserviceversions -A
oc get virtualmachines,virtualmachineinstances,datavolumes,pvc -A
oc get hyperconverged kubevirt-hyperconverged -n openshift-cnv -o yaml
oc get pods -n openshift-cnv
```

## Verification

Source level only. Unit tests run the OpenShift Virtualization playbook against a simulated cluster: install, uninstall, a second uninstall, reinstall, renamed packages and versions, partial installs, VM and disk protection, a shared namespace, and stuck diagnostics. Using AAP and Without AAP generated playbooks are covered by the generated uninstall tests. Runtime verification on a rebuilt container was **not** done.

## Simpler

Uninstall looks up the operator that is actually installed, refuses to delete your VMs and disks, and waits for HyperConverged to finish. If it stops, the job lists what is in the way. Clear that, then run uninstall again.
