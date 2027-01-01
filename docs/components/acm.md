---
title: ACM Operator
component: acm
keywords: acm operator, acm, red hat advanced cluster management (acm), ocp_acm, openshift
---

# ACM Operator
<!-- help-id: component.acm -->

Installs Red Hat Advanced Cluster Management on the OpenShift cluster and enables the console Fleet Management view.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** ACM Operator (`acm`)
- **Type:** Catalog component · Step 4 category **Operators**
- **Offered under:** OpenShift
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **ACM Operator** when this OpenShift cluster should run Advanced Cluster Management. The `ocp_acm` role creates the MultiClusterHub, waits until it is Running, keeps the ACM console component enabled, and enables the `acm` and `mce` console plug-ins so **Fleet Management** (or **All Clusters**) appears in the web console.

Multicluster Observability is optional. It provides centralized monitoring and historical metrics across managed clusters, and Thanos keeps those metrics in S3-compatible object storage. Enabling **Multicluster Observability (Fleet Virt metrics)** on the [OpenShift Virtualization](ocp_virtualization.md) form automatically selects ACM and turns this option on. OpenShift Virtualization itself does not require ACM.

Policy-mode field validation is not complete yet; the form does not check every policy setting.

## Prerequisites

- OpenShift API URL and token (Step 3 OpenShift tab).
- The ACM operator subscription and CSV installed. The role expects them to exist; they are normally created by the operator subscription and wait roles.
- For Observability: an S3 bucket, endpoint, access key, and secret key. The payload build rejects incomplete Observability settings.

<!-- generated:begin required-fields -->
## Required fields

With the default form values this component is **Ready**: no field is missing.
Enabling options can add required fields; the Step 4 badge lists whatever is currently missing.
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| S3 bucket | `component_config.acm.observability_s3_bucket` | — | No | Thanos metrics bucket. Example: acm-observability |
| S3 endpoint | `component_config.acm.observability_s3_endpoint` | — | No | Host:port without scheme. Example: minio.minio.svc:9000 |
| S3 access key | `component_config.acm.observability_s3_access_key` | — (secret; never shown) | No | Stored in vault_acm.yml |
| S3 secret key | `component_config.acm.observability_s3_secret_key` | — (secret; never shown) | No | Stored in vault_acm.yml |
| Operator Channel | `component_config.acm.channel` | `release-2.17` | No | Catalog channel for advanced-cluster-management. Lab default: release-2.17. |
| Policy name | `component_config.acm.policy_name` | `namespace-label` | No | — |
| Policy namespace on ACM hub | `component_config.acm.policy_namespace` | `policies` | No | — |
| Target namespace on managed clusters | `component_config.acm.policy_target_namespace` | — | No | — |
| Required label key | `component_config.acm.policy_label_key` | — (secret; never shown) | No | — |
| Required label value | `component_config.acm.policy_label_value` | — | No | — |
| Managed cluster set | `component_config.acm.policy_cluster_set` | — | No | — |
| Cluster selection label key | `component_config.acm.policy_selector_key` | — (secret; never shown) | No | — |
| Cluster selection label value | `component_config.acm.policy_selector_value` | — | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.acm.policy_enabled` | `false` |
| `component_config.acm.policy_remediation` | `inform` |
| `component_config.acm.observability_enabled` | `false` |
| `component_config.acm.observability_storage_class` | — |
| `component_config.acm.observability_s3_insecure` | `true` |
<!-- generated:end field-reference -->

### Multicluster Observability and ACM

**Enable Multicluster Observability** (`component_config.acm.observability_enabled`) is the same setting as **Enable Multicluster Observability (Fleet Virt metrics)** on the OpenShift Virtualization form.

- **Why ACM was selected.** Checking that box on the OpenShift Virtualization form automatically selects ACM and enables Observability here. OpenShift Virtualization does not require ACM for installation or native cluster monitoring, so users who only need native virtualization monitoring can leave the box unchecked.
- **What it provides.** ACM provides centralized monitoring and historical metrics across managed clusters. The role creates the `MultiClusterObservability` resource and the `thanos-object-storage` Secret in `open-cluster-management-observability`.
- **S3 storage.** Thanos uses S3-compatible object storage for historical metrics. The S3 bucket, endpoint, access key, and secret key are required while Observability is enabled. The PVC storage class is optional.
- **Generated playbooks.** Observability is configured by the ACM playbook, `playbooks/acm/ado-deploy-and-configure-bootstrap.yml`. With OpenShift Virtualization selected, Bootstrap generates two playbooks.
- **Order without AAP.** **Deploy ACM** is first in the generated playbook list and runs before **Deploy OpenShift Virtualization** by default.
- **Order with AAP.** The generated OpenShift workflow lists **Deploy ACM** first, but the two nodes are independent and start in parallel.
- **Turning it off.** Unchecking Observability on either form leaves ACM selected. Deselect **ACM Operator** in Step 4 if you do not want ACM.

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `acm` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `app_namespace` | `open-cluster-management` |
| `name_space` | `open-cluster-management` |
| `operator_channel` | `release-2.17` |
| `operator_deployment_pattern` | `multiclusterhub-operator` |
| `operator_name` | `advanced-cluster-management` |
| `operator_namespace` | `open-cluster-management` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_subscription_namespace` | `open-cluster-management` |
| `operatorgroup` | `open-cluster-management` |
| `storage_class` | — |
| `storage_size` | `20Gi` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `advanced-cluster-management` from channel `release-2.17` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `open-cluster-management`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy ACM | `playbooks/acm/ado-deploy-and-configure-bootstrap.yml` | `ocp_acm` |

