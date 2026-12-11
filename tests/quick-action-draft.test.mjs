import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyQuickDraft,
  diffQuickDraft,
  isProtectedQuickPath,
  resolveLiveFormSource
} from '../src/quickActionDraft.mjs';
import {
  exportPreflightPayload,
  holdLiveSecrets,
  mergeProtectingSecrets,
  stripSecretsForBrowserPersistence,
  cloneLivePayloadForVaultEncrypt
} from '../src/preflightExport.mjs';

const wizard = {
  environment: 'prod',
  components: ['openshift'],
  component: 'openshift',
  aap: { enabled: true, hostname: 'aap.example.com', admin_password: 'keep-me', version: '27' },
  pre_installs: {
    install_aap: false,
    openshift_agent_enabled: false,
    openshift_agent_flag: false,
    aap: { install_target: 'openshift', standalone_hostname: 'vm.example.com' }
  },
  component_config: { aap: { namespace: 'aap', deployment_version: '2.6' } },
  openshift: { api_host: 'https://api.example.com:6443' }
};

test('protected paths are the mode, install flags, and platform checkboxes', () => {
  assert.equal(isProtectedQuickPath('aap.enabled'), true);
  assert.equal(isProtectedQuickPath('pre_installs.install_aap'), true);
  assert.equal(isProtectedQuickPath('pre_installs.openshift_agent_enabled'), true);
  assert.equal(isProtectedQuickPath('pre_installs.openshift_agent_flag'), true);
  assert.equal(isProtectedQuickPath('components'), true);
  assert.equal(isProtectedQuickPath('components.0'), true);
  assert.equal(isProtectedQuickPath('component'), true);
  assert.equal(isProtectedQuickPath('aap.hostname'), false);
  assert.equal(isProtectedQuickPath('pre_installs.aap.install_target'), false);
  assert.equal(isProtectedQuickPath('component_config.aap.namespace'), false);
});

test('review diff does not treat mode changes as wizard edits', () => {
  const draft = JSON.parse(JSON.stringify(wizard));
  draft.aap.enabled = false;
  draft.pre_installs.install_aap = true;
  draft.pre_installs.openshift_agent_enabled = true;
  draft.components = ['rhel'];
  draft.aap.hostname = 'install.example.com';
  draft.pre_installs.aap.install_target = 'rhel';
  draft.pre_installs.aap.standalone_hostname = 'vm.example.com';
  draft.component_config.aap.namespace = 'aap-install';
  draft.aap.admin_password = 'new-secret';

  const diff = diffQuickDraft(wizard, draft);
  const changed = diff.changes.map(change => change.path);
  const held = diff.held.map(change => change.path);

  assert.ok(changed.includes('aap.hostname'));
  assert.ok(changed.includes('pre_installs.aap.install_target'));
  assert.ok(changed.includes('component_config.aap.namespace'));
  assert.ok(changed.includes('aap.admin_password'));
  assert.equal(changed.includes('aap.enabled'), false);
  assert.equal(changed.includes('pre_installs.install_aap'), false);
  assert.equal(changed.includes('pre_installs.openshift_agent_enabled'), false);
  assert.equal(changed.includes('components'), false);
  assert.ok(held.includes('aap.enabled'));
  assert.ok(held.includes('pre_installs.install_aap'));
  assert.ok(held.includes('pre_installs.openshift_agent_enabled'));
  assert.ok(held.includes('components'));

  const secret = diff.changes.find(change => change.path === 'aap.admin_password');
  assert.equal(secret.display, 'secret updated');
  assert.equal(secret.display.includes('new-secret'), false);
  assert.equal(secret.display.includes('keep-me'), false);
});

