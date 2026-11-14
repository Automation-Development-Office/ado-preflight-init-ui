import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  isHardBlockedSecretPath,
  buildPublicationCandidate,
  validatePublishRequest,
  assessControllerPlaybookReadiness,
  compareControllerScm,
  scanFileForSecrets
} = require('../git-publish-review.js');

function runGit(args, cwd) {
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-git-pub-'));
  const bare = path.join(root, 'remote.git');
  const seed = path.join(root, 'seed');
  const work = path.join(root, 'work');
  runGit(['init', '--bare', bare], root);
  runGit(['clone', bare, seed], root);
  fs.writeFileSync(path.join(seed, 'README.md'), '# remote\n');
  fs.mkdirSync(path.join(seed, 'playbooks', 'grafana'), { recursive: true });
  fs.writeFileSync(
    path.join(seed, 'playbooks', 'grafana', 'ado-deploy-bootstrap.yml'),
    '---\n- hosts: localhost\n  tasks: []\n'
  );
  fs.mkdirSync(path.join(seed, 'configs', 'workflows'), { recursive: true });
  fs.writeFileSync(
    path.join(seed, 'configs', 'workflows', 'ado-grafana-workflow-bootstrap.wf.yml'),
    '---\ncontroller_workflows: []\n'
  );
  runGit(['add', '.'], seed);
  runGit(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'seed'], seed);
  runGit(['branch', '-M', 'summit-connect'], seed);
  runGit(['push', '-u', 'origin', 'summit-connect'], seed);
  runGit(['clone', '--branch', 'summit-connect', bare, work], root);
  return { root, bare, work };
}

test('hard-blocks vault pass and plaintext preflight JSON', () => {
  assert.equal(isHardBlockedSecretPath('.vault_pass'), true);
  assert.equal(isHardBlockedSecretPath('ado-extra-vars.json'), true);
  assert.equal(isHardBlockedSecretPath('ado-preflight-dev.json'), true);
  assert.equal(isHardBlockedSecretPath('ado-preflight-dev.json.vault.yml'), false);
  assert.equal(isHardBlockedSecretPath('playbooks/rhel/ado-patch-host-bootstrap.yml'), false);
});

test('secret scan blocks private keys and flags encrypted vaults for review', () => {
  const keyHits = scanFileForSecrets('group_vars/all/dev/machine.yml', '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n');
  assert.ok(keyHits.some((f) => f.severity === 'block'));
  const vaultHits = scanFileForSecrets('group_vars/all/dev/vault_rhel.yml', '$ANSIBLE_VAULT;1.1;AES256\n00');
  assert.ok(vaultHits.some((f) => f.severity === 'review'));
});

