---
id: aap-focused-run-blocked-by-previous-run
component: ado-preflight-redesign Step 5 and Step 6 (focused Configure AAP runs)
status: source-fixed
keywords: Run AAP tabs only, standalone_run, hub_update_collection_only, hub.update_only, at least one target platform, core, Launch Workflow disabled, previous run, Hub collection publish, Configure Galaxy, Configure AAP focused run, Review and retry, legacy standalone notice
---

# A Hub-only run was blocked by a target-platform error and a finished earlier run

## Problem

After a Galaxy run finished, a second focused run for Hub (publish the ADO collection) showed a valid server review in Step 5, but Review also said a target platform was required. In Step 6, **Launch Workflow** was disabled and the previous run's progress and "configuration changed" warnings sat beside the new review. The retired **Run AAP tabs only (Hub/Galaxy/Auth)** checkbox was still offered.

## Symptoms

- Step 5 shows "Reviewed by the server" with no problems, and also "Select at least one target platform (core)".
- Step 6 primary action reads **Launch Workflow** and is disabled; the console shows the earlier run's progress.
- The run plan says the saved flag overrides the scope.

## Root cause

1. Step 5 validated a focused AAP-only run as a full bootstrap.
2. A saved `aap.standalone_run`, `aap.hub_update_collection_only` or `hub.update_only` overrode the requested scope.
3. A completed run made the primary action Launch Workflow, which a focused review disables.
4. The earlier run's console and banners were presented as the current request.

## Resolution

Fixed in `ado-preflight-redesign` (source). Rebuild and restart Preflight Init to get it.

- Step 5 asks only for what the run carries.
- The checkbox is removed. A saved flag shows **Older saved setting** with **Clear the saved setting**. Saved configs and legacy runs with no scope still behave as before.
- A finished earlier run is shown as **Previous run** history. Run is available for a current review. An unknown earlier outcome, a running run, a busy server, an expired or stale review, and a changed credential still block.

## Discovery

```bash
node --test tests/c4-regression-aap-focused.test.mjs
PW_CHROME_PATH=/usr/bin/google-chrome npx playwright test -c playwright.focused.config.mjs e2e/focused/c4-regression.spec.mjs
```
