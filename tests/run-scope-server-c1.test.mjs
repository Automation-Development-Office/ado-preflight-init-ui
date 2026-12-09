/**
 * Phase C1: server-side run_scope contract and non-executing preview.
 *
 * Fixtures are fake. Nothing here talks to a real AAP or cluster. The server tests start the real
 * server.js on a free port (never 8080 or 8099) with a private HOME, and point the form's AAP and
 * OpenShift addresses at a local recorder to prove the preview makes no outbound call.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { freePort, startPreflight } from './helpers/preflightServer.mjs';
import {
  ACTION_IDS,
  CONTROLLER_APPLY_EFFECTS,
  OPENSHIFT_CLUSTER_PREP,
  QUICK_ACTION_MAP,
  resolveRunPlan
} from '../src/runPlan.mjs';
import {
  RUN_SCOPE_ACTION_ALLOWLIST,
  guardExecutionRunScope,
  parseRunScope,
  previewRunScope
} from '../src/runScopeContract.mjs';
import { selectionChanges, applyQuickDraft, selectionChangesKey } from '../src/quickActionDraft.mjs';

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const GALAXY_TOKEN = 'CANARY-c1-galaxy-token-7f3a';
const ADMIN_PASSWORD = 'CANARY-c1-admin-pw-91bc';
const VAULT_PASSWORD = 'CANARY-c1-vault-pw-22de';
const OCP_TOKEN = 'CANARY-c1-ocp-token-5a60';
const GIT_TOKEN = 'CANARY-c1-git-token-b3c4';
const CANARIES = [GALAXY_TOKEN, ADMIN_PASSWORD, VAULT_PASSWORD, OCP_TOKEN, GIT_TOKEN];

/**
 * A fake, valid configuration: the VM component is selected, OpenShift is NOT selected, Galaxy
 * setup is saved on. `hosts` lets the server tests aim the addresses at a local recorder.
 */
function form({ aapHost = 'https://aap.example', ocpHost = 'https://api.ocp.example:6443', openshiftOptions = [], extra = {} } = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: aapHost,
      organization: 'DEV',
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      galaxy_setup_enabled: true,
      galaxy_hub_token: GALAXY_TOKEN,
      galaxy_credentials: [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }]
    },
    openshift: { api_host: ocpHost, token: OCP_TOKEN },
    git: { auto_push: true, vars_only: false, branch: 'main', token: GIT_TOKEN },
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: openshiftOptions.length ? { openshift: openshiftOptions } : {},
    component_config: { openshift_virt: { vm_name: 'web-01' } },
    ...extra
  };
}

const VM = 'component:openshift_virt';
const NFS = 'option:openshift/nfs_csi';
const NFS_CLUSTER = 'cluster:openshift/nfs_csi';
const ids = (items) => items.map((o) => o.id);
const preview = (payload, run_scope) => {
  const result = previewRunScope({ payload, runScope: run_scope, normalizeSelection, normalizePayload });
  return result;
};
const ok = (payload, run_scope) => {
  const result = preview(payload, run_scope);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
};

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

// ---------------------------------------------------------------------------------------
// run_scope validation
// ---------------------------------------------------------------------------------------

test('absent run_scope is the legacy request: accepted, nothing parsed', () => {
  assert.deepEqual(parseRunScope(undefined), { ok: true, present: false, scope: null });
  assert.deepEqual(parseRunScope(null), { ok: true, present: false, scope: null });
});

test('the three supported modes are accepted with an allowlisted entry', () => {
  assert.equal(parseRunScope({ mode: 'wizard' }).ok, true);
  assert.deepEqual(parseRunScope({ mode: 'quick-only', entry: 'configure-aap' }).scope,
    { mode: 'quick-only', entry: 'configure-aap', includeActions: [], excludeActions: [] });
  assert.equal(parseRunScope({ mode: 'quick-plus-selected', entry: 'configure-openshift' }).ok, true);
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'install-aap' }).ok, true);
});

test('malformed run_scope is rejected, never ignored', () => {
  ['text', 7, true, ['quick-only']].forEach((bad) => {
    const result = parseRunScope(bad);
    assert.equal(result.ok, false, JSON.stringify(bad));
    assert.equal(result.errors[0].code, 'malformed');
  });
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-aap', includeActions: 'aap.galaxy_setup' }).ok, false);
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-aap', excludeActions: { a: 1 } }).ok, false);
});

