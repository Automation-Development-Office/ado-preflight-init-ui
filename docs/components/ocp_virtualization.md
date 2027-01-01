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

OpenShift Virtualization does not require ACM for installation or native cluster monitoring. The optional **Enable Multicluster Observability (Fleet Virt metrics)** checkbox automatically selects ACM and enables its Observability configuration, so Bootstrap also generates an ACM playbook. ACM provides centralized monitoring and historical metrics across managed clusters, and Thanos keeps those historical metrics in S3-compatible object storage. If you only need native virtualization monitoring, leave the checkbox unchecked. **Multicluster Observability and ACM**, after the **Field reference** table, has the details, including execution order.

## Prerequisites

- OpenShift API URL and token (Step 3 OpenShift tab).
- OperatorHub catalog access for `kubevirt-hyperconverged`.
- Only with Multicluster Observability: an S3-compatible bucket, endpoint, access key, and secret key. ACM is not a prerequisite otherwise.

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

### Multicluster Observability and ACM

OpenShift Virtualization does not require ACM. You can install it and use native cluster monitoring without ACM or S3 storage. If you only need native virtualization monitoring, leave **Enable Multicluster Observability (Fleet Virt metrics)** unchecked.

- **What it does.** Fleet Virt metrics uses ACM Multicluster Observability. ACM provides centralized monitoring and historical metrics across managed clusters. The Fleet Virtualization Overview stays empty without it.
- **Automatic ACM selection.** Checking the box automatically selects **ACM Operator** in Step 4 and enables its Observability configuration (`component_config.acm.observability_enabled`). Both forms edit the same setting.
- **S3 storage.** Thanos uses S3-compatible object storage for historical metrics. Fill in the S3 bucket, endpoint, access key, and secret key. The PVC storage class is optional.
- **Generated playbooks.** Bootstrap generates one playbook for each component: `playbooks/acm/ado-deploy-and-configure-bootstrap.yml` and `playbooks/ocp_virtualization/ado-deploy-bootstrap.yml`. **Also install Migration Toolkit for Virtualization (MTV)** adds a playbook in the same way.
- **Order without AAP.** The generated playbook list puts **Deploy ACM** first, so **Run Selected Playbooks** deploys ACM before OpenShift Virtualization by default.
- **Order with AAP.** The generated OpenShift workflow lists **Deploy ACM** before **Deploy OpenShift Virtualization**, but both are independent starting nodes. Controller starts them in parallel and neither waits for the other.
- **Turning it off.** Unchecking the box disables Observability and leaves ACM selected. To install without ACM, uncheck the box and also deselect **ACM Operator** in Step 4.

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

With `state=absent` the role finds the installed Subscription and CSV from the HyperConverged CRD, so a different supported package name or version is still removed. It stops if virtual machines, VM disks, snapshots, or other persistent data exist. Otherwise it deletes HyperConverged, waits for its components, then removes the operator. The namespace is deleted only after those resources are gone and the namespace is empty. Using AAP and Without AAP run the same playbook.

When Multicluster Observability added ACM, Bootstrap also generates **Deploy ACM**. Without AAP, ACM runs first by default. With AAP, the two workflow nodes start in parallel.

## Verify

- Step 4 badge reads **Ready** or **Not validated**; see the status below.
- After the job runs: the HyperConverged resource reports Available and the console shows the Virtualization section.
- After `state=absent`: HyperConverged and the discovered operator are gone. Existing VMs were not deleted by the uninstall. A second `state=absent` makes no further changes.

## Troubleshooting

- ACM was selected automatically, or an extra ACM playbook was generated — Multicluster Observability selects ACM. To install without ACM, uncheck it and deselect **ACM Operator** in Step 4. See [Multicluster Observability and ACM](#multicluster-observability-and-acm).
- Operator not found — confirm the catalog source provides the OpenShift Virtualization package. Uninstall looks up the installed CSV by the HyperConverged CRD.
- Uninstall stopped because VMs or disks exist — back up what you need, delete those resources, then rerun `state=absent`. See [OpenShift Virtualization uninstall blocked](../troubleshooting/ocp-virtualization-uninstall-blocked.md).
- Uninstall failed with remaining finalizers — read the job log and the hco-operator logs, then rerun `state=absent`. ADO does not clear finalizers. See [OpenShift Virtualization uninstall blocked](../troubleshooting/ocp-virtualization-uninstall-blocked.md).
- Namespace or operator wait problems — [OCP wait operator namespace](../troubleshooting/ocp-wait-operator-namespace.md) and [OCP namespace CSV cleanup](../troubleshooting/ocp-namespace-csv-cleanup.md).

## Known issues

### OpenShift Virtualization uninstall finds the installed operator

Earlier ADO releases matched a hardcoded operator name, so a supported install under another package or CSV name could be missed. Uninstall now discovers the Subscription and CSV that own the HyperConverged CRD. It does not delete the namespace as a substitute for operator removal, and it does not delete VMs or VM disks. Live cluster verification of this path is still pending; source tests cover renamed packages, versions, partial installs, and VM protection.

<!-- generated:begin status -->
## Implementation status

**Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
<!-- generated:end status -->
