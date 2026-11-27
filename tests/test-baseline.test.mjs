import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { compareFailures, parseTapFailures } from '../scripts/lib/testBaseline.mjs';

const SAMPLE_TAP = `TAP version 13
# Subtest: a.test.mjs top-level passes
ok 1 - passes
  ---
  duration_ms: 1
  ...
# Subtest: fails on its own
not ok 2 - fails on its own
  ---
  duration_ms: 1
  type: 'test'
  location: '/repo/tests/a.test.mjs:10:1'
  failureType: 'testCodeFailure'
  error: |-
    Expected values to be strictly equal:
  code: 'ERR_ASSERTION'
  ...
# Subtest: suite
    # Subtest: child fails
    not ok 1 - child fails
      ---
      location: '/repo/tests/b.test.mjs:30:3'
      failureType: 'testCodeFailure'
      error: 'boom'
      ...
    # Subtest: child passes
    ok 2 - child passes
not ok 3 - suite
  ---
  location: '/repo/tests/b.test.mjs:25:1'
  failureType: 'subtestsFailed'
  error: '1 subtest failed'
  ...
1..3
# tests 3
# pass 1
# fail 2
`;

test('the TAP parser returns leaf failures by file and name, not by line number', () => {
  const failures = parseTapFailures(SAMPLE_TAP);
  assert.deepEqual(failures.map((item) => item.id), [
    'a.test.mjs::fails on its own',
    'b.test.mjs::suite > child fails'
  ]);
});

test('a parent that failed only because a child failed is not counted twice', () => {
  const failures = parseTapFailures(SAMPLE_TAP);
  assert.ok(!failures.some((item) => item.id === 'b.test.mjs::suite'));
});

test('identical counts with different names are reported as new and fixed, not as equal', () => {
  const result = compareFailures(['a::one', 'a::two'], ['a::one', 'a::three']);
  assert.deepEqual(result.newFailures, ['a::three']);
  assert.deepEqual(result.fixed, ['a::two']);
  assert.deepEqual(result.unchanged, ['a::one']);
});

test('the same failures compare as unchanged', () => {
  const result = compareFailures(['a::one'], ['a::one']);
  assert.deepEqual(result, { newFailures: [], fixed: [], unchanged: ['a::one'] });
});

test('the recorded baseline is well formed: unique identities, a cause for each, count matches', () => {
  const baseline = JSON.parse(fs.readFileSync(new URL('./baseline/known-failures.json', import.meta.url), 'utf8'));
  const ids = baseline.failures.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, 'identities are unique');
  assert.equal(baseline.count, ids.length);
  assert.deepEqual(ids, [...ids].sort((a, b) => a.localeCompare(b)), 'sorted, so diffs are readable');
  for (const item of baseline.failures) {
    assert.equal(item.id, `${item.file}::${item.name}`);
    assert.ok(item.cause && item.cause !== 'not investigated', `${item.id} has a recorded cause`);
  }
  // Every baseline failure names a test file that exists.
  for (const item of baseline.failures) {
    assert.ok(fs.existsSync(new URL(`./${item.file}`, import.meta.url)), `${item.file} exists`);
  }
});
