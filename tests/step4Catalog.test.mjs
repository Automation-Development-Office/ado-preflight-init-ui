import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STEP4_CATEGORIES,
  OPENSHIFT_CONFIG_OPTIONS,
  STEP4_EXCLUDED_TABS,
  PLATFORM_GROUP_ITEMS,
  categoryForComponent,
  filterCatalogItems
} from '../src/step4Catalog.mjs';

test('OpenShift configuration options are catalogued separately from API connection', () => {
  assert.ok(OPENSHIFT_CONFIG_OPTIONS.includes('admin_htpasswd'));
  assert.ok(OPENSHIFT_CONFIG_OPTIONS.includes('oauth_rhbk'));
  assert.ok(OPENSHIFT_CONFIG_OPTIONS.includes('update_default_ingress'));
  assert.equal(categoryForComponent('admin_htpasswd'), 'OpenShift configuration');
  assert.equal(categoryForComponent('grafana'), 'Applications');
  assert.equal(categoryForComponent('acm'), 'Operators');
  assert.equal(categoryForComponent('aap'), 'Operators');
});

test('openshift shell is excluded from config tabs; aap remains a real component category', () => {
  assert.ok(STEP4_EXCLUDED_TABS.has('openshift'));
  assert.ok(STEP4_EXCLUDED_TABS.has('all'));
  assert.equal(STEP4_EXCLUDED_TABS.has('aap'), false);
  assert.ok(PLATFORM_GROUP_ITEMS.includes('rhel'));
});

test('filterCatalogItems never drops items based on selection — search and category only', () => {
  const items = [
    { id: 'acm', label: 'Advanced Cluster Management', category: 'Operators' },
    { id: 'grafana', label: 'Grafana', category: 'Applications' },
    { id: 'admin_htpasswd', label: 'Admin HTPasswd', category: 'OpenShift configuration' }
  ];
  assert.equal(filterCatalogItems(items, { search: 'graf' }).map(i => i.id).join(','), 'grafana');
  assert.equal(filterCatalogItems(items, { category: 'Operators' }).map(i => i.id).join(','), 'acm');
  assert.equal(filterCatalogItems(items, { search: '', category: 'All' }).length, 3);
  assert.equal(filterCatalogItems(items, { search: 'zzz' }).length, 0);
});

test('STEP4_CATEGORIES covers every mapped category', () => {
  const mapped = ['acm', 'grafana', 'admin_htpasswd', 'idm', 'patching', 'ec2_ami_copy', 'openshift_virt', 'unknown_xyz']
    .map(categoryForComponent);
  mapped.forEach(category => {
    assert.ok(STEP4_CATEGORIES.includes(category) || category === 'Other', category);
  });
});
