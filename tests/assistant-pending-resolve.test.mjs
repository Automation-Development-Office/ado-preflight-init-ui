import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describeAsk } from '../src/assistantKnowledge.mjs';

const source = fs.readFileSync(new URL('../src/AdoAssistant.jsx', import.meta.url), 'utf8');

test('the pending row is resolved by exchange key, not by question text', () => {
  const lookups = source.match(/findLastIndex\([^)]*\)/g) || [];
  const pendingLookup = lookups.find(line => line.includes('item.pending'));
  assert.ok(pendingLookup, 'the pending-row lookup exists');
  assert.match(pendingLookup, /item\.key === exchangeKey/);
  assert.doesNotMatch(pendingLookup, /item\.question === asked/);
});

test('article-seeded asks are shown with a label that differs from the raw question', () => {
  // The pending row carries this label. Matching it against the raw question never
  // succeeded, which left "Searching local ADO documentation…" on screen forever.
  const seeded = 'Using the local documentation article "ACS Security" (components/acs_security.md).\nExplain it.';
  assert.notEqual(describeAsk(seeded), seeded);
  assert.equal(describeAsk('how do i install aap on openshift?'), 'how do i install aap on openshift?');
});
