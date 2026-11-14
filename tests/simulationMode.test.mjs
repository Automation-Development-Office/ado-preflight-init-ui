/**
 * Simulation Mode — AAP-aware local Contoller generation with apply forced off.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  deriveSimulationScaffoldingFlags,
  isGenerationOnlySafe,
  prepareSimulationPayload,
  simulationExecutionBlockers,
  SIMULATION_RESULT_LABEL
} from '../src/bootstrapSafety.mjs';
import {
  createSimulationWorkspace,
  pruneSimulationWorkspaces
} from '../simulation-workspace.js';

const require = createRequire(import.meta.url);
const {
  pruneInactiveComponentApps,
  selectedComponentAppsFrom
} = require('../component-selection.js');

test('prepareSimulationPayload preserves aap.enabled and forces apply off via flags', () => {
  const prepared = prepareSimulationPayload({
    environment: 'sim',
    components: ['openshift'],
    component_apps: { openshift: ['grafana'] },
    component_options: { openshift: ['admin_htpasswd', 'grafana'] },
    aap: {
      enabled: true,
      git_url: 'https://gitlab.example/bootstrap.git',
      vault_password: 'keep-me',
      hub_publish_ado_collection: true,
      hub_push_ee: true,
      standalone_run: true
    },
    git: { auto_push: true, vars_only: true },
    pre_installs: { install_aap: true },
    openshift: { install_nfs_during_bootstrap: true },
    simulation: true
  });

  assert.equal(prepared.safe, true);
  assert.deepEqual(prepared.blockers, []);
  assert.equal(prepared.data.aap.enabled, true);
  assert.equal(prepared.data.aap.hub_publish_ado_collection, false);
  assert.equal(prepared.data.aap.hub_push_ee, false);
  assert.equal(prepared.data.aap.standalone_run, false);
  assert.equal(prepared.data.git.auto_push, false);
  assert.equal(prepared.data.git.vars_only, false);
  assert.equal(prepared.data.pre_installs.install_aap, false);
  assert.equal(prepared.data.openshift.install_nfs_during_bootstrap, false);
  assert.deepEqual(prepared.data.component_options.openshift, ['grafana']);
  assert.equal(Object.prototype.hasOwnProperty.call(prepared.data, 'simulation'), false);
  assert.equal(prepared.data.aap.vault_password, 'keep-me');
  assert.equal(prepared.syntheticVault, false);
  assert.equal(prepared.label, SIMULATION_RESULT_LABEL);
  assert.equal(isGenerationOnlySafe(prepared.data, { simulation: true }), true);
  assert.equal(prepared.scaffoldingFlags.generate_aap_configs, true);
  assert.equal(prepared.scaffoldingFlags.generate_env_vars_use_aap, true);
  assert.equal(prepared.scaffoldingFlags.apply_aap_configs, false);
  assert.equal(prepared.scaffoldingFlags.bootstrap_apply_aap_configs, false);
  assert.equal(prepared.scaffoldingFlags.bootstrap_controller_apply_aap_configs, false);
  assert.equal(prepared.scaffoldingFlags.generate_playbook_repo_git_push, false);
  assert.equal(prepared.scaffoldingFlags.generate_playbook_repo_git_mode, 'manual');
  assert.deepEqual(simulationExecutionBlockers(prepared.scaffoldingFlags), []);
  assert.ok(prepared.forced.some(f => /aap\.enabled preserved/i.test(f)));
  assert.ok(prepared.warnings.some(w => /admin_htpasswd/i.test(w)));
});

test('prepareSimulationPayload no-AAP keeps Contoller generate off', () => {
  const prepared = prepareSimulationPayload({
    environment: 'sim',
    aap: { enabled: false, vault_password: 'v' },
    git: { auto_push: false }
  });
  assert.equal(prepared.safe, true);
  assert.equal(prepared.data.aap.enabled, false);
  assert.equal(prepared.scaffoldingFlags.generate_aap_configs, false);
  assert.equal(prepared.scaffoldingFlags.generate_env_vars_use_aap, false);
  assert.equal(prepared.scaffoldingFlags.apply_aap_configs, false);
  assert.equal(prepared.scaffoldingFlags.generate_playbooks, true);
});

test('prepareSimulationPayload synthesizes vault when missing', () => {
  const prepared = prepareSimulationPayload({
    environment: 'sim',
    aap: { enabled: true },
    git: { auto_push: false }
  });
  assert.equal(prepared.syntheticVault, true);
  assert.match(prepared.data.aap.vault_password, /^simulation-vault-/);
  assert.equal(isGenerationOnlySafe(prepared.data, { simulation: true }), true);
});

test('live generation-only still rejects Using AAP (apply would run)', () => {
  const live = {
    aap: { enabled: true },
    git: { auto_push: false },
    pre_installs: {},
    component_options: { openshift: [] }
  };
  assert.equal(isGenerationOnlySafe(live), false);
  assert.equal(isGenerationOnlySafe(live, { simulation: true }), true);
  const simFlags = deriveSimulationScaffoldingFlags(live);
  assert.equal(simFlags.generate_aap_configs, true);
  assert.equal(simFlags.apply_aap_configs, false);
});

test('createSimulationWorkspace seeds local file:// git without external remotes', () => {
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-sim-ws-'));
  try {
    const ws = createSimulationWorkspace(workRoot);
    assert.ok(fs.existsSync(ws.bareGit));
    assert.match(ws.gitUrl, /^file:\/\//);
    assert.ok(ws.repoDir.includes('bootstrap-sample'));
    assert.ok(ws.runRoot.includes(ws.runId));
    assert.equal(ws.branch, 'main');
    pruneSimulationWorkspaces(workRoot, 0);
    assert.equal(fs.existsSync(path.join(workRoot, 'simulation-runs', ws.runId)), false);
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('createSimulationWorkspace seeds custom branch for clone --branch (summit-connect)', () => {
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-sim-branch-'));
  try {
    const ws = createSimulationWorkspace(workRoot, { branch: 'summit-connect' });
    assert.equal(ws.branch, 'summit-connect');
    const cloneDir = path.join(workRoot, 'clone-check');
    execFileSync(
      'git',
      ['clone', '--branch', 'summit-connect', '--single-branch', ws.gitUrl, cloneDir],
      { stdio: 'pipe' }
    );
    assert.ok(fs.existsSync(path.join(cloneDir, 'README.md')));
    const head = execFileSync('git', ['-C', cloneDir, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8'
    }).trim();
    assert.equal(head, 'summit-connect');
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('simulation path keeps openshift_virt after prune (Step 0 regression)', () => {
  const catalogs = {
    openshift: ['grafana'],
    rhel: ['rhel'],
    patching: ['patching', 'satellite', 'idm'],
    aws: ['ec2_ami_copy'],
    provision: ['aws_instance', 'openshift_virt'],
    satellite: ['satellite']
  };
  const payload = {
    environment: 'dev',
    components: ['openshift_virt', 'patching', 'satellite'],
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      aws: [],
      provision: [],
      satellite: []
    },
    component_options: { satellite: ['satellite_client_tools'] },
    component_config: {
      openshift_virt: {
        api_host: 'https://api.example:6443',
        api_token: 'token',
        ssh_public_key: 'ssh-rsa AAAA'
      }
    },
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      project: 'DEV-project',
      git_url: 'https://gitlab.example/bootstrap-sample.git',
      git_branch: 'summit-connect',
      vault_password: 'vault'
    },
    git: { auto_push: false }
  };

  pruneInactiveComponentApps(payload, { catalogs, orphanApps: [] });
  const selected = selectedComponentAppsFrom(payload, { catalogs, orphanApps: [] });
  assert.ok(selected.includes('openshift_virt'));
  assert.deepEqual(payload.component_apps.provision, ['openshift_virt']);

  const prepared = prepareSimulationPayload(payload);
  assert.equal(prepared.safe, true);
  assert.equal(prepared.data.git.auto_push, false);
  assert.equal(prepared.scaffoldingFlags.apply_aap_configs, false);
  assert.equal(prepared.scaffoldingFlags.generate_aap_configs, true);
  assert.equal(prepared.scaffoldingFlags.generate_playbook_repo_git_push, false);
  assert.ok(prepared.data.component_apps.provision.includes('openshift_virt'));
});
