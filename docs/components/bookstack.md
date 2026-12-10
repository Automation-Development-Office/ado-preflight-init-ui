---
title: BookStack
component: bookstack
keywords: bookstack, bookstack_openshift, openshift
---

# BookStack
<!-- help-id: component.bookstack -->

Deploy and configure BookStack.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** BookStack (`bookstack`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **BookStack** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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

No labelled text inputs for this component were found in the form source.

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.bookstack.hostname` | `bookstack` |
| `component_config.bookstack.namespace` | `bookstack` |
| `component_config.bookstack.storage_class` | — |
| `component_config.bookstack.route_host` | — |
| `component_config.bookstack.admin_password` | — (secret; never shown) |
| `component_config.bookstack.oidc_enabled` | `true` |
| `component_config.bookstack.oidc_issuer` | — |
| `component_config.bookstack.oidc_client_id` | `bookstack` |
| `component_config.bookstack.oidc_client_secret` | — (secret; never shown) |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.bookstack` in the preflight JSON:

- OIDC Auth (`oidc`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `bookstack` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `bookstack_admin_email` | `admin@admin.com` |
| `bookstack_container_port` | `8080` |
| `bookstack_db_storage_class` | — (empty in Preflight; set for your environment) |
| `bookstack_namespace` | `bookstack` |
| `bookstack_oidc_client_id` | `bookstack` |
| `bookstack_oidc_enabled` | `true` |
| `bookstack_oidc_issuer` | — (empty in Preflight; set for your environment) |
| `bookstack_oidc_issuer_discover` | `true` |
| `bookstack_route_host` | `bookstack.{{ bootstrap_resolve_component_app_domain }}` |
| `bookstack_storage_class` | — (empty in Preflight; set for your environment) |
| `bookstack_use_anyuid` | `true` |
| `name_space` | `bookstack` |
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
| ADO \| Deploy BookStack | `playbooks/docs/ado-deploy-install-bootstrap.yml` | `bookstack_openshift` |
| ADO \| Deploy BookStack OIDC | `playbooks/docs/ado-deploy-oidc-bootstrap.yml` | `bookstack_openshift` |

Roles used (collection 2.1.4): `bookstack_openshift`. Each role's README is in the bundle: search the role name in **Documentation**.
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
