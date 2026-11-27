import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AAP_VERIFY_OVERALL,
  buildAapInstallVerifyDisplayRows,
  normalizeAapInstallVerifyResult,
  shouldKeepAapVerifyPolling
} from '../src/aapInstallVerifyResult.mjs';

const healthy = {
  schema_version: 1,
  verified_at: '2026-11-15T20:00:00Z',
  overall_status: 'ready',
  cluster: {
    api_host: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad',
    deployment_version: 'stable-2.7'
  },
  platform: { name: 'aap-chad', status: 'Reconciled' },
  postgresql: {
    status: 'Ready · synology-iscsi-storage · 20Gi',
    storage_class: 'synology-iscsi-storage',
    pvc_size: '20Gi',
    ready: true
  },
  gateway: { status: 'Ready', ready: true },
  controller: { status: 'Ready', selected: true, ready: true },
  hub: { status: 'Ready', selected: true, ready: true },
  eda: { status: 'Disabled by configuration', selected: false, ready: true },
  route: {
    name: 'aap-chad',
    host: 'aap-chad-aap-chad.apps.ocp-dev.dev.rhlab',
    url: 'https://aap-chad-aap-chad.apps.ocp-dev.dev.rhlab',
    admitted: true,
    backend_ready: true,
    http_status: 200,
    healthy: true
  },
  blockers: [],
  notes: [],
  attempt: 3,
  max_attempts: 60,
  terminal: true,
  engine: 'kubernetes.core'
};

test('healthy installation display includes clickable live route URL', () => {
  const view = buildAapInstallVerifyDisplayRows(healthy);
  assert.equal(view.overall, AAP_VERIFY_OVERALL.ready);
  assert.equal(view.access.url, healthy.route.url);
  assert.equal(view.access.clickable, true);
  assert.match(view.rows.find((r) => r.label === 'EDA').value, /Disabled/);
});

test('gateway ready controller/hub missing is not Ready', () => {
  const partial = normalizeAapInstallVerifyResult({
    ...healthy,
    overall_status: 'installing',
    controller: { status: 'Missing', selected: true, ready: false },
    hub: { status: 'Missing', selected: true, ready: false },
    blockers: ['AutomationController CR was not created (selected).'],
    terminal: false,
    route: { ...healthy.route, healthy: true }
  });
  const view = buildAapInstallVerifyDisplayRows(partial);
  assert.equal(view.overall, 'installing');
  assert.ok(view.blockers.length >= 1);
});

test('platform Failure surfaces failed task', () => {
  const view = buildAapInstallVerifyDisplayRows({
    ...healthy,
    overall_status: 'failed',
    platform: {
      status: 'Failed',
      failure_task: 'Check django users list for admin user',
      failure_message: 'unknown playbook failure'
    },
    terminal: true
  });
  assert.equal(view.overall, 'failed');
  assert.equal(view.failureTask, 'Check django users list for admin user');
});

test('route 503 is available but not clickable healthy', () => {
  const view = buildAapInstallVerifyDisplayRows({
    ...healthy,
    overall_status: 'installing',
    route: {
      ...healthy.route,
      http_status: 503,
      healthy: false
    },
    terminal: false
  });
  assert.equal(view.access.url, healthy.route.url);
  assert.equal(view.access.clickable, false);
  assert.equal(view.access.availableButUnhealthy, true);
});

test('never invents URL when route missing', () => {
  const view = buildAapInstallVerifyDisplayRows({
    ...healthy,
    overall_status: 'installing',
    route: { url: '', host: '', healthy: false }
  });
  assert.equal(view.access.url, '');
  assert.equal(view.access.clickable, false);
});

test('verification unavailable overall', () => {
  const view = buildAapInstallVerifyDisplayRows({
    overall_status: 'verification_unavailable',
    blockers: ['OpenShift API host/token missing for kubernetes.core verification.']
  });
  assert.equal(view.overallLabel, 'Verification unavailable');
});

test('draft changes do not cancel polling while bootstrap running', () => {
  assert.equal(
    shouldKeepAapVerifyPolling({
      bootstrapStatus: 'running',
      activeRunId: 'run-1',
      verifyRunId: 'run-1',
      draftChanged: true
    }),
    true
  );
});

test('EDA disabled row text', () => {
  const view = buildAapInstallVerifyDisplayRows(healthy);
  assert.equal(
    view.rows.find((r) => r.label === 'EDA').value,
    'Disabled by configuration'
  );
});
