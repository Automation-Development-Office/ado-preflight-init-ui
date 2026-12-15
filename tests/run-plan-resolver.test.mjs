/**
 * Phase B1: pure run-plan resolver.
 *
 * resolveRunPlan({ data, scope }) answers: what runs, what is skipped this time, what it depends
 * on, what is wrong and where to fix it, and what the canonical fingerprint is.
 *
 * Legacy standalone precedence is checked against the REAL server.js functions (vm extraction),
 * not a mirror. Everything else exercises the pure module only.
 *
 * No network, no cluster, no Ansible, no file writes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import {
  ACTION_IDS,
  bindPlanFingerprint,
  resolveRunPlan,
  sha256Hex
} from '../src/runPlan.mjs';

const serverFns = loadServerFunctions(['normalizePreflightPayload', 'aapStandaloneRun']);
const serverStandalone = (form) => serverFns.aapStandaloneRun(
  JSON.parse(JSON.stringify(serverFns.normalizePreflightPayload(form)))
);

const GALAXY_TOKEN = 'CANARY-galaxy-token-7f3a';
const ADMIN_PASSWORD = 'CANARY-admin-pw-91bc';
const OAUTH_TOKEN = 'CANARY-oauth-token-4e8b';
const VAULT_PASSWORD = 'CANARY-vault-pw-22de';
const OCP_TOKEN = 'CANARY-ocp-token-5a60';
const GIT_TOKEN = 'CANARY-git-token-b3c4';
const CANARIES = [GALAXY_TOKEN, ADMIN_PASSWORD, OAUTH_TOKEN, VAULT_PASSWORD, OCP_TOKEN, GIT_TOKEN];

/** A complete, valid configuration: VM selected, Galaxy setup saved on, every credential present. */
function fullForm(overrides = {}) {
  const form = {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      oauth_token: OAUTH_TOKEN,
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      galaxy_setup_enabled: true,
      galaxy_hub_token: GALAXY_TOKEN,
      galaxy_credentials: [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }]
    },
    openshift: { api_host: 'https://api.ocp.example:6443', token: OCP_TOKEN },
    git: { auto_push: true, vars_only: false, branch: 'main', token: GIT_TOKEN },
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: {},
    component_config: { openshift_virt: { vm_name: 'web-01' } }
  };
  Object.entries(overrides).forEach(([key, value]) => {
    form[key] = value && typeof value === 'object' && !Array.isArray(value) && form[key]
      ? { ...form[key], ...value }
      : value;
  });
  return form;
}

const ids = (list) => list.map((o) => o.id);
const includedIds = (plan) => ids(plan.included);
const excludedById = (plan) => Object.fromEntries(plan.excluded.map((o) => [o.id, o]));

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

const VM = 'component:openshift_virt';

// ---------------------------------------------------------------------------------------
// Required case 1: normal wizard with VM selected
// ---------------------------------------------------------------------------------------

test('normal wizard with VM selected: full engine, VM + Controller apply + saved Galaxy setup all run', () => {
  const plan = resolveRunPlan({ data: fullForm() });

  assert.equal(plan.engine, 'full');
  assert.deepEqual(includedIds(plan), [ACTION_IDS.controllerApply, ACTION_IDS.galaxySetup, VM].sort());
  assert.equal(plan.excluded.length, 0);
  assert.equal(plan.canExecute, true, JSON.stringify(plan.issues));
  assert.equal(plan.scope.executable.controllerApply, true);

  const dep = plan.dependencies.find((d) => d.id === 'dependency:controller-apply');
  assert.ok(dep, 'VM needs the Controller bundle');
  assert.equal(dep.autoIncluded, true);
  assert.deepEqual(dep.requiredBy, [VM]);

  const controller = plan.included.find((o) => o.id === ACTION_IDS.controllerApply);
  assert.equal(controller.separable, false);
  assert.ok(controller.bundle.includes('inventories'));

  // Effective config equals the saved config for a normal run.
  assert.equal(plan.effectiveData.aap.galaxy_setup_enabled, true);
  assert.deepEqual(plan.effectiveData.component_apps.provision, ['openshift_virt']);
});

// ---------------------------------------------------------------------------------------
// Required case 2: Configure AAP only, VM selected
// ---------------------------------------------------------------------------------------

test('Configure AAP only with VM selected: runs AAP tabs only, VM is skipped but stays selected', () => {
  const data = fullForm();
  const before = JSON.stringify(data);
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'configure-aap' } });

  assert.equal(plan.engine, 'standalone');
  assert.deepEqual(includedIds(plan), [ACTION_IDS.galaxySetup]);

  const skipped = excludedById(plan);
  assert.equal(skipped[VM].code, 'quick-action-scope');
  assert.equal(skipped[VM].enforcedBy, 'effective-config');
  assert.equal(skipped[ACTION_IDS.controllerApply].code, 'engine-mode');

  // The run drops components; the saved configuration does not.
  assert.deepEqual(plan.effectiveData.components, []);
  assert.deepEqual(plan.effectiveData.component_apps.provision, []);
  assert.equal(plan.effectiveData.aap.standalone_run, true);
  assert.equal(JSON.stringify(data), before, 'saved configuration byte-equivalent');
  assert.deepEqual(data.component_apps.provision, ['openshift_virt']);

  assert.deepEqual(plan.scope.executable.components, []);
  assert.equal(plan.scope.executable.controllerApply, false);
});

