---
title: Grafana
component: grafana
keywords: grafana, grafana_create_datasource, grafana_install, grafana_manage_folders, grafana_upload_alerts, grafana_upload_dashboards, install_grafana, ocp_component_route, openshift, standalone / rhel
---

# Grafana
<!-- help-id: component.grafana -->

Deploys Grafana on OpenShift with the Grafana Operator, or on a RHEL host, and can configure OIDC, email, datasources, folders, dashboards, and alerts.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Grafana (`grafana`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift, Standalone / RHEL
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **Grafana** to deploy Grafana through ADO. On OpenShift the `grafana_install` role uses the Grafana Operator with PVC `grafana-pvc` mounted at `/var/lib/grafana`, admin credentials, an OpenShift Route, optional Keycloak OIDC, and either embedded SQLite or PostgreSQL. On RHEL the `install_grafana` role installs it on the host.

Datasources, folders, dashboards, and alerts are separate job templates so you can run only what you need.

## Prerequisites

- OpenShift API URL and token (Step 3 OpenShift tab), or the RHEL host details for the standalone install.
- The Grafana Operator subscription in the target namespace when installing from scratch.
- An admin password (or API key).
- OIDC: Grafana uses one editable Keycloak URL, realm and administrator login. Saved RHBK values fill empty fields even when RHBK is not selected for this run, and every field stays editable. You can also paste a client ID, secret and complete issuer URL without discovery. Selecting Grafana OIDC does not install or execute RHBK. Datasources, dashboards and OIDC can configure an existing Grafana without reinstalling it.
- PostgreSQL: either let ADO deploy an in-cluster PostgreSQL 15 or point at an external database.

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- Admin password
- Keycloak hostname (Grafana OIDC)
- Keycloak realm (Grafana OIDC)
- OIDC client secret
- OIDC issuer URL
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| Admin user | `component_config.grafana.admin_user` | `admin` | No | — |
| Admin password | `component_config.grafana.admin_password` | — (secret; never shown) | Yes | — |
| Grafana API token (optional) | `component_config.grafana.api_key` | — (secret; never shown) | No | Grafana service-account token. Used instead of the admin password when set. This is not the Prometheus token on the Datasources tab. |
| Replicas | `component_config.grafana.replicas` | `1` | No | — |
| PostgreSQL PVC size | `component_config.grafana.postgres_storage_size` | `5Gi` | No | — |
| PostgreSQL image (optional) | `component_config.grafana.postgres_image` | — | No | — |
| PostgreSQL host:port | `component_config.grafana.postgres_host` | — | No | — |
| PostgreSQL database | `component_config.grafana.postgres_database` | `grafana` | No | — |
| PostgreSQL user | `component_config.grafana.postgres_user` | `grafana` | No | — |
| PostgreSQL password | `component_config.grafana.postgres_password` | — (secret; never shown) | No | — |
| VM hostname | `component_config.grafana.standalone_hostname` | — | No | — |
| IP note (inventory) | `component_config.grafana.standalone_ip_note` | — | No | — |
| Admin user | `component_config.grafana.standalone_admin_user` | `admin` | No | — |
| Admin password | `component_config.grafana.standalone_admin_password` | — (secret; never shown) | No | — |
| HTTP port | `component_config.grafana.standalone_http_port` | `3000` | No | — |
| Airgap RPM path (Contoller) | `component_config.grafana.standalone_rpm_path` | — | No | — |
| Airgap RPM URL | `component_config.grafana.standalone_rpm_url` | — | No | — |
| SMTP Host | `component_config.grafana.email.smtp_host` | — | No | — |
| SMTP Port | `component_config.grafana.email.smtp_port` | `587` | No | — |
| SMTP User | `component_config.grafana.email.smtp_user` | — | No | — |
| SMTP Password | `component_config.grafana.email.smtp_password` | — (secret; never shown) | No | — |
| From Address | `component_config.grafana.email.from_address` | — | No | — |
| From Name | `component_config.grafana.email.from_name` | `Grafana` | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.grafana.hostname` | — |
| `component_config.grafana.storage` | — |
| `component_config.grafana.database_type` | `sqlite` |
| `component_config.grafana.database_provision` | `true` |
| `component_config.grafana.postgres_storage` | — |
| `component_config.grafana.folder_name` | — |
| `component_config.grafana.dashboards_source` | — |
| `component_config.grafana.group_cluster_dashboards` | `true` |
| `component_config.grafana.datasources` | — |
| `component_config.grafana.datasource_sources` | — |
| `component_config.grafana.folders` | — |
| `component_config.grafana.include_builtin_dashboards` | `true` |
| `component_config.grafana.extra_dashboards` | — |
| `component_config.grafana.alert_folders` | — |
| `component_config.grafana.email.enabled` | `false` |
| `component_config.grafana.oidc.enabled` | `true` |
| `component_config.grafana.oidc.client_id` | `grafana-client` |
| `component_config.grafana.oidc.client_secret` | — (secret; never shown) |
| `component_config.grafana.oidc.issuer` | — |
| `component_config.grafana.oidc.fetch_secret_from_rhbk` | `true` |
| `component_config.grafana.oidc.client_secret_manual` | `false` |
| `component_config.grafana.oidc.attach_groups_scope` | `false` |
| `component_config.grafana.alerts_enabled` | `false` |
| `component_config.grafana.standalone_tls_crt` | — (secret; never shown) |
| `component_config.grafana.standalone_tls_key` | — (secret; never shown) |
| `component_config.grafana.standalone_rhn_org_id` | — |
| `component_config.grafana.standalone_rhn_activation_key` | — (secret; never shown) |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.grafana` in the preflight JSON:

- Install (`install`)
- Standalone (RHEL VM install) (`standalone`)
- Datasources (`datasources`)
- Folders (`folders`)
- Dashboards (`dashboards`)
- Alerts (`alerts`)
- Deploy Grafana Alternate Route (`alternate_route`)
- Email / SMTP (`email`)
- OIDC Auth (`oidc`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `grafana` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `all_namespaces_install` | `false` |
| `dashboard_dir` | `../templates` |
| `grafana_admin_user` | `admin` |
| `grafana_alerts_enabled` | `false` |
| `grafana_dashboards_source` | — |
| `grafana_dashboards_type` | `templates` |
| `grafana_database_provision` | `true` |
| `grafana_database_type` | `sqlite` |
| `grafana_datasource` | `OpenshiftProd` |
| `grafana_dev_prometheus_url` | `https://thanos-querier-openshift-monitoring.{{ bootstrap_resolve_comp…` |
| `grafana_folder` | `Applications` |
| `grafana_group_cluster_dashboards` | `true` |
| `grafana_hostname` | `grafana.{{ bootstrap_resolve_component_app_domain }}` |
| `grafana_hostname_alt` | `grafana.{{ bootstrap_resolve_component_app_domain_alt }}` |
| `grafana_include_builtin_dashboards` | `true` |
| `grafana_install_admin_user` | `admin` |
| `grafana_postgres_database` | `grafana` |
| `grafana_postgres_host` | — |
| `grafana_postgres_image` | `registry.redhat.io/rhel9/postgresql-15:latest` |
| `grafana_postgres_name` | `grafana-postgres` |
| `grafana_postgres_ssl_mode` | `disable` |
| `grafana_postgres_storage_class` | — |
| `grafana_postgres_storage_size` | `5Gi` |
| `grafana_postgres_user` | `grafana` |
| `grafana_replicas` | `1` |
| `grafana_route_backend_port` | `grafana` |
| `grafana_route_backend_svc` | `grafana-service` |
| `grafana_route_name` | `grafana` |
| `grafana_route_name_alt` | `grafana-alt` |
| `grafana_route_tls_termination` | `edge` |

16 more scalar defaults are in `components_defaults.yml` in the collection.

Structured defaults (lists/maps): `grafana_alert_folders`, `grafana_datasource_sources`, `grafana_datasources`, `grafana_email`, `grafana_folders`, `oidc`, `route_labels`.
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `grafana-operator` from channel `v5` using catalog source `community-operators` in `openshift-marketplace`, subscribed in namespace `grafana`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy Grafana | `playbooks/grafana/ado-deploy-install-bootstrap.yml` | `grafana_install` |
| ADO \| Install Grafana Standalone | `playbooks/grafana/ado-install-grafana-standalone-bootstrap.yml` | `install_grafana` |
| ADO \| Deploy Grafana OIDC | `playbooks/grafana/ado-deploy-oidc-bootstrap.yml` | `grafana_install` |
| ADO \| Deploy Grafana Email | `playbooks/grafana/ado-deploy-email-bootstrap.yml` | `grafana_install` |
| ADO \| Deploy Grafana Datasource | `playbooks/grafana/ado-deploy-datasource-bootstrap.yml` | `grafana_create_datasource` |
| ADO \| Deploy Grafana Folders | `playbooks/grafana/ado-deploy-folders-bootstrap.yml` | `grafana_manage_folders` |
| ADO \| Deploy Grafana Dashboards | `playbooks/grafana/ado-deploy-dashboards-bootstrap.yml` | `grafana_upload_dashboards` |
| ADO \| Deploy Grafana Alerts | `playbooks/grafana/ado-deploy-alerts-bootstrap.yml` | `grafana_upload_alerts` |
| ADO \| Deploy Grafana Alternate Route | `playbooks/grafana/ado-create-custom-route.yml` | `ocp_component_route` |

Roles used (collection 2.1.4): `grafana_create_datasource`, `grafana_install`, `grafana_manage_folders`, `grafana_upload_alerts`, `grafana_upload_dashboards`, `install_grafana`, `ocp_component_route`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the Grafana job templates listed under **What runs** (Deploy Grafana, OIDC, Email, Datasource, Folders, Dashboards, Alerts, Alternate Route, and the standalone installer). Grafana is deployed when the job or generated playbook runs.

## Verify

- Step 4 badge reads **Ready** (admin password or API key present; Postgres and OIDC add fields when enabled).
- After the job runs: the Grafana route answers and you can sign in as the admin user.

## Troubleshooting

- **Attention Needed** — open the missing field from the badge list.
- OIDC fails with an empty realm or hostname — the play stops and prints the effective hostname, realm, and client ID before contacting Keycloak. See [Grafana OIDC inherit fields](../troubleshooting/grafana-oidc-inherit-fields.md).
- Grafana **OIDC Auth** can **Test Connection** and **Discover Clients** against the Keycloak URL and realm on the form. **Discover Clients** lists clients and does not read secrets. **Use Client** reads that client’s existing secret and fills the client ID, secret and complete realm issuer. Discovery also reports whether the selected client already has the `groups` client scope and whether role mapping requires it. Discovery does not change Keycloak. **Attach the existing realm groups client scope** is off by default. Tick it only to authorize Grafana OIDC to attach that scope. Without authorization, Grafana OIDC leaves the client unchanged and stops with guidance if it can inspect the client and groups is missing. Pasted client ID, secret and issuer still work without discovery or Keycloak administrator credentials when the client already allows groups. Preflight does not create the Keycloak client. Grafana OIDC requests the `groups` scope for group-to-role mapping.
- Empty dashboards or datasources after a Grafana restart — confirm Deployment volume `grafana-data` uses PVC `grafana-pvc`, not `emptyDir`. See [Grafana persistent storage](../troubleshooting/grafana-persistent-storage.md).
- Generate credential gate blocks `vars_grafana.yml` — nested Grafana secrets must be vault references. See [Grafana generate credential gate](../troubleshooting/grafana-vars-plaintext-secrets.md).
- PostgreSQL problems — [Grafana PostgreSQL](../troubleshooting/grafana-postgres.md).
- Namespace stuck terminating — [Grafana absent namespace stuck](../troubleshooting/grafana-absent-namespace-stuck.md).

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
