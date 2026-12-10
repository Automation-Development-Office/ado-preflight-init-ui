---
keywords: satellite install, satellite server, satellite.example.com, virt-vms, satellite 6.19
---

# Satellite installation
<!-- help-id: components.satellite.installation -->

> **Status:** In progress — lab test uses the **existing** guest `virt-vms/satellite.example.com` (`203.0.113.55`). Do **not** provision another Satellite VM.
>
> Tracker: [lab-test-satellite-rhel-client.md](../coverage/lab-test-satellite-rhel-client.md)

## What is it?

Install and configure Red Hat Satellite **6.19** via existing collection roles and Controller JTs (`ADO | Satellite Server Install`, `ADO | Satellite Server Configure`), driven by Preflight Satellite server options.

## Lab target (reuse)

| Item | Value |
|------|-------|
| VM | `satellite.example.com` in namespace `virt-vms` |
| IP / DNS | `203.0.113.55` / `satellite.example.com` |
| Org / activation key | Lab / EXAMPLE |
| Docs minimum | 4 CPU, **20 GiB RAM**, ≥ 4 GiB swap |
| Observed guest | 4 vCPU, **16 GiB** — resize only after operator approval |

## AAP path

| Item | Value |
|------|-------|
| JTs | `ADO \| Satellite Server Install`, `ADO \| Satellite Server Configure` |
| Inventory | `<org>-Satellite-Server-Inventory` (server host — not RHEL client inventory) |
| Seed playbooks | `playbooks/satellite/` install/configure bootstrap YAMLs |

## Standalone path

Same generated bootstrap playbooks against the Satellite guest inventory for `satellite.example.com` — UI ≡ CLI for the same preflight JSON.

## Test status

| Mode | Generation | Execution |
|------|------------|-----------|
| AAP | Not Tested | Not Tested |
| Standalone | Not Tested | Not Tested |

Also: [lifecycle-test-matrix.md](../coverage/lifecycle-test-matrix.md)

## Safety

- Do **not** create a second Satellite VM or relocate this guest.
- Do **not** target unrelated namespaces/VMs.
- Bump RAM 16 → ≥ 20 GiB only when explicitly approved.