test('Configure AAP only does not pull in every AAP action or the Controller bundle', () => {
  const data = fullForm();
  data.aap.hub_publish_ado_collection = false;
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'configure-aap' } });

  assert.deepEqual(includedIds(plan), [ACTION_IDS.galaxySetup]);
  [ACTION_IDS.hubPublishAdo, ACTION_IDS.licenseAttach, ACTION_IDS.gatewayAuth, ACTION_IDS.onboard]
    .forEach((id) => assert.ok(!includedIds(plan).includes(id), `${id} must not be auto-included`));
  assert.ok(!includedIds(plan).includes(ACTION_IDS.controllerApply));
});

test('Configure AAP only: Controller apply is included only when explicitly requested', () => {
  const plan = resolveRunPlan({
    data: fullForm(),
    scope: { mode: 'quick-only', entry: 'configure-aap', includeActions: [ACTION_IDS.controllerApply] }
  });
  assert.equal(plan.engine, 'full');
  assert.deepEqual(includedIds(plan), [ACTION_IDS.controllerApply, ACTION_IDS.galaxySetup]);
  assert.equal(plan.effectiveData.components.length, 0, 'components still excluded');
  assert.equal(plan.canExecute, true, JSON.stringify(plan.issues));
});

// ---------------------------------------------------------------------------------------
// Required case 3: Configure AAP plus VM
// ---------------------------------------------------------------------------------------

test('Configure AAP plus VM: full engine runs the VM and the AAP action, Controller bundle as dependency', () => {
  const plan = resolveRunPlan({
    data: fullForm(),
    scope: { mode: 'quick-plus-selected', entry: 'configure-aap' }
  });

  assert.equal(plan.engine, 'full');
  assert.deepEqual(includedIds(plan), [ACTION_IDS.controllerApply, ACTION_IDS.galaxySetup, VM].sort());
  const bySource = Object.fromEntries(plan.included.map((o) => [o.id, o.sources]));
  assert.deepEqual(bySource[ACTION_IDS.galaxySetup], ['quick-action']);
  assert.deepEqual(bySource[VM], ['saved-selection']);
  assert.deepEqual(bySource[ACTION_IDS.controllerApply], ['dependency']);
  assert.deepEqual(plan.effectiveData.component_apps.provision, ['openshift_virt']);
});

test('overlapping operation is deduplicated and reported once', () => {
  const data = fullForm();
  data.component_options = { aap: ['dedicated_hub_postgres'] };
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-plus-selected', entry: 'configure-aap' } });

  const entries = plan.included.filter((o) => o.id === ACTION_IDS.dedicatedHubPostgres);
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0].sources, ['quick-action', 'saved-selection']);
  const overlap = plan.conflicts.find((c) => c.code === 'overlap');
  assert.ok(overlap);
  assert.deepEqual(overlap.operations, [ACTION_IDS.dedicatedHubPostgres]);
});

// ---------------------------------------------------------------------------------------
// Required cases 4 and 5: Galaxy saved on, but this run does not execute it
// ---------------------------------------------------------------------------------------

test('VM-only run with Galaxy setup excluded: Galaxy is skipped, the saved setting is untouched', () => {
  const data = fullForm();
  const before = JSON.stringify(data);
  const plan = resolveRunPlan({ data, scope: { mode: 'wizard', excludeActions: [ACTION_IDS.galaxySetup] } });

  assert.equal(plan.engine, 'full');
  assert.deepEqual(includedIds(plan), [ACTION_IDS.controllerApply, VM].sort());
  const galaxy = excludedById(plan)[ACTION_IDS.galaxySetup];
  assert.equal(galaxy.code, 'scope-excluded');
  assert.equal(galaxy.enforcedBy, 'effective-config');

  assert.equal(plan.effectiveData.aap.galaxy_setup_enabled, false, 'engine flag cleared in the clone');
  assert.equal(data.aap.galaxy_setup_enabled, true, 'saved flag stays on');
  assert.equal(JSON.stringify(data), before);
});

test('Galaxy credentials needed only when Galaxy runs: excluded Galaxy never blocks the VM run', () => {
  const data = fullForm();
  // Different private Hub host: General OAuth must not inherit; empty Galaxy token blocks.
  data.aap.hub_hostname = 'https://hub.external.example';
  data.aap.galaxy_hub_token = '';
  data.aap.galaxy_credentials = [{ id: 'validated', name: 'Validated', enabled: true, token: '' }];

  const withGalaxy = resolveRunPlan({ data });
  assert.ok(withGalaxy.issues.some((i) => i.edit?.field === 'aap.galaxy_hub_token'));
  assert.equal(withGalaxy.canExecute, false);

  const withoutGalaxy = resolveRunPlan({ data, scope: { excludeActions: [ACTION_IDS.galaxySetup] } });
  assert.deepEqual(withoutGalaxy.issues, []);
  assert.equal(withoutGalaxy.canExecute, true);
});

