---
title: Configure OAuth / RHBK (Keycloak)
component: oauth_rhbk
keywords: configure oauth / rhbk (keycloak), oauth_rhbk, ocp_oidc_auth, openshift
---

# Configure OAuth / RHBK (Keycloak)
<!-- help-id: component.oauth_rhbk -->

Configure OpenShift OAuth with RHBK / Keycloak.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Configure OAuth / RHBK (Keycloak) (`oauth_rhbk`)
- **Type:** OpenShift configuration option · Step 4 category **OpenShift configuration**
- **Offered under:** OpenShift
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Configure OAuth / RHBK (Keycloak)** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

## Prerequisites

- Step 1 complete (environment, platform, vault password) and Step 2 Git settings if you generate a repository.
- Connection details for the platform this component targets are set in Step 3 (for example the OpenShift API URL and token).

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- OAuth client ID
- Keycloak realm
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| OAuth IdP display name | `openshift.oauth_rhbk.idp_name` | `Keycloak` | No | Identity provider name in OAuth cluster config. Example: Keycloak, RH-SSO. |
| Keycloak hostname (required) | `openshift.oauth_rhbk.keycloak_hostname` | — | No | Keycloak route host, no https://. Example: keycloak.example.com |
| Realm (required) | `openshift.oauth_rhbk.realm` | — | Yes | Keycloak realm that holds the OpenShift client. |
| Keycloak admin user (required) | `openshift.oauth_rhbk.admin_user` | — | No | Used only to read the client secret. |
| Keycloak admin password (required) | `openshift.oauth_rhbk.admin_password` | — (secret; never shown) | No | Stored in the generated vault file, never in the vars files. |
| OpenShift OIDC client ID | `openshift.oauth_rhbk.client_id` | — | Yes | Existing confidential client in the realm used by OpenShift OAuth. It is not created here. |
| Extra scopes | `openshift.oauth_rhbk.extra_scopes` | `groups` | No | Comma-separated scopes beyond openid. Default: groups |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `openshift.oauth_rhbk.verify_ssl` | `true` |
| `openshift.oauth_rhbk.mapping_method` | `claim` |
| `openshift.oauth_rhbk.fetch_client_secret` | `true` |
<!-- generated:end field-reference -->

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
| ADO \| Configure OAuth/RHBK in OpenShift | `playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml` | `ocp_oidc_auth` |

Roles used (collection 2.1.4): `ocp_oidc_auth`. Each role's README is in the bundle: search the role name in **Documentation**.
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
