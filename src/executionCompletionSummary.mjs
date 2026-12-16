/**
 * Human-readable ADO execution completion block for the terminal and downloads.
 * Derived only from backend evidence — never invents recap counts or Git results.
 */

import { parsePlaybookRecapResults, formatPlaybookRecapRows } from './playbookRecapResults.mjs';
import { stripAnsi } from './consoleLogFormat.mjs';

const COMPLETION_MARKER = 'ADO EXECUTION';

/**
 * @param {{
 *   status?: string,
 *   exitCode?: number|null,
 *   cancelled?: boolean,
 *   interrupted?: boolean,
 *   playbookResults?: Array<object>,
 * }} opts
 * @returns {'SUCCESS'|'FAILED'|'PARTIAL SUCCESS'|'CANCELLED'|'INTERRUPTED'|'UNKNOWN'}
 */
export function resolveCompletionHeading(opts = {}) {
  if (opts.cancelled === true || String(opts.status || '') === 'cancelled') return 'CANCELLED';
  if (opts.interrupted === true || String(opts.status || '') === 'interrupted') return 'INTERRUPTED';
  const results = Array.isArray(opts.playbookResults) ? opts.playbookResults : [];
  const passed = results.filter((r) => r.status === 'passed').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  const exit = opts.exitCode;
  if (failed > 0 && passed > 0) return 'PARTIAL SUCCESS';
  if (failed > 0 || exit === 2 || (exit != null && exit !== 0 && exit !== '0')) return 'FAILED';
  if (exit === 0 || exit === '0' || String(opts.status || '') === 'complete') {
    if (results.length && failed === 0) return 'SUCCESS';
    if (!results.length && (exit === 0 || exit === '0')) return 'SUCCESS';
  }
  if (String(opts.status || '') === 'failed') return 'FAILED';
  return 'UNKNOWN';
}

/**
 * @param {'SUCCESS'|'FAILED'|'PARTIAL SUCCESS'|'CANCELLED'|'INTERRUPTED'|'UNKNOWN'} heading
 */
export function completionTone(heading) {
  if (heading === 'SUCCESS') return 'success';
  if (heading === 'PARTIAL SUCCESS' || heading === 'CANCELLED' || heading === 'INTERRUPTED') return 'warning';
  if (heading === 'FAILED') return 'danger';
  return 'info';
}

/**
 * @param {{
 *   logText?: string,
 *   operation?: string,
 *   environment?: string,
 *   mode?: string,
 *   duration?: string,
 *   exitCode?: number|null,
 *   status?: string,
 *   gitPush?: 'complete'|'failed'|'skipped'|'pending'|null,
 *   notes?: string[],
 *   cancelled?: boolean,
 *   interrupted?: boolean
 * }} opts
 */
export function buildExecutionCompletionSummary(opts = {}) {
  const results = parsePlaybookRecapResults(opts.logText || '');
  const rows = formatPlaybookRecapRows(results);
  const heading = resolveCompletionHeading({
    status: opts.status,
    exitCode: opts.exitCode,
    cancelled: opts.cancelled,
    interrupted: opts.interrupted,
    playbookResults: rows
  });
  const passed = rows.filter((r) => r.status === 'passed').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const unknown = rows.filter((r) => r.status === 'unknown').length;
  const skipped = 0;
  const changedTasks = rows.reduce((sum, r) => (
    r.changed == null ? sum : sum + Number(r.changed || 0)
  ), 0);
  const hasChangedEvidence = rows.some((r) => r.changed != null);

  // Never default to "Not verified". Omit Git from the completion block unless
  // the caller supplied an authoritative Complete / Failed / Skipped / Pending.
  let gitPush = opts.gitPush || null;
  if (gitPush === 'not-verified') gitPush = 'pending';
  const gitLabel = gitPush === 'complete' ? 'Complete'
    : gitPush === 'failed' ? 'Failed'
      : gitPush === 'skipped' ? 'Skipped'
        : gitPush === 'pending' ? 'Pending'
          : '';

  return {
    heading,
    tone: completionTone(heading),
    operation: String(opts.operation || '').trim() || '—',
    environment: String(opts.environment || '').trim() || '—',
    mode: String(opts.mode || '').trim() || '—',
    duration: String(opts.duration || '').trim() || '—',
    exitCode: opts.exitCode == null || opts.exitCode === '' ? null : Number(opts.exitCode),
    playbooks: rows,
    totals: {
      selected: rows.length,
      passed,
      failed,
      skipped,
      unknown,
      changedTasks: hasChangedEvidence ? changedTasks : null
    },
    gitPush,
    gitPushLabel: gitLabel,
    notes: Array.isArray(opts.notes) ? opts.notes.filter(Boolean) : []
  };
}

