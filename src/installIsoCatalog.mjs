/**
 * O5.1b — ISO generation contract (pure). No filesystem, no process, no network.
 *
 * Narrow scope: agent create image only. Full installation execution
 * (AGENT_INSTALL_EXECUTION) stays separately gated and closed.
 */

export const INSTALL_ISO_CONTRACT_VERSION = 1;

export const ISO_PHASES = Object.freeze([
  'prepare_tools',
  'generate_config',
  'generate_iso',
  'boot_machines',
  'monitor',
  'verify'
]);

export const ISO_PHASE_LABELS = Object.freeze({
  prepare_tools: 'Prepare installation tools',
  generate_config: 'Generate installation configuration',
  generate_iso: 'Generate bootable ISO',
  boot_machines: 'Download ISO and boot target machines',
  monitor: 'Monitor OpenShift installation',
  verify: 'Verify cluster'
});

/** Phases Preflight can drive. Boot machines remains an operator action. */
export const ISO_EXECUTABLE_PHASES = Object.freeze([
  'prepare_tools',
  'generate_config',
  'generate_iso',
  'monitor',
  'verify'
]);

export const ISO_JOB_STATES = Object.freeze({
  idle: 'Idle',
  queued: 'Queued',
  validating: 'Validating',
  preparing_workspace: 'Preparing workspace',
  generating: 'Generating ISO',
  complete: 'Complete',
  failed: 'Failed',
  cancelled: 'Cancelled'
});

export const ISO_MEDIA = Object.freeze(['iso', 'pxe']);

/** Soft estimate used only for the free-space precheck (Agent ISOs are large). */
export const ISO_STORAGE = Object.freeze({
  /** Bytes that must remain free after generation. */
  reserveBytes: 2 * 1024 * 1024 * 1024,
  /** Conservative peak working set while the installer runs. */
  peakWorkingBytes: 3 * 1024 * 1024 * 1024,
  /** Hard ceiling for a single ISO artifact we will serve. */
  maxIsoBytes: 8 * 1024 * 1024 * 1024,
  /** Console log retention. */
  maxLogBytes: 4 * 1024 * 1024,
  /** Default wall-clock limit for openshift-install agent create image. */
  timeoutMs: 45 * 60 * 1000,
  /** How long a finished job meta is kept for download. */
  finishedTtlMs: 24 * 60 * 60 * 1000
});

export const ISO_ERRORS = Object.freeze({
  'release-not-exact': 'Choose a full OpenShift release such as 4.22.24 before generating an ISO.',
  'configuration-invalid': 'The configuration has validation findings. Review them below, then return to Review & Validate to fix the listed fields.',
  'configuration-stale': 'The form changed after the last review. Return to Review and continue again.',
  'installer-unavailable': 'A verified OpenShift Installer for this release is not prepared in Preflight.',
  'installer-incompatible': 'The prepared installer does not match the selected release or architecture.',
  'oc-unavailable': 'A matching OpenShift CLI (oc) is not prepared for this release.',
  'insufficient-storage': 'There is not enough free space to generate an ISO. Free space or remove managed tools, then try again.',
  'operation-in-progress': 'An ISO generation is already running. Wait for it to finish or cancel it.',
  'installation-not-found': 'That installation was not found.',
  'iso-not-ready': 'The bootable ISO is not ready to download yet.',
  'iso-missing': 'The ISO file is missing from the installation workspace.',
  'installer-failed': 'openshift-install failed while creating the image. See the installation console.',
  'cancelled': 'ISO generation was cancelled.',
  'timeout': 'ISO generation exceeded the allowed time and was stopped.',
  'disconnected-missing-tools': 'This installation is Disconnected and required tools are not prepared. Upload & Prepare them first. Preflight will not download them.',
  'media-unsupported': 'PXE generation is not available in this phase. Choose Bootable ISO.',
  'workspace-exists': 'An installation workspace with that id already exists. Cleanup or choose a new run.',
  'permission-denied': 'The installation workspace could not be written with the required permissions.',
  'spawn-failed': 'The installer process could not be started.'
});

export function describeIsoError(code) {
  return ISO_ERRORS[code] || 'ISO generation could not continue.';
}

export function isoContract() {
  return {
    version: INSTALL_ISO_CONTRACT_VERSION,
    phases: ISO_PHASES.map((id) => ({
      id,
      label: ISO_PHASE_LABELS[id],
      executable: ISO_EXECUTABLE_PHASES.includes(id)
    })),
    media: [...ISO_MEDIA],
    jobStates: Object.keys(ISO_JOB_STATES),
    storage: { ...ISO_STORAGE },
    fullInstallExecutionEnabled: false,
    pxeGenerationEnabled: false,
    monitoringEnabled: true,
    verificationEnabled: true
  };
}
