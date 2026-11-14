import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStorageClassOptions,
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
    { name: 'synology-iscsi-storage', provisioner: 'csi.san.synology.com' }
  ];
  assert.equal(
    resolvePostgresStorageClassAfterLookup({ current: '', classes }),
    'synology-iscsi-storage'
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

test('field hint describes one control and refresh', () => {
  assert.match(
    storageClassFieldHint({ classCount: 2, openshiftLookupReady: true, hasCurrent: true }),
    /current selection is always visible/i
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

test('App uses a single Storage Class control without a second select', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const path = await import('node:path');
  const appPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/App.jsx');
  const source = await readFile(appPath, 'utf8');
  const start = source.indexOf('const renderStorageClassField');
  assert.ok(start > 0, 'renderStorageClassField must exist');
  const end = source.indexOf('const renderTextAreaField', start);
  assert.ok(end > start, 'renderStorageClassField block must end before renderTextAreaField');
  const block = source.slice(start, end);
  assert.match(block, /Refresh/);
  assert.match(block, /datalist/);
  assert.match(block, /buildStorageClassOptions/);
  assert.doesNotMatch(block, /Select a storage class/);
  assert.doesNotMatch(block, /<select[\s\S]*storage class/i);
  assert.doesNotMatch(block, /Look up/);
  assert.doesNotMatch(block, /Looking up/);
  // One TextInput for the value — no second text field for the same setting.
  assert.equal((block.match(/<TextInput/g) || []).length, 1);
});
