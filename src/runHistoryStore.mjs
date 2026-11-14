/**
 * Run History — filesystem store inside the Preflight container (no PostgreSQL,
 * no host volume required). Survives browser refresh and container restart;
 * resets when the container is removed/recreated.
 *
 * Default root: /var/lib/ado-preflight/history (image-owned, UID 1001 writable).
 * Optional override: ADO_PREFLIGHT_HISTORY_ROOT. Fallback: /workspace/history.
 *
 * Layout:
 *   history/
 *     settings.json
 *     index.json          — { nextJobNumber, runs:[{runId, jobNumber, ...summary}] }
 *     runs/<run-id>/
 *       metadata.json
 *       config.redacted.json
 *       bootstrap.log | execution.log
 *       events.jsonl
 *       result.json
 *       generated-playbooks.json
 *       playbook-executions/<execution-id>/...
 */

import fs from 'node:fs';
import path from 'node:path';
import { scrubPreflightPayload } from './preflightSecrets.mjs';
import { friendlyArtifactLabel, deriveArtifactOperation } from './preflightArtifactNames.mjs';

export const DEFAULT_RETENTION = 10;
export const RETENTION_CHOICES = Object.freeze([5, 10, 25, 50]);
export const HISTORY_DIRNAME = 'history';

const SECRET_META_KEYS = /password|token|secret|oauth|vault|private_key|kubeconfig|pull_secret/i;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function readJson(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeText(filePath, text) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, String(text || ''), { mode: 0o600 });
}

