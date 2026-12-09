---
id: assistant-previous-run-question
component: ado-preflight-redesign ADO Assistant
status: source-fixed
keywords: Assistant, previous run, last run, what happened, earlier run, run history, no previous runs, Historical / documented issue, Current execution
---

# Assistant: "What happened in the previous run?" returned documentation about a fixed defect

## Problem

With no retained run, the Assistant answered "What happened in the previous run?" with a troubleshooting entry about an old defect, directly under the line **Current execution — …**. It read like the history of a run, and it was not.

## Symptoms

- The answer starts with **Problem / Likely cause / Resolution** text about a past defect.
- No run exists in Run History.
- The answer sits under the **Current execution** line.

## Error text

None.

## Root cause

A question about an earlier run was handled like any other question: the closest documentation page won. The Assistant had no way to tell "no earlier run" from "no matching document", and documentation about a fixed problem was not labelled as such.

## Resolution

Fixed in `ado-preflight-redesign` (source), in `src/assistantRunHistory.mjs`, `src/assistantKnowledge.mjs` and `src/AdoAssistant.jsx`.

1. A question about an earlier run ("What happened in the previous run?", "Did the last run fail?") is answered from Run History (`GET /api/history/runs`), read when you ask. Only status text is used: job, status, environment, start time and duration. No log, configuration or secret is read.
2. With nothing retained the answer is **No previous runs are retained.** With retained runs it names the latest one as an earlier run, points to Run History for the log, and keeps the current plan in a separate line. If Run History cannot be read, it says so.
3. A troubleshooting answer is labelled **Historical / documented issue**: documentation of a problem that was found and fixed, not a record of a run in this session and not part of the current execution.
4. Questions about the Run History screen ("What does Run History show?") and troubleshooting questions that only mention an earlier run still get documentation.

## Discovery commands

```bash
# What Run History holds on this Preflight container (the Assistant reads the same list):
curl -s 'http://127.0.0.1:<port>/api/history/runs?limit=1' | jq '{retained, latest: .runs[0].status}'
```

## Verification

With an empty Run History, open the Assistant and ask "What happened in the previous run?": the answer is "No previous runs are retained." and no documentation is cited. Ask "Why is Launch Workflow disabled after a focused Hub run?": the answer carries the label Historical / documented issue. "What will Bootstrap do for this run?" still names the current plan and is not labelled historical.

## Simpler

Questions about a past run are answered from Run History. Documentation about a past problem says it is history.
