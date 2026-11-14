import test from 'node:test';
import assert from 'node:assert/strict';
import {
  platformDependentSelections,
  platformHasDependencies
} from '../src/platformDependencies.mjs';

test('empty platform has no dependencies', () => {
  const data = { components: ['openshift'], component_apps: { openshift: [] }, component_options: {} };
  assert.equal(platformHasDependencies(data, 'openshift'), false);
  assert.deepEqual(platformDependentSelections(data, 'openshift').items, []);
});

test('lists apps and options with readable labels', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: ['grafana', 'rhbk'] },
    component_options: { openshift: ['admin_htpasswd', 'storage_class'] }
  };
  const deps = platformDependentSelections(data, 'openshift', (id) => ({
    grafana: 'Grafana',
    rhbk: 'RHBK / Keycloak',
    admin_htpasswd: 'Admin HTPasswd',
    storage_class: 'Storage class'
  }[id] || id));
  assert.equal(deps.platformLabel, 'OpenShift');
  assert.equal(deps.items.length, 4);
  assert.ok(deps.items.some((item) => item.label === 'Grafana'));
  assert.ok(deps.items.some((item) => item.label === 'Admin HTPasswd'));
  assert.equal(platformHasDependencies(data, 'openshift'), true);
});

test('options alone still block deselection', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['console_banner'] }
  };
  assert.equal(platformHasDependencies(data, 'openshift'), true);
});
