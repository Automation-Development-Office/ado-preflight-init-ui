import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const { documents } = JSON.parse(readFileSync(new URL('../public/assistant-knowledge.json', import.meta.url)));

// The exact seed Bootstrap Console "Ask Assistant" sends for this failure.
const LICENSE_SEED = 'Bootstrap failed. Failed playbook: Generate Bootstrap Repo and Configure AAP. '
  + 'Failed task: Wait for Controller config API before license activation. '
  + 'Sanitized failure: Task failed. Detailed error protected by Ansible no_log.. Exit code: 2. '
  + 'Which troubleshooting guide applies? Prefer read-only checks first.';

test('license-step failure routes to the documented wrong-host entry, with follow-ups', () => {
  const first = answerQuestion(LICENSE_SEED, documents, []);
  assert.equal(first.topic, 'aap-install-license-wait-wrong-host');
  assert.match(first.documents[0].path, /aap-install-license-wait-wrong-host\.md$/);
  assert.match(first.answer, /license/i);
  const history = [{ question: LICENSE_SEED, topic: first.topic, answer: first.answer }];
  const verify = answerQuestion('How do I verify it?', documents, history);
  assert.equal(verify.topic, 'aap-install-license-wait-wrong-host');
  assert.match(verify.answer, /Verification/);
  const commands = answerQuestion('Give me the commands.', documents, history);
  assert.equal(commands.topic, 'aap-install-license-wait-wrong-host');
  assert.match(commands.answer, /Commands from the documented entry/);
});

test('controller route wait failure routes to the gateway-race entry', () => {
  const result = answerQuestion(
    'Failed task: install-platform | Wait for operator to create the automation controller route attempts 60',
    documents,
    []
  );
  assert.equal(result.topic, 'aap-install-controller-route-wait-gateway-race');
});

test('entries are source-fixed, not resolved, and hold no credential material', () => {
  for (const name of ['aap-install-license-wait-wrong-host', 'aap-install-controller-route-wait-gateway-race']) {
    const text = readFileSync(new URL(`../docs/troubleshooting/${name}.md`, import.meta.url), 'utf8');
    assert.match(text, /^status: source-fixed$/m);
    assert.doesNotMatch(text, /status: resolved/);
    assert.doesNotMatch(text, /password\s*[:=]\s*\S{6,}|token\s*[:=]\s*\S{6,}|BEGIN [A-Z ]*PRIVATE KEY/i);
    for (const heading of ['## Problem', '## Symptoms', '## Error text', '## Root cause', '## Resolution', '## Discovery', '## Verification']) {
      assert.ok(text.includes(heading), `${name} is missing ${heading}`);
    }
  }
});