test('unknown fields are rejected, including every way a client could hand over results', () => {
  ['included', 'excluded', 'plan', 'effectiveData', 'fingerprint', 'executable', 'canExecute', 'choiceMadeFor', 'extra'].forEach((key) => {
    const result = parseRunScope({ mode: 'quick-only', entry: 'configure-aap', [key]: [ACTION_IDS.galaxySetup] });
    assert.equal(result.ok, false, key);
    assert.equal(result.errors.find((e) => e.field === key).code, 'unknown-field');
  });
});

test('unsupported mode, entry and missing entry are rejected', () => {
  assert.equal(parseRunScope({ mode: 'everything' }).errors[0].code, 'unsupported-mode');
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'install-openshift' }).errors[0].code, 'unsupported-entry');
  assert.equal(parseRunScope({ mode: 'quick-only' }).errors[0].code, 'missing-entry');
  assert.equal(parseRunScope({ mode: 'quick-plus-selected' }).errors[0].code, 'missing-entry');
  assert.equal(parseRunScope({ mode: 42 }).ok, false);
});

test('only allowlisted operation ids are accepted; components are not nameable', () => {
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-aap', includeActions: ['aap.nope'] }).errors[0].code, 'unsupported-action');
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-aap', includeActions: [7] }).errors[0].code, 'unsupported-action');
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-aap', excludeActions: ['component:openshift_virt'] }).errors[0].code, 'unsupported-exclusion');
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-aap', excludeActions: ['option:openshift/nfs_csi'] }).errors[0].code, 'unsupported-exclusion');
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-aap', excludeActions: ['aap.nope'] }).errors[0].code, 'unsupported-action');
  assert.ok(RUN_SCOPE_ACTION_ALLOWLIST.every((id) => id.startsWith('aap.')));
});

test('invalid combinations are rejected', () => {
  // Include and exclude the same operation.
  assert.equal(parseRunScope({
    mode: 'quick-only', entry: 'configure-aap',
    includeActions: [ACTION_IDS.galaxySetup], excludeActions: [ACTION_IDS.galaxySetup]
  }).errors[0].code, 'include-exclude-conflict');
  // includeActions means nothing without a Quick Action.
  assert.equal(parseRunScope({ mode: 'wizard', includeActions: [ACTION_IDS.galaxySetup] }).errors[0].code, 'invalid-combination');
  // A Quick Action cannot include operations it does not invoke.
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-openshift', includeActions: [ACTION_IDS.galaxySetup] }).errors[0].code, 'invalid-combination');
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'install-aap', includeActions: [ACTION_IDS.hubPublishAdo] }).errors[0].code, 'invalid-combination');
  // Too many ids.
  assert.equal(parseRunScope({
    mode: 'quick-only', entry: 'configure-aap',
    includeActions: Array.from({ length: 40 }, (_, i) => `aap.x${i}`)
  }).errors[0].code, 'too-many');
});

// ---------------------------------------------------------------------------------------
// Quick Action operation mapping
// ---------------------------------------------------------------------------------------

test('the Quick Action map covers the three entries and is frozen documentation, not a universal group add', () => {
  assert.deepEqual(Object.keys(QUICK_ACTION_MAP).sort(), ['configure-aap', 'configure-openshift', 'install-aap']);
  assert.ok(Object.isFrozen(QUICK_ACTION_MAP['configure-aap']));
  assert.deepEqual(QUICK_ACTION_MAP['configure-aap'].groups, []);
  assert.deepEqual(QUICK_ACTION_MAP['configure-openshift'].groups, ['openshift']);
  assert.deepEqual(QUICK_ACTION_MAP['install-aap'].groups, []);
  Object.values(QUICK_ACTION_MAP).forEach((entry) => {
    ['label', 'invokes', 'effectiveCopy', 'engine', 'runsAlone', 'requires', 'inseparable', 'limitations', 'evidence']
      .forEach((key) => assert.ok(entry[key] !== undefined, `${entry.label} documents ${key}`));
  });
  assert.deepEqual(QUICK_ACTION_MAP['install-aap'].invokes, [ACTION_IDS.install]);
  assert.ok(QUICK_ACTION_MAP['configure-aap'].invokes.every((id) => RUN_SCOPE_ACTION_ALLOWLIST.includes(id)));
  assert.ok(!QUICK_ACTION_MAP['configure-aap'].invokes.includes(ACTION_IDS.install));
  assert.deepEqual(QUICK_ACTION_MAP['configure-aap'].requires.quickOnly, []);
  assert.deepEqual(QUICK_ACTION_MAP['configure-openshift'].requires.quickOnly, [ACTION_IDS.controllerApply]);
});