test('Quick Action for another area does not auto-execute saved Galaxy setup', () => {
  const plan = resolveRunPlan({
    data: fullForm(),
    scope: { mode: 'quick-plus-selected', entry: 'configure-openshift' }
  });
  assert.ok(!includedIds(plan).includes(ACTION_IDS.galaxySetup));
  assert.equal(excludedById(plan)[ACTION_IDS.galaxySetup].code, 'quick-action-scope');
  assert.equal(plan.effectiveData.aap.galaxy_setup_enabled, false);
  assert.ok(includedIds(plan).includes(VM), 'selected components still run');
});

test('Galaxy only (other saved AAP actions excluded) runs just Galaxy and reports its side effects', () => {
  const data = fullForm();
  data.aap.hub_publish_ado_collection = true;
  const plan = resolveRunPlan({
    data,
    scope: { mode: 'quick-only', entry: 'configure-aap', excludeActions: [ACTION_IDS.hubPublishAdo] }
  });

  assert.equal(plan.engine, 'standalone');
  assert.deepEqual(includedIds(plan), [ACTION_IDS.galaxySetup]);
  assert.equal(excludedById(plan)[ACTION_IDS.hubPublishAdo].code, 'scope-excluded');
  assert.equal(plan.effectiveData.aap.hub_publish_ado_collection, false);
  assert.equal(data.aap.hub_publish_ado_collection, true);

  const effects = plan.sideEffects.filter((s) => s.operation === ACTION_IDS.galaxySetup).map((s) => s.effect).join('\n');
  assert.match(effects, /attaches them to the organization/);
  assert.match(effects, /creates the form organization when it is missing/);
  plan.sideEffects.forEach((s) => assert.equal(s.separable, false));
});

// ---------------------------------------------------------------------------------------
// Required case: legacy standalone flag combinations and hub-only precedence
// ---------------------------------------------------------------------------------------

test('legacy standalone: plan engine agrees with the real server for all 27 flag combinations', () => {
  const states = [undefined, true, false];
  const wrong = [];
  states.forEach((standalone) => states.forEach((hubOnly) => states.forEach((updateOnly) => {
    const form = fullForm();
    if (standalone !== undefined) form.aap.standalone_run = standalone;
    if (hubOnly !== undefined) form.aap.hub_update_collection_only = hubOnly;
    if (updateOnly !== undefined) form.hub = { update_only: updateOnly };
    const label = `standalone_run=${standalone} hub_update_collection_only=${hubOnly} hub.update_only=${updateOnly}`;
    const server = serverStandalone(form);
    const plan = resolveRunPlan({ data: form });
    if (plan.scope.executable.legacyStandalone !== server) wrong.push(`${label}: legacy`);
    if ((plan.engine === 'standalone') !== server) wrong.push(`${label}: engine=${plan.engine} server=${server}`);
    if (server && includedIds(plan).includes(VM)) wrong.push(`${label}: VM included in standalone`);
    if (!server && !includedIds(plan).includes(VM)) wrong.push(`${label}: VM missing in full run`);
  })));
  assert.deepEqual(wrong, []);
});

test('legacy precedence: standalone_run=false beats hub_update_collection_only=true (full run)', () => {
  const form = fullForm();
  form.aap.standalone_run = false;
  form.aap.hub_update_collection_only = true;
  const plan = resolveRunPlan({ data: form });
  assert.equal(plan.engine, 'full');
  assert.ok(includedIds(plan).includes(VM));
});

test('legacy precedence: hub.update_only=true wins over standalone_run=false (hub-only run)', () => {
  const form = fullForm();
  form.aap.standalone_run = false;
  form.hub = { update_only: true };
  const plan = resolveRunPlan({ data: form });
  assert.equal(plan.engine, 'standalone');
  assert.equal(serverStandalone(form), true);
  assert.deepEqual(plan.effectiveData.components, []);
  assert.equal(excludedById(plan)[VM].code, 'legacy-standalone');
  assert.equal(form.components.length, 1, 'input untouched');
});

test('a saved legacy standalone flag does NOT override a focused scope (C4 regression); it still decides "run everything saved"', () => {
  const form = fullForm();
  form.aap.standalone_run = true;

  // Focused: Quick Action plus the selected components. The scope decides: full run, VM included.
  const focused = resolveRunPlan({ data: form, scope: { mode: 'quick-plus-selected', entry: 'configure-aap' } });
  assert.equal(focused.engine, 'full');
  assert.ok(includedIds(focused).includes(VM), 'the requested component is not dropped by the saved flag');
  assert.equal(focused.scope.executable.legacyStandalone, false);
  const ignored = focused.conflicts.find((c) => c.code === 'legacy-standalone-ignored');
  assert.ok(ignored, 'the plan says the saved flag was ignored');
  assert.equal(ignored.severity, 'info');
  assert.equal(focused.conflicts.some((c) => c.code === 'legacy-standalone-drops-components'), false);
  assert.equal(focused.effectiveData.aap.standalone_run, false, 'the run copy carries the flags that match the scope');
  assert.equal(focused.effectiveData.aap.hub_update_collection_only, false);
  assert.equal(form.aap.standalone_run, true, 'the saved flag is not rewritten');

  // Focused Quick Action only: AAP tabs only because of the SCOPE, not because of the flag.
  const only = resolveRunPlan({ data: form, scope: { mode: 'quick-only', entry: 'configure-aap' } });
  assert.equal(only.engine, 'standalone');
  assert.ok(!includedIds(only).includes(VM));
  assert.ok(only.conflicts.some((c) => c.code === 'legacy-standalone-ignored'));
  assert.equal(excludedById(only)[VM].code, 'quick-action-scope', 'left out by the scope, not by the legacy flag');

  // A wizard run with something left out is focused too.
  const wizardExclusion = resolveRunPlan({ data: form, scope: { mode: 'wizard', excludeActions: [ACTION_IDS.galaxySetup] } });
  assert.equal(wizardExclusion.engine, 'full');
  assert.ok(includedIds(wizardExclusion).includes(VM));

  // Run everything saved (no scope): today's behavior, the legacy flag still wins.
  const legacy = resolveRunPlan({ data: form });
  assert.equal(legacy.engine, 'standalone');
  assert.ok(!includedIds(legacy).includes(VM));
  assert.equal(excludedById(legacy)[VM].code, 'legacy-standalone');
  assert.equal(legacy.conflicts.some((c) => c.code === 'legacy-standalone-ignored'), false);
  const wizardDefault = resolveRunPlan({ data: form, scope: { mode: 'wizard' } });
  assert.equal(wizardDefault.engine, 'standalone');
});

