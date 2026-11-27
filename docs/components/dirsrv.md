---
title: 389 Directory Server
component: dirsrv
keywords: 389 directory server, dirsrv, install_dirsrv, ocp_search_dirsrv, openshift, standalone / rhel
---

# 389 Directory Server
<!-- help-id: component.dirsrv -->

Deploy and configure 389 Directory Server.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** 389 Directory Server (`dirsrv`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift, Standalone / RHEL
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **389 Directory Server** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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

No labelled text inputs for this component were found in the form source.

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.dirsrv.hostname` | — |
| `component_config.dirsrv.storage` | — |
| `component_config.dirsrv.replicas` | `1` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `389ds` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `aci_template` | `aci-anon-read.ldif.j2` |
| `allow_empty` | `false` |
| `bootstrap_templates_dir` | `{{ playbook_dir }}/templates/389ds` |
| `certificate_duration` | `26280h0m0s` |
| `certificate_issuer_kind` | `ClusterIssuer` |
| `certificate_issuer_name` | `ocp-ca-issuer` |
| `certificate_name` | `dirsrv-cert` |
| `certificate_renew_before` | `720h0m0s` |
| `dirsrv_cleanup` | `false` |
| `dirsrv_image` | `quay.io/389ds/dirsrv:c9s` |
| `ds_errorlog_level` | `64` |
| `ds_reindex` | `True` |
| `ds_startup_timeout` | `120` |
| `enable_bootstrap` | `true` |
| `enable_bootstrap_templates` | `false` |
| `enable_certificate` | `false` |
| `enable_replication` | `false` |
| `enable_suffix_aci` | `true` |
| `expected_replicas` | `1` |
| `init_image` | `registry.k8s.io/busybox:latest` |
| `label_selector` | `app=dirsrv` |
| `ldap_port` | `3389` |
| `ldaps_port` | `3636` |
| `name_space` | `dirsrv` |
| `nodeport_ldap` | `30389` |
| `nodeport_ldaps` | `30636` |
| `ocp_dirsrv_image` | `quay.io/389ds/dirsrv:c9s` |
| `pvc_size` | `10Gi` |
| `repl_manager_dn` | `cn=rmanager,cn=config` |
| `sa_name` | `dirsrv-sa` |

4 more scalar defaults are in `components_defaults.yml` in the collection.

Structured defaults (lists/maps): `certificate_dns`, `certificate_orgs`, `certificate_ous`, `dirsrv_selector`, `ocp_dirsrv_selector`.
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
| ADO \| Deploy 389ds | `playbooks/dirsrv/ado-deploy-and-configure-bootstrap.yml` | `install_dirsrv` |
| ADO \| LDAP Modify | `playbooks/dirsrv/ado-ldap-modify-bootstrap.yml` | — |
| ADO \| Search User | `playbooks/dirsrv/ado-search-users-groups-bootstrap.yml` | `ocp_search_dirsrv` |
| ADO \| Search 389ds | `playbooks/dirsrv/ado-search-users-groups-bootstrap.yml` | `ocp_search_dirsrv` |

Roles used (collection 2.1.4): `install_dirsrv`, `ocp_search_dirsrv`. Each role's README is in the bundle: search the role name in **Documentation**.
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
