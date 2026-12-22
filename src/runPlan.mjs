/**
 * Run plan resolver (Phase B1). Pure: no I/O, no API calls, no mutation, no execution.
 *
 *   resolveRunPlan({ data, scope }) -> plan
 *
 * Three inputs stay separate and only meet here:
 *   1. saved configuration   (`data`, never modified; deep clone is the only thing touched)
 *   2. selected components   (Step 4 selection inside `data`)
 *   3. temporary run scope   (`scope`, session-local; never saved, never exported)
 *
 * The plan answers: what will Bootstrap run, what is skipped this time, what does the run
 * depend on, what is wrong and where to fix it, and what is the canonical fingerprint of all
 * of that. It separates the REQUESTED scope from the EXECUTABLE scope. The Bootstrap engine
 * (`infra.ado`) can only include or exclude what it has flags for. Where the request is finer
 * than the engine, the plan reports a limitation. It never pretends.
 *
 * Operation boundaries the engine really enforces (audited in infra.ado, read-only):
 *   - Component operations: all-or-nothing per run (components run in "full" mode).
 *   - Configuration actions with their own flag: Galaxy setup, Hub publish (ADO / preflight
 *     collections), Hub EE push, gateway auth, Keycloak onboarding, license attach, dedicated
 *     Hub Postgres. Excluding one clears that flag in the effective configuration.
 *   - Controller apply is ONE bundle (organization ensure, inventories, projects, credentials,
 *     EE records, job and workflow templates). There are no per-object flags. It runs in "full"
 *     mode and is skipped in "standalone" (AAP tabs only), "vars-only" and "install-aap".
 *   - "Standalone" cannot carry components. Components and "AAP tabs only" never share a run.
 *   - Galaxy setup also edits the organization's Galaxy credential list. That cannot be split off.
 *
 * Legacy input (`aap.standalone_run`, `aap.hub_update_collection_only`, `hub.update_only`,
 * `hub.publish_ado_collection`, `hub.publish_preflight_collections`, `hub.push_ee`) is honored
 * with the same precedence server.js uses (see standaloneRun.mjs).
 *
 * A saved legacy standalone flag decides the run only when NO scope was requested ("run everything
 * saved", today's behavior). A focused request (a Quick Action, or a wizard run with something left
 * out) is an explicit statement of what to run, so the flag is IGNORED for it and the plan says so
 * (`legacy-standalone-ignored`). The engine is derived from the scope, and the effective copy
 * carries the flags that match, so a flag saved by an older configuration can never silently
 * replace a reviewed scope. The "Run AAP tabs only" checkbox that used to set the flag is retired;
 * Configure AAP now expresses it as a scope.
 *
 * Secrets: the plan never contains credential values. `plan.effectiveData` holds the full
 * effective configuration (with secrets) but is NON-ENUMERABLE, so JSON.stringify(plan), spread
 * and structured logging never see it. The fingerprint has two parts:
 *   - `fingerprint.structure`: SHA-256 of the canonical plan with every secret reduced to
 *     present/absent. Safe to log. It never changes when only a secret VALUE changes.
 *   - `bindPlanFingerprint(plan, mac)`: a keyed tag over the structure plus the relevant secret
 *     values. The caller supplies `mac`, an HMAC with a random per-session key held in memory
 *     only. Plain hashes of low-entropy secrets can be brute-forced, so no unkeyed secret-derived
 *     value is ever produced. Never persist, export or log the bound tag.
 *
 * A fingerprint is a stale-plan detector, not authorization.
 */

import { applyStandaloneRun, isStandaloneRun } from './standaloneRun.mjs';
import { GATEWAY_TLS_MODE, gatewayTlsMode } from './keycloakGatewayTls.mjs';
import {
  PLATFORM_GROUPS,
  liveSelectedApps,
  liveSelectedOptions,
  reconcileLiveComponentSelection
} from './effectiveSelection.mjs';
import { componentRequirementMessages, openshiftConnectionMissing } from './componentReadiness.mjs';
import { wizardPlatformConfigGaps } from './wizardArchitecture.mjs';
import {
  evaluateRegistryCredentialAdmission,
  REGISTRY_CREDENTIAL_GAP_LABEL,
  REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL,
  registryCredentialAdmissionGap
} from './aapSharedToken.mjs';
import { OCP_ADO_OPERATOR_APPS } from './openshiftConfigureFlow.mjs';
import {
  grafanaOidcRequested,
  resolveGrafanaOidcSettings,
  savedRhbkKeycloakConfigured
} from './grafanaOidc.mjs';
import { applyConfigureExecutionSelection } from './configureExecutionSelection.mjs';
import {
  resolveOpenShiftOauthSettings,
  resolveOpenShiftOidcClientId
} from './rhbkClients.mjs';

export const RUN_PLAN_VERSION = 1;

export const RUN_MODES = Object.freeze(['wizard', 'quick-only', 'quick-plus-selected']);

export const RUN_ENTRIES = Object.freeze(['configure-aap', 'configure-openshift', 'install-aap']);

export const ENGINE_MODES = Object.freeze(['full', 'standalone', 'vars-only', 'install-aap', 'none']);

/** Stable operation ids. Component operations are `component:<id>` and `option:<group>/<id>`. */
export const ACTION_IDS = Object.freeze({
  controllerApply: 'aap.controller_apply',
  galaxySetup: 'aap.galaxy_setup',
  hubPublishAdo: 'aap.hub_publish_ado',
  hubPublishPreflight: 'aap.hub_publish_preflight',
  hubPushEe: 'aap.hub_push_ee',
  gatewayAuth: 'aap.gateway_auth',
  onboard: 'aap.onboard',
  licenseAttach: 'aap.license_attach',
  dedicatedHubPostgres: 'aap.dedicated_hub_postgres',
  install: 'aap.install'
});

const CONTROLLER_APPLY_CONTAINS = Object.freeze([
  'organization (create only, never updated)',
  'inventories',
  'projects',
  'credentials',
  'execution environment records',
  'job templates',
  'workflow templates'
]);

/**
 * What Controller apply really does, per object, read from infra.ado
 * roles/bootstrap_controller (not from what the form intends). "Applying existing configuration"
 * is not read-only: every object below is created when missing and, unless noted, UPDATED when it
 * already exists. Writing the configuration files locally (generate_aap_configs) is a separate,
 * earlier step that touches no Controller.
 */
export const CONTROLLER_APPLY_EFFECTS = Object.freeze([
  Object.freeze({
    object: 'organization',
    behavior: 'create-only',
    detail: 'Looked up first. Created (name only) when missing. An existing organization is never updated.',
    evidence: 'roles/bootstrap_controller/tasks/ensure_controller_organization.yml'
  }),
  Object.freeze({
    object: 'inventories',
    behavior: 'create-or-update',
    detail: 'Created when missing. An existing inventory with the same name is updated to the generated values.',
    evidence: 'roles/bootstrap_controller/tasks/ensure_controller_inventory.yml (ansible.controller.inventory state: present)'
  }),
  Object.freeze({
    object: 'projects',
    behavior: 'create-or-update',
    detail: 'Created when missing, or updated to the generated SCM settings. A project SCM sync is then started.',
    evidence: 'roles/bootstrap_controller/tasks/apply_one_controller_project.yml, sync_controller_projects_before_templates.yml'
  }),
  Object.freeze({
    object: 'credentials',
    behavior: 'create-or-update',
    detail: 'Created when missing or updated. The module re-sends secret values on every apply (update_secrets defaults to true), so a stored secret is overwritten by the value in this configuration.',
    evidence: 'roles/bootstrap_controller/tasks/apply_one_controller_credential.yml (ansible.controller.credential)'
  }),
  Object.freeze({
    object: 'execution environment records',
    behavior: 'create-missing',
    detail: 'Existing records are skipped. Only missing ones are created.',
    evidence: 'roles/bootstrap_controller/tasks/skip_existing_execution_environments.yml'
  }),
  Object.freeze({
    object: 'inventory sources, hosts, groups, labels',
    behavior: 'create-or-update',
    detail: 'Created when missing, otherwise updated to the generated values.',
    evidence: 'roles/bootstrap_controller/tasks/apply_one_controller_*.yml'
  }),
  Object.freeze({
    object: 'job templates and workflow templates',
    behavior: 'create-or-update',
    detail: 'Created when missing, otherwise updated to the generated values (survey, playbook, credentials, workflow nodes).',
    evidence: 'roles/bootstrap_controller/tasks/apply_aap_25_plus.yml (infra.aap_configuration dispatch)'
  }),
  Object.freeze({
    object: 'Controller setting GALAXY_IGNORE_CERTS',
    behavior: 'patch-when-opted-in',
    detail: 'Changed only when the form opted in to ignoring Galaxy certificates. Otherwise untouched.',
    evidence: 'roles/bootstrap_controller/tasks/main.yml'
  }),
  Object.freeze({
    object: 'Git repository for the generated bootstrap repo',
    behavior: 'push-when-git-mode-push',
    detail: 'The generated repo is committed and pushed only when the Git mode is push. Controller reads it on the next project sync.',
    evidence: 'roles/bootstrap_controller/tasks/main.yml (git mode)'
  })
]);

/**
 * OpenShift options whose Bootstrap task changes the CLUSTER directly. Each task needs both the
 * option in component_options.openshift and the matching openshift.* flag. It does NOT look at
 * `components`. The flag default is what Bootstrap assumes when the form leaves it unset.
 */
export const OPENSHIFT_CLUSTER_PREP = Object.freeze({
  admin_htpasswd: Object.freeze({ flag: 'install_htpasswd_during_bootstrap', defaultOn: false, what: 'the admin HTPasswd identity provider and its OAuth setting' }),
  integrated_image_registry: Object.freeze({ flag: 'install_image_registry_during_bootstrap', defaultOn: true, what: 'the integrated image registry (storage and operator configuration)' }),
  nfs_csi: Object.freeze({ flag: 'install_nfs_during_bootstrap', defaultOn: true, what: 'the NFS CSI driver and its storage class' }),
  iscsi_csi: Object.freeze({ flag: 'install_iscsi_during_bootstrap', defaultOn: true, what: 'the iSCSI CSI driver and its storage class' })
});

/** Limitations that mean "what was requested for this run cannot be done as requested". */
export const SCOPE_BLOCKING_LIMITATIONS = Object.freeze([
  'component-exclusion-unsupported',
  'controller-apply-required-by-components',
  'controller-apply-not-executable',
  'selected-components-not-runnable'
]);

