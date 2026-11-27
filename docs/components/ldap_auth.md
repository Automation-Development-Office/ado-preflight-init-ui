---
title: Configure LDAP in OpenShift
component: ldap_auth
keywords: configure ldap in openshift, ldap_auth, ocp_ldap_auth, openshift
---

# Configure LDAP in OpenShift
<!-- help-id: component.ldap_auth -->

Configure LDAP authentication on OpenShift.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Configure LDAP in OpenShift (`ldap_auth`)
- **Type:** OpenShift configuration option · Step 4 category **OpenShift configuration**
- **Offered under:** OpenShift
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Configure LDAP in OpenShift** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

## Prerequisites

- Step 1 complete (environment, platform, vault password) and Step 2 Git settings if you generate a repository.
- Connection details for the platform this component targets are set in Step 3 (for example the OpenShift API URL and token).

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- LDAP bind credential
- LDAP connection URL
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| LDAP IdP display name | `openshift.ldap_auth.idp_name` | `LDAP_IDM` | No | Identity provider name in OAuth cluster config. Example: LDAP_IDM, IdM. |
| LDAP connection URL | `openshift.ldap_auth.connection_url` | `ldap://idm.server.lab` (sample value, replace) | Yes | Example: ldap://idm.server.lab or ldaps://idm.server.lab |
| Bind DN | `openshift.ldap_auth.bind_dn` | `cn=Directory Manager` | No | Service bind DN. Example: cn=Directory Manager |
| Bind password | `openshift.ldap_auth.bind_credential` | — (secret; never shown) | Yes | Bind credential stored in vault ldap_config.bindCredential |
| Users DN | `openshift.ldap_auth.users_dn` | `cn=users,cn=accounts,dc=server,dc=lab` | No | Search base for users. Example: cn=users,cn=accounts,dc=server,dc=lab |
| Username LDAP attribute | `openshift.ldap_auth.username_ldap_attribute` | `uid` | No | Attribute used as preferredUsername. Default: uid |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `openshift.ldap_auth.mapping_method` | `claim` |
| `openshift.ldap_auth.insecure` | `false` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `ldap_auth_openshift` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `enabled` | `true` |
| `idp_name` | `ldap` |
| `insecure` | `false` |
| `mapping_method` | `claim` |
| `oauth_resource_name` | `cluster` |

Structured defaults (lists/maps): `attributes`.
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
| ADO \| Configure LDAP in OpenShift | `playbooks/openshift/ado-configure-ldap-auth-bootstrap.yml` | `ocp_ldap_auth` |

Roles used (collection 2.1.4): `ocp_ldap_auth`. Each role's README is in the bundle: search the role name in **Documentation**.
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
