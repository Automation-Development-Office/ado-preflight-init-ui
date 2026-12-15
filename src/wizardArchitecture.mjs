/**
 * Authoritative Preflight Init wizard state domains.
 *
 * Independent:
 * - Environment / connectivity
 * - AAP execution mode (Using AAP vs Not using AAP) — execution only
 * - Target platforms (Step 1)
 * - Automation profile / selected components (Step 4)
 * - Component configuration
 * - Credentials
 * - Bootstrap execution settings
 *
 * AAP mode must never gate platforms, profiles, Step 4 access, or clear those domains.
 */

import {
  buildOperationRecap,
  isInstallConfigureOperation,
  operationReviewCanContinue
} from './quickOperationRecap.mjs';
import {
  gitPersonalAccessTokenRequirement,
  hasConfiguredSecret as defaultHasConfiguredSecret
} from './preflightSecrets.mjs';
import { galaxyTokenSatisfied } from './aapSharedToken.mjs';

export const TARGET_PLATFORMS = [
  'openshift',
  'rhel',
  'patching',
  'satellite',
  'aws',
  'provision'
];

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clone(data) {
  return JSON.parse(JSON.stringify(data || {}));
}

/** Target platforms currently selected in Step 1 (group ids in components[]). */
export function selectedTargetPlatforms(data = {}) {
  const components = list(data.components);
  if (components.includes('all')) return [...TARGET_PLATFORMS];
  return TARGET_PLATFORMS.filter((id) => components.includes(id));
}

export function hasTargetPlatform(data = {}) {
  return selectedTargetPlatforms(data).length > 0;
}

/**
 * Step 4 is for choosing profiles/components for selected platforms.
 * Install-only flows skip it. AAP mode never locks it.
 */
export function isStep4Accessible(data = {}, { installOnly = false } = {}) {
  if (installOnly) return false;
  return hasTargetPlatform(data);
}

/**
 * Switch Using AAP / Not using AAP without touching platforms, components,
 * profiles, Git, or credentials.
 */
export function applyAapExecutionMode(data = {}, usingAap = true) {
  const copy = clone(data);
  if (!isPlainObject(copy.aap)) copy.aap = {};
  copy.aap.enabled = usingAap !== false;
  return copy;
}

/**
 * Canonical component_options for fingerprinting.
 * Platform options (openshift, rhel, …) plus options for selected apps (rhbk,
 * grafana, …). Does not use selected_component_apps — that list is derived and
 * expanded differently on the client vs server (e.g. oauth_rhbk →
 * openshift_oauth_rhbk), which falsely invalidated Bootstrap runs.
 */
export function fingerprintComponentOptions(data = {}) {
  const out = {};
  TARGET_PLATFORMS.forEach((g) => {
    out[g] = [...list(data?.component_options?.[g])].sort();
  });
  const selectedApps = [
    ...TARGET_PLATFORMS.flatMap((g) => list(data?.component_apps?.[g])),
    ...list(data?.components).filter((id) => id && id !== 'all' && !TARGET_PLATFORMS.includes(id))
  ];
  [...new Set(selectedApps)].sort().forEach((app) => {
    if (TARGET_PLATFORMS.includes(app)) return;
    const opts = list(data?.component_options?.[app]);
    if (opts.length) out[app] = [...opts].sort();
  });
  return out;
}

/**
 * Snapshot of domains that must survive an AAP mode toggle (for tests).
 * Never includes secret values — only presence / structural fingerprints.
 * Bootstrap execution correlation uses bootstrapExecutionFingerprint (adds AAP mode,
 * Git branch/push, cluster API, storage options) — see bootstrapConfigIdentity.mjs.
 *
 * selected_component_apps is intentionally omitted: it is derived output and the
 * server expands option ids into synthetic apps the Step 6 client never writes.
 */
export function configurationFingerprint(data = {}) {
  const aap = data.aap || {};
  const git = data.git || {};
  const ocp = data.openshift || {};
  return {
    environment: data.environment || '',
    domain: data.domain || '',
    deployment_mode: data.deployment_mode || '',
    components: [...list(data.components)].sort(),
    component_apps: Object.fromEntries(
      TARGET_PLATFORMS.map((g) => [g, [...list(data.component_apps?.[g])].sort()])
    ),
    component_options: fingerprintComponentOptions(data),
    git_url: aap.git_url || git.url || '',
    git_branch: String(aap.git_branch || git.branch || 'main').trim() || 'main',
    git_token_set: Boolean(String(git.token || '').trim() && git.token !== '[redacted]'),
    vault_set: Boolean(String(aap.vault_password || '').trim() && aap.vault_password !== '[redacted]'),
    oauth_set: Boolean(String(aap.oauth_token || '').trim() && aap.oauth_token !== '[redacted]'),
    ocp_token_set: Boolean(String(ocp.token || '').trim() && ocp.token !== '[redacted]'),
    aap_hostname: aap.hostname || '',
    ocp_api_host: String(ocp.api_host || '').trim(),
    ocp_apps_domain: String(ocp.apps_domain || '').trim()
  };
}

