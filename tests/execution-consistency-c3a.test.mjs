/**
 * Phase C3A: execution consistency.
 *
 * Review, Bootstrap normalization and a CLI replay must agree about what runs.
 *
 * Fixtures are fake. These tests use the real server normalization functions (extracted from
 * server.js, unchanged) and the real server process on a free port with a private HOME. Nothing
 * here executes Bootstrap, consumes a review token, writes outside that HOME, or calls AAP or a
 * cluster.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { freePort, startPreflight } from './helpers/preflightServer.mjs';
import { ACTION_IDS, OPENSHIFT_CLUSTER_PREP, resolveRunPlan } from '../src/runPlan.mjs';
import { reconcileLiveComponentSelection } from '../src/effectiveSelection.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import {
  RUN_SCOPE_CLUSTER_CHANGE_IDS,
  parseRunScope,
  previewRunScope,
  resolveScopedPlan,
  verifyRunScopeReview
} from '../src/runScopeContract.mjs';
import { applyQuickDraft } from '../src/quickActionDraft.mjs';

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const GALAXY_TOKEN = 'CANARY-c3a-galaxy-token-4d1e';
const ADMIN_PASSWORD = 'CANARY-c3a-admin-pw-77aa';
const OAUTH_TOKEN = 'CANARY-c3a-oauth-token-8c2f';
const VAULT_PASSWORD = 'CANARY-c3a-vault-pw-0c9f';
const OCP_TOKEN = 'CANARY-c3a-ocp-token-e214';
const GIT_TOKEN = 'CANARY-c3a-git-token-61b8';
const CANARIES = [GALAXY_TOKEN, ADMIN_PASSWORD, OAUTH_TOKEN, VAULT_PASSWORD, OCP_TOKEN, GIT_TOKEN];

const VM = 'component:openshift_virt';
const GALAXY = ACTION_IDS.galaxySetup;
const CONTROLLER = ACTION_IDS.controllerApply;
const opt = (name) => `option:openshift/${name}`;
const cluster = (name) => `cluster:openshift/${name}`;
const ids = (items) => items.map((o) => o.id);
const sorted = (list) => [...list].sort();

/** VM selected in Step 4. OpenShift is NOT selected. Galaxy setup is saved on (unless `galaxy` is false). */
function form({
  openshiftOptions = [],
  openshiftApps = [],
  openshiftFlags = {},
  galaxy = true,
  selected = ['provision'],
  extra = {}
} = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      oauth_token: OAUTH_TOKEN,
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      ...(galaxy ? {
        galaxy_setup_enabled: true,
        galaxy_hub_token: GALAXY_TOKEN,
        galaxy_credentials: [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }]
      } : {})
    },
    openshift: { api_host: 'https://api.ocp.example:6443', token: OCP_TOKEN, ...openshiftFlags },
    git: { auto_push: true, vars_only: false, branch: 'main', token: GIT_TOKEN },
    components: selected,
    component_apps: { provision: ['openshift_virt'], openshift: openshiftApps, rhel: [], patching: [], aws: [], satellite: [] },
    component_options: openshiftOptions.length ? { openshift: openshiftOptions } : {},
    component_config: { openshift_virt: { vm_name: 'web-01' } },
    ...extra
  };
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

const prepare = (payload, runScope) => {
  const result = resolveScopedPlan({ payload, runScope, normalizeSelection, normalizePayload });
  assert.equal(result.ok, true, JSON.stringify(result.body));
  return result.plan;
};
const preview = (payload, runScope, extra = {}) => {
  const result = previewRunScope({ payload, runScope, normalizeSelection, normalizePayload, ...extra });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
};

/** What a CLI replay does with a prepared payload: normalize it again, then resolve it as saved. */
function replay(prepared) {
  const normalized = normalizePayload(JSON.parse(JSON.stringify(prepared)));
  const again = normalizePayload(JSON.parse(JSON.stringify(normalized)));
  const plan = resolveRunPlan({ data: again, scope: { mode: 'wizard' }, selection: 'strict' });
  return { normalized, again, plan };
}

const ALL_FOUR = ['admin_htpasswd', 'integrated_image_registry', 'nfs_csi', 'iscsi_csi'];

// ---------------------------------------------------------------------------------------
// Step 4 is authoritative
// ---------------------------------------------------------------------------------------

test('reconcileLiveComponentSelection: imply:false never adds a group for saved items; the default still does', () => {
  const saved = form({ openshiftOptions: ['nfs_csi'], openshiftApps: ['acm'] });
  assert.ok(reconcileLiveComponentSelection(saved).components.includes('openshift'), 'Step 4 UI default');
  const strict = reconcileLiveComponentSelection(saved, { imply: false });
  assert.deepEqual(strict.components, ['provision']);
  assert.deepEqual(strict.component_options.openshift, ['nfs_csi'], 'saved items are kept, not discarded');
});

