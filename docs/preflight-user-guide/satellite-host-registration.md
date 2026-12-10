---
keywords: satellite register, rhel_sat_reg, register host, limit, rhel inventory
---

# Satellite host registration
<!-- help-id: components.satellite.host_registration -->

> **Status:** Planned — **Not Tested**. Requires Phase A.1 provision + A.2 onboard + working Satellite API.

## What is it?

Register (or deregister) a RHEL managed host to Satellite using `infra.ado.rhel_sat_reg` via Controller JT **ADO | Register Host to Satellite**.

## Existing automation

| Layer | Artifact |
|-------|----------|
| Component option | `satellite_client_tools` (generates the JT) |
| JT | `ADO \| Register Host to Satellite` |
| Playbook | `playbooks/satellite/ado-register-to-satellite-bootstrap.yml` |
| Inventory | `<org>-RHEL-Inventory` |
| Role | `infra.automation_development_office.rhel_sat_reg` |

## AAP path

1. Host onboarded; Machine credential attached.
2. Launch JT with survey `state=present`, `env=<env>`.
3. Set **Limit** = `ado-rhel9-client.example.com`.
4. Verify on Satellite UI/API that the host appears.

## Standalone path

```text
playbooks/satellite/ado-register-to-satellite-bootstrap.yml
```

Inventory: generated/static inventory containing only the client (or Controller-exported inventory with Limit equivalent). Use vault/vars for Satellite URL and activation key from `group_vars/all/<env>/`.

Do not run AAP and standalone register against the same host simultaneously.

## Test status

| Mode | Generation | Execution |
|------|------------|-----------|
| AAP | Not Tested | Not Tested |
| Standalone | Not Tested | Not Tested |

Tracker: [lifecycle-test-matrix.md](../coverage/lifecycle-test-matrix.md)