test('every legacy flag spelling is ignored by a focused scope and honored without one', () => {
  const spellings = {
    'aap.standalone_run': (f) => { f.aap.standalone_run = true; },
    'aap.hub_update_collection_only': (f) => { f.aap.hub_update_collection_only = true; },
    'hub.update_only': (f) => { f.hub = { update_only: true }; }
  };
  Object.entries(spellings).forEach(([name, apply]) => {
    const form = fullForm();
    apply(form);
    const focused = resolveRunPlan({ data: form, scope: { mode: 'quick-plus-selected', entry: 'configure-aap' } });
    assert.equal(focused.engine, 'full', name);
    assert.ok(includedIds(focused).includes(VM), name);
    assert.equal(focused.effectiveData.aap.standalone_run, false, name);
    assert.equal(focused.effectiveData.aap.hub_update_collection_only, false, name);
    if (focused.effectiveData.hub) assert.equal(focused.effectiveData.hub.update_only, false, name);
    assert.equal(resolveRunPlan({ data: form }).engine, 'standalone', `${name} without a scope`);
  });
});

test('legacy hub.* flags are interpreted like the server and clear both copies on exclusion', () => {
  const form = fullForm();
  form.aap.hub_publish_ado_collection = false;
  form.hub = { publish_ado_collection: true, push_ee: true };

  const plan = resolveRunPlan({ data: form });
  assert.ok(includedIds(plan).includes(ACTION_IDS.hubPublishAdo), 'hub.* overrides aap.*');
  assert.ok(includedIds(plan).includes(ACTION_IDS.hubPushEe));

  const skipped = resolveRunPlan({ data: form, scope: { excludeActions: [ACTION_IDS.hubPushEe] } });
  assert.equal(skipped.effectiveData.aap.hub_push_ee, false);
  assert.equal(skipped.effectiveData.hub.push_ee, false, 'server would otherwise re-enable it from hub.push_ee');
  assert.equal(form.hub.push_ee, true);
});

// ---------------------------------------------------------------------------------------
// Required case: missing dependencies, with precise Edit targets
// ---------------------------------------------------------------------------------------

test('missing AAP hostname is reported with the field to edit', () => {
  const data = fullForm();
  data.aap.hostname = '';
  const plan = resolveRunPlan({ data });
  const issue = plan.issues.find((i) => i.edit?.field === 'aap.hostname');
  assert.ok(issue);
  assert.equal(issue.code, 'missing-dependency');
  assert.deepEqual(issue.edit, { workspace: 'platform', tab: 'aap', field: 'aap.hostname' });
  assert.equal(plan.canExecute, false);
  const dep = plan.dependencies.find((d) => d.id === 'dependency:aap-connection');
  assert.equal(dep.satisfied, false);
  assert.deepEqual(dep.missing, ['AAP Hostname URL']);
});

test('requirements follow the executable scope: an AAP-only run does not need the OpenShift connection', () => {
  const data = fullForm();
  data.openshift = { api_host: '', token: '' };
  data.components = ['openshift'];
  data.component_apps = { openshift: ['cert_manager'], rhel: [], patching: [], aws: [], provision: [], satellite: [] };

  const aapOnly = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'configure-aap' } });
  assert.deepEqual(aapOnly.issues, []);
  assert.ok(!aapOnly.dependencies.some((d) => d.id === 'dependency:openshift-connection'));

  const wizard = resolveRunPlan({ data });
  assert.ok(wizard.issues.some((i) => i.edit?.field === 'openshift.api_host'), 'the full run does need it');
});

test('an OpenShift Quick Action still needs AAP: its components run through Controller templates', () => {
  const data = fullForm();
  data.aap.hostname = '';
  data.components = ['openshift'];
  data.component_apps = { openshift: ['cert_manager'], rhel: [], patching: [], aws: [], provision: [], satellite: [] };
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'configure-openshift' } });
  assert.equal(plan.engine, 'full');
  assert.ok(includedIds(plan).includes(ACTION_IDS.controllerApply));
  assert.ok(
    plan.issues.some((i) => i.edit?.field === 'aap.hostname'),
    JSON.stringify(plan.issues)
  );
  assert.equal(plan.canExecute, false);
});

