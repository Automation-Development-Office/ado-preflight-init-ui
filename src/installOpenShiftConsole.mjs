/**
 * Install OpenShift Step 6 models for the shared Bootstrap Console.
 * Pure: no I/O. Different execution engine; same console presentation contract.
 */

import { ISO_PHASE_LABELS, ISO_PHASES, phaseLabelsForMedia, normalizeInstallMedia } from './installIsoCatalog.mjs';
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

function jobMediaReady(job) {
  if (!job || job.state !== 'complete') return false;
  const media = normalizeInstallMedia(job.media);
  if (media === 'pxe') return Boolean(job.pxe?.ready || job.pxe?.files?.length);
  return Boolean(job.iso?.ready || job.iso?.fileName);
}

/** Count control-plane and worker nodes from the reviewed Agent Installer config. */
export function countInstallNodes(nodes = []) {
  const list = Array.isArray(nodes) ? nodes : [];
  const controlPlane = list.filter((node) => {
    const role = String(node?.role || '').toLowerCase();
    return role === 'master' || role === 'control-plane' || role === 'controlplane';
  }).length;
  const workers = list.filter((node) => String(node?.role || '').toLowerCase() === 'worker').length;
  return {
    controlPlane,
    workers,
    total: list.length,
    knownRoles: controlPlane + workers
  };
}

/** Human size for the generated ISO (binary units). */
export function formatIsoBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Copy for the post-generation success card (pure).
 */
export function buildIsoCompletionGuide({
  nodes = [],
  iso = null,
  architecture = '',
  media = 'iso',
  pxe = null
} = {}) {
  const counts = countInstallNodes(nodes);
  const mediaKind = normalizeInstallMedia(media);
  const arch = text(architecture || iso?.architecture || '');
  const nodePhrase = counts.total > 0
    ? (counts.knownRoles === counts.total
      ? `${counts.total} configured node${counts.total === 1 ? '' : 's'} (${counts.controlPlane} control plane, ${counts.workers} worker${counts.workers === 1 ? '' : 's'})`
      : `${counts.total} configured node${counts.total === 1 ? '' : 's'}`)
    : 'all configured target nodes';
  const persistenceNote = 'Keep Preflight running during installation. Your current installation workspace is not persistent across pod replacement.';

  if (mediaKind === 'pxe') {
    const files = Array.isArray(pxe?.files) ? pxe.files : [];
    const totalBytes = files.reduce((sum, file) => sum + (Number(file.bytes) || 0), 0);
    const size = formatIsoBytes(totalBytes);
    const fileName = pxe?.archive?.fileName || files.map((file) => file.fileName).filter(Boolean).join(', ') || 'PXE boot files';
    return {
      title: 'PXE boot files successfully generated',
      media: 'pxe',
      fileName,
      sizeLabel: size,
      archLabel: arch,
      metaLine: [size, arch, files.length ? `${files.length} files` : ''].filter(Boolean).join(' · '),
      counts,
      nodePhrase,
      files,
      bootConfig: text(pxe?.bootConfig),
      publishMarkdown: text(pxe?.publishMarkdown),
      steps: [
        'Download individual PXE files or the complete artifact archive.',
        'Publish the files on your HTTP or TFTP boot server (see publishing instructions).',
        'Confirm root device hints on multi-disk hosts, then PXE-boot the target nodes.',
        `After ${nodePhrase} boot from PXE, return here and select Start monitoring.`
      ],
      diskWarning: 'PXE-booting the installation can overwrite target disks. Confirm root device hints and that you are booting the intended machines.',
      persistenceNote
    };
  }

  const size = formatIsoBytes(iso?.bytes);
  const fileName = text(iso?.fileName) || 'agent.iso';
  return {
    title: 'Bootable ISO successfully generated',
    media: 'iso',
    fileName,
    sizeLabel: size,
    archLabel: arch,
    metaLine: [size, arch].filter(Boolean).join(' · '),
    counts,
    nodePhrase,
    files: [],
    bootConfig: '',
    publishMarkdown: '',
    steps: [
      'Download the generated ISO.',
      'Mount the ISO using your server\'s virtual media, USB drive or hypervisor.',
      `Boot ${nodePhrase} from the ISO.`,
      'Return here and select Start monitoring.'
    ],
    diskWarning: 'Booting the installation ISO can overwrite target disks. Confirm you are booting the intended machines.',
    persistenceNote
  };
}

