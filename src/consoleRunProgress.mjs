/**
 * Bootstrap Console progress persistence and failure summaries.
 *
 * Live rows come from markWorkflowRows(log). After a run finishes (or when
 * playbook execution replaces the live log head), freeze a snapshot so the
 * console never resets completed/failed stages to 0% merely because execution
 * ended. A new run clears the snapshot; Run History keeps prior runs.
 *
 * Failure summaries share one normalized object (console, Copy, Run History).
 * Recovered Ansible FAILED - RETRYING lines are never the terminal failure.
 */

import { lineIsTransientRetry, stripAnsi } from './consoleLogFormat.mjs';
import { analyzeTerminalFailure, isErrorReporterTask, tailText } from './asyncFailureDiagnostics.mjs';
import { redactDiagnosticText } from './diagnosticRedact.mjs';
import {
  parsePlaybookRecapResults,
  formatPlaybookRecapRows,
  summarizePlaybookRecapResults
} from './playbookRecapResults.mjs';

const CENSORED_RE = /censored|no_log|output has been hidden|omitted due to no_log/i;
const NO_LOG_FAILURE_REASON = 'Task failed. Detailed error protected by Ansible no_log.';

/**
 * Identity that must match before a frozen snapshot can restore generation stages.
 * Prevents a prior successful run from painting progress for a different config,
 * environment, OpenShift API target, or generation (runId).
 *
 * @param {{
 *   fingerprintDigest?: string|null,
 *   environment?: string|null,
 *   apiHost?: string|null,
 *   runId?: string|null,
 * }} [identity]
 */
export function workflowSnapshotIdentity(identity = {}) {
  return {
    fingerprintDigest: String(identity.fingerprintDigest || '').trim() || null,
    environment: String(identity.environment || '').trim() || null,
    apiHost: String(identity.apiHost || '').trim().replace(/\/+$/, '') || null,
    runId: String(identity.runId || '').trim() || null
  };
}

/**
 * Generation run id for snapshot freeze/restore.
 * During playbook execution the live meta runId may be the playbook job; keep
 * correlating to the Bootstrap generation that produced the plan
 * (lastBootstrapResult.runId) so generation stages can still restore.
 *
 * @param {{
 *   playbookExecutionStatus?: string,
 *   playbooksExecutedOnce?: boolean,
 *   bootstrapRunMeta?: { runId?: string|null }|null,
 *   lastBootstrapResult?: { runId?: string|null }|null,
 * }} [opts]
 */
export function workflowSnapshotGenerationRunId({
  playbookExecutionStatus = 'idle',
  playbooksExecutedOnce = false,
  bootstrapRunMeta = null,
  lastBootstrapResult = null
} = {}) {
  const pb = String(playbookExecutionStatus || 'idle');
  const playbookActive = pb === 'running'
    || pb === 'failed'
    || pb === 'complete'
    || playbooksExecutedOnce === true;
  // Prefer an explicit generationRunId kept across playbook dispatch.
  const generationId = String(
    lastBootstrapResult?.generationRunId
    || lastBootstrapResult?.runId
    || ''
  ).trim() || null;
  if (playbookActive && generationId) {
    return generationId;
  }
  return String(
    bootstrapRunMeta?.runId
    || lastBootstrapResult?.generationRunId
    || lastBootstrapResult?.runId
    || ''
  ).trim() || null;
}

/**
 * @param {object|null} frozenIdentity
 * @param {object|null} currentIdentity
 */
export function workflowSnapshotIdentityMatches(frozenIdentity, currentIdentity) {
  const frozen = workflowSnapshotIdentity(frozenIdentity || {});
  const current = workflowSnapshotIdentity(currentIdentity || {});
  // Require fingerprint when either side has one — never merge across configs.
  if (frozen.fingerprintDigest || current.fingerprintDigest) {
    if (!frozen.fingerprintDigest || !current.fingerprintDigest) return false;
    if (frozen.fingerprintDigest !== current.fingerprintDigest) return false;
  }
  if (frozen.environment || current.environment) {
    if (frozen.environment !== current.environment) return false;
  }
  if (frozen.apiHost || current.apiHost) {
    if (frozen.apiHost !== current.apiHost) return false;
  }
  // Generation identity: a new Bootstrap run with the same config must not
  // inherit a prior generation's frozen progress. When both sides have a runId
  // and they differ, reject. If playbook dispatch briefly clears current.runId,
  // still allow restore when fingerprint/env/API already matched above.
  if (frozen.runId && current.runId && frozen.runId !== current.runId) {
    return false;
  }
  return true;
}

