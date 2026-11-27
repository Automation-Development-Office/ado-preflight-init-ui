---
title: RHEL
component: rhel
keywords: rhel, rhel_patching, standalone / rhel
---

# RHEL
<!-- help-id: component.rhel -->

Selects the Standalone / RHEL platform and patches RHEL hosts with the rhel_patching role.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** RHEL (`rhel`)
- **Type:** Platform selector · Step 4 category **RHEL & identity**
- **Offered under:** Standalone / RHEL
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

**RHEL** is the platform selector for services that run on RHEL hosts instead of OpenShift. Its own automation is **RHEL Patch Host**: package updates, kernel management, reboots, and patch statistics through the `rhel_patching` role. It supports RHEL 8 and 9; RHEL 7 and earlier fail the safety check.

Other RHEL-hosted components (Satellite, STIG hardening, AAP, GitLab, Grafana, RHBK, and others) are separate catalog entries.

## Prerequisites

- SSH access with sudo to the target hosts. The generated patch job uses privilege escalation.
- `dnf` on the target hosts.
- Hosts in an inventory Controller can use (Using AAP) or reachable from the Preflight pod (Not using AAP).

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
| Hostname | `component_config.rhel.hostname` | — | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.rhel.hosts` | — |
| `component_config.rhel.compliance_profile` | `PCI-DSS` |
| `component_config.rhel.stig_profile` | `RHEL 9 STIG` |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.rhel` in the preflight JSON:

- Compliance (`compliance`)
- STIG Hardening (`stig`)
<!-- generated:end options -->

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
| ADO \| RHEL Patch Host | `playbooks/rhel/ado-patch-host-bootstrap.yml` | `rhel_patching` |

Roles used (collection 2.1.4): `rhel_patching`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the **RHEL Patch Host** job template and playbook seed. Hosts are patched only when that job or generated playbook runs. For Satellite-managed patching see [Satellite-managed RHEL patching](../preflight-user-guide/satellite-managed-rhel-patching.md).

## Verify

- Step 4 badge reads **Ready** or **Not validated**; see the status below.
- After the job runs: the PLAY RECAP shows no failures and the patch statistics report the updated packages.

## Troubleshooting

- Job fails on a host — check the host is RHEL 8 or 9.
- Register-then-patch flow — [Satellite host registration](../preflight-user-guide/satellite-host-registration.md).
- [Troubleshooting](../preflight-user-guide/troubleshooting.md).

<!-- generated:begin status -->
## Implementation status

**Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
<!-- generated:end status -->
