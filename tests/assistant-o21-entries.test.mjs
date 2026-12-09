import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

test('Ask finds the companion-proposal entry and answers a follow-up', () => {
  const question = 'The Airgap Architect companion changed the release in my imageset-config.yaml';
  const first = answerQuestion(question, documents, []);
  assert.equal(first.topic, 'airgap-companion-imageset-is-a-proposal');
  const history = [{ question, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, first.topic);
  assert.match(verify.answer, /Verification/);
});

test('Ask explains the minor version planning file on the existing release entry', () => {
  const question = 'imageset shows PLANNING ONLY and no minVersion for my 4.18 minor version';
  const first = answerQuestion(question, documents, []);
  assert.equal(first.topic, 'disconnected-install-release-architecture-trust');
  assert.match(first.documents[0].path, /disconnected-install-release-architecture-trust\.md$/);
});

test('the new entries hold no secret and no live value', () => {
  for (const name of ['airgap-companion-imageset-is-a-proposal', 'disconnected-install-release-architecture-trust']) {
    const doc = documents.find((d) => new RegExp(`${name}\\.md$`).test(d.path));
    assert.ok(doc, `${name} is in the bundle`);
    assert.doesNotMatch(doc.text || doc.content || '', /BEGIN [A-Z ]*PRIVATE KEY|MIIB[A-Za-z0-9+/]{40,}|Bearer [A-Za-z0-9._-]{20,}/);
  }
});
