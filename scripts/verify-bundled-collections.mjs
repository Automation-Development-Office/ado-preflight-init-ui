#!/usr/bin/env node
/**
 * Host packaging gate: pinned collection tarballs must match collections/pinned-versions.json.
 * Does not fetch, commit, or rebuild images.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyPinnedCollectionArchives } from '../src/collectionBundlePin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = verifyPinnedCollectionArchives(root);
if (!result.ok) {
  console.error('Bundled collection pin check FAILED:');
  result.problems.forEach((p) => console.error(`  - ${p}`));
  process.exit(1);
}
result.checked.forEach((row) => {
  console.log(`OK ${row.name} ${row.version} (${row.filename})`);
});
console.log('Bundled collection pins verified.');