/**
 * @param {object[]} rows
 * @param {object} [identity]
 * @returns {{ identity: object, rows: object[] }|object[]}
 *   Object form with identity is preferred. Plain arrays remain readable for
 *   older snapshots (treated as identity-less → never restored).
 */
export function freezeWorkflowSnapshot(rows = [], identity = null) {
  const packedRows = (Array.isArray(rows) ? rows : []).map((row) => ({
    id: row.id,
    label: row.label,
    detail: row.detail || '',
    kind: row.kind || 'bootstrap',
    ...(row.group ? { group: row.group } : {}),
    expected: row.expected,
    state: row.state || 'pending',
    percent: Number.isFinite(Number(row.percent)) ? Number(row.percent) : 0,
    statusLabel: row.statusLabel || '',
    ...(row.gitOutcome ? { gitOutcome: row.gitOutcome } : {}),
    ...(row.sessionGitOutcome ? { sessionGitOutcome: row.sessionGitOutcome } : {})
  }));
  if (identity && typeof identity === 'object') {
    return {
      identity: workflowSnapshotIdentity(identity),
      rows: packedRows
    };
  }
  // Legacy bare array — resolveDisplayedWorkflowRows will not restore it.
  return packedRows;
}

function snapshotRowsAndIdentity(snapshot) {
  if (!snapshot) return { rows: null, identity: null };
  if (Array.isArray(snapshot)) {
    return { rows: snapshot, identity: null };
  }
  if (snapshot && Array.isArray(snapshot.rows)) {
    return { rows: snapshot.rows, identity: snapshot.identity || null };
  }
  return { rows: null, identity: null };
}

/**
 * Prefer live running/failed updates; otherwise keep completed snapshot stages
 * only when the snapshot identity matches the current generation.
 * Never invent percentages or imply Git publication without evidence in the
 * live/frozen row state.
 *
 * @param {{
 *   liveRows?: object[],
 *   snapshot?: object[]|{ identity?: object, rows?: object[] }|null,
 *   isRunning?: boolean,
 *   currentIdentity?: object|null,
 * }} opts
 */
export function resolveDisplayedWorkflowRows({
  liveRows = [],
  snapshot = null,
  isRunning = false,
  currentIdentity = null
} = {}) {
  const live = Array.isArray(liveRows) ? liveRows : [];
  const { rows: frozenRows, identity: frozenIdentity } = snapshotRowsAndIdentity(snapshot);

  if (!frozenRows || frozenRows.length === 0) return live;

  // Bare legacy arrays and mismatched fingerprints/env/API must not restore progress.
  if (!frozenIdentity || !workflowSnapshotIdentityMatches(frozenIdentity, currentIdentity)) {
    return live;
  }

  const byId = new Map(frozenRows.map((row) => [row.id, row]));
  const merged = live.map((row) => {
    const prev = byId.get(row.id);
    if (!prev) return row;
    if (row.state === 'running' || row.state === 'failed') return row;
    if (isRunning && row.state === 'done' && (row.percent || 0) > 0) return row;
    // Preserve verified generation-phase Git across playbook execution. The
    // playbook phase often has no push evidence (or surfaces Pending/Skipped)
    // and must not erase a matching snapshot Complete / Failed.
    // Never restore a prior Complete over a live Failed push in this operation.
    if (
      row.id === 'bs-git'
      && (prev.state === 'done' || prev.state === 'failed')
      && (row.state === 'pending' || row.state === 'skipped')
      && row.state !== 'failed'
    ) {
      return {
        ...row,
        ...prev,
        id: row.id,
        label: row.label,
        detail: prev.detail || row.detail,
        statusLabel: prev.statusLabel || row.statusLabel
      };
    }
    // Hub / apply / sync still require live evidence before claiming Complete.
    if (
      prev.state === 'done'
      && (row.id === 'bs-sync' || row.id === 'bs-hub' || row.id === 'bs-apply')
      && row.state === 'pending'
    ) {
      return row;
    }
    if (
      (row.state === 'pending' || (row.state === 'done' && (row.percent || 0) === 0))
      && (prev.state === 'done' || prev.state === 'failed' || prev.state === 'skipped')
    ) {
      return { ...row, ...prev, id: row.id, label: row.label, detail: row.detail || prev.detail };
    }
    if (!isRunning && prev.state === 'failed' && row.state !== 'failed') {
      return { ...row, ...prev, id: row.id, label: row.label };
    }
    if (!isRunning && prev.state === 'done' && row.state === 'pending') {
      return { ...row, ...prev, id: row.id, label: row.label };
    }
    return row;
  });

  // Playbook-only plans omit bs-git — keep generation Git evidence visible.
  const liveIds = new Set(merged.map((row) => row.id));
  const preservedGit = [];
  for (const prev of frozenRows) {
    if (liveIds.has(prev.id)) continue;
    if (
      prev.id === 'bs-git'
      && (prev.state === 'done' || prev.state === 'failed' || prev.state === 'skipped')
    ) {
      preservedGit.push({ ...prev });
    }
  }
  if (preservedGit.length) {
    const pbIdx = merged.findIndex((row) => row && row.id === 'bs-playbooks');
    const insertAt = pbIdx >= 0 ? pbIdx : merged.length;
    merged.splice(insertAt, 0, ...preservedGit);
  }
  return merged;
}

