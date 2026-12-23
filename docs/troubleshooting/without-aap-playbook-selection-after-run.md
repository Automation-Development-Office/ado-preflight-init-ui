---
id: without-aap-playbook-selection-after-run
component: ado-preflight-redesign Without AAP Generated Playbooks
status: source-fixed
keywords: Run Selected Playbooks Again, change playbook selection after execution, Generated Playbooks stayed collapsed after the run, retry failed playbooks, Select failed playbooks, Workflow Preview, Without AAP rerun, configuration changed since this run
---

# Without AAP playbook selection after a run

## Problem

After a successful or failed Without AAP playbook run, the operator could not reliably reopen **Generated Playbooks**, keep or change the checkbox selection, or retry only the failed operations without regenerating the repository.

## Symptoms

- Generated Playbooks stayed collapsed after the run.
- Change playbook selection after execution did not stay available.
- A later plan reload could reset checkboxes to the recommended set.
- Workflow Preview showed playbook ids instead of the current selection titles.
- Changing checkboxes after a run could rewrite Workflow Progress for the previous execution.

## Error text

There is no unique Ansible error. The console still offered **Run Selected Playbooks Again** when a selection remained.

## Root cause

Selection was unlocked after the run, but the panel stayed collapsed, Workflow Preview did not use playbook titles, and Workflow Progress was bound to the live checkbox list instead of the last dispatched playbooks.

## Resolution

1. After a successful or failed playbook run, Generated Playbooks opens with the previous selection still checked.
2. The operator may check or uncheck other eligible generated playbooks and use **Run Selected Playbooks Again**. Regeneration is not required unless configuration changed.
3. **Select failed playbooks** checks only the operations that failed or did not run. It does not add a second Run button.
4. Workflow Preview follows the current selection. Workflow Progress and Run History keep the previous execution results.
5. Parent and child playbooks still cannot run together. Fresh generation is still required after a configuration change.

## Discovery

```text
# Step 6, Without AAP, after Run Selected Playbooks:
# Generated Playbooks should be expanded, previous boxes checked, and checkboxes enabled.
# Workflow preview → Selected playbooks must list the current titles.
# Changing a checkbox must not erase Passed / Failed rows from the previous run.
```

## Verification

Same-session source tests cover successful and failed runs with unchanged and changed selections. Status stays `source-fixed` until a runtime check is recorded.

## Sources

- `src/playbookPostExecutionSelection.mjs`
- `src/PlaybookRunnerPanel.jsx`
- `src/App.jsx`
- `src/step6ConsolePhase.mjs`
