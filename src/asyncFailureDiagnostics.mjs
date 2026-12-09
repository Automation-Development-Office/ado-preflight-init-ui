/**
 * Failure diagnostics for Ansible runs that report errors through a helper task.
 *
 * infra.aap_configuration (and similar collections) start work asynchronously, collect the
 * results later, and raise any error from a reporter task ("Handle error", "Show error and stop
 * execution"). The task that fails in the log is therefore the REPORTER, not the task that
 * caused the problem, and the useful text (a Python traceback from the async wrapper) sits in
 * the result payload of that task or of a result just before it.
 *
 * Rules this module follows:
 *  - A reporter task is never named as the originating task on its own say-so.
 *  - The originating task is named ONLY when the log proves it: the async job id in the failure
 *    output was started by a specific earlier task. Proximity is never proof. A failed result that
 *    merely appears shortly before the reporter is reported separately as `nearbyFailure`
 *    (context to read, clearly labelled as not confirmed) and never becomes the failed task.
 *  - The underlying exception is the LAST line of the LAST Python traceback, not the first
 *    characters of the fatal line.
 *  - Everything returned is redacted. Output hidden by no_log is never reconstructed.
 */

import { stripAnsi } from './consoleLogFormat.mjs';
import { redactDiagnosticText } from './diagnosticRedact.mjs';

const REPORTER_NAME_RE = /\b(?:handle[_ ]errors?|show errors?(?: and stop(?: execution)?)?|report[_ ]errors?|raise errors?)\b/i;
const TERMINAL_RE = /^\s*(?:fatal|failed):\s*\[/i;
const BLOCK_END_RE = /^\s*(?:TASK|PLAY|RUNNING HANDLER)\s*\[|^\s*PLAY RECAP\b/;
const TRACEBACK_RE = /Traceback \(most recent call last\):/;
const JOB_ID_RE = /\b(j\d{6,}\.\d{1,8})\b/g;

export const MAX_REASON_CHARS = 500;
export const MAX_TRACEBACK_TAIL_LINES = 30;
export const MAX_TRACEBACK_TAIL_CHARS = 6000;
export const MAX_DIAGNOSTIC_CHARS = 64000;

/** Last `max` characters, cut at a line boundary when possible. */
export function tailText(text, max) {
  const value = String(text || '');
  if (value.length <= max) return { text: value, truncated: false };
  const cut = value.slice(value.length - max);
  const nl = cut.indexOf('\n');
  return { text: `…\n${nl >= 0 && nl < 200 ? cut.slice(nl + 1) : cut}`, truncated: true };
}

function shortName(taskHeader = '') {
  const parts = String(taskHeader || '').trim().split(/\s+:\s+/);
  return (parts.length > 1 ? parts[parts.length - 1] : String(taskHeader || '')).trim();
}

/** True when the task only reports an error raised elsewhere. */
export function isErrorReporterTask(rawTask = '') {
  const raw = String(rawTask || '');
  if (!raw) return false;
  if (REPORTER_NAME_RE.test(shortName(raw))) return true;
  return /collect_async_status/i.test(raw) && /error|fail/i.test(shortName(raw));
}

function blockFrom(lines, index) {
  const out = [];
  for (let i = index; i < lines.length && out.length < 600; i += 1) {
    if (i > index && BLOCK_END_RE.test(stripAnsi(lines[i]))) break;
    out.push(stripAnsi(lines[i]));
  }
  return out.join('\n');
}

const TEXT_KEYS = /^(?:msg|message|stderr|module_stderr|stdout|module_stdout|exception|traceback|reason|error|invocation_error)$/i;

function collectStrings(value, out, depth = 0) {
  if (depth > 6 || value == null) return;
  if (typeof value === 'string') return;
  if (Array.isArray(value)) {
    value.slice(0, 50).forEach((v) => collectStrings(v, out, depth + 1));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === 'string' && TEXT_KEYS.test(key) && child.trim()) out.push(child);
      else collectStrings(child, out, depth + 1);
    }
  }
}

function unescapeLiteral(text) {
  return text
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

/**
 * Turn an Ansible failure block (`fatal: [host]: FAILED! => {json}` plus any following lines) into
 * readable text: the string fields of the result with real line breaks. Falls back to unescaping
 * the raw text when the JSON is truncated or was not valid.
 */
export function decodeFailureText(blockText = '') {
  const block = String(blockText || '');
  const arrow = block.indexOf('=>');
  if (arrow >= 0) {
    const body = block.slice(arrow + 2).trim();
    const candidates = [body, body.split('\n')[0]];
    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate);
        const strings = [];
        collectStrings(parsed, strings);
        if (strings.length) return strings.join('\n');
      } catch {
        /* try the next shape */
      }
    }
  }
  if (!block.includes('\n') || /\\n/.test(block)) {
    const rawLiteral = arrow >= 0 ? block.slice(arrow + 2) : block;
    if (/\\n|\\"/.test(rawLiteral)) return unescapeLiteral(rawLiteral);
  }
  return block;
}

