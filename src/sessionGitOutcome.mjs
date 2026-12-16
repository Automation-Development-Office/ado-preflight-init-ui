/**
 * Authoritative Git push outcomes for the Bootstrap Console session.
 *
 * Repository generation and Git push are independent of Using AAP vs Without AAP.
 * Playbook-only operations replace the live log buffer, so Workflow Progress must
 * not re-derive Git solely from the current operation's logs.
 *
 * Persist outcomes on the existing execution session (fingerprint + repo + branch).
 * Do not invent Completed without push evidence. Never convert Failed → Skipped.
 */

export const GIT_SESSION_OUTCOME = Object.freeze({
  pending: 'pending',
  running: 'running',
  complete: 'complete',
  skipped: 'skipped',
  failed: 'failed'
});

const SKIPPED_AUTO_PUSH_DETAIL = 'Skipped — auto-push disabled';
const REGENERATION_DETAIL = 'Pending — regeneration required';
const NO_EVIDENCE_DETAIL = 'Push has not been confirmed for this configuration yet';

/**
 * @param {object} [partial]
 */
export function emptySessionGitOutcome(partial = {}) {
  return {
    outcome: GIT_SESSION_OUTCOME.pending,
    generationRunId: null,
    repoUrl: null,
    branch: null,
    commitSha: null,
    completedAt: null,
    fingerprintDigest: null,
    environment: null,
    detail: '',
    failureDetail: '',
    ...partial
  };
}

/**
 * Scope that must match before a persisted Git outcome may be reused.
 * @param {{
 *   fingerprintDigest?: string|null,
 *   repoUrl?: string|null,
 *   branch?: string|null,
 *   environment?: string|null,
 * }} [scope]
 */
export function sessionGitScope(scope = {}) {
  return {
    fingerprintDigest: String(scope.fingerprintDigest || '').trim() || null,
    repoUrl: String(scope.repoUrl || '').trim().replace(/\/+$/, '') || null,
    branch: String(scope.branch || '').trim() || null,
    environment: String(scope.environment || '').trim() || null
  };
}

/**
 * @param {object|null} outcome
 * @param {object|null} scope
 */
export function sessionGitOutcomeMatches(outcome, scope) {
  if (!outcome || typeof outcome !== 'object') return false;
  const frozen = sessionGitScope(outcome);
  const current = sessionGitScope(scope || {});
  // Only reject when both sides have a value and they differ. Incomplete current
  // scope during playbook dispatch must not wipe a verified generation push.
  if (
    frozen.fingerprintDigest
    && current.fingerprintDigest
    && frozen.fingerprintDigest !== current.fingerprintDigest
  ) {
    return false;
  }
  if (frozen.repoUrl && current.repoUrl && frozen.repoUrl !== current.repoUrl) {
    return false;
  }
  if (frozen.branch && current.branch && frozen.branch !== current.branch) {
    return false;
  }
  if (frozen.environment && current.environment && frozen.environment !== current.environment) {
    return false;
  }
  return true;
}

/**
 * Detect Git push attempt / success / failure from Ansible log text.
 * Does not invent success from exit code alone.
 *
 * @param {string} logText
 * @returns {{
 *   attempted: boolean,
 *   running: boolean,
 *   succeeded: boolean,
 *   failed: boolean,
 *   commitSha: string|null,
 *   failureDetail: string
 * }}
 */
export function detectGitPushEvidence(logText = '') {
  const text = String(logText || '');
  const lines = text.split('\n');
  let lastPushLine = -1;
  let commitSha = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/(?:^|[^a-z])git push|push generated (?:repo|playbooks)/i.test(line)) {
      lastPushLine = i;
    }
    const sha = line.match(/\b([0-9a-f]{7,40})\b/i);
    if (lastPushLine >= 0 && i >= lastPushLine && /(?:commit|HEAD|to\s+\S+\s+[0-9a-f])/i.test(line) && sha) {
      commitSha = sha[1].toLowerCase();
    }
  }
  const attempted = lastPushLine >= 0;
  if (!attempted) {
    return {
      attempted: false,
      running: false,
      succeeded: false,
      failed: false,
      commitSha: null,
      failureDetail: ''
    };
  }

  let failed = false;
  let failureDetail = '';
  let sawOkAfterPush = false;
  for (let i = lastPushLine; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(?:fatal|failed):\s*/i.test(line) || /\bFAILED!\s*(?:=>|:)/i.test(line)) {
      // A later unrelated PLAY may start — only attribute failures before the next PLAY header
      // unless this line is still in the push task block.
      if (/^\s*PLAY\s+\[/i.test(line)) break;
      failed = true;
      failureDetail = line.replace(/\s+/g, ' ').trim().slice(0, 400);
      break;
    }
    if (/^\s*(?:ok|changed):\s*/i.test(line)) {
      sawOkAfterPush = true;
    }
    // New generation stage after push success — stop scanning.
    if (i > lastPushLine && /^\s*(?:TASK|PLAY)\s+\[/i.test(line)
      && !/(?:^|[^a-z])git push|push generated/i.test(line)) {
      if (sawOkAfterPush) break;
    }
  }

  const succeeded = !failed && sawOkAfterPush;
  const running = attempted && !failed && !succeeded;
  return {
    attempted: true,
    running,
    succeeded,
    failed,
    commitSha: succeeded ? commitSha : null,
    failureDetail
  };
}

