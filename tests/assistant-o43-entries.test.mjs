/**
 * Ask finds the O4.2 and O4.3 Install OpenShift troubleshooting entries, and answers a follow-up.
 * Retrieval is the local documentation search only. It is not a language model.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

const CASES = [
  {
    topic: 'openshift-method-compatibility-not-verified',
    question: 'Why does it say Compatibility not verified for this release for AutoShift and ACM on 5.0?'
  },
  {
    topic: 'openshift-release-conflict-and-stale-hub-check',
    question: 'The release selector says 4.20 but an earlier Option C setting says 4.21.1. How do I resolve the OpenShift release conflict?'
  },
  {
    topic: 'openshift-release-conflict-and-stale-hub-check',
    question: 'Check hub says the results are out of date and are not used after I changed the hub URL. What do I do?'
  }
];

for (const item of CASES) {
  test(`Ask finds ${item.topic} and answers a follow-up (${item.question.slice(0, 40)}...)`, () => {
    const first = answerQuestion(item.question, documents, []);
    assert.equal(first.topic, item.topic);
    const history = [{ question: item.question, topic: first.topic, answer: first.answer }];
    const verify = answerQuestion('How do I verify it?', documents, history);
    assert.equal(verify.topic, item.topic);
    assert.match(verify.answer, /Verification/);
  });
}

test('a short synonym term matches a whole word only, so "compatibility" and "check" do not pull unrelated entries', () => {
  for (const question of ['Why does it say Compatibility not verified for this release?', 'Why is my hub check stale after I changed the hub URL?']) {
    const answer = answerQuestion(question, documents, []);
    assert.doesNotMatch(answer.topic, /gitlab|devspaces/i, question);
  }
  // The terms still work as words.
  assert.equal(answerQuestion('GitLab SAML username is wrong', documents, []).topic, 'gitlab-saml-username');
});

test('both entries are in the bundle and hold no secret or live value', () => {
  for (const topic of ['openshift-method-compatibility-not-verified', 'openshift-release-conflict-and-stale-hub-check']) {
    const doc = documents.find((d) => d.path.endsWith(`${topic}.md`));
    assert.ok(doc, `${topic} is in the bundle`);
    const text = doc.text || doc.content || '';
    assert.doesNotMatch(text, /BEGIN [A-Z ]*PRIVATE KEY|"auths"|sha256~|ghp_|glpat-/);
  }
});