/**
 * Overall console result for the completed-run banner.
 * @returns {'Success'|'Partial Failure'|'Failed'|'Cancelled'|'Running'|'Ready'}
 */
export function resolveConsoleResultLabel({
  status = 'idle',
  playbookCounts = null,
  workflowRows = []
} = {}) {
  const s = String(status || 'idle');
  if (s === 'running') return 'Running';
  if (s === 'interrupted' || s === 'cancelled') return 'Cancelled';
  const rows = Array.isArray(workflowRows) ? workflowRows : [];
  const anyFailed = rows.some((r) => r && r.state === 'failed');
  const counts = playbookCounts && typeof playbookCounts === 'object' ? playbookCounts : null;
  const passed = Number(counts?.passed || 0);
  const failed = Number(counts?.failed || 0);
  const selected = Number(counts?.selected || (passed + failed + Number(counts?.skipped || 0)));

  if (s === 'complete' && !anyFailed && failed === 0) return 'Success';
  if (failed > 0 && passed > 0) return 'Partial Failure';
  if (s === 'failed' || anyFailed || failed > 0) {
    if (passed > 0 || (selected > 1 && failed < selected)) return 'Partial Failure';
    return 'Failed';
  }
  if (s === 'complete') return 'Success';
  return 'Ready';
}

/** Strip role/FQCN prefixes: `rhbk_client : Create …` → `Create …`. */
export function shortTaskName(taskHeader = '') {
  const raw = String(taskHeader || '').trim();
  if (!raw) return '';
  const parts = raw.split(/\s+:\s+/);
  return (parts.length > 1 ? parts[parts.length - 1] : raw).trim();
}

/**
 * True for a terminal Ansible failure line (not FAILED - RETRYING).
 */
export function lineIsTerminalAnsibleFailure(line = '') {
  const text = stripAnsi(line);
  if (!text.trim()) return false;
  if (lineIsTransientRetry(text)) return false;
  // Explicit "FAILED — playbook" banners are terminal playbook outcomes, not retries.
  if (/FAILED\s*[—–]\s+\S/i.test(text) && !/RETRYING/i.test(text)) return true;
  if (/^\s*fatal:\s*/i.test(text)) return true;
  if (/\bFAILED!\s*(?:=>|:)/i.test(text)) return true;
  if (/\bunreachable:\s*/i.test(text) && /FAILED|UNREACHABLE/i.test(text)) return true;
  return false;
}

/**
 * Parse structured ansible-runner / callback event lines when present.
 * Accepts JSON objects or lines like `event=runner_on_failed …`.
 * @returns {{ play?: string, task?: string, censored?: boolean, event?: string }|null}
 */
export function parseStructuredFailureEvent(eventsText = '') {
  const text = String(eventsText || '');
  if (!text.trim()) return null;
  let last = null;
  for (const rawLine of text.split('\n')) {
    const line = stripAnsi(rawLine).trim();
    if (!line) continue;
    let obj = null;
    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        obj = JSON.parse(line);
      } catch {
        obj = null;
      }
    }
    const eventName = String(obj?.event || obj?.type || '');
    const isFailedEvent = /runner_on_failed|runner_on_unreachable|on_failed|on_unreachable/i.test(eventName)
      || (/\brunner_on_failed\b/i.test(line) && !lineIsTransientRetry(line));
    if (!isFailedEvent && !(obj && (obj.failed === true || obj.unreachable === true))) {
      continue;
    }
    if (lineIsTransientRetry(line) || lineIsTransientRetry(JSON.stringify(obj?.event_data || {}))) {
      continue;
    }
    const data = obj?.event_data || obj?.res || obj || {};
    const task = String(data.task || data.task_name || data.name || obj?.task || '').trim();
    const play = String(data.play || data.play_name || obj?.play || '').trim();
    const resMsg = JSON.stringify(data.res || data || {});
    last = {
      event: eventName || 'runner_on_failed',
      play,
      task,
      censored: CENSORED_RE.test(resMsg) || CENSORED_RE.test(line)
    };
  }
  return last;
}