/**
 * Step 1 readiness: environment + at least one target platform.
 * Does not require AAP credentials when Not using AAP.
 * Does not require Step 4 components yet.
 */
export function wizardStep1Gaps(data = {}, helpers = {}) {
  const gaps = [];
  if (!String(data.environment || '').trim()) gaps.push('Environment name');
  if (!String(data.domain || '').trim()) gaps.push('Domain');
  const preferred = helpers.preferredOperation
    || helpers.activeQuickOperation
    || null;
  // Install / Configure Quick Actions do not require Bootstrap target platforms.
  // Configure AAP (including license-only) runs against an existing Controller.
  const installOnly = helpers.installOnly === true
    || preferred === 'install-openshift'
    || preferred === 'install-aap'
    || preferred === 'configure-aap'
    || preferred === 'configure-openshift'
    || data?.pre_installs?.install_aap === true
    || data?.pre_installs?.attach_aap_license === true
    || data?.pre_installs?.openshift_agent_enabled === true
    || data?.pre_installs?.openshift_agent === true;
  if (!hasTargetPlatform(data) && !installOnly) {
    gaps.push('at least one target platform');
  }
  return gaps;
}

/**
 * Component / profile gaps belong to Step 4–5 — never used to lock Step 4.
 */
/**
 * Is Configure Default Ingress Certificate requested? The option and the cert_manager flag are one
 * intent (the same rule as component-selection.js defaultIngressRequested, which the server
 * applies). A Quick Action draft can carry the flag before the option reaches Step 4, so Review
 * must count either, or it reports "nothing selected" for an operation Step 6 already plans.
 */
export function defaultIngressIntent(data = {}) {
  const opts = list(data?.component_options?.openshift);
  return opts.includes('update_default_ingress')
    || data?.component_config?.cert_manager?.update_default_ingress === true;
}

export function wizardStep4ComponentGaps(data = {}) {
  if (!hasTargetPlatform(data)) return [];
  const apps = TARGET_PLATFORMS.flatMap((g) => {
    if (!selectedTargetPlatforms(data).includes(g)) return [];
    return list(data.component_apps?.[g]);
  });
  const opts = TARGET_PLATFORMS.flatMap((g) => {
    if (!selectedTargetPlatforms(data).includes(g)) return [];
    return list(data.component_options?.[g]);
  });
  const ingress = selectedTargetPlatforms(data).includes('openshift') && defaultIngressIntent(data);
  if (apps.length === 0 && opts.length === 0 && !ingress) {
    return ['Select at least one component or platform option in Components & Profiles'];
  }
  return [];
}

/**
 * Toggle a Step 1 target platform while preserving other domains.
 * Selecting a platform keeps it selected even with zero components (Step 4 fills those in).
 */
export function setTargetPlatformSelected(data = {}, group, selected) {
  if (!TARGET_PLATFORMS.includes(group)) return clone(data);
  const copy = clone(data);
  copy.component_apps = copy.component_apps || {};
  copy.component_options = copy.component_options || {};
  TARGET_PLATFORMS.forEach((g) => {
    if (!Array.isArray(copy.component_apps[g])) copy.component_apps[g] = [];
  });

  let components = list(copy.components).filter((id) => id !== 'all');
  if (selected) {
    if (!components.includes(group)) components.push(group);
    // Seed singleton platform apps (same as historical UI) so Bootstrap has a default;
    // OpenShift / RHEL / Patching may remain empty until Step 4.
    if (group === 'aws' && copy.component_apps.aws.length === 0) {
      copy.component_apps.aws = ['ec2_ami_copy'];
    } else if (group === 'provision' && copy.component_apps.provision.length === 0) {
      copy.component_apps.provision = ['openshift_virt'];
    } else if (group === 'satellite' && copy.component_apps.satellite.length === 0) {
      copy.component_apps.satellite = ['satellite'];
    }
  } else {
    const removed = list(copy.component_apps[group]);
    copy.component_apps[group] = [];
    components = components.filter((id) => id !== group);
    // Drop standalone app ids that only lived under this platform.
    components = components.filter((id) => {
      if (TARGET_PLATFORMS.includes(id)) return true;
      return TARGET_PLATFORMS.some((g) => list(copy.component_apps[g]).includes(id));
    });
    removed.forEach((app) => {
      if (copy.component_options[app] && !TARGET_PLATFORMS.some((g) => list(copy.component_apps[g]).includes(app))) {
        // leave config; options can be reclaimed by UI helpers
      }
    });
  }
  copy.components = [...new Set(components)];
  copy.component = copy.components[0] || '';
  return copy;
}