test('prune with stepFourAuthoritative: only components selects a group; default behavior is unchanged', () => {
  const base = form({ openshiftOptions: ['nfs_csi'], openshiftApps: ['acm'] });
  const historical = JSON.parse(JSON.stringify(base));
  serverFns.pruneInactiveComponentApps(historical);
  assert.ok(historical.components.includes('openshift'), 'historical prune still re-selects (Step 6 is unchanged in C3A)');

  const strict = JSON.parse(JSON.stringify(base));
  serverFns.pruneInactiveComponentApps(strict, { stepFourAuthoritative: true });
  assert.deepEqual(strict.components, ['provision']);
  assert.deepEqual(strict.component_apps.openshift, []);
  assert.equal(strict.component_options.openshift, undefined);

  const selected = JSON.parse(JSON.stringify(form({ openshiftOptions: ['nfs_csi'], selected: ['provision', 'openshift'] })));
  serverFns.pruneInactiveComponentApps(selected, { stepFourAuthoritative: true });
  assert.deepEqual(selected.component_options.openshift, ['nfs_csi'], 'a selected group keeps its options');
});

test('normal wizard, unselected OpenShift options saved: nothing under OpenShift runs, the effective copy carries none, saved config is untouched', () => {
  const saved = deepFreeze(form({
    openshiftOptions: [...ALL_FOUR],
    openshiftApps: ['acm'],
    openshiftFlags: { install_htpasswd_during_bootstrap: true, install_nfs_during_bootstrap: true }
  }));
  const plan = prepare(saved);

  assert.equal(plan.engine, 'full');
  assert.deepEqual(sorted(ids(plan.included)), sorted([CONTROLLER, VM, GALAXY]));
  [...ALL_FOUR.map(opt), ...ALL_FOUR.map(cluster), 'component:acm'].forEach((id) => {
    const op = plan.excluded.find((o) => o.id === id);
    assert.ok(op, `${id} is listed as excluded`);
    assert.equal(op.code, 'step4-not-selected', id);
  });
  assert.equal(plan.conflicts.some((c) => c.code === 'group-selected-by-saved-items'), false);
  assert.equal(plan.sideEffects.some((s) => s.operation.startsWith('cluster:')), false, 'no cluster change is claimed');

  const prepared = plan.preparedPayload;
  assert.deepEqual(prepared.components, ['provision'], 'the server did not re-select OpenShift');
  assert.deepEqual(prepared.component_apps.openshift, []);
  assert.equal(prepared.component_options?.openshift, undefined);
  ['install_htpasswd_during_bootstrap', 'install_image_registry_during_bootstrap', 'install_nfs_during_bootstrap', 'install_iscsi_during_bootstrap']
    .forEach((flag) => assert.equal(prepared.openshift[flag], false, `${flag} is off in the run copy`));
  assert.equal(plan.preparation.consistent, true, JSON.stringify(plan.preparation));
  assert.equal(plan.canExecute, true);

  // The saved configuration was frozen: any write would have thrown. It still has everything.
  assert.deepEqual(saved.component_options.openshift, ALL_FOUR);
  assert.deepEqual(saved.component_apps.openshift, ['acm']);
  assert.equal(saved.openshift.install_htpasswd_during_bootstrap, true);
});

test('the same payload run through the historical server normalization re-selects OpenShift (the defect C3A fixes in the prepared path)', () => {
  const saved = form({ openshiftOptions: ['nfs_csi'] });
  const raw = normalizePayload(JSON.parse(JSON.stringify(saved)));
  assert.ok(raw.components.includes('openshift'), 'the unprepared payload selects OpenShift');
  const prepared = prepare(saved).preparedPayload;
  assert.ok(!prepared.components.includes('openshift'), 'the prepared payload does not');
});

test('a saved default-ingress setting cannot reselect OpenShift through server normalization', () => {
  const saved = deepFreeze(form({ extra: { component_config: { openshift_virt: { vm_name: 'web-01' }, cert_manager: { update_default_ingress: true } } } }));
  // Unprepared, the server's second normalization pass adds the OpenShift group: the replay would differ.
  const once = normalizePayload(JSON.parse(JSON.stringify(saved)));
  const twice = normalizePayload(JSON.parse(JSON.stringify(once)));
  assert.ok(!once.components.includes('openshift'));
  assert.ok(twice.components.includes('openshift'), 'the historical path reselects it on replay');

  const plan = prepare(saved);
  assert.equal(plan.preparation.consistent, true, JSON.stringify(plan.preparation));
  assert.equal(plan.preparedPayload.component_config.cert_manager.update_default_ingress, false, 'off in the run copy');
  assert.equal(plan.excluded.find((o) => o.id === 'option:openshift/update_default_ingress').code, 'step4-not-selected');
  assert.ok(!replay(plan.preparedPayload).again.components.includes('openshift'));
  assert.equal(saved.component_config.cert_manager.update_default_ingress, true, 'the saved value is kept');
});

test('saved apps under an unselected group are excluded and kept; the catalog check still reports unknown apps', () => {
  const saved = deepFreeze(form({ openshiftApps: ['acm', 'not-in-any-catalog'] }));
  const plan = prepare(saved);
  assert.equal(plan.excluded.find((o) => o.id === 'component:acm').code, 'step4-not-selected');
  assert.ok(!ids(plan.included).includes('component:acm'));
  assert.deepEqual(plan.preparedPayload.component_apps.openshift, []);
  const body = preview(saved);
  const ignored = body.conflicts.find((c) => c.code === 'saved-apps-ignored-by-server');
  assert.ok(ignored, 'an app in no catalog is still reported');
  assert.match(ignored.message, /not-in-any-catalog/);
  assert.deepEqual(saved.component_apps.openshift, ['acm', 'not-in-any-catalog'], 'saved config untouched');
});

