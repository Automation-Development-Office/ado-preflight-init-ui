---
title: OCP Compliance
component: ocp_compliance
keywords: ocp compliance, ocp_compliance, openshift compliance operator, ocp_compliance_install, openshift
---

# OCP Compliance
<!-- help-id: component.ocp_compliance -->

Install OpenShift Compliance Operator.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** OCP Compliance (`ocp_compliance`)
- **Type:** Catalog component · Step 4 category **Operators**
- **Offered under:** OpenShift
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **OCP Compliance** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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
| Operator namespace | `component_config.ocp_compliance.operator_namespace` | `openshift-compliance` | No | Namespace for the Compliance Operator. Default: openshift-compliance. |
| Operator channel | `component_config.ocp_compliance.operator_channel` | `stable` | No | OLM channel. Default: stable. |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.ocp_compliance.namespace` | `openshift-compliance` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `ocp_compliance` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `all_namespaces_install` | `false` |
| `name_space` | `openshift-compliance` |
| `ocp_compliance_install_operator_namespace` | `openshift-compliance` |
| `operator_channel` | `stable` |
| `operator_csv_contains` | `compliance-operator` |
| `operator_install_timeout` | `900` |
| `operator_name` | `compliance-operator` |
| `operator_name_substring` | `compliance-operator` |
| `operator_namespace` | `openshift-compliance` |
| `operator_poll_interval` | `10` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_subscription_namespace` | `openshift-compliance` |
| `operatorgroup` | `compliance-operator` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `compliance-operator` from channel `stable` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `openshift-compliance`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy OpenShift Compliance Operator | `playbooks/ocp_compliance/ado-deploy-bootstrap.yml` | `ocp_compliance_install` |

Roles used (collection 2.1.4): `ocp_compliance_install`. Each role's README is in the bundle: search the role name in **Documentation**.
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