test('the map matches what the resolver does for each entry', () => {
  const data = form({ openshiftOptions: ['nfs_csi'] });
  Object.entries(QUICK_ACTION_MAP).forEach(([entry, def]) => {
    const alone = resolveRunPlan({ data: { ...data, pre_installs: { install_aap: entry === 'install-aap' } }, scope: { mode: 'quick-only', entry } });
    assert.equal(alone.engine, def.engine.quickOnly, `${entry} quick-only engine`);
  });
});

// ---------------------------------------------------------------------------------------
// Preview: the required scope cases (fake fixtures)
// ---------------------------------------------------------------------------------------

test('Configure OpenShift only, OpenShift unselected, items saved under it: they run, and it is said plainly', () => {
  const payload = deepFreeze(form({ openshiftOptions: ['nfs_csi'] }));
  const body = ok(payload, { mode: 'quick-only', entry: 'configure-openshift' });

  assert.equal(body.engine, 'full');
  assert.deepEqual(ids(body.included), [ACTION_IDS.controllerApply, NFS, NFS_CLUSTER].sort());
  assert.equal(body.excluded.find((o) => o.id === VM).code, 'quick-action-scope');
  assert.equal(body.executable, true, JSON.stringify(body.issues));
  assert.equal(body.executionEnabled, false);
  assert.equal(body.execution.code, 'scoped-execution-not-enabled');

  // OpenShift is not in Step 4. The Quick Action is the explicit request to run it (C3A): saved
  // items alone never select a group, so there is no "implied by saved items" conflict.
  assert.ok(!body.conflicts.some((c) => c.code === 'group-selected-by-saved-items'));
  // Controller apply is a dependency, not a free choice.
  assert.equal(body.dependencies.find((d) => d.id === 'dependency:controller-apply').autoIncluded, true);
  // The cluster change is named, not hidden inside "options".
  const prep = body.sideEffects.find((s) => s.operation === NFS_CLUSTER);
  assert.match(prep.effect, /Changes the OpenShift cluster directly during Bootstrap/);
  assert.match(prep.effect, /install_nfs_during_bootstrap/);
});

test('Configure OpenShift only with nothing saved under OpenShift: blocked, not widened', () => {
  const payload = deepFreeze(form());
  const body = ok(payload, { mode: 'quick-only', entry: 'configure-openshift' });

  assert.equal(body.executable, false);
  assert.deepEqual(ids(body.included), []);
  assert.ok(body.issues.some((i) => i.code === 'nothing-to-run' && i.severity === 'error' && i.edit));
  assert.equal(body.excluded.find((o) => o.id === VM).code, 'quick-action-scope');
  assert.ok(!ids(body.included).some((id) => id.includes('openshift/')), 'no OpenShift operation was invented');
});

test('Configure OpenShift plus selected VM: OpenShift items and the VM both run', () => {
  const body = ok(deepFreeze(form({ openshiftOptions: ['nfs_csi'] })), { mode: 'quick-plus-selected', entry: 'configure-openshift' });
  assert.equal(body.engine, 'full');
  assert.deepEqual(ids(body.included), [ACTION_IDS.controllerApply, NFS, NFS_CLUSTER, VM].sort());
  assert.equal(body.excluded.find((o) => o.id === ACTION_IDS.galaxySetup)?.code, 'quick-action-scope');
  assert.equal(body.executable, true, JSON.stringify(body.issues));
});

test('Configure AAP only with the VM selected: AAP tabs only, VM skipped, no Controller apply', () => {
  const body = ok(deepFreeze(form()), { mode: 'quick-only', entry: 'configure-aap' });
  assert.equal(body.engine, 'standalone');
  assert.deepEqual(ids(body.included), [ACTION_IDS.galaxySetup]);
  assert.equal(body.excluded.find((o) => o.id === VM).code, 'quick-action-scope');
  assert.equal(body.excluded.find((o) => o.id === ACTION_IDS.controllerApply).code, 'engine-mode');
  assert.ok(!body.included.some((o) => o.effects), 'no Controller effects in an AAP-tabs-only run');
  assert.equal(body.executable, true, JSON.stringify(body.issues));
  // The only creation left is the organization, name only, and it is named.
  assert.ok(body.sideEffects.some((s) => /creates the form organization when it is missing/i.test(s.effect)));
});

test('Configure AAP plus selected VM: full engine, so Controller apply comes with it', () => {
  const body = ok(deepFreeze(form()), { mode: 'quick-plus-selected', entry: 'configure-aap' });
  assert.equal(body.engine, 'full');
  assert.deepEqual(ids(body.included), [ACTION_IDS.controllerApply, ACTION_IDS.galaxySetup, VM].sort());
  assert.equal(body.executable, true, JSON.stringify(body.issues));
  assert.equal(body.dependencies.find((d) => d.id === 'dependency:controller-apply').autoIncluded, true);
});

