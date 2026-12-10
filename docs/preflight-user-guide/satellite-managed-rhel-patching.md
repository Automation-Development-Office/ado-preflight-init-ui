---
keywords: rhel patching, satellite patch, rhel_patching, limit, patch host
---

# Satellite-managed RHEL patching
<!-- help-id: components.satellite.rhel_patching -->

> **Status:** Planned — **Not Tested**. Requires registered host and scoped Limit.

## What is it?

Apply package updates on a managed RHEL host through Satellite-backed repos using `infra.ado.rhel_patching` and Controller JT **ADO | RHEL Patch Host**.

## Existing automation

| Layer | Artifact |
|-------|----------|
| Components | `patching` and/or `rhel` |
| JT | `ADO \| RHEL Patch Host` |
| Workflow (optional) | `ado-patching-workflow-bootstrap.wf.yml` |
| Playbook | `playbooks/rhel/ado-patch-host-bootstrap.yml` |
| Inventory | `<org>-RHEL-Inventory` (`hosts: all` + Controller Limit) |

## AAP path

1. Launch JT with survey (reboot / cache / package list as needed).
2. **Limit** = `ado-rhel9-client.example.com`.
3. Confirm job host list is exactly that host; verify packages on the guest.

## Standalone path

```text
playbooks/rhel/ado-patch-host-bootstrap.yml
```

Use a one-host inventory for the client. Prefer AAP path first for the shared Phase A guest; standalone execution only when not racing Controller against the same mutable host.

## Test status

| Mode | Generation | Execution |
|------|------------|-----------|
| AAP | Not Tested | Not Tested |
| Standalone | Not Tested | Not Tested |

Tracker: [lifecycle-test-matrix.md](../coverage/lifecycle-test-matrix.md)
