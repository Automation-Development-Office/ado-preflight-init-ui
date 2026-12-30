import test from 'node:test';
import assert from 'node:assert/strict';

import { discoverGitalyStorage, gitalyStorageCheck } from '../src/gitlabGitalyStorage.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';

const nfs = { name: 'shared', default: true, provisioner: 'nfs.csi.k8s.io' };
const block = { name: 'block', default: false, provisioner: 'rbd.csi.ceph.com' };
const readiness = (id, config, gitalyStorage) => componentReadiness(id,
  { components: [id], component_config: { [id]: config } },
  { selected: true, helpers: { gitlabDiscovery: { gitalyStorage } } });

test('discovery reads classes and the existing Gitaly class', async () => {
  const bodies = {
    storageclasses: { items: [nfs, block] },
    'repo-data-gitlab-gitaly-0': { spec: { storageClassName: 'block' } },
    gitlab: { spec: { chart: { values: { global: { storageClass: 'recorded' } } } } }
  };
  const get = async path => {
    const body = bodies[path.split('/').pop()];
    return body ? { ok: true, body } : { ok: false, status: 404 };
  };
  const parseClasses = body => body.items;
  assert.deepEqual(await discoverGitalyStorage({ get, parseClasses }), { classes: [nfs, block], existing: 'block' });
  assert.equal((await discoverGitalyStorage({ get, parseClasses, installed: true })).existing, 'recorded');
  delete bodies.storageclasses;
  assert.equal(await discoverGitalyStorage({ get, parseClasses }), null);
});

test('NFS is flagged for Gitaly only', () => {
  const found = { classes: [nfs, block], existing: '' };
  assert.match(gitalyStorageCheck({}, found).warning, /cluster default storage class shared uses NFS.*such as block/);
  assert.match(gitalyStorageCheck({}, { classes: [nfs] }).warning, /no other storage class/);
  assert.deepEqual(gitalyStorageCheck({ storage: 'block' }, found), { storageClass: 'block', existing: '', incompatible: ['shared'], warning: '' });
  assert.equal(gitalyStorageCheck({ storage: 'shared' }, null).warning, '');
  assert.equal(readiness('gitlab', { root_password: 'x' }, found).label, 'Gitaly storage unsupported');
  assert.equal(readiness('gitlab', { root_password: 'x', storage: 'block', postgres_storage: 'shared', redis_storage_class: 'shared' }, found).label, 'Ready for discovery');
  assert.equal(readiness('gitlab', { operator_only: true }, found).label, 'Ready for operator install');
  assert.deepEqual(readiness('grafana', { storage: 'shared' }, found), readiness('grafana', { storage: 'shared' }, null));
});

test('an existing Gitaly volume keeps its class', () => {
  const found = { classes: [nfs, block], existing: 'block' };
  assert.equal(gitalyStorageCheck({}, found).warning, '');
  assert.match(gitalyStorageCheck({ storage: 'shared' }, found).warning, /existing Gitaly volume uses block/);
  assert.match(gitalyStorageCheck({}, { ...found, existing: 'shared' }).warning, /manual migration/);
});

test('Allow NFS for Gitaly clears only the NFS issue', () => {
  const found = { classes: [nfs, block], existing: '' };
  const ready = { root_password: 'x', chart_version: '10.7.0', object_storage_endpoint: 'https://s3.example.test',
    object_storage_access_key: 'a', object_storage_secret_key: 's' };
  for (const off of [undefined, false, 'false', '']) {
    assert.equal(readiness('gitlab', { ...ready, allow_unsupported_nfs: off }, found).label, 'Gitaly storage unsupported');
  }
  const allowed = { ...ready, allow_unsupported_nfs: true };
  for (const storage of ['', 'shared']) {
    assert.equal(gitalyStorageCheck({ ...allowed, storage }, found).warning, '');
    assert.equal(readiness('gitlab', { ...allowed, storage }, found).label, 'Ready for GitLab install');
  }
  assert.equal(gitalyStorageCheck(allowed, { ...found, existing: 'shared' }).warning, '');
  assert.match(gitalyStorageCheck({ ...allowed, storage: 'shared' }, { ...found, existing: 'block' }).warning, /existing Gitaly volume uses block/);
  assert.notEqual(readiness('gitlab', { ...allowed, object_storage_endpoint: '' }, found).status, 'ready');
  assert.notEqual(readiness('gitlab', { ...allowed, root_password: '' }, found).status, 'ready');
  assert.notEqual(readiness('gitlab', { ...allowed, tls_mode: 'manual' }, found).status, 'ready');
});