function readText(filePath) {
  try {
    if (!fs.existsSync(filePath)) return '';
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function stripSecretsFromMeta(meta = {}) {
  const out = { ...meta };
  for (const key of Object.keys(out)) {
    if (SECRET_META_KEYS.test(key)) delete out[key];
  }
  delete out.gitToken;
  delete out.oauth_token;
  delete out.vault_password;
  return out;
}

/**
 * Resolve writable history root on the container filesystem.
 */
export function resolveHistoryRoot({
  env = process.env,
  workRoot = '/workspace',
  preferredRoot = null
} = {}) {
  const candidates = [
    preferredRoot,
    env.ADO_PREFLIGHT_HISTORY_ROOT,
    '/var/lib/ado-preflight/history',
    path.join(workRoot, HISTORY_DIRNAME)
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      ensureDir(candidate);
      ensureDir(path.join(candidate, 'runs'));
      const probe = path.join(candidate, '.write-probe');
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return candidate;
    } catch {
      /* try next */
    }
  }
  const fallback = path.join(workRoot, HISTORY_DIRNAME);
  ensureDir(fallback);
  ensureDir(path.join(fallback, 'runs'));
  return fallback;
}

export function historyRunsDir(historyRoot) {
  return path.join(historyRoot, 'runs');
}

export function historyRunDir(historyRoot, runId) {
  return path.join(historyRunsDir(historyRoot), String(runId || 'unknown'));
}

function settingsPath(historyRoot) {
  return path.join(historyRoot, 'settings.json');
}

function indexPath(historyRoot) {
  return path.join(historyRoot, 'index.json');
}

export function loadHistorySettings(historyRoot) {
  const raw = readJson(settingsPath(historyRoot), {});
  let retentionLimit = Number(raw.retentionLimit);
  if (!RETENTION_CHOICES.includes(retentionLimit)) retentionLimit = DEFAULT_RETENTION;
  return {
    retentionLimit,
    updatedAt: raw.updatedAt || null
  };
}

export function saveHistorySettings(historyRoot, { retentionLimit } = {}) {
  let limit = Number(retentionLimit);
  if (!RETENTION_CHOICES.includes(limit)) limit = DEFAULT_RETENTION;
  const settings = { retentionLimit: limit, updatedAt: Date.now() };
  writeJson(settingsPath(historyRoot), settings);
  return settings;
}

function loadIndex(historyRoot) {
  return readJson(indexPath(historyRoot), { nextJobNumber: 1, runs: [] });
}

function saveIndex(historyRoot, index) {
  writeJson(indexPath(historyRoot), index);
}

function titleForRun({
  kind = 'bootstrap',
  environment = '',
  selectedComponentApps = [],
  selectedComponents = [],
  label = '',
  startedAt = Date.now(),
  data = null
} = {}) {
  if (label) return label;
  const apps = Array.isArray(selectedComponentApps) ? selectedComponentApps : [];
  const comps = Array.isArray(selectedComponents) ? selectedComponents : [];
  const focus = apps[0] || comps.find((c) => c !== 'openshift' && c !== 'all') || comps[0] || '';
  const operation = data
    ? deriveArtifactOperation(data)
    : (kind === 'playbook' ? 'playbooks' : 'bootstrap');
  const base = friendlyArtifactLabel({
    operation,
    environment,
    when: new Date(startedAt),
    simulation: false
  });
  if (focus) {
    const pretty = String(focus).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    return `${pretty} — ${kind === 'playbook' ? 'Playbook' : 'Bootstrap'}`;
  }
  return base;
}

/**
 * Start or refresh a history run record (Bootstrap or top-level playbook job).
 */
export function historyStartRun(historyRoot, snapshot = {}) {
  const runId = snapshot.runId || `run-${Date.now().toString(36)}`;
  const dir = historyRunDir(historyRoot, runId);
  ensureDir(dir);

  const index = loadIndex(historyRoot);
  let entry = (index.runs || []).find((r) => r.runId === runId);
  let jobNumber = entry?.jobNumber;
  if (!jobNumber) {
    jobNumber = Number(index.nextJobNumber) || 1;
    index.nextJobNumber = jobNumber + 1;
  }

  const kind = snapshot.kind
    || (snapshot.mode === 'playbooks' || snapshot.mode === 'components' ? 'playbook' : 'bootstrap');
  const startedAt = snapshot.startedAt || Date.now();
  const title = titleForRun({
    kind,
    environment: snapshot.environment || '',
    selectedComponentApps: snapshot.selectedComponentApps,
    selectedComponents: snapshot.selectedComponents,
    label: snapshot.title || snapshot.label,
    startedAt,
    data: snapshot.data || null
  });

  const meta = stripSecretsFromMeta({
    runId,
    jobNumber,
    kind,
    mode: snapshot.mode || kind,
    status: 'running',
    title,
    environment: snapshot.environment || '',
    startedAt,
    updatedAt: Date.now(),
    fingerprintDigest: snapshot.fingerprintDigest || null,
    selectedComponents: snapshot.selectedComponents || [],
    selectedComponentApps: snapshot.selectedComponentApps || [],
    parentRunId: snapshot.parentRunId || null,
    serverPid: process.pid
  });
  writeJson(path.join(dir, 'metadata.json'), meta);

  if (snapshot.config && typeof snapshot.config === 'object') {
    writeJson(path.join(dir, 'config.redacted.json'), scrubPreflightPayload(snapshot.config));
  }

  const summary = {
    runId,
    jobNumber,
    kind: meta.kind,
    title: meta.title,
    environment: meta.environment,
    status: meta.status,
    startedAt: meta.startedAt,
    finishedAt: null,
    durationMs: null,
    parentRunId: meta.parentRunId || null
  };
  index.runs = (index.runs || []).filter((r) => r.runId !== runId);
  index.runs.unshift(summary);
  saveIndex(historyRoot, index);
  return { runId, jobNumber, dir, meta };
}

/**
 * Resolve a top-level run dir or a nested playbook-execution dir for runId.
 */
export function historyResolveDir(historyRoot, runId) {
  if (!runId) return null;
  const top = historyRunDir(historyRoot, runId);
  if (fs.existsSync(path.join(top, 'metadata.json'))) {
    return { dir: top, nested: false, parentRunId: null, runId };
  }
  const index = loadIndex(historyRoot);
  for (const run of index.runs || []) {
    const nested = path.join(historyRunDir(historyRoot, run.runId), 'playbook-executions', String(runId));
    if (fs.existsSync(path.join(nested, 'metadata.json'))) {
      return { dir: nested, nested: true, parentRunId: run.runId, runId };
    }
  }
  return null;
}

export function historyAppendBuffers(historyRoot, runId, { logs = null, events = null } = {}) {
  if (!runId) return;
  const resolved = historyResolveDir(historyRoot, runId);
  if (!resolved) return;
  const { dir, nested } = resolved;
  if (logs != null) {
    writeText(path.join(dir, nested ? 'execution.log' : 'bootstrap.log'), logs);
  }
  if (events != null) {
    // Store as plain text lines; .jsonl name matches the proposed layout.
    writeText(path.join(dir, 'events.jsonl'), events);
  }
  const meta = readJson(path.join(dir, 'metadata.json'), { runId });
  meta.updatedAt = Date.now();
  if (logs != null) meta.logBytes = String(logs).length;
  if (events != null) meta.eventBytes = String(events).length;
  writeJson(path.join(dir, 'metadata.json'), meta);
}

export function historyFinishRun(historyRoot, runId, {
  status = 'complete',
  result = null,
  logs = null,
  events = null,
  generatedPlaybooks = null,
  config = null
} = {}) {
  if (!runId) return null;
  const dir = historyRunDir(historyRoot, runId);
  ensureDir(dir);
  const meta = readJson(path.join(dir, 'metadata.json'), { runId });
  meta.status = status;
  meta.finishedAt = Date.now();
  meta.updatedAt = meta.finishedAt;
  meta.durationMs = meta.startedAt ? Math.max(0, meta.finishedAt - Number(meta.startedAt)) : null;
  if (result && typeof result === 'object') {
    meta.exitCode = result.exitCode;
    const safe = { ...result };
    delete safe.gitToken;
    delete safe.oauth_token;
    delete safe.vault_password;
    writeJson(path.join(dir, 'result.json'), safe);
  }
  writeJson(path.join(dir, 'metadata.json'), stripSecretsFromMeta(meta));
  if (logs != null) writeText(path.join(dir, 'bootstrap.log'), logs);
  if (events != null) writeText(path.join(dir, 'events.jsonl'), events);
  if (config && typeof config === 'object') {
    writeJson(path.join(dir, 'config.redacted.json'), scrubPreflightPayload(config));
  }
  if (generatedPlaybooks != null) {
    writeJson(path.join(dir, 'generated-playbooks.json'), generatedPlaybooks);
  }

  const index = loadIndex(historyRoot);
  index.runs = (index.runs || []).map((r) => (
    r.runId === runId
      ? {
        ...r,
        status: meta.status,
        finishedAt: meta.finishedAt,
        durationMs: meta.durationMs,
        title: meta.title,
        environment: meta.environment
      }
      : r
  ));
  saveIndex(historyRoot, index);
  pruneHistory(historyRoot);
  return meta;
}

/**
 * Record a playbook execution under a parent Bootstrap run.
 */
export function historyStartExecution(historyRoot, parentRunId, snapshot = {}) {
  const parentDir = historyRunDir(historyRoot, parentRunId);
  if (!fs.existsSync(parentDir)) {
    // Parent missing — create a top-level playbook job instead.
    return historyStartRun(historyRoot, {
      ...snapshot,
      kind: 'playbook',
      mode: 'playbooks',
      parentRunId: null
    });
  }
  const executionId = snapshot.executionId || snapshot.runId || `exec-${Date.now().toString(36)}`;
  const dir = path.join(parentDir, 'playbook-executions', executionId);
  ensureDir(dir);
  const meta = stripSecretsFromMeta({
    executionId,
    parentRunId,
    status: 'running',
    kind: 'playbook',
    title: snapshot.title || 'Playbook execution',
    startedAt: snapshot.startedAt || Date.now(),
    updatedAt: Date.now(),
    steps: snapshot.steps || [],
    serverPid: process.pid
  });
  writeJson(path.join(dir, 'metadata.json'), meta);
  return { runId: executionId, executionId, parentRunId, dir, meta, nested: true };
}

export function historyFinishExecution(historyRoot, parentRunId, executionId, {
  status = 'complete',
  result = null,
  logs = null,
  events = null
} = {}) {
  const dir = path.join(historyRunDir(historyRoot, parentRunId), 'playbook-executions', executionId);
  if (!fs.existsSync(dir)) {
    return historyFinishRun(historyRoot, executionId, { status, result, logs, events });
  }
  const meta = readJson(path.join(dir, 'metadata.json'), { executionId, parentRunId });
  meta.status = status;
  meta.finishedAt = Date.now();
  meta.updatedAt = meta.finishedAt;
  meta.durationMs = meta.startedAt ? Math.max(0, meta.finishedAt - Number(meta.startedAt)) : null;
  writeJson(path.join(dir, 'metadata.json'), stripSecretsFromMeta(meta));
  if (result) writeJson(path.join(dir, 'result.json'), result);
  if (logs != null) writeText(path.join(dir, 'execution.log'), logs);
  if (events != null) writeText(path.join(dir, 'events.jsonl'), events);
  return meta;
}

/**
 * Prune oldest finished runs. Never delete status=running.
 */
export function pruneHistory(historyRoot, { retentionLimit = null } = {}) {
  const settings = loadHistorySettings(historyRoot);
  const limit = retentionLimit != null && RETENTION_CHOICES.includes(Number(retentionLimit))
    ? Number(retentionLimit)
    : settings.retentionLimit;
  const index = loadIndex(historyRoot);
  const runs = [...(index.runs || [])];
  const active = runs.filter((r) => r.status === 'running');
  const finished = runs
    .filter((r) => r.status !== 'running')
    .sort((a, b) => Number(b.startedAt || 0) - Number(a.startedAt || 0));
  const keepFinished = finished.slice(0, Math.max(0, limit - active.length));
  const keepIds = new Set([...active, ...keepFinished].map((r) => r.runId));
  const removed = [];
  for (const run of finished.slice(keepFinished.length)) {
    const dir = historyRunDir(historyRoot, run.runId);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      removed.push(run.runId);
    } catch {
      /* keep index entry if delete failed */
      keepIds.add(run.runId);
    }
  }
  index.runs = runs.filter((r) => keepIds.has(r.runId));
  saveIndex(historyRoot, index);
  return { retained: index.runs.length, removed, retentionLimit: limit };
}

