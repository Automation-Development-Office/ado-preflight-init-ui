/**
 * Run History — filesystem store (no PostgreSQL).
 *
 * Default root: /var/lib/ado-preflight/history (image-owned, UID 1001 writable).
 * Optional override: ADO_PREFLIGHT_HISTORY_ROOT. Fallback: /workspace/history.
 *
 * Persistence: by itself this directory lives on the container filesystem and is lost when the
 * container is replaced. restart_pod.sh bind-mounts a host directory over it (and OpenShift
 * points ADO_PREFLIGHT_HISTORY_ROOT at the workspace PVC) and sets
 * ADO_PREFLIGHT_HISTORY_PERSISTENT=true so the UI can tell the operator which case applies.
 * Only this tree is persisted: sanitized logs, redacted config, result and metadata. Working
 * directories, generated repos, vault files and kubeconfigs are never copied into it.
 *
 * Integrity: every write is a temp file + fsync + rename. A corrupt or missing index is rebuilt
 * from runs/<id>/metadata.json (the corrupt file is kept as index.json.corrupt-<time>). A run that
 * was "running" when its server process ended is marked interrupted, never complete. Server
 * ownership is decided by a per-process boot id, not the PID (a container's server is always
 * PID 1, so a PID comparison cannot tell a new container from the old one).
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

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { scrubPreflightPayload } from './preflightSecrets.mjs';
import { friendlyArtifactLabel, deriveArtifactOperation } from './preflightArtifactNames.mjs';

export const DEFAULT_RETENTION = 10;
export const RETENTION_CHOICES = Object.freeze([5, 10, 25, 50]);
export const HISTORY_DIRNAME = 'history';

const SECRET_META_KEYS = /password|token|secret|oauth|vault|private_key|kubeconfig|pull_secret/i;

/** Unique per server process. A new container (or restart) always gets a new value. */
export const PROCESS_BOOT_ID = crypto.randomUUID();

const SAFE_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const TERMINAL_STATUSES = new Set(['complete', 'failed', 'interrupted', 'cancelled']);
const KEEP_CORRUPT_INDEXES = 3;
const STRAY_DIR_MIN_AGE_MS = 24 * 60 * 60 * 1000;

/** Run ids become directory names. Reject anything that could leave the runs directory. */
export function isSafeRunId(runId) {
  return typeof runId === 'string' && SAFE_RUN_ID.test(runId) && !runId.includes('..');
}

function groupAccessEnabled(env = process.env) {
  return /^(1|true|yes)$/i.test(String(env.ADO_PREFLIGHT_HISTORY_GROUP_ACCESS || ''));
}

// Default is owner-only. With a host bind mount the container user and the host user are different
// numeric IDs that share a group, so restart_pod.sh sets ADO_PREFLIGHT_HISTORY_GROUP_ACCESS=true
// and the tree becomes group read/write. Contents are already redacted.
function dirMode() {
  return groupAccessEnabled() ? 0o770 : 0o700;
}

function fileMode() {
  return groupAccessEnabled() ? 0o660 : 0o600;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: dirMode() });
  try {
    fs.chmodSync(dir, dirMode());
  } catch {
    /* a bind-mount root owned by another user cannot be chmod'ed; its mode is set by the host */
  }
}

function writeFileAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', fileMode());
  try {
    fs.writeSync(fd, data);
    try {
      fs.fsyncSync(fd);
    } catch {
      /* fsync is best-effort on exotic filesystems */
    }
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(tmp, fileMode());
  } catch {
    /* best effort */
  }
  fs.renameSync(tmp, filePath);
}

function writeJson(filePath, value) {
  writeFileAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

/** @returns {{state:'missing'|'ok'|'corrupt', value:any}} */
function readJsonState(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    return { state: err?.code === 'ENOENT' ? 'missing' : 'corrupt', value: null };
  }
  try {
    return { state: 'ok', value: JSON.parse(raw) };
  } catch {
    return { state: 'corrupt', value: null };
  }
}

function readJson(filePath, fallback = null) {
  const r = readJsonState(filePath);
  return r.state === 'ok' ? r.value : fallback;
}

function writeText(filePath, text) {
  writeFileAtomic(filePath, String(text || ''));
}