test('Configure OpenShift Without AAP does not require Contoller hostname', () => {
  const data = fullForm({
    aap: {
      enabled: false,
      hostname: '',
      organization: '',
      oauth_token: '',
      admin_password: '',
      vault_password: VAULT_PASSWORD,
      galaxy_setup_enabled: false
    }
  });
  data.components = ['openshift'];
  data.component_apps = { openshift: ['cert_manager'], rhel: [], patching: [], aws: [], provision: [], satellite: [] };
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'configure-openshift' } });
  assert.equal(includedIds(plan).includes(ACTION_IDS.controllerApply), false);
  assert.equal(plan.issues.some((i) => i.edit?.field === 'aap.hostname'), false);
});

test('missing OpenShift connection blocks an OpenShift Quick Action and points at the field', () => {
  const data = fullForm();
  data.components = ['openshift'];
  data.component_apps = { openshift: ['cert_manager'], rhel: [], patching: [], aws: [], provision: [], satellite: [] };
  data.openshift.token = '';
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'configure-openshift' } });
  const issue = plan.issues.find((i) => i.edit?.field === 'openshift.token');
  assert.ok(issue, JSON.stringify(plan.issues));
  assert.equal(issue.edit.workspace, 'platform');
  assert.equal(plan.canExecute, false);
});

test('a selected component with a definite mistake blocks the run and names the component', () => {
  const data = fullForm();
  data.component_config.openshift_virt.ssh_public_key = 'not-a-key';
  const plan = resolveRunPlan({ data });
  const issue = plan.issues.find((i) => i.edit?.workspace === 'components');
  assert.ok(issue, JSON.stringify(plan.issues));
  assert.equal(issue.edit.tab, 'openshift_virt');
  assert.deepEqual(issue.requiredBy, [VM]);

  // Skipping the component for this run removes its requirement. The saved mistake remains.
  const skipped = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'configure-aap' } });
  assert.ok(!skipped.issues.some((i) => i.edit?.workspace === 'components'));
});

test('missing vault password is reported once for the whole run', () => {
  const data = fullForm();
  data.aap.vault_password = '';
  const plan = resolveRunPlan({ data });
  assert.equal(plan.issues.filter((i) => i.edit?.field === 'aap.vault_password').length, 1);
});

test('an empty scope reports nothing-to-run with an Edit target instead of an empty plan', () => {
  const data = fullForm();
  data.aap.galaxy_setup_enabled = false;
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'configure-aap' } });
  assert.equal(plan.engine, 'none');
  const issue = plan.issues.find((i) => i.code === 'nothing-to-run');
  assert.ok(issue);
  assert.equal(issue.edit.workspace, 'configure-aap');
  assert.equal(plan.canExecute, false);
  assert.match(issue.message, /Galaxy credentials are saved, but Galaxy setup is off/);
});

test('AAP disabled: AAP actions are skipped and cannot be the whole run', () => {
  const data = fullForm();
  data.aap.enabled = false;
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'configure-aap' } });
  assert.equal(excludedById(plan)[ACTION_IDS.galaxySetup].code, 'aap-disabled');
  assert.ok(plan.issues.some((i) => i.code === 'nothing-to-run'));
});

// ---------------------------------------------------------------------------------------
// Required case: unsupported fine-grained exclusions are limitations, not pretended support
// ---------------------------------------------------------------------------------------

test('excluding a single component is reported as unsupported and the component still runs', () => {
  const plan = resolveRunPlan({ data: fullForm(), scope: { excludeActions: [VM] } });
  const limit = plan.limitations.find((l) => l.code === 'component-exclusion-unsupported');
  assert.ok(limit);
  assert.equal(limit.executable, 'included');
  assert.ok(includedIds(plan).includes(VM));
  assert.deepEqual(plan.effectiveData.component_apps.provision, ['openshift_virt']);
});

test('Controller apply cannot be skipped while components run: limitation, still included', () => {
  const plan = resolveRunPlan({ data: fullForm(), scope: { excludeActions: [ACTION_IDS.controllerApply] } });
  const limit = plan.limitations.find((l) => l.code === 'controller-apply-required-by-components');
  assert.ok(limit);
  assert.match(limit.reason, /cannot be split/);
  assert.ok(includedIds(plan).includes(ACTION_IDS.controllerApply));
  assert.equal(plan.engine, 'full');
});

test('Controller apply exclusion is honored when no components run (AAP tabs only)', () => {
  const data = fullForm();
  data.components = [];
  data.component_apps.provision = [];
  const plan = resolveRunPlan({ data, scope: { excludeActions: [ACTION_IDS.controllerApply] } });
  assert.equal(plan.engine, 'standalone');
  assert.deepEqual(includedIds(plan), [ACTION_IDS.galaxySetup]);
  assert.deepEqual(plan.limitations, []);
});

