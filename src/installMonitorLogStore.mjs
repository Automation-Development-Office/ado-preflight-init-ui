/**
 * Module store for installation console logs.
 * InstallIsoConsole publishes; InstallMonitorTerminal subscribes via useSyncExternalStore.
 * Updates never flow through App.jsx React state.
 */

import { appendBoundedLog } from './installMonitorClient.mjs';
import { CLIENT_MONITOR_LOG } from './installMonitorCatalog.mjs';

const listeners = new Set();

const emptyState = () => ({
  installationId: '',
  text: '',
  cursor: '0:0:0',
  omittedBytes: 0,
  truncatedView: false,
  updatedAt: 0,
  startedAt: null,
  monitorActive: false,
  monitorStatus: 'idle',
  stage: null,
  command: null
});

let state = emptyState();

function emit() {
  for (const listener of listeners) {
    try { listener(); } catch { /* ignore subscriber errors */ }
  }
}

export function getInstallMonitorLogSnapshot() {
  return state;
}

export function subscribeInstallMonitorLog(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetInstallMonitorLog(installationId = '') {
  state = {
    ...emptyState(),
    installationId: String(installationId || ''),
    updatedAt: Date.now()
  };
  emit();
}

export function publishInstallMonitorLifecycle({
  installationId = '',
  startedAt = null,
  monitorActive = false,
  monitorStatus = 'idle',
  stage = null,
  command = null
} = {}) {
  const id = String(installationId || '');
  if (id && state.installationId && state.installationId !== id) {
    state = {
      ...emptyState(),
      installationId: id,
      startedAt,
      monitorActive: Boolean(monitorActive),
      monitorStatus: monitorStatus || 'idle',
      stage: stage || null,
      command: command || null,
      updatedAt: Date.now()
    };
    emit();
    return;
  }
  state = {
    ...state,
    installationId: id || state.installationId,
    startedAt: startedAt ?? state.startedAt,
    monitorActive: Boolean(monitorActive),
    monitorStatus: monitorStatus || state.monitorStatus,
    stage: stage ?? state.stage,
    command: command ?? state.command,
    updatedAt: Date.now()
  };
  emit();
}

/**
 * Apply an incremental log API response into the bounded browser buffer.
 */
export function applyInstallMonitorLogDelta(response, {
  maxBytes = CLIENT_MONITOR_LOG.maxBytes
} = {}) {
  if (!response || response.ok === false) return state;
  const id = String(response.installationId || state.installationId || '');
  if (response.reset || (id && state.installationId && state.installationId !== id)) {
    state = {
      ...emptyState(),
      installationId: id,
      cursor: response.cursor || '0:0:0',
      updatedAt: Date.now()
    };
  }
  const chunk = String(response.chunk || '');
  if (chunk) {
    const merged = appendBoundedLog(state.text, chunk, { maxBytes });
    state = {
      ...state,
      installationId: id || state.installationId,
      text: merged.text,
      omittedBytes: state.omittedBytes + merged.omittedBytes,
      truncatedView: state.truncatedView || merged.omittedBytes > 0 || Boolean(response.truncated),
      cursor: response.cursor || state.cursor,
      updatedAt: Date.now()
    };
  } else if (response.cursor) {
    state = {
      ...state,
      installationId: id || state.installationId,
      cursor: response.cursor,
      updatedAt: Date.now()
    };
  }
  emit();
  return state;
}

/** Test helper */
export function _resetInstallMonitorLogStoreForTests() {
  state = emptyState();
  listeners.clear();
}