/** Six-step Init wizard ids (sidebar order). */
export const INIT_STEP_IDS = Object.freeze([
  'setup',
  'path',
  'platforms',
  'configure',
  'review',
  'execution'
]);

export const STEP_STATUS = Object.freeze({
  complete: 'complete',
  needs_attention: 'needs_attention',
  not_configured: 'not_configured',
  /** Step 6 only — Bootstrap is in progress. */
  running: 'running',
  /** Step 6 only — last Bootstrap run failed or was interrupted. */
  failed: 'failed'
});

/**
 * Count selected Step 4 catalog items (apps + OpenShift options).
 * Used for import summaries — never includes secrets.
 */
export function countSelectedCatalogItems(data = {}) {
  const ids = new Set();
  TARGET_PLATFORMS.forEach((g) => {
    list(data.component_apps?.[g]).forEach((id) => ids.add(id));
  });
  list(data.component_options?.openshift).forEach((id) => ids.add(id));
  list(data.selected_component_apps).forEach((id) => ids.add(id));
  return ids.size;
}

/**
 * Step 2 — Git configuration completeness.
 * Connection testing is intentionally ignored (complete ≠ tested).
 * Git PAT rules match listRequiredSecretGaps / Bootstrap
 * (Install without auto_push → PAT not required).
 */
export function wizardGitConfigGaps(data = {}, helpers = {}) {
  const secretOk = typeof helpers.hasConfiguredSecret === 'function'
    ? helpers.hasConfiguredSecret
    : defaultHasConfiguredSecret;
  const preferredOperation = helpers.preferredOperation || null;
  const gaps = [];
  const aap = data.aap || {};
  const git = data.git || {};
  const url = String(aap.git_url || git.url || '').trim();
  if (!url && preferredOperation !== 'install-aap' && preferredOperation !== 'install-openshift') {
    gaps.push('Git URL');
  }
  const req = gitPersonalAccessTokenRequirement(data, preferredOperation);
  if (req.required && !secretOk(git.token)) {
    gaps.push(
      req.reason === 'placeholder'
        ? 'Git personal access token (redacted placeholder)'
        : 'Git personal access token'
    );
  }
  return gaps;
}

/**
 * Step 3 — Platform / AAP / OpenShift connection configuration.
 * Does not include Step 4 component field warnings.
 */
export function wizardPlatformConfigGaps(data = {}, helpers = {}) {
  const {
    hasConfiguredSecret = (v) => (
      typeof v === 'string'
      && Boolean(String(v).trim())
      && String(v).trim() !== '[redacted]'
    ),
    openshiftConnectionMissing = () => []
  } = helpers;
  const gaps = [];
  const aap = data.aap || {};
  if (!hasConfiguredSecret(aap.vault_password)) gaps.push('Vault password');
  if (aap.enabled !== false) {
    if (!String(aap.hostname || '').trim()) gaps.push('AAP Hostname URL');
    if (!String(aap.organization || '').trim()) gaps.push('Organization Name');
    // Normal wizard Using AAP requires OAuth. Configure AAP allows admin OR OAuth.
    // Callers pass preferredOperation / authWorkflow when available.
    const authWorkflow = helpers.aapAuthWorkflow
      || (helpers.preferredOperation === 'configure-aap'
        ? 'configure-aap'
        : (helpers.preferredOperation === 'install-aap'
          ? 'install-aap'
          : 'normal-aap'));
    if (authWorkflow === 'configure-aap') {
      if (!hasConfiguredSecret(aap.admin_password) && !hasConfiguredSecret(aap.oauth_token)) {
        gaps.push('Admin password or OAuth token');
      }
    } else if (authWorkflow === 'install-aap') {
      if (!hasConfiguredSecret(aap.admin_password)) {
        gaps.push('AAP admin password');
      }
    } else if (authWorkflow === 'openshift-only' || authWorkflow === 'without-aap') {
      // OpenShift API auth does not need Contoller credentials. When Controller
      // apply is also in the effective plan, require Contoller target auth
      // (OAuth or admin) without forcing normal-wizard OAuth-only.
      if (
        helpers.controllerApplyIncluded
        && !hasConfiguredSecret(aap.admin_password)
        && !hasConfiguredSecret(aap.oauth_token)
      ) {
        gaps.push('Admin password or OAuth token');
      }
    } else if (!hasConfiguredSecret(aap.oauth_token)) {
      gaps.push('AAP OAuth token');
    }
    if (aap.galaxy_setup_enabled === true) {
      // Shared contract: inherited General OAuth satisfies same-instance Hub.
      // Do not require a duplicate Galaxy field when oauth_token is usable.
      if (!galaxyTokenSatisfied(aap, { hasConfiguredSecret })) {
        gaps.push('Galaxy API token');
      }
    }
  }
  openshiftConnectionMissing(data).forEach((label) => {
    if (!gaps.includes(label)) gaps.push(label);
  });
  return gaps;
}