// ---------------------------------------------------------------------------------------
// Focused scopes
// ---------------------------------------------------------------------------------------

test('Configure OpenShift only: OpenShift items and their cluster changes run; the VM, Galaxy and AAP actions do not', () => {
  const saved = deepFreeze(form({ openshiftOptions: ['nfs_csi', 'integrated_image_registry'], openshiftFlags: { install_image_registry_during_bootstrap: false } }));
  const plan = prepare(saved, { mode: 'quick-only', entry: 'configure-openshift' });

  assert.equal(plan.engine, 'full');
  assert.deepEqual(sorted(ids(plan.included)), sorted([CONTROLLER, opt('nfs_csi'), opt('integrated_image_registry'), cluster('nfs_csi')]));
  assert.equal(plan.excluded.find((o) => o.id === VM).code, 'quick-action-scope');
  assert.equal(plan.excluded.find((o) => o.id === GALAXY).code, 'quick-action-scope');
  assert.equal(plan.canExecute, true, JSON.stringify(plan.issues));

  const prepared = plan.preparedPayload;
  assert.ok(prepared.components.includes('openshift'), 'the run copy selects OpenShift for this Quick Action');
  assert.ok(!prepared.components.includes('provision'), 'the VM is not in the run copy');
  assert.equal(prepared.aap.galaxy_setup_enabled, false);
  assert.equal(prepared.openshift.install_nfs_during_bootstrap, true, 'explicit, not left to the default');
  assert.equal(prepared.openshift.install_image_registry_during_bootstrap, false);
  assert.deepEqual(saved.components, ['provision'], 'Step 4 is not changed');
  assert.equal(saved.aap.galaxy_setup_enabled, true);

  const fromCli = replay(prepared);
  assert.deepEqual(sorted(ids(fromCli.plan.included)), sorted(ids(plan.included)));
});

test('Configure OpenShift plus VM: both run, Galaxy does not', () => {
  const saved = deepFreeze(form({ openshiftOptions: ['nfs_csi'] }));
  const plan = prepare(saved, { mode: 'quick-plus-selected', entry: 'configure-openshift' });
  assert.deepEqual(sorted(ids(plan.included)), sorted([CONTROLLER, opt('nfs_csi'), cluster('nfs_csi'), VM]));
  assert.equal(plan.excluded.find((o) => o.id === GALAXY).code, 'quick-action-scope');
  assert.equal(plan.canExecute, true, JSON.stringify(plan.issues));
  assert.deepEqual(sorted(ids(replay(plan.preparedPayload).plan.included)), sorted(ids(plan.included)));
});

test('Configure AAP only: AAP tabs only, no component, no cluster change, hub-only flags explicit', () => {
  const saved = deepFreeze(form({ openshiftOptions: [...ALL_FOUR] }));
  const plan = prepare(saved, { mode: 'quick-only', entry: 'configure-aap' });

  assert.equal(plan.engine, 'standalone');
  assert.deepEqual(sorted(ids(plan.included)), [GALAXY]);
  assert.equal(plan.excluded.find((o) => o.id === VM).code, 'quick-action-scope');
  ALL_FOUR.forEach((name) => {
    const op = plan.excluded.find((o) => o.id === cluster(name));
    if (OPENSHIFT_CLUSTER_PREP[name].defaultOn) assert.ok(op, `${name} cluster change is excluded`);
    assert.ok(!ids(plan.included).includes(cluster(name)));
  });
  const prepared = plan.preparedPayload;
  assert.equal(prepared.aap.standalone_run, true);
  assert.equal(prepared.aap.hub_update_collection_only, true);
  assert.deepEqual(prepared.components, []);
  assert.equal(prepared.openshift.install_nfs_during_bootstrap, false);
  assert.equal(prepared.openshift.install_iscsi_during_bootstrap, false);
  assert.equal(prepared.openshift.install_image_registry_during_bootstrap, false);
  assert.equal(prepared.openshift.install_htpasswd_during_bootstrap, false);
  assert.equal(plan.preparation.consistent, true, JSON.stringify(plan.preparation));
  assert.equal(plan.canExecute, true);
  assert.equal(replay(prepared).plan.engine, 'standalone');
});

test('Configure AAP plus the selected VM: the full engine carries both, nothing under OpenShift runs', () => {
  const saved = deepFreeze(form({ openshiftOptions: ['nfs_csi'] }));
  const plan = prepare(saved, { mode: 'quick-plus-selected', entry: 'configure-aap' });
  assert.equal(plan.engine, 'full');
  assert.deepEqual(sorted(ids(plan.included)), sorted([CONTROLLER, GALAXY, VM]));
  assert.equal(plan.excluded.find((o) => o.id === opt('nfs_csi')).code, 'step4-not-selected');
  assert.equal(plan.excluded.find((o) => o.id === cluster('nfs_csi')).code, 'step4-not-selected');
  assert.equal(plan.preparation.consistent, true, JSON.stringify(plan.preparation));
  assert.equal(plan.canExecute, true, JSON.stringify(plan.issues));
  assert.deepEqual(sorted(ids(replay(plan.preparedPayload).plan.included)), sorted(ids(plan.included)));
});

