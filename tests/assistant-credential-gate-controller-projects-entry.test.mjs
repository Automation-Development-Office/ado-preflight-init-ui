import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

// The seed Bootstrap Console "Ask Assistant" sends for this failure (values are the
// ones the gate prints: file, rule, key. Never a hostname.)
const SEED = 'Bootstrap failed. Failed playbook: Generate Bootstrap Repo and Configure AAP. '
  + 'Failed task: Generate playbook repo | Commit generated files. '
  + 'Sanitized failure: CREDENTIAL GATE: refusing to commit or push. '
  + 'configs/controller_projects.yml: plaintext-topology: scm_url line 7. Exit code: 2. '
  + 'Which troubleshooting guide applies? Prefer read-only checks first.';

test('commit-step credential gate failure routes to the controller_projects scm_url entry', () => {
  const first = answerQuestion(SEED, documents, []);
  assert.equal(first.topic, 'bootstrap-commit-credential-gate-controller-projects-scm-url');
  assert.match(first.documents[0].path, /bootstrap-commit-credential-gate-controller-projects-scm-url\.md$/);
  const history = [{ question: SEED, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, first.topic);
  assert.match(verify.answer, /Verification/);
  const commands = answerQuestion('Give me the commands.', documents, history);
  assert.equal(commands.topic, first.topic);
  assert.match(commands.answer, /Commands from the documented entry/);
});

test('the entry says what to do and never tells the user to allow-list the file', () => {
  const doc = documents.find((d) => /bootstrap-commit-credential-gate-controller-projects-scm-url\.md$/.test(d.path));
  assert.ok(doc, 'entry is in the bundle');
  assert.match(doc.text || doc.content || '', /Do not add the file to `\.credential-gate-allow`/);
});