test('Controller apply requested in a run that cannot execute it is reported, never faked', () => {
  // A full AAP install does not run the Controller bundle. Asking for it is a limitation.
  const form = fullForm();
  form.pre_installs = { install_aap: true };
  const plan = resolveRunPlan({
    data: form,
    scope: { mode: 'quick-only', entry: 'install-aap', includeActions: [ACTION_IDS.controllerApply] }
  });
  const limit = plan.limitations.find((l) => l.code === 'controller-apply-not-executable');
  assert.ok(limit);
  assert.equal(limit.executable, 'excluded');
  assert.ok(!includedIds(plan).includes(ACTION_IDS.controllerApply));
});

test('requesting an action that is not enabled is a warning with an Edit target; the scope never enables settings', () => {
  const data = fullForm();
  const plan = resolveRunPlan({
    data,
    scope: { mode: 'quick-only', entry: 'configure-aap', includeActions: [ACTION_IDS.hubPublishAdo] }
  });
  assert.ok(!includedIds(plan).includes(ACTION_IDS.hubPublishAdo));
  const issue = plan.issues.find((i) => i.code === 'include-not-enabled');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.edit.tab, 'hub');
  assert.equal(plan.effectiveData.aap.hub_publish_ado_collection, undefined);
});

test('unknown operation ids and unsupported entries or modes are reported', () => {
  const unknown = resolveRunPlan({ data: fullForm(), scope: { excludeActions: ['aap.nope'], includeActions: ['aap.nada'] } });
  assert.deepEqual(unknown.issues.map((i) => i.code).sort(), ['unknown-action', 'unknown-exclusion']);

  const entry = resolveRunPlan({ data: fullForm(), scope: { mode: 'quick-only', entry: 'install-openshift' } });
  assert.ok(entry.issues.some((i) => i.code === 'unsupported-entry'));
  assert.equal(entry.canExecute, false);

  const noEntry = resolveRunPlan({ data: fullForm(), scope: { mode: 'quick-only' } });
  assert.ok(noEntry.issues.some((i) => i.code === 'missing-entry'));

  const mode = resolveRunPlan({ data: fullForm(), scope: { mode: 'sideways' } });
  assert.ok(mode.issues.some((i) => i.code === 'unknown-mode'));
});

test('variables-only run: AAP actions do not execute and the plan says so', () => {
  const data = fullForm();
  data.git.vars_only = true;
  const plan = resolveRunPlan({ data });
  assert.equal(plan.engine, 'vars-only');
  assert.ok(!includedIds(plan).includes(ACTION_IDS.controllerApply));
  assert.equal(excludedById(plan)[ACTION_IDS.galaxySetup].code, 'engine-mode');
  assert.ok(plan.limitations.some((l) => l.code === 'vars-only-generation-only'));
  assert.equal(plan.included.find((o) => o.id === VM).effect, 'generate-only');
});

test('AAP tabs only overrides variables only, and the plan reports it', () => {
  const form = fullForm();
  form.git.vars_only = true;
  const plan = resolveRunPlan({ data: form, scope: { mode: 'quick-only', entry: 'configure-aap' } });
  assert.equal(plan.engine, 'standalone');
  assert.ok(plan.limitations.some((l) => l.code === 'vars-only-ignored'));
  assert.equal(plan.effectiveData.git.vars_only, false);
});

test('full AAP install skips components in the same run: conflict reported', () => {
  const data = fullForm();
  data.pre_installs = { install_aap: true };
  const plan = resolveRunPlan({ data });
  assert.equal(plan.engine, 'install-aap');
  assert.equal(excludedById(plan)[VM].code, 'engine-mode');
  assert.ok(plan.conflicts.some((c) => c.code === 'install-skips-components'));
  assert.ok(!includedIds(plan).includes(ACTION_IDS.controllerApply));
});

test('Install AAP Quick Action runs only the install', () => {
  const data = fullForm();
  data.pre_installs = { install_aap: true };
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-only', entry: 'install-aap' } });
  assert.equal(plan.engine, 'install-aap');
  assert.deepEqual(includedIds(plan), [ACTION_IDS.install]);
  assert.equal(excludedById(plan)[ACTION_IDS.galaxySetup].code, 'quick-action-scope');
});

// ---------------------------------------------------------------------------------------
// Required case: deterministic fingerprints
// ---------------------------------------------------------------------------------------

test('fingerprint is deterministic, independent of key order and of input identity', () => {
  const a = resolveRunPlan({ data: fullForm() });
  const b = resolveRunPlan({ data: JSON.parse(JSON.stringify(fullForm())) });

  const shuffle = (value) => {
    if (Array.isArray(value)) return value.map(shuffle);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).reverse().map((k) => [k, shuffle(value[k])]));
    }
    return value;
  };
  const c = resolveRunPlan({ data: shuffle(fullForm()) });

  assert.match(a.fingerprint.structure, /^sha256:[0-9a-f]{64}$/);
  assert.equal(a.fingerprint.structure, b.fingerprint.structure);
  assert.equal(a.fingerprint.structure, c.fingerprint.structure);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
});

test('sha256Hex matches node:crypto for ASCII, empty, multibyte and long input', () => {
  ['', 'abc', 'héllo €𝄞', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000)].forEach((text) => {
    assert.equal(sha256Hex(text), crypto.createHash('sha256').update(text).digest('hex'), JSON.stringify(text).slice(0, 20));
  });
});

