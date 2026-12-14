import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import {
  detectQuickOperations,
  normalizeImportedOperationFlags,
  preferredConfigureAapTab,
  primaryQuickActionForImport,
  resolveImportNavigation
} from '../src/importQuickOperation.mjs';
import {
  holdLiveSecrets,
  mergeProtectingSecrets
} from '../src/legacyImport.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const load = name => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));

/**
 * Mirrors importJsonFile replace semantics (defaults ← file, then secret-hold from live).
 * Does not run React normalizeImportedPreflight; fixtures are already current-shaped.
 */
function importReplaceOnto(liveWizard, fileData, defaults = {}) {
  let importedData = mergeProtectingSecrets(defaults, fileData);
  importedData = holdLiveSecrets(importedData, liveWizard);
  return normalizeImportedOperationFlags(importedData);
}

describe('successive JSON import navigation', () => {
  it('Install AAP JSON → Step 6 state → Configure Hub JSON opens Configure AAP Hub', () => {
    const installFile = load('install-app.json');
    const hubFile = load('configure-hub.json');

    const afterInstall = importReplaceOnto({}, installFile);
    assert.deepEqual(detectQuickOperations(afterInstall), ['install-aap']);
    assert.equal(primaryQuickActionForImport(afterInstall), 'install-aap');
    assert.equal(resolveImportNavigation(afterInstall).type, 'workspace');
    assert.equal(resolveImportNavigation(afterInstall).action, 'install-aap');

    // User completed the form and is conceptually on Step 6 with Install AAP still active.
    const liveOnBootstrap = {
      ...afterInstall,
      // Simulate leftover UI operation flags that must not poison the next import.
      _ui: { initStep: 'execution', activeQuickOperation: 'install-aap' }
    };

    const afterHub = importReplaceOnto(liveOnBootstrap, hubFile);
    const ops = detectQuickOperations(afterHub);
    assert.deepEqual(ops, ['configure-aap']);
    assert.equal(afterHub.pre_installs?.install_aap, false);
    assert.notEqual(afterHub.component_config?.aap?.install_during_bootstrap, true);
    assert.equal(afterHub.aap?.hub_update_collection_only, true);

    const nav = resolveImportNavigation(afterHub);
    assert.equal(nav.type, 'workspace');
    assert.equal(nav.action, 'configure-aap');
    assert.equal(nav.aapTab, 'hub');
    assert.equal(preferredConfigureAapTab(afterHub), 'hub');
  });

  it('replace import does not keep previous Install AAP flags when the new file omits them', () => {
    const installFile = load('install-app.json');
    const hubFile = load('configure-hub.json');
    const afterInstall = importReplaceOnto({}, installFile);
    assert.equal(afterInstall.pre_installs.install_aap, true);

    // Buggy deep-merge can leave sticky install_during_bootstrap. Detection and
    // normalize must not promote that alone into Install AAP (license/config path).
    const leaked = normalizeImportedOperationFlags(
      mergeProtectingSecrets(afterInstall, mergeProtectingSecrets({}, hubFile))
    );
    assert.equal(
      detectQuickOperations(leaked)[0],
      'configure-aap',
      'sticky install_during_bootstrap alone must not detect Install AAP'
    );
    assert.notEqual(leaked.pre_installs?.install_aap, true);
    assert.equal(leaked.component_config?.aap?.install_during_bootstrap, false);

    const replaced = importReplaceOnto(afterInstall, hubFile);
    assert.deepEqual(detectQuickOperations(replaced), ['configure-aap']);
  });

  it('empty/redacted secrets in the new file keep live secrets without keeping Install flags', () => {
    const installFile = load('install-app.json');
    const hubFile = load('configure-hub.json');
    const afterInstall = importReplaceOnto({}, installFile);
    afterInstall.aap.vault_password = 'live-vault-secret';
    afterInstall.aap.admin_password = 'live-admin-secret';

    const hubWithEmptySecrets = JSON.parse(JSON.stringify(hubFile));
    hubWithEmptySecrets.aap = {
      ...hubWithEmptySecrets.aap,
      vault_password: '',
      admin_password: '[redacted]'
    };

    const replaced = importReplaceOnto(afterInstall, hubWithEmptySecrets);
    assert.equal(replaced.aap.vault_password, 'live-vault-secret');
    assert.equal(replaced.aap.admin_password, 'live-admin-secret');
    assert.deepEqual(detectQuickOperations(replaced), ['configure-aap']);
    assert.equal(resolveImportNavigation(replaced).aapTab, 'hub');
  });

  it('multiple operations ask for a choice instead of guessing Step 5 or a workspace', () => {
    const multi = {
      pre_installs: {
        install_aap: true,
        openshift_agent_enabled: true,
        aap: { install_target: 'openshift' }
      },
      component_config: { aap: { install_during_bootstrap: true, namespace: 'aap' } },
      aap: { enabled: false },
      openshift: { api_host: 'https://api.example:6443', token: 'tok' },
      components: ['openshift']
    };
    const nav = resolveImportNavigation(normalizeImportedOperationFlags(multi));
    assert.equal(nav.type, 'choice');
    assert.ok(nav.ops.includes('install-aap'));
    assert.ok(nav.ops.includes('install-openshift'));
  });
});
