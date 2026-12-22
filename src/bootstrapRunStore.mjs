/**
 * Persist Bootstrap run state under /workspace/runs so Preflight restarts
 * do not erase logs, events, runId, or results.
 *
 * Browser is a viewer — closing a tab must not cancel the job.
 * Server restart may kill Ansible, but history must survive.
 */

import fs from 'node:fs';
import path from 'node:path';

export const RUN_STORE_DIRNAME = 'runs';
export const CURRENT_POINTER = 'current.json';

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function runsRoot(workRoot) {
  return path.join(workRoot, RUN_STORE_DIRNAME);
}

export function runDir(workRoot, runId) {
  return path.join(runsRoot(workRoot), String(runId || 'unknown'));
}

function writeJson(filePath, value) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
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
  fs.writeFileSync(filePath, String(text || ''));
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
 * Begin or refresh a run directory. Never stores secrets in meta.
 */
export function readCurrentRunPointer(workRoot) {
  return readJson(path.join(runsRoot(workRoot), CURRENT_POINTER), null);
}

export function persistCurrentRunPointer(workRoot, runId) {
  if (!runId) return;
  writeJson(path.join(runsRoot(workRoot), CURRENT_POINTER), { runId, updatedAt: Date.now() });
}

export function persistRunStart(workRoot, snapshot = {}) {
  const runId = snapshot.runId || `run-${Date.now().toString(36)}`;
  const dir = runDir(workRoot, runId);
  ensureDir(dir);
  const meta = {
    runId,
    status: 'running',
    mode: snapshot.mode || 'bootstrap',
    startedAt: snapshot.startedAt || Date.now(),
    fingerprintDigest: snapshot.fingerprintDigest || null,
    fingerprintKind: snapshot.fingerprintKind || null,
    fingerprint: snapshot.fingerprint || null,
    selectedComponents: snapshot.selectedComponents || [],
    selectedComponentApps: snapshot.selectedComponentApps || [],
    environment: snapshot.environment || '',
    preflightWritten: snapshot.preflightWritten === true,
    updatedAt: Date.now(),
    serverPid: process.pid
  };
  writeJson(path.join(dir, 'meta.json'), meta);
  writeJson(path.join(runsRoot(workRoot), CURRENT_POINTER), { runId, updatedAt: Date.now() });
  return { runId, dir, meta };
}

export function persistRunBuffers(workRoot, runId, { logs = '', events = '' } = {}) {
  if (!runId) return;
  const dir = runDir(workRoot, runId);
  ensureDir(dir);
  writeText(path.join(dir, 'logs.txt'), logs);
  writeText(path.join(dir, 'events.txt'), events);
  const meta = readJson(path.join(dir, 'meta.json'), { runId });
  meta.updatedAt = Date.now();
  meta.logBytes = String(logs || '').length;
  meta.eventBytes = String(events || '').length;
  writeJson(path.join(dir, 'meta.json'), meta);
  writeJson(path.join(runsRoot(workRoot), CURRENT_POINTER), { runId, updatedAt: Date.now() });
}

export function persistRunResult(workRoot, runId, result = {}) {
  if (!runId) return;
  const dir = runDir(workRoot, runId);
  ensureDir(dir);
  const safe = { ...result };
  // Never persist credential values if somehow present.
  delete safe.gitToken;
  delete safe.vault_password;
  delete safe.oauth_token;
  delete safe.generationIdentity;
  writeJson(path.join(dir, 'result.json'), safe);
  const meta = readJson(path.join(dir, 'meta.json'), { runId });
  meta.status = safe.status || meta.status || 'complete';
  meta.finishedAt = Date.now();
  meta.updatedAt = Date.now();
  meta.exitCode = safe.exitCode;
  writeJson(path.join(dir, 'meta.json'), meta);
  writeJson(path.join(runsRoot(workRoot), CURRENT_POINTER), { runId, updatedAt: Date.now() });
}

/**
 * Load the current (or requested) run from disk.
 * If meta says running but this process did not start it, mark orphaned/interrupted.
 */
export function loadPersistedRun(workRoot, { runId = null, markOrphanInterrupted = true } = {}) {
  const pointer = readJson(path.join(runsRoot(workRoot), CURRENT_POINTER), null);
  const id = runId || pointer?.runId;
  if (!id) return null;
  const dir = runDir(workRoot, id);
  if (!fs.existsSync(dir)) return null;
  const meta = readJson(path.join(dir, 'meta.json'), null);
  if (!meta) return null;
  const logs = readText(path.join(dir, 'logs.txt'));
  const events = readText(path.join(dir, 'events.txt'));
  let result = readJson(path.join(dir, 'result.json'), null);

  let status = meta.status || result?.status || 'idle';
  let orphaned = false;
  if (status === 'running' && markOrphanInterrupted) {
    // A new server process cannot own a prior "running" job.
    orphaned = true;
    status = 'interrupted';
    const message =
      'Interrupted — Preflight server restarted while Bootstrap was running. '
      + 'Ansible may have been killed mid-run. Logs below are the last persisted output. '
      + 'Do not assume no changes occurred.';
    if (!result) {
      result = {
        status: 'interrupted',
        exitCode: null,
        error: message,
        runId: id,
        fingerprintDigest: meta.fingerprintDigest || null,
        mode: meta.mode || 'bootstrap',
        startedAt: meta.startedAt || null,
        orphanedAfterRestart: true
      };
      persistRunResult(workRoot, id, result);
    } else if (result.status === 'running') {
      result = { ...result, status: 'interrupted', error: message, orphanedAfterRestart: true };
      persistRunResult(workRoot, id, result);
    }
    meta.status = 'interrupted';
    writeJson(path.join(dir, 'meta.json'), { ...meta, status: 'interrupted', updatedAt: Date.now() });
  }

  return {
    runId: id,
    dir,
    meta: { ...meta, status },
    logs,
    events,
    result,
    orphaned
  };
}

export {
  DISCONNECT_KIND,
  classifyReconnect,
  appendInterruptNotice,
  mergeLiveBootstrapPreview
} from './bootstrapRunReconnect.mjs';
