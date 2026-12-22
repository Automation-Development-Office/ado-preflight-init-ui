/**
 * Bootstrap run-state helpers for Preflight Init Step 6.
 * Configuration identity, empty-payload rejection, UI status reconcile,
 * and debug Preflight JSON viewer messaging.
 *
 * The structural fingerprint never includes credential values. The public
 * digest hashes that non-secret fingerprint. Server-side generation identity
 * is a keyed HMAC held only in memory.
 * Never write credential values to logs or status messages.
 */

import {
  bootstrapExecutionFingerprint,
  bootstrapExecutionFingerprintDigest
} from './bootstrapConfigIdentity.mjs';
import { payloadHasEnabledAapConfigurationWork } from './runPlan.mjs';
import { isStandaloneRun } from './standaloneRun.mjs';

export const BOOTSTRAP_STATUS = Object.freeze({
  idle: 'idle',
  running: 'running',
  complete: 'complete',
  failed: 'failed',
  /** Admission / prerequisite rejection — never a playbook failure or fabricated exit code. */
  blocked: 'blocked',
  interrupted: 'interrupted'
});

/** Default stall warning threshold while backend still reports running. */
export const DEFAULT_STALL_WARN_MS = 120_000;

/**
 * Stable non-secret Bootstrap fingerprint (execution-relevant form identity).
 */
export function nonSecretConfigurationFingerprint(data = {}) {
  return bootstrapExecutionFingerprint(data || {});
}

/**
 * Public configuration digest for Step 5 / Step 6 / backend correlation.
 * Hashes the non-secret structural fingerprint. Secret changes are enforced
 * by the server HMAC, not by this digest.
 */
export function configurationFingerprintDigest(data = {}) {
  return bootstrapExecutionFingerprintDigest(data || {});
}

export function newBootstrapRunId() {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `run-${ts}-${rand}`;
}

/**
 * Reject Bootstrap when the body is empty or has no actionable configuration.
 * Hub/standalone-tabs-only runs may have empty components — those are allowed when flagged.
 * Focused Configure AAP work (Hub, Galaxy, auth, license, …) is recognized via the same
 * ACTION_DEFS the run planner uses — not via a Hub-only exception.
 */
export function emptyBootstrapPayloadRejection(rawBody, normalized = null) {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const data = normalized && typeof normalized === 'object' ? normalized : body;
  const keys = Object.keys(body).filter((k) => body[k] !== undefined && body[k] !== null);
  if (keys.length === 0) {
    return {
      error:
        'Bootstrap payload is empty ({}). Complete Steps 1–5 and submit the validated '
        + 'configuration. An empty body is never passed to Ansible.'
    };
  }

  const standalone = isStandaloneRun(data);
  const components = Array.isArray(data.components) ? data.components.filter(Boolean) : [];
  const platforms = Array.isArray(data.platform) ? data.platform.filter(Boolean) : [];
  const apps = data.component_apps && typeof data.component_apps === 'object'
    ? Object.values(data.component_apps).flatMap((v) => (Array.isArray(v) ? v : []))
    : [];
  const hasComponentWork = components.length > 0 || platforms.length > 0 || apps.length > 0;
  const hasInstallAap = data?.pre_installs?.install_aap === true
    || data?.aap?.install_aap === true;
  // Same ACTION_DEFS as resolveRunPlan: Hub publish, Galaxy, gateway auth, license, onboard, …
  const hasAapConfigurationWork = payloadHasEnabledAapConfigurationWork(data);
  // Focused run_scope.includeActions is the authoritative request list (e.g. controller_apply /
  // credentials-only). Count it on the submitted body so the gate matches the reviewed plan.
  const scopeIncludes = Array.isArray(body?.run_scope?.includeActions)
    ? body.run_scope.includeActions.filter((id) => typeof id === 'string' && id.trim())
    : [];
  const hasScopedExecutableWork = scopeIncludes.some((id) => (
    id.startsWith('aap.')
    || id.startsWith('component:')
    || id.startsWith('option:')
    || id.startsWith('cluster:')
  ));
  // Legacy: a payload that only carries the Install OpenShift flag is still accepted by the
  // server. The UI no longer offers a Bootstrap run for it (Bootstrap does not install
  // OpenShift; see bootstrapExecutionOwnership.mjs). This check is unchanged.
  const hasInstallOpenShift = data?.pre_installs?.openshift_agent_enabled === true
    || data?.pre_installs?.openshift_agent_flag === true;

  if (
    !standalone
    && !hasComponentWork
    && !hasInstallAap
    && !hasAapConfigurationWork
    && !hasScopedExecutableWork
    && !hasInstallOpenShift
  ) {
    return {
      error:
        'Bootstrap configuration is incomplete: no components, platforms, Install AAP, license attach, or Install OpenShift work selected. '
        + 'Return to Steps 1–5 and select work before Run Bootstrap.'
    };
  }
  return null;
}

/**
 * Snapshot stored on the server when a run is accepted (202). No secrets.
 */
