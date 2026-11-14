import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  buildImportSummary,
  detectConfigFormat,
  holdLiveSecrets,
  mergeProtectingSecrets,
  preprocessLegacyImport,
  preserveUnknownTopLevelKeys
} from '../src/legacyImport.mjs';
import {
  displayName,
  displayNameCount,
  DISPLAY_NAMES,
  shortDisplayName
} from '../src/displayNames.mjs';
import { scrubPreflightPayload } from '../src/preflightExport.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const load = name => JSON.parse(readFileSync(path.join(root, 'fixtures', name), 'utf8'));

test('friendly display names cover requested examples without changing ids', () => {
  assert.equal(displayName('acs'), 'Red Hat Advanced Cluster Security (ACS)');
  assert.equal(displayName('acm'), 'Red Hat Advanced Cluster Management (ACM)');
  assert.equal(displayName('cert_manager'), 'Certificate Manager');
  assert.equal(displayName('gitops'), 'OpenShift GitOps');
  assert.equal(displayName('ocp_virtualization'), 'OpenShift Virtualization');
  assert.equal(displayName('mtv'), 'Migration Toolkit for Virtualization');
  assert.equal(displayName('idm'), 'Red Hat Identity Management (IdM)');
  assert.equal(displayName('aap'), 'Ansible Automation Platform (AAP)');
  assert.equal(displayName('update_default_ingress'), 'Configure Default Ingress Certificate');
  assert.equal(displayName('integrated_image_registry'), 'Configure OpenShift Image Registry');
  assert.equal(displayName('discover_routes_print'), 'Discover OpenShift Routes');
  assert.equal(displayName('alternate_routes'), 'Configure Additional Routes');
  assert.ok(displayNameCount() >= 40);
  assert.equal(DISPLAY_NAMES.acs, displayName('acs'));
  // Catalog compact titles — never Aap/Acm/Acs.
  assert.equal(shortDisplayName('aap'), 'AAP Configuration');
  assert.equal(shortDisplayName('acm'), 'ACM Operator');
  assert.equal(shortDisplayName('acs'), 'ACS Security');
});

test('legacy OpenShift fixture maps platforms/components and preserves unknown keys', () => {
  const raw = load('legacy-openshift.example.json');
  raw.custom_lab_marker = 'keep-me';
  const { input, translations } = preprocessLegacyImport(raw);
  assert.deepEqual(input.components, ['openshift']);
  assert.ok(input.component_apps.openshift.includes('acs'));
  assert.ok(input.component_apps.openshift.includes('grafana'));
  const fakeNormalized = {
    ...input,
    environment: input.environment,
    components: input.components,
    component_apps: input.component_apps,
    aap: { ...input.aap, enabled: true },
    git: { ...input.git, auto_push: false }
  };
  const preserved = preserveUnknownTopLevelKeys(raw, fakeNormalized);
  assert.equal(preserved.data.custom_lab_marker, 'keep-me');
  assert.ok(preserved.unrecognized.includes('custom_lab_marker'));
  const summary = buildImportSummary({
    raw,
    normalized: preserved.data,
    fileName: 'legacy-openshift.example.json',
    translations,
    unrecognized: preserved.unrecognized
  });
  assert.match(summary.formatLabel, /Legacy|ADO Preflight/i);
  assert.ok(summary.platformLabels.includes('OpenShift'));
  assert.ok(summary.platformLabels.some(l => /AAP/i.test(l)));
  assert.ok(summary.componentCount >= 2);
  assert.ok(summary.componentLabels.some(l => /ACS|Grafana|AAP/i.test(l)));
  assert.equal(summary.settingsStatus, 'Imported');
  assert.equal(summary.compatibility, 'Review required');
});

test('git.url maps to aap.git_url when Contoller git_url is missing', () => {
  const raw = load('legacy-openshift-git-url-only.json');
  const { input, translations } = preprocessLegacyImport(raw);
  assert.equal(input.aap.git_url, 'https://github.com/example/legacy-bootstrap.git');
  assert.equal(input.aap.git_branch, 'main');
  assert.ok(translations.some(t => /git\.url → aap\.git_url/.test(t)));
});