test('apply copies install fields and leaves wizard mode untouched', () => {
  const draft = JSON.parse(JSON.stringify(wizard));
  draft.aap.enabled = false;
  draft.pre_installs.install_aap = true;
  draft.pre_installs.openshift_agent_enabled = true;
  draft.components = [];
  draft.aap.hostname = 'install.example.com';
  draft.pre_installs.aap.install_target = 'rhel';
  draft.pre_installs.aap.standalone_hostname = 'vm.lab.example';
  draft.component_config.aap.namespace = 'aap';
  draft.component_config.aap.deployment_version = '2.7';
  draft.openshift.api_host = 'https://api.example.com:6443';

  const applied = applyQuickDraft(wizard, draft);

  assert.equal(wizard.aap.enabled, true);
  assert.equal(wizard.pre_installs.install_aap, false);
  assert.equal(wizard.components[0], 'openshift');
  assert.equal(applied.aap.enabled, true);
  assert.equal(applied.pre_installs.install_aap, false);
  assert.equal(applied.pre_installs.openshift_agent_enabled, false);
  assert.deepEqual(applied.components, ['openshift']);
  assert.equal(applied.aap.hostname, 'install.example.com');
  assert.equal(applied.pre_installs.aap.install_target, 'rhel');
  assert.equal(applied.pre_installs.aap.standalone_hostname, 'vm.lab.example');
  assert.equal(applied.component_config.aap.namespace, 'aap');
  assert.equal(applied.component_config.aap.deployment_version, '2.7');
});

test('an untouched draft has nothing to apply', () => {
  const draft = JSON.parse(JSON.stringify(wizard));
  const diff = diffQuickDraft(wizard, draft);
  assert.equal(diff.changes.length, 0);
  assert.equal(diff.held.length, 0);
  const applied = applyQuickDraft(wizard, draft);
  assert.equal(applied.aap.hostname, wizard.aap.hostname);
  assert.equal(applied.aap.enabled, wizard.aap.enabled);
  assert.equal(applied.pre_installs.install_aap, false);
});

test('live export source uses Install AAP draft Admin/Vault passwords, not stale wizardData', () => {
  const wizardData = {
    aap: { admin_password: '', vault_password: 'wizard-vault' },
    component_config: { aap: { namespace: 'aap' } }
  };
  const quickDraft = {
    aap: { admin_password: 'draft-admin', vault_password: 'draft-vault' },
    component_config: { aap: { namespace: 'aap' } }
  };
  const live = resolveLiveFormSource({
    quickAction: 'install-aap',
    quickDraft,
    wizardData
  });
  assert.equal(live.aap.admin_password, 'draft-admin');
  assert.equal(live.aap.vault_password, 'draft-vault');
  assert.equal(live.component_config.aap.namespace, 'aap');

  const withSecrets = cloneLivePayloadForVaultEncrypt(live);
  assert.equal(withSecrets.aap.admin_password, 'draft-admin');
  assert.equal(withSecrets.aap.vault_password, 'draft-vault');

  const redacted = exportPreflightPayload(live, { includeSecrets: false });
  assert.equal(redacted.aap.admin_password, '[redacted]');
  assert.equal(redacted.aap.vault_password, '[redacted]');
  assert.equal(redacted._scrubbed, true);

  // Redacted import must not wipe session secrets that were already populated.
  const restored = holdLiveSecrets(
    mergeProtectingSecrets({}, redacted),
    live
  );
  assert.equal(restored.aap.admin_password, 'draft-admin');
  assert.equal(restored.aap.vault_password, 'draft-vault');

  // Full-secret round-trip restores both keys.
  const reimported = holdLiveSecrets(
    mergeProtectingSecrets({}, withSecrets),
    {}
  );
  assert.equal(reimported.aap.admin_password, 'draft-admin');
  assert.equal(reimported.aap.vault_password, 'draft-vault');
});

test('browser draft persistence strips secrets (never stores passwords in localStorage)', () => {
  const stripped = stripSecretsForBrowserPersistence({
    environment: 'dev',
    aap: { admin_password: 'keep-out', vault_password: 'also-out', organization: 'DEV' },
    git: { token: 'pat' }
  });
  assert.equal(stripped.aap.admin_password, '');
  assert.equal(stripped.aap.vault_password, '');
  assert.equal(stripped.git.token, '');
  assert.equal(stripped.aap.organization, 'DEV');
  assert.equal(stripped.environment, 'dev');
});
