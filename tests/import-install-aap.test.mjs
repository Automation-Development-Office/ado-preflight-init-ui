import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import {
  detectQuickOperations,
  normalizeImportedOperationFlags,
  primaryQuickActionForImport
} from '../src/importQuickOperation.mjs';
import { mergeProtectingSecrets } from '../src/legacyImport.mjs';
import { applyQuickDraft, diffQuickDraft } from '../src/quickActionDraft.mjs';
import { buildOperationRecap } from '../src/quickOperationRecap.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures/install-aap-import.json'), 'utf8')
);

describe('install-aap import detection', () => {
  it('detects Install AAP as the sole quick operation', () => {
    const ops = detectQuickOperations(fixture);
    assert.deepEqual(ops, ['install-aap']);
    assert.equal(primaryQuickActionForImport(fixture), 'install-aap');
  });

  it('does not pick a single workspace when multiple operations are present', () => {
    const multi = {
      ...fixture,
      pre_installs: {
        ...fixture.pre_installs,
        install_aap: true,
        openshift_agent_enabled: true
      },
      components: ['openshift'],
      openshift: { ...(fixture.openshift || {}), api_host: 'https://api.example:6443', token: 'tok' }
    };
    const ops = detectQuickOperations(multi);
    assert.ok(ops.includes('install-aap'));
    assert.ok(ops.includes('install-openshift'));
    assert.equal(ops.length >= 2, true);
    assert.equal(primaryQuickActionForImport(multi), null);
  });

  it('normalizes Using AAP vs Install AAP flags', () => {
    const normalized = normalizeImportedOperationFlags(fixture);
    assert.equal(normalized.pre_installs.install_aap, true);
    assert.equal(normalized.component_config.aap.install_during_bootstrap, true);
    assert.equal(normalized.aap.enabled, false);
    assert.equal(normalized.component_config.aap.namespace, 'aap-chad');
    assert.equal(normalized.component_config.aap.deployment_version, '2.6');
  });
});

describe('import secret merge + Next to Review draft', () => {
  it('keeps file secrets when the live form is empty', () => {
    const defaults = {
      aap: { vault_password: '', admin_password: '' },
      openshift: { api_host: '', token: '' },
      component_config: { aap: { namespace: 'aap', deployment_version: '2.7' } },
      pre_installs: { install_aap: false }
    };
    const merged = mergeProtectingSecrets(defaults, fixture);
    assert.equal(merged.openshift.token, fixture.openshift.token);
    assert.equal(merged.aap.vault_password, fixture.aap.vault_password);
    assert.equal(merged.component_config.aap.namespace, 'aap-chad');
    assert.equal(merged.component_config.aap.deployment_version, '2.6');
  });

  it('does not wipe live secrets with empty draft fields on Next to Review', () => {
    const wizard = normalizeImportedOperationFlags(fixture);
    const draft = JSON.parse(JSON.stringify(wizard));
    draft.openshift.token = '';
    draft.aap.vault_password = '';
    const diff = diffQuickDraft(wizard, draft);
    assert.ok(diff.held.some(item => item.path === 'openshift.token'));
    assert.ok(diff.held.some(item => item.path === 'aap.vault_password'));
    const applied = applyQuickDraft(wizard, draft);
    assert.equal(applied.openshift.token, fixture.openshift.token);
    assert.equal(applied.aap.vault_password, fixture.aap.vault_password);
    assert.equal(applied.component_config.aap.namespace, 'aap-chad');
  });
});

describe('Step 5 Install AAP recap from imported state', () => {
  it('reports only genuinely missing fields', () => {
    const source = normalizeImportedOperationFlags(fixture);
    const recap = buildOperationRecap('install-aap', source, {
      installAapTarget: () => 'openshift'
    });
    assert.equal(recap.label, 'Install AAP');
    assert.match(recap.lines.join('\n'), /AAP version: 2\.6/);
    assert.match(recap.lines.join('\n'), /Namespace: aap-chad/);
    assert.match(recap.lines.join('\n'), /OpenShift API token: set/);
    assert.match(recap.lines.join('\n'), /Vault password: set/);
    assert.ok(recap.missing.includes('AAP admin password'));
    assert.ok(recap.missing.includes('AAP storage class'));
    assert.ok(!recap.missing.includes('OpenShift API token'));
    assert.ok(!recap.missing.includes('Vault password'));
  });
});
