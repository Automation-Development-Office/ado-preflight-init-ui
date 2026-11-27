---
title: OpenShift Dev Spaces
component: devspaces
keywords: openshift dev spaces, devspaces, ocp_devspaces, ocp_routes, openshift
---

# OpenShift Dev Spaces
<!-- help-id: component.devspaces -->

Deploy and configure Dev Spaces.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** OpenShift Dev Spaces (`devspaces`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **OpenShift Dev Spaces** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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
| GitOps repository URL | `component_config.devspaces.gitops_repo_url` | — | No | — |
| GitOps revision | `component_config.devspaces.gitops_revision` | `main` | No | — |
| Resource path (blank = gitops/environment/devspaces/resources) | `component_config.devspaces.gitops_path` | — | No | — |
| Argo CD namespace | `component_config.devspaces.gitops_namespace` | `openshift-gitops` | No | — |
| Argo CD project | `component_config.devspaces.gitops_project` | `default` | No | — |
| Destination cluster API | `component_config.devspaces.gitops_destination` | `https://kubernetes.default.svc` | No | — |
| Replicas | `component_config.devspaces.replicas` | `1` | No | — |
| Namespace | `component_config.devspaces.namespace` | `openshift-devspaces` | No | — |
| Sample display name | `component_config.devspaces.custom_sample_display_name` | `ADO` | No | — |
| Sample description | `component_config.devspaces.custom_sample_description` | `ADO default Dev Spaces workspace` | No | — |
| Sample tags (comma-separated) | `component_config.devspaces.custom_sample_tags` | `ado` | No | Example: ado,ansible |
| Sample git / devfile URL | `component_config.devspaces.custom_sample_url` | — | No | HTTPS or SSH URL to a repo that contains a root (or .devfile.yaml) for the workspace |
| Default devfile URL (optional) | `component_config.devspaces.default_devfile_url` | — | No | — |
| Default workspace container image | `component_config.devspaces.default_workspace_image` | — | No | — |
| Che / Dev Spaces image tag (optional) | `component_config.devspaces.che_image_tag` | — | No | — |
| Dashboard image (optional) | `component_config.devspaces.dashboard_image` | — | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.devspaces.delivery_mode` | `direct` |
| `component_config.devspaces.hostname` | — |
| `component_config.devspaces.storage` | — |
| `component_config.devspaces.disable_default_samples` | `true` |
| `component_config.devspaces.customize_workspace` | `false` |
| `component_config.devspaces.custom_sample_enabled` | `false` |
| `component_config.devspaces.custom_sample_icon_source` | `bundled` |
| `component_config.devspaces.custom_sample_icon_filename` | — |
| `component_config.devspaces.custom_sample_icon_base64` | — |
| `component_config.devspaces.custom_sample_icon_mediatype` | `image/png` |
| `component_config.devspaces.status_exporter_enabled` | `true` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `devspaces` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `all_namespaces_install` | `true` |
| `app_namespace` | `openshift-devspaces` |
| `custom_sample_description` | `ADO default Dev Spaces workspace` |
| `custom_sample_display_name` | `ADO` |
| `custom_sample_enabled` | `false` |
| `custom_sample_icon_source` | `bundled` |
| `custom_sample_tags` | `ado` |
| `custom_sample_url` | — |
| `customize_workspace` | `false` |
| `dashboard_image` | — |
| `default_devfile_url` | — |
| `default_workspace_image` | — |
| `devspaces_namespace` | `openshift-devspaces` |
| `disable_default_samples` | `true` |
| `name_space` | `openshift-operators` |
| `ocp_devspaces_custom_sample_enabled` | `false` |
| `ocp_devspaces_custom_sample_icon_source` | `bundled` |
| `ocp_devspaces_customize_workspace` | `false` |
| `ocp_devspaces_dashboard_image` | — |
| `ocp_devspaces_default_devfile_url` | — |
| `ocp_devspaces_default_workspace_image` | — |
| `ocp_devspaces_disable_default_samples` | `true` |
| `ocp_devspaces_status_exporter_enabled` | `true` |
| `operator_channel` | `stable` |
| `operator_name` | `devspaces` |
| `operator_namespace` | `openshift-operators` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `status_exporter_enabled` | `true` |

Structured defaults (lists/maps): `ocp_devspaces_custom_samples`.
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `devspaces` from channel `stable` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `openshift-operators`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy DevSpaces | `playbooks/devspaces/ado-deploy-and-configure-bootstrap.yml` | `ocp_devspaces`, `ocp_routes` |

Roles used (collection 2.1.4): `ocp_devspaces`, `ocp_routes`. Each role's README is in the bundle: search the role name in **Documentation**.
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
