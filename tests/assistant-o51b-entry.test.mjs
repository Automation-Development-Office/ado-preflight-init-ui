/**
 * Ask finds the O5.1b ISO generation troubleshooting entry.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'assistant-knowledge.json'), 'utf8'));

function search(query) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return (bundle.documents || []).filter((doc) => {
    const hay = `${doc.title || ''} ${doc.path || ''} ${doc.text || ''} ${(doc.keywords || []).join(' ')}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  });
}

test('assistant bundle includes ISO generation troubleshooting', () => {
  const hits = search('generate iso agent create image');
  assert.ok(hits.some((doc) => /iso generation|install-openshift-iso/i.test(`${doc.title} ${doc.path}`)), JSON.stringify(hits.map((h) => h.path)));
});

test('follow-up: full install gate remains closed', () => {
  const hits = search('openshift-agent run agent-install-execution-not-enabled');
  assert.ok(hits.length > 0);
});