const EVIDENCE = Object.freeze({
  bundle: 'infra.ado roles/bootstrap_controller/tasks/apply_aap_25_plus.yml',
  standalone: 'infra.ado roles/bootstrap_controller/tasks/main.yml (stop after standalone AAP tab work)',
  galaxy: 'infra.ado roles/bootstrap_generate_env_vars/templates/aap_config_vars.yml.j2 (galaxy_setup_enabled)',
  install: 'infra.ado roles/bootstrap_controller/tasks/main.yml (skip Controller configure during full AAP install)'
});

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value === undefined ? null : value));
}

function uniqueSorted(values) {
  return [...new Set(list(values).map((v) => String(v)))].sort();
}

function ensureObject(parent, key) {
  if (!isPlainObject(parent[key])) parent[key] = {};
  return parent[key];
}

// ---------------------------------------------------------------------------
// Legacy hub.* flags. server.js lets an explicit `hub.<flag>` override `aap.hub_<flag>`.
// ---------------------------------------------------------------------------

function hubFlag(data, hubKey, aapKey) {
  const hub = isPlainObject(data?.hub) ? data.hub : null;
  if (hub && hub[hubKey] !== undefined) return hub[hubKey] === true;
  return data?.aap?.[aapKey] === true;
}

function setHubFlag(copy, hubKey, aapKey, value) {
  ensureObject(copy, 'aap')[aapKey] = value;
  if (isPlainObject(copy.hub) && copy.hub[hubKey] !== undefined) copy.hub[hubKey] = value;
}

/** Write the interpreted legacy hub.* values into aap.* so the effective copy is self-consistent. */
function normalizeLegacyHubFlags(copy) {
  if (!isPlainObject(copy.hub)) return;
  [
    ['publish_ado_collection', 'hub_publish_ado_collection'],
    ['publish_preflight_collections', 'hub_publish_preflight_collections'],
    ['push_ee', 'hub_push_ee']
  ].forEach(([hubKey, aapKey]) => {
    if (copy.hub[hubKey] !== undefined) ensureObject(copy, 'aap')[aapKey] = copy.hub[hubKey] === true;
  });
}

// ---------------------------------------------------------------------------
// Operation catalog
// ---------------------------------------------------------------------------

function activeOnboardTenants(aap) {
  const tenants = aap?.onboard?.tenants;
  if (!Array.isArray(tenants)) return [];
  return tenants.filter((t) => t && t.enabled !== false && String(t.organization || '').trim());
}

const AUTH_KEYS = ['keycloak_oidc', 'ldap', 'keycloak_saml'];

function enabledAuthKeys(data) {
  const auth = data?.aap?.auth || {};
  return AUTH_KEYS.filter((key) => auth[key]?.enabled === true);
}

function licenseRequested(data) {
  if (data?.pre_installs?.install_aap === true) return false;
  return data?.pre_installs?.attach_aap_license === true
    || data?.pre_installs?.aap?.license_only === true
    || data?.component_config?.aap?.license_only === true;
}

/**
 * Configuration actions the engine can include or exclude on its own (own flag).
 * `disable(copy)` clears exactly the flag(s) the engine reads.
 */
const ACTION_DEFS = Object.freeze([
  {
    id: ACTION_IDS.galaxySetup,
    label: 'Galaxy credentials setup',
    tab: 'galaxy',
    enabled: (d) => d?.aap?.galaxy_setup_enabled === true,
    disable: (c) => { ensureObject(c, 'aap').galaxy_setup_enabled = false; },
    sideEffects: [
      {
        effect: 'Creates the Galaxy credentials and attaches them to the organization. Only the organization\'s Galaxy credential list changes. Attaching cannot be split from creating.',
        evidence: EVIDENCE.galaxy
      },
      {
        effect: 'In an "AAP tabs only" run, creates the form organization when it is missing (name only; an existing organization is never updated).',
        evidence: EVIDENCE.standalone,
        onlyInEngine: 'standalone'
      }
    ]
  },
  {
    id: ACTION_IDS.hubPublishAdo,
    label: 'Publish ADO collection to Hub',
    tab: 'hub',
    enabled: (d) => hubFlag(d, 'publish_ado_collection', 'hub_publish_ado_collection'),
    disable: (c) => setHubFlag(c, 'publish_ado_collection', 'hub_publish_ado_collection', false)
  },
  {
    id: ACTION_IDS.hubPublishPreflight,
    label: 'Publish Preflight collections to Hub',
    tab: 'hub',
    enabled: (d) => hubFlag(d, 'publish_preflight_collections', 'hub_publish_preflight_collections'),
    disable: (c) => setHubFlag(c, 'publish_preflight_collections', 'hub_publish_preflight_collections', false)
  },
  {
    id: ACTION_IDS.hubPushEe,
    label: 'Push execution environment to Hub',
    tab: 'hub',
    enabled: (d) => hubFlag(d, 'push_ee', 'hub_push_ee'),
    disable: (c) => setHubFlag(c, 'push_ee', 'hub_push_ee', false),
    sideEffects: [
      {
        effect: 'In an "AAP tabs only" run, creates the form organization when it is missing and the EE record is created (name only).',
        evidence: EVIDENCE.standalone,
        onlyInEngine: 'standalone'
      }
    ]
  },
  {
    id: ACTION_IDS.gatewayAuth,
    label: 'Gateway authentication',
    tab: 'auth',
    enabled: (d) => enabledAuthKeys(d).length > 0,
    disable: (c) => {
      const auth = c?.aap?.auth;
      if (!isPlainObject(auth)) return;
      AUTH_KEYS.forEach((key) => {
        if (isPlainObject(auth[key])) auth[key].enabled = false;
      });
    }
  },
  {
    id: ACTION_IDS.onboard,
    label: 'Organization onboarding',
    tab: 'onboard',
    enabled: (d) => d?.aap?.onboard?.enabled === true && activeOnboardTenants(d.aap).length > 0,
    disable: (c) => {
      if (isPlainObject(c?.aap?.onboard)) c.aap.onboard.enabled = false;
    }
  },
  {
    id: ACTION_IDS.licenseAttach,
    label: 'Attach AAP license',
    tab: 'license',
    enabled: licenseRequested,
    disable: (c) => {
      if (isPlainObject(c.pre_installs)) {
        if (c.pre_installs.attach_aap_license !== undefined) c.pre_installs.attach_aap_license = false;
        if (isPlainObject(c.pre_installs.aap) && c.pre_installs.aap.license_only !== undefined) {
          c.pre_installs.aap.license_only = false;
        }
      }
      if (isPlainObject(c.component_config?.aap) && c.component_config.aap.license_only !== undefined) {
        c.component_config.aap.license_only = false;
      }
    }
  },
  {
    id: ACTION_IDS.dedicatedHubPostgres,
    label: 'Dedicated Hub Postgres',
    tab: 'hub',
    // Lives in Step 4 as an AAP group option and in Configure AAP as an action. One id for both.
    enabled: (d) => list(d?.component_options?.aap).includes('dedicated_hub_postgres'),
    disable: (c) => {
      if (Array.isArray(c.component_options?.aap)) {
        c.component_options.aap = c.component_options.aap.filter((id) => id !== 'dedicated_hub_postgres');
      }
    }
  }
]);

const INSTALL_DEF = Object.freeze({
  id: ACTION_IDS.install,
  label: 'Install AAP',
  tab: 'install',
  enabled: (d) => d?.pre_installs?.install_aap === true,
  disable: (c) => { ensureObject(c, 'pre_installs').install_aap = false; }
});

const ALL_ACTION_DEFS = Object.freeze([...ACTION_DEFS, INSTALL_DEF]);
const DEF_BY_ID = new Map([[ACTION_IDS.controllerApply, null], ...ALL_ACTION_DEFS.map((d) => [d.id, d])]);

export const AAP_TAB_ACTIONS = Object.freeze([
  ACTION_IDS.galaxySetup, ACTION_IDS.hubPublishAdo, ACTION_IDS.hubPublishPreflight, ACTION_IDS.hubPushEe,
  ACTION_IDS.gatewayAuth, ACTION_IDS.onboard, ACTION_IDS.licenseAttach, ACTION_IDS.dedicatedHubPostgres
]);

/**
 * True when the payload enables any Configure AAP configuration action the planner
 * recognizes (Hub publish, Galaxy setup, gateway auth, license attach, onboard, …).
 * Used by the Bootstrap empty-payload gate so focused AAP-only work is not rejected
 * merely because components/platforms are empty. Same ACTION_DEFS as resolveRunPlan —
 * not a Hub-only special case.
 */
export function payloadHasEnabledAapConfigurationWork(data) {
  return ACTION_DEFS.some((def) => {
    try {
      return def.enabled(data) === true;
    } catch {
      return false;
    }
  });
}

/**
 * The explicit mapping from each Quick Action to the engine operations it invokes. This is the
 * single place that says what a Quick Action means. The resolver reads `groups` and `owns` from
 * here; the rest is documentation that tests pin to resolver behavior.
 *
 * A Quick Action never adds "its" component group by default. A group is kept in the effective
 * copy only when this table lists it AND the saved configuration already has something selected
 * in it. A disabled configuration action is never switched on.
 */
