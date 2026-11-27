---
title: Pega
component: pega
keywords: pega, ocp_pega, openshift
---

# Pega
<!-- help-id: component.pega -->

Deploy and configure Pega.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Pega (`pega`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Pega** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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
| Local database chart path | `component_config.pega.database_chart_path` | — | No | — |
| Local database values file | `component_config.pega.database_values_file` | — | No | — |
| Namespace | `component_config.pega.namespace` | `pega` | No | — |
| Release name | `component_config.pega.release_name` | `pega` | No | — |
| Local Pega chart path | `component_config.pega.chart_path` | — | No | — |
| Local Pega values file | `component_config.pega.values_file` | — | No | — |
| Disconnected registry hosts (comma-separated) | `component_config.pega.allowed_registries` | — | No | — |
| Preinstalled Helm binary | `component_config.pega.helm_binary` | `helm` | No | — |
| Helm wait timeout | `component_config.pega.timeout` | `20m0s` | No | — |
| Local OpenSearch chart path | `component_config.pega.opensearch_chart_path` | — | No | — |
| Local OpenSearch values file | `component_config.pega.opensearch_values_file` | — | No | — |
| Local Pega Backing Services chart path | `component_config.pega.backingservices_chart_path` | — | No | — |
| Local Pega Backing Services values file | `component_config.pega.backingservices_values_file` | — | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.pega.database_mode` | `new` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `pega` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `name_space` | `pega` |
| `pega_namespace` | `pega` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

The collection defaults for this component do not name an operator subscription. Check the role README for any image or package sources it needs.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy Pega | `playbooks/pega/ado-install-and-configure-bootstrap.yml` | `ocp_pega` |

Roles used (collection 2.1.4): `ocp_pega`. Each role's README is in the bundle: search the role name in **Documentation**.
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