/**
 * Terminal text block (ANSI-free). Appended once after execution finishes.
 */
export function formatExecutionCompletionSummaryText(summary) {
  if (!summary) return '';
  const line = '════════════════════════════════════════';
  const mark = summary.heading === 'SUCCESS' ? '✓'
    : (summary.heading === 'FAILED' ? '✗' : '!');
  const headingText = summary.heading === 'SUCCESS' ? 'ADO EXECUTION COMPLETED SUCCESSFULLY'
    : summary.heading === 'PARTIAL SUCCESS' ? 'ADO EXECUTION COMPLETED WITH FAILURES'
      : summary.heading === 'FAILED' ? 'ADO EXECUTION FAILED'
        : summary.heading === 'CANCELLED' ? 'ADO EXECUTION CANCELLED'
          : summary.heading === 'INTERRUPTED' ? 'ADO EXECUTION INTERRUPTED'
            : `ADO EXECUTION ${summary.heading}`;
  const lines = [
    '',
    line,
    '',
    `${mark} ${headingText}`,
    '',
    line,
    '',
    `Operation:    ${summary.operation}`,
    `Environment:  ${summary.environment}`,
    `Mode:         ${summary.mode}`,
    `Duration:     ${summary.duration}`,
    ''
  ];

  for (const pb of summary.playbooks || []) {
    const tag = pb.status === 'passed' ? 'PASS'
      : pb.status === 'failed' ? 'FAIL'
        : 'UNKNOWN';
    lines.push(`[${tag}] ${pb.name}`);
    if (pb.ok != null || pb.changed != null || pb.failed != null) {
      lines.push(
        `       OK: ${pb.displayOk} | Changed: ${pb.displayChanged} | Failed: ${pb.displayFailed}`
      );
    }
    lines.push('');
  }

  lines.push(`Playbooks selected: ${summary.totals.selected}`);
  lines.push(`Playbooks passed:   ${summary.totals.passed}`);
  lines.push(`Playbooks failed:   ${summary.totals.failed}`);
  if (summary.totals.changedTasks != null) {
    lines.push(`Tasks changed:      ${summary.totals.changedTasks}`);
  }
  // Git skipped / pending belongs in Workflow Progress, not as completion clutter.
  // Keep Complete/Failed here when push actually ran or failed.
  if (summary.gitPush === 'complete' || summary.gitPush === 'failed') {
    lines.push(`Git push:           ${summary.gitPushLabel}`);
  }
  lines.push('');

  if (summary.heading === 'SUCCESS') {
    lines.push('All selected playbooks completed without errors.');
  } else if (summary.heading === 'PARTIAL SUCCESS') {
    lines.push('Some playbooks passed and some failed. See details above.');
  } else if (summary.heading === 'FAILED') {
    lines.push('Execution failed. See playbook results and logs above.');
  } else if (summary.heading === 'CANCELLED') {
    lines.push('Execution was cancelled.');
  } else if (summary.heading === 'INTERRUPTED') {
    lines.push('Execution was interrupted before a clear completion.');
  }

  for (const note of summary.notes || []) {
    lines.push('');
    lines.push(String(note));
  }

  if (summary.exitCode != null && Number.isFinite(summary.exitCode)) {
    lines.push('');
    lines.push(`[exit code ${summary.exitCode}]`);
  }

  lines.push('');
  return lines.join('\n');
}

