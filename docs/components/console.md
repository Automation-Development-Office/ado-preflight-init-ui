---
title: Console plugins
component: console
keywords: console plugins, console, ocp_console_plugins, ConsolePlugin, openshift
---

# Console plugins
<!-- help-id: component.console -->

Discover and configure available OpenShift console plugins. This component configures the existing OpenShift console. It does not deploy a console and it does not install operators.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** Console plugins (`console`)
- **Type:** Catalog component · Step 4 category **Operators**
- **Offered under:** OpenShift
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **Console plugins** to enable or disable registered `ConsolePlugin` resources on `consoles.operator.openshift.io/cluster`. **Discover plugins** uses the Step 3 OpenShift connection and lists the actual plug-in names, whether each one is installed, and whether it is currently enabled. **Keep current** leaves a plug-in unchanged. **Enable** adds a registered plug-in. **Disable** removes only that plug-in. Unlisted plug-ins stay as they are. Hostname, StorageClass, and Replicas are not used.

**Console Banner** is a separate OpenShift configuration option. Selecting Console plugins does not generate `ADO | Configure Console Banner`.

The form does not install missing operators. If a selected plug-in is not registered, the job fails and names the missing `ConsolePlugin`.

Until the collection tarball is rebuilt, **What runs** still lists the previous bundled mapping. After rebuild and `npm run docs:sync`, that table lists `ADO | Configure Console Plugins`.

## Prerequisites

- Step 1 complete (environment, platform, vault password) and Step 2 Git settings if you generate a repository.
- Step 3 OpenShift API URL and token, with permission to list `ConsolePlugin` resources and read `consoles.operator.openshift.io/cluster`.
- The operator that provides each plug-in you want to enable must already be installed.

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
| `component_config.console.enable_plugins` | — |
| `component_config.console.disable_plugins` | — |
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
| ADO \| Configure Console Banner | `playbooks/openshift/ado-configure-console-banner-bootstrap.yml` | `ocp_console_banner` |

Roles used (collection 2.1.4): `ocp_console_banner`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

Run from Step 6 (**Run Bootstrap**). Bootstrap writes `group_vars`, playbook seeds, and — when you are Using AAP — the Controller objects for the job templates under **What runs**. It does **not** launch those job templates; you run them from Controller (or, with Not using AAP, from the generated playbooks in Step 6).

## Verify

- Step 6: Bootstrap status is complete and the PLAY RECAP shows no failures.
- Using AAP: after the Git push and a Controller project sync, the job templates listed under **What runs** exist in Controller.
- The component itself is verified only after you run its job template or playbook; Bootstrap generation alone does not install it.

## Troubleshooting

- Discover plugins reports authentication failed, access denied, or that `consoles.operator.openshift.io/cluster` was not found: fix the Step 3 token or cluster, then discover again. See [Console plugin discovery failed](../troubleshooting/console-plugins-discovery-failed.md).
- Selecting Console plugins previously generated Configure Console Banner: regenerate with the current collection. See [Console plugins generated Console Banner](../troubleshooting/console-plugins-mapped-to-banner.md).
- A plug-in name is in both enable and disable lists: keep only one change for that plug-in.
- Bootstrap failed: see [Bootstrap execution](../preflight-user-guide/bootstrap-execution.md) and [Troubleshooting](../preflight-user-guide/troubleshooting.md), or ask the Assistant with the error line.

<!-- generated:begin status -->
## Implementation status

**Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
<!-- generated:end status -->
