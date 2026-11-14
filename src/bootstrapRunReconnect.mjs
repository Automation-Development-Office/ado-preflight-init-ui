/**
 * Browser-safe Bootstrap reconnect helpers (no node:fs).
 * Disk persistence lives in bootstrapRunStore.mjs (server only).
 */

export const DISCONNECT_KIND = Object.freeze({
  browser_disconnected: 'browser_disconnected',
  server_restarted: 'server_restarted',
  ansible_failed: 'ansible_failed',
  run_interrupted: 'run_interrupted',
  still_running: 'still_running',
  complete: 'complete'
});

/**
 * Decide how to present reconnect after tab switch / refresh / server bounce.
 */
export function classifyReconnect({
  apiStatus = 'idle',
  apiRunning = false,
  persistedStatus = null,
  uiHadRunning = false,
  hasPersistedLogs = false
} = {}) {
  if (apiRunning || apiStatus === 'running' || apiStatus === 202) {
    return {
      kind: DISCONNECT_KIND.still_running,
      uiStatus: 'running',
      preserveUiLogs: true,
      message: 'Reconnected to active Bootstrap run.'
    };
  }
  if (apiStatus === 'complete' || persistedStatus === 'complete') {
    return {
      kind: DISCONNECT_KIND.complete,
      uiStatus: 'complete',
      preserveUiLogs: true,
      message: ''
    };
  }
  if (apiStatus === 'failed' || persistedStatus === 'failed') {
    return {
      kind: DISCONNECT_KIND.ansible_failed,
      uiStatus: 'failed',
      preserveUiLogs: true,
      message: ''
    };
  }
  if (
    persistedStatus === 'interrupted'
    || (uiHadRunning && !apiRunning && (hasPersistedLogs || persistedStatus))
  ) {
    return {
      kind: DISCONNECT_KIND.server_restarted,
      uiStatus: 'interrupted',
      preserveUiLogs: true,
      message:
        'Interrupted — server run state was restored from disk after a Preflight restart. '
        + 'Earlier Ansible output (if any) is preserved below.'
    };
  }
  if (uiHadRunning && !apiRunning) {
    return {
      kind: DISCONNECT_KIND.run_interrupted,
      uiStatus: 'interrupted',
      preserveUiLogs: true,
      message:
        'Interrupted — no active server run. Preserving local logs; Bootstrap was not cancelled by switching tabs.'
    };
  }
  return {
    kind: DISCONNECT_KIND.browser_disconnected,
    uiStatus: 'idle',
    preserveUiLogs: true,
    message: ''
  };
}

/**
 * Merge interrupt notice into existing logs — never replace Ansible output with only the notice.
 */
export function appendInterruptNotice(existingLog = '', notice = '') {
  const raw = String(existingLog || '');
  const note = String(notice || '').trim();
  if (!note) return raw;
  if (!raw.trim()) return note;
  if (raw.includes(note)) return raw;
  return `${raw.trimEnd()}\n\n${note}\n`;
}

/**
 * While Bootstrap is running, an empty /api/logs response must not wipe prior output.
 */
export function mergeLiveBootstrapPreview(prev, nextText) {
  const text = String(nextText || '');
  if (text.trim()) return text;
  const prior = String(prev || '');
  if (
    prior.trim()
    && !/^Running[….…]/.test(prior.trim())
    && !prior.startsWith('Click "Run Bootstrap"')
  ) {
    return prior;
  }
  return 'Running… (waiting for Ansible output)';
}
