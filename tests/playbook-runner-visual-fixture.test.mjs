import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPlaybookRunnerVisualFixturePlan,
  isPlaybookRunnerVisualFixture
} from '../src/playbookRunnerVisualFixture.mjs';

describe('playbook runner visual fixture', () => {
  it('detects the visualFixture query value', () => {
    assert.equal(isPlaybookRunnerVisualFixture('?visualFixture=playbook-runner'), true);
    assert.equal(isPlaybookRunnerVisualFixture('?visualFixture=other'), false);
  });

  it('builds three available synthetic playbooks including ingress', () => {
    const plan = buildPlaybookRunnerVisualFixturePlan();
    assert.equal(plan.steps.length, 3);
    assert.ok(plan.steps.every((step) => step.available === true && step.playbook));
    assert.ok(
      plan.steps.some((step) => String(step.playbook).includes('update-default-ingress'))
    );
  });
});