/**
 * Walk textual Ansible logs and return the last terminal failure correlated
 * with its PLAY / TASK headers. Skips FAILED - RETRYING entirely.
 */
export function findTerminalFailureFromLog(logText = '') {
  const lines = String(logText || '').split('\n');
  let currentPlay = '';
  let currentTask = '';
  let currentTaskIndex = -1;
  let last = null;
  let sawRecoveredRetry = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = stripAnsi(lines[i]);
    if (lineIsTransientRetry(line)) {
      sawRecoveredRetry = true;
      continue;
    }
    const play = line.match(/^\s*PLAY \[(.+?)\]/);
    if (play) {
      currentPlay = String(play[1] || '').trim();
      continue;
    }
    const task = line.match(/^\s*TASK \[(.+?)\]/);
    if (task) {
      currentTask = String(task[1] || '').trim();
      currentTaskIndex = i;
      continue;
    }
    if (!lineIsTerminalAnsibleFailure(line)) continue;

    const nearby = `${line}\n${lines[i + 1] || ''}\n${lines[i + 2] || ''}`;
    last = {
      play: currentPlay,
      task: currentTask,
      taskIndex: currentTaskIndex,
      line,
      censored: CENSORED_RE.test(nearby),
      lineIndex: i
    };
  }

  return last
    ? { ...last, sawRecoveredRetry }
    : (sawRecoveredRetry ? { play: '', task: '', line: '', censored: false, sawRecoveredRetry: true } : null);
}

/**
 * Parse playbook pass/fail counts from console log (PLAY RECAP + step banners).
 * Never treats FAILED - RETRYING as a failed playbook.
 */
export function parsePlaybookRunCounts(logText = '', selectedStepIds = []) {
  const text = String(logText || '');
  const selected = Array.isArray(selectedStepIds) ? selectedStepIds.filter(Boolean) : [];
  const playHeaders = [...text.matchAll(/^\s*PLAY \[(.+?)\]/gim)].map((m) => String(m[1] || '').trim());
  const fatalPlays = new Set();
  const lines = text.split('\n');
  let currentPlay = '';
  for (const raw of lines) {
    const line = stripAnsi(raw);
    if (lineIsTransientRetry(line)) continue;
    const play = line.match(/^\s*PLAY \[(.+?)\]/);
    if (play) {
      currentPlay = String(play[1] || '').trim();
      continue;
    }
    if (lineIsTerminalAnsibleFailure(line) && currentPlay) {
      fatalPlays.add(currentPlay);
    }
  }

  // Playbook outcome banners only — never "FAILED - RETRYING: …".
  const failedBanner = [...text.matchAll(/FAILED\s*[—–]\s*(.+)$/gim)]
    .map((m) => String(m[1] || '').trim())
    .filter((name) => name && !/^RETRYING\b/i.test(name) && !lineIsTransientRetry(`FAILED - ${name}`));
  const passedBanner = [...text.matchAll(/(?:PASSED|SUCCESS)\s*[—\-–:]\s*(.+)$/gim)].map((m) => m[1].trim());

  const uniquePlays = [...new Set(playHeaders)];
  let failed = failedBanner.length || fatalPlays.size;
  let passed = passedBanner.length;
  if (!passedBanner.length && uniquePlays.length) {
    passed = uniquePlays.filter((name) => !fatalPlays.has(name)).length;
  }
  if (!failedBanner.length && !failed && uniquePlays.length) {
    failed = fatalPlays.size;
  }
  const skipped = 0;
  const selectedCount = selected.length || (passed + failed + skipped);
  return {
    selected: selectedCount,
    passed,
    failed,
    skipped,
    failedPlayNames: failedBanner.length
      ? failedBanner
      : [...fatalPlays]
  };
}

/**
 * Shared normalized failure object for Console, Copy, and Run History.
 */
