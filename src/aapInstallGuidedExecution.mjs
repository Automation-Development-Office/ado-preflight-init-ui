/**
 * Install AAP guided execution stages (Bootstrap Console).
 * Cleanup never auto-starts Install — Ready stage makes the next click unmistakable.
 */

export const AAP_INSTALL_GUIDED_STAGES = Object.freeze({
  validate: 'validate',
  discover: 'discover',
  cleanup: 'cleanup',
  verify: 'verify',
  ready: 'ready',
  install: 'install',
  monitor: 'monitor',
  readiness: 'readiness'
});

export const AAP_INSTALL_GUIDED_STAGE_LABELS = Object.freeze({
  validate: 'Validate configuration',
  discover: 'Discover existing installation',
  cleanup: 'Clean reinstall if needed',
  verify: 'Verify cleanup',
  ready: 'Ready to install AAP',
  install: 'Run Bootstrap / Install AAP',
  monitor: 'Monitor installation',
  readiness: 'Verify readiness'
});

/** Operator-facing checklist order (console). */
export const AAP_INSTALL_GUIDED_STAGE_ORDER = Object.freeze([
  AAP_INSTALL_GUIDED_STAGES.validate,
  AAP_INSTALL_GUIDED_STAGES.discover,
  AAP_INSTALL_GUIDED_STAGES.cleanup,
  AAP_INSTALL_GUIDED_STAGES.verify,
  AAP_INSTALL_GUIDED_STAGES.ready,
  AAP_INSTALL_GUIDED_STAGES.install,
  AAP_INSTALL_GUIDED_STAGES.monitor,
  AAP_INSTALL_GUIDED_STAGES.readiness
]);

/**
 * Resolve which guided stage to highlight from discovery / cleanup / run state.
 */
export function resolveAapInstallGuidedStage({
  inventory = null,
  cleanupResult = null,
  cleanupBusy = false,
  installMode = '',
  explicitStage = null,
  bootstrapStatus = 'idle',
  readiness = null,
  configValid = true,
  continueAcknowledged = false
} = {}) {
  if (explicitStage && AAP_INSTALL_GUIDED_STAGE_ORDER.includes(explicitStage)) {
    // Allow explicit only before an active install takes over display.
    if (!(bootstrapStatus === 'running' && explicitStage === AAP_INSTALL_GUIDED_STAGES.ready)) {
      if (bootstrapStatus !== 'running' && bootstrapStatus !== 'complete' && bootstrapStatus !== 'failed') {
        return explicitStage;
      }
    }
  }

  if (bootstrapStatus === 'running') return AAP_INSTALL_GUIDED_STAGES.monitor;
  if (bootstrapStatus === 'complete' || bootstrapStatus === 'failed') {
    return AAP_INSTALL_GUIDED_STAGES.readiness;
  }

  if (!configValid) return AAP_INSTALL_GUIDED_STAGES.validate;
  if (cleanupBusy || cleanupResult?.inProgress) return AAP_INSTALL_GUIDED_STAGES.cleanup;
  if (cleanupResult && !cleanupResult.cleanupVerified && !cleanupResult.inProgress) {
    return AAP_INSTALL_GUIDED_STAGES.verify;
  }
  if (cleanupResult?.cleanupVerified) {
    return continueAcknowledged
      ? AAP_INSTALL_GUIDED_STAGES.install
      : AAP_INSTALL_GUIDED_STAGES.ready;
  }
  if (installMode === 'clean_reinstall' && inventory) {
    return AAP_INSTALL_GUIDED_STAGES.cleanup;
  }
  if (!inventory) return AAP_INSTALL_GUIDED_STAGES.discover;
  // Empty namespace after cleanup/discover → Ready (Fresh), without auto-install.
  if (
    inventory.flags
    && inventory.flags.namespaceHasConflicts === false
    && (!installMode || installMode === 'fresh')
  ) {
    return continueAcknowledged
      ? AAP_INSTALL_GUIDED_STAGES.install
      : AAP_INSTALL_GUIDED_STAGES.ready;
  }
  if (inventory.flags?.namespaceHasConflicts && installMode === 'resume') {
    return continueAcknowledged
      ? AAP_INSTALL_GUIDED_STAGES.install
      : AAP_INSTALL_GUIDED_STAGES.ready;
  }
  if (readiness && readiness.ready === false && bootstrapStatus === 'complete') {
    return AAP_INSTALL_GUIDED_STAGES.readiness;
  }
  return AAP_INSTALL_GUIDED_STAGES.discover;
}

/**
 * Build the Ready-to-install review card model (no secrets).
 */
