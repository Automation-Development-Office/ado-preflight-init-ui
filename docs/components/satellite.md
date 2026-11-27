---
title: Satellite
component: satellite
keywords: satellite, capsule_install, rhel_sat_reg, satellite_config, satellite_content_view, satellite_install, satellite_oidc, standalone / rhel, patching
---

# Satellite
<!-- help-id: component.satellite -->

Installs and configures Red Hat Satellite, content views, capsules, host registration, dynamic inventory, and Keycloak OIDC.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Satellite (`satellite`)
- **Type:** Platform selector · Step 4 category **RHEL & identity**
- **Offered under:** Standalone / RHEL, Patching, Satellite
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

**Satellite** appears under three targets: Satellite, Standalone / RHEL, and Patching. Tick the options you need: **Satellite Server Install**, **Client Satellite Registration**, **Satellite Content View**, **Satellite Capsule Install**, **Satellite Dynamic Inventory**, and **Keycloak / OIDC**. Each option maps to its own job template.

Guides for the flows that use it: [Satellite installation](../preflight-user-guide/satellite-installation.md), [Satellite host registration](../preflight-user-guide/satellite-host-registration.md), [Satellite-managed RHEL patching](../preflight-user-guide/satellite-managed-rhel-patching.md).

## Prerequisites

- Server install: a supported RHEL 9 or later host with privileged access, enough CPU and memory, and the Satellite location and version. Set the RHN organization ID and activation key when the host registers to RHSM. A separate disk for storage is optional.
- Registration and content view: an existing Satellite, its organization, and API credentials.
- Dynamic inventory: the Satellite connection details, and Controller (Step 3 AAP tab) to hold the inventory source when Using AAP.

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
| Hostname / URL | `component_config.satellite.hostname` | — | No | — |
| Organization | `component_config.satellite.organization` | — | No | — |
| API Username | `component_config.satellite.service_account_username` | — | No | — |
| API Password | `component_config.satellite.service_account_password` | — (secret; never shown) | No | — |
| Activation Key | `component_config.satellite.activation_key` | — (secret; never shown) | No | — |
| Satellite Install Location | `component_config.satellite.location` | — | No | — |
| RHN Organization ID | `component_config.satellite.rhn_org_id` | — | No | — |
| RHN Activation Key | `component_config.satellite.admin_rhn_activation_key` | — (secret; never shown) | No | — |
| Admin Password | `component_config.satellite.admin_password` | — (secret; never shown) | Yes | — |
| Satellite Credential Name | `component_config.satellite.credential_name` | — (secret; never shown) | No | — |
| Inventory Source Name | `component_config.satellite.inventory_source_name` | `ADO Satellite Dynamic Inventory` | No | — |
| Inventory Host Filter | `component_config.satellite.inventory_host_filter` | — | No | — |
| Update Cache Timeout | `component_config.satellite.inventory_update_cache_timeout` | `0` | No | — |
| Inventory Verbosity | `component_config.satellite.inventory_verbosity` | `0` | No | — |
| Keycloak URL | `component_config.satellite.oidc.keycloak_url` | — | No | — |
| Realm | `component_config.satellite.oidc.realm` | `rhlab` (sample value, replace) | No | — |
| Client ID | `component_config.satellite.oidc.client_id` | `ado-satellite` | No | — |
| Issuer URL | `component_config.satellite.oidc.issuer` | — | No | — |
| Client secret (optional) | `component_config.satellite.oidc.client_secret` | — (secret; never shown) | No | — |
| Keycloak admin user | `component_config.satellite.oidc.admin_user` | `admin` | No | — |
| Keycloak admin password | `component_config.satellite.oidc.admin_password` | — (secret; never shown) | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.satellite.deployment_version` | `6.19` |
| `component_config.satellite.size_profile` | `default` |
| `component_config.satellite.size` | — |
| `component_config.satellite.req_dirs` | — |
| `component_config.satellite.manifest_file` | — |
| `component_config.satellite.manifest_content_base64` | — |
| `component_config.satellite.manifest_encoding` | `base64` |
| `component_config.satellite.manifest_organization` | — |
| `component_config.satellite.validate_certs` | `false` |
| `component_config.satellite.dynamic_inventory_enabled` | `false` |
| `component_config.satellite.inventory_overwrite` | `true` |
| `component_config.satellite.inventory_overwrite_vars` | `true` |
| `component_config.satellite.inventory_update_on_launch` | `true` |
| `component_config.satellite.oidc.create_client` | `true` |
| `component_config.satellite.oidc.validate_certs` | `false` |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.satellite` in the preflight JSON:

- Satellite Server Install (`satellite_server_install`)
- Client Satellite Registration (`satellite_client_tools`)
- Satellite Content View (`satellite_content_view`)
- Satellite Capsule Install (`satellite_capsule_install`)
- Satellite Dynamic Inventory (`satellite_dynamic_inventory`)
- Keycloak / OIDC (`satellite_oidc`)
<!-- generated:end options -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

No operator subscription is recorded for this component in the collection defaults. Check the role README for any image, package, or content sources it needs.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Satellite Server Install | `playbooks/satellite/ado-install-satellite-bootstrap.yml` | `satellite_install` |
| ADO \| Satellite Server Configure | `playbooks/satellite/ado-configure-satellite-bootstrap.yml` | `satellite_config` |
| ADO \| Satellite Content View | `playbooks/satellite/ado-manage-content-view-bootstrap.yml` | `satellite_content_view` |
| ADO \| Register Host to Satellite | `playbooks/satellite/ado-register-to-satellite-bootstrap.yml` | `rhel_sat_reg` |
| ADO \| Satellite Capsule Install | `playbooks/satellite/ado-install-capsule-bootstrap.yml` | `capsule_install` |
| ADO \| Satellite Keycloak OIDC | `playbooks/satellite/ado-configure-satellite-oidc-bootstrap.yml` | `satellite_oidc` |

Roles used (collection 2.1.4): `capsule_install`, `rhel_sat_reg`, `satellite_config`, `satellite_content_view`, `satellite_install`, `satellite_oidc`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the job templates for the options you ticked (see **What runs**). Satellite is installed or configured when those jobs run. The Satellite server role supports a validation-only `pre_check` mode.

## Verify

- Step 4 badge reads **Ready** (Admin Password present).
- After the jobs run: the Satellite web UI answers, hosts appear after registration, and the dynamic inventory source syncs in Controller.

## Troubleshooting

- **Attention Needed: Admin Password** — set the Satellite admin password.
- Registration problems — [Satellite host registration](../preflight-user-guide/satellite-host-registration.md).
- Install problems — [Satellite installation](../preflight-user-guide/satellite-installation.md).
- [Troubleshooting](../preflight-user-guide/troubleshooting.md).

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
