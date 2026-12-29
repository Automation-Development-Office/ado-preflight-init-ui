---
title: Quay
component: quay
keywords: quay, ocp_quay, ocp_routes, openshift
---

# Quay
<!-- help-id: component.quay -->

Deploy and configure Quay.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Quay (`quay`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Quay** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

## Prerequisites

- Step 1 complete (environment, platform, vault password) and Step 2 Git settings if you generate a repository.
- Connection details for the platform this component targets are set in Step 3 (for example the OpenShift API URL and token).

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
| Replicas | `component_config.quay.replicas` | `1` | No | — |
| Admin user | `component_config.quay.admin_user` | `quayadmin` | No | — |
| Admin password | `component_config.quay.admin_password` | — (secret; never shown) | Yes | — |
| MinIO API host | `component_config.quay.s3_hostname` | `minio.minio.svc` | No | Copied from MinIO vars when that tab is filled. Same-cluster default: minio.<namespace>.svc |
| MinIO API port | `component_config.quay.s3_port` | `9000` | No | Default: 9000 |
| MinIO namespace | `component_config.quay.s3_minio_namespace` | `minio` | No | Namespace of the existing MinIO. Default: minio |
| MinIO bucket | `component_config.quay.s3_bucket` | `quay` | No | Bucket created on the existing MinIO. Default: quay |
| MinIO access key | `component_config.quay.s3_access_key` | — (secret; never shown) | No | Copied from the MinIO tab root user when present |
| MinIO secret key | `component_config.quay.s3_secret_key` | — (secret; never shown) | No | Copied from the MinIO tab root password when present. Quay S3 only, not Keycloak. |
| OIDC client ID | `component_config.quay.oidc_client_id` | `quay` | No | Default: quay |
| Keycloak realm | `component_config.quay.keycloak_realm` | — | No | Required when OIDC is enabled. Enter your Keycloak realm name. |
| OIDC client secret | `component_config.quay.oidc_client_secret` | — (secret; never shown) | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.quay.hostname` | — |
| `component_config.quay.storage` | — |
| `component_config.quay.storage_backend` | `local` |
| `component_config.quay.use_minio` | `false` |
| `component_config.quay.s3_is_secure` | `false` |
| `component_config.quay.oidc_enabled` | `true` |
| `component_config.quay.fetch_oidc_secret_from_rhbk` | `true` |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.quay` in the preflight JSON:

- OIDC Auth (`oidc`)
- MinIO (`minio`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `quay` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `name_space` | `quay-enterprise` |
| `ocp_quay_admin_user` | `quayadmin` |
| `ocp_quay_hostname` | `quay.{{ bootstrap_resolve_component_app_domain }}` |
| `ocp_quay_image` | `registry.redhat.io/quay/quay-rhel8:v3.15.4` |
| `ocp_quay_redis_image` | `registry.redhat.io/rhel9/redis-6:latest` |
| `ocp_quay_s3_bucket` | `quay` |
| `ocp_quay_s3_hostname` | `minio.minio.svc` |
| `ocp_quay_s3_is_secure` | `false` |
| `ocp_quay_s3_minio_namespace` | `minio` |
| `ocp_quay_s3_port` | `9000` |
| `ocp_quay_storage_backend` | `local` |
| `operator_channel` | `stable-3.15` |
| `operator_name` | `quay-operator` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_subscription_namespace` | `quay-enterprise` |
| `operatorgroup` | `quay-operator-group` |
| `postgres_image` | `registry.redhat.io/rhel9/postgresql-15:latest` |
| `quay_admin_user` | `quayadmin` |
| `quay_hostname` | `quay.{{ bootstrap_resolve_component_app_domain }}` |
| `quay_image` | `registry.redhat.io/quay/quay-rhel8:v3.15.4` |
| `quay_keycloak_realm` | `{{ rhbk_realm | default(ocp_rhbk_realm, true) | default('', true) }}` |
| `quay_oidc_client_id` | `quay` |
| `quay_oidc_enabled` | `true` |
| `quay_oidc_service_id` | `keycloak` |
| `quay_redis_image` | `registry.redhat.io/rhel9/redis-6:latest` |
| `quay_storage_backend` | `local` |
| `storage_size` | `10Gi` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `quay-operator` from channel `stable-3.15` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `quay-enterprise`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy Quay | `playbooks/quay/ado-deploy-install-bootstrap.yml` | `ocp_quay`, `ocp_routes` |
| ADO \| Deploy Quay OIDC | `playbooks/quay/ado-deploy-oidc-bootstrap.yml` | `ocp_quay` |

Roles used (collection 2.1.4): `ocp_quay`, `ocp_routes`. Each role's README is in the bundle: search the role name in **Documentation**.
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