/**
 * After server restart: mark orphaned running runs as interrupted (do not invent success).
 */
export function reconcileOrphanedHistory(historyRoot) {
  const index = loadIndex(historyRoot);
  let changed = 0;
  index.runs = (index.runs || []).map((summary) => {
    if (summary.status !== 'running') return summary;
    const dir = historyRunDir(historyRoot, summary.runId);
    const meta = readJson(path.join(dir, 'metadata.json'), null);
    if (!meta || meta.status !== 'running') {
      return { ...summary, status: meta?.status || 'interrupted' };
    }
    if (meta.serverPid && meta.serverPid === process.pid) return summary;
    const message =
      'Interrupted — Preflight server restarted while this run was active. '
      + 'Ansible may have been killed. History preserves the last persisted logs.';
    const result = readJson(path.join(dir, 'result.json'), null) || {
      status: 'interrupted',
      exitCode: null,
      error: message,
      orphanedAfterRestart: true
    };
    result.status = 'interrupted';
    result.orphanedAfterRestart = true;
    result.error = result.error || message;
    writeJson(path.join(dir, 'result.json'), result);
    meta.status = 'interrupted';
    meta.finishedAt = Date.now();
    meta.updatedAt = meta.finishedAt;
    meta.durationMs = meta.startedAt ? Math.max(0, meta.finishedAt - Number(meta.startedAt)) : null;
    writeJson(path.join(dir, 'metadata.json'), stripSecretsFromMeta(meta));
    changed += 1;
    return {
      ...summary,
      status: 'interrupted',
      finishedAt: meta.finishedAt,
      durationMs: meta.durationMs
    };
  });
  if (changed) saveIndex(historyRoot, index);
  return { changed };
}