test('a saved legacy "AAP tabs only" flag does not block a focused Quick Action that also runs components (C4 regression)', () => {
  // Before: the saved flag always won, the plan said "cannot execute" and no review token was issued.
  // Now a focused request decides what runs, the flag is ignored and the plan says so.
  const saved = form({ extra: { aap: { ...form().aap, standalone_run: true } } });
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const body = previewRunScope({
    payload: saved, runScope: { mode: 'quick-plus-selected', entry: 'configure-aap' }, normalizeSelection, normalizePayload, reviewTokens: tokens
  }).body;
  assert.equal(body.executable, true);
  assert.equal(body.limitations.some((l) => l.code === 'selected-components-not-runnable'), false);
  assert.ok(body.conflicts.some((c) => c.code === 'legacy-standalone-ignored'));
  assert.ok(body.review.token, 'a review token is issued for the executable plan');
});

test('a blocked plan gets no review token (a missing dependency)', () => {
  const base = form();
  const saved = form({ extra: { aap: { ...base.aap, hostname: '' } } });
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const body = previewRunScope({
    payload: saved, runScope: { mode: 'quick-only', entry: 'configure-aap' }, normalizeSelection, normalizePayload, reviewTokens: tokens
  }).body;
  assert.equal(body.executable, false);
  assert.equal(body.review.token, null);
});

test('Install AAP only: no cluster change runs even though the saved options and flags are on', () => {
  const saved = deepFreeze(form({ openshiftOptions: [...ALL_FOUR], extra: { pre_installs: { install_aap: true } } }));
  const plan = prepare(saved, { mode: 'quick-only', entry: 'install-aap' });
  assert.equal(plan.engine, 'install-aap');
  assert.ok(!ids(plan.included).some((id) => id.startsWith('cluster:')));
  ['nfs_csi', 'iscsi_csi', 'integrated_image_registry'].forEach((name) => {
    assert.equal(plan.excluded.find((o) => o.id === cluster(name)).code, 'step4-not-selected', name);
  });
  const flagNames = ['install_nfs_during_bootstrap', 'install_iscsi_during_bootstrap', 'install_image_registry_during_bootstrap', 'install_htpasswd_during_bootstrap'];
  flagNames.forEach((flag) => assert.equal(plan.preparedPayload.openshift[flag], false, flag));
  assert.equal(plan.preparation.consistent, true, JSON.stringify(plan.preparation));

  // OpenShift selected in Step 4 AND a full AAP install saved: the engine does not carry the
  // options, so the cluster flags are turned off in the run copy and the plan says so.
  const both = deepFreeze(form({ openshiftOptions: [...ALL_FOUR], selected: ['provision', 'openshift'], extra: { pre_installs: { install_aap: true } } }));
  const wizard = prepare(both);
  assert.equal(wizard.engine, 'install-aap');
  assert.ok(!ids(wizard.included).some((id) => id.startsWith('cluster:')));
  assert.equal(wizard.excluded.find((o) => o.id === cluster('nfs_csi')).code, 'engine-mode');
  flagNames.forEach((flag) => assert.equal(wizard.preparedPayload.openshift[flag], false, flag));
  assert.equal(both.openshift.install_nfs_during_bootstrap, undefined, 'saved flags are not rewritten');
  assert.equal(wizard.preparation.consistent, true, JSON.stringify(wizard.preparation));
});

test('VM-only run with Galaxy excluded: the VM and the Controller dependency run, Galaxy does not', () => {
  const saved = deepFreeze(form());
  const plan = prepare(saved, { mode: 'wizard', excludeActions: [GALAXY] });
  assert.equal(plan.engine, 'full');
  assert.deepEqual(sorted(ids(plan.included)), sorted([CONTROLLER, VM]));
  assert.equal(plan.excluded.find((o) => o.id === GALAXY).code, 'scope-excluded');
  assert.equal(plan.canExecute, true, JSON.stringify(plan.issues));
  assert.equal(plan.preparedPayload.aap.galaxy_setup_enabled, false);
  assert.equal(saved.aap.galaxy_setup_enabled, true, 'the saved setting is unchanged');
});

test('Controller apply is a dependency of components and cannot be split off', () => {
  const dep = preview(form(), { mode: 'wizard' }).dependencies.find((d) => d.id === 'dependency:controller-apply');
  assert.equal(dep.autoIncluded, true);
  const blocked = prepare(form(), { mode: 'wizard', excludeActions: [CONTROLLER] });
  assert.equal(blocked.canExecute, false);
  assert.ok(blocked.limitations.some((l) => l.code === 'controller-apply-required-by-components'));
});

// ---------------------------------------------------------------------------------------
// Explicit cluster-preparation side effects
// ---------------------------------------------------------------------------------------

