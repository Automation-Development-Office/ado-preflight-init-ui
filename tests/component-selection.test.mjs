/**
 * Regression: catalog apps listed directly in components[] must survive prune.
 * Step 0 failure: openshift_virt was dropped before Contoller JT generation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  promoteDirectCatalogApps,
  pruneInactiveComponentApps,
  selectedComponentAppsFrom
} = require('../component-selection.js');

const catalogs = {
  openshift: ['grafana', 'rhbk'],
  rhel: ['rhel'],
  patching: ['patching', 'satellite', 'idm'],
  aws: ['ec2_ami_copy'],
  provision: ['aws_instance', 'openshift_virt'],
  satellite: ['satellite']
};
const orphanApps = ['gitlab_runner'];

test('promoteDirectCatalogApps maps openshift_virt into component_apps.provision', () => {
  const data = {
    components: ['openshift_virt', 'patching', 'satellite'],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      aws: [],
      provision: [],
      satellite: []
    },
    component_options: { satellite: ['satellite_client_tools'] }
  };
  promoteDirectCatalogApps(data, catalogs);
  assert.ok(data.components.includes('provision'));
  assert.deepEqual(data.component_apps.provision, ['openshift_virt']);
  assert.ok(data.components.includes('openshift_virt') || data.components.includes('provision'));
});

test('pruneInactiveComponentApps keeps openshift_virt selected (Step 0 regression)', () => {
  const data = {
    components: ['openshift_virt', 'patching', 'satellite'],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      aws: [],
      provision: [],
      satellite: []
    },
    component_options: { satellite: ['satellite_client_tools'] }
  };
  pruneInactiveComponentApps(data, { catalogs, orphanApps });

  assert.ok(
    data.components.includes('provision'),
    `expected provision group in components, got ${JSON.stringify(data.components)}`
  );
  assert.deepEqual(data.component_apps.provision, ['openshift_virt']);
  assert.ok(data.components.includes('patching'));
  assert.ok(data.components.includes('satellite'));
  // Top-level catalog id is represented via component_apps, not left as a stray component.
  assert.equal(data.components.includes('openshift_virt'), false);

  const selected = selectedComponentAppsFrom(data, { catalogs, orphanApps });
  assert.ok(
    selected.includes('openshift_virt'),
    `openshift_virt must remain in selected apps, got ${JSON.stringify(selected)}`
  );
  assert.ok(selected.includes('patching') || selected.includes('satellite'));
});

test('pruneInactiveComponentApps preserves UI-shaped provision selection', () => {
  const data = {
    components: ['provision', 'patching'],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      aws: [],
      provision: ['openshift_virt'],
      satellite: []
    },
    component_options: {}
  };
  pruneInactiveComponentApps(data, { catalogs, orphanApps });
  assert.deepEqual(data.component_apps.provision, ['openshift_virt']);
  assert.ok(data.components.includes('provision'));
  const selected = selectedComponentAppsFrom(data, { catalogs, orphanApps });
  assert.ok(selected.includes('openshift_virt'));
});

test('prune does not promote dual-use aap/grafana from components into openshift apps', () => {
  const fullCatalogs = {
    ...catalogs,
    openshift: [
      'aap', 'acs', 'acm', 'cert_manager', 'gitops', 'grafana', 'rhbk'
    ]
  };
  const data = {
    components: ['aap', 'openshift', 'grafana'],
    component_apps: {
      openshift: ['acm', 'acs', 'gitops', 'grafana', 'cert_manager'],
      rhel: [],
      patching: [],
      aws: [],
      provision: [],
      satellite: []
    }
  };
  pruneInactiveComponentApps(data, { catalogs: fullCatalogs, orphanApps });
  assert.deepEqual(
    data.component_apps.openshift,
    ['acm', 'acs', 'gitops', 'grafana', 'cert_manager']
  );
  assert.equal(data.component_apps.openshift.includes('aap'), false);
  const selected = selectedComponentAppsFrom(data, { catalogs: fullCatalogs, orphanApps });
  assert.equal(selected.length, 5);
});

test('prune still drops truly inactive group apps when group unchecked', () => {
  const data = {
    components: ['patching'],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      aws: [],
      provision: ['openshift_virt'],
      satellite: []
    }
  };
  pruneInactiveComponentApps(data, { catalogs, orphanApps });
  assert.deepEqual(data.component_apps.provision, []);
  assert.equal(data.components.includes('provision'), false);
  const selected = selectedComponentAppsFrom(data, { catalogs, orphanApps });
  assert.equal(selected.includes('openshift_virt'), false);
});
