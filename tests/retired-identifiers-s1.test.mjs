/**
 * Guards against reintroducing retired S1 plaintext-export / Pod Terminal identifiers
 * into application source (the setIncludeSecrets production crash).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('check-retired-identifiers.mjs exits 0 on current src/', () => {
  const result = spawnSync(process.execPath, ['scripts/check-retired-identifiers.mjs'], {
    cwd: ROOT,
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('InstallOpenShiftOperations.jsx has no live setIncludeSecrets call', () => {
  const text = fs.readFileSync(path.join(ROOT, 'src/InstallOpenShiftOperations.jsx'), 'utf8');
  const live = text
    .split(/\r?\n/)
    .filter((line) => !/^\s*\/\//.test(line) && !/^\s*\*/.test(line))
    .join('\n');
  assert.equal(/\bsetIncludeSecrets\b/.test(live), false);
});