test('all four cluster-prep options: each is its own operation, controlled by its flag, and written explicitly', () => {
  const flags = {
    // htpasswd: default off, left unset. registry: explicit off. nfs: default on, left unset. iscsi: string "true".
    install_image_registry_during_bootstrap: false,
    install_iscsi_during_bootstrap: 'true'
  };
  const saved = deepFreeze(form({ openshiftOptions: [...ALL_FOUR], openshiftFlags: flags }));
  const plan = prepare(saved, { mode: 'quick-only', entry: 'configure-openshift' });

  const clusterOps = ids(plan.included).filter((id) => id.startsWith('cluster:')).sort();
  assert.deepEqual(clusterOps, [cluster('iscsi_csi'), cluster('nfs_csi')], 'only the two whose flag is on');
  plan.sideEffects.filter((s) => s.operation.startsWith('cluster:')).forEach((s) => {
    assert.match(s.effect, /Changes the OpenShift cluster directly during Bootstrap/);
  });
  assert.deepEqual(sorted(plan.scope.executable.clusterChanges), clusterOps);

  const prepared = plan.preparedPayload;
  assert.equal(prepared.openshift.install_htpasswd_during_bootstrap, false);
  assert.equal(prepared.openshift.install_image_registry_during_bootstrap, false);
  assert.equal(prepared.openshift.install_nfs_during_bootstrap, true);
  assert.equal(prepared.openshift.install_iscsi_during_bootstrap, true);

  // The client may exclude one cluster change by id. The option stays selected; the flag goes off.
  const without = prepare(saved, { mode: 'quick-only', entry: 'configure-openshift', excludeActions: [cluster('nfs_csi')] });
  assert.deepEqual(ids(without.included).filter((id) => id.startsWith('cluster:')), [cluster('iscsi_csi')]);
  assert.equal(without.excluded.find((o) => o.id === cluster('nfs_csi')).code, 'scope-excluded');
  assert.equal(without.preparedPayload.openshift.install_nfs_during_bootstrap, false);
  assert.ok(without.preparedPayload.component_options.openshift.includes('nfs_csi'));
  assert.equal(without.preparation.consistent, true, JSON.stringify(without.preparation));

  // Cluster-change ids are exclusion-only: never accepted as an inclusion, never invented.
  assert.deepEqual(sorted(RUN_SCOPE_CLUSTER_CHANGE_IDS), sorted(ALL_FOUR.map(cluster)));
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-openshift', includeActions: [cluster('nfs_csi')] }).ok, false);
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-openshift', excludeActions: ['cluster:openshift/not_real'] }).ok, false);
  assert.equal(parseRunScope({ mode: 'quick-only', entry: 'configure-openshift', excludeActions: [cluster('nfs_csi')] }).ok, true);
});

test('variables-only saved: no cluster change is claimed and every flag is off in the run copy', () => {
  const saved = deepFreeze(form({ openshiftOptions: ['nfs_csi'], selected: ['provision', 'openshift'], extra: { git: { vars_only: true, auto_push: false, branch: 'main', token: GIT_TOKEN } } }));
  const plan = prepare(saved);
  assert.equal(plan.engine, 'vars-only');
  assert.ok(!ids(plan.included).some((id) => id.startsWith('cluster:')));
  assert.equal(plan.excluded.find((o) => o.id === cluster('nfs_csi')).code, 'engine-mode');
  assert.equal(plan.preparedPayload.openshift.install_nfs_during_bootstrap, false);
});

// ---------------------------------------------------------------------------------------
// Legacy hub-only flags
// ---------------------------------------------------------------------------------------

test('legacy hub-only JSON: hub.update_only on with aap.standalone_run off is one answer in the prepared payload', () => {
  const saved = deepFreeze(form({
    selected: ['provision'],
    extra: {
      hub: { update_only: true, publish_ado_collection: false },
      aap: { ...form().aap, standalone_run: false, hub_update_collection_only: false }
    }
  }));
  // Today the server's own normalization of this exact file contradicts itself.
  const raw = normalizePayload(JSON.parse(JSON.stringify(saved)));
  assert.equal(raw.aap.standalone_run, false, 'components are kept, as for a full run');
  assert.equal(raw.aap.hub_update_collection_only, true, 'but the hub-only flag is on');
  assert.ok(raw.components.includes('provision'));
  assert.equal(resolveRunPlan({ data: saved, scope: { mode: 'wizard' } }).engine, 'standalone', 'the resolver says AAP tabs only');

  const plan = prepare(saved);
  assert.equal(plan.engine, 'standalone', 'the narrower run wins');
  assert.ok(plan.conflicts.some((c) => c.code === 'legacy-hub-flags-disagree'), 'said plainly');
  const prepared = plan.preparedPayload;
  assert.equal(prepared.aap.standalone_run, true);
  assert.equal(prepared.aap.hub_update_collection_only, true);
  assert.equal(prepared.hub.update_only, true);
  assert.deepEqual(prepared.components, []);
  assert.equal(plan.preparation.consistent, true, JSON.stringify(plan.preparation));
  assert.equal(replay(prepared).plan.engine, 'standalone', 'a CLI replay agrees');
  assert.equal(saved.aap.standalone_run, false, 'the saved flags are not rewritten');
});

