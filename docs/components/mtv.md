---
title: Migration Toolkit for Virtualization
component: mtv
keywords: migration toolkit for virtualization, mtv, ocp_mtv, openshift
---

# Migration Toolkit for Virtualization
<!-- help-id: component.mtv -->

Install Migration Toolkit for Virtualization.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Migration Toolkit for Virtualization (`mtv`)
- **Type:** Catalog component · Step 4 category **Operators**
- **Offered under:** OpenShift
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Migration Toolkit for Virtualization** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| Operator Channel | `component_config.mtv.channel` | `release-v2.12` | No | Catalog channel for mtv-operator. Default: release-v2.12 (must exist in Software Catalog). |
| Namespace | `component_config.mtv.namespace` | `openshift-mtv` | No | Operator namespace. Default: openshift-mtv. |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `mtv` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `all_namespaces_install` | `false` |
| `name_space` | `openshift-mtv` |
| `ocp_mtv_controller_name` | `forklift-controller` |
| `ocp_mtv_olm_managed` | `true` |
| `operator_channel` | `release-v2.12` |
| `operator_csv_contains` | `mtv-operator` |
| `operator_deployment_pattern` | `forklift-operator` |
| `operator_install_timeout` | `1800` |
| `operator_name` | `mtv-operator` |
| `operator_name_substring` | `mtv-operator` |
| `operator_namespace` | `openshift-mtv` |
| `operator_poll_interval` | `10` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_subscription_namespace` | `openshift-mtv` |
| `operatorgroup` | `migration` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `mtv-operator` from channel `release-v2.12` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `openshift-mtv`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy MTV | `playbooks/mtv/ado-deploy-bootstrap.yml` | `ocp_mtv` |

Roles used (collection 2.1.4): `ocp_mtv`. Each role's README is in the bundle: search the role name in **Documentation**.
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
