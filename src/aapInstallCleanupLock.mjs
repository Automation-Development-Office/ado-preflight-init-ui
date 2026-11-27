/**
 * Install AAP Clean Reinstall — cleanup operation locking / idempotency helpers.
 * Prevents double-click and duplicate API requests from starting a second deletion.
 */

/**
 * Stable scope key for in-flight + completed cleanup operations.
 * @param {{ apiHost?: string, namespace?: string, planDigest?: string }} parts
 */
export function buildCleanupOperationKey({ apiHost = '', namespace = '', planDigest = '' } = {}) {
  return [
    String(apiHost || '').trim().replace(/\/+$/, ''),
    String(namespace || '').trim(),
    String(planDigest || '').trim()
  ].join('::');
}

/**
 * Client/server operation id (not a secret).
 */
export function createCleanupOperationId(now = Date.now()) {
  const rand = Math.random().toString(36).slice(2, 10);
  return `aap-cleanup-${now.toString(36)}-${rand}`;
}

/**
 * Classify a single DELETE HTTP response without treating 404 as this-op success.
 * @returns {'deleted'|'already_gone'|'forbidden'|'error'}
 */
export function classifyCleanupDeleteStatus(statusCode) {
  const code = Number(statusCode) || 0;
  if (code === 404) return 'already_gone';
  if (code === 401 || code === 403) return 'forbidden';
  if (code >= 200 && code < 300) return 'deleted';
  return 'error';
}

/**
 * Whether a second request should reuse an existing operation instead of deleting.
 */
export function shouldReuseCleanupOperation(existing, { operationId = '', idempotencyKey = '' } = {}) {
  if (!existing) return false;
  if (idempotencyKey && existing.idempotencyKey && idempotencyKey === existing.idempotencyKey) {
    return true;
  }
  if (operationId && existing.operationId && operationId === existing.operationId) {
    return true;
  }
  // Same scope still running — never start a parallel delete.
  if (existing.status === 'running') return true;
  return false;
}

/**
 * Summarize deleted vs already-gone for operator display.
 */
export function summarizeCleanupResourceResults({ deleted = [], failed = [] } = {}) {
  const removedByThisOp = deleted.filter((d) => !d.alreadyGone);
  const alreadyGone = deleted.filter((d) => d.alreadyGone);
  return {
    removedByThisOp,
    alreadyGone,
    failed: Array.isArray(failed) ? failed : [],
    removedCount: removedByThisOp.length,
    alreadyGoneCount: alreadyGone.length,
    failedCount: Array.isArray(failed) ? failed.length : 0
  };
}

/**
 * In-memory cleanup operation store (process-local; one Preflight server).
 */
export class AapCleanupOperationStore {
  constructor() {
    /** @type {Map<string, object>} */
    this.byKey = new Map();
  }

  get(key) {
    return this.byKey.get(String(key || '')) || null;
  }

  /**
   * Begin a new operation or return an existing reusable one.
   * @returns {{ started: boolean, operation: object }}
   */
  begin({
    key,
    operationId,
    idempotencyKey,
    apiHost,
    namespace,
    planDigest
  }) {
    const existing = this.get(key);
    if (existing && shouldReuseCleanupOperation(existing, { operationId, idempotencyKey })) {
      return { started: false, operation: existing };
    }
    // Completed different attempt for same scope — allow a new explicit run only
    // when caller supplies a new idempotency key (UI generates per click).
    if (existing?.status === 'running') {
      return { started: false, operation: existing };
    }
    const operation = {
      key,
      operationId: operationId || createCleanupOperationId(),
      idempotencyKey: idempotencyKey || operationId || createCleanupOperationId(),
      apiHost,
      namespace,
      planDigest,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      result: null,
      error: null
    };
    this.byKey.set(key, operation);
    return { started: true, operation };
  }

  complete(key, result) {
    const op = this.get(key);
    if (!op) return null;
    op.status = result?.cleanupVerified ? 'verified' : 'failed';
    op.finishedAt = new Date().toISOString();
    op.result = result;
    op.error = result?.error || null;
    this.byKey.set(key, op);
    return op;
  }

  fail(key, error, result = null) {
    const op = this.get(key);
    if (!op) return null;
    op.status = 'failed';
    op.finishedAt = new Date().toISOString();
    op.error = error;
    op.result = result;
    this.byKey.set(key, op);
    return op;
  }
}

/**
 * Client-side guard: only the first click while in-flight may proceed.
 */
export function beginClientCleanupLock(lockRef) {
  if (!lockRef || typeof lockRef !== 'object') {
    return { acquired: true, operationId: createCleanupOperationId() };
  }
  if (lockRef.current?.inFlight) {
    return { acquired: false, operationId: lockRef.current.operationId || null };
  }
  const operationId = createCleanupOperationId();
  lockRef.current = { inFlight: true, operationId };
  return { acquired: true, operationId };
}

export function endClientCleanupLock(lockRef) {
  if (!lockRef || typeof lockRef !== 'object') return;
  if (lockRef.current) lockRef.current.inFlight = false;
}

/**
 * Format a short console/history line for cleanup outcomes (no secrets).
 */
export function formatCleanupOperationHistoryLine(operation = {}, result = {}) {
  const ns = operation.namespace || result.namespace || '(unknown)';
  const api = operation.apiHost || '';
  const summary = summarizeCleanupResourceResults(result);
  const status = result.cleanupVerified
    ? 'verified'
    : (result.alreadyClear ? 'already-clear' : (result.inProgress ? 'running' : 'failed'));
  return [
    `Install AAP cleanup [${status}] ns=${ns}`,
    api ? `api=${api}` : null,
    operation.operationId ? `op=${operation.operationId}` : null,
    `removed=${summary.removedCount}`,
    `alreadyGone=${summary.alreadyGoneCount}`,
    `failed=${summary.failedCount}`,
    result.cleanupVerified ? 'Cleanup verified — ready for Fresh Install.' : null,
    result.alreadyClear && !result.cleanupVerified
      ? 'Resources missing from plan — Refresh Discovery; no deletion started.'
      : null
  ].filter(Boolean).join(' · ');
}