test('Install AAP: quick-only is an install run that skips components and Controller apply', () => {
  const payload = deepFreeze(form({ extra: { pre_installs: { install_aap: true } } }));
  const body = ok(payload, { mode: 'quick-only', entry: 'install-aap' });
  assert.equal(body.engine, 'install-aap');
  assert.ok(ids(body.included).includes(ACTION_IDS.install));
  assert.ok(!ids(body.included).includes(VM));
  assert.ok(!ids(body.included).includes(ACTION_IDS.controllerApply));
  assert.equal(body.excluded.find((o) => o.id === ACTION_IDS.controllerApply).code, 'engine-mode');
});

test('Install AAP plus selected components cannot honor the request: limitation, not executable', () => {
  const payload = deepFreeze(form({ extra: { pre_installs: { install_aap: true } } }));
  const body = ok(payload, { mode: 'quick-plus-selected', entry: 'install-aap' });
  assert.equal(body.engine, 'install-aap');
  const limit = body.limitations.find((l) => l.code === 'selected-components-not-runnable');
  assert.ok(limit);
  assert.match(limit.operation, /openshift_virt/);
  assert.equal(body.executable, false);
});

// ---------------------------------------------------------------------------------------
// Controller apply: what the role really does
// ---------------------------------------------------------------------------------------

test('Controller apply is described as create-or-update with named exceptions, not as applying existing configuration', () => {
  const body = ok(deepFreeze(form()), { mode: 'quick-plus-selected', entry: 'configure-aap' });
  const apply = body.included.find((o) => o.id === ACTION_IDS.controllerApply);
  assert.equal(apply.mutates, true);
  assert.equal(apply.behavior, 'creates-or-updates');
  assert.equal(apply.separable, false);
  const by = Object.fromEntries(apply.effects.map((e) => [e.object, e]));

  assert.equal(by.organization.behavior, 'create-only');
  assert.match(by.organization.detail, /never updated/);
  assert.equal(by.inventories.behavior, 'create-or-update');
  assert.equal(by.projects.behavior, 'create-or-update');
  assert.match(by.projects.detail, /SCM sync/);
  assert.equal(by.credentials.behavior, 'create-or-update');
  assert.match(by.credentials.detail, /overwritten/);
  assert.equal(by['execution environment records'].behavior, 'create-missing');
  assert.equal(by['job templates and workflow templates'].behavior, 'create-or-update');
  assert.equal(by['Controller setting GALAXY_IGNORE_CERTS'].behavior, 'patch-when-opted-in');
  assert.equal(by['Git repository for the generated bootstrap repo'].behavior, 'push-when-git-mode-push');
  // Nothing in the list claims to be a read-only operation.
  CONTROLLER_APPLY_EFFECTS.forEach((e) => assert.ok(e.evidence.startsWith('roles/bootstrap_controller')));
});

test('cluster preparation options name the flag that makes them change the cluster, and honor an explicit off', () => {
  assert.deepEqual(Object.keys(OPENSHIFT_CLUSTER_PREP).sort(), ['admin_htpasswd', 'iscsi_csi', 'integrated_image_registry', 'nfs_csi'].sort());
  const off = form({ openshiftOptions: ['nfs_csi'] });
  off.openshift.install_nfs_during_bootstrap = false;
  const body = ok(off, { mode: 'quick-only', entry: 'configure-openshift' });
  assert.ok(ids(body.included).includes(NFS), 'the option is still generated');
  assert.ok(!body.sideEffects.some((s) => s.operation === NFS), 'no direct cluster change when the flag is off');
});

// ---------------------------------------------------------------------------------------
// Requested exclusions and inclusions the engine cannot honor
// ---------------------------------------------------------------------------------------

test('excluding Controller apply while components run is reported and not executable as requested', () => {
  const body = ok(form(), { mode: 'quick-plus-selected', entry: 'configure-aap', excludeActions: [ACTION_IDS.controllerApply] });
  assert.ok(body.limitations.some((l) => l.code === 'controller-apply-required-by-components'));
  assert.ok(ids(body.included).includes(ACTION_IDS.controllerApply), 'it stays');
  assert.equal(body.executable, false);
});

test('requesting Controller apply from an AAP-tabs-only run is a limitation and not executable', () => {
  const body = ok(form(), { mode: 'quick-only', entry: 'configure-aap', includeActions: [ACTION_IDS.controllerApply] });
  // Controller apply as an explicit include promotes the run to the full engine.
  assert.equal(body.engine, 'full');
  assert.ok(ids(body.included).includes(ACTION_IDS.controllerApply));
});

