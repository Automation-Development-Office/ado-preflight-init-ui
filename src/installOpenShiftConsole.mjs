/**
 * Install OpenShift Step 6 models for the shared Bootstrap Console.
 * Pure: no I/O. Different execution engine; same console presentation contract.
 */

import { ISO_PHASE_LABELS, ISO_PHASES } from './installIsoCatalog.mjs';
import { MONITOR_STATUSES, VERIFY_STATUSES } from './installMonitorCatalog.mjs';

const text = (value) => String(value ?? '').trim();

export const INSTALL_PRIMARY = Object.freeze({
  generate_iso: 'generate_iso',
  download_iso: 'download_iso',
  start_monitoring: 'start_monitoring',
  stop_monitoring: 'stop_monitoring',
  verify_cluster: 'verify_cluster',
  running: 'running',
  idle: 'idle'
});

/**
 * Map job + monitor + verify into compact stage rows for the shared workflow panel pattern.
 */
export function buildInstallStageRows({
  job = null,
  assessment = null,
  monitor = null,
  verification = null
} = {}) {
  const phases = job?.phases || {};
  const isoReady = job?.state === 'complete' && job?.iso?.ready;
  const monitorStatus = monitor?.status || 'idle';
  const verifyStatus = verification?.status || 'idle';

  const stateFor = (id) => {
    if (id === 'prepare_tools') {
      return assessment?.ok || phases.prepare_tools === 'complete' ? 'done' : 'pending';
    }
    if (id === 'generate_config') {
      return assessment?.ok || phases.generate_config === 'complete' ? 'done' : 'pending';
    }
    if (id === 'generate_iso') {
      if (phases.generate_iso === 'complete' || isoReady) return 'done';
      if (job?.state === 'generating' || job?.state === 'queued') return 'active';
      if (job?.state === 'failed' || job?.state === 'cancelled') return 'failed';
      return assessment?.ok ? 'ready' : 'pending';
    }
    if (id === 'boot_machines') {
      if (isoReady && ['complete', 'installing', 'bootstrap', 'waiting_for_hosts'].includes(monitorStatus)) {
        return 'done';
      }
      if (isoReady) return 'ready';
      return 'pending';
    }
    if (id === 'monitor') {
      if (monitorStatus === 'complete') return 'done';
      if (monitorStatus === 'failed') return 'failed';
      if (['waiting_for_hosts', 'bootstrap', 'installing', 'unknown', 'unavailable'].includes(monitorStatus)
        || monitor?.active) {
        return 'active';
      }
      if (monitorStatus === 'stopped' && isoReady) return 'ready';
      if (isoReady) return 'ready';
      return 'pending';
    }
    if (id === 'verify') {
      if (verifyStatus === 'healthy' || verifyStatus === 'degraded') return 'done';
      if (verifyStatus === 'failed' || verifyStatus === 'incomplete') return 'failed';
      if (verifyStatus === 'running') return 'active';
      if (monitorStatus === 'complete') return 'ready';
      return 'pending';
    }
    return 'pending';
  };

  const labelFor = (id, state) => {
    if (state === 'done') return 'Complete';
    if (state === 'active') return 'Running';
    if (state === 'failed') return 'Failed';
    if (state === 'ready') return 'Ready';
    return 'Pending';
  };

  return ISO_PHASES.map((id) => {
    const state = stateFor(id);
    return {
      id,
      label: ISO_PHASE_LABELS[id],
      state,
      statusLabel: labelFor(id, state),
      percent: state === 'done' ? 100 : state === 'active' ? 55 : state === 'ready' ? 10 : 0,
      detail: id === 'monitor' && monitorStatus !== 'idle'
        ? (MONITOR_STATUSES[monitorStatus] || monitorStatus)
        : (id === 'verify' && verifyStatus !== 'idle'
          ? (VERIFY_STATUSES[verifyStatus] || verifyStatus)
          : '')
    };
  });
}

export function currentInstallStage(rows = []) {
  const active = rows.find((row) => row.state === 'active');
  if (active) return active.id;
  const ready = rows.find((row) => row.state === 'ready');
  if (ready) return ready.id;
  const pending = rows.find((row) => row.state === 'pending');
  return pending?.id || 'generate_iso';
}

/**
 * Primary toolbar action for Install OpenShift inside the Bootstrap Console.
 * Ansible-only controls (Simulation, Workflow preview, verbosity) are not returned here.
 */
export function resolveInstallOpenShiftPrimaryAction({
  job = null,
  assessment = null,
  monitor = null,
  verification = null,
  busy = ''
} = {}) {
  if (monitor?.active && busy !== 'cancel') {
    return {
      phase: INSTALL_PRIMARY.stop_monitoring,
      label: 'Stop monitoring',
      disabled: false,
      title: 'Detaches Preflight from wait-for only. It does not stop the cluster installation on the machines.'
    };
  }
  if (busy || job?.state === 'generating' || job?.state === 'queued' || verification?.status === 'running') {
    return {
      phase: INSTALL_PRIMARY.running,
      label: 'Running…',
      disabled: true,
      title: 'An installation operation is in progress.'
    };
  }
  const isoReady = job?.state === 'complete' && job?.iso?.ready;
  const monitorStatus = monitor?.status || 'idle';
  if (monitorStatus === 'complete' && verification?.status !== 'healthy' && verification?.status !== 'degraded') {
    return {
      phase: INSTALL_PRIMARY.verify_cluster,
      label: 'Verify cluster',
      disabled: false,
      title: 'Read-only verification using the generated kubeconfig and a compatible oc.'
    };
  }
  if (isoReady && !monitor?.active && monitorStatus !== 'complete') {
    return {
      phase: INSTALL_PRIMARY.start_monitoring,
      label: monitorStatus === 'stopped' ? 'Resume monitoring' : 'Start monitoring',
      disabled: false,
      title: 'Run openshift-install agent wait-for against this installation workspace. Stopping later does not stop the cluster install.'
    };
  }
  if (isoReady) {
    return {
      phase: INSTALL_PRIMARY.download_iso,
      label: 'Download ISO',
      disabled: false,
      title: 'Download the generated Agent ISO from the installation workspace.'
    };
  }
  if (assessment?.ok) {
    return {
      phase: INSTALL_PRIMARY.generate_iso,
      label: 'Generate ISO',
      disabled: false,
      title: 'Create a bootable Agent ISO with the verified installer in this Preflight pod.'
    };
  }
  return {
    phase: INSTALL_PRIMARY.idle,
    label: 'Generate ISO',
    disabled: true,
    title: assessment?.message || 'Prepare a verified installer and valid configuration before generating an ISO.'
  };
}

