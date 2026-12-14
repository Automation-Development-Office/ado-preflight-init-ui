/**
 * NFS chart availability must use the existing readiness / review / admission framework.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NFS_CSI_CHART_ISSUE_ID,
  NFS_CSI_CUSTOM_CHART_UPLOAD_ENABLED,
  NFS_CSI_DEFAULT_CHART_VERSION,
  dedupeReadinessIssues,
  nfsChartReadinessMissing,
  nfsCsiChartRequiredByPlan,
  rejectNfsChartIfUnavailable
} from '../src/nfsCsiChartAvailability.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';
import { openshiftConfigureReview } from '../src/openshiftConfigureFlow.mjs';
import {
  buildOperationRecap,
  operationReviewCanContinue
} from '../src/quickOperationRecap.mjs';

function nfsData(overrides = {}) {
  const { openshift: ocpOverrides, aap: aapOverrides, ...rest } = overrides;
  return {
    environment: 'dev',
    domain: 'example.com',
    deployment_mode: 'disconnected',
    connectivity: 'disconnected',
    components: ['openshift'],
    component_options: { openshift: ['storage_class', 'admin_htpasswd', 'console_banner'] },
    openshift: {
      api_host: 'https://api.example.com:6443',
      token: 'sha256~test-token-value',
      apps_domain: 'apps.example.com',
      storage_class_nfs: true,
      install_nfs_during_bootstrap: true,
      nfs_server: 'nfs.example.com',
      nfs_share: '/export',
      nfs_driver_version: '3.1.0',
      banner_text: 'banner',
      htpasswd_users: [{ name: 'admin', password: 'Secret123!', role: 'cluster-admin' }],
      ...(ocpOverrides || {})
    },
    aap: {
      enabled: false,
      vault_password: 'vault-secret',
      ...(aapOverrides || {})
    },
    ...rest
  };
}

const helpers310 = {
  bundledVersions: ['4.11.0'],
  disconnected: true,
  customChartConsumable: false
};

const helpers411 = {
  bundledVersions: ['4.11.0'],
  disconnected: true,
  customChartConsumable: false
};

test('custom chart upload stays disabled until collection consumption ships', () => {
  assert.equal(NFS_CSI_CUSTOM_CHART_UPLOAD_ENABLED, false);
});

test('NFS chart required only when storage/NFS is selected', () => {
  assert.equal(nfsCsiChartRequiredByPlan(nfsData()), true);
  assert.equal(nfsCsiChartRequiredByPlan(nfsData({
    component_options: { openshift: ['admin_htpasswd'] }
  })), false);
  assert.equal(nfsCsiChartRequiredByPlan(nfsData({
    openshift: { storage_class_nfs: false, nfs_driver_version: '3.1.0' }
  })), false);
});

test('imported 3.1.0 is preserved and blocks disconnected readiness', () => {
  const data = nfsData();
  assert.equal(data.openshift.nfs_driver_version, '3.1.0');
  const missing = nfsChartReadinessMissing(data, helpers310);
  assert.equal(missing.length, 1);
  assert.match(missing[0], /3\.1\.0|4\.11\.0|unavailable/i);
});

test('bundled 4.11.0 clears chart readiness blocker', () => {
  const data = nfsData({ openshift: { nfs_driver_version: '4.11.0' } });
  assert.deepEqual(nfsChartReadinessMissing(data, helpers411), []);
  const readiness = componentReadiness('storage_class', data, {
    selected: true,
    helpers: helpers411
  });
  assert.equal(readiness.status, 'ready');
});

test('Step 4 storage_class readiness blocks on missing chart', () => {
  const data = nfsData();
  const readiness = componentReadiness('storage_class', data, {
    selected: true,
    helpers: helpers310
  });
  assert.equal(readiness.status, 'needs');
  assert.ok(readiness.missing.some((m) => /Helm chart|csi-driver-nfs|3\.1\.0/i.test(m)));
});

test('Step 5 configure-openshift review and Continue gate include chart blocker', () => {
  const data = nfsData();
  const review = openshiftConfigureReview(data, helpers310);
  // Chart is NFS storage readiness — not OpenShift connection missing.
  assert.equal(review.missing.some((m) => /Helm chart|csi-driver-nfs/i.test(m)), false);
  assert.ok(review.chartMissing.some((m) => /Helm chart|csi-driver-nfs|3\.1\.0/i.test(m)));
  const recap = buildOperationRecap('configure-openshift', data, {
    openshiftConfigureReview,
    nfsBundledVersions: helpers310.bundledVersions,
    disconnected: true
  });
  assert.equal(recap.ready, false);
  const connection = recap.checks.find((c) => c.id === 'configure-ocp');
  const chart = recap.checks.find((c) => c.id === 'configure-ocp-nfs-chart');
  assert.ok(connection);
  assert.equal(connection.ok, true, 'API/token present — connection must not inherit chart failure');
  assert.ok(chart && chart.ok === false);
  assert.equal(
    recap.checks.filter((c) => !c.ok && /Helm chart|csi-driver-nfs|3\.1\.0/i.test(String(c.fix || ''))).length,
    1,
    'exactly one chart blocker check'
  );
  assert.equal(operationReviewCanContinue('configure-openshift', data, {
    openshiftConfigureReview,
    nfsBundledVersions: helpers310.bundledVersions,
    disconnected: true
  }), false);

  const fixed = nfsData({ openshift: { nfs_driver_version: NFS_CSI_DEFAULT_CHART_VERSION } });
  assert.equal(operationReviewCanContinue('configure-openshift', fixed, {
    openshiftConfigureReview,
    nfsBundledVersions: helpers411.bundledVersions,
    disconnected: true
  }), true);
});

test('catalog loading blocks until inventory is known (no Storage-tab dependency)', () => {
  const data = nfsData({ openshift: { nfs_driver_version: '4.11.0' } });
  const loading = nfsChartReadinessMissing(data, {
    bundledVersions: [],
    disconnected: true,
    catalogLoading: true
  });
  assert.equal(loading.length, 1);
  assert.match(loading[0], /still loading/i);
  const ready = nfsChartReadinessMissing(data, helpers411);
  assert.deepEqual(ready, []);
});

test('dedupeReadinessIssues collapses duplicate chart messages to one id', () => {
  const issues = dedupeReadinessIssues([
    { id: 'configure-ocp', step: 'operation', message: 'Select an available bundled version (for example 4.11.0). Disconnected execution cannot continue without csi-driver-nfs-3.1.0.tgz.' },
    { id: 'op-missing-0', step: 'operation', message: 'Select an available bundled version (for example 4.11.0). Disconnected execution cannot continue without csi-driver-nfs-3.1.0.tgz.' },
    { id: 'components-1', step: 'components', message: 'storage_class:Select an available bundled version (for example 4.11.0).' }
  ]);
  assert.equal(issues.filter((i) => i.id === NFS_CSI_CHART_ISSUE_ID).length, 1);
  assert.equal(issues.length, 1);
});

test('connected missing chart does not block readiness framework', () => {
  const data = nfsData({ deployment_mode: 'connected', connectivity: 'connected' });
  const missing = nfsChartReadinessMissing(data, {
    bundledVersions: ['4.11.0'],
    disconnected: false
  });
  assert.deepEqual(missing, []);
});

test('server admission rejects unavailable required chart', () => {
  const rejected = rejectNfsChartIfUnavailable(nfsData(), helpers310);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 409);
  assert.match(rejected.error, /3\.1\.0|unavailable|4\.11\.0/i);

  const accepted = rejectNfsChartIfUnavailable(
    nfsData({ openshift: { nfs_driver_version: '4.11.0' } }),
    helpers411
  );
  assert.equal(accepted.ok, true);
});

test('NFS deselected skips chart admission', () => {
  const data = nfsData({
    component_options: { openshift: ['admin_htpasswd', 'console_banner'] }
  });
  assert.equal(rejectNfsChartIfUnavailable(data, helpers310).ok, true);
});
