// ACM and OpenShift Virtualization uninstall guidance must match state=absent
// behavior: wait for operator cleanup, never clear finalizers, protect VMs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { answerQuestion } from '../src/assistantKnowledge.mjs';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const { documents } = JSON.parse(read('public/assistant-knowledge.json'));

test('Ask retrieves ACM uninstall troubleshooting and a follow-up', () => {
  const result = answerQuestion(
    'ACM uninstall left MultiClusterHub with remaining finalizers',
    documents,
    []
  );
  assert.equal(result.topic, 'acm-uninstall-stuck');
  assert.match(result.answer, /Do not clear finalizers/);
  assert.doesNotMatch(result.answer, /clears stuck uninstall finalizers/);
  const follow = answerQuestion('How do I verify it?', documents, [
    {
      question: 'ACM uninstall left MultiClusterHub with remaining finalizers',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'acm-uninstall-stuck');
  assert.match(follow.answer, /simulated cluster/);
});

test('Ask retrieves OpenShift Virtualization uninstall troubleshooting and a follow-up', () => {
  const result = answerQuestion(
    'OpenShift Virtualization uninstall stopped because virtual machines exist',
    documents,
    []
  );
  assert.equal(result.topic, 'ocp-virtualization-uninstall-blocked');
  assert.match(result.answer, /uninstall must not delete VMs/);
  const follow = answerQuestion('How do I verify it?', documents, [
    {
      question: 'OpenShift Virtualization uninstall stopped because virtual machines exist',
      topic: result.topic,
      answer: result.answer
    }
  ]);
  assert.equal(follow.topic, 'ocp-virtualization-uninstall-blocked');
  assert.match(follow.answer, /simulated cluster/);
});

test('component pages no longer describe finalizer clearing', () => {
  const acm = read('docs/components/acm.md');
  const virt = read('docs/components/ocp_virtualization.md');
  assert.doesNotMatch(acm, /clears known stuck finalizers|handles stuck finalizers/);
  assert.match(acm, /Finalizers are never removed/);
  assert.match(virt, /discovers the Subscription and CSV/);
  assert.match(acm, /## Known issues/);
  assert.match(virt, /## Known issues/);
});