// ---------------------------------------------------------------------------------------
// Required case: fingerprint changes with execution-relevant settings
// ---------------------------------------------------------------------------------------

test('fingerprint changes when anything execution-relevant changes', () => {
  const base = resolveRunPlan({ data: fullForm() }).fingerprint.structure;
  const differs = (label, plan) => assert.notEqual(plan.fingerprint.structure, base, label);

  differs('scope mode', resolveRunPlan({ data: fullForm(), scope: { mode: 'quick-only', entry: 'configure-aap' } }));
  differs('excluded action', resolveRunPlan({ data: fullForm(), scope: { excludeActions: [ACTION_IDS.galaxySetup] } }));
  // Same executable plan reached through a different request: nothing about the run changed.
  assert.equal(
    resolveRunPlan({ data: fullForm(), scope: { mode: 'quick-plus-selected', entry: 'configure-aap' } }).fingerprint.structure,
    base
  );
  differs('quick-plus-selected for another area',
    resolveRunPlan({ data: fullForm(), scope: { mode: 'quick-plus-selected', entry: 'configure-openshift' } }));

  const vm = fullForm();
  vm.component_config.openshift_virt.vm_name = 'web-02';
  differs('component setting', resolveRunPlan({ data: vm }));

  const host = fullForm();
  host.aap.hostname = 'https://other.example';
  differs('AAP host', resolveRunPlan({ data: host }));

  const branch = fullForm();
  branch.git.branch = 'release';
  differs('git branch', resolveRunPlan({ data: branch }));

  const comps = fullForm();
  comps.component_apps.openshift = ['cert_manager'];
  comps.components = ['provision', 'openshift'];
  differs('component selection', resolveRunPlan({ data: comps }));

  const legacy = fullForm();
  legacy.aap.standalone_run = true;
  differs('legacy standalone', resolveRunPlan({ data: legacy }));

  const gal = fullForm();
  gal.aap.galaxy_credentials[0].url = 'https://hub.example/other';
  differs('Galaxy URL while Galaxy runs', resolveRunPlan({ data: gal }));
});

test('a credential becoming set or unset changes the structure fingerprint', () => {
  const base = resolveRunPlan({ data: fullForm() }).fingerprint.structure;
  const noPassword = fullForm();
  noPassword.aap.admin_password = '';
  assert.notEqual(resolveRunPlan({ data: noPassword }).fingerprint.structure, base);
});

test('settings an excluded operation owns do not invalidate a run that skips it', () => {
  const scope = { excludeActions: [ACTION_IDS.galaxySetup] };
  const a = resolveRunPlan({ data: fullForm(), scope });
  const other = fullForm();
  other.aap.galaxy_hub_token = 'something-else';
  other.aap.galaxy_credentials[0].url = 'https://hub.example/elsewhere';
  const b = resolveRunPlan({ data: other, scope });
  assert.equal(a.fingerprint.structure, b.fingerprint.structure);
  assert.ok(!a.secretSlots.some((p) => p.includes('galaxy')));
  assert.ok(resolveRunPlan({ data: fullForm() }).secretSlots.some((p) => p === 'aap.galaxy_hub_token'));
});

// ---------------------------------------------------------------------------------------
// Required case: fingerprints do not expose credential material, yet detect changes
// ---------------------------------------------------------------------------------------

const hmacFor = (key) => (message) => crypto.createHmac('sha256', key).update(message).digest('hex');

test('plan JSON, fingerprint and bound tag never contain credential material or unkeyed secret hashes', () => {
  const plan = resolveRunPlan({ data: fullForm() });
  const bound = bindPlanFingerprint(plan, hmacFor('session-key-1'));

  const everything = `${JSON.stringify(plan)}\n${bound}\n${plan.fingerprint.structure}`;
  CANARIES.forEach((secret) => {
    assert.ok(!everything.includes(secret), `leaked ${secret}`);
    assert.ok(!everything.includes(sha256Hex(secret)), `unkeyed sha256 of ${secret}`);
    assert.ok(!everything.includes(Buffer.from(secret).toString('base64')), `base64 of ${secret}`);
  });
  assert.ok(plan.secretSlots.includes('aap.admin_password'), 'slot names (paths) are fine');
});

test('the effective configuration is invisible to JSON, spread, keys and structured logging', () => {
  const plan = resolveRunPlan({ data: fullForm() });
  assert.ok(plan.effectiveData.aap.admin_password, 'available to the caller');
  assert.ok(!Object.keys(plan).includes('effectiveData'));
  assert.ok(!('effectiveData' in { ...plan }));
  assert.ok(!JSON.stringify(plan).includes('effectiveData'));
  assert.ok(!JSON.stringify(plan).includes(ADMIN_PASSWORD));
  assert.throws(() => { 'use strict'; plan.effectiveData = {}; }, TypeError);
});

test('structure fingerprint never varies with a secret VALUE (no oracle for low-entropy secrets)', () => {
  const a = resolveRunPlan({ data: fullForm() });
  const other = fullForm();
  other.aap.admin_password = '1234';
  other.aap.vault_password = 'hunter2';
  other.openshift.token = 'x';
  const b = resolveRunPlan({ data: other });
  assert.equal(a.fingerprint.structure, b.fingerprint.structure);
});

