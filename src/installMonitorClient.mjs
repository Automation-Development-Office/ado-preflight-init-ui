/**
 * Pure helpers for OpenShift installation status polling and bounded log buffers.
 * Keeps high-frequency monitor state out of App.jsx.
 */

import { CLIENT_MONITOR_LOG } from './installMonitorCatalog.mjs';

/** True while generation, monitoring, or verification needs browser polling. */
export function shouldContinueInstallPoll(job) {
  if (!job || job.ok === false) return false;
  if (job.state === 'generating') return true;
  if (job.monitor?.active) return true;
  if (job.verification?.status === 'running') return true;
  return false;
}

/**
 * Lifecycle fingerprint for App snapshot equality — excludes elapsedMs and log bodies.
 */
export function installLifecycleKey(job, extras = {}) {
  if (!job) return `none|${extras.error || ''}|${extras.primaryPhase || ''}|${extras.downloadInitiated ? 1 : 0}`;
  const mon = job.monitor || {};
  const ver = job.verification || {};
  return [
    job.installationId || '',
    job.state || '',
    job.updatedAt || '',
    mon.status || '',
    mon.active ? '1' : '0',
    mon.stage || '',
    mon.bootstrapComplete ? '1' : '0',
    mon.finishedAt || '',
    mon.stoppedAt || '',
    ver.status || '',
    extras.error || '',
    extras.primaryPhase || '',
    extras.downloadInitiated ? '1' : '0',
    extras.busy || ''
  ].join('|');
}

/** Strip heavy log fields before publishing a lifecycle snapshot to App. */
export function stripJobLogsForSnapshot(job) {
  if (!job || typeof job !== 'object') return job;
  const next = { ...job, logTail: '' };
  if (job.monitor && typeof job.monitor === 'object') {
    const { logTail: _omit, ...monitorRest } = job.monitor;
    next.monitor = { ...monitorRest, logTail: '' };
  }
  return next;
}

/**
 * Append chunk into a rolling string buffer. Returns { text, omittedBytes }.
 */
export function appendBoundedLog(previousText, chunk, {
  maxBytes = CLIENT_MONITOR_LOG.maxBytes
} = {}) {
  const prev = String(previousText || '');
  const add = String(chunk || '');
  if (!add) return { text: prev, omittedBytes: 0 };
  let text = prev + add;
  let omittedBytes = 0;
  if (text.length > maxBytes) {
    omittedBytes = text.length - maxBytes;
    text = text.slice(-maxBytes);
    // Prefer cutting on a newline so the first visible line is intact.
    const nl = text.indexOf('\n');
    if (nl > 0 && nl < 200) {
      omittedBytes += nl + 1;
      text = text.slice(nl + 1);
    }
  }
  return { text, omittedBytes };
}

/** Bound rendered line list for the installation terminal. */
export function boundRenderedLines(text, {
  maxLines = CLIENT_MONITOR_LOG.maxRenderedLines
} = {}) {
  const all = String(text || '').split('\n');
  if (all.length <= maxLines) {
    return { lines: all, omittedLines: 0 };
  }
  const omittedLines = all.length - maxLines;
  return { lines: all.slice(-maxLines), omittedLines };
}

export function parseInstallLogCursor(raw) {
  const text = String(raw || '').trim();
  if (!text) return { epoch: 0, generation: 0, monitor: 0 };
  const parts = text.split(':');
  if (parts.length === 3 && parts.every((p) => /^\d+$/.test(p))) {
    return {
      epoch: Number(parts[0]),
      generation: Number(parts[1]),
      monitor: Number(parts[2])
    };
  }
  return { epoch: 0, generation: 0, monitor: 0, invalid: true };
}

export function formatInstallLogCursor({ epoch = 0, generation = 0, monitor = 0 } = {}) {
  return `${Number(epoch) || 0}:${Number(generation) || 0}:${Number(monitor) || 0}`;
}

export function nextPollDelayMs(failureStreak = 0, {
  baseMs = CLIENT_MONITOR_LOG.pollIntervalMs,
  maxMs = CLIENT_MONITOR_LOG.pollBackoffMaxMs
} = {}) {
  const streak = Math.max(0, Number(failureStreak) || 0);
  if (streak <= 0) return baseMs;
  return Math.min(maxMs, baseMs * (2 ** Math.min(streak, 4)));
}
