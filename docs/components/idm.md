---
title: IdM
component: idm
keywords: idm, red hat identity management (idm), idm_ad_trust, standalone / rhel, patching
---

# IdM
<!-- help-id: component.idm -->

Configure Identity Management.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** IdM (`idm`)
- **Type:** Catalog component · Step 4 category **RHEL & identity**
- **Offered under:** Standalone / RHEL, Patching
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **IdM** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

## Prerequisites

- Step 1 complete (environment, platform, vault password) and Step 2 Git settings if you generate a repository.
- Connection details for the platform this component targets are set in Step 3 (for example the OpenShift API URL and token).

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- Select at least one IdM option
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| Hostname | `component_config.idm.hostname` | — | No | — |
| Domain | `component_config.idm.domain` | — | No | — |
| Realm | `component_config.idm.realm` | — | No | — |
| IPA Replica Hostname | `component_config.idm.replica_hostname` | — | No | — |
| Custom Certificate File | `component_config.idm.custom_cert_file` | — | No | — |
| Custom Certificate Key File | `component_config.idm.custom_cert_key_file` | — | No | — |
| Custom Certificate Chain File | `component_config.idm.custom_cert_chain_file` | — | No | — |
| AD Domain | `component_config.idm.ad_domain` | — | No | — |
| AD DC Hostname | `component_config.idm.ad_dc_hostname` | — | No | — |
| AD DC IP | `component_config.idm.ad_dc_ip` | — | No | — |
| AD Admin User | `component_config.idm.ad_admin` | `Administrator` | No | — |
| AD Admin Password | `component_config.idm.ad_admin_password` | — (secret; never shown) | No | — |
| AD Users Group Map (optional) | `component_config.idm.ad_map_group` | — | No | — |
| AD Admins Group Map (optional) | `component_config.idm.ad_map_admins_group` | — | No | — |
| Admin Password | `component_config.idm.admin_password` | — (secret; never shown) | No | — |
| Directory Manager Password | `component_config.idm.directory_manager_password` | — (secret; never shown) | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.idm.replica_install_dns` | `true` |
| `component_config.idm.replica_install_ca` | `true` |
| `component_config.idm.auto_forwarders` | `true` |
| `component_config.idm.ad_two_way` | `true` |
| `component_config.idm.ad_configure_groups` | `true` |
| `component_config.idm.skip_tls_verify` | `false` |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.idm` in the preflight JSON:

- IdM Server Install (`idm_server_install`)
- IdM Replica Install (`idm_replica_install`)
- IdM Client Tools (`idm_client_tools`)
- Install DNS (`idm_dns_install`)
- Install AD Trust (`idm_ad_trust_install`)
- Install Certificate Services (`idm_cert_install`)
- Use Custom Certificate (`idm_custom_cert`)
- MFA (`mfa`)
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
| ADO \| IdM Install Server | `playbooks/idm/ado-install-server-bootstrap.yml` | — |
| ADO \| IdM Manage Server Settings | `playbooks/idm/ado-manage-server-settings-bootstrap.yml` | — |
| ADO \| IdM Manage Sudo | `playbooks/idm/ado-manage-sudo-bootstrap.yml` | — |
| ADO \| IdM Manage Topology | `playbooks/idm/ado-manage-topology-bootstrap.yml` | — |
| ADO \| IdM Install Replica | `playbooks/idm/ado-install-replica-bootstrap.yml` | — |
| ADO \| IdM Manage Client | `playbooks/idm/ado-manage-client-bootstrap.yml` | — |
| ADO \| IdM Manage Dns | `playbooks/idm/ado-manage-dns-bootstrap.yml` | — |
| ADO \| IdM Manage AD Trust | `playbooks/idm/ado-manage-ad-trust-bootstrap.yml` | `idm_ad_trust` |

Roles used (collection 2.1.4): `idm_ad_trust`. Each role's README is in the bundle: search the role name in **Documentation**.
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
