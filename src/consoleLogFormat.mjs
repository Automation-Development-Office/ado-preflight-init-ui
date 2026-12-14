/**
 * Console log display helpers — strip ANSI junk, detect hard failures.
 * Does not invent secrets; callers still pass already-redacted log text.
 */

const ANSI_ESCAPE_RE = /\u001b\[[0-9;]*[A-Za-z]|\u009b[\d;]*[A-Za-z]/g;

/** Remove ANSI/CSI sequences so React text nodes stay readable. */
export function stripAnsi(text) {
  return String(text || '').replace(ANSI_ESCAPE_RE, '');
}

/**
 * Optional basic SGR color mapping when the stream still carries ANSI.
 * Returns segments for React spans; never injects HTML.
 */
export function ansiToSegments(text) {
  const raw = String(text || '');
  if (!/\u001b\[|\u009b/.test(raw)) {
    return [{ text: raw }];
  }

  const parts = [];
  const re = /\u001b\[([0-9;]*)m/g;
  let last = 0;
  let color;
  let bold = false;
  let match = re.exec(raw);
  while (match) {
    if (match.index > last) {
      parts.push({ text: raw.slice(last, match.index), color, bold });
    }
    const codes = String(match[1] || '0').split(';').map((n) => Number(n) || 0);
    codes.forEach((code) => {
      if (code === 0) {
        color = undefined;
        bold = false;
      } else if (code === 1) {
        bold = true;
      } else if (code === 31 || code === 91) color = '#ff6b6b';
      else if (code === 32 || code === 92) color = '#8bc34a';
      else if (code === 33 || code === 93) color = '#f0ab00';
      else if (code === 34 || code === 94) color = '#73bcf7';
      else if (code === 35 || code === 95) color = '#b2b0ea';
      else if (code === 36 || code === 96) color = '#2b9af3';
      else if (code === 37 || code === 97) color = '#f0f0f0';
    });
    last = match.index + match[0].length;
    match = re.exec(raw);
  }
  if (last < raw.length) {
    parts.push({ text: raw.slice(last), color, bold });
  }
  return parts.length ? parts : [{ text: stripAnsi(raw) }];
}

/** Ansible until/retries noise — not a final failure. */
export function lineIsTransientRetry(line) {
  const text = stripAnsi(line);
  return /FAILED\s*-\s*RETRYING\b/i.test(text)
    || /\bRETRYING:\s*\[/i.test(text);
}

/**
 * Per-line hard failure for coloring. Must not treat RETRYING as failure.
 * PLAY RECAP failed=0 / unreachable=0 lines are not failures.
 */
export function lineHasHardFailure(line) {
  const text = stripAnsi(line);
  if (lineIsTransientRetry(text)) return false;

  const failedMatch = text.match(/\bfailed=(\d+)/);
  const unreachableMatch = text.match(/\bunreachable=(\d+)/);
  const failedCount = failedMatch ? Number(failedMatch[1]) : 0;
  const unreachableCount = unreachableMatch ? Number(unreachableMatch[1]) : 0;
  if (failedCount > 0 || unreachableCount > 0) return true;

  // Recap host lines with failed=0 are success noise, not failures.
  if (/^\S+\s*:\s*ok=\d+/.test(text.trim()) && /\bfailed=0\b/.test(text)) {
    return false;
  }

  return (
    /FAILED!|fatal:|ERROR!|Traceback \(most recent call last\)/i.test(text)
    || /FAILED\s*[—\-–]/i.test(text)
    || /exit[_\s-]?code[=:\s]+[1-9]\d*/i.test(text)
    || /"ok"\s*:\s*false/i.test(text)
    || /\bstatus["']?\s*[:=]\s*["']?(failed|error|failure)/i.test(text)
    || /\bimmutable\b/i.test(text)
    || /\bUnprocessable Entity\b/i.test(text)
    || /\bHTTP\s*422\b/i.test(text)
    || /\bis invalid:\s*/i.test(text)
  );
}

/**
 * Parse PLAY RECAP host lines for aggregate failed/unreachable counts.
 * @returns {{ hasRecap: boolean, failed: number, unreachable: number, rescued: number }}
 */
export function parsePlayRecapTotals(logText) {
  const text = stripAnsi(logText);
  const lines = String(text || '').split('\n');
  let inRecap = false;
  let failed = 0;
  let unreachable = 0;
  let rescued = 0;
  let hasRecap = false;

  for (const line of lines) {
    if (/^\s*PLAY RECAP\b/i.test(line)) {
      inRecap = true;
      hasRecap = true;
      continue;
    }
    if (!inRecap) continue;
    // Leave recap on blank separator or next PLAY/TASK header.
    if (!String(line).trim()) continue;
    if (/^(?:PLAY|TASK|RUNNING HANDLER)\b/i.test(line)) break;
    if (!/^\S+\s*:\s*ok=\d+/.test(line.trim())) continue;
    const f = line.match(/\bfailed=(\d+)/);
    const u = line.match(/\bunreachable=(\d+)/);
    const r = line.match(/\brescued=(\d+)/);
    failed += f ? Number(f[1]) : 0;
    unreachable += u ? Number(u[1]) : 0;
    rescued += r ? Number(r[1]) : 0;
  }

  return { hasRecap, failed, unreachable, rescued };
}

/**
 * Resolve numeric exit code from explicit value or log text.
 * @returns {number|null}
 */
export function resolveLogExitCode(exitCode, logText = '') {
  if (exitCode === 0 || exitCode === '0') return 0;
  if (exitCode !== undefined && exitCode !== null && exitCode !== '') {
    const n = Number(exitCode);
    if (Number.isFinite(n)) return n;
  }
  const text = stripAnsi(logText);
  const finished = text.match(/Bootstrap finished exitCode=(\d+)/i)
    || text.match(/\bexit[_\s-]?code[=:\s]+(\d+)/i);
  if (finished) return Number(finished[1]);
  return null;
}

/**
 * Final run outcome for Bootstrap / playbook console banners.
 *
 * Authoritative ``bootstrapStatus`` owns the banner while a run is active.
 * A previous run's exitCode / PLAY RECAP must never show FAILURES DETECTED
 * during a new Running execution. Do not treat FAILED - RETRYING as failure.
 *
 * @param {{
 *   logText?: string,
 *   exitCode?: unknown,
 *   bootstrapStatus?: string,
 *   activeRunId?: string|null,
 *   resultRunId?: string|null,
 * }} opts
 * @returns {{
 *   failed: boolean,
 *   success: boolean,
 *   hasTransientRetries: boolean,
 *   failureBanner: string|null,
 *   recoveryBanner: string|null,
 *   recap: ReturnType<typeof parsePlayRecapTotals>,
 *   exitCode: number|null
 * }}
 */
export function analyzeConsoleRunOutcome({
  logText = '',
  exitCode = null,
  bootstrapStatus = null,
  activeRunId = null,
  resultRunId = null
} = {}) {
  const text = String(logText || '');
  const recap = parsePlayRecapTotals(text);
  const hasTransientRetries = String(text).split('\n').some(lineIsTransientRetry);
  // Preserve omitted status as '' so legacy callers (exitCode-only) still work.
  const status = bootstrapStatus == null || bootstrapStatus === ''
    ? ''
    : String(bootstrapStatus);

  // Active run: never show terminal failure/success banners from prior-run
  // exit codes, stale lastBootstrapResult, or leftover log text.
  if (status === 'running') {
    return {
      failed: false,
      success: false,
      hasTransientRetries,
      failureBanner: null,
      recoveryBanner: null,
      recap,
      exitCode: null
    };
  }

  // Ignore exit codes that belong to a different run ID.
  const resultMatchesActive = !activeRunId
    || !resultRunId
    || String(activeRunId) === String(resultRunId);
  const scopedExit = resultMatchesActive ? exitCode : null;
  const code = resolveLogExitCode(scopedExit, resultMatchesActive ? text : '');

  const statusFailed = status === 'failed';
  const statusComplete = status === 'complete';
  const statusInterrupted = status === 'interrupted' || status === 'cancelled';

  if (statusInterrupted) {
    return {
      failed: false,
      success: false,
      hasTransientRetries,
      failureBanner: null,
      recoveryBanner: null,
      recap,
      exitCode: code
    };
  }

  const recapFailed = recap.hasRecap && (recap.failed > 0 || recap.unreachable > 0);
  const exitFailed = code !== null && code !== 0;

  // Terminal banners only for the CURRENT finished run.
  // - failed status → failure banner
  // - complete status → success (or failure if exit/recap disagree)
  // - explicit idle → no banner (prior-run log text must not contaminate)
  // - omitted status → exit/recap (unit tests / legacy)
  let isFailed = false;
  let isSuccess = false;
  if (statusFailed) {
    isFailed = true;
  } else if (statusComplete) {
    isFailed = exitFailed || recapFailed;
    isSuccess = !isFailed;
  } else if (status === 'idle') {
    isFailed = false;
    isSuccess = false;
  } else {
    isFailed = exitFailed || recapFailed;
    isSuccess = !isFailed && (
      code === 0
      || (recap.hasRecap && recap.failed === 0 && recap.unreachable === 0)
    );
  }

  return {
    failed: isFailed,
    success: isSuccess,
    hasTransientRetries,
    failureBanner: isFailed
      ? '>>> FAILURES DETECTED — scroll up to review errors / PLAY RECAP <<<'
      : null,
    // Normal Ansible FAILED - RETRYING (OAuth rollout, CSV wait, etc.) is not a
    // recovered execution failure. Keep retry lines in the log; do not append a
    // post-success recovery banner. The ADO completion summary is the final output.
    recoveryBanner: null,
    recap,
    exitCode: code
  };
}

/**
 * Events / debug line styling: avoid painting RETRYING or failed=0 as errors.
 */
export function lineLooksLikeConsoleError(line) {
  const text = stripAnsi(line);
  if (lineIsTransientRetry(text)) return false;
  if (/^\S+\s*:\s*ok=\d+/.test(text.trim()) && /\bfailed=0\b/.test(text) && !/\bfailed=[1-9]/.test(text)) {
    return false;
  }
  if (/\bexit[_\s-]?code[=:\s]+0\b/i.test(text)) return false;
  return (
    lineHasHardFailure(text)
    || /\bfatal\b/i.test(text)
    || /\bunreachable=[1-9]/i.test(text)
    || /\bexit[_\s-]?code[=:\s]+[1-9]\d*/i.test(text)
  );
}