export function normalizeConsoleFailure({
  logText = '',
  eventsText = '',
  status = 'idle',
  exitCode = null,
  playbookCounts = null,
  runId = '',
  duration = ''
} = {}) {
  const statusKey = String(status || 'idle');
  // Never surface a failure summary while the active console is still Running.
  if (statusKey === 'running') return null;

  const counts = playbookCounts || parsePlaybookRunCounts(logText);
  const failedByStatus = statusKey === 'failed' || (counts && counts.failed > 0);
  if (!failedByStatus) return null;

  const structured = parseStructuredFailureEvent(eventsText);
  const fromLog = findTerminalFailureFromLog(logText);

  const rawTask = String(structured?.task || fromLog?.task || '').trim();
  const censored = Boolean(structured?.censored || fromLog?.censored);

  // handle_error / "Show error and stop execution" report an error raised elsewhere (usually an
  // async job). Read the underlying exception, and name an originating task only with evidence.
  const analysis = fromLog
    ? analyzeTerminalFailure(logText, { ...fromLog, task: rawTask || fromLog.task, censored })
    : analyzeTerminalFailure('', null);
  const reporter = analysis.isReporter || isErrorReporterTask(rawTask);
  const reportedBy = reporter ? (analysis.reporterTask || shortTaskName(rawTask)) : '';
  const originTask = reporter && analysis.origin ? shortTaskName(analysis.origin.task) : '';
  const failedTask = reporter ? originTask : shortTaskName(rawTask);
  const failedPlaybookFromOrigin = reporter && analysis.origin?.play ? analysis.origin.play : '';

  const failedPlaybook = String(
    structured?.play
    || counts.failedPlayNames?.[0]
    || fromLog?.play
    || failedPlaybookFromOrigin
    || ''
  ).trim();

  let failureReason = '';
  if (censored) {
    failureReason = NO_LOG_FAILURE_REASON;
  } else if (analysis.exception) {
    failureReason = analysis.exception;
  } else if (analysis.underlyingMessage) {
    failureReason = analysis.underlyingMessage;
  } else if (fromLog?.line && !lineIsTransientRetry(fromLog.line)) {
    // The fatal line itself. Long lines keep their start here; the full text is in diagnosticOutput.
    failureReason = redactDiagnosticText(stripAnsi(fromLog.line)).replace(/\s+/g, ' ').trim().slice(0, 500);
  } else {
    failureReason = 'Playbook execution failed.';
  }

  // Never allow retry text into the reason.
  if (lineIsTransientRetry(failureReason) || /\bRETRYING\b/i.test(failureReason)) {
    failureReason = censored ? NO_LOG_FAILURE_REASON : 'Playbook execution failed.';
  }

  const code = exitCode === 0 || exitCode === '0'
    ? 0
    : (exitCode != null && exitCode !== '' ? Number(exitCode) : null);

  const resultLabel = resolveConsoleResultLabel({
    status: 'failed',
    playbookCounts: counts
  });

  const nearbyTask = reporter && analysis.nearbyFailure ? shortTaskName(analysis.nearbyFailure.task) : '';
  const noteParts = [];
  if (reporter && originTask) {
    noteParts.push(
      `"${reportedBy}" only reports the error. The originating task is identified because ${analysis.origin.evidence}.`
    );
  } else if (reporter) {
    noteParts.push(
      `"${reportedBy}" only reports an error raised elsewhere. The originating task is not identified `
      + 'in the captured log, so none is named. The full redacted failure output is available below.'
    );
  }
  if (nearbyTask && !originTask) {
    noteParts.push(
      `A failed result from "${nearbyTask}" appears shortly before the reporter. It is shown for context `
      + 'only: being nearby does not prove it caused this failure.'
      + (analysis.exceptionSource === 'nearby' && !censored
        ? ' The failure text above comes from that result, not from the reporter.'
        : '')
    );
  }
  if (fromLog?.sawRecoveredRetry) {
    noteParts.push(
      'Earlier FAILED - RETRYING lines recovered successfully and are not the cause of this failure.'
    );
  }

  return {
    resultLabel,
    playbookCounts: counts,
    failedPlaybook,
    failedTask,
    failureReason,
    exitCode: Number.isFinite(code) ? code : null,
    censored,
    runId: runId || '',
    duration: duration || '',
    errorReporterTask: reportedBy,
    originEvidence: reporter ? (analysis.origin?.kind || 'none') : 'failing-task',
    nearbyFailureTask: nearbyTask,
    underlyingException: analysis.exception || '',
    tracebackTail: analysis.tracebackTail || '',
    diagnosticOutput: analysis.diagnosticOutput || '',
    diagnosticTruncated: Boolean(analysis.diagnosticTruncated),
    note: noteParts.join(' '),
    // Back-compat alias used by older UI bindings.
    note_legacy_censored: censored ? NO_LOG_FAILURE_REASON : ''
  };
}

/**
 * Compact failure summary for the console (no secrets; respects no_log censorship).
 */
export function buildConsoleFailureSummary(opts = {}) {
  return normalizeConsoleFailure(opts);
}

/**
 * Plain-text block for "Copy failure summary".
 */
