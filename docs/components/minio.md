---
title: MinIO
component: minio
keywords: minio, ocp_minio, ocp_routes, openshift
---

# MinIO
<!-- help-id: component.minio -->

Deploy and configure MinIO.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** MinIO (`minio`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **MinIO** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

## Prerequisites

- Step 1 complete (environment, platform, vault password) and Step 2 Git settings if you generate a repository.
- Connection details for the platform this component targets are set in Step 3 (for example the OpenShift API URL and token).

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- Root password
- Keycloak hostname (MinIO OIDC)
- Keycloak realm (MinIO OIDC)
- Keycloak admin password (MinIO OIDC)
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| Root user | `component_config.minio.root_user` | `minioadmin` | No | — |
| Keycloak hostname (required) | `component_config.minio.keycloak_hostname` | — | No | Route host only, no https://. Example: keycloak.apps.example.com |
| Realm (required) | `component_config.minio.keycloak_realm` | — | No | Required when OIDC is enabled. Enter your Keycloak realm name. |
| Keycloak admin user (required) | `component_config.minio.keycloak_admin_user` | `admin` | No | Used to create/update the MinIO client or fetch its secret. |
| Keycloak admin password (required) | `component_config.minio.keycloak_admin_password` | — (secret; never shown) | No | Stored in vault_minio.yml / vault_rhbk.yml — never logged. |
| OIDC client ID | `component_config.minio.oidc_client_id` | `minio` | No | Default: minio |
| OIDC display name | `component_config.minio.oidc_display_name` | `Keycloak` | No | Default: Keycloak |
| OIDC client secret | `component_config.minio.oidc_client_secret` | — (secret; never shown) | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.minio.hostname` | — |
| `component_config.minio.storage` | — |
| `component_config.minio.replicas` | `1` |
| `component_config.minio.root_password` | — (secret; never shown) |
| `component_config.minio.console_hostname` | — |
| `component_config.minio.api_hostname` | — |
| `component_config.minio.oidc_enabled` | `true` |
| `component_config.minio.keycloak_verify_ssl` | `false` |
| `component_config.minio.oidc_issuer` | — |
| `component_config.minio.oidc_config_url` | — |
| `component_config.minio.fetch_oidc_secret_from_rhbk` | `true` |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.minio` in the preflight JSON:

- OIDC Auth (`oidc`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `minio` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `minio_api_hostname` | `minio-api-{{ name_space | default('minio') }}.{{ bootstrap_resolve_co…` |
| `minio_console_hostname` | `minio-console-{{ name_space | default('minio') }}.{{ bootstrap_resolv…` |
| `minio_deployment_name` | `minio` |
| `minio_keycloak_namespace` | `keycloak` |
| `minio_keycloak_realm` | `{{ rhbk_realm | default(ocp_rhbk_realm, true) | default('', true) }}` |
| `minio_oidc_claim_name` | `policy` |
| `minio_oidc_client_id` | `minio` |
| `minio_oidc_display_name` | `Keycloak` |
| `minio_oidc_enabled` | `true` |
| `minio_oidc_policy_value` | `consoleAdmin` |
| `minio_root_user` | `minioadmin` |
| `minio_storage_size` | `20Gi` |
| `name_space` | `minio` |

Structured defaults (lists/maps): `oidc`.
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
| ADO \| Deploy MinIO | `playbooks/minio/ado-deploy-install-bootstrap.yml` | `ocp_minio`, `ocp_routes` |
| ADO \| Deploy MinIO OIDC | `playbooks/minio/ado-deploy-oidc-bootstrap.yml` | `ocp_minio` |

Roles used (collection 2.1.4): `ocp_minio`, `ocp_routes`. Each role's README is in the bundle: search the role name in **Documentation**.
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

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
