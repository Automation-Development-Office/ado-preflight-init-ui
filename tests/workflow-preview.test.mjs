import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterOpenShiftWorkflow,
  workflowPreviewKeys,
  bootstrapWorkflowRows,
  markWorkflowRows,
  workflowActiveRows,
  simulationSkippedLabels,
  SIMULATION_SKIPPED_LABEL,
  SIMULATION_GENERATED_LABEL,
  isSimulationExternalRow
} from '../src/controllerWorkflowCatalog.mjs';

function ids(preflight) {
  return filterOpenShiftWorkflow(workflowPreviewKeys(preflight)).nodes.map((node) => node.id);
}

test('OpenShift with no apps does not preview Web Terminal or Descheduler', () => {
  const nodes = ids({
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: [] }
  });
  assert.equal(nodes.includes('Deploy Web Terminal'), false);
  assert.equal(nodes.includes('Deploy OpenShift Descheduler'), false);
  assert.equal(nodes.includes('Enable Integrated Image Registry'), false);
  assert.equal(nodes.includes('Deploy GitLab'), false);
  assert.equal(nodes.includes('Print ADO Routes'), false);
});

test('a selected app previews that job and not orphaned jobs', () => {
  const nodes = ids({
    components: ['openshift', 'web_terminal', 'ocp_descheduler'],
    component_apps: { openshift: ['gitlab'] },
    component_options: { openshift: ['integrated_image_registry'] }
  });
  assert.equal(nodes.includes('Deploy GitLab'), true);
  assert.equal(nodes.includes('Enable Integrated Image Registry'), true);
  assert.equal(nodes.includes('Deploy Web Terminal'), false);
  assert.equal(nodes.includes('Deploy OpenShift Descheduler'), false);
  assert.equal(nodes.includes('RHBK Workflow'), false);
  assert.equal(nodes.includes('Configure OAuth/RHBK in OpenShift'), false);
});

test('combined profile previews only generated component workflows', () => {
  const nodes = ids({
    components: ['openshift'],
    component_apps: { openshift: ['gitlab', 'grafana', 'rhbk', 'devspaces'] },
    component_options: { openshift: ['oauth_rhbk', 'discover_routes_print'] }
  });
  for (const id of [
    'Deploy GitLab',
    'Grafana Workflow',
    'RHBK Workflow',
    'Deploy DevSpaces',
    'Configure OAuth/RHBK in OpenShift',
    'Print ADO Routes'
  ]) {
    assert.equal(nodes.includes(id), true, id);
  }
  assert.equal(nodes.includes('Deploy Web Terminal'), false);
  assert.equal(nodes.includes('Deploy Kafka'), false);
  assert.equal(nodes.includes('Cert Manager Workflow'), false);
});

test('Simulation Mode marks apply/git/sync/JT as Skipped — local seeds Generated', () => {
  const rows = bootstrapWorkflowRows(
    {
      components: ['openshift'],
      component_apps: { openshift: ['acm', 'acs', 'grafana'] }
    },
    {
      environment: 'dev',
      usingAap: true,
      gitAutoPush: true,
      gitUrl: 'https://gitlab.example/bootstrap.git',
      gitBranch: 'summit-connect',
      aapProject: 'DEV-project',
      aapOrganization: 'DEV'
    }
  );
  assert.ok(rows.some((r) => r.id === 'bs-apply'));
  assert.ok(rows.some((r) => r.id === 'bs-git'));
  assert.ok(rows.some((r) => r.id === 'bs-sync'));
  assert.ok(rows.some((r) => r.id === 'bs-seeds'));
  assert.ok(rows.some((r) => r.kind === 'controller'));

  const log = `
Writing preflight JSON
TASK [infra.automation_development_office.bootstrap_generate_env_vars : Write vars] ***
ok: [localhost]
TASK [infra.automation_development_office.bootstrap_generate_playbook_repo : Copy seed] ***
ok: [localhost]
TASK [infra.automation_development_office.bootstrap_controller : AAP configs | Copy job templates] ***
ok: [localhost]
PLAY RECAP *********************************************************************
localhost                  : ok=20   changed=4    unreachable=0    failed=0
`;
  const marked = markWorkflowRows(rows, log, 'complete', { simulation: true });
  const byId = Object.fromEntries(marked.map((r) => [r.id, r]));

  assert.equal(byId['bs-preflight'].state, 'done');
  assert.equal(byId['bs-preflight'].percent, 100);
  assert.equal(byId['bs-preflight'].statusLabel, SIMULATION_GENERATED_LABEL);
  assert.equal(byId['bs-env'].state, 'done');
  assert.equal(byId['bs-scaffold'].state, 'done');
  assert.equal(byId['bs-seeds'].state, 'done');
  assert.equal(byId['bs-seeds'].statusLabel, SIMULATION_GENERATED_LABEL);

  for (const id of ['bs-apply', 'bs-git', 'bs-sync']) {
    assert.equal(byId[id].state, 'skipped', id);
    assert.equal(byId[id].percent, 0, id);
    assert.equal(byId[id].statusLabel, SIMULATION_SKIPPED_LABEL, id);
  }
  const jt = marked.filter((r) => r.kind === 'controller');
  assert.ok(jt.length > 0);
  jt.forEach((row) => {
    assert.equal(row.state, 'skipped', row.id);
    assert.equal(row.percent, 0, row.id);
    assert.ok(isSimulationExternalRow(row));
  });

  const active = workflowActiveRows(marked);
  assert.ok(active.every((r) => r.state === 'done' || r.state === 'pending' || r.state === 'running'));
  assert.ok(!active.some((r) => r.id === 'bs-apply'));
  const skipped = simulationSkippedLabels(marked);
  assert.ok(skipped.includes('Apply Contoller objects'));
  assert.ok(
    skipped.includes('Pushing Bootstrap repository to Git')
    || skipped.includes('Git push bootstrap repo')
  );
});

test('live progress still marks Contoller apply complete when it actually ran', () => {
  const rows = bootstrapWorkflowRows({}, {
    usingAap: true,
    gitAutoPush: false,
    environment: 'prod'
  });
  const log = `
TASK [infra.automation_development_office.bootstrap_controller : Create organization] ***
ok: [localhost]
changed: [localhost]
PLAY RECAP *********************************************************************
`;
  const marked = markWorkflowRows(rows, log, 'complete', { simulation: false });
  const apply = marked.find((r) => r.id === 'bs-apply');
  assert.ok(apply);
  assert.equal(apply.state, 'done');
  assert.equal(apply.percent, 100);
});
