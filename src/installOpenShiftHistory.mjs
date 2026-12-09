/**
 * Sanitized Run History records for Install OpenShift.
 * Never includes kubeconfig, kubeadmin password, pull secret, or SSH keys.
 */

import { sanitizeInstallLogChunk } from './installIsoRedact.mjs';

const text = (value) => String(value ?? '').trim();

/**
 * Build a history-safe snapshot for historyStartRun / historyFinishRun.
 */
export function buildInstallHistoryStart({
  installationId = '',
  clusterName = '',
  release = '',
  fingerprint = '',
  startedAt = Date.now()
} = {}) {
  const runId = text(installationId) || `iso-${Date.now().toString(36)}`;
  return {
    runId,
    kind: 'install-openshift',
    mode: 'install-openshift',
    title: clusterName
      ? `Install OpenShift — ${clusterName}`
      : 'Install OpenShift',
    environment: text(clusterName),
    fingerprintDigest: text(fingerprint).slice(0, 64) || null,
    startedAt,
    label: clusterName
      ? `Install OpenShift — ${clusterName}`
      : 'Install OpenShift',
    // No config blob: installation secrets must not enter shared history.
    config: {
      operation: 'install-openshift',
      clusterName: text(clusterName).slice(0, 80),
      release: text(release).slice(0, 40),
      method: 'agent-based-installer'
    }
  };
}

export function buildInstallHistoryFinish({
  status = 'complete',
  job = null,
  logs = ''
} = {}) {
  const safeLogs = sanitizeInstallLogChunk(String(logs || '')).slice(-200_000);
  const monitor = job?.monitor?.status || 'idle';
  const verify = job?.verification?.status || 'idle';
  return {
    status,
    logs: safeLogs,
    events: '',
    result: {
      status,
      operation: 'install-openshift',
      installationId: job?.installationId || '',
      clusterName: job?.clusterName || '',
      release: job?.release || '',
      isoReady: Boolean(job?.iso?.ready),
      isoBytes: job?.iso?.bytes || null,
      monitorStatus: monitor,
      verificationStatus: verify,
      // Never attach artifact paths or secret material.
      artifacts: {
        iso: Boolean(job?.iso?.ready),
        kubeconfig: monitor === 'complete',
        kubeadminPassword: monitor === 'complete'
      }
    },
    config: null
  };
}
