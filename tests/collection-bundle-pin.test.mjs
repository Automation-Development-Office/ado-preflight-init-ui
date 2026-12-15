import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isLocalRebuildPin,
  loadPinnedCollections,
  sha256File,
  syncLocalCollectionPinDigests,
  verifyPinnedCollectionArchives
} from '../src/collectionBundlePin.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('pinned-versions.json is the committed 4.0.0 contract', () => {
  const pins = loadPinnedCollections(root);
  const utilities = pins.find((p) => p.name === 'infra.aap_utilities');
  assert.ok(utilities);
  assert.equal(utilities.version, '4.0.0');
  assert.equal(utilities.filename, 'infra-aap_utilities-4.0.0.tar.gz');
  assert.match(utilities.sha256, /^[0-9a-f]{64}$/);
  assert.equal(utilities.required, true);
  assert.equal(isLocalRebuildPin(utilities), false);
});

test('ADO pin is local_rebuild and host collections/ matches pins', () => {
  const pins = loadPinnedCollections(root);
  const ado = pins.find((p) => p.name === 'infra.automation_development_office');
  assert.ok(ado);
  assert.equal(ado.local_rebuild, true);
  assert.equal(isLocalRebuildPin(ado), true);
  const result = verifyPinnedCollectionArchives(root);
  assert.equal(result.ok, true, result.problems.join('\n'));
  const utilities = result.checked.find((c) => c.name === 'infra.aap_utilities');
  assert.deepEqual(utilities.archives, ['infra-aap_utilities-4.0.0.tar.gz']);
  const adoChecked = result.checked.find((c) => c.name === 'infra.automation_development_office');
  assert.equal(adoChecked.sha256Actual, ado.sha256);
});

test('syncLocalCollectionPinDigests updates only local_rebuild pins', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'ado-pin-sync-'));
  try {
    const collectionsDir = path.join(tmp, 'collections');
    mkdirSync(collectionsDir, { recursive: true });
    const localName = 'local-demo-1.0.0.tar.gz';
    const remoteName = 'remote-demo-1.0.0.tar.gz';
    writeFileSync(path.join(collectionsDir, localName), 'local-artifact-v2\n');
    writeFileSync(path.join(collectionsDir, remoteName), 'remote-artifact\n');
    const pinDoc = {
      collections: [
        {
          name: 'demo.local',
          prefix: 'local-demo',
          version: '1.0.0',
          filename: localName,
          sha256: '0'.repeat(64),
          required: true,
          local_rebuild: true
        },
        {
          name: 'demo.remote',
          prefix: 'remote-demo',
          version: '1.0.0',
          filename: remoteName,
          sha256: sha256File(path.join(collectionsDir, remoteName)),
          required: true
        }
      ]
    };
    writeFileSync(path.join(collectionsDir, 'pinned-versions.json'), `${JSON.stringify(pinDoc, null, 2)}\n`);
    writeFileSync(
      path.join(collectionsDir, 'resolved-dependencies.json'),
      `${JSON.stringify({ collections: pinDoc.collections.map(({ name, version, filename, sha256 }) => ({ name, version, filename, sha256 })) }, null, 2)}\n`
    );

    const before = verifyPinnedCollectionArchives(tmp);
    assert.equal(before.ok, false);
    assert.match(before.problems.join('\n'), /local rebuild pin/);

    const sync = syncLocalCollectionPinDigests(tmp);
    assert.equal(sync.problems.length, 0);
    assert.equal(sync.updated.length, 1);
    assert.equal(sync.updated[0].name, 'demo.local');
    assert.equal(sync.updated[0].sha256, sha256File(path.join(collectionsDir, localName)));

    const afterPins = JSON.parse(readFileSync(path.join(collectionsDir, 'pinned-versions.json'), 'utf8'));
    const remotePin = afterPins.collections.find((c) => c.name === 'demo.remote');
    assert.equal(remotePin.sha256, pinDoc.collections[1].sha256);
    assert.equal(verifyPinnedCollectionArchives(tmp).ok, true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildable and fetch scripts reference the pin', () => {
  const buildable = readFileSync(path.join(root, 'scripts/check-source-buildable.sh'), 'utf8');
  assert.match(buildable, /verify-bundled-collections/);
  assert.match(buildable, /sync-local-collection-pins/);
  const fetch = readFileSync(path.join(root, 'scripts/fetch-pinned-collections.sh'), 'utf8');
  assert.match(fetch, /ansible-galaxy collection download/);
  assert.match(fetch, /pinned-versions\.json/);
  assert.doesNotMatch(fetch, /^[^#]*\bgit add\b/m);
  const containerfile = readFileSync(path.join(root, 'Containerfile'), 'utf8');
  assert.match(containerfile, /ADO_COLLECTIONS_DIR=\/opt\/ado-collections node scripts\/verify-bundled-collections\.mjs/);
  const restart = readFileSync(path.join(root, 'restart_pod.sh'), 'utf8');
  assert.match(restart, /verify-bundled-collections\.mjs/);
  assert.match(restart, /sync-local-collection-pins/);
  const rebuild = readFileSync(path.join(root, 'scripts/rebuild-local-ado-collection.sh'), 'utf8');
  assert.match(rebuild, /sync-local-collection-pins\.mjs/);
  assert.match(rebuild, /Do not run fetch-pinned-collections\.sh/);
  assert.doesNotMatch(rebuild, /^\s*\.\/scripts\/fetch-pinned-collections\.sh/m);
});
