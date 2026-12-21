import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessBootstrapGenerationCompleteness,
  expectedPlaybooksForSelection,
  CERT_MANAGER_DEPLOY_PLAYBOOK,
  DEFAULT_INGRESS_PLAYBOOK
} from '../src/bootstrapGenerationCompleteness.mjs';

function nfsOnly(overrides = {}) {
  return {
    environment: 'dev',
    components: ['openshift'],
    component_options: {
      openshift: ['storage_class'],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    component_apps: {
      openshift: [],
      rhel: [],
      patching: [],
      satellite: [],
      aws: [],
      provision: []
    },
    aap: { enabled: false },
    openshift: {
      storage_class_nfs: true,
      storage_class_iscsi: false,
      install_nfs_during_bootstrap: true,
      nfs_create_test_pvc: true
    },
    ...overrides
  };
}

test('failed Bootstrap never reports generation completeness ok for NFS', () => {
  const result = assessBootstrapGenerationCompleteness({
    data: nfsOnly(),
    playbookPaths: [
      'playbooks/openshift/ado-create-htpass-user-bootstrap.yml'
    ],
    ansibleExitCode: 2
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((msg) => /exited with code 2/i.test(msg)));
  assert.ok(
    result.errors.some((msg) => /prior-run leftover|does not match the current selection/i.test(msg))
  );
  assert.ok(result.expected.includes('playbooks/openshift/ado-install-nfs-csi-bootstrap.yml'));
});

test('empty expected cert-manager alone is not ok when Ansible failed', () => {
  const result = assessBootstrapGenerationCompleteness({
    data: {
      components: ['openshift'],
      component_options: { openshift: [] },
      component_apps: { openshift: [] },
      aap: { enabled: false }
    },
    playbookPaths: [],
    ansibleExitCode: 2
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((msg) => /exited with code 2/i.test(msg)));
});

test('successful NFS generation with matching plan is ok', () => {
  const data = nfsOnly();
  const playbook = 'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml';
  assert.ok(expectedPlaybooksForSelection(data).includes(playbook));
  const result = assessBootstrapGenerationCompleteness({
    data,
    playbookPaths: [playbook],
    ansibleExitCode: 0
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.matched, [playbook]);
});

test('HTPasswd leftover plan is incomplete for NFS selection even on exit 0', () => {
  const result = assessBootstrapGenerationCompleteness({
    data: nfsOnly(),
    playbookPaths: [
      'playbooks/openshift/ado-create-htpass-user-bootstrap.yml'
    ],
    ansibleExitCode: 0
  });
  assert.equal(result.ok, false);
  assert.ok(result.missing.includes('playbooks/openshift/ado-install-nfs-csi-bootstrap.yml'));
});

test('ingress selection still requires the dedicated ingress playbook', () => {
  const data = {
    components: ['openshift'],
    component_options: { openshift: ['update_default_ingress'] },
    component_apps: { openshift: [] },
    component_config: { cert_manager: { update_default_ingress: true } },
    aap: { enabled: false }
  };
  const onlyDeploy = assessBootstrapGenerationCompleteness({
    data,
    playbookPaths: [CERT_MANAGER_DEPLOY_PLAYBOOK],
    ansibleExitCode: 0
  });
  assert.equal(onlyDeploy.ok, false);
  assert.ok(onlyDeploy.missing.includes(DEFAULT_INGRESS_PLAYBOOK));

  const both = assessBootstrapGenerationCompleteness({
    data: {
      ...data,
      component_apps: { openshift: ['cert_manager'] }
    },
    playbookPaths: [CERT_MANAGER_DEPLOY_PLAYBOOK, DEFAULT_INGRESS_PLAYBOOK],
    ansibleExitCode: 0
  });
  assert.equal(both.ok, true);
});

function rhbkOauthData(overrides = {}) {
  return {
    environment: 'dev',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: {
      openshift: ['oauth_rhbk'],
      rhbk: ['install', 'client_scopes', 'realm', 'client']
    },
    aap: { enabled: false },
    ...overrides
  };
}

const RHBK_DEPLOY = 'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml';
const RHBK_CLIENT = 'playbooks/rhbk/ado-manage-client-bootstrap.yml';
const RHBK_SCOPES = 'playbooks/rhbk/ado-manage-client-scope-bootstrap.yml';
const RHBK_ORCHESTRATE = 'playbooks/rhbk/ado-rhbk-orchestrate-bootstrap.yml';
const OAUTH_RHBK = 'playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml';

test('RHBK + OAuth expects deploy, oauth, client, client-scopes, and realm playbooks', () => {
  const data = rhbkOauthData();
  const expected = expectedPlaybooksForSelection(data);
  assert.ok(expected.includes(RHBK_DEPLOY));
  assert.ok(expected.includes(OAUTH_RHBK));
  assert.ok(expected.includes(RHBK_CLIENT));
  assert.ok(expected.includes(RHBK_SCOPES));
  // Realm is a dedicated Day-2 playbook even when Install is also selected.
  assert.ok(expected.includes('playbooks/rhbk/ado-manage-realm-bootstrap.yml'));
});

test('RHBK + OAuth completeness ok when all expected playbooks are present', () => {
  const data = rhbkOauthData();
  const result = assessBootstrapGenerationCompleteness({
    data,
    playbookPaths: [
      RHBK_DEPLOY,
      OAUTH_RHBK,
      RHBK_CLIENT,
      RHBK_SCOPES,
      RHBK_ORCHESTRATE,
      'playbooks/rhbk/ado-manage-realm-bootstrap.yml'
    ],
    ansibleExitCode: 0
  });
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.ok(result.matched.includes(OAUTH_RHBK));
});

test('RHBK + OAuth completeness fails when OAuth playbook is missing from the plan', () => {
  const data = rhbkOauthData();
  const result = assessBootstrapGenerationCompleteness({
    data,
    playbookPaths: [
      RHBK_DEPLOY,
      RHBK_CLIENT,
      RHBK_SCOPES,
      'playbooks/rhbk/ado-manage-realm-bootstrap.yml'
    ],
    ansibleExitCode: 0
  });
  assert.equal(result.ok, false);
  assert.ok(result.missing.includes(OAUTH_RHBK));
  assert.ok(result.errors.some((msg) => /ado-configure-oauth-with-rhbk-bootstrap/i.test(msg)));
});

test('RHBK install only does not require OAuth playbook', () => {
  const data = rhbkOauthData({
    component_options: { openshift: [], rhbk: ['install'] }
  });
  const expected = expectedPlaybooksForSelection(data);
  assert.ok(expected.includes(RHBK_DEPLOY));
  assert.ok(!expected.includes(OAUTH_RHBK));
  const result = assessBootstrapGenerationCompleteness({
    data,
    playbookPaths: [RHBK_DEPLOY, RHBK_ORCHESTRATE],
    ansibleExitCode: 0
  });
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('OpenShift OAuth only expects the OAuth playbook', () => {
  const data = rhbkOauthData({
    component_apps: { openshift: [] },
    component_options: { openshift: ['oauth_rhbk'], rhbk: [] }
  });
  const expected = expectedPlaybooksForSelection(data);
  assert.ok(expected.includes(OAUTH_RHBK));
  assert.ok(!expected.includes(RHBK_DEPLOY));
});

const RHBK_FEDERATION = 'playbooks/rhbk/ado-realm-bootstrap.yml';
const RHBK_MAPPER = 'playbooks/rhbk/ado-setup-mapper-bootstrap.yml';

function rhbkDay2Data(overrides = {}) {
  return {
    environment: 'dev',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: {
      openshift: [],
      rhbk: ['federation', 'group_mapper', 'client_scopes']
    },
    aap: { enabled: true },
    ...overrides
  };
}

test('RHBK Day 2 Using AAP does not require the install playbook', () => {
  const data = rhbkDay2Data();
  const expected = expectedPlaybooksForSelection(data);
  assert.ok(!expected.includes(RHBK_DEPLOY), expected.join('\n'));
  assert.ok(expected.includes(RHBK_FEDERATION));
  assert.ok(expected.includes(RHBK_MAPPER));
  assert.ok(expected.includes(RHBK_SCOPES));
  const result = assessBootstrapGenerationCompleteness({
    data,
    playbookPaths: [RHBK_ORCHESTRATE, RHBK_FEDERATION, RHBK_MAPPER, RHBK_SCOPES],
    ansibleExitCode: 0
  });
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('RHBK Day 2 Without AAP expects orchestrator and selected children, not install', () => {
  const data = rhbkDay2Data({ aap: { enabled: false } });
  const expected = expectedPlaybooksForSelection(data);
  assert.ok(!expected.includes(RHBK_DEPLOY), expected.join('\n'));
  assert.ok(expected.includes(RHBK_ORCHESTRATE));
  assert.ok(expected.includes(RHBK_FEDERATION));
  assert.ok(expected.includes(RHBK_MAPPER));
  assert.ok(expected.includes(RHBK_SCOPES));
  const result = assessBootstrapGenerationCompleteness({
    data,
    playbookPaths: [RHBK_ORCHESTRATE, RHBK_FEDERATION, RHBK_MAPPER, RHBK_SCOPES],
    ansibleExitCode: 0
  });
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('parent RHBK selection alone does not expect Deploy RHBK', () => {
  const data = rhbkDay2Data({
    component_options: { openshift: [], rhbk: [] }
  });
  const expected = expectedPlaybooksForSelection(data);
  assert.ok(!expected.includes(RHBK_DEPLOY), expected.join('\n'));
});