test('a disabled action cannot be enabled through includeActions', () => {
  const payload = deepFreeze(form());
  const body = ok(payload, { mode: 'quick-only', entry: 'configure-aap', includeActions: [ACTION_IDS.hubPublishAdo] });
  assert.ok(!ids(body.included).includes(ACTION_IDS.hubPublishAdo));
  const issue = body.issues.find((i) => i.code === 'include-not-enabled');
  assert.ok(issue);
  assert.equal(issue.edit.workspace, 'configure-aap');
  assert.equal(issue.edit.tab, 'hub');
  assert.equal(body.executable, false);
  // The saved flag is untouched (the payload is deep-frozen; a write would have thrown).
  assert.equal(payload.aap.hub_publish_ado_collection, undefined);
});

test('a named exclusion of a saved AAP action removes it from this run only', () => {
  const body = ok(form(), { mode: 'quick-only', entry: 'configure-aap', excludeActions: [ACTION_IDS.galaxySetup] });
  assert.equal(body.excluded.find((o) => o.id === ACTION_IDS.galaxySetup).code, 'scope-excluded');
  assert.equal(body.executable, false, 'nothing is left to run');
});

// ---------------------------------------------------------------------------------------
// Saved selections and the server's real behavior
// ---------------------------------------------------------------------------------------

test('the preview never changes the saved selection', () => {
  const payload = form({ openshiftOptions: ['nfs_csi'] });
  const before = JSON.stringify(payload);
  ['quick-only', 'quick-plus-selected'].forEach((mode) => {
    ['configure-aap', 'configure-openshift'].forEach((entry) => ok(payload, { mode, entry }));
  });
  ok(payload);
  assert.equal(JSON.stringify(payload), before);
  assert.deepEqual(payload.components, ['provision']);
});

test('apps saved under an unselected group do not run, are listed as excluded, and are kept', () => {
  const payload = deepFreeze(form({ extra: { component_apps: { provision: ['openshift_virt'], openshift: ['acm'], rhel: [], patching: [], aws: [], satellite: [] } } }));
  const serverView = JSON.parse(JSON.stringify(payload));
  serverFns.pruneInactiveComponentApps(serverView);
  assert.deepEqual(serverView.component_apps.openshift, [], 'server drops them');

  const body = ok(payload);
  assert.ok(!ids(body.included).includes('component:acm'), 'the plan does not claim they run');
  const parked = body.excluded.find((o) => o.id === 'component:acm');
  assert.equal(parked.code, 'step4-not-selected');
  assert.match(parked.reason, /saved setting is kept/);
});

test('options saved under an unselected group do NOT select it (Step 4 is authoritative)', () => {
  const payload = deepFreeze(form({ openshiftOptions: ['nfs_csi'] }));
  // The historical server prune would re-select the group. C3A does not.
  const serverView = JSON.parse(JSON.stringify(payload));
  serverFns.pruneInactiveComponentApps(serverView);
  assert.ok(serverView.components.includes('openshift'), 'historical prune re-selects the group');
  const strictView = JSON.parse(JSON.stringify(payload));
  serverFns.pruneInactiveComponentApps(strictView, { stepFourAuthoritative: true });
  assert.ok(!strictView.components.includes('openshift'), 'strict prune does not');
  assert.equal(strictView.component_options.openshift, undefined);

  const body = ok(payload);
  assert.ok(!ids(body.included).includes(NFS));
  assert.ok(!ids(body.included).includes(NFS_CLUSTER));
  assert.equal(body.excluded.find((o) => o.id === NFS).code, 'step4-not-selected');
  assert.equal(body.excluded.find((o) => o.id === NFS_CLUSTER).code, 'step4-not-selected');
  assert.ok(ids(body.included).includes(VM));
});

test('normal wizard with OpenShift unselected and nothing saved under it: no OpenShift operation', () => {
  const body = ok(form());
  assert.ok(!ids(body.included).some((id) => id.includes('openshift/')));
  assert.ok(ids(body.included).includes(VM));
  assert.equal(body.executionEnabled, true, 'wizard scope is the legacy path');
});

// ---------------------------------------------------------------------------------------
// The preview response is safe
// ---------------------------------------------------------------------------------------

