import test from 'node:test';
import assert from 'node:assert/strict';
import {
  configureSelectionCounts,
  listConfigureOpenShiftOperations,
  listConfigureAapOperations
} from '../src/configureSelectionCounts.mjs';

function base(overrides = {}) {
  return {
    environment: 'dev',
    components: ['openshift'],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    component_options: {
      openshift: [],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    aap: {
      enabled: true,
      hostname: 'https://aap.example.com',
      organization: 'DEV',
      project: 'DEV-project',
      hub_publish_ado_collection: false,
      hub_publish_preflight_collections: false,
      hub_push_ee: false,
      galaxy_setup_enabled: false
    },
    openshift: {
      api_host: 'https://api.example:6443',
      storage_class_nfs: true,
      storage_class_iscsi: false
    },
    ...overrides
  };
}

test('NFS CSI alone counts as one OpenShift operation', () => {
  const data = base({
    component_options: {
      ...base().component_options,
      openshift: ['storage_class']
    }
  });
  assert.deepEqual(listConfigureOpenShiftOperations(data), ['nfs_csi']);
  assert.equal(configureSelectionCounts(data).openshift, 1);
  assert.equal(configureSelectionCounts(data).aap, 0);
});

test('NFS + iSCSI count as two distinct OpenShift operations', () => {
  const data = base({
    component_options: {
      ...base().component_options,
      openshift: ['storage_class']
    },
    openshift: {
      ...base().openshift,
      storage_class_nfs: true,
      storage_class_iscsi: true
    }
  });
  assert.deepEqual(listConfigureOpenShiftOperations(data).sort(), ['iscsi_csi', 'nfs_csi']);
  assert.equal(configureSelectionCounts(data).openshift, 2);
});

test('HTPasswd + NFS counts once each', () => {
  const data = base({
    component_options: {
      ...base().component_options,
      openshift: ['admin_htpasswd', 'storage_class']
    }
  });
  assert.equal(configureSelectionCounts(data).openshift, 2);
  assert.ok(listConfigureOpenShiftOperations(data).includes('admin_htpasswd'));
  assert.ok(listConfigureOpenShiftOperations(data).includes('nfs_csi'));
});

test('Step 4 Grafana alone does not count as Configure OpenShift', () => {
  const data = base({
    component_apps: {
      ...base().component_apps,
      openshift: ['grafana']
    }
  });
  assert.equal(configureSelectionCounts(data).openshift, 0);
});

test('ACM operator app on Configure OpenShift counts once', () => {
  const data = base({
    component_apps: {
      ...base().component_apps,
      openshift: ['acm']
    }
  });
  assert.deepEqual(listConfigureOpenShiftOperations(data), ['acm']);
  assert.equal(configureSelectionCounts(data).openshift, 1);
});

test('retained AAP hostname/org do not count without explicit Hub ops', () => {
  const data = base();
  assert.deepEqual(listConfigureAapOperations(data), []);
  assert.equal(configureSelectionCounts(data).aap, 0);
});

test('Hub publish flags count as Configure AAP operations', () => {
  const data = base({
    aap: {
      ...base().aap,
      hub_publish_ado_collection: true,
      hub_publish_preflight_collections: true,
      galaxy_setup_enabled: true
    }
  });
  assert.deepEqual(
    listConfigureAapOperations(data).sort(),
    ['galaxy_setup', 'hub_publish_ado', 'hub_publish_preflight']
  );
  assert.equal(configureSelectionCounts(data).aap, 3);
});

test('zero selections yield zero badges for both workspaces', () => {
  const counts = configureSelectionCounts(base({
    aap: { ...base().aap, enabled: false, hostname: '', organization: '', project: '' }
  }));
  assert.equal(counts.openshift, 0);
  assert.equal(counts.aap, 0);
});