/**
 * Human status label for Workflow Progress (never "Not verified").
 * @param {string} outcome
 * @param {{ detail?: string, failureDetail?: string }} [meta]
 */
export function gitSessionStatusLabel(outcome, meta = {}) {
  const key = String(outcome || GIT_SESSION_OUTCOME.pending);
  if (key === GIT_SESSION_OUTCOME.complete) return 'Complete';
  if (key === GIT_SESSION_OUTCOME.running) return 'Running';
  if (key === GIT_SESSION_OUTCOME.skipped) {
    return meta.detail && /auto-push/i.test(meta.detail) ? 'Skipped' : 'Skipped';
  }
  if (key === GIT_SESSION_OUTCOME.failed) return 'Failed';
  if (meta.detail && /regeneration required/i.test(meta.detail)) return 'Pending';
  return 'Pending';
}

/**
 * Map row/session outcome to completion-summary gitPush token.
 * @param {string} outcome
 * @returns {'complete'|'failed'|'skipped'|'pending'|null}
 */
export function gitOutcomeToCompletionToken(outcome) {
  const key = String(outcome || '');
  if (key === GIT_SESSION_OUTCOME.complete || key === 'done') return 'complete';
  if (key === GIT_SESSION_OUTCOME.failed) return 'failed';
  if (key === GIT_SESSION_OUTCOME.skipped) return 'skipped';
  if (key === GIT_SESSION_OUTCOME.pending || key === GIT_SESSION_OUTCOME.running) return 'pending';
  return null;
}

/**
 * Derive / update the session Git outcome from evidence without inventing success.
 *
 * @param {{
 *   previous?: object|null,
 *   logText?: string,
 *   bootstrapStatus?: string,
 *   playbookExecutionStatus?: string,
 *   gitAutoPush?: boolean,
 *   gitUrl?: string,
 *   gitBranch?: string,
 *   fingerprintDigest?: string|null,
 *   environment?: string|null,
 *   generationRunId?: string|null,
 *   configChangedRequiresRegen?: boolean,
 * }} opts
 */