/**
 * Map job + monitor + verify into compact stage rows for the shared workflow panel pattern.
 * Status labels only — no fabricated percentages.
 */
export function buildInstallStageRows({
  job = null,
  assessment = null,
  monitor = null,
  verification = null,
  media = null
} = {}) {
  const phases = job?.phases || {};
  const mediaKind = normalizeInstallMedia(media || job?.media || assessment?.media || 'iso');
  const labels = phaseLabelsForMedia(mediaKind);
  const ready = jobMediaReady(job);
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
      if (phases.generate_iso === 'complete' || ready) return 'done';
      if (job?.state === 'generating' || job?.state === 'queued') return 'active';
      if (job?.state === 'failed' || job?.state === 'cancelled') return 'failed';
      return assessment?.ok ? 'ready' : 'pending';
    }
    if (id === 'boot_machines') {
      if (ready && ['complete', 'installing', 'bootstrap', 'waiting_for_hosts'].includes(monitorStatus)) {
        return 'done';
      }
      // Media exists; machines have not been confirmed booted — Waiting, not a fake %.
      if (ready) return 'waiting';
      return 'pending';
    }
    if (id === 'monitor_bootstrap') {
      if (monitor?.bootstrapComplete || monitorStatus === 'complete' || monitor?.stage === 'install') {
        return 'done';
      }
      if (monitorStatus === 'failed' && (monitor?.stage === 'bootstrap' || !monitor?.stage)) return 'failed';
      if (monitor?.active && (monitor?.stage === 'bootstrap' || !monitor?.stage)) return 'active';
      if (['waiting_for_hosts', 'bootstrap', 'unknown', 'unavailable'].includes(monitorStatus)
        && monitor?.stage !== 'install') {
        return 'active';
      }
      if (monitorStatus === 'stopped' && ready && monitor?.stage !== 'install') return 'ready';
      if (ready) return 'ready';
      return 'pending';
    }
    if (id === 'monitor_install') {
      if (monitorStatus === 'complete') return 'done';
      if (monitorStatus === 'failed' && monitor?.stage === 'install') return 'failed';
      if (monitor?.active && monitor?.stage === 'install') return 'active';
      if (monitorStatus === 'installing') return 'active';
      if (monitor?.bootstrapComplete || monitor?.stage === 'install') {
        if (monitorStatus === 'stopped') return 'ready';
        return 'ready';
      }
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

  const labelFor = (state) => {
    if (state === 'done') return 'Complete';
    if (state === 'active') return 'Running';
    if (state === 'failed') return 'Failed';
    if (state === 'ready') return 'Ready';
    if (state === 'waiting') return 'Waiting';
    return 'Pending';
  };

  const detailFor = (id, state) => {
    if (id === 'monitor_bootstrap') {
      if (state === 'active') return 'Stream DEBUG output continuously as received';
      if (state === 'done') return MONITOR_STATUSES.complete;
      if (monitorStatus !== 'idle' && monitor?.stage === 'bootstrap') {
        return MONITOR_STATUSES[monitorStatus] || monitorStatus;
      }
      return '';
    }
    if (id === 'monitor_install') {
      if (state === 'pending') return 'Automatically start with DEBUG logging';
      if (state === 'active') return 'Stream DEBUG output continuously as received';
      if (state === 'done') return MONITOR_STATUSES.complete;
      if (monitorStatus !== 'idle' && monitor?.stage === 'install') {
        return MONITOR_STATUSES[monitorStatus] || monitorStatus;
      }
      return '';
    }
    if (id === 'verify') {
      if (state === 'pending' && monitorStatus !== 'complete') return 'Automatically begin after installation completes';
      if (verifyStatus !== 'idle') return VERIFY_STATUSES[verifyStatus] || verifyStatus;
      return '';
    }
    return '';
  };

  return ISO_PHASES.map((id) => {
    const state = stateFor(id);
    return {
      id,
      label: labels[id] || ISO_PHASE_LABELS[id],
      state,
      statusLabel: labelFor(state),
      // Kept for older callers; UI must not render fabricated progress percentages.
      percent: null,
      detail: detailFor(id, state)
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
  busy = '',
  downloadInitiated = false,
  media = null,
  credentialProtectionBound = null
} = {}) {
  const mediaKind = normalizeInstallMedia(media || job?.media || assessment?.media || 'iso');
  const generateLabel = mediaKind === 'pxe' ? 'Generate PXE' : 'Generate ISO';
  const downloadLabel = mediaKind === 'pxe' ? 'Download PXE archive' : 'Download ISO';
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
  const ready = jobMediaReady(job) && normalizeInstallMedia(job?.media || mediaKind) === mediaKind;
  const monitorStatus = monitor?.status || 'idle';
  if (monitorStatus === 'complete' && verification?.status !== 'healthy' && verification?.status !== 'degraded') {
    return {
      phase: INSTALL_PRIMARY.verify_cluster,
      label: 'Verify cluster',
      disabled: false,
      title: 'Read-only verification using the generated kubeconfig and a compatible oc.'
    };
  }
  // After successful generation: Download is primary until the operator starts a download.
  // After download is initiated, emphasize Start monitoring — do not assume machines have booted.
  if (ready && !monitor?.active && monitorStatus !== 'complete' && !downloadInitiated) {
    return {
      phase: INSTALL_PRIMARY.download_iso,
      label: downloadLabel,
      disabled: false,
      title: mediaKind === 'pxe'
        ? 'Download the PXE boot-file archive. Publish the files and PXE-boot the target machines before Start monitoring.'
        : 'Download the generated Agent ISO. Mount it and boot the target machines before Start monitoring.'
    };
  }
  if (ready && !monitor?.active && monitorStatus !== 'complete') {
    return {
      phase: INSTALL_PRIMARY.start_monitoring,
      label: monitorStatus === 'stopped' ? 'Resume monitoring' : 'Start monitoring',
      disabled: false,
      title: mediaKind === 'pxe'
        ? 'Run openshift-install agent wait-for after you have PXE-booted the target machines. Stopping later does not stop the cluster install.'
        : 'Run openshift-install agent wait-for after you have booted the target machines from the ISO. Stopping later does not stop the cluster install.'
    };
  }
  if (ready) {
    return {
      phase: INSTALL_PRIMARY.download_iso,
      label: downloadLabel,
      disabled: false,
      title: mediaKind === 'pxe'
        ? 'Download the PXE boot-file archive from the installation workspace.'
        : 'Download the generated Agent ISO from the installation workspace.'
    };
  }
  if (assessment?.ok) {
    if (credentialProtectionBound === false) {
      return {
        phase: INSTALL_PRIMARY.idle,
        label: generateLabel,
        disabled: true,
        title: 'Configure credential protection under Installation Security in the Install OpenShift Quick Action before generating installation media.'
      };
    }
    return {
      phase: INSTALL_PRIMARY.generate_iso,
      label: generateLabel,
      disabled: false,
      title: mediaKind === 'pxe'
        ? 'Create Agent PXE boot files with the verified installer in this Preflight pod.'
        : 'Create a bootable Agent ISO with the verified installer in this Preflight pod.'
    };
  }
  return {
    phase: INSTALL_PRIMARY.idle,
    label: generateLabel,
    disabled: true,
    title: assessment?.message || (
      mediaKind === 'pxe'
        ? 'Prepare a verified installer and valid configuration before generating PXE files.'
        : 'Prepare a verified installer and valid configuration before generating an ISO.'
    )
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
  const mediaKind = normalizeInstallMedia(job?.media || 'iso');
  const mediaIsReady = jobMediaReady(job);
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
  } else if (mediaIsReady) {
    stateLabel = mediaKind === 'pxe' ? 'PXE ready' : 'ISO ready';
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
    phaseRow: mediaIsReady
      ? { label: 'Installation stage', value: MONITOR_STATUSES[monitorStatus] || (verifyStatus !== 'idle' ? VERIFY_STATUSES[verifyStatus] : 'Boot machines / monitor') }
      : {
        label: 'Installation stage',
        value: job?.state === 'generating'
          ? (mediaKind === 'pxe' ? 'Generating PXE files' : 'Generating ISO')
          : (mediaKind === 'pxe' ? 'Generate PXE boot files' : 'Generate bootable ISO')
      },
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
    // Persistence is shown once on the ISO completion card / console notice — not again here.
    message: '',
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