export const QUICK_ACTION_MAP = deepFreeze({
  'configure-aap': {
    label: 'Configure AAP',
    invokes: [...AAP_TAB_ACTIONS],
    invokesOnlyWhenEnabledInSavedConfig: true,
    groups: [],
    effectiveCopy: {
      quickOnly: 'Components removed. The "AAP tabs only" flags are set in the effective copy (aap.standalone_run, aap.hub_update_collection_only); the saved configuration is not changed.',
      quickPlusSelected: 'Selected components stay. No flag is set. The engine runs in full mode.'
    },
    engine: { quickOnly: 'standalone', quickPlusSelected: 'full' },
    runsAlone: true,
    requires: { quickOnly: [], quickPlusSelected: [ACTION_IDS.controllerApply] },
    inseparable: [
      'Galaxy credentials are created and attached to the organization together.',
      'Galaxy setup and the Hub EE push share one container registry credential.',
      'In an "AAP tabs only" run a missing organization is created (name only; an existing one is never updated).'
    ],
    limitations: [
      'Controller apply cannot be requested on its own. "AAP tabs only" never applies the Controller bundle.',
      'Saved "variables only" does not apply here: a Quick Action that runs only AAP actions applies them.'
    ],
    evidence: 'infra.ado roles/bootstrap_controller/tasks/main.yml (standalone_run stops after the AAP tabs)'
  },
  'configure-openshift': {
    label: 'Configure OpenShift',
    invokes: [
      'option:openshift/<option> and operator component:<app> saved in Configure OpenShift (playbooks and Controller templates are generated)',
      ...Object.keys(OPENSHIFT_CLUSTER_PREP).map((id) => `option:openshift/${id} (changes the cluster directly during Bootstrap when openshift.${OPENSHIFT_CLUSTER_PREP[id].flag} is on)`)
    ],
    invokesOnlyWhenEnabledInSavedConfig: true,
    groups: ['openshift'],
    effectiveCopy: {
      quickOnly: 'Only Configure OpenShift operations are kept: OpenShift options and operator apps. Catalog components such as RHBK stay saved and are removed from execution. Supporting configuration those operations still need (for example RHBK TLS settings for OAuth) stays on the run copy. Nothing is added.',
      quickPlusSelected: 'Nothing is removed. Configure OpenShift stays as saved plus the other selected components.'
    },
    engine: { quickOnly: 'full', quickPlusSelected: 'full' },
    runsAlone: true,
    requires: { quickOnly: [ACTION_IDS.controllerApply], quickPlusSelected: [ACTION_IDS.controllerApply] },
    inseparable: [
      'Generated playbooks and Controller templates need Controller apply, which creates or updates Controller objects (see the Controller apply effects).',
      'Controller apply covers every object generated for this run, including the shared inventory, project and credentials, not only the OpenShift templates.',
      'Cluster preparation options change the OpenShift cluster during Bootstrap, not only at job time, whenever their openshift.*_during_bootstrap flag is on.'
    ],
    limitations: [
      'With nothing saved under OpenShift there is nothing to run. The scope is blocked, not widened.',
      'Needs AAP enabled to apply to Controller. Without it the engine only generates files.'
    ],
    evidence: 'infra.ado roles/bootstrap_controller/tasks/main.yml (cluster prep tasks, apply_aap_25_plus.yml)'
  },
  'install-aap': {
    label: 'Install AAP',
    invokes: [ACTION_IDS.install],
    invokesOnlyWhenEnabledInSavedConfig: true,
    groups: [],
    effectiveCopy: {
      quickOnly: 'The saved configuration is used as is. The engine itself skips components, Controller apply and AAP tabs during a full install.',
      quickPlusSelected: 'Not supported: a full install cannot carry components in the same run.'
    },
    engine: { quickOnly: 'install-aap', quickPlusSelected: 'install-aap' },
    runsAlone: true,
    requires: { quickOnly: [], quickPlusSelected: [] },
    inseparable: [
      'The install changes the target platform (operator subscription and AAP custom resources on OpenShift).',
      'Component generation, Controller apply and the AAP tabs are skipped while the install runs.'
    ],
    limitations: [
      'Install plus selected components is reported as not executable. Run the components after the install.'
    ],
    evidence: 'infra.ado roles/bootstrap_controller/tasks/main.yml (install_aap_on_openshift.yml; Controller configure skipped during full install)'
  }
});

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** Which saved settings a Quick Action owns when it runs by itself or alongside selected components. */
const ENTRY_DEFS = Object.freeze({
  'configure-aap': {
    label: QUICK_ACTION_MAP['configure-aap'].label,
    groups: QUICK_ACTION_MAP['configure-aap'].groups,
    ownsAction: (def) => def.id !== ACTION_IDS.install
  },
  'configure-openshift': {
    label: QUICK_ACTION_MAP['configure-openshift'].label,
    groups: QUICK_ACTION_MAP['configure-openshift'].groups,
    ownsAction: () => false
  },
  'install-aap': {
    label: QUICK_ACTION_MAP['install-aap'].label,
    groups: QUICK_ACTION_MAP['install-aap'].groups,
    ownsAction: (def) => def.id === ACTION_IDS.install
  }
});

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

function normalizeScope(raw) {
  const input = isPlainObject(raw) ? raw : {};
  const mode = input.mode === undefined || input.mode === null ? 'wizard' : String(input.mode);
  const entry = input.entry === undefined || input.entry === null || input.entry === ''
    ? null
    : String(input.entry);
  return {
    mode,
    entry,
    includeActions: uniqueSorted(input.includeActions),
    excludeActions: uniqueSorted(input.excludeActions)
  };
}

// ---------------------------------------------------------------------------
// Component helpers
// ---------------------------------------------------------------------------

function componentOperations(live) {
  const ops = [];
  liveSelectedApps(live).forEach((app) => {
    ops.push({ id: `component:${app}`, kind: 'component', label: app, app });
  });
  liveSelectedOptions(live).forEach(({ group, id }) => {
    if (group === 'aap' && id === 'dedicated_hub_postgres') return; // modeled as a configuration action
    ops.push({ id: `option:${group}/${id}`, kind: 'component-option', label: `${group}/${id}`, group, option: id });
  });
  return ops;
}

function groupOfApp(live, app) {
  return PLATFORM_GROUPS.find((group) => list(live.component_apps?.[group]).includes(app)) || '';
}

/** Configure OpenShift owns cluster options and operator apps, not catalog components such as RHBK. */
const CONFIGURE_OPENSHIFT_OPERATOR_APPS = new Set(OCP_ADO_OPERATOR_APPS.map((item) => item.id));

function configureOpenShiftOwnsApp(app) {
  return CONFIGURE_OPENSHIFT_OPERATOR_APPS.has(String(app || ''));
}

function savedRhbkSelected(data) {
  return list(data?.component_apps?.openshift).includes('rhbk')
    || list(data?.components).includes('rhbk');
}

/**
 * Configure OpenShift only: drop catalog apps from execution in the run copy.
 * Saved wizard configuration is never passed here.
 *
 * Execution scope and configuration scope stay independent: excluding RHBK (or
 * cert-manager) from this run must not delete supporting TLS / issuer / CA
 * settings that Configure OpenShift OAuth still needs. Execution options for
 * those apps are still removed so leftover config cannot authorize playbooks.
 */
function narrowConfigureOpenShiftQuickOnly(copy) {
  if (!isPlainObject(copy.component_apps)) copy.component_apps = {};
  const kept = [];
  const removed = [];
  list(copy.component_apps.openshift).forEach((app) => {
    if (configureOpenShiftOwnsApp(app)) kept.push(app);
    else removed.push(app);
  });
  copy.component_apps.openshift = kept;
  if (Array.isArray(copy.components)) {
    copy.components = copy.components.filter((id) => !removed.includes(id));
  }
  if (Array.isArray(copy.selected_component_apps)) {
    copy.selected_component_apps = copy.selected_component_apps.filter((id) => !removed.includes(id));
  }
  const oauthRhbk = list(copy.component_options?.openshift).includes('oauth_rhbk');
  removed.forEach((app) => {
    const keepSupporting = oauthRhbk && (app === 'rhbk' || app === 'cert_manager');
    if (!keepSupporting && isPlainObject(copy.component_config)) delete copy.component_config[app];
    if (isPlainObject(copy.component_options) && app !== 'openshift') delete copy.component_options[app];
  });
  keepOpenShiftOauthSupportingConfig(copy, kept);
}

/**
 * Keep saved RHBK and cert-manager *configuration* for a focused OAuth run.
 * Does not put those apps back into component_apps or component_options.
 */
function keepOpenShiftOauthSupportingConfig(copy, keptApps) {
  if (!list(copy?.component_options?.openshift).includes('oauth_rhbk')) return;
  const kept = new Set(list(keptApps));
  const ingressOption = list(copy.component_options?.openshift).includes('update_default_ingress');
  if (
    !kept.has('cert_manager')
    && !ingressOption
    && isPlainObject(copy.component_config?.cert_manager)
    && copy.component_config.cert_manager.update_default_ingress === true
  ) {
    copy.component_config.cert_manager.update_default_ingress = false;
  }
}

/**
 * OAuth with RHBK inherits Keycloak connection from the saved RHBK component while that
 * component is selected. A Configure OpenShift only run does not deploy RHBK, so the
 * inherited connection is written onto openshift.oauth_rhbk in the run copy only.
 */
function materializeOpenShiftOauthFromSavedRhbk(copy, saved) {
  if (!list(copy?.component_options?.openshift).includes('oauth_rhbk')) return;
  if (!savedRhbkSelected(saved)) return;
  const settings = resolveOpenShiftOauthSettings(saved, {
    isSelected: (id) => id === 'rhbk'
  });
  if (!isPlainObject(copy.openshift)) copy.openshift = {};
  if (!isPlainObject(copy.openshift.oauth_rhbk)) copy.openshift.oauth_rhbk = {};
  const oauth = copy.openshift.oauth_rhbk;
  if (settings.hostname) oauth.keycloak_hostname = settings.hostname;
  if (settings.realm) oauth.realm = settings.realm;
  if (settings.adminUser) oauth.admin_user = settings.adminUser;
  const savedPassword = saved?.component_config?.rhbk?.admin_password;
  if (savedPassword) oauth.admin_password = savedPassword;
  const clientId = resolveOpenShiftOidcClientId(saved) || settings.clientId;
  if (clientId && !String(oauth.client_id || '').trim()) oauth.client_id = clientId;
}

/**
 * Grafana OIDC may consume saved RHBK connection settings without selecting
 * RHBK for execution. Restore that supporting configuration in the run copy
 * only. Do not add rhbk to component_apps or component_options.
 */
