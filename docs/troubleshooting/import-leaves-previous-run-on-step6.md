---
id: import-leaves-previous-run-on-step6
component: ado-preflight-redesign JSON import, Step 5 and Step 6
status: source-fixed
keywords: import JSON, previous run, Step 6, Configuration changed since this run started, Run Selected Playbooks disabled, Execution Summary Complete old run id, Configure Default Ingress Certificate, Select at least one component or platform option, redacted token, Not carried over, View previous run
---

# Importing a JSON file left the previous run on Step 6

## Problem

A Configure OpenShift run finished. Another preflight JSON file was then imported, Default Ingress Certificate was configured, and Step 6 showed the new draft's Planned Automation beside the old run's Complete status, run ID, workflow progress and generated playbook commands. Run Selected Playbooks was disabled and a long "Configuration changed since this run started" block listed raw JSON. Step 5 sometimes said no component or option was selected.

## Symptoms

- Step 6 Execution Summary says Complete with the earlier run ID after an import.
- A disabled Run Selected Playbooks button and a large configuration-changed block with raw lists.
- Step 5 reports "Select at least one component or platform option" for an ingress-only draft.
- The imported file's environment, Git branch and selections differ from the page you came from.

## Root cause

1. Import replaced the form, but not the run state around it. The plan, command preview, playbook status and workflow progress stayed, and the server's last result was re-adopted after the import.
2. Step 6 treated any finished run as the state of the current form until the fingerprint differed, then drew both.
3. Default Ingress Certificate is saved two ways (the `update_default_ingress` option, or `component_config.cert_manager.update_default_ingress`). Step 5 counted only the option.
4. A live token typed for one cluster could survive an import that pointed at another.

## Resolution

Fixed in `ado-preflight-redesign` (source). Rebuild and restart Preflight Init to get it.

- Import is a new working configuration: it replaces the draft (never merges), forgets the server review, plan, command preview and playbook state, and detaches the runs that exist. Nothing runs by itself.
- A finished earlier run is history. Step 6 shows the draft with one short note (Previous run versus Current configuration), **View changes** in words, and **View previous run** with a way back. A run that is still running is never cancelled or hidden; it is labelled as an earlier configuration and blocks a second run.
- Step 5 counts either ingress representation.
- A token, AAP login or Git token is not carried to a different cluster, AAP or repository. The import message names what was not carried and the usual credential prompts ask for it. Redacted values for the same target still keep the one already typed.

## Discovery

```bash
node --test tests/console-run-view.test.mjs
PW_CHROME_PATH=/usr/bin/google-chrome npx playwright test -c playwright.focused.config.mjs import-boundary
```

## Verification

The browser spec completes a run, imports another file (AAP and Local), configures ingress, reviews and starts a second run; imports the same file again; imports while a run is running; replays an old review token; and imports redacted credentials for another and for the same cluster. A live Preflight check on the user's environment has not been recorded.
