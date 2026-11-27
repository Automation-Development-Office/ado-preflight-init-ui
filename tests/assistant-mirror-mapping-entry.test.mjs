import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

const QUESTION = 'The Disconnected registry image content sources mirror lost its port and the Airgap Architect mapping is empty. What is wrong?';

test('Ask finds the registry mapping entry and answers a follow-up', () => {
  const first = answerQuestion(QUESTION, documents, []);
  assert.equal(first.topic, 'disconnected-registry-mapping-truncated');
  assert.match(first.documents[0].path, /disconnected-registry-mapping-truncated\.md$/);
  const history = [{ question: QUESTION, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, first.topic);
  assert.match(verify.answer, /Verification/);
});

test('the entry holds no secret and no live value', () => {
  const doc = documents.find((d) => /disconnected-registry-mapping-truncated\.md$/.test(d.path));
  assert.ok(doc, 'entry is in the bundle');
  const text = doc.text || doc.content || '';
  assert.doesNotMatch(text, /BEGIN [A-Z ]*PRIVATE KEY|"auths"|sha256~/);
});
