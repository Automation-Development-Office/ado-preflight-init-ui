/**
 * Review ≡ Bootstrap credential preflight (Install AAP Git PAT, import hold).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  credentialReviewStatuses,
  exportPreflightPayload,
  gitPersonalAccessTokenRequirement,
  hasConfiguredSecret,
  holdLiveSecrets,
  inferPreferredOperation,
  listRequiredSecretGaps,
  mergeProtectingSecrets
} from '../src/preflightSecrets.mjs';
import {
  buildOperationRecap,
  operationReviewCanContinue
} from '../src/quickOperationRecap.mjs';
import { buildAapInstallDiscoveryInventory } from '../src/aapInstallDiscovery.mjs';

const emptyDiscovery = buildAapInstallDiscoveryInventory({
  apiHost: 'https://api.ocp.prod.rhlab:6443',
  namespace: 'aap-chad',
  platformList: { items: [] },
  pvcList: { items: [] },
  secretList: { items: [] },
  podList: { items: [] },
  errors: []
});

const installHelpers = {
  installAapTarget: () => 'openshift',
  aapInstallDiscoveryInventory: emptyDiscovery
};

function installAapSource(overrides = {}) {
  return {
    environment: 'dev',
    domain: 'dev.rhlab',
    aap: {
      enabled: false,
      admin_password: 'admin',
      vault_password: 'vault',
      version: '27',
      git_url: 'https://gitlab-git.apps.ocp.prod.rhlab/redhat-lab/bootstrap-sample.git'
    },
    git: { token: '', auto_push: false },
    openshift: {
      api_host: 'https://api.ocp.prod.rhlab:6443',
      token: 'ocp-tok'
    },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap-chad',
        install_mode: 'fresh',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: 'minio-creds',
        hub_s3_bucket: 'dev-aap-hub',
        hub_s3_region: 'us-east-1',
        hub_s3_endpoint: 'https://minio-api-minio.apps.ocp-dev.dev.rhlab',
        database_type: 'managed',
        postgres_storage: 'synology-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    },
    components: [],
    ...overrides
  };
}

test('inferPreferredOperation detects Install AAP from pre_installs', () => {
  assert.equal(inferPreferredOperation(installAapSource()), 'install-aap');
  assert.equal(inferPreferredOperation({ pre_installs: {} }), null);
});

test('Install AAP without auto_push does not require Git PAT', () => {
  const data = installAapSource();
  const req = gitPersonalAccessTokenRequirement(data, 'install-aap');
  assert.equal(req.required, false);
  assert.equal(req.reason, 'auto-push-off');
  const gaps = listRequiredSecretGaps(data, { preferredOperation: 'install-aap' });
  assert.equal(gaps.some((g) => g.path === 'git.token'), false);
});

test('Install AAP with auto_push requires Git PAT', () => {
  const data = installAapSource({
    git: { token: '', auto_push: true }
  });
  assert.equal(gitPersonalAccessTokenRequirement(data, 'install-aap').required, true);
  const gaps = listRequiredSecretGaps(data, { preferredOperation: 'install-aap' });
  assert.ok(gaps.some((g) => g.path === 'git.token'));
});

test('redacted Git PAT does not block when auto_push is off', () => {
  const data = installAapSource({
    git: { token: '[redacted]', auto_push: false }
  });
  assert.equal(gitPersonalAccessTokenRequirement(data, 'install-aap').required, false);
  assert.equal(
    listRequiredSecretGaps(data, { preferredOperation: 'install-aap' })
      .some((g) => g.path === 'git.token'),
    false
  );
});

test('redacted Git PAT blocks when auto_push is on', () => {
  const data = installAapSource({
    git: { token: '[redacted]', auto_push: true }
  });
  assert.equal(gitPersonalAccessTokenRequirement(data, 'install-aap').required, true);
  assert.ok(
    listRequiredSecretGaps(data, { preferredOperation: 'install-aap' })
      .some((g) => g.path === 'git.token')
  );
});

test('Review and Bootstrap agree for Install AAP with empty PAT + gitlab URL', () => {
  const data = installAapSource();
  const helpers = installHelpers;
  assert.equal(operationReviewCanContinue('install-aap', data, helpers), true);
  const gaps = listRequiredSecretGaps(data, { preferredOperation: 'install-aap' });
  assert.deepEqual(gaps, []);
  const recap = buildOperationRecap('install-aap', data, helpers);
  assert.match(recap.lines.join('\n'), /Git PAT: Not required/);
  assert.match(recap.lines.join('\n'), /Git publishing: Disabled/);
  assert.match(recap.lines.join('\n'), /OpenShift API Token: Available/);
  assert.match(recap.lines.join('\n'), /Admin Password: Available/);
  assert.match(recap.lines.join('\n'), /Vault Password: Available/);
  assert.equal(recap.ready, true);
});

test('Review blocks Install AAP when vault/admin missing (same as Bootstrap)', () => {
  const data = installAapSource({
    aap: {
      ...installAapSource().aap,
      admin_password: '',
      vault_password: '[redacted]'
    }
  });
  const helpers = installHelpers;
  assert.equal(operationReviewCanContinue('install-aap', data, helpers), false);
  const gaps = listRequiredSecretGaps(data, { preferredOperation: 'install-aap' });
  assert.ok(gaps.some((g) => g.path === 'aap.vault_password'));
  assert.ok(gaps.some((g) => g.path === 'aap.admin_password'));
});

test('Review shows red Hub S3 storage blockers and disables Continue', () => {
  const data = installAapSource({
    component_config: {
      aap: {
        namespace: 'aap-chad',
        install_mode: 'fresh',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: 'hub-s3-secret',
        hub_s3_bucket: '',
        hub_s3_region: '',
        hub_s3_endpoint: ''
      }
    }
  });
  const helpers = installHelpers;
  assert.equal(operationReviewCanContinue('install-aap', data, helpers), false);
  const recap = buildOperationRecap('install-aap', data, helpers);
  const storageCheck = recap.checks.find((c) => c.id === 'install-aap-hub-storage');
  assert.ok(storageCheck);
  assert.equal(storageCheck.ok, false);
  assert.match(storageCheck.fix, /Hub S3 bucket/);
  assert.match(storageCheck.fix, /Automation Hub/);
  assert.ok(recap.missing.some((m) => /Hub S3/i.test(m)));
});

test('credentialReviewStatuses never returns secret values', () => {
  const rows = credentialReviewStatuses(installAapSource({
    git: { token: 'glpat-SUPER-SECRET', auto_push: true }
  }), { preferredOperation: 'install-aap' });
  const blob = JSON.stringify(rows);
  assert.doesNotMatch(blob, /glpat-SUPER-SECRET/);
  assert.equal(rows.find((r) => r.id === 'git.token').status, 'available');
  assert.equal(rows.find((r) => r.id === 'git.auto_push').status, 'enabled');
});

test('redacted JSON import holds live Git PAT; placeholders are not valid', () => {
  const live = installAapSource({
    git: { token: 'glpat-LIVE', auto_push: false },
    aap: {
      ...installAapSource().aap,
      admin_password: 'admin-live',
      vault_password: 'vault-live'
    }
  });
  const redacted = exportPreflightPayload(live, { includeSecrets: false });
  assert.equal(redacted.git.token, '[redacted]');
  assert.equal(hasConfiguredSecret(redacted.git.token), false);

  const restored = holdLiveSecrets(mergeProtectingSecrets({}, redacted), live);
  assert.equal(restored.git.token, 'glpat-LIVE');
  assert.equal(restored.aap.admin_password, 'admin-live');
  assert.equal(restored.aap.vault_password, 'vault-live');

  const fresh = holdLiveSecrets(mergeProtectingSecrets({}, redacted), {});
  assert.equal(fresh.git.token, '');
  assert.equal(hasConfiguredSecret(fresh.git.token), false);
});

test('empty PAT in secrets JSON preserves live PAT; real PAT restores', () => {
  const live = installAapSource({
    git: { token: 'glpat-LIVE', auto_push: true }
  });
  const emptySecrets = exportPreflightPayload(live, { includeSecrets: true });
  emptySecrets.git.token = '';
  const preserved = holdLiveSecrets(mergeProtectingSecrets({}, emptySecrets), live);
  assert.equal(preserved.git.token, 'glpat-LIVE');

  const withReal = exportPreflightPayload(live, { includeSecrets: true });
  withReal.git.token = 'glpat-FROM-FILE';
  const restored = holdLiveSecrets(mergeProtectingSecrets({}, withReal), { git: { token: 'glpat-OLD' } });
  assert.equal(restored.git.token, 'glpat-FROM-FILE');
});

test('omitted PAT key preserves live PAT; empty does not erase when live set', () => {
  const live = installAapSource({ git: { token: 'glpat-LIVE', auto_push: false } });
  const omitted = exportPreflightPayload(live, { includeSecrets: true });
  delete omitted.git.token;
  const merged = holdLiveSecrets(mergeProtectingSecrets(live, omitted), live);
  assert.equal(merged.git.token, 'glpat-LIVE');
});

test('full wizard / Configure AAP do not require Git PAT solely for HTTPS when auto_push off', () => {
  const data = {
    environment: 'dev',
    aap: {
      enabled: true,
      git_url: 'https://gitlab.example/group/repo.git',
      vault_password: 'v',
      oauth_token: 't'
    },
    git: { token: '', auto_push: false },
    components: []
  };
  assert.equal(gitPersonalAccessTokenRequirement(data, null).required, false);
  assert.equal(gitPersonalAccessTokenRequirement(data, 'configure-aap').required, false);
  assert.equal(
    listRequiredSecretGaps(data, { preferredOperation: null }).some((g) => g.path === 'git.token'),
    false
  );
  assert.equal(
    listRequiredSecretGaps(data, { preferredOperation: 'configure-aap' }).some((g) => g.path === 'git.token'),
    false
  );
});

test('auto_push false round-trip stays false (not coerced to true)', () => {
  const data = installAapSource({ git: { token: '', auto_push: false } });
  const exported = exportPreflightPayload(data, { includeSecrets: true });
  assert.equal(exported.git.auto_push, false);
  const scrubbed = exportPreflightPayload(data, { includeSecrets: false });
  assert.equal(scrubbed.git.auto_push, false);
});
