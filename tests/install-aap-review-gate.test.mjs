/**
 * Install AAP on OpenShift: what the Review gate blocks, and what it allows.
 *
 * Eight older Review tests used fixtures with no Discover inventory and no Install mode, so
 * they failed once that gate existed. They now satisfy it honestly. This file keeps the
 * other half: every way of NOT satisfying it stays blocked, through the real
 * operationReviewCanContinue / buildOperationRecap / wizardInitStepStatuses.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildAapInstallDiscoveryInventory, buildAapCleanReinstallPlan } from '../src/aapInstallDiscovery.mjs';
import { buildOperationRecap, operationReviewCanContinue } from '../src/quickOperationRecap.mjs';
import { STEP_STATUS, wizardInitStepStatuses } from '../src/wizardArchitecture.mjs';
import { hasConfiguredSecret } from '../src/preflightSecrets.mjs';
import { openshiftConnectionMissing } from '../src/componentReadiness.mjs';
import { cleanInstallInventory, installReadyHelpers, withInstallMode } from './helpers/installAapDiscovery.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.ocp-dev.dev.rhlab:6443';

function validInstall(overrides = {}) {
  return {
    environment: 'dev',
    aap: { admin_password: 'admin', vault_password: 'vault', version: '27', enabled: false },
    git: { auto_push: false, token: '' },
    openshift: { api_host: API, token: 'tok' },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap',
        install_controller: true,
        install_hub: false,
        database_type: 'managed',
        postgres_storage: 'synology-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    },
    ...overrides
  };
}

const canContinue = (source, helpers) => operationReviewCanContinue('install-aap', source, helpers);
const missingText = (source, helpers) => buildOperationRecap('install-aap', source, helpers).missing.join('\n');

// ---------------------------------------------------------------- allowed

test('Fresh and Resume pass when Discover found a clear namespace', () => {
  for (const mode of ['fresh', 'resume']) {
    const source = withInstallMode(validInstall(), mode);
    assert.equal(canContinue(source, installReadyHelpers(source)), true, mode);
  }
});

// ---------------------------------------------------------------- blocked

test('missing Discover inventory blocks, with the Discover message', () => {
  const source = withInstallMode(validInstall(), 'fresh');
  const helpers = { installAapTarget: () => 'openshift' };
  assert.equal(canContinue(source, helpers), false);
  assert.match(missingText(source, helpers), /Discover existing AAP resources/);
});

test('missing Install mode blocks even with a clean inventory', () => {
  const source = validInstall();
  const helpers = installReadyHelpers(source);
  assert.equal(canContinue(source, helpers), false);
  assert.match(missingText(source, helpers), /Select Install mode/);
});

test('an unknown Install mode blocks', () => {
  const source = withInstallMode(validInstall(), 'reinstall-everything');
  const helpers = installReadyHelpers(source);
  assert.equal(canContinue(source, helpers), false);
  assert.match(missingText(source, helpers), /Unknown Install AAP mode|Select Install mode/);
});

test('Clean Reinstall without confirmation blocks, and says why', () => {
  const source = withInstallMode(validInstall(), 'clean_reinstall');
  const helpers = installReadyHelpers(source);
  assert.equal(canContinue(source, helpers), false);
  const text = missingText(source, helpers);
  assert.match(text, /Clean Reinstall cannot run Install yet/);
  assert.match(text, /requires explicit confirmation of the cleanup plan/);
});

test('Clean Reinstall confirmed for this plan, host and namespace still cannot Run Install', () => {
  // Confirmation unlocks Execute cleanup only. Install stays blocked until cleanup verifies
  // clear state and the mode switches to Fresh.
  const base = withInstallMode(validInstall(), 'clean_reinstall');
  const inventory = cleanInstallInventory({ apiHost: API, namespace: 'aap' });
  base.component_config.aap.clean_reinstall_confirmed = true;
  base.component_config.aap.clean_reinstall_plan_digest = buildAapCleanReinstallPlan(inventory).planDigest;
  base.component_config.aap.clean_reinstall_confirm_api_host = API;
  base.component_config.aap.clean_reinstall_confirm_namespace = 'aap';
  const helpers = { installAapTarget: () => 'openshift', aapInstallDiscoveryInventory: inventory };
  assert.equal(canContinue(base, helpers), false);
  const text = missingText(base, helpers);
  assert.match(text, /Clean Reinstall cannot run Install yet/);
  assert.doesNotMatch(text, /requires explicit confirmation/);
});

test('a confirmation for a different cluster or namespace is rejected', () => {
  const base = withInstallMode(validInstall(), 'clean_reinstall');
  const inventory = cleanInstallInventory({ apiHost: API, namespace: 'aap' });
  base.component_config.aap.clean_reinstall_confirmed = true;
  base.component_config.aap.clean_reinstall_plan_digest = buildAapCleanReinstallPlan(inventory).planDigest;
  base.component_config.aap.clean_reinstall_confirm_api_host = 'https://api.other.example:6443';
  base.component_config.aap.clean_reinstall_confirm_namespace = 'someone-elses-aap';
  const text = missingText(base, { installAapTarget: () => 'openshift', aapInstallDiscoveryInventory: inventory });
  assert.match(text, /API host does not match/);
  assert.match(text, /namespace does not match/);
});

test('a denied Discover blocks; an incomplete Discover blocks', () => {
  const source = withInstallMode(validInstall(), 'fresh');
  const denied = buildAapInstallDiscoveryInventory({
    apiHost: API,
    namespace: 'aap',
    errors: [{ path: '/apis/aap.ansible.com', error: 'Forbidden', status: 403 }]
  });
  assert.equal(canContinue(source, { installAapTarget: () => 'openshift', aapInstallDiscoveryInventory: denied }), false);
  assert.match(
    missingText(source, { installAapTarget: () => 'openshift', aapInstallDiscoveryInventory: denied }),
    /permission denied|incomplete/i
  );
});

test('Fresh is blocked when Discover found an existing AAP platform in the namespace', () => {
  const source = withInstallMode(validInstall(), 'fresh');
  const conflicted = buildAapInstallDiscoveryInventory({
    apiHost: API,
    namespace: 'aap',
    platformList: {
      items: [{
        apiVersion: 'aap.ansible.com/v1alpha1',
        kind: 'AnsibleAutomationPlatform',
        metadata: { name: 'aap', namespace: 'aap', uid: 'uid-1' },
        spec: { controller: { disabled: false }, hub: { disabled: true }, eda: { disabled: true } },
        status: { conditions: [] }
      }]
    },
    pvcList: { items: [{ metadata: { name: 'postgres-15-aap-postgres-15-0', namespace: 'aap', uid: 'uid-2' } }] },
    errors: []
  });
  const helpers = { installAapTarget: () => 'openshift', aapInstallDiscoveryInventory: conflicted };
  assert.equal(canContinue(source, helpers), false);
  assert.match(missingText(source, helpers), /Fresh Install is blocked/);
});

test('every one of those blocks is the gate, not an unrelated missing field', () => {
  // The base fixture has no other gap: it passes as soon as the gate is satisfied.
  const source = withInstallMode(validInstall(), 'fresh');
  assert.equal(canContinue(source, installReadyHelpers(source)), true);
  assert.equal(missingText(source, installReadyHelpers(source)), '');
});

// ---------------------------------------------------------------- sidebar parity

test('sidebar Review status uses the same inventory as footer Continue', () => {
  const source = withInstallMode(validInstall(), 'fresh');
  const common = {
    hasConfiguredSecret,
    openshiftConnectionMissing,
    preferredOperation: 'install-aap',
    installAapTarget: () => 'openshift',
    bootstrapStatus: 'idle'
  };
  const withInventory = { ...common, aapInstallDiscoveryInventory: cleanInstallInventory({ apiHost: API, namespace: 'aap' }) };

  const footer = canContinue(source, withInventory);
  const sidebar = wizardInitStepStatuses(source, withInventory).review.status;
  assert.equal(footer, true);
  assert.equal(sidebar, STEP_STATUS.complete, 'sidebar must agree with the footer');

  // Without Discover both say "not ready".
  assert.equal(canContinue(source, common), false);
  assert.equal(wizardInitStepStatuses(source, common).review.status, STEP_STATUS.needs_attention);
});

test('App.jsx passes the Discover inventory to the sidebar step statuses', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src', 'App.jsx'), 'utf8');
  const call = app.slice(app.indexOf('const stepStatuses = wizardInitStepStatuses('));
  assert.ok(call.length > 0);
  assert.match(call.slice(0, 900), /aapInstallDiscoveryInventory: aapInstallDiscovery\.inventory/);
});