function keepGrafanaOidcSupportingRhbk(copy, saved) {
  if (!grafanaOidcRequested(copy) && !grafanaOidcRequested(saved)) return;
  const savedRhbk = saved?.component_config?.rhbk;
  const settingsPreview = resolveGrafanaOidcSettings({
    ...saved,
    ...copy,
    component_config: {
      ...(saved.component_config || {}),
      ...(copy.component_config || {}),
      rhbk: (copy.component_config && copy.component_config.rhbk) || savedRhbk,
      grafana: (copy.component_config && copy.component_config.grafana) || saved.component_config?.grafana
    }
  });
  if (!savedRhbkKeycloakConfigured(saved) && !settingsPreview.hostname) return;
  if (!isPlainObject(copy.component_config)) copy.component_config = {};
  if (savedRhbk && typeof savedRhbk === 'object' && !isPlainObject(copy.component_config.rhbk)) {
    copy.component_config.rhbk = clone(savedRhbk);
  }
  const rhbkRunning = list(copy.component_apps?.openshift).includes('rhbk')
    || list(copy.components).includes('rhbk');
  if (!rhbkRunning && isPlainObject(copy.component_options)) {
    delete copy.component_options.rhbk;
  }
  const settings = resolveGrafanaOidcSettings({
    ...saved,
    ...copy,
    component_config: {
      ...(saved.component_config || {}),
      ...(copy.component_config || {}),
      rhbk: copy.component_config.rhbk || savedRhbk,
      grafana: copy.component_config.grafana || saved.component_config?.grafana
    }
  });
  if (!isPlainObject(copy.component_config.grafana)) copy.component_config.grafana = {};
  if (!isPlainObject(copy.component_config.grafana.oidc)) copy.component_config.grafana.oidc = {};
  const oidc = copy.component_config.grafana.oidc;
  const incompleteIssuer = String(oidc.issuer || '').trim() && !/\/realms\/[^/?#]+/i.test(String(oidc.issuer || ''));
  if (settings.derivedIssuer && (oidc.issuer_manual !== true || incompleteIssuer)) {
    oidc.issuer = settings.derivedIssuer;
    oidc.issuer_derived = settings.derivedIssuer;
    if (incompleteIssuer) oidc.issuer_manual = false;
  }
  if (settings.hostname) {
    oidc.keycloak_hostname = settings.hostname;
    if (!oidc.keycloak_url) oidc.keycloak_url = settings.keycloakUrl;
  }
  if (settings.realm) oidc.realm = settings.realm;
  oidc.verify_ssl = settings.verifySsl;
  oidc.skip_tls_verify = settings.skipTls;
}

/**
 * Remove component selections that are not kept. Keeps AAP configuration state
 * (component_options.aap, component_config.aap / aap_hub_harden) because those belong to the
 * AAP configuration actions, not to components.
 */
function stripComponents(copy, { keepGroups = [] } = {}) {
  const keep = new Set(keepGroups);
  const removedApps = new Set();

  PLATFORM_GROUPS.forEach((group) => {
    if (keep.has(group)) return;
    list(copy.component_apps?.[group]).forEach((app) => removedApps.add(app));
    if (copy.component_apps) copy.component_apps[group] = [];
    if (copy.component_options) delete copy.component_options[group];
  });

  let components = list(copy.components);
  if (components.includes('all')) components = [...keep];
  components = components.filter((id) => (PLATFORM_GROUPS.includes(id) ? keep.has(id) : !removedApps.has(id)));
  copy.components = components;
  if (components.length) copy.component = components[0]; else delete copy.component;
  if (Array.isArray(copy.platform)) copy.platform = copy.platform.filter((id) => keep.has(id));
  copy.selected_component_apps = [];

  if (isPlainObject(copy.component_config)) {
    removedApps.forEach((app) => { delete copy.component_config[app]; });
  }
}

// ---------------------------------------------------------------------------
// Secrets: canonicalization and relevance
// ---------------------------------------------------------------------------

const SECRET_KEY_RE = /(password|passwd|passphrase|token|secret|private_?key|api_?key|ssh_?key|kubeconfig|pull_?secret|authorization|bearer|cookie)/i;
const UI_ONLY_KEYS = new Set(['selected_component_apps']);

function secretIsSet(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return Boolean(value.trim()) && value.trim() !== '[redacted]';
  if (Array.isArray(value)) return value.length > 0;
  if (isPlainObject(value)) return Object.keys(value).length > 0;
  return true;
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/**
 * Walk the effective configuration. Secret leaves become `{ "$secret": "set" | "unset" }` in
 * the structure and are collected as slots (path + canonical value, value never stored in the plan).
 */
function scrubForFingerprint(data, isDropped) {
  const slots = [];
  const walk = (value, path, keyName) => {
    if (isDropped(path)) return undefined;
    if (keyName && SECRET_KEY_RE.test(keyName)
      && value !== null && value !== undefined && typeof value !== 'boolean') {
      slots.push({ path, set: secretIsSet(value), canonical: stableStringify(value) });
      return { $secret: secretIsSet(value) ? 'set' : 'unset' };
    }
    if (Array.isArray(value)) {
      return value.map((item, index) => walk(item, `${path}[${index}]`, ''));
    }
    if (isPlainObject(value)) {
      const out = {};
      Object.keys(value).sort().forEach((key) => {
        if (!path && UI_ONLY_KEYS.has(key)) return;
        const next = walk(value[key], path ? `${path}.${key}` : key, key);
        if (next !== undefined) out[key] = next;
      });
      return out;
    }
    return value === undefined ? null : value;
  };
  const structure = walk(data, '', '');
  return { structure, slots };
}

function relevanceContext(included, engine) {
  const ids = new Set(included);
  const anyOf = (list2) => list2.some((id) => ids.has(id));
  const anyPrefix = (prefix) => [...ids].some((id) => id.startsWith(prefix));
  return {
    engine,
    has: (id) => ids.has(id),
    anyOf,
    aapUsed: anyPrefix('aap.'),
    openshiftUsed: anyPrefix('component:') || anyPrefix('option:') || anyPrefix('cluster:') || ids.has(ACTION_IDS.install)
  };
}

const SECRET_RULES = Object.freeze([
  [/^aap\.vault_password$/, () => true],
  [/^aap\.galaxy_hub_token$/, (c) => c.anyOf([
    ACTION_IDS.galaxySetup, ACTION_IDS.hubPublishAdo, ACTION_IDS.hubPublishPreflight, ACTION_IDS.hubPushEe
  ])],
  [/^aap\.galaxy_credentials/, (c) => c.has(ACTION_IDS.galaxySetup)],
  [/^aap\.auth(\.|\[|$)/, (c) => c.has(ACTION_IDS.gatewayAuth)],
  [/^aap\.onboard(\.|\[|$)/, (c) => c.has(ACTION_IDS.onboard)],
  [/^aap\./, (c) => c.aapUsed],
  [/^openshift\./, (c) => c.openshiftUsed],
  [/^git\./, (c) => c.engine !== 'standalone']
]);

function slotRelevant(path, ctx) {
  const rule = SECRET_RULES.find(([re]) => re.test(path));
  return rule ? rule[1](ctx) : true; // unknown secret paths are always relevant (fail safe)
}

// ---------------------------------------------------------------------------
// SHA-256 (sync, browser + Node; no node:crypto). Verified against node:crypto in tests.
// ---------------------------------------------------------------------------

const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function utf8Bytes(text) {
  const out = [];
  for (const ch of String(text)) {
    let cp = ch.codePointAt(0);
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else {
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    }
  }
  return out;
}

export function sha256Hex(text) {
  const bytes = utf8Bytes(text);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  [hi, lo].forEach((word) => {
    bytes.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);
  });

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K256[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return [...h].map((x) => x.toString(16).padStart(8, '0')).join('');
}

// ---------------------------------------------------------------------------
// Gap analysis (reuses the shared wizard checks on the EFFECTIVE configuration)
// ---------------------------------------------------------------------------

const GAP_EDIT = Object.freeze({
  'Vault password': { workspace: 'platform', tab: 'aap', field: 'aap.vault_password' },
  'AAP Hostname URL': { workspace: 'platform', tab: 'aap', field: 'aap.hostname' },
  'Organization Name': { workspace: 'platform', tab: 'aap', field: 'aap.organization' },
  'Admin password or OAuth token': { workspace: 'platform', tab: 'aap', field: 'aap.oauth_token' },
  'AAP OAuth token': { workspace: 'platform', tab: 'aap', field: 'aap.oauth_token' },
  'AAP admin password': { workspace: 'platform', tab: 'aap', field: 'aap.admin_password' },
  'Galaxy API token': { workspace: 'configure-aap', tab: 'galaxy', field: 'aap.galaxy_hub_token' },
  'Container registry credential': {
    workspace: 'configure-aap',
    tab: 'hub',
    field: 'aap.container_registry_credential.password'
  },
  [REGISTRY_CREDENTIAL_GAP_LABEL]: {
    workspace: 'configure-aap',
    tab: 'hub',
    field: 'aap.container_registry_credential.auth_mode'
  },
  [REGISTRY_CREDENTIAL_AMBIGUOUS_LABEL]: {
    workspace: 'configure-aap',
    tab: 'hub',
    field: 'aap.container_registry_credential.auth_mode'
  },
  'OpenShift API URL': { workspace: 'platform', tab: 'openshift', field: 'openshift.api_host' },
  'OpenShift API Token': { workspace: 'platform', tab: 'openshift', field: 'openshift.token' }
});

function aapConnectionGapLabels(authWorkflow, { controllerApplyIncluded = false } = {}) {
  if (authWorkflow === 'without-aap') {
    return [];
  }
  // OpenShift API auth does not need Contoller credentials — unless this run
  // also applies Contoller objects (target hostname + Contoller API auth).
  if (authWorkflow === 'openshift-only') {
    if (!controllerApplyIncluded) return [];
    return ['AAP Hostname URL', 'Organization Name', 'Admin password or OAuth token'];
  }
  if (authWorkflow === 'configure-aap') {
    return ['AAP Hostname URL', 'Organization Name', 'Admin password or OAuth token'];
  }
  if (authWorkflow === 'install-aap') {
    return ['AAP Hostname URL', 'Organization Name', 'AAP admin password'];
  }
  return ['AAP Hostname URL', 'Organization Name', 'AAP OAuth token'];
}

function buildDependencies({
  effective,
  included,
  engine,
  authWorkflow = 'normal-aap',
  registryAck = null
}) {
  const ids = included.map((op) => op.id);
  const aapOps = ids.filter((id) => id.startsWith('aap.') && id !== ACTION_IDS.install);
  const aapNeeded = aapOps.length > 0;
  const controllerApplyIncluded = ids.includes(ACTION_IDS.controllerApply);
  const componentOps = included.filter((op) => op.kind === 'component' || op.kind === 'component-option');
  const openshiftOps = included
    .filter((o) => o.group === 'openshift' || o.id === ACTION_IDS.install)
    .map((o) => o.id);

  const gapSource = aapNeeded ? effective : { ...effective, aap: { ...(effective.aap || {}), enabled: false } };
  const gaps = wizardPlatformConfigGaps(gapSource, {
    openshiftConnectionMissing,
    aapAuthWorkflow: authWorkflow,
    controllerApplyIncluded,
    preferredOperation: authWorkflow === 'configure-aap'
      ? 'configure-aap'
      : (authWorkflow === 'install-aap' ? 'install-aap' : null)
  });

  const dependencies = [];
  const issues = [];
  const addDependency = (dep, gapLabels) => {
    const missing = gapLabels.filter((label) => gaps.includes(label));
    dependencies.push({ ...dep, satisfied: missing.length === 0, missing });
    missing.forEach((label) => {
      issues.push({
        id: `missing:${dep.id}:${label}`,
        code: 'missing-dependency',
        severity: 'error',
        message: `${label} is required for this run.`,
        requiredBy: dep.requiredBy,
        edit: { ...GAP_EDIT[label] }
      });
    });
  };

  if (ids.length > 0 && engine !== 'none') {
    addDependency({
      id: 'dependency:vault-password',
      label: 'Vault password',
      requiredBy: ids
    }, ['Vault password']);
  }
  if (aapNeeded || controllerApplyIncluded) {
    addDependency({
      id: 'dependency:aap-connection',
      label: 'AAP connection',
      requiredBy: controllerApplyIncluded
        ? [...new Set([...aapOps, ACTION_IDS.controllerApply])]
        : aapOps
    }, aapConnectionGapLabels(authWorkflow, { controllerApplyIncluded }));
  }
  if (ids.includes(ACTION_IDS.galaxySetup)) {
    addDependency({
      id: 'dependency:galaxy-token',
      label: 'Galaxy API token',
      requiredBy: [ACTION_IDS.galaxySetup]
    }, ['Galaxy API token']);
  }
  // Same registry admission resolver as server.js — required only when this plan
  // includes a credential-consuming operation (Hub EE push), not field presence.
  void registryAck;
  const registryAdmission = evaluateRegistryCredentialAdmission(effective?.aap || {}, {
    includedOperationIds: ids
  });
  if (registryAdmission.required) {
    const gap = registryCredentialAdmissionGap(registryAdmission, effective?.aap || {});
    dependencies.push({
      id: 'dependency:registry-credential',
      label: gap?.label || REGISTRY_CREDENTIAL_GAP_LABEL,
      requiredBy: ids.filter((id) => id === ACTION_IDS.hubPushEe),
      satisfied: !registryAdmission.block,
      missing: registryAdmission.block
        ? [gap?.label || REGISTRY_CREDENTIAL_GAP_LABEL]
        : []
    });
  }
  if (registryAdmission.block) {
    const gap = registryCredentialAdmissionGap(registryAdmission, effective?.aap || {});
    const editField = registryAdmission.mode === 'custom'
      || registryAdmission.code === 'registry-credential-host-mismatch'
      ? 'aap.container_registry_credential.password'
      : 'aap.admin_password';
    issues.push({
      id: 'registry-credential-unsatisfied',
      code: registryAdmission.code || 'registry-credential-unsatisfied',
      severity: 'error',
      message: gap?.message || registryAdmission.message,
      requiredBy: [ACTION_IDS.hubPushEe],
      edit: {
        workspace: 'configure-aap',
        tab: 'hub',
        field: editField
      },
      fingerprint: registryAdmission.fingerprint,
      kind: gap?.kind || 'unsatisfied'
    });
  }
  if (openshiftOps.length > 0) {
    addDependency({
      id: 'dependency:openshift-connection',
      label: 'OpenShift connection',
      requiredBy: openshiftOps
    }, ['OpenShift API URL', 'OpenShift API Token']);
  }

  if (ids.includes(ACTION_IDS.controllerApply) && componentOps.length > 0) {
    dependencies.push({
      id: 'dependency:controller-apply',
      label: 'Controller apply (job and workflow templates)',
      requiredBy: componentOps.map((op) => op.id),
      satisfied: true,
      missing: [],
      autoIncluded: true
    });
  }

  // Component field requirements are evaluated on the effective configuration, so components
  // excluded from this run never produce a requirement.
  const byComponent = new Map();
  componentRequirementMessages(effective).forEach((message) => {
    const [id, ...rest] = String(message).split(':');
    if (!byComponent.has(id)) byComponent.set(id, []);
    byComponent.get(id).push(rest.join(':'));
  });
  byComponent.forEach((fields, id) => {
    const op = componentOps.find((candidate) => candidate.app === id || candidate.option === id);
    if (!op) return;
    dependencies.push({
      id: `dependency:component-fields:${id}`,
      label: `${id} settings`,
      requiredBy: [op.id],
      satisfied: false,
      missing: fields
    });
    fields.forEach((field) => {
      issues.push({
        id: `missing:component:${id}:${field}`,
        code: 'missing-dependency',
        severity: 'error',
        message: `${id}: ${field} is required for this run.`,
        requiredBy: [op.id],
        edit: { workspace: 'components', tab: id, field }
      });
    });
  });

  return { dependencies, issues };
}

// ---------------------------------------------------------------------------
// The resolver
// ---------------------------------------------------------------------------

function sortOps(ops) {
  return [...ops].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * @param {{ data: object, scope?: object }} input
 * @returns {object} plan (see module header). `plan.effectiveData` is non-enumerable.
 */
export function resolveRunPlan({ data, scope, selection = 'live', registryAck = null } = {}) {
  const requested = normalizeScope(scope);
  const issues = [];
  const limitations = [];
  const conflicts = [];

  // 'live' (default): the Step 4 UI rule, where saved apps or options under a group imply the
  // group. 'strict': the execution rule. Step 4 `components` alone selects a group; a Quick
  // Action entry selects only its own group. Saved items never select anything.
  const strict = selection === 'strict';
  const saved = isPlainObject(data) ? data : {};
  const live = reconcileLiveComponentSelection(saved, { imply: !strict }); // deep clone; the input is never touched
  normalizeLegacyHubFlags(live);

  if (!RUN_MODES.includes(requested.mode)) {
    issues.push({
      id: 'scope:unknown-mode', code: 'unknown-mode', severity: 'error',
      message: `Unknown run mode "${requested.mode}".`, edit: null
    });
    requested.mode = 'wizard';
  }
  const entryDef = requested.entry ? ENTRY_DEFS[requested.entry] : null;
  if (requested.entry && !entryDef) {
    issues.push({
      id: 'scope:unsupported-entry', code: 'unsupported-entry', severity: 'error',
      message: `Run entry "${requested.entry}" is not supported by the resolver.`, edit: null
    });
  }
  if (requested.mode !== 'wizard' && !entryDef) {
    if (!requested.entry) {
      issues.push({
        id: 'scope:missing-entry', code: 'missing-entry', severity: 'error',
        message: `Run mode "${requested.mode}" needs a Quick Action entry.`, edit: null
      });
    }
    requested.mode = 'wizard';
  }

  const aapEnabled = live.aap?.enabled !== false;
  // A requested scope outranks a saved legacy flag (see the module header).
  const focusedRequest = requested.mode !== 'wizard'
    || requested.excludeActions.length > 0
    || requested.includeActions.length > 0;
  const legacyStandaloneSaved = isStandaloneRun(live);
  const legacyFlagIgnored = legacyStandaloneSaved && focusedRequest;
  const legacyStandalone = legacyStandaloneSaved && !focusedRequest;
  const varsOnlySaved = live.git?.vars_only === true && !legacyStandalone;
  const quick = requested.mode !== 'wizard' && Boolean(entryDef);
  const entryGroups = new Set(entryDef?.groups || []);

  // Capture OpenShift options before unselected work is parked, so cluster-change
  // operations can still be listed as left out of this run.
  const savedOpenshiftOptionsBeforePark = list(live.component_options?.openshift);

  // Unselected Configure OpenShift / Configure AAP stay saved and leave this run.
  // A focused run of that same Quick Action does not execute them until selected.
  const executionUnselected = applyConfigureExecutionSelection(live, {
    entry: requested.entry,
    mode: requested.mode
  });
  const executionUnselectedIds = new Set(executionUnselected.map((op) => op.id));

  // Strict selection: groups that Step 4 did not select. Their saved apps and options are
  // parked (kept in the saved configuration, left out of the effective copy). A Quick Action
  // entry group is the one exception: the Quick Action is the explicit request to run it.
  const parkedOps = [];
  const quickGroupsAdded = [];
  const savedOpenshiftOptions = [
    ...new Set([
      ...savedOpenshiftOptionsBeforePark,
      ...list(live.component_options?.openshift)
    ])
  ];
  if (strict && !list(live.components).includes('all')) {
    PLATFORM_GROUPS.forEach((group) => {
      if (list(live.components).includes(group)) return;
      const apps = list(live.component_apps?.[group]);
      const opts = list(live.component_options?.[group]);
      if (apps.length === 0 && opts.length === 0) return;
      if (quick && entryGroups.has(group)) {
        live.components = [...list(live.components), group];
        quickGroupsAdded.push(group);
        return;
      }
      apps.forEach((app) => parkedOps.push({ id: `component:${app}`, kind: 'component', label: app, app, group }));
      opts.forEach((option) => {
        if (group === 'aap') return;
        parkedOps.push({ id: `option:${group}/${option}`, kind: 'component-option', label: `${group}/${option}`, group, option });
      });
      live.component_apps[group] = [];
      if (live.component_options) delete live.component_options[group];
    });
    if (quickGroupsAdded.length > 0) live.component = list(live.components)[0] || '';
  }
  // Server normalization (ensureDefaultIngressConfig) treats component_config.cert_manager
  // .update_default_ingress as the same intent as the openshift option of that name. With
  // OpenShift selected, mirror it so the plan names what the engine will actually receive.
  if (strict) {
    const groups = list(live.components);
    const openshiftSelected = groups.includes('all') || groups.includes('openshift');
    if (openshiftSelected && live.component_config?.cert_manager?.update_default_ingress === true) {
      if (!isPlainObject(live.component_options)) live.component_options = {};
      const current = list(live.component_options.openshift);
      if (!current.includes('update_default_ingress')) {
        live.component_options.openshift = [...current, 'update_default_ingress'];
      }
    }
  }

  const included = new Map();
  const excluded = new Map();
  const include = (id, fields, source) => {
    if (included.has(id)) {
      const existing = included.get(id);
      if (!existing.sources.includes(source)) {
        existing.sources.push(source);
        existing.sources.sort();
      }
      return;
    }
    included.set(id, { id, ...fields, sources: [source] });
  };
  const exclude = (id, fields) => {
    if (included.has(id) || excluded.has(id)) return;
    excluded.set(id, { id, ...fields });
  };

  // ---- Components -------------------------------------------------------
  const componentOps = componentOperations(live);
  const excludedByRequest = new Set(requested.excludeActions);
  const componentIdsAsked = requested.excludeActions.filter((id) => id.startsWith('component:') || id.startsWith('option:'));
  componentIdsAsked.forEach((id) => {
    limitations.push({
      code: 'component-exclusion-unsupported',
      operation: id,
      requested: `exclude ${id}`,
      executable: 'included',
      reason: 'Components run all together or not at all. Use a Quick Action run to skip components, or deselect it in Step 4.',
      evidence: EVIDENCE.bundle
    });
  });

  componentOps.forEach((cop) => {
    const keepsViaEntry = quick && requested.mode === 'quick-only'
      && cop.kind === 'component-option' && entryGroups.has(cop.group);
    const keepsViaAppGroup = quick && requested.mode === 'quick-only'
      && cop.kind === 'component' && entryGroups.has(groupOfApp(live, cop.app))
      && (requested.entry !== 'configure-openshift' || configureOpenShiftOwnsApp(cop.app));
    const run = !quick
      || requested.mode === 'quick-plus-selected'
      || keepsViaEntry
      || keepsViaAppGroup;
    const fields = { kind: cop.kind, label: cop.label, group: cop.group || groupOfApp(live, cop.app), app: cop.app, option: cop.option };
    if (run) {
      include(cop.id, fields, quick && entryGroups.has(fields.group) ? 'quick-action' : 'saved-selection');
    } else {
      exclude(cop.id, {
        ...fields,
        code: 'quick-action-scope',
        enforcedBy: 'effective-config',
        reason: `Still selected in Step 4. Not part of "${entryDef.label}" only.`
      });
    }
  });

  parkedOps.forEach((op) => {
    exclude(op.id, {
      kind: op.kind, label: op.label, group: op.group, app: op.app, option: op.option,
      code: 'step4-not-selected',
      enforcedBy: 'effective-config',
      reason: `Saved under ${op.group}, which is not selected in Step 4. It does not run. The saved setting is kept.`
    });
  });

  executionUnselected.forEach((op) => {
    const def = DEF_BY_ID.get(op.id);
    exclude(op.id, {
      kind: op.kind,
      label: def?.label || op.label,
      group: op.group,
      app: op.app,
      option: op.option,
      tab: def?.tab,
      code: 'execution-unselected',
      enforcedBy: 'effective-config',
      reason: 'Unselected for execution. The saved configuration is kept.'
    });
  });

  // ---- Configuration actions --------------------------------------------
  const unsupported = [];
  ALL_ACTION_DEFS.forEach((def) => {
    if (!def.enabled(live)) return;
    const base = { kind: 'configuration', label: def.label, tab: def.tab };
    const owned = quick && entryDef.ownsAction(def);

    if (def.id !== ACTION_IDS.install && !aapEnabled) {
      exclude(def.id, { ...base, code: 'aap-disabled', enforcedBy: 'effective-config', reason: 'AAP is disabled for this configuration.' });
      return;
    }
    if (excludedByRequest.has(def.id)) {
      exclude(def.id, { ...base, code: 'scope-excluded', enforcedBy: 'effective-config', reason: 'Excluded for this run. The saved setting is unchanged.' });
      return;
    }
    if (quick && !owned) {
      exclude(def.id, { ...base, code: 'quick-action-scope', enforcedBy: 'effective-config', reason: `Enabled in the saved configuration. Not part of "${entryDef.label}" for this run.` });
      return;
    }
    include(def.id, base, owned ? 'quick-action' : 'saved-configuration');
  });

  // dedicated_hub_postgres lives in Step 4 too: record the overlap when both sources named it.
  const dhp = included.get(ACTION_IDS.dedicatedHubPostgres);
  if (dhp && quick && requested.mode === 'quick-plus-selected') {
    dhp.sources = [...new Set([...dhp.sources, 'saved-selection'])].sort();
    conflicts.push({
      id: 'overlap:aap.dedicated_hub_postgres',
      code: 'overlap',
      severity: 'info',
      between: ['quick-action', 'saved-selection'],
      operations: [ACTION_IDS.dedicatedHubPostgres],
      message: 'Dedicated Hub Postgres is requested by both the Quick Action and the Step 4 selection. It runs once.'
    });
  }

  // Requests for actions that are not enabled cannot be satisfied without editing saved settings.
  requested.includeActions.forEach((id) => {
    if (id === ACTION_IDS.controllerApply) return;
    const def = DEF_BY_ID.get(id);
    if (!def) {
      issues.push({
        id: `scope:unknown-action:${id}`, code: 'unknown-action', severity: 'warning',
        message: `"${id}" is not a known operation.`, edit: null
      });
    } else if (!def.enabled(live)) {
      issues.push({
        id: `scope:not-enabled:${id}`, code: 'include-not-enabled', severity: 'warning',
        message: `${def.label} was requested for this run but is not enabled in the saved configuration. Enable it first; the run scope never turns settings on.`,
        edit: { workspace: 'configure-aap', tab: def.tab, field: null }
      });
    }
  });
  requested.excludeActions.forEach((id) => {
    if (id.startsWith('component:') || id.startsWith('option:') || id === ACTION_IDS.controllerApply) return;
    if (id.startsWith('cluster:openshift/') && OPENSHIFT_CLUSTER_PREP[id.slice('cluster:openshift/'.length)]) return;
    if (!DEF_BY_ID.has(id)) {
      issues.push({
        id: `scope:unknown-exclusion:${id}`, code: 'unknown-exclusion', severity: 'warning',
        message: `"${id}" is not a known operation, so nothing was excluded.`, edit: null
      });
    }
  });

  // ---- Engine mode -------------------------------------------------------
  const has = (id) => included.has(id);
  const tabActionIds = ACTION_DEFS.map((d) => d.id).filter(has);
  const componentIncluded = [...included.values()].some((o) => o.kind === 'component' || o.kind === 'component-option');
  const installIncluded = has(ACTION_IDS.install);
  const controllerExplicit = requested.includeActions.includes(ACTION_IDS.controllerApply);
  const controllerExcludeAsked = excludedByRequest.has(ACTION_IDS.controllerApply);

  let engine;
  let engineReason;
  if (legacyStandalone) {
    engine = 'standalone';
    engineReason = 'The saved configuration has "Run AAP tabs only" (aap.standalone_run, aap.hub_update_collection_only or hub.update_only). The legacy flag always wins.';
  } else if (installIncluded) {
    engine = 'install-aap';
    engineReason = 'A full AAP install runs without Controller apply or component generation.';
  } else if (varsOnlySaved && !(quick && !componentIncluded && !controllerExplicit)) {
    // A Quick Action that runs only AAP actions is an explicit request to apply them, so it
    // outranks the saved variables-only mode (reported as a limitation below). Everything else
    // follows the saved mode.
    engine = 'vars-only';
    engineReason = 'The saved configuration generates variables only (git.vars_only). Nothing is applied.';
  } else if (componentIncluded || controllerExplicit) {
    engine = 'full';
    engineReason = componentIncluded
      ? 'Selected components need generated playbooks and Controller templates.'
      : 'Controller apply was requested for this run.';
  } else if (tabActionIds.length > 0) {
    engine = requested.mode === 'wizard' && aapEnabled && !controllerExcludeAsked ? 'full' : 'standalone';
    engineReason = engine === 'full'
      ? 'No "AAP tabs only" flag is saved, so Bootstrap runs in full mode and also applies the Controller bundle.'
      : 'Only AAP configuration actions are included. Bootstrap runs them as "AAP tabs only" and skips the Controller bundle.';
  } else {
    engine = 'none';
    engineReason = 'Nothing in this scope can run.';
  }

  // ---- Controller apply and engine-driven exclusions ---------------------
  if (engine === 'full' && aapEnabled) {
    if (controllerExcludeAsked && componentIncluded) {
      limitations.push({
        code: 'controller-apply-required-by-components',
        operation: ACTION_IDS.controllerApply,
        requested: `exclude ${ACTION_IDS.controllerApply}`,
        executable: 'included',
        reason: 'Component job templates are part of the Controller bundle. The bundle cannot be split, so it cannot be skipped while components run.',
        evidence: EVIDENCE.bundle
      });
    }
    include(ACTION_IDS.controllerApply, {
      kind: 'configuration',
      label: 'Controller apply',
      tab: 'general',
      bundle: [...CONTROLLER_APPLY_CONTAINS],
      // Not read-only: see CONTROLLER_APPLY_EFFECTS for create-only versus create-or-update per object.
      mutates: true,
      behavior: 'creates-or-updates',
      effects: CONTROLLER_APPLY_EFFECTS.map((e) => ({ ...e })),
      separable: false
    }, controllerExplicit ? 'quick-action' : componentIncluded ? 'dependency' : 'engine-mode');
  } else if (aapEnabled) {
    exclude(ACTION_IDS.controllerApply, {
      kind: 'configuration',
      label: 'Controller apply',
      tab: 'general',
      code: engine === 'none' ? 'quick-action-scope' : 'engine-mode',
      enforcedBy: 'engine-mode',
      reason: engine === 'standalone'
        ? 'Not run in "AAP tabs only" mode.'
        : engine === 'vars-only'
          ? 'Not run when only variables are generated.'
          : engine === 'install-aap'
            ? 'Skipped while a full AAP install runs.'
            : 'Not part of this run.'
    });
    if (controllerExplicit) {
      limitations.push({
        code: 'controller-apply-not-executable',
        operation: ACTION_IDS.controllerApply,
        requested: `include ${ACTION_IDS.controllerApply}`,
        executable: 'excluded',
        reason: `This run executes as "${engine}", which does not run Controller apply.`,
        evidence: EVIDENCE.standalone
      });
    }
  }

  if (legacyFlagIgnored) {
    conflicts.push({
      id: 'conflict:legacy-standalone-ignored',
      code: 'legacy-standalone-ignored',
      severity: 'info',
      between: ['legacy-standalone-flag', 'run-scope'],
      operations: [],
      message: 'The saved configuration still has the older "Run AAP tabs only" setting (aap.standalone_run, aap.hub_update_collection_only or hub.update_only). This reviewed run ignores it: the scope above decides what runs. It still applies when you choose "Run everything saved". Clear it in Configure AAP.',
      edit: { workspace: 'configure-aap', tab: 'general', field: null }
    });
  }

  if (!legacyFlagIgnored && isPlainObject(live.hub) && live.hub.update_only === true && live.aap?.standalone_run === false) {
    conflicts.push({
      id: 'conflict:legacy-hub-flags-disagree',
      code: 'legacy-hub-flags-disagree',
      severity: 'warning',
      between: ['hub.update_only', 'aap.standalone_run'],
      operations: [],
      message: 'The saved configuration says hub.update_only is on and aap.standalone_run is off. Preflight treats it as "AAP tabs only" (the narrower run) and writes all three hub-only flags to match in the run copy. Clear hub.update_only to run components.',
      edit: { workspace: 'configure-aap', tab: 'general', field: 'aap.standalone_run' }
    });
  }

  if (legacyStandalone || engine === 'standalone') {
    [...included.values()].filter((o) => o.kind === 'component' || o.kind === 'component-option').forEach((o) => {
      included.delete(o.id);
      excluded.set(o.id, {
        id: o.id, kind: o.kind, label: o.label, group: o.group, app: o.app, option: o.option,
        code: legacyStandalone ? 'legacy-standalone' : 'engine-mode',
        enforcedBy: 'engine-mode',
        reason: 'An "AAP tabs only" run cannot carry components. They stay selected in Step 4.'
      });
    });
    if (legacyStandalone && componentOps.length > 0 && requested.mode !== 'quick-only') {
      conflicts.push({
        id: 'conflict:legacy-standalone-components',
        code: 'legacy-standalone-drops-components',
        severity: 'warning',
        between: ['legacy-standalone-flag', 'selected-components'],
        operations: componentOps.map((c) => c.id),
        message: 'The saved configuration has "Run AAP tabs only", so the selected components do not run. Clear that setting to run them.',
        edit: { workspace: 'configure-aap', tab: 'general', field: 'aap.standalone_run' }
      });
    }
    if (live.git?.vars_only === true) {
      limitations.push({
        code: 'vars-only-ignored',
        operation: 'git.vars_only',
        requested: 'generate variables only',
        executable: 'AAP tabs only',
        reason: '"AAP tabs only" overrides "variables only". Standalone runs always apply.',
        evidence: EVIDENCE.standalone
      });
    }
  }

  if (engine === 'install-aap') {
    [...included.values()].filter((o) => o.kind === 'component' || o.kind === 'component-option').forEach((o) => {
      included.delete(o.id);
      excluded.set(o.id, {
        id: o.id, kind: o.kind, label: o.label, group: o.group, app: o.app, option: o.option,
        code: 'engine-mode', enforcedBy: 'engine-mode',
        reason: 'Skipped while a full AAP install runs. Run the components afterwards.'
      });
    });
    if (componentOps.length > 0 && !quick) {
      conflicts.push({
        id: 'conflict:install-with-components',
        code: 'install-skips-components',
        severity: 'warning',
        between: [ACTION_IDS.install, 'selected-components'],
        operations: componentOps.map((c) => c.id),
        message: 'A full AAP install does not generate component playbooks in the same run.',
        edit: { workspace: 'components', tab: null, field: null }
      });
    }
    tabActionIds.forEach((id) => {
      const o = included.get(id);
      included.delete(id);
      excluded.set(id, { ...o, id, code: 'engine-mode', enforcedBy: 'engine-mode', reason: 'Skipped while a full AAP install runs.' });
    });
  }

  if (engine === 'vars-only') {
    tabActionIds.forEach((id) => {
      const o = included.get(id);
      included.delete(id);
      excluded.set(id, { ...o, id, code: 'engine-mode', enforcedBy: 'engine-mode', reason: 'Variables are generated; nothing is applied to AAP.' });
    });
    if (excluded.size > 0 && [...excluded.values()].some((o) => o.code === 'engine-mode' && o.id.startsWith('aap.'))) {
      limitations.push({
        code: 'vars-only-generation-only',
        operation: 'git.vars_only',
        requested: 'run AAP configuration actions',
        executable: 'generate variables only',
        reason: 'Variables-only ends the play after generation. AAP actions do not run.',
        evidence: 'infra.ado roles/bootstrap_controller/tasks/main.yml (vars_only ends play)'
      });
    }
    included.forEach((o) => { o.effect = 'generate-only'; });
  }

  // ---- OpenShift cluster preparation as explicit operations -------------
  // These four options change the cluster during Bootstrap itself, and the engine runs them
  // when the option is saved AND openshift.<flag> is on, whatever the run mode. They are listed
  // as their own operations and the effective copy sets each flag explicitly, so a focused run
  // cannot run one just because an old flag is still on.
  const clusterFlags = [];
  Object.entries(OPENSHIFT_CLUSTER_PREP).forEach(([option, prep]) => {
    if (!savedOpenshiftOptions.includes(option)) return;
    const optionId = `option:openshift/${option}`;
    const id = `cluster:openshift/${option}`;
    const rawFlag = live.openshift?.[prep.flag];
    const savedOn = rawFlag === undefined || rawFlag === null || rawFlag === ''
      ? prep.defaultOn
      : rawFlag === true || rawFlag === 'true';
    if (!savedOn) {
      clusterFlags.push({ prep, value: false });
      return;
    }
    const base = {
      kind: 'cluster-change',
      label: `Cluster change: ${prep.what}`,
      group: 'openshift',
      option,
      mutates: true,
      behavior: 'changes-cluster',
      flag: `openshift.${prep.flag}`
    };
    const optionOp = included.get(optionId);
    const optionExcluded = excluded.get(optionId);
    let reason = null;
    if (excludedByRequest.has(id)) {
      reason = { code: 'scope-excluded', text: 'Excluded for this run. The saved setting is unchanged.' };
    } else if (!optionOp) {
      reason = engine === 'install-aap' && optionExcluded?.code !== 'step4-not-selected'
        ? { code: 'engine-mode', text: 'Install AAP does not run OpenShift cluster preparation. The saved option and flag are kept for a later OpenShift run. No supported scope combines the two yet.' }
        : optionExcluded?.code === 'step4-not-selected'
        ? { code: 'step4-not-selected', text: 'The option is saved under openshift, which is not selected in Step 4. No cluster change runs. The saved setting is kept.' }
        : (optionExcluded?.code === 'execution-unselected' || executionUnselectedIds.has(optionId))
          ? { code: 'execution-unselected', text: 'Unselected for execution. The saved configuration is kept.' }
        : optionExcluded?.code === 'quick-action-scope'
          ? { code: 'quick-action-scope', text: `Not part of "${entryDef?.label || 'this Quick Action'}" for this run. The saved setting is unchanged.` }
          : { code: 'engine-mode', text: `This run executes as "${engine}", which does not carry component options. The cluster flag is turned off in the run copy only.` };
    } else if (engine === 'vars-only') {
      reason = { code: 'engine-mode', text: 'Variables are generated. Nothing is applied to the cluster.' };
    }
    if (reason) {
      exclude(id, { ...base, code: reason.code, enforcedBy: 'effective-config', reason: reason.text });
      clusterFlags.push({ prep, value: false });
      return;
    }
    optionOp.sources.forEach((source) => include(id, base, source));
    clusterFlags.push({ prep, value: true });
  });

  // A platform group that is NOT in the saved selection but has saved apps or options is run by
  // the engine anyway (server normalization re-adds it). Say so; never hide it, never save it.
  const savedGroups = new Set(list(saved.components));
  if (!strict && !savedGroups.has('all')) {
    PLATFORM_GROUPS.forEach((group) => {
      if (savedGroups.has(group) || !list(live.components).includes(group)) return;
      const ops = [...included.values()].filter((o) => o.group === group).map((o) => o.id);
      if (ops.length === 0) return;
      conflicts.push({
        id: `selection:${group}-implied-by-saved-items`,
        code: 'group-selected-by-saved-items',
        severity: 'info',
        between: ['step-4-selection', 'saved-items'],
        operations: ops,
        message: `${group} is not selected in Step 4, but items are saved under it, so Bootstrap runs ${group} anyway. Remove those saved items in Step 4 to stop that.`,
        edit: { workspace: 'components', tab: null, field: null }
      });
    });
  }
  if (requested.mode === 'quick-plus-selected') {
    const dropped = [...excluded.values()].filter((o) => (o.kind === 'component' || o.kind === 'component-option')
      && (o.code === 'engine-mode' || o.code === 'legacy-standalone'));
    if (dropped.length > 0) {
      limitations.push({
        code: 'selected-components-not-runnable',
        operation: dropped.map((o) => o.id).join(','),
        requested: 'run the selected components together with the Quick Action',
        executable: 'excluded',
        reason: `This run executes as "${engine}", which cannot carry components. They would not run.`,
        evidence: EVIDENCE.install
      });
    }
  }

  // ---- Gateway authentication: what this one operation really does -------------
  // It applies every enabled method together, and for Keycloak it reads verify_ssl exactly as the
  // collection does ("is not True" means skip). Both are said in the plan, never changed in it.
  if (included.has(ACTION_IDS.gatewayAuth)) {
    const methods = enabledAuthKeys(live);
    const others = methods.filter((key) => key !== 'keycloak_oidc');
    if (others.length > 0) {
      conflicts.push({
        id: 'conflict:gateway-auth-other-methods',
        code: 'gateway-auth-applies-all-enabled-methods',
        severity: 'info',
        between: [ACTION_IDS.gatewayAuth],
        operations: [ACTION_IDS.gatewayAuth],
        message: `Gateway authentication applies every enabled method in one operation: ${methods.join(', ')}. There is no run for a single method. Switch a method off in Configure AAP to leave it out of this run.`,
        edit: { workspace: 'configure-aap', tab: 'auth', field: null }
      });
    }
    const oidc = live?.aap?.auth?.keycloak_oidc;
    if (oidc?.enabled === true) {
      const mode = gatewayTlsMode(oidc.verify_ssl);
      if (mode !== GATEWAY_TLS_MODE.verify) {
        conflicts.push({
          id: 'conflict:keycloak-gateway-tls-off',
          code: 'keycloak-gateway-tls-off',
          severity: 'warning',
          between: [ACTION_IDS.gatewayAuth, 'keycloak-tls'],
          operations: [ACTION_IDS.gatewayAuth],
          message: mode === GATEWAY_TLS_MODE.skip
            ? 'The AAP gateway will not verify the Keycloak certificate: Bootstrap writes VERIFY_SSL: false on the authenticator. This was chosen in the saved configuration. Turn verification on once the gateway trusts the Keycloak CA.'
            : mode === GATEWAY_TLS_MODE.legacySkip
              ? 'The saved Keycloak configuration has no TLS verification setting, and the collection reads that as "do not verify": Bootstrap writes VERIFY_SSL: false. Open Configure AAP, Authentication, and choose verification explicitly. Nothing was changed in the saved configuration.'
              : 'The saved Keycloak TLS verification value is not true or false, and the collection reads anything but true as "do not verify": Bootstrap writes VERIFY_SSL: false. Set it to true or false in Configure AAP, Authentication. Nothing was changed in the saved configuration.',
          edit: { workspace: 'configure-aap', tab: 'auth', field: 'aap.auth.keycloak_oidc.verify_ssl' }
        });
      }
    }
  }

  // ---- Effective configuration (a clone; the saved configuration is never changed) --
  const effective = clone(live);
  [...excluded.values()].forEach((ex) => {
    const def = DEF_BY_ID.get(ex.id);
    if (def && ex.enforcedBy === 'effective-config') def.disable(effective);
  });
  if (quick && requested.mode === 'quick-only') {
    stripComponents(effective, { keepGroups: [...entryGroups] });
    if (requested.entry === 'configure-openshift') {
      narrowConfigureOpenShiftQuickOnly(effective);
      materializeOpenShiftOauthFromSavedRhbk(effective, data);
    }
  }
  keepGrafanaOidcSupportingRhbk(effective, data);
  // Server normalization turns component_config.cert_manager.update_default_ingress into the
  // openshift option and then into a selected group. With OpenShift not selected, that would
  // reselect it from saved configuration. Off in the run copy only; the saved value stays.
  if (strict) {
    const runGroups = list(effective.components);
    const openshiftSelected = runGroups.includes('all') || runGroups.includes('openshift');
    if (!openshiftSelected && effective.component_config?.cert_manager?.update_default_ingress === true) {
      effective.component_config.cert_manager.update_default_ingress = false;
      exclude('option:openshift/update_default_ingress', {
        kind: 'component-option', label: 'openshift/update_default_ingress', group: 'openshift', option: 'update_default_ingress',
        code: 'step4-not-selected',
        enforcedBy: 'effective-config',
        reason: 'Saved as a Certificate Manager setting, but OpenShift is not selected in Step 4. It does not run. The saved setting is kept.'
      });
    }
  }
  // Full AAP install: quick-only already stripped component groups above. Force every known
  // OpenShift cluster-prep flag off in the run copy so a leftover flag or post-normalize
  // expansion cannot re-enable NFS / HTPasswd / image registry / iSCSI for this install.
  // The three hub-only flags are written explicitly so server normalization has one answer:
  // aap.standalone_run, aap.hub_update_collection_only and (when present) hub.update_only.
  const standaloneRun = engine === 'standalone';
  ensureObject(effective, 'aap').standalone_run = standaloneRun;
  effective.aap.hub_update_collection_only = standaloneRun;
  if (isPlainObject(effective.hub)) effective.hub.update_only = standaloneRun;
  let finalData = standaloneRun ? applyStandaloneRun(effective) : effective;
  clusterFlags.forEach(({ prep, value }) => {
    ensureObject(finalData, 'openshift')[prep.flag] = value;
  });
  if (engine === 'install-aap') {
    Object.values(OPENSHIFT_CLUSTER_PREP).forEach((prep) => {
      ensureObject(finalData, 'openshift')[prep.flag] = false;
    });
    if (isPlainObject(finalData.component_options) && Array.isArray(finalData.component_options.openshift)) {
      finalData.component_options.openshift = [];
    }
  }

  // ---- Nothing to run -----------------------------------------------------
  const includedIds = [...included.keys()];
  const nothingOps = includedIds.filter((id) => id !== ACTION_IDS.controllerApply);
  if (nothingOps.length === 0 && !(engine === 'full' && has(ACTION_IDS.controllerApply) && controllerExplicit)) {
    const creds = live.aap?.galaxy_credentials;
    const credsHint = Array.isArray(creds)
      && creds.some((c) => c && c.enabled !== false && (c.id || c.name || c.url))
      && live.aap?.galaxy_setup_enabled !== true
      ? ' Galaxy credentials are saved, but Galaxy setup is off, so nothing would run for them.'
      : '';
    issues.push({
      id: 'plan:nothing-to-run',
      code: 'nothing-to-run',
      severity: 'error',
      message: `Nothing in this scope would run.${credsHint}`,
      edit: quick
        ? { workspace: entryDef.groups.length ? 'configure-openshift' : 'configure-aap', tab: null, field: null }
        : { workspace: 'components', tab: null, field: null }
    });
  }

  // ---- Dependencies and issues -------------------------------------------
  const includedOps = sortOps([...included.values()]);
  const authWorkflow = requested.entry === 'configure-aap'
    ? 'configure-aap'
    : (requested.entry === 'install-aap'
      ? 'install-aap'
      : (requested.entry === 'configure-openshift' || requested.entry === 'install-openshift'
        ? 'openshift-only'
        : (aapEnabled ? 'normal-aap' : 'without-aap')));
  const deps = buildDependencies({
    effective: finalData,
    included: includedOps,
    engine,
    authWorkflow,
    registryAck
  });
  deps.issues.forEach((issue) => issues.push(issue));

  // ---- Side effects -------------------------------------------------------
  const sideEffects = [];
  ACTION_DEFS.forEach((def) => {
    if (!included.has(def.id)) return;
    list(def.sideEffects).forEach((se) => {
      if (se.onlyInEngine && se.onlyInEngine !== engine) return;
      sideEffects.push({ operation: def.id, effect: se.effect, separable: false, evidence: se.evidence });
    });
  });
  if (included.has(ACTION_IDS.galaxySetup) && included.has(ACTION_IDS.hubPushEe)) {
    sideEffects.push({
      operation: ACTION_IDS.galaxySetup,
      effect: 'Galaxy setup and Hub EE push share one container registry credential. It is created if either is included.',
      separable: false,
      evidence: EVIDENCE.galaxy
    });
  }

  // Cluster preparation: each included cluster-change operation is a direct cluster change.
  includedOps.filter((o) => o.kind === 'cluster-change').forEach((o) => {
    const prep = OPENSHIFT_CLUSTER_PREP[o.option];
    if (!prep) return;
    const raw = live.openshift?.[prep.flag];
    sideEffects.push({
      operation: o.id,
      effect: `Changes the OpenShift cluster directly during Bootstrap: configures ${prep.what}. This is not only generated automation. It runs because the option is selected and ${o.flag} is on${raw === undefined || raw === null || raw === '' ? ' (the default)' : ''}.`,
      separable: true,
      evidence: 'infra.ado roles/bootstrap_controller/tasks/main.yml (cluster prep tasks; they read component_options.openshift and the flag, not components)'
    });
  });

  // ---- Fingerprint --------------------------------------------------------
  const ctx = relevanceContext(includedIds, engine);
  const dropped = (path) => path === 'aap.galaxy_credentials' && !ctx.has(ACTION_IDS.galaxySetup);
  const scrubbed = scrubForFingerprint(finalData, dropped);
  const relevantSlots = scrubbed.slots.filter((slot) => slotRelevant(slot.path, ctx));
  const irrelevantPaths = new Set(scrubbed.slots.filter((slot) => !slotRelevant(slot.path, ctx)).map((s) => s.path));
  const structureConfig = scrubForFingerprint(finalData, (path) => dropped(path) || irrelevantPaths.has(path)).structure;

  const includedSummary = includedOps.map((o) => `${o.id}${o.effect ? `@${o.effect}` : ''}`);
  const excludedSummary = sortOps([...excluded.values()]).map((o) => `${o.id}!${o.code}`);
  const canonical = stableStringify({
    v: RUN_PLAN_VERSION,
    engine,
    included: includedSummary,
    excluded: excludedSummary,
    limitations: limitations.map((l) => l.code).sort(),
    config: structureConfig
  });
  const secretSlots = relevantSlots
    .map((slot) => slot.path)
    .sort();

  // ---- Assemble -------------------------------------------------------------
  const executableActions = includedOps.filter((o) => o.kind === 'configuration').map((o) => o.id);
  const executableComponents = includedOps
    .filter((o) => o.kind === 'component' || o.kind === 'component-option').map((o) => o.id);
  const executableClusterChanges = includedOps.filter((o) => o.kind === 'cluster-change').map((o) => o.id);

  const plan = {
    version: RUN_PLAN_VERSION,
    scope: {
      requested,
      executable: {
        engine,
        engineReason,
        components: executableComponents,
        clusterChanges: executableClusterChanges,
        actions: executableActions,
        controllerApply: included.has(ACTION_IDS.controllerApply),
        legacyStandalone
      }
    },
    engine,
    included: includedOps,
    excluded: sortOps([...excluded.values()]),
    dependencies: deps.dependencies,
    conflicts,
    limitations,
    sideEffects,
    issues,
    secretSlots,
    fingerprint: {
      version: RUN_PLAN_VERSION,
      structure: `sha256:${sha256Hex(canonical)}`
    },
    canExecute: !issues.some((i) => i.severity === 'error')
      && !limitations.some((l) => SCOPE_BLOCKING_LIMITATIONS.includes(l.code))
      && !issues.some((i) => i.code === 'include-not-enabled')
      && includedIds.length > 0 && engine !== 'none'
  };

  // Full effective configuration (contains secrets) is deliberately invisible to JSON and spread.
  Object.defineProperty(plan, 'effectiveData', {
    value: finalData,
    enumerable: false,
    writable: false,
    configurable: false
  });
  return plan;
}

/**
 * Keyed fingerprint. `mac(message) -> string` MUST be an HMAC with a random, per-session,
 * in-memory key (server: crypto.createHmac('sha256', sessionKey)). The result detects a change
 * to any credential the included operations use, without exposing credential material.
 *
 * Never persist, export or log the result. It is not authorization.
 */
export function bindPlanFingerprint(plan, mac) {
  if (typeof mac !== 'function') throw new TypeError('bindPlanFingerprint needs a keyed mac(message) function');
  const data = plan?.effectiveData || {};
  const { slots } = scrubForFingerprint(data, () => false);
  const byPath = new Map(slots.map((slot) => [slot.path, slot.canonical]));
  const parts = list(plan?.secretSlots).map((path) => {
    const value = byPath.has(path) ? byPath.get(path) : '';
    return `${path.length}:${path}=${value.length}:${value}`;
  });
  return mac(`${plan.fingerprint.structure}\n${parts.join('\n')}`);
}