export function buildAcceptedRunSnapshot({
  runId,
  data,
  submittedData = null,
  mode = 'bootstrap',
  startedAt = Date.now()
} = {}) {
  // The browser fingerprints the form it submits. The server normalizes that
  // body (defaults, pruning) before it gets here, so fingerprint the submitted
  // body: the same input the browser used. Fingerprinting the normalized copy
  // made the browser report "Configuration changed" with no edit.
  const fingerprintSource = submittedData && typeof submittedData === 'object'
    ? submittedData
    : data;
  const fingerprint = nonSecretConfigurationFingerprint(fingerprintSource);
  return {
    runId: runId || newBootstrapRunId(),
    status: BOOTSTRAP_STATUS.running,
    mode,
    startedAt,
    fingerprintDigest: configurationFingerprintDigest(fingerprintSource),
    fingerprintKind: 'structural-v1',
    fingerprint,
    selectedComponents: Array.isArray(data?.components) ? [...data.components] : [],
    selectedComponentApps: Array.isArray(data?.selected_component_apps)
      ? [...data.selected_component_apps]
      : [],
    environment: String(data?.environment || ''),
    preflightWritten: false
  };
}

/**
 * Text for the Preflight JSON debug tab when nothing is available.
 * Must not look like Ansible received {}.
 */
export function preflightDebugMissingMessage({ preflightPath = '', runId = '' } = {}) {
  const lines = [
    '# Preflight JSON — written to the bootstrap clone; passed to Ansible as preflight_json.',
    preflightPath ? `# Path: ${preflightPath}` : '# Path: (not set for this run)',
    '# Display is redacted; on-disk file retains secrets needed for vault encrypt.',
    '',
    'No preflight JSON is available for this server session.',
    'This is not evidence that Ansible received {}.',
    'Typical causes: Bootstrap has not been accepted yet, the preflight file was not written,',
    'or the Preflight Init server restarted and cleared in-memory run state.',
    runId ? `Last known run ID (if any): ${runId}` : 'No active run ID on this server.',
    'Re-run Bootstrap after fixing configuration; correlate with run ID and fingerprintDigest.'
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * Reconcile SPA bootstrapStatus with GET /api/bootstrap/result.
 * Empty logs alone never imply failure.
 *
 * Heartbeat uses the fresher of Bootstrap events and Ansible log activity so
 * FAILED - RETRYING loops do not look stalled when /api/events is quiet.
 *
 * @returns {{ status, message, stallWarning }}
 */
export function reconcileBootstrapUiStatus({
  uiStatus = BOOTSTRAP_STATUS.idle,
  apiStatus = BOOTSTRAP_STATUS.idle,
  apiRunning = false,
  lastEventAt = null,
  lastLogAt = null,
  now = Date.now(),
  stallWarnMs = DEFAULT_STALL_WARN_MS,
  lastEventLine = ''
} = {}) {
  const uiRunning = uiStatus === BOOTSTRAP_STATUS.running;
  const serverRunning = apiRunning === true || apiStatus === BOOTSTRAP_STATUS.running
    || apiStatus === 202 || apiStatus === '202';

  if (uiRunning && !serverRunning) {
    return {
      status: BOOTSTRAP_STATUS.interrupted,
      message:
        'Interrupted — server run state lost. The Preflight Init process may have restarted '
        + 'or the previous Bootstrap is no longer trackable. Do not assume no changes occurred; '
        + 'inspect Git/AAP/cluster before re-running.',
      stallWarning: ''
    };
  }

  if (serverRunning || uiRunning) {
    let stallWarning = '';
    const activityAts = [];
    if (lastEventAt != null && Number.isFinite(Number(lastEventAt))) {
      activityAts.push(Number(lastEventAt));
    }
    if (lastLogAt != null && Number.isFinite(Number(lastLogAt))) {
      activityAts.push(Number(lastLogAt));
    }
    if (activityAts.length) {
      const lastActivityAt = Math.max(...activityAts);
      const quietMs = now - lastActivityAt;
      if (quietMs >= stallWarnMs) {
        const quietSec = Math.round(quietMs / 1000);
        const logIsFreshest = lastLogAt != null
          && Number(lastLogAt) >= Number(lastEventAt || 0);
        stallWarning = (
          logIsFreshest || lastEventAt == null
            ? `No new Ansible log activity for ${quietSec}s while the server still reports an active run.`
            : `No new Bootstrap events or Ansible log activity for ${quietSec}s while the server still reports an active run.`
        )
          + (lastEventLine ? ` Last event: ${String(lastEventLine).slice(0, 200)}` : '')
          + ' This may be slow Ansible work — not an automatic failure.';
      }
    }
    return {
      status: BOOTSTRAP_STATUS.running,
      message: '',
      stallWarning
    };
  }

  if (apiStatus === BOOTSTRAP_STATUS.failed || uiStatus === BOOTSTRAP_STATUS.failed) {
    return { status: BOOTSTRAP_STATUS.failed, message: '', stallWarning: '' };
  }
  if (apiStatus === BOOTSTRAP_STATUS.complete || uiStatus === BOOTSTRAP_STATUS.complete) {
    return { status: BOOTSTRAP_STATUS.complete, message: '', stallWarning: '' };
  }
  if (apiStatus === BOOTSTRAP_STATUS.interrupted || uiStatus === BOOTSTRAP_STATUS.interrupted) {
    return { status: BOOTSTRAP_STATUS.interrupted, message: '', stallWarning: '' };
  }
  return { status: BOOTSTRAP_STATUS.idle, message: '', stallWarning: '' };
}

/**
 * Format elapsed time for the running banner.
 */
export function formatElapsedMs(startedAt, now = Date.now()) {
  if (startedAt == null || !Number.isFinite(Number(startedAt))) return '';
  const ms = Math.max(0, now - Number(startedAt));
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m <= 0) return `${s}s`;
  return `${m}m ${s}s`;
}

/**
 * Last non-empty event line from the events buffer.
 */
export function lastEventLineFrom(eventsText = '') {
  const lines = String(eventsText || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}