test('additive candidate preserves existing Grafana automation and excludes secrets', () => {
  const { work, root } = makeRepo();
  fs.mkdirSync(path.join(work, 'playbooks', 'provision'), { recursive: true });
  fs.writeFileSync(
    path.join(work, 'playbooks', 'provision', 'ado-provision-openshift-virt-vm-bootstrap.yml'),
    '---\n- name: provision\n  hosts: localhost\n  tasks: []\n'
  );
  fs.mkdirSync(path.join(work, 'configs', 'job_templates'), { recursive: true });
  fs.writeFileSync(
    path.join(work, 'configs', 'job_templates', 'ado-provision-openshift-virt-vm-bootstrap.jt.yml'),
    '---\ncontroller_templates:\n- name: DEV | Provision\n  playbook: playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml\n'
  );
  fs.writeFileSync(path.join(work, '.vault_pass'), 'secretpass');
  fs.writeFileSync(path.join(work, 'ado-preflight-dev.json'), '{"aap":{"oauth_token":"tok"}}');
  fs.writeFileSync(path.join(work, 'ado-extra-vars.json'), '{"machine_credential":{"ssh_key_data":"KEY"}}');
  fs.mkdirSync(path.join(work, 'group_vars', 'all', 'dev'), { recursive: true });
  fs.writeFileSync(
    path.join(work, 'group_vars', 'all', 'dev', 'vault_rhel.yml'),
    '$ANSIBLE_VAULT;1.1;AES256\n00'
  );

  const result = buildPublicationCandidate({
    repoDir: work,
    baseRef: 'origin/summit-connect',
    remoteUrl: 'file://remote.git',
    branch: 'summit-connect',
    mode: 'additive'
  });
  assert.equal(result.ok, true);
  assert.ok(result.candidate.added.includes('playbooks/provision/ado-provision-openshift-virt-vm-bootstrap.yml'));
  assert.ok(result.candidate.added.includes('configs/job_templates/ado-provision-openshift-virt-vm-bootstrap.jt.yml'));
  assert.equal(result.candidate.deleted.length, 0);
  assert.ok(result.candidate.excluded.some((e) => e.path === '.vault_pass'));
  assert.ok(result.candidate.excluded.some((e) => e.path === 'ado-preflight-dev.json'));
  assert.ok(result.candidate.vaultReview.includes('group_vars/all/dev/vault_rhel.yml'));
  assert.match(result.candidate.plainEnglish, /Will not delete existing remote automation/);
  assert.ok(!result.candidate.selected.includes('.vault_pass'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('validatePublishRequest blocks secrets and unacknowledged vault/overwrites', () => {
  const candidate = {
    added: ['playbooks/a.yml'],
    modified: ['group_vars/all/dev/infra_config_vars.yml'],
    deleted: [],
    blocked: ['.vault_pass'],
    vaultReview: ['group_vars/all/dev/vault_rhel.yml'],
    selected: ['playbooks/a.yml'],
    mode: 'additive'
  };
  assert.equal(
    validatePublishRequest(candidate, { selectedPaths: ['.vault_pass'] }).ok,
    false
  );
  assert.equal(
    validatePublishRequest(candidate, {
      selectedPaths: ['group_vars/all/dev/vault_rhel.yml', 'playbooks/a.yml']
    }).ok,
    false
  );
  assert.equal(
    validatePublishRequest(candidate, {
      selectedPaths: ['group_vars/all/dev/infra_config_vars.yml']
    }).ok,
    false
  );
  const ok = validatePublishRequest(candidate, {
    selectedPaths: [
      'playbooks/a.yml',
      'group_vars/all/dev/infra_config_vars.yml',
      'group_vars/all/dev/vault_rhel.yml'
    ],
    acknowledgeOverwritePaths: ['group_vars/all/dev/infra_config_vars.yml'],
    acknowledgeVaultPaths: ['group_vars/all/dev/vault_rhel.yml']
  });
  // vault/modified must also be in allowed change set — vault file not in added/modified here
  assert.equal(ok.ok, false);

  candidate.added.push('group_vars/all/dev/vault_rhel.yml');
  const ok2 = validatePublishRequest(candidate, {
    selectedPaths: [
      'playbooks/a.yml',
      'group_vars/all/dev/infra_config_vars.yml',
      'group_vars/all/dev/vault_rhel.yml'
    ],
    acknowledgeOverwritePaths: ['group_vars/all/dev/infra_config_vars.yml'],
    acknowledgeVaultPaths: ['group_vars/all/dev/vault_rhel.yml']
  });
  assert.equal(ok2.ok, true);
});

test('Controller playbook readiness and SCM mismatch helpers', () => {
  const { work, root } = makeRepo();
  fs.mkdirSync(path.join(work, 'configs', 'job_templates'), { recursive: true });
  fs.mkdirSync(path.join(work, 'playbooks', 'rhel'), { recursive: true });
  fs.writeFileSync(
    path.join(work, 'playbooks', 'rhel', 'ado-patch-host-bootstrap.yml'),
    '---\n- hosts: all\n  tasks: []\n'
  );
  fs.writeFileSync(
    path.join(work, 'configs', 'job_templates', 'ado-rhel-patch-host-bootstrap.jt.yml'),
    '---\ncontroller_templates:\n- name: patch\n  playbook: playbooks/rhel/ado-patch-host-bootstrap.yml\n'
  );
  const missing = assessControllerPlaybookReadiness({
    repoDir: work,
    controllerPlaybooks: ['playbooks/grafana/ado-deploy-bootstrap.yml']
  });
  assert.equal(missing.ready, false);
  assert.ok(missing.missingOnController.includes('playbooks/rhel/ado-patch-host-bootstrap.yml'));

  const ready = assessControllerPlaybookReadiness({
    repoDir: work,
    controllerPlaybooks: ['playbooks/rhel/ado-patch-host-bootstrap.yml']
  });
  assert.equal(ready.ready, true);

  const scm = compareControllerScm({
    formGitUrl: 'https://gitlab.example/bootstrap-sample.git',
    formBranch: 'summit-connect',
    controllerScmUrl: 'https://gitlab.example/other.git',
    controllerScmBranch: 'summit-connect'
  });
  assert.equal(scm.match, false);
  assert.match(scm.message, /does not match/i);
  fs.rmSync(root, { recursive: true, force: true });
});

test('publish validation never implies Controller apply or job launch', () => {
  const candidate = {
    added: ['playbooks/a.yml'],
    modified: [],
    deleted: [],
    blocked: [],
    vaultReview: [],
    selected: ['playbooks/a.yml'],
    mode: 'additive'
  };
  const result = validatePublishRequest(candidate, { selectedPaths: ['playbooks/a.yml'] });
  assert.equal(result.ok, true);
  assert.equal(result.controllerApply, undefined);
  assert.equal(result.launchJobs, undefined);
});
