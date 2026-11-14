import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NFS_VERSION_AUTO,
  NFS_VERSION_OPTIONS,
  labelForNfsVersion,
  normalizeNfsVersion,
  nfsVersionConflictsWithStorageClass,
  nfsVersionMountOptions,
  nfsVersionStorageClassConflictMessage
} from '../src/nfsVersionOptions.mjs';

test('dropdown includes Auto and common NFS versions', () => {
  const values = NFS_VERSION_OPTIONS.map((o) => o.value);
  assert.deepEqual(values, [NFS_VERSION_AUTO, '3', '4.0', '4.1', '4.2']);
});

test('normalize preserves known values and maps aliases', () => {
  assert.equal(normalizeNfsVersion('3'), '3');
  assert.equal(normalizeNfsVersion('4.1'), '4.1');
  assert.equal(normalizeNfsVersion('auto'), NFS_VERSION_AUTO);
  assert.equal(normalizeNfsVersion('NFS v3'), '3');
  assert.equal(normalizeNfsVersion('nfsvers=4.1'), '4.1');
  assert.equal(normalizeNfsVersion('4'), '4.0');
  assert.equal(normalizeNfsVersion(''), '4.1');
  assert.equal(normalizeNfsVersion('weird-custom'), 'weird-custom');
});

test('Auto omits nfsvers mount option; others map correctly', () => {
  assert.deepEqual(nfsVersionMountOptions('auto'), []);
  assert.deepEqual(nfsVersionMountOptions('3'), ['nfsvers=3']);
  assert.deepEqual(nfsVersionMountOptions('4.1'), ['nfsvers=4.1']);
});

test('conflict detection compares nfsvers only', () => {
  assert.equal(
    nfsVersionConflictsWithStorageClass('3', ['nfsvers=4.1']),
    true
  );
  assert.equal(
    nfsVersionConflictsWithStorageClass('4.1', ['nfsvers=4.1', 'hard']),
    false
  );
  assert.equal(
    nfsVersionConflictsWithStorageClass('auto', []),
    false
  );
  assert.equal(
    nfsVersionConflictsWithStorageClass('auto', ['nfsvers=4.1']),
    true
  );
});

test('conflict message recommends a new StorageClass name', () => {
  const msg = nfsVersionStorageClassConflictMessage({
    storageClassName: 'nfs-csi',
    nfsVersion: '3',
    existingMountOptions: ['nfsvers=4.1']
  });
  assert.match(msg, /nfs-csi/);
  assert.match(msg, /nfs-csi-v3/);
  assert.match(msg, /will not change mountOptions/i);
  assert.equal(labelForNfsVersion('3'), 'NFS v3');
});