test('legacy standalone precedence: every combination of the three flags prepares to one agreed answer', () => {
  const values = { standalone_run: [undefined, true, false], hub_update_collection_only: [undefined, true, false], update_only: [undefined, true, false] };
  const disagreeing = [];
  values.standalone_run.forEach((standalone) => {
    values.hub_update_collection_only.forEach((hubOnly) => {
      values.update_only.forEach((updateOnly) => {
        const aap = { ...form().aap };
        if (standalone !== undefined) aap.standalone_run = standalone;
        if (hubOnly !== undefined) aap.hub_update_collection_only = hubOnly;
        const extra = { aap };
        if (updateOnly !== undefined) extra.hub = { update_only: updateOnly };
        const saved = deepFreeze(form({ extra }));
        const label = JSON.stringify({ standalone, hubOnly, updateOnly });

        const plan = prepare(saved);
        const expectStandalone = plan.engine === 'standalone';
        const prepared = plan.preparedPayload;
        assert.equal(prepared.aap.standalone_run, expectStandalone, label);
        assert.equal(prepared.aap.hub_update_collection_only, expectStandalone, label);
        if (updateOnly !== undefined) assert.equal(prepared.hub.update_only, expectStandalone, label);
        assert.equal(plan.preparation.consistent, true, `${label} ${JSON.stringify(plan.preparation)}`);
        assert.equal(replay(prepared).plan.engine, plan.engine, label);

        // Does the server's normalization of the UNPREPARED payload contradict itself?
        const server = normalizePayload(JSON.parse(JSON.stringify(saved)));
        if (server.aap.standalone_run !== server.aap.hub_update_collection_only) disagreeing.push(label);
      });
    });
  });
  // The inputs whose normalized output contradicts itself today are exactly those where
  // aap.standalone_run and hub.update_only are both written and disagree (either direction).
  // Prepared payloads remove the ambiguity: all three flags carry the same answer.
  const expected = [];
  values.standalone_run.forEach((standalone) => values.hub_update_collection_only.forEach((hubOnly) => values.update_only.forEach((updateOnly) => {
    if (standalone !== undefined && updateOnly !== undefined && standalone !== updateOnly) {
      expected.push(JSON.stringify({ standalone, hubOnly, updateOnly }));
    }
  })));
  assert.equal(expected.length, 6);
  assert.deepEqual(disagreeing.sort(), expected.sort());
});

test('saved variables-only is ignored by an AAP-tabs-only run, as the server does', () => {
  const saved = deepFreeze(form({ extra: { aap: { ...form().aap, standalone_run: true }, git: { vars_only: true, auto_push: true, branch: 'main', token: GIT_TOKEN } } }));
  const plan = prepare(saved);
  assert.equal(plan.engine, 'standalone');
  assert.ok(plan.limitations.some((l) => l.code === 'vars-only-ignored'));
  assert.equal(plan.preparedPayload.git.vars_only, false);
  assert.equal(plan.preparedPayload.git.auto_push, false);
});

// ---------------------------------------------------------------------------------------
// Parity: preview, preparation, and replay
// ---------------------------------------------------------------------------------------

test('the preview, the prepared payload and a CLI replay name the same operations for every supported scope', () => {
  const cases = [
    [form(), undefined],
    [form({ openshiftOptions: ['nfs_csi'] }), undefined],
    [form({ openshiftOptions: ['nfs_csi'], selected: ['provision', 'openshift'] }), undefined],
    [form({ openshiftOptions: ['nfs_csi'] }), { mode: 'quick-only', entry: 'configure-openshift' }],
    [form({ openshiftOptions: ['nfs_csi'] }), { mode: 'quick-plus-selected', entry: 'configure-openshift' }],
    [form({ openshiftOptions: [...ALL_FOUR] }), { mode: 'quick-only', entry: 'configure-aap' }],
    [form({ extra: { pre_installs: { install_aap: true } } }), { mode: 'quick-only', entry: 'install-aap' }],
    [form(), { mode: 'wizard', excludeActions: [GALAXY] }],
    [form({ galaxy: false }), undefined]
  ];
  cases.forEach(([payload, scope], index) => {
    const label = `case ${index} ${JSON.stringify(scope)}`;
    const body = preview(deepFreeze(payload), scope);
    const plan = prepare(payload, scope);
    assert.equal(body.preparation.consistent, true, label);
    assert.equal(body.preparation.replayStable, true, label);
    assert.deepEqual(body.preparation.drift, [], label);
    const fromCli = replay(plan.preparedPayload);
    assert.equal(fromCli.plan.engine, body.engine, label);
    assert.deepEqual(sorted(ids(fromCli.plan.included)), sorted(ids(body.included)), label);
  });
});

test('if server normalization would change what runs, the plan is blocked and no token is issued', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const reselects = (copy) => {
    const out = normalizePayload(copy);
    out.components = [...out.components, 'openshift'];
    out.component_options = { ...(out.component_options || {}), openshift: ['nfs_csi'] };
    return out;
  };
  const result = previewRunScope({ payload: form(), normalizeSelection, normalizePayload: reselects, reviewTokens: tokens });
  assert.equal(result.status, 200);
  assert.equal(result.body.executable, false);
  assert.equal(result.body.preparation.consistent, false);
  assert.ok(result.body.preparation.drift.some((d) => d.startsWith('added:')), JSON.stringify(result.body.preparation));
  assert.ok(result.body.issues.some((i) => i.code === 'execution-plan-drift' && i.severity === 'error'));
  assert.equal(result.body.review.token, null);

  const throws = previewRunScope({ payload: form(), normalizeSelection, normalizePayload: () => { throw new Error(`boom ${ADMIN_PASSWORD}`); }, reviewTokens: tokens });
  assert.equal(throws.body.executable, false);
  assert.deepEqual(throws.body.preparation.drift, ['normalization-failed']);
  assert.ok(!JSON.stringify(throws.body).includes(ADMIN_PASSWORD), 'the error text is never echoed');
});

