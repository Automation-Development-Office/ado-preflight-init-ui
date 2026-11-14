/**
 * Intended product sequence:
 * Generate only → Review → Publish → Contoller project sync → Contoller bootstrap apply
 *
 * This file asserts current Preflight behavior so we do not mistake auto_push=false
 * for Contoller-apply=false.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
const {
  buildPublicationCandidate,
  validatePublishRequest,
  assessControllerPlaybookReadiness
} = require('../git-publish-review.js');
const {
  deriveScaffoldingFlags,
  deriveSimulationScaffoldingFlags,
  generationOnlyBlockers,
  isGenerationOnlySafe
} = await import('../src/bootstrapSafety.mjs');

function runGit(args, cwd) {
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

function phaseALivePayload() {
  return {
    aap: {
      enabled: true,
      hostname: 'https://aap.example.invalid',
      organization: 'DEV',
      project: 'DEV-project',
      git_url: 'https://gitlab.example.invalid/bootstrap-sample.git',
      git_branch: 'summit-connect'
    },
    git: { auto_push: false, vars_only: false, token: 'x' },
    components: ['provision', 'patching', 'satellite'],
    component_apps: {
      provision: ['openshift_virt'],
      rhel: ['patching'],
      satellite: ['satellite']
    },
    environment: 'dev'
  };
}

test('COMPAT: live Run Bootstrap + Using AAP + auto_push=false still applies Contoller objects', () => {
  const data = phaseALivePayload();
  const flags = deriveScaffoldingFlags(data);
  assert.equal(flags.autoGitPush, false, 'auto_push=false must disable Git push');
  assert.equal(flags.generate_playbooks, true);
  assert.equal(flags.generate_aap_configs, true, 'local Contoller YAML may still generate');
  // Legacy /api/bootstrap compatibility — prefer Generate Only for safe staged workflow.
  assert.equal(flags.apply_aap_configs, true);
  assert.equal(flags.bootstrap_apply_aap_configs, true);
  assert.equal(flags.bootstrap_controller_apply_aap_configs, true);
  assert.equal(isGenerationOnlySafe(data), false);
  assert.ok(
    generationOnlyBlockers(data).some((b) => /Contoller apply would run/i.test(b))
  );
});

test('Simulation Mode separates generate from Contoller apply and Git push', () => {
  const data = phaseALivePayload();
  const flags = deriveSimulationScaffoldingFlags(data);
  assert.equal(flags.autoGitPush, false);
  assert.equal(flags.generate_playbooks, true);
  assert.equal(flags.generate_aap_configs, true);
  assert.equal(flags.apply_aap_configs, false);
  assert.equal(flags.bootstrap_apply_aap_configs, false);
  assert.equal(flags.bootstrap_controller_apply_aap_configs, false);
  assert.equal(flags.generate_playbook_repo_git_push, false);
  assert.equal(isGenerationOnlySafe(data, { simulation: true }), true);
  assert.deepEqual(generationOnlyBlockers(data, { simulation: true }), []);
});

test('disposable remote: Phase-A additive candidate excludes secrets and preserves Grafana', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-pub-seq-'));
  const bare = path.join(root, 'remote.git');
  const seed = path.join(root, 'seed');
  const work = path.join(root, 'work');
  runGit(['init', '--bare', bare], root);
  runGit(['clone', bare, seed], root);
  fs.mkdirSync(path.join(seed, 'playbooks', 'grafana'), { recursive: true });
  fs.writeFileSync(
    path.join(seed, 'playbooks', 'grafana', 'ado-deploy-bootstrap.yml'),
    '---\n- hosts: localhost\n  tasks: []\n'
  );
  fs.mkdirSync(path.join(seed, 'configs', 'workflows'), { recursive: true });
  fs.writeFileSync(
    path.join(seed, 'configs', 'workflows', 'ado-openshift-workflow-bootstrap.wf.yml'),
    '---\ncontroller_workflows: []\n'
  );
  runGit(['add', '.'], seed);
  runGit(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'seed'], seed);
  runGit(['branch', '-M', 'summit-connect'], seed);
  runGit(['push', '-u', 'origin', 'summit-connect'], seed);
  runGit(['clone', '--branch', 'summit-connect', bare, work], root);

  const artifacts = [
    ['playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml', null],
    ['playbooks/rhel/ado-patch-host-bootstrap.yml', null],
    ['playbooks/satellite/ado-register-to-satellite-bootstrap.yml', null],
    ['configs/job_templates/ado-provision-openshift-virt-vm-bootstrap.jt.yml',
      'playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml'],
    ['configs/job_templates/ado-rhel-patch-host-bootstrap.jt.yml',
      'playbooks/rhel/ado-patch-host-bootstrap.yml'],
    ['configs/job_templates/ado-satellite-register-host-bootstrap.jt.yml',
      'playbooks/satellite/ado-register-to-satellite-bootstrap.yml']
  ];
  for (const [rel, playbook] of artifacts) {
    fs.mkdirSync(path.join(work, path.dirname(rel)), { recursive: true });
    const body = playbook
      ? `---\ncontroller_templates:\n- name: x\n  playbook: ${playbook}\n`
      : '---\n- hosts: localhost\n  tasks: []\n';
    fs.writeFileSync(path.join(work, rel), body);
  }
  fs.writeFileSync(path.join(work, '.vault_pass'), 'secret');
  fs.writeFileSync(path.join(work, 'ado-preflight-dev.json'), '{"aap":{"oauth_token":"tok"}}');
  fs.writeFileSync(path.join(work, 'ado-extra-vars.json'), '{"x":1}');

  const built = buildPublicationCandidate({
    repoDir: work,
    baseRef: 'origin/summit-connect',
    remoteUrl: 'file://remote.git',
    branch: 'summit-connect',
    mode: 'additive'
  });
  assert.equal(built.ok, true);
  const c = built.candidate;
  assert.equal(c.deleted.length, 0);
  assert.ok(c.added.some((p) => p.includes('ado-provision-openshift-virt')));
  assert.ok(c.added.some((p) => p.includes('ado-patch-host')));
  assert.ok(c.added.some((p) => p.includes('ado-register-to-satellite')));
  assert.ok(c.excluded.some((e) => e.path === '.vault_pass'));
  assert.ok(c.excluded.some((e) => e.path === 'ado-preflight-dev.json'));
  assert.ok(!c.selected.includes('.vault_pass'));

  const readyMissing = assessControllerPlaybookReadiness({
    repoDir: work,
    controllerPlaybooks: ['playbooks/grafana/ado-deploy-bootstrap.yml']
  });
  assert.equal(readyMissing.ready, false);
  assert.ok(readyMissing.missingOnController.length >= 1);

  // Default selection is additive (new files only) — no overwrite acks required.
  assert.ok(c.selected.every((p) => c.added.includes(p)));
  assert.ok(!c.selected.includes('playbooks/grafana/ado-deploy-bootstrap.yml'));
  const validated = validatePublishRequest(c, {
    selectedPaths: c.selected
  });
  assert.equal(validated.ok, true, validated.error || 'publish validation failed');
  assert.equal(validated.controllerApply, undefined);
  assert.equal(validated.launchJobs, undefined);

  fs.rmSync(root, { recursive: true, force: true });
});

test('publish/sync APIs are separate from Contoller bootstrap apply (contract)', () => {
  // Source-level contract: publish and project-sync handlers must not call scaffolding.
  const server = fs.readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
  const publishFn = server.slice(
    server.indexOf('app.post(\'/api/git/publish\''),
    server.indexOf('app.post(\'/api/controller/project-sync\'')
  );
  const syncFn = server.slice(
    server.indexOf('app.post(\'/api/controller/project-sync\''),
    server.indexOf('app.post(\'/api/controller/apply\'')
  );
  const applyFn = server.slice(
    server.indexOf('app.post(\'/api/controller/apply\''),
    server.indexOf('app.post(\'/api/bootstrap\'')
  );
  assert.match(publishFn, /controllerApply:\s*false/);
  assert.match(publishFn, /jobsLaunched:\s*false/);
  assert.doesNotMatch(publishFn, /handleScaffoldingRequest/);
  assert.match(syncFn, /controllerApply:\s*false/);
  assert.match(syncFn, /jobsLaunched:\s*false/);
  assert.doesNotMatch(syncFn, /handleScaffoldingRequest/);
  assert.match(syncFn, /\/projects\/\$\{lookup\.project\.id\}\/update\//);
  // Apply is a separate approved stage; live path may reuse scaffolding with apply-only flags.
  assert.match(applyFn, /applyOnly:\s*true/);
  assert.match(applyFn, /ADO_PREFLIGHT_ALLOW_CONTROLLER_APPLY/);
});
