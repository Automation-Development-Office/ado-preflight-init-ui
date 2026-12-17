/**
 * Complete discovery → Step 6 selection → dispatch preview path.
 *
 * Uses the real RHBK orchestrator seed + local_components.build() (not a
 * hand-built plan that already contains the parent). Proves FQCN discovery
 * and Without-AAP / Using-AAP selection contracts together.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  filterPlanStepsForSelection,
  recommendedStepsForSelection,
  RHBK_ORCHESTRATE_PLAYBOOK
} from '../src/playbookRunnerMapping.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const ADO_ROOT = path.resolve(REPO_ROOT, '../ado');
const LOCAL_COMPONENTS = path.join(
  ADO_ROOT,
  'roles/bootstrap_generate_playbook_repo/files/local_components.py'
);
const REAL_ORCH = path.join(
  ADO_ROOT,
  'roles/bootstrap_generate_playbook_repo/files/playbooks/rhbk',
  'ado-rhbk-orchestrate-bootstrap.yml'
);
const CONTROLLER_ROLE = path.join(ADO_ROOT, 'roles/bootstrap_controller');

const ORCH = RHBK_ORCHESTRATE_PLAYBOOK;
const DEPLOY = 'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml';
const REALM = 'playbooks/rhbk/ado-manage-realm-bootstrap.yml';
const ENABLE = 'playbooks/rhbk/ado-enable-realm-bootstrap.yml';
const PRE_TASKS = 'playbooks/rhbk/ado-rhbk-api-pre_tasks.yml';

function writePlay(repo, rel, body) {
  const full = path.join(repo, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body, 'utf8');
}

function hostsPlay(name) {
  return `---
- name: ${name}
  hosts: localhost
  gather_facts: false
  tasks:
    - ansible.builtin.debug:
        msg: ${JSON.stringify(name)}
`;
}

function buildPlanFromRealArtifacts() {
  assert.ok(fs.existsSync(LOCAL_COMPONENTS), `missing ${LOCAL_COMPONENTS}`);
  assert.ok(fs.existsSync(REAL_ORCH), `missing ${REAL_ORCH}`);
  assert.ok(fs.existsSync(CONTROLLER_ROLE), `missing ${CONTROLLER_ROLE}`);

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'rhbk-discovery-'));
  fs.copyFileSync(LOCAL_COMPONENTS, path.join(repo, 'local_components.py'));
  writePlay(repo, ORCH, fs.readFileSync(REAL_ORCH, 'utf8'));
  writePlay(repo, DEPLOY, hostsPlay('Deploy RHBK'));
  writePlay(repo, REALM, hostsPlay('Manage Realm'));
  writePlay(repo, ENABLE, hostsPlay('Enable Realm'));
  writePlay(
    repo,
    PRE_TASKS,
    `---
- name: Not a runnable play
  ansible.builtin.debug:
    msg: fragment
`
  );

  const catalogue = [
    { dest: ORCH, app: 'rhbk_orchestrate' },
    { dest: DEPLOY, app: 'rhbk' },
    { dest: REALM, app: 'rhbk_realm' },
    { dest: ENABLE, app: 'rhbk_realm' },
    { dest: PRE_TASKS, app: 'rhbk' }
  ];
  const catalogPath = path.join(repo, '.component-catalog.json');
  fs.writeFileSync(catalogPath, `${JSON.stringify(catalogue, null, 2)}\n`);

  const built = spawnSync(
    'python3',
    [
      path.join(repo, 'local_components.py'),
      '--repo',
      repo,
      '--build',
      catalogPath,
      '--controller-role',
      CONTROLLER_ROLE,
      '--environment',
      'dev'
    ],
    { encoding: 'utf8' }
  );
  assert.equal(
    built.status,
    0,
    `local_components --build failed\nstdout=${built.stdout}\nstderr=${built.stderr}`
  );

  const planPath = path.join(repo, 'component-run-plan.json');
  assert.ok(fs.existsSync(planPath), 'component-run-plan.json not written');
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  return { repo, plan, planPath };
}

function selection(aapEnabled) {
  return {
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['install', 'realm'] },
    aap: { enabled: aapEnabled },
    environment: 'dev',
    component_config: { rhbk: { realm: 'rhdev' } }
  };
}

test('real RHBK parent seed → build() → plan contains parent exactly once', () => {
  const { plan } = buildPlanFromRealArtifacts();
  const orch = (plan.steps || []).filter((s) => String(s.playbook || '').includes('ado-rhbk-orchestrate'));
  assert.equal(orch.length, 1, `steps=${JSON.stringify(plan.steps?.map((s) => s.playbook))}`);
  assert.ok((plan.steps || []).some((s) => s.playbook === DEPLOY));
  assert.ok((plan.steps || []).some((s) => s.playbook === REALM));
  assert.ok((plan.steps || []).some((s) => s.playbook === ENABLE));
  assert.equal(
    (plan.steps || []).filter((s) => String(s.playbook).includes('ado-rhbk-api-pre_tasks')).length,
    0
  );
});

test('Without AAP Step 6: parent auto-selected, children available, 1 of 4', () => {
  const { plan } = buildPlanFromRealArtifacts();
  const data = selection(false);
  const filtered = filterPlanStepsForSelection(plan, data);
  const available = (filtered.steps || []).filter(
    (s) => s.available !== false && s.selectionMatch !== false
  );
  assert.equal(available.length, 4, available.map((s) => s.playbook).join(', '));

  const recommended = recommendedStepsForSelection(plan, data);
  assert.deepEqual(recommended, [ORCH]);
  assert.equal(recommended.length, 1);

  const parent = available.find((s) => s.playbook === ORCH);
  const deploy = available.find((s) => s.playbook === DEPLOY);
  const realm = available.find((s) => s.playbook === REALM);
  const enable = available.find((s) => s.playbook === ENABLE);
  assert.ok(parent?.recommended);
  assert.equal(deploy?.recommended, false);
  assert.equal(realm?.recommended, false);
  assert.equal(enable?.recommended, false);
});

test('Using AAP does not recommend or dispatch the standalone parent', () => {
  const { plan } = buildPlanFromRealArtifacts();
  const data = selection(true);
  const recommended = recommendedStepsForSelection(plan, data);
  assert.ok(!recommended.includes(ORCH), `recommended=${recommended}`);
  const filtered = filterPlanStepsForSelection(plan, data);
  const parent = (filtered.steps || []).find((s) => s.playbook === ORCH);
  assert.equal(parent?.recommended, false);
});

test('dispatch preview contains parent exactly once', () => {
  const { repo, plan } = buildPlanFromRealArtifacts();
  const data = selection(false);
  const recommended = recommendedStepsForSelection(plan, data);
  assert.deepEqual(recommended, [ORCH]);

  const requestPath = path.join(repo, 'request.json');
  fs.writeFileSync(
    requestPath,
    `${JSON.stringify({ steps: recommended, extra_args: '', step_options: {} }, null, 2)}\n`
  );
  const preview = spawnSync(
    'python3',
    [
      path.join(repo, 'local_components.py'),
      '--repo',
      repo,
      '--request',
      requestPath,
      '--preview'
    ],
    { encoding: 'utf8' }
  );
  assert.equal(
    preview.status,
    0,
    `preview failed\nstdout=${preview.stdout}\nstderr=${preview.stderr}`
  );
  const rows = JSON.parse(preview.stdout);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, ORCH);
  const argvJoined = (rows[0].argv || []).join(' ');
  assert.ok(argvJoined.includes('ado-rhbk-orchestrate-bootstrap.yml'));
  assert.equal(
    (argvJoined.match(/ado-rhbk-orchestrate-bootstrap\.yml/g) || []).length,
    1
  );
});