test('a normalization whose second pass changes what runs (a replay would differ) is blocked; cosmetic differences are not', () => {
  let calls = 0;
  const flaky = (copy) => {
    const out = normalizePayload(copy);
    calls += 1;
    if (calls % 2 === 0) {
      out.components = [...out.components, 'openshift'];
      out.component_options = { ...(out.component_options || {}), openshift: ['nfs_csi'] };
    }
    return out;
  };
  const body = previewRunScope({ payload: form(), normalizeSelection, normalizePayload: flaky }).body;
  assert.equal(body.preparation.replayStable, false);
  assert.equal(body.executable, false);

  // Real normalization differs between passes in derived fields (platform, collection-name order).
  // Those do not change what runs and must not block a run.
  const cosmetic = previewRunScope({
    payload: form({ extra: { aap: { ...form().aap, hub_publish_preflight_collections: true, hub: undefined } }, selected: ['provision', 'openshift'] }),
    normalizeSelection, normalizePayload
  }).body;
  assert.equal(cosmetic.preparation.replayStable, true, JSON.stringify(cosmetic.preparation));
});

test('default ingress: with OpenShift selected the saved config counts as the option, exactly as the server derives it', () => {
  const saved = deepFreeze(form({ selected: ['provision', 'openshift'], extra: { component_config: { openshift_virt: { vm_name: 'web-01' }, cert_manager: { update_default_ingress: true } } } }));
  const plan = prepare(saved);
  assert.ok(ids(plan.included).includes(opt('update_default_ingress')));
  assert.equal(plan.preparation.consistent, true, JSON.stringify(plan.preparation));
  assert.equal(saved.component_options?.openshift, undefined, 'the saved options are not rewritten');
});

// ---------------------------------------------------------------------------------------
// Review token covers the final prepared plan
// ---------------------------------------------------------------------------------------

test('a review issued for one final execution plan is stale when the final plan changes, and not otherwise', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const payload = form();
  const issued = previewRunScope({ payload, runScope: { mode: 'wizard' }, normalizeSelection, normalizePayload, reviewTokens: tokens }).body.review;
  assert.ok(issued.token);

  const same = verifyRunScopeReview({ payload, runScope: { mode: 'wizard' }, reviewToken: issued.token, normalizeSelection, normalizePayload, reviewTokens: tokens });
  assert.equal(same.status, 200);
  assert.equal(same.body.consumed, false, 'C3A never consumes a token');

  // Same saved configuration and scope, but normalization now produces a different final payload.
  const differentFinal = (copy) => {
    const out = normalizePayload(copy);
    out.vault = { ...(out.vault || {}), encrypt: !(out.vault?.encrypt !== false) };
    return out;
  };
  const stale = verifyRunScopeReview({ payload, runScope: { mode: 'wizard' }, reviewToken: issued.token, normalizeSelection, normalizePayload: differentFinal, reviewTokens: tokens });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.reason, 'plan-changed');

  // A credential the included operations use, changed only in the normalized result, is also stale.
  const rotates = (copy) => {
    const out = normalizePayload(copy);
    out.aap.admin_password = `${out.aap.admin_password}-rotated`;
    return out;
  };
  const credentials = verifyRunScopeReview({ payload, runScope: { mode: 'wizard' }, reviewToken: issued.token, normalizeSelection, normalizePayload: rotates, reviewTokens: tokens });
  assert.equal(credentials.status, 409);
  assert.ok(['credentials-changed', 'plan-changed'].includes(credentials.body.reason), credentials.body.reason);

  // Changing the saved configuration is stale too.
  const edited = form({ openshiftOptions: ['nfs_csi'], selected: ['provision', 'openshift'] });
  assert.equal(verifyRunScopeReview({ payload: edited, runScope: { mode: 'wizard' }, reviewToken: issued.token, normalizeSelection, normalizePayload, reviewTokens: tokens }).status, 409);
});

// ---------------------------------------------------------------------------------------
// The exact sequence from the review
// ---------------------------------------------------------------------------------------

