---
title: ACS Security
component: acs
keywords: acs security, acs, red hat advanced cluster security (acs), acs_report, acs_upload_policies, ocp_acs, openshift
---

# ACS Security
<!-- help-id: component.acs -->

Install Advanced Cluster Security.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** ACS Security (`acs`)
- **Type:** Catalog component · Step 4 category **Operators**
- **Offered under:** OpenShift
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **ACS Security** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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
| Admin password | `component_config.acs.admin_password` | — (secret; never shown) | No | Central admin password. Required: there is no default password. |
| Policies source (git URL or path) | `component_config.acs.policies_source` | — | No | — |
| Reports source (git URL or path) | `component_config.acs.reports_source` | — | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.acs.hostname` | — |
| `component_config.acs.storage` | — |
| `component_config.acs.namespace` | `stackrox` |
| `component_config.acs.policies_source_type` | `git` |
| `component_config.acs.reports_source_type` | `git` |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.acs` in the preflight JSON:

- RHACS vulnerability reports (job templates + workflow) (`acs_report`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `acs` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `acs_central_name` | `central` |
| `acs_delete_operator_generated_htpasswd` | `true` |
| `acs_namespace` | `stackrox` |
| `acs_policies_source` | — |
| `acs_policies_source_type` | — |
| `acs_reinstall` | `false` |
| `acs_report_cve_enrich` | `true` |
| `acs_report_cve_enrich_actionable_only` | `false` |
| `acs_report_cve_enrich_cluster` | `false` |
| `acs_report_cve_enrich_rh_images_only` | `false` |
| `acs_report_cve_enrich_security_view` | `true` |
| `acs_report_cve_enrich_sort` | `status` |
| `acs_reports_source` | — |
| `acs_reports_source_type` | — |
| `acs_route_name` | `central` |
| `all_namespaces_install` | `true` |
| `app_namespace` | `stackrox` |
| `name_space` | `openshift-operators` |
| `namespace` | `stackrox` |
| `ocp_acs_central_cpu_limit` | `2` |
| `ocp_acs_central_cpu_request` | `500m` |
| `ocp_acs_central_db_cpu_limit` | `2` |
| `ocp_acs_central_db_cpu_request` | `500m` |
| `ocp_acs_central_db_memory_limit` | `4Gi` |
| `ocp_acs_central_db_memory_request` | `1Gi` |
| `ocp_acs_central_memory_limit` | `4Gi` |
| `ocp_acs_central_memory_request` | `1Gi` |
| `ocp_acs_central_name` | `central` |
| `ocp_acs_delete_operator_generated_htpasswd` | `true` |
| `ocp_acs_disable_scanner_v4` | `true` |

13 more scalar defaults are in `components_defaults.yml` in the collection.
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `rhacs-operator` from channel `stable` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `openshift-operators`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy ACS | `playbooks/acs/ado-deploy-and-configure-bootstrap.yml` | `ocp_acs`, `acs_upload_policies` |
| ADO \| ACS RHACS Vulnerability Report | `playbooks/acs/ado-acs-report.yml` | `acs_report` |
| ADO \| ACS RHACS Report (Red Hat Source) | `playbooks/acs/ado-acs-report.yml` | `acs_report` |
| ADO \| ACS RHACS Report (Raw) | `playbooks/acs/ado-acs-report.yml` | `acs_report` |
| ADO \| ACS RHACS Report (Age) | `playbooks/acs/ado-acs-report.yml` | `acs_report` |
| ADO \| ACS RHACS Report (CVE Enriched) | `playbooks/acs/ado-acs-report.yml` | `acs_report` |

Roles used (collection 2.1.4): `acs_report`, `acs_upload_policies`, `ocp_acs`. Each role's README is in the bundle: search the role name in **Documentation**.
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
- Deploy ACS fails with `Failed to find exact match for platform.stackrox.io/v1alpha1.Central`: the Central CRD was not ready. See [ACS Central CRD not ready](../troubleshooting/acs-central-crd-not-ready.md). After the collection fix, retry Deploy ACS and keep the existing operator, PVCs, and namespace. Leave `acs_reinstall` disabled.
- Deploy ACS creates Central, then fails because Central is `Tainted` with reason `UnsafeRBAC`: RHACS 5.0.2 refused to reconcile because default `edit` or `admin` can create centrals. See [ACS Central unsafe RBAC](../troubleshooting/acs-central-unsafe-rbac.md). ADO does not change cluster RBAC.

<!-- generated:begin status -->
## Implementation status

**Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
<!-- generated:end status -->