/**
 * Migrate legacy /workspace/runs entries into history (best-effort, once).
 */
export function migrateLegacyRuns(historyRoot, legacyRunsRoot) {
  if (!legacyRunsRoot || !fs.existsSync(legacyRunsRoot)) return { migrated: 0 };
  let migrated = 0;
  const names = fs.readdirSync(legacyRunsRoot).filter((n) => n.startsWith('run-'));
  for (const name of names) {
    const src = path.join(legacyRunsRoot, name);
    const dest = historyRunDir(historyRoot, name);
    if (fs.existsSync(dest)) continue;
    try {
      ensureDir(dest);
      const meta = readJson(path.join(src, 'meta.json'), null);
      const logs = readText(path.join(src, 'logs.txt'));
      const events = readText(path.join(src, 'events.txt'));
      const result = readJson(path.join(src, 'result.json'), null);
      if (meta) writeJson(path.join(dest, 'metadata.json'), stripSecretsFromMeta({
        ...meta,
        title: meta.title || titleForRun(meta),
        kind: meta.kind || (meta.mode === 'playbooks' ? 'playbook' : 'bootstrap')
      }));
      if (logs) writeText(path.join(dest, 'bootstrap.log'), logs);
      if (events) writeText(path.join(dest, 'events.jsonl'), events);
      if (result) writeJson(path.join(dest, 'result.json'), result);
      const index = loadIndex(historyRoot);
      if (!(index.runs || []).some((r) => r.runId === name)) {
        const jobNumber = Number(index.nextJobNumber) || 1;
        index.nextJobNumber = jobNumber + 1;
        index.runs.unshift({
          runId: name,
          jobNumber,
          kind: meta?.kind || 'bootstrap',
          title: meta?.title || titleForRun(meta || { runId: name }),
          environment: meta?.environment || '',
          status: meta?.status || result?.status || 'interrupted',
          startedAt: meta?.startedAt || null,
          finishedAt: meta?.finishedAt || null,
          durationMs: meta?.durationMs || null,
          parentRunId: null
        });
        saveIndex(historyRoot, index);
      }
      migrated += 1;
    } catch {
      /* skip bad legacy dir */
    }
  }
  return { migrated };
}