function statusFromGaps(gaps, { applicable = true } = {}) {
  if (!applicable) return STEP_STATUS.not_configured;
  if (Array.isArray(gaps) && gaps.length > 0) return STEP_STATUS.needs_attention;
  return STEP_STATUS.complete;
}

/**
 * Whether Bootstrap Execution has been started (Step 6 leaves "not configured").
 * Idle / never-run stays numbered — not a yellow warning.
 */
export function bootstrapExecutionStarted(bootstrapStatus = 'idle') {
  return ['running', 'complete', 'failed', 'interrupted'].includes(String(bootstrapStatus || 'idle'));
}

/**
 * Step 6 sidebar status from actual Bootstrap run state.
 * Does not treat "Step 5 passed" or "user visited Step 6" as success.
 * Idle / ready → numbered. Running → progress. Complete → green. Failed → red.
 * Yellow only when Bootstrap has not started and validation actually blocks Continue.
 *
 * @param {string} bootstrapStatus
 * @param {{ blocked?: boolean, blockGaps?: string[] }} [options]
 */
export function wizardExecutionStepStatus(bootstrapStatus = 'idle', options = {}) {
  const status = String(bootstrapStatus || 'idle');
  const blocked = options.blocked === true;
  const blockGaps = Array.isArray(options.blockGaps) ? options.blockGaps.filter(Boolean) : [];

  if (status === 'running') {
    return { status: STEP_STATUS.running, gaps: [] };
  }
  if (status === 'complete') {
    return { status: STEP_STATUS.complete, gaps: [] };
  }
  if (status === 'failed' || status === 'interrupted') {
    return {
      status: STEP_STATUS.failed,
      gaps: ['Bootstrap did not complete successfully']
    };
  }
  // idle / unknown — never green from Review readiness alone
  if (blocked) {
    return {
      status: STEP_STATUS.needs_attention,
      gaps: blockGaps.length
        ? blockGaps
        : ['Finish required configuration before Bootstrap']
    };
  }
  return { status: STEP_STATUS.not_configured, gaps: [] };
}

/**
 * Authoritative sidebar readiness for all six Init steps.
 * Status icons must match the same readiness gates as Review & Validate —
 * never "visited = complete", and never treat informational notes as gaps.
 *
 * Step 5 (review): green when required checks pass (full wizard prior steps, or
 * focused Quick Action operationReviewCanContinue).
 * Step 6 (execution): numbered until Bootstrap starts; yellow only when blocked
 * or after a failed/interrupted run; green after a successful/complete run (or while running).
 *
 * @param {object} data
 * @param {object} [helpers]
 */
