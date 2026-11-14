import assert from 'node:assert/strict';
import test from 'node:test';
import { filterCatalogItems } from '../src/step4Catalog.mjs';
import {
  applyVisibleBulkSelection,
  bulkSelectionButtonLabels,
  bulkUnselectNeedsConfirm,
  isStep4CatalogItemSelected,
  setStep4CatalogItemSelected,
  visibleBulkActionCounts
} from '../src/step4BulkSelection.mjs';

function baseData(overrides = {}) {
  return {
    environment: 'dev',
    components: ['openshift'],
    component_apps: {
      openshift: ['grafana', 'acm', 'acs'],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    component_options: {
      openshift: ['oauth_rhbk']
    },
    component_config: {
      grafana: { hostname: 'grafana.apps.example' },
      acm: { channel: 'release-2.17' },
      acs: { central_hostname: 'central.apps.example' }
    },
    ...overrides
  };
}

const catalog = [
  { id: 'grafana', kind: 'app', platform: 'openshift', label: 'Grafana', category: 'Applications' },
  { id: 'acm', kind: 'app', platform: 'openshift', label: 'ACM Operator', category: 'Operators' },
  { id: 'acs', kind: 'app', platform: 'openshift', label: 'ACS Security', category: 'Operators' },
  { id: 'gitlab', kind: 'app', platform: 'openshift', label: 'GitLab', category: 'Applications' },
  { id: 'oauth_rhbk', kind: 'option', group: 'openshift', label: 'OAuth RHBK', category: 'OpenShift configuration' },
  { id: 'quay', kind: 'app', platform: 'openshift', label: 'Quay', category: 'Applications' }
];

test('Selected tab Unselect All only clears currently displayed selections', () => {
  const data = baseData();
  const selectedView = catalog.filter((item) => isStep4CatalogItemSelected(data, item));
  assert.equal(selectedView.length, 4); // grafana acm acs oauth_rhbk
  const visible = filterCatalogItems(selectedView, { search: 'acs' });
  assert.deepEqual(visible.map((i) => i.id), ['acs']);

  const result = applyVisibleBulkSelection(data, visible, 'unselect');
  assert.equal(result.changedCount, 1);
  assert.equal(isStep4CatalogItemSelected(result.data, { id: 'acs', kind: 'app', platform: 'openshift' }), false);
  assert.equal(isStep4CatalogItemSelected(result.data, { id: 'grafana', kind: 'app', platform: 'openshift' }), true);
  assert.equal(isStep4CatalogItemSelected(result.data, { id: 'acm', kind: 'app', platform: 'openshift' }), true);
  assert.equal(isStep4CatalogItemSelected(result.data, { id: 'oauth_rhbk', kind: 'option', group: 'openshift' }), true);
  // Config preserved for reselect
  assert.equal(result.data.component_config.acs.central_hostname, 'central.apps.example');
});

test('All Components Select All only adds currently displayed components', () => {
  const data = baseData({
    component_apps: { openshift: [], rhel: [], patching: [], satellite: [], aws: [], provision: [] },
    component_options: { openshift: [] }
  });
  const visible = filterCatalogItems(catalog, { search: 'git' });
  assert.deepEqual(visible.map((i) => i.id), ['gitlab']);
  const result = applyVisibleBulkSelection(data, visible, 'select');
  assert.equal(result.changedCount, 1);
  assert.ok(result.data.component_apps.openshift.includes('grafana') === false);
  assert.ok(result.data.component_apps.openshift.includes('gitlab'));
  assert.equal(result.data.component_apps.openshift.includes('quay'), false);
});

test('search filter: Select Visible / Unselect Visible labels', () => {
  assert.deepEqual(
    bulkSelectionButtonLabels({ searchActive: true, selectCount: 2, unselectCount: 1 }),
    { select: 'Select Visible (2)', unselect: 'Unselect Visible (1)' }
  );
  assert.deepEqual(
    bulkSelectionButtonLabels({ searchActive: false, selectCount: 4, unselectCount: 4 }),
    { select: 'Select All (4)', unselect: 'Unselect All (4)' }
  );
});

test('empty visible list disables both bulk actions', () => {
  const counts = visibleBulkActionCounts(baseData(), []);
  assert.equal(counts.canSelect, false);
  assert.equal(counts.canUnselect, false);
  assert.equal(counts.visibleCount, 0);
});

test('buttons disabled when they would make no changes', () => {
  const data = baseData();
  const selected = catalog.filter((item) => isStep4CatalogItemSelected(data, item));
  const countsSelected = visibleBulkActionCounts(data, selected);
  assert.equal(countsSelected.canSelect, false);
  assert.equal(countsSelected.canUnselect, true);

  const unselectedOnly = catalog.filter((item) => !isStep4CatalogItemSelected(data, item));
  const countsUnselected = visibleBulkActionCounts(data, unselectedOnly);
  assert.equal(countsUnselected.canSelect, true);
  assert.equal(countsUnselected.canUnselect, false);
});

test('deselected config is restored on reselect', () => {
  let data = baseData();
  const item = { id: 'grafana', kind: 'app', platform: 'openshift', label: 'Grafana' };
  let memory = {};
  ({ data, optionMemory: memory } = setStep4CatalogItemSelected(data, item, false, { optionMemory: memory }));
  assert.equal(isStep4CatalogItemSelected(data, item), false);
  assert.equal(data.component_config.grafana.hostname, 'grafana.apps.example');
  ({ data } = setStep4CatalogItemSelected(data, item, true, { optionMemory: memory }));
  assert.equal(isStep4CatalogItemSelected(data, item), true);
  assert.equal(data.component_config.grafana.hostname, 'grafana.apps.example');
});

test('bulk unselect needs inline confirm only for multiple components', () => {
  assert.equal(bulkUnselectNeedsConfirm(1), false);
  assert.equal(bulkUnselectNeedsConfirm(0), false);
  assert.equal(bulkUnselectNeedsConfirm(2), true);
  assert.equal(bulkUnselectNeedsConfirm(27), true);
});

test('All Components category filter still only affects visible rows', () => {
  const data = baseData({
    component_apps: { openshift: [], rhel: [], patching: [], satellite: [], aws: [], provision: [] },
    component_options: {}
  });
  const visible = filterCatalogItems(catalog, { category: 'Operators' });
  assert.deepEqual(visible.map((i) => i.id).sort(), ['acm', 'acs']);
  const result = applyVisibleBulkSelection(data, visible, 'select');
  assert.deepEqual([...result.data.component_apps.openshift].sort(), ['acm', 'acs']);
  assert.equal(result.data.component_apps.openshift.includes('grafana'), false);
});

test('hidden filtered-out components are never modified', () => {
  const data = baseData();
  const visible = filterCatalogItems(catalog, { search: 'zzz-no-match' });
  assert.equal(visible.length, 0);
  const result = applyVisibleBulkSelection(data, visible, 'unselect');
  assert.equal(result.changedCount, 0);
  assert.deepEqual(result.data.component_apps.openshift.sort(), ['acm', 'acs', 'grafana']);
});
