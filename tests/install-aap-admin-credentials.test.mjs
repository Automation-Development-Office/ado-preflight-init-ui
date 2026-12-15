/**
 * Install AAP — AAP administrator password required + OpenShift connection reuse.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'node:url';

import { listRequiredSecretGaps } from '../src/preflightSecrets.mjs';
import { buildOperationRecap } from '../src/quickOperationRecap.mjs';
import { buildAapInstallDiscoveryInventory } from '../src/aapInstallDiscovery.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const emptyDiscovery = buildAapInstallDiscoveryInventory({
  apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
  namespace: 'aap',
  platformList: { items: [] },
  pvcList: { items: [] },
  secretList: { items: [] },
  podList: { items: [] },
  errors: []
});

function baseInstallAapPayload(aapOverrides = {}) {
  return {
    environment: 'dev',
    domain: 'dev.rhlab',
    pre_installs: { install_aap: true, aap: { install_target: 'openshift', license_mode: 'none' } },
    aap: {
      admin_username: 'admin',
      admin_password: '',
      vault_password: 'vault-secret',
      vault_credential_name: 'DEV-vault',
      enabled: false,
      ...aapOverrides
    },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.rhlab:6443',
      token: 'sha256~test-token',
      skip_tls_verify: true
    },
    component_config: {
      aap: {
        namespace: 'aap',
        instance_name: 'aap',
        deployment_version: '2.7',
        install_mode: 'fresh',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        install_eda: true,
        database_type: 'managed',
        postgres_storage: 'nfs-csi',
        postgres_storage_size: '20Gi',
        hub_storage_type: 'file'
      }
    },
    git: { auto_push: false, token: '' }
  };
}

const recapHelpers = {
  installAapTarget: () => 'openshift',
  aapInstallDiscoveryInventory: emptyDiscovery,
  storageClasses: [
    { name: 'nfs-csi', provisioner: 'nfs.csi.k8s.io', accessModes: ['ReadWriteMany'] }
  ],
  rwxEvidence: [{ name: 'nfs-csi' }]
};

test('Install AAP form requires Admin Password with clear inline error copy', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(app, /AAP Administrator & Vault Credentials/);
  assert.doesNotMatch(app, /Setup & Vault Credentials/);
  assert.match(app, /Administrator password for the AAP platform installed/);
  assert.match(app, /Separate from the Ansible Vault password below/);
  assert.match(app, /data-testid="install-aap-admin-password-error"/);
  assert.match(app, /Admin Password is required/);
  assert.match(app, /Admin Username is required/);
  assert.doesNotMatch(app, /Shared ADO setup password for the install/);
  assert.doesNotMatch(app, /Automatically generate admin password/);
});

test('Install AAP OpenShift connection reuses shared Test Connection + Generate Token', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  const helperIdx = app.indexOf('const renderOpenShiftConnectionTestControls');
  assert.ok(helperIdx > 0);
  const installConnIdx = app.indexOf('ado-install-aap-section-title">OpenShift connection');
  assert.ok(installConnIdx > 0);
  const afterConn = app.slice(installConnIdx, installConnIdx + 2500);
  assert.match(afterConn, /renderOpenShiftConnectionTestControls\(\)/);
  assert.doesNotMatch(afterConn, /allowPasswordAuth:\s*true/);
  assert.match(app, /Generate API Token from Kubeconfig/);
  assert.match(app, /pingOpenShiftCluster/);
  assert.match(app, /OpenShiftGenerateTokenModal/);
  // Password auth is Configure OpenShift only — Install AAP keeps kubeconfig workflow.
  assert.match(app, /allowPasswordAuth:\s*true/);
});

test('blank Admin Password is a Step 5 / secret-gap blocker for install-aap', () => {
  const data = baseInstallAapPayload();
  const gaps = listRequiredSecretGaps(data, { preferredOperation: 'install-aap' });
  assert.ok(gaps.some((g) => g.path === 'aap.admin_password'));
  const recap = buildOperationRecap('install-aap', data, recapHelpers);
  assert.ok(recap.missing.includes('AAP admin password'));
  assert.equal(
    recap.checks.some((c) => c.id === 'install-aap-target' && !c.ok),
    true
  );
});

test('set Admin Password clears the secret-gap blocker without other changes', () => {
  const data = baseInstallAapPayload({ admin_password: 'platform-admin-secret' });
  const gaps = listRequiredSecretGaps(data, { preferredOperation: 'install-aap' });
  assert.equal(gaps.some((g) => g.path === 'aap.admin_password'), false);
  const recap = buildOperationRecap('install-aap', data, recapHelpers);
  assert.equal(recap.missing.includes('AAP admin password'), false);
});

test('blank Admin Username is reported in Install AAP readiness missing list', () => {
  const data = baseInstallAapPayload({
    admin_username: '',
    admin_password: 'platform-admin-secret'
  });
  const recap = buildOperationRecap('install-aap', data, recapHelpers);
  assert.ok(recap.missing.includes('AAP admin username'));
});

test('omitted Admin Username key still passes readiness (defaults to admin)', () => {
  const data = baseInstallAapPayload({ admin_password: 'platform-admin-secret' });
  delete data.aap.admin_username;
  const recap = buildOperationRecap('install-aap', data, recapHelpers);
  assert.equal(recap.missing.includes('AAP admin username'), false);
  assert.match(recap.lines.join('\n'), /Admin username: admin/);
});
