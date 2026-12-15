/**
 * Quick Action navigation for Step 5 (Phase B2). Pure.
 *
 * 1. Where Step 5 "Previous" and "Edit" return to. A Quick Action that sent the user to Step 5
 *    is remembered (action plus the tab it was on). Normal wizard navigation is unchanged:
 *    Step 4 -> Step 5 -> Previous -> Step 4. Previous is never "browser back".
 * 2. Mapping the resolver's logical edit targets ({ workspace, tab, field }) to real UI places.
 *
 * Only short identifiers are ever stored (action and tab ids). Never a field value, token,
 * URL, or secret. Session state only; never persisted or exported.
 */

export const QUICK_ACTIONS_WITH_REVIEW = Object.freeze([
  'install-aap', 'install-openshift', 'configure-aap', 'configure-openshift'
]);

/** Tabs in the Configure AAP workspace, in display order. */
export const CONFIGURE_AAP_TABS = Object.freeze([
  'general', 'license', 'hub', 'tools', 'galaxy', 'authentication', 'credentials'
]);

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function safeId(value) {
  const text = typeof value === 'string' ? value : '';
  return ID_PATTERN.test(text) ? text : '';
}

/**
 * Remember where a Quick Action sent the user from. Whitelist of keys; every value must look like
 * an identifier (so nothing typed into a field can end up here).
 */
export function captureReviewOrigin(state = {}) {
  const action = QUICK_ACTIONS_WITH_REVIEW.includes(state.action) ? state.action : '';
  if (!action) return null;
  const origin = { action };
  [
    'aapTab',
    'ocpTab',
    'aapInstallerStage',
    'aapInstallConfigTab',
    'agentInstallerStage'
  ].forEach((key) => {
    const value = safeId(state[key]);
    if (value) origin[key] = value;
  });
  return origin;
}

/**
 * Where Step 5 "Previous" goes. A Quick Action origin wins; otherwise the previous wizard step.
 */
export function previousFromReview({ reviewOrigin, initOrder = [], initStep = 'review' } = {}) {
  if (reviewOrigin && QUICK_ACTIONS_WITH_REVIEW.includes(reviewOrigin.action)) {
    return { kind: 'quick-action', origin: reviewOrigin };
  }
  const index = initOrder.indexOf(initStep);
  if (index > 0) return { kind: 'wizard-step', step: initOrder[index - 1] };
  return { kind: 'none' };
}

/** Is a Step 5 "Edit" for this action a return to the place the user came from? */
export function isReturnToOrigin({ reviewOrigin, action, initStep } = {}) {
  return Boolean(reviewOrigin)
    && reviewOrigin.action === action
    && (initStep === 'review' || initStep === 'execution');
}

// ---------------------------------------------------------------------------------------
// Edit targets
// ---------------------------------------------------------------------------------------

const AAP_TAB_FOR_RESOLVER_TAB = Object.freeze({
  general: 'general',
  license: 'license',
  hub: 'hub',
  tools: 'tools',
  galaxy: 'galaxy',
  auth: 'authentication',
  authentication: 'authentication',
  credentials: 'credentials'
});

const AAP_TAB_FOR_FIELD = Object.freeze({
  'aap.vault_password': 'credentials',
  'aap.galaxy_hub_token': 'galaxy',
  'aap.hostname': 'general',
  'aap.organization': 'general',
  'aap.admin_password': 'general',
  'aap.oauth_token': 'general',
  'aap.container_registry_credential': 'hub',
  'aap.container_registry_credential.password': 'hub',
  container_registry_credential: 'hub'
});

const HUB_SUBTAB_FOR_FIELD = Object.freeze({
  'aap.container_registry_credential': 'execution_environment',
  'aap.container_registry_credential.password': 'execution_environment',
  container_registry_credential: 'execution_environment'
});

const TAB_LABEL = Object.freeze({
  general: 'General',
  license: 'License',
  hub: 'Hub',
  tools: 'AAP tools',
  galaxy: 'Galaxy',
  authentication: 'Authentication',
  credentials: 'Credentials'
});

