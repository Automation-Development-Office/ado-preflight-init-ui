---
title: Developer Hub
component: dev_hub
keywords: developer hub, dev_hub, ocp_dev_hub, openshift
---

# Developer Hub
<!-- help-id: component.dev_hub -->

Deploy and configure Developer Hub.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Developer Hub (`dev_hub`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Developer Hub** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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
| Replicas | `component_config.dev_hub.replicas` | `1` | No | — |
| Instance name | `component_config.dev_hub.instance_name` | `devhub` | No | Backstage CR name. Example: devhub |
| GitLab host | `component_config.dev_hub.gitlab_host` | — | No | — |
| Catalog location URL | `component_config.dev_hub.catalog_url` | — | No | Optional catalog-info.yaml URL in GitLab. |
| Keycloak realm | `component_config.dev_hub.keycloak_realm` | — | No | Example: myrealm |
| Keycloak client ID | `component_config.dev_hub.keycloak_client_id` | `rhdh` | No | Default: rhdh |
| OIDC client secret (optional) | `component_config.dev_hub.oidc_client_secret` | — (secret; never shown) | No | Leave empty to fetch from Keycloak after Deploy RHBK Client. |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.dev_hub.hostname` | — |
| `component_config.dev_hub.storage` | — |
| `component_config.dev_hub.gitlab_token` | — (secret; never shown) |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.dev_hub` in the preflight JSON:

- OIDC Auth (`oidc`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `dev_hub` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `all_namespaces_install` | `true` |
| `dev_hub_catalog_url` | — |
| `dev_hub_gitlab_host` | `gitlab-git.{{ bootstrap_resolve_component_app_domain }}` |
| `dev_hub_hostname` | `backstage-devhub-rhdh.{{ bootstrap_resolve_component_app_domain }}` |
| `dev_hub_instance_name` | `devhub` |
| `dev_hub_keycloak_client_id` | `rhdh` |
| `dev_hub_keycloak_realm` | `{{ rhbk_realm | default(ocp_rhbk_realm, true) | default('', true) }}` |
| `name_space` | `rhdh` |
| `operator_channel` | `fast` |
| `operator_csv_contains` | `rhdh-operator` |
| `operator_deployment_pattern` | `rhdh-operator` |
| `operator_name` | `rhdh` |
| `operator_name_substring` | `rhdh-operator` |
| `operator_namespace` | `openshift-operators` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_subscription_namespace` | `openshift-operators` |
| `operator_wait_namespace` | `openshift-operators` |
| `operatorgroup` | `global-operators` |
| `storage_size` | `10Gi` |

Structured defaults (lists/maps): `operator_subscription_remove_stale`.
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `rhdh` from channel `fast` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `openshift-operators`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy Dev Hub | `playbooks/dev_hub/ado-deploy-install-bootstrap.yml` | `ocp_dev_hub` |
| ADO \| Deploy Dev Hub OIDC | `playbooks/dev_hub/ado-deploy-oidc-bootstrap.yml` | `ocp_dev_hub` |

Roles used (collection 2.1.4): `ocp_dev_hub`. Each role's README is in the bundle: search the role name in **Documentation**.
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
