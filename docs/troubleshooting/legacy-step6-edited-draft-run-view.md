---
id: legacy-step6-edited-draft-run-view
component: ado-preflight-redesign Step 6 (legacy Bootstrap Execution console)
status: source-fixed
keywords: Step 6, stale logs, finished run, View previous run, prior run, Ansible verbosity, edited draft, earlier configuration, Run history
---

# Step 6: an old run after an ordinary edit, and "View previous run" closing by itself

## Problem

1. After a run finished, an ordinary edit in the app (for example AAP skip TLS) left the finished run's state and logs on screen as if they belonged to the changed draft.
2. After choosing **View previous run**, the view closed without any configuration change, for example when Ansible verbosity was changed.

## Symptoms

- Step 6 still says Complete after the form was edited.
- The earlier run's log is shown next to a changed configuration with nothing saying so.
- The previous-run view returns to the draft when only a console control was touched.

## Error text

None.

## Root cause

1. The "form changed since the run" check covered only part of the configuration (the execution fingerprint), so edits to other sections (AAP, Git) were not seen.
2. The view-previous choice was reset whenever the form data object changed identity, not when its content changed.

## Resolution

Fixed in `ado-preflight-redesign` (source), in `src/consoleRunView.mjs` and its use in `App.jsx`. The run records a per-section digest of the draft when it starts (hashes only; no values and no secrets are kept). When the draft differs, Step 6 hides the old run from the draft, says which part changed without showing values, and keeps the earlier run one click away (**View previous run**). Ansible verbosity is a console control and does not count. A run whose draft is unknown (adopted after a reload) is never guessed to be edited.

## Discovery commands

None needed. In Step 6 open **View changes** on the notice to see which parts changed.

## Verification

Run, then change AAP skip TLS and return to Step 6: the notice appears, AAP settings is listed under View changes, and the old run is reachable with View previous run. With the history open, change Ansible verbosity: it stays open. A run with no edit stays Complete with no notice.

## Simpler

A run belongs to the form it started from. Change the form and the run becomes history.