test('required sequence: VM in Step 4, Galaxy enabled via Configure AAP, VM-only scope excluding Galaxy: Review, prepare and CLI replay all agree', () => {
  // 1. Select OpenShift Virt VM in Step 4.
  const step4 = form({ galaxy: false });
  assert.deepEqual(step4.components, ['provision']);

  // 2. Enable Galaxy setup through Configure AAP (a draft applied with the Step 4 selection held).
  const draft = JSON.parse(JSON.stringify(step4));
  draft.aap.galaxy_setup_enabled = true;
  draft.aap.galaxy_hub_token = GALAXY_TOKEN;
  draft.aap.galaxy_credentials = [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }];
  const saved = deepFreeze(applyQuickDraft(step4, draft, { selection: 'hold', base: step4 }));
  assert.equal(saved.aap.galaxy_setup_enabled, true, 'Galaxy is saved on');

  // 3. Return to Step 4 and leave the VM selected.
  assert.deepEqual(saved.components, ['provision']);
  assert.deepEqual(saved.component_apps.provision, ['openshift_virt']);

  // 4. Choose a VM-only execution scope that excludes Galaxy.
  const scope = { mode: 'wizard', excludeActions: [GALAXY] };

  // 5. Review the resulting plan.
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const reviewed = previewRunScope({ payload: saved, runScope: scope, normalizeSelection, normalizePayload, reviewTokens: tokens }).body;
  assert.ok(ids(reviewed.included).includes(VM), 'the VM is reviewed as included');
  assert.ok(!ids(reviewed.included).includes(GALAXY), 'Galaxy is not reviewed as included');
  assert.equal(reviewed.excluded.find((o) => o.id === GALAXY).code, 'scope-excluded');
  assert.equal(reviewed.executable, true, JSON.stringify(reviewed.issues));
  assert.ok(reviewed.review.token);

  // 6. Prepare the effective execution payload.
  const plan = prepare(saved, scope);
  const prepared = plan.preparedPayload;
  assert.equal(prepared.aap.galaxy_setup_enabled, false, 'Galaxy is off in the prepared payload');
  assert.ok(!(prepared.aap.galaxy_credentials || []).some((c) => c && c.enabled !== false), 'no Galaxy credential is left enabled');
  assert.deepEqual(prepared.component_apps.provision, ['openshift_virt'], 'the VM is in the prepared payload');
  assert.ok(prepared.components.includes('provision'));
  assert.equal(plan.preparation.consistent, true, JSON.stringify(plan.preparation));

  // 7. Normalize that payload again, as a CLI replay would.
  const fromCli = replay(prepared);
  assert.equal(fromCli.normalized.aap.galaxy_setup_enabled, false);
  assert.equal(fromCli.again.aap.galaxy_setup_enabled, false);
  assert.ok(fromCli.again.components.includes('provision'));
  assert.deepEqual(fromCli.again.component_apps.provision, ['openshift_virt']);
  assert.ok(ids(fromCli.plan.included).includes(VM), 'the replay runs the VM');
  assert.ok(!ids(fromCli.plan.included).includes(GALAXY), 'the replay does not run Galaxy');
  assert.deepEqual(sorted(ids(fromCli.plan.included)), sorted(ids(reviewed.included)), 'Review and replay name the same operations');

  // Nothing changed in the saved configuration, and the review still matches the same request.
  assert.equal(saved.aap.galaxy_setup_enabled, true);
  const check = verifyRunScopeReview({ payload: saved, runScope: scope, reviewToken: reviewed.review.token, normalizeSelection, normalizePayload, reviewTokens: tokens });
  assert.equal(check.status, 200);
});

// ---------------------------------------------------------------------------------------
// The real server: no tokens in logs, no-store, no writes, no outbound calls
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

test('server: review-token responses are no-store on every outcome, and neither tokens nor credentials reach the log', async () => {
  const recorderHost = `http://127.0.0.1:${recorder.recordedPort}`;
  const payload = form({ openshiftOptions: ['nfs_csi'] });
  payload.aap.hostname = recorderHost;
  payload.openshift.api_host = recorderHost;
  const before = listFiles(preflight.home);
  const requestsBefore = recorded.length;

  const issued = await post('/api/run-plan/preview', { payload, run_scope: { mode: 'quick-only', entry: 'configure-openshift' } });
  assert.equal(issued.status, 200);
  assert.equal(issued.cache, 'no-store');
  const token = issued.json.review.token;
  assert.ok(token, JSON.stringify(issued.json.issues));
  assert.equal(issued.json.preparation.consistent, true);

  const checked = await post('/api/run-plan/verify-review', { payload, run_scope: { mode: 'quick-only', entry: 'configure-openshift' }, review_token: token });
  assert.equal(checked.status, 200);
  assert.equal(checked.cache, 'no-store');
  assert.equal(checked.json.consumed, false);

  const stale = await post('/api/run-plan/verify-review', { payload: form(), run_scope: { mode: 'quick-only', entry: 'configure-openshift' }, review_token: token });
  assert.equal(stale.status, 409);
  assert.equal(stale.cache, 'no-store');

  const badScope = await post('/api/run-plan/preview', { payload, run_scope: { mode: 'quick-only' } });
  assert.equal(badScope.status, 400);
  assert.equal(badScope.cache, 'no-store');
  const badToken = await post('/api/run-plan/verify-review', { payload, review_token: 'not-a-token' });
  assert.equal(badToken.status, 400);
  assert.equal(badToken.cache, 'no-store');

  // The token is still unused: C3A never consumes one.
  const again = await post('/api/run-plan/verify-review', { payload, run_scope: { mode: 'quick-only', entry: 'configure-openshift' }, review_token: token });
  assert.equal(again.status, 200);

  assert.deepEqual(listFiles(preflight.home), before, 'no file was written');
  assert.equal(recorded.length, requestsBefore, `outbound calls: ${recorded.slice(requestsBefore).join(', ')}`);
  const log = preflight.log();
  CANARIES.forEach((canary) => assert.ok(!log.includes(canary), `${canary} was logged`));
  assert.ok(!log.includes(token), 'the review token was logged');
});

test('server: the HTTP preview matches the pure preview, including the preparation verdict', async () => {
  const payload = form({ openshiftOptions: ['nfs_csi'] });
  const run_scope = { mode: 'quick-plus-selected', entry: 'configure-openshift' };
  const viaHttp = await post('/api/run-plan/preview', { payload, run_scope });
  const { review, ...rest } = viaHttp.json;
  assert.equal(review.kind, 'stale-plan-detector');
  assert.deepEqual(rest, preview(payload, run_scope, { focusedExecution: { enabled: true } }));
});
