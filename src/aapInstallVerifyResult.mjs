/**
 * Format kubernetes.core AAP post-install verification JSON for Bootstrap Console.
 * Route URL must come from the live result — never invent hostnames.
 */

export const AAP_VERIFY_OVERALL = Object.freeze({
  installing: 'installing',
  ready: 'ready',
  partial: 'partial',
  failed: 'failed',
  verification_unavailable: 'verification_unavailable'
});

export function normalizeAapInstallVerifyResult(raw = {}) {
  const overall = String(raw.overall_status || AAP_VERIFY_OVERALL.verification_unavailable);
  const route = raw.route && typeof raw.route === 'object' ? raw.route : {};
  const url = String(route.url || '').trim();
  return {
    schema_version: raw.schema_version || 1,
    verified_at: raw.verified_at || '',
    overall_status: overall,
    cluster: raw.cluster || {},
    platform: raw.platform || {},
    postgresql: raw.postgresql || {},
    redis: raw.redis || {},
    gateway: raw.gateway || {},
    controller: raw.controller || {},
    hub: raw.hub || {},
    eda: raw.eda || {},
    route: {
      name: route.name || '',
      host: route.host || '',
      url,
      admitted: route.admitted === true,
      backend_ready: route.backend_ready === true,
      http_status: route.http_status ?? null,
      healthy: route.healthy === true
    },
    blockers: Array.isArray(raw.blockers) ? raw.blockers : [],
    notes: Array.isArray(raw.notes) ? raw.notes : [],
    events: Array.isArray(raw.events) ? raw.events : [],
    attempt: raw.attempt || 0,
    max_attempts: raw.max_attempts || 0,
    terminal: raw.terminal === true,
    engine: raw.engine || 'kubernetes.core'
  };
}

export function aapVerifyOverallLabel(status) {
  switch (String(status || '')) {
    case AAP_VERIFY_OVERALL.ready:
      return 'Ready';
    case AAP_VERIFY_OVERALL.installing:
      return 'Installing';
    case AAP_VERIFY_OVERALL.partial:
      return 'Partial';
    case AAP_VERIFY_OVERALL.failed:
      return 'Failed';
    case AAP_VERIFY_OVERALL.verification_unavailable:
      return 'Verification unavailable';
    default:
      return String(status || 'Unknown');
  }
}

/**
 * Rows for the AAP Installation Results panel.
 */
export function buildAapInstallVerifyDisplayRows(resultInput = {}) {
  const r = normalizeAapInstallVerifyResult(resultInput);
  const edaSelected = r.eda?.selected === true;
  return {
    title: 'AAP Installation Results',
    overall: r.overall_status,
    overallLabel: aapVerifyOverallLabel(r.overall_status),
    subtitle: [
      r.cluster?.api_host || '',
      r.cluster?.namespace || '',
      r.cluster?.deployment_version || ''
    ].filter(Boolean).join(' · '),
    verifiedAt: r.verified_at,
    rows: [
      { label: 'Platform CR', value: r.platform?.status || '—' },
      {
        label: 'PostgreSQL',
        value: r.postgresql?.status
          || [
            r.postgresql?.ready ? 'Ready' : 'Not ready',
            r.postgresql?.storage_class,
            r.postgresql?.pvc_size
          ].filter(Boolean).join(' · ')
      },
      { label: 'Gateway', value: r.gateway?.status || '—' },
      {
        label: 'Controller',
        value: r.controller?.selected === false
          ? 'Disabled by configuration'
          : (r.controller?.status || '—')
      },
      {
        label: 'Automation Hub',
        value: r.hub?.selected === false
          ? 'Disabled by configuration'
          : (r.hub?.status || '—')
      },
      {
        label: 'EDA',
        value: edaSelected
          ? (r.eda?.status || '—')
          : 'Disabled by configuration'
      }
    ],
    access: {
      label: 'Platform Gateway',
      url: r.route.url,
      clickable: Boolean(r.route.url) && (r.route.healthy || r.overall_status === AAP_VERIFY_OVERALL.ready),
      availableButUnhealthy: Boolean(r.route.url) && !r.route.healthy
        && r.overall_status !== AAP_VERIFY_OVERALL.ready,
      httpStatus: r.route.http_status,
      backendReady: r.route.backend_ready
    },
    blockers: r.blockers,
    notes: r.notes,
    failureTask: r.platform?.failure_task || '',
    engine: r.engine,
    attempt: r.attempt,
    maxAttempts: r.max_attempts,
    terminal: r.terminal
  };
}

/**
 * Preserve active verify polling across draft edits (run isolation).
 */
export function shouldKeepAapVerifyPolling({
  bootstrapStatus = '',
  activeRunId = null,
  verifyRunId = null,
  draftChanged = false
} = {}) {
  if (bootstrapStatus === 'running') return true;
  if (activeRunId && verifyRunId && String(activeRunId) === String(verifyRunId)) {
    return true;
  }
  if (draftChanged && bootstrapStatus === 'running') return true;
  return false;
}
