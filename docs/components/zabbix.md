---
title: Zabbix
component: zabbix
keywords: zabbix, ocp_zabbix, openshift
---

# Zabbix
<!-- help-id: component.zabbix -->

Deploy and configure Zabbix.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Zabbix (`zabbix`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Zabbix** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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
| Replicas | `component_config.zabbix.replicas` | `1` | No | Workload replicas. Default is the component default (usually 1). |
| PostgreSQL PVC size | `component_config.zabbix.postgres_storage_size` | `10Gi` | No | — |
| PostgreSQL image (optional) | `component_config.zabbix.postgres_image` | — | No | — |
| PostgreSQL host:port | `component_config.zabbix.postgres_host` | — | No | — |
| PostgreSQL password | `component_config.zabbix.postgres_password` | — (secret; never shown) | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.zabbix.hostname` | — |
| `component_config.zabbix.storage` | — |
| `component_config.zabbix.saml_enabled` | `true` |
| `component_config.zabbix.database_type` | `postgres` |
| `component_config.zabbix.database_provision` | `true` |
| `component_config.zabbix.postgres_storage` | — |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.zabbix` in the preflight JSON:

- SAML SSO (`saml`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `zabbix` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `name_space` | `zabbix` |
| `zabbix_admin_user` | `Admin` |
| `zabbix_database_provision` | `true` |
| `zabbix_database_type` | `postgres` |
| `zabbix_db_name` | `zabbix` |
| `zabbix_db_user` | `zabbix` |
| `zabbix_hostname` | `zabbix.{{ bootstrap_resolve_component_app_domain }}` |
| `zabbix_mariadb_image` | `registry.redhat.io/rhel9/mariadb-105:latest` |
| `zabbix_saml_enabled` | `true` |
| `zabbix_server_image` | `zabbix/zabbix-server-pgsql:ubuntu-7.0-latest` |
| `zabbix_server_mysql_image` | `zabbix/zabbix-server-mysql:ubuntu-7.0-latest` |
| `zabbix_server_pgsql_image` | `zabbix/zabbix-server-pgsql:ubuntu-7.0-latest` |
| `zabbix_storage_size` | `20Gi` |
| `zabbix_web_image` | `zabbix/zabbix-web-nginx-pgsql:ubuntu-7.0-latest` |
| `zabbix_web_mysql_image` | `zabbix/zabbix-web-nginx-mysql:ubuntu-7.0-latest` |
| `zabbix_web_pgsql_image` | `zabbix/zabbix-web-nginx-pgsql:ubuntu-7.0-latest` |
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
| ADO \| Deploy Zabbix | `playbooks/zabbix/ado-deploy-install-bootstrap.yml` | `ocp_zabbix` |
| ADO \| Configure Zabbix SAML | `playbooks/zabbix/ado-configure-saml-bootstrap.yml` | `ocp_zabbix` |

Roles used (collection 2.1.4): `ocp_zabbix`. Each role's README is in the bundle: search the role name in **Documentation**.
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
