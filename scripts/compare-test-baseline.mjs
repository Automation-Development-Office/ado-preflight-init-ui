#!/usr/bin/env node
/**
 * Run the unit suite and compare its failures with the recorded baseline BY IDENTITY.
 *
 *   node scripts/compare-test-baseline.mjs            run the suite, compare, exit 1 on a NEW failure
 *   node scripts/compare-test-baseline.mjs --tap f    compare an existing TAP file instead of running
 *   node scripts/compare-test-baseline.mjs --update   rewrite the baseline from this run
 *
 * The baseline is tests/baseline/known-failures.json (documented in
 * docs/testing/test-failure-baseline.md). Existing tests are never edited to pass.
 * `--update` keeps each recorded cause; a failure it has not seen gets "not investigated".
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareFailures, parseTapFailures } from './lib/testBaseline.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = path.join(root, 'tests', 'baseline', 'known-failures.json');
const args = process.argv.slice(2);
const tapIndex = args.indexOf('--tap');

let tap;
if (tapIndex !== -1) {
  tap = fs.readFileSync(args[tapIndex + 1], 'utf8');
} else {
  const files = fs.readdirSync(path.join(root, 'tests')).filter((name) => name.endsWith('.test.mjs')).sort().map((name) => path.join('tests', name));
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  tap = run.stdout;
}

const current = parseTapFailures(tap);
const summary = String(tap).match(/^# tests (\d+)[\s\S]*?^# pass (\d+)[\s\S]*?^# fail (\d+)/m);
const baseline = fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) : { failures: [] };

if (args.includes('--update')) {
  const known = new Map(baseline.failures.map((item) => [item.id, item]));
  const failures = current
    .map((item) => ({ id: item.id, file: item.file, name: item.name, cause: known.get(item.id)?.cause || 'not investigated' }))
    .sort((a, b) => a.id.localeCompare(b.id));
  fs.writeFileSync(baselinePath, `${JSON.stringify({
    description: 'Tests that already failed before the AutoShift work. Compared by identity (file::name), not by count.',
    node: process.version,
    count: failures.length,
    failures
  }, null, 2)}\n`);
  console.log(`Baseline written: ${failures.length} failures.`);
  process.exit(0);
}

const result = compareFailures(baseline.failures.map((item) => item.id), current.map((item) => item.id));
if (summary) console.log(`Suite: ${summary[1]} tests, ${summary[2]} passed, ${summary[3]} failed.`);
console.log(`Baseline: ${baseline.failures.length} known failures. Now failing: ${current.length}.`);
console.log(`Unchanged: ${result.unchanged.length}`);
if (result.fixed.length) {
  console.log(`\nFixed since the baseline (${result.fixed.length}). Run with --update to record it:`);
  result.fixed.forEach((id) => console.log(`  + ${id}`));
}
if (result.newFailures.length) {
  console.log(`\nNEW failures (${result.newFailures.length}):`);
  result.newFailures.forEach((id) => {
    const detail = current.find((item) => item.id === id);
    console.log(`  - ${id}${detail?.error ? `\n      ${detail.error}` : ''}`);
  });
  process.exit(1);
}
console.log('\nNo new failures.');
