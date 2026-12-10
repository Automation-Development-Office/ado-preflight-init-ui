---
title: AAP Configuration
component: aap
keywords: aap configuration, aap, ansible automation platform (aap), install_aap, ocp_aap_hub_harden, openshift, standalone / rhel
---

# AAP Configuration
<!-- help-id: component.aap -->

Generates the job templates that install Ansible Automation Platform on OpenShift or on a RHEL host, and an optional Hub database hardening step.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** AAP Configuration (`aap`)
- **Type:** Catalog component · Step 4 category **Operators**
- **Offered under:** OpenShift, Standalone / RHEL
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **AAP Configuration** when ADO should create the automation that **installs** AAP. It is offered under OpenShift (AAP operator and platform resource) and under Standalone / RHEL (`aap_setup_*` installer roles).

It is not how you connect Preflight Init to an AAP that already exists. That is the **AAP tab in Step 3** (see [Platform configuration](../preflight-user-guide/platforms.md#aap-tab)). For a guided greenfield install use the **Install AAP** workspace (see [Install AAP](../preflight-user-guide/install-aap.md)).

## Prerequisites

- OpenShift target: the AAP operator must already be in the cluster catalog. The `install_aap` role does not add the catalog source.
- RHEL target: an installer download credential or local installer tarball, and an inventory that maps the AAP nodes.
- OpenShift API URL and token (Step 3 OpenShift tab) for the OpenShift target.
- The vault password from Step 1.

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- AAP admin password
- OpenShift API host
- OpenShift API token
- AAP storage class
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| Namespace | `component_config.aap.namespace` | `aap` | No | — |
| Database size | `component_config.aap.postgres_storage_size` | `20Gi` | No | PVC request size (default 20Gi). Maps to spec.database.storage_requirements.requests.storage. |
| CPU request | `component_config.aap.postgres_requests_cpu` | — | No | Optional. Maps to spec.database.resource_requirements.requests.cpu. |
| Memory request | `component_config.aap.postgres_requests_memory` | — | No | Optional. Example: 2Gi. |
| CPU limit | `component_config.aap.postgres_limits_cpu` | — | No | Optional. |
| Memory limit | `component_config.aap.postgres_limits_memory` | — | No | Optional. |
| External PostgreSQL secret name | `component_config.aap.database_secret` | — (secret; never shown) | No | Kubernetes Secret in the AAP namespace. Maps to spec.database.database_secret. |
| Controller replicas | `component_config.aap.replicas` | `1` | No | Maps to aap_ocp_install_controller.replicas (default 1). |
| Projects PVC size | `component_config.aap.controller_projects_storage_size` | `8Gi` | No | Default 8Gi (aap_ocp_install_controller.projects_storage_size). |
| Hub PVC size | `component_config.aap.hub_storage_size` | `20Gi` | No | Default 20Gi. |
| EDA replicas | `component_config.aap.eda_replicas` | `1` | No | Maps to aap_ocp_install_eda.replicas when supported by the role. |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.aap.hostname` | — |
| `component_config.aap.storage` | — |
| `component_config.aap.admin_password` | — (secret; never shown) |
| `component_config.aap.license_mode` | `none` |
| `component_config.aap.license_only` | `false` |
| `component_config.aap.install_target` | `openshift` |
| `component_config.aap.standalone_hostname` | — |
| `component_config.aap.standalone_database_hostname` | — |
| `component_config.aap.aap_setup_containerized` | `true` |
| `component_config.aap.aap_setup_bundle_dir` | — |
| `component_config.aap.aap_setup_bundle_file` | — |
| `component_config.aap.aap_setup_ssh_user` | — |
| `component_config.aap.aap_setup_ssh_password` | — (secret; never shown) |
| `component_config.aap.aap_setup_ssh_private_key_secret` | — (secret; never shown) |
| `component_config.aap.aap_gateway_cert_path` | — |
| `component_config.aap.aap_gateway_key_path` | — |
| `component_config.aap.subscription_manifest_file` | — |
| `component_config.aap.subscription_manifest_content_base64` | — |
| `component_config.aap.rhn_username` | — |
| `component_config.aap.rhn_password` | — (secret; never shown) |
| `component_config.aap.rhn_subscription_id` | — |
| `component_config.aap.rhn_client_id` | — |
| `component_config.aap.rhn_client_secret` | — (secret; never shown) |
| `component_config.aap.minimal_footprint` | `false` |
| `component_config.aap.install_controller` | `true` |
| `component_config.aap.install_hub` | `true` |
| `component_config.aap.install_eda` | `false` |
| `component_config.aap.install_lightspeed` | `false` |
| `component_config.aap.hub_storage_override` | `false` |
| `component_config.aap.hub_storage_class` | — |
| `component_config.aap.hub_storage_type` | `file` |
| `component_config.aap.hub_s3_secret` | — (secret; never shown) |
| `component_config.aap.hub_s3_bucket` | — |
| `component_config.aap.hub_s3_region` | `us-east-1` |
| `component_config.aap.hub_s3_endpoint` | — |
| `component_config.aap.database_type` | `managed` |
| `component_config.aap.postgres_storage` | — |
| `component_config.aap.controller_projects_persistence` | `false` |
| `component_config.aap.install_during_bootstrap` | `false` |
| `component_config.aap.deployment_version` | `2.7` |
| `component_config.aap.operator_scope` | `all_namespaces` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `aap` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `aap_ocp_install_reset_database` | `false` |
| `component` | `aap` |
| `hostname` | `aap.{{ bootstrap_resolve_component_app_domain }}` |
| `ingress_class` | `openshift-default` |
| `name_space` | `aap` |
| `operator_channel` | `stable-2.6` |
| `operator_name` | `ansible-automation-platform-operator` |
| `operator_namespace` | `aap` |
| `operator_source` | `redhat-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operatorgroup` | `aap-operators` |
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `ansible-automation-platform-operator` from channel `stable-2.6` using catalog source `redhat-operators` in `openshift-marketplace`, subscribed in namespace `aap`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Install AAP on OpenShift | `playbooks/aap/ado-aap-ocp-install-bootstrap.yml` | `install_aap` |
| ADO \| Install AAP on RHEL | `playbooks/aap/ado-aap-rhel-install-bootstrap.yml` | `install_aap` |
| ADO \| Separate AAP Hub Postgres | `playbooks/aap/ado-aap-hub-harden-bootstrap.yml` | `ocp_aap_hub_harden` |

Roles used (collection 2.1.4): `install_aap`, `ocp_aap_hub_harden`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** writes `group_vars`, the playbook seeds, and the Controller job templates listed under **What runs**. It does not install AAP. The install happens when the **Install AAP on OpenShift** or **Install AAP on RHEL** job template (or the generated playbook, with Not using AAP) runs.

**Separate AAP Hub Postgres** (role `ocp_aap_hub_harden`) is a separate job template for Hub database hardening. Run it only when you want that step.

## Verify

- Step 4 badge reads **Ready** (admin password, OpenShift API URL, and token present).
- After the install job finishes, the AAP gateway route answers and you can sign in.
- The Install AAP workspace has its own verification stages (see [Install AAP](../preflight-user-guide/install-aap.md)).

## Troubleshooting

- **Attention Needed: AAP admin password / OpenShift API host / token** — fill them in the component form and the Step 3 OpenShift tab.
- Gateway route exists but Controller or Hub is not ready — see the troubleshooting entry [AAP install: gateway without Controller or Hub](../troubleshooting/aap-install-gateway-without-controller-hub.md).
- Hub storage or Postgres problems — see [AAP Hub file storage](../troubleshooting/aap-hub-file-storage.md) and [AAP Postgres storage](../troubleshooting/aap-postgres-storage.md).
- Bootstrap itself failed — [Troubleshooting](../preflight-user-guide/troubleshooting.md).

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