function readText(filePath) {
  try {
    if (!fs.existsSync(filePath)) return '';
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

/**
 * Copy of a result object with every string leaf passed through `redact`. Run logs are redacted
 * as they are produced, but result fields such as `error` carry raw exception text (for example a
 * git clone failure that echoes a remote URL), so the durable copy is redacted too. Keys and
 * non-string values are kept as they are.
 */
export function redactResultStrings(value, redact, depth = 0) {
  if (typeof redact !== 'function' || depth > 12) return value;
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map((v) => redactResultStrings(v, redact, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactResultStrings(v, redact, depth + 1);
    return out;
  }
  return value;
}

function safeResult(result) {
  const safe = { ...result };
  delete safe.gitToken;
  delete safe.oauth_token;
  delete safe.vault_password;
  return safe;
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
 * Resolve writable history root. Remembers which candidate won so the UI can report whether the
 * configured location was usable or a container-local fallback took over.
 */
const rootResolution = new Map();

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
  const wanted = candidates[0];
  const persistentRequested = /^(1|true|yes)$/i.test(String(env.ADO_PREFLIGHT_HISTORY_PERSISTENT || ''));

  const done = (root, fellBack) => {
    rootResolution.set(root, { wanted, fellBack, persistentRequested });
    return root;
  };

  for (const candidate of candidates) {
    try {
      ensureDir(candidate);
      ensureDir(path.join(candidate, 'runs'));
      const probe = path.join(candidate, '.write-probe');
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return done(candidate, candidate !== wanted);
    } catch {
      /* try next */
    }
  }
  const fallback = path.join(workRoot, HISTORY_DIRNAME);
  ensureDir(fallback);
  ensureDir(path.join(fallback, 'runs'));
  return done(fallback, true);
}

/**
 * What the operator needs to know about where history lives.
 * `persistence` is 'durable' only when the deployment declared a durable location
 * (ADO_PREFLIGHT_HISTORY_PERSISTENT=true) AND that location is the one in use.
 */
export function describeHistoryStorage(historyRoot, { env = process.env } = {}) {
  const info = rootResolution.get(historyRoot) || { wanted: historyRoot, fellBack: false, persistentRequested: false };
  const declaredDurable = /^(1|true|yes)$/i.test(String(env.ADO_PREFLIGHT_HISTORY_PERSISTENT || ''));
  let persistence = 'container-local';
  let warning = '';
  if (declaredDurable && !info.fellBack) {
    persistence = 'durable';
  } else if (declaredDurable && info.fellBack) {
    warning = 'The configured durable history directory is not writable, so Preflight is using container-local '
      + 'storage. Run History will be lost when the container is replaced. Check the history directory '
      + 'ownership and permissions.';
  } else {
    warning = 'Run History is stored inside the container. It survives a browser refresh and a container '
      + 'restart, but not a container rebuild or replacement.';
  }
  return { root: historyRoot, persistence, warning, groupAccess: groupAccessEnabled(env) };
}

export function historyRunsDir(historyRoot) {
  return path.join(historyRoot, 'runs');
}

export function historyRunDir(historyRoot, runId) {
  if (!isSafeRunId(String(runId ?? ''))) {
    throw new Error('Invalid run id');
  }
  return path.join(historyRunsDir(historyRoot), String(runId));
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

function emptyIndex() {
  return { nextJobNumber: 1, runs: [] };
}

function validIndex(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && Array.isArray(value.runs)
    && value.runs.every((r) => r && typeof r === 'object' && isSafeRunId(r.runId))
  );
}

function listRunDirNames(historyRoot) {
  try {
    return fs.readdirSync(historyRunsDir(historyRoot), { withFileTypes: true })
      .filter((d) => d.isDirectory() && isSafeRunId(d.name))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

function summaryFromMeta(meta) {
  return {
    runId: meta.runId,
    jobNumber: meta.jobNumber || null,
    kind: meta.kind || 'bootstrap',
    title: meta.title || meta.runId,
    environment: meta.environment || '',
    status: meta.status || 'interrupted',
    startedAt: meta.startedAt || null,
    finishedAt: meta.finishedAt || null,
    durationMs: meta.durationMs ?? null,
    parentRunId: meta.parentRunId || null
  };
}

function quarantineCorruptFile(filePath) {
  const dest = `${filePath}.corrupt-${Date.now()}`;
  try {
    fs.renameSync(filePath, dest);
  } catch {
    return null;
  }
  // Keep a few for diagnosis, not an unbounded pile.
  try {
    const dir = path.dirname(filePath);
    const base = path.basename(filePath);
    const old = fs.readdirSync(dir)
      .filter((n) => n.startsWith(`${base}.corrupt-`))
      .sort();
    for (const name of old.slice(0, Math.max(0, old.length - KEEP_CORRUPT_INDEXES))) {
      fs.rmSync(path.join(dir, name), { force: true });
    }
  } catch {
    /* best effort */
  }
  return dest;
}

/**
 * Rebuild the index from runs/<id>/metadata.json. Unreadable run directories are skipped (and
 * counted); they are never deleted here.
 */
function rebuildIndexFromRuns(historyRoot, { previousNext = 1, reason = 'rebuilt' } = {}) {
  const runs = [];
  let skipped = 0;
  let maxJob = 0;
  for (const name of listRunDirNames(historyRoot)) {
    const meta = readJson(path.join(historyRunDir(historyRoot, name), 'metadata.json'), null);
    if (!meta || typeof meta !== 'object') {
      skipped += 1;
      continue;
    }
    const summary = summaryFromMeta({ ...meta, runId: name });
    maxJob = Math.max(maxJob, Number(summary.jobNumber) || 0);
    runs.push(summary);
  }
  runs.sort((x, y) => Number(y.startedAt || 0) - Number(x.startedAt || 0));
  return {
    nextJobNumber: Math.max(Number(previousNext) || 1, maxJob + 1),
    runs,
    recovery: { at: Date.now(), reason, recovered: runs.length, skipped }
  };
}

/** Per history root: the most recent index rebuild in this process (shown as a notice, never persisted). */
const recoveryByRoot = new Map();

function saveRebuiltIndex(historyRoot, rebuilt) {
  const { recovery, ...persisted } = rebuilt;
  recoveryByRoot.set(historyRoot, recovery);
  saveIndex(historyRoot, persisted);
  return persisted;
}

function loadIndex(historyRoot) {
  const file = indexPath(historyRoot);
  const read = readJsonState(file);
  if (read.state === 'ok' && validIndex(read.value)) {
    const idx = read.value;
    if (!Number.isFinite(Number(idx.nextJobNumber)) || Number(idx.nextJobNumber) < 1) idx.nextJobNumber = 1;
    return idx;
  }
  if (read.state === 'missing') {
    if (listRunDirNames(historyRoot).length === 0) return emptyIndex();
    return saveRebuiltIndex(historyRoot, rebuildIndexFromRuns(historyRoot, { reason: 'index-missing' }));
  }
  // Present but unreadable or the wrong shape. Keep the evidence, then rebuild.
  const previousNext = Number(read.value?.nextJobNumber) || 1;
  quarantineCorruptFile(file);
  return saveRebuiltIndex(historyRoot, rebuildIndexFromRuns(historyRoot, { previousNext, reason: 'index-corrupt' }));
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
    fingerprintKind: snapshot.fingerprintKind || null,
    fingerprint: snapshot.fingerprint || null,
    selectedComponents: snapshot.selectedComponents || [],
    selectedComponentApps: snapshot.selectedComponentApps || [],
    parentRunId: snapshot.parentRunId || null,
    serverPid: process.pid,
    serverBootId: PROCESS_BOOT_ID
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
  if (!isSafeRunId(runId)) return null;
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
  if (!isSafeRunId(runId)) return;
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

/**
 * Final status for a run. Success needs evidence: an explicit complete (or exit code 0) and no
 * non-zero exit code. A missing or unknown status is "interrupted", never "complete".
 */
export function normalizeFinishStatus(status, result = null) {
  const s = String(status ?? '').trim().toLowerCase();
  const rawExit = result && typeof result === 'object' ? result.exitCode : undefined;
  const exit = rawExit === null || rawExit === undefined || rawExit === '' ? null : Number(rawExit);
  if (result?.orphanedAfterRestart === true || s === 'interrupted') return 'interrupted';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'failed' || s === 'error') return 'failed';
  if (s === 'complete' || s === 'completed' || s === 'success' || s === '') {
    if (exit !== null && Number.isFinite(exit) && exit !== 0) return 'failed';
    if (s === '' && exit !== 0) return 'interrupted';
    return 'complete';
  }
  return 'interrupted';
}

export function historyFinishRun(historyRoot, runId, {
  status = null,
  result = null,
  logs = null,
  events = null,
  generatedPlaybooks = null,
  config = null
} = {}) {
  if (!isSafeRunId(runId)) return null;
  const dir = historyRunDir(historyRoot, runId);
  ensureDir(dir);
  const meta = readJson(path.join(dir, 'metadata.json'), { runId });
  meta.status = normalizeFinishStatus(status, result);
  meta.finishedAt = Date.now();
  meta.updatedAt = meta.finishedAt;
  meta.durationMs = meta.startedAt ? Math.max(0, meta.finishedAt - Number(meta.startedAt)) : null;
  if (result && typeof result === 'object') {
    meta.exitCode = result.exitCode;
    writeJson(path.join(dir, 'result.json'), safeResult(result));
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
  const parentDir = isSafeRunId(parentRunId) ? historyRunDir(historyRoot, parentRunId) : null;
  if (!parentDir || !fs.existsSync(parentDir)) {
    // Parent missing — create a top-level playbook job instead.
    return historyStartRun(historyRoot, {
      ...snapshot,
      kind: 'playbook',
      mode: 'playbooks',
      parentRunId: null
    });
  }
  const requestedExecutionId = snapshot.executionId || snapshot.runId || `exec-${Date.now().toString(36)}`;
  const executionId = isSafeRunId(requestedExecutionId) ? requestedExecutionId : `exec-${Date.now().toString(36)}`;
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
    serverPid: process.pid,
    serverBootId: PROCESS_BOOT_ID
  });
  writeJson(path.join(dir, 'metadata.json'), meta);
  return { runId: executionId, executionId, parentRunId, dir, meta, nested: true };
}

export function historyFinishExecution(historyRoot, parentRunId, executionId, {
  status = null,
  result = null,
  logs = null,
  events = null
} = {}) {
  if (!isSafeRunId(parentRunId) || !isSafeRunId(executionId)) return null;
  const dir = path.join(historyRunDir(historyRoot, parentRunId), 'playbook-executions', executionId);
  if (!fs.existsSync(dir)) {
    return historyFinishRun(historyRoot, executionId, { status, result, logs, events });
  }
  const meta = readJson(path.join(dir, 'metadata.json'), { executionId, parentRunId });
  meta.status = normalizeFinishStatus(status, result);
  meta.finishedAt = Date.now();
  meta.updatedAt = meta.finishedAt;
  meta.durationMs = meta.startedAt ? Math.max(0, meta.finishedAt - Number(meta.startedAt)) : null;
  writeJson(path.join(dir, 'metadata.json'), stripSecretsFromMeta(meta));
  if (result && typeof result === 'object') writeJson(path.join(dir, 'result.json'), safeResult(result));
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
    try {
      const dir = historyRunDir(historyRoot, run.runId);
      const runsDir = path.resolve(historyRunsDir(historyRoot));
      // Only ever delete a direct child of runs/. Never follow a path out of it.
      if (path.dirname(path.resolve(dir)) !== runsDir) throw new Error('refusing to delete outside runs/');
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

const ORPHAN_MESSAGE =
  'Interrupted — Preflight server restarted while this run was active. '
  + 'Ansible may have been killed. History preserves the last persisted logs.';

function ownedByThisProcess(meta) {
  return Boolean(meta?.serverBootId) && meta.serverBootId === PROCESS_BOOT_ID;
}

/** A result.json that was written at finish time and proves the run ended on its own. */
function resultProvesFinished(result) {
  if (!result || typeof result !== 'object' || result.orphanedAfterRestart) return false;
  const status = String(result.status || '').toLowerCase();
  const exit = result.exitCode === null || result.exitCode === undefined ? null : Number(result.exitCode);
  return (status === 'complete' || status === 'failed') && exit !== null && Number.isFinite(exit);
}

function interruptMeta(dir, meta) {
  const result = readJson(path.join(dir, 'result.json'), null);
  if (resultProvesFinished(result)) {
    // The process ended after writing its result but before the metadata update.
    meta.status = normalizeFinishStatus(result.status, result);
    meta.exitCode = result.exitCode;
  } else {
    const next = result && typeof result === 'object' ? { ...result } : {
      status: 'interrupted',
      exitCode: null,
      error: ORPHAN_MESSAGE
    };
    next.status = 'interrupted';
    next.orphanedAfterRestart = true;
    next.error = next.error || ORPHAN_MESSAGE;
    // Step 6 matches a restored result to its run by id and configuration fingerprint.
    next.runId = next.runId || meta.runId || meta.executionId || null;
    if (meta.fingerprintDigest && !next.fingerprintDigest) next.fingerprintDigest = meta.fingerprintDigest;
    writeJson(path.join(dir, 'result.json'), next);
    meta.status = 'interrupted';
  }
  meta.finishedAt = Date.now();
  meta.updatedAt = meta.finishedAt;
  meta.durationMs = meta.startedAt ? Math.max(0, meta.finishedAt - Number(meta.startedAt)) : null;
  writeJson(path.join(dir, 'metadata.json'), stripSecretsFromMeta(meta));
  return meta;
}

/**
 * After a server restart or container replacement: any run still "running" that this process did
 * not start is marked interrupted (do not invent success). Playbook executions nested under a
 * parent run are handled the same way.
 */
export function reconcileOrphanedHistory(historyRoot) {
  const index = loadIndex(historyRoot);
  let changed = 0;
  index.runs = (index.runs || []).map((summary) => {
    if (!isSafeRunId(summary.runId)) return summary;
    const dir = historyRunDir(historyRoot, summary.runId);

    // Nested executions first (the parent may be finished while an execution is still marked running).
    const execRoot = path.join(dir, 'playbook-executions');
    try {
      for (const name of fs.existsSync(execRoot) ? fs.readdirSync(execRoot) : []) {
        if (!isSafeRunId(name)) continue;
        const edir = path.join(execRoot, name);
        const em = readJson(path.join(edir, 'metadata.json'), null);
        if (em && em.status === 'running' && !ownedByThisProcess(em)) {
          interruptMeta(edir, em);
          changed += 1;
        }
      }
    } catch {
      /* unreadable executions directory: leave it */
    }

    if (summary.status !== 'running') return summary;
    const meta = readJson(path.join(dir, 'metadata.json'), null);
    if (!meta || meta.status !== 'running') {
      return { ...summary, status: meta?.status || 'interrupted' };
    }
    if (ownedByThisProcess(meta)) return summary;
    interruptMeta(dir, meta);
    changed += 1;
    return {
      ...summary,
      status: meta.status,
      finishedAt: meta.finishedAt,
      durationMs: meta.durationMs
    };
  });
  if (changed) saveIndex(historyRoot, index);
  return { changed };
}

function removeStaleTemps(dir, depth = 0) {
  let removed = 0;
  if (depth > 4) return removed;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return removed;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removed += removeStaleTemps(full, depth + 1);
    } else if (/\.tmp$/.test(entry.name)) {
      try {
        fs.rmSync(full, { force: true });
        removed += 1;
      } catch {
        /* best effort */
      }
    }
  }
  return removed;
}

/**
 * Startup integrity pass. Validates the index (rebuilding it when corrupt or missing), drops index
 * entries whose run is gone, adopts run directories the index forgot, removes leftover temp files
 * and old stray directories that never got metadata. Never deletes a run that has readable metadata.
 */
export function repairHistory(historyRoot) {
  const recoveryBefore = recoveryByRoot.get(historyRoot);
  const index = loadIndex(historyRoot);
  const recovery = recoveryByRoot.get(historyRoot);
  const rebuiltNow = Boolean(recovery && recovery !== recoveryBefore);
  const report = {
    rebuilt: rebuiltNow,
    reason: rebuiltNow ? recovery.reason : null,
    dropped: 0,
    adopted: 0,
    skipped: rebuiltNow ? (recovery.skipped || 0) : 0,
    tempRemoved: 0,
    strayRemoved: 0
  };
  const known = new Set();
  const kept = [];
  for (const run of index.runs || []) {
    const meta = isSafeRunId(run.runId)
      ? readJson(path.join(historyRunDir(historyRoot, run.runId), 'metadata.json'), null)
      : null;
    if (!meta) {
      report.dropped += 1;
      continue;
    }
    known.add(run.runId);
    kept.push(run);
  }
  const strayCutoff = Date.now() - STRAY_DIR_MIN_AGE_MS;
  for (const name of listRunDirNames(historyRoot)) {
    if (known.has(name)) continue;
    const dir = historyRunDir(historyRoot, name);
    const meta = readJson(path.join(dir, 'metadata.json'), null);
    if (meta && typeof meta === 'object') {
      kept.unshift(summaryFromMeta({ ...meta, runId: name }));
      known.add(name);
      report.adopted += 1;
      index.nextJobNumber = Math.max(Number(index.nextJobNumber) || 1, (Number(meta.jobNumber) || 0) + 1);
      continue;
    }
    try {
      if (fs.statSync(dir).mtimeMs < strayCutoff) {
        fs.rmSync(dir, { recursive: true, force: true });
        report.strayRemoved += 1;
      } else {
        report.skipped += 1;
      }
    } catch {
      /* leave it */
    }
  }
  report.tempRemoved = removeStaleTemps(historyRunsDir(historyRoot)) + removeStaleTemps(historyRoot, 4);
  const changed = report.rebuilt || report.dropped || report.adopted;
  if (changed) {
    index.runs = kept.sort((x, y) => Number(y.startedAt || 0) - Number(x.startedAt || 0));
    saveIndex(historyRoot, index);
  }
  return report;
}

/**
 * Newest top-level Bootstrap run that is no longer running, for rebuilding Step 6 state after a
 * container replacement when /workspace/runs (the working directory) is gone.
 * Returns sanitized logs/events/result exactly as persisted.
 */
export function loadLatestFinishedBootstrapRun(historyRoot) {
  const index = loadIndex(historyRoot);
  const candidates = (index.runs || [])
    .filter((r) => (r.kind || 'bootstrap') === 'bootstrap' && !r.parentRunId && TERMINAL_STATUSES.has(r.status))
    .sort((a, b) => Number(b.startedAt || 0) - Number(a.startedAt || 0));
  for (const candidate of candidates) {
    const detail = getHistoryRun(historyRoot, candidate.runId);
    if (!detail?.metadata) continue;
    const meta = detail.metadata;
    const result = detail.result && typeof detail.result === 'object' ? detail.result : null;
    return {
      runId: candidate.runId,
      meta: {
        runId: candidate.runId,
        status: meta.status,
        mode: meta.mode || 'bootstrap',
        startedAt: meta.startedAt || null,
        finishedAt: meta.finishedAt || null,
        fingerprintDigest: meta.fingerprintDigest || null,
        selectedComponents: meta.selectedComponents || [],
        selectedComponentApps: meta.selectedComponentApps || [],
        environment: meta.environment || '',
        title: meta.title || ''
      },
      logs: detail.logs || '',
      events: detail.events || '',
      // The metadata status is authoritative (a reconciled run reads "interrupted" even if an
      // older result.json said otherwise).
      result: {
        ...(result || { exitCode: meta.exitCode ?? null }),
        status: meta.status,
        runId: result?.runId || candidate.runId,
        mode: result?.mode || meta.mode || 'bootstrap',
        fingerprintDigest: result?.fingerprintDigest ?? meta.fingerprintDigest ?? null
      }
    };
  }
  return null;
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
    historyRoot,
    ...(recoveryByRoot.get(historyRoot)
      ? (() => {
        const rec = recoveryByRoot.get(historyRoot);
        return {
          notice: `Run History index was ${rec.reason === 'index-missing' ? 'missing' : 'unreadable'} `
            + `and was rebuilt from ${rec.recovered} saved run(s)`
            + `${rec.skipped ? `; ${rec.skipped} unreadable run folder(s) were skipped` : ''}.`
        };
      })()
      : {})
  };
}

export function getHistoryRun(historyRoot, runId) {
  if (!isSafeRunId(runId)) return null;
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
