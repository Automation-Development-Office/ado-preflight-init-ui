#!/usr/bin/env node
/**
 * Sync sha256 pins for local_rebuild collections from on-disk archives.
 * Does not fetch Galaxy artifacts, rebuild collections, or restart pods.
 *
 * Use after an authorized local ADO collection rebuild so pin validation
 * matches the artifact that will be baked — ansible-galaxy builds are not
 * bit-reproducible even when payload content is identical.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  syncLocalCollectionPinDigests,
  verifyPinnedCollectionArchives
} from '../src/collectionBundlePin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const names = process.argv.slice(2).filter((a) => !a.startsWith('-'));

const result = syncLocalCollectionPinDigests(root, names.length ? { names } : {});
if (result.problems.length) {
  console.error('Local collection pin sync FAILED:');
  result.problems.forEach((p) => console.error(`  - ${p}`));
  process.exit(1);
}
if (!result.updated.length) {
  console.error('No local_rebuild pins to sync. Mark the collection with local_rebuild: true in pinned-versions.json.');
  process.exit(1);
}

for (const row of result.updated) {
  const flag = row.changed ? 'updated' : 'unchanged';
  console.log(`${flag} ${row.name} ${row.filename} sha256=${row.sha256}`);
}

const verify = verifyPinnedCollectionArchives(root);
if (!verify.ok) {
  console.error('Pin verification still failing after sync:');
  verify.problems.forEach((p) => console.error(`  - ${p}`));
  process.exit(1);
}
console.log('Local collection pins synced and verified.');
