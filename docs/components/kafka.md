---
title: Kafka
component: kafka
keywords: kafka, kafka_install, ocp_routes, openshift, standalone / rhel
---

# Kafka
<!-- help-id: component.kafka -->

Deploy and configure Kafka / Strimzi.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Kafka (`kafka`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift, Standalone / RHEL
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Kafka** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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
| `component_config.kafka.hostname` | — |
| `component_config.kafka.storage` | — |
| `component_config.kafka.replicas` | `1` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `kafka` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `all_namespaces_install` | `true` |
| `installPlanApproval` | `Automatic` |
| `kafka_install_cluster_name` | `kafka-cluster` |
| `kafka_install_create_cr` | `true` |
| `kafka_install_create_route` | `true` |
| `kafka_install_data_volume_capacity` | `10Gi` |
| `kafka_install_image` | `confluentinc/cp-server:7.6.0` |
| `kafka_install_replicas` | `1` |
| `kafka_install_route_domain` | `{{ bootstrap_resolve_component_app_domain }}` |
| `name_space` | `cfk-operator` |
| `operator_channel` | `3.3` |
| `operator_csv_contains` | `confluent-for-kubernetes` |
| `operator_install_timeout` | `900` |
| `operator_name` | `confluent-for-kubernetes` |
| `operator_name_substring` | `confluent-for-kubernetes` |
| `operator_poll_interval` | `10` |
| `operator_source` | `certified-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_starting_csv` | — |
| `operator_subscription_namespace` | `confluent-operator-system` |
| `operatorgroup` | `cfk-operator-group` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `confluent-for-kubernetes` from channel `3.3` using catalog source `certified-operators` in `openshift-marketplace`, subscribed in namespace `confluent-operator-system`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy Kafka | `playbooks/kafka/ado-deploy-and-configure-bootstrap.yml` | `kafka_install`, `ocp_routes` |
| ADO \| Setup Kafka Alerting | `playbooks/kafka/ado-setup-alerting-bootstrap.yml` | — |

Roles used (collection 2.1.4): `kafka_install`, `ocp_routes`. Each role's README is in the bundle: search the role name in **Documentation**.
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
