import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStorageClassOptions,
  filterVisibleStorageClassOptions,
  labelForStorageClassOption,
  resolvePostgresStorageClassAfterLookup,
  resolveStorageClassAfterLookup,
  storageClassFieldHint
} from '../src/storageClassFieldOptions.mjs';

test('options always include the current selection even when undiscovered', () => {
  const options = buildStorageClassOptions({
    current: 'nfs-csi',
    classes: [
      { name: 'gp3-csi', default: true },
      { name: 'thin' }
    ]
  });
  assert.deepEqual(
    options.map((o) => o.name),
    ['gp3-csi', 'thin', 'nfs-csi']
  );
  const selected = options.find((o) => o.name === 'nfs-csi');
  assert.equal(selected.source, 'current');
  assert.equal(labelForStorageClassOption(selected), 'nfs-csi (selected)');
  assert.equal(
    labelForStorageClassOption(options.find((o) => o.name === 'gp3-csi')),
    'gp3-csi (cluster default)'
  );
});

test('three discovered classes with nfs-csi selected still lists every class', () => {
  const options = buildStorageClassOptions({
    current: 'nfs-csi',
    classes: [
      { name: 'nfs-csi', default: true },
      { name: 'seaweedfs-rwx', default: false },
      { name: 'example-iscsi-storage', default: false }
    ]
  });
  assert.deepEqual(
    options.map((o) => o.name),
    ['nfs-csi', 'seaweedfs-rwx', 'example-iscsi-storage']
  );
  assert.equal(options.find((o) => o.name === 'nfs-csi').default, true);
  // Opening the menu with an empty filter must not hide non-default classes.
  const visible = filterVisibleStorageClassOptions(options, '');
  assert.equal(visible.length, 3);
  assert.deepEqual(
    visible.map((o) => o.name),
    ['nfs-csi', 'seaweedfs-rwx', 'example-iscsi-storage']
  );
});

test('typeahead filter only applies when the operator types', () => {
  const options = buildStorageClassOptions({
    current: 'nfs-csi',
    classes: [
      { name: 'nfs-csi', default: true },
      { name: 'seaweedfs-rwx' },
      { name: 'example-iscsi-storage' }
    ]
  });
  assert.deepEqual(
    filterVisibleStorageClassOptions(options, 'nfs-csi').map((o) => o.name),
    ['nfs-csi']
  );
  assert.deepEqual(
    filterVisibleStorageClassOptions(options, 'iscsi').map((o) => o.name),
    ['example-iscsi-storage']
  );
  assert.deepEqual(
    filterVisibleStorageClassOptions(options, '   ').map((o) => o.name),
    ['nfs-csi', 'seaweedfs-rwx', 'example-iscsi-storage']
  );
});

test('options keep nfs-csi selected when it is also discovered', () => {
  const options = buildStorageClassOptions({
    current: 'nfs-csi',
    classes: [
      { name: 'nfs-csi', default: false },
      { name: 'thin-csi' }
    ]
  });
  assert.equal(options.filter((o) => o.name === 'nfs-csi').length, 1);
  assert.deepEqual(
    options.map((o) => o.name),
    ['nfs-csi', 'thin-csi']
  );
});

test('refresh preserves a configured value and only fills blanks', () => {
  assert.equal(
    resolveStorageClassAfterLookup({
      current: 'nfs-csi',
      classes: [{ name: 'gp3-csi', default: true }, { name: 'thin' }]
    }),
    'nfs-csi'
  );
  assert.equal(
    resolveStorageClassAfterLookup({
      current: '',
      classes: [{ name: 'thin' }, { name: 'gp3-csi', default: true }]
    }),
    'gp3-csi'
  );
  assert.equal(
    resolveStorageClassAfterLookup({
      current: '   ',
      classes: [{ name: 'thin' }]
    }),
    'thin'
  );
  assert.equal(
    resolveStorageClassAfterLookup({ current: '', classes: [] }),
    ''
  );
});

test('blank and null class lists are safe', () => {
  assert.deepEqual(buildStorageClassOptions({ current: 'nfs-csi', classes: null }), [
    { name: 'nfs-csi', default: false, source: 'current' }
  ]);
  assert.deepEqual(buildStorageClassOptions({ current: '', classes: undefined }), []);
  assert.deepEqual(buildStorageClassOptions({ current: '', classes: [null, { name: '' }] }), []);
});

test('postgres refresh prefers block SC when empty; never overrides', () => {
  const classes = [
    { name: 'nfs-csi', provisioner: 'nfs.csi.k8s.io', default: true },
    { name: 'example-iscsi-storage', provisioner: 'csi.example-iscsi.example.com' }
  ];
  assert.equal(
    resolvePostgresStorageClassAfterLookup({ current: '', classes }),
    'example-iscsi-storage'
  );
  assert.equal(
    resolvePostgresStorageClassAfterLookup({ current: 'nfs-csi', classes }),
    'nfs-csi'
  );
  assert.equal(
    resolvePostgresStorageClassAfterLookup({
      current: '',
      classes: [{ name: 'nfs-csi', provisioner: 'nfs.csi.k8s.io', default: true }]
    }),
    ''
  );
});

test('field hint describes full list on open and typing to filter', () => {
  assert.match(
    storageClassFieldHint({ classCount: 3, openshiftLookupReady: true, hasCurrent: true }),
    /Opening the list shows every discovered class/i
  );
  assert.match(
    storageClassFieldHint({ classCount: 0, openshiftLookupReady: true, hasCurrent: true }),
    /Refresh/
  );
  assert.match(
    storageClassFieldHint({ classCount: 0, openshiftLookupReady: false, hasCurrent: false }),
    /API host and token/
  );
});

test('App uses StorageClassSelect typeahead instead of datalist filtering', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const path = await import('node:path');
  const root = path.dirname(fileURLToPath(import.meta.url));
  const appPath = path.join(root, '../src/App.jsx');
  const selectPath = path.join(root, '../src/StorageClassSelect.jsx');
  const source = await readFile(appPath, 'utf8');
  const selectSource = await readFile(selectPath, 'utf8');
  const start = source.indexOf('const renderStorageClassField');
  assert.ok(start > 0, 'renderStorageClassField must exist');
  const end = source.indexOf('const renderTextAreaField', start);
  assert.ok(end > start, 'renderStorageClassField block must end before renderTextAreaField');
  const block = source.slice(start, end);
  assert.match(block, /Refresh/);
  assert.match(block, /StorageClassSelect/);
  assert.doesNotMatch(block, /datalist/);
  assert.doesNotMatch(block, /Select a storage class/);
  assert.doesNotMatch(block, /<select[\s\S]*storage class/i);
  assert.doesNotMatch(block, /Look up/);
  assert.doesNotMatch(block, /Looking up/);
  // Virt storage class also uses the shared typeahead (not datalist suggest).
  assert.match(source, /id="component_config\.openshift_virt\.storage_class"/);
  assert.match(selectSource, /filterVisibleStorageClassOptions/);
  assert.match(selectSource, /setFilterText\(''\)/);
  assert.match(selectSource, /storage-class-select-menu/);
  assert.match(selectSource, /createPortal/);
  assert.match(selectSource, /minWidth: '12rem'/);
  assert.match(block, /span=\{span\}/);
  assert.doesNotMatch(selectSource, /<datalist/);
});
