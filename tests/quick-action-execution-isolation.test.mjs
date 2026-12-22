/**
 * P0 Quick Action execution isolation.
 *
 * Evidence that Install AAP (and sibling Quick Actions) cannot execute saved OpenShift
 * cluster-prep (NFS / HTPasswd / Console Banner) from a prior Configure OpenShift visit.
 * Planned Automation hiding rows alone is not sufficient — plan, prepared payload, and
 * post-normalize replay must agree.
 *
 * No network, no cluster, no Ansible, no container lifecycle.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { ACTION_IDS, OPENSHIFT_CLUSTER_PREP, resolveRunPlan } from '../src/runPlan.mjs';
import {
  ALWAYS_FOCUSED_ACTIONS,
  resolveScopeOnSave,
  selectionSignature,
  unrelatedSelectedComponents
} from '../src/runScopeSession.mjs';
import {
  describeFocusedRun,
  initialReview,
  REVIEW_STATUS,
  RUN_PHASE,
  serverRunScopeFor
} from '../src/focusedRun.mjs';
import { applyQuickOperationIntent } from '../src/quickOperationRecap.mjs';
import { buildPlannedAutomationSummary, buildReviewedPlannedAutomation } from '../src/plannedAutomation.mjs';
import { isPriorRunHistory, consoleViewWithoutPriorRun } from '../src/priorRunHistory.mjs';
import { buildExecutionSummary } from '../src/executionSummary.mjs';
import {
  acceptExecution,
  prepareExecution
} from '../src/executionAcceptance.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import { previewRunScope } from '../src/runScopeContract.mjs';

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const GALAXY_TOKEN = 'CANARY-iso-galaxy-token';
const ADMIN_PASSWORD = 'CANARY-iso-admin-pw';
const VAULT_PASSWORD = 'CANARY-iso-vault-pw';
const OCP_TOKEN = 'CANARY-iso-ocp-token';
const GIT_TOKEN = 'CANARY-iso-git-token';
const AAP_ADMIN = 'CANARY-iso-aap-admin-pw';

const OCP_OPTIONS = ['storage_class', 'admin_htpasswd', 'console_banner'];
const CLUSTER_PREP = Object.keys(OPENSHIFT_CLUSTER_PREP);
const FLAGS = Object.values(OPENSHIFT_CLUSTER_PREP).map((p) => p.flag);
const ids = (items) => (items || []).map((o) => o.id);

function configureOpenShiftSaved() {
  return {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      galaxy_setup_enabled: false
    },
    openshift: {
      api_host: 'https://api.ocp.example:6443',
      token: OCP_TOKEN,
      apps_domain: 'apps.ocp.example',
      storage_class_nfs: true,
      storage_class_iscsi: false,
      install_nfs_during_bootstrap: true,
      install_htpasswd_during_bootstrap: true,
      install_image_registry_during_bootstrap: false,
      install_iscsi_during_bootstrap: false,
      nfs_server: '192.168.0.6',
      nfs_share: '/volume1/ocp',
      nfs_storage_class_name: 'nfs-csi',
      htpasswd_admin_user: 'admin',
      htpasswd_admin_password: 'CANARY-htpasswd',
      banner_text: 'Hello lab',
      banner_location: 'BannerTop',
      banner_state: 'add'
    },
    git: { auto_push: false, vars_only: false, branch: 'main', token: GIT_TOKEN },
    components: ['openshift'],
    component_apps: {
      openshift: [], rhel: [], patching: [], aws: [], provision: [], satellite: []
    },
    component_options: { openshift: [...OCP_OPTIONS] },
    component_config: {},
    pre_installs: { install_aap: false },
    vault: { encrypt: true }
  };
}

function withInstallAapInputs(data) {
  const copy = JSON.parse(JSON.stringify(data));
  copy.pre_installs = {
    ...(copy.pre_installs || {}),
    install_aap: true,
    aap: { install_target: 'openshift', license_only: false }
  };
  copy.component_config = {
    ...(copy.component_config || {}),
    aap: {
      install_during_bootstrap: true,
      install_target: 'openshift',
      install_controller: true,
      install_hub: true,
      storage: 'nfs-csi',
      admin_password: AAP_ADMIN
    }
  };
  copy.aap = {
    ...copy.aap,
    enabled: false,
    vault_password: VAULT_PASSWORD,
    admin_password: AAP_ADMIN
  };
  return copy;
}

test('ALWAYS_FOCUSED_ACTIONS lists Install AAP only (no chooser dialog)', () => {
  assert.deepEqual([...ALWAYS_FOCUSED_ACTIONS], ['install-aap']);
});

test('Install AAP resolveScopeOnSave is always quick-only focused — never null/legacy', () => {
  const data = withInstallAapInputs(configureOpenShiftSaved());
  const result = resolveScopeOnSave({ data, action: 'install-aap', runScope: null });
  assert.equal(result.reason, 'always-focused');
  assert.equal(result.scope.mode, 'quick-only');
  assert.equal(result.scope.entry, 'install-aap');
  assert.equal(result.scope.choiceMadeFor, selectionSignature(data));
  // Even with an explicit plus-selected request, install stays quick-only alone.
  const forced = resolveScopeOnSave({
    data,
    action: 'install-aap',
    runScope: null,
    requestedMode: 'quick-plus-selected'
  });
  assert.equal(forced.scope.mode, 'quick-only');
});

test('serverRunScopeFor(install-aap) never returns legacy — even with null session scope', () => {
  const data = withInstallAapInputs(configureOpenShiftSaved());
  const absent = serverRunScopeFor(null, { data, action: 'install-aap' });
  assert.equal(absent.kind, 'focused');
  assert.deepEqual(absent.scope, { mode: 'quick-only', entry: 'install-aap' });

  const mismatched = serverRunScopeFor(
    { entry: 'configure-openshift', mode: 'quick-only', choiceMadeFor: 'stale' },
    { data, action: 'install-aap' }
  );
  assert.equal(mismatched.kind, 'focused');
  assert.deepEqual(mismatched.scope, { mode: 'quick-only', entry: 'install-aap' });
});

test('Planned Automation for Install AAP lists only AAP install — not NFS/HTPasswd/Banner', () => {
  const data = withInstallAapInputs(configureOpenShiftSaved());
  const summary = buildPlannedAutomationSummary({
    data,
    preferredOperation: 'install-aap',
    bootstrapStatus: 'idle'
  });
  assert.ok(summary);
  assert.equal(summary.operation.id, 'install-aap');
  const itemIds = summary.items.map((i) => i.id);
  assert.ok(itemIds.includes('install_aap'));
  assert.ok(!itemIds.includes('nfs_csi'));
  assert.ok(!itemIds.includes('storage_class'));
  assert.ok(!itemIds.includes('admin_htpasswd'));
  assert.ok(!itemIds.includes('console_banner'));
});

test('Planned Automation for Configure AAP does not merge OpenShift cluster prep', () => {
  const data = configureOpenShiftSaved();
  data.aap.galaxy_setup_enabled = true;
  data.aap.galaxy_hub_token = GALAXY_TOKEN;
  data.aap.galaxy_credentials = [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }];
  const summary = buildPlannedAutomationSummary({
    data,
    preferredOperation: 'configure-aap'
  });
  assert.ok(summary);
  const itemIds = summary.items.map((i) => i.id);
  assert.ok(!itemIds.includes('nfs_csi'));
  assert.ok(!itemIds.includes('admin_htpasswd'));
  assert.ok(!itemIds.includes('console_banner'));
});

test('Switch Configure OpenShift → Install AAP: saved OCP selections preserved; install intent set', () => {
  const saved = configureOpenShiftSaved();
  const after = applyQuickOperationIntent(saved, 'install-aap');
  assert.deepEqual(after.component_options.openshift, OCP_OPTIONS, 'OCP options stay saved');
  assert.equal(after.openshift.install_nfs_during_bootstrap, true, 'saved NFS flag stays');
  assert.equal(after.openshift.install_htpasswd_during_bootstrap, true);
  assert.equal(after.openshift.banner_text, 'Hello lab');
  assert.equal(after.openshift.api_host, saved.openshift.api_host);
  assert.equal(after.openshift.token, OCP_TOKEN);
  assert.equal(after.pre_installs.install_aap, true);
  assert.equal(after.aap.vault_password, VAULT_PASSWORD);
});

test('Switch Install AAP → Configure OpenShift: clears install intent; keeps OCP selections', () => {
  const installed = applyQuickOperationIntent(configureOpenShiftSaved(), 'install-aap');
  const back = applyQuickOperationIntent(installed, 'configure-openshift');
  assert.equal(back.pre_installs.install_aap, false);
  assert.equal(back.component_config.aap?.install_during_bootstrap, false);
  assert.deepEqual(back.component_options.openshift, OCP_OPTIONS);
  assert.equal(back.openshift.nfs_server, '192.168.0.6');
  assert.equal(back.openshift.banner_text, 'Hello lab');
  assert.equal(back.openshift.htpasswd_admin_user, 'admin');
});

test('Authoritative plan + prepared payload: Install AAP excludes all OpenShift cluster prep', () => {
  const wizard = applyQuickOperationIntent(configureOpenShiftSaved(), 'install-aap');
  const scope = resolveScopeOnSave({ data: wizard, action: 'install-aap' }).scope;
  assert.equal(scope.mode, 'quick-only');

  const plan = resolveRunPlan({
    data: wizard,
    scope: { mode: 'quick-only', entry: 'install-aap' },
    selection: 'strict'
  });
  assert.equal(plan.engine, 'install-aap');
  assert.ok(ids(plan.included).includes(ACTION_IDS.install));
  CLUSTER_PREP.forEach((name) => {
    assert.ok(!ids(plan.included).includes(`cluster:openshift/${name}`), `included cluster:${name}`);
    assert.ok(!ids(plan.included).includes(`option:openshift/${name}`), `included option:${name}`);
  });
  assert.ok(!ids(plan.included).includes('option:openshift/console_banner'));
  assert.ok(!ids(plan.included).includes('option:openshift/storage_class'));
  assert.ok(!ids(plan.included).includes('option:openshift/admin_htpasswd'));

  FLAGS.forEach((flag) => {
    assert.equal(plan.effectiveData.openshift[flag], false, `effective ${flag}`);
  });
  assert.deepEqual(plan.effectiveData.component_options?.openshift || [], []);

  // Saved wizard unchanged
  assert.deepEqual(wizard.component_options.openshift, OCP_OPTIONS);
  assert.equal(wizard.openshift.install_nfs_during_bootstrap, true);
});

test('Server acceptExecution with focused Install AAP: prepared payload cannot run NFS/HTPasswd/Banner', () => {
  // Intent first (sets install flags), then required install inputs including PVC storage class name.
  const wizard = withInstallAapInputs(applyQuickOperationIntent(configureOpenShiftSaved(), 'install-aap'));
  const tokens = createReviewTokenService({ ttlSeconds: 120 });
  const runScope = { mode: 'quick-only', entry: 'install-aap' };

  const preview = previewRunScope({
    payload: wizard,
    runScope,
    normalizeSelection,
    normalizePayload,
    reviewTokens: tokens,
    focusedExecution: { enabled: true, eligibleEndpoints: ['bootstrap'] }
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body?.issues || preview.body));
  assert.ok(preview.body.review?.token, 'review token issued');
  assert.equal(preview.body.engine, 'install-aap');
  assert.ok(ids(preview.body.included).includes(ACTION_IDS.install));
  CLUSTER_PREP.forEach((name) => {
    assert.ok(!ids(preview.body.included).includes(`cluster:openshift/${name}`), name);
  });

  const accepted = acceptExecution({
    body: {
      ...wizard,
      run_scope: runScope,
      review_token: preview.body.review.token
    },
    reviewTokens: tokens,
    normalizeSelection,
    normalizePayload,
    focusedExecutionEnabled: true,
    eligibleEndpoints: ['bootstrap']
  });
  assert.equal(accepted.ok, true, JSON.stringify(accepted.body || accepted));
  assert.equal(accepted.plan.engine, 'install-aap');
  FLAGS.forEach((flag) => {
    assert.equal(accepted.payload.openshift[flag], false, `payload ${flag}`);
  });
  assert.deepEqual(accepted.payload.component_options?.openshift || [], []);
  // Required install inputs survive into the prepared payload
  assert.equal(accepted.payload.openshift.api_host, wizard.openshift.api_host);
  assert.equal(accepted.payload.openshift.token, OCP_TOKEN);
  assert.equal(accepted.payload.aap.vault_password, VAULT_PASSWORD);
  assert.equal(accepted.payload.component_config.aap.storage, 'nfs-csi');
  assert.equal(accepted.payload.pre_installs.install_aap, true);

  // Post-normalize replay as wizard must not re-enable cluster prep
  const replayed = normalizePayload(JSON.parse(JSON.stringify(accepted.payload)));
  const replayPlan = resolveRunPlan({ data: replayed, scope: { mode: 'wizard' }, selection: 'strict' });
  assert.equal(replayPlan.engine, 'install-aap');
  CLUSTER_PREP.forEach((name) => {
    assert.ok(!ids(replayPlan.included).includes(`cluster:openshift/${name}`), `replay ${name}`);
  });
  assert.ok(!ids(replayPlan.included).some((id) => id.startsWith('option:openshift/')));
});

test('Stale review token for Configure OpenShift cannot authorize Install AAP', () => {
  const ocpWizard = configureOpenShiftSaved();
  const tokens = createReviewTokenService({ ttlSeconds: 120 });
  const ocpScope = { mode: 'quick-only', entry: 'configure-openshift' };
  const ocpPreview = previewRunScope({
    payload: ocpWizard,
    runScope: ocpScope,
    normalizeSelection,
    normalizePayload,
    reviewTokens: tokens,
    focusedExecution: { enabled: true, eligibleEndpoints: ['bootstrap'] }
  });
  assert.equal(ocpPreview.status, 200);
  const ocpToken = ocpPreview.body.review.token;

  const installWizard = applyQuickOperationIntent(ocpWizard, 'install-aap');
  const mismatched = prepareExecution({
    body: {
      ...installWizard,
      run_scope: { mode: 'quick-only', entry: 'install-aap' },
      review_token: ocpToken
    },
    endpoint: 'bootstrap',
    reviewTokens: tokens,
    normalizeSelection,
    normalizePayload,
    focusedExecutionEnabled: true,
    eligibleEndpoints: ['bootstrap']
  });
  assert.equal(mismatched.ok, false);
  assert.ok(
    ['review-token-mismatch', 'review-stale', 'review-expired', 'invalid-review-token', 'scope-mismatch']
      .includes(mismatched.body?.code)
      || mismatched.status === 409
      || mismatched.status === 400,
    JSON.stringify(mismatched.body)
  );
});

test('Normal wizard multi-component execution still includes OpenShift cluster prep', () => {
  const wizard = configureOpenShiftSaved();
  const plan = resolveRunPlan({ data: wizard, scope: { mode: 'wizard' }, selection: 'strict' });
  assert.equal(plan.engine, 'full');
  assert.ok(ids(plan.included).includes('option:openshift/admin_htpasswd')
    || ids(plan.included).includes('cluster:openshift/admin_htpasswd'));
  assert.ok(
    ids(plan.included).includes('option:openshift/console_banner')
    || ids(plan.included).includes('cluster:openshift/nfs_csi')
    || ids(plan.included).includes('option:openshift/storage_class')
  );

  const accepted = acceptExecution({
    body: wizard,
    normalizeSelection,
    normalizePayload
  });
  assert.equal(accepted.ok, true);
  assert.notEqual(accepted.plan.engine, 'install-aap');
});

function rhbkThenOauthSaved({ aapEnabled = true } = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: aapEnabled,
      hostname: aapEnabled ? 'https://aap.example' : '',
      organization: 'DEV',
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      galaxy_setup_enabled: false
    },
    openshift: {
      api_host: 'https://api.ocp.example:6443',
      token: OCP_TOKEN,
      apps_domain: 'apps.ocp.example',
      oauth_rhbk: {
        client_id: 'OpenshiftDev',
        fetch_client_secret: true
      }
    },
    git: { auto_push: false, vars_only: false, branch: 'main', token: GIT_TOKEN },
    components: ['openshift'],
    component_apps: {
      openshift: ['rhbk'], rhel: [], patching: [], aws: [], provision: [], satellite: []
    },
    component_options: {
      openshift: ['oauth_rhbk'],
      rhbk: ['install', 'realm', 'client']
    },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.ocp.example',
        realm: 'rhdev',
        admin_user: 'admin',
        admin_password: 'CANARY-rhbk-admin'
      }
    },
    pre_installs: { install_aap: false },
    vault: { encrypt: true }
  };
}

test('Configure OpenShift only excludes saved RHBK and keeps OAuth, both AAP modes', () => {
  [true, false].forEach((aapEnabled) => {
    const wizard = rhbkThenOauthSaved({ aapEnabled });
    const before = JSON.stringify(wizard);
    const scope = resolveScopeOnSave({ data: wizard, action: 'configure-openshift', runScope: null });
    assert.equal(scope.scope.mode, 'quick-only');
    assert.equal(scope.reason, 'default-focused');
    assert.ok(scope.unrelated.some((item) => item.id === 'component:rhbk'), 'saved RHBK is unrelated to Configure OpenShift');
    assert.ok(unrelatedSelectedComponents(wizard, 'configure-openshift').some((item) => item.id === 'component:rhbk'));

    const plan = resolveRunPlan({
      data: wizard,
      scope: { mode: 'quick-only', entry: 'configure-openshift' },
      selection: 'strict'
    });
    assert.equal(JSON.stringify(wizard), before, 'saved configuration is not mutated');
    assert.deepEqual(wizard.component_apps.openshift, ['rhbk']);
    assert.ok(ids(plan.included).includes('option:openshift/oauth_rhbk'));
    assert.ok(!ids(plan.included).includes('component:rhbk'));
    assert.equal(plan.excluded.find((op) => op.id === 'component:rhbk')?.code, 'quick-action-scope');
    assert.deepEqual(plan.effectiveData.component_apps.openshift, []);
    assert.equal(plan.effectiveData.component_config?.rhbk?.realm, 'rhdev');
    assert.equal(plan.effectiveData.component_config?.rhbk?.hostname, 'keycloak.apps.ocp.example');
    assert.equal(plan.effectiveData.component_options?.rhbk, undefined);
    assert.equal(plan.effectiveData.openshift.oauth_rhbk.realm, 'rhdev');
    assert.equal(plan.effectiveData.openshift.oauth_rhbk.keycloak_hostname, 'keycloak.apps.ocp.example');
    if (aapEnabled) {
      assert.ok(ids(plan.included).includes(ACTION_IDS.controllerApply));
    } else {
      assert.ok(!ids(plan.included).includes(ACTION_IDS.controllerApply));
    }

    const preview = previewRunScope({
      payload: wizard,
      runScope: { mode: 'quick-only', entry: 'configure-openshift' },
      normalizeSelection,
      normalizePayload
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.body?.issues || preview.body));
    assert.ok(ids(preview.body.included).includes('option:openshift/oauth_rhbk'));
    assert.ok(!ids(preview.body.included).includes('component:rhbk'));

    const planned = buildReviewedPlannedAutomation({
      preview: preview.body,
      data: wizard,
      operationLabelText: 'Configure OpenShift'
    });
    assert.ok(planned.items.some((item) => item.id === 'oauth_rhbk'));
    assert.ok(!planned.items.some((item) => item.id === 'rhbk'));
  });
});

test('Configure OpenShift plus selected still runs saved RHBK with OAuth', () => {
  const wizard = rhbkThenOauthSaved();
  const plan = resolveRunPlan({
    data: wizard,
    scope: { mode: 'quick-plus-selected', entry: 'configure-openshift' },
    selection: 'strict'
  });
  assert.ok(ids(plan.included).includes('component:rhbk'));
  assert.ok(ids(plan.included).includes('option:openshift/oauth_rhbk'));
});

test('Configure OpenShift operator apps stay in a focused OpenShift run', () => {
  const wizard = rhbkThenOauthSaved();
  wizard.component_apps.openshift = ['rhbk', 'cert_manager'];
  const plan = resolveRunPlan({
    data: wizard,
    scope: { mode: 'quick-only', entry: 'configure-openshift' },
    selection: 'strict'
  });
  assert.ok(ids(plan.included).includes('component:cert_manager'));
  assert.ok(!ids(plan.included).includes('component:rhbk'));
  assert.deepEqual(plan.effectiveData.component_apps.openshift, ['cert_manager']);
});

test('prepared Configure OpenShift payload cannot generate RHBK playbooks from the previous selection', () => {
  const wizard = rhbkThenOauthSaved({ aapEnabled: false });
  const tokens = createReviewTokenService({ ttlSeconds: 120 });
  const runScope = { mode: 'quick-only', entry: 'configure-openshift' };
  const preview = previewRunScope({
    payload: wizard,
    runScope,
    normalizeSelection,
    normalizePayload,
    reviewTokens: tokens,
    focusedExecution: { enabled: true, eligibleEndpoints: ['bootstrap'] }
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body?.issues || preview.body));
  const accepted = acceptExecution({
    body: { ...wizard, run_scope: runScope, review_token: preview.body.review.token },
    reviewTokens: tokens,
    normalizeSelection,
    normalizePayload,
    focusedExecutionEnabled: true,
    eligibleEndpoints: ['bootstrap']
  });
  assert.equal(accepted.ok, true, JSON.stringify(accepted.body || accepted));
  assert.ok(!listApps(accepted.payload).includes('rhbk'));
  assert.ok((accepted.payload.component_options?.openshift || []).includes('oauth_rhbk'));
  assert.equal(accepted.payload.openshift.oauth_rhbk.realm, 'rhdev');
  assert.equal(accepted.payload.component_config?.rhbk?.realm, 'rhdev');
  assert.equal(accepted.payload.component_options?.rhbk, undefined);
  assert.deepEqual(wizard.component_apps.openshift, ['rhbk'], 'saved RHBK remains selected');
});

function listApps(payload) {
  return Array.isArray(payload?.component_apps?.openshift) ? payload.component_apps.openshift : [];
}

test('focused Configure OpenShift summary names the Quick Action, not full ADO Bootstrap', () => {
  const wizard = rhbkThenOauthSaved();
  const preview = previewRunScope({
    payload: wizard,
    runScope: { mode: 'quick-only', entry: 'configure-openshift' },
    normalizeSelection,
    normalizePayload
  });
  const review = { ...initialReview(), status: REVIEW_STATUS.ready, preview: preview.body };
  const model = buildExecutionSummary({
    kind: 'focused',
    focusedInfo: describeFocusedRun({
      kind: 'focused',
      review,
      gate: { canRun: true, next: 'run', message: '' },
      phase: RUN_PHASE.none
    }),
    review,
    requestedText: 'Configure OpenShift only',
    focusedOperationLabel: 'Configure OpenShift',
    status: 'idle',
    data: wizard
  });
  assert.equal(model.operation, 'Configure OpenShift');
  assert.match(model.operationDetail, /ADO Bootstrap \(full\)/);
  assert.ok(!model.included.some((op) => op.id === 'component:rhbk'));
});

test('a finished previous run is history for a new focused request and its playbook plan is not current', () => {
  const last = { runId: 'run-rhbk-1', status: 'complete', exitCode: 0 };
  assert.equal(isPriorRunHistory({
    kind: 'focused',
    phase: 'none',
    bootstrapStatus: 'complete',
    lastBootstrapResult: last
  }), true);
  assert.equal(isPriorRunHistory({
    kind: 'focused',
    phase: 'none',
    bootstrapStatus: 'failed',
    lastBootstrapResult: { runId: 'run-rhbk-2', status: 'failed', exitCode: 2 }
  }), true);
  const hidden = consoleViewWithoutPriorRun({
    consoleBootstrapStatus: 'complete',
    consoleComponentPlan: { steps: [{ id: 'rhbk', playbook: 'playbooks/rhbk/ado-rhbk-orchestrate.yml' }] },
    consoleWorkflowLog: 'RHBK Orchestrate',
    consolePlaybookExecutionStatus: 'complete',
    consolePlaybooksExecutedOnce: true
  });
  assert.equal(hidden.consoleBootstrapStatus, 'idle');
  assert.equal(hidden.consoleComponentPlan, null);
  assert.equal(hidden.consoleWorkflowLog, '');
});

test('Step 6 Generated Playbooks use the current-request plan, not leftover componentPlan state', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const currentPlaybookPlan = priorRunIsHistory \? null : consoleComponentPlan/);
  assert.match(app, /componentPlan=\{currentPlaybookPlan\}/);
  assert.equal(/componentPlan=\{componentPlan\}/.test(app), false);
});

test('Configure OpenShift focused run keeps NFS/HTPasswd; does not install AAP', () => {
  const afterInstall = applyQuickOperationIntent(configureOpenShiftSaved(), 'install-aap');
  const forConfigure = applyQuickOperationIntent(afterInstall, 'configure-openshift');
  assert.equal(forConfigure.pre_installs.install_aap, false);

  const plan = resolveRunPlan({
    data: forConfigure,
    scope: { mode: 'quick-only', entry: 'configure-openshift' },
    selection: 'strict'
  });
  assert.notEqual(plan.engine, 'install-aap');
  assert.ok(!ids(plan.included).includes(ACTION_IDS.install));
  assert.ok(
    ids(plan.included).includes('option:openshift/admin_htpasswd')
    || ids(plan.included).includes('cluster:openshift/admin_htpasswd')
  );
});
