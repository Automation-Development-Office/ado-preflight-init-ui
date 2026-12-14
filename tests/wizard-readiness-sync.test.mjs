/**
 * Wizard readiness synchronization — one authoritative NFS/Git result across surfaces.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NFS_CSI_CHART_ISSUE_ID,
  NFS_CSI_DEFAULT_CHART_VERSION,
  dedupeReadinessIssues,
  nfsChartReadinessIssues,
  nfsChartReadinessMissing
} from '../src/nfsCsiChartAvailability.mjs';
import { openshiftConfigureReview } from '../src/openshiftConfigureFlow.mjs';
import {
  buildOperationRecap,
  operationReviewCanContinue
} from '../src/quickOperationRecap.mjs';

function nfsData(version = '3.1.0') {
  return {
    environment: 'dev',
    domain: 'example.com',
    deployment_mode: 'disconnected',
    connectivity: 'disconnected',
    components: ['openshift'],
    component_options: { openshift: ['storage_class', 'console_banner'] },
    openshift: {
      api_host: 'https://api.example.com:6443',
      token: 'sha256~test-token-value',
      apps_domain: 'apps.example.com',
      storage_class_nfs: true,
      install_nfs_during_bootstrap: true,
      nfs_server: 'nfs.example.com',
      nfs_share: '/export',
      nfs_driver_version: version,
      banner_text: 'banner'
    },
    aap: { enabled: false, vault_password: 'vault-secret' },
    git: {
      url: 'https://gitlab.example/bootstrap.git',
      branch: 'summit-connect',
      token: 'glpat-TEST',
      auto_push: true
    }
  };
}

const helpers = {
  bundledVersions: ['4.11.0'],
  disconnected: true,
  customChartConsumable: false
};

test('connection check stays ok while NFS chart check fails alone', () => {
  const data = nfsData('3.1.0');
  const recap = buildOperationRecap('configure-openshift', data, {
    openshiftConfigureReview,
    nfsBundledVersions: helpers.bundledVersions,
    disconnected: true
  });
  const connection = recap.checks.find((c) => c.id === 'configure-ocp');
  const chart = recap.checks.find((c) => c.id === 'configure-ocp-nfs-chart');
  assert.equal(connection.ok, true);
  assert.equal(chart.ok, false);
  assert.doesNotMatch(String(connection.fix || ''), /Helm chart|csi-driver-nfs/i);
  assert.match(String(chart.fix || ''), /3\.1\.0|unavailable|4\.11\.0/i);
  assert.equal(recap.checks.filter((c) => !c.ok).length, 1);
});

test('valid 4.11.0 is ready without visiting Storage; Git auto_push stays on', () => {
  const data = nfsData(NFS_CSI_DEFAULT_CHART_VERSION);
  assert.deepEqual(nfsChartReadinessMissing(data, helpers), []);
  assert.equal(operationReviewCanContinue('configure-openshift', data, {
    openshiftConfigureReview,
    nfsBundledVersions: helpers.bundledVersions,
    disconnected: true
  }), true);
  const recap = buildOperationRecap('configure-openshift', data, {
    openshiftConfigureReview,
    nfsBundledVersions: helpers.bundledVersions,
    disconnected: true
  });
  assert.equal(recap.ready, true);
  assert.equal(data.git.auto_push, true);
  assert.match(recap.lines.join('\n'), /NFS CSI Helm chart:\s*4\.11\.0/);
});

test('No AAP and Using AAP both surface a single chart issue id', () => {
  for (const enabled of [false, true]) {
    const data = nfsData('3.1.0');
    data.aap.enabled = enabled;
    if (enabled) {
      data.aap.hostname = 'https://aap.example.com';
      data.aap.organization = 'DEV';
      data.aap.oauth_token = 'tok';
    }
    const issues = dedupeReadinessIssues([
      ...nfsChartReadinessIssues(data, helpers),
      {
        id: 'components-0',
        step: 'components',
        message: 'storage_class:Select an available bundled version (for example 4.11.0). Disconnected execution cannot continue without csi-driver-nfs-3.1.0.tgz.'
      },
      {
        id: 'op-missing-0',
        step: 'operation',
        message: nfsChartReadinessMissing(data, helpers)[0]
      }
    ]);
    assert.equal(issues.length, 1, `expected one issue when aap.enabled=${enabled}`);
    assert.equal(issues[0].id, NFS_CSI_CHART_ISSUE_ID);
  }
});

test('explicit auto_push false is not flipped by openshiftConfigureReview', () => {
  const data = nfsData(NFS_CSI_DEFAULT_CHART_VERSION);
  data.git.auto_push = false;
  openshiftConfigureReview(data, helpers);
  assert.equal(data.git.auto_push, false);
});
