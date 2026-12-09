---
id: async-error-reporter-failure-summary
component: ado-preflight-redesign Step 6 failure summary
status: source-fixed
keywords: handle_error, Show error and stop execution, collect_async_status, async, Traceback, failed task, originating task, error reporter, failure diagnostics, ansible-core 2.15, Failed task: Handle error
---

# Step 6 names "handle_error" as the failed task and cuts the Python traceback

## Problem

A Bootstrap that failed in an `infra.aap_configuration` role showed **Failed task: handle_error | Show error and stop execution** and a reason cut after 240 characters of the `fatal:` line. The task and the exception that mattered were not visible.

## Symptoms

- **Failed task** is `handle_error | Show error and stop execution`, `Handle error` or similar.
- **Failure** begins `fatal: [localhost]: FAILED! => {"changed": false, "msg": "error: Traceback (most rec…`.
- The end of a long Python traceback, where the exception is, is missing.

## Error text

```text
TASK [infra.aap_configuration.collect_async_status : handle_error | Show error and stop execution]
fatal: [localhost]: FAILED! => {"changed": false, "msg": "error: Traceback (most recent call last): …"}
```

## Root cause

`infra.aap_configuration` starts work asynchronously, then `collect_async_status` runs `async_status` with `ignore_errors` and raises any error from `handle_error.yml` (`ansible.builtin.fail`, `msg: "error: <result msg>"`). The failing task in the log is therefore the reporter of the error, not its origin. The message sits in the result of that task as one long JSON string with escaped line breaks. Unless secure logging is switched off, the whole block is `no_log` and Ansible hides it.

## Resolution

Fixed in `ado-preflight-redesign` (source): `src/consoleRunProgress.mjs` (`normalizeConsoleFailure`), `src/asyncFailureDiagnostics.mjs`, `src/diagnosticRedact.mjs`, Step 6 in `src/App.jsx`.

1. A task named handle_error, "Show error and stop execution", or an error/failure task of `collect_async_status` is an **error reporter**. Step 6 shows **Reported by: <task> (error reporter)** and never names the reporter as the failed task.
2. The reason is the **underlying exception**: the last line of the last Python traceback (or the first line of the decoded `msg`), up to 500 characters. The end of the traceback (last 30 lines, 6000 characters) is shown under **Failure diagnostics (redacted)**; **Complete failure output** has the decoded text and the log excerpt (up to 64 000 characters, keeping the end). **Copy failure summary** adds the traceback end; **Download diagnostics** saves the complete redacted output.
3. The originating task is named only with proof: an async job id (`jNNN.NNN`) in the failure output that an earlier task started. Proximity is not proof, so a failed result that merely sits shortly before the reporter is shown as **Nearest earlier failed result, shown for context only; not confirmed as the cause** and never as the Failed task. Without a job id Step 6 says the originating task is not identified and names none.
4. Everything shown is redacted by `redactDiagnosticText` (key/value secrets, bearer tokens, URL credentials, private keys, token shapes) on top of the server's log redaction. Output hidden by `no_log` is never reconstructed; with secure logging on, the reporter's own message is hidden, but the label of the failed wait task (it names the object) still identifies where the failure came from.

Retry recovery (`FAILED - RETRYING`) and execution state are unchanged.

## Discovery

```bash
# The log Step 6 reads (already redacted by the server):
curl -s http://127.0.0.1:8099/api/logs | grep -n -B3 -A12 'handle_error\|Show error and stop'

# Which collect_async_status build is baked in (read only):
tar -xzOf collections/infra-aap_configuration-*.tar.gz roles/collect_async_status/tasks/handle_error.yml | head -12
```

## Verification

Run `node --test tests/async-failure-reporting.test.mjs` and `npx playwright test -c playwright.focused.config.mjs async-failure-reporting`. On a real failure the card reads **Reported by: … (error reporter)**, **Failure: <ExceptionType>: …**, and **Failure diagnostics (redacted)** ends on the exception line.

To see the hidden error itself, use the source-backed diagnostic switch for the role (see `ansible-no-log-overrides`); do not invent a generic `no_log` variable.

## Status

`source-fixed`. Not yet verified against a live Bootstrap failure.
