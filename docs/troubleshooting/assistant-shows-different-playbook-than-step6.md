---
id: assistant-shows-different-playbook-than-step6
component: ado-preflight-redesign ADO Assistant and Step 6 Bootstrap console
status: source-fixed
keywords: ADO Assistant, Deploy cert-manager, Configure Console Banner, different playbook, Explain, ? beside a command, Current execution, Component information, Current execution unavailable, Step 6, playbook preview, stale assistant
---

# ADO Assistant named a different playbook than the Step 6 console

## Problem

Step 6 (Local / No AAP) listed Configure Console Banner and `playbooks/openshift/ado-configure-console-banner-bootstrap.yml`. The ADO Assistant beside it showed "Deploy cert-manager", `playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml` and a "Current configuration" table, as if cert-manager were about to run.

## Symptoms

- The Assistant panel names one playbook and the Step 6 command preview another.
- The Assistant text has a "Current configuration" or "What Bootstrap will do" section that does not match Step 6.

## Root cause

Two Assistant sources disagreed with Step 6:

1. **Its transcript.** Clicking **?** beside a previewed command ("Explain") adds an answer to the Assistant conversation. That answer is a record of the command that was explained at that time. It stays for the whole page session, across a JSON import and across a change of operation, and it was not labelled as an explanation of a particular command.
2. **Its session answers.** "What will Bootstrap do for X" printed an execution plan derived again from the saved selection, not the plan Step 6 presents.

Step 5 and Step 6 were consistent with each other. The Assistant was the part that was out of date.

## Resolution

Fixed in `ado-preflight-redesign` (source). Rebuild and restart Preflight Init to get it.

- The Assistant shows one line, **Current execution — …**, taken from exactly what Step 6 presents: the server-reviewed plan for a focused run, or the Step 6 plan otherwise. Before Step 5, or when no plan is showing, it says **Current execution unavailable**. It never guesses.
- An **Explain** answer is labelled **Component information — <playbook>** when that playbook is not part of the current execution, with a note naming the real current execution. When it is part of the current run it is labelled **Current execution — <playbook>**. The label follows the plan, so it changes when the plan changes.
- A session answer says **Current execution (server-reviewed plan | Step 6 plan)** and, for the component asked about, **documentation only — not part of the current execution** or **part of the current execution**. An older answer is marked **Earlier answer** if the current execution changed since it was given.
- Importing JSON drops any Assistant question still waiting to be asked. Earlier answers stay (they are labelled).
- The Assistant only reads. It does not choose a scope, hold a review token or change a plan.

## Discovery

```bash
node --test tests/assistant-current-execution.test.mjs
PW_CHROME_PATH=/usr/bin/google-chrome npx playwright test -c playwright.focused.config.mjs assistant-execution-context
```

## Verification

The browser spec reproduces the report (Local / No AAP): explain the cert-manager command, import a Banner-only file, run, and check the Assistant shows the Banner as current and the cert-manager answer as component information. It also checks Step 5, Step 6 and the Assistant agree on a server-reviewed plan. No live Preflight check has been recorded.
