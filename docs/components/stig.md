---
title: STIG Hardening
component: stig
keywords: stig hardening, stig, rhel_ext_system_roles, rhel_stig_cac, standalone / rhel
---

# STIG Hardening
<!-- help-id: component.stig -->

Audits or hardens RHEL hosts against the DISA STIG using the rhel_stig_cac role. Audit is the default and changes nothing.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** STIG Hardening (`stig`)
- **Type:** Catalog component · Step 4 category **RHEL & identity**
- **Offered under:** Standalone / RHEL
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **STIG Hardening** to scan or remediate RHEL 8, 9, or 10 hosts against the DISA STIG profile with OpenSCAP and `scap-security-guide`. The UI choices are the **Profile** (`RHEL 8 STIG`, `RHEL 9 STIG`, `RHEL 10 STIG`) and the **Mode**:

| Mode | Changes hosts? | Behavior (as described in the form) |
|---|---|---|
| **Audit** (default) | No | Scan only. Needs OpenSCAP and the SCAP content already installed. |
| **Prepare** | Yes | Installs OpenSCAP and the SCAP Security Guide packages. Changes no STIG setting. |
| **Remediate** | Yes | Applies fixes for the controls you list, then scans again. Needs approval and a recovery confirmation. |
| **Verify** | No | Scan only, like Audit, but fails if any selected control is not compliant. |

Remediate and Verify must name controls. Remediate also requires the **remediation approved** and **recovery confirmed** acknowledgements; the form does not become Ready without them.

## Prerequisites

- RHEL 8, 9, or 10 target hosts with `become` and network access to the enabled repositories (to install `scap-security-guide`, `openscap-scanner`, `openscap-utils`).
- For Remediate: a recovery plan (snapshot or backup). The form asks you to confirm it.
- Control names: SCAP rule names or STIG IDs, one per line (for example `RHEL-09-211010` or `V-257777`). Audit scans the whole profile when the list is empty.
- **Allow protected controls** (Advanced): protected controls (FIPS, SSH, SSSD/IdM, authentication, sudo, firewall, network) are skipped by default. Name one only after you have reviewed the lockout risk.

<!-- generated:begin required-fields -->
## Required fields

With the default form values this component is **Ready**: no field is missing.
Enabling options can add required fields; the Step 4 badge lists whatever is currently missing.
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

No labelled text inputs for this component were found in the form source.

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.stig.hostname` | — |
| `component_config.stig.profile` | `RHEL 9 STIG` |
| `component_config.stig.mode` | `audit` |
| `component_config.stig.remediation_approved` | `false` |
| `component_config.stig.recovery_confirmed` | `false` |
| `component_config.stig.controls` | — |
| `component_config.stig.allow_protected` | — |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.stig` in the preflight JSON:

- RHEL 8 STIG (`rhel_8_stig`)
- RHEL 9 STIG (`rhel_9_stig`)
- RHEL 10 STIG (`rhel_10_stig`)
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
| ADO \| RHEL STIG Hardening | `playbooks/rhel/ado-stig-hardening-bootstrap.yml` | `rhel_stig_cac`, `rhel_ext_system_roles` |

Roles used (collection 2.1.4): `rhel_ext_system_roles`, `rhel_stig_cac`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the **RHEL STIG Hardening** job template (`ado-rhel-stig-hardening-bootstrap.yml`, roles `rhel_stig_cac` and `rhel_ext_system_roles`) and writes the mode, profile, controls, and acknowledgements into the preflight JSON. Hosts are only touched when that job runs.

**Not validated against the bundled collection.** The `infra.automation_development_office` tarball bundled in this checkout (version 2.1.4) predates the mode variables: its `rhel_stig_cac` role documents a single `rhel_stig_cac_remediate` switch that defaults to `true`, and the tarball contains none of `remediation_approved`, `recovery_confirmed`, or a mode variable. The audit-first behavior exists in the `ado` source and takes effect after the user rebuilds the collection and redeploys. Until then do not rely on **Audit** being scan-only.

## Verify

- Step 4 badge reads **Ready**.
- After the job runs: OpenSCAP result files and HTML reports are written on the host under `/var/log/ado-stig-cac` (the role default). OpenSCAP exit code 2 means findings, which the role treats as a successful scan.

## Troubleshooting

- **Attention Needed** — Remediate or Verify without controls, or Remediate without the approval and recovery confirmations.
- Unexpected changes after an Audit run — see **Not validated against the bundled collection** above.
- [Troubleshooting](../preflight-user-guide/troubleshooting.md).

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
