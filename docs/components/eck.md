---
title: Elastic (ECK)
component: eck
keywords: elastic (eck), eck, install_elastic, ocp_routes, openshift, standalone / rhel
---

# Elastic (ECK)
<!-- help-id: component.eck -->

Deploy and configure Elastic Cloud on Kubernetes.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Elastic (ECK) (`eck`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift, Standalone / RHEL
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Elastic (ECK)** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.eck.hostname` | — |
| `component_config.eck.storage` | — |
| `component_config.eck.replicas` | `1` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `eck` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `all_namespaces_install` | `true` |
| `eck_cluster_name` | `elasticsearch` |
| `eck_create_elasticsearch_cr` | `true` |
| `eck_create_kibana_cr` | `true` |
| `eck_create_routes` | `true` |
| `eck_elasticsearch_hostname` | `elasticsearch.{{ bootstrap_resolve_component_app_domain }}` |
| `eck_kibana_hostname` | `kibana.{{ bootstrap_resolve_component_app_domain }}` |
| `eck_lab_user` | `kibana` |
| `eck_replicas` | `1` |
| `eck_version` | `8.12.0` |
| `installPlanApproval` | `Automatic` |
| `install_elastic_eck_create_elasticsearch_cr` | `true` |
| `install_elastic_eck_create_kibana_cr` | `true` |
| `install_elastic_eck_create_lab_user` | `true` |
| `install_elastic_eck_create_routes` | `true` |
| `install_elastic_eck_es_hostname` | `elasticsearch.{{ bootstrap_resolve_component_app_domain }}` |
| `install_elastic_eck_kibana_hostname` | `kibana.{{ bootstrap_resolve_component_app_domain }}` |
| `install_elastic_eck_lab_user` | `kibana` |
| `name_space` | `elastic` |
| `operator_channel` | `stable` |
| `operator_csv_contains` | `elasticsearch-eck-operator` |
| `operator_install_timeout` | `900` |
| `operator_name` | `elasticsearch-eck-operator-certified` |
| `operator_name_substring` | `elasticsearch-eck-operator` |
| `operator_poll_interval` | `10` |
| `operator_source` | `certified-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_starting_csv` | — |
| `operator_subscription_namespace` | `eck-operator` |
| `operatorgroup` | `eck-operator-group` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `elasticsearch-eck-operator-certified` from channel `stable` using catalog source `certified-operators` in `openshift-marketplace`, subscribed in namespace `eck-operator`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy ECK | `playbooks/eck/ado-deploy-and-configure-bootstrap.yml` | `install_elastic`, `ocp_routes` |

Roles used (collection 2.1.4): `install_elastic`, `ocp_routes`. Each role's README is in the bundle: search the role name in **Documentation**.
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
