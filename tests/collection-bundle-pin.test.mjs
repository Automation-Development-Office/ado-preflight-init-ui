import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadPinnedCollections,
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
});

test('host collections/ matches the pin (no stale 3.5.0)', () => {
  const result = verifyPinnedCollectionArchives(root);
  assert.equal(result.ok, true, result.problems.join('\n'));
  const utilities = result.checked.find((c) => c.name === 'infra.aap_utilities');
  assert.deepEqual(utilities.archives, ['infra-aap_utilities-4.0.0.tar.gz']);
});

test('buildable and fetch scripts reference the pin', () => {
  const buildable = readFileSync(path.join(root, 'scripts/check-source-buildable.sh'), 'utf8');
  assert.match(buildable, /verify-bundled-collections/);
  const fetch = readFileSync(path.join(root, 'scripts/fetch-pinned-collections.sh'), 'utf8');
  assert.match(fetch, /ansible-galaxy collection download/);
  assert.match(fetch, /pinned-versions\.json/);
  assert.doesNotMatch(fetch, /^[^#]*\bgit add\b/m);
  const containerfile = readFileSync(path.join(root, 'Containerfile'), 'utf8');
  assert.match(containerfile, /ADO_COLLECTIONS_DIR=\/opt\/ado-collections node scripts\/verify-bundled-collections\.mjs/);
  const restart = readFileSync(path.join(root, 'restart_pod.sh'), 'utf8');
  assert.match(restart, /verify-bundled-collections\.mjs/);
});