/**
 * Execution Summary fields for Install OpenShift (shared ExecutionSummary component).
 */
export function buildInstallOpenShiftExecutionSummary({
  clusterName = '',
  release = '',
  methodLabel = 'Agent-based Installer',
  connectivity = 'Connected',
  installationId = '',
  fingerprint = '',
  job = null,
  monitor = null,
  verification = null,
  persistence = null,
  elapsed = ''
} = {}) {
  const isoReady = job?.state === 'complete' && job?.iso?.ready;
  const monitorStatus = monitor?.status || 'idle';
  const verifyStatus = verification?.status || 'idle';
  let stateLabel = 'Ready';
  let tone = 'info';
  if (job?.state === 'generating' || job?.state === 'queued' || monitor?.active || verifyStatus === 'running') {
    stateLabel = 'Running';
    tone = 'info';
  } else if (job?.state === 'failed' || monitorStatus === 'failed' || verifyStatus === 'failed') {
    stateLabel = 'Failed';
    tone = 'danger';
  } else if (verifyStatus === 'healthy') {
    stateLabel = 'Complete';
    tone = 'success';
  } else if (verifyStatus === 'degraded') {
    stateLabel = 'Degraded';
    tone = 'warning';
  } else if (monitorStatus === 'complete') {
    stateLabel = 'Installed';
    tone = 'success';
  } else if (isoReady) {
    stateLabel = 'ISO ready';
    tone = 'success';
  }

  const statusRows = [
    { id: 'method', label: 'Method', value: methodLabel },
    { id: 'release', label: 'Release', value: release || '—' },
    { id: 'connectivity', label: 'Connectivity', value: connectivity }
  ];
  if (monitorStatus !== 'idle') {
    statusRows.push({ id: 'monitor', label: 'Monitoring', value: MONITOR_STATUSES[monitorStatus] || monitorStatus });
  }
  if (verifyStatus !== 'idle') {
    statusRows.push({ id: 'verify', label: 'Verification', value: VERIFY_STATUSES[verifyStatus] || verifyStatus });
  }
  if (persistence && persistence.persistent === false) {
    statusRows.push({
      id: 'persistence',
      label: 'Workspace storage',
      value: 'Ephemeral — a pod restart can lose this installation workspace'
    });
  }

  return {
    mode: 'install-openshift',
    phase: 'install',
    tone,
    stateLabel,
    simulation: false,
    operation: 'Install OpenShift',
    operationDetail: clusterName ? `Cluster ${clusterName}` : '',
    environment: clusterName || '—',
    targets: [
      { id: 'cluster', label: 'Target cluster', value: clusterName || '—' },
      { id: 'release', label: 'OpenShift release', value: release || '—' }
    ],
    requested: `${methodLabel} · ${release || 'release unset'}`,
    included: [],
    includedText: '',
    excluded: [],
    excludedText: '',
    statusRows,
    phaseRow: isoReady
      ? { label: 'Installation stage', value: MONITOR_STATUSES[monitorStatus] || (verifyStatus !== 'idle' ? VERIFY_STATUSES[verifyStatus] : 'Boot machines / monitor') }
      : { label: 'Installation stage', value: job?.state === 'generating' ? 'Generating ISO' : 'Generate bootable ISO' },
    run: installationId
      ? {
        runId: installationId,
        fingerprint: fingerprint || '',
        time: elapsed || '',
        timeLabel: elapsed ? 'Elapsed' : '',
        lastEvent: text(job?.logTail || monitor?.logTail || '').split('\n').filter(Boolean).slice(-1)[0] || ''
      }
      : null,
    detail: '',
    message: persistence?.persistent === false
      ? 'This Preflight instance stores installation workspaces ephemerally. Finish download and monitoring before a restart, or configure persistent ISO storage.'
      : '',
    planVisible: false,
    editOperation: 'install-openshift'
  };
}

/** Controls that apply to Bootstrap Ansible runs but not to OpenShift installation. */
export const BOOTSTRAP_ONLY_CONTROLS = Object.freeze([
  'simulation',
  'workflow-preview',
  'ansible-verbosity',
  'run-playbooks',
  'launch-workflow',
  'planned-automation',
  'ansible-extra-args',
  'events-debug-tabs'
]);

/** Controls reused from the Bootstrap Console for Install OpenShift. */
export const SHARED_CONSOLE_CONTROLS = Object.freeze([
  'execution-summary',
  'console-toolbar-layout',
  'previous',
  'font-size',
  'download-log',
  'expand-fullscreen',
  'search-filter',
  'auto-scroll-output',
  'run-history-link',
  'ado-assistant',
  'actions-menu-shell'
]);
