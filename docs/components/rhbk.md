---
title: RHBK (Keycloak)
component: rhbk
keywords: rhbk (keycloak), rhbk, install_rhbk, keycloak_login_events_exporter, ocp_routes, rhbk_client, rhbk_client_scope, rhbk_manage_federation, rhbk_manage_idp, rhbk_realm, rhbk_setup_mapper, openshift, standalone / rhel
---

# RHBK (Keycloak)
<!-- help-id: component.rhbk -->

Installs Red Hat Build of Keycloak on OpenShift or a RHEL host and manages realms, LDAP federation, LDAP group mapping, identity providers, application clients, token mappers, and shared client scopes.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** RHBK (Keycloak) (`rhbk`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift, Standalone / RHEL
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **RHBK (Keycloak)** to install Red Hat Build of Keycloak. The `install_rhbk` role installs the supported RHBK distribution only, never upstream Keycloak. Use the OpenShift target for the operator path or the RHEL / standalone target for a host install from a zip source.

RHBK is usually the identity provider for other components (Grafana, GitLab, Quay, and others). Realm, client, scope, federation, and mapper work are separate job templates.

Use **Test Connection** under Existing Keycloak connection and LDAP Federation → Connection to check hostname or LDAP reachability, TLS where it applies, credentials, realm or Users DN readability, and directory type. The check is read-only and optional. Changing those fields clears the last result. A failed or skipped test does not block Generate or Bootstrap.

When Test Connection detects FreeIPA / IdM and Directory type is still Generic LDAP, Preflight offers **Use detected FreeIPA / IdM directory type**. The current Directory type stays until you adopt the detection. LDAP Federation always restores required Keycloak default user mappers, including `username`. **Verify user synchronization** is optional and off by default; when enabled, Generate writes `rhbk_federation_verify_sync: true` for both Using AAP and Without AAP.

## Prerequisites

- OpenShift: OpenShift API URL and token, and the RHBK operator catalog.
- RHEL / standalone: a RHEL host with `dnf`, Java 21 and `unzip`, and one zip source (HTTP or Satellite URL, git repository, or the bootstrap `files/` zip).
- An admin password (or the standalone admin password in standalone mode).
- Database credentials are automatically managed for OpenShift installs (reuse existing `keycloak-db-secret` or generate once). Optional custom database username/password and PostgreSQL storage size live under Advanced database settings. Do not reuse the admin password as the database password.

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- Admin password
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| Display name | `component_config.rhbk.idp_name` | — | No | — |
| Alias | `component_config.rhbk.idp_alias` | — | Yes | — |
| Client ID | `component_config.rhbk.idp_client_id` | — | Yes | — |
| Client Secret | `component_config.rhbk.idp_client_secret` | — (secret; never shown) | Yes | — |
| Issuer URL | `component_config.rhbk.idp_discovery_url` | — | Yes | — |
| LDAP URL | `component_config.rhbk.federation_ldap_url` | — | Yes | — |
| Bind DN | `component_config.rhbk.federation_bind_dn` | — | Yes | — |
| Bind Password | `component_config.rhbk.federation_bind_password` | — (secret; never shown) | Yes | — |
| Users DN | `component_config.rhbk.federation_users_dn` | — | Yes | — |
| LDAP federation provider name | `component_config.rhbk.federation_name` | `LDAP` | Yes | — |
| LDAP groups DN | `component_config.rhbk.group_mapper_groups_dn` | — | No | — |
| Membership LDAP attribute | `component_config.rhbk.group_mapper_membership_attribute` | `member` | No | — |
| Group name LDAP attribute | `component_config.rhbk.group_mapper_group_name_attribute` | `cn` | No | — |
| Group object classes | `component_config.rhbk.group_mapper_group_object_classes` | `groupOfNames` | No | — |
| Client scope name | `component_config.rhbk.client_scope_name` | `groups` | No | — |
| Protocol mapper name | `component_config.rhbk.client_scope_mapper_name` | `groups` | No | — |
| Token claim name | `component_config.rhbk.client_scope_mapper_claim` | `groups` | No | — |
| Realm | `component_config.rhbk.realm` | — | No | — |
| Admin user | `component_config.rhbk.admin_user` | `admin` | No | — |
| Admin password | `component_config.rhbk.admin_password` | — (secret; never shown) | Yes | Admin password for the existing Keycloak. Stored in vault_rhbk.yml. |
| Replicas | `component_config.rhbk.replicas` | `1` | No | — |
| Database username | `component_config.rhbk.db_user` | `keycloak` | No | PostgreSQL username for Keycloak (default keycloak). |
| Custom database password | `component_config.rhbk.db_password` | — (secret; never shown) | No | Optional. Leave blank for automatic management. Do not reuse the Keycloak admin password. If a database already exists, a conflicting custom password stops the… |
| PostgreSQL storage size | `component_config.rhbk.postgres_storage_size` | — | No | Optional PVC size for managed PostgreSQL (for example 10Gi). Leave blank for the collection default. |
| Issuer kind | `component_config.rhbk.ocp_rhbk_issuer_kind` | `ClusterIssuer` | No | cert-manager Issuer or ClusterIssuer kind. Lab default: ClusterIssuer. |
| Issuer name | `component_config.rhbk.ocp_rhbk_issuer_name` | `idm-acme` | No | Issuer name. Lab default: idm-acme. |
| VM hostname (KC_HOSTNAME) | `component_config.rhbk.standalone_hostname` | — | No | — |
| Zip URL (Satellite or HTTP) | `component_config.rhbk.standalone_zip_url` | — | No | — |
| Git repo URL | `component_config.rhbk.standalone_zip_git_repo` | — | No | — |
| Zip path in repo | `component_config.rhbk.standalone_zip_git_path` | — | No | — |
| Git branch / tag (optional) | `component_config.rhbk.standalone_zip_git_branch` | — | No | — |
| Admin user | `component_config.rhbk.standalone_admin_user` | `admin` | No | — |
| Admin password | `component_config.rhbk.standalone_admin_password` | — (secret; never shown) | No | — |
| Provider | `component_config.rhbk.idp_provider` | `oidc` | No | — |
| Mapping mode | `component_config.rhbk.group_mapper_sync_mode` | `READ_ONLY` | No | — |
| Membership attribute type | `component_config.rhbk.group_mapper_membership_attribute_type` | `DN` | No | — |
| Preserve group inheritance | `component_config.rhbk.group_mapper_preserve_inheritance` | `false` | No | — |
| Ignore missing groups | `component_config.rhbk.group_mapper_ignore_missing_groups` | `false` | No | — |
| Protocol | `component_config.rhbk.client_scope_protocol` | `openid-connect` | No | — |
| Token claim type | `component_config.rhbk.client_scope_mapper_claim_type` | `String` | No | — |
| Directory type | `component_config.rhbk.federation_provider` | `ldap` | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.rhbk.hostname` | — |
| `component_config.rhbk.storage` | — |
| `component_config.rhbk.client` | — |
| `component_config.rhbk.clients` | — |
| `component_config.rhbk.tls_mode` | — (secret; never shown) |
| `component_config.rhbk.cert_manager` | `false` |
| `component_config.rhbk.tls_crt` | — (secret; never shown) |
| `component_config.rhbk.tls_key` | — (secret; never shown) |
| `component_config.rhbk.standalone_zip` | — |
| `component_config.rhbk.standalone_zip_file` | — |
| `component_config.rhbk.standalone_zip_upload_path` | — |
| `component_config.rhbk.standalone_zip_source` | `url` |
| `component_config.rhbk.standalone_tls_crt` | — (secret; never shown) |
| `component_config.rhbk.standalone_tls_key` | — (secret; never shown) |
| `component_config.rhbk.standalone_rhn_org_id` | — |
| `component_config.rhbk.standalone_rhn_activation_key` | — (secret; never shown) |
| `component_config.rhbk.federation_verify_sync` | `false` |
| `component_config.rhbk.skip_tls_verify` | `false` |
| `component_config.rhbk.federation_skip_tls_verify` | `false` |
| `component_config.rhbk.federation_start_tls` | `false` |
| `component_config.rhbk.group_mapper_name` | — |
| `component_config.rhbk.group_mapper_claim` | `groups` |
| `component_config.rhbk.application_token_mappers` | — |
| `component_config.rhbk.client_mapper_name` | — |
| `component_config.rhbk.client_mapper_claim` | — |
| `component_config.rhbk.event_metrics_user_enabled` | `false` |
| `component_config.rhbk.login_events_exporter_enabled` | `false` |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.rhbk` in the preflight JSON:

- Install (`install`)
- Standalone (RHEL VM install) (`standalone`)
- Realm (`realm`)
- Application Clients (`client`)
- Identity Providers (`idp`)
- LDAP Federation (`federation`)
- Group Mapping (`group_mapper`)
- Shared Client Scopes (`client_scopes`)
- Token Mappers (`client_mappers`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `rhbk` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `cert_manager` | `false` |
| `create_rhbk_admin_user` | `true` |
| `event_metrics_user_enabled` | `false` |
| `install_rhbk_event_metrics_user_enabled` | `false` |
| `install_rhbk_metrics_enabled` | `true` |
| `install_rhbk_operator` | `true` |
| `install_rhbk_platform` | `openshift` |
| `install_rhbk_servicemonitor_enabled` | `true` |
| `keycloak_login_events_exporter_enabled` | `false` |
| `keycloak_login_events_exporter_namespace` | `grafana` |
| `keycloak_login_events_realms` | — (empty in Preflight; set for your environment) |
| `name_space` | `keycloak` |
| `ocp_rhbk_admin_user` | `admin` |
| `ocp_rhbk_hostname` | `keycloak.{{ bootstrap_resolve_component_app_domain }}` |
| `ocp_rhbk_http_edge` | `true` |
| `ocp_rhbk_realm` | — (empty in Preflight; set for your environment) |
| `ocp_rhbk_use_default_ingress_cert` | `false` |
| `operator_channel` | `stable-v26.2` |
| `operator_csv_contains` | `rhbk-operator` |
| `operator_name` | `rhbk-operator` |
| `operator_name_substring` | `rhbk-operator` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_subscription_namespace` | `keycloak` |
| `operatorgroup` | `rhbk-operator` |
| `postgres_db_name` | `keycloak` |
| `postgres_image` | `registry.redhat.io/rhel9/postgresql-15:latest` |
| `postgres_service_name` | `postgres-db` |
| `postgres_statefulset_name` | `postgresql-db` |
| `postgres_storage_class` | — |

14 more scalar defaults are in `components_defaults.yml` in the collection.

Structured defaults (lists/maps): `openshift_oidc_auth`.
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `rhbk-operator` from channel `stable-v26.2` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `keycloak`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy RHBK | `playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml` | `install_rhbk`, `ocp_routes` |
| ADO \| Install RHBK Standalone | `playbooks/rhbk/ado-install-rhbk-standalone-bootstrap.yml` | `install_rhbk` |
| ADO \| Deploy RHBK Client | `playbooks/rhbk/ado-manage-client-bootstrap.yml` | `rhbk_client` |
| ADO \| RHBK EntraID | `playbooks/rhbk/ado-manage-entraid-idp.yml` | `rhbk_manage_idp` |
| ADO \| Deploy RHBK Realm | `playbooks/rhbk/ado-manage-realm-bootstrap.yml` | `rhbk_realm` |
| ADO \| RHBK LDAP Federation | `playbooks/rhbk/ado-realm-bootstrap.yml` | `rhbk_realm`, `rhbk_manage_federation` |
| ADO \| RHBK LDAP Group Mapper | `playbooks/rhbk/ado-setup-mapper-bootstrap.yml` | `rhbk_setup_mapper` |
| ADO \| RHBK Client Scopes | `playbooks/rhbk/ado-manage-client-scope-bootstrap.yml` | `rhbk_client_scope` |
| ADO \| RHBK login events exporter | `playbooks/rhbk/ado-rhbk-login-events-exporter-bootstrap.yml` | `keycloak_login_events_exporter` |

Roles used (collection 2.1.4): `install_rhbk`, `keycloak_login_events_exporter`, `ocp_routes`, `rhbk_client`, `rhbk_client_scope`, `rhbk_manage_federation`, `rhbk_manage_idp`, `rhbk_realm`, `rhbk_setup_mapper`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the RHBK job templates under **What runs**. **Install RHBK** authorizes operator/Postgres/Keycloak/TLS only. Realm, LDAP Federation, Group Mapping, Identity Providers, Application Clients, Token Mappers, Shared Client Scopes, and login-events-exporter each require their own Step 4 option. Selecting a child never creates the parent. Group Mapping is not an OIDC token mapper. Token Mappers nest under Application Clients; Group Mapping nests under LDAP Federation.

> After rebuilding the local ADO collection into Preflight, the generated **What runs** table updates to show Deploy RHBK without realm/federation/mapper roles. Until then, trust this section and [Install vs Day-2 scope](../troubleshooting/rhbk-execution-scope-install-vs-day2.md) over the stale bundled table.

## Verify

- Step 4 badge reads **Ready**.
- After the job runs: the Keycloak route answers and the admin console accepts the admin login.
- Step 5 **RHBK execution plan** lists only selected operations (Install + Realm must not list Federation).

## Troubleshooting

- **Attention Needed** — a selected operation is missing a required field (admin password, LDAP groups DN, token mapper target client, and others).
- LDAP Group Mapping vs token mappers — [RHBK LDAP Group Mapping and Application Token Mappers](../troubleshooting/rhbk-ldap-group-mapping-and-token-mappers.md).
- Install ran federation unexpectedly — [Install vs Day-2 scope](../troubleshooting/rhbk-execution-scope-install-vs-day2.md).
- Client-only playbook selection — see [RHBK client-only playbooks](../troubleshooting/rhbk-client-only-playbooks.md).
- Blank LDAP federation URL — [RHBK LDAP federation blank URL](../troubleshooting/rhbk-ldap-federation-blank-url.md).
- OAuth fields inherited unexpectedly — [RHBK OAuth inherit fields](../troubleshooting/rhbk-oauth-inherit-fields.md).

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
