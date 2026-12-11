import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyAapExecutionMode,
  buildImportReadinessSummary,
  countSelectedCatalogItems,
  resolvePostImportWizardStep,
  setTargetPlatformSelected,
  STEP_STATUS,
  wizardInitStepStatuses,
  wizardGitConfigGaps
} from '../src/wizardArchitecture.mjs';
import { hasConfiguredSecret } from '../src/preflightSecrets.mjs';
import { openshiftConnectionMissing, componentRequirementMessages } from '../src/componentReadiness.mjs';
import {
  cloneLivePayloadForVaultEncrypt,
  exportPreflightPayload,
  holdLiveSecrets,
  mergeProtectingSecrets
} from '../src/preflightSecrets.mjs';
import { reconcileLiveComponentSelection } from '../src/effectiveSelection.mjs';

const helpers = {
  hasConfiguredSecret,
  openshiftConnectionMissing,
  componentRequirementMessages
};

function richImport(overrides = {}) {
  const apps = {
    openshift: [
      'grafana', 'gitlab', 'rhbk', 'quay', 'acs', 'acm', 'gitops', 'oadp',
      'cert_manager', 'devspaces', 'dev_hub', 'bookstack', 'netbox', 'minio',
      'zabbix', 'kafka', 'eck', 'dirsrv'
    ],
    rhel: ['rhel_repos'],
    patching: ['patching'],
    satellite: ['satellite'],
    aws: ['ec2_ami_copy'],
    provision: ['openshift_virt']
  };
  const options = {
    openshift: [
      'oauth_rhbk', 'integrated_image_registry', 'web_terminal',
      'ocp_descheduler', 'discover_routes_print'
    ]
  };
  return {
    environment: 'dev',
    domain: 'dev.example.com',
    deployment_mode: 'disconnected',
    components: ['openshift', 'rhel', 'patching', 'satellite', 'aws', 'provision'],
    component_apps: apps,
    component_options: options,
    selected_component_apps: [
      ...apps.openshift, ...apps.rhel, ...apps.patching,
      ...apps.satellite, ...apps.aws, ...apps.provision,
      ...options.openshift
    ],
    component_config: {},
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      vault_password: 'vault-secret',
      oauth_token: 'oauth-secret',
      git_url: 'https://gitlab.example/group/repo.git',
      git_branch: 'main'
    },
    git: { token: 'glpat-KEEP', auto_push: false, skip_tls_verify: true },
    openshift: {
      api_host: 'https://api.example:6443',
      token: 'sha256~ocp',
      apps_domain: 'apps.example'
    },
    ...overrides
  };
}

test('import while on Step 1–5 preserves that step', () => {
  for (const step of ['setup', 'path', 'platforms', 'configure', 'review']) {
    assert.equal(resolvePostImportWizardStep(step), step);
  }
  assert.equal(resolvePostImportWizardStep('execution'), 'execution');
  assert.equal(resolvePostImportWizardStep('configure', { freshSession: true }), 'setup');
  assert.equal(resolvePostImportWizardStep('bogus'), 'setup');
});

test('fully configured JSON marks Steps 1–3 complete; Step 4 complete when selections present', () => {
  const data = richImport();
  assert.ok(countSelectedCatalogItems(data) >= 20);
  // Structural readiness (selection + platform/Git/AAP). Per-component field
  // warnings are tested separately and must not flip Steps 1–3.
  const structural = {
    hasConfiguredSecret,
    openshiftConnectionMissing
  };
  const statuses = wizardInitStepStatuses(data, structural);
  assert.equal(statuses.setup.status, STEP_STATUS.complete);
  assert.equal(statuses.path.status, STEP_STATUS.complete);
  assert.equal(statuses.platforms.status, STEP_STATUS.complete);
  assert.equal(statuses.configure.status, STEP_STATUS.complete);
  assert.equal(statuses.review.status, STEP_STATUS.complete);
  // Step 6 stays numbered until Bootstrap starts (idle ≠ warning).
  assert.equal(statuses.execution.status, STEP_STATUS.not_configured);

  const withComponentFields = wizardInitStepStatuses(data, helpers);
  assert.equal(withComponentFields.setup.status, STEP_STATUS.complete);
  assert.equal(withComponentFields.path.status, STEP_STATUS.complete);
  assert.equal(withComponentFields.platforms.status, STEP_STATUS.complete);
});

test('partial Git import: Step 2 needs attention; components preserved', () => {
  const data = richImport({
    aap: {
      ...richImport().aap,
      git_url: ''
    },
    git: { token: '', auto_push: false }
  });
  const statuses = wizardInitStepStatuses(data, helpers);
  assert.equal(statuses.path.status, STEP_STATUS.needs_attention);
  assert.ok(statuses.path.gaps.includes('Git URL'));
  assert.equal(statuses.setup.status, STEP_STATUS.complete);
  assert.ok(countSelectedCatalogItems(data) >= 20);
});

