/**
 * Install AAP — cluster default StorageClass readiness (read-only).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aapInstallDefaultStorageMissing,
  assessAapInstallStorageReadiness,
  resolveClusterDefaultStorageClass
} from '../src/aapInstallStorageReadiness.mjs';
import { buildOperationRecap } from '../src/quickOperationRecap.mjs';

const baseCfg = {
  namespace: 'aap',
  install_controller: true,
  install_hub: true,
  install_eda: false,
  storage: 'nfs-dev',
  postgres_storage: 'nfs-dev',
  hub_storage_type: 'file',
  hub_storage_override: true,
  hub_storage_class: 'nfs-dev'
};

test('resolveClusterDefaultStorageClass picks the marked default', () => {
  assert.deepEqual(
    resolveClusterDefaultStorageClass([
      { name: 'gp3', default: false },
      { name: 'nfs-dev', default: true }
    ]),
    { name: 'nfs-dev', count: 1, ambiguous: false, state: 'valid' }
  );
});

test('valid default StorageClass → ready when Postgres and Hub are explicit', () => {
  const assessment = assessAapInstallStorageReadiness({
    cfg: baseCfg,
    storageClasses: [
      { name: 'nfs-dev', default: true },
      { name: 'thin', default: false }
    ],
    discoveryRan: true
  });
  assert.equal(assessment.tone, 'ready');
  assert.equal(assessment.clusterDefault.name, 'nfs-dev');
  assert.equal(assessment.postgres.className, 'nfs-dev');
  assert.match(assessment.hub.className, /nfs-dev/);
  assert.deepEqual(assessment.blockers, []);
  assert.deepEqual(
    aapInstallDefaultStorageMissing(baseCfg, {
      storageClasses: [{ name: 'nfs-dev', default: true }],
      discoveryRan: true
    }),
    []
  );
});

test('missing default with unset primary storage → blocker', () => {
  const cfg = {
    ...baseCfg,
    storage: '',
    postgres_storage: '',
    hub_storage_override: false,
    hub_storage_class: ''
  };
  const assessment = assessAapInstallStorageReadiness({
    cfg,
    storageClasses: [{ name: 'thin', default: false }],
    discoveryRan: true
  });
  assert.equal(assessment.tone, 'blocked');
  assert.match(assessment.title, /No default StorageClass/i);
  assert.ok(assessment.blockers.length >= 1);
  assert.match(assessment.blockers[0], /Redis|default StorageClass/i);
});

test('today lab: explicit nfs-dev Postgres+Hub, no cluster default → blocker (Hub Redis)', () => {
  const assessment = assessAapInstallStorageReadiness({
    cfg: baseCfg,
    storageClasses: [{ name: 'nfs-dev', default: false }, { name: 'thin', default: false }],
    discoveryRan: true
  });
  assert.equal(assessment.tone, 'blocked');
  assert.equal(assessment.clusterDefault.state, 'missing');
  assert.ok(assessment.blockers.some((b) => /Hub Redis/i.test(b)));
  assert.match(assessment.blockers[0], /even when/i);
});

test('Hub S3 still blocks when discovery shows no cluster default (Redis PVCs)', () => {
  const cfg = {
    ...baseCfg,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_storage_override: false,
    hub_storage_class: ''
  };
  const assessment = assessAapInstallStorageReadiness({
    cfg,
    storageClasses: [{ name: 'nfs-dev', default: false }],
    discoveryRan: true
  });
  assert.equal(assessment.tone, 'blocked');
  assert.ok(assessment.blockers.some((b) => /Hub Redis/i.test(b)));
});

test('Controller only (Hub off) does not Redis-block when default is missing', () => {
  const cfg = {
    ...baseCfg,
    install_hub: false,
    postgres_storage: 'nfs-dev'
  };
  const assessment = assessAapInstallStorageReadiness({
    cfg,
    storageClasses: [{ name: 'nfs-dev', default: false }],
    discoveryRan: true
  });
  assert.equal(assessment.tone, 'ready');
  assert.deepEqual(assessment.blockers, []);
});

test('omitted StorageClass list is not_run, not a missing-default blocker', () => {
  const assessment = assessAapInstallStorageReadiness({
    cfg: baseCfg,
    storageClasses: null,
    discoveryRan: false
  });
  assert.equal(assessment.discoveryStatus, 'not_run');
  assert.equal(assessment.clusterDefault.state, 'unknown');
  assert.deepEqual(assessment.blockers, []);
});

test('permission denied listing StorageClasses is unknown, not missing', () => {
  const assessment = assessAapInstallStorageReadiness({
    cfg: baseCfg,
    storageClasses: [],
    discoveryRan: true,
    discoveryError: 'HTTP 403 Forbidden'
  });
  assert.equal(assessment.clusterDefault.state, 'unknown');
  assert.equal(assessment.discoveryStatus, 'denied');
  assert.deepEqual(assessment.blockers, []);
  assert.ok(assessment.warnings.some((w) => /access denied/i.test(w)));
});

test('ambiguous defaults warn but do not invent a missing-default blocker', () => {
  const assessment = assessAapInstallStorageReadiness({
    cfg: baseCfg,
    storageClasses: [
      { name: 'nfs-dev', default: true },
      { name: 'thin', default: true }
    ],
    discoveryRan: true
  });
  assert.equal(assessment.clusterDefault.state, 'ambiguous');
  assert.deepEqual(assessment.blockers, []);
  assert.ok(assessment.warnings.some((w) => /Multiple default/i.test(w)));
});

test('buildOperationRecap blocks Continue when default is required and missing', () => {
  const source = {
    environment: 'dev',
    pre_installs: { install_aap: true },
    openshift: {
      api_host: 'https://api.example.invalid:6443',
      token: 'sha256~test'
    },
    aap: {
      admin_username: 'admin',
      admin_password: 'Secret123!',
      vault_password: 'vault'
    },
    component_config: {
      aap: {
        namespace: 'aap',
        storage: '',
        postgres_storage: '',
        hub_storage_type: 'file',
        hub_storage_override: false
      }
    }
  };
  const recap = buildOperationRecap('install-aap', source, {
    storageClasses: [{ name: 'thin', default: false }],
    storageDiscoveryRan: true,
    rwxEvidence: []
  });
  assert.ok(
    recap.missing.some((m) => /No default StorageClass/i.test(m)),
    `expected default StorageClass blocker, got: ${JSON.stringify(recap.missing)}`
  );
  const check = recap.checks.find((c) => c.id === 'install-aap-cluster-default-storage');
  assert.ok(check);
  assert.equal(check.ok, false);
  assert.equal(check.severity, 'error');
});

test('buildOperationRecap blocks the lab Redis case even with explicit Postgres and Hub classes', () => {
  const source = {
    environment: 'dev',
    pre_installs: { install_aap: true },
    openshift: {
      api_host: 'https://api.example.invalid:6443',
      token: 'sha256~test'
    },
    aap: {
      admin_username: 'admin',
      admin_password: 'Secret123!',
      vault_password: 'vault'
    },
    component_config: {
      aap: {
        namespace: 'aap',
        storage: 'nfs-dev',
        postgres_storage: 'nfs-dev',
        hub_storage_type: 'file',
        hub_storage_override: true,
        hub_storage_class: 'nfs-dev'
      }
    }
  };
  const recap = buildOperationRecap('install-aap', source, {
    storageClasses: [{ name: 'nfs-dev', default: false }],
    storageDiscoveryRan: true,
    rwxEvidence: []
  });
  assert.ok(
    recap.missing.some((m) => /Hub Redis/i.test(m) || /No default StorageClass/i.test(m)),
    `expected Redis default-SC blocker, got: ${JSON.stringify(recap.missing)}`
  );
});

test('buildOperationRecap does not invent a default-SC blocker before discovery', () => {
  const source = {
    environment: 'dev',
    pre_installs: { install_aap: true },
    openshift: {
      api_host: 'https://api.example.invalid:6443',
      token: 'sha256~test'
    },
    aap: {
      admin_username: 'admin',
      admin_password: 'Secret123!',
      vault_password: 'vault'
    },
    component_config: {
      aap: {
        namespace: 'aap',
        storage: 'nfs-dev',
        postgres_storage: 'nfs-dev',
        hub_storage_type: 'file',
        hub_storage_override: true,
        hub_storage_class: 'nfs-dev'
      }
    }
  };
  const recap = buildOperationRecap('install-aap', source, {
    storageClasses: null,
    storageDiscoveryRan: false,
    rwxEvidence: []
  });
  assert.ok(!recap.missing.some((m) => /No default StorageClass/i.test(m)));
});
