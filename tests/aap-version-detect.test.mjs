/**
 * P0-C1: AAP version detection and mismatch helpers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  aapCompactVersion,
  aapDottedVersion,
  aapVersionMismatch,
  detectAapVersionFromPing,
  mapControllerVersionToAapCompact
} from '../src/aapVersionDetect.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));

test('maps Contoller ping versions to AAP compact codes', () => {
  assert.equal(mapControllerVersionToAapCompact('4.7.0'), '27');
  assert.equal(mapControllerVersionToAapCompact('4.6.14'), '26');
  assert.equal(mapControllerVersionToAapCompact('2.7.1'), '27');
  assert.equal(mapControllerVersionToAapCompact(''), null);
  assert.equal(detectAapVersionFromPing({ version: '4.7.2' }).detected, '27');
});

test('mismatch warns without silently rewriting configured version', () => {
  const mismatch = aapVersionMismatch('26', '27');
  assert.equal(mismatch.mismatch, true);
  assert.equal(mismatch.configured, '26');
  assert.equal(mismatch.detected, '27');
  assert.match(mismatch.message, /does not match/);

  const match = aapVersionMismatch('27', '27');
  assert.equal(match.mismatch, false);
  assert.equal(aapDottedVersion('27'), '2.7');
  assert.equal(aapCompactVersion('2.6'), '26');
});

test('App restores AAP Version selector in Platform and Configure AAP General', () => {
  const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');
  assert.match(appSrc, /data-testid="aap-version-select"/);
  assert.match(appSrc, /setAapVersion\(/);
  assert.match(appSrc, /aap-version-mismatch/);
  assert.match(appSrc, /Adopt detected/);
  assert.match(appSrc, /setAapDetectedVersion\(null\)/);
});
