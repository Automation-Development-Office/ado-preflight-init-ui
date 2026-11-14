// Latest Execution model for the Run History workspace.
// Single-run view only: never fabricates multi-run history.

import {
  deriveArtifactOperation,
  friendlyArtifactLabel,
  operationFriendlyName
} from './preflightArtifactNames.mjs';
import {
  formatFailureExcerpt,
  normalizeConsoleFailure
} from './consoleRunProgress.mjs';

const SECRET_KEY = /(pass(word|phrase)?|token|secret|api[_-]?key|private[_-]?key)/i;
const MAX_SEED = 4000;
const MAX_RECAP = 12000;

export function redactText(text) {
  return String(text ?? '')
    // key: value / key=value / "key": "value"
    .replace(
      /(["']?[\w.-]*(?:pass(?:word|phrase)?|token|secret|api[_-]?key|private[_-]?key)[\w.-]*["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,}]+)/gi,
      '$1[redacted]'
    )
    // Authorization / bearer headers
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
    // PEM blocks
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted]');
}

function redactValue(value, depth = 0) {
  if (Array.isArray(value)) return depth > 6 ? [] : value.map((v) => redactValue(v, depth + 1));
  if (value && typeof value === 'object') {
    if (depth > 6) return {};
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) && v ? '[redacted]' : redactValue(v, depth + 1)])
    );
  }
  return typeof value === 'string' ? redactText(value) : value;
}

function str(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function pickMode(bootstrapStatus, deployStatus, result) {
  const states = [bootstrapStatus, deployStatus, result?.status];
  if (states.includes('running')) return 'running';
  if (states.includes('interrupted')) return 'interrupted';
  if (states.includes('failed')) return 'failed';
  if (states.includes('complete')) return 'complete';
  return 'idle';
}

function formAutomation(formData) {
  const apps = formData?.component_apps;
  if (apps && typeof apps === 'object') {
    const list = Object.values(apps).flatMap((v) => (Array.isArray(v) ? v : []));
    if (list.length) return [...new Set(list)];
  }
  return Array.isArray(formData?.components) ? formData.components.filter((c) => c !== 'all') : [];
}

function failureExcerpt(preview, result, events = '') {
  // Same normalized failure object as Bootstrap Console / Copy failure summary.
  // Never treats recovered FAILED - RETRYING lines as the terminal reason.
  const summary = normalizeConsoleFailure({
    logText: preview,
    eventsText: events,
    status: 'failed',
    exitCode: result?.exitCode
  });
  if (summary) {
    return redactText(formatFailureExcerpt(summary, { maxLen: MAX_SEED }));
  }
  const text = String(preview || '');
  const lines = text.split('\n');
  const hits = [];
  lines.forEach((line, i) => {
    if (/FAILED\s*-\s*RETRYING\b/i.test(line) || /\bRETRYING:\s*\[/i.test(line)) return;
    if (/fatal:|FAILED!|\bERROR\b|error:|failed=[1-9]|Traceback/i.test(line)) hits.push(i);
  });
  let excerpt = '';
  if (hits.length) {
    const start = Math.max(0, hits[hits.length - 1] - 3);
    excerpt = lines.slice(start, Math.min(lines.length, hits[hits.length - 1] + 4)).join('\n');
  } else {
    excerpt = lines.slice(-20).join('\n');
  }
  const head = [result?.exitCode != null ? `exitCode=${result.exitCode}` : '', str(result?.error)]
    .filter(Boolean)
    .join(' ');
  const body = [head, excerpt.trim()].filter(Boolean).join('\n');
  return redactText(body).slice(-MAX_SEED);
}

export function buildLatestExecutionModel({
  bootstrapStatus = 'idle',
  deployStatus = 'idle',
  bootstrapRuntime = '',
  preview = '',
  events = '',
  bootstrapResult = null,
  formData = null,
  preferredOperation = null,
  artifactSession = null,
  simulationMode = false
} = {}) {
  const result = bootstrapResult && typeof bootstrapResult === 'object' ? bootstrapResult : null;
  const mode = pickMode(bootstrapStatus, deployStatus, result);

  const fromResult = Array.isArray(result?.selectedComponentApps) ? result.selectedComponentApps : [];
  const automation = fromResult.length ? [...fromResult] : formAutomation(formData);

  const statusLabel = {
    idle: 'Idle',
    running: 'Running',
    complete: 'Complete',
    failed: 'Failed',
    interrupted: 'Interrupted — server run state lost'
  }[mode];
  const recapRaw = str(result?.bootstrapRecap)
    || (result ? JSON.stringify(redactValue(result), null, 2) : '');
  const recapText = redactText(recapRaw).slice(0, MAX_RECAP);

  const environment = str(formData?.environment) || str(formData?.env) || str(formData?.aap?.environment) || '';
  const simulation = !!(
    simulationMode
    || artifactSession?.simulation
    || result?.mode === 'simulation'
    || result?.simulation === true
  );
  const operation = artifactSession?.operation
    || deriveArtifactOperation(formData || {}, {
      preferredOperation: preferredOperation || result?.operation || null
    });
  const when = artifactSession?.startedAt
    || result?.started_at
    || result?.exported_at
    || new Date();
  const friendlyLabel = mode === 'idle'
    ? ''
    : friendlyArtifactLabel({
      operation,
      environment,
      when,
      simulation
    });

  const artifacts = [];
  if (str(result?.repoDir)) artifacts.push({ label: 'Bootstrap repo', value: result.repoDir });
  // Pod input path stays ado-preflight-<env>.json — show it separately from the download basename.
  if (str(result?.preflightFile)) artifacts.push({ label: 'Bootstrap input file', value: result.preflightFile });
  if (str(artifactSession?.base)) {
    artifacts.push({ label: 'Download basename', value: artifactSession.base });
  }
  if (str(artifactSession?.runId)) {
    artifacts.push({ label: 'Internal run ID', value: artifactSession.runId });
  }

  const logText = String(preview || '');
  const eventText = String(events || '');

  return {
    mode,
    title: friendlyLabel || 'Latest execution',
    subtitle: friendlyLabel
      ? `${statusLabel}. Live Step 6 buffers; open Run History for the retained jobs archive.`
      : 'Live Step 6 buffers; open Run History for the retained jobs archive.',
    summary: {
      statusLabel,
      environment,
      operation: operationFriendlyName(operation),
      domain: str(formData?.domain) || str(formData?.openshift?.apps_domain) || '',
      duration: str(bootstrapRuntime) || str(result?.bootstrapRuntime) || '',
      startedHint: mode === 'running'
        ? 'In progress'
        : mode === 'idle'
          ? ''
          : (friendlyLabel || 'Previous Run Bootstrap'),
      friendlyLabel
    },
    automation,
    recapText,
    hasLogs: logText.trim().length > 0,
    hasEvents: eventText.trim().length > 0,
    artifacts,
    failureSummary: mode === 'failed'
      ? normalizeConsoleFailure({
        logText,
        eventsText: eventText,
        status: 'failed',
        exitCode: result?.exitCode
      })
      : null,
    explainSeed: mode === 'failed'
      ? `Explain this ADO bootstrap failure and how to fix it:\n${failureExcerpt(logText, result, eventText)}`
      : ''
  };
}