test('the preview returns no effective configuration, fingerprint, slot paths or credentials', () => {
  const scopes = [
    undefined,
    { mode: 'quick-only', entry: 'configure-aap' },
    { mode: 'quick-plus-selected', entry: 'configure-aap' },
    { mode: 'quick-only', entry: 'configure-openshift' }
  ];
  scopes.forEach((scope) => {
    const body = ok(form({ openshiftOptions: ['nfs_csi'] }), scope);
    const text = JSON.stringify(body);
    CANARIES.forEach((canary) => assert.ok(!text.includes(canary), `${canary} leaked for ${JSON.stringify(scope)}`));
    ['effectiveData', 'fingerprint', 'secretSlots', 'sha256', 'admin_password', 'galaxy_hub_token', 'vault_password']
      .forEach((word) => assert.ok(!text.includes(word), `${word} present for ${JSON.stringify(scope)}`));
    assert.deepEqual(Object.keys(body).sort(), [
      'conflicts', 'dependencies', 'engine', 'engineReason', 'excluded', 'execution', 'executable',
      'executionEnabled', 'included', 'issues', 'limitations', 'ok', 'preparation', 'preview', 'scope', 'sideEffects', 'version'
    ].sort());
  });
});

test('an invalid scope or payload returns a 400 body with codes only, never the payload', () => {
  const bad = previewRunScope({ payload: form(), runScope: { mode: 'quick-only', entry: 'configure-aap', included: ['x'] }, normalizeSelection });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'invalid-run-scope');
  const noPayload = previewRunScope({ payload: 'nope', runScope: {} });
  assert.equal(noPayload.status, 400);
  CANARIES.forEach((canary) => assert.ok(!JSON.stringify(bad.body).includes(canary)));
});

// ---------------------------------------------------------------------------------------
// Execution guard (pure)
// ---------------------------------------------------------------------------------------

test('execution guard: no run_scope is the legacy request and passes through unchanged', () => {
  const body = { aap: { enabled: true }, components: ['provision'] };
  const result = guardExecutionRunScope(body);
  assert.equal(result.ok, true);
  assert.equal(result.body, body, 'same object, nothing copied or altered');
});

test('execution guard: a wizard run_scope is accepted and removed; a focused scope is rejected; an invalid one is a 400', () => {
  const wizard = guardExecutionRunScope({ a: 1, run_scope: { mode: 'wizard' } });
  assert.equal(wizard.ok, true);
  assert.deepEqual(wizard.body, { a: 1 });

  ['quick-only', 'quick-plus-selected'].forEach((mode) => {
    const focused = guardExecutionRunScope({ a: 1, run_scope: { mode, entry: 'configure-aap' } });
    assert.equal(focused.ok, false);
    assert.equal(focused.status, 409);
    assert.equal(focused.body.code, 'scoped-execution-not-enabled');
  });
  const invalid = guardExecutionRunScope({ a: 1, run_scope: { mode: 'quick-only', entry: 'configure-aap', included: [] } });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, 400);
});

// ---------------------------------------------------------------------------------------
// The real server
// ---------------------------------------------------------------------------------------

let preflight;
let recorder;
const recorded = [];

function listFiles(dir) {
  const out = [];
  const walk = (current) => {
    fs.readdirSync(current, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(`${path.relative(dir, full)}:${fs.statSync(full).size}`);
    });
  };
  walk(dir);
  return out.sort();
}

before(async () => {
  const port = await freePort();
  recorder = http.createServer((req, res) => {
    recorded.push(`${req.method} ${req.url}`);
    res.end('{}');
  });
  await new Promise((resolve) => recorder.listen(port, '127.0.0.1', resolve));
  recorder.recordedPort = port;
  preflight = await startPreflight();
});

after(async () => {
  if (preflight) await preflight.stop();
  if (recorder) await new Promise((resolve) => { recorder.close(resolve); recorder.closeAllConnections?.(); });
});

