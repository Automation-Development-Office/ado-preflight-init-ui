/**
 * Install AAP — duplicate Bootstrap/install protection scoped to cluster + namespace.
 * Complements the process-wide bootstrapRunning flag with a scope key so a second
 * Install AAP against the same target is refused while one is in flight.
 */

import { createCleanupOperationId } from './aapInstallCleanupLock.mjs';

/**
 * Stable scope for Install AAP runs.
 */
export function buildInstallOperationKey({ apiHost = '', namespace = '' } = {}) {
  return [
    String(apiHost || '').trim().replace(/\/+$/, ''),
    String(namespace || '').trim()
  ].join('::');
}

/**
 * Whether the preflight payload is an OpenShift Install AAP operation.
 */
export function isInstallAapOpenShiftPayload(payload = {}) {
  const pre = payload?.pre_installs || {};
  if (pre.install_aap !== true && pre.install_aap !== 'true') return false;
  const target = String(pre.aap?.install_target || payload?.component_config?.aap?.install_target || 'openshift')
    .trim()
    .toLowerCase();
  return target !== 'rhel';
}

/**
 * Extract install scope from a normalized/preflight payload.
 */
export function resolveInstallAapScope(payload = {}) {
  const apiHost = String(
    payload?.openshift?.api_host
    || payload?.component_config?.aap?.openshift_api_host
    || ''
  ).trim();
  const namespace = String(payload?.component_config?.aap?.namespace || '').trim();
  return {
    apiHost,
    namespace,
    key: buildInstallOperationKey({ apiHost, namespace }),
    isInstallAap: isInstallAapOpenShiftPayload(payload)
  };
}

/**
 * In-memory Install AAP scope lock (one Preflight server process).
 */
export class AapInstallOperationStore {
  constructor() {
    /** @type {Map<string, object>} */
    this.byKey = new Map();
  }

  get(key) {
    return this.byKey.get(String(key || '')) || null;
  }

  /**
   * @returns {{ started: boolean, blocked: boolean, operation: object|null, reason: string }}
   */
  begin({ key, operationId, apiHost, namespace, runId = null }) {
    const existing = this.get(key);
    if (existing?.status === 'running') {
      return {
        started: false,
        blocked: true,
        operation: existing,
        reason:
          `Install AAP already running for ${existing.namespace || namespace} `
          + `on ${existing.apiHost || apiHost}. Wait until it finishes or fails.`
      };
    }
    const operation = {
      key,
      operationId: operationId || createCleanupOperationId(),
      apiHost,
      namespace,
      runId: runId || null,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null
    };
    this.byKey.set(key, operation);
    return { started: true, blocked: false, operation, reason: '' };
  }

  complete(key, { status = 'complete', runId = null } = {}) {
    const op = this.get(key);
    if (!op) return null;
    op.status = status;
    op.finishedAt = new Date().toISOString();
    if (runId) op.runId = runId;
    this.byKey.set(key, op);
    return op;
  }

  /**
   * Clear running lock for a scope (call when Bootstrap process exits).
   */
  release(key) {
    const op = this.get(key);
    if (!op) return;
    if (op.status === 'running') {
      op.status = 'interrupted';
      op.finishedAt = new Date().toISOString();
      this.byKey.set(key, op);
    }
  }
}

/**
 * Client-side: block a second Install click for the same scope while running.
 */
export function assessDuplicateInstallStart({
  bootstrapStatus = 'idle',
  deployStatus = 'idle',
  playbookExecutionStatus = 'idle',
  lastBootstrapResult = null,
  activeScopeKey = '',
  requestedScopeKey = ''
} = {}) {
  const submitted = String(lastBootstrapResult?.status || '').trim();
  const busy = bootstrapStatus === 'running'
    || deployStatus === 'running'
    || playbookExecutionStatus === 'running'
    || submitted === 'running';
  if (!busy) {
    return { blocked: false, reason: '' };
  }
  if (
    activeScopeKey
    && requestedScopeKey
    && activeScopeKey === requestedScopeKey
  ) {
    return {
      blocked: true,
      reason:
        'Install AAP is already running for this cluster and namespace. '
        + 'Wait until it finishes or fails before starting another.'
    };
  }
  if (busy) {
    return {
      blocked: true,
      reason:
        'A Bootstrap / Install run is already in progress in this Preflight pod.'
    };
  }
  return { blocked: false, reason: '' };
}