export function buildAapInstallReadyReview({
  apiHost = '',
  namespace = '',
  installMode = 'fresh',
  flags = {},
  postgresStorage = '',
  hubStorage = '',
  operatorPodsPresent = false,
  cleanupVerified = false,
  routeValidation = null
} = {}) {
  const controller = flags.install_controller !== false;
  const hub = flags.install_hub === true;
  const eda = flags.install_eda === true;
  const blockers = [];
  if (!String(apiHost || '').trim()) blockers.push('OpenShift API host is missing.');
  if (!String(namespace || '').trim()) blockers.push('AAP namespace is missing.');
  if (!controller && !hub && !eda) blockers.push('Select at least one of Controller, Hub, or EDA.');
  if (routeValidation && routeValidation.ok === false) {
    (routeValidation.blockers || []).forEach((b) => blockers.push(b));
  }
  return {
    title: 'Ready to install AAP',
    subtitle: cleanupVerified
      ? 'Cleanup is complete. The AAP Operator is already installed and will be reused.'
      : 'Review the target and components before Run AAP Install.',
    apiHost: String(apiHost || '').trim(),
    namespace: String(namespace || '').trim(),
    installMode: String(installMode || 'fresh').trim() || 'fresh',
    components: {
      controller,
      hub,
      eda
    },
    postgresStorage: String(postgresStorage || '').trim() || '(inherit / unset)',
    hubStorage: String(hubStorage || '').trim() || '(inherit / unset)',
    operatorReuse: operatorPodsPresent || cleanupVerified,
    continueLabel: 'Continue to Install AAP',
    runLabel: 'Run AAP Install',
    blockers,
    warnings: routeValidation?.warnings || [],
    ready: blockers.length === 0
  };
}

/**
 * Stage checklist rows for the Bootstrap Console guide.
 */
export function buildAapInstallGuidedChecklist(activeStage = AAP_INSTALL_GUIDED_STAGES.discover) {
  const activeIdx = AAP_INSTALL_GUIDED_STAGE_ORDER.indexOf(activeStage);
  return AAP_INSTALL_GUIDED_STAGE_ORDER.map((id, idx) => ({
    id,
    label: AAP_INSTALL_GUIDED_STAGE_LABELS[id],
    state: idx < activeIdx ? 'done' : (idx === activeIdx ? 'active' : 'pending')
  }));
}

/**
 * Whether Execute Cleanup should appear in the Bootstrap Console (not config workspace).
 */
export function shouldShowConsoleCleanupActions({
  installMode = '',
  inventory = null,
  cleanupBusy = false
} = {}) {
  if (cleanupBusy) return true;
  if (installMode === 'clean_reinstall') return true;
  if (inventory?.flags?.namespaceHasConflicts && installMode !== 'resume' && installMode !== 'fresh') {
    return true;
  }
  return false;
}

/**
 * Next-action copy for the console header.
 */
export function resolveAapInstallNextActionLabel({
  stage = '',
  cleanupBusy = false,
  bootstrapStatus = 'idle',
  continueAcknowledged = false
} = {}) {
  if (cleanupBusy || stage === AAP_INSTALL_GUIDED_STAGES.cleanup) {
    return 'Next: confirm and Execute Cleanup (once)';
  }
  if (stage === AAP_INSTALL_GUIDED_STAGES.verify) {
    return 'Next: Refresh Discovery / fix remaining resources';
  }
  if (stage === AAP_INSTALL_GUIDED_STAGES.ready && !continueAcknowledged) {
    return 'Next: Continue to Install AAP';
  }
  if (
    stage === AAP_INSTALL_GUIDED_STAGES.install
    || (stage === AAP_INSTALL_GUIDED_STAGES.ready && continueAcknowledged)
  ) {
    return 'Next: Run AAP Install (toolbar) — once only';
  }
  if (bootstrapStatus === 'running' || stage === AAP_INSTALL_GUIDED_STAGES.monitor) {
    return 'Installation running — leave this console open';
  }
  if (stage === AAP_INSTALL_GUIDED_STAGES.readiness) {
    return 'Review readiness — success requires Gateway, Controller, and Hub when selected';
  }
  if (stage === AAP_INSTALL_GUIDED_STAGES.discover) {
    return 'Next: Discover existing AAP resources';
  }
  if (stage === AAP_INSTALL_GUIDED_STAGES.validate) {
    return 'Next: fix configuration blockers';
  }
  return 'Follow the guided checklist';
}

/** Green status-bar hint shown after Continue. It is only true until the run starts. */
export const RUN_AAP_INSTALL_HINT = 'Next: click Run AAP Install once in the console toolbar. '
  + 'Do not click repeatedly — check Logs if nothing starts.';

/** True while the status bar still shows the "click Run AAP Install" hint. */
export function isRunAapInstallHint(message) {
  return String(message || '') === RUN_AAP_INSTALL_HINT;
}

/**
 * Key for one post-run readiness refresh, or '' while a run is idle or active.
 * Discovery runs once before the install, so without a refresh Step 8 keeps
 * reporting "No AnsibleAutomationPlatform CR" for an install that now exists.
 */
export function aapReadinessRefreshKey({ bootstrapStatus = 'idle', runId = '' } = {}) {
  const status = String(bootstrapStatus || '');
  if (!['complete', 'failed', 'interrupted'].includes(status)) return '';
  return `${String(runId || 'run')}|${status}`;
}
