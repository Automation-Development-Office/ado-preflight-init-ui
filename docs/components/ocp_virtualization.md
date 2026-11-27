---
title: OCP Virtualization
component: ocp_virtualization
keywords: ocp virtualization, ocp_virtualization, openshift virtualization, ocp_virtualization_install, openshift
---

# OCP Virtualization
<!-- help-id: component.ocp_virtualization -->

Installs the OpenShift Virtualization operator and waits for the HyperConverged resource.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** OCP Virtualization (`ocp_virtualization`)
- **Type:** Catalog component · Step 4 category **Operators**
- **Offered under:** OpenShift
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **OpenShift Virtualization** to install the CNV / HyperConverged operator on the cluster (`ocp_virtualization_install`). It is the prerequisite for running virtual machines on OpenShift; creating a VM is a different component, [openshift_virt](openshift_virt.md).

## Prerequisites

- OpenShift API URL and token (Step 3 OpenShift tab).
- OperatorHub catalog access for `kubevirt-hyperconverged`.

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
| Operator channel | `component_config.ocp_virtualization.channel` | `stable` | No | OLM channel for kubevirt-hyperconverged. Default: stable. |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.ocp_virtualization.enable_kube_secondary_dns` | `false` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `ocp_virtualization` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `all_namespaces_install` | `false` |
| `name_space` | `openshift-cnv` |
| `ocp_virtualization_install_hco_name` | `kubevirt-hyperconverged` |
| `ocp_virtualization_install_namespace` | `openshift-cnv` |
| `operator_channel` | `stable` |
| `operator_csv_contains` | `kubevirt-hyperconverged` |
| `operator_deployment_pattern` | `hco-operator` |
| `operator_install_timeout` | `1800` |
| `operator_name` | `kubevirt-hyperconverged` |
| `operator_name_substring` | `kubevirt-hyperconverged` |
| `operator_namespace` | `openshift-cnv` |
| `operator_poll_interval` | `10` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_subscription_namespace` | `openshift-cnv` |
| `operatorgroup` | `kubevirt-hyperconverged-group` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `kubevirt-hyperconverged` from channel `stable` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `openshift-cnv`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy OpenShift Virtualization | `playbooks/ocp_virtualization/ado-deploy-bootstrap.yml` | `ocp_virtualization_install` |

Roles used (collection 2.1.4): `ocp_virtualization_install`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the **Deploy OpenShift Virtualization** job template (`playbooks/ocp_virtualization/ado-deploy-bootstrap.yml`). The operator is installed when that job runs.

## Verify

- Step 4 badge reads **Ready** or **Not validated**; see the status below.
- After the job runs: the HyperConverged resource reports Available and the console shows the Virtualization section.

## Troubleshooting

- Operator not found — confirm the catalog source provides `kubevirt-hyperconverged`.
- Namespace or operator wait problems — [OCP wait operator namespace](../troubleshooting/ocp-wait-operator-namespace.md) and [OCP namespace CSV cleanup](../troubleshooting/ocp-namespace-csv-cleanup.md).

<!-- generated:begin status -->
## Implementation status

**Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
<!-- generated:end status -->