export function wizardInitStepStatuses(data = {}, helpers = {}) {
  const preferredOperation = helpers.preferredOperation
    || helpers.activeQuickOperation
    || null;
  const focusedOp = isInstallConfigureOperation(preferredOperation)
    ? preferredOperation
    : null;
  const installOnly = helpers.installOnly === true
    || focusedOp === 'install-aap'
    || focusedOp === 'install-openshift';
  const step4Accessible = isStep4Accessible(data, { installOnly });
  const setupGaps = wizardStep1Gaps(data, {
    preferredOperation: focusedOp || preferredOperation,
    installOnly
  });
  const gitGaps = wizardGitConfigGaps(data, {
    ...helpers,
    preferredOperation: focusedOp || preferredOperation
  });
  const platformGaps = wizardPlatformConfigGaps(data, helpers);
  const selectionGaps = step4Accessible ? wizardStep4ComponentGaps(data) : [];
  const componentFieldGaps = step4Accessible && typeof helpers.componentRequirementMessages === 'function'
    ? helpers.componentRequirementMessages(data)
    : [];
  const configureGaps = [...selectionGaps, ...componentFieldGaps];

  // Steps 1–3 are always applicable for Bootstrap Init (required configuration domains).
  const setup = {
    status: statusFromGaps(setupGaps),
    gaps: setupGaps
  };
  const path = {
    status: statusFromGaps(gitGaps),
    gaps: gitGaps
  };
  const platforms = {
    status: statusFromGaps(platformGaps),
    gaps: platformGaps
  };

  const configure = step4Accessible
    ? { status: statusFromGaps(configureGaps), gaps: configureGaps }
    : { status: STEP_STATUS.not_configured, gaps: [] };

  const priorBlocking = [
    setup.status === STEP_STATUS.needs_attention,
    path.status === STEP_STATUS.needs_attention,
    platforms.status === STEP_STATUS.needs_attention,
    configure.status === STEP_STATUS.needs_attention
  ].some(Boolean);
  const priorConfigured = [
    setup.status === STEP_STATUS.complete,
    path.status === STEP_STATUS.complete,
    platforms.status === STEP_STATUS.complete,
    configure.status === STEP_STATUS.complete || configure.status === STEP_STATUS.not_configured
  ].every(Boolean);

  let review;
  if (focusedOp) {
    // Same gate as Review & Validate / footer Continue for Install|Configure shortcuts.
    // Same helpers the footer Continue passes. Install AAP on OpenShift cannot pass without the
    // Discover inventory, so dropping it here left the sidebar Review icon on "needs attention"
    // after Discover and mode selection while footer Continue was already enabled.
    const opHelpers = {
      installAapTarget: helpers.installAapTarget,
      openshiftConfigureReview: helpers.openshiftConfigureReview,
      aapInstallDiscoveryInventory: helpers.aapInstallDiscoveryInventory
    };
    const canContinue = operationReviewCanContinue(focusedOp, data, opHelpers);
    const recap = buildOperationRecap(focusedOp, data, opHelpers);
    // Exclude advisory git from gaps (operationReviewCanContinue already ignores it).
    const opGaps = (recap.missing || []).filter(Boolean);
    review = {
      status: canContinue ? STEP_STATUS.complete : STEP_STATUS.needs_attention,
      gaps: canContinue ? [] : (opGaps.length ? opGaps : ['Operation prerequisites incomplete'])
    };
  } else {
    review = {
      status: priorBlocking
        ? STEP_STATUS.needs_attention
        : (priorConfigured ? STEP_STATUS.complete : STEP_STATUS.not_configured),
      gaps: priorBlocking
        ? ['One or more earlier steps still need attention']
        : []
    };
  }

  const bootstrapStatus = helpers.bootstrapStatus || 'idle';
  const execution = wizardExecutionStepStatus(bootstrapStatus, {
    blocked: review.status === STEP_STATUS.needs_attention,
    blockGaps: review.status === STEP_STATUS.needs_attention
      ? ['Finish required configuration before Bootstrap']
      : []
  });

  return {
    setup,
    path,
    platforms,
    configure,
    review,
    execution
  };
}

/**
 * Concise import toast: component count + steps needing attention.
 */
export function buildImportReadinessSummary(data = {}, helpers = {}) {
  const statuses = wizardInitStepStatuses(data, helpers);
  const componentCount = countSelectedCatalogItems(data);
  const attentionSteps = INIT_STEP_IDS.filter((id) => {
    const status = statuses[id]?.status;
    return status === STEP_STATUS.needs_attention || status === STEP_STATUS.failed;
  });
  const labels = {
    setup: 'Step 1',
    path: 'Step 2',
    platforms: 'Step 3',
    configure: 'Step 4',
    review: 'Step 5',
    execution: 'Step 6'
  };
  const attentionCount = attentionSteps.length;
  const componentPart = componentCount === 1
    ? '1 component selected'
    : `${componentCount} components selected`;
  const attentionPart = attentionCount === 0
    ? 'All wizard steps look configured'
    : (attentionCount === 1
      ? `Review 1 step requiring attention (${labels[attentionSteps[0]]})`
      : `Review ${attentionCount} steps requiring attention`);
  return {
    componentCount,
    attentionCount,
    attentionSteps,
    statuses,
    message: `Configuration imported: ${componentPart}. ${attentionPart}.`
  };
}

/**
 * After Import: keep the current wizard step. Fresh sessions stay on Step 1 (setup).
 * Never jumps to Step 4 solely because components were imported.
 */
export function resolvePostImportWizardStep(currentStep = 'setup', { freshSession = false } = {}) {
  if (freshSession) return 'setup';
  if (INIT_STEP_IDS.includes(currentStep)) return currentStep;
  return 'setup';
}
