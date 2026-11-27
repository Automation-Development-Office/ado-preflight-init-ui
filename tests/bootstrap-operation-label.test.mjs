import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveBootstrapOperationLabels } from '../src/bootstrapOperationLabel.mjs';
import {
  bootstrapWorkflowRows,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';
import { resolveStep6PrimaryAction } from '../src/step6ConsolePhase.mjs';

test('Configure OpenShift uses Run OpenShift Bootstrap', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['oauth_rhbk'] },
    openshift: { api_host: 'https://api.example:6443' },
    aap: { enabled: false }
  };
  const labels = resolveBootstrapOperationLabels({
    data,
    preferredOperation: 'configure-openshift'
  });
  assert.equal(labels.bootstrapButtonLabel, 'Run OpenShift Bootstrap');
  assert.equal(labels.bootstrapAgainLabel, 'Run OpenShift Bootstrap again');
  assert.equal(labels.executable, true);
});

test('Configure AAP uses Run AAP Bootstrap', () => {
  const data = {
    components: [],
    component_apps: { openshift: [] },
    component_options: { openshift: [] },
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      hub_publish_ado_collection: true
    }
  };
  const labels = resolveBootstrapOperationLabels({
    data,
    preferredOperation: 'configure-aap'
  });
  assert.equal(labels.bootstrapButtonLabel, 'Run AAP Bootstrap');
});

test('Install operations use Install labels; empty selection falls back disabled', () => {
  // O1: Bootstrap does not install OpenShift. The owner is the agent installer, it is not
  // executable through Bootstrap, and it never presents a "Run ... Install" button.
  const installOpenShift = resolveBootstrapOperationLabels({ preferredOperation: 'install-openshift' });
  assert.equal(installOpenShift.bootstrapButtonLabel, 'Start installation');
  assert.equal(installOpenShift.executable, false);
  assert.equal(installOpenShift.ownership.agentInstall, true);
  assert.doesNotMatch(installOpenShift.bootstrapButtonLabel, /^Run /);
  assert.equal(
    resolveBootstrapOperationLabels({ preferredOperation: 'install-aap' }).bootstrapButtonLabel,
    'Run AAP Install'
  );
  const empty = resolveBootstrapOperationLabels({ preferredOperation: null, data: {} });
  assert.equal(empty.bootstrapButtonLabel, 'Run Bootstrap');
  assert.equal(empty.executable, false);
});

test('Step 6 primary action uses operation label without changing phase', () => {
  const data = {
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['admin_htpasswd'] },
    openshift: { api_host: 'https://api.example:6443' },
    aap: { enabled: false }
  };
  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'idle',
    preferredOperation: 'configure-openshift',
    data
  });
  assert.equal(primary.phase, 'run_bootstrap');
  assert.equal(primary.label, 'Run OpenShift Bootstrap');
  assert.equal(primary.disabled, false);
});

test('Workflow Progress marks NFS failure on cluster-prep, not Git push', () => {
  const rows = bootstrapWorkflowRows({}, {
    usingAap: true,
    varsOnly: false,
    hubOnly: false,
    gitAutoPush: true,
    gitUrl: 'https://gitlab.example/bootstrap.git',
    clusterPrepDuringBootstrap: true
  });
  assert.ok(rows.some((r) => r.id === 'bs-cluster-prep'));
  assert.ok(rows.some((r) => r.id === 'bs-git'));

  const log = [
    'TASK [Writing preflight JSON] ***',
    'ok: [localhost]',
    'TASK [bootstrap_generate_env_vars : Generate env] ***',
    'ok: [localhost]',
    'TASK [bootstrap_generate_playbook_repo : Scaffold] ***',
    'ok: [localhost]',
    'TASK [AAP configs | Copy seeds] ***',
    'ok: [localhost]',
    'TASK [Git push generated playbooks] ***',
    'ok: [localhost]',
    'TASK [infra.automation_development_office.ocp_nfs_storage : NFS CSI | Ensure test namespace exists] ***',
    'fatal: [localhost]: FAILED! => {"msg": "recursive loop detected in template string: nfs_test_namespace"}',
    'PLAY RECAP *********************************************************************'
  ].join('\n');

  const marked = markWorkflowRows(rows, log, 'failed');
  const prep = marked.find((r) => r.id === 'bs-cluster-prep');
  const git = marked.find((r) => r.id === 'bs-git');
  assert.equal(prep.state, 'failed');
  assert.equal(git.state, 'done');
});
