/**
 * Step 6 runner labels — original interaction model restored in redesign.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { resolveStep6PrimaryAction } from '../src/step6ConsolePhase.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const panelSrc = readFileSync(
  join(__dirname, '../src/PlaybookRunnerPanel.jsx'),
  'utf8'
);

describe('playbook runner UX labels', () => {
  it('panel exposes Options | Preview links without duplicating Run / Preview Commands', () => {
    assert.match(panelSrc, />\s*Options\s*</);
    assert.match(panelSrc, />\s*Preview\s*</);
    assert.match(panelSrc, /ado-playbook-text-link/);
    assert.doesNotMatch(panelSrc, /Preview Commands/);
    assert.doesNotMatch(panelSrc, /ado-playbook-runner-actions/);
    assert.doesNotMatch(panelSrc, /runSelectedPlaybooks/);
    assert.doesNotMatch(panelSrc, /Options \/ Preview/);
    assert.doesNotMatch(panelSrc, /renderCommonAnsibleExtraVars/);
    assert.match(panelSrc, /ado-playbook-options-drawer/);
    assert.doesNotMatch(panelSrc, /ModalVariant/);
  });

  it('console primary action says Run Selected Playbooks when No-AAP plan is ready', () => {
    const primary = resolveStep6PrimaryAction({
      bootstrapStatus: 'complete',
      aapEnabled: false,
      componentPlan: {
        steps: [
          { id: 'a', playbook: 'playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml', available: true },
          { id: 'b', playbook: 'playbooks/rhel/ado.yml', available: true }
        ]
      },
      selectedStepCount: 2
    });
    assert.equal(primary.label, 'Run Selected Playbooks');
    assert.equal(primary.phase, 'run_playbooks');
    assert.equal(primary.disabled, false);
  });

  it('disables Run Selected Playbooks when zero playbooks are checked', () => {
    const primary = resolveStep6PrimaryAction({
      bootstrapStatus: 'complete',
      aapEnabled: false,
      componentPlan: {
        steps: [
          { id: 'a', playbook: 'playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml', available: true },
          { id: 'b', playbook: 'playbooks/rhel/ado.yml', available: true }
        ]
      },
      selectedStepCount: 0
    });
    assert.equal(primary.disabled, true);
    assert.match(primary.title, /Select at least one playbook/);
  });
});