test('holdLiveSecrets keeps only secrets from the live form on replace import', () => {
  const live = {
    pre_installs: { install_aap: true },
    aap: { vault_password: 'live-vault', hostname: 'old.example' },
    component_config: { aap: { install_during_bootstrap: true, namespace: 'old-ns' } }
  };
  const imported = {
    pre_installs: { install_aap: false },
    aap: { vault_password: '', hostname: 'hub.example', hub_update_collection_only: true },
    component_config: {}
  };
  const held = holdLiveSecrets(imported, live);
  assert.equal(held.aap.vault_password, 'live-vault');
  assert.equal(held.aap.hostname, 'hub.example');
  assert.equal(held.pre_installs.install_aap, false);
  assert.deepEqual(held.component_config, {});
  assert.equal(Object.prototype.hasOwnProperty.call(held.component_config, 'aap'), false);
});

test('scrubbed import without live secrets clears [redacted] placeholders', () => {
  const held = holdLiveSecrets(
    { git: { token: '[redacted]' }, aap: { oauth_token: '***', vault_password: '(set)' } },
    { git: { token: '' }, aap: {} }
  );
  assert.equal(held.git.token, '');
  assert.equal(held.aap.oauth_token, '');
  assert.equal(held.aap.vault_password, '');
});

test('scrubbed import keeps a live git token instead of [redacted]', () => {
  const held = holdLiveSecrets(
    { git: { token: '[redacted]' } },
    { git: { token: 'ghp_live_token_value' } }
  );
  assert.equal(held.git.token, 'ghp_live_token_value');
});

test('scrubbed import does not overwrite existing secrets', () => {
  const existing = {
    aap: { vault_password: 'keep-live-vault', oauth_token: 'keep-token' },
    git: { token: 'keep-git' },
    component_config: { grafana: { admin_password: 'keep-grafana', hostname: 'grafana.apps.test' } }
  };
  const scrubbed = scrubPreflightPayload({
    aap: { vault_password: 'new-vault', oauth_token: 'new-token', enabled: true },
    git: { token: 'new-git', auto_push: false },
    component_config: { grafana: { admin_password: 'new-grafana', hostname: 'grafana.apps.other' } },
    custom_lab_marker: 'round-trip'
  });
  assert.equal(scrubbed.aap.vault_password, '[redacted]');
  const merged = mergeProtectingSecrets(existing, scrubbed);
  assert.equal(merged.aap.vault_password, 'keep-live-vault');
  assert.equal(merged.git.token, 'keep-git');
  assert.equal(merged.component_config.grafana.admin_password, 'keep-grafana');
  assert.equal(merged.component_config.grafana.hostname, 'grafana.apps.other');
  assert.equal(merged.custom_lab_marker, 'round-trip');
});

test('redesign sample format detection and friendly export keys unchanged', () => {
  const raw = load('redesign-sample.json');
  assert.equal(detectConfigFormat(raw), 'current');
  const scrubbed = scrubPreflightPayload(raw);
  assert.equal(Object.prototype.hasOwnProperty.call(scrubbed, 'components'), true);
  assert.equal(Object.prototype.hasOwnProperty.call(scrubbed, 'component_apps'), true);
  // Display labels must never appear as payload keys
  assert.equal(Object.prototype.hasOwnProperty.call(scrubbed, 'Red Hat Advanced Cluster Security (ACS)'), false);
});

test('import summary never embeds secret values', () => {
  const raw = {
    environment: 'sec',
    components: ['openshift'],
    component_apps: { openshift: ['grafana'] },
    aap: { enabled: false, vault_password: 'super-secret-vault', git_url: 'file:///tmp/x.git' },
    git: { auto_push: false, token: 'glpat-SECRET' }
  };
  const summary = buildImportSummary({
    raw,
    normalized: raw,
    fileName: 'secret.json',
    translations: [],
    unrecognized: []
  });
  const blob = JSON.stringify(summary);
  assert.equal(blob.includes('super-secret-vault'), false);
  assert.equal(blob.includes('glpat-SECRET'), false);
});
