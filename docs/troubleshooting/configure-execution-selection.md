---
id: configure-execution-selection
component: ado-preflight-ui
status: source-fixed
keywords: unselect configure openshift, unselect configure aap, configuration saved, execution selection, saved oauth, galaxy still checked
---

# Unselecting Configure OpenShift or Configure AAP kept the settings but still ran them

## Problem

Configure OpenShift and Configure AAP used the same checkboxes both to save settings and to select those operations for the next run. Clearing the operation deleted the saved configuration. Leaving the boxes checked kept running the work even when the operator only wanted to keep the settings.

## Symptoms

- I cannot unselect Configure OpenShift without turning off OAuth
- Configure AAP Galaxy stays selected for every later run
- Unchecking OAuth deleted the Keycloak client ID
- Step 5 still lists OAuth after I only wanted to keep the configuration
- Configure OpenShift count stays at 1 after I tried to skip it

## Root cause

Saved configuration and execution selection were the same form fields. `component_options.openshift` and AAP flags such as `galaxy_setup_enabled` both stored the settings and selected the work.

## Resolution

Preflight now keeps those two ideas separate.

- Saved options, Galaxy, authentication, and related settings stay in the form.
- **Configuration actions selected for execution** chooses whether Configure OpenShift or Configure AAP runs next.
- Unselecting an action keeps the saved configuration and leaves it out of later wizard runs.
- Opening or saving the workspace does not select the action again.
- Unselected work does not execute, including a focused run of that same Quick Action, until it is selected again.
- Saved RHBK and OAuth settings stay available for later use and inheritance.
- Older saved forms with no `execution_selection` field stay selected, which matches the previous behavior.

The setting is stored as `execution_selection.configure_openshift` and `execution_selection.configure_aap`. Only an explicit `false` unselects. Step 5 Review shows the operations under **Saved, not run this time** with **Unselected for execution. The saved configuration is kept.**

## Discovery

```text
# Confirm the saved settings are still present after unselecting
# component_options.openshift still lists oauth_rhbk
# aap.galaxy_setup_enabled is still true
# execution_selection.configure_openshift is false
# execution_selection.configure_aap is false
```

## Verification

Open Configure OpenShift, unselect Configure OpenShift, and confirm OAuth is still checked. Open Review and confirm OAuth is saved but not in this run. Reopen Configure OpenShift and confirm the client ID is unchanged. Repeat for Configure AAP Galaxy.

## Sources

- ado-preflight-ui/src/configureExecutionSelection.mjs
- ado-preflight-ui/src/runPlan.mjs
- ado-preflight-ui/src/App.jsx
- ado-preflight-ui/docs/preflight-user-guide/configure-openshift.md
- ado-preflight-ui/docs/preflight-user-guide/configure-aap.md
