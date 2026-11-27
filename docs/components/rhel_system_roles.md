---
title: RHEL System Roles
component: rhel_system_roles
keywords: rhel system roles, rhel_system_roles, standalone / rhel
---

# RHEL System Roles
<!-- help-id: component.rhel_system_roles -->

Apply RHEL system roles.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** RHEL System Roles (`rhel_system_roles`)
- **Type:** Catalog component · Step 4 category **RHEL & identity**
- **Offered under:** Standalone / RHEL
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **RHEL System Roles** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

## Prerequisites

- Step 1 complete (environment, platform, vault password) and Step 2 Git settings if you generate a repository.
- Connection details for the platform this component targets are set in Step 3 (for example the OpenShift API URL and token).

<!-- generated:begin required-fields -->
## Required fields

The UI has no required-field validator for this component, so it cannot tell you which fields are required.
Use the **Field reference** below and the collection role README listed under **What runs**.
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

No labelled text inputs for this component were found in the form source.
<!-- generated:end field-reference -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

No operator subscription is recorded for this component in the collection defaults. Check the role README for any image, package, or content sources it needs.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

34 job templates (listed by file name, without `.jt.yml`):

- `ado-rhel-system-role-ad_integration-bootstrap`
- `ado-rhel-system-role-aide-bootstrap`
- `ado-rhel-system-role-auditd-bootstrap`
- `ado-rhel-system-role-bootloader-bootstrap`
- `ado-rhel-system-role-certificate-bootstrap`
- `ado-rhel-system-role-cockpit-bootstrap`
- `ado-rhel-system-role-crypto_policies-bootstrap`
- `ado-rhel-system-role-fapolicyd-bootstrap`
- `ado-rhel-system-role-firewall-bootstrap`
- `ado-rhel-system-role-ha_cluster-bootstrap`
- `ado-rhel-system-role-journald-bootstrap`
- `ado-rhel-system-role-kdump-bootstrap`
- `ado-rhel-system-role-kernel_settings-bootstrap`
- `ado-rhel-system-role-keylime_server-bootstrap`
- `ado-rhel-system-role-logging-bootstrap`
- `ado-rhel-system-role-metrics-bootstrap`
- `ado-rhel-system-role-mssql-bootstrap`
- `ado-rhel-system-role-nbde_client-bootstrap`
- `ado-rhel-system-role-nbde_server-bootstrap`
- `ado-rhel-system-role-network-bootstrap`
- `ado-rhel-system-role-podman-bootstrap`
- `ado-rhel-system-role-postfix-bootstrap`
- `ado-rhel-system-role-postgresql-bootstrap`
- `ado-rhel-system-role-rhc-bootstrap`
- `ado-rhel-system-role-selinux-bootstrap`
- `ado-rhel-system-role-snapshot-bootstrap`
- `ado-rhel-system-role-ssh-bootstrap`
- `ado-rhel-system-role-storage-bootstrap`
- `ado-rhel-system-role-sudo-bootstrap`
- `ado-rhel-system-role-systemd-bootstrap`
- `ado-rhel-system-role-timesync-bootstrap`
- `ado-rhel-system-role-tlog-bootstrap`
- `ado-rhel-system-role-tuned-bootstrap`
- `ado-rhel-system-role-vpn-bootstrap`
<!-- generated:end what-runs -->

## What happens on run

Run from Step 6 (**Run Bootstrap**). Bootstrap writes `group_vars`, playbook seeds, and — when you are Using AAP — the Controller objects for the job templates under **What runs**. It does **not** launch those job templates; you run them from Controller (or, with Not using AAP, from the generated playbooks in Step 6).

## Verify

- Step 6: Bootstrap status is complete and the PLAY RECAP shows no failures.
- Using AAP: after the Git push and a Controller project sync, the job templates listed under **What runs** exist in Controller.
- The component itself is verified only after you run its job template or playbook; Bootstrap generation alone does not install it.

## Troubleshooting

- Step 4 badge shows **Attention Needed**: open the missing field from the badge list.
- Bootstrap failed: see [Bootstrap execution](../preflight-user-guide/bootstrap-execution.md) and [Troubleshooting](../preflight-user-guide/troubleshooting.md), or ask the Assistant with the error line.

<!-- generated:begin status -->
## Implementation status

**Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
<!-- generated:end status -->