export function formatFailureSummaryText(summary) {
  if (!summary) return '';
  const counts = summary.playbookCounts;
  const lines = [
    summary.resultLabel === 'Partial Failure' && counts
      ? `Partial Failure — ${counts.failed} of ${counts.selected} playbooks failed`
      : `Result: ${summary.resultLabel || 'Failed'}`,
    counts
      ? `Playbooks: ${counts.selected} selected · ${counts.passed} passed · ${counts.failed} failed`
      : '',
    summary.failedPlaybook ? `Failed playbook: ${summary.failedPlaybook}` : '',
    summary.failedTask ? `Failed task: ${summary.failedTask}` : '',
    summary.errorReporterTask
      ? `Reported by: ${summary.errorReporterTask} (error reporter${summary.failedTask ? '' : '; originating task not identified'})`
      : '',
    summary.failureReason ? `Failure: ${summary.failureReason}` : '',
    summary.exitCode != null ? `Exit code: ${summary.exitCode}` : '',
    summary.runId ? `Run ID: ${summary.runId}` : '',
    summary.duration ? `Duration: ${summary.duration}` : '',
    summary.note || ''
  ].filter(Boolean);
  const tail = summary.tracebackTail
    ? `\nTraceback (end of the Python traceback):\n${tailText(summary.tracebackTail, 2500).text}\n`
    : '';
  return `${lines.join('\n')}\n${tail}`;
}

/**
 * Complete redacted diagnostic text for Copy / Download: the summary followed by the full failure
 * output that was available. Never includes output Ansible hid with no_log.
 */
export function formatFailureDiagnosticsText(summary) {
  if (!summary) return '';
  const body = summary.diagnosticOutput
    ? summary.diagnosticOutput
    : (summary.censored
      ? 'Output for this task is hidden by Ansible no_log and is not available.'
      : 'No additional failure output was captured.');
  const text = [
    formatFailureSummaryText({ ...summary, tracebackTail: '' }).trimEnd(),
    '',
    '--- Failure output (redacted) ---',
    body,
    summary.diagnosticTruncated ? '\n[Output was long; the earliest part was omitted. The end is preserved.]' : ''
  ].filter((part) => part !== '').join('\n');
  return `${redactDiagnosticText(text)}\n`;
}

/**
 * Seed question for Ask Assistant beside a failed Bootstrap task.
 * Uses playbook / role-task / sanitized reason only — never invents debug flags.
 */
export function buildFailureAssistantAsk(summary) {
  if (!summary) {
    return 'Why did my Bootstrap fail? Prefer local troubleshooting docs and read-only checks first.';
  }
  const task = String(summary.failedTask || '').trim();
  const playbook = String(summary.failedPlaybook || '').trim();
  const reason = String(summary.failureReason || '').trim();
  const censored = Boolean(summary.censored)
    || /censored|no_log/i.test(reason)
    || /censored|no_log/i.test(String(summary.note || ''));
  const parts = ['Bootstrap failed.'];
  if (playbook) parts.push(`Failed playbook: ${playbook}.`);
  if (task) parts.push(`Failed task: ${task}.`);
  if (summary.errorReporterTask) {
    parts.push(
      `Reported by error-reporting task "${summary.errorReporterTask}"`
      + `${task ? '' : ' (originating task not identified)'}.`
    );
  }
  if (reason && !/^censored$/i.test(reason)) {
    parts.push(`Sanitized failure: ${reason}.`);
  } else if (censored) {
    parts.push('Task output was censored by Ansible no_log.');
  }
  if (summary.exitCode != null && summary.exitCode !== '') {
    parts.push(`Exit code: ${summary.exitCode}.`);
  }
  parts.push(
    'Which troubleshooting guide applies?',
    'Prefer read-only checks first.',
    'Only recommend source-backed diagnostic variables from the no_log audit (for example rhbk_no_log for rhbk_client).',
    'Do not suggest a generic no_log extra var.'
  );
  return parts.join(' ');
}

/**
 * Short excerpt for Run History / Assistant — same terminal failure, never retries.
 */
export function formatFailureExcerpt(summary, { maxLen = 4000 } = {}) {
  if (!summary) return '';
  return formatFailureSummaryText(summary).slice(0, maxLen);
}

/**
 * Human labels for selected playbook steps (plan or path basename).
 * @param {Array<{ id?: string, playbook?: string, name?: string, label?: string }>} selectedSteps
 */