export function deriveSessionGitOutcome(opts = {}) {
  const scope = sessionGitScope({
    fingerprintDigest: opts.fingerprintDigest,
    repoUrl: opts.gitUrl,
    branch: opts.gitBranch || 'main',
    environment: opts.environment
  });
  const previous = opts.previous && typeof opts.previous === 'object' ? opts.previous : null;
  const prevMatches = previous && sessionGitOutcomeMatches(previous, scope);

  if (opts.configChangedRequiresRegen === true) {
    return emptySessionGitOutcome({
      ...scope,
      outcome: GIT_SESSION_OUTCOME.pending,
      detail: REGENERATION_DETAIL,
      generationRunId: opts.generationRunId || null
    });
  }

  if (opts.gitAutoPush !== true) {
    return emptySessionGitOutcome({
      ...scope,
      outcome: GIT_SESSION_OUTCOME.skipped,
      detail: SKIPPED_AUTO_PUSH_DETAIL,
      generationRunId: opts.generationRunId || (prevMatches ? previous.generationRunId : null),
      completedAt: new Date().toISOString()
    });
  }

  const evidence = detectGitPushEvidence(opts.logText || '');
  const bs = String(opts.bootstrapStatus || 'idle');
  const pb = String(opts.playbookExecutionStatus || 'idle');
  // Playbook runs briefly set bootstrapStatus to "running" as well — that must
  // not wipe a verified generation push. Only treat as generation when playbooks
  // are idle.
  const playbookActive = pb === 'running' || pb === 'failed' || pb === 'complete';
  const generationActive = bs === 'running' && !playbookActive;
  const generationTerminal = (bs === 'complete' || bs === 'failed' || bs === 'interrupted')
    && !playbookActive;

  if (evidence.failed) {
    return emptySessionGitOutcome({
      ...scope,
      outcome: GIT_SESSION_OUTCOME.failed,
      detail: evidence.failureDetail
        ? `Failed — ${evidence.failureDetail}`
        : 'Failed — Git push reported an error',
      failureDetail: evidence.failureDetail || 'Git push reported an error',
      generationRunId: opts.generationRunId || (prevMatches ? previous.generationRunId : null),
      completedAt: new Date().toISOString()
    });
  }

  if (evidence.succeeded) {
    return emptySessionGitOutcome({
      ...scope,
      outcome: GIT_SESSION_OUTCOME.complete,
      commitSha: evidence.commitSha,
      detail: evidence.commitSha ? `Pushed commit ${evidence.commitSha}` : '',
      generationRunId: opts.generationRunId || (prevMatches ? previous.generationRunId : null),
      completedAt: new Date().toISOString()
    });
  }

  // Preserve a matching prior Complete / Failed before interpreting partial push
  // noise (mixed generation+playbook buffers) as "in progress".
  if (prevMatches
    && (previous.outcome === GIT_SESSION_OUTCOME.complete
      || previous.outcome === GIT_SESSION_OUTCOME.failed)) {
    return {
      ...previous,
      ...scope,
      fingerprintDigest: scope.fingerprintDigest || previous.fingerprintDigest,
      generationRunId: opts.generationRunId || previous.generationRunId
    };
  }

  if (evidence.running || (evidence.attempted && generationActive)) {
    return emptySessionGitOutcome({
      ...scope,
      outcome: GIT_SESSION_OUTCOME.running,
      detail: 'Git push in progress',
      generationRunId: opts.generationRunId || (prevMatches ? previous.generationRunId : null)
    });
  }

  if (prevMatches && previous.outcome === GIT_SESSION_OUTCOME.skipped && opts.gitAutoPush === true) {
    // Auto-push turned on after a skipped outcome — require a fresh push.
    return emptySessionGitOutcome({
      ...scope,
      outcome: GIT_SESSION_OUTCOME.pending,
      detail: REGENERATION_DETAIL,
      generationRunId: opts.generationRunId || null
    });
  }

  // During playbook execution with no matching prior outcome, do not invent Git status.
  if (playbookActive && !evidence.attempted) {
    if (prevMatches && previous.outcome === GIT_SESSION_OUTCOME.skipped) {
      return { ...previous, ...scope };
    }
    if (prevMatches) return { ...previous, ...scope };
    return emptySessionGitOutcome({
      ...scope,
      outcome: GIT_SESSION_OUTCOME.pending,
      detail: NO_EVIDENCE_DETAIL,
      generationRunId: opts.generationRunId || null
    });
  }

  // Generation finished without push evidence: Pending with explanation — never fabricate Complete.
  if (generationTerminal) {
    return emptySessionGitOutcome({
      ...scope,
      outcome: GIT_SESSION_OUTCOME.pending,
      detail: NO_EVIDENCE_DETAIL,
      generationRunId: opts.generationRunId || (prevMatches ? previous.generationRunId : null)
    });
  }

  if (generationActive) {
    return emptySessionGitOutcome({
      ...scope,
      outcome: GIT_SESSION_OUTCOME.pending,
      detail: '',
      generationRunId: opts.generationRunId || null
    });
  }

  if (prevMatches) return { ...previous, ...scope };
  return emptySessionGitOutcome({
    ...scope,
    outcome: GIT_SESSION_OUTCOME.pending,
    detail: '',
    generationRunId: opts.generationRunId || null
  });
}

/**
 * Apply authoritative session Git outcome onto workflow rows.
 * Preserves Completed/Failed/Skipped in the session summary; never paints Complete without evidence.
 *
 * @param {object[]} rows
 * @param {object|null} outcome
 * @param {{
 *   omitGitWhenNoHistory?: boolean,
 *   executionPhase?: string,
 * }} [opts]
 */