/**
 * The last Python traceback in `text`: its exception line(s) and the tail of its frames.
 * @returns {{ exception: string, tracebackTail: string, truncated: boolean }|null}
 */
export function extractPythonFailure(text = '') {
  const lines = String(text || '').split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (TRACEBACK_RE.test(lines[i])) start = i;
  }
  if (start < 0) return null;

  let i = start + 1;
  while (i < lines.length && (/^\s+\S/.test(lines[i]) || lines[i].trim() === '')) {
    if (lines[i].trim() === '' && i + 1 < lines.length && !/^\s+\S/.test(lines[i + 1])) break;
    i += 1;
  }
  const exceptionLines = [];
  while (
    i < lines.length
    && exceptionLines.length < 8
    && lines[i].trim() !== ''
    && !TRACEBACK_RE.test(lines[i])
    && !/^(?:During handling of the above exception|The above exception was the direct cause)/.test(lines[i])
    && !BLOCK_END_RE.test(lines[i])
  ) {
    exceptionLines.push(lines[i].trim());
    i += 1;
  }
  const exception = exceptionLines.join(' ').replace(/\s+/g, ' ').trim();
  const tracebackLines = lines.slice(start, i);
  let tailLines = tracebackLines;
  if (tracebackLines.length > MAX_TRACEBACK_TAIL_LINES) {
    let kept = tracebackLines.slice(-(MAX_TRACEBACK_TAIL_LINES - 2));
    // Start on a frame header, not halfway through a frame's source line.
    const firstFrame = kept.findIndex((l) => /^\s{2}File\s/.test(l));
    if (firstFrame > 0 && firstFrame < kept.length - 1) kept = kept.slice(firstFrame);
    tailLines = ['Traceback (most recent call last):', '  …', ...kept];
  }
  const tail = tailText(tailLines.join('\n'), MAX_TRACEBACK_TAIL_CHARS);
  return {
    exception,
    tracebackTail: tail.text,
    truncated: tail.truncated || tracebackLines.length > MAX_TRACEBACK_TAIL_LINES
  };
}

function firstMeaningfulLine(text = '') {
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line && !/^[{}[\]]+$/.test(line)) return line;
  }
  return '';
}

function capReason(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= MAX_REASON_CHARS) return value;
  return `${value.slice(0, MAX_REASON_CHARS - 1)}…`;
}

function jobIds(text) {
  return [...new Set([...String(text || '').matchAll(JOB_ID_RE)].map((m) => m[1]))];
}

/**
 * Evidence for where a reporter's failure came from.
 * @returns {{ task: string, play: string, evidence: string, kind: 'async-job-start' }|null}
 */
function findOrigin(lines, reporterTaskIndex, reporterRawTask, texts) {
  // The async job named in the failure output was started by a specific earlier task.
  const ids = jobIds(texts.join('\n'));
  if (ids.length) {
    let play = '';
    let task = '';
    for (let i = 0; i < reporterTaskIndex; i += 1) {
      const line = stripAnsi(lines[i]);
      const p = line.match(/^\s*PLAY \[(.+?)\]/);
      if (p) { play = p[1].trim(); continue; }
      const t = line.match(/^\s*TASK \[(.+?)\]/);
      if (t) { task = t[1].trim(); continue; }
      if (!task || task === reporterRawTask) continue;
      for (const id of ids) {
        if (line.includes(id) && /"started"\s*:\s*1\b|\bstarted:\s*1\b/.test(blockFrom(lines, i).slice(0, 4000))
          && !isErrorReporterTask(task) && !/async[_ ]status|get the status|collect/i.test(shortName(task))) {
          return { task, play, kind: 'async-job-start', evidence: `async job ${id} named in the failure output was started by this task` };
        }
      }
    }
  }

  return null;
}

/**
 * The most recent failed result from another task shortly before the reporter, in the same play.
 * This is CONTEXT, not attribution: nothing links it to the reporter except being nearby.
 * @returns {{ task: string, play: string, blockIndex: number }|null}
 */
function findNearbyFailure(lines, reporterTaskIndex) {
  let play = '';
  let task = '';
  let lastFailure = null;
  let tasksSince = 0;
  for (let i = 0; i < reporterTaskIndex; i += 1) {
    const line = stripAnsi(lines[i]);
    const p = line.match(/^\s*PLAY \[(.+?)\]/);
    if (p) { play = p[1].trim(); lastFailure = null; continue; }
    const t = line.match(/^\s*TASK \[(.+?)\]/);
    if (t) { task = t[1].trim(); tasksSince += 1; continue; }
    if (TERMINAL_RE.test(line) && !/RETRYING/i.test(line) && task && !isErrorReporterTask(task)) {
      lastFailure = { task, play, blockIndex: i };
      tasksSince = 0;
    }
  }
  // At most two other tasks ran between that failure and the reporter.
  return lastFailure && tasksSince <= 2 ? lastFailure : null;
}