test('bound tag detects a changed credential, is stable for equal input and differs per session key', () => {
  const key = 'session-key-A';
  const a = bindPlanFingerprint(resolveRunPlan({ data: fullForm() }), hmacFor(key));
  const again = bindPlanFingerprint(resolveRunPlan({ data: fullForm() }), hmacFor(key));
  assert.equal(a, again);

  [
    ['admin password', (f) => { f.aap.admin_password = 'rotated'; }],
    ['vault password', (f) => { f.aap.vault_password = 'rotated'; }],
    ['OpenShift token', (f) => { f.openshift.token = 'rotated'; }],
    ['git token', (f) => { f.git.token = 'rotated'; }],
    ['Galaxy token (Galaxy runs)', (f) => { f.aap.galaxy_hub_token = 'rotated'; }]
  ].forEach(([label, mutate]) => {
    const form = fullForm();
    mutate(form);
    const plan = resolveRunPlan({ data: form });
    assert.notEqual(bindPlanFingerprint(plan, hmacFor(key)), a, `${label} must change the bound tag`);
    assert.equal(plan.fingerprint.structure, resolveRunPlan({ data: fullForm() }).fingerprint.structure,
      `${label}: structure unchanged`);
  });

  assert.notEqual(bindPlanFingerprint(resolveRunPlan({ data: fullForm() }), hmacFor('session-key-B')), a);
});

test('bound tag ignores credentials the included operations never use', () => {
  const key = 'k';
  const scope = { excludeActions: [ACTION_IDS.galaxySetup] };
  const a = bindPlanFingerprint(resolveRunPlan({ data: fullForm(), scope }), hmacFor(key));
  const form = fullForm();
  form.aap.galaxy_hub_token = 'rotated';
  assert.equal(bindPlanFingerprint(resolveRunPlan({ data: form, scope }), hmacFor(key)), a);

  // AAP-only run: the OpenShift token is not used.
  const aapScope = { mode: 'quick-only', entry: 'configure-aap' };
  const x = bindPlanFingerprint(resolveRunPlan({ data: fullForm(), scope: aapScope }), hmacFor(key));
  const y = fullForm();
  y.openshift.token = 'rotated';
  assert.equal(bindPlanFingerprint(resolveRunPlan({ data: y, scope: aapScope }), hmacFor(key)), x);
});

test('bindPlanFingerprint refuses an unkeyed call', () => {
  assert.throws(() => bindPlanFingerprint(resolveRunPlan({ data: fullForm() })), TypeError);
});

// ---------------------------------------------------------------------------------------
// Required case: the saved configuration is never modified
// ---------------------------------------------------------------------------------------

test('original configuration is byte-equivalent after resolution, for every mode and scope', () => {
  const scopes = [
    undefined,
    { mode: 'quick-only', entry: 'configure-aap' },
    { mode: 'quick-plus-selected', entry: 'configure-aap' },
    { mode: 'quick-only', entry: 'configure-openshift' },
    { mode: 'quick-only', entry: 'install-aap' },
    { excludeActions: [ACTION_IDS.galaxySetup, VM, ACTION_IDS.controllerApply] },
    { mode: 'quick-only', entry: 'configure-aap', includeActions: [ACTION_IDS.controllerApply] }
  ];
  const variants = [
    fullForm(),
    (() => { const f = fullForm(); f.aap.standalone_run = true; return f; })(),
    (() => { const f = fullForm(); f.git.vars_only = true; return f; })(),
    (() => { const f = fullForm(); f.hub = { push_ee: true, update_only: false }; f.pre_installs = { install_aap: true }; return f; })()
  ];
  variants.forEach((form) => scopes.forEach((scope) => {
    const before = JSON.stringify(form);
    resolveRunPlan({ data: form, scope });
    assert.equal(JSON.stringify(form), before, JSON.stringify(scope));
  }));
});

test('a deeply frozen configuration resolves without throwing (nothing is written to the input)', () => {
  const frozen = deepFreeze(fullForm());
  const plan = resolveRunPlan({ data: frozen, scope: { mode: 'quick-only', entry: 'configure-aap' } });
  assert.equal(plan.engine, 'standalone');
});

test('the effective configuration is a separate object from the saved one', () => {
  const data = fullForm();
  const plan = resolveRunPlan({ data });
  assert.notEqual(plan.effectiveData, data);
  plan.effectiveData.aap.hostname = 'mutated';
  assert.equal(data.aap.hostname, 'https://aap.example');
});

test('bad input degrades to a nothing-to-run plan instead of throwing', () => {
  [undefined, null, [], 'text', 42].forEach((data) => {
    const plan = resolveRunPlan({ data });
    assert.equal(plan.canExecute, false);
    assert.ok(plan.issues.some((i) => i.code === 'nothing-to-run'));
  });
  assert.doesNotThrow(() => resolveRunPlan());
});

test('saved variables-only still governs a Quick Action that also runs components', () => {
  const data = fullForm();
  data.git.vars_only = true;
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-plus-selected', entry: 'configure-aap' } });
  assert.equal(plan.engine, 'vars-only');
  assert.equal(excludedById(plan)[ACTION_IDS.galaxySetup].code, 'engine-mode');
  assert.ok(plan.limitations.some((l) => l.code === 'vars-only-generation-only'));
});
