/**
 * O5.2 — Installation monitoring and cluster verification contract (pure).
 * Builds on the O5.1b ISO workspace. Full /api/openshift-agent/run stays closed.
 */

export const INSTALL_MONITOR_CONTRACT_VERSION = 1;

/** Default installer console verbosity for both wait-for phases (ISO and PXE). */
export const MONITOR_LOG_LEVEL = 'debug';

/** Agent installer wait-for commands used for Method A monitoring (OpenShift 4.x Agent). */
export const MONITOR_COMMANDS = Object.freeze({
  bootstrap: Object.freeze(['agent', 'wait-for', 'bootstrap-complete']),
  install: Object.freeze(['agent', 'wait-for', 'install-complete'])
});

/**
 * Full argv for `openshift-install agent wait-for …` (excluding the binary).
 * DEBUG is the product default so quiet bootstrap/install phases stay visible.
 */
export function buildWaitForArgs(stage, installDir, { logLevel = MONITOR_LOG_LEVEL } = {}) {
  const base = stage === 'install' ? MONITOR_COMMANDS.install : MONITOR_COMMANDS.bootstrap;
  return [...base, '--dir', String(installDir || ''), `--log-level=${logLevel}`];
}

/** Sanitized display form of the monitoring command (never invents paths beyond the workspace dir). */
export function formatMonitorCommandLine(args = []) {
  return `$ openshift-install ${args.map((part) => String(part)).join(' ')}`;
}

/**
 * Preflight-owned heartbeat when the installer is quiet.
 * Never fabricates installer progress or percentages.
 */
