import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveStep6PrimaryAction,
  step6PhaseStatusChips,
  STEP6_PRIMARY
} from '../src/step6ConsolePhase.mjs';

const certPlan = {
  environment: 'dev',
  steps: [{
    id: 'cert_manager_deploy',
    title: 'ADO | Deploy cert-manager',
    playbook: 'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml',
    available: true
  }]
};

test('before Bootstrap: Run Bootstrap', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { openshift: [] },
    aap: { enabled: false }
  };
  const a = resolveStep6PrimaryAction({
    bootstrapStatus: 'idle',
    aapEnabled: false,
    componentPlan: null,
    data
  });
  assert.equal(a.phase, STEP6_PRIMARY.run_bootstrap);
  assert.equal(a.label, 'Run Bootstrap');
  assert.equal(a.disabled, false);
});

test('No AAP after Bootstrap: Run Selected Playbooks, then Again', () => {
  const first = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    aapEnabled: false,
    componentPlan: certPlan,
    playbooksExecutedOnce: false
  });
  assert.equal(first.phase, STEP6_PRIMARY.run_playbooks);
  assert.equal(first.label, 'Run Selected Playbooks');

  const again = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    aapEnabled: false,
    componentPlan: certPlan,
    playbooksExecutedOnce: true
  });
  assert.equal(again.phase, STEP6_PRIMARY.run_playbooks_again);
  assert.equal(again.label, 'Run Selected Playbooks Again');
});

test('changed configuration returns the primary button to generation', () => {
  const stale = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    aapEnabled: false,
    componentPlan: certPlan,
    playbooksExecutedOnce: true,
    configStale: true
  });
  assert.equal(stale.phase, STEP6_PRIMARY.run_bootstrap);
  assert.notEqual(stale.label, 'Run Selected Playbooks Again');
});

test('Using AAP after Bootstrap: Run Bootstrap again — no Launch Workflow', () => {
  const a = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    aapEnabled: true,
    componentPlan: null,
    data: {
      components: ['openshift'],
      component_apps: { openshift: ['cert_manager'] },
      aap: { enabled: true }
    }
  });
  assert.equal(a.phase, STEP6_PRIMARY.run_bootstrap);
  assert.notEqual(a.label, 'Launch Workflow');
  assert.match(a.title, /launch component workflows from AAP/i);
});

test('running disables primary as Running…', () => {
  const a = resolveStep6PrimaryAction({
    bootstrapStatus: 'running',
    aapEnabled: false,
    componentPlan: certPlan
  });
  assert.equal(a.phase, STEP6_PRIMARY.running);
  assert.equal(a.label, 'Running…');
  assert.equal(a.disabled, true);
});

test('submitted running result disables primary even when UI status is idle', () => {
  const a = resolveStep6PrimaryAction({
    bootstrapStatus: 'idle',
    lastBootstrapResult: { status: 'running' },
    aapEnabled: false,
    componentPlan: certPlan
  });
  assert.equal(a.phase, STEP6_PRIMARY.running);
  assert.equal(a.disabled, true);
  assert.match(a.title, /already in progress/i);
});

test('phase chips show generation vs execution for No AAP', () => {
  const chips = step6PhaseStatusChips({
    bootstrapStatus: 'complete',
    aapEnabled: false,
    componentPlan: certPlan,
    playbooksExecutedOnce: false,
    playbookExecutionStatus: 'idle'
  });
  assert.deepEqual(
    chips.map((c) => [c.id, c.value]),
    [
      ['bootstrap', 'Complete'],
      ['generated', '1 ready'],
      ['execution', 'Not started']
    ]
  );
});

test('PlaybookRunnerPanel replaces modal — drawer Options, no blocking Modal shell', async () => {
  const fs = await import('node:fs');
  const panel = fs.readFileSync(new URL('../src/PlaybookRunnerPanel.jsx', import.meta.url), 'utf8');
  assert.match(panel, /ado-playbook-panel/);
  assert.match(panel, /Generated Playbooks/);
  assert.match(panel, /ado-playbook-options-drawer/);
  assert.match(panel, /ado-playbook-text-link/);
  assert.doesNotMatch(panel, /Preview Commands/);
  assert.doesNotMatch(panel, /ModalHeader title="Preview & Run Playbooks"/);
  assert.doesNotMatch(panel, /Keep this dialog open/);
  assert.doesNotMatch(panel, /ModalVariant/);
});