const ACTION_LABEL = Object.freeze({
  'configure-aap': 'Configure AAP',
  'configure-openshift': 'Configure OpenShift',
  'install-aap': 'Install AAP',
  'install-openshift': 'Install OpenShift'
});

const STEP_LABEL = Object.freeze({
  setup: 'Step 1: Environment & Platform Selection',
  path: 'Step 2: Git configuration',
  platforms: 'Step 3: Platform Configuration',
  configure: 'Step 4: Components & Profiles'
});

function quickAapTarget(tab, field, { approximate = false } = {}) {
  const aapTab = AAP_TAB_FOR_FIELD[field] || AAP_TAB_FOR_RESOLVER_TAB[tab] || 'general';
  const hubSubTab = HUB_SUBTAB_FOR_FIELD[field] || null;
  const exact = Boolean(AAP_TAB_FOR_FIELD[field] || AAP_TAB_FOR_RESOLVER_TAB[tab]);
  const hubSuffix = hubSubTab === 'execution_environment' ? ' → Execution Environment' : '';
  return {
    kind: 'quick-action',
    action: 'configure-aap',
    aapTab,
    hubSubTab: hubSubTab || undefined,
    label: `Edit Configure AAP → ${TAB_LABEL[aapTab]}${hubSuffix}`,
    fallback: false,
    approximate: approximate || (!exact && Boolean(tab))
  };
}

function wizardTarget(step, extra = {}) {
  return {
    kind: 'wizard-step',
    step,
    label: `Edit ${STEP_LABEL[step] || step}`,
    fallback: false,
    approximate: false,
    ...extra
  };
}

/** A safe place to send the user when a target cannot be mapped. Never a dead link. */
function fallbackTarget(operation) {
  if (operation && ACTION_LABEL[operation]) {
    return {
      kind: 'quick-action',
      action: operation,
      label: `Edit ${ACTION_LABEL[operation]}`,
      fallback: true,
      approximate: true
    };
  }
  return wizardTarget('platforms', { fallback: true, approximate: true });
}

/**
 * Map a resolver edit target to a real navigation target.
 *
 * @param {{workspace?: string, tab?: string|null, field?: string|null}|null} edit
 * @param {{operation?: string|null}} context operation = the Quick Action focusing Step 5, if any
 * @returns {{kind: 'quick-action'|'wizard-step', label: string, fallback: boolean, approximate: boolean, action?: string, aapTab?: string, step?: string, componentId?: string}}
 */
export function mapEditTarget(edit, { operation = null } = {}) {
  if (!edit || typeof edit !== 'object') return fallbackTarget(operation);
  const workspace = String(edit.workspace || '');
  const tab = edit.tab ? String(edit.tab) : '';
  const field = edit.field ? String(edit.field) : '';

  if (workspace === 'configure-aap') return quickAapTarget(tab, field);

  if (workspace === 'configure-openshift') {
    return {
      kind: 'quick-action',
      action: 'configure-openshift',
      ocpTab: 'general',
      label: 'Edit Configure OpenShift',
      fallback: false,
      approximate: Boolean(tab)
    };
  }

  if (workspace === 'platform') {
    if (field === 'aap.vault_password') {
      return operation === 'configure-aap'
        ? quickAapTarget('credentials', field)
        : wizardTarget('setup');
    }
    if (tab === 'aap') {
      return operation === 'configure-aap' ? quickAapTarget('general', field) : wizardTarget('platforms');
    }
    if (tab === 'openshift') {
      return operation === 'configure-openshift'
        ? {
          kind: 'quick-action',
          action: 'configure-openshift',
          ocpTab: 'general',
          label: 'Edit Configure OpenShift → General',
          fallback: false,
          approximate: false
        }
        : wizardTarget('platforms');
    }
    return fallbackTarget(operation);
  }

  if (workspace === 'components') {
    return wizardTarget('configure', {
      componentId: safeId(tab) || undefined,
      label: tab ? `Edit component ${tab} (Step 4)` : 'Edit Step 4: Components & Profiles'
    });
  }

  if (workspace === 'git') return wizardTarget('path');

  return fallbackTarget(operation);
}