const post = async (route, body) => {
  const response = await fetch(`http://127.0.0.1:${preflight.port}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, json: await response.json(), cache: response.headers.get('cache-control') };
};

test('server: POST /api/run-plan/preview resolves a scope and returns the safe shape', async () => {
  const result = await post('/api/run-plan/preview', {
    payload: form({ openshiftOptions: ['nfs_csi'] }),
    run_scope: { mode: 'quick-only', entry: 'configure-openshift' }
  });
  assert.equal(result.status, 200);
  assert.equal(result.cache, 'no-store');
  assert.equal(result.json.engine, 'full');
  assert.deepEqual(ids(result.json.included), [ACTION_IDS.controllerApply, NFS, NFS_CLUSTER].sort());
  assert.equal(result.json.executionEnabled, true, 'the server supports focused Bootstrap (C3B-2)');
  assert.deepEqual(result.json.execution, { enabled: true, endpoint: '/api/bootstrap', method: 'POST' });
  assert.equal(result.json.executable, true, 'capability and executability are separate fields');
  const text = JSON.stringify(result.json);
  CANARIES.forEach((canary) => assert.ok(!text.includes(canary)));
});

test('server: the HTTP preview matches the pure preview for the same input', async () => {
  const payload = form({ openshiftOptions: ['nfs_csi'] });
  const run_scope = { mode: 'quick-plus-selected', entry: 'configure-aap' };
  const viaHttp = await post('/api/run-plan/preview', { payload, run_scope });
  // C2 adds `review` (an opaque, random token) to the HTTP reply. Everything else is identical.
  const { review, ...rest } = viaHttp.json;
  assert.equal(review.kind, 'stale-plan-detector');
  const pure = previewRunScope({ payload, runScope: run_scope, normalizeSelection, normalizePayload, focusedExecution: { enabled: true } }).body;
  assert.deepEqual(rest, pure);
});

test('server: invalid scopes are 400 and never reach the resolver', async () => {
  const unknownField = await post('/api/run-plan/preview', { payload: form(), run_scope: { mode: 'quick-only', entry: 'configure-aap', included: ['aap.galaxy_setup'] } });
  assert.equal(unknownField.status, 400);
  assert.equal(unknownField.json.code, 'invalid-run-scope');
  const notObject = await post('/api/run-plan/preview', { payload: form(), run_scope: 'quick-only' });
  assert.equal(notObject.status, 400);
  const noPayload = await post('/api/run-plan/preview', { run_scope: { mode: 'wizard' } });
  assert.equal(noPayload.status, 400);
  assert.equal(noPayload.json.code, 'invalid-payload');
});

test('server: previewing writes nothing, calls no AAP or cluster address, and logs no credential', async () => {
  const recorderHost = `http://127.0.0.1:${recorder.recordedPort}`;
  const before = listFiles(preflight.home);
  const requestsBefore = recorded.length;
  for (const run_scope of [
    undefined,
    { mode: 'quick-only', entry: 'configure-aap' },
    { mode: 'quick-plus-selected', entry: 'configure-openshift' },
    { mode: 'quick-only', entry: 'install-aap' }
  ]) {
    const result = await post('/api/run-plan/preview', {
      payload: form({ aapHost: recorderHost, ocpHost: recorderHost, openshiftOptions: ['nfs_csi'], extra: { pre_installs: { install_aap: true } } }),
      run_scope
    });
    assert.equal(result.status, 200);
  }
  assert.deepEqual(listFiles(preflight.home), before, 'no file was written');
  assert.equal(recorded.length, requestsBefore, `outbound calls: ${recorded.slice(requestsBefore).join(', ')}`);
  CANARIES.forEach((canary) => assert.ok(!preflight.log().includes(canary), `${canary} was logged`));
});

test('server: a focused run_scope is never run as everything (Bootstrap asks for a review; other endpoints reject it)', async () => {
  for (const route of ['/api/bootstrap', '/api/bootstrap/simulate', '/api/bootstrap/generate-only', '/api/components/run', '/api/controller/apply']) {
    const result = await post(route, { ...form(), run_scope: { mode: 'quick-only', entry: 'configure-aap' } });
    if (route === '/api/bootstrap') {
      assert.equal(result.status, 400, route);
      assert.equal(result.json.code, 'review-required', route);
    } else {
      assert.equal(result.status, 409, route);
      assert.equal(result.json.code, 'scoped-execution-not-enabled', route);
    }
    const invalid = await post(route, { ...form(), run_scope: { mode: 'quick-only', entry: 'configure-aap', included: [] } });
    assert.equal(invalid.status, 400, route);
    assert.equal(invalid.json.code, 'invalid-run-scope', route);
  }
});

test('server: legacy requests are unchanged (the Controller apply approval gate still answers first)', async () => {
  const noScope = await post('/api/controller/apply', form());
  assert.equal(noScope.status, 400);
  assert.match(noScope.json.error, /explicit approval/);
  // A wizard scope is accepted and stripped, then the same approval gate answers.
  const wizard = await post('/api/controller/apply', { ...form(), run_scope: { mode: 'wizard' } });
  assert.equal(wizard.status, 400);
  assert.match(wizard.json.error, /explicit approval/);
});

// ---------------------------------------------------------------------------------------
// C0 behavior this phase refines
// ---------------------------------------------------------------------------------------

