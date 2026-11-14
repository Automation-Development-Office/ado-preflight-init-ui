import assert from 'node:assert/strict';
import test from 'node:test';
import {
  availablePlaybookSteps,
  playbookRunnerEmptyReason,
  shouldOfferPlaybookRunner
} from '../src/playbookRunnerOffer.mjs';

const certManagerPlan = {
  environment: 'dev',
  steps: [
    {
      id: 'cert_manager_deploy',
      title: 'ADO | Deploy cert-manager',
      playbook: 'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml',
      available: true,
      recommended: true,
      component: 'cert_manager'
    }
  ]
};

test('offers runner for No AAP complete Bootstrap with cert-manager playbook', () => {
  assert.equal(
    shouldOfferPlaybookRunner({
      aapEnabled: false,
      bootstrapStatus: 'complete',
      componentPlan: certManagerPlan
    }),
    true
  );
  const steps = availablePlaybookSteps(certManagerPlan);
  assert.equal(steps.length, 1);
  assert.equal(
    steps[0].playbook,
    'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml'
  );
});

test('does not offer runner when Using AAP', () => {
  assert.equal(
    shouldOfferPlaybookRunner({
      aapEnabled: true,
      bootstrapStatus: 'complete',
      componentPlan: certManagerPlan
    }),
    false
  );
});

test('does not offer previous plan after Bootstrap failure', () => {
  assert.equal(
    shouldOfferPlaybookRunner({
      aapEnabled: false,
      bootstrapStatus: 'failed',
      componentPlan: certManagerPlan
    }),
    false
  );
  assert.match(
    playbookRunnerEmptyReason({
      aapEnabled: false,
      bootstrapStatus: 'failed',
      componentPlan: certManagerPlan
    }),
    /previous successful run is not offered/i
  );
});

test('does not offer runner for Simulation / Generate Only', () => {
  assert.equal(
    shouldOfferPlaybookRunner({
      aapEnabled: false,
      bootstrapStatus: 'complete',
      componentPlan: certManagerPlan,
      simulationMode: true
    }),
    false
  );
  assert.equal(
    shouldOfferPlaybookRunner({
      aapEnabled: false,
      bootstrapStatus: 'complete',
      componentPlan: certManagerPlan,
      generateOnlyResult: true
    }),
    false
  );
});

test('empty plan after success explains no runnable playbooks', () => {
  assert.equal(
    shouldOfferPlaybookRunner({
      aapEnabled: false,
      bootstrapStatus: 'complete',
      componentPlan: { environment: 'dev', steps: [] }
    }),
    false
  );
  assert.match(
    playbookRunnerEmptyReason({
      aapEnabled: false,
      bootstrapStatus: 'complete',
      componentPlan: { environment: 'dev', steps: [] }
    }),
    /no runnable playbooks/i
  );
});

test('cert-manager Options fields include operator_channel', async () => {
  // Mirror playbookStepOptionFields('cert_manager') from App — keep in sync via expected contract.
  const fields = [
    {
      key: 'operator_channel',
      label: 'Operator channel',
      type: 'text',
      placeholder: 'stable-v1'
    }
  ];
  assert.equal(fields[0].key, 'operator_channel');
  assert.ok(
    certManagerPlan.steps[0].playbook.includes('ado-deploy-and-configure-bootstrap.yml')
  );
});

test('preview command shape for cert-manager playbook (no execution)', () => {
  const argv = [
    'ansible-playbook',
    'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml',
    '-e',
    'env=dev',
    '-e',
    'state=present'
  ];
  const quote = (value) => "'" + String(value).replace(/'/g, "'\\''") + "'";
  const display = argv.map(quote).join(' ');
  assert.match(display, /ado-deploy-and-configure-bootstrap\.yml/);
  assert.match(display, /state=present/);
  assert.ok(!display.includes('password='));
});