Roles used (collection 2.1.4): `ocp_acm`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the **Deploy ACM** job template and playbook seed. The cluster changes when that job runs. With `state=absent` the role uninstalls ACM in dependency order: discovery, infrastructure, and observability resources first, then MultiClusterHub, then leftover hub objects this install created, then the ACM operator. Each delete waits for the operator to finish cleanup. Finalizers are never removed. Using AAP and Without AAP run the same playbook.

With Multicluster Observability enabled, the same job configures Observability after MultiClusterHub is Running. When ACM was added from OpenShift Virtualization, ACM runs before it by default without AAP. With AAP, the two workflow nodes start in parallel.

## Verify

- Step 4 badge reads **Ready**.
- After the job runs: the MultiClusterHub shows **Running** and the OpenShift console shows **Fleet Management** (or **All Clusters**).
- After `state=absent`: MultiClusterHub is gone. External S3 buckets, observability credentials, and user workload monitoring stay. A second `state=absent` makes no further changes.

## Troubleshooting

- ACM was selected automatically — check **Enable Multicluster Observability (Fleet Virt metrics)** on the OpenShift Virtualization form. See [Multicluster Observability and ACM](#multicluster-observability-and-acm).
- **Attention Needed** with Observability on — fill the S3 bucket, endpoint, access key, and secret key.
- Uninstall stopped because clusters are still managed, or because `AgentServiceConfig` exists — detach those clusters, or delete the infrastructure configuration yourself, then rerun `state=absent`. See [ACM uninstall stuck](../troubleshooting/acm-uninstall-stuck.md).
- Uninstall failed with remaining finalizers — read the job log, confirm the controller for each finalizer is running, then rerun `state=absent`. ADO does not clear finalizers. See [ACM uninstall stuck](../troubleshooting/acm-uninstall-stuck.md).
- [Troubleshooting](../preflight-user-guide/troubleshooting.md) for bootstrap-level failures.

## Known issues

### ACM uninstall waits for operator cleanup

Earlier ADO releases removed MultiClusterHub finalizers when deletion stalled. That skipped operator-managed cleanup and could leave orphaned resources. `state=absent` now waits for normal cleanup and fails with diagnostics if a resource stays. Custom resource definitions stay installed, matching the supported ACM uninstall. Live cluster verification of this path is still pending; source tests cover install, uninstall, a second uninstall, and reinstall.

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
