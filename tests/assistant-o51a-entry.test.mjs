/**
 * Ask finds the O5.1a installation tools troubleshooting entry.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));
const TOPIC = 'openshift-installation-tools-prepare-and-upload';

for (const question of [
  'Prepare openshift-install with sha256sum.txt.gpg in Installation Tools',
  'Disconnected Upload says sha256sum.txt.gpg is needed before the tool can be trusted',
  'OpenShift Installation Tools: The signature on the checksum file is not valid. Do not use these files.'
]) {
  test(`Ask finds ${TOPIC} (${question.slice(0, 48)}...)`, () => {
    const first = answerQuestion(question, documents, []);
    assert.equal(first.topic, TOPIC);
    const history = [{ question, topic: first.topic, answer: first.answer }];
    const verify = answerQuestion('How do I verify it?', documents, history);
    assert.equal(verify.topic, TOPIC);
    assert.match(verify.answer, /Verification/);
  });
}

test('the entry is in the bundle and holds no secret', () => {
  const doc = documents.find((d) => d.path.endsWith(`${TOPIC}.md`));
  assert.ok(doc);
  assert.doesNotMatch(doc.text || doc.content || '', /BEGIN [A-Z ]*PRIVATE KEY|"auths"|sha256~|ghp_|glpat-/);
});
