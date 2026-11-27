/**
 * Platform CR database handoff — CRD shape + aap_utilities merge simulation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AAP_PLATFORM_CRD_SPEC_DATABASE_FIELDS,
  assessPlatformCrDatabaseHandoff,
  buildPlatformManifestOverridesForUtilities,
  nestPlatformManifestOverridesForAapUtilities,
  simulateAapUtilitiesPlatformCrMerge
} from '../src/aapPlatformCrHandoff.mjs';
import {
  AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT,
  buildAapPlatformDatabaseOverride,
  expectedAapOcpInstallComponents
} from '../src/aapInstallComponents.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

test('CRD contract lists known 2.7 database fields including storage class and size', () => {
  assert.ok(AAP_PLATFORM_CRD_SPEC_DATABASE_FIELDS.includes('postgres_storage_class'));
  assert.ok(AAP_PLATFORM_CRD_SPEC_DATABASE_FIELDS.includes('storage_requirements'));
  assert.equal(AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT.crPath, 'spec.database');
  assert.equal(
    AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT.aapUtilitiesOverridePath,
    'platform_manifest_overrides.spec.database'
  );
});

test('legacy root-level database is nested under spec for aap_utilities', () => {
  const nested = nestPlatformManifestOverridesForAapUtilities({
    database: {
      postgres_storage_class: 'nfs-csi',
      storage_requirements: { requests: { storage: '20Gi' } }
    }
  });
  assert.equal(nested.database, undefined);
  assert.equal(nested.spec.database.postgres_storage_class, 'nfs-csi');
  assert.equal(nested.spec.database.storage_requirements.requests.storage, '20Gi');
});

test('aap_utilities root combine simulation yields valid spec.database', () => {
  const db = buildAapPlatformDatabaseOverride({
    storage: 'nfs-csi',
    postgres_storage: 'synology-iscsi-storage',
    postgres_storage_size: '20Gi'
  });
  const overrides = buildPlatformManifestOverridesForUtilities(db);
  const base = {
    apiVersion: 'aap.ansible.com/v1alpha1',
    kind: 'AnsibleAutomationPlatform',
    metadata: { name: 'aap-chad', namespace: 'aap-chad' },
    spec: {
      controller: { disabled: false },
      hub: { disabled: false, storage_type: 'file', file_storage_storage_class: 'nfs-csi' },
      eda: { disabled: true },
      lightspeed: { disabled: true }
    }
  };
  const merged = simulateAapUtilitiesPlatformCrMerge(base, overrides);
  const assessment = assessPlatformCrDatabaseHandoff(merged, {
    expectDatabase: true,
    expectPostgresStorageClass: 'synology-iscsi-storage',
    expectPostgresSize: '20Gi'
  });
  assert.equal(assessment.ok, true, assessment.blockers.join('; '));
  assert.equal(merged.spec.controller.disabled, false);
  assert.equal(merged.spec.hub.disabled, false);
  assert.equal(merged.spec.eda.disabled, true);
  assert.equal(merged.database, undefined);
});

test('root-level database (pre-fix shape) fails CRD handoff assessment', () => {
  const bad = {
    apiVersion: 'aap.ansible.com/v1alpha1',
    kind: 'AnsibleAutomationPlatform',
    metadata: { name: 'aap-chad' },
    spec: { controller: { disabled: false } },
    database: {
      postgres_storage_class: 'nfs-csi',
      storage_requirements: { requests: { storage: '20Gi' } }
    }
  };
  const assessment = assessPlatformCrDatabaseHandoff(bad, { expectDatabase: true });
  assert.equal(assessment.ok, false);
  assert.ok(assessment.blockers.some((b) => /root-level database/i.test(b)));
  assert.ok(assessment.blockers.some((b) => /missing spec\.database/i.test(b)));
});

test('expected components emit spec-nested overrides matching Controller/Hub/EDA selection', () => {
  const expected = expectedAapOcpInstallComponents({
    install_controller: true,
    install_hub: true,
    install_eda: false,
    storage: 'nfs-csi',
    postgres_storage: 'synology-iscsi-storage',
    postgres_storage_size: '20Gi',
    hub_storage_type: 'file'
  });
  assert.equal(expected.aap_ocp_install_controller.install, true);
  assert.equal(expected.aap_ocp_install_hub.install, true);
  assert.equal(expected.aap_ocp_install_eda.install, false);
  const overrides = expected.aap_ocp_install_platform.platform_manifest_overrides;
  assert.equal(overrides.database, undefined);
  const merged = simulateAapUtilitiesPlatformCrMerge({
    apiVersion: 'aap.ansible.com/v1alpha1',
    kind: 'AnsibleAutomationPlatform',
    metadata: { name: 'aap' },
    spec: {}
  }, overrides);
  assert.equal(merged.spec.database.postgres_storage_class, 'synology-iscsi-storage');
});

test('DEV last-applied mis-nesting is detected by handoff assessor', () => {
  // Shape observed on api.ocp-dev.dev.rhlab aap-chad last-applied annotation.
  const lastApplied = {
    apiVersion: 'aap.ansible.com/v1alpha1',
    kind: 'AnsibleAutomationPlatform',
    metadata: { name: 'aap-chad', namespace: 'aap-chad' },
    database: {
      postgres_storage_class: 'nfs-csi',
      storage_requirements: { requests: { storage: '20Gi' } }
    },
    spec: {
      controller: { disabled: false },
      hub: { disabled: false },
      eda: { disabled: true }
    }
  };
  const assessment = assessPlatformCrDatabaseHandoff(lastApplied, {
    expectDatabase: true,
    expectPostgresStorageClass: 'nfs-csi',
    expectPostgresSize: '20Gi'
  });
  assert.equal(assessment.ok, false);
  assert.ok(assessment.blockers.some((b) => /root-level database/i.test(b)));
});

test('overlay source nests database under platform_manifest_overrides.spec', () => {
  const overlay = readFileSync(
    path.join(root, '../../ado/roles/bootstrap_generate_env_vars/files/overlay_preflight_component_values.py'),
    'utf8'
  );
  assert.match(overlay, /normalize_platform_manifest_overrides_for_aap_utilities/);
  assert.match(overlay, /platform_overrides\["spec"\]\["database"\]/);
  assert.match(overlay, /platform_overrides\.pop\("database"/);
});