/**
 * Analyse the terminal failure found by findTerminalFailureFromLog.
 *
 * @param {string} logText
 * @param {{ play:string, task:string, line:string, lineIndex:number, taskIndex?:number, censored:boolean }} found
 */
export function analyzeTerminalFailure(logText, found) {
  const none = {
    isReporter: false,
    reporterTask: '',
    origin: null,
    nearbyFailure: null,
    exceptionSource: '',
    exception: '',
    tracebackTail: '',
    underlyingMessage: '',
    diagnosticOutput: '',
    diagnosticTruncated: false
  };
  if (!found) return none;

  const lines = String(logText || '').split('\n');
  if (found.censored) {
    // no_log hid the output: never reconstruct it. Task names are not secret, so a failed result
    // from a task shortly before the reporter can be mentioned as nearby context, never as the origin.
    const reporterCensored = isErrorReporterTask(found.task);
    let nearbyCensored = null;
    if (reporterCensored) {
      const taskIndex = Number.isInteger(found.taskIndex) ? found.taskIndex : -1;
      nearbyCensored = taskIndex >= 0 ? findNearbyFailure(lines, taskIndex) : null;
    }
    return {
      ...none,
      isReporter: reporterCensored,
      reporterTask: reporterCensored ? shortName(found.task) : '',
      nearbyFailure: nearbyCensored ? { task: nearbyCensored.task, play: nearbyCensored.play } : null
    };
  }

  const fatalBlock = blockFrom(lines, found.lineIndex);
  const reporter = isErrorReporterTask(found.task);

  const blocks = [{ label: reporter ? `Error reporter (${shortName(found.task)})` : `Failed task (${shortName(found.task) || 'unknown'})`, text: fatalBlock, decoded: decodeFailureText(fatalBlock) }];
  let origin = null;
  let nearby = null;
  if (reporter) {
    const taskIndex = Number.isInteger(found.taskIndex)
      ? found.taskIndex
      : lines.findLastIndex((l, idx) => idx < found.lineIndex && /^\s*TASK \[/.test(stripAnsi(l)));
    origin = findOrigin(lines, Math.max(0, taskIndex), found.task, [fatalBlock]);
    nearby = findNearbyFailure(lines, Math.max(0, taskIndex));
    if (nearby) {
      const earlier = blockFrom(lines, nearby.blockIndex);
      blocks.unshift({
        label: `Nearest earlier failed result, shown for context only; not confirmed as the cause (${shortName(nearby.task)})`,
        text: earlier,
        decoded: decodeFailureText(earlier),
        nearby: true
      });
    }
  }

  // Prefer the reporter's own text, then the nearby failed result. Last traceback wins.
  let python = null;
  let exceptionSource = '';
  for (const block of [...blocks].reverse()) {
    python = extractPythonFailure(block.decoded) || extractPythonFailure(block.text);
    if (python) { exceptionSource = block.nearby ? 'nearby' : 'reporter'; break; }
  }
  let underlyingMessage = '';
  if (!python) {
    for (const block of [...blocks].reverse()) {
      underlyingMessage = firstMeaningfulLine(block.decoded === block.text ? '' : block.decoded);
      if (underlyingMessage) { exceptionSource = block.nearby ? 'nearby' : 'reporter'; break; }
    }
  }

  const sections = [];
  let truncated = false;
  for (const block of blocks) {
    const decoded = redactDiagnosticText(block.decoded);
    const raw = redactDiagnosticText(block.text);
    const d = tailText(decoded, MAX_DIAGNOSTIC_CHARS);
    const r = tailText(raw, MAX_DIAGNOSTIC_CHARS);
    truncated = truncated || d.truncated || r.truncated;
    sections.push(`=== ${block.label} — decoded ===\n${d.text}`);
    if (raw !== decoded) sections.push(`=== ${block.label} — as logged ===\n${r.text}`);
  }
  const combined = tailText(sections.join('\n\n'), MAX_DIAGNOSTIC_CHARS);

  return {
    isReporter: reporter,
    reporterTask: reporter ? shortName(found.task) : '',
    origin,
    nearbyFailure: nearby ? { task: nearby.task, play: nearby.play } : null,
    exceptionSource: python || underlyingMessage ? exceptionSource : '',
    exception: python ? capReason(redactDiagnosticText(python.exception)) : '',
    tracebackTail: python ? redactDiagnosticText(python.tracebackTail) : '',
    underlyingMessage: underlyingMessage ? capReason(redactDiagnosticText(underlyingMessage)) : '',
    diagnosticOutput: combined.text,
    diagnosticTruncated: truncated || combined.truncated
  };
}