export function applySessionGitOutcomeToRows(rows = [], outcome = null, opts = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const phase = String(opts.executionPhase || '');
  const hasHistory = outcome
    && (outcome.outcome === GIT_SESSION_OUTCOME.complete
      || outcome.outcome === GIT_SESSION_OUTCOME.failed
      || outcome.outcome === GIT_SESSION_OUTCOME.skipped
      || outcome.outcome === GIT_SESSION_OUTCOME.running);

  // Isolated playbook-only operation with no applicable generation history: omit Git.
  if (phase === 'playbooks' && opts.omitGitWhenNoHistory !== false && !hasHistory) {
    return list.filter((row) => row && row.id !== 'bs-git');
  }

  if (!outcome || typeof outcome !== 'object') return list;

  const key = String(outcome.outcome || GIT_SESSION_OUTCOME.pending);
  const statusLabel = gitSessionStatusLabel(key, outcome);
  let state = 'pending';
  if (key === GIT_SESSION_OUTCOME.complete) state = 'done';
  else if (key === GIT_SESSION_OUTCOME.running) state = 'running';
  else if (key === GIT_SESSION_OUTCOME.failed) state = 'failed';
  else if (key === GIT_SESSION_OUTCOME.skipped) state = 'skipped';

  const detail = outcome.detail
    || (key === GIT_SESSION_OUTCOME.skipped ? SKIPPED_AUTO_PUSH_DETAIL : '')
    || (key === GIT_SESSION_OUTCOME.failed ? outcome.failureDetail : '');

  const mapped = list.map((row) => {
    if (!row || row.id !== 'bs-git') return row;
    // Never demote an explicit live Failed while push is still failing in this operation.
    if (row.state === 'failed' && state !== 'failed' && state !== 'done') return row;
    // Never convert Failed → Skipped.
    if (row.state === 'failed' && state === 'skipped') return row;
    return {
      ...row,
      state,
      percent: state === 'done' || state === 'failed' ? 100 : state === 'running' ? 50 : 0,
      statusLabel,
      detail: detail || row.detail,
      gitOutcome: key === GIT_SESSION_OUTCOME.skipped ? 'skipped' : (row.gitOutcome || undefined),
      sessionGitOutcome: key
    };
  });

  // Session / generation plans already include bs-git. Playbooks phase with history: insert.
  if (phase === 'playbooks' && hasHistory && !mapped.some((row) => row.id === 'bs-git')) {
    const gitRow = {
      id: 'bs-git',
      label: 'Pushing Bootstrap repository to Git',
      detail: detail
        || (outcome.repoUrl
          ? `${outcome.repoUrl}  ·  branch ${outcome.branch || 'main'}`
          : ''),
      kind: 'bootstrap',
      expected: 1,
      state,
      percent: state === 'done' || state === 'failed' ? 100 : state === 'running' ? 50 : 0,
      statusLabel,
      sessionGitOutcome: key,
      ...(key === GIT_SESSION_OUTCOME.skipped ? { gitOutcome: 'skipped' } : {})
    };
    const pbIdx = mapped.findIndex((row) => row && row.id === 'bs-playbooks');
    const insertAt = pbIdx >= 0 ? pbIdx : mapped.length;
    const next = mapped.slice();
    next.splice(insertAt, 0, gitRow);
    return next;
  }

  return mapped;
}

/**
 * Prefer the stronger of two Git row states when freezing a snapshot so a
 * playbook-only re-freeze cannot erase a verified push.
 *
 * @param {object|null} prevRow
 * @param {object|null} nextRow
 */
export function mergeGitSnapshotRow(prevRow, nextRow) {
  if (!nextRow || nextRow.id !== 'bs-git') return nextRow;
  if (!prevRow || prevRow.id !== 'bs-git') return nextRow;
  const rank = (row) => {
    if (row.state === 'failed') return 4;
    if (row.state === 'done') return 3;
    if (row.state === 'running') return 2;
    if (row.state === 'skipped' && row.gitOutcome === 'skipped') return 1;
    return 0;
  };
  // Never let Not verified / bare skipped wipe Complete or Failed.
  if (rank(prevRow) > rank(nextRow)) {
    return {
      ...nextRow,
      ...prevRow,
      id: 'bs-git',
      label: nextRow.label || prevRow.label,
      detail: prevRow.detail || nextRow.detail
    };
  }
  return nextRow;
}

/**
 * Merge Git stage into a frozen snapshot payload.
 * @param {object|object[]|null} snapshot
 * @param {object[]} liveRows
 */
export function mergeGitIntoWorkflowSnapshot(snapshot, liveRows = []) {
  if (!snapshot) return freezeLike(liveRows, null);
  const identity = Array.isArray(snapshot) ? null : (snapshot.identity || null);
  const prevRows = Array.isArray(snapshot) ? snapshot : (snapshot.rows || []);
  const live = Array.isArray(liveRows) ? liveRows : [];
  const prevGit = prevRows.find((row) => row && row.id === 'bs-git') || null;
  const mergedLive = live.map((row) => (
    row?.id === 'bs-git' ? mergeGitSnapshotRow(prevGit, row) : row
  ));
  if (prevGit && !mergedLive.some((row) => row?.id === 'bs-git')
    && (prevGit.state === 'done' || prevGit.state === 'failed' || prevGit.state === 'skipped')) {
    const pbIdx = mergedLive.findIndex((row) => row?.id === 'bs-playbooks');
    const insertAt = pbIdx >= 0 ? pbIdx : mergedLive.length;
    mergedLive.splice(insertAt, 0, { ...prevGit });
  }
  return freezeLike(mergedLive, identity);
}

function freezeLike(rows, identity) {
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
    return { identity, rows: packedRows };
  }
  return packedRows;
}

export {
  SKIPPED_AUTO_PUSH_DETAIL,
  REGENERATION_DETAIL,
  NO_EVIDENCE_DETAIL
};
