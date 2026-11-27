/**
 * Previous run versus current request, Step 6 (C4 regression fix). Pure: no I/O, no React, no
 * storage. Text and flags only: no token, payload, credential or log text.
 *
 * Problem this fixes. The Step 6 console showed ONE run state. After a focused run finished, the
 * user reviewed a new focused request and opened Step 6, and that state was still the old run's:
 * "Launch Workflow" (disabled for a focused run), the old workflow progress, and
 * "configuration changed since this run" beside the new review. The old run is history. The new
 * request has not started.
 *
 * Rules kept here:
 *   - A finished run is history for a request that has not been submitted yet. It is never the
 *     request's own progress and never blocks it. (`isPriorRunHistory`)
 *   - A run that is still running is NOT history. It stays visible and keeps Run blocked.
 *   - A finished run needs its own run id and a status that matches the UI status. A blocked
 *     attempt (missing Vault password, say) has no run id, so it is never hidden as "history".
 *   - A result with a clear exit code 0 is "succeeded". "complete" without a clear exit code is
 *     "unknown", never success. HTTP 202 is acceptance, not a result (see focusedRun.mjs).
 *   - Nothing here deletes anything. The previous run stays visible as a record, and the server's
 *     Run History still holds every run.
 */

export const FINISHED_STATUSES = Object.freeze(['complete', 'failed', 'interrupted']);

/** The most recent finished runs kept in memory (never persisted, never exported). */
export const PRIOR_RUN_LIMIT = 4;

export const PRIOR_OUTCOME = Object.freeze({
  succeeded: 'succeeded',
  failed: 'failed',
  interrupted: 'interrupted',
  unknown: 'unknown'
});

function exitCodeOf(result) {
  if (!result || typeof result !== 'object') return undefined;
  const raw = result.exitCode ?? result.exit_code;
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function outcomeOf(status, result) {
  if (status === 'failed') return PRIOR_OUTCOME.failed;
  if (status === 'interrupted') return PRIOR_OUTCOME.interrupted;
  const code = exitCodeOf(result);
  if (code === 0) return PRIOR_OUTCOME.succeeded;
  if (code === undefined) return PRIOR_OUTCOME.unknown;
  return PRIOR_OUTCOME.failed;
}

/**
 * The record of a finished run, or null when the console is not showing one.
 * @returns {{id: string, runId: string, outcome: string, mode: string}|null}
 */
export function finishedRunRecord({ bootstrapStatus = 'idle', lastBootstrapResult = null } = {}) {
  const result = lastBootstrapResult && typeof lastBootstrapResult === 'object' ? lastBootstrapResult : null;
  if (!result || !FINISHED_STATUSES.includes(String(bootstrapStatus))) return null;
  const runId = result.runId ? String(result.runId) : '';
  if (!runId) return null;
  if (String(result.status || '') !== String(bootstrapStatus)) return null;
  return {
    id: runId,
    runId,
    outcome: outcomeOf(String(bootstrapStatus), result),
    mode: typeof result.mode === 'string' ? result.mode : ''
  };
}

/**
 * The run the user sent whose outcome the server never confirmed (a lost connection). It has no
 * run id, so it gets a local id. `sequence` makes each such event its own record.
 */
export function unknownRunRecord(sequence = 0) {
  return { id: `unknown:${Number(sequence) || 0}`, runId: '', outcome: PRIOR_OUTCOME.unknown, mode: '' };
}

/** Add or replace a record (same id), newest last, capped. Returns a new array. */
export function rememberRun(list = [], record = null) {
  const current = Array.isArray(list) ? list : [];
  if (!record || !record.id) return current;
  const without = current.filter((item) => item.id !== record.id);
  const next = [...without, { ...record }];
  return next.slice(-PRIOR_RUN_LIMIT);
}

/** The most recent record that is not the current request's own run. */
export function pickPriorRun(list = [], currentRunId = '') {
  const current = String(currentRunId || '');
  const items = Array.isArray(list) ? list : [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item && item.id && (!current || item.id !== current)) return item;
  }
  return null;
}

/**
 * Is what the console shows a PREVIOUS run, not the current request?
 *
 * True only for a focused or stale-scope request (never for "Run everything saved", which keeps
 * today's single console), before the request was submitted (`phase` none), while the console
 * shows a finished run. Submitting, accepted, running and finished-after-submitting are the
 * current request's own states.
 */
export function isPriorRunHistory({ kind = 'legacy', phase = 'none', bootstrapStatus = 'idle', lastBootstrapResult = null } = {}) {
  if (kind === 'legacy') return false;
  if (phase !== 'none') return false;
  return finishedRunRecord({ bootstrapStatus, lastBootstrapResult }) !== null;
}

/**
 * The console view for the CURRENT request when the finished run is only history: idle, with no
 * progress, no log lines, no playbook state of the previous run. The history card keeps the record.
 */
export function consoleViewWithoutPriorRun(view) {
  const base = view && typeof view === 'object' ? view : {};
  return {
    ...base,
    consoleBootstrapStatus: 'idle',
    consoleComponentPlan: null,
    consoleWorkflowLog: '',
    consolePlaybookExecutionStatus: 'idle',
    consolePlaybooksExecutedOnce: false,
    consoleWorkflowSnapshot: null,
    viewingSubmittedRun: false
  };
}

const OUTCOME_TEXT = Object.freeze({
  [PRIOR_OUTCOME.succeeded]: {
    label: 'Succeeded',
    tone: 'success',
    detail: 'Bootstrap finished with exit code 0. This is that run\'s result. It is not the status of the request below.'
  },
  [PRIOR_OUTCOME.failed]: {
    label: 'Failed',
    tone: 'danger',
    detail: 'Bootstrap reported a failure for that run. It does not block a new reviewed request, and it does not describe it.'
  },
  [PRIOR_OUTCOME.interrupted]: {
    label: 'Interrupted',
    tone: 'warning',
    detail: 'That run was interrupted before it finished. Check what it changed before running again.'
  },
  [PRIOR_OUTCOME.unknown]: {
    label: 'Outcome unknown',
    tone: 'warning',
    detail: 'The server did not confirm whether that run started or finished. Do not assume nothing changed: check Git, AAP and the cluster before running again.'
  }
});

/** Text for the history card. Plain strings only. */
export function describePriorRun(record) {
  if (!record || !record.id) return null;
  const text = OUTCOME_TEXT[record.outcome] || OUTCOME_TEXT[PRIOR_OUTCOME.unknown];
  return {
    title: 'Previous run',
    outcome: record.outcome,
    outcomeLabel: text.label,
    tone: text.tone,
    detail: text.detail,
    runId: record.runId || '',
    note: 'History only. The log console below still holds that run\'s output until the new request starts. Every run is in Run History.'
  };
}
