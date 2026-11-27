/**
 * Authoritative execution context — Quick Action + Full Wizard must agree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolvePreferredOperation,
  buildBootstrapConsoleSummary,
  listInstallAapComponentLabels,
  browserDraftSecretReentryNotice,
  listFullWizardComponentCount
} from '../src/executionContext.mjs';
import { resolveStep6PrimaryAction } from '../src/step6ConsolePhase.mjs';
import {
  listRequiredSecretGaps,
  gitPersonalAccessTokenRequirement
} from '../src/preflightSecrets.mjs';
import { operationReviewCanContinue } from '../src/quickOperationRecap.mjs';
import { buildAapInstallDiscoveryInventory } from '../src/aapInstallDiscovery.mjs';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const emptyDiscovery = buildAapInstallDiscoveryInventory({
  apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
  namespace: 'aap-chad',
  platformList: { items: [] },
  pvcList: { items: [] },
  secretList: { items: [] },
  podList: { items: [] },
  errors: []
});

const installHelpers = {
  installAapTarget: () => 'openshift',
  aapInstallDiscoveryInventory: emptyDiscovery
};

function installAapData(overrides = {}) {
  return {
    environment: 'dev',
    domain: 'dev.rhlab',
    aap: {
      enabled: false,
      admin_password: 'admin',
      vault_password: 'vault',
      version: '27'
    },
    git: { token: '', auto_push: false },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.rhlab:6443',
      token: 'ocp-tok'
    },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap-chad',
        install_mode: 'fresh',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        install_eda: false,
        hub_storage_type: 'file',
        hub_storage_override: false,
        hub_storage_size: '20Gi',
        database_type: 'managed',
        postgres_storage: '',
        postgres_storage_size: '20Gi'
      }
    },
    components: [],
    selected_component_apps: [],
    ...overrides
  };
}

test('resolvePreferredOperation: UI focus wins, then payload install_aap', () => {
  const data = installAapData();
  assert.equal(
    resolvePreferredOperation({ activeQuickOperation: 'install-aap', data }),
    'install-aap'
  );
  assert.equal(
    resolvePreferredOperation({ activeQuickOperation: null, quickAction: null, data }),
    'install-aap'
  );
  assert.equal(
    resolvePreferredOperation({
      activeQuickOperation: null,
      data: { pre_installs: {}, components: [] }
    }),
    null
  );
});

test('Install AAP console summary never shows Components: 0 as the selection', () => {
  const data = installAapData();
  assert.equal(listFullWizardComponentCount(data), 0);
  assert.deepEqual(listInstallAapComponentLabels(data), ['Controller', 'Automation Hub']);
  const summary = buildBootstrapConsoleSummary({
    data,
    activeQuickOperation: null,
    bootstrapStatus: 'idle'
  });
  assert.equal(summary.preferredOperation, 'install-aap');
  assert.equal(summary.hideFullWizardComponentCount, true);
  assert.match(summary.selectionLabel, /Install AAP/i);
  assert.match(summary.selectionDetail, /Controller/);
  assert.match(summary.selectionDetail, /Hub/);
  assert.equal(summary.environmentName, 'dev');
  assert.equal(summary.targetApiHost, 'https://api.ocp-dev.dev.rhlab:6443');
  assert.equal(summary.primaryDisabled, false);
  assert.match(summary.primaryLabel, /AAP Install|Bootstrap/i);
});

test('Step 6 primary stays executable when activeQuickOperation was cleared but payload remains', () => {
  const data = installAapData();
  const preferred = resolvePreferredOperation({
    activeQuickOperation: null,
    quickAction: null,
    data
  });
  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'idle',
    aapEnabled: false,
    installAapMode: true,
    data,
    preferredOperation: preferred
  });
  assert.equal(primary.disabled, false);
  assert.match(primary.label, /AAP Install|Bootstrap/i);
});

test('Review and execution readiness agree for Install AAP + auto_push off', () => {
  const data = installAapData();
  const preferred = resolvePreferredOperation({ data });
  const helpers = installHelpers;
  assert.equal(operationReviewCanContinue(preferred, data, helpers), true);
  assert.deepEqual(listRequiredSecretGaps(data, { preferredOperation: preferred }), []);
  assert.equal(gitPersonalAccessTokenRequirement(data, preferred).required, false);
});

test('auto_push on + empty PAT blocks Review and Bootstrap the same way', () => {
  const data = installAapData({ git: { token: '', auto_push: true } });
  const preferred = 'install-aap';
  const helpers = installHelpers;
  assert.equal(operationReviewCanContinue(preferred, data, helpers), false);
  assert.ok(
    listRequiredSecretGaps(data, { preferredOperation: preferred })
      .some((g) => g.path === 'git.token')
  );
  const notice = browserDraftSecretReentryNotice(data);
  assert.equal(notice.cleared, true);
  assert.match(notice.message, /re-entered|reload/i);
});

test('browser draft reentry notice is quiet when auto_push off', () => {
  const notice = browserDraftSecretReentryNotice(installAapData());
  assert.equal(notice.cleared, false);
});

test('default wizard environment is prod — console must not confuse it with target API', () => {
  const data = installAapData({ environment: 'prod' });
  const summary = buildBootstrapConsoleSummary({ data, activeQuickOperation: 'install-aap' });
  assert.equal(summary.environmentName, 'prod');
  assert.equal(summary.targetApiHost, 'https://api.ocp-dev.dev.rhlab:6443');
  assert.notEqual(summary.environmentName, summary.targetApiHost);
});

test('App wires resolvePreferredOperation and console summary', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const app = readFileSync(join(root, 'src/App.jsx'), 'utf8');
  assert.match(app, /resolvePreferredOperation/);
  assert.match(app, /buildBootstrapConsoleSummary/);
  assert.match(app, /browserDraftSecretReentryNotice/);
  assert.match(app, /buildExecutionSummary/);
  const bar = readFileSync(join(root, 'src/ExecutionSummary.jsx'), 'utf8')
    + readFileSync(join(root, 'src/executionSummary.mjs'), 'utf8');
  assert.match(bar, /Environment/);
  assert.match(bar, /Target OpenShift API/);
  const draft = readFileSync(join(root, 'src/wizardDraftStore.mjs'), 'utf8');
  assert.match(draft, /activeQuickOperation/);
});