export function displayNameForPlaybookStep(step = {}) {
  const raw = String(
    step.name || step.label || step.title || step.playbook || step.id || 'Playbook'
  ).trim();
  // Prefer human titles (including "ADO | Create…") over path-derived labels.
  if (/\bADO\s*\|/i.test(raw) || (!/\.ya?ml$/i.test(raw) && !/^playbooks\//i.test(raw))) {
    return raw.replace(/^ado\s*\|\s*/i, '').trim() || 'Playbook';
  }
  return raw
    .replace(/^playbooks\//, '')
    .replace(/-bootstrap\.yml$/i, '')
    .replace(/\.yml$/i, '')
    .replace(/^ado-/, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/** Normalize playbook path / banner / label into comparable identity text. */
export function playbookResultIdentity(value = '') {
  return String(value || '')
    .toLowerCase()
    .replace(/^ado\s*\|\s*/i, '')
    .replace(/^playbooks\//, '')
    .replace(/-bootstrap\.yml$/i, '')
    .replace(/\.yml$/i, '')
    .replace(/^ado-/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const WEAK_PLAYBOOK_IDENTITY_WORDS = new Set([
  'ado', 'the', 'a', 'an', 'and', 'or', 'to', 'of', 'for', 'in', 'on',
  'openshift', 'playbooks', 'playbook', 'bootstrap', 'user', 'storage',
  'configure', 'create', 'install', 'deploy', 'setup', 'admin'
]);

function playbookIdentityCoreTokens(value = '') {
  return playbookResultIdentity(value)
    .split(/\s+/)
    .filter((token) => token && !WEAK_PLAYBOOK_IDENTITY_WORDS.has(token));
}

/**
 * Path/id-oriented identity match (Create vs Configure HTPasswd share htpass/htpasswd).
 * Display-name equality is intentionally not required.
 */
export function playbookIdentitiesCompatible(a = '', b = '') {
  const left = playbookIdentityCoreTokens(a);
  const right = playbookIdentityCoreTokens(b);
  if (!left.length || !right.length) return false;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  return shorter.every((token) => longer.some(
    (other) => other === token || other.includes(token) || token.includes(other)
  ));
}

function stepIdentityCandidates(step = {}) {
  return [step.playbook, step.id, step.name, step.label, step.title]
    .filter(Boolean)
    .map(String);
}

function recapIdentityCandidates(row = {}) {
  const plays = Array.isArray(row.playNames) ? row.playNames : [];
  return [row.name, ...plays].filter(Boolean).map(String);
}

/**
 * Bind selected steps to authoritative RECAP rows.
 * Prefer execution order when counts match; otherwise path/id identity.
 * Never uses fuzzy display-name equality as the sole signal.
 *
 * @param {object[]} selected
 * @param {object[]} recapRows
 * @returns {Array<object|null>}
 */
export function assignPlaybookRecapEvidence(selected = [], recapRows = []) {
  const steps = Array.isArray(selected) ? selected : [];
  const recap = Array.isArray(recapRows) ? recapRows : [];
  const assigned = steps.map(() => null);
  const used = new Set();

  if (steps.length && steps.length === recap.length) {
    return steps.map((_, index) => recap[index] || null);
  }

  steps.forEach((step, index) => {
    for (const candidate of stepIdentityCandidates(step)) {
      const matchIdx = recap.findIndex((row, rowIdx) => {
        if (used.has(rowIdx)) return false;
        return recapIdentityCandidates(row).some((name) => playbookIdentitiesCompatible(candidate, name));
      });
      if (matchIdx >= 0) {
        used.add(matchIdx);
        assigned[index] = recap[matchIdx];
        return;
      }
    }
  });

  let next = 0;
  for (let index = 0; index < assigned.length; index += 1) {
    if (assigned[index]) continue;
    while (next < recap.length && used.has(next)) next += 1;
    if (next >= recap.length) break;
    used.add(next);
    assigned[index] = recap[next];
    next += 1;
  }
  return assigned;
}

/**
 * Expand "Executing selected playbooks" into per-playbook child rows from log evidence.
 * Parent row keeps aggregate status; children show Pending/Running/Passed/Failed.
 * Results come from parsePlaybookRecapResults — not a parallel parser.
 *
 * @param {object[]} rows
 * @param {{
 *   selectedSteps?: Array<object>,
 *   logText?: string,
 *   playbookExecutionStatus?: string
 * }} [opts]
 */
export function expandPlaybookWorkflowRows(rows = [], opts = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const selected = Array.isArray(opts.selectedSteps) ? opts.selectedSteps : [];
  if (!selected.length) return list;
  const pbIdx = list.findIndex((row) => row && row.id === 'bs-playbooks');
  if (pbIdx < 0) return list;

  const parsed = parsePlaybookRecapResults(opts.logText || '');
  const recap = formatPlaybookRecapRows(parsed);
  const evidenceByStep = assignPlaybookRecapEvidence(selected, recap);
  const playbookExec = String(opts.playbookExecutionStatus || 'idle');
  const text = String(opts.logText || '');
  const lines = text.split('\n').map((line) => stripAnsi(line));

  let currentTask = '';
  for (const line of lines) {
    const task = line.match(/^\s*TASK \[(.+?)\]/);
    if (task) currentTask = shortTaskName(task[1]);
  }

  let runningAssigned = false;
  let failureAssigned = false;
  const children = selected.map((step, index) => {
    const label = displayNameForPlaybookStep(step);
    const evidence = evidenceByStep[index] || null;
    let state = 'pending';
    let statusLabel = 'Pending';
    let detail = '';
    if (evidence?.status === 'passed') {
      state = 'done';
      statusLabel = 'Passed';
    } else if (evidence?.status === 'failed') {
      state = 'failed';
      statusLabel = 'Failed';
      detail = currentTask ? `Failed task: ${currentTask}` : detail;
      failureAssigned = true;
    } else if (playbookExec === 'running' && !runningAssigned) {
      const priorSettled = selected.slice(0, index).every((_, priorIdx) => {
        const priorEv = evidenceByStep[priorIdx];
        return priorEv?.status === 'passed' || priorEv?.status === 'failed';
      });
      if (priorSettled || index === 0) {
        state = 'running';
        statusLabel = 'Running';
        detail = currentTask ? `Waiting / current task: ${currentTask}` : '';
        runningAssigned = true;
      }
    } else if (playbookExec === 'complete' && evidence?.status === 'unknown') {
      // Recap banner present without host stats — still mark settled, not Pending.
      state = 'done';
      statusLabel = 'Passed';
    } else if (
      playbookExec === 'complete'
      && !evidence
      && parsed.length === 0
      && selected.length > 0
    ) {
      // Keep Pending when complete status has no RECAP evidence at all.
      state = 'pending';
      statusLabel = 'Pending';
    } else if (
      playbookExec === 'failed'
      && !evidence
    ) {
      // Terminal failure: do not leave trailing steps Pending / Running.
      // If no failed evidence yet, the first unsettled step is the failure;
      // later ones were not executed.
      if (!failureAssigned) {
        state = 'failed';
        statusLabel = 'Failed';
        detail = currentTask ? `Failed task: ${currentTask}` : '';
        failureAssigned = true;
      } else {
        state = 'skipped';
        statusLabel = 'Not executed — stopped on failure';
      }
    } else if (playbookExec === 'cancelled' && !evidence) {
      state = 'skipped';
      statusLabel = 'Not executed — cancelled';
    } else if (playbookExec === 'interrupted' && !evidence) {
      state = 'skipped';
      statusLabel = 'Not executed — interrupted';
    }
    return {
      id: `pb-${String(step.id || index)}`,
      label,
      detail,
      kind: 'playbook',
      parentId: 'bs-playbooks',
      expected: 1,
      state,
      percent: state === 'done' || state === 'failed' || state === 'skipped'
        ? 100
        : state === 'running' ? 50 : 0,
      statusLabel,
      recap: evidence || null
    };
  });

  const doneCount = children.filter((c) => c.state === 'done').length;
  const failedCount = children.filter((c) => c.state === 'failed').length;
  const aggregates = summarizePlaybookRecapResults(parsed, selected.length);
  const parent = {
    ...list[pbIdx],
    statusLabel: playbookExec === 'running'
      ? `${doneCount} of ${children.length}`
      : (playbookExec === 'complete' || playbookExec === 'failed')
        ? `${aggregates.passed} of ${children.length} passed`
          + (failedCount ? ` · ${failedCount} failed` : '')
        : list[pbIdx].statusLabel
  };

  return [
    ...list.slice(0, pbIdx),
    parent,
    ...children,
    ...list.slice(pbIdx + 1)
  ];
}

/**
 * Append a new-run banner without wiping prior Ansible output used for progress.
 */
export function appendConsoleRunBanner(previous = '', banner = '') {
  const prior = String(previous || '').trimEnd();
  const note = String(banner || '').trim();
  if (!note) return prior;
  if (!prior) return `${note}\n`;
  if (prior.includes(note)) return prior;
  return `${prior}\n\n${note}\n`;
}

/**
 * Whether the console should keep showing a completed-run snapshot.
 */
export function shouldPreserveCompletedProgress({
  status = 'idle',
  isRunning = false,
  hasSnapshot = false
} = {}) {
  if (isRunning) return hasSnapshot;
  return hasSnapshot && ['complete', 'failed', 'interrupted', 'cancelled'].includes(String(status || ''));
}

export { NO_LOG_FAILURE_REASON };