export function formatMonitorHeartbeat({
  phase = 'bootstrap',
  elapsedMs = 0,
  quietMs = 0,
  processRunning = false
} = {}) {
  const phaseLabel = phase === 'install' ? 'installation' : 'bootstrap';
  const fmt = (ms) => {
    const totalSec = Math.max(0, Math.floor(Number(ms) / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return m > 0 ? `${m}m${String(s).padStart(2, '0')}s` : `${s}s`;
  };
  return [
    '[preflight-heartbeat]',
    `phase=${phaseLabel}`,
    `elapsed=${fmt(elapsedMs)}`,
    `quiet=${fmt(quietMs)}`,
    `process=${processRunning ? 'running' : 'not-running'}`
  ].join(' ');
}

export const MONITOR_STATUSES = Object.freeze({
  idle: 'Not started',
  waiting_for_hosts: 'Waiting for hosts',
  bootstrap: 'Bootstrap in progress',
  installing: 'Installation in progress',
  complete: 'Installation complete',
  failed: 'Installation failed',
  stopped: 'Monitoring stopped',
  unknown: 'Status unknown',
  unavailable: 'API temporarily unavailable'
});

export const VERIFY_STATUSES = Object.freeze({
  idle: 'Not started',
  running: 'Verifying',
  healthy: 'Cluster healthy',
  degraded: 'Cluster degraded',
  incomplete: 'Verification incomplete',
  failed: 'Verification failed'
});

export const MONITOR_STORAGE = Object.freeze({
  /** Wall-clock limit for a single wait-for process (bootstrap or install). */
  waitTimeoutMs: 90 * 60 * 1000,
  /** Max sanitized monitor log retained on disk. */
  maxLogBytes: 4 * 1024 * 1024,
  /**
   * Legacy in-memory public log tail size (kept for meta.json compatibility).
   * Status responses no longer embed the full tail — use incremental log API.
   */
  logTailBytes: 32_000,
  /** Emit a Preflight heartbeat when the installer has been quiet this long. */
  heartbeatMs: 30_000,
  /** Max bytes returned in one incremental log poll. */
  logDeltaMaxBytes: 48_000
});

/**
 * Browser-side installation terminal bounds (never hold unbounded DEBUG output).
 */
export const CLIENT_MONITOR_LOG = Object.freeze({
  /** Rolling buffer retained in the dedicated install terminal store. */
  maxBytes: 96_000,
  /** Max DOM lines rendered (oldest omitted from the view). */
  maxRenderedLines: 400,
  /** Minimum delay between sequential status polls after a response. */
  pollIntervalMs: 1_500,
  /** Backoff ceiling after repeated status failures. */
  pollBackoffMaxMs: 15_000,
  /** Debounce for configuration-triggered assess calls. */
  assessDebounceMs: 400
});

export const MONITOR_ERRORS = Object.freeze({
  'iso-not-ready': 'Generate and download the ISO before starting monitoring.',
  'installer-unavailable': 'The verified installer for this installation workspace is not available.',
  'installer-incompatible': 'The installer in this workspace does not support agent wait-for monitoring.',
  'monitor-in-progress': 'Monitoring is already running for this installation.',
  'monitor-not-running': 'Monitoring is not active.',
  'installation-not-found': 'That installation was not found.',
  'workspace-missing': 'The installation workspace is missing. Monitoring cannot continue.',
  'monitor-failed': 'The installer reported a failure while waiting. See the monitoring console.',
  'monitor-timeout': 'Monitoring exceeded the allowed time. The cluster installation itself was not marked failed.',
  'monitor-stopped': 'Monitoring was stopped. The cluster installation continues on the machines if it was already running.',
  'verify-not-ready': 'Wait until the installer reports installation complete before verifying the cluster.',
  'kubeconfig-missing': 'No kubeconfig was found in the installation workspace yet.',
  'oc-unavailable': 'A compatible OpenShift CLI (oc) is not prepared for verification.',
  'verify-failed': 'Cluster verification could not finish. See the findings.',
  'unauthorized': 'That installation artifact is not available for this request.',
  'persistence-ephemeral': 'Installation workspaces on this Preflight instance are ephemeral. A restart can lose monitoring state.',
  'spawn-failed': 'The monitoring process could not be started.'
});

export function describeMonitorError(code) {
  return MONITOR_ERRORS[code] || 'Monitoring could not continue.';
}

export function monitorContract() {
  return {
    version: INSTALL_MONITOR_CONTRACT_VERSION,
    logLevel: MONITOR_LOG_LEVEL,
    commands: {
      bootstrap: [
        'openshift-install',
        ...MONITOR_COMMANDS.bootstrap,
        '--dir',
        '<workspace>',
        `--log-level=${MONITOR_LOG_LEVEL}`
      ],
      install: [
        'openshift-install',
        ...MONITOR_COMMANDS.install,
        '--dir',
        '<workspace>',
        `--log-level=${MONITOR_LOG_LEVEL}`
      ]
    },
    statuses: Object.keys(MONITOR_STATUSES),
    verifyStatuses: Object.keys(VERIFY_STATUSES),
    fullInstallExecutionEnabled: false,
    monitoringEnabled: true,
    verificationEnabled: true,
    autoVerifyAfterInstall: true,
    heartbeatMs: MONITOR_STORAGE.heartbeatMs
  };
}

/**
 * Map sanitized installer wait-for output to a status. Never invents percentages or node lists.
 */
export function classifyMonitorOutput(text = '', { stage = 'bootstrap' } = {}) {
  const log = String(text || '');
  const lower = log.toLowerCase();
  if (/fatal|error:|failed to|bootstrap failed|install failed|timed out waiting/i.test(log)
    && !/temporarily unavailable|connection refused|i\/o timeout|context deadline/i.test(log)) {
    // Prefer failure only when the installer clearly failed; transient API wording stays unavailable.
    if (/bootstrap failed|install failed|fatal error|level=error.*failed/i.test(log)) {
      return { status: 'failed', evidence: 'installer-error' };
    }
  }
  if (/connection refused|temporarily unavailable|i\/o timeout|tls handshake timeout|dial tcp/i.test(lower)) {
    return { status: 'unavailable', evidence: 'api-unavailable' };
  }
  if (/waiting for.*host|no hosts|waiting for a host|rendezvous|waiting for agents/i.test(lower)) {
    return { status: 'waiting_for_hosts', evidence: 'waiting-for-hosts' };
  }
  if (stage === 'bootstrap') {
    if (/bootstrap.*complete|bootstrap is complete|level=info.*bootstrap-complete/i.test(lower)) {
      return { status: 'bootstrap', evidence: 'bootstrap-progress', bootstrapCompleteHint: true };
    }
    if (/bootstrapping|bootstrap/i.test(lower)) {
      return { status: 'bootstrap', evidence: 'bootstrap-progress' };
    }
  }
  if (stage === 'install') {
    if (/install.*complete|cluster is installed|installation was successful/i.test(lower)) {
      return { status: 'complete', evidence: 'install-complete' };
    }
    if (/installing|cluster-version|waiting for cluster/i.test(lower)) {
      return { status: 'installing', evidence: 'install-progress' };
    }
  }
  if (/waiting/i.test(lower)) {
    return { status: stage === 'install' ? 'installing' : 'waiting_for_hosts', evidence: 'waiting' };
  }
  return { status: 'unknown', evidence: 'insufficient' };
}

/**
 * Whether the deployment has configured durable installation storage.
 * An absolute PREFLIGHT_ISO_DIR alone is not enough — only an explicit
 * PREFLIGHT_ISO_PERSISTENT=true (set by restart_pod.sh / OpenShift manifests
 * when a host mount or PVC backs the tree) reports persistent.
 */
export function isPersistentIsoRoot(_isoRoot = '', env = {}) {
  const flag = String(env.PREFLIGHT_ISO_PERSISTENT || '').toLowerCase();
  if (flag === 'true' || flag === '1' || flag === 'yes') return true;
  if (flag === 'false' || flag === '0' || flag === 'no') return false;
  return false;
}
