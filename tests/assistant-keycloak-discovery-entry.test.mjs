import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

const QUESTION = 'Keycloak OIDC discovery fails with a certificate error';

test('Ask finds the Keycloak discovery entry and answers a follow-up', () => {
  const first = answerQuestion(QUESTION, documents, []);
  assert.equal(first.topic, 'keycloak-oidc-discovery-and-status');
  assert.match(first.documents[0].path, /keycloak-oidc-discovery-and-status\.md$/);
  const history = [{ question: QUESTION, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, first.topic);
  assert.match(verify.answer, /Verification/);
});

test('the entry holds no secret and no live value', () => {
  const doc = documents.find((d) => /keycloak-oidc-discovery-and-status\.md$/.test(d.path));
  assert.ok(doc, 'entry is in the bundle');
  const text = doc.text || doc.content || '';
  assert.doesNotMatch(text, /BEGIN [A-Z ]*PRIVATE KEY|MIIB[A-Za-z0-9+/]{40,}|Bearer [A-Za-z0-9._-]{20,}/);
});

test('other symptoms reach the entry, and the OpenShift OIDC entry keeps its own question', () => {
  for (const question of ['Keycloak OIDC status never shows Applied', 'Keycloak Realm public key row says Choose one', 'Keycloak discovery says not an allowed discovery destination']) {
    assert.equal(answerQuestion(question, documents, []).topic, 'keycloak-oidc-discovery-and-status', question);
  }
  assert.equal(answerQuestion('OpenShift OIDC cannot read the Keycloak client realm not found', documents, []).topic, 'openshift-oidc-keycloak-read');
});
