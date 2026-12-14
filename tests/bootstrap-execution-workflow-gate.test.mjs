/**
 * Configure OpenShift → Review → Bootstrap execution gates (mocked, no live Ansible).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nfsChartReadinessMissing,
  rejectNfsChartIfUnavailable
} from '../src/nfsCsiChartAvailability.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';
import { openshiftConfigureReview } from '../src/openshiftConfigureFlow.mjs';
import { operationReviewCanContinue, buildOperationRecap } from '../src/quickOperationRecap.mjs';
import { resolveStep6PrimaryAction, STEP6_PRIMARY } from '../src/step6ConsolePhase.mjs';
import { bootstrapRunStartBlocked } from '../src/bootstrapRunIsolation.mjs';
import { classifyBootstrapResponse } from '../src/focusedRun.mjs';

function baseConfig({ aapEnabled = false, chart = '3.1.0', nfs = true, disconnected = true } = {}) {
  return {
    deployment_mode: disconnected ? 'disconnected' : 'connected',
    connectivity: disconnected ? 'disconnected' : 'connected',
    environment: 'dev',
    domain: 'example.com',
    components: ['openshift'],
    component_options: {
      openshift: nfs
        ? ['storage_class', 'admin_htpasswd', 'console_banner']
        : ['admin_htpasswd', 'console_banner']
    },
    openshift: {
      api_host: 'https://api.example.com:6443',
      token: 'sha256~live-token-not-placeholder',
      apps_domain: 'apps.example.com',
      storage_class_nfs: nfs !== false,
      nfs_server: 'nfs.example.com',
      nfs_share: '/export/nfs',
      nfs_driver_version: chart,
      banner_text: 'Maintenance',
      banner_state: 'add',
      htpasswd_users: [{ name: 'admin', password: 'Secret123!', role: 'cluster-admin' }],
      install_htpasswd_during_bootstrap: true
    },
    aap: {
      enabled: aapEnabled,
      vault_password: 'vault-secret-value',
      hostname: aapEnabled ? 'https://aap.example.com' : '',
      organization: aapEnabled ? 'DEV' : '',
      oauth_token: aapEnabled ? 'oauth-token-value' : '',
      git_url: 'https://git.example.com/bootstrap.git'
    },
    git: { auto_push: false, url: 'https://git.example.com/bootstrap.git' }
  };
}

const chartHelpers = (disconnected = true) => ({
  bundledVersions: ['4.11.0'],
  disconnected,
  nfsBundledVersions: ['4.11.0']
});

function assertBlockedPath(data, helpers) {
  const readiness = componentReadiness('storage_class', data, { selected: true, helpers });
  assert.equal(readiness.status, 'needs');
  assert.ok(nfsChartReadinessMissing(data, helpers).length > 0);
  assert.equal(operationReviewCanContinue('configure-openshift', data, {
    openshiftConfigureReview,
    ...helpers,
    disconnected: helpers.disconnected
  }), false);
  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'idle',
    aapEnabled: data.aap?.enabled !== false,
    data,
    preferredOperation: 'configure-openshift'
  });
  assert.equal(primary.phase, STEP6_PRIMARY.run_bootstrap);
  // Chart gate is applied by App on top of primary.disabled; framework still exposes the blocker.
  assert.ok(nfsChartReadinessMissing(data, helpers)[0]);
}

test('No AAP disconnected: unavailable chart blocks Step4/5; 4.11.0 unblocks', () => {
  const blocked = baseConfig({ aapEnabled: false, chart: '3.1.0' });
  assertBlockedPath(blocked, chartHelpers(true));
  const fixed = baseConfig({ aapEnabled: false, chart: '4.11.0' });
  assert.deepEqual(nfsChartReadinessMissing(fixed, chartHelpers(true)), []);
  assert.equal(componentReadiness('storage_class', fixed, {
    selected: true,
    helpers: chartHelpers(true)
  }).status, 'ready');
});

test('Using AAP disconnected: same chart gate', () => {
  const blocked = baseConfig({ aapEnabled: true, chart: '3.1.0' });
  assert.ok(nfsChartReadinessMissing(blocked, chartHelpers(true)).length > 0);
  const fixed = baseConfig({ aapEnabled: true, chart: '4.11.0' });
  assert.deepEqual(nfsChartReadinessMissing(fixed, chartHelpers(true)), []);
});

test('connected missing chart warns but does not block framework', () => {
  const data = baseConfig({ chart: '3.1.0', disconnected: false });
  assert.deepEqual(nfsChartReadinessMissing(data, chartHelpers(false)), []);
});

test('NFS deselected: no chart validation', () => {
  const data = baseConfig({ nfs: false, chart: '3.1.0' });
  assert.deepEqual(nfsChartReadinessMissing(data, chartHelpers(true)), []);
  assert.equal(rejectNfsChartIfUnavailable(data, chartHelpers(true)).ok, true);
});

test('correcting 3.1.0 → 4.11.0 clears Continue gate', () => {
  const helpers = {
    openshiftConfigureReview,
    nfsBundledVersions: ['4.11.0'],
    disconnected: true
  };
  const before = baseConfig({ chart: '3.1.0' });
  assert.equal(operationReviewCanContinue('configure-openshift', before, helpers), false);
  const after = baseConfig({ chart: '4.11.0' });
  const recap = buildOperationRecap('configure-openshift', after, helpers);
  assert.ok(recap.checks.find((c) => c.id === 'configure-ocp-nfs-chart') == null
    || recap.checks.find((c) => c.id === 'configure-ocp-nfs-chart')?.ok === true);
  assert.equal(operationReviewCanContinue('configure-openshift', after, helpers), true);
});

test('mocked backend rejection for missing chart is actionable', () => {
  const rejected = rejectNfsChartIfUnavailable(baseConfig({ chart: '3.1.0' }), chartHelpers(true));
  assert.equal(rejected.ok, false);
  const verdict = classifyBootstrapResponse(rejected.status, {
    code: rejected.code,
    error: rejected.error
  });
  assert.equal(verdict.kind, 'prerequisite');
  assert.match(verdict.message, /Helm chart|3\.1\.0|4\.11\.0|unavailable/i);
});

test('existing active run blocks duplicate execution', () => {
  assert.equal(bootstrapRunStartBlocked({
    bootstrapStatus: 'idle',
    lastBootstrapResult: { status: 'running', runId: 'run-xyz' }
  }).blocked, true);
  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'idle',
    lastBootstrapResult: { status: 'running', runId: 'run-xyz' },
    aapEnabled: false,
    data: baseConfig({ chart: '4.11.0' }),
    preferredOperation: 'configure-openshift'
  });
  assert.equal(primary.phase, STEP6_PRIMARY.running);
  assert.equal(primary.disabled, true);
});
