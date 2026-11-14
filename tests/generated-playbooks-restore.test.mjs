/**
 * Generated Playbooks UI restore — fixtures only (no live Bootstrap).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  availablePlaybookSteps,
  shouldOfferPlaybookRunner,
  playbookRunnerEmptyDiagnostics
} from '../src/playbookRunnerOffer.mjs';
import {
  DEFAULT_INGRESS_PLAYBOOK,
  filterPlanStepsForSelection,
  recommendedStepsForSelection
} from '../src/playbookRunnerMapping.mjs';
import { resolveStep6PrimaryAction, STEP6_PRIMARY } from '../src/step6ConsolePhase.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const panelSource = fs.readFileSync(
  path.join(__dirname, '../src/PlaybookRunnerPanel.jsx'),
  'utf8'
);

const ingressPlan = {
  planId: 'fixture-ingress',
  environment: 'dev',
  steps: [
    {
      id: 'cert_manager_ingress',
      title: 'Update default Ingress certificate',
      playbook: DEFAULT_INGRESS_PLAYBOOK,
      component: 'cert_manager',
      available: true,
      recommended: true,
      description: 'Applies the Default Ingress Certificate using cert-manager scaffolding.'
    },
    {
      id: 'cert_manager_deploy',
      title: 'Deploy Certificate Manager',
      playbook: 'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml',
      component: 'cert_manager',
      available: true,
      recommended: true
    }
  ]
};

const ingressSelection = {
  components: ['openshift'],
  component_apps: { openshift: [] },
  component_options: { openshift: ['update_default_ingress'] },
  component_config: { cert_manager: { update_default_ingress: true } },
  selected_component_apps: []
};

test('panel still exposes preview, options, and ansible option drawer controls', () => {
  for (const token of [
    'Options',
    'Preview',
    'ado-playbook-text-link',
    'extra_args',
    'Check mode (--check)',
    'Diff (--diff)',
    'Verbosity',
    'Tags (--tags)',
    'Skip tags (--skip-tags)',
    'Limit (--limit)',
    'ado-playbook-step-list',
    'ado-playbook-options-drawer'
  ]) {
    assert.ok(
      panelSource.includes(token),
      `PlaybookRunnerPanel missing control surface: ${token}`
    );
  }
  assert.ok(!panelSource.includes('Preview Commands'), 'Preview Commands must live outside the list');
  assert.ok(!panelSource.includes('ado-playbook-runner-actions'), 'Run Selected actions row must not be in the list');
  assert.ok(!panelSource.includes('runSelectedPlaybooks'), 'Run Selected handler must not be wired in the list');
  assert.ok(!panelSource.includes('Options / Preview'), 'combined Options/Preview must not return');
  assert.ok(!panelSource.includes('ModalVariant'), 'oversized Options modal must not return');
});

test('ingress selection → ingress playbook recommended; deploy filtered out', () => {
  const filtered = filterPlanStepsForSelection(ingressPlan, ingressSelection);
  const recommended = recommendedStepsForSelection(filtered, ingressSelection);
  assert.deepEqual(recommended, ['cert_manager_ingress']);
  assert.equal(
    availablePlaybookSteps(filtered).some((s) => s.id === 'cert_manager_ingress'),
    true
  );
  assert.equal(
    availablePlaybookSteps(filtered).some((s) => s.id === 'cert_manager_deploy'),
    false
  );
});

test('No-AAP with generated ingress plan offers Run Selected Playbooks', () => {
  const filtered = filterPlanStepsForSelection(ingressPlan, ingressSelection);
  assert.equal(
    shouldOfferPlaybookRunner({
      aapEnabled: false,
      bootstrapStatus: 'complete',
      componentPlan: filtered
    }),
    true
  );
  const primary = resolveStep6PrimaryAction({
    aapEnabled: false,
    bootstrapStatus: 'complete',
    componentPlan: filtered
  });
  assert.equal(primary.phase, STEP6_PRIMARY.run_playbooks);
  assert.equal(primary.label, 'Run Selected Playbooks');
});

test('NFS CSI option maps to nfs playbook path in fixture plan', () => {
  const nfsPlan = {
    planId: 'fixture-nfs',
    environment: 'dev',
    steps: [
      {
        id: 'nfs_csi',
        title: 'Install NFS CSI',
        playbook: 'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml',
        component: 'nfs_csi',
        available: true,
        recommended: true
      }
    ]
  };
  const selection = {
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['storage_class', 'nfs_csi'] },
    selected_component_apps: ['nfs_csi']
  };
  const filtered = filterPlanStepsForSelection(nfsPlan, selection);
  assert.deepEqual(recommendedStepsForSelection(filtered, selection), ['nfs_csi']);
});

test('empty plan diagnostics stay actionable', () => {
  const diag = playbookRunnerEmptyDiagnostics({
    aapEnabled: false,
    bootstrapStatus: 'complete',
    componentPlan: { steps: [] },
    selection: ingressSelection,
    bootstrapResult: { runId: 'run-mwed00g8-bv7v37ai' }
  });
  assert.match(diag.summary, /no runnable playbooks/i);
  assert.ok(diag.details.some((d) => /Run ID: run-mwed00g8/.test(d)));
});