export function listHistoryRuns(historyRoot, {
  status = '',
  environment = '',
  q = '',
  sort = 'latest',
  limit = 100
} = {}) {
  const index = loadIndex(historyRoot);
  let runs = [...(index.runs || [])];
  const statusFilter = String(status || '').trim().toLowerCase();
  const envFilter = String(environment || '').trim().toLowerCase();
  const query = String(q || '').trim().toLowerCase();
  if (statusFilter && statusFilter !== 'all') {
    runs = runs.filter((r) => String(r.status || '').toLowerCase() === statusFilter);
  }
  if (envFilter && envFilter !== 'all') {
    runs = runs.filter((r) => String(r.environment || '').toLowerCase() === envFilter);
  }
  if (query) {
    runs = runs.filter((r) => {
      const blob = `${r.jobNumber} ${r.title} ${r.runId} ${r.environment} ${r.status}`.toLowerCase();
      return blob.includes(query);
    });
  }
  runs.sort((a, b) => {
    const ta = Number(a.startedAt || 0);
    const tb = Number(b.startedAt || 0);
    return sort === 'oldest' ? ta - tb : tb - ta;
  });
  const settings = loadHistorySettings(historyRoot);
  return {
    runs: runs.slice(0, Math.max(1, Number(limit) || 100)),
    total: runs.length,
    retained: (index.runs || []).length,
    retentionLimit: settings.retentionLimit,
    historyRoot
  };
}

export function getHistoryRun(historyRoot, runId) {
  const dir = historyRunDir(historyRoot, runId);
  if (!fs.existsSync(dir)) return null;
  const metadata = readJson(path.join(dir, 'metadata.json'), null);
  if (!metadata) return null;
  const result = readJson(path.join(dir, 'result.json'), null);
  const config = readJson(path.join(dir, 'config.redacted.json'), null);
  const generatedPlaybooks = readJson(path.join(dir, 'generated-playbooks.json'), null);
  const logs = readText(path.join(dir, 'bootstrap.log')) || readText(path.join(dir, 'execution.log'));
  const events = readText(path.join(dir, 'events.jsonl'));
  const execRoot = path.join(dir, 'playbook-executions');
  const executions = [];
  if (fs.existsSync(execRoot)) {
    for (const name of fs.readdirSync(execRoot)) {
      const em = readJson(path.join(execRoot, name, 'metadata.json'), null);
      if (em) executions.push(em);
    }
  }
  executions.sort((a, b) => Number(b.startedAt || 0) - Number(a.startedAt || 0));
  return {
    metadata,
    result,
    config,
    generatedPlaybooks,
    logs,
    events,
    executions,
    dir
  };
}

export function formatDurationMs(ms) {
  if (ms == null || !Number.isFinite(Number(ms))) return '';
  const sec = Math.floor(Number(ms) / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m <= 0) return `${s}s`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

/** Pure helpers for UI filters (no fs). */
export function filterHistoryRows(rows = [], { status = '', environment = '', q = '' } = {}) {
  let out = [...rows];
  const statusFilter = String(status || '').trim().toLowerCase();
  const envFilter = String(environment || '').trim().toLowerCase();
  const query = String(q || '').trim().toLowerCase();
  if (statusFilter && statusFilter !== 'all') {
    out = out.filter((r) => String(r.status || '').toLowerCase() === statusFilter);
  }
  if (envFilter && envFilter !== 'all') {
    out = out.filter((r) => String(r.environment || '').toLowerCase() === envFilter);
  }
  if (query) {
    out = out.filter((r) => {
      const blob = `${r.jobNumber} ${r.title} ${r.runId} ${r.environment} ${r.status}`.toLowerCase();
      return blob.includes(query);
    });
  }
  return out;
}
