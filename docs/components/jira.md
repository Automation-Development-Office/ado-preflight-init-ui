---
title: Jira
component: jira
keywords: jira, jira_stories
---

# Jira
<!-- help-id: component.jira -->

Deploy and configure Jira.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Jira (`jira`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** selected from the Step 1 platform list
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **Jira** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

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
| `component_config.jira.hostname` | — |
| `component_config.jira.storage` | — |
| `component_config.jira.replicas` | `1` |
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
| ADO \| Jira - Create Stories | `playbooks/jira/ado-create-stories-bootstrap.yml` | `jira_stories` |
| ADO \| Jira - Collections Delivery | `playbooks/jira/ado-create-stories-bootstrap.yml` | `jira_stories` |
| ADO \| Jira - Day 2 | `playbooks/jira/ado-create-stories-bootstrap.yml` | `jira_stories` |
| ADO \| Jira - Feature Request | `playbooks/jira/ado-create-stories-bootstrap.yml` | `jira_stories` |
| ADO \| Jira - MFA Delivery | `playbooks/jira/ado-create-stories-bootstrap.yml` | `jira_stories` |
| ADO \| Jira - Platform 4 Phase Delivery | `playbooks/jira/ado-create-stories-bootstrap.yml` | `jira_stories` |
| ADO \| Jira - Spike | `playbooks/jira/ado-create-stories-bootstrap.yml` | `jira_stories` |

Roles used (collection 2.1.4): `jira_stories`. Each role's README is in the bundle: search the role name in **Documentation**.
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