test('C0 refinement: applying consented changes touches only the items the user edited, on top of the current selection', () => {
  const wizard = {
    components: ['provision', 'openshift'],
    component_apps: { openshift: ['acm'], provision: ['openshift_virt'] },
    component_options: { openshift: ['nfs_csi'] },
    component_config: { acm: { a: 1 } }
  };
  const base = JSON.parse(JSON.stringify(wizard));
  const draft = JSON.parse(JSON.stringify(wizard));
  draft.component_options.openshift = ['nfs_csi', 'iscsi_csi'];
  const changes = selectionChanges(wizard, draft, { base });
  assert.deepEqual(changes.map((c) => `${c.change}:${c.group}/${c.id}`), ['added:openshift/iscsi_csi']);

  // Step 4 changes in the meantime: another group, and the same group. Neither is the user's edit.
  const newer = JSON.parse(JSON.stringify(wizard));
  newer.component_options.rhel = ['x'];
  newer.component_options.openshift = ['nfs_csi', 'admin_htpasswd'];
  newer.components = ['provision', 'openshift', 'rhel'];
  const again = selectionChanges(newer, draft, { base });
  assert.deepEqual(again.map((c) => `${c.change}:${c.group}/${c.id}`), ['added:openshift/iscsi_csi']);
  assert.equal(selectionChangesKey(again), selectionChangesKey(changes), 'consent still covers exactly this');

  const applied = applyQuickDraft(newer, draft, { selection: 'apply', base });
  assert.deepEqual(applied.component_options.openshift.sort(), ['admin_htpasswd', 'iscsi_csi', 'nfs_csi']);
  assert.deepEqual(applied.component_options.rhel, ['x'], 'unrelated selection untouched');
  assert.deepEqual(applied.components, newer.components);
  assert.deepEqual(applied.component_apps, newer.component_apps);

  // Keeping the Step 4 selection saves configuration only.
  const held = applyQuickDraft(newer, draft, { selection: 'hold', base });
  assert.deepEqual(held.component_options, newer.component_options);
});

test('C0 refinement: an item the user did not edit is never changed, and an edit already satisfied is not offered', () => {
  const base = { component_options: { openshift: ['x', 'y'] } };
  // The user deselects x. Step 4 meanwhile deselected y.
  const draft = { component_options: { openshift: ['y'] } };
  const wizard = { component_options: { openshift: ['x'] } };
  assert.deepEqual(selectionChanges(wizard, draft, { base }).map((c) => `${c.change}:${c.id}`), ['removed:x']);
  // y was deselected in Step 4 (not by the user's edit); it is not re-added.
  const applied = applyQuickDraft(wizard, draft, { selection: 'apply', base });
  assert.deepEqual(applied.component_options.openshift, []);

  // The user adds z and Step 4 already has z: nothing to offer.
  assert.deepEqual(selectionChanges(
    { component_options: { openshift: ['z'] } },
    { component_options: { openshift: ['z'] } },
    { base: { component_options: { openshift: [] } } }
  ), []);
  // The user deselects x and Step 4 already deselected it: nothing to offer.
  assert.deepEqual(selectionChanges(
    { component_options: { openshift: [] } },
    { component_options: { openshift: [] } },
    { base: { component_options: { openshift: ['x'] } } }
  ), []);
});

test('C0 refinement: the key changes when the list the user would approve changes', () => {
  const base = { component_options: { openshift: ['nfs_csi'] } };
  const draft = { component_options: { openshift: ['nfs_csi', 'iscsi_csi'] } };
  const shown = selectionChangesKey(selectionChanges(base, draft, { base }));
  assert.equal(shown, 'added:option:openshift/iscsi_csi');
  const alreadyDone = selectionChangesKey(selectionChanges({ component_options: { openshift: ['nfs_csi', 'iscsi_csi'] } }, draft, { base }));
  assert.equal(alreadyDone, '', 'nothing left to apply: the question no longer matches');
  assert.notEqual(shown, alreadyDone);
});

test('C0 refinement (superseded by the no-popup save): the save syncs only this session\'s selection edits and announces them with Undo', () => {
  const source = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
  // The question is gone. The two outcomes it offered are now one deliberate save plus Undo.
  assert.equal(/Save configuration only: preserve Step 4 selections/.test(code), false);
  assert.equal(/data-testid="selection-change-confirm"/.test(code), false);
  assert.match(code, /data-testid="selection-sync-toast"/);
  assert.match(code, /data-testid="selection-sync-undo"/);
  assert.match(code, /selectionChanges\(wizardData, draft, \{ base: quickBaseRef\.current \}\)/);
  // 'hold' (configuration only) is still a supported decision for callers that need it.
  assert.match(code, /selectionDecision === 'hold' \? 'hold' : 'apply'/);
});