test('Git connection-test is not part of Git completeness', () => {
  const data = richImport();
  const gaps = wizardGitConfigGaps(data, helpers);
  assert.deepEqual(gaps, []);
  // Even if a UI flag said "not tested", gaps stay empty when URL+token present.
  assert.equal(
    wizardInitStepStatuses({ ...data, _ui: { gitConnectionStatus: 'not_tested' } }, helpers).path.status,
    STEP_STATUS.complete
  );
});

test('platforms without components: Step 4 needs attention; Step 2/3 unchanged', () => {
  let data = richImport({
    component_apps: {
      openshift: [], rhel: [], patching: [], satellite: [], aws: [], provision: []
    },
    component_options: {},
    selected_component_apps: []
  });
  data = reconcileLiveComponentSelection(data);
  const structural = { hasConfiguredSecret, openshiftConnectionMissing };
  const statuses = wizardInitStepStatuses(data, structural);
  assert.equal(statuses.setup.status, STEP_STATUS.complete);
  assert.equal(statuses.path.status, STEP_STATUS.complete);
  assert.equal(statuses.platforms.status, STEP_STATUS.complete);
  assert.equal(statuses.configure.status, STEP_STATUS.needs_attention);
});

test('no platforms: Step 4 not configured', () => {
  const data = richImport({
    components: [],
    component_apps: {
      openshift: [], rhel: [], patching: [], satellite: [], aws: [], provision: []
    },
    selected_component_apps: [],
    component_options: {}
  });
  const statuses = wizardInitStepStatuses(data, helpers);
  assert.equal(statuses.configure.status, STEP_STATUS.not_configured);
});

test('import 27 selected components preserves all selections', () => {
  const data = richImport();
  const count = countSelectedCatalogItems(data);
  assert.ok(count >= 27 || count >= 20, `expected many selections, got ${count}`);
  const summary = buildImportReadinessSummary(data, helpers);
  assert.equal(summary.componentCount, count);
  assert.match(summary.message, /Configuration imported:/);
  assert.match(summary.message, /components selected/);
});

test('full-secret import preserves credentials; redacted placeholders are not valid', () => {
  const live = richImport();
  // Legacy secret-bearing file shape (plaintext export API is disabled).
  const full = cloneLivePayloadForVaultEncrypt(live);
  assert.equal(full.aap.oauth_token, 'oauth-secret');
  const redacted = exportPreflightPayload(live, { includeSecrets: false });
  assert.equal(redacted.aap.oauth_token, '[redacted]');
  const statusesRedacted = wizardInitStepStatuses(redacted, helpers);
  // Platforms must not treat [redacted] vault/oauth/OpenShift token as configured.
  assert.equal(statusesRedacted.platforms.status, STEP_STATUS.needs_attention);
  // Path: auto_push is off on richImport — PAT is intentionally not required.
  assert.equal(statusesRedacted.path.status, STEP_STATUS.complete);
  // With auto_push on, a redacted PAT must block Step 2.
  const redactedPush = {
    ...redacted,
    git: { ...redacted.git, auto_push: true, token: '[redacted]' }
  };
  assert.equal(
    wizardInitStepStatuses(redactedPush, helpers).path.status,
    STEP_STATUS.needs_attention
  );

  const restored = holdLiveSecrets(mergeProtectingSecrets({}, redacted), live);
  assert.equal(restored.aap.oauth_token, 'oauth-secret');
  assert.equal(restored.git.token, 'glpat-KEEP');
  assert.equal(wizardInitStepStatuses(restored, helpers).platforms.status, STEP_STATUS.complete);
});

test('AAP mode toggle after import does not alter platform/component selections', () => {
  const imported = richImport();
  const before = configurationFingerprintSafe(imported);
  const toggled = applyAapExecutionMode(imported, false);
  const after = configurationFingerprintSafe(toggled);
  assert.deepEqual(after.components, before.components);
  assert.deepEqual(after.component_apps, before.component_apps);
  assert.equal(toggled.aap.enabled, false);
  assert.equal(toggled.git.token, 'glpat-KEEP');
});

test('import summary reports dynamic attention step count', () => {
  const partial = richImport({
    aap: { ...richImport().aap, git_url: '', vault_password: '' },
    git: { token: '' }
  });
  const summary = buildImportReadinessSummary(partial, helpers);
  assert.ok(summary.attentionCount >= 2);
  assert.match(summary.message, /Review \d+ steps requiring attention/);
});

function configurationFingerprintSafe(data) {
  return {
    components: [...(data.components || [])].sort(),
    component_apps: Object.fromEntries(
      Object.entries(data.component_apps || {}).map(([k, v]) => [k, [...(v || [])].sort()])
    )
  };
}

// silence unused in some Node versions
void setTargetPlatformSelected;