/**
 * True when the log already contains an ADO EXECUTION completion block.
 */
export function logHasExecutionCompletionSummary(logText = '') {
  return new RegExp(COMPLETION_MARKER, 'i').test(String(logText || ''));
}

/**
 * Append completion summary once; preserves existing exit code line if already present.
 * When summary includes exit code and log already ends with [exit code N], avoid duplicating
 * by stripping a trailing exit line before append when the summary will restate it.
 *
 * @param {string} logText
 * @param {object} summaryOpts  same as buildExecutionCompletionSummary
 */
export function appendExecutionCompletionSummary(logText = '', summaryOpts = {}) {
  const prior = String(logText || '');
  if (logHasExecutionCompletionSummary(prior)) return prior;
  // Prefer explicit logText; otherwise parse the buffer being appended to.
  const summary = buildExecutionCompletionSummary({
    ...summaryOpts,
    logText: summaryOpts.logText != null ? summaryOpts.logText : prior
  });
  let body = prior.replace(/\s+$/, '');
  // Prefer a single exit-code line inside the summary.
  if (summary.exitCode != null) {
    body = body.replace(/\n\[exit code\s+-?\d+\]\s*$/i, '');
  }
  const block = formatExecutionCompletionSummaryText(summary);
  return `${body}\n${block}`;
}

/** Notes that only restate optional/unchecked choices — never show in Execution Summary. */
const EXECUTION_SUMMARY_DISCLAIMER_NOTES = [
  /NFS sample PVC validation was not requested/i,
  /Git push was not verified/i,
  /Git push was skipped for this execution/i,
  /Git push is not part of Run selected playbooks/i
];

export function filterExecutionSummaryOperatorNotes(notes = []) {
  return (Array.isArray(notes) ? notes : []).filter((note) => {
    const text = String(note || '').trim();
    if (!text) return false;
    return !EXECUTION_SUMMARY_DISCLAIMER_NOTES.some((re) => re.test(text));
  });
}

/**
 * Compact UI model for Execution Summary / results panel.
 */
export function buildExecutionResultsPanelModel(summary) {
  if (!summary) return null;
  const headline = summary.heading === 'SUCCESS' ? 'Execution successful'
    : summary.heading === 'PARTIAL SUCCESS' ? 'Execution completed with failures'
      : summary.heading === 'FAILED' ? 'Execution failed'
        : summary.heading === 'CANCELLED' ? 'Execution cancelled'
          : summary.heading === 'INTERRUPTED' ? 'Execution interrupted'
            : 'Execution result';
  return {
    headline,
    tone: summary.tone,
    subtitle: [summary.operation, summary.environment, summary.mode]
      .filter((part) => part && part !== '—')
      .join(' · '),
    stats: [
      { id: 'passed', label: 'Passed', value: String(summary.totals.passed), tone: 'success' },
      { id: 'failed', label: 'Failed', value: String(summary.totals.failed), tone: summary.totals.failed ? 'danger' : 'muted' },
      {
        id: 'changed',
        label: 'Changed tasks',
        value: summary.totals.changedTasks == null ? '—' : String(summary.totals.changedTasks),
        tone: 'info'
      },
      { id: 'duration', label: 'Duration', value: summary.duration === '—' ? '—' : summary.duration, tone: 'muted' }
    ],
    playbooks: summary.playbooks,
    gitPushLabel: summary.gitPushLabel,
    notes: filterExecutionSummaryOperatorNotes(summary.notes),
    exitCode: summary.exitCode
  };
}

/** Strip ANSI for callers that pass colored logs. */
export function sanitizeLogForCompletion(logText = '') {
  return stripAnsi(String(logText || ''));
}
